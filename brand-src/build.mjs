// Builds the Redirect Map Builder logo set ("/r." path slash) as SVG, with all
// text converted to outlines, and PNG/ICO.
// Run: npm install && node build.mjs   -> writes ../brand/* and ../public/*
import fs from "node:fs";
import path from "node:path";
import opentype from "opentype.js";
import sharp from "sharp";

const OUT = path.resolve("../brand");
const PUB = path.resolve("../public"); // served by the Worker
for (const d of [OUT, PUB]) fs.mkdirSync(d, { recursive: true });

const C = { orange: "#F79C1D", ink: "#202431", white: "#FFFFFF", grey: "#6B7080", greyDark: "#A9ADBA" };
const font = (pkg, file) => opentype.parse(fs.readFileSync(`node_modules/@fontsource/${pkg}/files/${file}`).buffer);
const M900 = font("montserrat", "montserrat-latin-900-normal.woff");
const M700 = font("montserrat", "montserrat-latin-700-normal.woff");
const S600 = font("source-sans-3", "source-sans-3-latin-600-normal.woff");

/** Outlined text whose ink starts exactly at x. */
function txt(f, s, x, y, size, fill, tracking = 0) {
  const opts = { kerning: true, letterSpacing: tracking };
  const off = f.getPath(s, 0, 0, size, opts).getBoundingBox().x1;
  const p = f.getPath(s, x - off, y, size, opts);
  const bb = p.getBoundingBox();
  return { svg: `<path d="${p.toPathData(2)}" fill="${fill}"/>`, x1: bb.x1, x2: bb.x2 };
}

// ---------- The mark: "/r." on a 512 grid, baseline at y=390 ----------
function mark({ slash = C.orange, r = C.white, dot = C.orange } = {}) {
  const letter = txt(M900, "r", 244, 390, 330, r);
  const dotR = 31;
  const dotX = letter.x2 + 6;
  const x1 = 110, x2 = dotX + dotR, y1 = 92, y2 = 420;
  return {
    cx: (x1 + x2) / 2,
    cy: (y1 + y2) / 2,
    svg: `<path d="M139 391 L221 121" stroke="${slash}" stroke-width="58" stroke-linecap="round" fill="none"/>${letter.svg}<circle cx="${dotX.toFixed(2)}" cy="${390 - dotR}" r="${dotR}" fill="${dot}"/>`,
  };
}
function iconInner({ tile = C.ink, radius = 116, scale = 1, border = false, ...colors } = {}) {
  const m = mark(colors);
  const bg = tile ? `<rect width="512" height="512" rx="${radius}" fill="${tile}"/>` : "";
  const edge = border ? `<rect x="3" y="3" width="506" height="506" rx="113" fill="none" stroke="#3A3F52" stroke-width="6"/>` : "";
  return `${bg}${edge}<g transform="translate(256 256) scale(${scale}) translate(${-m.cx.toFixed(2)} ${-m.cy})">${m.svg}</g>`;
}
const icon = (o) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">${iconInner(o)}</svg>`;

// ---------- Wordmark: "/redirect" over "map builder" ----------
function words(x, y, k, dark) {
  const slash = txt(M900, "/", x, y, 104 * k, C.orange);
  const name = txt(M900, "redirect", slash.x2 + 2 * k, y, 104 * k, dark ? C.white : C.ink, -0.02);
  const sub = txt(M700, "map builder", name.x1, y + 50 * k, 37 * k, dark ? C.white : C.ink, 0.06);
  const by = txt(S600, "by Incrementors", name.x1, y + 90 * k, 25 * k, dark ? C.greyDark : C.grey, 0.02);
  return { svg: slash.svg + name.svg + sub.svg + by.svg, x1: slash.x1, x2: name.x2 };
}
function horizontal(dark) {
  const t = words(252, 112, 1, dark);
  const W = Math.ceil(t.x2 + 20);
  const bg = dark ? `<rect width="${W}" height="240" fill="${C.ink}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} 240" width="${W}" height="240">${bg}<g transform="translate(20 20) scale(${200 / 512})">${iconInner({ border: dark })}</g>${t.svg}</svg>`;
}
function stacked() {
  const probe = words(0, 0, 0.9, false);
  const t = words((640 - (probe.x2 - probe.x1)) / 2, 470, 0.9, false);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" width="640" height="640"><g transform="translate(180 64) scale(${280 / 512})">${iconInner()}</g>${t.svg}</svg>`;
}
// Page header: one line, no icon tile, transparent.
function header() {
  const slash = txt(M900, "/", 0, 46, 48, C.orange);
  const name = txt(M900, "redirect", slash.x2 + 1, 46, 48, C.white, -0.02);
  const sub = txt(M700, "map builder", name.x2 + 12, 46, 22, C.orange, 0.04);
  const W = Math.ceil(sub.x2 + 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} 60" width="${W}" height="60">${slash.svg}${name.svg}${sub.svg}</svg>`;
}

