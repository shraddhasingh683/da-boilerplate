/*
 * Microsoft integrations (OneDrive, SharePoint Document Library, SharePoint List): the author's
 * Entra application signs in with Microsoft (authorization code + PKCE in the Collector), then
 * picks the destination from dropdowns that fill themselves: site → library → folder, or
 * site → list. Steps appear one at a time: connect → destination → save → manage.
 */
import { cloudRequest, ConnectionError } from './connections.js';

const LABELS = { onedrive: 'OneDrive', sharepoint: 'SharePoint', 'sharepoint-list': 'SharePoint List' };
const DEFAULT_FOLDER = 'forms-ootb-storage-adaptive-forms-submission';
const UP = '__up__';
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
  const selects = ['siteId', 'driveId', 'folderId', 'listId'].filter(has);
  let busy = false;
  let connection;
  let driveId;
  // Folder navigation: the selected folder is the current one; `parents` leads back to the root.
  let folder = { id: 'root', path: '/' };
  let parents = [];
  const loaded = {};
  let pollTimer;
  let pollUntil = 0;
  let pollFrom;

  /* ---------- Layout ---------- */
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
  const columnsInfo = document.createElement('p');
  columnsInfo.className = 'dataset-preview';
  columnsInfo.hidden = true;
  const lastSelect = wrapper(selects.at(-1));
  lastSelect.append(columnsInfo);
  const saveGroup = group(lastSelect, buttons['Create folder'], buttons['Save configuration']);
  const summary = document.createElement('p');
  summary.className = 'dataset-preview schema-info';
  summary.setAttribute('role', 'status');
  summary.hidden = true;
  saveGroup.after(summary);
  const manageGroup = group(summary, buttons['Reset configuration']);
  manageGroup.classList.add('reset-actions');
  actions.hidden = true;

  /* ---------- Helpers ---------- */
  const PLACEHOLDERS = {
    siteId: 'Select a site', driveId: 'Select a library', folderId: 'Select a folder', listId: 'Select a list',
  };
  const fill = (name, items, keep) => {
    const select = field(name);
    if (!select) return;
    select.replaceChildren(new Option(PLACEHOLDERS[name], ''), ...items.map(([value, text]) => new Option(text, value)));
    if (keep && items.some(([value]) => value === keep)) select.value = keep;
  };
  const clear = (...names) => names.forEach((name) => {
    fill(name, []);
    loaded[name] = false;
  });
  const mask = (input, hint) => {
    input.value = '';
    input.placeholder = hint;
  };
  const unmask = (input) => { input.placeholder = ''; };
  const showColumns = (columns) => {
    columnsInfo.textContent = columns?.length
      ? `Columns: ${columns.map((c) => `${c.title}${c.required ? ' *' : ''} (${c.type})`).join(', ')}` : '';
    columnsInfo.hidden = !columns?.length;
  };
  const destinationChosen = () => (list ? !!field('listId').value : !!field('folderId').value);

  const update = () => {
    credentialFields.forEach((input) => { input.disabled = busy; });
    const signedIn = !!connection?.revision;
    buttons.Connect.disabled = busy || !credentialFields.every((input) => input.value.trim());
    buttons.Connect.textContent = signedIn ? 'Reconnect' : 'Connect';
    selects.forEach((name) => { wrapper(name).hidden = !signedIn; });
    if (has('driveId')) field('driveId').disabled = !field('siteId').value;
    if (has('listId')) field('listId').disabled = !field('siteId').value;
    if (has('folderId') && provider === 'sharepoint') field('folderId').disabled = !field('driveId').value;
    saveGroup.hidden = !signedIn;
    if (buttons['Create folder']) {
      buttons['Create folder'].disabled = busy || (provider === 'sharepoint' && !field('driveId').value);
    }
    buttons['Save configuration'].disabled = busy || !destinationChosen();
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
  const loadSites = () => resources('sites', {}, (body) => {
    fill('siteId', body.resources.map((item) => [item.id, item.name]), field('siteId').value);
    loaded.siteId = true;
    status.textContent = body.resources.length ? 'Select a site.' : 'No SharePoint sites are available to this account.';
  });
  const loadLibraries = () => resources('drives', { siteId: field('siteId').value }, (body) => {
    fill('driveId', body.resources.map((item) => [item.id, item.name]), field('driveId').value);
    loaded.driveId = true;
    status.textContent = 'Select a document library.';
  });
  const loadLists = () => resources('lists', { siteId: field('siteId').value }, (body) => {
    fill('listId', body.resources.map((item) => [item.id, item.name]), field('listId').value);
    loaded.listId = true;
    status.textContent = body.resources.length ? 'Select a list.' : 'This site has no lists you can use.';
  });
  const loadColumns = () => resources('columns', {
    siteId: field('siteId').value, listId: field('listId').value,
  }, (body) => {
    showColumns(body.columns);
    status.textContent = 'Review the columns, then save the configuration.';
  });
  const showFolder = (children = []) => {
    const items = [[folder.id, `${folder.path} (selected)`]];
    if (parents.length) items.push([UP, '↑ Up']);
    children.forEach((child) => {
      items.push([child.id, `${folder.path === '/' ? '' : folder.path}/${child.name}`]);
    });
    fill('folderId', items, folder.id);
  };
  const loadFolders = () => resources('folders', {
    ...(folder.id !== 'root' ? { folderId: folder.id } : {}),
    ...(provider === 'sharepoint' ? { siteId: field('siteId').value, driveId: field('driveId').value } : {}),
  }, (body) => {
    ({ driveId } = body);
    showFolder(body.resources);
    loaded.folderId = true;
    status.textContent = 'Choose a folder (choosing one opens it), or create the default folder here.';
  });
  const resetFolder = () => {
    folder = { id: 'root', path: '/' };
    parents = [];
  };
  // Options load when a dropdown is first opened; a saved configuration shows its saved choice.
  const lazy = {
    siteId: loadSites,
    driveId: () => field('siteId').value && loadLibraries(),
    listId: () => field('siteId').value && loadLists(),
    folderId: loadFolders,
  };
  selects.forEach((name) => {
    field(name).addEventListener('pointerdown', () => { if (!loaded[name] && !busy) lazy[name](); });
    field(name).addEventListener('keydown', () => { if (!loaded[name] && !busy) lazy[name](); });
  });
  field('siteId')?.addEventListener('change', () => {
    clear(...['driveId', 'folderId', 'listId'].filter(has));
    resetFolder();
    showColumns([]);
    if (field('siteId').value) (list ? loadLists : loadLibraries)();
    update();
  });
  field('driveId')?.addEventListener('change', () => {
    clear('folderId');
    resetFolder();
    if (field('driveId').value) loadFolders();
    update();
  });
  field('listId')?.addEventListener('change', () => {
    showColumns([]);
    if (field('listId').value) loadColumns();
    update();
  });
  field('folderId')?.addEventListener('change', () => {
    const select = field('folderId');
    if (select.value === UP) {
      folder = parents.pop();
    } else if (select.value && select.value !== folder.id) {
      parents.push(folder);
      folder = { id: select.value, path: select.selectedOptions[0].textContent };
    } else return;
    loadFolders();
  });
  buttons['Create folder']?.addEventListener('click', () => resources('createFolder', {
    name: DEFAULT_FOLDER,
    folderId: folder.id,
    ...(provider === 'sharepoint' ? { siteId: field('siteId').value, driveId: field('driveId').value } : {}),
  }, (body) => {
    ({ driveId } = body);
    const [created] = body.resources;
    parents.push(folder);
    folder = { id: created.id, path: `${folder.path === '/' ? '' : folder.path}/${created.name}` };
    showFolder();
    loaded.folderId = false;
    status.textContent = `Folder "${created.name}" is selected. Save the configuration.`;
  }));

  /* ---------- Sign-in status ---------- */
  const applyConnection = (saved) => {
    connection = saved;
    if (!saved) return;
    if (saved.name && !nameField.value) nameField.value = saved.name;
    if (saved.tenantId) field('tenantId').value = saved.tenantId;
    if (saved.clientIdHint) mask(clientIdField, saved.clientIdHint);
    mask(secretField, '••••••••');
    if (saved.siteId) fill('siteId', [[saved.siteId, saved.siteName || saved.siteId]], saved.siteId);
    if (saved.driveId && has('driveId')) fill('driveId', [[saved.driveId, saved.driveName || saved.driveId]], saved.driveId);
    if (saved.driveId) ({ driveId } = saved);
    if (saved.folderId) {
      folder = { id: saved.folderId, path: saved.folderName || saved.folderId };
      parents = [{ id: 'root', path: '/' }];
      showFolder();
    }
    if (saved.listId) fill('listId', [[saved.listId, saved.listName || saved.listId]], saved.listId);
    showColumns(saved.columns);
    const where = list ? `list "${saved.listName}" on ${saved.siteName}`
      : [saved.siteName, saved.driveName, saved.folderName].filter(Boolean).join(' › ');
    summary.textContent = saved.status === 'connected'
      ? `"${saved.name}" saves to ${where}. It is ready to select in Forms. Submission delivery was not tested.` : '';
    summary.hidden = saved.status !== 'connected';
  };
  // After sign-in, the first dropdown fills itself.
  const startChoosing = () => {
    if (has('siteId')) loadSites();
    else loadFolders();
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
        update();
        startChoosing();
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
    status.replaceChildren(link, document.createTextNode('. Approve access in the new tab; this page continues by itself (link valid for 10 minutes).'));
    pollFrom = connection?.revision;
    pollUntil = Date.now() + POLL_LIMIT;
    schedule();
  }));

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
      resetFolder();
      credentialFields.forEach((input) => { input.value = ''; unmask(input); });
      clear(...selects);
      showColumns([]);
      summary.hidden = true;
      status.textContent = 'Configuration deleted. Enter a name and credentials to create a new one.';
    });
  });

  form.addEventListener('input', (event) => {
    if (event.target === clientIdField) unmask(clientIdField);
    if (event.target === secretField) unmask(secretField);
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
    if (saved?.status === 'connected') status.textContent = 'Saved configuration loaded. Open a dropdown to change it.';
    else if (saved) {
      status.textContent = `Signed in. Choose the ${list ? 'site and list' : 'destination folder'}.`;
      window.setTimeout(startChoosing);
    }
  });
}
