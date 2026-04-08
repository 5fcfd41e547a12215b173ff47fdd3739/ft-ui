<script lang="ts">
  import type { Bookmark } from './lib/types';
  import type { FeedSource } from './lib/api';
  import { fetchFeed } from './lib/api';
  import Tweet from './lib/Tweet.svelte';
  import SearchBar from './lib/SearchBar.svelte';
  import Sidebar from './lib/Sidebar.svelte';
  import Filter from './lib/Filter.svelte';
  import Categories from './lib/Categories.svelte';
  import type { AppView } from './lib/Sidebar.svelte';

  const PAGE_SIZE = 40;

  // ── Navigation (hash-based routing) ─────────────────────────────────
  const VALID_VIEWS: AppView[] = ['home', 'categories', 'filter'];

  interface ParsedRoute {
    view: AppView;
    categorySlug: string;  // meaningful when view === 'categories'
    tab: FeedSource;       // meaningful when view === 'home'
    query: string;         // meaningful when view === 'home'
  }

  function parseHash(hash: string): ParsedRoute {
    const withoutHash = hash.replace(/^#\/?/, '');
    const [pathPart, searchPart] = withoutHash.split('?');
    const segments = pathPart.split('/');
    const viewSlug = segments[0] as AppView;
    const view: AppView = VALID_VIEWS.includes(viewSlug) ? viewSlug : 'home';
    const categorySlug = view === 'categories'
      ? (segments[1] ? decodeURIComponent(segments[1]) : '')
      : '';
    const params = new URLSearchParams(searchPart ?? '');
    const tabParam = params.get('tab');
    const tab: FeedSource = tabParam === 'bookmarks' ? 'bookmarks' : 'home';
    const q = params.get('q') ?? '';
    return { view, categorySlug, tab, query: q };
  }

  function buildHash(view: AppView, opts?: { categorySlug?: string; tab?: FeedSource; query?: string }): string {
    if (view === 'categories' && opts?.categorySlug) {
      return `#categories/${encodeURIComponent(opts.categorySlug)}`;
    }
    if (view === 'home') {
      const params = new URLSearchParams();
      if (opts?.tab === 'bookmarks') params.set('tab', 'bookmarks');
      if (opts?.query) params.set('q', opts.query);
      const qs = params.toString();
      return qs ? `#home?${qs}` : '#home';
    }
    return `#${view}`;
  }

  // ── Initial state from URL ───────────────────────────────────────────
  const _initial = parseHash(window.location.hash);

  let activeView     = $state<AppView>(_initial.view);
  let initialCatSlug = _initial.categorySlug; // passed to Categories on first mount

  // Keep the URL hash in sync. Categories URL is driven by handleCategoryNavigate()
  // so it can include the slug; we skip writing it here to avoid a slug-less overwrite.
  $effect(() => {
    if (activeView === 'home') {
      const target = buildHash('home', { tab: activeTab, query });
      if (window.location.hash !== target) window.history.pushState(null, '', target);
    } else if (activeView !== 'categories') {
      const target = buildHash(activeView);
      if (window.location.hash !== target) window.history.pushState(null, '', target);
    }
  });

  // Handle browser back / forward.
  $effect(() => {
    function onPopState() {
      const parsed = parseHash(window.location.hash);
      activeView = parsed.view;
      if (parsed.view === 'home') {
        if (parsed.tab !== activeTab) switchTab(parsed.tab);
        query = parsed.query;
      }
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  });

  // ── Feed (Home view) ────────────────────────────────────────────────
  let activeTab: FeedSource = $state(_initial.tab);
  let bookmarks: Bookmark[] = $state([]);
  let total = $state(0);
  let loading = $state(false);
  let initialLoad = $state(true);
  let query = $state(_initial.query);
  let hasMore = $derived(bookmarks.length < total);

  let sentinel: HTMLDivElement = $state(undefined!);

  function feedSource(): FeedSource {
    return activeTab === 'home' ? 'timeline' : 'bookmarks';
  }

  async function load(reset = false) {
    if (loading) return;
    loading = true;

    try {
      const offset = reset ? 0 : bookmarks.length;
      const res = await fetchFeed(feedSource(), { offset, limit: PAGE_SIZE, q: query || undefined });
      if (reset) {
        bookmarks = res.items;
      } else {
        bookmarks = [...bookmarks, ...res.items];
      }
      total = res.total;
    } catch (e) {
      console.error('Failed to load feed:', e);
    } finally {
      loading = false;
      initialLoad = false;
    }
  }

  function handleSearch(q: string) {
    query = q;
    load(true);
  }

  function switchTab(tab: FeedSource) {
    if (tab === activeTab) return;
    activeTab = tab;
    bookmarks = [];
    total = 0;
    query = '';
    initialLoad = true;
    load(true);
  }

  // Called by Categories whenever the user navigates into/out of a category
  // so the URL stays in sync even though category state lives inside Categories.svelte.
  function handleCategoryNavigate(catSlug: string | null) {
    const target = catSlug
      ? buildHash('categories', { categorySlug: catSlug })
      : '#categories';
    if (window.location.hash !== target) {
      window.history.pushState(null, '', target);
    }
  }

  // Infinite scroll with IntersectionObserver
  $effect(() => {
    if (!sentinel) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !loading) {
          load();
        }
      },
      { rootMargin: '400px' }
    );
    obs.observe(sentinel);
    return () => obs.disconnect();
  });

  // Initial load
  load(true);
