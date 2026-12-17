import { lazy, Suspense, useEffect, useRef, useState } from "react";
import axios from "axios";
import { shareUrlFor, toOwnerRepo, writeRepoParam } from "../repoLink";
import ClickSpark from "./reactbits/ClickSpark";
import ClearInputButton from "./ClearInputButton";

// The meter uses the motion library; load it only once a guide is shown.
const ContextMeter = lazy(() => import("./reactbits/ContextMeter"));
import { addRecentRepo, clearRecentRepos, loadRecentRepos } from "../recentRepos";

// Paste a GitHub repo URL -> get a step-by-step guide that is checked
// against the repo's real files. Commands that could not be verified are
// clearly marked so users never run a guessed command blindly.

function CopyButton({ text, label = "Copy" }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="rg-copy"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          // Clipboard can be blocked (e.g. non-HTTPS); the command is still selectable.
        }
      }}
    >
      {copied ? "Copied" : label}
    </button>
  );
}

const EXAMPLES = ["fastapi/full-stack-fastapi-template", "vitejs/vite", "ankitaharihar/RepoInsight"];

function SourceChip({ source }) {
  if (!source) return null;
  return <span className="rg-source" title="Where this came from">📄 {source}</span>;
}

export default function RepoGuide({ apiBaseUrl, repoInput, setRepoInput, autoRun = false, onLogin, canLogin = true }) {
  const [loading, setLoading] = useState(false);
  const [aiPending, setAiPending] = useState(false);
  const [error, setError] = useState("");
  const [needsLogin, setNeedsLogin] = useState(false);
  const [data, setData] = useState(null);
  const [recent, setRecent] = useState(loadRecentRepos);
  const runId = useRef(0);
  const autoRan = useRef(false);
  const inputRef = useRef(null);

  const runGuide = async (value = repoInput) => {
    const repo = String(value || "").trim();
    if (!repo) {
      setError("Paste a GitHub repository URL, for example https://github.com/vitejs/vite");
      return;
    }
    const id = ++runId.current; // ignore answers from an older search
    setLoading(true);
    setAiPending(false);
    setError("");
    setNeedsLogin(false);
    setData(null);

    // Step 1 (~2s): verified steps straight from the repo files, no AI, no quota.
    try {
      const preview = await axios.get(`${apiBaseUrl}/api/repo-guide`, { params: { repo, mode: "facts" }, timeout: 30000 });
      if (id !== runId.current) return;
      setData(preview.data);
      setLoading(false);
      const ownerRepo = toOwnerRepo(preview.data.repo || repo);
      writeRepoParam(ownerRepo);
      setRecent((list) => addRecentRepo(ownerRepo, list));
      if (preview.data.cached) return; // the full AI guide for this commit is already saved
    } catch (err) {
      if (id !== runId.current) return;
      setError(err.response?.data?.message || "Could not read this repository. Please try again.");
      setLoading(false);
      return;
    }

    // Step 2 (20-50s): AI explanation, checked against the same files.
    setAiPending(true);
    try {
      const res = await axios.get(`${apiBaseUrl}/api/repo-guide`, { params: { repo }, timeout: 70000 });
      if (id !== runId.current) return;
      setData(res.data);
    } catch (err) {
      if (id !== runId.current) return;
      const message = err.response?.data?.message || "The AI explanation did not arrive in time.";
      if (err.response?.data?.loginRequired) setNeedsLogin(true);
      setData((prev) => (prev ? { ...prev, warning: `${message} The steps below come straight from the repo files.` } : prev));
    } finally {
      if (id === runId.current) setAiPending(false);
    }
  };

  // Opened from a shared link (?repo=owner/name): start right away, once.
  useEffect(() => {
    if (!autoRun || autoRan.current || !repoInput) return;
    autoRan.current = true;
    runGuide(repoInput);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun]);

  const guide = data?.guide;
  const ownerRepo = toOwnerRepo(data?.repo);
  const unverifiedCount = guide ? guide.setupSteps.flatMap((s) => s.commands).filter((c) => !c.verified && !c.comment).length : 0;

  return (
    <section id="repo-guide" className="repo-guide">
      <div className="search-section">
        <div className="search-wrapper">
          <div className="search-box">
            <div className="search-input-wrap">
              <input
                ref={inputRef}
                type="text"
                placeholder="Paste a GitHub repo URL (e.g., https://github.com/owner/repo)"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    runGuide();
                  }
                }}
              />
              <ClearInputButton
                visible={Boolean(repoInput) && !loading}
                label="Clear repo link"
                onClear={() => {
                  setRepoInput("");
                  inputRef.current?.focus();
                }}
              />
            </div>
            <ClickSpark className="rg-spark" sparkColor="#f0abfc" sparkCount={10} sparkRadius={34} style={{ width: "auto", height: "auto" }}>
              <button className="btn-primary" onClick={() => runGuide()} disabled={loading}>
                {loading ? "Reading repo…" : "Explain repo"}
              </button>
            </ClickSpark>
          </div>
          {error && <p className="error-message">{error}</p>}
          {loading && <p className="rg-muted">Reading the config files and README…</p>}
          {recent.length > 0 && !loading && (
            <div className="rg-examples rg-recent">
              <span className="rg-muted">Recent:</span>
              {recent.map((item) => (
                <button
                  key={item}
                  type="button"
                  className="rg-example"
                  onClick={() => {
                    setRepoInput(item);
                    runGuide(item);
                  }}
                >
                  {item}
                </button>
              ))}
              <button
                type="button"
                className="rg-clear"
                onClick={() => setRecent(clearRecentRepos())}
                title="Remove the recent list from this browser"
              >
                Clear
              </button>
            </div>
          )}
          {!data && !loading && (
            <div className="rg-examples">
              <span className="rg-muted">Try an example:</span>
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  className="rg-example"
                  onClick={() => {
                    setRepoInput(example);
                    runGuide(example);
                  }}
                >
                  {example}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {guide && (
        <div className="rg-result">
          <header className="rg-header">
            <div>
              <h2>
                <a href={data.url} target="_blank" rel="noreferrer">{data.repo}</a>
              </h2>
              <p className="rg-muted">
                ⭐ {data.stars} · {data.license ? `${data.license} license` : "No license"} · {data.facts.fileCount} files
                {data.archived ? " · archived" : ""}
              </p>
            </div>
            <div className="rg-badges">
              <span className={`rg-badge ${data.generatedBy === "ai" ? "ai" : "facts"}`}>
                {data.generatedBy === "ai" ? "AI explanation, checked against repo files" : aiPending ? "Quick guide from repo files" : "Facts from repo files only"}
              </span>
              {data.cached && <span className="rg-badge">cached</span>}
              {aiPending && <span className="rg-badge ai rg-pulse">✨ AI is writing a fuller explanation…</span>}
              {data.usage && !data.preview && (
                <span className="rg-badge">
                  {Math.max(0, data.usage.limit - data.usage.used)} AI guide{data.usage.limit - data.usage.used === 1 ? "" : "s"} left today
                  {data.usage.signedIn === false ? " (free)" : ""}
                </span>
              )}
              {ownerRepo && <CopyButton text={shareUrlFor(ownerRepo)} label="🔗 Copy share link" />}
            </div>
          </header>

          {data.usage && !data.preview && data.usage.limit > 0 && (
            <div className="rg-meter">
              <Suspense fallback={null}>
                <ContextMeter
                  title={data.usage.signedIn === false ? "Free AI guides today" : "AI guides today"}
                  unit={data.usage.limit === 1 ? "guide" : "guides"}
                  limit={data.usage.limit}
                  segments={Math.max(16, data.usage.limit * 6)}
                  items={[{ label: "Used today", tokens: data.usage.used, color: "#a855f7" }]}
                  showRemaining
                  surfaceColor="#120c1c"
                  color="#ece7f5"
                  width={300}
                  radius={18}
                />
              </Suspense>
            </div>
          )}
          {data.warning && <p className="rg-warning">ℹ️ {data.warning}</p>}
          {needsLogin && onLogin && canLogin && (
            <p className="rg-login-cta">
              <button type="button" className="btn-primary" onClick={onLogin}>Sign in with GitHub for 5 a day</button>
            </p>
          )}

          <div className="rg-card">
            <h3>What is this?</h3>
            <p>{guide.summary}</p>
            {guide.audience && <p className="rg-muted">Who it's for: {guide.audience}</p>}
            {guide.techStack?.length > 0 && (
              <div className="rg-tags">
                {guide.techStack.map((t) => <span key={t} className="rg-tag">{t}</span>)}
              </div>
            )}
          </div>

          <div className="rg-card">
            <h3>Run it locally, step by step</h3>
            {unverifiedCount > 0 && (
              <p className="rg-warning">
                ⚠️ {unverifiedCount} command{unverifiedCount > 1 ? "s" : ""} could not be found in the repo's files or README. Double-check before running.
              </p>
            )}
            <ol className="rg-steps">
              {guide.setupSteps.map((step, i) => (
                <li key={`${step.title}-${i}`}>
                  <div className="rg-step-title">
                    <strong>{step.title}</strong> <SourceChip source={step.source} />
                  </div>
                  {step.note && <p className="rg-muted">💡 {step.note}</p>}
                  {step.commands.map((c, j) => (
                    c.comment ? (
                      <p key={`${c.command}-${j}`} className="rg-cmd-label">{c.command}</p>
                    ) : (
                    <div key={`${c.command}-${j}`} className={`rg-command ${c.verified ? "" : "unverified"}`}>
                      <code>{c.command}</code>
                      {!c.verified && <span className="rg-flag" title="Not found in the repo files or README">unverified</span>}
                      <CopyButton text={c.command} />
                    </div>
                    )
                  ))}
                </li>
              ))}
            </ol>
          </div>

          {guide.envVars.length > 0 && (
            <div className="rg-card">
              <h3>Environment variables you need</h3>
              <table className="rg-table">
                <thead>
                  <tr><th>Name</th><th>What it's for</th><th>Where to get it</th><th>Found in</th></tr>
                </thead>
                <tbody>
                  {guide.envVars.map((v) => (
                    <tr key={v.name}>
                      <td><code>{v.name}</code></td>
                      <td>{v.purpose || "—"}</td>
                      <td>{v.whereToGet || "—"}</td>
                      <td className="rg-muted">{v.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {guide.structure.length > 0 && (
            <div className="rg-card">
              <h3>Project map</h3>
              <ul className="rg-structure">
                {guide.structure.map((s) => (
                  <li key={s.path}>
                    <code>{s.path}</code>
                    {s.purpose && <span> {s.purpose}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="rg-grid">
            {guide.howToUse.length > 0 && (
              <div className="rg-card">
                <h3>Once it's running</h3>
                <ul>{guide.howToUse.map((t) => <li key={t}>{t}</li>)}</ul>
              </div>
            )}
            {guide.firstContribution.length > 0 && (
              <div className="rg-card">
                <h3>Ideas for a first contribution</h3>
                <ul>{guide.firstContribution.map((t) => <li key={t}>{t}</li>)}</ul>
              </div>
            )}
          </div>

          {(guide.missing.length > 0 || guide.openQuestions.length > 0) && (
            <div className="rg-card rg-gaps">
              <h3>What this repo is missing</h3>
              <ul>
                {guide.missing.map((m) => <li key={m}>{m}</li>)}
                {guide.openQuestions.map((q) => <li key={q}>❓ {q}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// Exposed so a repo card can start a guide directly.
RepoGuide.displayName = "RepoGuide";
