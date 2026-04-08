import type {
  BookmarksResponse,
  FilterConfig,
  FilterNextResponse,
  FilterStatsResponse,
  FilterCategoriesResponse,
  FilterCategoryFeedResponse,
} from './types';

const BASE = '/api';

export type FeedSource = 'bookmarks' | 'timeline';

function buildParams(opts: {
  offset?: number;
  limit?: number;
  q?: string;
  author?: string;
}): URLSearchParams {
  const params = new URLSearchParams();
  if (opts.offset) params.set('offset', String(opts.offset));
  if (opts.limit) params.set('limit', String(opts.limit));
  if (opts.q) params.set('q', opts.q);
  if (opts.author) params.set('author', opts.author);
  return params;
}

export async function fetchBookmarks(opts: {
  offset?: number;
  limit?: number;
  q?: string;
  author?: string;
}): Promise<BookmarksResponse> {
  const params = buildParams(opts);
  const res = await fetch(`${BASE}/bookmarks?${params}`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export async function fetchTimeline(opts: {
  offset?: number;
  limit?: number;
  q?: string;
  author?: string;
}): Promise<BookmarksResponse> {
  const params = buildParams(opts);
  const res = await fetch(`${BASE}/timeline?${params}`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export async function fetchFeed(source: FeedSource, opts: {
  offset?: number;
  limit?: number;
  q?: string;
  author?: string;
}): Promise<BookmarksResponse> {
  return source === 'timeline' ? fetchTimeline(opts) : fetchBookmarks(opts);
}

// ── Filter API ───────────────────────────────────────────────────────────

export async function fetchFilterConfig(): Promise<FilterConfig> {
  const res = await fetch(`${BASE}/filter/config`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export async function saveFilterConfig(config: Partial<FilterConfig>): Promise<FilterConfig> {
  const res = await fetch(`${BASE}/filter/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export async function fetchNextTweet(source: FeedSource): Promise<FilterNextResponse> {
  const res = await fetch(`${BASE}/filter/next?source=${source}`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export async function fetchRandomTweet(source: FeedSource, exclude?: string): Promise<FilterNextResponse> {
  const params = new URLSearchParams({ source });
  if (exclude) params.set('exclude', exclude);
  const res = await fetch(`${BASE}/filter/random?${params}`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export async function submitVerdict(opts: {
  tweetId: string;
  category: string;
  verdict: 'accept' | 'reject';
  tweet: object;
}): Promise<void> {
  const res = await fetch(`${BASE}/filter/verdict`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
}

export async function fetchFilterStats(): Promise<FilterStatsResponse> {
  const res = await fetch(`${BASE}/filter/stats`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export async function moveTweetCategory(opts: {
  tweetId: string;
  fromCategory: string;
  toCategory: string;
}): Promise<void> {
  const res = await fetch(`${BASE}/filter/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
}

export async function fetchFilterCategories(): Promise<FilterCategoriesResponse> {
  const res = await fetch(`${BASE}/filter/categories`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

export type CategorySortOrder = 'judgedAt' | 'judgedAt_asc' | 'postedAt' | 'postedAt_asc';

export async function fetchCategoryFeed(
  category: string,
  opts: { offset?: number; limit?: number; q?: string; mediaType?: 'photo' | 'video' | ''; sort?: CategorySortOrder }
): Promise<FilterCategoryFeedResponse> {
  const params = new URLSearchParams();
  if (opts.offset)    params.set('offset',    String(opts.offset));
  if (opts.limit)     params.set('limit',     String(opts.limit));
  if (opts.q)         params.set('q',         opts.q);
  if (opts.mediaType) params.set('mediaType', opts.mediaType);
  if (opts.sort)      params.set('sort',      opts.sort);
  const res = await fetch(`${BASE}/filter/category/${encodeURIComponent(category)}?${params}`);
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

// ── Utility ──────────────────────────────────────────────────────────────

export function avatarUrl(bookmark: { _avatarFile?: string | null }): string {
  if (bookmark._avatarFile) {
    return `${BASE}/${bookmark._avatarFile}`;
  }
  // No local avatar available — return empty string so we show a placeholder.
  // We never fall back to Twitter CDN URLs to avoid rate-limiting / bans.
  return '';
}

export function formatCount(n?: number | null): string {
  if (n == null) return '';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(n);
}

export function relativeTime(dateStr?: string | null): string {
  if (!dateStr) return '';
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return '';
  const now = Date.now();
  const diff = now - date.getTime();
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  // Show date for older tweets
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined });
}
