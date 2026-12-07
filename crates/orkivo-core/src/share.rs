//! Share packages (`.orkivo`): a zip with `orkivo-package.json`, account Skills under
//! `skills/<name>/` and plugin references (id plus a public marketplace source). Packages never
//! hold secrets, login folders or private paths; importing a plugin goes through the provider's
//! own `plugin marketplace add` / `plugin install` and needs the same code approval as installing
//! one by hand (ROADMAP Phase 10).

use crate::accounts::check_name;
use crate::inventory::{
    PluginAction, change_plugin, check_plugin_id, frontmatter, home, install_skill, run_cli,
    skill_files,
};
use crate::provider::ProviderKind;
use crate::storage::Store;
use crate::{Error, Result};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::{Component, Path};
use std::time::Duration;

pub const FORMAT: u32 = 1;
const MANIFEST: &str = "orkivo-package.json";
const MAX_PACKAGE_FILES: usize = 2000;
const MAX_PACKAGE_BYTES: u64 = 50 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: u32,
    pub skills: Vec<SharedSkill>,
    pub plugins: Vec<SharedPlugin>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SharedSkill {
    pub name: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SharedPlugin {
    /// `name@marketplace`.
    pub id: String,
    /// What `plugin marketplace add` takes (`owner/repo` or a git/https URL); None when the
    /// marketplace was a local folder, which is never shared.
    pub marketplace_source: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillContents {
    pub name: String,
    pub description: Option<String>,
    pub files: Vec<String>,
    pub bytes: u64,
    /// Start of SKILL.md, for review before import.
    pub skill_md: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PackagePreview {
    pub skills: Vec<SkillContents>,
    pub plugins: Vec<SharedPlugin>,
}

/// Public source of a marketplace from the account's `plugins/known_marketplaces.json`.
fn marketplace_source(account_home: &Path, marketplace: &str) -> Option<String> {
    let text = std::fs::read(account_home.join("plugins/known_marketplaces.json")).ok()?;
    let all: serde_json::Value = serde_json::from_slice(&text).ok()?;
    let src = all.get(marketplace)?.get("source")?;
    let field = |k: &str| src.get(k).and_then(|v| v.as_str()).map(str::to_owned);
    match field("source")?.as_str() {
        "github" => field("repo"),
        "git" | "url" => field("url").filter(|u| u.starts_with("https://")),
        _ => None, // local folders are private paths
    }
}

/// Writes a package with the chosen account Skills and installed plugins to `out`.
pub fn export(
    kind: ProviderKind,
    config_dir: Option<&str>,
    skills: &[String],
    plugins: &[String],
    out: &Path,
) -> Result<Manifest> {
    let account = home(kind, config_dir)?;
    let mut manifest = Manifest {
        format: FORMAT,
        skills: vec![],
        plugins: vec![],
    };
    let tmp = out.with_extension("orkivo-tmp");
    let mut write = || -> Result<()> {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&tmp)?);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        let zerr = |e: zip::result::ZipError| Error::Io(e.to_string());
        for name in skills {
            check_name(name)
                .map_err(|_| Error::InvalidInput(format!("invalid skill name {name}")))?;
            let dir = account.join("skills").join(name);
            let (files, _) = skill_files(&dir)?;
            let mut head = String::new();
            std::fs::File::open(dir.join("SKILL.md"))
                .map_err(|_| Error::InvalidInput(format!("skill {name} has no SKILL.md")))?
                .take(8 * 1024)
                .read_to_string(&mut head)?;
            for f in files {
                let rel = f.to_string_lossy().replace('\\', "/");
                zip.start_file(format!("skills/{name}/{rel}"), opts)
                    .map_err(zerr)?;
                zip.write_all(&std::fs::read(dir.join(&f))?)?;
            }
            manifest.skills.push(SharedSkill {
                name: name.clone(),
                description: frontmatter(&head, "description:"),
            });
        }
        for id in plugins {
            let id = check_plugin_id(id)?;
            let market = id.split_once('@').map(|(_, m)| m).unwrap_or_default();
            manifest.plugins.push(SharedPlugin {
                id: id.to_owned(),
                marketplace_source: marketplace_source(&account, market),
            });
        }
        zip.start_file(MANIFEST, opts).map_err(zerr)?;
        zip.write_all(
            &serde_json::to_vec_pretty(&manifest).map_err(|e| Error::Io(e.to_string()))?,
        )?;
        zip.finish().map_err(zerr)?;
        std::fs::rename(&tmp, out)?;
        Ok(())
    };
    write().inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })?;
    Ok(manifest)
}

/// `skills/<name>/<relative path>` with only normal components, or None.
fn skill_entry(entry: &str) -> Option<(&str, &str)> {
    let rest = entry.strip_prefix("skills/")?;
    let (name, rel) = rest.split_once('/')?;
    let safe = !rel.is_empty()
        && !rel.contains('\\')
        && Path::new(rel)
            .components()
            .all(|c| matches!(c, Component::Normal(_)));
    (safe && check_name(name).is_ok()).then_some((name, rel))
}

