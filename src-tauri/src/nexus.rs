//! Nexus Mods API client. Browsing uses the public GraphQL v2 API; downloads
//! use the v1 REST API with the user's own personal API key.

use anyhow::{Result, anyhow, bail};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const GAME_DOMAIN: &str = "monsterhunterwilds";
pub const GAME_ID: i64 = 6993;
const GQL: &str = "https://api.nexusmods.com/v2/graphql";
const V1: &str = "https://api.nexusmods.com/v1";

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(concat!("WildsModManager/", env!("CARGO_PKG_VERSION")))
        .build()
        .expect("http client")
}

fn with_key(rb: reqwest::RequestBuilder, key: Option<&str>) -> reqwest::RequestBuilder {
    let rb = rb
        .header("Application-Name", "Wilds Mod Manager")
        .header("Application-Version", env!("CARGO_PKG_VERSION"));
    match key {
        Some(k) if !k.is_empty() => rb.header("apikey", k),
        _ => rb,
    }
}

/// Run a GraphQL query and return `data`.
pub async fn graphql(query: &str, variables: Value, key: Option<&str>) -> Result<Value> {
    let res = with_key(client().post(GQL), key)
        .json(&json!({ "query": query, "variables": variables }))
        .send()
        .await?;
    let status = res.status();
    let body: Value = res.json().await?;
    if let Some(errs) = body.get("errors").and_then(|e| e.as_array())
        && !errs.is_empty() {
            let msg = errs.iter().filter_map(|e| e["message"].as_str()).collect::<Vec<_>>().join("; ");
            bail!("Nexus API error: {msg}");
        }
    if !status.is_success() {
        bail!("Nexus API returned {status}");
    }
    Ok(body["data"].clone())
}

async fn v1_get(path: &str, key: &str, query: &[(&str, String)]) -> Result<Value> {
    if key.is_empty() {
        bail!("Add your Nexus Mods API key in Settings first.");
    }
    let res = with_key(client().get(format!("{V1}{path}")), Some(key)).query(query).send().await?;
    let status = res.status();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    if !status.is_success() {
        let msg = body["message"].as_str().unwrap_or("request failed").to_string();
        return Err(anyhow!("Nexus: {msg} ({status})"));
    }
    Ok(body)
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NexusUser {
    pub name: String,
    pub is_premium: bool,
    pub profile_url: Option<String>,
}

pub async fn validate_key(key: &str) -> Result<NexusUser> {
    let v = v1_get("/users/validate.json", key, &[]).await?;
    Ok(NexusUser {
        name: v["name"].as_str().unwrap_or("").to_string(),
        is_premium: v["is_premium"].as_bool().unwrap_or(false),
        profile_url: v["profile_url"].as_str().map(str::to_string),
    })
}

/// Resolve a CDN URL for a file. Premium users need only the key; free users
/// must pass the `key`/`expires` pair from an nxm:// link.
pub async fn download_url(api_key: &str, mod_id: i64, file_id: i64, nxm_key: Option<&str>, expires: Option<i64>) -> Result<String> {
    let mut q = vec![];
    if let (Some(k), Some(e)) = (nxm_key, expires) {
        q.push(("key", k.to_string()));
        q.push(("expires", e.to_string()));
    }
    let v = v1_get(&format!("/games/{GAME_DOMAIN}/mods/{mod_id}/files/{file_id}/download_link.json"), api_key, &q).await?;
    v.as_array()
        .and_then(|a| a.first())
        .and_then(|l| l["URI"].as_str())
        .map(str::to_string)
        .ok_or_else(|| anyhow!("Nexus returned no download link"))
}

/// Minimal metadata used when installing (so the library looks nice even
/// when the install started from an nxm:// link).
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModMeta {
    pub name: String,
    pub author: String,
    pub version: String,
    pub summary: String,
    pub thumbnail_url: Option<String>,
    pub category: String,
    pub file_name: String,
    pub file_version: String,
}

pub async fn mod_meta(mod_id: i64, file_id: i64) -> Result<ModMeta> {
    let q = r#"query($m: ID!, $g: ID!) {
        mod(modId: $m, gameId: $g) { name author version summary thumbnailUrl modCategory { name } }
        modFiles(modId: $m, gameId: $g) { fileId name version }
    }"#;
    let d = graphql(
        q,
        json!({ "m": mod_id.to_string(), "g": GAME_ID.to_string() }),
        None,
    )
    .await?;
    let m = &d["mod"];
    let file = d["modFiles"]
        .as_array()
        .and_then(|fs| fs.iter().find(|f| f["fileId"].as_i64() == Some(file_id)))
        .cloned()
        .unwrap_or(Value::Null);
    Ok(ModMeta {
        name: m["name"].as_str().unwrap_or("Unknown mod").to_string(),
        author: m["author"].as_str().unwrap_or("").to_string(),
        version: m["version"].as_str().unwrap_or("").to_string(),
        summary: m["summary"].as_str().unwrap_or("").to_string(),
        thumbnail_url: m["thumbnailUrl"].as_str().map(str::to_string),
        category: m["modCategory"]["name"].as_str().unwrap_or("").to_string(),
        file_name: file["name"].as_str().unwrap_or("").to_string(),
        file_version: file["version"].as_str().unwrap_or("").to_string(),
    })
}

/// A parsed `nxm://monsterhunterwilds/mods/123/files/456?key=..&expires=..` link.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NxmLink {
    pub game: String,
    pub mod_id: i64,
    pub file_id: i64,
    pub key: Option<String>,
    pub expires: Option<i64>,
}

pub fn parse_nxm(link: &str) -> Result<NxmLink> {
    let u = url::Url::parse(link)?;
    if u.scheme() != "nxm" {
        bail!("not an nxm link");
    }
    let game = u.host_str().unwrap_or("").to_lowercase();
    let segs: Vec<&str> = u.path_segments().map(|s| s.collect()).unwrap_or_default();
    // ["mods", "123", "files", "456"]
    if segs.len() < 4 || segs[0] != "mods" || segs[2] != "files" {
        bail!("unsupported nxm link (collections aren't supported yet)");
    }
    let mut key = None;
    let mut expires = None;
    for (k, v) in u.query_pairs() {
        match k.as_ref() {
            "key" => key = Some(v.to_string()),
            "expires" => expires = v.parse().ok(),
            _ => {}
        }
    }
    Ok(NxmLink { game, mod_id: segs[1].parse()?, file_id: segs[3].parse()?, key, expires })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nxm() {
        let l = parse_nxm("nxm://monsterhunterwilds/mods/2731/files/6327?key=abc&expires=1700000000&user_id=1").unwrap();
        assert_eq!(l, NxmLink { game: "monsterhunterwilds".into(), mod_id: 2731, file_id: 6327, key: Some("abc".into()), expires: Some(1700000000) });
        assert!(parse_nxm("nxm://monsterhunterwilds/collections/abc/revisions/1").is_err());
    }
}
