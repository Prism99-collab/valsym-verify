# Security detail: API and back end

## Access control
- **Object ownership (IDOR / BOLA):** every handler that takes an id loads the object scoped to the caller. Look for `findById(req.params.id)` or `get(id)` with no owner filter. On private data: BLOCKER.
- **Function-level auth:** the role is checked per route on the server, including routes the UI never calls (`/api/internal`, `/export`, `/bulk`, GraphQL mutations). Default deny through middleware.
- **Mass assignment:** never `Model.update(req.body)`; pick the allowed fields.
- **Data exposure:** responses return only the fields needed; no password hashes, tokens, internal ids or other users' emails.

## Injection
- **SQL:** parameters or the ORM only. Look for template strings or `+` building `SELECT|INSERT|UPDATE|DELETE`, `raw(`, `$queryRawUnsafe`, `execute(f"`, `.format(` in SQL. BLOCKER.
- **NoSQL:** reject objects where strings are expected (`{"$ne": null}`); no `$where`; cast types.
- **OS command:** no `exec`, `system`, `spawn(..., {shell: true})`, `subprocess(..., shell=True)` or `Process.Start` with user input. Argument arrays plus an allow-list. BLOCKER.
- **Templates:** never render user strings as templates (Jinja, Handlebars, EJS).
- **Path traversal:** resolve the user-given name, then check it stays inside the root (`path.resolve(root, name).startsWith(root + sep)`).
- **XML:** external entities and DTDs disabled.
- **Deserialization:** no pickle, `yaml.load` (use `safe_load`), BinaryFormatter, Java native serialization or `node-serialize` on untrusted data.
- **Header and log injection:** strip `\r\n` from values put in headers or logs.

## Server-side request forgery
- User-supplied URLs: `https` only, DNS resolved, private, loopback, link-local, CGNAT and metadata ranges blocked (IPv4 and IPv6), checked again after each redirect, with timeouts and size caps. Cloud metadata reachable: BLOCKER.

## Limits
- Rate limits per IP and per user or key; a body size limit; pagination with a maximum page size; timeouts on outbound calls; GraphQL depth and complexity limits, introspection off in production; batch endpoints capped; regexes on user input checked for catastrophic backtracking.
- Expensive or paid endpoints (AI, SMS, email, PDF) have per-user quotas and spend alerts.

## Webhooks and integrations
- Signature verified (HMAC, constant-time compare), timestamp within about 5 minutes, event ids stored to block replays, quick response with processing done afterwards.
- Outbound API keys scoped to the minimum, different per environment.

## Business logic
- Price, discount, tax, stock and limits computed on the server. Coupons and balances updated in a transaction or with an atomic update. Idempotency keys on payment and order creation. A workflow cannot skip a step (pay, then confirm).

## Errors and inventory
- Generic error bodies, no stack traces, the same answer for "no such user" and "wrong password". Correct `Content-Type`; JSON responses never served as HTML.
- Every endpoint has a known auth requirement. Old versions (`/v1`) removed or held to the same checks; test endpoints not in production.

## Serverless and edge
- Each function has its own least-privilege role; env secrets never returned in errors; function URLs not public unless meant to be; auth middleware runs on every path.
