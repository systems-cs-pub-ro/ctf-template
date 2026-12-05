import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export const hash = (data, algorithm = 'sha256') =>
  crypto.createHash(algorithm).update(data).digest('hex');
export const id = () => crypto.randomUUID();
export const json = (value) => JSON.stringify(value, null, 2) + '\n';
export async function exists(file) {
  try {
    await fs.lstat(file);
    return true;
  } catch (e) {
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}
export async function atomicJSON(file, value) {
  const tmp = `${file}.${id()}.tmp`;
  await fs.writeFile(tmp, json(value), { mode: 0o600 });
  await fs.rename(tmp, file);
}
export function relativeName(value) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 4096 ||
    value.includes('\\') ||
    /[\x00-\x1f\x7f]/.test(value) ||
    path.posix.isAbsolute(value) ||
    value.split('/').some((p) => !p || p === '.' || p === '..')
  )
    throw new AppError('Invalid path.');
  return value;
}
// Every component is checked, including directories: symlinks never cross workspace boundaries.
export async function safePath(root, relative, { missing = false } = {}) {
  relativeName(relative);
  let current = root;
  const parts = relative.split('/');
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink())
        throw new AppError(`Symlinks are not allowed: ${relative}`);
      if (i < parts.length - 1 && !stat.isDirectory())
        throw new AppError('Invalid directory.');
    } catch (e) {
      if (missing && e.code === 'ENOENT')
        return current + (i < parts.length - 1 ? '/' + parts.slice(i + 1).join('/') : '');
      throw e;
    }
  }
  return current;
}
export async function realDirectory(dir) {
  await fs.mkdir(dir, {
    recursive: true,
    mode: path.basename(dir) === '.ctf-author' ? 0o700 : 0o755,
  });
  const stat = await fs.lstat(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new AppError(`Unsafe directory: ${dir}`);
}
export async function inventory(root, base = '', result = []) {
  const directory = base ? await safePath(root, base) : root;
  const entries = await fs.readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const name = base ? `${base}/${entry.name}` : entry.name;
    // Refuse unusual names that cannot be displayed or passed to tools safely.
    try {
      relativeName(name);
    } catch {
      result.push({ path: name, type: 'unsupported', size: 0 });
      continue;
    }
    if (entry.isSymbolicLink()) {
      result.push({ path: name, type: 'symlink', size: 0 });
      continue;
    }
    if (entry.isDirectory()) {
      result.push({ path: name, type: 'directory', size: 0 });
      if (entry.name !== '.git') await inventory(root, name, result);
    } else if (entry.isFile()) {
      const stat = await fs.lstat(await safePath(root, name));
      result.push({
        path: name,
        type: 'file',
        size: stat.size,
        executable: Boolean(stat.mode & 0o111),
      });
    } else result.push({ path: name, type: 'unsupported', size: 0 });
    if (result.length > 30000)
      throw new AppError('Too many files in a challenge (limit: 30,000).');
  }
  return result;
}
// Stream both hashes and flag matching, including matches crossing chunk boundaries.
export async function inspectFile(file, flags = []) {
  const handle = await fs.open(file, 'r');
  const digest = crypto.createHash('sha256');
  const md5 = crypto.createHash('md5');
  const found = new Set();
  let tail = Buffer.alloc(0),
    size = 0;
  const patterns = flags.map((value) => Buffer.from(value));
  const overlap = Math.max(0, ...patterns.map((p) => p.length - 1));
  try {
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      size += chunk.length;
      digest.update(chunk);
      md5.update(chunk);
      const data = Buffer.concat([tail, chunk]);
      patterns.forEach((p, i) => {
        if (data.includes(p)) found.add(i);
      });
      tail = overlap
        ? data.subarray(Math.max(0, data.length - overlap))
        : Buffer.alloc(0);
    }
  } finally {
    await handle.close();
  }
  return {
    sha256: digest.digest('hex'),
    md5: md5.digest('hex'),
    size,
    flagMatches: [...found],
  };
}
