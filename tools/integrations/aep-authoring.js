import { ConnectionError, aepRequest } from './connections.js';

export default function enableAEPAuthoring(status, host, apiUrl) {
  const form = status.closest('form');
  const field = (name) => form.elements.namedItem(name);
  const oauthFields = ['clientId', 'clientSecret', 'oauthUrl'].map(field);
  const destinationFields = ['orgId', 'platformUrl'].map(field);
  const [connect, discover, save] = form.querySelectorAll('.configuration-actions button');
  const sandbox = field('sandbox_name');
  let busy = false;
  let revision;
  let generation = 0;
  const clearSandboxes = () => {
    sandbox.replaceChildren(new Option('Select a Sandbox', ''));
  };
  const valid = (fields) => fields.every((input) => input.value.trim() && input.validity.valid);
  const update = () => {
    form.querySelectorAll('input, select, button').forEach((control) => { control.disabled = busy; });
    connect.disabled = busy || !valid(oauthFields);
    discover.disabled = busy || !revision || !valid(destinationFields);
    save.disabled = busy || !revision || !sandbox.value || !valid(destinationFields);
  };
  const destination = () => ({
    revision, imsOrgId: field('orgId').value.trim(), platformUrl: field('platformUrl').value.trim(),
  });
  const run = async (action, input, success) => {
    if (busy) return;
    busy = true;
    const current = generation;
    update();
    const progress = {
      authenticate: 'Authenticating and saving OAuth connection...',
      sandboxes: 'Discovering sandboxes using the saved token...',
      configure: 'Saving selected sandbox...',
    };
    status.textContent = progress[action];
    try {
      const body = await aepRequest(host, apiUrl, action, input);
      if (current !== generation) return;
      success(body);
      window.dispatchEvent(new Event('aep-connection-saved'));
    } catch (error) {
      if (current === generation) {
        if (error instanceof ConnectionError && ['unauthorized', 'forbidden'].includes(error.reason)) {
          field('clientSecret').value = '';
        }
        status.textContent = error instanceof ConnectionError ? error.message
          : 'The outcome is unconfirmed. Reopen this configuration to reload its status.';
      }
    } finally {
      busy = false;
      update();
    }
  };
  document.querySelector('#preview-notice').textContent = 'OAuth credentials and tokens are stored server-side in DynamoDB. Connect saves authentication first; Save configuration makes a verified sandbox selectable in Forms. This does not test submission delivery.';
  status.textContent = 'Enter Client ID, Client Secret, and OAuth URL to connect.';
  form.addEventListener('input', (event) => {
    generation += 1;
    if (oauthFields.includes(event.target)) {
      revision = undefined;
      clearSandboxes();
    } else if (destinationFields.includes(event.target)) {
      clearSandboxes();
    }
    update();
  });
  connect.addEventListener('click', () => {
    if (connect.disabled) return;
    run('authenticate', {
      clientId: field('clientId').value.trim(),
      clientSecret: field('clientSecret').value,
      oauthUrl: field('oauthUrl').value.trim(),
    }, (connection) => {
      revision = connection.revision;
      field('clientSecret').value = '';
      clearSandboxes();
      status.textContent = 'OAuth connection saved. Enter IMS Org ID and Platform URL, then fetch sandboxes.';
    });
  });
  discover.addEventListener('click', () => {
    if (discover.disabled) return;
    clearSandboxes();
    run('sandboxes', destination(), (body) => {
      body.sandboxes.forEach((item) => sandbox.add(new Option(`${item.title} (${item.name})`, item.name)));
      status.textContent = body.sandboxes.length ? 'Select a sandbox and save configuration.'
        : 'No active sandboxes are accessible to this connection.';
    });
  });
  save.addEventListener('click', () => {
    if (save.disabled) return;
    run('configure', { ...destination(), sandboxName: sandbox.value }, (connection) => {
      revision = connection.revision;
      status.textContent = `Configuration saved for sandbox "${connection.sandboxName}". Return to Forms and refresh cloud configurations. Submission delivery was not tested.`;
    });
  });
  form.addEventListener('submit', (event) => { event.preventDefault(); });
  window.addEventListener('pagehide', () => {
    generation += 1;
    revision = undefined;
    field('clientSecret').value = '';
    update();
  });
  update();
  const initialGeneration = generation;
  aepRequest(host, apiUrl).then((connections) => {
    if (generation !== initialGeneration || busy || !connections.length) return;
    const [connection] = connections;
    revision = connection.revision;
    if (connection.imsOrgId) field('orgId').value = connection.imsOrgId;
    if (connection.platformUrl) field('platformUrl').value = connection.platformUrl;
    status.textContent = 'Saved OAuth connection loaded. Fetch sandboxes to configure it, or enter credentials to reconnect.';
    update();
  }).catch((error) => {
    if (generation === initialGeneration && !busy) {
      if (error instanceof ConnectionError && error.reason === 'requestUnavailable') {
        status.textContent = 'Saved OAuth status could not be loaded right now. You can still enter credentials and Connect.';
      } else {
        status.textContent = error instanceof ConnectionError ? error.message : 'Unable to load saved OAuth status.';
      }
    }
  });
}
