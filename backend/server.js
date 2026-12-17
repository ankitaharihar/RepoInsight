const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const crypto = require("crypto");
const express = require("express");
const mongoose = require("mongoose");
const axios = require("axios");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const nodemailer = require("nodemailer");
const jwt = require("jsonwebtoken");
const helmet = require("helmet");
const { rateLimit, ipKeyGenerator } = require("express-rate-limit");
const { generateRepoGuide, RepoGuideError } = require("./repoGuide");
const repoGuideStore = require("./repoGuide/store");

const app = express();
const PORT = process.env.PORT || 5000;
let AUTH_TOKEN_SECRET = process.env.JWT_SECRET || process.env.AUTH_TOKEN_SECRET;
if (!AUTH_TOKEN_SECRET) {
  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET must be set in production.");
  }
  AUTH_TOKEN_SECRET = crypto.randomBytes(32).toString("hex");
  console.warn("JWT_SECRET is not set. Using a random development secret; sessions reset when the server restarts.");
}
const AUTH_TOKEN_TTL = "7d";

if (process.env.MONGO_URI) {
  if (mongoose.connection.readyState === 0) {
    mongoose
      .connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 })
      .then(() => console.log("MongoDB Connected"))
      .catch((err) => console.error("Mongo Error:", err));
  }
} else {
  console.warn("MONGO_URI not set. Skipping MongoDB connection.");
}

const FRONTEND_URL = process.env.FRONTEND_URL || "http://localhost:5173";
const BASE_URL = "https://api.github.com";
const GITHUB_CLIENT_HEADERS = {
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
};

if (process.env.GITHUB_TOKEN) {
  GITHUB_CLIENT_HEADERS.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
} else {
  console.warn("GITHUB_TOKEN is not configured. GitHub API rate limits may be reached quickly.");
}

const githubClient = axios.create({
  baseURL: BASE_URL,
  headers: GITHUB_CLIENT_HEADERS,
});

const githubCache = new Map();
const knownUsersInMemory = new Set();

const knownUserSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, unique: true, index: true },
    provider: { type: String },
    firstSeenAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

const KnownUser = mongoose.models.KnownUser || mongoose.model("KnownUser", knownUserSchema);
const canUseMongo = () => Boolean(process.env.MONGO_URI) && mongoose.connection.readyState === 1;

// Returns true the first time a user signs in (used to send the welcome email once).
const registerUser = async (user) => {
  if (canUseMongo()) {
    const result = await KnownUser.updateOne(
      { userId: user.id },
      { $setOnInsert: { userId: user.id, provider: user.provider } },
      { upsert: true }
    );
    return result.upsertedCount === 1;
  }

  if (knownUsersInMemory.has(user.id)) return false;
  knownUsersInMemory.add(user.id);
  return true;
};

const signAuthToken = (user) => {
  return jwt.sign({ user }, AUTH_TOKEN_SECRET, {
    algorithm: "HS256",
    expiresIn: AUTH_TOKEN_TTL,
  });
};

const readAuthUserFromToken = (req) => {
  const authHeader = req.headers?.authorization || "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) return null;

  const token = authHeader.slice(7).trim();
  if (!token) return null;

  try {
    // Only accept the algorithm we sign with.
    const payload = jwt.verify(token, AUTH_TOKEN_SECRET, { algorithms: ["HS256"] });
    if (!payload?.user?.id) return null;
    return payload.user;
  } catch {
    return null;
  }
};

// Only signed JWTs are trusted. Never trust user data stored in a plain cookie.
const resolveAuthUser = (req) => readAuthUserFromToken(req);

const requireAuthUser = (req, res, next) => {
  const user = resolveAuthUser(req);

  if (!user?.id) {
    return res.status(401).json({ message: "Authentication required" });
  }

  req.authUser = user;
  return next();
};

const getCachedValue = (key) => {
  const entry = githubCache.get(key);

  if (!entry) return null;

  if (entry.expiresAt <= Date.now()) {
    githubCache.delete(key);
    return null;
  }

  return entry.value;
};

const setCachedValue = (key, value, ttlMs) => {
  githubCache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
};

