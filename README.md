<img src="brand/logo-horizontal-light.png" alt="Redirect Map Builder by Incrementors" width="420">

# Redirect Map Builder

A remote MCP connector for Claude, built on Cloudflare Workers. It has no sign-in, no database and no outside requests.

**Connector URL:** `https://redirect.incrementors.com/mcp`  
**Docs:** https://redirect.incrementors.com/ · **Privacy:** https://redirect.incrementors.com/privacy

- `map_redirects`: matches old URLs to new URLs (exact, same path in a different format, same slug, similar words, parent section), with a 0–100 confidence score
- `check_redirect_chains`: finds chains, loops, self-redirects and conflicts, and returns a flattened list
- `export_redirect_rules`: writes Apache, Nginx, Cloudflare Bulk Redirects, Netlify, Vercel, WordPress Redirection, Shopify or CSV output

## Files

- `src/logic.ts`: matching, chain check and export (pure functions)
- `src/index.ts`: MCP server (`/mcp`), plus `/`, `/privacy` and `/health`
- `src/pages.ts`: docs and privacy pages (set `CONTACT_EMAIL` before deploying)
- `public/`: favicon, icons and header logo served by the Worker
- `brand/`: the full logo set, built by `brand-src/build.mjs`

## Run and test

```
npm install
npm test            # logic tests
npm run dev         # local server on http://127.0.0.1:8788
npm run test:mcp    # calls every tool over MCP against the local server
```

Claude connects to custom connectors from the cloud, so it cannot reach a local server. To try the connector in Claude, deploy it first (a `workers.dev` URL is fine for testing).

## Deploy

Run `npx wrangler login` once, then `npm run deploy`. To serve the connector on your own domain, add a custom domain route to `wrangler.jsonc` first.
