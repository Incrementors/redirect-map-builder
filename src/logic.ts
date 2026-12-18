// Redirect Map Builder: pure logic, no network access.
// Everything here works only on the lists the user passes in.

export const LIMITS = {
  maxOldUrls: 5000,
  maxNewUrls: 5000,
  maxRedirects: 10000,
  maxUrlLength: 2048,
};

// ---------- URL handling ----------

export interface ParsedUrl {
  raw: string;
  host: string; // lowercased host, "" when the input was a bare path
  path: string; // decoded, lowercased, no trailing slash (except "/")
  query: string; // "" or "?a=1"
  key: string; // host + path + query, used to detect duplicates
}

const STRIP_EXTENSIONS = /\.(html?|php|aspx?|jsp|cfm|shtml)$/;
const INDEX_FILES = /\/(index|default|home)$/;

export function parseUrl(input: string): ParsedUrl | null {
  const raw = String(input ?? "").trim();
  if (!raw || raw.length > LIMITS.maxUrlLength) return null;
  let host = "";
  let pathAndQuery = raw;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
      const u = new URL(raw);
      host = u.hostname.toLowerCase().replace(/^www\./, "");
      pathAndQuery = u.pathname + u.search;
    } else if (/^\/\//.test(raw)) {
      const u = new URL("https:" + raw);
      host = u.hostname.toLowerCase().replace(/^www\./, "");
      pathAndQuery = u.pathname + u.search;
    } else if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(raw) && !raw.startsWith("/")) {
      const u = new URL("https://" + raw);
      host = u.hostname.toLowerCase().replace(/^www\./, "");
      pathAndQuery = u.pathname + u.search;
    }
  } catch {
    return null;
  }
  if (pathAndQuery === raw && !raw.startsWith("/") && /\s/.test(raw)) return null;
  const hashCut = pathAndQuery.split("#")[0];
  const qIndex = hashCut.indexOf("?");
  let path = qIndex >= 0 ? hashCut.slice(0, qIndex) : hashCut;
  const query = qIndex >= 0 && hashCut.length > qIndex + 1 ? hashCut.slice(qIndex) : "";
  if (!path.startsWith("/")) path = "/" + path;
  try {
    path = decodeURI(path);
  } catch {
    /* keep as typed */
  }
  path = path.toLowerCase().replace(/\/{2,}/g, "/");
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return { raw, host, path, query, key: host + path + query };
}

/** Path used for comparison: no extension, no index file. */
function comparablePath(path: string): string {
  let p = path.replace(STRIP_EXTENSIONS, "");
  p = p.replace(INDEX_FILES, "");
  return p === "" ? "/" : p;
}

const STOPWORDS = new Set([
  "a", "an", "and", "the", "of", "for", "to", "in", "on", "at", "by", "with",
  "is", "are", "be", "or", "how", "what", "why", "your", "our", "my", "you",
  "html", "htm", "php", "asp", "aspx", "index", "page", "www",
]);

export function tokens(path: string): string[] {
  return comparablePath(path)
    .split(/[\/\-_.+,%~:;=&]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !STOPWORDS.has(t) && !/^\d{1,2}$/.test(t));
}

function lastSegment(path: string): string {
  const p = comparablePath(path);
  const parts = p.split("/").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}

function parentPath(path: string): string {
  const p = comparablePath(path);
  const i = p.lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
}

// ---------- 1. Matching ----------

export type MatchMethod =
  | "exact"
  | "same path, different format"
  | "same slug"
  | "similar words"
  | "parent section"
  | "none";

export interface MatchRow {
  old_url: string;
  new_url: string | null;
  confidence: number; // 0-100
  method: MatchMethod;
  needs_review: boolean;
}

export interface MatchResult {
  rows: MatchRow[];
  skipped: { input: string; reason: string }[];
  summary: {
    old_urls: number;
    new_urls: number;
    matched: number;
    needs_review: number;
    unmatched: number;
  };
}

interface Indexed {
  url: ParsedUrl;
  cmp: string;
  slug: string;
  toks: string[];
  tokSet: Set<string>;
  slugSet: Set<string>;
}

function index(u: ParsedUrl): Indexed {
  const toks = tokens(u.path);
  const slug = lastSegment(u.path);
  return { url: u, cmp: comparablePath(u.path), slug, toks, tokSet: new Set(toks), slugSet: new Set(tokens("/" + slug)) };
}

