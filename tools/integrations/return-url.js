/**
 * The DA editor URL to return to after configuring, from the `returnUrl` query parameter.
 * Only the DA editor for the same org and site is accepted, so the link cannot leave DA.
 */
export default function formReturnUrl(search, org, repo) {
  const value = new URLSearchParams(search).get('returnUrl');
  if (!value) return undefined;
  let url;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.origin !== 'https://da.live' || url.pathname !== '/edit' || url.username || url.password
    || url.search || !url.hash.startsWith(`#/${org}/${repo}/`)) {
    return undefined;
  }
  return url.href;
}
