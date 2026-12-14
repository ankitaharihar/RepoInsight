const ISSUES_URL = 'https://github.com/ankitaharihar/RepoInsight/issues/new'
const SOURCE_URL = 'https://github.com/ankitaharihar/RepoInsight'

export default function Footer() {
  return (
    <footer className="site-footer">
      <nav aria-label="Footer">
        <a href={`${ISSUES_URL}?labels=bug&title=${encodeURIComponent('[Bug] ')}`} target="_blank" rel="noreferrer">
          Report a problem
        </a>
        <a href={`${ISSUES_URL}?labels=enhancement&title=${encodeURIComponent('[Idea] ')}`} target="_blank" rel="noreferrer">
          Suggest a feature
        </a>
        <a href="/privacy.html">Privacy</a>
        <a href={SOURCE_URL} target="_blank" rel="noreferrer">Source on GitHub</a>
      </nav>
      <p>Built by Ankita Harihar · Open source (MIT)</p>
    </footer>
  )
}
