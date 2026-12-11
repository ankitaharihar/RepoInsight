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

test("repo guide requires login", async () => {
  const res = await fetch(`${baseUrl}/api/repo-guide?repo=octo/shop`);
  assert.equal(res.status, 401);
});

test("repo guide rejects invalid input without using quota", async () => {
  const token = jwt.sign({ user: { id: "quota-user" } }, process.env.JWT_SECRET);
  const res = await fetch(`${baseUrl}/api/repo-guide?repo=not%20a%20repo`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(res.status, 400);
});
