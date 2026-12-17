import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import axios from 'axios'
import './App.css'
import RepoGuide from './components/RepoGuide'
import Footer from './components/Footer'
import GhostFibers from './components/reactbits/GhostFibers'
import GradientText from './components/reactbits/GradientText'
import ShinyText from './components/reactbits/ShinyText'
import SpotlightCard from './components/reactbits/SpotlightCard'
import StarBorder from './components/reactbits/StarBorder'
import ClearInputButton from './components/ClearInputButton'
import { parseGitHubUsername } from './githubUsername'
import { readRepoParam } from './repoLink'

// Charts pull in the big charting library: load them only when a profile is shown.
const Charts = lazy(() => import('./components/Charts'))

// Fewer fibers on phones keeps the hero smooth.
const isSmallScreen = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 640px)').matches

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000'
const AUTH_TOKEN_KEY = 'repoinsight_auth_token'
const AXIOS_INTERCEPTOR_FLAG = '__repoinsight_auth_interceptor__'

// Attach token globally once.
if (!globalThis[AXIOS_INTERCEPTOR_FLAG]) {
  axios.interceptors.request.use((config) => {
    const token = localStorage.getItem(AUTH_TOKEN_KEY)
    if (token) {
      config.headers = {
        ...(config.headers || {}),
        Authorization: `Bearer ${token}`,
      }
    }
    return config
  })
  globalThis[AXIOS_INTERCEPTOR_FLAG] = true
}

