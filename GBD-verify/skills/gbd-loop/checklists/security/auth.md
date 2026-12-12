# Security detail: sign-in, sessions and tokens

Prefer a proven provider (Auth.js, Clerk, Supabase Auth, Firebase Auth, Auth0, Cognito, ASP.NET Identity, Django auth). Hand-rolled auth gets every item below.

## Passwords
- Argon2id, bcrypt (cost 12 or more) or scrypt. MD5, SHA or plain text: BLOCKER.
- Minimum 8 characters (12 for admins), at least 64 allowed, paste allowed, breached passwords blocked; no composition rules or forced rotation.
- Login, signup and reset answers never reveal whether an account exists (same message, same timing).
- Lockout or growing delay after repeated failures per account, plus a rate limit per IP.

## MFA
- Offered to everyone, required for admins and staff. TOTP or passkeys first, SMS only as a fallback. Recovery codes hashed and single-use. MFA checked on every login path (API, mobile, SSO, "remember me").

## Password reset and magic links
- Token of at least 128 random bits, stored hashed, single-use, expires within 30 to 60 minutes, invalidated when a new one is issued or the password changes.
- The reset link is built from a fixed base URL, never from the `Host` header.
- After a reset: other sessions ended, an email sent.

## Sensitive changes
- Changing email, password, MFA or payout details, or deleting the account, needs re-authentication and a notice to the old email.

## Sessions and cookies
- Session id regenerated at login and on privilege change. Cookie `HttpOnly; Secure; SameSite=Lax` (Strict for admin), `__Host-` prefix when possible, no wider `Domain` than needed.
- Idle timeout and an absolute lifetime; logout deletes the server-side session.
- CSRF protection on state changes with cookie auth.

## JWT
- Signature always verified with a fixed algorithm list (reject `none`, block HS/RS confusion); `exp`, `iss` and `aud` checked; secret of 256 bits or more from the environment; access tokens of 15 minutes or less; refresh tokens rotated with reuse detection and stored server-side so they can be revoked. Nothing sensitive in the payload: it is only base64.

## OAuth and SSO
- `state` and PKCE on every flow; `redirect_uri` matched exactly (no wildcards, no open redirects); ID token signature, `aud` and `nonce` verified; accounts linked only on verified emails; minimal scopes.

## Authorization model
- Roles and permissions checked on the server for every request, default deny, tenant id taken from the session and never from the request.

## API keys issued to users
- Shown once, stored hashed, prefixed so scanners can spot them, scoped, revocable, with a last-used time.
