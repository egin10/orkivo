//! Read-only directory entries and Git output scoped to a saved workspace.
use crate::chat::{self, AttachmentPreview};
use crate::storage::validate_dir;
use crate::{Error, Result};
use serde::Serialize;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::{io::AsyncReadExt, process::Command};

const MAX_ENTRIES: usize = 500;
const MAX_GIT_BYTES: usize = 128 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    entries: Vec<DirectoryEntry>,
    truncated: bool,
}

#[derive(Serialize)]
struct DirectoryEntry {
    name: String,
    kind: &'static str,
}

#[derive(Serialize)]
pub struct Change {
    path: String,
    status: String,
}

fn relative(path: &str) -> Result<&Path> {
    let path = Path::new(path);
    if path.as_os_str().len() > 4096
        || path.components().any(
            |part| !matches!(part, Component::Normal(name) if !name.eq_ignore_ascii_case(".git")),
        )
    {
        return Err(Error::InvalidInput(
            "Invalid workspace-relative path.".into(),
        ));
    }
    Ok(path)
}

fn resolve_entry(root: &str, path: &str) -> Result<PathBuf> {
    let root = validate_dir(root)?;
    let mut entry = root.clone();
    for part in relative(path)?.components() {
        entry.push(part);
        if entry.symlink_metadata()?.file_type().is_symlink() {
            return Err(Error::InvalidInput(
                "Workspace links cannot be opened.".into(),
            ));
        }
    }
    let entry = entry.canonicalize()?;
    if !entry.starts_with(&root) {
        return Err(Error::InvalidInput(
            "Path is outside this workspace.".into(),
        ));
    }
    Ok(entry)
}

/// Absolute path of a regular file inside `root` (no links, no escaping the folder).
pub fn resolve_file(root: &str, path: &str) -> Result<PathBuf> {
    let file = resolve_entry(root, path)?;
    if !file.is_file() {
        return Err(Error::InvalidInput("Not a file.".into()));
    }
    Ok(file)
}

#[derive(Debug, Clone, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ZipEntry {
    pub name: String,
    pub size: u64,
    pub compressed_size: u64,
    pub dir: bool,
}

/// Entries of a .zip in the workspace, read from its central directory only (nothing is extracted).
pub fn list_zip(root: &str, path: &str, limit: usize) -> Result<(Vec<ZipEntry>, usize)> {
    let file = std::fs::File::open(resolve_file(root, path)?)?;
    let mut archive = zip::ZipArchive::new(std::io::BufReader::new(file))
        .map_err(|e| Error::InvalidInput(format!("Not a readable zip file: {e}")))?;
    let total = archive.len();
    let mut out = Vec::new();
    for i in 0..total.min(limit) {
        let entry = archive
            .by_index_raw(i)
            .map_err(|e| Error::InvalidInput(format!("Damaged zip entry: {e}")))?;
        out.push(ZipEntry {
            name: String::from_utf8_lossy(entry.name_raw()).into_owned(),
            size: entry.size(),
            compressed_size: entry.compressed_size(),
            dir: entry.is_dir(),
        });
    }
    Ok((out, total))
}

/// Raw bytes of a workspace file for the HTML preview (confined to `root`, no links, size-capped).
pub fn read_asset(root: &str, path: &str, max: u64) -> Result<Vec<u8>> {
    let file = resolve_entry(root, path)?;
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(Error::InvalidInput("Not a file.".into()));
    }
    if meta.len() > max {
        return Err(Error::InvalidInput("File is too large to preview.".into()));
    }
    Ok(std::fs::read(file)?)
}

pub fn preview_attachment(root: &str, path: &str) -> Result<AttachmentPreview> {
    let file = resolve_entry(root, path)?;
    let path = file
        .to_str()
        .ok_or_else(|| Error::InvalidInput("Attachment path is not UTF-8.".into()))?;
    chat::preview_attachment(path)
}

pub fn list_directory(root: &str, directory: &str) -> Result<DirectoryListing> {
    let directory_path = resolve_entry(root, directory)?;
    if !directory_path.is_dir() {
        return Err(Error::InvalidInput("Select a workspace directory.".into()));
    }
    let mut entries = Vec::new();
    let mut truncated = false;
    for (index, entry) in directory_path.read_dir()?.enumerate() {
        if index == MAX_ENTRIES {
            truncated = true;
            break;
        }
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.eq_ignore_ascii_case(".git") {
            continue;
        }
        let kind = entry.file_type()?;
        entries.push(DirectoryEntry {
            name,
            kind: if kind.is_dir() {
                "directory"
            } else if kind.is_symlink() {
                "link"
            } else {
                "file"
            },
        });
    }
    entries.sort_unstable_by(|a, b| (a.kind, &a.name).cmp(&(b.kind, &b.name)));
    Ok(DirectoryListing { entries, truncated })
}