export default function App() {
  const [authUser, setAuthUser] = useState(null)
  const [oauthConfig, setOauthConfig] = useState({ github: true, google: true })
  const [loading, setLoading] = useState(true)
  const [username, setUsername] = useState('')
  const [repos, setRepos] = useState([])
  const [userData, setUserData] = useState(null)
  const [error, setError] = useState('')
  const [suggestions, setSuggestions] = useState([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [debounceTimer, setDebounceTimer] = useState(null)
  const [suggestionsLoading, setSuggestionsLoading] = useState(false)
  const [languageFilter, setLanguageFilter] = useState('all')
  const [sortBy, setSortBy] = useState('stars')
  const [includeForks, setIncludeForks] = useState(true)
  // A shared link like /?repo=owner/name opens straight on that repo's guide.
  const [linkedRepo] = useState(() => readRepoParam(window.location.search))
  const [view, setView] = useState(linkedRepo ? 'repo' : 'profile')
  const [repoInput, setRepoInput] = useState(linkedRepo)
  const [loginError, setLoginError] = useState(() => new URLSearchParams(window.location.search).get('login_error') || '')

  const location = useLocation()

  // OAuth callback: the token arrives in the #fragment (never sent to servers or logs).
  // The ?token= query is still read so a login started before this update keeps working.
  useEffect(() => {
    const hashParams = new URLSearchParams(window.location.hash.slice(1))
    const queryParams = new URLSearchParams(location.search)
    const token = hashParams.get('token') || queryParams.get('token')

    if (!token) return

    localStorage.setItem(AUTH_TOKEN_KEY, token)
    window.history.replaceState({}, document.title, location.pathname)
    window.location.reload()
  }, [location.search, location.pathname])

  useEffect(() => {
    if (!loginError) return
    const params = new URLSearchParams(window.location.search)
    params.delete('login_error')
    const rest = params.toString()
    window.history.replaceState({}, document.title, `${window.location.pathname}${rest ? `?${rest}` : ''}`)
  }, [loginError])

  // Resolve signed-in user from token on initial load.
  useEffect(() => {
    let cancelled = false

    const syncAuth = async () => {
      try {
        const token = localStorage.getItem(AUTH_TOKEN_KEY)

        if (!token) {
          if (!cancelled) {
            setAuthUser(null)
            setLoading(false)
          }
          return
        }

        const res = await axios.get(`${API_BASE_URL}/auth/me`)

        if (!cancelled) {
          setAuthUser(res.data?.user || null)
        }
      } catch {
        if (!cancelled) {
          setAuthUser(null)
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    syncAuth()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    const fetchAuthConfig = async () => {
      try {
        const res = await axios.get(`${API_BASE_URL}/auth/config`)

        if (!cancelled && res.data) {
          setOauthConfig({
            github: Boolean(res.data.github),
            google: Boolean(res.data.google),
          })
        }
      } catch {
        if (!cancelled) {
          setOauthConfig({ github: true, google: true })
        }
      }
    }

    fetchAuthConfig()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    return () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer)
      }
    }
  }, [debounceTimer])

  const handleSuggestionSearch = (query) => {
    if (!authUser) {
      setSuggestions([])
      setShowSuggestions(false)
      setActiveIndex(-1)
      return
    }

    if (debounceTimer) {
      clearTimeout(debounceTimer)
    }

    const timer = setTimeout(async () => {
      // A pasted profile link needs no suggestions: Analyze reads the username from it.
      if (!query.trim() || /github\.com|^https?:/i.test(query)) {
        setSuggestions([])
        setActiveIndex(-1)
        setSuggestionsLoading(false)
        return
      }

      try {
        setSuggestionsLoading(true)
        const res = await axios.get(
          `${API_BASE_URL}/api/github/search/users?q=${encodeURIComponent(query)}&per_page=5`
        )
        setSuggestions(res.data.items || [])
        setActiveIndex(-1)
      } catch {
        try {
          const fallbackRes = await axios.get(
            `https://api.github.com/search/users?q=${encodeURIComponent(query)}&per_page=5`
          )
          setSuggestions(fallbackRes.data.items || [])
          setActiveIndex(-1)
        } catch {
          setSuggestions([])
          setActiveIndex(-1)
        }
      } finally {
        setSuggestionsLoading(false)
      }
    }, 400)

    setDebounceTimer(timer)
  }

  const handleLogout = async () => {
    try {
      await axios.post(`${API_BASE_URL}/auth/logout`, {})
    } catch {
      // no-op: local token removal is enough for client logout
    } finally {
      localStorage.removeItem(AUTH_TOKEN_KEY)
      setAuthUser(null)
      setUsername('')
      setRepos([])
      setUserData(null)
      setError('')
      setSuggestions([])
      setShowSuggestions(false)
      setActiveIndex(-1)
    }
  }

  const handleSearch = async (candidate = username) => {
    const raw = candidate.trim()

    if (!raw) {
      setError('Please enter a username')
      return
    }

    // Accept "octocat", "@octocat" or "https://github.com/octocat" (people usually paste the URL).
    const trimmed = parseGitHubUsername(raw)
    if (!trimmed) {
      setError('Enter a GitHub username like "octocat" or a profile link like https://github.com/octocat')
      return
    }

    if (!authUser) {
      setError('Please login first')
      return
    }

    try {
      setLoading(true)
      setError('')
      setUsername(trimmed)
      setShowSuggestions(false)
      setSuggestions([])
      setActiveIndex(-1)
      setSuggestionsLoading(false)

      const [profileRes, repoRes] = await Promise.all([
        axios.get(`${API_BASE_URL}/api/github/${encodeURIComponent(trimmed)}`),
        axios.get(`${API_BASE_URL}/api/github/${encodeURIComponent(trimmed)}/repos?page=1&per_page=100`),
      ])
      const normalizedRepos = Array.isArray(repoRes.data)
        ? repoRes.data
        : (repoRes.data?.data || [])

      setUserData(profileRes.data)
      setRepos(normalizedRepos)
    } catch (err) {
      // Preserve existing `userData`/`repos` on transient failures so
      // the previously-loaded profile remains visible while a new
      // fetch attempt fails. Only show an error message.
      const status = err.response?.status
      if (status === 404) {
        setError(`No GitHub user called "${trimmed}". Check the spelling.`)
        return
      }
      if (status === 403 || status === 429) {
        setError('GitHub rate limit reached. Please try again in a few minutes.')
        return
      }
      setError('Failed to fetch data')
    } finally {
      setLoading(false)
    }
  }

  const handleAnalyzeAction = (candidate = username) => {
    if (!authUser) {
      initiateLogin('github')
      return
    }

    handleSearch(candidate)
  }

  const selectSuggestion = (login) => {
    setUsername(login)
    setShowSuggestions(false)
    handleSearch(login)
  }

  const getAuthUrl = (provider) => `${API_BASE_URL}/auth/${provider}`
  const initiateLogin = (provider = 'github') => {
    window.location.href = getAuthUrl(provider)
  }

  const filteredRepos = useMemo(() => {
    let next = [...repos]

    if (languageFilter !== 'all') {
      next = next.filter((repo) => repo.language === languageFilter)
    }

    if (!includeForks) {
      next = next.filter((repo) => !repo.fork)
    }

    if (sortBy === 'stars') {
      next.sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0))
    } else if (sortBy === 'forks') {
      next.sort((a, b) => (b.forks_count || 0) - (a.forks_count || 0))
    } else if (sortBy === 'updated') {
      next.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
    }

    return next
  }, [repos, languageFilter, includeForks, sortBy])

  // Get top 3 repos by stars for highlighting
  const topRepos = useMemo(() => {
    return [...repos]
      .sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0))
      .slice(0, 3)
      .map((r) => r.id)
  }, [repos])

  // Format date helper
  const formatDate = (dateString) => {
    const date = new Date(dateString)
    const now = new Date()
    const diffTime = Math.abs(now - date)
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24))

    if (diffDays === 0) return 'Updated today'
    if (diffDays === 1) return 'Updated yesterday'
    if (diffDays < 7) return `Updated ${diffDays} days ago`
    if (diffDays < 30) return `Updated ${Math.floor(diffDays / 7)} weeks ago`
    if (diffDays < 365) return `Updated ${Math.floor(diffDays / 30)} months ago`
    return `Updated ${Math.floor(diffDays / 365)} years ago`
  }

  if (loading && !authUser) {
    return (
      <div className="app-container">
        <nav className="navbar">
          <div className="nav-left">
            <a href="/" className="logo">
            <img src="/favicon.svg" alt="" width="30" height="30" />
            <GradientText colors={['#c084fc', '#f472b6', '#a855f7']} animationSpeed={7} variant="linear">RepoInsight</GradientText>
          </a>
          </div>
        </nav>
        <div style={{ textAlign: 'center', padding: '2rem', color: '#a59cba' }}>Loading...</div>
      </div>
    )
  }

  return (
    <div className="app-container">
      <nav className="navbar">
        <div className="nav-left">
          <a href="/" className="logo">
            <img src="/favicon.svg" alt="" width="30" height="30" />
            <GradientText colors={['#c084fc', '#f472b6', '#a855f7']} animationSpeed={7} variant="linear">RepoInsight</GradientText>
          </a>
        </div>
        <div className="nav-right">
          {authUser ? (
            <>
              <span className="user-name">{authUser.login}</span>
              <button onClick={handleLogout} className="logout-btn">Logout</button>
            </>
          ) : (
            oauthConfig.github && (
              <StarBorder as="a" href={getAuthUrl('github')} className="nav-signin-star" color="#e879f9" radius={10} duration={5} thickness={1}>
                Sign in
              </StarBorder>
            )
          )}
        </div>
      </nav>

      {loginError && (
        <div className="login-error-banner" role="alert">
          Sign-in did not work ({loginError.replace(/_/g, ' ')}). Please try again.
          <button type="button" onClick={() => setLoginError('')} aria-label="Dismiss">×</button>
        </div>
      )}

      {!authUser ? (
        <main className="landing-section">
          <div className="landing-aurora" aria-hidden="true">
            <GhostFibers
              glowColor="#8b5cf6"
              secondaryColor="#6d28d9"
              lineColor="#e9d5ff"
              layers={isSmallScreen ? 2 : 3}
              threads={isSmallScreen ? 40 : 72}
              twist={1.2}
              fiberStyle="dots"
              depthOfField={0.85}
              hoverEffect="focus"
              intro
              mouseInteraction
              vignette={0.2}
            />
          </div>
          <div className="landing-hero">
            <h1 className="landing-title">
              <GradientText colors={['#c084fc', '#f472b6', '#a855f7']} animationSpeed={6} variant="linear" glow={0.25}>
                Understand any GitHub repo in minutes
              </GradientText>
            </h1>
            <p>
              Paste a repository link. RepoInsight reads its real config files and README, then gives you
              setup steps, the environment variables you need and a map of the project. Every command is
              checked against the repo, and anything it could not verify is clearly marked.
            </p>
            <p className="landing-note">
              <ShinyText text="Free to try, no sign-in needed." color="#86efac" shineColor="#f0fdf4" speed={3} />
            </p>
          </div>

          <RepoGuide
            apiBaseUrl={API_BASE_URL}
            repoInput={repoInput}
            setRepoInput={setRepoInput}
            autoRun={Boolean(linkedRepo)}
            onLogin={() => initiateLogin('github')}
            canLogin={oauthConfig.github}
          />

          <section className="how-it-works" aria-labelledby="how-title">
            <h2 id="how-title">How it works</h2>
            <ol className="how-steps">
              <li>
                <SpotlightCard className="how-card" spotlightColor="rgba(168, 85, 247, 0.25)">
                  <strong>Reads the real files</strong>
                  <span>package.json, requirements.txt, Dockerfile, .env.example, the README and more.</span>
                </SpotlightCard>
              </li>
              <li>
                <SpotlightCard className="how-card" spotlightColor="rgba(168, 85, 247, 0.25)">
                  <strong>Shows verified steps first</strong>
                  <span>In about 2 seconds you get commands that come straight from those files.</span>
                </SpotlightCard>
              </li>
              <li>
                <SpotlightCard className="how-card" spotlightColor="rgba(168, 85, 247, 0.25)">
                  <strong>AI fills in the why</strong>
                  <span>An AI explanation is added, then checked again so it cannot invent commands or env vars.</span>
                </SpotlightCard>
              </li>
            </ol>
          </section>

          <section className="landing-signin" aria-labelledby="signin-title">
            <h2 id="signin-title">Want more?</h2>
            <p>Sign in to get 5 AI guides a day and to analyze GitHub profiles (languages, activity and repos).</p>
            <div className="auth-options-hero">
              {oauthConfig.github ? (
                <a href={getAuthUrl('github')} className="login-btn hero-primary-btn">Continue with GitHub</a>
              ) : (
                <button className="login-btn disabled hero-primary-btn" disabled>Continue with GitHub</button>
              )}
              {oauthConfig.google ? (
                <a href={getAuthUrl('google')} className="login-btn google-login-btn hero-secondary-btn">Continue with Google</a>
              ) : (
                <button className="login-btn google-login-btn disabled hero-secondary-btn" disabled>Continue with Google</button>
              )}
            </div>
          </section>
        </main>
      ) : (
        <div className="dashboard">
          <div className="hero-section">
            {view === 'profile' ? (
              <>
                <h1>Analyze GitHub Profiles Instantly</h1>
                <p>Get insights, skills & activity in seconds</p>
              </>
            ) : (
              <>
                <h1>Understand Any Repo in Minutes</h1>
                <p>Paste a repo link and get setup steps, env variables and a project map, checked against the repo&apos;s real files</p>
              </>
            )}
          </div>

          <div className="view-tabs" role="tablist">
            <button role="tab" aria-selected={view === 'profile'} className={`view-tab ${view === 'profile' ? 'active' : ''}`} onClick={() => setView('profile')}>
              👤 Profile
            </button>
            <button role="tab" aria-selected={view === 'repo'} className={`view-tab ${view === 'repo' ? 'active' : ''}`} onClick={() => setView('repo')}>
              📘 Repo Guide
            </button>
          </div>

          {view === 'repo' && (
            <RepoGuide
              apiBaseUrl={API_BASE_URL}
              repoInput={repoInput}
              setRepoInput={setRepoInput}
              autoRun={Boolean(linkedRepo)}
              onLogin={() => initiateLogin('github')}
              canLogin={oauthConfig.github}
            />
          )}

          {view === 'profile' && (
          <>
          <div className="search-section">
            <div className="search-wrapper">
            <div className="search-box">
              <div className="search-input-wrap">
                <input
                  type="text"
                  placeholder="Enter GitHub username"
                  value={username}
                  onChange={(e) => {
                    const nextValue = e.target.value
                    setUsername(nextValue)
                    handleSuggestionSearch(nextValue)
                    setShowSuggestions(true)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      setActiveIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : prev))
                    } else if (e.key === 'ArrowUp') {
                      setActiveIndex((prev) => (prev > 0 ? prev - 1 : 0))
                    } else if (e.key === 'Enter') {
                      e.preventDefault()
                      if (activeIndex >= 0) {
                        handleAnalyzeAction(suggestions[activeIndex].login)
                        setShowSuggestions(false)
                      } else {
                        handleAnalyzeAction()
                      }
                    }
                  }}
                  onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                />
                <ClearInputButton
                  visible={Boolean(username)}
                  label="Clear username"
                  onClear={() => {
                    setUsername('')
                    setSuggestions([])
                    setShowSuggestions(false)
                  }}
                />
                {showSuggestions && (suggestionsLoading || suggestions.length > 0) && (
                  <div className="suggestions-list">
                    {suggestionsLoading ? (
                      <div className="suggestion-item suggestion-state">Loading suggestions...</div>
                    ) : suggestions.length > 0 ? (
                      suggestions.map((user, index) => (
                        <div
                          key={user.id}
                          className={`suggestion-item ${index === activeIndex ? 'active' : ''}`}
                          onMouseEnter={() => setActiveIndex(index)}
                          onPointerDown={(event) => {
                            event.preventDefault()
                            selectSuggestion(user.login)
                          }}
                        >
                          <img src={user.avatar_url} alt="" className="avatar" />
                          <span>{user.login}</span>
                        </div>
                      ))
                    ) : (
                      <div className="suggestion-item suggestion-state">No suggestions found</div>
                    )}
                  </div>
                )}
              </div>
              <button
                onClick={() => {
                  if (activeIndex >= 0 && suggestions[activeIndex]) {
                    handleAnalyzeAction(suggestions[activeIndex].login)
                    setShowSuggestions(false)
                  } else {
                    handleAnalyzeAction()
                  }
                }}
                className="btn-primary"
              >
                Analyze
              </button>
            </div>
            {error && <p className="error-message">{error}</p>}
            </div>
          </div>

          {userData && (
            <>
              <Suspense fallback={<p className="rg-muted" style={{ textAlign: 'center' }}>Loading charts…</p>}>
                <Charts userData={userData} repos={filteredRepos} />
              </Suspense>

              <div className="repo-section">
                <div className="repo-controls">
                  <label>
                    Language:
                    <select value={languageFilter} onChange={(e) => setLanguageFilter(e.target.value)}>
                      <option value="all">All</option>
                      {Array.from(new Set(repos.map((r) => r.language).filter(Boolean))).map((lang) => (
                        <option key={lang} value={lang}>{lang}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Sort by:
                    <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
                      <option value="stars">Stars</option>
                      <option value="forks">Forks</option>
                      <option value="updated">Updated</option>
                    </select>
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={includeForks}
                      onChange={(e) => setIncludeForks(e.target.checked)}
                    />
                    Include Forks
                  </label>
                </div>

                <div className="repo-list">
                  {filteredRepos.map((repo) => (
                    <div key={repo.id} className={`repo-card ${topRepos.includes(repo.id) ? 'top-repo' : ''}`}>
                      {topRepos.includes(repo.id) && <div className="top-badge">⭐ Top Repo</div>}
                      <h3>{repo.name}</h3>
                      <p>{repo.description || 'No description'}</p>
                      <div className="repo-stats">
                        <span title="Stars">⭐ {repo.stargazers_count}</span>
                        <span title="Forks">🍴 {repo.forks_count}</span>
                        <span title="Language">{repo.language || '—'}</span>
                      </div>
                      <div className="repo-meta">
                        <span>{formatDate(repo.updated_at)}</span>
                        {repo.fork && <span className="fork-badge">forked</span>}
                      </div>
                      <button
                        type="button"
                        className="explain-repo-btn"
                        onClick={() => {
                          setRepoInput(repo.html_url)
                          setView('repo')
                          window.scrollTo({ top: 0, behavior: 'smooth' })
                        }}
                      >
                        📘 Explain this repo
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
          </>
          )}
        </div>
      )}

      <Footer />
    </div>
  )
}
