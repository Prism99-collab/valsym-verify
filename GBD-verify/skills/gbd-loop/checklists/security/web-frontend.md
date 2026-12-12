# Security detail: web front end

- **XSS sinks:** `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `dangerouslySetInnerHTML`, `v-html`, `[innerHTML]`, `bypassSecurityTrust*`, `eval`, `new Function`, `setTimeout("string")`. Each needs trusted input or DOMPurify. User data reaching one: BLOCKER.
- **URL sinks:** `href`, `src` or `location` set from user data must block `javascript:` and `data:`. Redirect parameters (`?next=`, `?redirect=`) go only to same-origin relative paths: MAJOR if not.
- **CSP:** scripts by nonce or hash, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, `form-action 'self'`. `unsafe-inline` for scripts: MAJOR.
- **Secrets in the bundle:** anything not meant to be public in built output or source maps: BLOCKER. Public source maps on production: MINOR (MAJOR when they hold internal URLs or secrets in comments).
- **Tokens in the browser:** no access or refresh tokens in `localStorage` or `sessionStorage` when an HttpOnly cookie can be used, because any XSS can read storage. Never in URLs.
- **Third-party scripts:** each runs with full page power. Keep the list short; load from fixed versions with Subresource Integrity, or self-host. Tag managers are a supply-chain risk.
- **postMessage:** check `event.origin` against an exact allow-list; send with an explicit target origin, never `*` for sensitive data.
- **Clickjacking:** `frame-ancestors 'none'` or `X-Frame-Options: DENY` on pages with actions.
- **Forms:** payment fields come from the provider's hosted fields or iframe, never your own inputs. Let password managers work; `autocomplete="one-time-code"` for OTP.
- **Client-side checks are convenience only:** every `if (user.isAdmin)` in the front end is mirrored on the server.
- **Service workers:** narrow scope; never cache authenticated API responses where another user could get them.
- **Old libraries:** old jQuery, lodash, moment or AngularJS 1.x carry known XSS issues.
- **Static hosting (Vercel, Netlify, GitHub Pages, S3):** headers set in config (`vercel.json`, `_headers`, `next.config.js` `headers()`), preview deployments protected or not indexed, no `.env` in the published folder.
