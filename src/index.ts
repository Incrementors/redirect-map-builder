import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  ALLOWED_STATUS,
  FORMATS,
  LIMITS,
  checkChains,
  exportRules,
  mapRedirects,
  type Format,
} from "./logic";
import { docsPage, privacyPage } from "./pages";

interface Env {
  /** Public address shown in the docs, e.g. https://redirect.incrementors.com */
  PUBLIC_URL?: string;
}

const VERSION = "0.2.1";
/** The connector's own icon (same file as brand/icon-512.png), announced in the server details. */
const ICON_URL = "https://redirect.incrementors.com/icon-512.png";
const MAX_ROWS_SHOWN = 300;

const readOnly = (title: string) => ({
  title,
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

const n = (count: number, one: string, many = one + "s") => `${count} ${count === 1 ? one : many}`;
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (t: string) => ({ content: [{ type: "text" as const, text: t }], isError: true });

function tooMany(label: string, n: number, max: number) {
  return fail(
    `The ${label} list has ${n.toLocaleString("en-US")} entries; the limit is ${max.toLocaleString("en-US")} per call. ` +
      `Split the list into batches (for example by site section) and call the tool once per batch.`,
  );
}

function skippedBlock(skipped: { input: string; reason: string }[]): string {
  if (!skipped.length) return "";
  const shown = skipped.slice(0, 50).map((s) => `- ${s.input}: ${s.reason}`);
  const more = skipped.length > 50 ? `\n- ...and ${skipped.length - 50} more` : "";
  return `\n\nSkipped (${skipped.length}):\n${shown.join("\n")}${more}`;
}

const redirectSchema = z.object({
  from: z.string().describe("Old URL or path, e.g. /old-page or https://example.com/old-page"),
  to: z.string().describe("Destination URL or path. Ignored when status is 410."),
  status: z
    .number()
    .int()
    .optional()
    .describe(`HTTP status: ${ALLOWED_STATUS.join(", ")}. Defaults to 301.`),
});

function buildServer(): McpServer {
  const server = new McpServer({
    name: "redirect-map-builder",
    title: "Redirect Map Builder",
    version: VERSION,
    websiteUrl: "https://redirect.incrementors.com/",
    icons: [{ src: ICON_URL, mimeType: "image/png", sizes: ["512x512"] }],
  });

  server.registerTool(
    "map_redirects",
    {
      title: "Map old URLs to new URLs",
      description:
        "Matches each URL from an old site to the most likely page on a new site, for a site migration or redesign. " +
        "Takes two lists (old URLs and new URLs, as full URLs or paths) and returns one row per old URL with the suggested new URL, " +
        "a confidence score from 0 to 100 and how it was matched (exact, same path in a different format, same slug, similar words, parent section). " +
        "Rows below min_confidence are flagged for review, and URLs with no match are listed separately. " +
        `Works only on the lists given: it does not visit any website. Up to ${LIMITS.maxOldUrls} old and ${LIMITS.maxNewUrls} new URLs per call.`,
      inputSchema: z.object({
        old_urls: z.array(z.string()).min(1).describe("URLs or paths from the old site, e.g. from a crawl, sitemap or analytics export."),
        new_urls: z.array(z.string()).min(1).describe("URLs or paths that exist on the new site, e.g. from its sitemap."),
        min_confidence: z
          .number()
          .min(0)
          .max(100)
          .optional()
          .describe("Matches below this score are flagged for review. Default 60."),
      }),
      annotations: readOnly("Map old URLs to new URLs"),
    },
    async ({ old_urls, new_urls, min_confidence }) => {
      if (old_urls.length > LIMITS.maxOldUrls) return tooMany("old URL", old_urls.length, LIMITS.maxOldUrls);
      if (new_urls.length > LIMITS.maxNewUrls) return tooMany("new URL", new_urls.length, LIMITS.maxNewUrls);
      const r = mapRedirects(old_urls, new_urls, min_confidence ?? 60);
      if (r.summary.old_urls === 0 || r.summary.new_urls === 0) {
        return fail(
          "No valid URLs were found in " + (r.summary.old_urls === 0 ? "old_urls" : "new_urls") +
            ". Pass full URLs (https://example.com/page) or paths (/page), one per array item." + skippedBlock(r.skipped),
        );
      }
      const s = r.summary;
      const header =
        `Mapped ${s.old_urls} old URLs against ${s.new_urls} new URLs: ` +
        `${n(s.matched, "confident match", "confident matches")}, ${s.needs_review} to review, ${s.unmatched} with no match.`;
      const fmt = (x: (typeof r.rows)[number]) =>
        `${x.old_url} -> ${x.new_url ?? "(no match)"} | ${x.confidence} | ${x.method}`;
      const groups = [
        ["Confident matches", r.rows.filter((x) => x.new_url && !x.needs_review)],
        ["Review these (low confidence)", r.rows.filter((x) => x.needs_review)],
        ["No match found (map by hand, send to a parent page, or return 410)", r.rows.filter((x) => !x.new_url)],
      ] as const;
      let shown = 0;
      const body = groups
        .filter(([, rows]) => rows.length)
        .map(([label, rows]) => {
          const room = Math.max(0, MAX_ROWS_SHOWN - shown);
          const part = rows.slice(0, room);
          shown += part.length;
          const more = rows.length > part.length ? `\n...and ${rows.length - part.length} more` : "";
          return `${label} (${rows.length}):\nold -> new | confidence | method\n${part.map(fmt).join("\n")}${more}`;
        })
        .join("\n\n");
      const next =
        "\n\nNext step: confirm or edit the matches, then pass them to export_redirect_rules " +
        "(as from/to pairs) to get a ready-to-paste file, or to check_redirect_chains together with any redirects the site already has. " +
        "Pages whose address did not change need no redirect; export_redirect_rules leaves them out.";
      return {
        ...text(`${header}\n\n${body}${skippedBlock(r.skipped)}${next}`),
        structuredContent: { summary: r.summary, rows: r.rows },
      };
    },
  );

  server.registerTool(
    "check_redirect_chains",
    {
      title: "Check redirects for chains and loops",
      description:
        "Checks a list of redirects (from/to pairs) for problems before they go live: chains (A to B to C), loops (A to B to A), " +
        "pages that redirect to themselves, and the same source sent to two different places. " +
        "Returns each problem plus a cleaned list where every chain points straight at its final page. " +
        "Use it on new redirects combined with the redirects a site already has. Works only on the list given: it does not visit any website. " +
        `Up to ${LIMITS.maxRedirects} redirects per call.`,
      inputSchema: z.object({
        redirects: z.array(redirectSchema).min(1).describe("Redirects to check, as from/to pairs."),
      }),
      annotations: readOnly("Check redirects for chains and loops"),
    },
    async ({ redirects }) => {
      if (redirects.length > LIMITS.maxRedirects) return tooMany("redirect", redirects.length, LIMITS.maxRedirects);
      const r = checkChains(redirects);
      const s = r.summary;
      const ok = s.chains + s.loops + s.self_redirects + s.conflicts === 0;
      const parts: string[] = [
        ok
          ? `Checked ${s.redirects} redirects: no chains, loops, self-redirects or conflicts.`
          : `Checked ${n(s.redirects, "redirect")}: ${n(s.chains, "chain")}, ${n(s.loops, "loop")}, ${n(s.self_redirects, "self-redirect")}, ${n(s.conflicts, "conflict")}.`,
      ];
      if (r.loops.length)
        parts.push(`Loops (these never resolve; fix by hand):\n${r.loops.slice(0, 100).map((l) => "- " + l.join(" -> ")).join("\n")}`);
      if (r.chains.length)
        parts.push(
          `Chains (fixed in the cleaned list below):\n${r.chains
            .slice(0, 100)
            .map((c) => `- ${[c.start, ...c.hops].join(" -> ")}`)
            .join("\n")}`,
        );
      if (r.self_redirects.length)
        parts.push(`Redirect to themselves (dropped):\n${r.self_redirects.slice(0, 100).map((x) => "- " + x).join("\n")}`);
      if (r.conflicts.length)
        parts.push(
          `Same source, different targets (the first one was kept):\n${r.conflicts
            .slice(0, 100)
            .map((c) => `- ${c.from}: ${c.targets.join(" | ")}`)
            .join("\n")}`,
        );
      if (!ok)
        parts.push(
          `Cleaned list (${r.flattened.length} redirects, each pointing at its final page):\n` +
            r.flattened.slice(0, MAX_ROWS_SHOWN).map((f) => (f.status === 410 ? `${f.from} (410 gone)` : `${f.from} -> ${f.to} (${f.status})`)).join("\n") +
            (r.flattened.length > MAX_ROWS_SHOWN ? `\n...and ${r.flattened.length - MAX_ROWS_SHOWN} more (all are in the structured result)` : ""),
        );
      return {
        ...text(parts.join("\n\n") + skippedBlock(r.skipped)),
        structuredContent: { ...r },
      };
    },
  );

  server.registerTool(
    "export_redirect_rules",
    {
      title: "Export redirects as server rules",
      description:
        "Turns a list of redirects (from/to pairs) into a ready-to-use file for a web server or platform: " +
        "apache (.htaccess), nginx, cloudflare (Bulk Redirects CSV), netlify (_redirects), vercel (vercel.json), " +
        "wordpress (Redirection plugin CSV), shopify (URL redirect import CSV) or plain csv. " +
        "Supports 301, 302, 307, 308 and 410 (gone) where the platform allows it, and paths with query strings. " +
        `Returns the file content as text; nothing is uploaded or changed anywhere. Up to ${LIMITS.maxRedirects} redirects per call.`,
      inputSchema: z.object({
        redirects: z.array(redirectSchema).min(1).describe("Redirects to export, as from/to pairs."),
        format: z.enum(FORMATS).describe("Target platform or file format."),
        default_status: z
          .number()
          .int()
          .optional()
          .describe(`Status for redirects that do not set one: ${ALLOWED_STATUS.join(", ")}. Default 301.`),
        site_host: z
          .string()
          .optional()
          .describe("The domain the redirects run on, e.g. example.com. Needed for the cloudflare format when sources are paths; for other formats it helps spot redirects that point at themselves."),
      }),
      annotations: readOnly("Export redirects as server rules"),
    },
    async ({ redirects, format, default_status, site_host }) => {
      if (redirects.length > LIMITS.maxRedirects) return tooMany("redirect", redirects.length, LIMITS.maxRedirects);
      const status = default_status ?? 301;
      if (!(ALLOWED_STATUS as readonly number[]).includes(status))
        return fail(`default_status must be one of ${ALLOWED_STATUS.join(", ")}; got ${status}.`);
      const host = site_host?.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase() || undefined;
      const r = exportRules(redirects, format as Format, status, host);
      if (r.count === 0)
        return fail(`No redirects could be exported to ${format}.` + (r.notes.length ? "\n" + r.notes.join("\n") : "") + skippedBlock(r.skipped));
      const lang = format === "vercel" ? "json" : format === "nginx" ? "nginx" : format === "apache" ? "apache" : "";
      const out =
        `${n(r.count, "redirect")} exported as ${r.filename}.` +
        (r.notes.length ? "\n" + r.notes.map((n) => "Note: " + n).join("\n") : "") +
        `\n\n\`\`\`${lang}\n${r.content}\`\`\`` +
        skippedBlock(r.skipped) +
        "\n\nTest a few of the redirects on a staging site before going live.";
      return {
        ...text(out),
        structuredContent: { filename: r.filename, count: r.count, content: r.content, notes: r.notes, skipped: r.skipped },
      };
    },
  );

  return server;
}

const mcp = createMcpHandler(() => buildServer(), { route: "/mcp" });

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") return mcp(request, env, ctx);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    const html = (body: string) =>
      new Response(body, {
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "public, max-age=3600",
          "x-content-type-options": "nosniff",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:",
        },
      });
    const publicUrl = (env.PUBLIC_URL || url.origin).replace(/\/+$/, "");
    if (url.pathname === "/" || url.pathname === "/docs") return html(docsPage(publicUrl));
    if (url.pathname === "/privacy") return html(privacyPage());
    if (url.pathname === "/health") return Response.json({ ok: true, version: VERSION });
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
