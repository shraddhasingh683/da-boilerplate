/*
 * Microsoft integrations (OneDrive, SharePoint Document Library, SharePoint List): the author's
 * Entra application signs in with Microsoft (authorization code + PKCE in the Collector), then
 * chooses a destination. Steps appear one at a time: connect → destination → save → manage.
 */
import { cloudRequest, ConnectionError } from './connections.js';

const LABELS = { onedrive: 'OneDrive', sharepoint: 'SharePoint', 'sharepoint-list': 'SharePoint List' };
const DEFAULT_FOLDER = 'forms-ootb-storage-adaptive-forms-submission';
// Microsoft sign-in happens in another tab; while this tab is visible, check until it is saved.
const POLL_INTERVAL = 5000;
const POLL_LIMIT = 10 * 60 * 1000;

export default function enableMicrosoftAuthoring(provider, status, host, apiUrl) {
  const form = status.closest('form');
  const field = (name) => form.elements.namedItem(name);
  const has = (name) => !!field(name);
  const buttons = Object.fromEntries([...form.querySelectorAll('.configuration-actions button')]
    .map((button) => [button.textContent, button]));
  const label = LABELS[provider];
  const list = provider === 'sharepoint-list';
  const nameField = field('name');
  const clientIdField = field('clientId');
  const secretField = field('clientSecret');
  const credentialFields = [nameField, clientIdField, secretField, field('tenantId')];
  let busy = false;
  let connection;
  let driveId;
  let pollTimer;
  let pollUntil = 0;
  let pollFrom;

  /* ---------- Layout: each step's buttons after its last field ---------- */
  const actions = form.querySelector('.configuration-actions');
  const group = (after, ...items) => {
    const node = document.createElement('div');
    node.className = 'configuration-actions step-actions';
    node.append(...items.filter(Boolean));
    after.after(node);
    return node;
  };
  const wrapper = (name) => field(name)?.closest('.configuration-field');
  const connectGroup = group(wrapper('tenantId'), buttons.Connect);
  if (has('siteId')) {
    group(wrapper('siteQuery'), buttons['Fetch sites']);
  }
  if (has('driveId')) group(wrapper('driveId'), buttons['Fetch libraries']);
  if (has('folderId')) group(wrapper('folderId'), buttons['Fetch folders'], buttons['Open folder']);
  if (has('newFolder')) group(wrapper('newFolder'), buttons['Create folder']);
  if (has('listId')) group(wrapper('listId'), buttons['Fetch lists']);
  const columnsInfo = document.createElement('p');
  columnsInfo.className = 'dataset-preview';
  columnsInfo.hidden = true;
  wrapper(list ? 'listId' : 'folderId').append(columnsInfo);
  const destinationLast = wrapper(list ? 'listId' : 'newFolder') || wrapper('folderId');
  const saveGroup = group(destinationLast.nextElementSibling?.classList.contains('step-actions')
    ? destinationLast.nextElementSibling : destinationLast, buttons['Save configuration']);
  const summary = document.createElement('p');
  summary.className = 'dataset-preview schema-info';
  summary.setAttribute('role', 'status');
  summary.hidden = true;
  saveGroup.after(summary);
  const manageGroup = group(summary, buttons['Reset configuration']);
  manageGroup.classList.add('reset-actions');
  actions.hidden = true;
  if (has('newFolder') && !field('newFolder').value) field('newFolder').value = DEFAULT_FOLDER;

  /* ---------- State helpers ---------- */
  const clearSelect = (name, text) => field(name)?.replaceChildren(new Option(text, ''));
  const addOption = (name, value, text) => {
    const select = field(name);
    if (select && ![...select.options].some((option) => option.value === value)) {
      select.add(new Option(text, value));
    }
    if (select) select.value = value;
  };
  const mask = (input, hint) => {
    input.value = '';
    input.placeholder = hint;
    input.dataset.saved = 'true';
  };
  const unmask = (input) => {
    input.placeholder = '';
    delete input.dataset.saved;
  };
  const destinationChosen = () => (list ? !!field('listId').value : !!field('folderId').value);
  const showField = (name, visible) => { if (wrapper(name)) wrapper(name).hidden = !visible; };
  const showGroupOf = (button, visible) => {
    const node = button?.closest('.step-actions');
    if (node) node.hidden = !visible;
  };

  const update = () => {
    form.querySelectorAll('input, select, button').forEach((control) => { control.disabled = busy; });
    const signedIn = !!connection?.revision;
    const connected = connection?.status === 'connected';
    let step = 1;
    if (signedIn) step = connected ? 3 : 2;
    buttons.Connect.disabled = busy || !credentialFields.every((input) => input.value.trim());
    buttons.Connect.textContent = signedIn ? 'Reconnect' : 'Connect';
    ['siteQuery', 'siteId', 'driveId', 'folderId', 'newFolder', 'listId']
      .forEach((name) => showField(name, step >= 2));
    [buttons['Fetch sites'], buttons['Fetch libraries'], buttons['Fetch folders'], buttons['Create folder'],
      buttons['Fetch lists']].forEach((button) => showGroupOf(button, step >= 2));
    if (buttons['Fetch libraries']) buttons['Fetch libraries'].disabled = busy || !field('siteId').value;
    if (buttons['Fetch lists']) buttons['Fetch lists'].disabled = busy || !field('siteId').value;
    if (buttons['Fetch folders'] && provider === 'sharepoint') {
      buttons['Fetch folders'].disabled = busy || !field('driveId').value;
    }
    if (buttons['Open folder']) {
      buttons['Open folder'].disabled = busy || !field('folderId').value || field('folderId').value === 'root';
    }
    if (buttons['Create folder']) {
      buttons['Create folder'].disabled = busy || !field('newFolder').value.trim()
        || (provider === 'sharepoint' && !field('driveId').value);
    }
    saveGroup.hidden = step < 2 || !destinationChosen();
    buttons['Save configuration'].disabled = busy || !destinationChosen();
    manageGroup.hidden = !signedIn;
    buttons['Reset configuration'].disabled = busy || !signedIn;
    connectGroup.hidden = false;
  };

  const describe = (saved) => {
    const where = list ? `list "${saved.listName}" on ${saved.siteName}`
      : [saved.siteName, saved.driveName, saved.folderName].filter(Boolean).join(' › ');
    return `"${saved.name}" saves to ${where}. It is ready to select in Forms. Submission delivery was not tested.`;
  };
  const showColumns = (columns) => {
    columnsInfo.textContent = columns?.length
      ? `Columns: ${columns.map((column) => `${column.title}${column.required ? ' *' : ''} (${column.type})`).join(', ')}`
      : '';
    columnsInfo.hidden = !columns?.length;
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

  /* ---------- Load and sign-in status ---------- */
  const applyConnection = (saved) => {
    connection = saved;
    if (!saved) return;
    if (saved.name && !nameField.value) nameField.value = saved.name;
    if (saved.tenantId) field('tenantId').value = saved.tenantId;
    if (saved.clientIdHint) mask(clientIdField, saved.clientIdHint);
    mask(secretField, '••••••••');
    if (saved.siteId) addOption('siteId', saved.siteId, saved.siteName || saved.siteId);
    if (saved.driveId && has('driveId')) addOption('driveId', saved.driveId, saved.driveName || saved.driveId);
    if (saved.driveId) ({ driveId } = saved);
    if (saved.folderId) addOption('folderId', saved.folderId, saved.folderName || saved.folderId);
    if (saved.listId) addOption('listId', saved.listId, saved.listName || saved.listId);
    showColumns(saved.columns);
    summary.textContent = saved.status === 'connected' ? describe(saved) : '';
    summary.hidden = saved.status !== 'connected';
  };
  const loadStatus = async () => {
    const [saved] = await cloudRequest(host, apiUrl, provider, '');
    const changed = saved?.revision !== pollFrom;
    applyConnection(saved);
    return changed;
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
      if (await loadStatus() && connection) {
        stopPolling();
        status.textContent = `Signed in with Microsoft. Choose the ${list ? 'site and list' : 'destination folder'}.`;
        update();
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
  buttons.Connect.addEventListener('click', () => run('authorize', {
    name: nameField.value.trim(),
    clientId: clientIdField.value.trim(),
    clientSecret: secretField.value,
    tenantId: field('tenantId').value.trim(),
  }, (body) => {
    secretField.value = '';
    const link = document.createElement('a');
    link.href = body.authorizationUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Continue to Microsoft sign-in';
    status.replaceChildren(link, document.createTextNode('. Approve access in the new tab; this page continues when it is saved (link valid for 10 minutes).'));
    pollFrom = connection?.revision;
    pollUntil = Date.now() + POLL_LIMIT;
    schedule();
  }));

  const resources = (kind, extra, success) => run('resources', { revision: connection.revision, kind, ...extra }, (body) => {
    connection = { ...connection, revision: body.revision };
    success(body);
  });
  buttons['Fetch sites']?.addEventListener('click', () => resources('sites', {
    ...(field('siteQuery').value.trim() ? { query: field('siteQuery').value.trim() } : {}),
  }, (body) => {
    clearSelect('siteId', 'Select SharePoint Site');
    body.resources.forEach((item) => field('siteId').add(new Option(item.name, item.id)));
    status.textContent = body.resources.length ? 'Select a site.' : 'No sites match. Try another search.';
  }));
  buttons['Fetch libraries']?.addEventListener('click', () => resources('drives', { siteId: field('siteId').value }, (body) => {
    clearSelect('driveId', 'Select Document Library');
    body.resources.forEach((item) => field('driveId').add(new Option(item.name, item.id)));
    status.textContent = 'Select a document library, then fetch its folders.';
  }));
  const folders = (parentId, parentName) => resources('folders', {
    ...(parentId ? { folderId: parentId } : {}),
    ...(provider === 'sharepoint' ? { siteId: field('siteId').value, driveId: field('driveId').value } : {}),
  }, (body) => {
    ({ driveId } = body);
    clearSelect('folderId', 'Select Folder');
    field('folderId').add(new Option(parentName, parentId || 'root'));
    body.resources.forEach((item) => field('folderId').add(new Option(item.name, item.id)));
    status.textContent = 'Select a folder (or open one to see its subfolders), or create a folder.';
  });
  buttons['Fetch folders']?.addEventListener('click', () => folders('', '/ (root)'));
  buttons['Open folder']?.addEventListener('click', () => {
    const option = field('folderId').selectedOptions[0];
    folders(option.value, `${option.textContent} /`);
  });
  buttons['Create folder']?.addEventListener('click', () => resources('createFolder', {
    name: field('newFolder').value.trim(),
    folderId: field('folderId').value || 'root',
    ...(provider === 'sharepoint' ? { siteId: field('siteId').value, driveId: field('driveId').value } : {}),
  }, (body) => {
    ({ driveId } = body);
    const [folder] = body.resources;
    addOption('folderId', folder.id, folder.name);
    status.textContent = `Folder "${folder.name}" is selected. Save the configuration.`;
  }));
  buttons['Fetch lists']?.addEventListener('click', () => resources('lists', { siteId: field('siteId').value }, (body) => {
    clearSelect('listId', 'Select SharePoint List');
    body.resources.forEach((item) => field('listId').add(new Option(item.name, item.id)));
    showColumns([]);
    status.textContent = body.resources.length ? 'Select a list.' : 'This site has no lists you can use.';
  }));
  field('listId')?.addEventListener('change', () => {
    showColumns([]);
    if (!field('listId').value) return;
    resources('columns', { siteId: field('siteId').value, listId: field('listId').value }, (body) => {
      showColumns(body.columns);
      status.textContent = 'Review the columns, then save the configuration.';
    });
  });

  buttons['Save configuration'].addEventListener('click', () => run('configure', list
    ? { revision: connection.revision, siteId: field('siteId').value, listId: field('listId').value }
    : {
      revision: connection.revision,
      driveId,
      folderId: field('folderId').value,
      ...(provider === 'sharepoint' ? { siteId: field('siteId').value } : {}),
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
      driveId = undefined;
      credentialFields.forEach((input) => { input.value = ''; unmask(input); });
      ['siteId', 'driveId', 'folderId', 'listId'].forEach((name) => clearSelect(name, 'Select'));
      showColumns([]);
      summary.hidden = true;
      status.textContent = 'Configuration deleted. Enter a name and credentials to create a new one.';
    });
  });

  form.addEventListener('input', (event) => {
    if (event.target === clientIdField) unmask(clientIdField);
    if (event.target === secretField) unmask(secretField);
    if (event.target === field('siteId')) {
      clearSelect('driveId', 'Select Document Library');
      clearSelect('folderId', 'Select Folder');
      clearSelect('listId', 'Select SharePoint List');
      showColumns([]);
    }
    if (event.target === field('driveId')) clearSelect('folderId', 'Select Folder');
    update();
  });
  form.addEventListener('submit', (event) => event.preventDefault());
  window.addEventListener('pagehide', () => {
    stopPolling();
    secretField.value = '';
  });

  status.textContent = `Enter a configuration name and your Microsoft Entra application (Client ID, Client Secret, Tenant ID) to connect ${label}.`;
  update();
  run('', undefined, ([saved]) => {
    applyConnection(saved);
    pollFrom = saved?.revision;
    if (saved?.status === 'connected') status.textContent = 'Saved configuration loaded.';
    else if (saved) status.textContent = `Signed in. Choose the ${list ? 'site and list' : 'destination folder'}.`;
  });
}
