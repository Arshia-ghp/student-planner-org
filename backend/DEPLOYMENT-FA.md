# NavaNote Production Deployment — first VPS target

## What is included

- One Node.js 22 API container.
- One private PostgreSQL 16 container; port 5432 is not published to the internet.
- Caddy as reverse proxy with automatic HTTPS certificates.
- Separate edge and database Docker networks.
- Automatic SQL migrations before the API starts.
- PostgreSQL archive backup and explicit restore procedure.

The current app remains on GitHub Pages during the migration. The API gets its own domain, for example `api.navanote.ir`. For persistent browser login, the web app must later move to a same-site HTTPS origin such as `app.navanote.ir`; the two subdomains are same-site but remain separate origins.

## Minimum first-release target

For a small closed beta, begin with a Linux VPS with at least 2 GB RAM, 1 vCPU and 20 GB SSD. This is a starting point, not a performance guarantee. Run a load test before opening registration publicly; upgrade to 4 GB RAM if PostgreSQL, API memory, or connection pressure requires it.

Do not put real users on a free instance that sleeps, pauses, expires, or lacks a recoverable backup.

## One-time prerequisites

1. A Linux VPS with Docker Engine and the Docker Compose plugin.
2. A domain or subdomain for the API.
3. DNS A record for `api.example.ir` pointing to the server's public IPv4 address.
4. Firewall allows inbound TCP 80 and 443; SSH is restricted to administrator IPs.
5. An approved Ghasedak or Kavenegar OTP template and an active API key.
6. A second storage destination for off-server database backups.

Do not send passwords, API keys, SSH private keys, or generated secrets in chat or Git.

## Initial server setup

Copy this backend folder to the VPS through a private deployment method. In `backend/`:

```bash
cp .env.production.example .env.production
chmod 600 .env.production

# Generate three independent values. Paste them into the three matching
# variables in .env.production using a local secure editor.
openssl rand -hex 32
openssl rand -hex 32
openssl rand -hex 32
```

Set `API_DOMAIN`, `ACME_EMAIL`, PostgreSQL credentials, CORS origins, the two independent application secrets, and the selected SMS provider values. Keep `WEB_SESSION_COOKIE_ORIGIN` empty while using GitHub Pages. After the custom web origin is live and included exactly in `CORS_ORIGINS`, set it to `https://app.navanote.ir`. `POSTGRES_PASSWORD` is hex so it is safe inside the PostgreSQL connection URL.

Do not use `DATABASE_SSL=require` for the private container-to-container PostgreSQL connection. The database network is internal to Docker and does not publish port 5432.

## Deploy

```bash
docker compose --env-file .env.production -f docker-compose.production.yml config
docker compose --env-file .env.production -f docker-compose.production.yml up -d --build
docker compose --env-file .env.production -f docker-compose.production.yml ps
docker compose --env-file .env.production -f docker-compose.production.yml logs --tail=100 backend
```

The backend applies pending SQL migrations under a PostgreSQL advisory lock, then starts Fastify. If a migration fails, the API container exits rather than serving against an unknown schema.

Check:

```bash
curl --fail https://api.example.ir/health/live
curl --fail https://api.example.ir/health/ready
```

Do not enable the login UI until:
- both health checks return success;
- the CORS origin list matches the real production web origin and Android WebView origin;
- real OTP delivery and expiry/rate-limits pass tests on multiple Iranian mobile networks;
- database backup and restore have both been exercised;
- TLS renewal and host restart behaviour are confirmed.

## Daily database backup

Create a root-owned backup directory and schedule `ops/backup-postgres.sh` daily. Example cron entry:

```cron
17 2 * * * /opt/navanote/backend/ops/backup-postgres.sh >> /var/log/navanote-backup.log 2>&1
```

The script writes a PostgreSQL custom-format archive, sets restrictive file permissions, checks the archive, and retains 14 days locally. **Local backups on the same VPS are not disaster recovery.** Copy each archive to independent off-server object storage and periodically perform a restore drill on a separate database.

Restore is destructive and requires typing `RESTORE`:

```bash
ops/restore-postgres.sh /var/backups/navanote/navanote-YYYYMMDDTHHMMSSZ.dump
```

## Deployment/security boundaries

- Never expose PostgreSQL port 5432 publicly.
- Never commit `.env.production`; it is ignored by Git.
- Never put database credentials, OTP pepper, SMS provider key, or access-token secret in a `VITE_*` variable.
- Keep SSH key-based, disable password SSH after verifying key access, and apply security updates.
- Restrict the firewall to SSH administration, TCP 80 and TCP 443.
- Caddy has the fixed edge IP `172.29.0.2`; `TRUST_PROXY_CIDRS` trusts only `172.29.0.2/32`, not the entire edge network.
- The app continues to use the old Google Apps Script sync until the new API has passed real two-device migration checks.
- Browser refresh tokens use a host-only `__Host-` cookie with `HttpOnly`, `Secure`, `SameSite=Strict`, and `Path=/` only when the request Origin exactly matches `WEB_SESSION_COOKIE_ORIGIN`. Until the custom same-site web origin is configured, the published GitHub Pages build retains its existing memory-only browser session behavior. Android continues to receive rotating refresh tokens for Android Keystore storage.

## Not yet executed

No VPS, domain, SMS balance, or backup bucket has been purchased or configured by this repository change. This folder is the reproducible deployment package; first production rollout still needs real infrastructure credentials and field verification.
