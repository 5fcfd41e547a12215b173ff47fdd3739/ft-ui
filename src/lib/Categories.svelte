<script lang="ts">
  import type { FilterCategoryEntry, FilteredBookmark } from './types';
  import type { CategorySortOrder } from './api';
  import { fetchFilterCategories, fetchCategoryFeed, moveTweetCategory, avatarUrl, relativeTime } from './api';
  import Tweet from './Tweet.svelte';
  import SearchBar from './SearchBar.svelte';

  const PAGE_SIZE = 40;
  // Media tabs load more per page since many tweets won't have media
  const MEDIA_PAGE_SIZE = 80;

  type FeedTab = 'tweets' | 'photos' | 'videos';
  // ── Props ────────────────────────────────────────────────────────────────
  let {
    // Slug of the category to open on first mount (e.g. from URL on hard refresh).
    initialCategorySlug = '',
    // Called whenever the user navigates into or out of a category so the
    // parent can keep the URL hash in sync.
    onnavigate = (_slug: string | null) => {},
  }: {
    initialCategorySlug?: string;
    onnavigate?: (slug: string | null) => void;
  } = $props();



  // ── Category list (sidebar) ──────────────────────────────────────────
  let categories    = $state<FilterCategoryEntry[]>([]);
  let totalJudged   = $state(0);
  let loadingMeta   = $state(true);
  let metaError     = $state('');

  async function loadMeta() {
    loadingMeta = true;
    metaError = '';
    try {
      const data = await fetchFilterCategories();
      categories  = data.categories;
      totalJudged = data.total_judged;
      // If an initial category slug was provided (e.g. from a hard refresh
      // while on #categories/art_inspo), select it once the list is ready.
      if (initialCategorySlug) {
        const match = data.categories.find(
          (c) => c.name === initialCategorySlug ||
                 c.name.replace(/_/g, ' ') === initialCategorySlug
        );
        if (match) selectCategory(match, /* emitNavigate */ false);
      }
    } catch (e: any) {
      metaError = e.message ?? 'Failed to load categories';
    } finally {
      loadingMeta = false;
    }
  }

  loadMeta();

  // ── Active category + tab ────────────────────────────────────────────
  let activeCat   = $state<FilterCategoryEntry | null>(null);
  let activeTab   = $state<FeedTab>('tweets');
  let query       = $state('');
  let sortOrder   = $state<CategorySortOrder>('judgedAt');

  // ── Per-tab feed state ───────────────────────────────────────────────
  // We keep separate arrays/totals so switching tabs doesn't re-fetch if
  // we already have data, but do reset when category changes.

  interface TabState {
    tweets:      FilteredBookmark[];
    total:       number;
    loading:     boolean;
    initialLoad: boolean;
  }

  function freshTab(): TabState {
    return { tweets: [], total: 0, loading: false, initialLoad: true };
  }

  let tabState = $state<Record<FeedTab, TabState>>({
    tweets: freshTab(),
    photos: freshTab(),
    videos: freshTab(),
  });

  let cur         = $derived(tabState[activeTab]);
  let hasMore     = $derived(cur.tweets.length < cur.total);

  // Sentinels — one per tab, only the active one is in the DOM
  let tweetSentinel: HTMLDivElement = $state(undefined!);
  let photoSentinel: HTMLDivElement = $state(undefined!);
  let videoSentinel: HTMLDivElement = $state(undefined!);

  function sentinelForTab(tab: FeedTab) {
    if (tab === 'tweets') return tweetSentinel;
    if (tab === 'photos') return photoSentinel;
    return videoSentinel;
  }

  function mediaTypeForTab(tab: FeedTab): 'photo' | 'video' | '' {
    if (tab === 'photos') return 'photo';
    if (tab === 'videos') return 'video';
    return '';
  }

  async function loadFeed(tab: FeedTab, reset = false) {
    if (!activeCat) return;
    const ts = tabState[tab];
    if (ts.loading) return;
    ts.loading = true;
    try {
      const pageSize = tab === 'tweets' ? PAGE_SIZE : MEDIA_PAGE_SIZE;
      const offset   = reset ? 0 : ts.tweets.length;
      const res      = await fetchCategoryFeed(activeCat.name, {
        offset,
        limit:     pageSize,
        q:         query || undefined,
        mediaType: mediaTypeForTab(tab),
        sort:      sortOrder,
      });
      ts.tweets      = reset ? res.items : [...ts.tweets, ...res.items];
      ts.total       = res.total;
    } catch (e: any) {
      console.error(`Failed to load category feed [${tab}]:`, e);
    } finally {
      ts.loading     = false;
      ts.initialLoad = false;
    }
  }

  function selectCategory(cat: FilterCategoryEntry, emitNavigate = true) {
    if (activeCat?.name === cat.name) return;
    activeCat  = cat;
    query      = '';
    sortOrder  = 'judgedAt';
    activeTab  = 'tweets';
    tabState   = { tweets: freshTab(), photos: freshTab(), videos: freshTab() };
    loadFeed('tweets', true);
    if (emitNavigate) onnavigate(cat.name);
  }

  function clearCategory() {
    activeCat  = null;
    query      = '';
    sortOrder  = 'judgedAt';
    activeTab  = 'tweets';
    tabState   = { tweets: freshTab(), photos: freshTab(), videos: freshTab() };
    onnavigate(null);
  }

  function handleSortChange(newSort: CategorySortOrder) {
    if (sortOrder === newSort) return;
    sortOrder = newSort;
    // Reset all tabs and reload the active one with the new sort
    tabState  = { tweets: freshTab(), photos: freshTab(), videos: freshTab() };
    loadFeed(activeTab, true);
  }

  function switchTab(tab: FeedTab) {
    if (activeTab === tab) return;
    activeTab = tab;
    // Lazy-load the tab the first time it's selected
    if (tabState[tab].initialLoad) {
      loadFeed(tab, true);
    }
  }

  function handleSearch(q: string) {
    query = q;
    // Reset all tabs and reload the active one
    tabState  = { tweets: freshTab(), photos: freshTab(), videos: freshTab() };
    loadFeed(activeTab, true);
  }

  // ── Infinite scroll — one observer per tab sentinel ──────────────────
  function makeObserver(tab: FeedTab) {
    return new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && activeTab === tab) {
          const ts = tabState[tab];
          if (!ts.loading && ts.tweets.length < ts.total) loadFeed(tab);
        }
      },
      { rootMargin: '600px' }
    );
  }

  $effect(() => {
    const el = tweetSentinel;
    if (!el) return;
    const obs = makeObserver('tweets');
    obs.observe(el);
    return () => obs.disconnect();
  });

  $effect(() => {
    const el = photoSentinel;
    if (!el) return;
    const obs = makeObserver('photos');
    obs.observe(el);
    return () => obs.disconnect();
  });

  $effect(() => {
    const el = videoSentinel;
    if (!el) return;
    const obs = makeObserver('videos');
    obs.observe(el);
    return () => obs.disconnect();
  });

  // ── Move tweet ───────────────────────────────────────────────────────
  let movingId  = $state<string | null>(null);
  let moveError = $state('');

  async function handleMove(tweetId: string, toCategory: string) {
    if (!activeCat || movingId) return;
    movingId  = tweetId;
    moveError = '';
    try {
      await moveTweetCategory({ tweetId, fromCategory: activeCat.name, toCategory });
      // Remove from every tab's local list
      for (const tab of ['tweets', 'photos', 'videos'] as FeedTab[]) {
        const ts = tabState[tab];
        const had = ts.tweets.some((t) => t.tweetId === tweetId);
        if (had) {
          ts.tweets = ts.tweets.filter((t) => t.tweetId !== tweetId);
          ts.total  = Math.max(0, ts.total - 1);
        }
      }
      // Update sidebar counts
      const from = categories.find((c) => c.name === activeCat!.name);
      if (from) from.count = Math.max(0, from.count - 1);
      const to = categories.find((c) => c.name === toCategory);
      if (to) to.count++;
    } catch (e: any) {
      moveError = e.message ?? 'Failed to move tweet';
      setTimeout(() => (moveError = ''), 4000);
    } finally {
      movingId = null;
    }
  }

  // ── Sidebar helpers ──────────────────────────────────────────────────
  let orderedCategories = $derived(
    [...categories].sort((a, b) => {
      const order = { accept: 0, reject: 1, unknown: 2 };
      const od = (order[a.verdict] ?? 2) - (order[b.verdict] ?? 2);
      if (od !== 0) return od;
      return b.count - a.count;
    })
  );

  let acceptCats  = $derived(orderedCategories.filter((c) => c.verdict === 'accept'));
  let rejectCats  = $derived(orderedCategories.filter((c) => c.verdict === 'reject'));
  let unknownCats = $derived(orderedCategories.filter((c) => c.verdict === 'unknown'));

  // ── Media helpers ────────────────────────────────────────────────────
  interface MediaItem {
    url:    string;
    type:   string;  // 'photo' | 'video' | 'animated_gif'
    width?: number;
    height?: number;
    tweet:  FilteredBookmark;
  }

  function isExternalUrl(url: string): boolean {
    try {
      const h = new URL(url).hostname;
      return h.endsWith('twimg.com') || h.endsWith('twitter.com') || h.endsWith('x.com') || h.endsWith('t.co');
    } catch { return false; }
  }

  function bestVideoUrl(m: any): string | null {
    const variants = [...(m.variants ?? []), ...(m.videoVariants ?? [])];
    const mp4s = variants
      .filter((v: any) => v.url && (v.contentType === 'video/mp4' || v.url.includes('.mp4')))
      .sort((a: any, b: any) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
    const pick = mp4s.length > 2 ? mp4s[1] : mp4s[0];
    return pick?.url ?? null;
  }

  /** Extract all photo media items from a tweet (including retweeted source). */
  function extractPhotos(tweet: FilteredBookmark): MediaItem[] {
    const source = tweet.retweetedTweet ?? tweet;
    return (source.mediaObjects ?? [])
      .filter((m) => m.type === 'photo')
      .map((m) => {
        const url = m.url || m.mediaUrl || '';
        if (!url || isExternalUrl(url)) return null;
        return { url, type: 'photo', width: m.width, height: m.height, tweet };
      })
      .filter(Boolean) as MediaItem[];
  }

  /** Extract all video/gif media items from a tweet (including retweeted source). */
  function extractVideos(tweet: FilteredBookmark): MediaItem[] {
    const source = tweet.retweetedTweet ?? tweet;
    return (source.mediaObjects ?? [])
      .filter((m) => m.type === 'video' || m.type === 'animated_gif')
      .map((m) => {
        const url = bestVideoUrl(m);
        if (!url || isExternalUrl(url)) return null;
        return { url, type: m.type ?? 'video', width: m.width, height: m.height, tweet };
      })
      .filter(Boolean) as MediaItem[];
  }

  let photoItems = $derived(
    tabState.photos.tweets.flatMap(extractPhotos)
  );

  let videoItems = $derived(
    tabState.videos.tweets.flatMap(extractVideos)
  );

  // ── Solo (lightbox) ─────────────────────────────────────────────────
  let soloItem = $state<MediaItem | null>(null);

  function openSolo(item: MediaItem) {
    soloItem = item;
  }

  function closeSolo() {
    soloItem = null;
  }

  function handleSoloKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') closeSolo();
  }

  // Navigate between items in the current grid
  let soloList = $derived(
    soloItem
      ? (activeTab === 'photos' ? photoItems : videoItems)
      : []
  );
  let soloIndex = $derived(
    soloItem ? soloList.findIndex((i) => i.url === soloItem!.url) : -1
  );

  function soloPrev() {
    if (soloIndex > 0) soloItem = soloList[soloIndex - 1];
  }
  function soloNext() {
    if (soloIndex < soloList.length - 1) soloItem = soloList[soloIndex + 1];
  }

  function handleSoloNav(e: KeyboardEvent) {
    if (e.key === 'Escape')      closeSolo();
    if (e.key === 'ArrowLeft')   soloPrev();
    if (e.key === 'ArrowRight')  soloNext();
  }

  $effect(() => {
    if (soloItem) {
      document.addEventListener('keydown', handleSoloNav);
      return () => document.removeEventListener('keydown', handleSoloNav);
    }
  });
