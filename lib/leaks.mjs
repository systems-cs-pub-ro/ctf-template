import { inspectFile, safePath } from './files.mjs';

function suspicious(name) {
  return name
    .split('/')
    .some(
      (part) =>
        /^(sol|\.git|\.env(?:\..*)?|__pycache__|flag)$/i.test(part) ||
        /(?:\.py[co]|\.sw[op]|\.bak|\.backup|\.orig|\.tmp|~)$/i.test(part) ||
        /^#.*#$/.test(part),
    );
}

export async function privateHashes(root, files) {
  const hashes = new Set();
  for (const file of files) {
    if (file.type === 'file' && file.size > 0 && file.path.startsWith('private/')) {
      const { sha256 } = await inspectFile(await safePath(root, file.path));
      hashes.add(sha256);
    }
  }
  return hashes;
}

export function publicIssues(challenge, source, target, info, privateFiles) {
  const issues = [];
  function add(code, message) {
    issues.push({ severity: 'error', code, challenge, message });
  }
  if (suspicious(source) || suspicious(target)) {
    add('sensitive-path', `Sensitive file in public selection: ${source}.`);
  }
  if (
    source.startsWith('private/') ||
    (info?.size > 0 && privateFiles.has(info.sha256))
  ) {
    add('private-leak', `Private content in public selection: ${source}.`);
  }
  if (info?.flagMatches.length) {
    add('flag-leak', `A project flag appears in ${source}.`);
  }
  return issues;
}

export async function checkPublicDirectory(root, challenge, flags) {
  const privateFiles = await privateHashes(root, challenge.files);
  const issues = [];
  for (const file of challenge.files) {
    if (!file.path.startsWith('public/')) continue;
    if (file.type !== 'file' && file.type !== 'directory') {
      issues.push({
        severity: 'error',
        code: 'unsupported',
        challenge: challenge.id,
        message: `Unsupported public entry: ${file.path}.`,
      });
      continue;
    }
    const info =
      file.type === 'file'
        ? await inspectFile(await safePath(root, file.path), flags)
        : null;
    issues.push(
      ...publicIssues(challenge.id, file.path, file.path.slice(7), info, privateFiles),
    );
  }
  return issues;
}
