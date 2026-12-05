//! PTY feasibility spike on top of portable-pty (ConPTY on Windows).
use crate::{Error, Result};
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::io::{Read, Write};
use std::path::Path;

pub const CHUNK_SIZE: usize = 4096;

pub struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

fn pty_err(e: impl std::fmt::Display) -> Error {
    Error::Io(format!("pty: {e}"))
}

fn size(rows: u16, cols: u16) -> Result<PtySize> {
    if !(1..=1000).contains(&rows) || !(1..=1000).contains(&cols) {
        return Err(Error::InvalidInput("rows/cols must be 1-1000".into()));
    }
    Ok(PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    })
}

impl PtySession {
    /// Spawns `argv` (argument array, never a shell string) in `cwd`.
    /// Returns the session and its output reader; pump the reader on its own thread.
    pub fn spawn(
        argv: &[&str],
        cwd: &Path,
        rows: u16,
        cols: u16,
    ) -> Result<(Self, Box<dyn Read + Send>)> {
        let Some((prog, args)) = argv.split_first() else {
            return Err(Error::InvalidInput("empty argv".into()));
        };
        if !cwd.is_dir() {
            return Err(Error::InvalidInput("cwd is not a directory".into()));
        }
        let pair = native_pty_system()
            .openpty(size(rows, cols)?)
            .map_err(pty_err)?;
        let mut cmd = CommandBuilder::new(prog);
        cmd.args(args);
        cmd.cwd(cwd);
        let child = pair.slave.spawn_command(cmd).map_err(pty_err)?;
        drop(pair.slave);
        let reader = pair.master.try_clone_reader().map_err(pty_err)?;
        let writer = pair.master.take_writer().map_err(pty_err)?;
        Ok((
            Self {
                master: pair.master,
                writer,
                child,
            },
            reader,
        ))
    }

    pub fn write(&mut self, data: &[u8]) -> Result<()> {
        self.writer.write_all(data)?;
        Ok(self.writer.flush()?)
    }

    pub fn resize(&self, rows: u16, cols: u16) -> Result<()> {
        self.master.resize(size(rows, cols)?).map_err(pty_err)
    }

    /// Kills the child's whole process group on Unix (portable-pty makes the child a
    /// session leader), so background grandchildren do not become orphans.
    pub fn cancel(&mut self) -> Result<()> {
        #[cfg(unix)]
        if let Some(pid) = self.child.process_id() {
            // shortcut: shells out to kill(1) to avoid unsafe libc; fine for a spike, use rustix/nix in Phase 01.
            let _ = std::process::Command::new("kill")
                .args(["-KILL", "--", &format!("-{pid}")])
                .status();
        }
        // Windows: ConPTY child only; job objects are Phase 01 work.
        let _ = self.child.kill();
        Ok(())
    }

    pub fn try_exit_code(&mut self) -> Result<Option<u32>> {
        Ok(self.child.try_wait()?.map(|s| s.exit_code()))
    }

    pub fn wait(&mut self) -> Result<u32> {
        Ok(self.child.wait()?.exit_code())
    }
}

/// Reads until EOF, forwarding numbered chunks of at most CHUNK_SIZE bytes.
pub fn pump(mut reader: impl Read, mut on_chunk: impl FnMut(u64, &[u8])) {
    let mut buf = [0u8; CHUNK_SIZE];
    let mut seq = 0;
    while let Ok(n) = reader.read(&mut buf) {
        if n == 0 {
            break;
        }
        on_chunk(seq, &buf[..n]);
        seq += 1;
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    /// Spawns and collects output on a thread; returns a receiver of accumulated text.
    fn start(argv: &[&str]) -> (PtySession, mpsc::Receiver<String>) {
        let (s, reader) = PtySession::spawn(argv, &std::env::temp_dir(), 24, 80).unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            pump(reader, |_, b| {
                let _ = tx.send(String::from_utf8_lossy(b).into_owned());
            })
        });
        (s, rx)
    }

    fn wait_for(rx: &mpsc::Receiver<String>, acc: &mut String, needle: &str) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !acc.contains(needle) {
            let left = deadline.saturating_duration_since(Instant::now());
            match rx.recv_timeout(left) {
                Ok(s) => acc.push_str(&s),
                Err(_) => panic!("timed out waiting for {needle:?}; got {acc:?}"),
            }
        }
    }

    #[test]
    fn interactive_input_output_and_exit_code() {
        let (mut s, rx) = start(&["sh", "-c", "read line; echo \"got:$line\"; exit 7"]);
        s.write("héllo\n".as_bytes()).unwrap();
        let mut out = String::new();
        wait_for(&rx, &mut out, "got:héllo");
        assert_eq!(s.wait().unwrap(), 7);
    }

    #[test]
    fn resize_is_visible_to_child() {
        let (mut s, rx) = start(&["sh", "-c", "read _; stty size"]);
        s.resize(40, 100).unwrap();
        s.write(b"\n").unwrap();
        let mut out = String::new();
        wait_for(&rx, &mut out, "40 100");
        assert_eq!(s.wait().unwrap(), 0);
    }

    #[test]
    fn cancel_kills_process_tree() {
        let (mut s, rx) = start(&["sh", "-c", "sleep 300 & echo \"bg:$!:\"; wait"]);
        let mut out = String::new();
        wait_for(&rx, &mut out, ":\r\n");
        let pid = out.split("bg:").nth(1).unwrap().split(':').next().unwrap();
        s.cancel().unwrap();
        s.wait().unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let alive = std::process::Command::new("kill")
                .args(["-0", pid])
                .status()
                .unwrap()
                .success();
            if !alive {
                break;
            }
            assert!(Instant::now() < deadline, "grandchild {pid} orphaned");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    #[test]
    fn rejects_bad_input() {
        assert!(PtySession::spawn(&[], &std::env::temp_dir(), 24, 80).is_err());
        assert!(PtySession::spawn(&["true"], Path::new("/nonexistent"), 24, 80).is_err());
        assert!(PtySession::spawn(&["true"], &std::env::temp_dir(), 0, 80).is_err());
    }
}
