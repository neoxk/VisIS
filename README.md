# visis – Visiokom print-shop information system

visis runs as containers (TrueNAS "apps") on the shop's TrueNAS and works directly on
the NAS datasets: preflight checks on incoming print files, file preparation, automatic
routing to printer hotfolders, a web view of the file system, and the CRM.

Everything is developed and tested locally against a **TrueNAS simulator** first, then
installed on the NAS unchanged.

## Layout

```
visis/
├── bin/sim                 the one command for everything (Python 3, no dependencies)
├── apps/                   what gets deployed to TrueNAS, one folder per app
│   ├── _template/          starting point for a new visis service
│   ├── crm/                Twenty CRM            → apps/crm/README.md
│   └── files/              visis-files: save/list/move files on the datasets → apps/files/README.md
└── sim/                    the simulated NAS (never deployed)
    ├── datasets.conf       pool layout: datasets, folders, SMB shares  ← source of truth
    ├── compose.yaml        SMB service + tools container
    ├── .env.example        simulator settings (copied to sim/.env by `init`)
    ├── samba/  tools/      images: SMB server; init / fixtures / drop / selftest scripts
    └── generated/          written by bin/sim (smb.conf, per-app mount overrides)
```

Outside the repo:

| Where | What |
|---|---|
| `~/visis-sim/mnt/tank/...` | the simulated pool (`SIM_ROOT` in `sim/.env`). Must stay on the WSL ext4 filesystem, not `/mnt/c` or `/mnt/d`: drvfs breaks inotify, ownership and ACLs. |
| `~/visis-sim/fixtures/` | generated test print files + `manifest.json` |

## Storage layout

Defined in `sim/datasets.conf`; the sim and the real NAS must match.

| Path | Kind | SMB share | Purpose |
|---|---|---|---|
| `tank/visiokom` | dataset | | parent of the shop's shared data |
| `tank/visiokom/inbox` (`email/`, `web/`, `operator/`) | dataset | `inbox` | incoming customer files, by source |
| `tank/visiokom/jobs` | dataset | `jobs` | prepared work per job |
| `tank/visiokom/hotfolders` (`large_format/`, `digital/`, `cutter/`, `_errors/`) | dataset | `hotfolders` | printer/RIP hotfolders, plus files that failed routing |
| `tank/visiokom/archive` | dataset | `archive` | finished jobs |
| `tank/apps/visis` | dataset | | private data of visis services |
| `tank/apps/crm` (`postgres/`, `redis/`, `storage/`) | dataset | | all CRM state |

Shared datasets: group `visiokom` (operators) and the `apps` user get read/write on
everything, inherited. App datasets (`tank/apps/*`) belong to `apps` (568) only.

## Getting started (WSL + Docker Desktop)

```bash
bin/sim init        # sim/.env, images, pool layout + ACLs, test fixtures (re-run after editing datasets.conf)
bin/sim up          # simulated SMB service ("\\truenas")
bin/sim selftest    # proves the sim behaves like the NAS (9 checks)
bin/sim status      # containers + dataset tree with file counts
```

CRM (one-time: create `apps/crm/.env`, see `apps/crm/README.md`):

```bash
bin/sim crm up -d   # http://localhost:3000 ; from other containers: http://host.docker.internal:3000
```

File service (one-time: create `apps/files/.env`, see `apps/files/README.md`):

```bash
bin/sim app apps/files up -d --build          # http://localhost:8100/docs
bin/sim app apps/files run --rm --build test  # unit tests + real dataset checks
```

Working on a service:

```bash
bin/sim app apps/_template up -d --build
bin/sim app apps/_template logs -f
bin/sim drop                                      # upload all fixtures over SMB into inbox/operator
bin/sim drop --rate 500 ~/Downloads/big.pdf      # slow upload: file grows while you watch
```

## bin/sim commands

| Command | Does |
|---|---|
| `init` | create `sim/.env`, build images, create/repair the pool layout + ACLs, generate fixtures if missing. Idempotent: never touches existing files. |
| `up` / `down` | start / stop the simulated NAS (SMB) |
| `status` | containers + dataset tree with file counts |
| `selftest` | checks inotify, ownership, ACL inheritance, EXDEV between datasets, SMB case-insensitivity |
| `fixtures` | regenerate test print files + `manifest.json` |
| `drop [SRC…] [--to SHARE/dir] [--rate KBPS] [--gap S]` | upload over SMB like a workstation (default: all fixtures) |
| `shell [--as apps\|operator\|root]` | shell with the pool mounted dataset by dataset |
| `smb [SHARE]` | interactive smbclient |
| `reset [--yes]` | wipe the simulated pool (including CRM data) and re-init |
| `app DIR <compose args…>` | run an app's compose project against the sim |
| `app DIR export [--env-file F]` | print the YAML to paste into TrueNAS |
| `crm <compose args…>` | shortcut for `app apps/crm …` |

