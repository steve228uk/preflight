# Hosted and self-hosted deployment

Both deployments use the root Dockerfile and PostgreSQL. The local application remains independent and uses SQLite.

## Configuration

Copy `.env.example` to `.env`, supply a public HTTPS origin, database password, separate encryption/session secrets, and OAuth application credentials for the enabled forge providers. Generate each secret independently with `openssl rand -hex 32`. Use a hexadecimal database password to avoid URL-escaping problems. Never commit `.env`.

Run `docker compose up --build -d`. The application binds host loopback port 4848; put an HTTPS reverse proxy in front of it. Do not expose PostgreSQL. Restrict the proxy to the configured public hostname. Self-hosted history links must be reachable by intended repository readers.

The server runs as an unprivileged container user. Configure provider OAuth applications for this installation rather than reusing managed-service credentials. Register `${PUBLIC_URL}/auth/github/callback` and `${PUBLIC_URL}/auth/bitbucket/callback` for the respective providers, with no trailing slash on `PUBLIC_URL`.

## Backup and restore

Back up the database and retain the encryption key separately. Without the original encryption key, stored forge credentials cannot be decrypted.

```
docker compose exec -T database pg_dump -U preflight -d preflight -Fc > preflight.dump
```

To restore into an initialized, empty replacement deployment, stop the application, restore the dump, then restart it:

```
docker compose stop preflight
docker compose exec -T database pg_restore -U preflight -d preflight --clean --if-exists < preflight.dump
docker compose up -d preflight
```

Restore only to the intended replacement database: `--clean` replaces its stored data. Confirm login, private review access and a published history link after restoring. Keep backups private because they contain source snapshots and encrypted credentials.

## Operations

Check `/health` after startup and migrations. Preserve PostgreSQL data across upgrades. Deploy the same image used in staging; back up before schema changes. Logs should contain operation IDs and errors, not source code, session tokens or provider credentials.

The current implementation's test record and any unverified deployment or provider behavior belong in `docs/verification.md`. A successful local build is not proof of a managed deployment or live OAuth integration.
