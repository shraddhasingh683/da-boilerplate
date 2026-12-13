export class ConnectionError extends Error {
  constructor(reason) {
    const messages = {
      unavailable: 'The connection service is unavailable. Check the configured Collector endpoint and deployment.',
      notConfigured: 'The connection API URL is missing from this app configuration.',
      endpointUnavailable: 'The configured Collector endpoint does not expose this connection API. Deploy /integrations/v1 before using this URL.',
      storageNotConfigured: 'Collector connection storage is not configured. Configure its AWS region and connections table; no configuration was saved.',
      serviceNotConfigured: 'Collector rejected its integrations configuration. Check the deployed service settings.',
      unauthorized: 'Your session has expired. Sign in to DA and reopen Integrations.',
      forbidden: 'You do not have permission to manage connections for this organization and site.',
      invalid: 'Unable to load cloud configurations. No configuration was created or changed.',
      credentials: 'The OAuth provider rejected credentials, consent, or resource permissions. Check the application configuration and access grants.',
      conflict: 'The connection changed while saving or belongs to another tenant. Reload its status before reconnecting.',
      requestUnavailable: 'The connection service is unavailable. The save outcome is unconfirmed; reload its status before reconnecting.',
      requestInvalid: 'The service returned an unexpected response. The save outcome is unconfirmed; reload its status before reconnecting.',
      localRequestUnavailable: 'Cannot reach local Collector. Check the HTTPS bridge, Collector, and DA localhost access. The save outcome is unconfirmed; reload its status before reconnecting.',
    };
    super(messages[reason] || messages.invalid);
    this.reason = reason;
  }
}

function connectionAPI(apiUrl) {
  if (!apiUrl) throw new ConnectionError('notConfigured');
  let base;
  try {
    base = new URL(apiUrl);
  } catch {
    throw new ConnectionError('invalid');
  }
  const configuredUrl = document.querySelector('meta[name="forms-integrations-api"]')?.content;
  const production = 'https://forms.adobe.com/adobe/forms/integrations/v1';
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash
    || (base.href !== production && apiUrl !== configuredUrl)) {
    throw new ConnectionError('invalid');
  }
  return base.href.replace(/\/integrations\/v1\/?$/, '').replace(/\/$/, '');
}

async function fetchConnection(host, url, options) {
  const { hostname } = new URL(url);
  const reason = ['localhost.corp.adobe.com', 'localhost', '127.0.0.1', '[::1]']
    .includes(hostname) ? 'localRequestUnavailable' : 'requestUnavailable';
  const headers = { ...(options.headers || {}) };
  if (/\.ngrok-free\.app$/.test(hostname)) {
    headers['ngrok-skip-browser-warning'] = 'true';
  }
  let response;
  try {
    response = await host.fetch(url, { ...options, headers });
  } catch {
    throw new ConnectionError(reason);
  }
  if (response.status === 500 && /failed to fetch|networkerror|load failed/i.test(response.statusText)) {
    throw new ConnectionError(reason);
  }
  return response;
}

async function serviceError(response, fallback) {
  if (response.status === 503) {
    let body;
    try {
      body = await response.json();
    } catch {
      return new ConnectionError(fallback);
    }
    if (['connection_storage_not_configured', 'AEP_NOT_CONFIGURED'].includes(body?.error?.code)) {
      return new ConnectionError('storageNotConfigured');
    }
    if (body?.error?.code === 'integrations_not_configured') {
      return new ConnectionError('serviceNotConfigured');
    }
  }
  return new ConnectionError(fallback);
}

export async function listConnections(host, provider, apiUrl) {
  if (!host) throw new ConnectionError('unauthorized');
  const base = connectionAPI(apiUrl);
  if (!['aep', 'marketo', 'onedrive', 'sharepoint', 'sharepoint-list', 'rest', 'google-drive', 'google-sheets', 'monday'].includes(provider)) {
    throw new ConnectionError('invalid');
  }
  const { org, repo } = host.context;
  if (![org, repo].every((value) => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(value))) {
    throw new ConnectionError('invalid');
  }
  const url = new URL(`${base}/integrations/v1/connections`);
  url.search = new URLSearchParams({
    daOrg: org, daRepo: repo, provider, limit: '100',
  }).toString();
  const ids = new Set();
  const cursors = new Set();
  const connections = [];
  const signal = AbortSignal.timeout(25000);
  for (let page = 0; page < 100; page += 1) {
    // eslint-disable-next-line no-await-in-loop
    const response = await fetchConnection(host, url.href, { method: 'GET', cache: 'no-store', signal });
    if (response.status !== 200) {
      let reason = 'invalid';
      if (response.status === 401) reason = 'unauthorized';
      else if (response.status === 403) reason = 'forbidden';
      else if ([404, 405].includes(response.status)) reason = 'endpointUnavailable';
      else if ([500, 502, 503].includes(response.status)) reason = 'unavailable';
      // eslint-disable-next-line no-await-in-loop
      throw await serviceError(response, reason);
    }
    // eslint-disable-next-line no-await-in-loop
    const body = await response.json();
    if (!body || !Array.isArray(body.connections)) throw new ConnectionError('invalid');
    connections.push(...body.connections.map((item) => {
      if (!item || typeof item.id !== 'string' || !item.id.trim()
        || typeof item.name !== 'string' || !item.name.trim() || item.provider !== provider
        || !['draft', 'authenticated', 'ready', 'revoked'].includes(item.status) || ids.has(item.id)) {
        throw new ConnectionError('invalid');
      }
      ids.add(item.id);
      return {
        id: item.id, name: item.name, provider, status: item.status,
      };
    }));
    if (body.nextCursor === undefined) return connections;
    if (typeof body.nextCursor !== 'string' || !/^[a-f0-9]{64}$/.test(body.nextCursor)
      || cursors.has(body.nextCursor)) throw new ConnectionError('invalid');
    cursors.add(body.nextCursor);
    url.searchParams.set('cursor', body.nextCursor);
  }
  throw new ConnectionError('invalid');
}

