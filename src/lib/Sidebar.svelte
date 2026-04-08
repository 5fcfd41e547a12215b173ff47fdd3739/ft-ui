<script lang="ts">
  export type AppView = 'home' | 'categories' | 'filter';

  let {
    activeView = $bindable<AppView>('home'),
  }: {
    activeView: AppView;
  } = $props();
</script>

<nav class="sidebar">
  <div class="sidebar-logo">
    <svg viewBox="0 0 24 24" class="logo-icon" aria-hidden="true">
      <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-4.714-6.231-5.401 6.231H2.748l7.73-8.835L2.018 2.25H8.08l4.253 5.622 5.911-5.622zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77z" fill="currentColor"/>
    </svg>
  </div>

  <ul class="nav-items">
    <li>
      <button
        class="nav-btn"
        class:nav-btn-active={activeView === 'home'}
        onclick={() => (activeView = 'home')}
        title="Home"
        aria-label="Home"
      >
        <svg viewBox="0 0 24 24" class="nav-icon" aria-hidden="true">
          {#if activeView === 'home'}
            <!-- Filled home -->
            <path d="M12 1.696L.622 8.807l1.06 1.696L3 9.679V19.5C3 20.881 4.119 22 5.5 22h13c1.381 0 2.5-1.119 2.5-2.5V9.679l1.318.824 1.06-1.696L12 1.696zM12 16.5c-1.933 0-3.5-1.567-3.5-3.5s1.567-3.5 3.5-3.5 3.5 1.567 3.5 3.5-1.567 3.5-3.5 3.5z" fill="currentColor"/>
          {:else}
            <!-- Outline home -->
            <path d="M12 1.696L.622 8.807l1.06 1.696L3 9.679V19.5C3 20.881 4.119 22 5.5 22h13c1.381 0 2.5-1.119 2.5-2.5V9.679l1.318.824 1.06-1.696L12 1.696zM12 3.978l8 5V19.5c0 .276-.224.5-.5.5H15v-6H9v6H5.5c-.276 0-.5-.224-.5-.5v-10.5l7-5z" fill="currentColor"/>
          {/if}
        </svg>
        <span class="nav-label">Home</span>
      </button>
    </li>

    <li>
      <button
        class="nav-btn"
        class:nav-btn-active={activeView === 'categories'}
        onclick={() => (activeView = 'categories')}
        title="Categories"
        aria-label="Categories"
      >
        <svg viewBox="0 0 24 24" class="nav-icon" aria-hidden="true">
          {#if activeView === 'categories'}
            <path d="M20.59 12l-7.45-7.45A2 2 0 0011.72 4H4a2 2 0 00-2 2v7.72a2 2 0 00.59 1.42l7.45 7.45a2 2 0 002.84 0l7.72-7.72a2 2 0 000-2.87zM7.5 9a1.5 1.5 0 110-3 1.5 1.5 0 010 3z" fill="currentColor"/>
          {:else}
            <path d="M20.59 12l-7.45-7.45A2 2 0 0011.72 4H4a2 2 0 00-2 2v7.72a2 2 0 00.59 1.42l7.45 7.45a2 2 0 002.84 0l7.72-7.72a2 2 0 000-2.87zM4 6h7.72l7.45 7.45-7.72 7.72L4 13.72V6zm3.5 1a1.5 1.5 0 100 3 1.5 1.5 0 000-3z" fill="currentColor"/>
          {/if}
        </svg>
        <span class="nav-label">Categories</span>
      </button>
    </li>

    <li>
      <button
        class="nav-btn"
        class:nav-btn-active={activeView === 'filter'}
        onclick={() => (activeView = 'filter')}
        title="Filter"
        aria-label="Filter"
      >
        <!-- Swipe / cards icon -->
        <svg viewBox="0 0 24 24" class="nav-icon" aria-hidden="true">
          {#if activeView === 'filter'}
            <path d="M4 3h16a1 1 0 0 1 1 1v3a1 1 0 0 1-.293.707L14 14.414V21a1 1 0 0 1-1.447.894l-4-2A1 1 0 0 1 8 19v-4.586L3.293 7.707A1 1 0 0 1 3 7V4a1 1 0 0 1 1-1z" fill="currentColor"/>
          {:else}
            <path d="M4 3h16a1 1 0 0 1 1 1v3a1 1 0 0 1-.293.707L14 14.414V21a1 1 0 0 1-1.447.894l-4-2A1 1 0 0 1 8 19v-4.586L3.293 7.707A1 1 0 0 1 3 7V4a1 1 0 0 1 1-1zm1 2v1.586l6.707 6.707c.188.188.293.442.293.707V18.382l2 1V14c0-.265.105-.52.293-.707L19 6.586V5H5z" fill="currentColor"/>
          {/if}
        </svg>
        <span class="nav-label">Filter</span>
      </button>
    </li>
  </ul>
</nav>

<style>
  .sidebar {
    position: fixed;
    left: 0;
    top: 0;
    height: 100vh;
    width: 72px;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px 0;
    border-right: 1px solid #2f3336;
    background: #000;
    z-index: 100;
    gap: 4px;
  }

  /* Wider label sidebar on larger screens */
  @media (min-width: 1024px) {
    .sidebar {
      width: 220px;
      align-items: flex-start;
      padding: 8px 12px;
    }
  }

  .sidebar-logo {
    width: 48px;
    height: 48px;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 4px;
    border-radius: 9999px;
    transition: background-color 0.15s;
    flex-shrink: 0;
  }
  .sidebar-logo:hover {
    background: rgba(231, 233, 234, 0.08);
  }
  .logo-icon {
    width: 24px;
    height: 24px;
    color: #e7e9ea;
  }

  .nav-items {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
  }

  .nav-btn {
    display: flex;
    align-items: center;
    gap: 16px;
    width: 100%;
    background: none;
    border: none;
    cursor: pointer;
    padding: 12px;
    border-radius: 9999px;
    color: #e7e9ea;
    transition: background-color 0.15s;
    white-space: nowrap;
  }
  .nav-btn:hover {
    background: rgba(231, 233, 234, 0.08);
  }

  .nav-icon {
    width: 26px;
    height: 26px;
    flex-shrink: 0;
    color: #e7e9ea;
  }
  .nav-btn-active .nav-icon {
    color: #e7e9ea;
  }

  .nav-label {
    font-size: 19px;
    font-weight: 400;
    color: #e7e9ea;
    display: none;
  }
  .nav-btn-active .nav-label {
    font-weight: 700;
  }

  @media (min-width: 1024px) {
    .nav-label {
      display: block;
    }
  }
</style>
