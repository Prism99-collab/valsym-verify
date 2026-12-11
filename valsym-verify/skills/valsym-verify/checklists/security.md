# Security pass (changed code only)

A confirmed secret or injection is always BLOCKER.

- **Secrets:** keys, tokens, passwords in code, config or logs; a committed `.env`. Show only the first 4 characters.
- **Dependencies (ship mode, or a manifest changed):** results of `commands.audit`. High or critical in a runtime dependency: BLOCKER; moderate: MAJOR. New packages with very few downloads or a name one letter off a popular one: MAJOR.
- **Injection:** SQL built by string concatenation or interpolation; shell, `exec`, `spawn` with `shell: true`, `Process.Start` with user input; `eval`, `new Function`; `innerHTML`, `dangerouslySetInnerHTML`, `v-html` with untrusted data; file paths built from user input without normalising and checking the root; unsafe deserialization (pickle, BinaryFormatter, yaml.load).
- **Auth and access:** new routes, IPC handlers or tools with no auth or permission check; CORS `*` with credentials; admin actions without a role check; tokens in URLs or query strings.
- **MCP servers:** tools that run shell commands or touch files with no allow-list or root check; tool results passed on as instructions (prompt injection); one tool that can do far more than its name says.
- **Windows apps:** update downloads over HTTP, or without a hash or signature check; running elevated without need; writes to Program Files, the registry or startup without the user choosing it; DLLs loaded from the current folder.
- **Data:** secrets or personal data in logs or telemetry; HTTP where HTTPS belongs; TLS certificate checks turned off.