</script>

<div class="layout">
  <Sidebar bind:activeView />

  <div class="main-area">
    {#if activeView === 'home'}
      <!-- ── Home / Feed view ─────────────────────────────────────── -->
      <div class="app">
        <header class="header">
          <nav class="tabs">
            <button
              class="tab"
              class:tab-active={activeTab === 'home'}
              onclick={() => switchTab('home')}
            >
              <span class="tab-label">Home</span>
            </button>
            <button
              class="tab"
              class:tab-active={activeTab === 'bookmarks'}
              onclick={() => switchTab('bookmarks')}
            >
              <span class="tab-label">Bookmarks</span>
            </button>
          </nav>
          <div class="search-wrapper">
            <SearchBar
              bind:value={query}
              placeholder={activeTab === 'home' ? 'Search timeline' : 'Search bookmarks'}
              onsearch={handleSearch}
            />
          </div>
        </header>

        <main class="feed">
          {#if initialLoad}
            <div class="loading-state">
              <div class="spinner"></div>
            </div>
          {:else if bookmarks.length === 0}
            <div class="empty-state">
              {#if activeTab === 'home'}
                <p>No timeline tweets found{query ? ` for "${query}"` : ''}.</p>
                <p class="empty-hint">Run <code>ft pull</code> to fetch your Home Timeline.</p>
              {:else}
                <p>No bookmarks found{query ? ` for "${query}"` : ''}.</p>
                <p class="empty-hint">Run <code>ft sync</code> to fetch your bookmarks.</p>
              {/if}
            </div>
          {:else}
            <div class="feed-count">
              <span>{total.toLocaleString()} {activeTab === 'home' ? 'tweets' : 'bookmarks'}</span>
            </div>
            {#each bookmarks as bookmark (bookmark.id)}
              <Tweet {bookmark} />
            {/each}

            <div bind:this={sentinel} class="sentinel">
              {#if loading}
                <div class="spinner"></div>
              {/if}
            </div>
          {/if}
        </main>
      </div>

    {:else if activeView === 'categories'}
      <!-- ── Categories view ──────────────────────────────────────── -->
      <Categories initialCategorySlug={initialCatSlug} onnavigate={handleCategoryNavigate} />

    {:else if activeView === 'filter'}
      <!-- ── Filter / Swipe view ───────────────────────────────────── -->
      <Filter />
    {/if}
  </div>
</div>

<style>
  :global(*) {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }
  :global(body) {
    background-color: #000;
    color: #e7e9ea;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: 15px;
    -webkit-font-smoothing: antialiased;
  }

  /* ── Layout shell ─────────────────────────────────────────────────── */
  .layout {
    display: flex;
    min-height: 100vh;
  }

  /* Sidebar occupies 72px (or 220px on wide screens) — see Sidebar.svelte */
  .main-area {
    flex: 1;
    /* offset from sidebar */
    margin-left: 72px;
    min-width: 0;
  }
  @media (min-width: 1024px) {
    .main-area {
      margin-left: 220px;
    }
  }

  /* ── Feed column (home view) ─────────────────────────────────────── */
  .app {
    max-width: 600px;
    margin: 0 auto;
    border-left: 1px solid #2f3336;
    border-right: 1px solid #2f3336;
    min-height: 100vh;
  }

  .header {
    position: sticky;
    top: 0;
    background: rgba(0, 0, 0, 0.65);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    z-index: 10;
    border-bottom: 1px solid #2f3336;
  }

  /* ── Tabs ─────────────────────────────────────────────────────────── */
  .tabs {
    display: flex;
    border-bottom: 1px solid #2f3336;
  }
  .tab {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px 0;
    background: none;
    border: none;
    cursor: pointer;
    position: relative;
    transition: background-color 0.15s;
  }
  .tab:hover {
    background-color: rgba(231, 233, 234, 0.03);
  }
  .tab-label {
    font-size: 15px;
    font-weight: 500;
    color: #71767b;
    transition: color 0.15s;
  }
  .tab-active .tab-label {
    color: #e7e9ea;
    font-weight: 700;
  }
  .tab-active::after {
    content: '';
    position: absolute;
    bottom: 0;
    left: 50%;
    transform: translateX(-50%);
    width: 56px;
    height: 4px;
    background-color: #1d9bf0;
    border-radius: 2px;
  }

  .search-wrapper {
    padding: 8px 16px 12px;
  }

  .feed {
    min-height: calc(100vh - 120px);
  }

  .feed-count {
    padding: 8px 16px;
    font-size: 13px;
    color: #71767b;
    border-bottom: 1px solid #2f3336;
  }

  .loading-state,
  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 48px 16px;
    color: #71767b;
    gap: 8px;
  }
  .empty-hint {
    font-size: 13px;
    color: #536471;
  }
  .empty-hint code {
    background: #1a1a1a;
    padding: 2px 6px;
    border-radius: 4px;
    font-family: 'SF Mono', 'Fira Code', 'Fira Mono', Menlo, monospace;
    font-size: 12px;
    color: #1d9bf0;
  }

  .sentinel {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    min-height: 60px;
  }

  .spinner {
    width: 28px;
    height: 28px;
    border: 3px solid #2f3336;
    border-top-color: #1d9bf0;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
</style>
