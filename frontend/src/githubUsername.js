// Returns the username from "octocat", "@octocat" or a github.com profile URL, else null.
export function parseGitHubUsername(input) {
  let value = String(input || '').trim().replace(/^@/, '')
  const match = value.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)/i)
  if (match) value = match[1]
  value = value.replace(/\/+$/, '')
  // GitHub usernames: letters, digits and single hyphens, max 39 characters.
  return /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(value) ? value : null
}
