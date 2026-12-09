export class ConnectionError extends Error {
  constructor(reason) {
    const messages = {
      unavailable: 'The protected connection service is not configured or is unavailable. Configuration lookup and saving are not enabled yet.',
      unauthorized: 'Your session has expired. Sign in to DA and reopen Integrations.',
      forbidden: 'You do not have permission to manage connections for this organization and site.',
      invalid: 'Unable to load cloud configurations. No configuration was created or changed.',
    };
    super(messages[reason] || messages.invalid);
    this.reason = reason;
  }
}

export async function listConnections(host, provider, apiUrl) {
  if (!host) throw new ConnectionError('unauthorized');
  if (!apiUrl) throw new ConnectionError('unavailable');
  if (!['aep', 'marketo', 'rest'].includes(provider)) throw new ConnectionError('invalid');
  const { org, repo } = host.context;
  if (![org, repo].every((value) => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(value))) {
    throw new ConnectionError('invalid');
  }
  const base = new URL(apiUrl);
  if (base.origin !== 'https://forms.adobe.com' || base.username || base.password
    || base.search || base.hash || base.pathname !== '/adobe/forms/integrations/v1') {
    throw new ConnectionError('invalid');
  }
  const url = new URL(`${base.href}/connections`);
  url.search = new URLSearchParams({ daOrg: org, daRepo: repo, provider }).toString();
  const response = await host.fetch(url.href, { method: 'GET', cache: 'no-store' });
  if (response.status !== 200) {
    let reason = 'invalid';
    if (response.status === 401) reason = 'unauthorized';
    else if (response.status === 403) reason = 'forbidden';
    else if ([404, 405, 502, 503].includes(response.status)) reason = 'unavailable';
    throw new ConnectionError(reason);
  }
  const body = await response.json();
  if (!body || !Array.isArray(body.connections)) throw new ConnectionError('invalid');
  const ids = new Set();
  return body.connections.map((item) => {
    if (!item || typeof item.id !== 'string' || !item.id.trim()
      || typeof item.name !== 'string' || !item.name.trim() || item.provider !== provider
      || !['draft', 'authenticated', 'ready', 'revoked'].includes(item.status) || ids.has(item.id)) {
      throw new ConnectionError('invalid');
    }
    ids.add(item.id);
    return {
      id: item.id, name: item.name, provider, status: item.status,
    };
  });
}
