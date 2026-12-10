export class ConnectionError extends Error {
  constructor(reason) {
    const messages = {
      unavailable: 'The protected connection service is not configured or is unavailable. Configuration lookup and saving are not enabled yet.',
      unauthorized: 'Your session has expired. Sign in to DA and reopen Integrations.',
      forbidden: 'You do not have permission to manage connections for this organization and site.',
      invalid: 'Unable to load cloud configurations. No configuration was created or changed.',
      credentials: 'AEP credentials or sandbox access could not be validated. Check the credentials, approved scopes and sandbox.',
      conflict: 'This save key was already used with different configuration. Change the configuration before starting a new save.',
      requestUnavailable: 'The connection service is unavailable. If saving, retry without changing the values.',
      requestInvalid: 'The service returned an unexpected response. If saving, retry without changing the values.',
      localNetworkBlocked: 'DA is blocking this iframe from reaching localhost Collector. The DA host must delegate localhost network access, or use a hosted HTTPS Collector endpoint. No credentials were sent and nothing was saved.',
    };
    super(messages[reason] || messages.invalid);
    this.reason = reason;
  }
}

function connectionAPI(apiUrl) {
  if (!apiUrl) throw new ConnectionError('unavailable');
  let base;
  try {
    base = new URL(apiUrl);
  } catch {
    throw new ConnectionError('invalid');
  }
  const configuredUrl = document.querySelector('meta[name="forms-integrations-api"]')?.content;
  const production = 'https://forms.adobe.com/adobe/forms/integrations/v1';
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash
    || !base.pathname.endsWith('/integrations/v1')
    || (base.href !== production && base.href !== configuredUrl)) {
    throw new ConnectionError('invalid');
  }
  return base;
}

function checkLocalNetworkAccess(base) {
  if (!['localhost.corp.adobe.com', 'localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) return;
  const policy = document.permissionsPolicy || document.featurePolicy;
  const supported = policy?.features?.() || [];
  const feature = ['loopback-network', 'local-network-access', 'local-network']
    .find((name) => supported.includes(name));
  if (feature && !policy.allowsFeature(feature)) {
    throw new ConnectionError('localNetworkBlocked');
  }
}

export async function listConnections(host, provider, apiUrl) {
  if (!host) throw new ConnectionError('unauthorized');
  const base = connectionAPI(apiUrl);
  checkLocalNetworkAccess(base);
  if (!['aep', 'marketo', 'rest'].includes(provider)) throw new ConnectionError('invalid');
  const { org, repo } = host.context;
  if (![org, repo].every((value) => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(value))) {
    throw new ConnectionError('invalid');
  }
  const url = new URL(`${base.href}/connections`);
  url.search = new URLSearchParams({
    daOrg: org, daRepo: repo, provider, limit: '100',
  }).toString();
  const ids = new Set();
  const cursors = new Set();
  const connections = [];
  const signal = AbortSignal.timeout(25000);
  for (let page = 0; page < 100; page += 1) {
    // eslint-disable-next-line no-await-in-loop
    const response = await host.fetch(url.href, { method: 'GET', cache: 'no-store', signal });
    if (response.status !== 200) {
      let reason = 'invalid';
      if (response.status === 401) reason = 'unauthorized';
      else if (response.status === 403) reason = 'forbidden';
      else if ([404, 405, 502, 503].includes(response.status)) reason = 'unavailable';
      throw new ConnectionError(reason);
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

async function connectionRequest(host, apiUrl, path, cloudConfig, idempotencyKey) {
  if (!host) throw new ConnectionError('unauthorized');
  const base = connectionAPI(apiUrl);
  checkLocalNetworkAccess(base);
  const { org, repo } = host.context;
  if (![org, repo].every((value) => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(value))) {
    throw new ConnectionError('invalid');
  }
  const url = new URL(`${base.href}${path}`);
  const options = {
    method: 'POST',
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(25000),
  };
  options.headers = {
    'Content-Type': 'application/json',
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
  };
  options.body = JSON.stringify({
    daOrg: org, daRepo: repo, provider: 'aep', cloudConfig,
  });
  let response;
  try {
    response = await host.fetch(url.href, options);
  } catch {
    throw new ConnectionError('requestUnavailable');
  }
  if (![200, 201].includes(response.status)) {
    const reason = {
      401: 'unauthorized',
      403: 'forbidden',
      409: 'conflict',
      422: 'credentials',
    }[response.status];
    const unavailable = response.status >= 500 || [404, 405, 429].includes(response.status);
    throw new ConnectionError(reason || (unavailable
      ? 'requestUnavailable' : 'requestInvalid'));
  }
  try {
    return await response.json();
  } catch {
    throw new ConnectionError('requestInvalid');
  }
}

export async function validateAEPConnection(host, apiUrl, cloudConfig) {
  const body = await connectionRequest(host, apiUrl, '/connections/validate', cloudConfig);
  if (body?.provider !== 'aep' || !Array.isArray(body.sandboxes)) {
    throw new ConnectionError('requestInvalid');
  }
  const names = new Set();
  return body.sandboxes.map((sandbox) => {
    if (!sandbox || typeof sandbox.name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,99}$/.test(sandbox.name)
      || sandbox.state !== 'active' || names.has(sandbox.name)
      || (sandbox.title !== undefined && typeof sandbox.title !== 'string')) {
      throw new ConnectionError('requestInvalid');
    }
    names.add(sandbox.name);
    return { name: sandbox.name, title: sandbox.title };
  });
}

export async function createAEPConnection(host, apiUrl, cloudConfig, idempotencyKey) {
  if (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey)) {
    throw new ConnectionError('invalid');
  }
  const body = await connectionRequest(host, apiUrl, '/connections', cloudConfig, idempotencyKey);
  const item = body?.connection;
  if (!item || typeof item.id !== 'string' || !item.id.trim()
    || typeof item.name !== 'string' || !item.name.trim()
    || item.provider !== 'aep' || item.status !== 'ready') {
    throw new ConnectionError('requestInvalid');
  }
  return {
    id: item.id, name: item.name, provider: item.provider, status: item.status,
  };
}
