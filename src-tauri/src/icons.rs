//! Program icons for the app lists (read-only).
//!
//! The icon comes from the uninstall entry's `DisplayIcon` (the path the
//! Windows "Apps" settings page uses too), else from the main `.exe` in the
//! install folder. It is turned into a small PNG `data:` URL so the web UI
//! can show it without any file access of its own. Results are cached for
//! the run, so switching pages never re-reads an exe.

use parking_lot::Mutex;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Debug, Clone, Deserialize)]
pub struct IconRequest {
    /// Key the UI uses to match the answer to its row.
    pub id: String,
    pub registry_key: Option<String>,
    pub install_location: Option<String>,
    pub name: Option<String>,
}

fn cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    static C: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Icon data URLs for the requested rows (rows without an icon are left out).
pub fn icons_for(reqs: &[IconRequest]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for r in reqs {
        let ck = format!(
            "{}|{}",
            r.registry_key.as_deref().unwrap_or(""),
            r.install_location.as_deref().unwrap_or("")
        );
        let hit = cache().lock().get(&ck).cloned();
        let url = match hit {
            Some(v) => v,
            None => {
                let v = resolve(r);
                cache().lock().insert(ck, v.clone());
                v
            }
        };
        if let Some(u) = url {
            out.insert(r.id.clone(), u);
        }
    }
    out
}

fn resolve(r: &IconRequest) -> Option<String> {
    let mut sources: Vec<(String, i32)> = Vec::new();
    if let Some(src) = r.registry_key.as_deref().and_then(display_icon) {
        sources.push(src);
    }
    if let Some(dir) = r.install_location.as_deref() {
        if let Some(exe) = main_exe(dir, r.name.as_deref()) {
            sources.push((exe, 0));
        }
    }
    sources
        .into_iter()
        .find_map(|(path, idx)| platform_icon_png(&path, idx))
        .map(|png| format!("data:image/png;base64,{}", base64(&png)))
}

/// `DisplayIcon` value -> (expanded path, icon index).
/// Formats: `C:\x\app.exe`, `"C:\x\app.exe",0`, `C:\x\app.ico`, `%ProgramFiles%\x.exe,-101`.
#[cfg(windows)]
fn display_icon(registry_key: &str) -> Option<(String, i32)> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
    let (hive, path) = registry_key.split_once('\\')?;
    let root = match hive {
        "HKLM" | "HKEY_LOCAL_MACHINE" => winreg::RegKey::predef(HKEY_LOCAL_MACHINE),
        "HKCU" | "HKEY_CURRENT_USER" => winreg::RegKey::predef(HKEY_CURRENT_USER),
        _ => return None,
    };
    let key = root.open_subkey_with_flags(path, KEY_READ).ok()?;
    let raw: String = key.get_value("DisplayIcon").ok()?;
    parse_icon_spec(&raw)
}

#[cfg(not(windows))]
fn display_icon(_registry_key: &str) -> Option<(String, i32)> {
    None
}

fn parse_icon_spec(raw: &str) -> Option<(String, i32)> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let (path, idx) = if let Some(rest) = s.strip_prefix('"') {
        let end = rest.find('"')?;
        let tail = rest[end + 1..].trim().trim_start_matches(',').trim();
        (rest[..end].to_string(), tail.parse().unwrap_or(0))
    } else {
        match s.rsplit_once(',') {
            Some((p, i)) if i.trim().parse::<i32>().is_ok() => {
                (p.trim().to_string(), i.trim().parse().unwrap_or(0))
            }
            _ => (s.to_string(), 0),
        }
    };
    let path = expand_env(&path);
    let low = path.to_lowercase();
    // Uninstallers and msiexec carry a generic installer icon, not the app's.
    let file = low.rsplit('\\').next().unwrap_or("");
    if file.starts_with("unins") || file == "msiexec.exe" || file.starts_with("uninstall") {
        return None;
    }
    std::path::Path::new(&path).is_file().then_some((path, idx))
}

