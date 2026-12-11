import { useState } from "react";
import axios from "axios";

// Paste a GitHub repo URL -> get a step-by-step guide that is checked
// against the repo's real files. Commands that could not be verified are
// clearly marked so users never run a guessed command blindly.

function CopyButton({ text }) {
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
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function SourceChip({ source }) {
  if (!source) return null;
  return <span className="rg-source" title="Where this came from">📄 {source}</span>;
}

export default function RepoGuide({ apiBaseUrl, repoInput, setRepoInput }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [data, setData] = useState(null);

  const runGuide = async (value = repoInput) => {
    const repo = String(value || "").trim();
    if (!repo) {
      setError("Paste a GitHub repository URL, for example https://github.com/vitejs/vite");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await axios.get(`${apiBaseUrl}/api/repo-guide`, { params: { repo }, timeout: 90000 });
      setData(res.data);
    } catch (err) {
      setError(err.response?.data?.message || "Could not generate the guide. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const guide = data?.guide;
  const unverifiedCount = guide ? guide.setupSteps.flatMap((s) => s.commands).filter((c) => !c.verified && !c.comment).length : 0;

  return (
    <section className="repo-guide">
      <div className="search-section">
        <div className="search-wrapper">
          <div className="search-box">
            <div className="search-input-wrap">
              <input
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
            </div>
            <button className="btn-primary" onClick={() => runGuide()} disabled={loading}>
              {loading ? "Reading repo…" : "Explain repo"}
            </button>
          </div>
          {error && <p className="error-message">{error}</p>}
          {loading && <p className="rg-muted">Reading config files and README, then writing your guide. This can take up to a minute.</p>}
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
                {data.generatedBy === "ai" ? "AI explanation, checked against repo files" : "Facts from repo files only"}
              </span>
              {data.cached && <span className="rg-badge">cached</span>}
              {data.usage && <span className="rg-badge">{data.usage.limit - data.usage.used} guides left today</span>}
            </div>
          </header>

          {data.warning && <p className="rg-warning">ℹ️ {data.warning}</p>}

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
