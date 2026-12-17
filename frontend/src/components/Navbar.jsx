import { useEffect, useRef, useState } from 'react'
import GradientText from './reactbits/GradientText'

const EXPLORE = [
  { label: 'Trending on GitHub', desc: 'Repos everyone is starring this week', href: 'https://github.com/trending' },
  { label: 'GitHub Blog', desc: 'Engineering stories and announcements', href: 'https://github.blog' },
  { label: 'GitHub Changelog', desc: 'New features and updates, as they ship', href: 'https://github.blog/changelog/' },
  { label: 'GitHub Status', desc: 'Is GitHub having problems right now?', href: 'https://www.githubstatus.com' },
]

function ExternalIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" className="nav-ext">
      <path d="M6 3h7v7M13 3L5.5 10.5M11 9v4H3V5h4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/**
 * Transparent navbar that turns into frosted glass once the page scrolls.
 * `right` is the sign-in / user area; `showHowItWorks` hides that link when the section isn't on the page.
 */
export default function Navbar({ right = null, showHowItWorks = true, onRepoGuide }) {
  const [scrolled, setScrolled] = useState(false)
  const [exploreOpen, setExploreOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const exploreRef = useRef(null)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Close menus on outside click or Escape.
  useEffect(() => {
    if (!exploreOpen && !menuOpen) return undefined
    const onDown = (e) => {
      if (exploreRef.current && !exploreRef.current.contains(e.target)) setExploreOpen(false)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setExploreOpen(false)
        setMenuOpen(false)
      }
    }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [exploreOpen, menuOpen])

  // Signed-in users see Profile first, so "Repo Guide" switches the tab before scrolling.
  const handleLink = (e, link) => {
    if (link.label !== 'Repo Guide' || !onRepoGuide) return
    e.preventDefault()
    onRepoGuide()
    setMenuOpen(false)
    requestAnimationFrame(() => document.getElementById('repo-guide')?.scrollIntoView({ behavior: 'smooth' }))
  }

  const links = [
    { label: 'Repo Guide', href: '/#repo-guide' },
    ...(showHowItWorks ? [{ label: 'How it works', href: '/#how-it-works' }] : []),
    { label: 'FAQ', href: '/#faq' },
  ]

  return (
    <nav className={`navbar${scrolled || menuOpen ? ' navbar--solid' : ''}`} aria-label="Main">
      <div className="nav-left">
        <a href="/" className="logo">
          <img src="/favicon.svg" alt="" width="30" height="30" />
          <GradientText colors={['#c084fc', '#f472b6', '#a855f7']} animationSpeed={7} variant="linear">
            RepoInsight
          </GradientText>
        </a>

        <ul className="nav-links">
          {links.map((link) => (
            <li key={link.label}>
              <a href={link.href} className="nav-link" onClick={(e) => handleLink(e, link)}>
                {link.label}
              </a>
            </li>
          ))}
          <li className="nav-explore" ref={exploreRef}>
            <button
              type="button"
              className="nav-link nav-explore-btn"
              aria-expanded={exploreOpen}
              aria-haspopup="true"
              onClick={() => setExploreOpen((open) => !open)}
            >
              Explore
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" className={exploreOpen ? 'flip' : ''}>
                <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {exploreOpen && (
              <div className="nav-dropdown" role="menu">
                {EXPLORE.map((item) => (
                  <a key={item.label} href={item.href} target="_blank" rel="noreferrer" role="menuitem" className="nav-dropdown-item">
                    <span className="nav-dropdown-title">
                      {item.label} <ExternalIcon />
                    </span>
                    <span className="nav-dropdown-desc">{item.desc}</span>
                  </a>
                ))}
              </div>
            )}
          </li>
        </ul>
      </div>

      <div className="nav-right">
        {right}
        <button
          type="button"
          className="nav-burger"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          <span />
          <span />
          <span />
        </button>
      </div>

      {menuOpen && (
        <div className="nav-mobile" onClick={(e) => e.target.closest('a') && setMenuOpen(false)}>
          {links.map((link) => (
            <a key={link.label} href={link.href} className="nav-mobile-link" onClick={(e) => handleLink(e, link)}>
              {link.label}
            </a>
          ))}
          <p className="nav-mobile-heading">Explore</p>
          {EXPLORE.map((item) => (
            <a key={item.label} href={item.href} target="_blank" rel="noreferrer" className="nav-mobile-link">
              {item.label} <ExternalIcon />
            </a>
          ))}
        </div>
      )}
    </nav>
  )
}
