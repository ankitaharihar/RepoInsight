const REPO_URL = 'https://github.com/ankitaharihar/RepoInsight'

// Plain-text answers are also used for Google's FAQ structured data, so keep both in sync here.
const FAQS = [
  {
    q: 'What does RepoInsight do?',
    a: 'You paste a link to a public GitHub repository. RepoInsight reads its config files (package.json, requirements.txt, Dockerfile, .env.example and more) and its README, then shows how to install and run it, which environment variables it needs and what each folder is for.',
  },
  {
    q: 'Is it free?',
    a: 'Yes. Quick guides built from the repo files are free. You also get 2 AI explanations a day without signing in, and 5 a day when you sign in with GitHub or Google. A guide someone already made for the same commit is free for everyone.',
  },
  {
    q: 'How accurate are the commands?',
    a: 'Every command is checked against the repo\u2019s own files and README. Anything that could not be found there is marked "unverified", so you know to double-check it. The checks are tested on 18 real repositories; the results are in the evals document on GitHub.',
    link: { href: `${REPO_URL}/blob/main/docs/evals.md`, label: 'Read the evals' },
  },
  {
    q: 'Which AI does it use?',
    a: 'Google\u2019s Gemini API (free tier) writes the explanation, with free OpenRouter models as a backup. Only public repository text is sent, never personal data about you.',
  },
  {
    q: 'Can it read private repositories?',
    a: 'No. It only reads public repositories. Signing in only shares your basic profile (name, username, email and picture), and RepoInsight never changes anything on your account.',
  },
  {
    q: 'Why did I only get the quick guide?',
    a: 'The quick guide appears in about 2 seconds. If the AI is slow or today\u2019s free limit is used up, you keep the verified quick guide and can try the AI again later.',
  },
  {
    q: 'What data do you keep?',
    a: 'Very little: a daily counter for the AI limit (deleted after 2 days), cached guides for public repos (24 hours) and, if you sign in, your account id. Your "Recent" list stays in your own browser.',
    link: { href: '/privacy.html', label: 'Privacy policy', internal: true },
  },
  {
    q: 'Is RepoInsight open source? Can I help?',
    a: 'Yes, it is MIT licensed. You can report a bug, suggest a feature or open a pull request on GitHub.',
    link: { href: REPO_URL, label: 'Open on GitHub' },
  },
]

const structuredData = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: FAQS.map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
}

export default function Faq() {
  return (
    <section id="faq" className="faq" aria-labelledby="faq-title">
      <h2 id="faq-title">Frequently asked questions</h2>
      <div className="faq-list">
        {FAQS.map(({ q, a, link }) => (
          <details key={q} className="faq-item">
            <summary>
              <span>{q}</span>
              <svg className="faq-chevron" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </summary>
            <p>
              {a}
              {link && (
                <>
                  {' '}
                  <a href={link.href} {...(link.internal ? {} : { target: '_blank', rel: 'noreferrer' })}>
                    {link.label} →
                  </a>
                </>
              )}
            </p>
          </details>
        ))}
      </div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }} />
    </section>
  )
}
