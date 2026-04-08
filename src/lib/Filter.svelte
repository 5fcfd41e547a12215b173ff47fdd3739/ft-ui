<script lang="ts">
  import type { Bookmark, FilterConfig, FilterStatsResponse } from './types';
  import {
    fetchFilterConfig,
    saveFilterConfig,
    fetchNextTweet,
    fetchRandomTweet,
    submitVerdict,
    fetchFilterStats,
  } from './api';
  import SwipeCard from './SwipeCard.svelte';
  import Tweet from './Tweet.svelte';

  // ── App state ─────────────────────────────────────────────────────────
  let config = $state<FilterConfig>({
    rejectCategories: ['uncategorized_reject'],
    acceptCategories: ['uncategorized_accept'],
    source: 'timeline',
    hotkeys: {},
  });
  let stats        = $state<FilterStatsResponse | null>(null);
  let currentTweet = $state<Bookmark | null>(null);
  let progress     = $state({ total: 0, judged: 0 });
  let isDone       = $state(false);
  let loading      = $state(true);
  let submitting   = $state(false);
  let error        = $state('');

  // ── Category mode toggle ──────────────────────────────────────────────
  let categoryMode = $state(true);

  // Zones are the user-defined categories (excluding the default uncategorized
  // one, which is always index 0 / the ←/→ fast path).
  // No cap — the hotkey pool defines the natural limit.
  let rejectZones = $derived(
    config.rejectCategories.filter(c => c !== 'uncategorized_reject')
  );
  let acceptZones = $derived(
    config.acceptCategories.filter(c => c !== 'uncategorized_accept')
  );

  // Each side has its own count: user cats + 1 uncategorized at top.
  // SwipeCard gets the max so zone-index resolution covers the fuller column.
  let rejectZoneCount = $derived(rejectZones.length + 1);
  let acceptZoneCount = $derived(acceptZones.length + 1);
  let zoneCount = $derived(Math.max(rejectZoneCount, acceptZoneCount));

  // ── Hotkey system ─────────────────────────────────────────────────────
  // Pool of keys to auto-assign (order matters — first available is picked).
  // Arrow keys and Space are reserved for default actions.
  const KEY_POOL = '1234567890qwertyuiopasdfghjklzxcvbnm'.split('');

  // Human-readable label for a key
  function keyLabel(key: string): string {
    if (key === 'ArrowLeft')  return '←';
    if (key === 'ArrowRight') return '→';
    if (key === 'ArrowUp')    return '↑';
    if (key === 'ArrowDown')  return '↓';
    if (key === ' ')          return '⎵';
    return key.toUpperCase();
  }

  // All keys currently assigned across all actions
  function usedKeys(hotkeys: Record<string, string[]>): Set<string> {
    const s = new Set<string>();
    for (const keys of Object.values(hotkeys)) {
      for (const k of keys) s.add(k.toLowerCase());
    }
    return s;
  }

  // Pick the next available key from the pool
  function nextAvailableKey(hotkeys: Record<string, string[]>): string | null {
    const used = usedKeys(hotkeys);
    for (const k of KEY_POOL) {
      if (!used.has(k)) return k;
    }
    return null;
  }

  // Build reverse lookup: key (lowercase) → action string
  // Actions are category slugs or 'shuffle'
  let keyToAction = $derived.by(() => {
    const map = new Map<string, string>();
    for (const [action, keys] of Object.entries(config.hotkeys)) {
      for (const k of keys) map.set(k.toLowerCase(), action);
    }
    return map;
  });

  // For a given category, get the display key hints from hotkeys
  function hotkeyHints(category: string): string {
    const keys = config.hotkeys[category];
    if (!keys || keys.length === 0) return '';
    return keys.map(keyLabel).join(' ');
  }

  // ── Settings panel ────────────────────────────────────────────────────
  let showSettings = $state(false);
  let newCatName   = $state('');
  let newCatType   = $state<'accept' | 'reject'>('accept');
  let catError     = $state('');

  // ── Key capture (for reassigning hotkeys) ─────────────────────────────
  let capturingAction = $state<string | null>(null);

  function startKeyCapture(action: string) {
    capturingAction = action;
  }

  function cancelKeyCapture() {
    capturingAction = null;
  }

  async function onKeyCaptureKeydown(e: KeyboardEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!capturingAction) return;

    if (e.key === 'Escape') { cancelKeyCapture(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const key = e.key;
    const action = capturingAction;
    capturingAction = null;

    // Remove this key from any other action that has it
    const newHotkeys: Record<string, string[]> = {};
    for (const [a, keys] of Object.entries(config.hotkeys)) {
      const filtered = keys.filter(k => k.toLowerCase() !== key.toLowerCase());
      if (filtered.length > 0) newHotkeys[a] = filtered;
    }

    // Add to the target action
    newHotkeys[action] = [...(newHotkeys[action] ?? []), key];

    config = await saveFilterConfig({ ...config, hotkeys: newHotkeys });
  }

  async function removeHotkey(action: string, key: string) {
    const newHotkeys = { ...config.hotkeys };
    const keys = (newHotkeys[action] ?? []).filter(k => k !== key);
    if (keys.length > 0) newHotkeys[action] = keys;
    else delete newHotkeys[action];
    config = await saveFilterConfig({ ...config, hotkeys: newHotkeys });
  }

  // Svelte action: auto-focus element on mount (for key capture overlay)
  function focusOnMount(node: HTMLElement) {
    node.focus();
  }

  // ── SwipeCard ref + live drag state (fed via ondragupdate callback) ───────
  let swipeCardRef   = $state<SwipeCard>();
  let cardDragging   = $state(false);
  let acceptProgress = $state(0);
  let rejectProgress = $state(0);

  // Reference to .card-area so we can measure it for zone hit-testing
  let cardAreaEl = $state<HTMLDivElement>();

  function clientYToZone(clientY: number, count: number): number {
    if (!cardAreaEl || count <= 1) return 0;
    const rect = cardAreaEl.getBoundingClientRect();
    const relY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return Math.min(Math.floor(relY * count), count - 1);
  }

  function onDragUpdate(u: { dx: number; dy: number; clientY: number; acceptProgress: number; rejectProgress: number }) {
    cardDragging   = Math.abs(u.dx) > 2 || Math.abs(u.dy) > 2;
    acceptProgress = u.acceptProgress;
    rejectProgress = u.rejectProgress;
    // Update hot zones from real pointer position (skip if locked by keyboard)
    if (categoryMode && !hotZoneLocked) {
      if (u.rejectProgress >= 0.2) hotRejectZone = clientYToZone(u.clientY, rejectZoneCount);
      else if (u.rejectProgress < 0.05) hotRejectZone = -1;
      if (u.acceptProgress >= 0.2) hotAcceptZone = clientYToZone(u.clientY, acceptZoneCount);
      else if (u.acceptProgress < 0.05) hotAcceptZone = -1;
    }
  }

  // ── Init ──────────────────────────────────────────────────────────────
  async function init() {
    loading = true;
    error   = '';
    try {
      config = await fetchFilterConfig();
      await loadNextTweet();
      await refreshStats();
    } catch (e: any) {
      error = e.message || 'Failed to load';
    } finally {
      loading = false;
    }
  }

  async function loadNextTweet() {
    try {
      const result = await fetchNextTweet(config.source);
      if (result.done) {
        isDone       = true;
        currentTweet = null;
      } else {
        isDone       = false;
        currentTweet = result.tweet ?? null;
      }
      progress = { total: result.total, judged: result.judged };
    } catch (e: any) {
      error = e.message || 'Failed to load tweet';
    }
  }

  let shuffling = $state(false);

  async function loadRandomTweet() {
    if (shuffling || submitting) return;
    shuffling = true;
    error     = '';
    try {
      const result = await fetchRandomTweet(config.source, currentTweet?.tweetId);
      if (result.done) {
        isDone       = true;
        currentTweet = null;
      } else {
        isDone       = false;
        currentTweet = result.tweet ?? null;
      }
      progress = { total: result.total, judged: result.judged };
    } catch (e: any) {
      error = e.message || 'Failed to load tweet';
    } finally {
      shuffling = false;
    }
  }

  async function refreshStats() {
    try { stats = await fetchFilterStats(); } catch { /* non-critical */ }
  }

  init();

  // Attach keyboard handler to window so it fires regardless of focus
  $effect(() => {
    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  });

  // ── Verdict submission ────────────────────────────────────────────────
  async function handleSwipe(e: { direction: 'left' | 'right'; zoneIndex: number }) {
    if (!currentTweet || submitting) return;
    submitting = true;
    error      = '';

    const verdict  = e.direction === 'right' ? 'accept' : 'reject';
    const category = resolveCategory(verdict, e.zoneIndex);

    try {
      await submitVerdict({ tweetId: currentTweet.tweetId, category, verdict, tweet: currentTweet });
      clearHotZones();
      await loadNextTweet();
      await refreshStats();
    } catch (err: any) {
      error = err.message || 'Failed to save verdict';
    } finally {
      submitting = false;
    }
  }

  /**
   * Map a verdict + zone index to a category slug.
   * Zone 0 is always the "uncategorized" fast path.
   * Zones 1..N map to user-defined categories.
   */
  function resolveCategory(verdict: 'accept' | 'reject', zoneIndex: number): string {
    if (!categoryMode || zoneIndex === 0) {
      return verdict === 'accept' ? 'uncategorized_accept' : 'uncategorized_reject';
    }
    const zones = verdict === 'accept' ? acceptZones : rejectZones;
    return zones[zoneIndex - 1] ?? (verdict === 'accept' ? 'uncategorized_accept' : 'uncategorized_reject');
  }

  // ── Keyboard handler ───────────────────────────────────────────────────
  function fireKey(dir: 'left' | 'right', zoneIndex: number) {
    setHotZone(dir, zoneIndex);
    swipeCardRef?.triggerSwipe(dir, zoneIndex);
  }

  /**
   * Resolve a category slug to a swipe direction + zone index.
   */
  function categoryToSwipe(category: string): { dir: 'left' | 'right'; zoneIndex: number } | null {
    // Reject side
    if (category === 'uncategorized_reject') return { dir: 'left', zoneIndex: 0 };
    const ri = rejectZones.indexOf(category);
    if (ri >= 0) return { dir: 'left', zoneIndex: ri + 1 };
    // Accept side
    if (category === 'uncategorized_accept') return { dir: 'right', zoneIndex: 0 };
    const ai = acceptZones.indexOf(category);
    if (ai >= 0) return { dir: 'right', zoneIndex: ai + 1 };
    return null;
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.target as HTMLElement).tagName === 'INPUT') return;
    if (submitting || isDone || !currentTweet) return;

    // Lookup action from the hotkey map (try exact key first, then lowercase)
    const action = keyToAction.get(e.key) ?? keyToAction.get(e.key.toLowerCase());
    if (!action) return;

    e.preventDefault();

    // Special action: shuffle
    if (action === 'shuffle') { loadRandomTweet(); return; }

    // Category action — resolve to swipe direction + zone
    const swipe = categoryToSwipe(action);
    if (swipe) {
      fireKey(swipe.dir, swipe.zoneIndex);
    }
  }

  // ── Action button helpers ─────────────────────────────────────────────
  function triggerAccept() { fireKey('right', 0); }
  function triggerReject() { fireKey('left',  0); }

  // ── Zone highlight ────────────────────────────────────────────────────
  // Explicit state, set by both keyboard and drag, cleared on swipe commit.
  // hotZoneLocked: prevents the emitDrag() call inside flyOut() from
  // overwriting a keyboard-set index with the midpoint heuristic.
  let hotRejectZone = $state(-1);
  let hotAcceptZone = $state(-1);
  let hotZoneLocked = $state(false);

  function setHotZone(dir: 'left' | 'right', zoneIndex: number) {
    hotZoneLocked = true;
    if (dir === 'left')  { hotRejectZone = zoneIndex; hotAcceptZone = -1; }
    else                 { hotAcceptZone = zoneIndex; hotRejectZone = -1; }
  }
  function clearHotZones() { hotRejectZone = -1; hotAcceptZone = -1; hotZoneLocked = false; }

  // ── Settings helpers ──────────────────────────────────────────────────
  async function switchSource(src: 'timeline' | 'bookmarks') {
    config   = await saveFilterConfig({ ...config, source: src });
    isDone   = false;
    currentTweet = null;
    loading  = true;
    await loadNextTweet();
    await refreshStats();
    loading  = false;
  }

  async function addCategory() {
    catError = '';
    const name = newCatName.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^\w-]/g, '');
    if (!name) { catError = 'Name is required.'; return; }
    const all = [...config.acceptCategories, ...config.rejectCategories];
    if (all.includes(name)) { catError = 'Category already exists.'; return; }

    // Auto-assign a hotkey from the pool
    const newHotkeys = { ...config.hotkeys };
    const key = nextAvailableKey(newHotkeys);
    if (key) newHotkeys[name] = [key];

    const updated: FilterConfig = {
      ...config,
      acceptCategories: newCatType === 'accept' ? [...config.acceptCategories, name] : config.acceptCategories,
      rejectCategories: newCatType === 'reject' ? [...config.rejectCategories, name] : config.rejectCategories,
      hotkeys: newHotkeys,
    };
    config     = await saveFilterConfig(updated);
    newCatName = '';
  }

  async function removeCategory(cat: string, type: 'accept' | 'reject') {
    if (cat === 'uncategorized_accept' || cat === 'uncategorized_reject') {
      catError = "Can't remove default categories."; return;
    }
    // Remove the hotkey mapping along with the category
    const newHotkeys = { ...config.hotkeys };
    delete newHotkeys[cat];

    const updated: FilterConfig = {
      ...config,
      acceptCategories: type === 'accept' ? config.acceptCategories.filter(c => c !== cat) : config.acceptCategories,
      rejectCategories: type === 'reject' ? config.rejectCategories.filter(c => c !== cat) : config.rejectCategories,
      hotkeys: newHotkeys,
    };
    config = await saveFilterConfig(updated);
  }

  // ── Tweet rendering ───────────────────────────────────────────────────
  let progressPct   = $derived(progress.total > 0 ? Math.round((progress.judged / progress.total) * 100) : 0);

  // ── Zone label helpers ────────────────────────────────────────────────
  function zoneCategorySlug(type: 'accept' | 'reject', idx: number): string {
    if (idx === 0) return type === 'accept' ? 'uncategorized_accept' : 'uncategorized_reject';
    const zones = type === 'accept' ? acceptZones : rejectZones;
    return zones[idx - 1] ?? (type === 'accept' ? 'uncategorized_accept' : 'uncategorized_reject');
  }

  function zoneLabel(type: 'accept' | 'reject', idx: number): string {
    const slug = zoneCategorySlug(type, idx);
    return slug.replace(/_(accept|reject)$/, '').replace(/_/g, ' ');
  }

  function zoneKeyHint(type: 'accept' | 'reject', idx: number): string {
    const slug = zoneCategorySlug(type, idx);
    return hotkeyHints(slug) || '·';
  }
