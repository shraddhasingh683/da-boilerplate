import { cloudRequest, ConnectionError } from './connections.js';

export default function enableProviderAuthoring(provider, status, host, apiUrl) {
  const form = status.closest('form');
  const field = (name) => form.elements.namedItem(name);
  const buttons = [...form.querySelectorAll('.configuration-actions button')];
  const microsoft = provider !== 'marketo';
  const credentialNames = microsoft ? ['clientId', 'clientSecret', 'tenantId']
    : ['clientId', 'clientSecret', 'identityUrl'];
  let busy = false;
  let revision;
  let driveId;
  let generation = 0;
  const reset = (name, label) => field(name)?.replaceChildren(new Option(label, ''));
  const validCredentials = () => credentialNames.every((name) => field(name).value.trim()
    && field(name).validity.valid);
  const update = () => {
    form.querySelectorAll('input, select, button').forEach((control) => { control.disabled = busy; });
    buttons[0].disabled = busy || !validCredentials();
    if (!microsoft) return;
    buttons[1].disabled = busy;
    buttons[2].disabled = busy || !revision;
    if (provider === 'sharepoint') {
      buttons[3].disabled = busy || !revision || !field('siteId').value;
      buttons[4].disabled = busy || !revision || !field('driveId').value;
    }
    buttons.at(-2).disabled = busy || !revision || !driveId || !field('folderId').value;
    buttons.at(-1).disabled = busy || !revision || !driveId || !field('folderId').value;
  };
  const request = async (action, input, success) => {
    if (busy) return;
    const current = generation;
    busy = true;
    update();
    status.textContent = 'Contacting connection service...';
    try {
      const body = await cloudRequest(host, apiUrl, provider, action, input);
      if (generation !== current) return;
      success(body);
      window.dispatchEvent(new Event('aep-connection-saved'));
    } catch (error) {
      if (error instanceof ConnectionError && ['unauthorized', 'forbidden'].includes(error.reason)) {
        field('clientSecret').value = '';
      }
      if (generation === current) {
        status.textContent = error instanceof ConnectionError
          ? error.message : 'The outcome is unconfirmed. Reload OAuth status before retrying.';
      }
    } finally {
      busy = false;
      update();
    }
  };
  buttons[0].addEventListener('click', () => {
    if (buttons[0].disabled) return;
    const credentials = Object.fromEntries(credentialNames.map((name) => [
      name, name === 'clientSecret' ? field(name).value : field(name).value.trim(),
    ]));
    request(microsoft ? 'authorize' : 'connect', credentials, (body) => {
      field('clientSecret').value = '';
      if (microsoft) {
        const link = document.createElement('a');
        link.textContent = 'Continue to Microsoft authorization';
        link.href = body.authorizationUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        status.replaceChildren(link, document.createTextNode('. After consent, return here and choose Reload OAuth status.'));
      } else {
        status.textContent = 'Marketo connection saved. Submission delivery was not tested.';
      }
    });
  });
  if (microsoft) {
    buttons[1].addEventListener('click', () => {
      request('', undefined, (items) => {
        revision = items[0]?.revision;
        driveId = undefined;
        reset('folderId', 'Select Folder');
        if (provider === 'sharepoint') {
          reset('siteId', 'Select SharePoint Site');
          reset('driveId', 'Select Document Library');
        }
        status.textContent = revision ? 'OAuth connection loaded. Fetch resources to select the destination.'
          : 'No OAuth connection is saved. Connect and complete Microsoft authorization first.';
      });
    });
    const resources = (kind, browse = false) => {
      const parent = browse ? field('folderId').value : 'root';
      const parentName = browse ? field('folderId').selectedOptions[0]?.textContent : 'Root';
      return request('resources', {
        revision,
        kind,
        ...(browse ? { folderId: parent } : {}),
        ...(provider === 'sharepoint' && field('siteId').value ? { siteId: field('siteId').value } : {}),
        ...(provider === 'sharepoint' && field('driveId').value ? { driveId: field('driveId').value } : {}),
      }, (body) => {
        revision = body.revision;
        const name = { sites: 'siteId', drives: 'driveId', folders: 'folderId' }[kind];
        reset(name, { sites: 'Select SharePoint Site', drives: 'Select Document Library', folders: 'Select Folder' }[kind]);
        if (kind === 'folders') {
          driveId = body.driveId;
          field(name).add(new Option(parentName, parent));
        }
        body.resources.forEach((item) => field(name).add(new Option(item.name, item.id)));
        status.textContent = 'Select the destination. Saving verifies the document library and folder again.';
      });
    };
    buttons[2].addEventListener('click', () => resources(provider === 'sharepoint' ? 'sites' : 'folders'));
    if (provider === 'sharepoint') {
      buttons[3].addEventListener('click', () => resources('drives'));
      buttons[4].addEventListener('click', () => resources('folders'));
    }
    buttons.at(-2).addEventListener('click', () => resources('folders', true));
    buttons.at(-1).addEventListener('click', () => request('configure', {
      revision,
      driveId,
      folderId: field('folderId').value,
      ...(provider === 'sharepoint' ? { siteId: field('siteId').value } : {}),
    }, (body) => {
      revision = body.revision;
      status.textContent = 'Configuration saved. Return to Forms and refresh cloud configurations. Submission delivery was not tested.';
    }));
  }
  form.addEventListener('input', (event) => {
    generation += 1;
    if (microsoft && credentialNames.includes(event.target.name)) {
      revision = undefined;
      driveId = undefined;
      reset('folderId', 'Select Folder');
    }
    if (microsoft && ['siteId', 'driveId'].includes(event.target.name)) {
      driveId = undefined;
      reset('folderId', 'Select Folder');
      if (event.target.name === 'siteId') reset('driveId', 'Select Document Library');
    }
    update();
  });
  form.addEventListener('submit', (event) => event.preventDefault());
  window.addEventListener('pagehide', () => {
    generation += 1;
    revision = undefined;
    field('clientSecret').value = '';
    update();
  });
  status.textContent = microsoft ? 'Connect, complete Microsoft consent, then reload OAuth status to select a destination.'
    : 'Enter Client ID, Client Secret, and Identity URL to connect and save.';
  update();
}
