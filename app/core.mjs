import fs from 'node:fs/promises';
import { scanWorkspace } from '../lib/challenges.mjs';
import { AppError, hash, inspectFile, relativeName, safePath } from '../lib/files.mjs';
import { privateHashes, publicIssues } from '../lib/leaks.mjs';

function checkArchivePaths(targets) {
  for (const target of targets) {
    const parts = target.split('/');
    for (let i = 1; i < parts.length; i++) {
      if (targets.has(parts.slice(0, i).join('/'))) {
        throw new AppError('Selection creates a file/directory conflict.');
      }
    }
  }
}

async function planArchive(challenge, root, kind, selected, flags, issues) {
  if (!Array.isArray(selected) || selected.length > 30000) {
    throw new AppError('Invalid file selection.');
  }
  if (!selected.length) return null;

  const known = new Map(challenge.files.map((file) => [file.path, file]));
  const privateFiles =
    kind === 'public' ? await privateHashes(root, challenge.files) : new Set();
  const targets = new Set();
  const files = [];
  for (const source of [...new Set(selected)].sort()) {
    const meta = known.get(source);
    if (meta?.type !== 'file')
      throw new AppError(`Unavailable file or symlink: ${source}`);
    const info = await inspectFile(
      await safePath(root, source),
      kind === 'public' ? flags : [],
    );
    const target = source.startsWith(`${kind}/`) ? source.slice(kind.length + 1) : source;
    relativeName(target);
    if (targets.has(target)) throw new AppError(`Archive path collision: ${target}`);
    targets.add(target);

    if (kind === 'public') {
      issues.push(...publicIssues(challenge.id, source, target, info, privateFiles));
    }
    files.push({
      source,
      path: `${challenge.name}/${target}`,
      size: info.size,
      sha256: info.sha256,
      mode: meta.executable ? '0755' : '0644',
    });
  }
  checkArchivePaths(targets);
  return {
    challenge: challenge.id,
    name: challenge.name,
    kind,
    files,
    bytes: files.reduce((sum, file) => sum + file.size, 0),
    script: `pack-${kind}`,
  };
}

export async function makePlan(root, request) {
  const selections = request?.selections;
  if (!Array.isArray(selections) || !selections.length || selections.length > 300) {
    throw new AppError('Select between 1 and 300 challenges.');
  }

  const { config, challenges, flags } = await scanWorkspace(root);
  const known = new Map(challenges.map((challenge) => [challenge.id, challenge]));
  const jobs = [];
  const issues = [];
  const names = new Set();
  for (const selection of selections) {
    if (!selection || typeof selection !== 'object' || Array.isArray(selection)) {
      throw new AppError('Invalid challenge selection.');
    }
    const challenge = known.get(selection.id);
    if (!challenge) throw new AppError('Unknown or repeated challenge.');
    known.delete(selection.id);
    if (names.has(challenge.name))
      throw new AppError('Selected challenges must have unique names.');
    names.add(challenge.name);
    issues.push(
      ...challenge.issues.map((issue) => ({ ...issue, challenge: challenge.id })),
    );

    const directory = await safePath(root, challenge.id);
    const previousCount = jobs.length;
    for (const kind of ['public', 'private']) {
      const job = await planArchive(
        challenge,
        directory,
        kind,
        selection[kind] ?? [],
        flags,
        issues,
      );
      if (job) jobs.push(job);
    }
    if (jobs.length === previousCount) {
      throw new AppError(`No files selected for ${challenge.id}.`);
    }
  }

  const scripts = [];
  const scriptNames = new Set([...jobs.map((job) => job.script), 'util/pack-common']);
  for (const name of scriptNames) {
    scripts.push({
      path: name,
      sha256: hash(await fs.readFile(await safePath(root, name))),
    });
  }
  const plan = {
    config,
    flagFingerprint: hash(flags.slice().sort().join('\0')),
    jobs,
    issues,
    scripts,
    bytes: jobs.reduce((sum, job) => sum + job.bytes, 0),
  };
  return {
    ...plan,
    fingerprint: hash(JSON.stringify(plan)),
    blocked: issues.some((issue) => issue.severity === 'error'),
  };
}

export function diffFiles(current, previous) {
  const a = new Map(current.map((f) => [f.path, f])),
    b = new Map(previous.map((f) => [f.path, f]));
  return {
    added: [...a.keys()].filter((p) => !b.has(p)),
    removed: [...b.keys()].filter((p) => !a.has(p)),
    modified: [...a.keys()].filter(
      (p) =>
        b.has(p) &&
        (a.get(p).sha256 !== b.get(p).sha256 || a.get(p).mode !== b.get(p).mode),
    ),
  };
}