const parseBoundedNumber = (value, fallback, min, max) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;

  return Math.min(Math.max(Math.floor(parsed), min), max);
};

const IS_PRODUCTION = process.env.NODE_ENV === "production";

const COOKIE_OPTIONS = {
  path: "/",
  sameSite: IS_PRODUCTION ? "none" : "lax",
  secure: IS_PRODUCTION,
};

const getGitHubCallbackUrl = (req) => {
  const configuredCallbackUrl = normalizeBaseUrl(process.env.GITHUB_CALLBACK_URL);

  if (configuredCallbackUrl) {
    return configuredCallbackUrl;
  }

  return `${getBackendBaseUrl(req)}/auth/github/callback`;
};

// Vercel sits in front of the app, so the real visitor IP is in X-Forwarded-For.
app.set("trust proxy", 1);

// Safe default security headers. This server only returns JSON and redirects,
// so the frontend (another origin) must still be allowed to read responses.
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

app.use(
  cors({
    origin: FRONTEND_URL,
    credentials: true,
  })
);

// Per-IP rate limits. They stop one script from using up the shared GitHub and
// AI limits for everyone. (In-memory per server instance: good enough for launch.)
const tooManyRequests = (message) => (req, res) => res.status(429).json({ message });
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: tooManyRequests("Too many requests. Please wait a minute and try again."),
});
const repoGuideLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 12,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: tooManyRequests("Too many repo guides in a minute. Please wait a moment and try again."),
});
app.use("/api", apiLimiter);
app.use("/auth", apiLimiter);

app.use(express.json());
app.use(cookieParser());

const getMailer = () => {
  const host = process.env.EMAIL_HOST;
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASS;

  if (!host || !user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port: Number(process.env.EMAIL_PORT || 587),
    secure: process.env.EMAIL_SECURE === "true",
    auth: {
      user,
      pass,
    },
  });
};

const getPrimaryEmail = (emails = []) => {
  const primary = emails.find((entry) => entry.primary && entry.verified);
  return primary?.email || emails.find((entry) => entry.verified)?.email || "";
};

// Names come from GitHub/Google profiles, which anyone can set to anything,
// so they are escaped before going into the HTML email.
const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

const providerLabel = (provider) => (provider === "google" ? "Google" : "GitHub");

const buildWelcomeEmail = (user) => {
  const name = String(user.name || user.login || "there").slice(0, 80);
  const safeName = escapeHtml(name);
  const site = FRONTEND_URL.replace(/\/+$/, "");
  const provider = providerLabel(user.provider);

  return {
    subject: "Welcome to RepoInsight",
    text:
      `Hi ${name},\n\n` +
      `Thanks for signing in to RepoInsight with ${provider}.\n\n` +
      `Here is what you can do now:\n` +
      `- Repo Guide: paste any public GitHub repo and get verified setup steps, env variables and a project map (5 AI guides a day)\n` +
      `- Profile: see languages, activity and repos for any GitHub user\n\n` +
      `Try it: ${site}\n\n` +
      `Found a bug or have an idea? Reply to this email or open an issue: https://github.com/ankitaharihar/RepoInsight/issues\n\n` +
      `If you did not sign in, you can ignore this email.\n\n` +
      `Ankita, RepoInsight`,
    html: `
      <div style="font-family:Inter,Arial,sans-serif;line-height:1.6;color:#0f172a;max-width:560px;margin:0 auto">
        <h2 style="margin:0 0 12px;color:#111827">Welcome to RepoInsight</h2>
        <p>Hi ${safeName},</p>
        <p>Thanks for signing in with <strong>${provider}</strong>. Here is what you can do now:</p>
        <ul style="padding-left:20px;margin:0 0 16px">
          <li><strong>Repo Guide:</strong> paste any public GitHub repo and get verified setup steps, env variables and a project map (5 AI guides a day)</li>
          <li><strong>Profile:</strong> see languages, activity and repos for any GitHub user</li>
        </ul>
        <p style="margin:20px 0"><a href="${escapeHtml(site)}" style="background:#a855f7;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Open RepoInsight</a></p>
        <p>Found a bug or have an idea? Reply to this email or <a href="https://github.com/ankitaharihar/RepoInsight/issues">open an issue</a>.</p>
        <p style="color:#6b7280;font-size:13px">If you did not sign in, you can ignore this email.</p>
        <p style="margin-top:18px;color:#6b7280">Ankita, RepoInsight</p>
      </div>
    `,
  };
};