const svgs = {
  "icon.svg": icon(),
  "icon-transparent.svg": icon({ tile: "", r: C.ink }),
  "icon-white.svg": icon({ tile: "", slash: C.white, dot: C.white }),
  "favicon.svg": icon({ scale: 1.16 }), // larger mark so it reads at 16 px
  "logo-horizontal-light.svg": horizontal(false),
  "logo-horizontal-dark.svg": horizontal(true),
  "logo-stacked.svg": stacked(),
  "logo-header.svg": header(),
};
for (const [f, svg] of Object.entries(svgs)) fs.writeFileSync(path.join(OUT, f), svg);

const render = (svg, width) => sharp(Buffer.from(svg), { density: 288 }).resize({ width }).png().toBuffer();
const pngs = {
  "icon-512.png": await render(svgs["icon.svg"], 512),
  "icon-256.png": await render(svgs["icon.svg"], 256),
  "icon-transparent-512.png": await render(svgs["icon-transparent.svg"], 512),
  "favicon-64.png": await render(svgs["favicon.svg"], 64),
  "favicon-32.png": await render(svgs["favicon.svg"], 32),
  "favicon-16.png": await render(svgs["favicon.svg"], 16),
  "apple-touch-icon.png": await render(icon({ radius: 0 }), 180), // iOS rounds the corners itself
  "logo-horizontal-light.png": await render(svgs["logo-horizontal-light.svg"], 1400),
  "logo-horizontal-dark.png": await render(svgs["logo-horizontal-dark.svg"], 1400),
  "logo-stacked.png": await render(svgs["logo-stacked.svg"], 1024),
};
for (const [f, buf] of Object.entries(pngs)) fs.writeFileSync(path.join(OUT, f), buf);

// favicon.ico holding the 16, 32 and 64 px PNGs.
const sizes = [16, 32, 64].map((s) => [s, pngs[`favicon-${s}.png`]]);
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach(([s, buf], i) => {
  const at = 6 + 16 * i;
  head.writeUInt8(s, at);
  head.writeUInt8(s, at + 1);
  head.writeUInt16LE(1, at + 4);
  head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(buf.length, at + 8);
  head.writeUInt32LE(offset, at + 12);
  offset += buf.length;
});
fs.writeFileSync(path.join(OUT, "favicon.ico"), Buffer.concat([head, ...sizes.map(([, b]) => b)]));

for (const f of ["favicon.ico", "favicon.svg", "apple-touch-icon.png", "icon-512.png", "logo-header.svg"])
  fs.copyFileSync(path.join(OUT, f), path.join(PUB, f));

const img = (f, style) => `<img src="${f}" alt="" style="${style}">`;
fs.writeFileSync(
  path.join(OUT, "preview.html"),
  `<!doctype html><meta charset="utf-8"><title>Redirect Map Builder logo</title>
<style>body{margin:0;font:13px system-ui;background:#fff;color:#202431}div{display:flex;gap:32px;align-items:center;padding:24px 32px;flex-wrap:wrap}.d{background:#202431}</style>
<div>${img("logo-horizontal-light.svg", "height:130px")}${img("logo-stacked.svg", "height:220px")}</div>
<div class="d">${img("logo-horizontal-dark.svg", "height:130px")}${img("icon-white.svg", "height:90px")}${img("logo-header.svg", "height:36px")}</div>
<div>${img("icon.svg", "height:160px")}${img("icon.svg", "height:64px")}${img("favicon-32.png", "height:32px")}${img("favicon-16.png", "height:16px")}${img("icon-transparent.svg", "height:96px")}</div>`,
);
console.log(fs.readdirSync(OUT).join(" "));
