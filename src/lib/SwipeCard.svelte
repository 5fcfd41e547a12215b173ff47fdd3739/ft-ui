<script lang="ts">
  /**
   * SwipeCard — drag-to-swipe gesture wrapper (Svelte 5 runes mode).
   *
   * Props:
   *   onswipe({ direction, zoneIndex, relativeY }) — fired when card commits
   *   ondragupdate({ dx, dy, acceptProgress, rejectProgress }) — fired on every
   *     pointer move and on snap-back so the parent can drive zone highlighting
   *   disabled     — block interaction
   *   categoryMode — whether zone resolution is active
   *   zoneCount    — how many zones per side (used for zone index math)
   *
   * Programmatic API:
   *   triggerSwipe(dir, zoneIndex?) — called by parent for button / keyboard
   */

  interface SwipeEvent {
    direction: 'left' | 'right';
    zoneIndex: number;
    relativeY: number;
  }

  interface DragUpdate {
    dx: number;
    dy: number;
    clientY: number;      // raw pointer Y — for zone highlighting in parent
    acceptProgress: number;
    rejectProgress: number;
  }

  let {
    onswipe,
    ondragupdate,
    disabled          = false,
    categoryMode      = false,
    rejectZoneCount   = 1,
    acceptZoneCount   = 1,
    children,
  }: {
    onswipe?:         (e: SwipeEvent)   => void;
    ondragupdate?:    (u: DragUpdate)   => void;
    disabled?:        boolean;
    categoryMode?:    boolean;
    rejectZoneCount?: number;
    acceptZoneCount?: number;
    children?:        import('svelte').Snippet;
  } = $props();

  // ── Internal drag state ───────────────────────────────────────────────
  let dx       = $state(0);
  let dy       = $state(0);
  let dragging = $state(false);

  let startX         = 0;
  let startY         = 0;
  let releaseClientY = 0;
  let didDrag        = false;   // true once pointer moves past slop
  let cardEl: HTMLDivElement;

  const THRESHOLD  = 100;
  const MAX_ROT    = 18;
  const CLICK_SLOP = 6;   // px — movement under this is still a tap

  function acceptProgress(d: number) { return Math.min(Math.max( d / THRESHOLD, 0), 1); }
  function rejectProgress(d: number) { return Math.min(Math.max(-d / THRESHOLD, 0), 1); }

  function emitDrag() {
    ondragupdate?.({
      dx,
      dy,
      clientY: releaseClientY,
      acceptProgress: acceptProgress(dx),
      rejectProgress: rejectProgress(dx),
    });
  }

  // ── Visuals ───────────────────────────────────────────────────────────
  let rotation    = $derived((dx / THRESHOLD) * MAX_ROT);
  let cardOpacity = $derived(1 - Math.min(Math.abs(dx) / (THRESHOLD * 2.5), 0.6));

  // ── Fly-out ───────────────────────────────────────────────────────────
  let flyingOut = $state(false);

  function flyOut(dir: 'left' | 'right', zoneIdx: number, relY: number) {
    flyingOut = true;
    dx = dir === 'right' ? window.innerWidth * 1.3 : -window.innerWidth * 1.3;
    dy = 0;
    emitDrag();
    setTimeout(() => {
      flyingOut = false;
      dx = 0;
      dy = 0;
      emitDrag();
      onswipe?.({ direction: dir, zoneIndex: zoneIdx, relativeY: relY });
    }, 300);
  }

  // ── Zone resolution ───────────────────────────────────────────────────
  function resolveZone(clientY: number, dir: 'left' | 'right'): { zoneIndex: number; relativeY: number } {
    const count = dir === 'left' ? rejectZoneCount : acceptZoneCount;
    if (!categoryMode || count <= 1) return { zoneIndex: 0, relativeY: 0.5 };
    const areaEl = cardEl.closest<HTMLElement>('.card-area') ?? document.documentElement;
    const rect   = areaEl.getBoundingClientRect();
    const relY   = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { zoneIndex: Math.min(Math.floor(relY * count), count - 1), relativeY: relY };
  }

  // ── Pointer events ────────────────────────────────────────────────────
  function onPointerDown(e: PointerEvent) {
    if (disabled || flyingOut) return;
    dragging       = true;
    didDrag        = false;
    startX         = e.clientX;
    startY         = e.clientY;
    releaseClientY = e.clientY;
    cardEl.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    dx = e.clientX - startX;
    dy = e.clientY - startY;
    releaseClientY = e.clientY;
    if (!didDrag && (Math.abs(dx) > CLICK_SLOP || Math.abs(dy) > CLICK_SLOP)) {
      didDrag = true;
    }
    emitDrag();
  }

  function onPointerUp(_e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    if (Math.abs(dx) >= THRESHOLD) {
      const dir = dx > 0 ? 'right' : 'left';
      const { zoneIndex, relativeY } = resolveZone(releaseClientY, dir);
      flyOut(dir, zoneIndex, relativeY);
    } else {
      dx = 0;
      dy = 0;
      emitDrag();
    }
  }

  function onClick(e: MouseEvent) {
    // Suppress the click that the browser fires after a drag release.
    // Any movement beyond CLICK_SLOP counts as a drag, not a tap.
    if (didDrag) {
      e.stopPropagation();
      e.preventDefault();
      didDrag = false;
    }
  }

  // ── Programmatic trigger (buttons / keyboard) ─────────────────────────
  export function triggerSwipe(dir: 'left' | 'right', zoneIndex = 0) {
    if (disabled || flyingOut) return;
    flyOut(dir, zoneIndex, 0.5);
  }

  // ── CSS ───────────────────────────────────────────────────────────────
  const transform = $derived(
    `translate(${dx}px, ${dy}px) rotate(${rotation}deg)`
  );
  const transition = $derived(
    flyingOut || (!dragging && (dx !== 0 || dy !== 0))
      ? 'transform 0.3s cubic-bezier(0.25, 0.46, 0.45, 0.94), opacity 0.3s ease'
      : dragging
        ? 'none'
        : 'transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1)'
  );
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
  bind:this={cardEl}
  class="swipe-card"
  class:is-dragging={dragging}
  style:transform
  style:transition
  style:opacity={cardOpacity}
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
  onclick={onClick}
  tabindex="0"
  role="article"
>
  {@render children?.()}
</div>

<style>
  .swipe-card {
    position: relative;
    cursor: grab;
    user-select: none;
    touch-action: none;
    border-radius: 16px;
    will-change: transform;
    outline: none;
    z-index: 2;
  }
  .swipe-card:focus-visible {
    box-shadow: 0 0 0 2px #1d9bf0;
  }
  .swipe-card.is-dragging {
    cursor: grabbing;
  }
</style>
