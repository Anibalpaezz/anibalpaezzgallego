// Genera la imagen social de 1200x630: node scripts/generate-og.mjs
//
// Usa Fraunces (titular) e Inter (texto), las mismas familias que la web.
// Google Fonts sirve una instancia estática en TTF para el user-agent antiguo
// que se envía más abajo. El primer uso necesita conexión; después queda en
// node_modules/.cache/og-fonts para que el script funcione sin red.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = path.join(ROOT, "public/photos/og-image.png");
const CACHE_DIR = path.join(ROOT, "node_modules/.cache/og-fonts");

const NAME = "Aníbal Páez Gallego";
const ROLE = "Analista técnico-funcional · BBVA CIB";
const DOMAIN = "anibalpaezzgallego.com";

// hsl(250 70% 60%), el primario del tema oscuro por defecto.
const ACCENT = "#6952e0";
const INK = "#f4f1ea";
const BACKGROUND = "#17151f";

const FONTS = [
  {
    cssFamily: "Fraunces:opsz,wght@144,600",
    family: "Fraunces",
    weight: 600,
    text: NAME,
  },
  {
    cssFamily: "Inter:wght@400",
    family: "Inter",
    weight: 400,
    text: `${ROLE} ${DOMAIN}`,
  },
];

// Google Fonts devuelve TTF en lugar de WOFF2 con este user-agent.
const FONT_UA =
  "Mozilla/5.0 (Linux; U; Android 2.2; en-us; Nexus One Build/FRF91) AppleWebKit/533.1 (KHTML, like Gecko) Version/4.0 Mobile Safari/533.1";

function escapeXml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function getFontFile(font) {
  const hash = createHash("sha1")
    .update(`${font.cssFamily}\n${font.text}`)
    .digest("hex")
    .slice(0, 12);
  const file = path.join(
    CACHE_DIR,
    `${font.family.toLowerCase()}-${font.weight}-${hash}.ttf`,
  );

  if (existsSync(file)) return file;

  const url =
    "https://fonts.googleapis.com/css2?family=" +
    font.cssFamily +
    "&text=" +
    encodeURIComponent(font.text) +
    "&display=swap";

  let css;
  try {
    const response = await fetch(url, { headers: { "User-Agent": FONT_UA } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    css = await response.text();
  } catch (error) {
    throw new Error(
      `No se pudo descargar ${font.family} desde Google Fonts (${error.message}). ` +
        "Este script necesita conexión la primera vez para cachear las fuentes.",
    );
  }

  const match = /src:\s*url\((https:[^)]+)\)\s*format\('truetype'\)/.exec(css);
  if (!match) {
    throw new Error(
      `Google Fonts no devolvió un TTF para ${font.family}. Respuesta:\n${css}`,
    );
  }

  const response = await fetch(match[1]);
  if (!response.ok) {
    throw new Error(
      `No se pudo descargar el TTF de ${font.family} (HTTP ${response.status}).`,
    );
  }

  await mkdir(CACHE_DIR, { recursive: true });
  await writeFile(file, Buffer.from(await response.arrayBuffer()));
  return file;
}

const fontFiles = await Promise.all(FONTS.map(getFontFile));

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="${BACKGROUND}" />
  <line x1="96" y1="248" x2="624" y2="248" stroke="${ACCENT}" stroke-width="3" />
  <text x="96" y="362" font-family="Fraunces" font-weight="600" font-size="88" fill="${INK}">${escapeXml(NAME)}</text>
  <text x="96" y="432" font-family="Inter" font-weight="400" font-size="34" fill="#b8b4c0">${escapeXml(ROLE)}</text>
  <text x="96" y="566" font-family="Inter" font-weight="400" font-size="22" fill="#8c8798">${escapeXml(DOMAIN)}</text>
</svg>`;

const resvg = new Resvg(svg, {
  fitTo: { mode: "width", value: 1200 },
  font: {
    fontFiles,
    loadSystemFonts: false,
    defaultFontFamily: "Inter",
  },
});

const png = resvg.render().asPng();
await mkdir(path.dirname(OUTPUT), { recursive: true });
await writeFile(OUTPUT, png);

console.log(
  `og-image.png generada: ${path.relative(ROOT, OUTPUT)} (${png.length} bytes, 1200x630)`,
);
