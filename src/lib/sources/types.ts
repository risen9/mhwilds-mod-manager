import type { InstallMeta, ProviderId } from "../api";

export interface ModSummary {
  source: ProviderId;
  id: number;
  name: string;
  author: string;
  summary: string;
  thumbnail?: string;
  category: string;
  likes: number;
  downloads?: number;
  views?: number;
  updatedAt: number; // ms epoch
  createdAt?: number; // ms epoch
  adult: boolean;
  url: string;
}

export interface ModFile {
  id: number;
  name: string;
  version: string;
  size: number;
  description: string;
  uploadedAt: number;
  /** Main/primary file the UI should suggest first. */
  primary: boolean;
  /** Old versions; hidden by default. */
  archived: boolean;
}

export interface ModDetail extends ModSummary {
  descriptionHtml: string;
  images: string[];
  files: ModFile[];
}

export interface Category {
  id: string;
  name: string;
  count?: number;
}

export interface Filters {
  /** Which date `withinDays` applies to. */
  dateField: "updated" | "created";
  /** 0 = any time. */
  withinDays: number;
  minLikes: number;
  minDownloads: number;
  author: string;
  tag: string;
  /** 0 = no limit. */
  maxSizeMb: number;
}

export const DEFAULT_FILTERS: Filters = { dateField: "updated", withinDays: 0, minLikes: 0, minDownloads: 0, author: "", tag: "", maxSizeMb: 0 };

export interface SearchParams {
  query: string;
  category: string; // "" = all
  sort: string;
  page: number; // 1-based
  showAdult: boolean;
  filters: Filters;
}

export interface SearchResult {
  items: ModSummary[];
  total: number;
  perPage: number;
}

export interface ModProvider {
  id: ProviderId;
  name: string;
  /** One line shown under the source picker. */
  blurb: string;
  sorts: { id: string; label: string }[];
  /** Which optional filters this source can apply. */
  supports: { downloads: boolean; tags: boolean; size: boolean };
  /** Tag names for the tag filter (only when supports.tags). */
  tags?(): Promise<string[]>;
  categories(): Promise<Category[]>;
  search(p: SearchParams): Promise<SearchResult>;
  details(id: number): Promise<ModDetail>;
  /** Start the install. Resolves once the download has been queued (or the
   * user has been sent to the website for a manual step). */
  install(mod: ModDetail, file: ModFile, opts?: { hold?: boolean; onError?: (e: unknown) => void }): Promise<"queued" | "browser">;
}

export function metaFor(mod: ModDetail, file: ModFile): InstallMeta {
  return {
    name: mod.name,
    author: mod.author,
    version: file.version || "",
    summary: mod.summary,
    thumbnailUrl: mod.thumbnail ?? null,
    category: mod.category,
    source: { provider: mod.source, modId: mod.id, fileId: file.id, fileName: file.name, fileVersion: file.version },
  };
}
