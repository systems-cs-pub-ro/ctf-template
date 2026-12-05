# CTF Name

The CTF (Capture the Flag) Template helps authors build, check, package, and deploy
challenge files for a contest.

Challenges are grouped into category directories listed in `config`. Edit the
categories, the archive timestamp, and the expected flag prefix for your event.

```bash
categories="crypto exploit misc reverse web sample"
tar_mtime="2016-09-01"
flag_prefix="OWASPCTF"
```

## Creating a Challenge

Create a directory under its category, following the layout in
[`sample/piece_of_pie/`](sample/piece_of_pie/).

```text
sample/piece_of_pie/
├── README.md
├── flag
├── public/
├── sol/
└── src/
    └── Makefile
```

- `README.md` describes the challenge, hints, score, vulnerability, solution, and
  deployment environment.
- `flag` contains a unique, nonempty flag, such as `OWASPCTF{example}`.
- `src/` contains the build files. Its Makefile needs `clean` and `public`
  targets and may include a `private` target.
- `sol/` contains the author's solution.
- `public/` contains the files distributed to participants.
- An optional `private/` contains files for the contest infrastructure.

### Checking a Challenge

Run the checker with Node.js 22 or later. Specify challenge paths or category names.
With no arguments it checks all configured challenges. GitHub Actions checks
`sample/` on pushes and pull requests.

```bash
./check-challenge sample
./check-challenge sample/piece_of_pie
```

The checker validates the layout, Makefile targets, README sections, flag format, and
duplicate flags. It reports exact flag bytes in public files, sensitive paths such as
`sol/`, `.git/`, and `.env`, and exact copies of nonempty files from the same
challenge's `private/` directory. Missing README sections are warnings. Errors
produce a nonzero exit status.

The scanner does not decode flags encoded with Base64 or other transformations. It
does not unpack nested archives or detect partial copies of private files. Review
public artifacts for these cases before publishing.

## Packing a Challenge

Use Bash, GNU tar, GNU coreutils, and Make for the template scripts. Pass one or more
challenge paths, or omit them to process all configured categories. Explicit relative
paths resolve from the calling directory first and then from the repository. The
configuration is loaded from the repository.

```bash
./make-src sample/piece_of_pie
./public-src sample/piece_of_pie
./check-challenge sample/piece_of_pie
./pack-public sample/piece_of_pie
```

`make-src` runs the default build target. `clean-src`, `public-src`, and
`private-src` run the corresponding Makefile targets. `pack-public` and
`pack-private` package the respective directories into `<challenge>_<md5>.tar` in
the calling directory. Keep public and private distributions separate.

Both packers use the same fixed timestamp, sorted entries, numeric owner and group
`0:0`, and normalized permissions. Given the same entries, file content, and
executable bits, they generate the same archive with GNU tar. These changes affect
the tar headers and may reorder entries compared with the original packers. Keep
the published checksum for an existing download and publish a new checksum for
any regenerated archive. MD5 here identifies archive content and is also part of
the filename. The web interface records SHA-256 as well.

## Author Web Interface

Start Docker Engine or Docker Desktop with the Compose plugin. On Debian and Ubuntu,
`./install.sh` reads `apt-packages.txt` and builds the application image.

```bash
./run.sh
./stop.sh
```

Open `http://127.0.0.1:8080` and sign in with the token printed by `run.sh`.
Re-running the script asks before recreating an existing instance. The workspace,
token, archives, and logs persist across restarts.

The published port binds to `127.0.0.1` by default. You can set `CTF_PORT` to change
the port, `CTF_BIND` to an explicit LAN address for LAN access, and `CTF_TIMEZONE`
to change batch dates from UTC. Use `CTF_WORKSPACE` to point to a different
checkout of this template.

- **Challenges:** Select a challenge and adjust its public and private file lists.
  Review the planned archive contents and validation results before creating it.
  An empty private selection generates no private archive.
- **Import:** Upload a folder or a ZIP or TAR archive. Choose a category, review its
  files, and confirm the import. Existing challenges are protected from overwrites.
- **Archives:** Review batches in `Challenges/`, including manifests and checksums.
  Use **Check** to recalculate both hashes, or inspect the archive and compare it with
  the previous batch.
- **History & undo:** Restore deleted challenge folders, archives, and batches, or
  undo a batch creation or import. The local log is in `.ctf-author/events.jsonl`.

For the API, manifest, and storage layout, see [Architecture](app/ARCHITECTURE.md).

## Deploying a Challenge

Deploy private challenge files to the contest infrastructure and distribute the
public archives separately. Provide the required environment and deployment steps in
each challenge README. The `util/` directory contains the original template's setup
helpers. The sample expects the flag at `/home/ctf/flag`.
