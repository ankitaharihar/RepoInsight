// "Recent repos": the last few repos this browser looked up.
// Stored only in this browser (localStorage), never sent to the server.

const KEY = 'repoinsight_recent_repos'
const MAX = 8

export function loadRecentRepos() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(list) ? list.filter((r) => typeof r === 'string').slice(0, MAX) : []
  } catch {
    return []
  }
}

/** Puts ownerRepo first (case-insensitive, no duplicates) and returns the new list. */
export function addRecentRepo(ownerRepo, current = loadRecentRepos()) {
  if (!ownerRepo) return current
  const next = [ownerRepo, ...current.filter((r) => r.toLowerCase() !== ownerRepo.toLowerCase())].slice(0, MAX)
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Private mode or storage full: the list just won't be remembered.
  }
  return next
}

export function clearRecentRepos() {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
  return []
}