/** Similarity of two token lists. The last segment counts double. */
function similarity(a: Indexed, b: Indexed): number {
  if (a.toks.length === 0 || b.toks.length === 0) return 0;
  let shared = 0;
  let total = 0;
  for (const t of a.tokSet) {
    const w = a.slugSet.has(t) || b.slugSet.has(t) ? 2 : 1;
    total += w;
    if (b.tokSet.has(t)) shared += w;
  }
  for (const t of b.tokSet) {
    if (a.tokSet.has(t)) continue;
    total += b.slugSet.has(t) ? 2 : 1;
  }
  return total === 0 ? 0 : shared / total;
}

export function mapRedirects(
  oldUrls: string[],
  newUrls: string[],
  minConfidence = 60,
): MatchResult {
  const skipped: { input: string; reason: string }[] = [];

  const parseList = (list: string[], label: string): ParsedUrl[] => {
    const seen = new Set<string>();
    const out: ParsedUrl[] = [];
    for (const item of list) {
      const p = parseUrl(item);
      if (!p) {
        skipped.push({ input: String(item).slice(0, 200), reason: `not a valid URL or path (${label} list)` });
        continue;
      }
      if (seen.has(p.key)) {
        skipped.push({ input: p.raw, reason: `duplicate in the ${label} list` });
        continue;
      }
      seen.add(p.key);
      out.push(p);
    }
    return out;
  };

  const olds = parseList(oldUrls, "old").map(index);
  const news = parseList(newUrls, "new").map(index);

  // Lookups on the new site.
  const byExact = new Map<string, Indexed>();
  const byCmp = new Map<string, Indexed>();
  const bySlug = new Map<string, Indexed[]>();
  const byToken = new Map<string, number[]>();
  news.forEach((n, i) => {
    const ek = n.url.path + n.url.query;
    if (!byExact.has(ek)) byExact.set(ek, n);
    if (!byCmp.has(n.cmp)) byCmp.set(n.cmp, n);
    if (n.slug) bySlug.set(n.slug, [...(bySlug.get(n.slug) ?? []), n]);
    for (const t of n.tokSet) byToken.set(t, [...(byToken.get(t) ?? []), i]);
  });
  const newPaths = new Map<string, Indexed>();
  for (const n of news) if (!newPaths.has(n.url.path)) newPaths.set(n.url.path, n);
  // Words on more than this many new URLs are too common to pick candidates with
  // (e.g. "products"); they still count when scoring.
  const commonCutoff = Math.max(50, Math.ceil(news.length * 0.02));
  const MAX_CANDIDATES = 400;

  const rows: MatchRow[] = [];
  for (const o of olds) {
    const row = (n: Indexed | null, confidence: number, method: MatchMethod): MatchRow => ({
      old_url: o.url.raw,
      new_url: n ? n.url.raw : null,
      confidence: Math.round(confidence),
      method,
      needs_review: n !== null && confidence < minConfidence,
    });

    // Exact path (and query) on the new site.
    const exact = byExact.get(o.url.path + o.url.query);
    if (exact) {
      rows.push(row(exact, 100, "exact"));
      continue;
    }
    // Same path once extensions, index files and trailing slashes are ignored.
    const sameCmp = byCmp.get(o.cmp);
    if (sameCmp) {
      rows.push(row(sameCmp, 95, "same path, different format"));
      continue;
    }
    // Same last segment (slug).
    const slugHits = o.slug ? bySlug.get(o.slug) ?? [] : [];
    if (slugHits.length === 1) {
      rows.push(row(slugHits[0], 90, "same slug"));
      continue;
    }
    if (slugHits.length > 1) {
      const best = slugHits
        .map((n) => ({ n, s: similarity(o, n) }))
        .sort((x, y) => y.s - x.s)[0];
      rows.push(row(best.n, 75 + best.s * 10, "same slug"));
      continue;
    }
    // Shared words, using only candidates that share at least one word.
    const candidateIdx = new Set<number>();
    const postings = [...o.tokSet].map((t) => byToken.get(t) ?? []).filter((p) => p.length > 0);
    const rare = postings.filter((p) => p.length <= commonCutoff);
    // Use rare words when there are any; otherwise the least common word only.
    const pick = rare.length ? rare : postings.sort((x, y) => x.length - y.length).slice(0, 1);
    for (const p of pick) {
      for (const i of p) {
        candidateIdx.add(i);
        if (candidateIdx.size >= MAX_CANDIDATES) break;
      }
      if (candidateIdx.size >= MAX_CANDIDATES) break;
    }
    let best: { n: Indexed; s: number } | null = null;
    for (const i of candidateIdx) {
      // The page's own words (last part of the old URL) must appear in the
      // candidate; sharing only folder names is a parent-section match.
      let slugShared = false;
      for (const t of o.slugSet) if (news[i].tokSet.has(t)) slugShared = true;
      if (!slugShared) continue;
      const s = similarity(o, news[i]);
      if (!best || s > best.s || (s === best.s && news[i].cmp.length < best.n.cmp.length)) {
        best = { n: news[i], s };
      }
    }
    if (best && best.s >= 0.34) {
      rows.push(row(best.n, 40 + best.s * 45, "similar words"));
      continue;
    }
    // Nearest parent section that exists on the new site.
    let parent = parentPath(o.url.path);
    let parentHit: Indexed | null = null;
    while (parent !== "/") {
      const hit = newPaths.get(parent);
      if (hit) {
        parentHit = hit;
        break;
      }
      parent = parentPath(parent);
    }
    if (parentHit) {
      rows.push(row(parentHit, 45, "parent section"));
      continue;
    }
    rows.push(row(null, 0, "none"));
  }

  const matched = rows.filter((r) => r.new_url && !r.needs_review).length;
  const review = rows.filter((r) => r.needs_review).length;
  return {
    rows,
    skipped,
    summary: {
      old_urls: olds.length,
      new_urls: news.length,
      matched,
      needs_review: review,
      unmatched: rows.length - matched - review,
    },
  };
}

