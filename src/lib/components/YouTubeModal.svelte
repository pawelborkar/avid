<script lang="ts">
  import {
    clearSavedYouTubeApiKey,
    createYouTubeSearchProvider,
    fetchYouTubeOEmbed,
    getSavedYouTubeApiKey,
    getYouTubeThumbnailUrl,
    parseYouTubeInput,
    saveYouTubeApiKey,
    type YouTubeSearchProvider,
    type YouTubeSearchResult
  } from '../utils/youtube';
  import Icon from './Icon.svelte';

  interface Props {
    open: boolean;
    searchProvider?: YouTubeSearchProvider;
    onAddVideo: (
      meta: {
        videoId: string;
        title?: string;
        channel?: string;
        thumbnail?: string | null;
        duration?: string | number | null;
      },
      playNow: boolean
    ) => void;
    onImportPlaylist: (playlistId: string, asNewPlaylist: boolean, playlistTitle?: string) => void;
    onClose: () => void;
  }

  let { open, searchProvider, onAddVideo, onImportPlaylist, onClose }: Props = $props();

  let activeTab = $state<'link' | 'search'>('link');
  let linkInput = $state('');
  let linkBusy = $state(false);
  let linkError = $state<string | null>(null);

  let searchInput = $state('');
  let searchMode = $state<'videos' | 'playlists'>('videos');
  let searching = $state(false);
  let hasSearched = $state(false);
  let searchError = $state<string | null>(null);
  let results = $state<YouTubeSearchResult[]>([]);

  let savedApiKey = $state(getSavedYouTubeApiKey());
  let apiKeyDraft = $state(getSavedYouTubeApiKey());
  let showApiKey = $state(false);
  let showKeyPanel = $state(false);
  let showGuide = $state(false);
  let apiKeyError = $state<string | null>(null);
  let apiKeyStatus = $state<string | null>(null);

  let parsed = $derived(parseYouTubeInput(linkInput));
  let activeProvider = $derived(
    searchProvider ?? createYouTubeSearchProvider({ apiKey: savedApiKey })
  );

  // Sync saved key whenever modal opens
  $effect(() => {
    if (open) {
      const current = getSavedYouTubeApiKey();
      savedApiKey = current;
      apiKeyDraft = current;
      apiKeyError = null;
      apiKeyStatus = null;
    }
  });

  function focusOnMount(node: HTMLInputElement) {
    queueMicrotask(() => node.focus());
  }

  function clearLinkState(): void {
    linkInput = '';
    linkError = null;
  }

  async function importVideoById(videoId: string, playNow: boolean): Promise<void> {
    linkBusy = true;
    linkError = null;
    try {
      const meta = await fetchYouTubeOEmbed(videoId);
      onAddVideo(meta, playNow);
      clearLinkState();
    } finally {
      linkBusy = false;
    }
  }

  function importPlaylistById(playlistId: string, asNewPlaylist: boolean): void {
    onImportPlaylist(playlistId, asNewPlaylist);
    clearLinkState();
  }

  async function handleLinkSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const trimmed = linkInput.trim();
    if (!trimmed) return;
    linkError = null;

    if (parsed.videoId && !parsed.playlistId) {
      await importVideoById(parsed.videoId, false);
      return;
    }

    if (parsed.playlistId && !parsed.videoId) {
      importPlaylistById(parsed.playlistId, true);
      return;
    }

    if (parsed.videoId && parsed.playlistId) {
      await importVideoById(parsed.videoId, false);
      return;
    }

    linkError =
      'Not a recognized YouTube link. Paste a watch URL, youtu.be link, Shorts URL, playlist URL (?list=…), or 11-character video ID.';
  }

  async function handleSearchSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const trimmed = searchInput.trim();
    if (!trimmed) return;
    searchError = null;

    // Smart convenience: if user pastes a URL into Search, switch to Paste Link and import preview
    const detected = parseYouTubeInput(trimmed);
    if (detected.videoId || detected.playlistId) {
      linkInput = trimmed;
      linkError = null;
      activeTab = 'link';
      searchInput = '';
      return;
    }

    if (!activeProvider.isConfigured) {
      results = [];
      showKeyPanel = true;
      return;
    }

    searching = true;
    hasSearched = true;
    try {
      results = await activeProvider.search(trimmed, searchMode);
    } catch (err) {
      searchError = err instanceof Error ? err.message : 'Search failed.';
      results = [];
    } finally {
      searching = false;
    }
  }

  function handleSaveApiKey(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = apiKeyDraft.trim();
    apiKeyError = null;
    apiKeyStatus = null;

    if (!trimmed) {
      apiKeyError = 'Please paste your YouTube Data API v3 key.';
      return;
    }
    if (/\s/.test(trimmed)) {
      apiKeyError = 'API keys cannot contain spaces. Make sure you copied only the key.';
      return;
    }
    if (trimmed.length < 16) {
      apiKeyError = 'This looks too short to be a valid YouTube Data API v3 key.';
      return;
    }

    saveYouTubeApiKey(trimmed);
    savedApiKey = trimmed;
    apiKeyDraft = trimmed;
    searchError = null;
    showKeyPanel = false;
    apiKeyStatus = 'API key saved. YouTube search is now enabled.';
  }

  function handleRemoveApiKey(): void {
    clearSavedYouTubeApiKey();
    savedApiKey = '';
    apiKeyDraft = '';
    results = [];
    hasSearched = false;
    searchError = null;
    apiKeyError = null;
    apiKeyStatus = 'Saved API key removed.';
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="modal-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label="YouTube Search & Import"
    tabindex="-1"
    onclick={(e) => {
      if (e.target === e.currentTarget) onClose();
    }}
  >
    <div class="glass-panel modal-card yt-modal-card">
      <div class="modal-header">
        <div class="yt-modal-title-group">
          <span class="icon-btn yt-accent-btn" style="width:32px;height:32px;pointer-events:none;">
            <Icon name="youtube" size={17} />
          </span>
          <div>
            <h3>YouTube</h3>
            <span class="yt-modal-subtitle">Import links or search videos &amp; playlists</span>
          </div>
        </div>
        <div class="yt-header-right">
          <span class={['yt-status-pill', activeProvider.isConfigured && 'is-ready']}>
            <span class="yt-status-dot"></span>
            {activeProvider.isConfigured ? 'Search Ready' : 'Link Mode'}
          </span>
          <button type="button" class="icon-btn" aria-label="Close" onclick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
      </div>

      <div class="yt-mode-tabs" role="tablist" aria-label="YouTube import mode">
        <button
          type="button"
          class={['yt-mode-tab', activeTab === 'link' && 'active']}
          role="tab"
          aria-selected={activeTab === 'link'}
          onclick={() => (activeTab = 'link')}
        >
          <Icon name="link" size={14} />
          <span>Paste Link</span>
        </button>
        <button
          type="button"
          class={['yt-mode-tab', activeTab === 'search' && 'active']}
          role="tab"
          aria-selected={activeTab === 'search'}
          onclick={() => {
            activeTab = 'search';
            apiKeyStatus = null;
          }}
        >
          <Icon name="search" size={14} />
          <span>Search YouTube</span>
          {#if activeProvider.isConfigured}
            <span class="yt-tab-dot" title="Search enabled"></span>
          {/if}
        </button>
      </div>

      {#if activeTab === 'link'}
        <form class="yt-search-bar" onsubmit={(e) => void handleLinkSubmit(e)}>
          <div class="yt-search-input-wrap">
            <Icon name="link" size={15} />
            <input
              type="text"
              placeholder="Paste a YouTube video, Shorts, youtu.be, or playlist URL…"
              aria-label="YouTube video or playlist URL"
              bind:value={linkInput}
              oninput={() => {
                if (linkError) linkError = null;
              }}
              {@attach focusOnMount}
              autocomplete="off"
              spellcheck="false"
            />
            {#if linkInput}
              <button
                type="button"
                class="clear-search"
                aria-label="Clear link"
                onclick={clearLinkState}
              >
                <Icon name="x" size={14} />
              </button>
            {/if}
          </div>
          <button
            type="submit"
            class="btn-primary yt-submit-btn"
            disabled={linkBusy || !linkInput.trim()}
          >
            {linkBusy ? 'Adding…' : 'Import'}
          </button>
        </form>

        {#if linkError}
          <div class="yt-notice yt-notice-error" role="alert">
            <Icon name="alert" size={15} />
            <span>{linkError}</span>
          </div>
        {/if}

        {#if parsed.videoId || parsed.playlistId}
          <div class="yt-detected-card">
            <div class="yt-detected-thumb">
              {#if parsed.videoId}
                <img
                  src={getYouTubeThumbnailUrl(parsed.videoId)}
                  alt="YouTube video preview"
                  loading="lazy"
                />
              {:else}
                <Icon name="playlist" size={24} />
              {/if}
              <span class="yt-res-pill">
                {#if parsed.videoId && parsed.playlistId}
                  VIDEO + LIST
                {:else if parsed.playlistId}
                  PLAYLIST
                {:else}
                  VIDEO
                {/if}
              </span>
            </div>

            <div class="yt-detected-body">
              <div class="yt-detected-title">
                {#if parsed.videoId && parsed.playlistId}
                  Video &amp; Playlist Detected
                {:else if parsed.playlistId}
                  Playlist Link Detected
                {:else}
                  Video Link Detected
                {/if}
              </div>
              <div class="yt-detected-meta">
                {#if parsed.videoId}
                  <span>Video: <code>{parsed.videoId}</code></span>
                {/if}
                {#if parsed.playlistId}
                  <span>Playlist: <code>{parsed.playlistId.slice(0, 14)}{parsed.playlistId.length > 14 ? '…' : ''}</code></span>
                {/if}
              </div>

              <div class="yt-detected-actions">
                {#if parsed.videoId}
                  <button
                    type="button"
                    class="btn-mini primary"
                    disabled={linkBusy}
                    onclick={() => {
                      const id = parsed.videoId;
                      if (id) void importVideoById(id, true);
                    }}
                  >
                    <Icon name="play" size={11} />
                    Play Now
                  </button>
                  <button
                    type="button"
                    class="btn-mini"
                    disabled={linkBusy}
                    onclick={() => {
                      const id = parsed.videoId;
                      if (id) void importVideoById(id, false);
                    }}
                  >
                    Add to Queue
                  </button>
                {/if}
                {#if parsed.playlistId}
                  <button
                    type="button"
                    class={['btn-mini', !parsed.videoId && 'primary']}
                    disabled={linkBusy}
                    onclick={() => {
                      const pid = parsed.playlistId;
                      if (pid) importPlaylistById(pid, true);
                    }}
                  >
                    Import as Playlist
                  </button>
                  <button
                    type="button"
                    class="btn-mini"
                    disabled={linkBusy}
                    onclick={() => {
                      const pid = parsed.playlistId;
                      if (pid) importPlaylistById(pid, false);
                    }}
                  >
                    Add to Current
                  </button>
                {/if}
              </div>
            </div>
          </div>
        {:else if !linkInput.trim()}
          <div class="yt-formats-card">
            <div class="yt-formats-heading">Supported links — no API key needed</div>
            <div class="yt-chips">
              <span class="yt-chip-static">youtube.com/watch?v=…</span>
              <span class="yt-chip-static">youtu.be/…</span>
              <span class="yt-chip-static">youtube.com/shorts/…</span>
              <span class="yt-chip-static">playlist?list=…</span>
              <span class="yt-chip-static">11-char Video ID</span>
            </div>
            <div class="yt-formats-footer">
              <span>Want to search by keyword instead?</span>
              <button
                type="button"
                class="yt-text-link"
                onclick={() => (activeTab = 'search')}
              >
                {activeProvider.isConfigured ? 'Open Search →' : 'Enable Search with API key →'}
              </button>
            </div>
          </div>
        {/if}
      {:else}
        {#if !activeProvider.isConfigured}
          <div class="yt-setup-card">
            <div class="yt-setup-header">
              <span class="yt-setup-icon">
                <Icon name="key" size={16} />
              </span>
              <div>
                <div class="yt-setup-title">Enable YouTube Search</div>
                <div class="yt-setup-desc">
                  Paste a free YouTube Data API v3 key to search videos and playlists right here.
                </div>
              </div>
            </div>

            <form class="yt-key-form" onsubmit={handleSaveApiKey}>
              <div class="yt-search-input-wrap yt-key-input-wrap">
                <Icon name="key" size={14} />
                <input
                  type={showApiKey ? 'text' : 'password'}
                  placeholder="Paste API key (e.g. AIzaSy…)"
                  aria-label="YouTube Data API v3 key"
                  bind:value={apiKeyDraft}
                  oninput={() => {
                    if (apiKeyError) apiKeyError = null;
                  }}
                  {@attach focusOnMount}
                  autocomplete="off"
                  spellcheck="false"
                />
                <button
                  type="button"
                  class="clear-search"
                  aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                  onclick={() => (showApiKey = !showApiKey)}
                >
                  <Icon name={showApiKey ? 'eye-off' : 'eye'} size={14} />
                </button>
              </div>
              <button type="submit" class="btn-primary yt-submit-btn">Save Key</button>
            </form>

            {#if apiKeyError}
              <div class="yt-notice yt-notice-error" role="alert">
                <Icon name="alert" size={14} />
                <span>{apiKeyError}</span>
              </div>
            {/if}

            <div class="yt-privacy-note">
              <Icon name="lock" size={12} />
              <span>Stored locally in your browser only. Sent directly to Google's YouTube Data API.</span>
            </div>

            <div class="yt-guide-card">
              <div class="yt-guide-header">
                <span>How to create a free API key</span>
                <a
                  href="https://console.cloud.google.com/apis/library/youtube.googleapis.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="yt-guide-ext"
                >
                  Open Console
                  <Icon name="external" size={12} />
                </a>
              </div>
              <ol class="yt-guide-steps">
                <li>
                  <span class="yt-step-num">1</span>
                  <span>
                    Sign in to
                    <a
                      href="https://console.cloud.google.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="yt-inline-link"
                    >Google Cloud Console</a>
                    and create or select a project.
                  </span>
                </li>
                <li>
                  <span class="yt-step-num">2</span>
                  <span>
                    Go to <strong>APIs &amp; Services → Library</strong>, search for
                    <strong>YouTube Data API v3</strong>, and click <strong>Enable</strong>.
                  </span>
                </li>
                <li>
                  <span class="yt-step-num">3</span>
                  <span>
                    Go to <strong>APIs &amp; Services → Credentials</strong>, click
                    <strong>+ Create Credentials → API key</strong>.
                  </span>
                </li>
                <li>
                  <span class="yt-step-num">4</span>
                  <span>Copy the generated key, paste it above, and click <strong>Save Key</strong>.</span>
                </li>
              </ol>
              <div class="yt-guide-tip">
                Free tier gives <strong>10,000 units/day</strong> (~100 searches). Tip: restrict the key to <em>YouTube Data API v3</em> in Google Cloud.
              </div>
            </div>

            <div class="yt-setup-footer">
              <span>Don't want to set up an API key?</span>
              <button
                type="button"
                class="yt-text-link"
                onclick={() => (activeTab = 'link')}
              >
                ← Paste a link instead
              </button>
            </div>
          </div>
        {:else}
          <form class="yt-search-bar" onsubmit={(e) => void handleSearchSubmit(e)}>
            <div class="yt-search-input-wrap">
              <Icon name="search" size={15} />
              <input
                type="text"
                placeholder={searchMode === 'playlists'
                  ? 'Search YouTube playlists…'
                  : 'Search YouTube videos…'}
                aria-label="Search YouTube"
                bind:value={searchInput}
                oninput={() => {
                  if (searchError) searchError = null;
                }}
                {@attach focusOnMount}
                autocomplete="off"
              />
              {#if searchInput}
                <button
                  type="button"
                  class="clear-search"
                  aria-label="Clear search"
                  onclick={() => {
                    searchInput = '';
                    searchError = null;
                  }}
                >
                  <Icon name="x" size={14} />
                </button>
              {/if}
            </div>
            <button
              type="submit"
              class="btn-primary yt-submit-btn"
              disabled={searching || !searchInput.trim()}
            >
              {searching ? 'Searching…' : 'Search'}
            </button>
          </form>

          <div class="yt-toolbar-row">
            <div class="yt-segment" role="tablist" aria-label="Search type">
              <button
                type="button"
                class={['yt-seg-btn', searchMode === 'videos' && 'active']}
                role="tab"
                aria-selected={searchMode === 'videos'}
                onclick={() => (searchMode = 'videos')}
              >
                Videos
              </button>
              <button
                type="button"
                class={['yt-seg-btn', searchMode === 'playlists' && 'active']}
                role="tab"
                aria-selected={searchMode === 'playlists'}
                onclick={() => (searchMode = 'playlists')}
              >
                Playlists
              </button>
            </div>
            <div class="yt-toolbar-right">
              <span class="yt-provider-label">{activeProvider.providerLabel}</span>
              {#if !searchProvider}
                <button
                  type="button"
                  class={['yt-key-toggle-btn', showKeyPanel && 'active']}
                  onclick={() => {
                    showKeyPanel = !showKeyPanel;
                    apiKeyStatus = null;
                  }}
                >
                  <Icon name="key" size={12} />
                  <span>API Key</span>
                </button>
              {/if}
            </div>
          </div>

          {#if apiKeyStatus}
            <div class="yt-notice yt-notice-success" role="status">
              <Icon name="check" size={14} />
              <span>{apiKeyStatus}</span>
            </div>
          {/if}

          {#if showKeyPanel && !searchProvider}
            <div class="yt-key-drawer">
              <form class="yt-key-form" onsubmit={handleSaveApiKey}>
                <div class="yt-search-input-wrap yt-key-input-wrap">
                  <Icon name="key" size={14} />
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    placeholder="Paste YouTube Data API v3 key…"
                    aria-label="Update YouTube Data API v3 key"
                    bind:value={apiKeyDraft}
                    oninput={() => {
                      if (apiKeyError) apiKeyError = null;
                    }}
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <button
                    type="button"
                    class="clear-search"
                    aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                    onclick={() => (showApiKey = !showApiKey)}
                  >
                    <Icon name={showApiKey ? 'eye-off' : 'eye'} size={14} />
                  </button>
                </div>
                <button type="submit" class="btn-mini primary" style="padding:8px 12px;">
                  Save
                </button>
                {#if savedApiKey}
                  <button
                    type="button"
                    class="btn-mini danger-subtle"
                    style="padding:8px 10px;"
                    onclick={handleRemoveApiKey}
                  >
                    Remove
                  </button>
                {/if}
              </form>

              {#if apiKeyError}
                <div class="yt-notice yt-notice-error" role="alert">
                  <Icon name="alert" size={14} />
                  <span>{apiKeyError}</span>
                </div>
              {/if}

              <button
                type="button"
                class="yt-guide-accordion-toggle"
                onclick={() => (showGuide = !showGuide)}
              >
                <span>{showGuide ? 'Hide setup guide' : 'How to create or manage your API key'}</span>
                <span class={['yt-chevron', showGuide && 'is-open']}>
                  <Icon name="chevron-down" size={14} />
                </span>
              </button>

              {#if showGuide}
                <ol class="yt-guide-steps yt-guide-steps-compact">
                  <li>
                    <span class="yt-step-num">1</span>
                    <span>
                      Open
                      <a
                        href="https://console.cloud.google.com/"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="yt-inline-link"
                      >Google Cloud Console</a>
                      and select a project.
                    </span>
                  </li>
                  <li>
                    <span class="yt-step-num">2</span>
                    <span>Enable <strong>YouTube Data API v3</strong> under <strong>APIs &amp; Services → Library</strong>.</span>
                  </li>
                  <li>
                    <span class="yt-step-num">3</span>
                    <span>Create an API key under <strong>APIs &amp; Services → Credentials</strong>.</span>
                  </li>
                  <li>
                    <span class="yt-step-num">4</span>
                    <span>Paste the key above and click <strong>Save</strong>.</span>
                  </li>
                </ol>
              {/if}
            </div>
          {/if}

          {#if searchError}
            <div class="yt-notice yt-notice-error" role="alert">
              <Icon name="alert" size={15} />
              <div class="yt-error-body">
                <span>{searchError}</span>
                {#if !searchProvider}
                  <button
                    type="button"
                    class="yt-text-link"
                    onclick={() => (showKeyPanel = true)}
                  >
                    Update API Key →
                  </button>
                {/if}
              </div>
            </div>
          {/if}

          <div class="yt-results-list">
            {#if searching}
              <div class="yt-empty-state">Searching YouTube…</div>
            {:else if results.length > 0}
              {#each results as res (res.videoId ?? res.playlistId ?? res.title)}
                <div class="yt-result-card">
                  <div class="yt-res-thumb">
                    {#if res.thumbnail}
                      <img src={res.thumbnail} alt="" loading="lazy" />
                    {:else}
                      <Icon name="youtube" size={20} />
                    {/if}
                    {#if res.duration}
                      <span class="yt-res-pill">{res.duration}</span>
                    {:else if res.countLabel}
                      <span class="yt-res-pill">{res.countLabel}</span>
                    {/if}
                  </div>
                  <div class="yt-res-info">
                    <div class="yt-res-title">{res.title}</div>
                    <div class="yt-res-meta">{res.channel}</div>
                  </div>
                  <div class="yt-res-actions">
                    {#if res.type === 'playlist' && res.playlistId}
                      <button
                        type="button"
                        class="btn-mini primary"
                        onclick={() =>
                          res.playlistId && onImportPlaylist(res.playlistId, true, res.title)}
                      >
                        Import
                      </button>
                    {:else if res.videoId}
                      <button
                        type="button"
                        class="btn-mini primary"
                        onclick={() =>
                          res.videoId &&
                          onAddVideo(
                            {
                              videoId: res.videoId,
                              title: res.title,
                              channel: res.channel,
                              thumbnail: res.thumbnail,
                              duration: res.duration
                            },
                            true
                          )}
                      >
                        Play
                      </button>
                      <button
                        type="button"
                        class="btn-mini"
                        onclick={() =>
                          res.videoId &&
                          onAddVideo(
                            {
                              videoId: res.videoId,
                              title: res.title,
                              channel: res.channel,
                              thumbnail: res.thumbnail,
                              duration: res.duration
                            },
                            false
                          )}
                      >
                        Add
                      </button>
                    {/if}
                  </div>
                </div>
              {/each}
            {:else if hasSearched && !searchError}
              <div class="yt-empty-state">No results found. Try a different keyword.</div>
            {/if}
          </div>
        {/if}
      {/if}
    </div>
  </div>
{/if}