## Writing an app

Copy `apps/_template`. Every app follows the TrueNAS app conventions, so the same
`compose.yaml` runs in the sim and on the NAS:

- **Host paths** are `${NAS_ROOT:-}/mnt/tank/...`. On TrueNAS `NAS_ROOT` is unset, so they
  are the real datasets; `bin/sim app` sets it to `SIM_ROOT`.
- **Container paths** for shared data are identical to the NAS paths (`/mnt/tank/...`),
  so paths in logs and databases are real paths. Private app state goes on a
  `tank/apps/<app>` dataset.
- **No docker named volumes.** All state on a dataset, so ZFS snapshots and
  replication cover it.
- **User 568:568** (TrueNAS `apps`), `cap_drop: [ALL]`, `no-new-privileges`.
- **Settings/secrets** in the app's `.env` (gitignored), with a committed `.env.example`.
- **Images** must come from a registry on TrueNAS: it can't build (`export` warns about `build:`).

`bin/sim app` adds one bind mount per child dataset, so a `rename()` between datasets
fails with `EXDEV` exactly as on ZFS: move files across datasets with copy + delete.

## What is simulated

| TrueNAS | Simulator |
|---|---|
| Pool `/mnt/tank/...`, child datasets | `$SIM_ROOT/mnt/tank/...` (ext4 in WSL), layout in `sim/datasets.conf` |
| Datasets are separate filesystems | every dataset is a separate bind mount in app containers → `EXDEV` across datasets |
| Apps run as `apps` 568:568, caps dropped | same |
| SMB shares, operators writing files | Samba container from `datasets.conf` (`share=`), user `operator` (uid 3000, group `visiokom` 3000) |
| Dataset ACLs with inheritance | POSIX default ACLs: share group, apps user and your WSL user get rwx on everything new |
| SMB-preset datasets are case-insensitive | Samba `case sensitive = no` (Foo.pdf overwrites foo.pdf over SMB) |

`$SIM_ROOT/fixtures/manifest.json` lists every generated test file with the issues a
preflight check should report (no bleed, RGB, low-res, unembedded font, CutContour
spot, encrypted, truncated, wrong type, NFD/diacritic names, case collisions,
OS junk files). Use it as the test oracle for the checker.

## Known differences from the real NAS

- **Windows Explorer can't map the sim share**: Windows already uses port 445, so the sim
  publishes 1445. Use `bin/sim drop` / `bin/sim smb`, or drag files into
  `\\wsl.localhost\<distro>\home\<you>\visis-sim\mnt\...` (that writes as your WSL
  user, not over SMB).
- Case-insensitivity only applies through SMB. Files an app writes directly are
  case-sensitive on ext4 but **not** on a TrueNAS SMB dataset.
- NFSv4 ACLs are approximated with POSIX ACLs. No snapshots/`.zfs`, quotas or ZFS
  performance characteristics.
- The pool name `tank` is assumed; if the real pool is named differently, change it in
  `datasets.conf` and the apps' compose files.

## Deploying to TrueNAS

1. **Datasets** – create everything marked `dataset` in `sim/datasets.conf`:
   - `tank/visiokom/*`: **SMB** preset; create the SMB shares named there.
   - `tank/apps/*`: **Apps** (generic) preset, *not* SMB – Postgres needs plain POSIX
     permissions.
   - Folders marked `dir`: create them inside the datasets (Shell or over SMB).
2. **Permissions**
   - Shared datasets: ACL entries for group `visiokom` and user `apps` (568), Modify,
     inherited.
   - App datasets and their folders: owner `apps:apps` (568), mode 770.
3. **Images** – push any image you built to a registry and put its name in `image:`.
4. **Install** – `bin/sim app <dir> export [--env-file <prod env>]`, then
   Apps → Discover → ⋮ → Install via YAML and paste. The YAML contains the
   app's secrets, so don't post it anywhere else.
