import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  Radar,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip
} from "recharts";

// 🎯 COLORS (Figma style)
const COLORS = ["#3b82f6", "#8b5cf6", "#ec4899", "#22c55e", "#f59e0b"];

// 🔥 LANGUAGE CHART (Donut)
export function LanguageChart({ languageData = [], repos = [], theme = "dark" }) {
  const fallbackMap = {};

  repos.forEach((repo) => {
    if (repo.language) {
      fallbackMap[repo.language] = (fallbackMap[repo.language] || 0) + 1;
    }
  });

  const fallbackData = Object.keys(fallbackMap).map((key) => ({
    name: key,
    value: fallbackMap[key]
  }));

  const data = languageData.length > 0 ? languageData : fallbackData;
  const isLight = theme === "light";
  const tooltipStyle = {
    backgroundColor: isLight ? "#ffffff" : "#0d0a14",
    border: isLight ? "1px solid rgba(167, 139, 250,0.36)" : "1px solid rgba(255,255,255,0.12)",
    borderRadius: "12px",
    color: isLight ? "#0d0a14" : "#ece7f5"
  };

  return (
    <ResponsiveContainer width="100%" height={260}>
      <PieChart>
        <Pie
          data={data}
          innerRadius={70}
          outerRadius={100}
          dataKey="value"
          paddingAngle={data.length > 1 ? 5 : 0}
           style={{ filter: "drop-shadow(0 0 15px #6366f1)" }}
        >
          {data.map((entry, index) => (
            <Cell key={index} fill={COLORS[index % COLORS.length]} />
          ))}
        </Pie>
        <Tooltip
          formatter={(value, name) => [value, name]}
          contentStyle={tooltipStyle}
          labelStyle={{ color: isLight ? "#2e2147" : "#d6cfe3" }}
          cursor={{ fill: isLight ? "rgba(16, 11, 26,0.05)" : "rgba(255,255,255,0.06)" }}
        />
      </PieChart>
    </ResponsiveContainer>
  );
}

// Every radar axis is computed from the user's real repositories (no placeholder values).
function buildRadarData(repos, totalStars) {
  const totalForks = repos.reduce((acc, r) => acc + (r.forks_count || 0), 0);
  const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const recentlyActive = repos.filter((r) => new Date(r.pushed_at || r.updated_at).getTime() > ninetyDaysAgo).length;
  const described = repos.filter((r) => (r.description || "").trim().length > 0).length;
  const percentOf = (part) => (repos.length ? Math.round((part / repos.length) * 100) : 0);

  return [
    { subject: "Code", A: Math.min(100, repos.length * 5) },
    { subject: "Forks", A: Math.min(100, totalForks * 5) },
    { subject: "Activity", A: percentOf(recentlyActive) },
    { subject: "Stars", A: Math.min(100, totalStars * 2) },
    { subject: "Docs", A: percentOf(described) }
  ];
}

// 🔥 RADAR CHART (Skills)
export function RadarChartBox({ repos, theme = "dark" }) {
  const totalStars = repos.reduce((acc, r) => acc + (r.stargazers_count || 0), 0);
  const isLight = theme === "light";

  const data = buildRadarData(repos, totalStars);

  return (
    <ResponsiveContainer width="100%" height={260}>
      <RadarChart data={data}>
        <PolarGrid stroke={isLight ? "#a59cba" : "#2e2147"} />
        <PolarAngleAxis dataKey="subject" stroke={isLight ? "#7c7290" : "#a59cba"} />
        <Radar
          dataKey="A"
          stroke="#a855f7"
          fill="#a855f7"
          fillOpacity={isLight ? 0.42 : 0.5}
           style={{ filter: "drop-shadow(0 0 15px rgba(168, 85, 247, 0.6))" }}
        />
      </RadarChart>
    </ResponsiveContainer>
  );
}

// Repos pushed per month over the last 12 months, computed from real push dates.
function buildActivityData(repos = [], now = new Date()) {
  const months = [];
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, name: d.toLocaleString("en", { month: "short" }), value: 0 });
  }
  const byKey = Object.fromEntries(months.map((m) => [m.key, m]));
  repos.forEach((repo) => {
    const d = new Date(repo.pushed_at || repo.updated_at);
    if (Number.isNaN(d.getTime())) return;
    const bucket = byKey[`${d.getFullYear()}-${d.getMonth()}`];
    if (bucket) bucket.value += 1;
  });
  return months.map(({ name, value }) => ({ name, value }));
}

