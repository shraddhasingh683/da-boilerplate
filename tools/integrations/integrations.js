import { getConfigurationFields, getIntegration, integrations } from './configuration-fields.js';
import connectDAHost from './da-host.js';
import { ConnectionError, listConnections } from './connections.js';
import enableAEPAuthoring from './aep-authoring.js';
import enableProviderAuthoring from './provider-authoring.js';
import enableGoogleAuthoring from './google-authoring.js';
import enableMicrosoftAuthoring from './microsoft-authoring.js';
import enableMondayAuthoring from './monday-authoring.js';
import formReturnUrl from './return-url.js';

const activeProviders = ['aep', 'marketo', 'onedrive', 'sharepoint', 'sharepoint-list', 'google-drive', 'google-sheets', 'monday'];
const microsoftProviders = ['onedrive', 'sharepoint', 'sharepoint-list'];

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderCatalog(items, root) {
  const catalog = element('div', '', 'integration-catalog');
  items.forEach((integration) => {
    const card = element('article', '', 'integration-card');
    card.append(element('h2', integration.title), element('p', integration.description));
    const link = element('a', integration.connectLabel || `Connect to ${integration.title}`);
    link.href = activeProviders.includes(integration.id) ? `./integrations/${integration.id}.html`
      : `?provider=${encodeURIComponent(integration.id)}`;
    if (activeProviders.includes(integration.id)) link.dataset.provider = integration.id;
    card.append(link);
    catalog.append(card);
  });
  root.append(catalog);
}

function renderField(field, provider) {
  const wrapper = element('div', '', 'configuration-field');
  const label = element('label', `${field.label}${field.required ? ' *' : ''}`);
  const input = element(field.options ? 'select' : 'input');
  input.id = `integration-${field.name}`;
  input.name = field.name;
  input.required = !!field.required;
  label.htmlFor = input.id;
  if (field.options) {
    field.options.forEach((option) => {
      const value = typeof option === 'string' ? option : option.value;
      const optionNode = element('option', typeof option === 'string' ? option : option.label);
      optionNode.value = value;
      input.append(optionNode);
    });
  } else {
    input.type = field.secret ? 'password' : field.type || 'text';
    input.autocomplete = 'off';
    input.readOnly = !!field.readOnly;
    if (field.value) input.value = field.value;
    input.disabled = !!field.secret && !activeProviders.includes(provider);
    if (field.secret) {
      input.setAttribute('aria-describedby', 'preview-notice');
      window.addEventListener('pagehide', () => { input.value = ''; });
    }
  }
  wrapper.append(label, input);
  if (field.help) {
    const help = element('p', field.help, 'field-help');
    help.id = `${input.id}-help`;
    input.setAttribute('aria-describedby', help.id);
    wrapper.append(help);
  }
  return wrapper;
}

function renderConfiguration(integration, root) {
  root.classList.add('configuration-view');
  root.append(element('h2', `${integration.title} Configuration`));
  if (integration.pending) {
    root.append(element('p', integration.pending, 'contract-notice'));
    return undefined;
  }
  if (integration.note) root.append(element('p', integration.note, 'contract-notice'));
  if (integration.source) {
    const source = element('a', 'AEM configuration reference');
    source.href = integration.source;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    root.append(source);
  }
  const form = element('form', '', 'configuration-form');
  form.autocomplete = 'off';
  form.setAttribute('aria-label', `${integration.title} configuration`);
  form.setAttribute('aria-describedby', 'preview-notice');
  const fields = element('div');
  const authentication = element('div');
  const baseFields = getConfigurationFields(integration.id);
  baseFields.forEach((field) => fields.append(renderField(field, integration.id)));
  form.append(fields, authentication);

  if (integration.id === 'rest') {
    const mode = fields.querySelector('[name="selectAuthentication"]');
    const updateAuthentication = (headerValue = 'Authorization Bearer') => {
      const authFields = getConfigurationFields(integration.id, mode.value, headerValue)
        .slice(baseFields.length);
      authentication.replaceChildren(...authFields.map(renderField));
      const header = authentication.querySelector('[name="selectHeader"]');
      if (header) {
        header.value = headerValue;
        header.addEventListener('change', () => {
          const previous = authentication.querySelector('[name="customHeader"]')?.closest('.configuration-field');
          previous?.remove();
          const selectedFields = getConfigurationFields(integration.id, mode.value, header.value);
          const custom = selectedFields.find((field) => field.name === 'customHeader');
          if (custom) authentication.append(renderField(custom));
        });
      }
    };
    mode.addEventListener('change', () => updateAuthentication());
  }

  const actions = element('div', '', 'configuration-actions');
  const actionLabels = {
    aep: ['Connect', 'Fetch sandboxes', 'Save configuration', 'Fetch schemas & datasets', 'Save schema & dataset', 'Reset configuration', 'Refresh schema'],
    marketo: ['Connect & save'],
    onedrive: ['Connect', 'Create folder', 'Save configuration', 'Reset configuration'],
    sharepoint: ['Connect', 'Create folder', 'Save configuration', 'Reset configuration'],
    'sharepoint-list': ['Connect', 'Save configuration', 'Reset configuration'],
    'google-drive': ['Connect Google account', 'Reload status'],
    'google-sheets': ['Connect Google account', 'Reload status'],
    monday: ['Connect', 'Save configuration', 'Reset configuration'],
  };
  (actionLabels[integration.id] || ['Connect', 'Save & Close']).forEach((text) => {
    const button = element('button', text);
    button.type = 'button';
    button.disabled = true;
    button.setAttribute('aria-describedby', 'preview-notice');
    actions.append(button);
  });
  const status = element('p', 'Configuration lookup has not completed. No configuration has been created.');
  status.setAttribute('role', 'status');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (integration.id !== 'aep') {
      status.textContent = 'Configuration was not saved. An authenticated connection backend is required.';
    }
  });
  form.append(actions, status);
  root.append(form);
  return status;
}

