// Public docs and privacy pages, served by the same Worker.
// Fill these two in before deploying.
export const PUBLISHER = "Incrementors";
export const CONTACT_EMAIL = "support@example.com"; // TODO: a real support inbox on your own domain
const UPDATED = "18 December 2026";

const shell = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
body{font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1d1d1f}
h1{font-size:28px;margin-bottom:4px}h2{font-size:20px;margin-top:32px}
code,pre{font:14px ui-monospace,Consolas,monospace;background:#f4f4f5;border-radius:6px}
code{padding:2px 5px}pre{padding:12px;overflow:auto}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #e4e4e7;padding:6px 8px;text-align:left;vertical-align:top}
.muted{color:#6b7280}a{color:#2563eb}
</style></head><body>${body}
<p class="muted" style="margin-top:48px"><a href="/">Docs</a> · <a href="/privacy">Privacy</a> · ${PUBLISHER}</p>
</body></html>`;

export function docsPage(origin: string): string {
  return shell(
    "Redirect Map Builder: docs",
    `<h1>Redirect Map Builder</h1>
<p class="muted">A connector for Claude, by ${PUBLISHER}</p>
<p>Moving to a new website, platform or URL structure? Redirect Map Builder matches every old URL to the right new page,
checks the redirects for chains and loops, and writes the rules for your server or platform, so you keep your search rankings and visitors don't hit 404s.</p>

<h2>Connect it</h2>
<p>In Claude, open <b>Settings → Connectors</b>, add a custom connector and use this URL. No sign-in is needed.</p>
<pre>${origin}/mcp</pre>

<h2>Tools</h2>
<table>
<tr><th>Tool</th><th>What it does</th></tr>
<tr><td><code>map_redirects</code></td><td>Matches old URLs to new URLs with a confidence score (0–100) and the reason for each match: exact, same path in a different format, same slug, similar words, or parent section. Low-confidence rows are flagged and unmatched URLs listed. Up to 5,000 + 5,000 URLs per call.</td></tr>
<tr><td><code>check_redirect_chains</code></td><td>Finds chains (A → B → C), loops, self-redirects and conflicting rules in a redirect list, and returns a cleaned list where each redirect points straight at its final page. Up to 10,000 redirects.</td></tr>
<tr><td><code>export_redirect_rules</code></td><td>Writes the redirects as Apache <code>.htaccess</code>, Nginx, Cloudflare Bulk Redirects CSV, Netlify <code>_redirects</code>, <code>vercel.json</code>, WordPress Redirection CSV, Shopify import CSV or plain CSV. Supports 301, 302, 307, 308 and 410.</td></tr>
</table>
<p>All three tools are read-only. They work only on the lists you give them: they never visit your website, change anything on it, or store your data.</p>

<h2>Example prompts</h2>
<ol>
<li>“Here are the URLs from my old site's sitemap and the new site's sitemap. Map every old URL to its new page and show me the ones you're unsure about.”</li>
<li>“I'm moving from WordPress to Shopify. Turn this list of old and new URLs into a Shopify redirect import file.”</li>
<li>“Combine these new redirects with my current .htaccess redirects, check for chains and loops, and give me one clean Nginx file.”</li>
</ol>

<h2>How matching works</h2>
<p>Each old URL is compared with the new URLs in this order, and the first rule that fits wins:</p>
<ol>
<li><b>Exact</b> (100): the same path exists on the new site.</li>
<li><b>Same path, different format</b> (95): same path once <code>.html</code>, <code>.php</code>, <code>index</code> pages, letter case and trailing slashes are ignored.</li>
<li><b>Same slug</b> (75–90): the last part of the URL matches, e.g. <code>/blog/2019/red-shoes</code> → <code>/articles/red-shoes</code>.</li>
<li><b>Similar words</b> (40–85): the URLs share most of their words, with the last part weighted double.</li>
<li><b>Parent section</b> (45): no close match, but the old URL's parent folder exists on the new site.</li>
</ol>
<p>Always review flagged rows and test redirects on a staging site before going live.</p>

<h2>Limits</h2>
<ul>
<li>5,000 old and 5,000 new URLs per <code>map_redirects</code> call; 10,000 redirects per call for the other tools. Split bigger sites into batches.</li>
<li>Matching uses the URLs only, not page content.</li>
</ul>

<h2>Support</h2>
<p>Email <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>. We reply within two working days.</p>`,
  );
}

export function privacyPage(): string {
  return shell(
    "Redirect Map Builder: privacy policy",
    `<h1>Privacy policy</h1>
<p class="muted">Redirect Map Builder, by ${PUBLISHER}. Last updated ${UPDATED}.</p>

<h2>What the connector receives</h2>
<p>When Claude calls one of the tools, it sends the lists of URLs or redirects that you asked it to work on, and any options (such as the output format). Nothing else: no name, email, account or sign-in.</p>

<h2>What we do with it</h2>
<p>The lists are processed in memory to produce the result and are discarded when the request ends. We do not store them, share them, sell them or use them to train any model. The connector does not visit the URLs you send.</p>

<h2>Logs</h2>
<p>Our hosting provider, Cloudflare, keeps short-lived request logs (time, IP address, request size, errors) to run and protect the service. We use these logs only to fix errors and stop abuse. We do not log the contents of your lists.</p>

<h2>Cookies and tracking</h2>
<p>The connector and these pages set no cookies and use no analytics or advertising trackers.</p>

<h2>Children</h2>
<p>The service is meant for website owners and professionals and is not directed at children.</p>

<h2>Changes and contact</h2>
<p>If this policy changes, we will update the date above. Questions: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</p>`,
  );
}