// 🔥 ACTIVITY CHART: repos last pushed in each month
export function ActivityChart({ theme = "dark", repos = [] }) {
  const isLight = theme === "light";
  const chartData = buildActivityData(repos);

  if (chartData.every((m) => m.value === 0)) {
    return <p className="no-insights">No repository was updated in the last 12 months.</p>;
  }

  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={chartData}>
        <defs>
          <linearGradient id="activityBar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ec4899" />
            <stop offset="100%" stopColor="#a855f7" />
          </linearGradient>
        </defs>
        <XAxis dataKey="name" stroke={isLight ? "#7c7290" : "#a59cba"} interval={1} fontSize={12} />
        <YAxis allowDecimals={false} width={28} stroke={isLight ? "#7c7290" : "#a59cba"} fontSize={12} />
        <Tooltip
          formatter={(value) => [value, "repos updated"]}
          contentStyle={{
            backgroundColor: isLight ? "#ffffff" : "#0d0a14",
            border: isLight ? "1px solid rgba(167, 139, 250,0.36)" : "1px solid rgba(255,255,255,0.12)",
            borderRadius: "12px",
            color: isLight ? "#0d0a14" : "#ece7f5"
          }}
          labelStyle={{ color: isLight ? "#2e2147" : "#d6cfe3" }}
          cursor={{ fill: isLight ? "rgba(16, 11, 26,0.05)" : "rgba(255,255,255,0.06)" }}
        />
        <Bar dataKey="value" fill="url(#activityBar)" radius={[6, 6, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

// 👤 PROFILE CARD COMPONENT
export function ProfileCard({ userData = {}, theme = "dark" }) {
  const isLight = theme === "light";
  
  return (
    <div className={`profile-card ${isLight ? 'light' : 'dark'}`}>
      <div className="profile-header">
        <img src={userData?.avatar_url} alt={userData?.login} className="profile-avatar" />
        <div className="profile-info">
          <h2>{userData?.name || userData?.login || 'Unknown'}</h2>
          <p className="profile-login">@{userData?.login}</p>
          {userData?.bio && <p className="profile-bio">{userData?.bio}</p>}
        </div>
      </div>

      <div className="profile-stats">
        <div className="stat-item">
          <span className="stat-label">Followers</span>
          <span className="stat-value">{userData?.followers?.toLocaleString() || 0}</span>
        </div>
        <div className="stat-item">
          <span className="stat-label">Following</span>
          <span className="stat-value">{userData?.following?.toLocaleString() || 0}</span>
        </div>
        <div className="stat-item">
          <span className="stat-label">Public Repos</span>
          <span className="stat-value">{userData?.public_repos?.toLocaleString() || 0}</span>
        </div>
        <div className="stat-item">
          <span className="stat-label">Public Gists</span>
          <span className="stat-value">{userData?.public_gists?.toLocaleString() || 0}</span>
        </div>
      </div>

      {userData?.location && (
        <div className="profile-meta">
          <span>📍 {userData.location}</span>
        </div>
      )}
      {userData?.blog && (
        <div className="profile-meta">
          <span>🔗 <a href={userData.blog} target="_blank" rel="noopener noreferrer">{userData.blog}</a></span>
        </div>
      )}
    </div>
  );
}

// Rule-based, honest insights: only facts that come from the repo list.
function buildInsights(repos = [], now = Date.now()) {
  const insights = [];

  // Languages, most used first
  const langCount = {};
  repos.forEach((r) => {
    if (r.language) langCount[r.language] = (langCount[r.language] || 0) + 1;
  });
  const langs = Object.keys(langCount).sort((a, b) => langCount[b] - langCount[a]);
  if (langs.length > 0) {
    const top = langs.slice(0, 3).join(", ");
    const rest = langs.length - 3;
    insights.push(rest > 0 ? `Works mostly with ${top}, plus ${rest} more language${rest > 1 ? "s" : ""}.` : `Works with ${top}.`);
  }

  // Recent activity
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
  const recent = repos.filter((r) => new Date(r.pushed_at || r.updated_at).getTime() > thirtyDaysAgo).length;
  if (recent > 0) {
    insights.push(`Pushed code to ${recent} repositor${recent > 1 ? "ies" : "y"} in the last 30 days.`);
  }

  // Documentation: repos without a description are hard for recruiters to judge
  const own = repos.filter((r) => !r.fork);
  const undescribed = own.filter((r) => !(r.description || "").trim()).length;
  if (own.length > 0 && undescribed > 0) {
    insights.push(`${undescribed} of ${own.length} own repositor${own.length > 1 ? "ies have" : "y has"} no description yet.`);
  }

  // Community: only state numbers, never inflate them
  const totalStars = repos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0);
  if (totalStars >= 100) {
    insights.push(`Projects have ${totalStars.toLocaleString()} stars in total.`);
  }
  const totalForks = repos.reduce((sum, r) => sum + (r.forks_count || 0), 0);
  if (totalForks >= 50) {
    insights.push(`Projects have been forked ${totalForks.toLocaleString()} times.`);
  }

  return insights.slice(0, 4);
}

// 📋 PROFILE INSIGHTS COMPONENT (rule-based, computed from repository data)
export function ProfileInsights({ repos = [], theme = "dark" }) {
  const isLight = theme === "light";


  const insights = buildInsights(repos);

  return (
    <div className={`ai-insights ${isLight ? 'light' : 'dark'}`}>
      <h3>📋 Profile Insights</h3>
      <div className="insights-list">
        {insights.length > 0 ? (
          insights.map((insight, idx) => (
            <div key={idx} className="insight-item">
              <span className="insight-icon">✨</span>
              <p>{insight}</p>
            </div>
          ))
        ) : (
          <p className="no-insights">Not enough data to generate insights yet.</p>
        )}
      </div>
    </div>
  );
}

export default function Charts({ userData, repos = [], theme = "dark" }) {
  const languageData = Array.isArray(userData?.languageBreakdown)
    ? userData.languageBreakdown.map((entry) => ({
        name: entry.language || entry.name,
        value: entry.repoCount || entry.value || 0,
      }))
    : [];

  return (
    <section className="charts-section">
      <ProfileCard userData={userData} theme={theme} />
      <ProfileInsights repos={repos} theme={theme} />

      <div className="charts-grid">
        <div className="chart-card">
          <h3>Language Breakdown</h3>
          <LanguageChart languageData={languageData} repos={repos} theme={theme} />
        </div>

        <div className="chart-card">
          <h3>Repo Signals</h3>
          <RadarChartBox repos={repos} theme={theme} />
        </div>

        <div className="chart-card">
          <h3>Repos updated per month</h3>
          <ActivityChart theme={theme} repos={repos} />
        </div>
      </div>
    </section>
  );
}