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
  // A saved Client ID is shown only as its last characters (clientIdHint from the Collector).
  const clientIdField = field('clientId');
  const maskClientId = (hint) => {
    clientIdField.value = '';
    clientIdField.placeholder = hint;
    clientIdField.dataset.savedClientId = 'true';
  };
  const clearClientIdMask = () => {
    clientIdField.placeholder = '';
    delete clientIdField.dataset.savedClientId;
  };
  const nameField = field('name');
  const oauthFields = ['clientId', 'clientSecret', 'oauthUrl'].map(field);
  const destinationFields = ['orgId', 'platformUrl'].map(field);
  const actions = form.querySelector('.configuration-actions');
  const [connect, discover, save, fetchResources, saveResources, reset, refreshSchema] = actions.querySelectorAll('button');
  const sandbox = field('sandbox_name');
  const dataset = field('dataset_id');
  const schema = field('schema_id');
  // Each step's buttons sit right after the last field that step uses.
  const placeAfter = (name, ...buttons) => {
    const group = document.createElement('div');
    group.className = 'configuration-actions step-actions';
    group.append(...buttons);
    field(name).closest('.configuration-field').after(group);
  };
  placeAfter('orgId', connect);
  placeAfter('platformUrl', discover);
  placeAfter('sandbox_name', save);
  placeAfter('dataset_id', fetchResources, saveResources);
  // The stored schema snapshot feeds the AEP Data Source plugin.
  const schemaInfo = document.createElement('p');
  schemaInfo.className = 'dataset-preview schema-info';
  schemaInfo.setAttribute('role', 'status');
  schemaInfo.hidden = true;
  saveResources.closest('.step-actions').after(schemaInfo);
  const showSchema = (snapshot) => {
    schemaInfo.textContent = `Schema "${snapshot.schemaTitle}" stored: ${snapshot.fieldCount} fields`
      + ` (fetched ${new Date(snapshot.fetchedAt).toLocaleString()}). Use it in the AEP Data Source plugin.`;
    schemaInfo.hidden = false;
  };
  const resetGroup = document.createElement('div');
  resetGroup.className = 'configuration-actions step-actions reset-actions';
  resetGroup.append(refreshSchema, reset);
  schemaInfo.after(resetGroup);
  // Steps appear one at a time: connect → sandbox → schema & dataset → manage.
  const showField = (name, visible) => { field(name).closest('.configuration-field').hidden = !visible; };
  const showGroup = (button, visible) => { button.closest('.step-actions').hidden = !visible; };
  actions.hidden = true;
  const preview = document.createElement('p');
  preview.className = 'dataset-preview';
  preview.setAttribute('role', 'status');
  preview.hidden = true;
  dataset.closest('.configuration-field').append(preview);
  let busy = false;
  let revision;
  let generation = 0;
  // The sandbox saved on the Collector; schemas and datasets are discovered within it.
  let savedSandbox;
  let saved = {};
  const clearSandboxes = () => {
    sandbox.replaceChildren(new Option('Select a Sandbox', ''));
  };
  const clearResources = () => {
    dataset.replaceChildren(new Option('Select a Dataset', ''));
    schema.replaceChildren(new Option('Select a Schema', ''));
    preview.hidden = true;
    preview.textContent = '';
  };
  const selectedText = (select) => select.selectedOptions[0]?.dataset.name || '';
  const hasOption = (select, value) => [...select.options].some((option) => option.value === value);
  const valid = (fields) => fields.every((input) => input.value.trim() && input.validity.valid);
  const configName = () => nameField.value.trim();
  // Narrow datasets to the chosen schema; datasets without a reported schema stay listed.
  const filterDatasets = () => {
    [...dataset.options].slice(1).forEach((option) => {
      const { schemaId } = option.dataset;
      option.hidden = !!schema.value && !!schemaId && schemaId !== schema.value;
    });
    if (dataset.selectedOptions[0]?.hidden) dataset.value = '';
  };
  const update = () => {
    form.querySelectorAll('input, select, button').forEach((control) => { control.disabled = busy; });
    connect.disabled = busy || !valid([nameField, ...oauthFields]);
    discover.disabled = busy || !revision || !valid(destinationFields);
    save.hidden = !sandbox.value;
    save.disabled = busy || !revision || !sandbox.value
      || !valid([nameField, ...destinationFields]);
    const sandboxSaved = !!savedSandbox && sandbox.value === savedSandbox;
    fetchResources.disabled = busy || !revision || !sandboxSaved;
    dataset.disabled = busy || dataset.options.length < 2;
    schema.disabled = busy || schema.options.length < 2;
    saveResources.disabled = busy || !revision || !sandboxSaved || !dataset.value || !schema.value
      || !valid([nameField, ...destinationFields]);
    reset.hidden = !revision;
    reset.disabled = busy || !revision;
    refreshSchema.hidden = !saved.datasetId;
    refreshSchema.disabled = busy || !revision || !saved.datasetId;
    let step = 4;
    if (!revision) step = 1;
    else if (!savedSandbox) step = 2;
    else if (!saved.datasetId) step = 3;
    ['platformUrl', 'sandbox_name'].forEach((name) => showField(name, step >= 2));
    showGroup(discover, step >= 2);
    showGroup(save, step >= 2);
    ['schema_id', 'dataset_id'].forEach((name) => showField(name, step >= 3));
    showGroup(fetchResources, step >= 3);
    if (step < 4) schemaInfo.hidden = true;
    resetGroup.hidden = !revision;
  };
  const destination = () => ({
    revision, imsOrgId: field('orgId').value.trim(), platformUrl: field('platformUrl').value.trim(),
  });
  const addSandbox = (name, title = name) => {
    if (!hasOption(sandbox, name)) {
      sandbox.add(new Option(title === name ? name : `${title} (${name})`, name));
    }
    sandbox.value = name;
  };
  const run = async (action, input, success) => {
    if (busy) return;
    busy = true;
    update();
    const progress = {
      authenticate: 'Authenticating and saving OAuth connection...',
      sandboxes: 'Discovering sandboxes using the saved token...',
      configure: 'Saving configuration...',
      resources: 'Discovering schemas and datasets in the saved sandbox...',
      dataset: 'Loading the selected dataset and its schema...',
      reset: 'Deleting the saved configuration...',
      schema: 'Fetching and storing the full dataset schema...',
    };
    status.textContent = progress[action];
    try {
      const body = await aepRequest(host, apiUrl, action, input);
      success(body);
      if (['authenticate', 'configure', 'reset'].includes(action)) {
        window.dispatchEvent(new Event('aep-connection-saved'));
      }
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
  status.textContent = 'Enter a configuration name, Client ID, Client Secret, and OAuth URL to connect.';
  form.addEventListener('input', (event) => {
    generation += 1;
    if (event.target === secretField) clearSecretMask();
    if (event.target === clientIdField) clearClientIdMask();
    if (oauthFields.includes(event.target)) {
      revision = undefined;
      savedSandbox = undefined;
      clearSandboxes();
      clearResources();
    } else if (destinationFields.includes(event.target)) {
      clearSandboxes();
      clearResources();
    }
    update();
  });
  sandbox.addEventListener('change', () => {
    clearResources();
    update();
  });
  schema.addEventListener('change', () => {
    filterDatasets();
    preview.hidden = true;
    update();
  });
  dataset.addEventListener('change', () => {
    preview.hidden = true;
    const schemaId = dataset.selectedOptions[0]?.dataset.schemaId;
    if (schemaId && hasOption(schema, schemaId)) {
      schema.value = schemaId;
    }
    update();
    if (!dataset.value) return;
    run('dataset', { revision, datasetId: dataset.value }, (body) => {
      const schemaName = body.schema?.name || 'no schema reported';
      preview.textContent = `Dataset "${body.dataset.name}" uses XDM schema "${schemaName}".`;
      preview.hidden = false;
      if (body.schema?.id && hasOption(schema, body.schema.id)) {
        schema.value = body.schema.id;
      }
      status.textContent = 'Review the dataset, then save schema & dataset.';
    });
  });
  connect.addEventListener('click', () => {
    if (connect.disabled) return;
    run('authenticate', {
      name: configName(),
      clientId: field('clientId').value.trim(),
      clientSecret: secretField.value,
      oauthUrl: field('oauthUrl').value.trim(),
    }, (connection) => {
      revision = connection.revision;
      savedSandbox = undefined;
      maskSecret();
      clearSandboxes();
      clearResources();
      status.textContent = 'OAuth connection saved. Enter IMS Org ID and Platform URL, then fetch sandboxes.';
    });
  });
  discover.addEventListener('click', () => {
    if (discover.disabled) return;
    clearSandboxes();
    clearResources();
    run('sandboxes', destination(), (body) => {
      body.sandboxes.forEach((item) => sandbox.add(new Option(`${item.title} (${item.name})`, item.name)));
      if (savedSandbox && hasOption(sandbox, savedSandbox)) sandbox.value = savedSandbox;
      status.textContent = body.sandboxes.length ? 'Select a sandbox and save configuration.'
        : 'No active sandboxes are accessible to this connection.';
    });
  });
  save.addEventListener('click', () => {
    if (save.disabled) return;
    run('configure', { ...destination(), name: configName(), sandboxName: sandbox.value }, (connection) => {
      revision = connection.revision;
      savedSandbox = connection.sandboxName;
      saved = {};
      clearResources();
      status.textContent = `Sandbox "${connection.sandboxName}" saved. Fetch schemas & datasets to choose where submissions go.`;
    });
  });
  fetchResources.addEventListener('click', () => {
    if (fetchResources.disabled) return;
    clearResources();
    run('resources', { revision }, (body) => {
      body.resources.forEach((item) => {
        // Schemas show their name only; datasets keep the ID, as names can repeat.
        const option = new Option(
          item.kind === 'schema' || item.name === item.id ? item.name : `${item.name} (${item.id})`,
          item.id,
        );
        option.dataset.name = item.name;
        if (item.kind === 'dataset') {
          if (typeof item.schemaId === 'string') option.dataset.schemaId = item.schemaId;
          dataset.add(option);
        } else if (item.kind === 'schema') {
          schema.add(option);
        }
      });
      if (saved.datasetId && hasOption(dataset, saved.datasetId)) {
        dataset.value = saved.datasetId;
      }
      if (saved.schemaId && hasOption(schema, saved.schemaId)) {
        schema.value = saved.schemaId;
      }
      filterDatasets();
      status.textContent = dataset.options.length > 1 ? 'Select a dataset. Its XDM schema is selected automatically when AEP reports it.'
        : 'No datasets are accessible in this sandbox. Create one in AEP, then fetch again.';
    });
  });
  saveResources.addEventListener('click', () => {
    if (saveResources.disabled) return;
    run('configure', {
      ...destination(),
      name: configName(),
      sandboxName: savedSandbox,
      schemaId: schema.value,
      schemaName: selectedText(schema),
      schemaRef: schema.value,
      datasetId: dataset.value,
      datasetName: selectedText(dataset),
    }, (connection) => {
      revision = connection.revision;
      saved = { schemaId: connection.schemaId, datasetId: connection.datasetId };
      status.textContent = `Saved dataset "${connection.datasetName || connection.datasetId}" for sandbox "${connection.sandboxName}". This configuration is now ready in Forms. Submission delivery was not tested.`;
      window.dispatchEvent(new Event('aep-configuration-ready'));
      // Store the dataset's full schema for the Data Source plugin.
      window.setTimeout(() => refreshSchema.click());
    });
  });
  refreshSchema.addEventListener('click', () => {
    if (refreshSchema.disabled) return;
    const message = status.textContent;
    run('schema', { revision }, (snapshot) => {
      showSchema(snapshot);
      status.textContent = message;
    });
  });
  // Reset needs two clicks: the first arms it for a few seconds, the second deletes.
  const resetLabel = reset.textContent;
  let resetTimer;
  const disarmReset = () => {
    window.clearTimeout(resetTimer);
    resetTimer = undefined;
    reset.textContent = resetLabel;
    reset.classList.remove('armed');
  };
  reset.addEventListener('click', () => {
    if (reset.disabled) return;
    if (!resetTimer) {
      reset.textContent = 'Click again to delete this configuration';
      reset.classList.add('armed');
      resetTimer = window.setTimeout(disarmReset, 6000);
      return;
    }
    disarmReset();
    run('reset', { revision }, () => {
      revision = undefined;
      savedSandbox = undefined;
      saved = {};
      schemaInfo.hidden = true;
      ['name', 'orgId'].forEach((name) => { field(name).value = ''; });
      clientIdField.value = '';
      clearClientIdMask();
      secretField.value = '';
      clearSecretMask();
      clearSandboxes();
      clearResources();
      status.textContent = 'Configuration deleted. Enter a name and credentials to create a new one.';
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
    // The Collector reports a generated name when none was saved; do not prefill it as if authored.
    const generated = ['AEP (configuration incomplete)', `AEP (${connection.sandboxName})`];
    if (connection.name && !generated.includes(connection.name)) nameField.value = connection.name;
    if (connection.clientIdHint) maskClientId(connection.clientIdHint);
    if (connection.imsOrgId) field('orgId').value = connection.imsOrgId;
    if (connection.platformUrl) field('platformUrl').value = connection.platformUrl;
    maskSecret();
    if (connection.status === 'connected' && connection.sandboxName) {
      savedSandbox = connection.sandboxName;
      addSandbox(connection.sandboxName);
      saved = { schemaId: connection.schemaId, datasetId: connection.datasetId };
      if (connection.datasetId) {
        aepRequest(host, apiUrl, 'schema').then(showSchema).catch(() => {
          schemaInfo.textContent = 'No schema is stored for this dataset yet. Use Refresh schema.';
          schemaInfo.hidden = false;
        });
      }
      status.textContent = connection.datasetId
        ? `Saved configuration loaded: sandbox "${connection.sandboxName}", dataset "${connection.datasetName || connection.datasetId}". Fetch schemas & datasets to change it.`
        : `Sandbox "${connection.sandboxName}" is saved. Fetch schemas & datasets to finish the configuration.`;
    } else {
      status.textContent = 'Saved OAuth connection loaded. Fetch sandboxes to configure it, or enter credentials to reconnect.';
    }
    update();
  }).catch((error) => {
    if (generation === initialGeneration && !busy && !revision) {
      if (error instanceof ConnectionError
          && ['requestUnavailable', 'localRequestUnavailable'].includes(error.reason)) {
        status.textContent = 'Saved OAuth status could not be loaded right now. You can still enter credentials and Connect.';
      } else {
        status.textContent = error instanceof ConnectionError ? error.message : 'Unable to load saved OAuth status.';
      }
    }
  });
}
