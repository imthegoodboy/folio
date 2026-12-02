/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** FolioMarket address (0x…), used when @folio/core does not provide one. */
  readonly VITE_FOLIO_MARKET?: string;
  /** Block FolioMarket was deployed in, used to start event scans. */
  readonly VITE_FOLIO_DEPLOY_BLOCK?: string;
  /** Public base URL of the Vercel Blob store, e.g. https://xyz.public.blob.vercel-storage.com */
  readonly VITE_BLOB_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** Re-exports @folio/core when the package entry exists (see vite.config.ts). */
declare module "virtual:folio-core" {}
