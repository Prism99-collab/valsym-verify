# Security detail: hosting, cloud and CI/CD

## Transport
- HTTPS only, HTTP redirects to HTTPS, HSTS, TLS 1.2 or newer, certificates renewed automatically, no mixed content.

## DNS and domains
- No CNAME pointing at a deleted Heroku, Vercel, S3 or GitHub Pages resource (subdomain takeover: BLOCKER). SPF, DKIM and DMARC on the sending domain.

## Cloud accounts
- Each person and service has its own identity with least-privilege roles; no long-lived access keys where OIDC or workload identity works; billing alerts and budget caps.
- Only ports 80 and 443 public; SSH and RDP closed or behind a VPN or bastion; admin panels (database consoles, Grafana, Jenkins) never public.
- Secrets in a secret manager or the platform's encrypted env store, never in images, the repo or CI logs.

## Containers
- Small base images pinned by digest, running as non-root, no secrets in layers, no `--privileged`, no Docker socket mounted. Scan with `trivy image` when installed.

## CI/CD (GitHub Actions and others)
- Third-party actions pinned to a commit SHA; minimal `permissions:` per workflow; no secrets exposed to `pull_request_target` or fork pull requests; no `${{ github.event.* }}` placed inside `run:` (script injection: BLOCKER); OIDC to the cloud instead of stored keys.
- Deploy keys and tokens scoped to one repo.

## Environments
- Production, staging and development separated (accounts or projects, data, secrets). Preview deployments protected or without real data. Local code never points at the production database.

## Monitoring and response
- Errors and logs collected with personal data scrubbed; alerts on failed-login spikes, 5xx spikes, new admin users and cost spikes.
- A written way to roll back a release, rotate every secret and restore a backup.

## Edge
- CDN or WAF rules on login and API routes when the host offers them; the origin accepts traffic only from the CDN.
