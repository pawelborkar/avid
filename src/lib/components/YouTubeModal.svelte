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

  let input = $state('');
  let searchMode = $state<'videos' | 'playlists'>('videos');
  let busy = $state(false);
  let hasSearched = $state(false);
  let errorMsg = $state<string | null>(null);
  let statusMsg = $state<string | null>(null);
  let results = $state<YouTubeSearchResult[]>([]);

  let savedApiKey = $state(getSavedYouTubeApiKey());
  let apiKeyModalOpen = $state(false);
  let apiKeyDraft = $state('');
  let showApiKey = $state(false);
  let apiKeyError = $state<string | null>(null);

  let parsed = $derived(parseYouTubeInput(input));
  let isLinkInput = $derived(Boolean(parsed.videoId || parsed.playlistId));
  let activeProvider = $derived(
    searchProvider ?? createYouTubeSearchProvider({ apiKey: savedApiKey })
  );

  // Sync saved cookie API key whenever modal opens
  $effect(() => {
    if (open) {
      savedApiKey = getSavedYouTubeApiKey();
      errorMsg = null;
      statusMsg = null;
    } else {
      apiKeyModalOpen = false;
      apiKeyError = null;
      showApiKey = false;
    }
  });

  function focusOnMount(node: HTMLInputElement) {
    queueMicrotask(() => node.focus());
  }

  function openApiKeyModal(): void {
    const current = getSavedYouTubeApiKey();
    savedApiKey = current;
    apiKeyDraft = current;
    apiKeyError = null;
    showApiKey = false;
    apiKeyModalOpen = true;
  }

  function closeApiKeyModal(): void {
    apiKeyModalOpen = false;
    apiKeyError = null;
    showApiKey = false;
  }

  function clearInput(): void {
    input = '';
    errorMsg = null;
    results = [];
    hasSearched = false;
  }

  async function importVideoById(videoId: string, playNow: boolean): Promise<void> {
    busy = true;
    errorMsg = null;
    statusMsg = null;
    try {
      const meta = await fetchYouTubeOEmbed(videoId);
      onAddVideo(meta, playNow);
      clearInput();
    } finally {
      busy = false;
    }
  }

  function importPlaylistById(playlistId: string, asNewPlaylist: boolean): void {
    statusMsg = null;
    onImportPlaylist(playlistId, asNewPlaylist);
    clearInput();
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    errorMsg = null;
    statusMsg = null;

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

    // Retrieve latest API key from cookie whenever search is triggered
    const cookieKey = getSavedYouTubeApiKey();
    if (cookieKey !== savedApiKey) {
      savedApiKey = cookieKey;
    }
    const provider = searchProvider ?? createYouTubeSearchProvider({ apiKey: cookieKey });

    if (!provider.isConfigured) {
      results = [];
      hasSearched = false;
      openApiKeyModal();
      return;
    }

    busy = true;
    hasSearched = true;
    try {
      results = await provider.search(trimmed, searchMode);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Search failed.';
      results = [];
    } finally {
      busy = false;
    }
  }

  function handleSaveApiKey(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = apiKeyDraft.trim();
    apiKeyError = null;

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
    savedApiKey = getSavedYouTubeApiKey();
    errorMsg = null;
    statusMsg = 'YouTube Search enabled.';
    closeApiKeyModal();
  }

  function handleRemoveApiKey(): void {
    clearSavedYouTubeApiKey();
    savedApiKey = '';
    apiKeyDraft = '';
    results = [];
    hasSearched = false;
    errorMsg = null;
    apiKeyError = null;
    statusMsg = 'Saved API key removed.';
    closeApiKeyModal();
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
            <span class="yt-modal-subtitle">
              {activeProvider.isConfigured
                ? 'Paste a link or search videos & playlists'
                : 'Paste a video or playlist link to import'}
            </span>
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

      <form class="yt-search-bar" onsubmit={(e) => void handleSubmit(e)}>
        <div class="yt-search-input-wrap">
          <Icon name={activeProvider.isConfigured && !isLinkInput ? 'search' : 'link'} size={15} />
          <input
            type="text"
            placeholder={activeProvider.isConfigured
              ? 'Paste a YouTube link or search videos & playlists…'
              : 'Paste a YouTube video, Shorts, youtu.be, or playlist URL…'}
            aria-label="YouTube URL or search query"
            bind:value={input}
            oninput={() => {
              if (errorMsg) errorMsg = null;
              if (statusMsg) statusMsg = null;
            }}
            {@attach focusOnMount}
            autocomplete="off"
            spellcheck="false"
          />
          {#if input}
            <button
              type="button"
              class="clear-search"
              aria-label="Clear input"
              onclick={clearInput}
            >
              <Icon name="x" size={14} />
            </button>
          {/if}
        </div>
        <button
          type="submit"
          class="btn-primary yt-submit-btn"
          disabled={busy || !input.trim()}
        >
          {#if busy}
            {isLinkInput ? 'Adding…' : 'Searching…'}
          {:else if isLinkInput || !activeProvider.isConfigured}
            Import
          {:else}
            Search
          {/if}
        </button>
      </form>

      {#if statusMsg}
        <div class="yt-notice yt-notice-success" role="status">
          <Icon name="check" size={14} />
          <span>{statusMsg}</span>
        </div>
      {/if}

      {#if errorMsg}
        <div class="yt-notice yt-notice-error" role="alert">
          <Icon name="alert" size={15} />
          <div class="yt-error-body">
            <span>{errorMsg}</span>
            {#if !searchProvider}
              <button type="button" class="yt-text-link" onclick={openApiKeyModal}>
                Update API Key →
              </button>
            {/if}
          </div>
        </div>
      {/if}

      {#if isLinkInput}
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
                <span>
                  Playlist:
                  <code>{parsed.playlistId.slice(0, 14)}{parsed.playlistId.length > 14 ? '…' : ''}</code>
                </span>
              {/if}
            </div>

            <div class="yt-detected-actions">
              {#if parsed.videoId}
                <button
                  type="button"
                  class="btn-mini primary"
                  disabled={busy}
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
                  disabled={busy}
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
                  disabled={busy}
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
                  disabled={busy}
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
      {/if}

      {#if activeProvider.isConfigured && !isLinkInput}
        {#if busy}
          <div class="yt-empty-state">Searching YouTube…</div>
        {:else if results.length > 0}
          <div class="yt-results-list">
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
          </div>
        {:else if hasSearched && !errorMsg}
          <div class="yt-empty-state">No results found. Try a different keyword.</div>
        {/if}
      {/if}

      <div class="yt-bottom-bar">
        {#if activeProvider.isConfigured}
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
              <button type="button" class="yt-key-toggle-btn" onclick={openApiKeyModal}>
                <Icon name="key" size={12} />
                <span>API Key</span>
              </button>
            {/if}
          </div>
        {:else}
          <button type="button" class="yt-enable-search-btn" onclick={openApiKeyModal}>
            <Icon name="key" size={14} />
            <span>Enable YouTube Search</span>
          </button>
        {/if}
      </div>
    </div>
  </div>

  {#if apiKeyModalOpen}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
      class="modal-backdrop yt-key-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="YouTube API Key"
      tabindex="-1"
      onclick={(e) => {
        if (e.target === e.currentTarget) closeApiKeyModal();
      }}
    >
      <div class="glass-panel modal-card yt-key-modal-card">
        <div class="modal-header">
          <div class="yt-modal-title-group">
            <span class="yt-setup-icon">
              <Icon name="key" size={16} />
            </span>
            <div>
              <h3>YouTube API Key</h3>
              <span class="yt-modal-subtitle">Enable keyword search for videos &amp; playlists</span>
            </div>
          </div>
          <button type="button" class="icon-btn" aria-label="Close API key modal" onclick={closeApiKeyModal}>
            <Icon name="x" size={16} />
          </button>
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

        <div class="yt-guide-card">
          <div class="yt-guide-header">
            <span>How to create a free API key</span>
          </div>
          <ol class="yt-guide-steps">
            <li>
              <span class="yt-step-num">1</span>
              <span>
                Open
                <a
                  href="https://console.cloud.google.com/marketplace/product/google/youtube.googleapis.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="yt-guide-ext yt-guide-inline-btn"
                >
                  <span>YouTube Data API v3</span>
                  <Icon name="external" size={11} />
                </a>
                and click <strong>Enable</strong> (sign in if prompted).
              </span>
            </li>
            <li>
              <span class="yt-step-num">2</span>
              <span>Click <strong>Manage</strong>.</span>
            </li>
            <li>
              <span class="yt-step-num">3</span>
              <span>Click <strong>Credentials</strong> in the left sidebar.</span>
            </li>
            <li>
              <span class="yt-step-num">4</span>
              <span>Click <strong>Create Credentials</strong> at the top and choose <strong>API key</strong>.</span>
            </li>
            <li>
              <span class="yt-step-num">5</span>
              <span>Select the <strong>API restrictions</strong> dropdown, scroll down, and choose <strong>YouTube Data API v3</strong>.</span>
            </li>
            <li>
              <span class="yt-step-num">6</span>
              <span>Scroll down and hit <strong>Create</strong>.</span>
            </li>
            <li>
              <span class="yt-step-num">7</span>
              <span>Copy the key, paste it in the box above, and hit <strong>Save Key</strong>.</span>
            </li>
          </ol>
          <div class="yt-guide-tip">
            Free tier gives <strong>10,000 units/day</strong> (~100 searches).
          </div>
        </div>

        {#if savedApiKey}
          <div class="modal-footer">
            <span class="yt-provider-label">API key is saved.</span>
            <button type="button" class="btn-mini danger-subtle" onclick={handleRemoveApiKey}>
              Remove Key
            </button>
          </div>
        {/if}
      </div>
    </div>
  {/if}
{/if}