/// Reads and checks a package: the manifest, every entry's path and the size limits.
/// Returns the manifest and the files of each skill (name -> [(relative path, bytes)]).
#[allow(clippy::type_complexity)]
fn open(path: &Path) -> Result<(Manifest, Vec<(String, Vec<(String, Vec<u8>)>)>)> {
    let bad = |m: &str| Error::InvalidInput(format!("Not a valid Orkivo package: {m}"));
    let mut zip =
        zip::ZipArchive::new(std::fs::File::open(path)?).map_err(|_| bad("not a zip file"))?;
    if zip.len() > MAX_PACKAGE_FILES {
        return Err(bad("too many files"));
    }
    let mut manifest: Option<Manifest> = None;
    let mut skills: Vec<(String, Vec<(String, Vec<u8>)>)> = Vec::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|_| bad("damaged entry"))?;
        if entry.is_dir() {
            continue;
        }
        let name = String::from_utf8_lossy(entry.name_raw()).into_owned();
        let mut bytes = Vec::new();
        (&mut entry)
            .take(MAX_PACKAGE_BYTES - total + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| bad("damaged entry"))?;
        total += bytes.len() as u64;
        if total > MAX_PACKAGE_BYTES {
            return Err(bad("larger than 50 MiB"));
        }
        if name == MANIFEST {
            manifest =
                Some(serde_json::from_slice(&bytes).map_err(|_| bad("unreadable manifest"))?);
        } else if let Some((skill, rel)) = skill_entry(&name) {
            match skills.iter_mut().find(|(n, _)| n == skill) {
                Some((_, files)) => files.push((rel.to_owned(), bytes)),
                None => skills.push((skill.to_owned(), vec![(rel.to_owned(), bytes)])),
            }
        } else {
            return Err(bad(&format!("unexpected file {name}")));
        }
    }
    let manifest = manifest.ok_or_else(|| bad("no orkivo-package.json"))?;
    if manifest.format != FORMAT {
        return Err(bad("made by a newer Orkivo"));
    }
    for p in &manifest.plugins {
        check_plugin_id(&p.id)?;
    }
    for s in &manifest.skills {
        if !skills
            .iter()
            .any(|(n, f)| n == &s.name && f.iter().any(|(r, _)| r == "SKILL.md"))
        {
            return Err(bad(&format!("skill {} is missing its SKILL.md", s.name)));
        }
    }
    skills.retain(|(n, _)| manifest.skills.iter().any(|s| &s.name == n));
    Ok((manifest, skills))
}

pub fn preview(path: &Path) -> Result<PackagePreview> {
    let (manifest, files) = open(path)?;
    let skills = manifest
        .skills
        .iter()
        .map(|s| {
            let f = &files
                .iter()
                .find(|(n, _)| n == &s.name)
                .expect("checked in open")
                .1;
            let md = f
                .iter()
                .find(|(r, _)| r == "SKILL.md")
                .map(|(_, b)| b)
                .expect("checked");
            SkillContents {
                name: s.name.clone(),
                description: s.description.clone(),
                files: f.iter().map(|(r, _)| r.clone()).collect(),
                bytes: f.iter().map(|(_, b)| b.len() as u64).sum(),
                skill_md: String::from_utf8_lossy(&md[..md.len().min(8 * 1024)]).into_owned(),
            }
        })
        .collect();
    Ok(PackagePreview {
        skills,
        plugins: manifest.plugins,
    })
}

/// Installs one Skill from the package into an account; never overwrites (Conflict).
pub fn import_skill(
    kind: ProviderKind,
    config_dir: Option<&str>,
    path: &Path,
    skill: &str,
) -> Result<()> {
    let (_, files) = open(path)?;
    let (_, files) = files
        .iter()
        .find(|(n, _)| n == skill)
        .ok_or_else(|| Error::InvalidInput(format!("the package has no skill {skill}")))?;
    let staging =
        std::env::temp_dir().join(format!("orkivo-import-{}", uuid::Uuid::new_v4().simple()));
    let dir = staging.join(skill);
    let result = stage_and_install(kind, config_dir, &dir, files);
    let _ = std::fs::remove_dir_all(&staging);
    result
}

fn stage_and_install(
    kind: ProviderKind,
    config_dir: Option<&str>,
    dir: &Path,
    files: &[(String, Vec<u8>)],
) -> Result<()> {
    for (rel, bytes) in files {
        let to = dir.join(rel);
        std::fs::create_dir_all(to.parent().expect("has a parent"))?;
        std::fs::write(to, bytes)?;
    }
    install_skill(kind, config_dir, &dir.to_string_lossy()).map(|_| ())
}

