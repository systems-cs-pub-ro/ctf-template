const $ = (selector) => document.querySelector(selector);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (text, action) => {
  const node = el('button', text);
  node.type = 'button';
  node.addEventListener('click', () => guarded(action));
  return node;
};
const bytes = (size) =>
  size < 1024
    ? `${size} B`
    : size < 1048576
      ? `${(size / 1024).toFixed(1)} KiB`
      : `${(size / 1048576).toFixed(1)} MiB`;
const date = (value) => new Date(value).toLocaleString('en-GB');
function notify(message, error = false) {
  $('#notice').textContent = message;
  $('#notice').dataset.error = String(error);
  $('#notice').hidden = false;
}
function showLogin() {
  $('#login').hidden = false;
  $('#workspace').hidden = true;
  $('#logout').hidden = true;
}
async function api(route, data) {
  const response = await fetch(
    `/api/${route}`,
    data === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CTF-Request': '1' },
          body: JSON.stringify(data),
        },
  );
  const payload = await response.json();
  if (!response.ok) {
    if (response.status === 401) showLogin();
    throw new Error(payload.error || 'Request failed.');
  }
  return payload;
}
async function guarded(action) {
  try {
    await action();
  } catch (error) {
    notify(error.message, true);
  }
}
function issueList(issues) {
  const list = el('div');
  for (const issue of issues)
    list.append(
      el(
        'p',
        `${issue.severity === 'error' ? 'ERROR' : 'WARNING'}${issue.challenge ? ` · ${issue.challenge}` : ''}: ${issue.message}`,
        'issue',
      ),
    );
  return list;
}
function tree(files) {
  const pre = el('pre', undefined, 'tree');
  const root = new Map();
  for (const file of files) {
    const parts = file.path.split('/');
    let branch = root;
    parts.forEach((name, index) => {
      if (!branch.has(name)) branch.set(name, { children: new Map() });
      const node = branch.get(name);
      if (index === parts.length - 1 && file.type !== 'directory') node.size = file.size;
      branch = node.children;
    });
  }
  const lines = [];
  function visit(branch, depth = 0) {
    for (const [name, node] of branch) {
      lines.push(
        `${'  '.repeat(depth)}${name}${node.size === undefined ? '/' : `  (${bytes(node.size)})`}`,
      );
      visit(node.children, depth + 1);
    }
  }
  visit(root);
  pre.textContent = lines.join('\n');
  return pre;
}
async function askTrash(relative) {
  $('#confirm-text').textContent = `Move ${relative} to trash?`;
  const dialog = $('#confirm-dialog');
  const accepted = await new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'delete'), {
      once: true,
    });
    dialog.showModal();
  });
  return accepted;
}
function showTab(name) {
  for (const section of document.querySelectorAll('.tab'))
    section.hidden = section.id !== name;
  for (const tab of document.querySelectorAll('[data-tab]'))
    tab.setAttribute('aria-pressed', String(tab.dataset.tab === name));
}

export {
  $,
  el,
  button,
  bytes,
  date,
  notify,
  showLogin,
  api,
  guarded,
  issueList,
  tree,
  askTrash,
  showTab,
};
