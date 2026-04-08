<script lang="ts">
  let {
    value = $bindable(''),
    placeholder = 'Search bookmarks',
    onsearch,
  }: {
    value?: string;
    placeholder?: string;
    onsearch?: (query: string) => void;
  } = $props();

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      onsearch?.(value);
    }
  }
</script>

<div class="search-bar">
  <svg viewBox="0 0 24 24" class="search-icon">
    <path d="M10.25 3.75c-3.59 0-6.5 2.91-6.5 6.5s2.91 6.5 6.5 6.5c1.795 0 3.419-.726 4.596-1.904 1.178-1.177 1.904-2.801 1.904-4.596 0-3.59-2.91-6.5-6.5-6.5zm-8.5 6.5c0-4.694 3.806-8.5 8.5-8.5s8.5 3.806 8.5 8.5c0 1.986-.682 3.815-1.824 5.262l4.781 4.781-1.414 1.414-4.781-4.781c-1.447 1.142-3.276 1.824-5.262 1.824-4.694 0-8.5-3.806-8.5-8.5z" fill="currentColor"/>
  </svg>
  <input
    type="text"
    bind:value
    onkeydown={handleKeydown}
    {placeholder}
  />
  {#if value}
    <button class="clear-btn" onclick={() => { value = ''; onsearch?.(''); }}>✕</button>
  {/if}
</div>

<style>
  .search-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    background: #202327;
    border: 1px solid #2f3336;
    border-radius: 9999px;
    padding: 8px 16px;
    transition: border-color 0.15s;
  }
  .search-bar:focus-within {
    border-color: #1d9bf0;
    background: transparent;
  }
  .search-icon {
    width: 18px;
    height: 18px;
    color: #71767b;
    flex-shrink: 0;
  }
  .search-bar:focus-within .search-icon {
    color: #1d9bf0;
  }
  input {
    flex: 1;
    background: none;
    border: none;
    outline: none;
    color: #e7e9ea;
    font-size: 15px;
    font-family: inherit;
  }
  input::placeholder {
    color: #71767b;
  }
  .clear-btn {
    background: #1d9bf0;
    border: none;
    color: #000;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    font-size: 12px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
</style>