</script>

<div class="filter-app">

  <!-- ── Top bar ─────────────────────────────────────────────────────── -->
  <header class="filter-header">
    <div class="header-left">
      <h1 class="header-title">Filter</h1>
      <div class="source-toggle">
        <button class="source-btn" class:active={config.source === 'timeline'}   onclick={() => switchSource('timeline')}>Timeline</button>
        <button class="source-btn" class:active={config.source === 'bookmarks'}  onclick={() => switchSource('bookmarks')}>Bookmarks</button>
      </div>
    </div>

    <div class="header-right">
      {#if progress.total > 0}
        <span class="progress-label">{progress.judged}/{progress.total}</span>
      {/if}

      <!-- Category mode toggle -->
      <button
        class="mode-toggle"
        class:mode-on={categoryMode}
        onclick={() => (categoryMode = !categoryMode)}
        title={categoryMode ? 'Category mode ON — click to switch to fast mode' : 'Fast mode — click to enable category zones'}
      >
        <span class="mode-track">
          <span class="mode-thumb"></span>
        </span>
        <span class="mode-label">{categoryMode ? 'Zones' : 'Fast'}</span>
      </button>

      <button class="settings-btn" onclick={() => (showSettings = !showSettings)} aria-label="Settings" title="Configure categories">
        <svg viewBox="0 0 24 24" class="settings-icon">
          <path d="M10.54 2.751c.44-1.668 2.48-1.668 2.92 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.668.44 1.668 2.48 0 2.92a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.44 1.668-2.48 1.668-2.92 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.668-.44-1.668-2.48 0-2.92a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065zM12 15a3 3 0 100-6 3 3 0 000 6z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
      </button>
    </div>
  </header>

  <!-- Progress bar -->
  {#if progress.total > 0}
    <div class="progress-bar-track">
      <div class="progress-bar-fill" style:width="{progressPct}%"></div>
    </div>
  {/if}

  <!-- ── Settings panel ─────────────────────────────────────────────── -->
  {#if showSettings}
    <div class="settings-panel">
      <h2 class="settings-title">Categories</h2>
      <div class="cat-columns">

        <div class="cat-col">
          <h3 class="cat-col-title reject-title">
            <svg viewBox="0 0 24 24" width="13" height="13"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" fill="#f91880"/></svg>
            Reject
          </h3>
          <ul class="cat-list">
            {#each config.rejectCategories as cat}
              <li class="cat-item">
                <span class="cat-name">{cat.replace(/_/g, ' ')}</span>
                <span class="cat-keys">
                  {#each config.hotkeys[cat] ?? [] as key}
                    <button class="cat-key-badge reject-key" onclick={() => removeHotkey(cat, key)} title="Remove hotkey">{keyLabel(key)}</button>
                  {/each}
                  <button class="cat-add-key-btn" onclick={() => startKeyCapture(cat)} title="Add hotkey">+</button>
                </span>
                {#if cat !== 'uncategorized_reject'}
                  <button class="cat-remove-btn" onclick={() => removeCategory(cat, 'reject')} title="Remove">✕</button>
                {/if}
              </li>
            {/each}
          </ul>
        </div>

        <div class="cat-col">
          <h3 class="cat-col-title accept-title">
            <svg viewBox="0 0 24 24" width="13" height="13"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z" fill="#00ba7c"/></svg>
            Accept
          </h3>
          <ul class="cat-list">
            {#each config.acceptCategories as cat}
              <li class="cat-item">
                <span class="cat-name">{cat.replace(/_/g, ' ')}</span>
                <span class="cat-keys">
                  {#each config.hotkeys[cat] ?? [] as key}
                    <button class="cat-key-badge accept-key" onclick={() => removeHotkey(cat, key)} title="Remove hotkey">{keyLabel(key)}</button>
                  {/each}
                  <button class="cat-add-key-btn" onclick={() => startKeyCapture(cat)} title="Add hotkey">+</button>
                </span>
                {#if cat !== 'uncategorized_accept'}
                  <button class="cat-remove-btn" onclick={() => removeCategory(cat, 'accept')} title="Remove">✕</button>
                {/if}
              </li>
            {/each}
          </ul>
        </div>

      </div>

      <div class="add-cat-form">
        <input
          class="add-cat-input"
          type="text"
          placeholder="new_category_name"
          bind:value={newCatName}
          onkeydown={(e) => e.key === 'Enter' && addCategory()}
        />
        <div class="add-cat-type">
          <label class="radio-label"><input type="radio" bind:group={newCatType} value="accept" /><span class="accept-text">Accept</span></label>
          <label class="radio-label"><input type="radio" bind:group={newCatType} value="reject" /><span class="reject-text">Reject</span></label>
        </div>
        <button class="add-cat-btn" onclick={addCategory}>Add</button>
      </div>
      {#if catError}<p class="cat-error">{catError}</p>{/if}

      <!-- Shuffle hotkey -->
      <div class="shuffle-hotkey-row">
        <span class="cat-name">shuffle</span>
        <span class="cat-keys">
          {#each config.hotkeys['shuffle'] ?? [] as key}
            <button class="cat-key-badge shuffle-key" onclick={() => removeHotkey('shuffle', key)} title="Remove hotkey">{keyLabel(key)}</button>
          {/each}
          <button class="cat-add-key-btn" onclick={() => startKeyCapture('shuffle')} title="Add hotkey">+</button>
        </span>
      </div>

      <!-- Key capture overlay -->
      {#if capturingAction}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div class="key-capture-overlay" onkeydown={onKeyCaptureKeydown} tabindex="0" use:focusOnMount>
          <div class="key-capture-box">
            <p class="key-capture-label">Press a key for <strong>{capturingAction.replace(/_/g, ' ')}</strong></p>
            <p class="key-capture-hint">Esc to cancel</p>
          </div>
        </div>
      {/if}

      {#if stats && Object.keys(stats.stats).length > 0}
        <div class="stats-section">
          <h3 class="stats-title">Verdicts so far</h3>
          <div class="stats-grid">
            {#each Object.entries(stats.stats) as [cat, count]}
              <div class="stat-row">
                <span class="stat-cat">{cat.replace(/_/g, ' ')}</span>
                <span class="stat-count">{count}</span>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  {/if}

  <!-- ── Card area ──────────────────────────────────────────────────── -->
  <div class="card-area" bind:this={cardAreaEl}>

    {#if error}
      <div class="error-msg">{error}</div>
    {/if}

    <!-- Zone columns — always visible when category mode is on -->
    {#if categoryMode && !isDone && !loading}
      <!-- Reject zones (left) -->
      <div class="zone-col zone-col-left">
        {#each Array(rejectZoneCount) as _, i}
          {@const isHot = hotRejectZone === i}
          <div class="zone zone-reject" class:zone-hot={isHot}>
            <span class="zone-key">{zoneKeyHint('reject', i)}</span>
            <span class="zone-name">{zoneLabel('reject', i)}</span>
          </div>
        {/each}
      </div>

      <!-- Accept zones (right) -->
      <div class="zone-col zone-col-right">
        {#each Array(acceptZoneCount) as _, i}
          {@const isHot = hotAcceptZone === i}
          <div class="zone zone-accept" class:zone-hot={isHot}>
            <span class="zone-name">{zoneLabel('accept', i)}</span>
            <span class="zone-key">{zoneKeyHint('accept', i)}</span>
          </div>
        {/each}
      </div>
    {/if}

    {#if loading}
      <div class="center-state"><div class="spinner"></div></div>

    {:else if isDone}
      <div class="center-state done-state">
        <div class="done-icon">✓</div>
        <h2>All caught up!</h2>
        <p>You've judged all {progress.total} {config.source === 'bookmarks' ? 'bookmarks' : 'timeline tweets'}.</p>
        {#if stats && Object.keys(stats.stats).length > 0}
          <div class="done-stats">
            {#each Object.entries(stats.stats) as [cat, count]}
              <div class="done-stat-row"><span>{cat.replace(/_/g, ' ')}</span><strong>{count}</strong></div>
            {/each}
          </div>
        {/if}
        <button class="reload-btn" onclick={init}>Re-check</button>
      </div>

    {:else if currentTweet}
      <SwipeCard
        bind:this={swipeCardRef}
        onswipe={handleSwipe}
        ondragupdate={onDragUpdate}
        disabled={submitting}
        {categoryMode}
        {rejectZoneCount}
        {acceptZoneCount}
      >
        <div class="tweet-card-wrap">
          <!-- Verdict overlays -->
          <div class="verdict-overlay accept-overlay" style:opacity={acceptProgress}>
            <span class="verdict-badge accept-badge">
              {categoryMode && hotAcceptZone > 0 ? (acceptZones[hotAcceptZone - 1] ?? 'keep').replace(/_/g, ' ') : 'keep'}
            </span>
          </div>
          <div class="verdict-overlay reject-overlay" style:opacity={rejectProgress}>
            <span class="verdict-badge reject-badge">
              {categoryMode && hotRejectZone > 0 ? (rejectZones[hotRejectZone - 1] ?? 'skip').replace(/_/g, ' ') : 'skip'}
            </span>
          </div>

          <Tweet bookmark={currentTweet} />
        </div>
      </SwipeCard>

      <!-- Action buttons -->
      <div class="action-row">
        <button class="action-btn reject-btn" onclick={triggerReject} disabled={submitting || shuffling} title={`Reject (${hotkeyHints('uncategorized_reject') || '←'})`}>
          <svg viewBox="0 0 24 24" width="26" height="26"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" fill="currentColor"/></svg>
        </button>

        <div class="action-center">
          <button
            class="action-btn shuffle-btn"
            class:shuffle-spinning={shuffling}
            onclick={loadRandomTweet}
            disabled={submitting || shuffling}
            title={`Shuffle — load a random tweet (${hotkeyHints('shuffle') || 'Space'})`}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M10.59 9.17L5.41 4 4 5.41l5.17 5.17zm4.76-.18l3.65 3.65-3.65 3.65V14H14c-1.55 0-3.06.6-4.17 1.66L3.99 21.46 2.59 20 8.4 14.2C9.87 12.73 11.87 12 14 12h1.35V9.99zM14 6h1.35v2.01l3.65-3.65-3.65-3.65V2.63H14c-2.13 0-4.13.73-5.61 2.2l-1.86 1.86 1.41 1.41L9.8 6.24C10.91 5.2 12.42 6 14 6z"/>
            </svg>
          </button>
          <span class="action-hint">
            {#if categoryMode}
              drag to zone · hotkeys in sidebar
            {:else}
              {hotkeyHints('uncategorized_reject') || '←'} reject · accept {hotkeyHints('uncategorized_accept') || '→'}
            {/if}
          </span>
        </div>

        <button class="action-btn accept-btn" onclick={triggerAccept} disabled={submitting || shuffling} title={`Accept (${hotkeyHints('uncategorized_accept') || '→'})`}>
          <svg viewBox="0 0 24 24" width="26" height="26"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" fill="currentColor"/></svg>
        </button>
      </div>

    {:else}
      <div class="center-state"><div class="spinner"></div></div>
    {/if}

  </div><!-- /card-area -->
</div><!-- /filter-app -->

<style>
  .filter-app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
    background: #000;
    outline: none;
  }

  /* ── Header ──────────────────────────────────────────────────────── */
  .filter-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid #2f3336;
    flex-shrink: 0;
  }
  .header-left  { display: flex; align-items: center; gap: 12px; }
  .header-right { display: flex; align-items: center; gap: 10px; }
  .header-title { font-size: 20px; font-weight: 700; color: #e7e9ea; }
  .progress-label { font-size: 13px; color: #71767b; }

  .source-toggle {
    display: flex;
    border: 1px solid #2f3336;
    border-radius: 9999px;
    overflow: hidden;
  }
  .source-btn {
    padding: 4px 12px;
    background: none;
    border: none;
    color: #71767b;
    font-size: 13px;
    cursor: pointer;
    transition: background-color 0.15s, color 0.15s;
  }
  .source-btn.active { background: #1d9bf0; color: #fff; font-weight: 600; }

  /* ── Mode toggle ─────────────────────────────────────────────────── */
  .mode-toggle {
    display: flex;
    align-items: center;
    gap: 6px;
    background: none;
    border: 1px solid #2f3336;
    border-radius: 9999px;
    padding: 4px 10px 4px 6px;
    cursor: pointer;
    transition: border-color 0.2s;
  }
  .mode-toggle:hover { border-color: #71767b; }
  .mode-on { border-color: #1d9bf0; }

  .mode-track {
    width: 28px;
    height: 16px;
    background: #2f3336;
    border-radius: 9999px;
    position: relative;
    transition: background 0.2s;
    flex-shrink: 0;
  }
  .mode-on .mode-track { background: #1d9bf0; }

  .mode-thumb {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: #fff;
    transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
  }
  .mode-on .mode-thumb { transform: translateX(12px); }

  .mode-label { font-size: 12px; color: #71767b; font-weight: 600; transition: color 0.2s; }
  .mode-on .mode-label { color: #1d9bf0; }

  .settings-btn {
    background: none; border: none; cursor: pointer; padding: 6px;
    border-radius: 50%; display: flex; align-items: center; justify-content: center;
    transition: background-color 0.15s; color: #71767b;
  }
  .settings-btn:hover { background: rgba(231,233,234,0.08); color: #e7e9ea; }
  .settings-icon { width: 20px; height: 20px; }

  /* ── Progress bar ────────────────────────────────────────────────── */
  .progress-bar-track { height: 3px; background: #2f3336; flex-shrink: 0; }
  .progress-bar-fill  { height: 100%; background: #1d9bf0; transition: width 0.4s ease; }

  /* ── Settings panel ──────────────────────────────────────────────── */
  .settings-panel {
    background: #0a0a0a; border-bottom: 1px solid #2f3336;
    padding: 16px; flex-shrink: 0; overflow-y: auto; max-height: 50vh;
  }
  .settings-title { font-size: 16px; font-weight: 700; color: #e7e9ea; margin-bottom: 12px; }
  .cat-columns { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 16px; }
  .cat-col-title {
    font-size: 11px; font-weight: 700; text-transform: uppercase;
    letter-spacing: 0.05em; margin-bottom: 6px; display: flex; align-items: center; gap: 4px;
  }
  .accept-title { color: #00ba7c; }
  .reject-title { color: #f91880; }
  .cat-list  { list-style: none; display: flex; flex-direction: column; gap: 4px; }
  .cat-item  { display: flex; align-items: center; gap: 6px; }
  .cat-name  { flex: 1; font-size: 12px; color: #e7e9ea; }
  .cat-remove-btn {
    background: none; border: none; color: #536471; cursor: pointer;
    font-size: 11px; padding: 2px 4px; border-radius: 4px; transition: color 0.1s;
  }
  .cat-remove-btn:hover { color: #f91880; }

  /* ── Hotkey badges ─────────────────────────────────────────────────── */
  .cat-keys {
    display: flex;
    align-items: center;
    gap: 3px;
    margin-left: auto;
    flex-shrink: 0;
  }
  .cat-key-badge {
    font-size: 10px;
    font-weight: 700;
    font-family: 'SF Mono', 'Fira Code', Menlo, monospace;
    padding: 1px 5px;
    border-radius: 4px;
    border: 1px solid #2f3336;
    background: #0d0d0d;
    color: #71767b;
    cursor: pointer;
    transition: color 0.1s, border-color 0.1s, background 0.1s;
    line-height: 1.5;
  }
  .cat-key-badge:hover {
    color: #f91880;
    border-color: rgba(249,24,128,0.5);
    background: rgba(249,24,128,0.08);
  }
  .cat-key-badge.reject-key { color: #f91880; border-color: rgba(249,24,128,0.35); }
  .cat-key-badge.accept-key { color: #00ba7c; border-color: rgba(0,186,124,0.35); }
  .cat-key-badge.shuffle-key { color: #1d9bf0; border-color: rgba(29,155,240,0.35); }

  .cat-add-key-btn {
    font-size: 11px;
    font-weight: 700;
    width: 18px;
    height: 18px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 4px;
    border: 1px dashed #2f3336;
    background: none;
    color: #536471;
    cursor: pointer;
    transition: color 0.1s, border-color 0.1s;
    padding: 0;
    line-height: 1;
  }
  .cat-add-key-btn:hover { color: #1d9bf0; border-color: #1d9bf0; }

  /* ── Shuffle hotkey row ─────────────────────────────────────────────── */
  .shuffle-hotkey-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 0;
    margin-top: 8px;
    border-top: 1px solid #2f3336;
  }
  .shuffle-hotkey-row .cat-name { color: #71767b; font-size: 12px; }

  /* ── Key capture overlay ────────────────────────────────────────────── */
  .key-capture-overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.75);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 100;
    outline: none;
  }
  .key-capture-box {
    background: #1a1a1a;
    border: 1px solid #2f3336;
    border-radius: 12px;
    padding: 24px 32px;
    text-align: center;
  }
  .key-capture-label {
    font-size: 15px;
    color: #e7e9ea;
    margin-bottom: 8px;
  }
  .key-capture-label strong {
    color: #1d9bf0;
  }
  .key-capture-hint {
    font-size: 12px;
    color: #536471;
  }

  .add-cat-form { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 6px; }
  .add-cat-input {
    flex: 1; min-width: 120px; background: #1a1a1a; border: 1px solid #2f3336;
    border-radius: 6px; padding: 6px 10px; font-size: 13px; color: #e7e9ea;
    font-family: inherit; outline: none;
  }
  .add-cat-input:focus { border-color: #1d9bf0; }
  .add-cat-input::placeholder { color: #536471; }
  .add-cat-type { display: flex; gap: 10px; }
  .radio-label { display: flex; align-items: center; gap: 4px; font-size: 13px; cursor: pointer; color: #e7e9ea; }
  .accept-text { color: #00ba7c; font-weight: 600; }
  .reject-text { color: #f91880; font-weight: 600; }
  .add-cat-btn {
    padding: 6px 16px; background: #1d9bf0; border: none; border-radius: 9999px;
    color: #fff; font-size: 13px; font-weight: 700; cursor: pointer; transition: background-color 0.15s;
  }
  .add-cat-btn:hover { background: #1a8cd8; }
  .cat-error { font-size: 12px; color: #f91880; margin-top: 4px; }

  .stats-section { margin-top: 16px; border-top: 1px solid #2f3336; padding-top: 12px; }
  .stats-title { font-size: 11px; font-weight: 700; color: #71767b; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 8px; }
  .stats-grid  { display: flex; flex-direction: column; gap: 4px; }
  .stat-row    { display: flex; justify-content: space-between; font-size: 13px; }
  .stat-cat    { color: #71767b; }
  .stat-count  { font-weight: 700; color: #1d9bf0; }

  /* ── Card area ───────────────────────────────────────────────────── */
  .card-area {
    flex: 1;
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 16px;
    overflow: hidden;
    gap: 20px;
  }

  /* ── Zone columns ────────────────────────────────────────────────── */
  .zone-col {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 120px;
    display: flex;
    flex-direction: column;
    pointer-events: none;
    z-index: 1;
  }
  .zone-col-left  { left: 0; }
  .zone-col-right { right: 0; }

  .zone {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border-bottom: 1px solid rgba(255,255,255,0.04);
    transition: background-color 0.12s ease, border-color 0.12s ease, box-shadow 0.12s ease;
  }
  .zone:last-child { border-bottom: none; }

  /* Reject zones — left column, items right-aligned (toward center) */
  .zone-col-left .zone  { justify-content: flex-end; flex-direction: row-reverse; }
  .zone-col-right .zone { justify-content: flex-start; }

  /* Resting: very faint tinted inner border so the columns are legible at a glance */
  .zone-reject { border-right: 2px solid rgba(249, 24, 128, 0.15); }
  .zone-accept { border-left:  2px solid rgba(  0, 186, 124, 0.15); }

  /* Hot: full flood + bright border + inner glow */
  .zone-hot.zone-reject {
    background: rgba(249, 24, 128, 0.20);
    border-right: 3px solid #f91880;
    box-shadow: inset -4px 0 20px rgba(249, 24, 128, 0.15);
  }
  .zone-hot.zone-accept {
    background: rgba(0, 186, 124, 0.20);
    border-left: 3px solid #00ba7c;
    box-shadow: inset 4px 0 20px rgba(0, 186, 124, 0.15);
  }

  .zone-name {
    font-size: 11px;
    font-weight: 600;
    /* dim at rest so hot state really pops */
    color: #3a4047;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 72px;
    transition: color 0.12s ease;
  }
  .zone-hot .zone-name { color: #e7e9ea; }

  .zone-key {
    font-size: 10px;
    font-weight: 700;
    font-family: 'SF Mono', 'Fira Code', Menlo, monospace;
    /* dim at rest */
    color: #252a2f;
    background: #0d0d0d;
    border: 1px solid #1c2025;
    border-radius: 4px;
    padding: 1px 4px;
    line-height: 1.4;
    flex-shrink: 0;
    transition: color 0.12s ease, border-color 0.12s ease, background-color 0.12s ease;
  }
  .zone-hot.zone-reject .zone-key { color: #f91880; border-color: rgba(249,24,128,0.55); background: rgba(249,24,128,0.10); }
  .zone-hot.zone-accept .zone-key { color: #00ba7c; border-color: rgba(0,186,124,0.55);  background: rgba(0,186,124,0.10); }

  /* ── Verdict overlays (on the card) ────────────────────────────── */
  :global(.verdict-overlay) {
    position: absolute;
    inset: 0;
    border-radius: 16px;
    pointer-events: none;
    z-index: 10;
    transition: opacity 0.06s linear;
  }
  :global(.accept-overlay) {
    background: linear-gradient(135deg, rgba(0,186,124,0.13) 0%, transparent 55%);
    border: 2px solid rgba(0,186,124,0.5);
  }
  :global(.reject-overlay) {
    background: linear-gradient(225deg, rgba(249,24,128,0.13) 0%, transparent 55%);
    border: 2px solid rgba(249,24,128,0.5);
  }
  :global(.verdict-badge) {
    position: absolute;
    top: 18px;
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0.07em;
    padding: 3px 10px;
    border-radius: 5px;
    border: 2px solid;
    text-transform: uppercase;
    max-width: 130px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  :global(.accept-badge) { left: 14px; color: #00ba7c; border-color: #00ba7c; transform: rotate(-6deg); }
  :global(.reject-badge) { right: 14px; color: #f91880; border-color: #f91880; transform: rotate(6deg); }

  /* ── Tweet card wrapper (sizing + overlay anchor) ───────────────── */
  .tweet-card-wrap {
    position: relative;
    width: min(560px, calc(100vw - 260px));  /* leave room for zone cols */
    max-height: calc(100vh - 240px);
    overflow-y: auto;
    border-radius: 16px;
    scrollbar-width: thin;
    scrollbar-color: #2f3336 transparent;
  }
  /* Override Tweet.svelte's flat feed styling for the card context */
  .tweet-card-wrap :global(.tweet) {
    border-radius: 16px;
    border: 1px solid #2f3336;
  }

  /* ── Action row ──────────────────────────────────────────────────── */
  .action-row { display: flex; align-items: center; justify-content: center; gap: 20px; }
  .action-center { display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .action-btn {
    width: 58px; height: 58px; border-radius: 50%; border: 2px solid;
    background: none; cursor: pointer; display: flex; align-items: center; justify-content: center;
    transition: background-color 0.15s, transform 0.1s;
  }
  .action-btn:hover  { transform: scale(1.08); }
  .action-btn:active { transform: scale(0.96); }
  .action-btn:disabled { opacity: 0.4; cursor: not-allowed; transform: none; }
  .reject-btn { border-color: #f91880; color: #f91880; }
  .reject-btn:hover:not(:disabled) { background: rgba(249,24,128,0.1); }
  .accept-btn { border-color: #00ba7c; color: #00ba7c; }
  .accept-btn:hover:not(:disabled) { background: rgba(0,186,124,0.1); }
  .shuffle-btn { width: 44px; height: 44px; border-color: #536471; color: #536471; }
  .shuffle-btn:hover:not(:disabled) { border-color: #1d9bf0; color: #1d9bf0; background: rgba(29,155,240,0.1); }
  .shuffle-btn.shuffle-spinning svg { animation: spin 0.7s linear infinite; }
  .action-hint { font-size: 11px; color: #536471; text-align: center; min-width: 130px; line-height: 1.5; }

  /* ── States ──────────────────────────────────────────────────────── */
  .center-state { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; color: #71767b; text-align: center; }
  .done-state h2 { font-size: 22px; font-weight: 700; color: #e7e9ea; }
  .done-state p  { font-size: 14px; color: #71767b; margin-top: 4px; }
  .done-icon { width: 56px; height: 56px; background: rgba(0,186,124,0.15); border: 2px solid #00ba7c; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 24px; color: #00ba7c; margin-bottom: 8px; }
  .done-stats { margin-top: 12px; display: flex; flex-direction: column; gap: 4px; min-width: 200px; }
  .done-stat-row { display: flex; justify-content: space-between; font-size: 13px; color: #71767b; }
  .done-stat-row strong { color: #e7e9ea; }
  .reload-btn { margin-top: 16px; padding: 10px 24px; background: #1d9bf0; border: none; border-radius: 9999px; color: #fff; font-size: 15px; font-weight: 700; cursor: pointer; transition: background-color 0.15s; }
  .reload-btn:hover { background: #1a8cd8; }

  .error-msg { position: absolute; top: 8px; left: 50%; transform: translateX(-50%); background: rgba(249,24,128,0.15); border: 1px solid #f91880; border-radius: 8px; padding: 8px 16px; font-size: 13px; color: #f91880; z-index: 20; white-space: nowrap; }

  .spinner { width: 32px; height: 32px; border: 3px solid #2f3336; border-top-color: #1d9bf0; border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