/// `%ProgramFiles%\x` -> `C:\Program Files\x`.
fn expand_env(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(start) = rest.find('%') {
        let after = &rest[start + 1..];
        let Some(end) = after.find('%') else { break };
        out.push_str(&rest[..start]);
        let var = &after[..end];
        match std::env::var(var) {
            Ok(v) => out.push_str(&v),
            Err(_) => {
                out.push('%');
                out.push_str(var);
                out.push('%');
            }
        }
        rest = &after[end + 1..];
    }
    out.push_str(rest);
    out
}

/// The program's own exe in its folder: one named like the app, else the
/// largest exe at the top level (skipping uninstallers, updaters, crash
/// handlers).
fn main_exe(dir: &str, name: Option<&str>) -> Option<String> {
    let rd = std::fs::read_dir(dir).ok()?;
    let want = name
        .map(|n| n.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect::<String>())
        .unwrap_or_default();
    let mut best: Option<(u64, std::path::PathBuf)> = None;
    for e in rd.flatten() {
        let p = e.path();
        let Some(ext) = p.extension() else { continue };
        if !ext.eq_ignore_ascii_case("exe") {
            continue;
        }
        let stem = p
            .file_stem()
            .map(|s| s.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if ["unins", "uninst", "update", "crash", "setup", "helper", "vc_redist", "dxsetup"]
            .iter()
            .any(|b| stem.starts_with(b))
        {
            continue;
        }
        let compact: String = stem.chars().filter(|c| c.is_alphanumeric()).collect();
        if !want.is_empty() && !compact.is_empty() && (want.starts_with(&compact) || compact.starts_with(&want)) {
            return Some(p.to_string_lossy().to_string());
        }
        let size = e.metadata().map(|m| m.len()).unwrap_or(0);
        if best.as_ref().map(|(s, _)| size > *s).unwrap_or(true) {
            best = Some((size, p));
        }
    }
    best.map(|(_, p)| p.to_string_lossy().to_string())
}

/// 32x32 icon of `path` (exe/dll/ico) as PNG bytes.
#[cfg(windows)]
fn platform_icon_png(path: &str, index: i32) -> Option<Vec<u8>> {
    use windows_sys::Win32::UI::Shell::ExtractIconExW;
    use windows_sys::Win32::UI::WindowsAndMessaging::HICON;

    let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
    let mut large: HICON = std::ptr::null_mut();
    // SAFETY: valid NUL-terminated path, one output slot.
    let n = unsafe { ExtractIconExW(wide.as_ptr(), index, &mut large, std::ptr::null_mut(), 1) };
    if n == 0 || n == u32::MAX || large.is_null() {
        return None;
    }
    hicon_to_png(large)
}

/// The icon Explorer shows for a file type (by extension) or for a folder,
/// as PNG bytes. Uses only the name, so the file itself is never opened.
#[cfg(windows)]
fn shell_type_icon_png(name: &str, is_dir: bool) -> Option<Vec<u8>> {
    use windows_sys::Win32::Storage::FileSystem::{FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_NORMAL};
    use windows_sys::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_USEFILEATTRIBUTES};

    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    let attrs = if is_dir { FILE_ATTRIBUTE_DIRECTORY } else { FILE_ATTRIBUTE_NORMAL };
    // SAFETY: zeroed out-struct of the right size; flags ask for an icon
    // derived from the name/attributes only.
    unsafe {
        let mut info: SHFILEINFOW = std::mem::zeroed();
        let r = SHGetFileInfoW(
            wide.as_ptr(),
            attrs,
            &mut info,
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON | SHGFI_USEFILEATTRIBUTES,
        );
        if r == 0 || info.hIcon.is_null() {
            return None;
        }
        hicon_to_png(info.hIcon)
    }
}

