// Three alternative logo directions for Redirect Map Builder.
// Run: node concepts.mjs  -> ../brand/concepts/*
import fs from "node:fs";
import path from "node:path";
import opentype from "opentype.js";
import sharp from "sharp";

const OUT = path.resolve("../brand/concepts");
fs.mkdirSync(OUT, { recursive: true });
const C = { orange: "#F79C1D", amber: "#F5AB04", ink: "#202431", white: "#FFFFFF", grey: "#6B7080" };
const font = (pkg, file) => opentype.parse(fs.readFileSync(`node_modules/@fontsource/${pkg}/files/${file}`).buffer);
const M800 = font("montserrat", "montserrat-latin-800-normal.woff");
const M900 = font("montserrat", "montserrat-latin-900-normal.woff");
const M700 = font("montserrat", "montserrat-latin-700-normal.woff");
const S600 = font("source-sans-3", "source-sans-3-latin-600-normal.woff");

function txt(f, s, x, y, size, fill, tracking = 0) {
  const p = f.getPath(s, x, y, size, { kerning: true, letterSpacing: tracking });
  return { svg: `<path d="${p.toPathData(2)}" fill="${fill}"/>`, w: f.getAdvanceWidth(s, size, { kerning: true, letterSpacing: tracking }), bb: p.getBoundingBox() };
}
/** Glyph outline centred on (cx, cy). */
function glyphCentred(f, s, cx, cy, size, fill, tracking = 0) {
  const probe = f.getPath(s, 0, 0, size, { kerning: true, letterSpacing: tracking }).getBoundingBox();
  const x = cx - (probe.x1 + probe.x2) / 2;
  const y = cy - (probe.y1 + probe.y2) / 2;
  return txt(f, s, x, y, size, fill, tracking).svg;
}

// ---------- A. Transit line: the R is one continuous route, like a metro map ----------
// Origin station at the foot of the stem, the line runs up, round the bowl and out
// along the leg to the destination station.
function iconTransit() {
  const W = 40;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="116" fill="${C.orange}"/>
  <g transform="translate(-6 -4)">
    <path d="M168 392 V132 H266 A80 80 0 0 1 266 292 H214 L296 374 H352" fill="none" stroke="${C.ink}" stroke-width="${W}" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="168" cy="392" r="30" fill="${C.orange}" stroke="${C.ink}" stroke-width="16"/>
    <circle cx="370" cy="374" r="40" fill="${C.white}" stroke="${C.ink}" stroke-width="16"/>
    <circle cx="370" cy="374" r="13" fill="${C.ink}"/>
  </g></svg>`;
}

// ---------- B. Path slash: "/r" — a URL path that has been redirected ----------
function iconSlash() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="116" fill="${C.ink}"/>
  <path d="M178 404 L262 108" stroke="${C.orange}" stroke-width="56" stroke-linecap="round"/>
  ${glyphCentred(M900, "r", 330, 290, 300, C.white)}
  <circle cx="392" cy="402" r="26" fill="${C.orange}"/></svg>`;
}

// ---------- C. Pin: a map pin with a bold R cut into it ----------
function iconPin() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="116" fill="${C.ink}"/>
  <path d="M256 448 C 216 392, 120 320, 120 224 A136 136 0 0 1 392 224 C 392 320, 296 392, 256 448 Z" fill="${C.orange}"/>
  ${glyphCentred(M900, "R", 258, 226, 190, C.ink)}</svg>`;
}

// Lockups: icon + name, each in its own type style.
function lockup(iconSvg, kind) {
  const inner = iconSvg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
  const icon = `<g transform="translate(20 20) scale(${200 / 512})">${inner}</g>`;
  const tx = 264;
  let parts = [];
  if (kind === "transit") {
    parts = [
      txt(M800, "Redirect", tx, 112, 96, C.ink, -0.01),
      txt(M700, "MAP BUILDER", tx + 4, 160, 34, C.orange, 0.28),
      txt(S600, "by Incrementors", tx + 4, 204, 26, C.grey, 0.02),
    ];
  } else if (kind === "slash") {
    const a = txt(M900, "/", tx, 122, 104, C.orange);
    parts = [
      a,
      txt(M900, "redirect", tx + a.w + 6, 122, 104, C.ink, -0.02),
      txt(M700, "map builder", tx + 8, 172, 36, C.grey, 0.06),
      txt(S600, "by Incrementors", tx + 8, 212, 24, C.orange, 0.02),
    ];
  } else {
    parts = [
      txt(M900, "REDIRECT", tx, 108, 80, C.ink, 0.02),
      txt(M700, "MAP BUILDER", tx + 4, 156, 38, C.orange, 0.2),
      txt(S600, "by Incrementors", tx + 4, 202, 26, C.grey, 0.02),
    ];
  }
  const W = Math.ceil(tx + Math.max(...parts.map((p) => p.bb.x2 - tx)) + 30);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} 240" width="${W}" height="240">${icon}${parts.map((p) => p.svg).join("")}</svg>`;
}

const concepts = [
  ["a-transit", "A · Transit line", iconTransit(), "transit"],
  ["b-slash", "B · Path slash", iconSlash(), "slash"],
  ["c-pin", "C · Map pin", iconPin(), "pin"],
];
for (const [id, , icon, kind] of concepts) {
  fs.writeFileSync(path.join(OUT, `${id}-icon.svg`), icon);
  fs.writeFileSync(path.join(OUT, `${id}-logo.svg`), lockup(icon, kind));
  await sharp(Buffer.from(icon), { density: 384 }).resize({ width: 512 }).png().toFile(path.join(OUT, `${id}-icon-512.png`));
  await sharp(Buffer.from(icon), { density: 384 }).resize({ width: 32 }).png().toFile(path.join(OUT, `${id}-icon-32.png`));
  await sharp(Buffer.from(icon), { density: 384 }).resize({ width: 16 }).png().toFile(path.join(OUT, `${id}-icon-16.png`));
}

// One comparison sheet, rendered to PNG.
const rowH = 300;
const sheetW = 1500;
const rows = concepts
  .map(([id, label, icon, kind], i) => {
    const y = i * rowH;
    const logo = lockup(icon, kind);
    const lw = Number(logo.match(/width="(\d+)"/)[1]);
    const innerLogo = logo.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
    const innerIcon = icon.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
    const lab = txt(M800, label, 40, y + 46, 30, C.ink);
    const small = (sz, x) => `<g transform="translate(${x} ${y + 200}) scale(${sz / 512})">${innerIcon}</g>`;
    return `${lab.svg}
      <g transform="translate(30 ${y + 64}) scale(${Math.min(1, 900 / lw) * 0.9})">${innerLogo}</g>
      <g transform="translate(1040 ${y + 70}) scale(${180 / 512})">${innerIcon}</g>
      ${small(48, 1250)}${small(32, 1320)}${small(16, 1374)}
      <line x1="30" x2="${sheetW - 30}" y1="${y + rowH - 6}" y2="${y + rowH - 6}" stroke="#E4E4E7" stroke-width="2"/>`;
  })
  .join("");
const sheet = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${sheetW} ${rowH * 3}" width="${sheetW}" height="${rowH * 3}"><rect width="100%" height="100%" fill="#FFFFFF"/>${rows}</svg>`;
await sharp(Buffer.from(sheet), { density: 144 }).resize({ width: sheetW }).png().toFile(path.join(OUT, "concepts-sheet.png"));
console.log("done");