const sendNewUserWelcomeEmail = async (user) => {
  if (!user.email) return false;

  const mailer = getMailer();
  if (!mailer) {
    console.warn("Email credentials are not configured. Skipping welcome email.");
    return false;
  }

  const { subject, text, html } = buildWelcomeEmail(user);
  await mailer.sendMail({
    from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
    to: user.email,
    subject,
    text,
    html,
  });

  return true;
};

const makeStateCookie = (provider) => `${provider}_oauth_state`;

const buildState = () => crypto.randomBytes(16).toString("hex");

const requireOAuthConfig = (provider, res) => {
  const requiredKeys = {
    github: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
    google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  };

  const missing = (requiredKeys[provider] || []).filter((key) => !process.env[key]);

  if (missing.length > 0) {
    redirectToFrontend(res, { login_error: `${provider}_config_missing` });
    return false;
  }

  return true;
};

const getOAuthConfigStatus = () => ({
  github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
  google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
});

const normalizeBaseUrl = (value) => String(value || "").trim().replace(/\/+$/, "");

const getBackendBaseUrl = (req) => {
  const configuredBaseUrl = normalizeBaseUrl(process.env.BACKEND_URL);
  if (configuredBaseUrl) return configuredBaseUrl;

  const forwardedProtoHeader = req.headers["x-forwarded-proto"];
  const proto =
    typeof forwardedProtoHeader === "string"
      ? forwardedProtoHeader.split(",")[0].trim()
      : req.protocol || "http";
  const host = req.get("x-forwarded-host") || req.get("host");

  if (host) {
    return `${proto}://${host}`;
  }

  return `http://localhost:${PORT}`;
};

const redirectToFrontend = (res, query = {}, fragment = {}) => {
  const url = new URL(FRONTEND_URL);
  Object.entries(query).forEach(([key, value]) => {
    url.searchParams.set(key, value);
  });
  // Secrets go in the #fragment: browsers never send it to servers, so it
  // does not end up in access logs, analytics or the Referer header.
  const hash = new URLSearchParams(fragment).toString();
  if (hash) url.hash = hash;

  return res.redirect(url.toString());
};

const forwardGitHubError = (res, error, fallbackMessage) => {
  const status = error.response?.status || 500;
  const message = error.response?.data?.message || fallbackMessage;

  return res.status(status).json({ message });
};

app.get("/auth/github", (req, res) => {
  if (!requireOAuthConfig("github", res)) return;

  const state = buildState();
  res.cookie(makeStateCookie("github"), state, {
    ...COOKIE_OPTIONS,
    httpOnly: true,
    maxAge: 1000 * 60 * 10,
  });

  const redirectUri = getGitHubCallbackUrl(req);
  const scope = encodeURIComponent("read:user user:email");

  const url =
    `https://github.com/login/oauth/authorize?client_id=${process.env.GITHUB_CLIENT_ID}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${scope}` +
    `&state=${state}`;

  res.redirect(url);
});

app.get("/auth/google", (req, res) => {
  if (!requireOAuthConfig("google", res)) return;

  const state = buildState();
  res.cookie(makeStateCookie("google"), state, {
    ...COOKIE_OPTIONS,
    httpOnly: true,
    maxAge: 1000 * 60 * 10,
  });

  const redirectUri = `${getBackendBaseUrl(req)}/auth/google/callback`;
  const scope = encodeURIComponent("openid email profile");

  const url =
    `https://accounts.google.com/o/oauth2/v2/auth?client_id=${process.env.GOOGLE_CLIENT_ID}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code` +
    `&scope=${scope}` +
    `&access_type=offline` +
    `&prompt=consent` +
    `&state=${state}`;

  res.redirect(url);
});

app.get("/auth/config", (req, res) => {
  res.json(getOAuthConfigStatus());
});

app.get("/auth/me", (req, res) => {
  const user = resolveAuthUser(req);

  if (!user?.id) {
    return res.json({ user: null });
  }

  return res.json({ user });
});