/// Converts an icon handle to PNG and frees the handle.
#[cfg(windows)]
fn hicon_to_png(icon: windows_sys::Win32::UI::WindowsAndMessaging::HICON) -> Option<Vec<u8>> {
    use windows_sys::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, ICONINFO};

    let mut result = None;
    // SAFETY: plain Win32 GDI calls on handles we own and free below.
    unsafe {
        let mut info: ICONINFO = std::mem::zeroed();
        if GetIconInfo(icon, &mut info) != 0 {
            let mut bm: BITMAP = std::mem::zeroed();
            let color = if !info.hbmColor.is_null() { info.hbmColor } else { info.hbmMask };
            if GetObjectW(color, std::mem::size_of::<BITMAP>() as i32, &mut bm as *mut _ as *mut _) != 0 {
                let w = bm.bmWidth.max(1);
                let h = if info.hbmColor.is_null() { bm.bmHeight / 2 } else { bm.bmHeight }.max(1);
                let dc = CreateCompatibleDC(std::ptr::null_mut());
                let read = |bmp, height: i32| -> Option<Vec<u8>> {
                    let mut bi: BITMAPINFO = std::mem::zeroed();
                    bi.bmiHeader = BITMAPINFOHEADER {
                        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                        biWidth: w,
                        biHeight: -height, // top-down rows
                        biPlanes: 1,
                        biBitCount: 32,
                        biCompression: BI_RGB,
                        ..std::mem::zeroed()
                    };
                    let mut buf = vec![0u8; (w * height * 4) as usize];
                    let lines = GetDIBits(dc, bmp, 0, height as u32, buf.as_mut_ptr() as *mut _, &mut bi, DIB_RGB_COLORS);
                    (lines != 0).then_some(buf)
                };
                if !info.hbmColor.is_null() {
                    if let Some(mut px) = read(info.hbmColor, h) {
                        // Old icons have no alpha channel: take it from the mask.
                        if px.chunks(4).all(|c| c[3] == 0) {
                            if let Some(mask) = read(info.hbmMask, h) {
                                for (p, m) in px.chunks_mut(4).zip(mask.chunks(4)) {
                                    p[3] = if m[0] == 0 { 255 } else { 0 };
                                }
                            }
                        }
                        // BGRA -> RGBA
                        for p in px.chunks_mut(4) {
                            p.swap(0, 2);
                        }
                        result = Some(encode_png(w as u32, h as u32, &px));
                    }
                }
                DeleteDC(dc);
            }
            if !info.hbmColor.is_null() {
                DeleteObject(info.hbmColor);
            }
            if !info.hbmMask.is_null() {
                DeleteObject(info.hbmMask);
            }
        }
        DestroyIcon(icon);
    }
    result
}

#[cfg(not(windows))]
fn platform_icon_png(_path: &str, _index: i32) -> Option<Vec<u8>> {
    None
}

#[cfg(not(windows))]
fn shell_type_icon_png(_name: &str, _is_dir: bool) -> Option<Vec<u8>> {
    None
}

#[derive(Debug, Clone, Deserialize)]
pub struct FileIconRequest {
    pub path: String,
    pub is_dir: bool,
}

/// Icons for a folder listing. Folders and ordinary files share one icon
/// per type (cached by extension); exe/ico files carry their own icon.
pub fn file_icons_for(items: &[FileIconRequest]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for it in items {
        let ext = std::path::Path::new(&it.path)
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        let own = !it.is_dir && matches!(ext.as_str(), "exe" | "ico" | "scr" | "cpl");
        let ck = if it.is_dir {
            "type:<folder>".to_string()
        } else if own {
            format!("file:{}", it.path.to_lowercase())
        } else {
            format!("type:.{}", ext)
        };
        let hit = cache().lock().get(&ck).cloned();
        let url = match hit {
            Some(v) => v,
            None => {
                let png = if own {
                    platform_icon_png(&it.path, 0)
                        .or_else(|| shell_type_icon_png(&format!("x.{}", ext), false))
                } else if it.is_dir {
                    shell_type_icon_png("folder", true)
                } else {
                    shell_type_icon_png(&format!("x.{}", ext), false)
                };
                let v = png.map(|p| format!("data:image/png;base64,{}", base64(&p)));
                cache().lock().insert(ck, v.clone());
                v
            }
        };
        if let Some(u) = url {
            out.insert(it.path.clone(), u);
        }
    }
    out
}

