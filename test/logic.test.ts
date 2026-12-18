import { test } from "node:test";
import assert from "node:assert/strict";
import { mapRedirects, checkChains, exportRules, parseUrl } from "../src/logic.ts";

test("parseUrl handles full URLs, bare domains, paths and junk", () => {
  assert.equal(parseUrl("https://www.Example.com/Blog/Red-Shoes/?a=1#x")?.key, "example.com/blog/red-shoes?a=1");
  assert.equal(parseUrl("example.com/about")?.path, "/about");
  assert.equal(parseUrl("/services/")?.path, "/services");
  assert.equal(parseUrl("/")?.path, "/");
  assert.equal(parseUrl(""), null);
  assert.equal(parseUrl("x".repeat(3000)), null);
});

test("map_redirects: a WordPress to Shopify style migration", () => {
  const old = [
    "https://shop.example.com/",
    "https://shop.example.com/about-us.html",
    "https://shop.example.com/blog/2019/05/how-to-clean-leather-boots/",
    "https://shop.example.com/product/red-running-shoes",
    "https://shop.example.com/product-category/shoes/womens-sneakers",
    "https://shop.example.com/contact.php",
    "https://shop.example.com/old-promo-xmas-2018",
    "https://shop.example.com/product-category/bags/totes/limited-tote-2017",
    "https://shop.example.com/about-us.html", // duplicate
    "not a url ::",
  ];
  const neu = [
    "https://shop.example.com/",
    "https://shop.example.com/pages/about-us",
    "https://shop.example.com/blogs/news/how-to-clean-leather-boots",
    "https://shop.example.com/products/red-running-shoes",
    "https://shop.example.com/collections/womens-sneakers",
    "https://shop.example.com/pages/contact",
    "https://shop.example.com/product-category/bags",
  ];
  const r = mapRedirects(old, neu);
  const by = Object.fromEntries(r.rows.map((x) => [new URL(x.old_url).pathname, x]));
  assert.equal(by["/"].method, "exact");
  assert.match(by["/about-us.html"].new_url!, /pages\/about-us$/);
  assert.match(by["/blog/2019/05/how-to-clean-leather-boots/"].new_url!, /how-to-clean-leather-boots$/);
  assert.equal(by["/product/red-running-shoes"].method, "same slug");
  assert.match(by["/product-category/shoes/womens-sneakers"].new_url!, /collections\/womens-sneakers$/);
  assert.match(by["/contact.php"].new_url!, /pages\/contact$/);
  assert.equal(by["/old-promo-xmas-2018"].new_url, null);
  assert.equal(by["/product-category/bags/totes/limited-tote-2017"].method, "parent section");
  assert.equal(by["/product-category/bags/totes/limited-tote-2017"].needs_review, true);
  assert.equal(r.skipped.length, 2);
  assert.equal(r.summary.old_urls, 8);
  console.log(r.rows.map((x) => `${x.old_url} -> ${x.new_url} | ${x.confidence} | ${x.method}`).join("\n"));
});

test("map_redirects: similar words on a restructure", () => {
  const r = mapRedirects(
    ["/services/seo-audit-services", "/services/local-seo-for-dentists", "/team/jane"],
    ["/seo/audit", "/seo/local/dentists", "/services/ppc", "/about"],
  );
  const by = Object.fromEntries(r.rows.map((x) => [x.old_url, x]));
  assert.equal(by["/services/seo-audit-services"].new_url, "/seo/audit");
  assert.equal(by["/services/local-seo-for-dentists"].new_url, "/seo/local/dentists");
  assert.equal(by["/team/jane"].new_url, null);
});

test("map_redirects: 5,000 x 5,000 finishes quickly", () => {
  const words = ["red", "blue", "shoes", "boots", "bag", "sale", "men", "women", "kids", "leather", "canvas", "summer", "winter"];
  const w = (i: number, k: number) => words[(i * 7 + k * 3) % words.length];
  const old = Array.from({ length: 5000 }, (_, i) => `/shop/${w(i, 1)}-${w(i, 2)}/item-${i}`);
  const neu = Array.from({ length: 5000 }, (_, i) => `/products/${w(i, 2)}-${w(i, 1)}-item-${i}`);
  const t = performance.now();
  const r = mapRedirects(old, neu);
  const ms = performance.now() - t;
  console.log(`5000x5000 in ${ms.toFixed(0)} ms; matched ${r.summary.matched}, review ${r.summary.needs_review}, none ${r.summary.unmatched}`);
  assert.equal(r.rows.length, 5000);
});

