import { $, el, notify, api, guarded, issueList, tree } from './ui.js';
import { loadChallenges } from './challenges.js';
let pendingImport = null,
  uploading = false;
function importStatus(text) {
  $('#import-status').textContent = text;
  $('#import-status').hidden = !text;
}
$('#open-import').addEventListener('click', () => {
  $('#import-dialog').showModal();
});
$('#import-kind').addEventListener('change', () => {
  $('#folder-input').hidden = $('#import-kind').value !== 'folder';
  $('#archive-input').hidden = $('#import-kind').value !== 'archive';
});
for (const selector of ['#import-folder', '#import-archive'])
  $(selector).addEventListener('change', (event) => {
    const file = event.target.files[0];
    if (file && !$('#import-name').value)
      $('#import-name').value = (
        file.webkitRelativePath?.split('/')[0] ||
        file.name.replace(/\.(?:tar\.(?:gz|bz2|xz)|zip|tar|tgz|gz|bz2|xz|tbz|txz)$/i, '')
      )
        .replace(/[^A-Za-z0-9_. -]/g, '-')
        .replace(/^[^A-Za-z0-9]+/, '')
        .slice(0, 100);
  });
$('#import-form').addEventListener('submit', (event) => {
  event.preventDefault();
  guarded(async () => {
    if (uploading) return;
    const kind = $('#import-kind').value;
    const files = [...$(kind === 'folder' ? '#import-folder' : '#import-archive').files];
    if (!files.length) {
      importStatus('Choose files first.');
      return;
    }
    uploading = true;
    $('#review-import').disabled = true;
    $('#cancel-import').disabled = true;
    try {
      pendingImport = (
        await api('import/start', {
          kind,
          category: $('#import-category').value,
          name: $('#import-name').value.trim(),
        })
      ).token;
      for (const [index, file] of files.entries()) {
        importStatus(`Uploading ${index + 1}/${files.length}…`);
        const relative =
          kind === 'folder'
            ? file.webkitRelativePath.split('/').slice(1).join('/')
            : file.name;
        const response = await fetch(
          `/api/import/upload?token=${encodeURIComponent(pendingImport)}&path=${encodeURIComponent(relative)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', 'X-CTF-Request': '1' },
            body: file,
          },
        );
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Upload failed.');
      }
      importStatus('Review files.');
      const review = await api('import/review', { token: pendingImport });
      const target = $('#import-review');
      target.replaceChildren(el('h3', review.target), tree(review.files));
      if (review.issues.length) {
        const details = el('details');
        details.append(el('summary', 'Validation details'), issueList(review.issues));
        target.append(details);
      }
      $('#import-form').hidden = true;
      target.hidden = false;
      $('#confirm-import').hidden = false;
    } catch (error) {
      importStatus(error.message);
      if (pendingImport) {
        try {
          await api('import/cancel', { token: pendingImport });
          pendingImport = null;
        } catch {}
      }
    } finally {
      uploading = false;
      $('#review-import').disabled = false;
      $('#cancel-import').disabled = false;
    }
  });
});
async function closeImport() {
  if (uploading) return;
  if (pendingImport) await api('import/cancel', { token: pendingImport });
  pendingImport = null;
  $('#import-form').reset();
  $('#import-form').hidden = false;
  $('#import-review').hidden = true;
  $('#confirm-import').hidden = true;
  $('#folder-input').hidden = false;
  $('#archive-input').hidden = true;
  importStatus('');
  $('#import-dialog').close();
}
$('#cancel-import').addEventListener('click', () => guarded(closeImport));
$('#import-dialog').addEventListener('cancel', (event) => {
  event.preventDefault();
  guarded(closeImport);
});
$('#confirm-import').addEventListener('click', () =>
  guarded(async () => {
    if (!pendingImport) return;
    $('#confirm-import').disabled = true;
    try {
      await api('import/confirm', { token: pendingImport });
      pendingImport = null;
      await closeImport();
      await loadChallenges();
      notify('Challenge imported.');
    } catch (error) {
      importStatus(error.message);
    } finally {
      $('#confirm-import').disabled = false;
    }
  }),
);
