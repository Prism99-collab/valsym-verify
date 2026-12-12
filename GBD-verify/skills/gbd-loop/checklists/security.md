# Security pass (changed code; whole repo in ship mode)

Severity: exploitable now or with some conditions (leaked secret, injection, missing auth or ownership check, XSS, SSRF, open database, unsigned update) = BLOCKER. A missing layer of defence (no CSP, verbose errors, no rate limit on a form that sends email) = MAJOR. Hardening (version headers, missing SRI) = MINOR. Unsure between two levels: take the higher and say why.

First list for yourself the entry points the diff touches (routes, API handlers, forms, uploads, webhooks, IPC, MCP tools, deep links) and who can call each (public, signed-in user, admin). Access control and business logic are where scanners fail, so spend most of the review there.

## Secrets and config
- No secret in source, config, logs, URLs, client bundles or app binaries. Client env prefixes (`NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`, `EXPO_PUBLIC_`, `PUBLIC_`) hold public values only. Show only the first 4 characters.
- `.env` files ignored and never committed; `.env.example` holds placeholders; no hard-coded fallback secret (`|| "devsecret"`); the app fails fast when a required secret is missing.
- A leaked secret is fixed by rotating it at the provider. Deleting it from the code is not enough: it stays in git history. Say so in the finding.

## Access
- Every non-public route, API handler, IPC handler or tool checks the session on the server, default deny. Hiding a button is not access control.
- Admin actions check the role on the server, on every request.
- Ownership: every read, update or delete of a record checks that it belongs to the caller or their org (`WHERE id = ? AND owner_id = <session user>`). A user or org id taken from the request instead of the session: BLOCKER.
- Mass assignment: no `update(req.body)`. Fields like `role`, `isAdmin`, `balance`, `ownerId`, `verified` never come from the client.
- CSRF: state changes with cookie auth need SameSite cookies plus a token or an Origin check. Nothing changes state on GET.

## Input and output
- Server-side schema validation on every input (body, query, params, headers, files), unknown fields rejected. Client validation is only for the user's convenience.
- Injection: SQL or NoSQL built from strings (`$where`, `{"$ne": …}` objects), shell (`exec`, `shell: true`, `os.system`, `Process.Start` with input), template rendering of user text, `eval` / `new Function`, file paths from input (resolve, then check the root), XML with external entities, unsafe deserialization (pickle, `yaml.load`, BinaryFormatter).
- XSS: `innerHTML`, `dangerouslySetInnerHTML`, `v-html`, `document.write` with untrusted data unless sanitized (DOMPurify); user URLs checked for `javascript:`; Markdown rendered without raw HTML.
- SSRF: a user-given URL the server fetches blocks private, loopback, link-local and metadata addresses (`169.254.169.254`) after DNS resolution and on every redirect.
- Uploads: size limit, type checked by content not extension, random names, stored outside the web root, served as attachments; SVG and HTML never rendered inline.
- Errors: generic messages to users, details to logs. An error inside an auth check denies.

## Abuse and money
- Rate limits on login, signup, password reset, OTP, contact forms and paid endpoints (AI, SMS, email), per IP and per account.
- Prices, discounts, quantities, limits and roles computed on the server; payment and order creation idempotent; balances and coupons updated atomically.
- Webhooks: signature verified with a constant-time compare, timestamp checked, replayed event ids rejected.

## Transport and data
- HTTPS only; certificate checks never turned off; no update or download over HTTP, and none without a hash or signature check.
- CORS: an exact allow-list; never reflect the request Origin; never `*` with credentials; no `null` origin.
- Passwords: Argon2id, bcrypt (cost 12+) or scrypt, or a proven auth provider. MD5, SHA-1, plain SHA-256 or plain text: BLOCKER.
- Sessions: cookies `HttpOnly`, `Secure`, `SameSite`; session id rotated at login; JWT signature verified with a fixed algorithm list, `exp`, `iss` and `aud` checked.
- No passwords, tokens, full card numbers or personal data in logs, telemetry, URLs or analytics.
- Debug off in production: no stack traces, debug toolbars, public source maps, seed accounts or `/debug` routes.

## Dependencies (ship mode, or a manifest changed)
- `commands.audit` or osv-scanner: high or critical in a runtime dependency = BLOCKER, moderate = MAJOR, dev-only = MAJOR at most. A runtime or framework past end of life = BLOCKER.
- Every new package: the exact name exists on the registry (AI tools invent names that attackers then register), is not one letter off a popular package, and has real downloads, maintainers and recent releases. Doubtful = MAJOR until checked.

The run also passes the detail files that apply (`security/*.md`). Use them for depth; this list is the minimum.
