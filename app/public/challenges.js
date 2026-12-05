import {
  $,
  el,
  button,
  bytes,
  date,
  notify,
  api,
  guarded,
  issueList,
  tree,
  askTrash,
  showTab,
} from './ui.js';
import { loadBatches } from './archives.js';
let challenges = [],
  selections = new Map(),
  currentPlan = null,
  packing = false;
function invalidate() {
  currentPlan = null;
  $('#plan').hidden = true;
  updateSummary();
}
function visibleChallenges() {
  const query = $('#search').value.trim().toLowerCase(),
    category = $('#category').value;
  return challenges.filter(
    (c) => (!category || category === c.category) && c.id.toLowerCase().includes(query),
  );
}
function updateSummary() {
  let count = 0,
    files = 0,
    total = 0;
  for (const [id, selection] of selections)
    if (selection.enabled) {
      count++;
      const challenge = challenges.find((c) => c.id === id);
      for (const kind of ['public', 'private'])
        for (const name of selection[kind]) {
          files++;
          total += challenge.files.find((f) => f.path === name)?.size || 0;
        }
    }
  $('#selection-summary').textContent =
    `${count} challenges selected · ${files} file entries · ${bytes(total)} uncompressed`;
  $('#preview').disabled = packing || !count;
}
function renderChallenges() {
  const container = $('#challenge-list');
  container.replaceChildren();
  const visible = visibleChallenges();
  if (!visible.length)
    container.append(
      el(
        'p',
        challenges.length
          ? 'No matching challenges.'
          : 'No challenges found. Add category/challenge folders listed in config.',
      ),
    );
  for (const challenge of visible) container.append(challengeCard(challenge));
  updateSummary();
}

function challengeCard(challenge) {
  const selection = selections.get(challenge.id);
  const card = el('article', undefined, 'card');
  const details = fileSelection(challenge, selection);
  const heading = el('div', undefined, 'bar');
  const label = el('label');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = selection.enabled;
  checkbox.addEventListener('change', () => {
    selection.enabled = checkbox.checked;
    details.open = checkbox.checked;
    invalidate();
  });
  label.append(checkbox, el('strong', challenge.id));
  heading.append(label);
  const errors = challenge.issues.filter((i) => i.severity === 'error').length;
  heading.append(
    el(
      'span',
      errors
        ? `${errors} validation errors`
        : challenge.issues.length
          ? `${challenge.issues.length} warnings`
          : 'Validation OK',
    ),
  );
  heading.append(button('Delete challenge', () => deleteChallenge(challenge.id)));
  card.append(heading);
  if (challenge.issues.length) {
    const details = el('details');
    details.append(el('summary', 'Validation details'), issueList(challenge.issues));
    card.append(details);
  }
  card.append(details);
  return card;
}

