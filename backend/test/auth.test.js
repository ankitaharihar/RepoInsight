// Security regression tests for authentication.
// Run with: npm test (from the backend folder)
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "test-secret-only-for-tests";
process.env.NODE_ENV = "test";
process.env.MONGO_URI = ""; // empty string: dotenv will not override it, so tests never touch a real database

const app = require("../server");

let server;
let baseUrl;

before(async () => {
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test("a forged plain-JSON cookie is NOT accepted as a login", async () => {
  const res = await fetch(`${baseUrl}/auth/me`, {
    headers: { Cookie: 'oauth_user={"id":"victim-123","name":"attacker"}' },
  });
  const body = await res.json();
  assert.equal(body.user, null);
});

test("a token signed with the wrong secret is rejected", async () => {
  const forged = jwt.sign({ user: { id: "victim-123" } }, "repoinsight-dev-secret");
  const res = await fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${forged}` },
  });
  const body = await res.json();
  assert.equal(body.user, null);
});

test("a token signed with the server secret is accepted", async () => {
  const token = jwt.sign({ user: { id: "42", login: "octocat" } }, process.env.JWT_SECRET);
  const res = await fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  assert.equal(body.user.id, "42");
  assert.equal(body.user.login, "octocat");
});

test("billing endpoints no longer exist", async () => {
  const res = await fetch(`${baseUrl}/api/billing/plans`);
  assert.equal(res.status, 404);
});

test("repo guide can be tried without login (bad input still gets a clear 400)", async () => {
  const res = await fetch(`${baseUrl}/api/repo-guide?repo=not%20a%20repo`);
  assert.equal(res.status, 400);
});

test("API responses carry security headers and rate-limit headers", async () => {
  const res = await fetch(`${baseUrl}/api`);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.ok(res.headers.get("ratelimit-policy"), "rate limit policy header is set");
  assert.equal(res.headers.get("x-powered-by"), null);
});

test("OAuth errors redirect to the frontend without a token in the query", async () => {
  delete process.env.GITHUB_CLIENT_ID;
  const res = await fetch(`${baseUrl}/auth/github`, { redirect: "manual" });
  assert.equal(res.status, 302);
  const location = new URL(res.headers.get("location"));
  assert.equal(location.searchParams.get("login_error"), "github_config_missing");
  assert.equal(location.searchParams.get("token"), null);
});

test("repo guide rejects invalid input without using quota", async () => {
  const token = jwt.sign({ user: { id: "quota-user" } }, process.env.JWT_SECRET);
  const res = await fetch(`${baseUrl}/api/repo-guide?repo=not%20a%20repo`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 400);
});

test("tokens signed with another algorithm are rejected", async () => {
  const user = { id: "u1", login: "octo", provider: "github" };
  const ok = jwt.sign({ user }, process.env.JWT_SECRET, { algorithm: "HS256", expiresIn: "1h" });
  const other = jwt.sign({ user }, process.env.JWT_SECRET, { algorithm: "HS512", expiresIn: "1h" });
  const me = async (token) => (await (await fetch(`${baseUrl}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })).json()).user;
  assert.equal((await me(ok))?.id, "u1");
  assert.equal(await me(other), null);
});

test("welcome email escapes names and mentions the Repo Guide", () => {
  const { subject, html, text } = app.buildWelcomeEmail({
    name: '<a href="https://evil.example">Click</a>',
    provider: "github",
  });
  assert.equal(subject, "Welcome to RepoInsight");
  assert.ok(!html.includes('<a href="https://evil.example">'), "raw HTML from the name must not reach the email");
  assert.ok(html.includes("&lt;a href=&quot;https://evil.example&quot;&gt;"));
  assert.match(html, /Repo Guide/);
  assert.match(text, /Repo Guide/);
});
