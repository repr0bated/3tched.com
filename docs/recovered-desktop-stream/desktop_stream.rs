//! Live XFCE/X11 SpecStream producer and catalog action executor running
//! inside the guest `desktop-agent` (UID 1000 `gnoppix`). Streams RFC 6902
//! JSON Patch batches over the admitted door<->agent Unix socketpair and
//! executes structured `xfceCatalog` actions against the live `:0` session.

use std::{
    collections::BTreeMap,
    io::ErrorKind,
    process::Stdio,
    time::Duration,
};

use anyhow::{Result, bail, ensure};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::{
    net::UnixStream,
    process::Command,
    time::{Instant, interval, timeout},
};

pub(crate) const TAG_PATCH: u8 = 0x10;
pub(crate) const TAG_ACTION: u8 = 0x20;
/// Fits comfortably inside a single `3tched.desktop.v1` 64 KiB binary record.
pub(crate) const MAX_IPC_PAYLOAD: usize = 60 * 1024;
const MAX_TERMINAL_BYTES: usize = 12 * 1024;
const MAX_SNAPSHOT_BYTES: usize = 40 * 1024;
const POLL_INTERVAL: Duration = Duration::from_millis(650);
const CMD_TIMEOUT: Duration = Duration::from_secs(10);
const PROBE_TIMEOUT: Duration = Duration::from_secs(3);

/// Write one length-prefixed IPC frame using shared `&UnixStream`.
pub(crate) async fn write_frame(stream: &UnixStream, tag: u8, payload: &[u8]) -> Result<()> {
    ensure!(payload.len() <= MAX_IPC_PAYLOAD, "ipc frame exceeds bounds");
    let mut header = [0u8; 5];
    header[0] = tag;
    header[1..5].copy_from_slice(&(payload.len() as u32).to_be_bytes());
    write_all_shared(stream, &header).await?;
    write_all_shared(stream, payload).await
}

async fn write_all_shared(stream: &UnixStream, mut buf: &[u8]) -> Result<()> {
    while !buf.is_empty() {
        stream.writable().await?;
        match stream.try_write(buf) {
            Ok(0) => bail!("ipc peer closed during write"),
            Ok(n) => buf = &buf[n..],
            Err(e) if e.kind() == ErrorKind::WouldBlock => continue,
            Err(e) => return Err(e.into()),
        }
    }
    Ok(())
}

/// Read one length-prefixed IPC frame from shared `&UnixStream`.
/// Returns `Ok(None)` on clean EOF.
pub(crate) async fn read_frame(stream: &UnixStream) -> Result<Option<(u8, Vec<u8>)>> {
    let mut header = [0u8; 5];
    if !read_exact_shared(stream, &mut header).await? {
        return Ok(None);
    }
    let tag = header[0];
    let len = u32::from_be_bytes([header[1], header[2], header[3], header[4]]) as usize;
    ensure!(len <= MAX_IPC_PAYLOAD, "ipc payload exceeds bounds");
    let mut payload = vec![0u8; len];
    if len > 0 && !read_exact_shared(stream, &mut payload).await? {
        bail!("ipc truncated frame");
    }
    Ok(Some((tag, payload)))
}