/// Adds the plugin's marketplace when the account lacks it, then installs the plugin.
pub async fn import_plugin(
    store: &Store,
    kind: ProviderKind,
    config_dir: Option<&str>,
    plugin: &SharedPlugin,
    approve_code: bool,
) -> Result<String> {
    if !approve_code {
        return Err(Error::InvalidInput(
            "approve that this plugin may run code on this computer first".into(),
        ));
    }
    let id = check_plugin_id(&plugin.id)?;
    let market = id.split_once('@').map(|(_, m)| m).unwrap_or_default();
    let account = home(kind, config_dir)?;
    if marketplace_source(&account, market).is_none() && !known_marketplace(&account, market) {
        let source = plugin.marketplace_source.as_deref().ok_or_else(|| {
            Error::InvalidInput(format!(
                "add the {market} marketplace to this account first"
            ))
        })?;
        if source.starts_with('-') || source.contains(char::is_whitespace) {
            return Err(Error::InvalidInput("invalid marketplace source".into()));
        }
        run_cli(
            store,
            kind,
            config_dir,
            &["plugin", "marketplace", "add", source],
            64 * 1024,
            Duration::from_secs(300),
        )
        .await?;
    }
    change_plugin(store, kind, config_dir, PluginAction::Install, id, true).await
}

fn known_marketplace(account: &Path, market: &str) -> bool {
    std::fs::read(account.join("plugins/known_marketplaces.json"))
        .ok()
        .and_then(|t| serde_json::from_slice::<serde_json::Value>(&t).ok())
        .is_some_and(|v| v.get(market).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(tmp: &Path) -> std::path::PathBuf {
        let home = tmp.join("acct");
        std::fs::create_dir_all(home.join("skills/grill-me/refs")).unwrap();
        std::fs::write(
            home.join("skills/grill-me/SKILL.md"),
            "---\nname: grill-me\ndescription: Ask hard questions\n---\nbody",
        )
        .unwrap();
        std::fs::write(home.join("skills/grill-me/refs/a.md"), "x").unwrap();
        std::fs::create_dir_all(home.join("plugins")).unwrap();
        std::fs::write(
            home.join("plugins/known_marketplaces.json"),
            r#"{"pub":{"source":{"source":"github","repo":"o/r"}},"mine":{"source":{"source":"directory","path":"/home/me/x"}}}"#,
        )
        .unwrap();
        home
    }

    #[test]
    fn export_preview_and_import_round_trip_without_private_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let home = account(tmp.path());
        let out = tmp.path().join("share.orkivo");
        let h = home.to_str();
        export(
            ProviderKind::ClaudeCode,
            h,
            &["grill-me".into()],
            &["a@pub".into(), "b@mine".into()],
            &out,
        )
        .unwrap();
        let raw = std::fs::read(&out).unwrap();
        assert!(
            !String::from_utf8_lossy(&raw).contains("/home/me"),
            "local marketplace path is not shared"
        );

        let p = preview(&out).unwrap();
        assert_eq!(p.skills[0].name, "grill-me");
        assert_eq!(
            p.skills[0].description.as_deref(),
            Some("Ask hard questions")
        );
        assert_eq!(p.skills[0].files.len(), 2);
        assert_eq!(p.plugins[0].marketplace_source.as_deref(), Some("o/r"));
        assert_eq!(p.plugins[1].marketplace_source, None);

        let other = tmp.path().join("other");
        std::fs::create_dir(&other).unwrap();
        import_skill(ProviderKind::Codex, other.to_str(), &out, "grill-me").unwrap();
        assert_eq!(
            std::fs::read_to_string(other.join("skills/grill-me/refs/a.md")).unwrap(),
            "x"
        );
        assert!(matches!(
            import_skill(ProviderKind::Codex, other.to_str(), &out, "grill-me"),
            Err(Error::Conflict(_))
        ));
    }

    #[test]
    fn unsafe_or_foreign_packages_are_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let write = |name: &str, entries: &[(&str, &str)]| {
            let path = tmp.path().join(name);
            let mut w = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
            for (n, body) in entries {
                w.start_file(*n, zip::write::SimpleFileOptions::default())
                    .unwrap();
                w.write_all(body.as_bytes()).unwrap();
            }
            w.finish().unwrap();
            path
        };
        let manifest = r#"{"format":1,"skills":[{"name":"s","description":null}],"plugins":[]}"#;
        for (name, entries) in [
            (
                "slip.orkivo",
                vec![
                    (MANIFEST, manifest),
                    ("skills/s/SKILL.md", "x"),
                    ("skills/s/../../evil", "x"),
                ],
            ),
            (
                "abs.orkivo",
                vec![
                    (MANIFEST, manifest),
                    ("skills/s/SKILL.md", "x"),
                    ("/etc/x", "x"),
                ],
            ),
            (
                "nomd.orkivo",
                vec![(MANIFEST, manifest), ("skills/s/a.md", "x")],
            ),
            ("nomanifest.orkivo", vec![("skills/s/SKILL.md", "x")]),
            (
                "flag.orkivo",
                vec![(
                    MANIFEST,
                    r#"{"format":1,"skills":[],"plugins":[{"id":"--evil","marketplaceSource":null}]}"#,
                )],
            ),
            (
                "future.orkivo",
                vec![(MANIFEST, r#"{"format":2,"skills":[],"plugins":[]}"#)],
            ),
        ] {
            assert!(preview(&write(name, &entries)).is_err(), "{name}");
        }
        assert!(skill_entry("skills/s/refs/a.md").is_some());
    }
}