async function loadSite(integration, status) {
  const contextStatus = document.querySelector('[data-da-context]');
  let lookupStatus = status;
  try {
    const host = await connectDAHost();
    if (!host) {
      contextStatus.textContent = 'Standalone configuration view. Open Integrations from DA Your apps for authenticated site context.';
      if (status) status.textContent = 'Cloud configuration lookup requires authenticated DA site context. No configuration has been created.';
      return;
    }
    const { org, repo } = host.context;
    const appUrl = `https://da.live/app/${org}/${repo}/tools/integrations`;
    document.querySelectorAll('[data-provider]').forEach((link) => {
      link.href = `${appUrl}/${link.dataset.provider}`;
      link.target = '_top';
    });
    const backLink = document.querySelector('[data-back]');
    if (document.querySelector('meta[name="forms-integrations-provider"]') && backLink) {
      backLink.href = appUrl;
      backLink.target = '_top';
    }
    const returnUrl = formReturnUrl(window.location.search, org, repo);
    if (returnUrl) {
      const returnLink = element('a', 'Back to form', 'return-link');
      returnLink.href = returnUrl;
      returnLink.target = '_top';
      document.querySelector('.app-header')?.append(returnLink);
      window.addEventListener('aep-configuration-ready', () => {
        returnLink.textContent = 'Configuration ready - back to form';
        returnLink.focus();
      });
    }
    contextStatus.replaceChildren(document.createTextNode(`DA site: ${org}/${repo}. `));
    const appsLink = element('a', 'Your apps');
    appsLink.href = `https://da.live/apps#/${org}/${repo}`;
    appsLink.target = '_blank';
    appsLink.rel = 'noopener noreferrer';
    contextStatus.append(appsLink);
    if (!status || !integration || integration.pending) return;
    const apiUrl = document.querySelector('meta[name="forms-integrations-api"]')?.content;
    if (activeProviders.includes(integration.id)) {
      const { id } = integration;
      if (id === 'aep') enableAEPAuthoring(status, host, apiUrl);
      else if (id.startsWith('google-')) enableGoogleAuthoring(id, status, host, apiUrl);
      else if (microsoftProviders.includes(id)) enableMicrosoftAuthoring(id, status, host, apiUrl);
      else if (id === 'monday') enableMondayAuthoring(status, host, apiUrl);
      else enableProviderAuthoring(id, status, host, apiUrl);
      lookupStatus = element('p', '', 'connection-lookup-status');
      lookupStatus.setAttribute('role', 'status');
      status.after(lookupStatus);
    }
    let lookupRevision = 0;
    let list;
    const refreshConnections = async () => {
      lookupRevision += 1;
      const revision = lookupRevision;
      lookupStatus.textContent = 'Looking up saved cloud configurations...';
      try {
        const connections = await listConnections(host, integration.id, apiUrl);
        if (revision !== lookupRevision) return;
        list?.remove();
        if (!connections.length) {
          lookupStatus.textContent = `No ${integration.title} cloud configuration is saved for this site.`;
          return;
        }
        lookupStatus.textContent = 'Saved cloud configurations are listed below.';
        list = element('ul', '', 'existing-connections');
        connections.forEach((connection) => {
          const state = connection.status;
          list.append(element('li', `${connection.name} (${state})`));
        });
        lookupStatus.after(list);
      } catch (error) {
        if (revision === lookupRevision) {
          const unreachable = error instanceof ConnectionError
            && ['requestUnavailable', 'localRequestUnavailable'].includes(error.reason);
          if (unreachable && status) {
            // The configuration form already reports that the Collector is unreachable.
            lookupStatus.textContent = '';
          } else if (unreachable) {
            lookupStatus.textContent = 'Saved cloud configuration lookup is temporarily unavailable. You can still continue with Connect.';
          } else {
            lookupStatus.textContent = error instanceof ConnectionError
              ? error.message : 'Unable to load cloud configurations.';
          }
        }
      }
    };
    if (activeProviders.includes(integration.id)) {
      window.addEventListener('aep-connection-saved', refreshConnections);
    }
    await refreshConnections();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to initialize Integrations.';
    if (status) {
      lookupStatus.textContent = error instanceof ConnectionError ? message : 'Unable to load cloud configurations. Reopen Integrations from DA Your apps.';
    } else {
      contextStatus.textContent = message;
    }
  }
}

const root = document.querySelector('[data-integrations-content]');
if (root) {
  const provider = document.querySelector('meta[name="forms-integrations-provider"]')?.content
    || new URLSearchParams(window.location.search).get('provider');
  if (!provider) {
    renderCatalog(integrations.filter((integration) => !integration.parent), root);
    loadSite();
  } else {
    document.querySelector('[data-back]').hidden = false;
    const integration = integrations.find((item) => item.id === provider);
    if (!integration) {
      const error = element('p', 'Unknown integration. Choose an integration from the catalog.');
      error.setAttribute('role', 'alert');
      root.append(error);
    } else if (integration.children) {
      root.append(element('h2', 'Google integrations'));
      renderCatalog(integration.children.map(getIntegration), root);
      loadSite();
    } else {
      loadSite(integration, renderConfiguration(integration, root));
    }
  }
}