// ---------- 2. Chains and loops ----------

export interface Redirect {
  from: string;
  to: string;
  status?: number;
}

export interface ChainReport {
  chains: { start: string; hops: string[]; final: string }[];
  loops: string[][];
  self_redirects: string[];
  conflicts: { from: string; targets: string[] }[];
  flattened: Redirect[];
  skipped: { input: string; reason: string }[];
  summary: {
    redirects: number;
    chains: number;
    loops: number;
    self_redirects: number;
    conflicts: number;
  };
}

/** Key used to compare a "from" with a "to": host is ignored when one side has none. */
function chainKey(p: ParsedUrl): string {
  return comparablePath(p.path) + p.query;
}

export function checkChains(redirects: Redirect[]): ChainReport {
  const skipped: { input: string; reason: string }[] = [];
  const conflicts = new Map<string, Set<string>>();
  const edges = new Map<string, { from: ParsedUrl; to: ParsedUrl; status: number }>();
  const selfRedirects: string[] = [];

  for (const r of redirects) {
    const from = parseUrl(r?.from);
    const to = parseUrl(r?.to);
    if (!from || !to) {
      skipped.push({ input: `${r?.from ?? ""} -> ${r?.to ?? ""}`.slice(0, 200), reason: "from or to is not a valid URL or path" });
      continue;
    }
    const fk = chainKey(from);
    const sameHost = !from.host || !to.host || from.host === to.host;
    if (sameHost && fk === chainKey(to)) {
      selfRedirects.push(from.raw);
      continue;
    }
    const existing = edges.get(fk);
    if (existing && chainKey(existing.to) !== chainKey(to)) {
      const set = conflicts.get(fk) ?? new Set([existing.to.raw]);
      set.add(to.raw);
      conflicts.set(fk, set);
      continue; // first rule wins, as on most servers
    }
    if (!existing) edges.set(fk, { from, to, status: r.status ?? 301 });
  }

  const chains: ChainReport["chains"] = [];
  const loops: string[][] = [];
  const loopKeys = new Set<string>();
  const flattened: Redirect[] = [];

  for (const [fk, edge] of edges) {
    const visited = [fk];
    const hops: string[] = [];
    let cur = edge;
    let isLoop = false;
    while (true) {
      hops.push(cur.to.raw);
      const tk = chainKey(cur.to);
      if (visited.includes(tk) || hops.length > 50) {
        isLoop = true;
        break;
      }
      const next = edges.get(tk);
      if (!next) break;
      visited.push(tk);
      cur = next;
    }
    if (isLoop) {
      const cycle = [...new Set(visited)].sort().join("|");
      if (!loopKeys.has(cycle)) {
        loopKeys.add(cycle);
        loops.push([edge.from.raw, ...hops]);
      }
      continue;
    }
    if (hops.length > 1) chains.push({ start: edge.from.raw, hops, final: hops[hops.length - 1] });
    flattened.push({ from: edge.from.raw, to: hops[hops.length - 1], status: edge.status });
  }

  return {
    chains,
    loops,
    self_redirects: selfRedirects,
    conflicts: [...conflicts].map(([fk, targets]) => ({
      from: edges.get(fk)?.from.raw ?? fk,
      targets: [...targets],
    })),
    flattened,
    skipped,
    summary: {
      redirects: edges.size,
      chains: chains.length,
      loops: loops.length,
      self_redirects: selfRedirects.length,
      conflicts: conflicts.size,
    },
  };
}

