import {
  $,
  el,
  button,
  bytes,
  date,
  notify,
  api,
  guarded,
  tree,
  askTrash,
} from './ui.js';
function download(relative, title) {
  const link = el('a', title);
  link.href = `/api/download?path=${encodeURIComponent(relative)}`;
  return link;
}
function checksum(label, value) {
  const row = el('div', undefined, 'checksum');
  const code = el('code', value);
  row.append(
    el('strong', `${label}:`),
    code,
    button('Copy', async () => {
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(value);
        notify(`${label} copied.`);
      } catch {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        notify(`Checksum selected. Press Ctrl+C or Cmd+C to copy.`);
      }
    }),
  );
  return row;
}
async function confirmDelete(relative) {
  if (!(await askTrash(`Challenges/${relative}`))) return;
  await api('delete', { path: relative });
  notify(`Moved to trash: ${relative}. Undo is available in History.`);
  await loadBatches();
}
async function inspect(relative) {
  const data = await api(`inspect?path=${encodeURIComponent(relative)}`);
  const target = $('#inspector-body');
  target.replaceChildren(
    el('p', relative),
    el('p', 'SHA256 verified.'),
    tree(data.archive.files),
  );
  target.append(
    checksum('MD5', data.archive.md5),
    checksum('SHA256', data.archive.sha256),
  );
  if (!data.previous) target.append(el('p', 'No previous version to compare.'));
  else {
    target.append(el('h3', 'Changes from previous version'), el('p', data.previous));
    for (const [key, title] of [
      ['added', 'Added'],
      ['removed', 'Removed'],
      ['modified', 'Modified'],
    ])
      target.append(
        el('h3', `${title} (${data.diff[key].length})`),
        el('pre', data.diff[key].join('\n') || 'No files.'),
      );
  }
  $('#inspector').showModal();
}
async function loadBatches() {
  const batches = await api('batches');
  const target = $('#batch-list');
  target.replaceChildren();
  if (!batches.length) target.append(el('p', 'No archives yet.'));
  for (const batch of batches) {
    const card = el('article', undefined, 'card'),
      bar = el('div', undefined, 'bar');
    bar.append(
      el('h2', batch.folder),
      button('Check', async () => {
        const report = await api('check', { folder: batch.folder });
        await loadBatches();
        notify(report.ok ? 'Checksums OK.' : 'Checksum check failed.', !report.ok);
      }),
      button('Delete batch', () => confirmDelete(batch.folder)),
    );
    card.append(bar, el('p', date(batch.createdAt)));
    if (batch.check)
      card.append(
        el('p', `${batch.check.ok ? 'OK' : 'Failed'} · ${date(batch.check.checkedAt)}`),
      );
    const links = el('div', undefined, 'bar');
    for (const name of ['manifest.json', 'checksums.txt'])
      if (batch.files.some((f) => f.path === name))
        links.append(download(`${batch.folder}/${name}`, name));
    card.append(links);
    for (const kind of ['public', 'private']) {
      const section = el('section'),
        title = el('div', undefined, 'bar');
      title.append(el('h3', `${kind}/`));
      if (batch.files.some((f) => f.path === kind))
        title.append(
          button(`Delete ${kind}/`, () => confirmDelete(`${batch.folder}/${kind}`)),
        );
      section.append(title);
      for (const archive of batch.archives.filter((a) => a.kind === kind)) {
        const item = el('div', undefined, 'card');
        const checked = batch.check?.archives.find((a) => a.path === archive.path);
        if (checked) {
          if (!checked.ok) item.classList.add('archive-invalid');
          item.append(el('p', checked.status));
        }
        item.append(
          el(
            'strong',
            `${archive.challenge} · ${bytes(archive.size)}${archive.missing ? ' · deleted / unavailable' : ''}`,
          ),
        );
        if (!archive.missing) {
          const actions = el('div', undefined, 'bar');
          const relative = `${batch.folder}/${archive.path}`;
          actions.append(
            download(relative, 'Download .tar'),
            button('Inspect & compare', () => inspect(relative)),
            button('Delete archive', () => confirmDelete(relative)),
          );
          item.append(actions);
          item.append(checksum('MD5', archive.md5), checksum('SHA256', archive.sha256));
        }
        section.append(item);
      }
      card.append(section);
    }
    target.append(card);
  }
}
async function loadHistory() {
  const records = await api('history'),
    target = $('#history-list');
  target.replaceChildren();
  if (!records.length) target.append(el('p', 'No operations yet.'));
  for (const record of records) {
    const card = el('div', undefined, 'card');
    const label = { import: 'Import', create: 'Create' }[record.type] ?? 'Delete';
    const summary = [date(record.createdAt), label, record.path, record.status].join(
      ' · ',
    );
    card.append(el('p', summary));
    if (record.status === 'done')
      card.append(
        button(
          record.type === 'import'
            ? 'Undo import'
            : record.type === 'create'
              ? 'Undo batch'
              : 'Restore',
          async () => {
            await api('undo', { id: record.id });
            notify('Operation undone.');
            await loadHistory();
          },
        ),
      );
    target.append(card);
  }
}
async function loadLogs() {
  const logs = await api('logs'),
    target = $('#log-list');
  target.replaceChildren();
  if (!logs.length) target.append(el('p', 'No logs yet.'));
  for (const log of logs) {
    const message =
      log.message || [log.script, log.challenge].filter(Boolean).join(' · ');
    const operation = log.operation ? `\nOperation: ${log.operation}` : '';
    target.append(
      el('pre', `${date(log.at)} [${log.type}] ${message}${operation}`, 'card'),
    );
  }
}

$('#close-inspector').addEventListener('click', () => $('#inspector').close());
export { loadBatches, loadHistory, loadLogs };
