import { cloudRequest, ConnectionError } from './connections.js';

const LABELS = { 'google-drive': 'Google Drive', 'google-sheets': 'Google Sheets' };
// Google consent happens in another tab. While this tab is visible, check the saved
// connection until it changes; while hidden, wait and check once on return.
const POLL_INTERVAL = 5000;
const POLL_LIMIT = 10 * 60 * 1000;

export default function enableGoogleAuthoring(provider, status, host, apiUrl) {
  const form = status.closest('form');
  const nameField = form.elements.namedItem('name');
  const [connect, reload] = form.querySelectorAll('.configuration-actions button');
  const label = LABELS[provider];
  let busy = false;
  let revision;
  let pollTimer;
  let pollUntil = 0;
  let pollFrom;

  const update = () => {
    nameField.disabled = busy;
    connect.disabled = busy || !nameField.value.trim();
    reload.disabled = busy;
  };
  const stopPolling = () => {
    window.clearTimeout(pollTimer);
    pollTimer = undefined;
    pollUntil = 0;
  };
  const describe = (connection) => {
    const account = connection.accountEmail ? ` as ${connection.accountEmail}` : '';
    return `${label} is connected${account} ("${connection.name}"). It is ready to select in Forms. Submission delivery was not tested.`;
  };
  const loadStatus = async ({ quiet = false } = {}) => {
    const [connection] = await cloudRequest(host, apiUrl, provider, '');
    if (connection && connection.status === 'connected') {
      const changed = connection.revision !== revision;
      revision = connection.revision;
      if (!nameField.value.trim()) nameField.value = connection.name;
      if (changed || !quiet) {
        status.textContent = describe(connection);
        window.dispatchEvent(new Event('aep-connection-saved'));
      }
      return changed;
    }
    if (!quiet) status.textContent = `No ${label} account is connected for this site yet.`;
    return false;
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
      await loadStatus({ quiet: true });
      if (revision !== pollFrom) {
        stopPolling();
        return;
      }
    } catch {
      // Keep waiting; the explicit Reload status button reports errors.
    }
    schedule();
  };
  const poll = () => {
    stopPolling();
    pollUntil = Date.now() + POLL_LIMIT;
    pollFrom = revision;
    schedule();
  };
  const run = async (task) => {
    if (busy) return;
    busy = true;
    update();
    try {
      await task();
    } catch (error) {
      status.textContent = error instanceof ConnectionError ? error.message
        : 'The outcome is unconfirmed. Reload status before retrying.';
    } finally {
      busy = false;
      update();
    }
  };

  document.querySelector('#preview-notice').textContent = `${label} uses Google sign-in. Adobe's Google application requests access; refresh tokens stay in the Collector and never return to this page.`;
  status.textContent = `Enter a configuration name, then connect a Google account for ${label}.`;
  nameField.addEventListener('input', update);
  form.addEventListener('submit', (event) => { event.preventDefault(); });
  connect.addEventListener('click', () => run(async () => {
    status.textContent = 'Preparing Google sign-in...';
    const body = await cloudRequest(host, apiUrl, provider, 'authorize', { name: nameField.value.trim() });
    const link = document.createElement('a');
    link.href = body.authorizationUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Continue to Google sign-in';
    status.replaceChildren(link, document.createTextNode(`. Allow ${label} access in the new tab; this page updates when the connection is saved (link valid for 10 minutes).`));
    link.focus();
    poll();
  }));
  reload.addEventListener('click', () => run(() => loadStatus()));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) window.clearTimeout(pollTimer);
    else if (pollUntil && !busy) tick();
  });
  window.addEventListener('pagehide', stopPolling);
  update();
  run(() => loadStatus()).then(() => {
    if (revision) status.textContent += ' Connect again to switch Google accounts.';
  });
}
