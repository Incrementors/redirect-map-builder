// End-to-end check against a running server: lists tools and calls each one
// over Streamable HTTP, the way Claude connects. Usage:
//   node test/mcp.mjs [http://127.0.0.1:8788/mcp]
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const url = new URL(process.argv[2] ?? "http://127.0.0.1:8788/mcp");
const client = new Client({ name: "rmb-e2e", version: "1.0.0" });
await client.connect(new StreamableHTTPClientTransport(url));

let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures++;
};

const info = client.getServerVersion();
check(
  info?.title === "Redirect Map Builder" && info?.icons?.[0]?.src === "https://redirect.incrementors.com/icon-512.png",
  "server details announce the title and the 512 icon",
);

const { tools } = await client.listTools();
check(tools.length === 3, `3 tools listed (${tools.map((t) => t.name).join(", ")})`);
for (const t of tools) {
  const a = t.annotations ?? {};
  check(
    a.readOnlyHint === true && a.destructiveHint === false && typeof a.title === "string" && t.name.length <= 64,
    `${t.name}: readOnlyHint, destructiveHint, title set; name <= 64 chars`,
  );
}

const text = (r) => r.content.map((c) => c.text).join("\n");

const map = await client.callTool({
  name: "map_redirects",
  arguments: {
    old_urls: [
      "https://shop.example.com/about-us.html",
      "https://shop.example.com/product/red-running-shoes",
      "https://shop.example.com/old-promo-xmas-2018",
    ],
    new_urls: ["https://shop.example.com/pages/about-us", "https://shop.example.com/products/red-running-shoes"],
  },
});
console.log("\n--- map_redirects ---\n" + text(map) + "\n");
check(!map.isError && /2 confident matches/.test(text(map)), "map_redirects returns matches");

const chains = await client.callTool({
  name: "check_redirect_chains",
  arguments: {
    redirects: [
      { from: "/a", to: "/b" },
      { from: "/b", to: "/c" },
      { from: "/x", to: "/y" },
      { from: "/y", to: "/x" },
    ],
  },
});
console.log("--- check_redirect_chains ---\n" + text(chains) + "\n");
check(/1 chain, 1 loop/.test(text(chains)), "check_redirect_chains finds the chain and the loop");

const exp = await client.callTool({
  name: "export_redirect_rules",
  arguments: { redirects: [{ from: "/a", to: "/c" }, { from: "/gone", to: "", status: 410 }], format: "nginx" },
});
console.log("--- export_redirect_rules (nginx) ---\n" + text(exp) + "\n");
check(/location = \/a \{ return 301 \/c; \}/.test(text(exp)), "export_redirect_rules writes nginx rules");

const move = await client.callTool({
  name: "check_redirect_chains",
  arguments: { redirects: [{ from: "https://old.com/a", to: "https://new.com/a" }, { from: "/about.html", to: "/about" }] },
});
check(/no chains, loops/.test(text(move)), "a domain move is not reported as a loop");

const cf = await client.callTool({
  name: "export_redirect_rules",
  arguments: { redirects: [{ from: "/a", to: "/b" }, { from: "/same", to: "/same" }], format: "cloudflare", site_host: "example.com" },
});
check(cf.structuredContent.content === "example.com/a,https://example.com/b,301,FALSE,FALSE,FALSE,FALSE\n", "cloudflare file has no header and skips unchanged pages");

const bad = await client.callTool({
  name: "export_redirect_rules",
  arguments: { redirects: [{ from: "/a", to: "/b" }], format: "csv", default_status: 200 },
});
check(bad.isError === true && /must be one of/.test(text(bad)), "a bad status gives a helpful error");

const big = await client.callTool({
  name: "map_redirects",
  arguments: { old_urls: Array.from({ length: 5001 }, (_, i) => `/p${i}`), new_urls: ["/"] },
});
check(big.isError === true && /Split the list/.test(text(big)), "over-limit input gives a helpful error");

const perf = await (async () => {
  const words = ["red", "blue", "shoes", "boots", "bag", "sale", "men", "women", "kids", "leather"];
  const w = (i, k) => words[(i * 7 + k * 3) % words.length];
  const t = Date.now();
  const r = await client.callTool({
    name: "map_redirects",
    arguments: {
      old_urls: Array.from({ length: 5000 }, (_, i) => `/shop/${w(i, 1)}-${w(i, 2)}/item-${i}`),
      new_urls: Array.from({ length: 5000 }, (_, i) => `/products/${w(i, 2)}-${w(i, 1)}-item-${i}`),
    },
  });
  return { ms: Date.now() - t, r };
})();
check(!perf.r.isError, `5,000 x 5,000 map over MCP in ${perf.ms} ms`);

await client.close();
console.log(failures ? `\n${failures} FAILED` : "\nAll MCP checks passed");
process.exit(failures ? 1 : 0);