// ---------- 3. Export ----------

export const FORMATS = [
  "apache",
  "nginx",
  "cloudflare",
  "netlify",
  "vercel",
  "wordpress",
  "shopify",
  "csv",
] as const;
export type Format = (typeof FORMATS)[number];

export const ALLOWED_STATUS = [301, 302, 307, 308, 410] as const;

export interface ExportResult {
  format: Format;
  filename: string;
  content: string;
  notes: string[];
  skipped: { input: string; reason: string }[];
  count: number;
}

function regexEscape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
}

/** Path + query as typed (case kept), with spaces and quotes encoded. */
function sourcePath(raw: string): { path: string; query: string } {
  const p = parseUrl(raw)!;
  let pathPart = raw;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || raw.startsWith("//") || !raw.startsWith("/")) {
      const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : raw.startsWith("//") ? "https:" + raw : "https://" + raw);
      pathPart = u.pathname + u.search;
    }
  } catch {
    pathPart = p.path + p.query;
  }
  pathPart = pathPart.split("#")[0];
  const q = pathPart.indexOf("?");
  const path = (q >= 0 ? pathPart.slice(0, q) : pathPart) || "/";
  const query = q >= 0 ? pathPart.slice(q + 1) : "";
  return { path: encodeSafe(path.startsWith("/") ? path : "/" + path), query };
}

function encodeSafe(s: string): string {
  return s.replace(/ /g, "%20").replace(/"/g, "%22").replace(/'/g, "%27");
}

/** Target as written: keep full URLs (cross-domain moves), encode spaces. */
function target(raw: string): string {
  return encodeSafe(raw.trim());
}

function absolute(raw: string, baseHost?: string): string | null {
  const p = parseUrl(raw);
  if (!p) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw.trim())) return encodeSafe(raw.trim());
  if (!baseHost) return null;
  const { path, query } = sourcePath(raw);
  return `https://${baseHost}${path}${query ? "?" + query : ""}`;
}