test("check_redirect_chains: chains, loops, self, conflicts", () => {
  const r = checkChains([
    { from: "/a", to: "/b" },
    { from: "/b", to: "/c" },
    { from: "/c", to: "/d" },
    { from: "/x", to: "/y" },
    { from: "/y", to: "/x" },
    { from: "/same", to: "/same/" },
    { from: "/dup", to: "/one" },
    { from: "/dup", to: "/two" },
    { from: "https://example.com/old", to: "https://example.com/a" },
  ]);
  assert.equal(r.summary.loops, 1);
  assert.deepEqual(r.self_redirects, ["/same"]);
  assert.equal(r.conflicts[0].from, "/dup");
  const flat = Object.fromEntries(r.flattened.map((f) => [f.from, f.to]));
  assert.equal(flat["/a"], "/d");
  assert.equal(flat["/b"], "/d");
  assert.equal(flat["https://example.com/old"], "/d");
  assert.equal(flat["/x"], undefined);
  assert.ok(r.chains.some((c) => c.start === "/a" && c.final === "/d"));
});

const sample = [
  { from: "/old page.html", to: "/new-page" },
  { from: "https://example.com/blog?id=7", to: "https://example.com/blog/post-seven" },
  { from: "/gone", to: "", status: 410 },
  { from: "/temp", to: "https://other.com/x", status: 302 },
];

test("export: apache", () => {
  const r = exportRules(sample, "apache");
  console.log(r.content);
  assert.match(r.content, /RewriteRule \^old%20page\\\.html\/\?\$ \/new-page \[R=301,L,NC\]/);
  assert.match(r.content, /RewriteCond %\{QUERY_STRING\} \^id=7\$/);
  assert.match(r.content, /\[R=301,L,NC,QSD\]/);
  assert.match(r.content, /RewriteRule \^gone\/\?\$ - \[G,L\]/);
  assert.equal(r.count, 4);
});

test("export: nginx", () => {
  const r = exportRules(sample, "nginx");
  console.log(r.content);
  assert.match(r.content, /location = \/old%20page\.html \{ return 301 \/new-page; \}/);
  assert.match(r.content, /location = \/gone \{ return 410; \}/);
  assert.match(r.content, /if \(\$request_uri = "\/blog\?id=7"\)/);
});

test("export: cloudflare needs a host for paths", () => {
  const without = exportRules(sample, "cloudflare");
  assert.ok(without.skipped.some((s) => s.reason.includes("site_host")));
  const r = exportRules(sample, "cloudflare", 301, "example.com");
  console.log(r.content);
  assert.match(r.content, /^source_url,target_url/);
  assert.match(r.content, /example\.com\/old%20page\.html,https:\/\/example\.com\/new-page,301/);
  assert.ok(r.skipped.some((s) => s.reason.includes("410")));
  assert.equal(r.count, 3);
});

test("export: netlify, vercel, wordpress, shopify, csv", () => {
  const n = exportRules(sample, "netlify");
  assert.match(n.content, /\/blog id=7 https:\/\/example\.com\/blog\/post-seven 301!/);
  const v = JSON.parse(exportRules(sample, "vercel").content);
  assert.equal(v.redirects.length, 3);
  assert.deepEqual(v.redirects[1].has, [{ type: "query", key: "id", value: "7" }]);
  assert.equal(v.redirects[2].permanent, false);
  const wp = exportRules(sample, "wordpress");
  assert.match(wp.content, /^source,target,regex,code\n/);
  const s = exportRules(sample, "shopify");
  assert.equal(s.count, 3);
  const c = exportRules([{ from: "/a,b", to: '/say "hi"' }], "csv");
  assert.match(c.content, /"\/a,b",\/say%20%22hi%22,301/);
});

test("export: bad status and duplicates are skipped", () => {
  const r = exportRules(
    [
      { from: "/a", to: "/b", status: 200 },
      { from: "/c", to: "/d" },
      { from: "/c", to: "/e" },
    ],
    "csv",
  );
  assert.equal(r.count, 1);
  assert.equal(r.skipped.length, 2);
});
