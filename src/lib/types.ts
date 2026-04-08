export interface BookmarkMediaVariant {
  url?: string;
  contentType?: string;
  bitrate?: number;
}

export interface BookmarkMediaObject {
  type?: string;
  url?: string;
  mediaUrl?: string;
  expandedUrl?: string;
  altText?: string;
  width?: number;
  height?: number;
  variants?: BookmarkMediaVariant[];
  videoVariants?: BookmarkMediaVariant[];
}

export interface BookmarkEngagement {
  likeCount?: number;
  repostCount?: number;
  replyCount?: number;
  quoteCount?: number;
  bookmarkCount?: number;
  viewCount?: number;
}

export interface EmbeddedTweet {
  tweetId: string;
  url: string;
  text: string;
  authorHandle?: string;
  authorName?: string;
  authorProfileImageUrl?: string;
  postedAt?: string | null;
  engagement?: BookmarkEngagement;
  media?: string[];
  mediaObjects?: BookmarkMediaObject[];
  links?: string[];
}

export interface Bookmark {
  id: string;
  tweetId: string;
  url: string;
  text: string;
  authorHandle?: string;
  authorName?: string;
  postedAt?: string | null;
  bookmarkedAt?: string | null;
  syncedAt: string;
  language?: string;
  engagement?: BookmarkEngagement;
  media?: string[];
  mediaObjects?: BookmarkMediaObject[];
  links?: string[];
  tags?: string[];
  _avatarFile?: string | null;
  /** Original tweet when this is a retweet. */
  retweetedTweet?: EmbeddedTweet | null;
  /** Quoted tweet when this is a quote tweet. */
  quotedTweet?: EmbeddedTweet | null;
}

export interface BookmarksResponse {
  total: number;
  offset: number;
  limit: number;
  items: Bookmark[];
}

// ── Filter types ─────────────────────────────────────────────────────────

export type FeedSourceType = 'timeline' | 'bookmarks';
export type VerdictType = 'accept' | 'reject';

export interface FilterConfig {
  rejectCategories: string[];
  acceptCategories: string[];
  source: FeedSourceType;
  /**
   * Maps an action name to one or more hotkeys.
   * Action names are category slugs (e.g. "uncategorized_reject") or "shuffle".
   * Key values are KeyboardEvent.key strings (e.g. "ArrowLeft", "1", "q").
   */
  hotkeys: Record<string, string[]>;
}

export interface FilterNextResponse {
  done: boolean;
  tweet?: Bookmark;
  total: number;
  judged: number;
}

export interface VerdictRecord {
  tweetId: string;
  category: string;
  verdict: VerdictType;
  judgedAt: string;
  tweet: Bookmark | null;
}

export interface FilterStatsResponse {
  stats: Record<string, number>;
  total: number;
  judged: number;
  remaining: number;
}

// ── Categories view types ─────────────────────────────────────────────

export interface FilterCategoryEntry {
  name: string;
  verdict: 'accept' | 'reject' | 'unknown';
  count: number;
}

export interface FilterCategoriesResponse {
  categories: FilterCategoryEntry[];
  total_judged: number;
}

/** A Bookmark enriched with filter verdict metadata. */
export interface FilteredBookmark extends Bookmark {
  _filterVerdict?: 'accept' | 'reject';
  _filterCategory?: string;
  _filterJudgedAt?: string;
}

export interface FilterCategoryFeedResponse {
  total: number;
  offset: number;
  limit: number;
  items: FilteredBookmark[];
}
