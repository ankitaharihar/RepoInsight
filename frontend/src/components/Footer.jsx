import TechText from './reactbits/TechText'

const REPO_URL = 'https://github.com/ankitaharihar/RepoInsight'
const ISSUES_URL = `${REPO_URL}/issues/new`

const COLUMNS = [
  {
    title: 'Product',
    links: [
      { label: 'Repo Guide', href: '/' },
      { label: 'How it works', href: '/#how-title' },
      { label: 'Privacy', href: '/privacy.html' },
    ],
  },
  {
    title: 'Community',
    links: [
      { label: 'Source on GitHub', href: REPO_URL, external: true },
      { label: 'Report a problem', href: `${ISSUES_URL}?labels=bug&title=${encodeURIComponent('[Bug] ')}`, external: true },
      { label: 'Suggest a feature', href: `${ISSUES_URL}?labels=enhancement&title=${encodeURIComponent('[Idea] ')}`, external: true },
    ],
  },
  {
    title: 'Creator',
    links: [
      { label: 'GitHub', href: 'https://github.com/ankitaharihar', external: true },
      { label: 'LinkedIn', href: 'https://www.linkedin.com/in/ankita-harihar/', external: true },
      { label: 'Medium', href: 'https://medium.com/@AnkitaHarihar', external: true },
    ],
  },
]

export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <a href="/" className="footer-logo">
            <img src="/favicon.svg" alt="" width="36" height="36" />
            <span>RepoInsight</span>
          </a>
          <p>
            Understand any GitHub repo in minutes.
            <br />
            Open source. Free to try.
          </p>
          <p className="footer-legal">
            © {new Date().getFullYear()} RepoInsight · Built by{' '}
            <a href="https://www.linkedin.com/in/ankita-harihar/" target="_blank" rel="noreferrer">
              Ankita Harihar
            </a>{' '}
            ·{' '}
            <a href={`${REPO_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
              MIT License
            </a>
          </p>
        </div>

        <nav className="footer-columns" aria-label="Footer">
          {COLUMNS.map((column) => (
            <div key={column.title} className="footer-col">
              <h3>{column.title}</h3>
              <ul>
                {column.links.map((link) => (
                  <li key={link.label}>
                    <a href={link.href} {...(link.external ? { target: '_blank', rel: 'noreferrer' } : {})}>
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      <div className="footer-wordmark">
        <TechText
          text="RepoInsight"
          fontFamily="Inter, system-ui, sans-serif"
          fontWeight={800}
          fontSize={200}
          color="#b79cff"
          accentColor="#e879f9"
          reveal="letter"
          dashLength={4}
          dashGap={2}
          specks={15}
          intro="assemble"
          introDuration={2}
          clickKick
          guides={false}
        />
      </div>
    </footer>
  )
}
