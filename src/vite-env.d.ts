/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_YOUTUBE_API_KEY?: string;
  readonly VITE_YOUTUBE_SEARCH_PROXY?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
