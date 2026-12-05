import { $, api, guarded, showLogin, showTab } from './ui.js';
import { loadChallenges } from './challenges.js';
import { loadBatches, loadHistory, loadLogs } from './archives.js';
import './import-dialog.js';

$('#login-form').addEventListener('submit', (event) => {
  event.preventDefault();
  guarded(async () => {
    await api('login', { token: new FormData(event.currentTarget).get('token') });
    $('#login-form').reset();
    $('#notice').hidden = true;
    await start();
  });
});
$('#logout').addEventListener('click', () =>
  guarded(async () => {
    await api('logout', {});
    showLogin();
  }),
);
const loaders = { archives: loadBatches, history: loadHistory, logs: loadLogs };
for (const tab of document.querySelectorAll('[data-tab]'))
  tab.addEventListener('click', () =>
    guarded(async () => {
      showTab(tab.dataset.tab);
      await loaders[tab.dataset.tab]?.();
    }),
  );
for (const [selector, loader] of [
  ['#refresh-archives', loadBatches],
  ['#refresh-history', loadHistory],
  ['#refresh-logs', loadLogs],
])
  $(selector).addEventListener('click', () => guarded(loader));
async function start() {
  await api('session');
  $('#login').hidden = true;
  $('#workspace').hidden = false;
  $('#logout').hidden = false;
  await loadChallenges();
}
await guarded(start);
