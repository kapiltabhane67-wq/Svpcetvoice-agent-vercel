const EXACT_TRUSTED_HOSTS = new Map([
  ['stvincentngp.edu.in', 'official_svpcet'],
  ['www.stvincentngp.edu.in', 'official_svpcet'],
  ['forms.gle', 'official_linked_google_form'],
  ['docs.google.com', 'official_linked_google_form']
]);

export function validateTrustedSourceUrl(value, { allowGoogleForm = false } = {}) {
  let url;
  try {
    url = new URL(value);
  } catch (_error) {
    return { approved: false, reason: 'invalid_url' };
  }

  if (url.protocol !== 'https:') return { approved: false, reason: 'https_required', host: url.hostname };
  const authorityGroup = EXACT_TRUSTED_HOSTS.get(url.hostname.toLowerCase());
  if (!authorityGroup) return { approved: false, reason: 'host_not_whitelisted', host: url.hostname };
  if (authorityGroup === 'official_linked_google_form' && !allowGoogleForm) {
    return { approved: false, reason: 'google_form_not_allowed_for_candidate', host: url.hostname };
  }

  if (authorityGroup === 'official_linked_google_form') {
    const allowedPath = url.hostname === 'forms.gle'
      || (url.hostname === 'docs.google.com' && url.pathname.startsWith('/forms/'));
    if (!allowedPath) return { approved: false, reason: 'google_form_path_not_allowed', host: url.hostname };
  }

  return { approved: true, authorityGroup, host: url.hostname.toLowerCase() };
}

export const trustedSourceHosts = Object.freeze([...EXACT_TRUSTED_HOSTS.keys()]);
