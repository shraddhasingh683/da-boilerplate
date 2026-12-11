import { ConnectionError, aepRequest } from './connections.js';

export default function enableAEPAuthoring(status, host, apiUrl) {
  const form = status.closest('form');
  const field = (name) => form.elements.namedItem(name);
  const secretField = field('clientSecret');
  const maskSecret = () => {
    secretField.value = '';
    secretField.placeholder = '••••••••';
    secretField.dataset.savedSecret = 'true';
  };
  const clearSecretMask = () => {
    secretField.placeholder = '';
    delete secretField.dataset.savedSecret;
  };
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
    update();
    const progress = {
      authenticate: 'Authenticating and saving OAuth connection...',
      sandboxes: 'Discovering sandboxes using the saved token...',
      configure: 'Saving selected sandbox...',
    };
    status.textContent = progress[action];
    try {
      const body = await aepRequest(host, apiUrl, action, input);
      success(body);
      window.dispatchEvent(new Event('aep-connection-saved'));
    } catch (error) {
      if (error instanceof ConnectionError && ['unauthorized', 'forbidden'].includes(error.reason)) {
        secretField.value = '';
        clearSecretMask();
      }
      status.textContent = error instanceof ConnectionError ? error.message
        : 'The outcome is unconfirmed. Reopen this configuration to reload its status.';
    } finally {
      busy = false;
      update();
    }
  };
  document.querySelector('#preview-notice').textContent = 'OAuth credentials and tokens are stored server-side in DynamoDB. Connect saves authentication first; Save configuration makes a verified sandbox selectable in Forms. This does not test submission delivery.';
  status.textContent = 'Enter Client ID, Client Secret, and OAuth URL to connect.';
  form.addEventListener('input', (event) => {
    generation += 1;
    if (event.target === secretField) clearSecretMask();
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
      clientSecret: secretField.value,
      oauthUrl: field('oauthUrl').value.trim(),
    }, (connection) => {
      revision = connection.revision;
      maskSecret();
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
    secretField.value = '';
    clearSecretMask();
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
    maskSecret();
    status.textContent = 'Saved OAuth connection loaded. Fetch sandboxes to configure it, or enter credentials to reconnect.';
    update();
  }).catch((error) => {
    if (generation === initialGeneration && !busy && !revision) {
      if (error instanceof ConnectionError && error.reason === 'requestUnavailable') {
        status.textContent = 'Saved OAuth status could not be loaded right now. You can still enter credentials and Connect.';
      } else {
        status.textContent = error instanceof ConnectionError ? error.message : 'Unable to load saved OAuth status.';
      }
    }
  });
}
