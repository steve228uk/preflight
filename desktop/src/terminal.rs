use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{State, Url, WebviewWindow};

const OUTPUT_LIMIT: usize = 512 * 1024;
const FRAME_LIMIT: usize = 48 * 1024;

#[derive(Default)]
struct Output {
    bytes: VecDeque<u8>,
    discarded: u64,
    finished: bool,
}

#[derive(Serialize)]
pub struct Frame {
    data: String,
    offset: u64,
    exited: bool,
}

impl Output {
    fn append(&mut self, bytes: &[u8]) {
        self.bytes.extend(bytes);
        let excess = self.bytes.len().saturating_sub(OUTPUT_LIMIT);
        self.bytes.drain(..excess);
        self.discarded += excess as u64;
    }

    fn frame(&self, offset: u64) -> Frame {
        let start = offset
            .saturating_sub(self.discarded)
            .min(self.bytes.len() as u64) as usize;
        let data = self
            .bytes
            .iter()
            .skip(start)
            .take(FRAME_LIMIT)
            .copied()
            .collect::<Vec<_>>();
        let end = start + data.len();
        Frame {
            data: STANDARD.encode(data),
            offset: self.discarded + end as u64,
            exited: self.finished && end == self.bytes.len(),
        }
    }
}

struct Terminal {
    child: Box<dyn Child + Send + Sync>,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    output: Arc<Mutex<Output>>,
}

impl Drop for Terminal {
    fn drop(&mut self) {
        if matches!(self.child.try_wait(), Ok(None)) {
            let _ = self.child.kill();
        }
        let _ = self.child.wait();
    }
}

fn spawn(command: CommandBuilder) -> Result<Terminal, String> {
    let pair = native_pty_system()
        .openpty(PtySize {
            rows: 24,
            cols: 80,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|_| "Unable to create a terminal.")?;
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|_| "Unable to read the terminal.")?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|_| "Unable to write to the terminal.")?;
    let child = pair
        .slave
        .spawn_command(command)
        .map_err(|_| "Claude Code could not start.")?;
    let output = Arc::new(Mutex::new(Output::default()));
    let captured = Arc::clone(&output);
    std::thread::spawn(move || {
        let mut buf = [0; 8192];
        while let Ok(size) = reader.read(&mut buf) {
            if size == 0 {
                break;
            }
            captured.lock().unwrap().append(&buf[..size]);
        }
        captured.lock().unwrap().finished = true;
    });
    Ok(Terminal {
        child,
        master: pair.master,
        writer,
        output,
    })
}

pub fn claude_executable() -> Result<PathBuf, String> {
    let mut candidates = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(
            std::env::split_paths(&path)
                .filter(|dir| dir.is_absolute())
                .map(|dir| dir.join("claude")),
        );
    }
    if let Some(home) = std::env::var_os("HOME") {
        candidates.push(PathBuf::from(home).join(".local/bin/claude"));
    }
    candidates.extend(["/opt/homebrew/bin/claude", "/usr/local/bin/claude"].map(PathBuf::from));
    candidates
        .into_iter()
        .find(|path| {
            path.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
        .ok_or_else(|| "Install Claude Code to start the desktop terminal.".into())
}

#[derive(Deserialize)]
struct Workspace {
    directory: PathBuf,
}

fn start_claude(review_id: &str) -> Result<Terminal, String> {
    let program = claude_executable()?;
    let helper = super::helper_path().map_err(|_| "Preflight helper unavailable.")?;
    let result = Command::new(&helper)
        .args(["desktop-terminal-dir", review_id])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| "Review unavailable.")?;
    if !result.status.success() {
        return Err("Review unavailable. Reopen Preflight and try again.".into());
    }
    let workspace: Workspace =
        serde_json::from_slice(&result.stdout).map_err(|_| "Invalid terminal workspace.")?;
    let mut command = CommandBuilder::new(program);
    let helpers = helper.parent().ok_or("Invalid application bundle.")?;
    command.args([
        "--plugin-dir".as_ref(),
        helpers.join("../Resources/claude-plugin").as_os_str(),
    ]);
    command.cwd(workspace.directory);
    command.env_clear();
    for key in [
        "HOME",
        "USER",
        "LOGNAME",
        "SHELL",
        "LANG",
        "LC_ALL",
        "TMPDIR",
        "PREFLIGHT_HOME",
        "PREFLIGHT_PORT",
    ] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    let inherited_path = std::env::var_os("PATH").unwrap_or_default();
    let mut paths: Vec<_> = std::env::split_paths(&inherited_path)
        .filter(|p| p.is_absolute())
        .collect();
    paths.insert(0, helpers.to_path_buf());
    paths.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from));
    command.env(
        "PATH",
        std::env::join_paths(paths).map_err(|_| "Invalid PATH.")?,
    );
    command.env("PREFLIGHT_CLAUDE_HANDOFF_ONLY", "1");
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    spawn(command)
}

