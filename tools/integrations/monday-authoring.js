/*
 * monday.com: the author signs in with Adobe's monday.com app (OAuth 2.1, authorization code +
 * PKCE in the Collector; no credentials are entered here), then picks a board and, optionally,
 * a group. Steps appear one at a time: connect → board and group → save → manage.
 */
import { cloudRequest, ConnectionError } from './connections.js';

const provider = 'monday';
// monday.com sign-in happens in another tab; while this tab is visible, check until it is saved.
const POLL_INTERVAL = 5000;
const POLL_LIMIT = 10 * 60 * 1000;

export default function enableMondayAuthoring(status, host, apiUrl) {
  const form = status.closest('form');
  const field = (name) => form.elements.namedItem(name);
  const buttons = Object.fromEntries([...form.querySelectorAll('.configuration-actions button')]
    .map((button) => [button.textContent, button]));
  const nameField = field('name');
  const board = field('boardId');
  const groupSelect = field('groupId');
  let busy = false;
  let connection;
  let boardsLoaded = false;
  let pollTimer;
  let pollUntil = 0;
  let pollFrom;

  /* ---------- Layout ---------- */
  const actions = form.querySelector('.configuration-actions');
  const group = (after, ...items) => {
    const node = document.createElement('div');
    node.className = 'configuration-actions step-actions';
    node.append(...items);
    after.after(node);
    return node;
  };
  const wrapper = (input) => input.closest('.configuration-field');
  const connectGroup = group(wrapper(nameField), buttons.Connect);
  const columnsInfo = document.createElement('p');
  columnsInfo.className = 'dataset-preview';
  columnsInfo.hidden = true;
  wrapper(groupSelect).append(columnsInfo);
  const saveGroup = group(wrapper(groupSelect), buttons['Save configuration']);
  const summary = document.createElement('p');
  summary.className = 'dataset-preview schema-info';
  summary.setAttribute('role', 'status');
  summary.hidden = true;
  saveGroup.after(summary);
  const manageGroup = group(summary, buttons['Reset configuration']);
  manageGroup.classList.add('reset-actions');
  actions.hidden = true;

  /* ---------- Helpers ---------- */
  const fill = (select, placeholder, items, keep) => {
    select.replaceChildren(new Option(placeholder, ''), ...items.map(([value, text]) => new Option(text, value)));
    if (keep && items.some(([value]) => value === keep)) select.value = keep;
  };
  const fillGroups = (items, keep) => fill(groupSelect, 'Any group (board default)', items, keep);
  const showColumns = (columns) => {
    columnsInfo.textContent = columns?.length
      ? `Columns: ${columns.map((c) => `${c.title} (${c.type})`).join(', ')}` : '';
    columnsInfo.hidden = !columns?.length;
  };

  const update = () => {
    const signedIn = !!connection?.revision;
    nameField.disabled = busy;
    buttons.Connect.disabled = busy || !nameField.value.trim();
    buttons.Connect.textContent = signedIn ? 'Reconnect' : 'Connect';
    [board, groupSelect].forEach((select) => { wrapper(select).hidden = !signedIn; });
    groupSelect.disabled = busy || !board.value;
    saveGroup.hidden = !signedIn;
    buttons['Save configuration'].disabled = busy || !board.value;
    manageGroup.hidden = !signedIn;
    buttons['Reset configuration'].disabled = busy || !signedIn;
    connectGroup.hidden = false;
  };

  const run = async (action, input, success) => {
    if (busy) return;
    busy = true;
    update();
    try {
      success(await cloudRequest(host, apiUrl, provider, action, input));
      if (['configure', 'reset'].includes(action)) window.dispatchEvent(new Event('aep-connection-saved'));
    } catch (error) {
      status.textContent = error instanceof ConnectionError ? error.message
        : 'The outcome is unconfirmed. Reload the page before retrying.';
    } finally {
      busy = false;
      update();
    }
  };
  const resources = (kind, extra, success) => run('resources', { revision: connection.revision, kind, ...extra }, (body) => {
    connection = { ...connection, revision: body.revision };
    success(body);
  });

  /* ---------- Dropdowns that fill themselves ---------- */
  const loadBoards = () => resources('boards', {}, (body) => {
    fill(board, 'Select a board', body.resources.map((item) => [item.id, item.name]), board.value);
    boardsLoaded = true;
    status.textContent = body.resources.length ? 'Select a board.' : 'This monday.com account has no boards you can use.';
  });
  const loadBoard = () => resources('board', { boardId: board.value }, (body) => {
    fillGroups(body.resources.map((item) => [item.id, item.name]), groupSelect.value);
    showColumns(body.columns);
    status.textContent = 'Optionally choose a group, review the columns, then save the configuration.';
  });
  ['pointerdown', 'keydown'].forEach((type) => board.addEventListener(type, () => {
    if (!boardsLoaded && !busy) loadBoards();
  }));
  board.addEventListener('change', () => {
    fillGroups([]);
    showColumns([]);
    if (board.value) loadBoard();
    update();
  });

  /* ---------- Sign-in status ---------- */
  const applyConnection = (saved) => {
    connection = saved;
    if (!saved) return;
    if (saved.name && !nameField.value) nameField.value = saved.name;
    if (saved.boardId) fill(board, 'Select a board', [[saved.boardId, saved.boardName || saved.boardId]], saved.boardId);
    if (saved.groupId) {
      fillGroups([[saved.groupId, saved.groupName || saved.groupId]], saved.groupId);
    }
    showColumns(saved.columns);
    const account = saved.accountEmail ? ` (signed in as ${saved.accountEmail})` : '';
    const where = [saved.boardName, saved.groupName].filter(Boolean).join(' › ');
    summary.textContent = saved.status === 'connected'
      ? `"${saved.name}" adds items to ${where}${account}. It is ready to select in Forms. Submission delivery was not tested.` : '';
    summary.hidden = saved.status !== 'connected';
  };
  const stopPolling = () => {
    window.clearTimeout(pollTimer);
    pollUntil = 0;
  };
  let tick;
  const schedule = () => {
    window.clearTimeout(pollTimer);
    if (pollUntil && !document.hidden && Date.now() < pollUntil) {
      pollTimer = window.setTimeout(tick, POLL_INTERVAL);
    }
  };
  tick = async () => {
    try {
      const [saved] = await cloudRequest(host, apiUrl, provider, '');
      if (saved && saved.revision !== pollFrom) {
        stopPolling();
        applyConnection(saved);
        boardsLoaded = false;
        update();
        loadBoards();
        return;
      }
    } catch {
      // Keep waiting; errors are reported by the next explicit action.
    }
    schedule();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) window.clearTimeout(pollTimer);
    else if (pollUntil && !busy) tick();
  });

  /* ---------- Actions ---------- */
  buttons.Connect.addEventListener('click', () => run('authorize', { name: nameField.value.trim() }, (body) => {
    const link = document.createElement('a');
    link.href = body.authorizationUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Continue to monday.com sign-in';
    status.replaceChildren(link, document.createTextNode('. Approve access in the new tab; this page continues by itself (link valid for 10 minutes).'));
    link.focus();
    pollFrom = connection?.revision;
    pollUntil = Date.now() + POLL_LIMIT;
    schedule();
  }));

  buttons['Save configuration'].addEventListener('click', () => run('configure', {
    revision: connection.revision,
    boardId: board.value,
    ...(groupSelect.value ? { groupId: groupSelect.value } : {}),
  }, (saved) => {
    applyConnection(saved);
    status.textContent = 'Configuration saved.';
  }));

  // Reset needs two clicks: the first arms it for a few seconds, the second deletes.
  const resetButton = buttons['Reset configuration'];
  const resetLabel = resetButton.textContent;
  let resetTimer;
  const disarm = () => {
    window.clearTimeout(resetTimer);
    resetTimer = undefined;
    resetButton.textContent = resetLabel;
    resetButton.classList.remove('armed');
  };
  resetButton.addEventListener('click', () => {
    if (resetButton.disabled) return;
    if (!resetTimer) {
      resetButton.textContent = 'Click again to delete this configuration';
      resetButton.classList.add('armed');
      resetTimer = window.setTimeout(disarm, 6000);
      return;
    }
    disarm();
    run('reset', { revision: connection.revision }, () => {
      connection = undefined;
      boardsLoaded = false;
      nameField.value = '';
      fill(board, 'Select a board', []);
      fillGroups([]);
      showColumns([]);
      summary.hidden = true;
      status.textContent = 'Configuration deleted. Enter a name and connect a monday.com account to create a new one.';
    });
  });

  form.addEventListener('input', update);
  form.addEventListener('submit', (event) => event.preventDefault());
  window.addEventListener('pagehide', stopPolling);

  document.querySelector('#preview-notice').textContent = 'monday.com uses sign-in with Adobe\'s monday.com app. Tokens stay in the Collector and never return to this page.';
  status.textContent = 'Enter a configuration name, then connect a monday.com account.';
  update();
  run('', undefined, ([saved]) => {
    applyConnection(saved);
    pollFrom = saved?.revision;
    if (saved?.status === 'connected') status.textContent = 'Saved configuration loaded. Open the board dropdown to change it.';
    else if (saved) {
      status.textContent = 'Signed in. Choose a board.';
      window.setTimeout(loadBoards);
    }
  });
}