</script>

<div class="categories-layout">

  <!-- ── Left sidebar ────────────────────────────────────────────────── -->
  <aside class="cat-sidebar">
    <div class="cat-sidebar-inner">

      <button
        class="all-row"
        class:all-row-active={activeCat === null}
        onclick={clearCategory}
      >
        <span class="all-icon">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor">
            <path d="M20.59 12l-7.45-7.45A2 2 0 0011.72 4H4a2 2 0 00-2 2v7.72a2 2 0 00.59 1.42l7.45 7.45a2 2 0 002.84 0l7.72-7.72a2 2 0 000-2.87zM7.5 9a1.5 1.5 0 110-3 1.5 1.5 0 010 3z"/>
          </svg>
        </span>
        <span class="all-label">All verdicts</span>
        <span class="cat-count">{totalJudged.toLocaleString()}</span>
      </button>

      {#if loadingMeta}
        <div class="meta-loading"><div class="mini-spinner"></div></div>

      {:else if metaError}
        <div class="meta-error">{metaError}</div>

      {:else if categories.length === 0}
        <div class="no-cats-hint">
          <p>No verdicts yet.</p>
          <p>Use the <strong>Filter</strong> applet to start judging tweets.</p>
        </div>

      {:else}
        {#if acceptCats.length > 0}
          <div class="section-header">
            <span class="section-dot accept-dot"></span>
            Accept
          </div>
          <ul class="cat-list">
            {#each acceptCats as cat}
              <li>
                <button
                  class="cat-row"
                  class:cat-row-active={activeCat?.name === cat.name}
                  onclick={() => selectCategory(cat)}
                >
                  <span class="verdict-pip accept-pip"></span>
                  <span class="cat-name">{cat.name.replace(/_/g, ' ')}</span>
                  <span class="cat-count">{cat.count.toLocaleString()}</span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}

        {#if rejectCats.length > 0}
          <div class="section-header">
            <span class="section-dot reject-dot"></span>
            Reject
          </div>
          <ul class="cat-list">
            {#each rejectCats as cat}
              <li>
                <button
                  class="cat-row"
                  class:cat-row-active={activeCat?.name === cat.name}
                  onclick={() => selectCategory(cat)}
                >
                  <span class="verdict-pip reject-pip"></span>
                  <span class="cat-name">{cat.name.replace(/_/g, ' ')}</span>
                  <span class="cat-count">{cat.count.toLocaleString()}</span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}

        {#if unknownCats.length > 0}
          <div class="section-header">
            <span class="section-dot unknown-dot"></span>
            Archived
          </div>
          <ul class="cat-list">
            {#each unknownCats as cat}
              <li>
                <button
                  class="cat-row"
                  class:cat-row-active={activeCat?.name === cat.name}
                  onclick={() => selectCategory(cat)}
                >
                  <span class="verdict-pip unknown-pip"></span>
                  <span class="cat-name">{cat.name.replace(/_/g, ' ')}</span>
                  <span class="cat-count">{cat.count.toLocaleString()}</span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      {/if}

    </div>
  </aside>

  <!-- ── Main feed column ──────────────────────────────────────────── -->
  <div class="cat-feed-col">

    {#if activeCat === null}
      <!-- ── Splash (no category selected) ─────────────────────────── -->
      <div class="splash">
        <div class="splash-icon">
          <svg viewBox="0 0 24 24" width="40" height="40" fill="currentColor">
            <path d="M20.59 12l-7.45-7.45A2 2 0 0011.72 4H4a2 2 0 00-2 2v7.72a2 2 0 00.59 1.42l7.45 7.45a2 2 0 002.84 0l7.72-7.72a2 2 0 000-2.87zM4 6h7.72l7.45 7.45-7.72 7.72L4 13.72V6zm3.5 1a1.5 1.5 0 100 3 1.5 1.5 0 000-3z"/>
          </svg>
        </div>

        {#if totalJudged === 0}
          <h2>No verdicts yet</h2>
          <p>Use the <strong>Filter</strong> applet to start judging tweets.<br>Each accepted or rejected tweet will appear here, grouped by category.</p>
        {:else}
          <h2>{totalJudged.toLocaleString()} judged tweets</h2>
          <p>Select a category on the left to browse its tweets.</p>
          <div class="splash-grid">
            {#each orderedCategories.filter((c) => c.count > 0) as cat}
              <button
                class="splash-card"
                class:splash-card-accept={cat.verdict === 'accept'}
                class:splash-card-reject={cat.verdict === 'reject'}
                onclick={() => selectCategory(cat)}
              >
                <span class="splash-card-name">{cat.name.replace(/_/g, ' ')}</span>
                <span class="splash-card-count">{cat.count}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>

    {:else}
      <!-- ── Category header ────────────────────────────────────────── -->
      <header class="cat-header">
        <div class="cat-header-title">
          <button class="back-btn" onclick={clearCategory} title="Back to all categories">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">
              <path d="M7.414 13l5.043 5.04-1.414 1.42L3.586 12l7.457-7.46 1.414 1.42L7.414 11H21v2H7.414z"/>
            </svg>
          </button>
          <span class="cat-header-name">{activeCat.name.replace(/_/g, ' ')}</span>
          <span
            class="verdict-chip"
            class:verdict-chip-accept={activeCat.verdict === 'accept'}
            class:verdict-chip-reject={activeCat.verdict === 'reject'}
          >
            {activeCat.verdict === 'accept' ? '✓ accept' : activeCat.verdict === 'reject' ? '✕ reject' : 'archived'}
          </span>
        </div>

        <!-- ── Tab bar ──────────────────────────────────────────────── -->
        <nav class="feed-tabs" aria-label="Content type">
          <button
            class="feed-tab"
            class:feed-tab-active={activeTab === 'tweets'}
            onclick={() => switchTab('tweets')}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.748l7.73-8.835L2.018 2.25H8.08l4.253 5.622 5.911-5.622zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77z"/>
            </svg>
            Tweets
            {#if !tabState.tweets.initialLoad}
              <span class="tab-count">{tabState.tweets.total.toLocaleString()}</span>
            {/if}
          </button>

          <button
            class="feed-tab"
            class:feed-tab-active={activeTab === 'photos'}
            onclick={() => switchTab('photos')}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
              <path d="M3 5.5C3 4.119 4.119 3 5.5 3h13C19.881 3 21 4.119 21 5.5v13c0 1.381-1.119 2.5-2.5 2.5h-13C4.119 21 3 19.881 3 18.5v-13zM5.5 5c-.276 0-.5.224-.5.5v9.086l3-3 3 3 1-1 3 3H18.5c.276 0 .5-.224.5-.5v-13c0-.276-.224-.5-.5-.5h-13zM19 16.914l-3-3-1 1-3-3-4 4V18.5c0 .276.224.5.5.5h13c.276 0 .5-.224.5-.5v-1.586zM9.75 10.5a1.75 1.75 0 100-3.5 1.75 1.75 0 000 3.5z"/>
            </svg>
            Photos
            {#if !tabState.photos.initialLoad}
              <span class="tab-count">{tabState.photos.total.toLocaleString()}</span>
            {/if}
          </button>

          <button
            class="feed-tab"
            class:feed-tab-active={activeTab === 'videos'}
            onclick={() => switchTab('videos')}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
              <path d="M3 5.5C3 4.119 4.119 3 5.5 3h13C19.881 3 21 4.119 21 5.5v13c0 1.381-1.119 2.5-2.5 2.5h-13C4.119 21 3 19.881 3 18.5v-13zM5.5 5c-.276 0-.5.224-.5.5v13c0 .276.224.5.5.5h13c.276 0 .5-.224.5-.5v-13c0-.276-.224-.5-.5-.5h-13zm4.75 3.348L15.28 12l-5.03 3.652V8.348z"/>
            </svg>
            Videos
            {#if !tabState.videos.initialLoad}
              <span class="tab-count">{tabState.videos.total.toLocaleString()}</span>
            {/if}
          </button>
        </nav>

        <!-- Search bar + sort -->  
        <div class="cat-header-controls">
          <SearchBar
            bind:value={query}
            placeholder="Search in {activeCat.name.replace(/_/g, ' ')}…"
            onsearch={handleSearch}
          />
          <div class="sort-picker">
            <span class="sort-label">Sort</span>
            <div class="sort-options">
              <button
                class="sort-btn"
                class:sort-btn-active={sortOrder === 'judgedAt'}
                onclick={() => handleSortChange('judgedAt')}
                title="Newest judged first"
              >Recent</button>
              <button
                class="sort-btn"
                class:sort-btn-active={sortOrder === 'judgedAt_asc'}
                onclick={() => handleSortChange('judgedAt_asc')}
                title="Oldest judged first"
              >Oldest</button>
              <button
                class="sort-btn"
                class:sort-btn-active={sortOrder === 'postedAt'}
                onclick={() => handleSortChange('postedAt')}
                title="Newest tweet first"
              >New tweet</button>
              <button
                class="sort-btn"
                class:sort-btn-active={sortOrder === 'postedAt_asc'}
                onclick={() => handleSortChange('postedAt_asc')}
                title="Oldest tweet first"
              >Old tweet</button>
            </div>
          </div>
        </div>
      </header>

      <!-- ── Tab content ───────────────────────────────────────────── -->

      {#if activeTab === 'tweets'}
        <!-- ── Tweets tab ─────────────────────────────────────────── -->
        <main class="cat-feed">
          {#if cur.initialLoad}
            <div class="loading-state"><div class="spinner"></div></div>

          {:else if cur.tweets.length === 0}
            <div class="empty-state">
              {#if query}
                <p>No tweets matching <strong>"{query}"</strong> in {activeCat.name.replace(/_/g, ' ')}.</p>
              {:else}
                <p>No tweets in this category yet.</p>
              {/if}
            </div>

          {:else}
            <div class="feed-count">
              {cur.total.toLocaleString()} tweet{cur.total === 1 ? '' : 's'}
            </div>
            {#each cur.tweets as tweet (tweet.tweetId)}
              <Tweet
                bookmark={tweet}
                categories={categories}
                currentCategory={activeCat?.name ?? ''}
                onmove={handleMove}
              />
            {/each}
            <div bind:this={tweetSentinel} class="sentinel">
              {#if cur.loading}<div class="spinner"></div>{/if}
            </div>
          {/if}
        </main>

      {:else if activeTab === 'photos'}
        <!-- ── Photos tab ─────────────────────────────────────────── -->
        <main class="cat-feed cat-feed-media">
          {#if tabState.photos.initialLoad}
            <div class="loading-state"><div class="spinner"></div></div>

          {:else if photoItems.length === 0}
            <div class="empty-state">
              {#if query}
                <p>No photos matching <strong>"{query}"</strong>.</p>
              {:else}
                <p>No photos in this category.</p>
              {/if}
            </div>

          {:else}
            <div class="media-count">
              {photoItems.length.toLocaleString()} photo{photoItems.length === 1 ? '' : 's'}
              {#if tabState.photos.tweets.length < tabState.photos.total}
                <span class="media-count-note">(loading more…)</span>
              {/if}
            </div>

            <div class="photo-grid">
              {#each photoItems as item (item.url)}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                  class="photo-cell"
                  onclick={() => openSolo(item)}
                  title="@{item.tweet.authorHandle} · {relativeTime(item.tweet.postedAt)}"
                >
                  <img src={item.url} alt="" loading="lazy" class="photo-img" />
                  <div class="photo-overlay">
                    <span class="photo-author">@{item.tweet.authorHandle}</span>
                  </div>
                </div>
              {/each}
            </div>

            <div bind:this={photoSentinel} class="sentinel">
              {#if tabState.photos.loading}<div class="spinner"></div>{/if}
            </div>
          {/if}
        </main>

      {:else if activeTab === 'videos'}
        <!-- ── Videos tab ─────────────────────────────────────────── -->
        <main class="cat-feed cat-feed-media">
          {#if tabState.videos.initialLoad}
            <div class="loading-state"><div class="spinner"></div></div>

          {:else if videoItems.length === 0}
            <div class="empty-state">
              {#if query}
                <p>No videos matching <strong>"{query}"</strong>.</p>
              {:else}
                <p>No videos in this category.</p>
              {/if}
            </div>

          {:else}
            <div class="media-count">
              {videoItems.length.toLocaleString()} video{videoItems.length === 1 ? '' : 's'}
              {#if tabState.videos.tweets.length < tabState.videos.total}
                <span class="media-count-note">(loading more…)</span>
              {/if}
            </div>

            <div class="video-grid">
              {#each videoItems as item (item.url)}
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                  class="video-cell"
                  onclick={() => openSolo(item)}
                  title="@{item.tweet.authorHandle} · {relativeTime(item.tweet.postedAt)}"
                >
                  <!-- svelte-ignore a11y_media_has_caption -->
                  <video
                    src={item.url}
                    class="video-thumb"
                    muted
                    preload="metadata"
                    loop
                    onmouseenter={(e) => (e.currentTarget as HTMLVideoElement).play()}
                    onmouseleave={(e) => { const v = e.currentTarget as HTMLVideoElement; v.pause(); v.currentTime = 0; }}
                  ></video>
                  <div class="video-overlay">
                    <div class="video-play-btn" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
                        <path d="M8 5.14v14l11-7-11-7z"/>
                      </svg>
                    </div>
                    <span class="video-author">@{item.tweet.authorHandle}</span>
                  </div>
                  {#if item.type === 'animated_gif'}
                    <span class="gif-badge">GIF</span>
                  {/if}
                </div>
              {/each}
            </div>

            <div bind:this={videoSentinel} class="sentinel">
              {#if tabState.videos.loading}<div class="spinner"></div>{/if}
            </div>
          {/if}
        </main>
      {/if}

    {/if}
  </div>

  {#if moveError}
    <div class="move-error-toast">{moveError}</div>
  {/if}

  <!-- ── Solo / lightbox ──────────────────────────────────────────── -->
  {#if soloItem}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="solo-backdrop" onclick={closeSolo}>
      <div class="solo-inner" onclick={(e) => e.stopPropagation()}>

        <!-- Close button -->
        <button class="solo-close" onclick={closeSolo} aria-label="Close">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
            <path d="M10.59 12L4.54 5.96l1.42-1.42L12 10.59l6.04-6.05 1.42 1.42L13.41 12l6.05 6.04-1.42 1.42L12 13.41l-6.04 6.05-1.42-1.42L10.59 12z"/>
          </svg>
        </button>

        <!-- Prev / Next arrows -->
        {#if soloIndex > 0}
          <button class="solo-arrow solo-arrow-left" onclick={soloPrev} aria-label="Previous">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
              <path d="M7.414 13l5.043 5.04-1.414 1.42L3.586 12l7.457-7.46 1.414 1.42L7.414 11H21v2H7.414z"/>
            </svg>
          </button>
        {/if}
        {#if soloIndex < soloList.length - 1}
          <button class="solo-arrow solo-arrow-right" onclick={soloNext} aria-label="Next">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
              <path d="M16.586 13H3v-2h13.586l-5.043-5.04 1.414-1.42L20.414 12l-7.457 7.46-1.414-1.42L16.586 13z"/>
            </svg>
          </button>
        {/if}

        <!-- Media pane -->
        <div class="solo-media-pane">
          {#if soloItem.type === 'photo'}
            <img src={soloItem.url} alt="" class="solo-img" />
          {:else}
            <!-- svelte-ignore a11y_media_has_caption -->
            <video
              src={soloItem.url}
              class="solo-video"
              controls
              autoplay={soloItem.type === 'animated_gif'}
              loop={soloItem.type === 'animated_gif'}
              muted={soloItem.type === 'animated_gif'}
              playsinline
            ></video>
          {/if}
        </div>

        <!-- Tweet detail pane -->
        <div class="solo-tweet-pane">
          <Tweet
            bookmark={soloItem.tweet}
            categories={categories}
            currentCategory={activeCat?.name ?? ''}
            onmove={handleMove}
          />
          <a
            class="solo-open-link"
            href={soloItem.tweet.url || `https://x.com/${soloItem.tweet.authorHandle}/status/${soloItem.tweet.tweetId}`}
            target="_blank"
            rel="noopener"
            onclick={(e) => e.stopPropagation()}
          >
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
              <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.748l7.73-8.835L2.018 2.25H8.08l4.253 5.622 5.911-5.622zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77z"/>
            </svg>
            Open on X
          </a>
        </div>

      </div>
    </div>
  {/if}
</div>

<style>
  /* ── Layout ──────────────────────────────────────────────────────── */
  .categories-layout {
    display: flex;
    height: 100vh;
    overflow: hidden;
  }

  /* ── Left sidebar ────────────────────────────────────────────────── */
  .cat-sidebar {
    width: 210px;
    flex-shrink: 0;
    border-right: 1px solid #2f3336;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: #2f3336 transparent;
    background: #000;
  }
  @media (max-width: 860px) { .cat-sidebar { width: 170px; } }
  @media (max-width: 600px) { .cat-sidebar { display: none; } }

  .cat-sidebar-inner { padding: 8px 0 48px; }

  .all-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    background: none;
    border: none;
    padding: 10px 16px;
    cursor: pointer;
    color: #71767b;
    font-size: 14px;
    font-weight: 500;
    transition: background-color 0.12s;
    text-align: left;
  }
  .all-row:hover        { background: rgba(231,233,234,0.05); }
  .all-row-active       { color: #e7e9ea; font-weight: 700; background: rgba(231,233,234,0.05); }
  .all-icon             { flex-shrink: 0; display: flex; align-items: center; }
  .all-label            { flex: 1; }

  .section-header {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 14px 16px 4px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.07em;
    color: #536471;
  }
  .section-dot  { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
  .accept-dot   { background: #00ba7c; }
  .reject-dot   { background: #f91880; }
  .unknown-dot  { background: #536471; }

  .cat-list { list-style: none; display: flex; flex-direction: column; }

  .cat-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    background: none;
    border: none;
    padding: 7px 16px;
    cursor: pointer;
    color: #71767b;
    font-size: 13px;
    transition: background-color 0.12s, color 0.12s;
    text-align: left;
  }
  .cat-row:hover        { background: rgba(231,233,234,0.05); color: #e7e9ea; }
  .cat-row-active       { color: #e7e9ea; font-weight: 700; background: rgba(29,155,240,0.07); }

  .verdict-pip  { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; }
  .accept-pip   { background: #00ba7c; }
  .reject-pip   { background: #f91880; }
  .unknown-pip  { background: #536471; }

  .cat-name {
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cat-count { font-size: 11px; color: #536471; font-variant-numeric: tabular-nums; flex-shrink: 0; }
  .cat-row-active .cat-count { color: #71767b; }
  .all-row-active .cat-count { color: #71767b; }

  .meta-loading { display: flex; justify-content: center; padding: 24px; }
  .mini-spinner {
    width: 18px; height: 18px;
    border: 2px solid #2f3336; border-top-color: #1d9bf0;
    border-radius: 50%; animation: spin 0.8s linear infinite;
  }
  .meta-error   { padding: 12px 16px; font-size: 12px; color: #f91880; }
  .no-cats-hint { padding: 16px; font-size: 12px; color: #536471; line-height: 1.6; }
  .no-cats-hint strong { color: #71767b; }

  /* ── Feed column ─────────────────────────────────────────────────── */
  .cat-feed-col {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-width: 0;
    border-right: 1px solid #2f3336;
    max-width: 600px;
    overflow: hidden;
  }

  /* ── Splash ──────────────────────────────────────────────────────── */
  .splash {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 40px 32px;
    gap: 12px;
    color: #71767b;
    text-align: center;
    overflow-y: auto;
  }
  .splash-icon { color: #2f3336; margin-bottom: 4px; }
  .splash h2   { font-size: 22px; font-weight: 700; color: #e7e9ea; }
  .splash p    { font-size: 14px; line-height: 1.6; color: #71767b; max-width: 340px; }
  .splash p strong { color: #e7e9ea; }

  .splash-grid {
    display: flex; flex-wrap: wrap; gap: 8px;
    justify-content: center; margin-top: 20px; max-width: 480px;
  }
  .splash-card {
    display: flex; align-items: center; gap: 8px;
    background: #0f0f0f; border: 1px solid #2f3336; border-radius: 10px;
    padding: 8px 14px; cursor: pointer;
    transition: border-color 0.15s, background-color 0.15s; text-align: left;
  }
  .splash-card:hover        { background: #161616; border-color: #536471; }
  .splash-card-accept       { border-left: 3px solid #00ba7c; }
  .splash-card-reject       { border-left: 3px solid #f91880; }
  .splash-card-name         { font-size: 13px; color: #e7e9ea; font-weight: 500; }
  .splash-card-count        { font-size: 12px; color: #536471; font-weight: 700; font-variant-numeric: tabular-nums; }

  /* ── Category header ─────────────────────────────────────────────── */
  .cat-header {
    position: sticky;
    top: 0;
    background: rgba(0,0,0,0.80);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    z-index: 10;
    border-bottom: 1px solid #2f3336;
    padding: 10px 16px 0;
    display: flex;
    flex-direction: column;
    gap: 0;
    flex-shrink: 0;
  }
  .cat-header-title {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-bottom: 8px;
  }
  .back-btn {
    background: none; border: none; color: #71767b; cursor: pointer;
    padding: 4px; border-radius: 50%; display: flex; align-items: center;
    justify-content: center; transition: background-color 0.12s, color 0.12s; flex-shrink: 0;
  }
  .back-btn:hover   { background: rgba(231,233,234,0.08); color: #e7e9ea; }
  .cat-header-name  { font-size: 18px; font-weight: 700; color: #e7e9ea; }
  .verdict-chip {
    font-size: 11px; font-weight: 700; text-transform: uppercase;
    letter-spacing: 0.05em; padding: 2px 8px; border-radius: 4px; border: 1px solid; flex-shrink: 0;
  }
  .verdict-chip-accept { color: #00ba7c; border-color: rgba(0,186,124,0.4); background: rgba(0,186,124,0.08); }
  .verdict-chip-reject { color: #f91880; border-color: rgba(249,24,128,0.4); background: rgba(249,24,128,0.08); }

  /* ── Tab bar ─────────────────────────────────────────────────────── */
  .feed-tabs {
    display: flex;
    border-bottom: 1px solid #2f3336;
    margin: 0 -16px;
  }
  .feed-tab {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 12px 8px;
    background: none;
    border: none;
    cursor: pointer;
    font-size: 14px;
    font-weight: 500;
    color: #71767b;
    position: relative;
    transition: background-color 0.12s, color 0.12s;
    white-space: nowrap;
  }
  .feed-tab:hover {
    background: rgba(231,233,234,0.04);
    color: #e7e9ea;
  }
  .feed-tab-active {
    color: #e7e9ea;
    font-weight: 700;
  }
  .feed-tab-active::after {
    content: '';
    position: absolute;
    bottom: 0;
    left: 50%;
    transform: translateX(-50%);
    width: 48px;
    height: 4px;
    background: #1d9bf0;
    border-radius: 2px 2px 0 0;
  }
  .tab-count {
    font-size: 11px;
    font-weight: 500;
    color: #536471;
    background: rgba(255,255,255,0.06);
    border-radius: 999px;
    padding: 1px 6px;
    font-variant-numeric: tabular-nums;
  }
  .feed-tab-active .tab-count { color: #71767b; }

  /* Search bar + sort row */
  .cat-header-controls {
    padding: 8px 0 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .sort-picker {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .sort-label {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #536471;
    flex-shrink: 0;
  }
  .sort-options {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }
  .sort-btn {
    background: none;
    border: 1px solid #2f3336;
    border-radius: 999px;
    color: #71767b;
    font-size: 12px;
    font-weight: 500;
    padding: 3px 10px;
    cursor: pointer;
    transition: border-color 0.12s, color 0.12s, background-color 0.12s;
    white-space: nowrap;
  }
  .sort-btn:hover {
    border-color: #536471;
    color: #e7e9ea;
  }
  .sort-btn-active {
    border-color: #1d9bf0;
    color: #1d9bf0;
    background: rgba(29, 155, 240, 0.08);
  }
  .sort-btn-active:hover {
    border-color: #1d9bf0;
    color: #1d9bf0;
  }

  /* ── Feed (tweet list) ───────────────────────────────────────────── */
  .cat-feed {
    flex: 1;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: #2f3336 transparent;
  }
  .feed-count {
    padding: 8px 16px;
    font-size: 13px;
    color: #71767b;
    border-bottom: 1px solid #2f3336;
  }

  /* ── Media tab shared ────────────────────────────────────────────── */
  .cat-feed-media {
    background: #000;
  }
  .media-count {
    padding: 8px 16px;
    font-size: 13px;
    color: #71767b;
    border-bottom: 1px solid #2f3336;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .media-count-note {
    font-size: 11px;
    color: #536471;
    font-style: italic;
  }

  /* ── Photo grid ──────────────────────────────────────────────────── */
  .photo-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 2px;
    padding: 2px;
  }

  .photo-cell {
    position: relative;
    aspect-ratio: 1;
    overflow: hidden;
    cursor: pointer;
    background: #111;
  }
  .photo-cell:hover .photo-overlay {
    opacity: 1;
  }

  .photo-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    transition: transform 0.2s ease;
  }
  .photo-cell:hover .photo-img {
    transform: scale(1.03);
  }

  .photo-overlay {
    position: absolute;
    inset: 0;
    background: linear-gradient(to top, rgba(0,0,0,0.7) 0%, transparent 50%);
    display: flex;
    align-items: flex-end;
    padding: 8px;
    opacity: 0;
    transition: opacity 0.18s;
  }
  .photo-author {
    font-size: 12px;
    font-weight: 600;
    color: #fff;
    text-shadow: 0 1px 3px rgba(0,0,0,0.8);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }

  /* ── Video grid ──────────────────────────────────────────────────── */
  .video-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 2px;
    padding: 2px;
  }

  .video-cell {
    position: relative;
    aspect-ratio: 16 / 9;
    overflow: hidden;
    cursor: pointer;
    background: #111;
  }

  .video-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    transition: transform 0.2s ease;
  }
  .video-cell:hover .video-thumb {
    transform: scale(1.03);
  }

  .video-overlay {
    position: absolute;
    inset: 0;
    background: linear-gradient(to top, rgba(0,0,0,0.65) 0%, transparent 55%);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    transition: background 0.18s;
  }
  .video-cell:hover .video-overlay {
    background: linear-gradient(to top, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.15) 55%);
  }

  .video-play-btn {
    width: 44px;
    height: 44px;
    border-radius: 50%;
    background: rgba(0,0,0,0.55);
    border: 2px solid rgba(255,255,255,0.85);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    transition: transform 0.15s, background-color 0.15s;
    flex-shrink: 0;
  }
  .video-cell:hover .video-play-btn {
    transform: scale(1.1);
    background: rgba(29,155,240,0.75);
    border-color: #fff;
  }

  .video-author {
    position: absolute;
    bottom: 8px;
    left: 8px;
    right: 8px;
    font-size: 12px;
    font-weight: 600;
    color: #fff;
    text-shadow: 0 1px 3px rgba(0,0,0,0.8);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .gif-badge {
    position: absolute;
    top: 8px;
    right: 8px;
    font-size: 10px;
    font-weight: 800;
    letter-spacing: 0.05em;
    color: #fff;
    background: rgba(0,0,0,0.6);
    border: 1px solid rgba(255,255,255,0.4);
    border-radius: 4px;
    padding: 2px 5px;
    backdrop-filter: blur(4px);
  }

  /* ── Shared states ───────────────────────────────────────────────── */
  .loading-state,
  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 48px 16px;
    color: #71767b;
    gap: 8px;
    text-align: center;
  }

  .sentinel {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    min-height: 60px;
  }
  .spinner {
    width: 28px; height: 28px;
    border: 3px solid #2f3336; border-top-color: #1d9bf0;
    border-radius: 50%; animation: spin 0.8s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }

  /* ── Move error toast ────────────────────────────────────────────── */
  .move-error-toast {
    position: fixed;
    bottom: 24px;
    left: 50%;
    transform: translateX(-50%);
    background: #f91880;
    color: #fff;
    font-size: 13px;
    font-weight: 600;
    padding: 10px 20px;
    border-radius: 999px;
    box-shadow: 0 4px 16px rgba(0,0,0,0.5);
    z-index: 9999;
    pointer-events: none;
    animation: toast-in 0.2s ease;
  }
  @keyframes toast-in {
    from { opacity: 0; transform: translateX(-50%) translateY(8px); }
    to   { opacity: 1; transform: translateX(-50%) translateY(0);   }
  }

  /* ── Solo / lightbox ───────────────────────────────────────────── */
  .solo-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1000;
    background: rgba(0, 0, 0, 0.88);
    display: flex;
    align-items: center;
    justify-content: center;
    animation: solo-fade-in 0.15s ease;
  }
  @keyframes solo-fade-in {
    from { opacity: 0; }
    to   { opacity: 1; }
  }

  .solo-inner {
    position: relative;
    display: flex;
    align-items: stretch;
    width: min(1100px, 96vw);
    max-height: 92vh;
    background: #0d0d0d;
    border: 1px solid #2f3336;
    border-radius: 16px;
    overflow: hidden;
    animation: solo-scale-in 0.15s ease;
    box-shadow: 0 24px 80px rgba(0,0,0,0.8);
  }
  @keyframes solo-scale-in {
    from { transform: scale(0.97); opacity: 0; }
    to   { transform: scale(1);    opacity: 1; }
  }

  /* Close button — top-right corner of the inner panel */
  .solo-close {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 10;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: rgba(0,0,0,0.6);
    border: 1px solid rgba(255,255,255,0.15);
    color: #e7e9ea;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background-color 0.12s;
    backdrop-filter: blur(4px);
  }
  .solo-close:hover { background: rgba(255,255,255,0.12); }

  /* Prev / next arrows */
  .solo-arrow {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    z-index: 10;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: rgba(0,0,0,0.55);
    border: 1px solid rgba(255,255,255,0.15);
    color: #e7e9ea;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background-color 0.12s;
    backdrop-filter: blur(4px);
  }
  .solo-arrow:hover  { background: rgba(255,255,255,0.12); }
  .solo-arrow-left   { left: 12px; }
  .solo-arrow-right  { right: 12px; }

  /* Media pane — left, fills available space */
  .solo-media-pane {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #000;
    overflow: hidden;
  }
  .solo-img {
    max-width: 100%;
    max-height: 92vh;
    object-fit: contain;
    display: block;
  }
  .solo-video {
    max-width: 100%;
    max-height: 92vh;
    display: block;
    background: #000;
  }

  /* Tweet detail pane — right, fixed width, scrollable */
  .solo-tweet-pane {
    width: 340px;
    flex-shrink: 0;
    border-left: 1px solid #2f3336;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-color: #2f3336 transparent;
    display: flex;
    flex-direction: column;
  }

  /* Collapse the tweet pane on narrow viewports */
  @media (max-width: 700px) {
    .solo-inner       { flex-direction: column; max-height: 96vh; }
    .solo-tweet-pane  { width: 100%; border-left: none; border-top: 1px solid #2f3336; max-height: 45vh; }
    .solo-img,
    .solo-video       { max-height: 50vh; }
  }

  /* "Open on X" link at the bottom of the tweet pane */
  .solo-open-link {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 16px 16px;
    padding: 8px 12px;
    border: 1px solid #2f3336;
    border-radius: 999px;
    color: #71767b;
    font-size: 13px;
    text-decoration: none;
    transition: color 0.12s, border-color 0.12s;
    align-self: flex-start;
  }
  .solo-open-link:hover { color: #1d9bf0; border-color: #1d9bf0; }
</style>