async fn git(root: &Path, args: &[&str]) -> Result<Option<String>> {
    let mut command = Command::new("git");
    command
        .current_dir(root)
        // Ignore Git-specific environment overrides (alternate worktrees, indexes and config).
        .env_clear()
        .envs(
            [
                "PATH",
                "PATHEXT",
                "SYSTEMROOT",
                "WINDIR",
                "TMPDIR",
                "TEMP",
                "TMP",
            ]
            .into_iter()
            .filter_map(|key| std::env::var_os(key).map(|value| (key, value))),
        )
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_ALLOW_PROTOCOL", "")
        .env("LC_ALL", "C")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env(
            "GIT_CONFIG_GLOBAL",
            if cfg!(windows) { "NUL" } else { "/dev/null" },
        )
        .args([
            "--no-pager",
            "--literal-pathspecs",
            "-c",
            "core.fsmonitor=false",
        ])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let mut child = command.spawn().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            Error::Io("Git is not installed or is missing from PATH.".into())
        } else {
            error.into()
        }
    })?;
    let stdout = child.stdout.take().expect("piped Git stdout");
    let result = tokio::time::timeout(Duration::from_secs(4), async {
        let mut bytes = Vec::new();
        stdout
            .take((MAX_GIT_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
            .await?;
        if bytes.len() > MAX_GIT_BYTES {
            return Err(Error::Io(
                "Git output exceeds the 128 KiB preview limit.".into(),
            ));
        }
        Ok(child
            .wait()
            .await?
            .success()
            .then(|| String::from_utf8_lossy(&bytes).into_owned()))
    })
    .await;
    match result {
        Ok(Ok(output)) => Ok(output),
        Ok(Err(error)) => {
            let _ = child.kill().await;
            Err(error)
        }
        Err(_) => {
            let _ = child.kill().await;
            Err(Error::Io("Git inspection timed out.".into()))
        }
    }
}

async fn reject_external_filters(root: &Path) -> Result<()> {
    // Status and diff can apply clean filters even with textconv and external diff disabled.
    let keys = git(
        root,
        &[
            "config",
            "--name-only",
            "--get-regexp",
            r"^filter\..*\.(clean|process)$",
        ],
    )
    .await?;
    if keys.is_some_and(|keys| !keys.trim().is_empty()) {
        return Err(Error::Io(
            "Git inspection is unavailable for repositories configured with external file filters."
                .into(),
        ));
    }
    Ok(())
}

pub async fn has_git_worktree(root: &str) -> Result<bool> {
    let root = validate_dir(root)?;
    Ok(git(&root, &["rev-parse", "--is-inside-work-tree"])
        .await?
        .is_some_and(|value| value.trim() == "true"))
}

/// Current branch name, the short commit when detached, or None outside a Git working tree.
pub async fn current_branch(root: &str) -> Result<Option<String>> {
    let root = validate_dir(root)?;
    let Some(name) = git(&root, &["rev-parse", "--abbrev-ref", "HEAD"]).await? else {
        return Ok(None);
    };
    let name = name.trim();
    if name != "HEAD" {
        return Ok(Some(name.into()));
    }
    Ok(git(&root, &["rev-parse", "--short", "HEAD"])
        .await?
        .map(|sha| sha.trim().to_owned()))
}

pub async fn list_changes(root: &str) -> Result<Option<Vec<Change>>> {
    let root = validate_dir(root)?;
    let Some(prefix) = git(&root, &["rev-parse", "--show-prefix"]).await? else {
        return Ok(None);
    };
    reject_external_filters(&root).await?;
    let output = git(
        &root,
        &[
            "-c",
            "status.relativePaths=true",
            "status",
            "--porcelain=v1",
            "-z",
            "--no-renames",
            "--untracked-files=all",
            "--ignore-submodules=all",
            "--",
            ".",
        ],
    )
    .await?
    .ok_or_else(|| Error::Io("Git could not read the workspace status.".into()))?;
    // With renames disabled, each NUL-delimited entry contains a single path.
    // Porcelain v1 reports repository-relative paths, so strip the current folder prefix.
    Ok(Some(
        output
            .split('\0')
            .filter_map(|entry| {
                let status = entry.get(..2)?;
                let path = entry
                    .get(3..)?
                    .strip_prefix(prefix.trim_end_matches(['\r', '\n']))?;
                Some(Change {
                    path: path.into(),
                    status: status.into(),
                })
            })
            .collect(),
    ))
}

pub async fn change_diff(root: &str, path: &str) -> Result<String> {
    let root = validate_dir(root)?;
    let path = relative(path)?;
    if path.as_os_str().is_empty() {
        return Err(Error::InvalidInput("Select a changed file.".into()));
    }
    let path = path
        .to_str()
        .ok_or_else(|| Error::InvalidInput("Invalid file name.".into()))?;
    reject_external_filters(&root).await?;
    let base = [
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--ignore-submodules=all",
    ];
    let staged = git(&root, &[&base[..], &["--cached", "--", path]].concat())
        .await?
        .ok_or_else(|| Error::Io("Git could not read the staged diff.".into()))?;
    let unstaged = git(&root, &[&base[..], &["--", path]].concat())
        .await?
        .ok_or_else(|| Error::Io("Git could not read the working tree diff.".into()))?;
    if staged.is_empty() || unstaged.is_empty() {
        return Ok(staged + &unstaged);
    }
    Ok(format!("Staged\n{staged}\nWorking tree\n{unstaged}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn listing_is_scoped_and_hides_git_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        std::fs::create_dir(dir.path().join("notes")).unwrap();
        std::fs::write(dir.path().join("notes/draft.md"), "").unwrap();
        let listing = list_directory(root, "").unwrap();
        assert_eq!(listing.entries.len(), 1);
        assert_eq!(listing.entries[0].name, "notes");
        assert_eq!(
            list_directory(root, "notes").unwrap().entries[0].name,
            "draft.md"
        );
        assert!(list_directory(root, "../").is_err());
        assert!(preview_attachment(root, "../draft.md").is_err());
        assert!(preview_attachment(root, "notes/draft.md").is_ok());
        assert!(list_directory(root, ".git").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path().parent().unwrap(), dir.path().join("link"))
                .unwrap();
            assert!(list_directory(root, "link").is_err());
        }
    }

    #[tokio::test]
    async fn changes_and_diff_are_scoped_to_the_workspace_subfolder() {
        if std::process::Command::new("git")
            .arg("--version")
            .output()
            .is_err()
        {
            eprintln!("Skipping Git inspection test: Git is unavailable.");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path();
        for args in [
            &["init"][..],
            &["config", "user.email", "test@example.invalid"],
            &["config", "user.name", "Test"],
        ] {
            assert!(git(repo, args).await.unwrap().is_some());
        }
        let folder = repo.join("project");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("a.txt"), "before\n").unwrap();
        assert!(
            git(repo, &["add", "project/a.txt"])
                .await
                .unwrap()
                .is_some()
        );
        std::fs::write(folder.join("a.txt"), "after\n").unwrap();
        std::fs::write(repo.join("outside.txt"), "outside\n").unwrap();
        let root = folder.to_str().unwrap();

        assert!(has_git_worktree(root).await.unwrap());
        let entries = list_changes(root).await.unwrap().unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].path, "a.txt");
        assert_eq!(entries[0].status, "AM");
        let diff = change_diff(root, "a.txt").await.unwrap();
        assert!(diff.contains("+before") && diff.contains("+after"));
        assert!(change_diff(root, "../outside.txt").await.is_err());
        assert!(
            git(repo, &["config", "filter.example.clean", "unused"])
                .await
                .unwrap()
                .is_some()
        );
        assert!(list_changes(root).await.is_err());
        git(repo, &["config", "--unset", "filter.example.clean"])
            .await
            .unwrap();
        assert!(
            git(repo, &["checkout", "-b", "feature/x"])
                .await
                .unwrap()
                .is_some()
        );
        assert!(
            git(repo, &["commit", "-m", "init"])
                .await
                .unwrap()
                .is_some()
        );
        assert_eq!(
            current_branch(root).await.unwrap().as_deref(),
            Some("feature/x")
        );
    }

    #[test]
    fn zip_entries_are_listed_without_extracting() {
        use std::io::Write;
        let dir = tempfile::tempdir().unwrap();
        let mut w = zip::ZipWriter::new(std::fs::File::create(dir.path().join("a.zip")).unwrap());
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored);
        w.add_directory("docs/", opts).unwrap();
        w.start_file("docs/x.txt", opts).unwrap();
        w.write_all(b"hello").unwrap();
        w.finish().unwrap();
        let root = dir.path().to_str().unwrap();
        let (entries, total) = list_zip(root, "a.zip", 1).unwrap();
        assert_eq!((entries.len(), total), (1, 2));
        assert!(entries[0].dir);
        assert_eq!(list_zip(root, "a.zip", 10).unwrap().0[1].size, 5);
        std::fs::write(dir.path().join("bad.zip"), "nope").unwrap();
        assert!(list_zip(root, "bad.zip", 10).is_err());
        assert!(list_zip(root, "../a.zip", 10).is_err());
    }
}