app.post("/auth/logout", (req, res) => {
  res.clearCookie("oauth_user", COOKIE_OPTIONS);
  return res.json({ ok: true });
});

app.get("/", (req, res) => {
  return res.json({ ok: true, message: "RepoInsight API is running. The website is the frontend app." });
});

app.get("/api", (req, res) => {
  return res.json({ ok: true, message: "API running" });
});

app.get("/auth/github/callback", async (req, res) => {
  try {
    const { code, state, error } = req.query;
    const storedState = req.cookies[makeStateCookie("github")];

    res.clearCookie(makeStateCookie("github"), COOKIE_OPTIONS);

    if (error) {
      return redirectToFrontend(res, { login_error: String(error) });
    }

    if (!code || !state || !storedState || state !== storedState) {
      return redirectToFrontend(res, { login_error: "github_state_mismatch" });
    }

    const redirectUri = getGitHubCallbackUrl(req);
    const tokenResponse = await axios.post(
      "https://github.com/login/oauth/access_token",
      new URLSearchParams({
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: redirectUri,
        state,
      }).toString(),
      {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
      }
    );

    const accessToken = tokenResponse.data.access_token;

    if (!accessToken) {
      return redirectToFrontend(res, { login_error: "github_token_missing" });
    }

    const profileResponse = await axios.get(`${BASE_URL}/user`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github+json",
      },
    });

    const emailResponse = await axios.get(`${BASE_URL}/user/emails`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github+json",
      },
    });

    const profile = profileResponse.data;
    const user = {
      provider: "github",
      id: String(profile.id),
      login: profile.login,
      name: profile.name || profile.login,
      email: getPrimaryEmail(emailResponse.data),
      avatarUrl: profile.avatar_url,
    };

    const isNewUser = await registerUser(user);
    if (isNewUser) {
      await sendNewUserWelcomeEmail(user);
    }

    const authToken = signAuthToken(user);

    return redirectToFrontend(res, { login_success: "github" }, { token: authToken });
  } catch (err) {
    console.error("GitHub auth callback error:", err);
    return redirectToFrontend(res, { login_error: "github_callback_failed" });
  }
});

app.get("/auth/google/callback", async (req, res) => {
  try {
    const { code, state, error } = req.query;
    const storedState = req.cookies[makeStateCookie("google")];

    res.clearCookie(makeStateCookie("google"), COOKIE_OPTIONS);

    if (error) {
      return redirectToFrontend(res, { login_error: String(error) });
    }

    if (!code || !state || !storedState || state !== storedState) {
      return redirectToFrontend(res, { login_error: "google_state_mismatch" });
    }

    const redirectUri = `${getBackendBaseUrl(req)}/auth/google/callback`;
    const tokenResponse = await axios.post(
      "https://oauth2.googleapis.com/token",
      new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        code,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }).toString(),
      {
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
      }
    );

    const accessToken = tokenResponse.data.access_token;

    if (!accessToken) {
      return redirectToFrontend(res, { login_error: "google_token_missing" });
    }

    const profileResponse = await axios.get(
      "https://www.googleapis.com/oauth2/v2/userinfo",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    const profile = profileResponse.data;
    const user = {
      provider: "google",
      id: String(profile.id),
      login: profile.email?.split("@")[0] || profile.name || "google-user",
      name: profile.name || profile.email,
      email: profile.email,
      avatarUrl: profile.picture,
    };

    const isNewUser = await registerUser(user);
    if (isNewUser) {
      await sendNewUserWelcomeEmail(user);
    }

    const authToken = signAuthToken(user);

    return redirectToFrontend(res, { login_success: "google" }, { token: authToken });
  } catch (err) {
    console.error("Google auth callback error:", err);
    return redirectToFrontend(res, { login_error: "google_callback_failed" });
  }
});