/// Minimal PNG writer (RGBA, stored/uncompressed deflate) - icons are
/// 4 KB of pixels, so compression is not worth a dependency.
fn encode_png(w: u32, h: u32, rgba: &[u8]) -> Vec<u8> {
    let mut raw = Vec::with_capacity(((w * 4 + 1) * h) as usize);
    for row in rgba.chunks((w * 4) as usize) {
        raw.push(0); // filter: none
        raw.extend_from_slice(row);
    }
    // zlib stream with stored blocks
    let mut z = vec![0x78, 0x01];
    let mut chunks = raw.chunks(65535).peekable();
    while let Some(c) = chunks.next() {
        z.push(if chunks.peek().is_none() { 1 } else { 0 });
        let len = c.len() as u16;
        z.extend_from_slice(&len.to_le_bytes());
        z.extend_from_slice(&(!len).to_le_bytes());
        z.extend_from_slice(c);
    }
    let (mut a, mut b) = (1u32, 0u32);
    for &x in &raw {
        a = (a + x as u32) % 65521;
        b = (b + a) % 65521;
    }
    z.extend_from_slice(&((b << 16) | a).to_be_bytes());

    let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 6, 0, 0, 0]); // 8-bit RGBA
    chunk(&mut png, b"IHDR", &ihdr);
    chunk(&mut png, b"IDAT", &z);
    chunk(&mut png, b"IEND", &[]);
    png
}

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in kind.iter().chain(data) {
        crc ^= byte as u32;
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
        }
    }
    out.extend_from_slice(&(!crc).to_be_bytes());
}

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(data.len().div_ceil(3) * 4);
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_display_icon_specs() {
        let dir = tempfile::tempdir().unwrap();
        let exe = dir.path().join("app.exe");
        std::fs::write(&exe, b"x").unwrap();
        let p = exe.to_string_lossy().to_string();
        assert_eq!(parse_icon_spec(&p), Some((p.clone(), 0)));
        assert_eq!(parse_icon_spec(&format!("\"{}\",3", p)), Some((p.clone(), 3)));
        assert_eq!(parse_icon_spec(&format!("{},-101", p)), Some((p.clone(), -101)));
        assert_eq!(parse_icon_spec("C:\\nope\\missing.exe"), None);
        let unins = dir.path().join("unins000.exe");
        std::fs::write(&unins, b"x").unwrap();
        assert_eq!(parse_icon_spec(&unins.to_string_lossy()), None);
    }

    #[test]
    fn png_and_base64_are_well_formed() {
        let png = encode_png(2, 1, &[255, 0, 0, 255, 0, 255, 0, 128]);
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        assert_eq!(base64(b"Man"), "TWFu");
        assert_eq!(base64(b"Ma"), "TWE=");
        assert_eq!(base64(b"M"), "TQ==");
    }

    #[test]
    fn picks_main_exe() {
        let dir = tempfile::tempdir().unwrap();
        for (n, size) in [("unins000.exe", 900), ("Crashpad.exe", 800), ("MyGame.exe", 10), ("Tool.exe", 50)] {
            std::fs::write(dir.path().join(n), vec![0u8; size]).unwrap();
        }
        let d = dir.path().to_string_lossy().to_string();
        assert!(main_exe(&d, Some("My Game")).unwrap().ends_with("MyGame.exe"));
        assert!(main_exe(&d, Some("Something else")).unwrap().ends_with("Tool.exe"));
    }
}

#[cfg(all(test, windows))]
mod win_tests {
    #[test]
    fn extracts_a_real_icon() {
        let png = super::platform_icon_png(r"C:\Windows\explorer.exe", 0).expect("icon");
        assert_eq!(&png[..4], b"\x89PNG");
        if let Ok(out) = std::env::var("DFM_ICON_OUT") {
            std::fs::write(out, &png).unwrap();
        }
    }
}
