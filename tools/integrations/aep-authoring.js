import {
  ConnectionError, createAEPConnection, validateAEPConnection,
} from './connections.js';

export default function enableAEPAuthoring(status, host, apiUrl) {
  const form = status.closest('form');
  const field = (name) => form.elements.namedItem(name);
  const credentialFields = ['clientId', 'clientSecret', 'orgId'].map(field);
  const [connect, save] = form.querySelectorAll('.configuration-actions button');
  const previous = field('sandbox_name');
  const sandbox = document.createElement('select');
  sandbox.id = previous.id;
  sandbox.name = previous.name;
  sandbox.required = true;
  sandbox.setAttribute('aria-describedby', previous.getAttribute('aria-describedby') || 'preview-notice');
  previous.replaceWith(sandbox);
  const controls = [...form.querySelectorAll('input, select, button')];
  let busy = false;
  let verified = false;
  let saved = false;
  let saveKey;
  let credentialRevision = 0;
  const missingCredentials = () => credentialFields
    .filter((input) => !input.value.trim() || !input.validity.valid);
  const update = () => {
    controls.forEach((control) => { control.disabled = busy || saved; });
    connect.disabled = busy || saved || missingCredentials().length > 0;
    sandbox.disabled = busy || saved || !verified;
    save.disabled = busy || saved || !verified || !sandbox.value || !form.checkValidity();
  };
  const resetSandboxes = () => {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Connect to load sandboxes';
    sandbox.replaceChildren(option);
    verified = false;
  };
  const credentials = () => ({
    client_id: field('clientId').value.trim(),
    client_secret: field('clientSecret').value,
    orgId: field('orgId').value.trim(),
  });
  const showError = (error) => {
    if (error instanceof ConnectionError && ['unauthorized', 'forbidden'].includes(error.reason)) {
      verified = false;
      field('clientSecret').value = '';
    }
    status.textContent = error instanceof ConnectionError
      ? error.message : 'The connection request failed. If saving, retry without changing values.';
  };
  field('name').pattern = '[a-z0-9][a-z0-9\\-]*';
  field('name').maxLength = 100;
  field('title').maxLength = 200;
  field('clientId').maxLength = 256;
  field('clientSecret').maxLength = 4096;
  field('platformUrl').value = 'https://platform.adobe.io';
  field('platformUrl').readOnly = true;
  save.textContent = host.returnToCatalog ? 'Save & Close' : 'Save connection';
  resetSandboxes();
  update();
  document.querySelector('#preview-notice').textContent = 'Connect checks your DA permissions, validates AEP credentials server-side, and discovers sandboxes. Credentials are sent only when you choose Connect or Save, and stored only when you save.';
  status.textContent = 'Enter Client ID, Client Secret, and IMS Org ID to enable Connect.';

  form.addEventListener('input', (event) => {
    saveKey = undefined;
    if (credentialFields.includes(event.target)) {
      credentialRevision += 1;
      resetSandboxes();
      const missing = missingCredentials();
      status.textContent = missing.length
        ? `Complete ${missing.map((input) => input.labels[0].textContent.replace(/\s*\*$/, '')).join(', ')} to enable Connect.`
        : 'Ready to Connect. Choose Connect to check permissions and discover AEP sandboxes.';
    }
    update();
  });
  sandbox.addEventListener('change', () => {
    saveKey = undefined;
    update();
  });
  connect.addEventListener('click', async () => {
    if (busy || saved || !credentialFields.every((input) => input.reportValidity())) return;
    busy = true;
    const revision = credentialRevision;
    resetSandboxes();
    update();
    status.textContent = 'Validating AEP credentials and discovering sandboxes...';
    try {
      const sandboxes = await validateAEPConnection(host, apiUrl, credentials());
      if (revision !== credentialRevision) return;
      sandbox.firstElementChild.textContent = 'Select a sandbox';
      sandboxes.forEach((item) => {
        const option = document.createElement('option');
        option.value = item.name;
        option.textContent = item.title ? `${item.title} (${item.name})` : item.name;
        sandbox.append(option);
      });
      verified = sandboxes.length > 0;
      status.textContent = verified
        ? 'Connected. Select a sandbox and complete Title and Configuration Name to enable Save.'
        : 'No active, accessible AEP sandbox was found. Nothing has been saved.';
    } catch (error) {
      showError(error);
    } finally {
      busy = false;
      update();
    }
  });
  save.addEventListener('click', async () => {
    if (busy || saved || !verified || !form.reportValidity()) return;
    saveKey ||= crypto.randomUUID();
    const revision = credentialRevision;
    busy = true;
    update();
    status.textContent = 'Revalidating and saving the AEP connection...';
    try {
      const connection = await createAEPConnection(host, apiUrl, {
        ...credentials(),
        title: field('title').value.trim(),
        name: field('name').value.trim(),
        sandbox_name: sandbox.value,
      }, saveKey);
      saved = true;
      field('clientSecret').value = '';
      status.textContent = `Connection "${connection.name}" saved. Return to Forms and refresh the cloud configurations.`;
    } catch (error) {
      showError(error);
    } finally {
      busy = false;
      update();
    }
    if (saved && host.returnToCatalog && revision === credentialRevision) {
      try {
        host.returnToCatalog();
      } catch {
        status.textContent = 'Connection saved. Use Back to integrations to close this view.';
      }
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!save.disabled) save.click();
    else if (!connect.disabled) connect.click();
  });
  window.addEventListener('pagehide', () => {
    credentialRevision += 1;
    field('clientSecret').value = '';
    verified = false;
    if (!saved) status.textContent = 'This view was left. Re-enter the client secret and Connect again.';
    update();
  });
}
