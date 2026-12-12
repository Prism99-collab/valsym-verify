# Security detail: desktop apps (Electron, Tauri, .NET, native)

## Electron
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true` on every window and webview. Otherwise: BLOCKER.
- The preload exposes a few narrow functions through `contextBridge`, never `ipcRenderer` itself; every `ipcMain.handle` validates its arguments and checks the sender.
- `shell.openExternal` only for `https:` URLs from an allow-list; `will-navigate` and `setWindowOpenHandler` block unexpected navigation; a strict CSP; no remote content in a privileged window.

## Tauri
- Minimal capabilities (fs, shell and http scopes), a CSP, commands that validate input, an updater with a signature key.

## Windows, .NET and native
- No `Process.Start` or `ShellExecute` with user-controlled strings; no BinaryFormatter; DLLs loaded from full paths, never the current folder.
- Runs as a normal user; only a small helper elevates, and only when needed. No writes to Program Files, HKLM or startup unless the user chose it.
- Local IPC (named pipes, localhost HTTP or WebSocket servers) is authenticated and bound to 127.0.0.1; local web servers check the Origin, because any website can call localhost.
- Secrets stored with DPAPI or Windows Credential Manager (macOS Keychain, libsecret on Linux), never in plain config files in AppData.

## Distribution and updates
- Code signed; signing keys never in the repo or CI logs.
- Auto-update over HTTPS and with the signature or hash checked before install. An unverified update: BLOCKER (anyone on the network, or whoever takes over the update URL, runs code on every user's machine).
- The installer leaves no world-writable folders; uninstall removes stored secrets.

## Data
- Local databases with sensitive data are encrypted; logs and crash dumps contain no tokens; telemetry is opt-in.
