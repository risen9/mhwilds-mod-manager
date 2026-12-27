import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "../api";
import { bbcodeToHtml } from "../markup";
import type { Category, ModDetail, ModFile, ModProvider, ModSummary, SearchParams } from "./types";

export const DOMAIN = "monsterhunterwilds";
const GAME_ID = "6993";
/** Premium downloads running at once; the rest wait their turn. */
const PARALLEL = 3;
let running = 0;
const waiting: (() => Promise<void>)[] = [];

function enqueue(job: () => Promise<void>) {
  waiting.push(job);
  const next = () => {
    if (running >= PARALLEL) return;
    const j = waiting.shift();
    if (!j) return;
    running++;
    j().finally(() => {
      running--;
      next();
    });
  };
  next();
}

/** The page whose "Slow download" button sends the file to the app. */
export const nexusFileUrl = (modId: number, fileId: number) => `https://www.nexusmods.com/${DOMAIN}/mods/${modId}?tab=files&file_id=${fileId}&nmm=1`;
const PER_PAGE = 24;

interface NexusNode {
  modId: number;
  createdAt?: string;
  name: string;
  summary: string;
  author: string;
  thumbnailUrl?: string;
  pictureUrl?: string;
  downloads: number;
  endorsements: number;
  updatedAt: string;
  adultContent: boolean;
  modCategory?: { name: string };
}

const NODE_FIELDS = "modId name summary author thumbnailUrl pictureUrl downloads endorsements updatedAt createdAt adultContent modCategory { name }";

function toSummary(n: NexusNode): ModSummary {
  return {
    source: "nexus",
    id: n.modId,
    name: n.name,
    author: n.author,
    summary: n.summary ?? "",
    thumbnail: n.thumbnailUrl ?? n.pictureUrl,
    category: n.modCategory?.name ?? "",
    likes: n.endorsements,
    downloads: n.downloads,
    updatedAt: Date.parse(n.updatedAt),
    createdAt: n.createdAt ? Date.parse(n.createdAt) : undefined,
    adult: n.adultContent,
    url: `https://www.nexusmods.com/${DOMAIN}/mods/${n.modId}`,
  };
}

const eq = (value: unknown) => [{ value, op: "EQUALS" }];

const FACET_Q = `query($filter: ModsFilter, $facets: ModsFacet) { mods(filter: $filter, facets: $facets, count: 0) { facetsData } }`;
type Facets = { mods: { facetsData: { categoryName?: Record<string, number> } } };
let catCache: Promise<Category[]> | null = null;

/** Every category that has mods. The API returns at most 20 facet values per
 * query, so keep asking with the ones we've seen excluded until nothing new
 * appears. A parent category (e.g. Characters) also matches its children's
 * mods, so parents are found by sampling and never excluded. */
function nexusCategories(): Promise<Category[]> {
  catCache ??= (async () => {
    const seen = new Map<string, number>();
    const parents = new Set<string>();
    for (let round = 0; round < 15; round++) {
      const parts: Record<string, unknown>[] = [{ gameDomainName: eq(DOMAIN) }];
      for (const n of seen.keys()) if (!parents.has(n)) parts.push({ categoryName: [{ value: n, op: "NOT_EQUALS" }] });
      const d = await api.nexusGraphql<Facets>(FACET_Q, { filter: { op: "AND", filter: parts }, facets: { categoryName: [] } });
      const fresh = Object.entries(d.mods.facetsData.categoryName ?? {}).filter(([n]) => !seen.has(n));
      if (!fresh.length) break;
      fresh.forEach(([n, c]) => seen.set(n, c));
      // One aliased query: a category is a parent if its mods include other category names.
      const names = fresh.map(([n]) => n);
      const probe = `query(${names.map((_, i) => `$f${i}: ModsFilter`).join(", ")}) { ${names
        .map((_, i) => `c${i}: mods(filter: $f${i}, count: 20) { nodes { modCategory { name } } }`)
        .join(" ")} }`;
      const vars = Object.fromEntries(names.map((n, i) => [`f${i}`, { op: "AND", filter: [{ gameDomainName: eq(DOMAIN) }, { categoryName: eq(n) }] }]));
      const pr = await api.nexusGraphql<Record<string, { nodes: { modCategory?: { name: string } }[] }>>(probe, vars);
      names.forEach((n, i) => {
        if (pr[`c${i}`]?.nodes.some((x) => x.modCategory?.name !== n)) parents.add(n);
      });
    }
    return [...seen.entries()].map(([name, count]) => ({ id: name, name, count })).sort((a, b) => a.name.localeCompare(b.name));
  })().catch((e) => {
    catCache = null;
    throw e;
  });
  return catCache;
}