export function exportRules(
  redirects: Redirect[],
  format: Format,
  defaultStatus = 301,
  siteHost?: string,
): ExportResult {
  const notes: string[] = [];
  const skipped: { input: string; reason: string }[] = [];
  const clean: { from: string; to: string; status: number; path: string; query: string }[] = [];
  const seen = new Set<string>();

  for (const r of redirects) {
    const status = r?.status ?? defaultStatus;
    if (!(ALLOWED_STATUS as readonly number[]).includes(status)) {
      skipped.push({ input: `${r?.from} -> ${r?.to}`, reason: `status ${status} is not one of ${ALLOWED_STATUS.join(", ")}` });
      continue;
    }
    const from = parseUrl(r?.from);
    const to = status === 410 ? null : parseUrl(r?.to);
    if (!from || (status !== 410 && !to)) {
      skipped.push({ input: `${r?.from ?? ""} -> ${r?.to ?? ""}`.slice(0, 200), reason: "from or to is not a valid URL or path" });
      continue;
    }
    if (seen.has(from.key)) {
      skipped.push({ input: from.raw, reason: "this source appears more than once; the first rule was kept" });
      continue;
    }
    seen.add(from.key);
    const { path, query } = sourcePath(from.raw);
    clean.push({ from: from.raw, to: status === 410 ? "" : target(r.to), status, path, query });
  }

  const lines: string[] = [];
  let filename = "";
  let dropped = 0;
  const drop = (x: { input: string; reason: string }) => {
    dropped++;
    skipped.push(x);
  };
  const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

  switch (format) {
    case "apache": {
      filename = ".htaccess";
      lines.push("# Redirect Map Builder: paste above your existing rewrite rules", "RewriteEngine On");
      for (const r of clean) {
        if (r.query) {
          lines.push(`RewriteCond %{QUERY_STRING} ^${regexEscape(r.query)}$ [NC]`);
        }
        const flag = r.status === 410 ? "[G,L]" : `[R=${r.status},L,NC${r.query ? ",QSD" : ""}]`;
        const dest = r.status === 410 ? "-" : r.to;
        lines.push(`RewriteRule ^${regexEscape(r.path.replace(/^\//, ""))}/?$ ${dest} ${flag}`);
      }
      notes.push("Rules match the exact path, with or without a trailing slash, ignoring case.");
      break;
    }
    case "nginx": {
      filename = "redirects.conf";
      lines.push("# Redirect Map Builder: include inside your server { } block");
      const withQuery = clean.filter((r) => r.query);
      for (const r of clean.filter((x) => !x.query)) {
        const action = r.status === 410 ? "return 410;" : `return ${r.status} ${r.to};`;
        lines.push(`location = ${r.path} { ${action} }`);
      }
      if (withQuery.length) {
        lines.push("", "# Sources with a query string match on the full request URI");
        for (const r of withQuery) {
          const action = r.status === 410 ? "return 410;" : `return ${r.status} ${r.to};`;
          lines.push(`if ($request_uri = "${r.path}?${r.query}") { ${action} }`);
        }
        notes.push("Query-string sources use if ($request_uri = ...) lines, which belong in the server block.");
      }
      break;
    }
    case "cloudflare": {
      filename = "cloudflare-bulk-redirects.csv";
      if (!siteHost) {
        notes.push("Cloudflare Bulk Redirects need full source URLs. Pass site_host (e.g. example.com) to turn paths into full URLs.");
      }
      for (const r of clean) {
        if (r.status === 410) {
          drop({ input: r.from, reason: "Cloudflare Bulk Redirects cannot return 410; use a WAF rule instead" });
          continue;
        }
        const src = absolute(r.from, siteHost);
        const dst = absolute(r.to, siteHost);
        if (!src || !dst) {
          drop({ input: r.from, reason: "needs a full URL; pass site_host" });
          continue;
        }
        lines.push([src.replace(/^https?:\/\//, ""), dst, r.status, "FALSE", "FALSE", "TRUE", "FALSE"].join(","));
      }
      lines.unshift("source_url,target_url,status_code,preserve_query_string,include_subdomains,subpath_matching,preserve_path_suffix");
      break;
    }
    case "netlify": {
      filename = "_redirects";
      for (const r of clean) {
        if (r.query) {
          const [k, v] = r.query.split("&")[0].split("=");
          lines.push(`${r.path} ${k}=${v ?? ""} ${r.status === 410 ? "/404" : r.to} ${r.status === 410 ? "410!" : r.status + "!"}`);
        } else {
          lines.push(`${r.path} ${r.status === 410 ? "/404" : r.to} ${r.status === 410 ? "410!" : r.status + "!"}`);
        }
      }
      notes.push("Rules end in ! so they apply even when a file still exists at the old path.");
      break;
    }
    case "vercel": {
      filename = "vercel.json";
      const items = clean
        .filter((r) => {
          if (r.status === 410) drop({ input: r.from, reason: "vercel.json redirects cannot return 410" });
          return r.status !== 410;
        })
        .map((r) => {
          const item: Record<string, unknown> = { source: r.path, destination: r.to };
          if (r.query) {
            const [k, v] = r.query.split("&")[0].split("=");
            item.has = [{ type: "query", key: k, value: v ?? "" }];
          }
          if (r.status === 301 || r.status === 308) item.permanent = true;
          else if (r.status === 302 || r.status === 307) item.permanent = false;
          return item;
        });
      lines.push(JSON.stringify({ redirects: items }, null, 2));
      if (items.length > 2048) notes.push("Vercel allows up to 2,048 redirects in vercel.json; split the rest into middleware or bulk redirects.");
      break;
    }
    case "wordpress": {
      filename = "redirection-import.csv";
      lines.push("source,target,regex,code");
      for (const r of clean) {
        lines.push([csvCell(r.path + (r.query ? "?" + r.query : "")), csvCell(r.to), "0", String(r.status)].join(","));
      }
      notes.push("For the free Redirection plugin: Tools > Import > CSV.");
      break;
    }
    case "shopify": {
      filename = "shopify-redirects.csv";
      lines.push("Redirect from,Redirect to");
      for (const r of clean) {
        if (r.status === 410) {
          drop({ input: r.from, reason: "Shopify URL redirects cannot return 410" });
          continue;
        }
        lines.push([csvCell(r.path + (r.query ? "?" + r.query : "")), csvCell(r.to)].join(","));
      }
      notes.push("Shopify: Online Store > Navigation > URL Redirects > Import. Shopify always uses 301.");
      break;
    }
    case "csv": {
      filename = "redirect-map.csv";
      lines.push("from,to,status");
      for (const r of clean) lines.push([csvCell(r.from), csvCell(r.to), String(r.status)].join(","));
      break;
    }
  }

  return { format, filename, content: lines.join("\n") + "\n", notes, skipped, count: clean.length - dropped };
}
