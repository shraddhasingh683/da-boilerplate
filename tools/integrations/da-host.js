const SDK_URL = 'https://da.live/nx/utils/sdk.js';

export default async function connectDAHost() {
  if (window.self === window.top) return undefined;
  let timer;
  try {
    const sdk = await Promise.race([
      import(SDK_URL).then((module) => module.default),
      new Promise((resolve, reject) => {
        timer = window.setTimeout(() => reject(new Error('DA did not initialize the Integrations app. Reopen it from Your apps.')), 15000);
      }),
    ]);
    const { org, repo } = sdk?.context || {};
    if (![org, repo].every((value) => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]*$/i.test(value))
      || typeof sdk?.actions?.daFetch !== 'function') {
      throw new Error('DA did not provide an authenticated site context.');
    }
    return {
      context: { org, repo },
      // daFetch attaches the current IMS token and receives host token refreshes.
      fetch: (url, options) => sdk.actions.daFetch(url, {
        ...options,
        credentials: 'omit',
        redirect: 'error',
      }),
      returnToCatalog: typeof sdk.actions.setHref === 'function'
        ? () => sdk.actions.setHref(`https://da.live/app/${org}/${repo}/tools/integrations`)
        : undefined,
    };
  } finally {
    window.clearTimeout(timer);
  }
}
