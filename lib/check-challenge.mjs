import path from 'node:path';
import { scanWorkspace } from './challenges.mjs';
import { AppError, safePath } from './files.mjs';
import { checkPublicDirectory } from './leaks.mjs';

function selectTargets(root, challenges, categories, targets) {
  if (!targets.length) return challenges;

  const selected = new Set();
  for (const target of targets) {
    const fromCaller = path.relative(root, path.resolve(target));
    const fromRoot = path.relative(root, path.resolve(root, target));
    const matches = challenges.filter(({ id, category }) =>
      [fromCaller, fromRoot].some(
        (candidate) => candidate === id || candidate === category,
      ),
    );
    if (!matches.length) {
      const empty = [fromCaller, fromRoot].find((candidate) =>
        categories.includes(candidate),
      );
      if (empty) throw new AppError(`No challenges in category: ${empty}.`);
      throw new AppError(`Unknown challenge or category: ${target}.`);
    }
    matches.forEach((challenge) => selected.add(challenge));
  }
  return [...selected];
}

async function main(root, targets) {
  if (targets.includes('--help') || targets.includes('-h')) {
    console.log('Usage: ./check-challenge [category | category/challenge] ...');
    return;
  }
  const { config, challenges, flags } = await scanWorkspace(root);
  const selected = selectTargets(root, challenges, config.categories, targets);
  if (!selected.length) throw new AppError('No challenges found.');

  let errors = 0;
  let warnings = 0;
  for (const challenge of selected) {
    const directory = await safePath(root, challenge.id);
    const issues = [
      ...challenge.issues,
      ...(await checkPublicDirectory(directory, challenge, flags)),
    ];
    for (const { severity, message } of issues) {
      if (severity === 'error') errors++;
      else warnings++;
      console.log(`${challenge.id}: ${severity}: ${message}`);
    }
  }
  console.log(
    `Checked ${selected.length} challenge(s), ${errors} error(s), ${warnings} warning(s).`,
  );
  if (errors) process.exitCode = 1;
}

try {
  await main(process.argv[2], process.argv.slice(3));
} catch (error) {
  console.error(`check-challenge: ${error.message}`);
  process.exitCode = 1;
}