export async function cloudRequest(host, apiUrl, provider, action, input) {
  if (!host) throw new ConnectionError('unauthorized');
  const { org, repo } = host.context;
  if (![org, repo].every((value) => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(value))
        || !['aep', 'marketo', 'onedrive', 'sharepoint', 'sharepoint-list', 'google-drive', 'google-sheets', 'monday'].includes(provider)
        || !['', 'connect', 'authenticate', 'sandboxes', 'configure', 'authorize', 'resources', 'dataset', 'reset', 'schema'].includes(action)) {
    throw new ConnectionError('invalid');
  }
  const base = connectionAPI(apiUrl);
  // Actions are POSTs; "schema" without input reads the stored AEP schema snapshot (GET).
  const post = !!action && !(action === 'schema' && input === undefined);
  const prefix = ['aep', 'marketo'].includes(provider)
    ? `/connections/${provider}config` : `/integrations/v1/connections/${provider}`;
  const url = `${base}${prefix}/${encodeURIComponent(org)}/${encodeURIComponent(repo)}${action ? `/${action}` : ''}`;
  const response = await fetchConnection(host, url, {
    method: post ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(25000),
    ...(post ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) } : {}),
  });
  if (response.status !== 200) {
    const reason = {
      401: 'unauthorized',
      403: 'forbidden',
      404: 'endpointUnavailable',
      405: 'endpointUnavailable',
      409: 'conflict',
      422: 'credentials',
    }[response.status] || 'requestUnavailable';
    throw await serviceError(response, reason);
  }
  try {
    const body = await response.json();
    if (!action) {
      if (!Array.isArray(body) || body.length > 1 || body.some((item) => item?.type !== provider
          || !['authenticated', 'connected'].includes(item.status) || typeof item.revision !== 'string')) throw new Error();
    } else if (action === 'sandboxes') {
      if (!Array.isArray(body?.sandboxes) || typeof body.revision !== 'string'
            || body.sandboxes.some((item) => typeof item?.name !== 'string' || typeof item.title !== 'string')) {
        throw new Error();
      }
    } else if (action === 'authorize' && provider.startsWith('google-')) {
      const authorization = new URL(body.authorizationUrl);
      if (authorization.origin !== 'https://accounts.google.com'
            || authorization.pathname !== '/o/oauth2/v2/auth') throw new Error();
    } else if (action === 'authorize' && provider === 'monday') {
      const authorization = new URL(body.authorizationUrl);
      if (authorization.origin !== 'https://auth.monday.com'
            || authorization.pathname !== '/oauth2/authorize') throw new Error();
    } else if (action === 'authorize') {
      const authorization = new URL(body.authorizationUrl);
      if (authorization.origin !== 'https://login.microsoftonline.com'
            || !/^\/[0-9a-f-]+\/oauth2\/v2.0\/authorize$/i.test(authorization.pathname)) throw new Error();
    } else if (action === 'resources') {
      if (typeof body.revision !== 'string'
        || !Array.isArray(body.resources)
        || body.resources.some((item) => typeof item?.id !== 'string' || typeof item.name !== 'string')) throw new Error();
    } else if (action === 'schema') {
      if (typeof body?.schemaId !== 'string' || typeof body.datasetId !== 'string'
        || !Array.isArray(body.fields)) throw new Error();
    } else if (action === 'reset') {
      if (body?.type !== provider || body.status !== 'deleted') throw new Error();
    } else if (action === 'dataset') {
      if (typeof body.revision !== 'string' || typeof body.dataset?.id !== 'string'
        || typeof body.dataset?.name !== 'string') throw new Error();
    } else if (body?.type !== provider || !['authenticated', 'connected'].includes(body.status)
          || typeof body.revision !== 'string') {
      throw new Error();
    }
    return body;
  } catch {
    throw new ConnectionError('requestInvalid');
  }
}

export const aepRequest = (host, apiUrl, action = '', input = undefined) => cloudRequest(host, apiUrl, 'aep', action, input);
