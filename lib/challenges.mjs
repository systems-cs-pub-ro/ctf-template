import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError, hash, exists, safePath, relativeName, inventory } from './files.mjs';

export async function readConfig(root) {
  const content = await fs.readFile(await safePath(root, 'config'), 'utf8');
  // Parse only literal assignments. Never source repository configuration in the web server.
  const values = {};
  for (const line of content.split('\n')) {
    const match = line.match(
      /^\s*(categories|tar_mtime|flag_prefix)\s*=\s*(?:"([^"$`\\]*)"|'([^']*)'|([^\s#"'`$\\]+))\s*(?:#.*)?$/,
    );
    if (match) values[match[1]] = match[2] ?? match[3] ?? match[4];
  }
  if (!values.categories || !values.tar_mtime)
    throw new AppError('config must define literal categories and tar_mtime values.');
  const categories = [...new Set(values.categories.split(/\s+/).filter(Boolean))];
  if (categories.some((c) => !/^[a-zA-Z0-9_-]+$/.test(c)))
    throw new AppError('Invalid categories in config.');
  if (
    !/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2}(?:Z)?)?$/.test(values.tar_mtime) ||
    !Number.isFinite(Date.parse(values.tar_mtime))
  )
    throw new AppError('tar_mtime must be a valid ISO date.');
  return {
    categories,
    tarMtime: values.tar_mtime,
    flagPrefix: values.flag_prefix || '',
    fingerprint: hash(content),
  };
}
function validateMakefile(make, add) {
  const targets = new Set();
  for (const line of make.replace(/\\\r?\n/g, ' ').split('\n')) {
    // Inspect explicit targets without running make (including multi-target rules).
    const rule = line.match(/^ *([^#\t:=][^:=\n]*):(?!=)/);
    if (rule) for (const target of rule[1].trim().split(/\s+/)) targets.add(target);
  }
  for (const target of ['clean', 'public'])
    if (!targets.has(target))
      add('error', 'makefile', `Makefile is missing target: ${target}.`);
}

function validateReadme(readme, add) {
  if (!/^\s*(?:name\s*:|#\s+\S)/im.test(readme))
    add('warning', 'readme', 'README is missing a title (Name: or # Title).');
  const headings = new Set();
  const lines = readme.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const heading =
      lines[i].match(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/)?.[1] ||
      (/^\s*(?:={3,}|-{3,})\s*$/.test(lines[i + 1] || '') ? lines[i].trim() : '');
    if (heading) headings.add(heading.toLowerCase());
  }
  for (const [name, re] of [
    ['description', /description|descriere/],
    ['vulnerability', /vulnerability|vulnerabilitate/],
    ['solution', /exploit|solution|soluție|solutie/],
    ['environment', /environment|mediu/],
    ['deploy', /deploy|instalare/],
  ])
    if (![...headings].some((h) => re.test(h)))
      add('warning', 'readme', `README is missing section: ${name}.`);
}

export async function validate(root, files, config) {
  const issues = [];
  const add = (severity, code, message) => issues.push({ severity, code, message });
  const byName = new Map(files.map((f) => [f.path, f]));
  for (const file of ['README.md', 'flag', 'src/Makefile'])
    if (byName.get(file)?.type !== 'file')
      add('error', 'required', `Missing required file: ${file}.`);
  for (const dir of ['src', 'sol', 'public'])
    if (byName.get(dir)?.type !== 'directory')
      add('error', 'required', `Missing required directory: ${dir}/.`);
  let flag = '';
  if (byName.get('flag')?.type === 'file') {
    if (byName.get('flag').size > 16384) add('error', 'flag', 'Flag file is too large.');
    else {
      flag = (await fs.readFile(await safePath(root, 'flag'), 'utf8')).trim();
      if (!flag) add('error', 'flag', 'Flag file is empty.');
      if (
        flag &&
        config.flagPrefix &&
        (!flag.startsWith(`${config.flagPrefix}{`) ||
          !flag.endsWith('}') ||
          /[\r\n]/.test(flag) ||
          flag.length <= config.flagPrefix.length + 2)
      )
        add(
          'error',
          'flag-format',
          `Invalid flag format; expected ${config.flagPrefix}{...}.`,
        );
    }
  }
  if (!config.flagPrefix)
    add('warning', 'prefix', 'Flag prefix not set (flag_prefix in config).');
  if (!files.some((f) => f.path.startsWith('sol/') && f.type === 'file' && f.size > 0))
    add('error', 'solution', 'sol/ must contain a non-empty solution (any format).');
  if (byName.get('src/Makefile')?.type === 'file') {
    validateMakefile(
      await fs.readFile(await safePath(root, 'src/Makefile'), 'utf8'),
      add,
    );
  }
  if (byName.get('README.md')?.type === 'file') {
    validateReadme(await fs.readFile(await safePath(root, 'README.md'), 'utf8'), add);
  }
  return { issues, flag };
}
export async function scanWorkspace(root) {
  const config = await readConfig(root);
  const challenges = [];
  const flags = new Map();
  const knownFlags = new Set();
  for (const category of config.categories) {
    if (!(await exists(path.join(root, category)))) continue;
    const dir = await safePath(root, category);
    for (const entry of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (!entry.isDirectory()) continue;
      const challengeId = relativeName(`${category}/${entry.name}`);
      const challengeRoot = await safePath(root, challengeId);
      const files = await inventory(challengeRoot);
      const { issues, flag } = await validate(challengeRoot, files, config);
      if (flag) {
        knownFlags.add(flag);
        const group = flags.get(hash(flag)) || [];
        group.push(challengeId);
        flags.set(hash(flag), group);
      }
      const defaults = (kind) =>
        files
          .filter((f) => f.type === 'file' && f.path.startsWith(`${kind}/`))
          .map((f) => f.path);
      challenges.push({
        id: challengeId,
        name: entry.name,
        category,
        files,
        issues,
        defaults: { public: defaults('public'), private: defaults('private') },
      });
    }
  }
  for (const group of flags.values())
    if (group.length > 1)
      for (const chall of challenges.filter((c) => group.includes(c.id)))
        chall.issues.push({
          severity: 'error',
          code: 'duplicate-flag',
          message: `Duplicate flag in: ${group.join(', ')}.`,
        });
  return { config, challenges, flags: [...knownFlags] };
}

// The API exposes validation messages and file names, never the flag values.
export async function scan(root) {
  const { config, challenges } = await scanWorkspace(root);
  return { config, challenges };
}
