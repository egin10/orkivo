//! Read-only listings of archives in a workspace: nothing is extracted to disk.

use crate::workspace_inspector::{ZipEntry, resolve_file};
use crate::{Error, Result};
use std::io::Read;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncReadExt;

const MAX_7Z_LISTING: usize = 8 * 1024 * 1024;

/// Lists a .tar, .tar.gz or .tgz by reading its headers (contents are skipped, never written).
pub fn list_tar(root: &str, path: &str, limit: usize) -> Result<(Vec<ZipEntry>, usize)> {
    let file = std::io::BufReader::new(std::fs::File::open(resolve_file(root, path)?)?);
    let lower = path.to_ascii_lowercase();
    let reader: Box<dyn Read> = if lower.ends_with(".gz") || lower.ends_with(".tgz") {
        Box::new(flate2::read::GzDecoder::new(file))
    } else {
        Box::new(file)
    };
    let bad = |_| Error::InvalidInput("Not a readable tar archive.".into());
    let mut archive = tar::Archive::new(reader);
    let (mut entries, mut total) = (Vec::new(), 0);
    for entry in archive.entries().map_err(bad)? {
        let entry = entry.map_err(bad)?;
        total += 1;
        if entries.len() < limit {
            let header = entry.header();
            entries.push(ZipEntry {
                name: String::from_utf8_lossy(&entry.path_bytes()).into_owned(),
                size: header.size().unwrap_or(0),
                compressed_size: 0,
                dir: header.entry_type().is_dir(),
            });
        }
    }
    Ok((entries, total))
}

/// Lists any other archive 7-Zip can read (.7z, .rar, .tar.xz, .bz2, .iso, .cab, .deb, ...) with the system `7zz`/`7z`/`7za` (`l -slt`), which must be installed.
/// shortcut: relies on the 7-Zip CLI; switch to a Rust 7z reader if it is often missing.
pub async fn list_7z(root: &str, path: &str, limit: usize) -> Result<(Vec<ZipEntry>, usize)> {
    let file = resolve_file(root, path)?;
    for exe in ["7zz", "7z", "7za"] {
        let mut command = tokio::process::Command::new(exe);
        crate::no_window(command.as_std_mut());
        command
            // -p with no password: fail instead of prompting on encrypted headers.
            .args(["l", "-slt", "-ba", "-sccUTF-8", "-p"])
            .arg("--")
            .arg(&file)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e.into()),
        };
        let mut out = Vec::new();
        let stdout = child.stdout.take().expect("piped stdout");
        tokio::time::timeout(Duration::from_secs(15), async {
            stdout
                .take(MAX_7Z_LISTING as u64)
                .read_to_end(&mut out)
                .await?;
            child.wait().await
        })
        .await
        .map_err(|_| Error::Io("7-Zip took too long to list this archive.".into()))??
        .success()
        .then_some(())
        .ok_or_else(|| {
            Error::InvalidInput(
                "Not a readable archive (encrypted, damaged, or a format this 7-Zip cannot open)."
                    .into(),
            )
        })?;
        return Ok(parse_7z_listing(&String::from_utf8_lossy(&out), limit));
    }
    Err(Error::Io(
        "Install 7-Zip (7zz, 7z or 7za on PATH) to look inside this archive.".into(),
    ))
}

fn parse_7z_listing(text: &str, limit: usize) -> (Vec<ZipEntry>, usize) {
    let mut entries = Vec::new();
    let mut total = 0;
    for block in text.split("\n\n").filter(|b| b.contains("Path = ")) {
        total += 1;
        if entries.len() >= limit {
            continue;
        }
        let field = |key: &str| {
            block
                .lines()
                .find_map(|l| {
                    l.strip_prefix(key)
                        .map(|v| v.trim_end_matches('\r').to_owned())
                })
                .unwrap_or_default()
        };
        entries.push(ZipEntry {
            name: field("Path = "),
            size: field("Size = ").parse().unwrap_or(0),
            compressed_size: field("Packed Size = ").parse().unwrap_or(0),
            dir: field("Attributes = ").starts_with('D') || field("Folder = ") == "+",
        });
    }
    (entries, total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seven_zip_listing_is_parsed() {
        let text = "Path = d\nSize = 0\nPacked Size = 0\nAttributes = D drwxr-xr-x\n\nPath = d/a.txt\nSize = 3\nPacked Size = 7\nAttributes = A -rw-r--r--\n";
        let (entries, total) = parse_7z_listing(text, 10);
        assert_eq!(total, 2);
        assert!(entries[0].dir);
        assert_eq!(
            (entries[1].name.as_str(), entries[1].size, entries[1].dir),
            ("d/a.txt", 3, false)
        );
        assert_eq!(parse_7z_listing(text, 1).0.len(), 1);
    }

    #[test]
    fn tar_gz_headers_are_listed() {
        let dir = tempfile::tempdir().unwrap();
        let gz = flate2::write::GzEncoder::new(
            std::fs::File::create(dir.path().join("a.tar.gz")).unwrap(),
            flate2::Compression::fast(),
        );
        let mut b = tar::Builder::new(gz);
        let mut h = tar::Header::new_gnu();
        h.set_size(5);
        h.set_cksum();
        b.append_data(&mut h, "src/x.txt", &b"hello"[..]).unwrap();
        b.into_inner().unwrap().finish().unwrap();
        let root = dir.path().to_str().unwrap();
        let (entries, total) = list_tar(root, "a.tar.gz", 10).unwrap();
        assert_eq!(
            (total, entries[0].name.as_str(), entries[0].size),
            (1, "src/x.txt", 5)
        );
        std::fs::write(dir.path().join("b.tgz"), "nope").unwrap();
        assert!(list_tar(root, "b.tgz", 10).is_err());
    }
}
