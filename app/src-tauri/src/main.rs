#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Write};
use std::path::Path;
use std::process::{ChildStdin, Command, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

// Runs from the repository for now. Installers will need to ship the bridge as one program.
const BRIDGE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../bridge/src/main.ts");

/// Input of the bridge, or None if it could not be started.
struct Bridge(Mutex<Option<ChildStdin>>);

#[tauri::command]
fn bridge_send(command: serde_json::Value, bridge: State<Bridge>) -> Result<(), String> {
    let mut stdin = bridge.0.lock().unwrap();
    let stdin = stdin.as_mut().ok_or("The bridge is not running")?;
    writeln!(stdin, "{command}").map_err(|error| error.to_string())
}

/// Starts the bridge and forwards every line it prints to the window.
/// It exits by itself when its input closes, so it never outlives the app.
fn start_bridge(app: AppHandle, data_dir: &Path) -> std::io::Result<ChildStdin> {
    let mut command = Command::new("node");
    command
        .arg(BRIDGE)
        .arg(data_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = command.spawn()?;
    let stdin = child.stdin.take().expect("stdin is piped");
    let stdout = child.stdout.take().expect("stdout is piped");
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let _ = app.emit("bridge-message", line);
        }
        let _ = app.emit("bridge-closed", ());
        let _ = child.wait();
    });
    Ok(stdin)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app.path().app_local_data_dir()?.join("chats");
            let stdin = start_bridge(app.handle().clone(), &data_dir)
                .inspect_err(|error| eprintln!("Could not start the bridge: {error}"))
                .ok();
            app.manage(Bridge(Mutex::new(stdin)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![bridge_send])
        .run(tauri::generate_context!())
        .expect("error while running GroupMind");
}