export const nexus: ModProvider = {
  id: "nexus",
  name: "Nexus Mods",
  blurb: "Largest catalogue. One-click installs need Premium; free accounts click “Slow download” on the site and the app takes it from there.",
  sorts: [
    { id: "endorsements", label: "Most endorsed" },
    { id: "downloads", label: "Most downloaded" },
    { id: "updatedAt", label: "Recently updated" },
    { id: "createdAt", label: "Newest" },
    { id: "relevance", label: "Best match" },
  ],

  supports: { downloads: true, tags: true, size: true },
  categories: () => nexusCategories(),

  async tags() {
    const d = await api.nexusGraphql<{ mods: { facetsData: { tag?: Record<string, number> } } }>(FACET_Q, {
      filter: { gameDomainName: eq(DOMAIN) },
      facets: { tag: [] },
    });
    return Object.keys(d.mods.facetsData.tag ?? {}).sort((a, b) => a.localeCompare(b));
  },

  async search(p: SearchParams) {
    // Each condition is its own sub-filter so they AND together (values
    // listed inside one field are OR'd by the API).
    const parts: Record<string, unknown>[] = [{ gameDomainName: eq(DOMAIN) }];
    if (!p.showAdult) parts.push({ adultContent: eq(false) });
    if (p.category) parts.push({ categoryName: eq(p.category) });
    // Nexus rejects wildcard searches shorter than 2 characters.
    if (p.query.trim().length >= 2) parts.push({ name: [{ value: p.query.trim(), op: "WILDCARD" }] });
    const f = p.filters;
    if (f.withinDays > 0) {
      // Dates filter as unix seconds.
      const since = String(Math.floor(Date.now() / 1000) - f.withinDays * 86400);
      parts.push({ [f.dateField === "created" ? "createdAt" : "updatedAt"]: [{ value: since, op: "GTE" }] });
    }
    if (f.minLikes > 0) parts.push({ endorsements: [{ value: f.minLikes, op: "GTE" }] });
    if (f.minDownloads > 0) parts.push({ downloads: [{ value: f.minDownloads, op: "GTE" }] });
    if (f.maxSizeMb > 0) parts.push({ fileSize: [{ value: f.maxSizeMb * 1024, op: "LTE" }] }); // KB
    if (f.author.trim().length >= 2) {
      const a = f.author.trim();
      parts.push({ op: "OR", filter: [{ author: [{ value: a, op: "WILDCARD" }] }, { uploader: [{ value: a, op: "WILDCARD" }] }] });
    }
    if (f.tag) parts.push({ tag: eq(f.tag) });
    const filter = { op: "AND", filter: parts };
    const sortKey = p.sort === "relevance" && !p.query.trim() ? "endorsements" : p.sort;
    const d = await api.nexusGraphql<{ mods: { totalCount: number; nodes: NexusNode[] } }>(
      `query($filter: ModsFilter, $sort: [ModsSort!], $offset: Int, $count: Int) {
        mods(filter: $filter, sort: $sort, offset: $offset, count: $count) { totalCount nodes { ${NODE_FIELDS} } }
      }`,
      { filter, sort: [{ [sortKey]: { direction: "DESC" } }], offset: (p.page - 1) * PER_PAGE, count: PER_PAGE },
    );
    return { items: d.mods.nodes.map(toSummary), total: d.mods.totalCount, perPage: PER_PAGE };
  },

  async details(id: number): Promise<ModDetail> {
    const d = await api.nexusGraphql<{
      mod: NexusNode & { description: string };
      modFiles: { fileId: number; name: string; version: string; category: string; sizeInBytes: string; date: number; description: string; primary: number }[];
    }>(
      `query($m: ID!, $g: ID!) {
        mod(modId: $m, gameId: $g) { ${NODE_FIELDS} description }
        modFiles(modId: $m, gameId: $g) { fileId name version category sizeInBytes date description primary }
      }`,
      { m: String(id), g: GAME_ID },
    );
    const files: ModFile[] = d.modFiles
      .filter((f) => f.category !== "DELETED")
      .map((f) => ({
        id: f.fileId,
        name: f.name,
        version: f.version,
        size: Number(f.sizeInBytes) || 0,
        description: f.description ?? "",
        uploadedAt: f.date * 1000,
        primary: f.primary === 1 || f.category === "MAIN",
        archived: f.category === "ARCHIVED" || f.category === "OLD_VERSION",
      }))
      .sort((a, b) => Number(b.primary) - Number(a.primary) || b.uploadedAt - a.uploadedAt);
    const s = toSummary(d.mod);
    return {
      ...s,
      descriptionHtml: bbcodeToHtml(d.mod.description ?? ""),
      images: [d.mod.pictureUrl].filter(Boolean) as string[],
      files,
    };
  },

  async install(mod, file, opts = {}) {
    const settings = await api.getSettings();
    if (settings.nexusUser?.isPremium) {
      enqueue(() => api.installFromNexus({ game: DOMAIN, modId: mod.id, fileId: file.id }, opts.hold).catch((e) => opts.onError?.(e)));
      return "queued";
    }
    // Free accounts: Nexus only hands out downloads through the website. The
    // "Slow download" button there opens an nxm:// link, which comes back to us.
    await openUrl(nexusFileUrl(mod.id, file.id));
    return "browser";
  },
};
