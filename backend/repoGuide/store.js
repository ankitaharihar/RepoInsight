// Storage for Repo Guide: the result cache and the per-user daily quota.
//
// On Vercel every request can run in a fresh serverless instance, so anything
// kept in memory is lost between requests. When MongoDB is available both the
// cache and the quota live there; otherwise (local dev without MONGO_URI) they
// fall back to memory.

const mongoose = require("mongoose");

const CACHE_TTL_SECONDS = 24 * 60 * 60;
const MEMORY_CACHE_MAX = 200;

const cacheSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: mongoose.Schema.Types.Mixed, required: true },
    // MongoDB deletes the document automatically once it is 24h old.
    createdAt: { type: Date, default: Date.now, expires: CACHE_TTL_SECONDS },
  },
  { versionKey: false, minimize: false }
);

const usageSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true }, // userId:YYYY-MM-DD (UTC)
    count: { type: Number, default: 0 },
    // Old days are cleaned up automatically after 2 days.
    createdAt: { type: Date, default: Date.now, expires: 2 * CACHE_TTL_SECONDS },
  },
  { versionKey: false }
);

const GuideCache = mongoose.models.RepoGuideCache || mongoose.model("RepoGuideCache", cacheSchema);
const GuideUsage = mongoose.models.RepoGuideUsage || mongoose.model("RepoGuideUsage", usageSchema);

const memoryCache = new Map();
const memoryUsage = new Map();

const dayKey = (userId) => `${userId}:${new Date().toISOString().slice(0, 10)}`;

/**
 * True when MongoDB can be used. On a cold start the connection may still be
 * opening, so wait for it briefly instead of silently using memory.
 */
let mongoDownUntil = 0;

async function mongoReady(waitMs = 4000) {
  if (!process.env.MONGO_URI) return false;
  const conn = mongoose.connection;
  if (conn.readyState === 1) return true;
  if (conn.readyState !== 2) return false; // disconnected or disconnecting
  // After one failed wait, don't make every request wait again for a minute.
  if (Date.now() < mongoDownUntil) return false;
  try {
    await Promise.race([
      conn.asPromise(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), waitMs)),
    ]);
  } catch {
    mongoDownUntil = Date.now() + 60000;
    return false;
  }
  return conn.readyState === 1;
}

let warnedNoMongo = false;

// Any database problem falls back to memory: a broken cache must never break the feature.
async function withMongo(mongoFn, memoryFn) {
  const ready = await mongoReady();
  if (!ready && process.env.MONGO_URI && !warnedNoMongo) {
    warnedNoMongo = true;
    console.warn("[repo-guide] MONGO_URI is set but MongoDB is not connected (check Atlas Network Access). Quota and cache are in memory only.");
  }
  if (ready) {
    try {
      return await mongoFn();
    } catch (error) {
      console.warn(`[repo-guide] MongoDB store failed, using memory: ${error.message}`);
    }
  }
  return memoryFn();
}

const cacheGet = (key) =>
  withMongo(
    async () => (await GuideCache.findOne({ key }).lean())?.value || null,
    () => {
      const hit = memoryCache.get(key);
      if (!hit) return null;
      if (Date.now() - hit.at > CACHE_TTL_SECONDS * 1000) {
        memoryCache.delete(key);
        return null;
      }
      return hit.value;
    }
  );

const cacheSet = (key, value) =>
  withMongo(
    () => GuideCache.updateOne({ key }, { $set: { value, createdAt: new Date() } }, { upsert: true }),
    () => {
      if (memoryCache.size >= MEMORY_CACHE_MAX) memoryCache.delete(memoryCache.keys().next().value);
      memoryCache.set(key, { at: Date.now(), value });
    }
  );

const getUsage = (userId) =>
  withMongo(
    async () => (await GuideUsage.findOne({ key: dayKey(userId) }).lean())?.count || 0,
    () => memoryUsage.get(dayKey(userId)) || 0
  );

/** Adds one use for today and returns the new count. */
const addUsage = (userId) =>
  withMongo(
    async () => {
      const doc = await GuideUsage.findOneAndUpdate(
        { key: dayKey(userId) },
        { $inc: { count: 1 } },
        { upsert: true, returnDocument: "after" }
      ).lean();
      return doc.count;
    },
    () => {
      const key = dayKey(userId);
      const next = (memoryUsage.get(key) || 0) + 1;
      memoryUsage.set(key, next);
      if (memoryUsage.size > 10000) memoryUsage.clear();
      return next;
    }
  );

/** For tests only. */
function _resetMemory() {
  memoryCache.clear();
  memoryUsage.clear();
}

module.exports = { cacheGet, cacheSet, getUsage, addUsage, _resetMemory };
