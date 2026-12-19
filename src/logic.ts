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
  host: string; // lowercased host without www, "" when the input was a bare path
  origin: string; // scheme + host as given, "" when the input was a bare path
  path: string; // decoded, lowercased, no trailing slash (except "/")
  query: string; // "" or "?a=1"
  key: string; // host + path + query, used to detect duplicates
  typedPath: string; // path as typed: case, encoding and trailing slash kept
}

const STRIP_EXTENSIONS = /\.(html?|php|aspx?|jsp|cfm|shtml)$/;
const INDEX_FILES = /\/(index|default|home)$/;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

export function parseUrl(input: string): ParsedUrl | null {
  const raw = String(input ?? "").trim();
  if (!raw || raw.length > LIMITS.maxUrlLength) return null;
  let origin = "";
  let host = "";
  let pathAndQuery = raw;
  const bareDomain =
    /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(raw) && !STRIP_EXTENSIONS.test(raw.split("/")[0].toLowerCase());
  if (HAS_SCHEME.test(raw) || raw.startsWith("//") || bareDomain) {
    try {
      const u = new URL(HAS_SCHEME.test(raw) ? raw : raw.startsWith("//") ? "https:" + raw : "https://" + raw);
      if (u.protocol !== "https:" && u.protocol !== "http:") return null;
      origin = u.origin;
      host = u.host.replace(/^www\./, "");
      pathAndQuery = u.pathname + u.search;
    } catch {
      return null;
    }
  } else if (!raw.startsWith("/") && /\s/.test(raw)) {
    return null;
  }
  const noHash = pathAndQuery.split("#")[0];
  const qIndex = noHash.indexOf("?");
  let typedPath = qIndex >= 0 ? noHash.slice(0, qIndex) : noHash;
  const query = qIndex >= 0 && noHash.length > qIndex + 1 ? noHash.slice(qIndex) : "";
  if (!typedPath.startsWith("/")) typedPath = "/" + typedPath;
  let path = typedPath;
  try {
    path = decodeURI(path);
  } catch {
    /* keep as typed */
  }
  path = path.toLowerCase().replace(/\/{2,}/g, "/");
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return { raw, host, origin, path, query, key: host + path + query, typedPath };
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

interface Edge {
  from: ParsedUrl;
  to: ParsedUrl | null; // null for 410 (gone)
  status: number;
}

const GONE = "(410 gone)";
const pathKey = (p: ParsedUrl) => p.path + p.query;

export function checkChains(redirects: Redirect[]): ChainReport {
  const skipped: { input: string; reason: string }[] = [];
  const edges = new Map<string, Edge>();
  const conflicts = new Map<string, Set<string>>();
  const selfRedirects: string[] = [];
  // Redirects that only change the scheme, www or letter case. They are real
  // redirects, but would look like a page pointing at itself in `edges`.
  const spelling = new Map<string, Edge>();

  const parsed: Edge[] = [];
  for (const r of redirects) {
    const from = parseUrl(r?.from);
    const status = r?.status ?? 301;
    const to = status === 410 ? null : parseUrl(r?.to);
    if (!from || (status !== 410 && !to)) {
      skipped.push({ input: `${r?.from ?? ""} -> ${r?.to ?? ""}`.slice(0, 200), reason: "from or to is not a valid URL or path" });
      continue;
    }
    parsed.push({ from, to, status });
  }

  // Which hosts do bare paths such as /about belong to? The hosts seen on the
  // "from" side, if any. Otherwise any host, except one that a path is sent to
  // unchanged (/a -> https://new.com/a): that is a move to another site.
  const fromHosts = new Set(parsed.map((e) => e.from.host).filter(Boolean));
  const movedTo = new Set<string>();
  for (const { from, to } of parsed) if (!from.host && to?.host && pathKey(from) === pathKey(to)) movedTo.add(to.host);
  const ownHost = (host: string) => (fromHosts.size ? fromHosts.has(host) : !movedTo.has(host));
  const onlyHost = fromHosts.size === 1 ? [...fromHosts][0] : "";

  const find = (host: string, p: ParsedUrl): Edge | undefined => {
    const k = pathKey(p);
    if (!host) return edges.get(k) ?? edges.get(onlyHost + k);
    return edges.get(host + k) ?? (ownHost(host) ? edges.get(k) : undefined);
  };

  for (const e of parsed) {
    const { from, to } = e;
    const fk = from.host + pathKey(from);
    if (to && pathKey(from) === pathKey(to)) {
      const sameSite = !to.host || from.host === to.host || (!from.host && ownHost(to.host));
      if (sameSite) {
        const trim = (p: ParsedUrl) => p.typedPath.replace(/\/+$/, "");
        const changed = (from.origin && to.origin && from.origin !== to.origin) || trim(from).toLowerCase() === trim(to).toLowerCase() && trim(from) !== trim(to);
        if (changed) {
          if (!spelling.has(from.raw)) spelling.set(from.raw, e);
        } else {
          selfRedirects.push(from.raw);
        }
        continue;
      }
    }
    const existing = edges.get(fk);
    if (!existing) {
      edges.set(fk, e);
      continue;
    }
    const target = (x: Edge) => (x.to ? (x.to.host || from.host) + pathKey(x.to) : GONE);
    if (target(existing) !== target(e)) {
      const set = conflicts.get(fk) ?? new Set([existing.to?.raw ?? GONE]);
      set.add(to?.raw ?? GONE);
      conflicts.set(fk, set); // first rule wins, as on most servers
    }
  }

  const chains: ChainReport["chains"] = [];
  const loops: string[][] = [];
  const loopKeys = new Set<string>();
  const flattened: Redirect[] = [];

  for (const edge of [...edges.values(), ...spelling.values()]) {
    if (!edge.to) {
      flattened.push({ from: edge.from.raw, to: "", status: edge.status });
      continue;
    }
    const visited = new Set<Edge>([edge]);
    const hops: string[] = [];
    let to: ParsedUrl = edge.to;
    let host = edge.from.host;
    let origin = edge.from.origin;
    let isLoop = false;
    while (true) {
      hops.push(to.raw);
      if (to.host) {
        host = to.host;
        origin = to.origin;
      }
      const next = find(host, to);
      if (!next?.to) break;
      if (visited.has(next) || hops.length > 50) {
        isLoop = true;
        break;
      }
      visited.add(next);
      to = next.to;
    }
    if (isLoop) {
      const cycle = [...visited].map((e) => e.from.key).sort().join("|");
      if (!loopKeys.has(cycle)) {
        loopKeys.add(cycle);
        loops.push([edge.from.raw, ...hops]);
      }
      continue;
    }
    // A path reached by way of another site belongs to that site.
    const leftSite = !to.host && host !== edge.from.host && (edge.from.host !== "" || !ownHost(host));
    const final = leftSite ? origin + to.typedPath + to.query : to.raw;
    if (hops.length > 1) chains.push({ start: edge.from.raw, hops, final });
    flattened.push({ from: edge.from.raw, to: final, status: edge.status });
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
      redirects: edges.size + spelling.size,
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

/** Escape for a regular expression; spaces and quotes as \xNN so no quoting is needed. */
function regexEscape(s: string): string {
  return s
    .replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&")
    .replace(/[ "]/g, (c) => "\\x" + c.charCodeAt(0).toString(16));
}

/** Percent-encode whatever is not allowed in a URL; existing %XX stays as it is. */
function encodeSafe(s: string): string {
  return s.replace(/[\x00-\x20\x7f"'<>\\`{|}]|[^\x00-\x7f]+/g, (c) =>
    [...new TextEncoder().encode(c)].map((b) => "%" + b.toString(16).toUpperCase().padStart(2, "0")).join(""),
  );
}

/** Servers compare rules with the decoded path (/old page, not /old%20page). */
function decodePath(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Target as written: full URLs stay full (cross-domain moves), paths start with "/". */
function target(raw: string): string {
  const p = parseUrl(raw)!;
  const hash = raw.includes("#") ? raw.trim().slice(raw.trim().indexOf("#")) : "";
  return encodeSafe(p.origin + p.typedPath + p.query + hash);
}

function queryPairs(query: string): [string, string][] {
  return query
    .split("&")
    .filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf("=");
      return i < 0 ? [pair, ""] : [pair.slice(0, i), pair.slice(i + 1)];
    });
}

interface Rule {
  from: string;
  to: string;
  status: number;
  origin: string;
  path: string; // decoded, as typed
  urlPath: string; // encoded
  query: string; // encoded, without "?"
}

export function exportRules(
  redirects: Redirect[],
  format: Format,
  defaultStatus = 301,
  siteHost?: string,
): ExportResult {
  const notes: string[] = [];
  const skipped: { input: string; reason: string }[] = [];
  const clean: Rule[] = [];
  const seen = new Set<string>();
  const ownHost = siteHost?.replace(/^www\./, "");

  // What a rule can tell apart: plain CSV keeps the whole URL, Cloudflare the
  // host and path, and every other format only the path and query string.
  const site = (p: ParsedUrl): string => {
    if (format === "csv") return p.origin;
    if (format === "cloudflare") return p.origin.replace(/^https?:\/\//, "") || siteHost || "";
    return "";
  };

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
    const path = decodePath(from.typedPath);
    if (/[\x00-\x1f\x7f]/.test(path)) {
      skipped.push({ input: from.raw, reason: "the address contains control characters" });
      continue;
    }
    const query = encodeSafe(from.query.slice(1));
    if (to && decodePath(to.typedPath) === path && encodeSafe(to.query.slice(1)) === query) {
      const sameSite =
        format === "csv" || format === "cloudflare"
          ? !to.origin || site(from) === site(to)
          : !to.host || to.host === (from.host || ownHost);
      if (sameSite) {
        const spelled = from.origin && to.origin && from.origin !== to.origin;
        skipped.push({
          input: from.raw,
          reason: spelled
            ? "only http/https or www changes; use one site-wide rule for that, a rule per page would loop"
            : "the address did not change, so no redirect is needed",
        });
        continue;
      }
    }
    const key = `${site(from)} ${path} ${query}`;
    if (seen.has(key)) {
      skipped.push({ input: from.raw, reason: "this source appears more than once; the first rule was kept" });
      continue;
    }
    seen.add(key);
    clean.push({
      from: from.raw,
      to: to ? target(r.to) : "",
      status,
      origin: from.origin,
      path,
      urlPath: encodeSafe(from.typedPath),
      query,
    });
  }

  // Rules with a query string are more specific, so they must come first.
  const specificFirst = [...clean.filter((r) => r.query), ...clean.filter((r) => !r.query)];
  const lines: string[] = [];
  let filename = "";
  let dropped = 0;
  const drop = (r: Rule, reason: string) => {
    dropped++;
    skipped.push({ input: r.from, reason });
  };
  const csvCell = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const withQuery = (r: Rule) => r.urlPath + (r.query ? "?" + r.query : "");

  switch (format) {
    case "apache": {
      filename = ".htaccess";
      lines.push("# Redirect Map Builder: paste above your existing rewrite rules", "RewriteEngine On");
      const sources = new Set(clean.map((r) => `${r.path} ${r.query}`));
      for (const r of specificFirst) {
        if (r.query) lines.push(`RewriteCond %{QUERY_STRING} ^${regexEscape(r.query)}$`);
        // Match with and without the trailing slash, unless the other form is
        // the target or has its own rule.
        const other = r.path.endsWith("/") ? r.path.slice(0, -1) : r.path + "/";
        const toPath = r.to ? decodePath(parseUrl(r.to)!.typedPath) : "";
        const exact = r.path !== "/" && (toPath === other || sources.has(`${other} ${r.query}`));
        const pattern = regexEscape((exact ? r.path : r.path.replace(/\/$/, "")).slice(1)) + (exact ? "" : "/?");
        // % and $ are references in a RewriteRule target, so they are escaped;
        // NE stops Apache from encoding the target a second time.
        const dest = r.status === 410 ? "-" : r.to.replace(/[%$]/g, "\\$&");
        const flags = r.status === 410 ? "[G,L]" : `[R=${r.status},L,NE${r.query ? ",QSD" : ""}]`;
        lines.push(`RewriteRule ^${pattern}$ ${dest} ${flags}`);
      }
      notes.push("Rules match the exact path (upper and lower case matter), with or without a trailing slash.");
      break;
    }
    case "nginx": {
      filename = "redirects.conf";
      lines.push("# Redirect Map Builder: include inside your server { } block");
      const action = (r: Rule) =>
        r.status === 410 ? "return 410;" : `return ${r.status} ${r.to.replace(/\$/g, "%24").replace(/;/g, "%3B")};`;
      for (const r of clean.filter((x) => !x.query)) {
        const path = /[\s"'\\;{}#$]/.test(r.path) ? `"${r.path.replace(/["\\]/g, "\\$&")}"` : r.path;
        lines.push(`location = ${path} { ${action(r)} }`);
      }
      const queries = clean.filter((r) => r.query);
      if (queries.length) {
        lines.push("", "# Sources with a query string match on the full request URI");
        for (const r of queries) {
          if (withQuery(r).includes("$")) drop(r, "Nginx cannot match a $ in a query-string rule; add this one by hand");
          else lines.push(`if ($request_uri = "${withQuery(r)}") { ${action(r)} }`);
        }
        notes.push("Query-string sources use if ($request_uri = ...) lines, which belong in the server block.");
      }
      notes.push("Nginx matches the exact path, so list /page and /page/ separately if both were in use.");
      break;
    }
    case "cloudflare": {
      filename = "cloudflare-bulk-redirects.csv";
      if (!siteHost) {
        notes.push("Cloudflare Bulk Redirects need full source URLs. Pass site_host (e.g. example.com) to turn paths into full URLs.");
      }
      for (const r of clean) {
        if (r.status === 410) {
          drop(r, "Cloudflare Bulk Redirects cannot return 410; use a WAF rule instead");
          continue;
        }
        if (r.query) {
          drop(r, "Cloudflare Bulk Redirects cannot match a query string; use a Single Redirect rule instead");
          continue;
        }
        const origin = r.origin || (siteHost ? `https://${siteHost}` : "");
        if (!origin) {
          drop(r, "needs a full URL; pass site_host");
          continue;
        }
        const src = origin.replace(/^https?:\/\//, "") + r.urlPath;
        const dst = r.to.startsWith("/") ? origin + r.to : r.to;
        lines.push([csvCell(src), csvCell(dst), r.status, "FALSE", "FALSE", "FALSE", "FALSE"].join(","));
      }
      notes.push("The file has no header row because Cloudflare does not accept one. Each rule matches only its own page, not the pages below it.");
      break;
    }
    case "netlify": {
      filename = "_redirects";
      for (const r of specificFirst) {
        if (/\*|\/:/.test(r.path)) {
          drop(r, "Netlify reads * and /: as wildcards; add this one by hand");
          continue;
        }
        if (r.to.startsWith("/") && !r.query && parseUrl(r.to)!.typedPath.replace(/\/$/, "") === r.urlPath.replace(/\/$/, "")) {
          drop(r, "Netlify treats /page and /page/ as the same address, so this rule would loop");
          continue;
        }
        const status = r.status === 307 ? 302 : r.status === 308 ? 301 : r.status;
        const params = queryPairs(r.query).map(([k, v]) => `${k}=${v}`);
        lines.push([r.urlPath, ...params, status === 410 ? "/404" : r.to, `${status}!`].join(" "));
      }
      if (clean.some((r) => r.status === 307 || r.status === 308)) {
        notes.push("Netlify redirects use 301 and 302, so 308 was written as 301 and 307 as 302.");
      }
      notes.push("Rules end in ! so they apply even when a file still exists at the old path.");
      break;
    }
    case "vercel": {
      filename = "vercel.json";
      const items: Record<string, unknown>[] = [];
      for (const r of specificFirst) {
        if (r.status === 410) {
          drop(r, "vercel.json redirects cannot return 410");
          continue;
        }
        const pattern = (s: string) => s.replace(/[()*+?:{}\\]/g, "\\$&");
        const item: Record<string, unknown> = {
          source: pattern(r.urlPath),
          destination: r.to.replace(/^(https?:\/\/[^/]*)?(.*)$/s, (_, o = "", rest) => o + rest.replace(/:/g, "%3A")),
          statusCode: r.status,
        };
        if (r.query) item.has = queryPairs(r.query).map(([key, v]) => ({ type: "query", key, value: { eq: decodePath(v) } }));
        items.push(item);
      }
      lines.push(JSON.stringify({ redirects: items }, null, 2));
      if (items.length > 2048) notes.push("Vercel allows up to 2,048 redirects in vercel.json; split the rest into middleware or bulk redirects.");
      break;
    }
    case "wordpress": {
      filename = "redirection-import.csv";
      lines.push("source,target,regex,code");
      for (const r of clean) lines.push([csvCell(withQuery(r)), csvCell(r.to), "0", String(r.status)].join(","));
      notes.push("For the free Redirection plugin: Tools > Import > CSV.");
      break;
    }
    case "shopify": {
      filename = "shopify-redirects.csv";
      lines.push("Redirect from,Redirect to");
      for (const r of clean) {
        if (r.status === 410) {
          drop(r, "Shopify URL redirects cannot return 410");
          continue;
        }
        lines.push([csvCell(withQuery(r)), csvCell(r.to)].join(","));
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
