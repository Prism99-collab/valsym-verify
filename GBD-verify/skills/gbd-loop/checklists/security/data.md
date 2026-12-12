# Security detail: database and storage

## Access
- The database is not reachable from the internet (private network, or an IP allow-list plus TLS). Default ports open to `0.0.0.0/0`: BLOCKER.
- The app connects with a least-privilege user (CRUD on its own schema, no superuser, no `DROP` or `ALTER` at runtime). Migrations run with a separate user.
- Different credentials per environment; production data never copied to development without masking.

## Databases the client talks to directly
- **Supabase:** Row Level Security enabled on every table in exposed schemas, with policies using `auth.uid()`; the `service_role` key never in the client; storage buckets private unless meant to be public. A table without RLS: BLOCKER.
- **Firebase:** Firestore, Realtime Database and Storage rules never `allow read, write: if true`, and never only `request.auth != null` for private data; scope rules to `request.auth.uid == resource.data.ownerId`; App Check on.
- **Others (Appwrite, PocketBase, Hasura):** per-row permissions, admin secret on the server only.

## Queries
- Parameterized queries or the ORM only; every raw query reviewed. Limits on every list query; no unbounded `SELECT *` returned to clients.

## Migrations
- A migration that drops a column or table, or deletes rows, has a backup or a soft-delete step first, and a down step or a written way back. Missing: MAJOR (BLOCKER when user data is lost).

## Protection
- Encryption at rest confirmed; TLS in transit with certificate checks.
- Very sensitive fields (national ids, health, bank details) get field-level encryption or tokenization. Never store full card numbers or CVV.
- Reset tokens and API keys stored hashed; third-party OAuth tokens encrypted.

## Privacy
- Collect only what is needed, with retention periods and a way to export or delete a user's data on request.
- Personal data never in logs, URLs, analytics events or error trackers.

## Backups
- Automated daily backups (point-in-time for production), encrypted, in a separate account or region, restore tested. Backup files never in the web root or a public bucket.

## Object storage (S3, GCS, Azure Blob, R2)
- Public access blocked at account level; public assets in their own bucket; short-lived signed URLs for private files; no anonymous listing.