function fileSelection(challenge, selection) {
  const details = el('details');
  details.open = selection.enabled;
  details.append(
    el(
      'summary',
      `${challenge.files.filter((f) => f.type === 'file').length} files · choose public/private contents`,
    ),
  );
  const actions = el('div', undefined, 'bar');
  actions.append(
    button('Reset defaults', () => {
      selection.public = new Set(challenge.defaults.public);
      selection.private = new Set(challenge.defaults.private);
      invalidate();
      renderChallenges();
    }),
    button('Clear files', () => {
      selection.public.clear();
      selection.private.clear();
      invalidate();
      renderChallenges();
    }),
  );
  details.append(actions);
  const scroll = el('div', undefined, 'table-scroll');
  const table = el('table', undefined, 'files');
  const head = el('thead'),
    hr = el('tr');
  for (const title of ['File / folder', 'Size', 'Public', 'Private'])
    hr.append(el('th', title));
  head.append(hr);
  table.append(head);
  const tbody = el('tbody');
  for (const file of challenge.files) {
    const row = el('tr');
    const suffix = {
      directory: '/',
      symlink: ' [symlink excluded]',
      unsupported: ' [unsupported]',
    };
    row.append(
      el('td', file.path + (suffix[file.type] ?? '')),
      el('td', file.type === 'file' ? bytes(file.size) : '—'),
    );
    for (const kind of ['public', 'private']) {
      const cell = el('td');
      if (file.type === 'file') {
        const check = document.createElement('input');
        check.type = 'checkbox';
        check.checked = selection[kind].has(file.path);
        check.setAttribute('aria-label', `${kind}: ${challenge.id}/${file.path}`);
        check.addEventListener('change', () => {
          check.checked
            ? selection[kind].add(file.path)
            : selection[kind].delete(file.path);
          invalidate();
        });
        cell.append(check);
      }
      row.append(cell);
    }
    tbody.append(row);
  }
  table.append(tbody);
  scroll.append(table);
  details.append(scroll);
  return details;
}
async function loadChallenges() {
  const data = await api('challenges');
  challenges = data.challenges;
  selections = new Map(
    challenges.map((c) => [
      c.id,
      {
        enabled: false,
        public: new Set(c.defaults.public),
        private: new Set(c.defaults.private),
      },
    ]),
  );
  $('#category').replaceChildren(
    new Option('All', ''),
    ...data.config.categories.map((c) => new Option(c, c)),
  );
  $('#import-category').replaceChildren(
    ...data.config.categories.map((c) => new Option(c, c)),
  );
  $('#config-info').textContent =
    `Archive timestamp: ${data.config.tarMtime} (UTC) · Flag prefix: ${data.config.flagPrefix || 'not set'}`;
  invalidate();
  renderChallenges();
}
function renderPlan(plan) {
  const container = $('#plan');
  container.replaceChildren(el('h2', 'Package preview'));
  container.append(
    el(
      'p',
      `${plan.jobs.length} archives · ${bytes(plan.bytes)} uncompressed · Expires: ${date(plan.expiresAt)}.`,
    ),
  );
  if (plan.issues.length) container.append(issueList(plan.issues));
  const commands = el('pre');
  commands.textContent = plan.jobs
    .map(
      (job) =>
        [
          'bash',
          `./${job.script}`,
          '--prepared',
          `<staging-${job.kind}>`,
          `<Challenges/date/${job.kind}>`,
          JSON.stringify(job.name),
          JSON.stringify(plan.config.tarMtime),
        ].join(' ') + `\n# ${job.challenge}: ${job.files.length} files`,
    )
    .join('\n\n');
  container.append(
    el('h3', 'Scripts to run'),
    commands,
    el('p', 'Packaging only; run builds separately.'),
  );
  const scriptDetails = el('details');
  scriptDetails.append(
    el('summary', 'Script SHA256'),
    el('pre', plan.scripts.map((s) => `${s.path}: ${s.sha256}`).join('\n')),
  );
  container.append(scriptDetails);
  for (const job of plan.jobs) {
    const details = el('details');
    details.open = true;
    details.append(
      el('summary', `${job.challenge} · ${job.kind} · ${bytes(job.bytes)}`),
      tree(job.files),
    );
    container.append(details);
  }
  if (plan.blocked)
    container.append(el('p', 'Resolve errors and review again to continue.'));
  else {
    const packButton = button('Create archives', async () => {
      if (packing || !currentPlan) return;
      packing = true;
      packButton.disabled = true;
      $('#preview').disabled = true;
      const previewToken = currentPlan.token;
      notify('Packaging… See Logs for progress.');
      try {
        const result = await api('pack', { token: previewToken });
        currentPlan = null;
        container.hidden = true;
        await loadBatches();
        showTab('archives');
        notify(
          `Created Challenges/${result.folder}/: ${result.archives.length} archives, manifest.json and checksums.txt.`,
        );
      } catch (error) {
        invalidate();
        throw error;
      } finally {
        packing = false;
        updateSummary();
      }
    });
    packButton.className = 'primary';
    container.append(packButton);
  }
  container.hidden = false;
  container.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
async function deleteChallenge(id) {
  if (!(await askTrash(id))) return;
  await api('challenge/delete', { id });
  await loadChallenges();
  notify(`Moved to trash: ${id}. Undo is available in History.`);
}
$('#rescan').addEventListener('click', () =>
  guarded(async () => {
    await loadChallenges();
    notify('Rescanned. Selection reset.');
  }),
);
$('#search').addEventListener('input', renderChallenges);
$('#category').addEventListener('change', renderChallenges);
$('#select-all').addEventListener('click', () => {
  visibleChallenges().forEach((c) => {
    selections.get(c.id).enabled = true;
  });
  invalidate();
  renderChallenges();
});
$('#select-none').addEventListener('click', () => {
  selections.forEach((s) => {
    s.enabled = false;
  });
  invalidate();
  renderChallenges();
});
$('#preview').addEventListener('click', () =>
  guarded(async () => {
    $('#preview').disabled = true;
    notify('Checking files and leaks…');
    try {
      const request = {
        selections: [...selections]
          .filter(([, s]) => s.enabled)
          .map(([id, s]) => ({ id, public: [...s.public], private: [...s.private] })),
      };
      currentPlan = await api('preview', request);
      renderPlan(currentPlan);
      notify(
        currentPlan.blocked ? 'Review errors below.' : 'Ready for review.',
        currentPlan.blocked,
      );
    } finally {
      updateSummary();
    }
  }),
);

export { loadChallenges };