pub struct Terminals {
    origin: Url,
    active: Mutex<HashMap<String, Terminal>>,
}

impl Terminals {
    pub fn new(origin: Url) -> Self {
        Self {
            origin,
            active: Mutex::default(),
        }
    }
    pub fn close(&self) {
        self.active.lock().unwrap().clear();
    }
}

fn review_matches(url: &Url, origin: &Url, id: &str) -> bool {
    if !super::same_origin(url, origin)
        || id.len() != 40
        || !id.starts_with("rev_")
        || !id[4..].bytes().all(|c| c.is_ascii_hexdigit() || c == b'-')
    {
        return false;
    }
    matches!(url.path_segments().map(|s| s.collect::<Vec<_>>()).as_deref(),
        Some(["reviews", current, ..]) if *current == id)
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub enum Operation {
    Start,
    Read { offset: u64 },
    Write { data: String },
    Resize { cols: u16, rows: u16 },
    Stop,
}

#[tauri::command]
pub async fn terminal(
    window: WebviewWindow,
    state: State<'_, Terminals>,
    review_id: String,
    operation: Operation,
) -> Result<Option<Frame>, String> {
    let page = window.url().map_err(|_| "Current review unavailable.")?;
    if window.label() != "main" || !review_matches(&page, &state.origin, &review_id) {
        return Err("Open this review before using its terminal.".into());
    }
    let mut active = state.active.lock().map_err(|_| "Terminal unavailable.")?;
    match operation {
        Operation::Start => {
            if active
                .get_mut(&review_id)
                .is_some_and(|t| matches!(t.child.try_wait(), Ok(None)))
            {
                return Ok(None);
            }
            active.remove(&review_id);
            if active.len() >= 8 {
                return Err("Stop an existing review terminal before opening another.".into());
            }
            active.insert(review_id.clone(), start_claude(&review_id)?);
        }
        Operation::Stop => {
            active.remove(&review_id);
        }
        action => {
            let terminal = active
                .get_mut(&review_id)
                .ok_or("Start the terminal first.")?;
            match action {
                Operation::Read { offset } => {
                    return Ok(Some(terminal.output.lock().unwrap().frame(offset)))
                }
                Operation::Write { data } => {
                    if data.len() > 64 * 1024 {
                        return Err("Terminal input is too long.".into());
                    }
                    terminal
                        .writer
                        .write_all(data.as_bytes())
                        .map_err(|_| "Terminal closed.")?;
                    terminal.writer.flush().map_err(|_| "Terminal closed.")?;
                }
                Operation::Resize { cols, rows } => terminal
                    .master
                    .resize(PtySize {
                        cols: cols.clamp(2, 512),
                        rows: rows.clamp(2, 256),
                        pixel_width: 0,
                        pixel_height: 0,
                    })
                    .map_err(|_| "Terminal closed.")?,
                _ => unreachable!(),
            }
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn review_scope_checks_origin_and_path() {
        let origin = Url::parse("http://127.0.0.1:51323").unwrap();
        let id = "rev_12345678-1234-1234-1234-123456789012";
        assert!(review_matches(
            &origin.join(&format!("reviews/{id}/changes")).unwrap(),
            &origin,
            id
        ));
        assert!(!review_matches(
            &origin.join("reviews/other").unwrap(),
            &origin,
            id
        ));
        assert!(!review_matches(
            &Url::parse(&format!("http://localhost:51323/reviews/{id}")).unwrap(),
            &origin,
            id
        ));
    }

    #[test]
    fn pty_carries_explicit_input_and_resizes() {
        let mut terminal = spawn(CommandBuilder::new("/bin/cat")).unwrap();
        terminal
            .master
            .resize(PtySize {
                rows: 40,
                cols: 100,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        assert_eq!(terminal.master.get_size().unwrap().rows, 40);
        terminal.writer.write_all(b"preflight-pty-test\n").unwrap();
        for _ in 0..100 {
            let frame = terminal.output.lock().unwrap().frame(0);
            if String::from_utf8_lossy(&STANDARD.decode(frame.data).unwrap())
                .contains("preflight-pty-test")
            {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        panic!("The native PTY produced no output");
    }
}
