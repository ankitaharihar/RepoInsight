// Shareable links: https://site/?repo=owner/name opens that repo's guide.

const OWNER_REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/

/** Turns "https://github.com/owner/repo(.git)(/tree/...)" or "owner/repo" into "owner/repo", else "". */
export function toOwnerRepo(value) {
  const raw = String(value || '').trim()
  if (raw.length > 300) return ''
  const fromUrl = raw.match(/github\.com\/([^/\s?#]+)\/([^/\s?#]+)/i)
  const candidate = (fromUrl ? `${fromUrl[1]}/${fromUrl[2]}` : raw).replace(/\.git$/i, '')
  return OWNER_REPO.test(candidate) ? candidate : ''
}

/** Reads ?repo= from a query string; returns "owner/repo" or "". */
export function readRepoParam(search) {
  return toOwnerRepo(new URLSearchParams(search).get('repo'))
}

/** Puts ?repo=owner/name in the address bar without reloading, so the page can be shared. */
export function writeRepoParam(ownerRepo) {
  const params = new URLSearchParams(window.location.search)
  params.delete('repo')
  const rest = params.toString()
  // Keep the slash readable (?repo=owner/name), it is valid in a query string.
  const query = [ownerRepo ? `repo=${ownerRepo}` : '', rest].filter(Boolean).join('&')
  window.history.replaceState({}, document.title, `${window.location.pathname}${query ? `?${query}` : ''}`)
}

export function shareUrlFor(ownerRepo) {
  return `${window.location.origin}/?repo=${ownerRepo}`
}
