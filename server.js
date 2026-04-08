import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pipeline } from 'node:stream/promises';

const DATA_DIR = process.env.FT_DATA_DIR || path.join(os.homedir(), '.ft-bookmarks');
const JSONL_PATH = path.join(DATA_DIR, 'bookmarks.jsonl');
const TIMELINE_JSONL_PATH = path.join(DATA_DIR, 'timeline.jsonl');
const MEDIA_DIR = path.join(DATA_DIR, 'media');
const TIMELINE_MEDIA_DIR = path.join(DATA_DIR, 'timeline-media');
const MANIFEST_PATH = path.join(DATA_DIR, 'media-manifest.json');
const TIMELINE_MANIFEST_PATH = path.join(DATA_DIR, 'timeline-media-manifest.json');

// ── Filter paths ─────────────────────────────────────────────────────────
const FILTER_DIR = path.join(DATA_DIR, 'filter');
const FILTER_CONFIG_PATH = path.join(FILTER_DIR, 'config.json');

const PORT = Number(process.env.PORT) || 3117;

// ── Load bookmarks ───────────────────────────────────────────────────────

function loadJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf8');
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function loadBookmarks() {
  return loadJsonl(JSONL_PATH);
}

function loadTimeline() {
  return loadJsonl(TIMELINE_JSONL_PATH);
}

function loadMediaManifest(manifestPath) {
  if (!fs.existsSync(manifestPath)) return { entries: [] };
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
}

// Build lookup: tweetId -> local profile image filename (with dir prefix)
function buildAvatarMap(...manifests) {
  const map = new Map();
  for (const { manifest, dirPrefix } of manifests) {
    for (const entry of manifest.entries || []) {
      if (entry.status === 'downloaded' && entry.sourceUrl?.includes('400x400') && entry.localPath) {
        map.set(entry.tweetId, `${dirPrefix}/${path.basename(entry.localPath)}`);
      }
    }
  }
  return map;
}

// Build lookup: sourceUrl -> local path (with dir prefix) for all downloaded media
function buildMediaMap(...manifests) {
  const map = new Map();
  for (const { manifest, dirPrefix } of manifests) {
    for (const entry of manifest.entries || []) {
      if (entry.status === 'downloaded' && entry.localPath && entry.sourceUrl) {
        map.set(entry.sourceUrl, `${dirPrefix}/${path.basename(entry.localPath)}`);
      }
    }
  }
  return map;
}

// Returns true if a URL points to an external Twitter/X CDN
function isExternalUrl(url) {
  if (!url) return false;
  try {
    const host = new URL(url).hostname;
    return host.endsWith('twimg.com') || host.endsWith('twitter.com') || host.endsWith('x.com') || host.endsWith('t.co');
  } catch {
    return false;
  }
}

// Strip any URL that points to Twitter CDN (not rewritten to local)
function stripExternal(url) {
  return isExternalUrl(url) ? null : url;
}

let bookmarks = loadBookmarks();
let timeline = loadTimeline();
let bookmarkManifest = loadMediaManifest(MANIFEST_PATH);
let timelineManifest = loadMediaManifest(TIMELINE_MANIFEST_PATH);
let avatarMap = buildAvatarMap(
  { manifest: bookmarkManifest, dirPrefix: 'media' },
  { manifest: timelineManifest, dirPrefix: 'timeline-media' },
);
let mediaMap = buildMediaMap(
  { manifest: bookmarkManifest, dirPrefix: 'media' },
  { manifest: timelineManifest, dirPrefix: 'timeline-media' },
);

console.log(`Loaded ${bookmarks.length} bookmarks, ${timeline.length} timeline tweets, ${avatarMap.size} avatars, ${mediaMap.size} media files`);

// ── Filter / config helpers ──────────────────────────────────────────────

const DEFAULT_REJECT_CATEGORIES = ['uncategorized_reject'];
const DEFAULT_ACCEPT_CATEGORIES = ['uncategorized_accept'];

/** Default hotkeys seeded for a fresh config. */
const DEFAULT_HOTKEYS = {
  uncategorized_reject: ['ArrowLeft'],
  uncategorized_accept: ['ArrowRight'],
  shuffle: [' '],
};

function ensureFilterDir() {
  if (!fs.existsSync(FILTER_DIR)) {
    fs.mkdirSync(FILTER_DIR, { recursive: true });
  }
}