app.get("/api/github/search/users", async (req, res) => {
  try {
    const { q, per_page = 8 } = req.query;
    const normalizedQuery = String(q || "").trim();
    const cacheKey = `search:${normalizedQuery}:${per_page}`;

    const cached = getCachedValue(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    if (!normalizedQuery) {
      return res.status(400).json({ message: "Query required" });
    }

    const response = await githubClient.get("/search/users", {
      params: {
        q: normalizedQuery,
        per_page,
      },
    });

    setCachedValue(cacheKey, response.data, 2 * 60 * 1000);

    return res.json(response.data);
  } catch (error) {
    return forwardGitHubError(res, error, "Failed to search users");
  }
});

app.get("/api/user", async (req, res) => {
  try {
    const { q, per_page = 8 } = req.query;
    const normalizedQuery = String(q || "").trim();
    const cacheKey = `search:${normalizedQuery}:${per_page}`;

    const cached = getCachedValue(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    if (!normalizedQuery) {
      return res.status(400).json({ message: "Query required", items: [] });
    }

    const response = await githubClient.get("/search/users", {
      params: {
        q: normalizedQuery,
        per_page,
      },
    });

    setCachedValue(cacheKey, response.data, 2 * 60 * 1000);

    return res.json(response.data);
  } catch (error) {
    return forwardGitHubError(res, error, "Failed to search users");
  }
});

app.get("/api/github", async (req, res) => {
  try {
    const username = String(req.query.username || "").trim();
    const cacheKey = `profile:${username}`;

    if (!username) {
      return res.status(400).json({ message: "Username required" });
    }

    const cached = getCachedValue(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const response = await githubClient.get(`/users/${username}`);

    setCachedValue(cacheKey, response.data, 5 * 60 * 1000);

    return res.json(response.data);
  } catch (error) {
    return forwardGitHubError(res, error, "User not found");
  }
});

app.get("/api/repos", async (req, res) => {
  try {
    const username = String(req.query.username || "").trim();
    const page = Number(req.query.page || 1);
    const per_page = Number(req.query.per_page || 10);
    const cacheKey = `repos:${username}:${page}:${per_page}`;

    if (!username) {
      return res.status(400).json({ message: "Username required" });
    }

    const cached = getCachedValue(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const response = await githubClient.get(`/users/${username}/repos`, {
      params: {
        page,
        per_page,
        sort: "updated",
      },
    });

    const payload = {
      data: response.data,
      pagination: {
        has_prev: page > 1,
        has_next: response.data.length === Number(per_page),
        total_pages: page + 1,
      },
    };

    setCachedValue(cacheKey, payload, 5 * 60 * 1000);

    return res.json(payload);
  } catch (error) {
    return forwardGitHubError(res, error, "Failed to fetch repos");
  }
});

app.get("/api/github/:username", async (req, res) => {
  try {
    const { username } = req.params;
    const cacheKey = `profile:${username}`;
    const cached = getCachedValue(cacheKey);

    if (cached) {
      return res.json(cached);
    }

    const response = await githubClient.get(`/users/${username}`);

    setCachedValue(cacheKey, response.data, 5 * 60 * 1000);

    return res.json(response.data);
  } catch (error) {
    return forwardGitHubError(res, error, "User not found");
  }
});

app.get("/api/github/:username/repos", async (req, res) => {
  try {
    const { username } = req.params;
    const { page = 1, per_page = 10 } = req.query;
    const cacheKey = `repos:${username}:${page}:${per_page}`;
    const cached = getCachedValue(cacheKey);

    if (cached) {
      return res.json(cached);
    }

    const response = await githubClient.get(`/users/${username}/repos`, {
      params: {
        page,
        per_page,
        sort: "updated",
      },
    });

    const payload = {
      data: response.data,
      pagination: {
        has_prev: page > 1,
        has_next: response.data.length === Number(per_page),
        total_pages: page + 1,
      },
    };

    setCachedValue(cacheKey, payload, 5 * 60 * 1000);

    return res.json(payload);
  } catch (error) {
    return forwardGitHubError(res, error, "Failed to fetch repos");
  }
});

app.get("/api/github/:username/activity", async (req, res) => {
  try {
    const { username } = req.params;
    const days = Math.min(Math.max(Number(req.query.days || 30), 7), 90);
    const cacheKey = `activity:${username}:${days}`;
    const cached = getCachedValue(cacheKey);

    if (cached) {
      return res.json(cached);
    }

    const response = await githubClient.get(`/users/${username}/events/public`, {
      params: { per_page: 100 },
    });

    const start = Date.now() - days * 24 * 60 * 60 * 1000;
    const events = response.data.filter((event) => new Date(event.created_at).getTime() >= start);

    const labels = Array.from({ length: days }, (_, index) => {
      const date = new Date();
      date.setDate(date.getDate() - (days - 1 - index));
      return date.toISOString().slice(0, 10);
    });

    const seriesMap = Object.fromEntries(labels.map((label) => [label, 0]));

    events.forEach((event) => {
      const key = new Date(event.created_at).toISOString().slice(0, 10);
      if (seriesMap[key] === undefined) return;

      if (event.type === "PushEvent") {
        const commits = Array.isArray(event.payload?.commits) ? event.payload.commits.length : 1;
        seriesMap[key] += commits;
      } else {
        seriesMap[key] += 1;
      }
    });

    const payload = {
      days,
      totalCommits: events.reduce(
        (acc, event) => acc + (event.type === "PushEvent" ? (event.payload?.commits?.length || 1) : 0),
        0
      ),
      events,
      series: labels.map((label) => ({
        day: label.slice(5),
        commits: seriesMap[label],
      })),
    };

    setCachedValue(cacheKey, payload, 2 * 60 * 1000);

    return res.json(payload);
  } catch (error) {
    return forwardGitHubError(res, error, "Failed to fetch activity");
  }
});

app.get("/api/github/:username/languages", async (req, res) => {
  try {
    const { username } = req.params;
    const cacheKey = `languages:${username}`;
    const cached = getCachedValue(cacheKey);

    if (cached) {
      return res.json(cached);
    }

    const repos = await githubClient.get(`/users/${username}/repos`);
    const langStats = {};

    for (let repo of repos.data) {
      if (repo.language) {
        langStats[repo.language] =
          (langStats[repo.language] || 0) + 1;
      }
    }

    setCachedValue(cacheKey, langStats, 10 * 60 * 1000);

    return res.json(langStats);
  } catch (error) {
    return forwardGitHubError(res, error, "Failed to fetch languages");
  }
});

app.get("/api/github/:username/insights", async (req, res) => {
  try {
    const { username } = req.params;
    const windowDays = parseBoundedNumber(req.query.window_days, 30, 7, 365);
    const top = parseBoundedNumber(req.query.top, 5, 1, 20);
    const cacheKey = `insights:${username}:${windowDays}:${top}`;
    const cached = getCachedValue(cacheKey);

    if (cached) {
      return res.json(cached);
    }

    const response = await githubClient.get(`/users/${username}/repos`, {
      params: {
        per_page: 100,
        sort: "updated",
      },
    });

    const repos = Array.isArray(response.data) ? response.data : [];
    const now = Date.now();
    const windowStart = now - windowDays * 24 * 60 * 60 * 1000;

    const totals = repos.reduce(
      (acc, repo) => {
        acc.stars += repo.stargazers_count || 0;
        acc.forks += repo.forks_count || 0;
        acc.watchers += repo.watchers_count || 0;
        acc.openIssues += repo.open_issues_count || 0;
        return acc;
      },
      {
        repositories: repos.length,
        stars: 0,
        forks: 0,
        watchers: 0,
        openIssues: 0,
      }
    );

    const recent = repos.reduce(
      (acc, repo) => {
        const pushedAt = repo.pushed_at ? new Date(repo.pushed_at).getTime() : 0;
        const updatedAt = repo.updated_at ? new Date(repo.updated_at).getTime() : 0;

        if (pushedAt >= windowStart) acc.pushedInWindow += 1;
        if (updatedAt >= windowStart) acc.updatedInWindow += 1;

        return acc;
      },
      {
        windowDays,
        pushedInWindow: 0,
        updatedInWindow: 0,
      }
    );

    const languageMap = repos.reduce((acc, repo) => {
      if (!repo.language) return acc;

      if (!acc[repo.language]) {
        acc[repo.language] = {
          repos: 0,
          stars: 0,
        };
      }

      acc[repo.language].repos += 1;
      acc[repo.language].stars += repo.stargazers_count || 0;
      return acc;
    }, {});

    const languageBreakdown = Object.entries(languageMap)
      .map(([language, stats]) => ({
        language,
        repos: stats.repos,
        stars: stats.stars,
      }))
      .sort((a, b) => (b.repos - a.repos) || (b.stars - a.stars));

    const topStarredRepos = [...repos]
      .sort((a, b) => (b.stargazers_count || 0) - (a.stargazers_count || 0))
      .slice(0, top)
      .map((repo) => ({
        name: repo.name,
        fullName: repo.full_name,
        description: repo.description,
        language: repo.language,
        stars: repo.stargazers_count || 0,
        forks: repo.forks_count || 0,
        updatedAt: repo.updated_at,
        url: repo.html_url,
      }));

    const payload = {
      username,
      totals,
      recent,
      languageBreakdown,
      topStarredRepos,
    };

    setCachedValue(cacheKey, payload, 5 * 60 * 1000);
    return res.json(payload);
  } catch (error) {
    return forwardGitHubError(res, error, "Failed to fetch user insights");
  }
});

// ---------------------------------------------------------------------------
// Repo Guide: explains how to set up and use any public repository.
// Anyone can try the Repo Guide without logging in. Every new AI guide costs
// GitHub API calls and an LLM request, so each visitor has a daily quota:
// signed-in users get more. Facts previews and cached guides are free.
// Visitors without login are counted by a salted hash of their IP (the IP
// itself is never stored).
// ---------------------------------------------------------------------------
const REPO_GUIDE_DAILY_LIMIT = parseBoundedNumber(process.env.REPO_GUIDE_DAILY_LIMIT, 5, 1, 1000);
const REPO_GUIDE_ANON_DAILY_LIMIT = parseBoundedNumber(process.env.REPO_GUIDE_ANON_DAILY_LIMIT, 2, 0, 1000);

const anonymousVisitorId = (req) =>
  "anon:" +
  crypto
    .createHash("sha256")
    .update(`${AUTH_TOKEN_SECRET}:${ipKeyGenerator(req.ip || "unknown")}`)
    .digest("hex")
    .slice(0, 32);

app.get("/api/repo-guide", repoGuideLimiter, async (req, res) => {
  const authUser = resolveAuthUser(req);
  const signedIn = Boolean(authUser?.id);
  const usageId = signedIn ? authUser.id : anonymousVisitorId(req);
  const limit = signedIn ? REPO_GUIDE_DAILY_LIMIT : REPO_GUIDE_ANON_DAILY_LIMIT;
  const factsOnly = req.query.mode === "facts";

  try {
    const used = await repoGuideStore.getUsage(usageId);
    const usage = (count) => ({ used: count, limit, signedIn });

    if (!factsOnly && used >= limit) {
      // A guide someone already generated for this commit is still free.
      const { result, cached } = await generateRepoGuide(req.query.repo, { githubClient, factsOnly: true });
      if (cached) return res.json({ ...result, cached, preview: false, usage: usage(used) });

      return res.status(429).json({
        message: signedIn
          ? `You have used all ${limit} AI Repo Guides for today. Come back tomorrow!`
          : `You have used the ${limit} free AI guides for today. Sign in with GitHub or Google to get ${REPO_GUIDE_DAILY_LIMIT} a day.`,
        loginRequired: !signedIn,
        usage: usage(used),
      });
    }

    const { result, cached } = await generateRepoGuide(req.query.repo, { githubClient, factsOnly });
    // Only a fresh AI explanation costs quota. Cached results and facts previews are free.
    const nowUsed = !factsOnly && !cached && result.generatedBy === "ai" ? await repoGuideStore.addUsage(usageId) : used;
    return res.json({ ...result, cached, preview: factsOnly && !cached, usage: usage(nowUsed) });
  } catch (error) {
    if (error instanceof RepoGuideError) return res.status(error.status).json({ message: error.message });
    console.error("Repo guide error:", error);
    return res.status(500).json({ message: "Failed to generate the repo guide" });
  }
});

if (require.main === module && process.env.NODE_ENV !== "production") {
  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

module.exports = app;
// Exposed for tests.
module.exports.buildWelcomeEmail = buildWelcomeEmail;