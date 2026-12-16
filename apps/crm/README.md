# Twenty CRM

[Twenty](https://twenty.com) (open-source CRM), packaged as a TrueNAS app.

| Service | Image | Role | State on `tank/apps/crm/` |
|---|---|---|---|
| `server` | `twentycrm/twenty` | web UI + API on port 3000; runs DB migrations at start | `storage/` (uploaded files) |
| `worker` | `twentycrm/twenty` | background jobs (sync, emails, cron) | `storage/` |
| `db` | `postgres:16` | database | `postgres/` |
| `redis` | `redis:7` | job queue + cache (append-only file on) | `redis/` |

All four containers run as 568:568 (`apps`) with all capabilities dropped. There are no
docker volumes: back up or snapshot the `tank/apps/crm` dataset and you have everything.

## Setup

1. `cp apps/crm/.env.example apps/crm/.env` and fill in:
   - `PG_DATABASE_PASSWORD`: `openssl rand -hex 32`
   - `ENCRYPTION_KEY`: `openssl rand -base64 32`
   - `SERVER_URL`: the URL people open the CRM at (must match, or login redirects break)
2. `bin/sim init` (creates `tank/apps/crm/{postgres,redis,storage}` with the right owner)
3. `bin/sim crm up -d`, wait for `server` to be healthy (first start takes about a minute
   while it creates the database), then open http://localhost:3000 and create the workspace.

On the first start, the server and Postgres logs show some
`relation "core..." does not exist` errors before the migrations run. Twenty checks the
empty database before creating its tables, so these are harmless.

## Day to day

```bash
bin/sim crm ps
bin/sim crm logs -f server
bin/sim crm down          # data stays on the dataset
bin/sim crm pull && bin/sim crm up -d    # after changing TAG in .env (back up first: upgrades migrate the DB)
```

Other visis services reach it at `http://host.docker.internal:3000` in the sim. On
TrueNAS, use the NAS address and port 3000.

## Deploying to TrueNAS

1. Create the dataset `tank/apps/crm` (Apps preset) with folders `postgres`, `redis` and
   `storage`, all owned by `apps:apps` (568), mode 770.
2. Create a production env file, e.g. `apps/crm/.env.truenas` (gitignored), with
   **new** secrets and `SERVER_URL` set to the NAS address (e.g. `http://truenas.local:3000`).
3. `bin/sim crm export --env-file apps/crm/.env.truenas` → Apps → Discover → ⋮ →
   Install via YAML.

`ENCRYPTION_KEY` encrypts stored credentials (mail/calendar connections). Keep it with
your backups. If you change it, put the old value in `FALLBACK_ENCRYPTION_KEY`.