/**
 * Load filter config from disk.
 * Config shape:
 * {
 *   rejectCategories: string[],
 *   acceptCategories: string[],
 *   source: 'timeline' | 'bookmarks',
 *   hotkeys: Record<string, string[]>
 * }
 */
function loadFilterConfig() {
  ensureFilterDir();
  const defaults = {
    rejectCategories: DEFAULT_REJECT_CATEGORIES,
    acceptCategories: DEFAULT_ACCEPT_CATEGORIES,
    source: 'timeline',
    hotkeys: { ...DEFAULT_HOTKEYS },
  };
  if (!fs.existsSync(FILTER_CONFIG_PATH)) {
    return defaults;
  }
  try {
    const stored = JSON.parse(fs.readFileSync(FILTER_CONFIG_PATH, 'utf8'));
    return {
      ...defaults,
      ...stored,
      // Ensure hotkeys is always an object; merge with defaults so
      // legacy configs that lack the field still get arrow keys.
      hotkeys: { ...DEFAULT_HOTKEYS, ...(stored.hotkeys || {}) },
    };
  } catch {
    return defaults;
  }
}

function saveFilterConfig(config) {
  ensureFilterDir();
  fs.writeFileSync(FILTER_CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
}

/**
 * Return the JSONL path for a given category slug.
 * eg. "uncategorized_reject" → ~/.ft-bookmarks/filter/uncategorized_reject.jsonl
 */
function categoryJsonlPath(category) {
  // Sanitize: only allow word chars and hyphens
  const safe = category.replace(/[^\w-]/g, '_');
  return path.join(FILTER_DIR, `${safe}.jsonl`);
}

/**
 * Load the set of all tweetIds that have already been given a verdict.
 * We scan every category JSONL to build this set.
 */
function loadJudgedIds() {
  ensureFilterDir();
  const judged = new Set();
  try {
    const files = fs.readdirSync(FILTER_DIR).filter((f) => f.endsWith('.jsonl'));
    for (const file of files) {
      const lines = loadJsonl(path.join(FILTER_DIR, file));
      for (const line of lines) {
        if (line.tweetId) judged.add(line.tweetId);
      }
    }
  } catch { /* ignore */ }
  return judged;
}

/**
 * Append a verdict record to the category JSONL file.
 * Each verdict: { tweetId, category, verdict: 'accept'|'reject', judgedAt, tweet }
 */
function appendVerdict(category, record) {
  ensureFilterDir();
  const filePath = categoryJsonlPath(category);
  fs.appendFileSync(filePath, JSON.stringify(record) + '\n', 'utf8');
}

/**
 * Load all verdicts from all category files, returning a flat array.
 */
function loadAllVerdicts() {
  ensureFilterDir();
  const all = [];
  try {
    const files = fs.readdirSync(FILTER_DIR).filter((f) => f.endsWith('.jsonl'));
    for (const file of files) {
      const lines = loadJsonl(path.join(FILTER_DIR, file));
      all.push(...lines);
    }
  } catch { /* ignore */ }
  return all;
}

/**
 * Load verdicts for a specific category.
 */
function loadCategoryVerdicts(category) {
  const filePath = categoryJsonlPath(category);
  return loadJsonl(filePath);
}

// ── HTTP server ──────────────────────────────────────────────────────────

const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
};

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function json(res, data, status = 200) {
  cors(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

// ── Media rewriting helpers ──────────────────────────────────────────────

// mediaMap values are now "media/filename.jpg" or "timeline-media/filename.jpg"
// so we prefix with /api/ to get the serving URL.
function localMediaUrl(mapValue) {
  return `/api/${mapValue}`;
}

// Rewrite media URLs in a mediaObjects array (shared by main tweet + embedded tweets)
function rewriteMediaObjects(objects) {
  return (objects || []).map((m) => {
    const patched = { ...m };

    if (m.mediaUrl) {
      patched.mediaUrl = mediaMap.has(m.mediaUrl)
        ? localMediaUrl(mediaMap.get(m.mediaUrl))
        : stripExternal(m.mediaUrl) ?? undefined;
    }
    if (m.url) {
      patched.url = mediaMap.has(m.url)
        ? localMediaUrl(mediaMap.get(m.url))
        : stripExternal(m.url) ?? undefined;
    }

    const rewriteVariants = (variants) =>
      (variants || [])
        .map((v) => {
          if (v.url && mediaMap.has(v.url)) {
            return { ...v, url: localMediaUrl(mediaMap.get(v.url)) };
          }
          if (isExternalUrl(v.url)) return null;
          return v;
        })
        .filter(Boolean);
    if (patched.variants) patched.variants = rewriteVariants(patched.variants);
    if (patched.videoVariants) patched.videoVariants = rewriteVariants(patched.videoVariants);

    return patched;
  }).filter((m) => {
    if (m.url || m.mediaUrl) return true;
    const hasVariant = (m.variants?.length > 0) || (m.videoVariants?.length > 0);
    return hasVariant;
  });
}

function rewriteMediaArray(mediaArr) {
  return (mediaArr || [])
    .map((url) => mediaMap.has(url) ? localMediaUrl(mediaMap.get(url)) : stripExternal(url))
    .filter(Boolean);
}

// Rewrite an embedded tweet (retweetedTweet / quotedTweet)
function rewriteEmbeddedTweet(embedded) {
  if (!embedded) return undefined;
  const { authorProfileImageUrl, ...rest } = embedded;
  return {
    ...rest,
    mediaObjects: rewriteMediaObjects(embedded.mediaObjects),
    media: rewriteMediaArray(embedded.media),
  };
}

// Rewrite a single tweet record for API response.
// Strips external CDN URLs and attaches local avatar filenames.
function rewriteTweetForResponse(b) {
  const mediaObjects = rewriteMediaObjects(b.mediaObjects);
  const media = rewriteMediaArray(b.media);
  const { authorProfileImageUrl, ...rest } = b;

  return {
    ...rest,
    mediaObjects,
    media,
    retweetedTweet: rewriteEmbeddedTweet(b.retweetedTweet),
    quotedTweet: rewriteEmbeddedTweet(b.quotedTweet),
    _avatarFile: avatarMap.get(b.tweetId) || null,
  };
}

// Filter tweets by query string and author handle
function filterTweets(tweets, q, author) {
  let filtered = tweets;
  if (q) {
    filtered = filtered.filter(
      (b) =>
        (b.text || '').toLowerCase().includes(q) ||
        (b.authorHandle || '').toLowerCase().includes(q) ||
        (b.authorName || '').toLowerCase().includes(q)
    );
  }
  if (author) {
    filtered = filtered.filter(
      (b) => (b.authorHandle || '').toLowerCase() === author
    );
  }
  return filtered;
}

// ── HTTP server ──────────────────────────────────────────────────────────

const server = http.createServer(async (req, res) => {
  try {
  const url = new URL(req.url, `http://localhost:${PORT}`);

  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204);
    res.end();
    return;
  }

  // GET /api/bookmarks?offset=0&limit=50&q=search&author=handle
  if (url.pathname === '/api/bookmarks' && req.method === 'GET') {
    const offset = Number(url.searchParams.get('offset')) || 0;
    const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 200);
    const q = (url.searchParams.get('q') || '').toLowerCase().trim();
    const author = (url.searchParams.get('author') || '').toLowerCase().trim();

    const filtered = filterTweets(bookmarks, q, author);
    const page = filtered.slice(offset, offset + limit);
    const items = page.map(rewriteTweetForResponse);

    return json(res, { total: filtered.length, offset, limit, items });
  }

  // GET /api/timeline?offset=0&limit=50&q=search&author=handle
  if (url.pathname === '/api/timeline' && req.method === 'GET') {
    const offset = Number(url.searchParams.get('offset')) || 0;
    const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 200);
    const q = (url.searchParams.get('q') || '').toLowerCase().trim();
    const author = (url.searchParams.get('author') || '').toLowerCase().trim();

    const filtered = filterTweets(timeline, q, author);
    const page = filtered.slice(offset, offset + limit);
    const items = page.map(rewriteTweetForResponse);

    return json(res, { total: filtered.length, offset, limit, items });
  }

  // ── Filter API ─────────────────────────────────────────────────────────

  // GET /api/filter/config — return current filter config
  if (url.pathname === '/api/filter/config' && req.method === 'GET') {
    const config = loadFilterConfig();
    return json(res, config);
  }

  // POST /api/filter/config — save filter config
  if (url.pathname === '/api/filter/config' && req.method === 'POST') {
    const body = await readBody(req);
    const config = loadFilterConfig();
    // Merge: only update provided keys
    if (Array.isArray(body.rejectCategories)) config.rejectCategories = body.rejectCategories;
    if (Array.isArray(body.acceptCategories)) config.acceptCategories = body.acceptCategories;
    if (body.source === 'timeline' || body.source === 'bookmarks') config.source = body.source;
    if (body.hotkeys && typeof body.hotkeys === 'object' && !Array.isArray(body.hotkeys)) {
      config.hotkeys = body.hotkeys;
    }
    saveFilterConfig(config);
    return json(res, config);
  }

  // GET /api/filter/next?source=timeline — get the next unjudged tweet
  if (url.pathname === '/api/filter/next' && req.method === 'GET') {
    const source = url.searchParams.get('source') || loadFilterConfig().source || 'timeline';
    const pool = source === 'bookmarks' ? bookmarks : timeline;
    const judged = loadJudgedIds();

    const unjudged = pool.filter((t) => !judged.has(t.tweetId));
    if (unjudged.length === 0) {
      return json(res, { done: true, total: pool.length, judged: judged.size });
    }
    const next = unjudged[Math.floor(Math.random() * unjudged.length)];

    const rewritten = rewriteTweetForResponse(next);
    return json(res, {
      done: false,
      tweet: rewritten,
      total: pool.length,
      judged: judged.size,
    });
  }

  // GET /api/filter/random?source=timeline&exclude=tweetId — get a random unjudged tweet
  if (url.pathname === '/api/filter/random' && req.method === 'GET') {
    const source = url.searchParams.get('source') || loadFilterConfig().source || 'timeline';
    const exclude = url.searchParams.get('exclude') || null;
    const pool = source === 'bookmarks' ? bookmarks : timeline;
    const judged = loadJudgedIds();

    const unjudged = pool.filter((t) => !judged.has(t.tweetId) && t.tweetId !== exclude);
    if (unjudged.length === 0) {
      // If excluding current exhausted the pool, fall back without exclusion
      const fallback = pool.filter((t) => !judged.has(t.tweetId));
      if (fallback.length === 0) {
        return json(res, { done: true, total: pool.length, judged: judged.size });
      }
      const pick = fallback[Math.floor(Math.random() * fallback.length)];
      return json(res, {
        done: false,
        tweet: rewriteTweetForResponse(pick),
        total: pool.length,
        judged: judged.size,
      });
    }

    const pick = unjudged[Math.floor(Math.random() * unjudged.length)];
    return json(res, {
      done: false,
      tweet: rewriteTweetForResponse(pick),
      total: pool.length,
      judged: judged.size,
    });
  }

  // POST /api/filter/verdict — record a verdict for a tweet
  // Body: { tweetId, category, verdict: 'accept'|'reject', tweet }
  if (url.pathname === '/api/filter/verdict' && req.method === 'POST') {
    const body = await readBody(req);
    const { tweetId, category, verdict, tweet } = body;

    if (!tweetId || !category || !verdict) {
      return json(res, { error: 'tweetId, category, and verdict are required' }, 400);
    }
    if (verdict !== 'accept' && verdict !== 'reject') {
      return json(res, { error: 'verdict must be "accept" or "reject"' }, 400);
    }

    const record = {
      tweetId,
      category,
      verdict,
      judgedAt: new Date().toISOString(),
      tweet: tweet || null,
    };

    appendVerdict(category, record);
    return json(res, { ok: true, record });
  }

  // GET /api/filter/categories — list all categories (from config + on-disk files)
  // Returns: { categories: [{ name, verdict, count }], total_judged }
  // 'verdict' is 'accept' | 'reject' | 'unknown' (for files not in config)
  if (url.pathname === '/api/filter/categories' && req.method === 'GET') {
    ensureFilterDir();
    const config = loadFilterConfig();

    // Build a map from all JSONL files on disk
    const fileCounts = {};
    try {
      const files = fs.readdirSync(FILTER_DIR).filter((f) => f.endsWith('.jsonl'));
      for (const file of files) {
        const cat = path.basename(file, '.jsonl');
        const lines = loadJsonl(path.join(FILTER_DIR, file));
        if (lines.length > 0) fileCounts[cat] = lines.length;
      }
    } catch { /* ignore */ }

    // Build ordered list: accepts first (config order), then rejects, then orphans
    const seen = new Set();
    const categories = [];

    for (const cat of config.acceptCategories) {
      seen.add(cat);
      categories.push({ name: cat, verdict: 'accept', count: fileCounts[cat] ?? 0 });
    }
    for (const cat of config.rejectCategories) {
      seen.add(cat);
      categories.push({ name: cat, verdict: 'reject', count: fileCounts[cat] ?? 0 });
    }
    // Orphaned files (category was removed from config but JSONL still exists)
    for (const [cat, count] of Object.entries(fileCounts)) {
      if (!seen.has(cat)) {
        categories.push({ name: cat, verdict: 'unknown', count });
      }
    }

    const total_judged = categories.reduce((s, c) => s + c.count, 0);
    return json(res, { categories, total_judged });
  }

  // GET /api/filter/category/:name?offset=0&limit=40&q=&mediaType=photo|video
  // — paginated tweets for one category, optionally filtered to photo or video tweets
  const catMatch = url.pathname.match(/^\/api\/filter\/category\/([^\/]+)$/);
  if (catMatch && req.method === 'GET') {
    const catName   = decodeURIComponent(catMatch[1]);
    const filePath  = categoryJsonlPath(catName);
    const records   = loadJsonl(filePath);

    const offset    = Number(url.searchParams.get('offset')) || 0;
    const limit     = Math.min(Number(url.searchParams.get('limit')) || 40, 200);
    const q         = (url.searchParams.get('q') || '').toLowerCase().trim();
    const mediaType = url.searchParams.get('mediaType') || ''; // 'photo' | 'video' | ''
    // sort: 'judgedAt' (newest judged first, default), 'judgedAt_asc', 'postedAt', 'postedAt_asc'
    const sort      = url.searchParams.get('sort') || 'judgedAt';

    // Helper: does a tweet record contain any media of the given type?
    function tweetHasMediaType(t, type) {
      if (!t) return false;
      const objs = t.mediaObjects || [];
      if (type === 'photo') {
        return objs.some((m) => m.type === 'photo');
      }
      if (type === 'video') {
        return objs.some((m) => m.type === 'video' || m.type === 'animated_gif');
      }
      return true;
    }

    // Each record has { tweetId, category, verdict, judgedAt, tweet }
    // The stored tweet was already rewritten at verdict time; serve it as-is.
    let filtered = records;

    // Text search
    if (q) {
      filtered = filtered.filter((r) => {
        const t = r.tweet;
        if (!t) return false;
        return (
          (t.text || '').toLowerCase().includes(q) ||
          (t.authorHandle || '').toLowerCase().includes(q) ||
          (t.authorName  || '').toLowerCase().includes(q)
        );
      });
    }

    // Media type filter
    if (mediaType === 'photo' || mediaType === 'video') {
      filtered = filtered.filter((r) => {
        const t = r.tweet;
        // Also check retweetedTweet for media
        return tweetHasMediaType(t, mediaType) ||
               tweetHasMediaType(t?.retweetedTweet, mediaType);
      });
    }

    // ── Sort ──────────────────────────────────────────────────────────────
    function parsePostedAt(str) {
      if (!str) return 0;
      const d = new Date(str);
      return isNaN(d.getTime()) ? 0 : d.getTime();
    }

    if (sort === 'judgedAt') {
      // newest judged first
      filtered.sort((a, b) => new Date(b.judgedAt || 0) - new Date(a.judgedAt || 0));
    } else if (sort === 'judgedAt_asc') {
      // oldest judged first (original file order approximation)
      filtered.sort((a, b) => new Date(a.judgedAt || 0) - new Date(b.judgedAt || 0));
    } else if (sort === 'postedAt') {
      // newest tweet first
      filtered.sort((a, b) => parsePostedAt(b.tweet?.postedAt) - parsePostedAt(a.tweet?.postedAt));
    } else if (sort === 'postedAt_asc') {
      // oldest tweet first
      filtered.sort((a, b) => parsePostedAt(a.tweet?.postedAt) - parsePostedAt(b.tweet?.postedAt));
    }

    const page  = filtered.slice(offset, offset + limit);
    const items = page.map((r) => ({
      ...r.tweet,
      _filterVerdict:  r.verdict,
      _filterCategory: r.category,
      _filterJudgedAt: r.judgedAt,
    }));

    return json(res, { total: filtered.length, offset, limit, items });
  }

  // POST /api/filter/move — move a tweet from one category JSONL to another
  // Body: { tweetId, fromCategory, toCategory }
  if (url.pathname === '/api/filter/move' && req.method === 'POST') {
    const body = await readBody(req);
    const { tweetId, fromCategory, toCategory } = body;

    if (!tweetId || !fromCategory || !toCategory) {
      return json(res, { error: 'tweetId, fromCategory, and toCategory are required' }, 400);
    }
    if (fromCategory === toCategory) {
      return json(res, { error: 'fromCategory and toCategory must differ' }, 400);
    }

    const fromPath = categoryJsonlPath(fromCategory);
    const toPath   = categoryJsonlPath(toCategory);

    const fromRecords = loadJsonl(fromPath);
    const idx = fromRecords.findIndex((r) => r.tweetId === tweetId);
    if (idx === -1) {
      return json(res, { error: `Tweet ${tweetId} not found in category ${fromCategory}` }, 404);
    }

    // Pull the record out and update its category
    const [record] = fromRecords.splice(idx, 1);
    record.category = toCategory;
    record.movedAt  = new Date().toISOString();

    // Rewrite the source file without the moved record
    ensureFilterDir();
    fs.writeFileSync(fromPath, fromRecords.map((r) => JSON.stringify(r)).join('\n') + (fromRecords.length ? '\n' : ''), 'utf8');

    // Append to destination
    appendVerdict(toCategory, record);

    return json(res, { ok: true, record });
  }

  // GET /api/filter/stats — counts per category
  if (url.pathname === '/api/filter/stats' && req.method === 'GET') {
    ensureFilterDir();
    const stats = {};
    try {
      const files = fs.readdirSync(FILTER_DIR).filter((f) => f.endsWith('.jsonl'));
      for (const file of files) {
        const cat = path.basename(file, '.jsonl');
        const lines = loadJsonl(path.join(FILTER_DIR, file));
        stats[cat] = lines.length;
      }
    } catch { /* ignore */ }

    const config = loadFilterConfig();
    const pool = config.source === 'bookmarks' ? bookmarks : timeline;
    const judgedTotal = Object.values(stats).reduce((a, b) => a + b, 0);

    return json(res, {
      stats,
      total: pool.length,
      judged: judgedTotal,
      remaining: Math.max(0, pool.length - judgedTotal),
    });
  }

  // ── Media serving ──────────────────────────────────────────────────────

  // GET /api/media/:filename or /api/timeline-media/:filename — serve local media files
  const mediaMatch = url.pathname.match(/^\/api\/(media|timeline-media)\/(.+)$/);
  if (mediaMatch && req.method === 'GET') {
    const dir = mediaMatch[1] === 'media' ? MEDIA_DIR : TIMELINE_MEDIA_DIR;
    const filename = path.basename(mediaMatch[2]);
    const filePath = path.join(dir, filename);

    if (!fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const ext = path.extname(filename).toLowerCase();
    const contentType = MIME[ext] || 'application/octet-stream';
    const stat = fs.statSync(filePath);
    const fileSize = stat.size;

    cors(res);

    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      const chunkSize = end - start + 1;

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400',
      });

      const stream = fs.createReadStream(filePath, { start, end });
      try {
        await pipeline(stream, res);
      } catch (err) {
        if (err.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
        throw err;
      }
    } else {
      res.writeHead(200, {
        'Accept-Ranges': 'bytes',
        'Content-Type': contentType,
        'Content-Length': fileSize,
        'Cache-Control': 'public, max-age=86400',
      });

      const stream = fs.createReadStream(filePath);
      try {
        await pipeline(stream, res);
      } catch (err) {
        if (err.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
        throw err;
      }
    }
    return;
  }

  // GET /api/reload — reload data from disk
  if (url.pathname === '/api/reload' && req.method === 'GET') {
    bookmarks = loadBookmarks();
    timeline = loadTimeline();
    bookmarkManifest = loadMediaManifest(MANIFEST_PATH);
    timelineManifest = loadMediaManifest(TIMELINE_MANIFEST_PATH);
    avatarMap = buildAvatarMap(
      { manifest: bookmarkManifest, dirPrefix: 'media' },
      { manifest: timelineManifest, dirPrefix: 'timeline-media' },
    );
    mediaMap = buildMediaMap(
      { manifest: bookmarkManifest, dirPrefix: 'media' },
      { manifest: timelineManifest, dirPrefix: 'timeline-media' },
    );
    return json(res, { ok: true, bookmarks: bookmarks.length, timeline: timeline.length, media: mediaMap.size });
  }

  res.writeHead(404);
  res.end('Not found');
  } catch (err) {
    if (err.code === 'ERR_STREAM_PREMATURE_CLOSE') return;
    console.error('Request error:', err);
    if (!res.headersSent) {
      res.writeHead(500);
      res.end('Internal server error');
    }
  }
});

server.listen(PORT, () => {
  console.log(`API server running at http://localhost:${PORT}`);
});