async fn read_exact_shared(stream: &UnixStream, mut buf: &mut [u8]) -> Result<bool> {
    let total = buf.len();
    let mut read = 0usize;
    while !buf.is_empty() {
        stream.readable().await?;
        match stream.try_read(buf) {
            Ok(0) => {
                if read == 0 {
                    return Ok(false);
                }
                bail!("ipc unexpected eof after {read}/{total} bytes");
            }
            Ok(n) => {
                read += n;
                buf = &mut buf[n..];
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => continue,
            Err(e) => return Err(e.into()),
        }
    }
    Ok(true)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct WorkspaceInfo {
    pub id: u32,
    pub name: String,
    pub active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct X11Window {
    pub id: String,
    pub workspace: i32,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub wm_class: String,
    pub title: String,
    pub focused: bool,
    pub minimized: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct DesktopSnapshot {
    pub display: String,
    pub width: u16,
    pub height: u16,
    pub active_workspace: u32,
    pub workspaces: Vec<WorkspaceInfo>,
    pub windows: Vec<X11Window>,
}

#[derive(Debug, Clone)]
struct ViewportSnapshot {
    image_url: String,
    width: u32,
    height: u32,
    captured_at: String,
}

#[derive(Debug, Clone)]
struct TerminalState {
    open: bool,
    focused: bool,
    minimized: bool,
    cwd: String,
    output: String,
    last_exit: Option<i32>,
    running: bool,
}

impl Default for TerminalState {
    fn default() -> Self {
        Self {
            open: true,
            focused: true,
            minimized: false,
            cwd: "/home/gnoppix".to_owned(),
            output: "Gnoppix XFCE SpecStream session ready. Run commands below or launch apps from the panel.\n".to_owned(),
            last_exit: Some(0),
            running: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct Spec {
    pub root: String,
    pub elements: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct JsonPatch {
    pub op: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "action", content = "params")]
pub(crate) enum CatalogAction {
    #[serde(rename = "focusWindow")]
    FocusWindow {
        #[serde(rename = "windowId")]
        window_id: String,
    },
    #[serde(rename = "closeWindow")]
    CloseWindow {
        #[serde(rename = "windowId")]
        window_id: String,
    },
    #[serde(rename = "minimizeWindow")]
    MinimizeWindow {
        #[serde(rename = "windowId")]
        window_id: String,
    },
    #[serde(rename = "switchWorkspace")]
    SwitchWorkspace {
        #[serde(rename = "workspaceId")]
        workspace_id: u32,
    },
    #[serde(rename = "launchApp")]
    LaunchApp { app: String },
    #[serde(rename = "runCommand")]
    RunCommand {
        cmd: String,
        #[serde(default)]
        cwd: Option<String>,
    },
    #[serde(rename = "refreshPixelViewport")]
    RefreshPixelViewport {
        #[serde(rename = "windowId")]
        window_id: String,
    },
}

pub(crate) fn is_readonly_action(payload: &[u8]) -> bool {
    matches!(
        serde_json::from_slice::<CatalogAction>(payload),
        Ok(CatalogAction::RefreshPixelViewport { .. })
    )
}

fn is_valid_x11_id(id: &str) -> bool {
    let Some(hex) = id.strip_prefix("0x") else { return false };
    !hex.is_empty() && hex.len() <= 16 && hex.bytes().all(|b| b.is_ascii_hexdigit())
}

fn normalize_x11_id(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches(',');
    let hex = trimmed.strip_prefix("0x").or_else(|| trimmed.strip_prefix("0X"))?;
    let val = u64::from_str_radix(hex, 16).ok()?;
    if val == 0 {
        return None;
    }
    Some(format!("0x{val:08x}"))
}

fn escape_pointer(segment: &str) -> String {
    segment.replace('~', "~0").replace('/', "~1")
}

/// Compute minimal RFC 6902 JSON Patches transforming `prev` into `next`.
pub(crate) fn diff_spec(prev: Option<&Spec>, next: &Spec) -> Vec<JsonPatch> {
    let mut patches = Vec::new();
    match prev {
        None => {
            patches.push(JsonPatch {
                op: "add".to_owned(),
                path: "/root".to_owned(),
                value: Some(Value::String(next.root.clone())),
            });
            // Emit root and panel first so Svelte 5 mounts the frame immediately.
            for priority in [next.root.as_str(), "panel"] {
                if let Some(el) = next.elements.get(priority) {
                    patches.push(JsonPatch {
                        op: "add".to_owned(),
                        path: format!("/elements/{}", escape_pointer(priority)),
                        value: Some(el.clone()),
                    });
                }
            }
            for (k, v) in &next.elements {
                if k == &next.root || k == "panel" {
                    continue;
                }
                patches.push(JsonPatch {
                    op: "add".to_owned(),
                    path: format!("/elements/{}", escape_pointer(k)),
                    value: Some(v.clone()),
                });
            }
        }
        Some(old) => {
            if old.root != next.root {
                patches.push(JsonPatch {
                    op: "replace".to_owned(),
                    path: "/root".to_owned(),
                    value: Some(Value::String(next.root.clone())),
                });
            }
            for k in old.elements.keys() {
                if !next.elements.contains_key(k) {
                    patches.push(JsonPatch {
                        op: "remove".to_owned(),
                        path: format!("/elements/{}", escape_pointer(k)),
                        value: None,
                    });
                }
            }
            for (k, v) in &next.elements {
                match old.elements.get(k) {
                    None => patches.push(JsonPatch {
                        op: "add".to_owned(),
                        path: format!("/elements/{}", escape_pointer(k)),
                        value: Some(v.clone()),
                    }),
                    Some(prev_v) if prev_v != v => patches.push(JsonPatch {
                        op: "replace".to_owned(),
                        path: format!("/elements/{}", escape_pointer(k)),
                        value: Some(v.clone()),
                    }),
                    Some(_) => {}
                }
            }
        }
    }
    patches
}

/// Chunk patches into JSON arrays (or single objects) strictly under `MAX_IPC_PAYLOAD`.
pub(crate) fn pack_patch_frames(patches: &[JsonPatch]) -> Result<Vec<Vec<u8>>> {
    let mut frames = Vec::new();
    let mut current: Vec<&JsonPatch> = Vec::new();
    let mut current_bytes = 2usize; // "[]"
    for patch in patches {
        let encoded = serde_json::to_vec(patch)?;
        if encoded.len() + 2 > MAX_IPC_PAYLOAD {
            continue;
        }
        let added = encoded.len() + usize::from(!current.is_empty());
        if !current.is_empty() && current_bytes + added > MAX_IPC_PAYLOAD {
            frames.push(serde_json::to_vec(&current)?);
            current.clear();
            current_bytes = 2;
        }
        current.push(patch);
        current_bytes += encoded.len() + 1;
    }
    if !current.is_empty() {
        frames.push(serde_json::to_vec(&current)?);
    }
    Ok(frames)
}

pub(crate) fn parse_xrandr(output: &str) -> (u16, u16) {
    for line in output.lines() {
        if let Some(pos) = line.find("current ") {
            let rest = &line[pos + "current ".len()..];
            let mut parts = rest.split_whitespace();
            if let (Some(w), Some("x"), Some(h)) = (parts.next(), parts.next(), parts.next()) {
                let h = h.trim_end_matches(',');
                if let (Ok(w), Ok(h)) = (w.parse::<u16>(), h.parse::<u16>()) {
                    if w > 0 && h > 0 {
                        return (w, h);
                    }
                }
            }
        }
    }
    (1920, 1080)
}

pub(crate) fn parse_wmctrl_desktops(output: &str) -> (u32, Vec<WorkspaceInfo>) {
    let mut list = Vec::new();
    let mut active_id = 0u32;
    for line in output.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() < 2 {
            continue;
        }
        let Ok(id) = parts[0].parse::<u32>() else { continue };
        let active = parts[1] == "*";
        if active {
            active_id = id;
        }
        let name = if parts.len() >= 10 {
            parts[9..].join(" ")
        } else {
            format!("Workspace {}", id + 1)
        };
        list.push(WorkspaceInfo { id, name, active });
    }
    if list.is_empty() {
        list.push(WorkspaceInfo { id: 0, name: "Workspace 1".to_owned(), active: true });
    }
    (active_id, list)
}

pub(crate) fn parse_active_window(output: &str) -> Option<String> {
    let rhs = output.split('#').nth(1)?;
    normalize_x11_id(rhs.split_whitespace().next()?)
}

fn is_shell_chrome(wm_class: &str, title: &str, workspace: i32) -> bool {
    let lower = wm_class.to_ascii_lowercase();
    lower.contains("xfdesktop")
        || lower.contains("xfce4-panel")
        || lower.contains("wrapper-2.0")
        || (workspace == -1 && (title.eq_ignore_ascii_case("desktop") || lower.contains("panel")))
}

pub(crate) fn parse_wmctrl_windows(output: &str, active_id: Option<&str>) -> Vec<X11Window> {
    let mut windows = Vec::new();
    for line in output.lines() {
        // Format: <wid> <desk> <x> <y> <w> <h> <wm_class> <host> <title...>
        let parts: Vec<&str> = line.splitn(9, char::is_whitespace).collect();
        if parts.len() < 8 {
            continue;
        }
        // Re-split cleanly because wmctrl pads columns with multiple spaces.
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() < 8 {
            continue;
        }
        let Some(id) = normalize_x11_id(tokens[0]) else { continue };
        let Ok(workspace) = tokens[1].parse::<i32>() else { continue };
        let Ok(x) = tokens[2].parse::<i32>() else { continue };
        let Ok(y) = tokens[3].parse::<i32>() else { continue };
        let Ok(width) = tokens[4].parse::<u32>() else { continue };
        let Ok(height) = tokens[5].parse::<u32>() else { continue };
        let wm_class = tokens[6].to_owned();
        let title = if tokens.len() >= 9 {
            tokens[8..].join(" ")
        } else {
            wm_class.clone()
        };
        if is_shell_chrome(&wm_class, &title, workspace) {
            continue;
        }
        let focused = active_id.is_some_and(|a| a == id);
        windows.push(X11Window {
            id,
            workspace,
            x,
            y,
            width: width.max(160),
            height: height.max(120),
            wm_class,
            title,
            focused,
            minimized: false,
        });
    }
    windows
}

fn x11_command(program: &str, display: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.env("DISPLAY", display)
        .env("XAUTHORITY", "/home/gnoppix/.Xauthority")
        .env("HOME", "/home/gnoppix")
        .env("USER", "gnoppix")
        .env("DBUS_SESSION_BUS_ADDRESS", "unix:path=/run/user/1000/bus")
        .env("PATH", "/usr/local/bin:/usr/bin:/bin")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}

async fn run_probe(program: &str, args: &[&str], display: &str) -> Option<String> {
    let mut cmd = x11_command(program, display);
    cmd.args(args);
    let out = timeout(PROBE_TIMEOUT, cmd.output()).await.ok()?.ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

async fn inspect_desktop(display: &str) -> DesktopSnapshot {
    let (xrandr_out, desktops_out, windows_out, active_out) = tokio::join!(
        run_probe("xrandr", &["--current"], display),
        run_probe("wmctrl", &["-d"], display),
        run_probe("wmctrl", &["-lGx"], display),
        run_probe("xprop", &["-root", "_NET_ACTIVE_WINDOW"], display),
    );
    let (width, height) = xrandr_out.as_deref().map(parse_xrandr).unwrap_or((1920, 1080));
    let (active_workspace, workspaces) = desktops_out
        .as_deref()
        .map(parse_wmctrl_desktops)
        .unwrap_or_else(|| (0, vec![WorkspaceInfo { id: 0, name: "Workspace 1".to_owned(), active: true }]));
    let active_id = active_out.as_deref().and_then(parse_active_window);
    let mut windows = windows_out
        .as_deref()
        .map(|o| parse_wmctrl_windows(o, active_id.as_deref()))
        .unwrap_or_default();
    for win in &mut windows {
        if let Some(state) = run_probe("xprop", &["-id", &win.id, "_NET_WM_STATE"], display).await {
            win.minimized = state.contains("_NET_WM_STATE_HIDDEN");
        }
    }
    DesktopSnapshot {
        display: display.to_owned(),
        width,
        height,
        active_workspace,
        workspaces,
        windows,
    }
}

async fn capture_viewport(display: &str, window_id: &str, width: u32, height: u32) -> Option<ViewportSnapshot> {
    if !is_valid_x11_id(window_id) {
        return None;
    }
    let mut cmd = x11_command("import", display);
    cmd.args(["-window", window_id, "-resize", "640x400>", "-quality", "68", "jpg:-"]);
    let out = timeout(PROBE_TIMEOUT, cmd.output()).await.ok()?.ok()?;
    if !out.status.success() || out.stdout.is_empty() || out.stdout.len() > MAX_SNAPSHOT_BYTES {
        return None;
    }
    let encoded = STANDARD.encode(&out.stdout);
    let image_url = format!("data:image/jpeg;base64,{encoded}");
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Some(ViewportSnapshot {
        image_url,
        width,
        height,
        captured_at: format!("{secs}"),
    })
}

fn build_spec(
    snap: &DesktopSnapshot,
    terminal: &TerminalState,
    viewports: &BTreeMap<String, ViewportSnapshot>,
) -> Spec {
    let mut elements = BTreeMap::new();
    let mut children = vec!["panel".to_owned()];
    let mut panel_windows = Vec::new();

    if terminal.open {
        let win_key = "win-terminal".to_owned();
        let pane_key = "pane-terminal".to_owned();
        let title = format!("Terminal — {}", terminal.cwd);
        panel_windows.push(json!({
            "id": "terminal",
            "title": title,
            "focused": terminal.focused,
            "minimized": terminal.minimized,
        }));
        children.push(win_key.clone());
        elements.insert(
            win_key,
            json!({
                "type": "DesktopWindow",
                "props": {
                    "windowId": "terminal",
                    "title": title,
                    "wmClass": "3tched.TerminalPane",
                    "x": 28,
                    "y": 56,
                    "width": 780,
                    "height": 460,
                    "focused": terminal.focused,
                    "minimized": terminal.minimized,
                    "workspace": snap.active_workspace,
                    "kind": "terminal"
                },
                "children": [pane_key]
            }),
        );
        elements.insert(
            pane_key,
            json!({
                "type": "TerminalPane",
                "props": {
                    "cwd": terminal.cwd,
                    "output": terminal.output,
                    "lastExit": terminal.last_exit,
                    "running": terminal.running
                }
            }),
        );
    }

    for win in &snap.windows {
        let win_key = format!("win-{}", win.id);
        let vp_key = format!("vp-{}", win.id);
        panel_windows.push(json!({
            "id": win.id,
            "title": win.title,
            "focused": win.focused && !terminal.focused,
            "minimized": win.minimized,
        }));
        children.push(win_key.clone());
        elements.insert(
            win_key,
            json!({
                "type": "DesktopWindow",
                "props": {
                    "windowId": win.id,
                    "title": win.title,
                    "wmClass": win.wm_class,
                    "x": win.x,
                    "y": win.y,
                    "width": win.width,
                    "height": win.height,
                    "focused": win.focused && !terminal.focused,
                    "minimized": win.minimized,
                    "workspace": win.workspace,
                    "kind": "x11"
                },
                "children": [vp_key]
            }),
        );
        let vp = viewports.get(&win.id);
        elements.insert(
            vp_key,
            json!({
                "type": "PixelViewport",
                "props": {
                    "windowId": win.id,
                    "width": vp.map(|v| v.width).unwrap_or(win.width),
                    "height": vp.map(|v| v.height).unwrap_or(win.height),
                    "imageUrl": vp.map(|v| v.image_url.as_str()),
                    "capturedAt": vp.map(|v| v.captured_at.as_str())
                }
            }),
        );
    }

    elements.insert(
        "panel".to_owned(),
        json!({
            "type": "DesktopPanel",
            "props": {
                "host": "Gnoppix",
                "display": snap.display,
                "activeWorkspace": snap.active_workspace,
                "workspaces": snap.workspaces,
                "windows": panel_windows,
                "launchers": [
                    { "id": "terminal", "label": "Terminal" },
                    { "id": "xfce4-terminal", "label": "XFCE Term" },
                    { "id": "thunar", "label": "Files" },
                    { "id": "mousepad", "label": "Editor" },
                    { "id": "xfce4-appfinder", "label": "Apps" }
                ]
            }
        }),
    );

    elements.insert(
        "workspace".to_owned(),
        json!({
            "type": "DesktopWorkspace",
            "props": {
                "display": snap.display,
                "width": snap.width,
                "height": snap.height,
                "activeWorkspace": snap.active_workspace,
                "workspaces": snap.workspaces,
                "windowCount": panel_windows.len()
            },
            "children": children
        }),
    );

    Spec { root: "workspace".to_owned(), elements }
}

fn append_terminal(terminal: &mut TerminalState, text: &str) {
    terminal.output.push_str(text);
    if terminal.output.len() > MAX_TERMINAL_BYTES {
        let keep = terminal.output.len() - MAX_TERMINAL_BYTES;
        let boundary = terminal.output.ceil_char_boundary(keep);
        terminal.output.drain(..boundary);
    }
}

async fn execute_action(
    action: CatalogAction,
    display: &str,
    terminal: &mut TerminalState,
    viewports: &mut BTreeMap<String, ViewportSnapshot>,
    snap: &DesktopSnapshot,
) {
    match action {
        CatalogAction::FocusWindow { window_id } => {
            if window_id == "terminal" {
                terminal.open = true;
                terminal.minimized = false;
                terminal.focused = true;
            } else if is_valid_x11_id(&window_id) {
                terminal.focused = false;
                let _ = run_probe("wmctrl", &["-i", "-a", &window_id], display).await;
            }
        }
        CatalogAction::CloseWindow { window_id } => {
            if window_id == "terminal" {
                terminal.open = false;
                terminal.focused = false;
            } else if is_valid_x11_id(&window_id) {
                let _ = run_probe("wmctrl", &["-i", "-c", &window_id], display).await;
                viewports.remove(&window_id);
            }
        }
        CatalogAction::MinimizeWindow { window_id } => {
            if window_id == "terminal" {
                terminal.minimized = !terminal.minimized;
                if terminal.minimized {
                    terminal.focused = false;
                }
            } else if is_valid_x11_id(&window_id) {
                let _ = run_probe("wmctrl", &["-i", "-r", &window_id, "-b", "toggle,hidden"], display).await;
            }
        }
        CatalogAction::SwitchWorkspace { workspace_id } => {
            let id = workspace_id.to_string();
            let _ = run_probe("wmctrl", &["-s", &id], display).await;
        }
        CatalogAction::LaunchApp { app } => {
            match app.as_str() {
                "terminal" => {
                    terminal.open = true;
                    terminal.minimized = false;
                    terminal.focused = true;
                }
                "xfce4-terminal" | "thunar" | "mousepad" | "xfce4-appfinder" | "xfce4-settings-manager" | "xclock" => {
                    terminal.focused = false;
                    let mut cmd = x11_command(&app, display);
                    cmd.stdout(Stdio::null()).stderr(Stdio::null());
                    let _ = cmd.spawn();
                }
                _ => {}
            }
        }
        CatalogAction::RunCommand { cmd, cwd } => {
            let trimmed = cmd.trim();
            if trimmed.is_empty() || trimmed.len() > 2048 {
                return;
            }
            terminal.open = true;
            terminal.minimized = false;
            terminal.focused = true;
            let workdir = cwd.filter(|c| c.starts_with('/')).unwrap_or_else(|| terminal.cwd.clone());
            append_terminal(terminal, &format!("$ {trimmed}\n"));
            let sentinel = "__3TCHED_PWD__";
            let wrapped = format!("{trimmed}\n__ec=$?\nprintf '\n{sentinel}%s\n' \"$PWD\"\nexit $__ec");
            let mut proc_cmd = x11_command("/bin/bash", display);
            proc_cmd.args(["-lc", &wrapped]).current_dir(&workdir);
            match timeout(CMD_TIMEOUT, proc_cmd.output()).await {
                Ok(Ok(out)) => {
                    let stdout = String::from_utf8_lossy(&out.stdout);
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    if let Some((body, tail)) = stdout.rsplit_once(sentinel) {
                        if !body.is_empty() {
                            append_terminal(terminal, body);
                        }
                        if let Some(next_cwd) = tail.lines().next().map(str::trim).filter(|p| p.starts_with('/')) {
                            terminal.cwd = next_cwd.to_owned();
                        }
                    } else if !stdout.is_empty() {
                        append_terminal(terminal, &stdout);
                    }
                    if !stderr.is_empty() {
                        append_terminal(terminal, &stderr);
                    }
                    if !terminal.output.ends_with('\n') {
                        append_terminal(terminal, "\n");
                    }
                    terminal.last_exit = out.status.code();
                }
                Ok(Err(err)) => {
                    append_terminal(terminal, &format!("exec error: {err}\n"));
                    terminal.last_exit = Some(127);
                }
                Err(_) => {
                    append_terminal(terminal, "[command timed out after 10s]\n");
                    terminal.last_exit = Some(124);
                }
            }
            terminal.running = false;
        }
        CatalogAction::RefreshPixelViewport { window_id } => {
            if let Some(win) = snap.windows.iter().find(|w| w.id == window_id) {
                if let Some(vp) = capture_viewport(display, &win.id, win.width, win.height).await {
                    viewports.insert(win.id.clone(), vp);
                }
            }
        }
    }
}

async fn emit_diff(channel: &UnixStream, prev: &mut Option<Spec>, next: Spec) -> Result<()> {
    let patches = diff_spec(prev.as_ref(), &next);
    if patches.is_empty() {
        return Ok(());
    }
    for frame in pack_patch_frames(&patches)? {
        write_frame(channel, TAG_PATCH, &frame).await?;
    }
    *prev = Some(next);
    Ok(())
}

/// Active-session loop inside `desktop-agent`. Polls live XFCE/X11 state,
/// captures hybrid `PixelViewport` snapshots for new X11 windows, emits minimal
/// RFC 6902 JSON Patch frames, and executes incoming catalog actions.
pub(crate) async fn run_agent(channel: &UnixStream, display: &str) -> Result<()> {
    let mut terminal = TerminalState::default();
    let mut viewports: BTreeMap<String, ViewportSnapshot> = BTreeMap::new();
    let mut prev_spec: Option<Spec> = None;

    let mut snap = inspect_desktop(display).await;
    for win in &snap.windows {
        if !win.minimized {
            if let Some(vp) = capture_viewport(display, &win.id, win.width, win.height).await {
                viewports.insert(win.id.clone(), vp);
            }
        }
    }
    emit_diff(channel, &mut prev_spec, build_spec(&snap, &terminal, &viewports)).await?;

    let mut ticker = interval(POLL_INTERVAL);
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    ticker.tick().await; // consume immediate first tick
    let mut last_auto_capture = Instant::now();

    loop {
        tokio::select! {
            biased;
            incoming = read_frame(channel) => {
                match incoming? {
                    None => return Ok(()),
                    Some((TAG_ACTION, payload)) => {
                        if let Ok(action) = serde_json::from_slice::<CatalogAction>(&payload) {
                            execute_action(action, display, &mut terminal, &mut viewports, &snap).await;
                            snap = inspect_desktop(display).await;
                            for win in &snap.windows {
                                if !win.minimized && !viewports.contains_key(&win.id) {
                                    if let Some(vp) = capture_viewport(display, &win.id, win.width, win.height).await {
                                        viewports.insert(win.id.clone(), vp);
                                    }
                                }
                            }
                            emit_diff(channel, &mut prev_spec, build_spec(&snap, &terminal, &viewports)).await?;
                        }
                    }
                    Some(_) => {}
                }
            }
            _ = ticker.tick() => {
                snap = inspect_desktop(display).await;
                let active_ids: std::collections::HashSet<&str> =
                    snap.windows.iter().map(|w| w.id.as_str()).collect();
                viewports.retain(|k, _| active_ids.contains(k.as_str()));
                let refresh_due = last_auto_capture.elapsed() >= Duration::from_secs(3);
                for win in &snap.windows {
                    if !win.minimized && (!viewports.contains_key(&win.id) || (win.focused && refresh_due)) {
                        if let Some(vp) = capture_viewport(display, &win.id, win.width, win.height).await {
                            viewports.insert(win.id.clone(), vp);
                        }
                    }
                }
                if refresh_due {
                    last_auto_capture = Instant::now();
                }
                emit_diff(channel, &mut prev_spec, build_spec(&snap, &terminal, &viewports)).await?;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_xrandr_and_wmctrl_outputs() {
        let xrandr = "Screen 0: minimum 320 x 200, current 1920 x 1080, maximum 8192 x 8192\nDUMMY0 connected";
        assert_eq!(parse_xrandr(xrandr), (1920, 1080));

        let desks = "0  * DG: 1920x1080  VP: 0,0  WA: 0,25 1920x1055  Workspace 1\n1  - DG: 1920x1080  VP: N/A  WA: 0,25 1920x1055  Workspace 2\n";
        let (active, list) = parse_wmctrl_desktops(desks);
        assert_eq!(active, 0);
        assert_eq!(list.len(), 2);
        assert_eq!(list[1].name, "Workspace 2");

        let active_win = parse_active_window("_NET_ACTIVE_WINDOW(WINDOW): window id # 0x2400003");
        assert_eq!(active_win.as_deref(), Some("0x02400003"));

        let wins = concat!(
            "0x01600003 -1 0 0 1920 26 xfce4-panel.Xfce4-panel Gnoppix xfce4-panel\n",
            "0x01800003 -1 0 0 1920 1080 xfdesktop.Xfdesktop Gnoppix Desktop\n",
            "0x02400003  0 100 120 800 600 mousepad.Mousepad Gnoppix Untitled 1 - Mousepad\n"
        );
        let parsed = parse_wmctrl_windows(wins, active_win.as_deref());
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].id, "0x02400003");
        assert_eq!(parsed[0].title, "Untitled 1 - Mousepad");
        assert!(parsed[0].focused);
    }

    #[test]
    fn computes_minimal_rfc6902_spec_patches() {
        let snap1 = DesktopSnapshot {
            display: ":0".to_owned(),
            width: 1920,
            height: 1080,
            active_workspace: 0,
            workspaces: vec![WorkspaceInfo { id: 0, name: "Workspace 1".to_owned(), active: true }],
            windows: vec![],
        };
        let mut term = TerminalState::default();
        let vps = BTreeMap::new();
        let s1 = build_spec(&snap1, &term, &vps);
        let init = diff_spec(None, &s1);
        assert_eq!(init[0].op, "add");
        assert_eq!(init[0].path, "/root");
        assert!(init.iter().any(|p| p.path == "/elements/workspace"));
        assert!(init.iter().any(|p| p.path == "/elements/pane-terminal"));
        assert!(diff_spec(Some(&s1), &s1).is_empty());

        term.output.push_str("hello\n");
        let s2 = build_spec(&snap1, &term, &vps);
        let delta = diff_spec(Some(&s1), &s2);
        assert_eq!(delta.len(), 1);
        assert_eq!(delta[0].op, "replace");
        assert_eq!(delta[0].path, "/elements/pane-terminal");

        term.open = false;
        let s3 = build_spec(&snap1, &term, &vps);
        let removed = diff_spec(Some(&s2), &s3);
        assert!(removed.iter().any(|p| p.op == "remove" && p.path == "/elements/win-terminal"));
        assert!(removed.iter().any(|p| p.op == "remove" && p.path == "/elements/pane-terminal"));
    }

    #[test]
    fn validates_catalog_actions_and_readonly_check() {
        let run = br#"{"action":"runCommand","params":{"cmd":"uname -a"}}"#;
        assert!(!is_readonly_action(run));
        let parsed: CatalogAction = serde_json::from_slice(run).unwrap();
        assert!(matches!(parsed, CatalogAction::RunCommand { cmd, .. } if cmd == "uname -a"));

        let vp = br#"{"action":"refreshPixelViewport","params":{"windowId":"0x02400003"}}"#;
        assert!(is_readonly_action(vp));
        assert!(is_valid_x11_id("0x02400003"));
        assert!(!is_valid_x11_id("0x024;rm -rf /"));
    }
}
