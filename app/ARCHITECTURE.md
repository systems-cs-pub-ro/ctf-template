# CTF Author architecture

The browser loads static JavaScript, HTML, and CSS. The Node.js server authenticates
requests and dispatches them through a route table. Docker mounts the workspace at
`/workspace` and publishes its HTTP port on loopback by default. Batch dates use UTC
unless `CTF_TIMEZONE` is set.

| Component                                         | Responsibility                                                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `lib/challenges.mjs`, `lib/leaks.mjs`             | Read literal assignments from `config`, validate challenges, and scan selected public entries. The CLI and web server share these modules. |
| `app/server.mjs`, `app/auth.mjs`, `app/http.mjs`  | Route requests, manage sessions, validate POST requests, and serve static files and downloads.                                             |
| `app/core.mjs`, `app/workspace.mjs`               | Plan, create, and verify archive batches. Track operations, logs, and undo.                                                                |
| `app/imports.mjs`, `app/scripts/extract.py`       | Stage and inspect archive or directory uploads before publishing them.                                                                     |
| `pack-public`, `pack-private`, `util/pack-common` | Package staged files with GNU tar.                                                                                                         |

## API

The static assets, health endpoint, and login are public. Other endpoints require an
HttpOnly SameSite=Strict session cookie. Sessions expire after 12 hours or a server
restart. POST requests require `X-CTF-Request: 1` and validate the Origin header when
present. Uploads use `application/octet-stream`. Other POST requests use JSON.

| Method | Route                                                             | Input or result                                                                                 |
| ------ | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| GET    | `/api/health`, `/api/session`                                     | Service and session status                                                                      |
| POST   | `/api/login`, `/api/logout`                                       | Start a session with `{token}` or end it                                                        |
| GET    | `/api/challenges`                                                 | Challenge inventory, validation issues, and selection defaults                                  |
| POST   | `/api/preview`                                                    | `{selections:[{id,public,private}]}` returns planned files, scripts, checks, and a review token |
| POST   | `/api/pack`                                                       | `{token}` publishes the reviewed batch                                                          |
| POST   | `/api/import/start`                                               | `{kind,category,name}` creates an upload token                                                  |
| POST   | `/api/import/upload?token=...&path=...`                           | Upload one binary file or archive                                                               |
| POST   | `/api/import/review`, `/api/import/confirm`, `/api/import/cancel` | `{token}` reviews, publishes, or discards the upload                                            |
| GET    | `/api/batches`, `/api/history`, `/api/logs`                       | List batches, operations, or recent log events                                                  |
| GET    | `/api/inspect?path=...`, `/api/download?path=...`                 | Inspect an archive or download a batch file                                                     |
| POST   | `/api/check`                                                      | `{folder}` checks each archive against its manifest                                             |
| POST   | `/api/delete`, `/api/challenge/delete`                            | Move a generated `{path}` or challenge `{id}` to trash                                          |
| POST   | `/api/undo`                                                       | `{id}` reverses a recorded operation                                                            |

Errors use `{error}`. A stale preview or concurrent mutation returns `409`. A
validation error or leak that blocks packaging returns `422`.

## Batches and storage

A preview expires after 15 minutes. Packaging rebuilds its plan to detect changes and
verifies the contents of staged files and scripts before using them. The Bash
packers receive staged copies. They do not execute Makefiles or imported scripts.
The public checks match exact flag bytes, including in binary files. Encoded flags
such as Base64, nested archives, and partial copies of private files require manual
review.

A single rename publishes the completed batch under `Challenges/<date>/`. Later
batches on the same day add a UTC time and operation ID to that directory name. Each
batch contains public and private output directories, `manifest.json`, and
`checksums.txt`. A manifest includes the batch ID, archive paths, script hashes, warnings,
checksums, and each archived file's source, path, size, mode, and SHA-256. It may
include private names and paths and is intended for authors.

Checksum checks compare the archive bytes with the original hashes and persist
their status in `.ctf-author/checks/`. The inspector compares file paths, hashes,
and executable bits with the previous archive.

## Imports, history, and recovery

Uploads are held under `.ctf-author/imports/` until confirmation. The importer
rejects traversal paths, links, special files, and conflicting paths. It limits
uploads to 256 MiB per file and archives to 10,000 entries and 1 GiB when expanded.
Cancel removes the staged upload. Pending imports expire after an hour.

The server serializes workspace mutations. It records moves in
`.ctf-author/operations/` before applying them, then marks each operation done.
Startup reconciles pending records with their source and destination paths. A
failed or interrupted archive build can leave temporary files under
`.ctf-author/build/`, outside the published batches.

The log in `.ctf-author/events.jsonl` contains one JSON event per line. Deleted
items move to `.ctf-author/trash/`. Undo restores an item when its parent exists
and its original path is free. The application preserves the trash across restarts.
