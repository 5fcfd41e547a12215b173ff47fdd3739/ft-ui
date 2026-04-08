<script lang="ts">
  import type { Bookmark, EmbeddedTweet, BookmarkMediaObject, FilterCategoryEntry } from './types';
  import { avatarUrl, formatCount, relativeTime } from './api';

  let {
    bookmark,
    categories = [],
    currentCategory = '',
    onmove,
  }: {
    bookmark: Bookmark;
    categories?: FilterCategoryEntry[];
    currentCategory?: string;
    onmove?: (tweetId: string, toCategory: string) => void;
  } = $props();

  // ── Move dropdown ─────────────────────────────────────────────────
  let menuOpen = $state(false);
  let menuEl: HTMLDivElement | null = $state(null);
  let btnEl: HTMLButtonElement | null = $state(null);

  let moveTargets = $derived(
    categories.filter((c) => c.name !== currentCategory)
  );
  let hasMoveTargets = $derived(moveTargets.length > 0);

  function openMenu(e: MouseEvent) {
    e.stopPropagation();
    menuOpen = !menuOpen;
  }

  function moveTo(e: MouseEvent, cat: FilterCategoryEntry) {
    e.stopPropagation();
    menuOpen = false;
    onmove?.(bookmark.tweetId, cat.name);
  }

  function handleMenuKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      menuOpen = false;
      btnEl?.focus();
    }
  }

  // Close on outside click
  function handleOutsideClick(e: MouseEvent) {
    if (!menuOpen) return;
    if (menuEl && !menuEl.contains(e.target as Node) && e.target !== btnEl) {
      menuOpen = false;
    }
  }

  $effect(() => {
    if (menuOpen) {
      document.addEventListener('click', handleOutsideClick, true);
      return () => document.removeEventListener('click', handleOutsideClick, true);
    }
  });

  /** Returns true if a URL points to an external Twitter/X CDN. */
  function isExternalUrl(url: string): boolean {
    try {
      const host = new URL(url).hostname;
      return host.endsWith('twimg.com') || host.endsWith('twitter.com') || host.endsWith('x.com') || host.endsWith('t.co');
    } catch {
      return false;
    }
  }

  function tweetUrl(b: { url?: string; authorHandle?: string; tweetId?: string }): string {
    return b.url || `https://x.com/${b.authorHandle}/status/${b.tweetId}`;
  }

  // Parse t.co links and render text with clickable links
  function renderText(text: string): string {
    // Twitter API already encodes & as &amp; in raw tweet text.
    // Decode common entities first so we don't double-encode on re-escape.
    let decoded = text
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    // Now safely escape for HTML
    let html = decoded
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    // Linkify URLs
    html = html.replace(
      /(https?:\/\/[^\s]+)/g,
      '<a href="$1" target="_blank" rel="noopener" class="tweet-link">$1</a>'
    );
    // Linkify @mentions
    html = html.replace(
      /@(\w{1,15})/g,
      '<a href="https://x.com/$1" target="_blank" rel="noopener" class="tweet-mention">@$1</a>'
    );
    return html;
  }

  function bestMediaUrl(mediaObj?: BookmarkMediaObject[]): { type: string; url: string; width?: number; height?: number }[] {
    if (!mediaObj?.length) return [];
    return mediaObj.map((m) => {
      const allVariants = [...(m.variants ?? []), ...(m.videoVariants ?? [])];
      if ((m.type === 'video' || m.type === 'animated_gif') && allVariants.length) {
        const mp4s = allVariants
          .filter((v) => v.url && (v.contentType === 'video/mp4' || v.url.includes('.mp4')))
          .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
        const pick = mp4s.length > 2 ? mp4s[1] : mp4s[0];
        if (pick?.url) {
          return { type: m.type || 'video', url: pick.url, width: m.width, height: m.height };
        }
      }
      return { type: m.type || 'photo', url: m.url || m.mediaUrl || '', width: m.width, height: m.height };
    })
    .filter((m) => m.url && !isExternalUrl(m.url));
  }

  // Detect if this bookmark is a retweet: it has a retweetedTweet,
  // OR the text starts with "RT @" (legacy detection for older syncs)
  let isRetweet = $derived(Boolean(bookmark.retweetedTweet));
  let isQuoteTweet = $derived(Boolean(bookmark.quotedTweet) && !isRetweet);

  // For retweets, display the original tweet's content
  let displayTweet = $derived(
    isRetweet && bookmark.retweetedTweet
      ? bookmark.retweetedTweet
      : bookmark
  );

  let mediaItems = $derived(bestMediaUrl(displayTweet.mediaObjects));
  let avatar = $derived(avatarUrl(bookmark));
  let timeStr = $derived(relativeTime(displayTweet.postedAt));
  let engagement = $derived(
    isRetweet && bookmark.retweetedTweet
      ? bookmark.retweetedTweet.engagement
      : bookmark.engagement
  );

  // Quote tweet media & time
  let qtMediaItems = $derived(isQuoteTweet ? bestMediaUrl(bookmark.quotedTweet?.mediaObjects) : []);
  let qtTimeStr = $derived(isQuoteTweet ? relativeTime(bookmark.quotedTweet?.postedAt) : '');
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<article class="tweet" onclick={() => window.open(tweetUrl(bookmark), '_blank')}>
  {#if hasMoveTargets}
    <!-- ── Move menu ────────────────────────────────────────────── -->
    <div class="move-menu-wrap" bind:this={menuEl}>
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_interactive_supports_focus -->
      <button
        bind:this={btnEl}
        class="move-btn"
        class:move-btn-open={menuOpen}
        onclick={openMenu}
        title="Move to another category"
        aria-label="Move to another category"
        aria-haspopup="true"
        aria-expanded={menuOpen}
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
          <circle cx="12" cy="5"  r="2"/>
          <circle cx="12" cy="12" r="2"/>
          <circle cx="12" cy="19" r="2"/>
        </svg>
      </button>

      {#if menuOpen}
        <!-- svelte-ignore a11y_interactive_supports_focus -->
        <div
          class="move-dropdown"
          role="menu"
          onkeydown={handleMenuKeydown}
        >
          <div class="move-dropdown-header">Move to…</div>
          {#each moveTargets as cat}
            <button
              class="move-dropdown-item"
              class:move-item-accept={cat.verdict === 'accept'}
              class:move-item-reject={cat.verdict === 'reject'}
              role="menuitem"
              onclick={(e) => moveTo(e, cat)}
            >
              <span
                class="move-pip"
                class:move-pip-accept={cat.verdict === 'accept'}
                class:move-pip-reject={cat.verdict === 'reject'}
                class:move-pip-unknown={cat.verdict === 'unknown'}
              ></span>
              <span class="move-cat-name">{cat.name.replace(/_/g, ' ')}</span>
              <span class="move-cat-count">{cat.count.toLocaleString()}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  <div class="tweet-avatar">
    {#if avatar}
      <img src={avatar} alt="" class="avatar-img" loading="lazy" />
    {:else}
      <div class="avatar-placeholder"></div>
    {/if}
  </div>

  <div class="tweet-body">
    {#if isRetweet}
      <div class="retweet-label">
        <svg viewBox="0 0 24 24" class="retweet-icon"><path d="M4.5 3.88l4.432 4.14-1.364 1.46L5.5 7.55V16c0 1.1.896 2 2 2h4v2h-4c-2.21 0-4-1.79-4-4V7.55L1.432 9.48.068 8.02 4.5 3.88zM19.5 20.12l-4.432-4.14 1.364-1.46 2.068 1.93V8c0-1.1-.896-2-2-2h-4V4h4c2.21 0 4 1.79 4 4v8.45l2.068-1.93 1.364 1.46-4.432 4.14z" fill="currentColor"/></svg>
        <span>{bookmark.authorName || bookmark.authorHandle || 'Someone'} reposted</span>
      </div>
    {/if}

    <div class="tweet-header">
      <span class="tweet-author-name">{displayTweet.authorName || 'Unknown'}</span>
      <span class="tweet-author-handle">@{displayTweet.authorHandle || '???'}</span>
      <span class="tweet-dot">·</span>
      <time class="tweet-time" title={displayTweet.postedAt || ''}>{timeStr}</time>
    </div>

    <div class="tweet-text">
      {@html renderText(displayTweet.text || '')}
    </div>

    {#if mediaItems.length > 0}
      <div class="tweet-media" class:tweet-media-grid={mediaItems.length > 1}>
        {#each mediaItems as m}
          {#if m.type === 'photo'}
            <img
              src={m.url}
              alt=""
              class="tweet-media-img"
              loading="lazy"
              onclick={(e) => { e.stopPropagation(); window.open(m.url, '_blank'); }}
            />
          {:else if m.type === 'video' || m.type === 'animated_gif'}
            <!-- svelte-ignore a11y_media_has_caption -->
            <video
              src={m.url}
              class="tweet-media-img"
              controls={m.type === 'video'}
              autoplay={m.type === 'animated_gif'}
              loop={m.type === 'animated_gif'}
              muted={m.type === 'animated_gif'}
              playsinline
              preload="metadata"
              onclick={(e) => e.stopPropagation()}
            ></video>
          {/if}
        {/each}
      </div>
    {/if}

    {#if isQuoteTweet && bookmark.quotedTweet}
      {@const qt = bookmark.quotedTweet}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <div
        class="quoted-tweet"
        onclick={(e) => { e.stopPropagation(); window.open(qt.url, '_blank'); }}
      >
        <div class="quoted-tweet-header">
          <span class="quoted-tweet-author-name">{qt.authorName || 'Unknown'}</span>
          <span class="quoted-tweet-author-handle">@{qt.authorHandle || '???'}</span>
          <span class="tweet-dot">·</span>
          <time class="tweet-time">{qtTimeStr}</time>
        </div>
        <div class="quoted-tweet-text">
          {@html renderText(qt.text || '')}
        </div>
        {#if qtMediaItems.length > 0}
          <div class="tweet-media quoted-tweet-media" class:tweet-media-grid={qtMediaItems.length > 1}>
            {#each qtMediaItems as m}
              {#if m.type === 'photo'}
                <img
                  src={m.url}
                  alt=""
                  class="tweet-media-img"
                  loading="lazy"
                  onclick={(e) => { e.stopPropagation(); window.open(m.url, '_blank'); }}
                />
              {:else if m.type === 'video' || m.type === 'animated_gif'}
                <!-- svelte-ignore a11y_media_has_caption -->
                <video
                  src={m.url}
                  class="tweet-media-img"
                  controls={m.type === 'video'}
                  autoplay={m.type === 'animated_gif'}
                  loop={m.type === 'animated_gif'}
                  muted={m.type === 'animated_gif'}
                  playsinline
                  preload="metadata"
                  onclick={(e) => e.stopPropagation()}
                ></video>
              {/if}
            {/each}
          </div>
        {/if}
      </div>
    {/if}

    {#if displayTweet.links?.length}
      <div class="tweet-links">
        {#each displayTweet.links.filter((l) => !l.includes('t.co')) as link}
          <a href={link} target="_blank" rel="noopener" class="tweet-external-link" onclick={(e) => e.stopPropagation()}>
            🔗 {new URL(link).hostname}{new URL(link).pathname.slice(0, 40)}
          </a>
        {/each}
      </div>
    {/if}

    <div class="tweet-actions">
      <button class="tweet-action" title="Replies" onclick={(e) => e.stopPropagation()}>
        <svg viewBox="0 0 24 24" class="action-icon"><path d="M1.751 10c0-4.42 3.584-8 8.005-8h4.366c4.49 0 8.129 3.64 8.129 8.13 0 2.25-.893 4.306-2.394 5.82l-5.72 5.77a.75.75 0 01-1.068-.01L7.39 15.96C4.07 14.48 1.751 12.47 1.751 10z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>
        <span>{formatCount(engagement?.replyCount)}</span>
      </button>
      <button class="tweet-action" title="Reposts" onclick={(e) => e.stopPropagation()}>
        <svg viewBox="0 0 24 24" class="action-icon"><path d="M4.5 3.88l4.432 4.14-1.364 1.46L5.5 7.55V16c0 1.1.896 2 2 2h4v2h-4c-2.21 0-4-1.79-4-4V7.55L1.432 9.48.068 8.02 4.5 3.88zM19.5 20.12l-4.432-4.14 1.364-1.46 2.068 1.93V8c0-1.1-.896-2-2-2h-4V4h4c2.21 0 4 1.79 4 4v8.45l2.068-1.93 1.364 1.46-4.432 4.14z" fill="currentColor"/></svg>
        <span>{formatCount(engagement?.repostCount)}</span>
      </button>
      <button class="tweet-action" title="Likes" onclick={(e) => e.stopPropagation()}>
        <svg viewBox="0 0 24 24" class="action-icon"><path d="M16.697 5.5c-1.222-.06-2.679.51-3.89 2.16l-.805 1.09-.806-1.09C9.984 6.01 8.526 5.44 7.304 5.5c-1.243.07-2.349.78-2.91 1.91-.552 1.12-.633 2.78.479 4.82 1.074 1.97 3.257 4.27 7.129 6.61 3.87-2.34 6.052-4.64 7.126-6.61 1.111-2.04 1.03-3.7.477-4.82-.56-1.13-1.666-1.84-2.908-1.91z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>
        <span>{formatCount(engagement?.likeCount)}</span>
      </button>
      <button class="tweet-action" title="Views" onclick={(e) => e.stopPropagation()}>
        <svg viewBox="0 0 24 24" class="action-icon"><path d="M8.75 21V3h2v18h-2zM18.75 21V8.5h2V21h-2zM13.75 21v-9h2v9h-2zM3.75 21v-4h2v4h-2z" fill="currentColor"/></svg>
        <span>{formatCount(engagement?.viewCount)}</span>
      </button>
      <button class="tweet-action" title="Bookmarks" onclick={(e) => e.stopPropagation()}>
        <svg viewBox="0 0 24 24" class="action-icon"><path d="M4 4.5C4 3.12 5.119 2 6.5 2h11C18.881 2 20 3.12 20 4.5v18.44l-8-5.71-8 5.71V4.5z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>
        <span>{formatCount(engagement?.bookmarkCount)}</span>
      </button>
    </div>
  </div>
</article>

<style>
  .tweet {
    display: flex;
    gap: 12px;
    padding: 12px 16px;
    border-bottom: 1px solid #2f3336;
    cursor: pointer;
    transition: background-color 0.15s;
  }
  .tweet:hover {
    background-color: rgba(255, 255, 255, 0.03);
  }

  .tweet-avatar {
    flex-shrink: 0;
  }
  .avatar-img {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    object-fit: cover;
  }
  .avatar-placeholder {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: #2f3336;
  }

  .tweet-body {
    flex: 1;
    min-width: 0;
  }

  /* ── Retweet label ─────────────────────────────────── */
  .retweet-label {
    display: flex;
    align-items: center;
    gap: 4px;
    color: #71767b;
    font-size: 13px;
    font-weight: 700;
    margin-bottom: 2px;
    padding-left: 2px;
  }
  .retweet-icon {
    width: 16px;
    height: 16px;
    flex-shrink: 0;
  }

  .tweet-header {
    display: flex;
    align-items: baseline;
    gap: 4px;
    flex-wrap: wrap;
  }
  .tweet-author-name {
    font-weight: 700;
    color: #e7e9ea;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 200px;
  }
  .tweet-author-handle {
    color: #71767b;
    white-space: nowrap;
  }
  .tweet-dot {
    color: #71767b;
  }
  .tweet-time {
    color: #71767b;
    white-space: nowrap;
  }

  .tweet-text {
    margin-top: 4px;
    color: #e7e9ea;
    line-height: 1.4;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .tweet-text :global(.tweet-link) {
    color: #1d9bf0;
    text-decoration: none;
  }
  .tweet-text :global(.tweet-link:hover) {
    text-decoration: underline;
  }
  .tweet-text :global(.tweet-mention) {
    color: #1d9bf0;
    text-decoration: none;
  }
  .tweet-text :global(.tweet-mention:hover) {
    text-decoration: underline;
  }

  .tweet-media {
    margin-top: 12px;
    border-radius: 16px;
    overflow: hidden;
    border: 1px solid #2f3336;
  }
  .tweet-media-img {
    width: 100%;
    max-height: 512px;
    object-fit: cover;
    display: block;
  }
  .tweet-media-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2px;
  }
  .tweet-media-grid .tweet-media-img {
    max-height: 290px;
  }

  /* ── Quoted tweet embed ────────────────────────────── */
  .quoted-tweet {
    margin-top: 12px;
    border: 1px solid #2f3336;
    border-radius: 16px;
    padding: 12px;
    cursor: pointer;
    transition: background-color 0.15s;
  }
  .quoted-tweet:hover {
    background-color: rgba(255, 255, 255, 0.03);
  }
  .quoted-tweet-header {
    display: flex;
    align-items: baseline;
    gap: 4px;
    flex-wrap: wrap;
  }
  .quoted-tweet-author-name {
    font-weight: 700;
    color: #e7e9ea;
    font-size: 14px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 160px;
  }
  .quoted-tweet-author-handle {
    color: #71767b;
    font-size: 14px;
    white-space: nowrap;
  }
  .quoted-tweet-text {
    margin-top: 4px;
    color: #e7e9ea;
    font-size: 14px;
    line-height: 1.35;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .quoted-tweet-text :global(.tweet-link) {
    color: #1d9bf0;
    text-decoration: none;
  }
  .quoted-tweet-text :global(.tweet-link:hover) {
    text-decoration: underline;
  }
  .quoted-tweet-text :global(.tweet-mention) {
    color: #1d9bf0;
    text-decoration: none;
  }
  .quoted-tweet-text :global(.tweet-mention:hover) {
    text-decoration: underline;
  }
  .quoted-tweet-media {
    margin-top: 8px;
    border-radius: 12px;
  }
  .quoted-tweet-media .tweet-media-img {
    max-height: 280px;
  }

  .tweet-links {
    margin-top: 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .tweet-external-link {
    color: #1d9bf0;
    text-decoration: none;
    font-size: 13px;
    padding: 8px 12px;
    border: 1px solid #2f3336;
    border-radius: 12px;
    display: inline-block;
  }
  .tweet-external-link:hover {
    background-color: rgba(29, 155, 240, 0.1);
  }

  .tweet-actions {
    display: flex;
    gap: 0;
    margin-top: 8px;
    justify-content: space-between;
    max-width: 425px;
  }
  .tweet-action {
    display: flex;
    align-items: center;
    gap: 4px;
    background: none;
    border: none;
    color: #71767b;
    font-size: 13px;
    cursor: pointer;
    padding: 4px 8px;
    border-radius: 999px;
    transition: color 0.15s, background-color 0.15s;
  }
  .tweet-action:hover {
    color: #1d9bf0;
    background-color: rgba(29, 155, 240, 0.1);
  }
  .action-icon {
    width: 18px;
    height: 18px;
  }

  /* ── Move-to-category menu ───────────────────────────────── */
  .move-menu-wrap {
    position: absolute;
    top: 10px;
    right: 14px;
    z-index: 100;
  }

  /* The article needs relative positioning for the absolute menu */
  :global(.tweet) {
    position: relative;
  }

  .move-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    background: none;
    border: none;
    border-radius: 50%;
    color: #536471;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.15s, background-color 0.15s, color 0.15s;
    padding: 0;
  }

  /* Show the button when the article is hovered */
  .tweet:hover .move-btn,
  .move-btn-open {
    opacity: 1;
  }

  .move-btn:hover,
  .move-btn-open {
    background: rgba(231,233,234,0.1);
    color: #e7e9ea;
  }

  .move-dropdown {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    min-width: 220px;
    background: #1a1a1a;
    border: 1px solid #2f3336;
    border-radius: 12px;
    box-shadow: 0 8px 24px rgba(0,0,0,0.6);
    overflow: hidden;
    animation: dropdown-in 0.1s ease;
  }

  @keyframes dropdown-in {
    from { opacity: 0; transform: scale(0.96) translateY(-4px); }
    to   { opacity: 1; transform: scale(1)   translateY(0);    }
  }

  .move-dropdown-header {
    padding: 10px 14px 6px;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.07em;
    color: #536471;
    border-bottom: 1px solid #2f3336;
    margin-bottom: 4px;
  }

  .move-dropdown-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    background: none;
    border: none;
    padding: 8px 14px;
    cursor: pointer;
    color: #e7e9ea;
    font-size: 13px;
    text-align: left;
    transition: background-color 0.12s;
  }
  .move-dropdown-item:last-child {
    margin-bottom: 4px;
  }
  .move-dropdown-item:hover {
    background: rgba(231,233,234,0.08);
  }

  .move-pip {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .move-pip-accept  { background: #00ba7c; }
  .move-pip-reject  { background: #f91880; }
  .move-pip-unknown { background: #536471; }

  .move-cat-name {
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .move-cat-count {
    font-size: 11px;
    color: #536471;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
</style>
