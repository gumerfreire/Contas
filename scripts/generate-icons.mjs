// Generates the PWA icons (SVG + PNG) from a single vector definition.
// Usage: npm run icons
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(import.meta.dirname, '..');
const publicDir = path.join(root, 'web', 'public');
const iconsDir = path.join(publicDir, 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

const GLYPH = `
  <rect x="132" y="124" width="196" height="80" rx="28" fill="#5eead4"/>
  <rect x="92" y="164" width="328" height="228" rx="48" fill="#ffffff"/>
  <rect x="306" y="228" width="114" height="100" rx="34" fill="#0f766e"/>
  <circle cx="368" cy="278" r="16" fill="#fbbf24"/>
`;

const roundedSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><rect width="512" height="512" rx="116" fill="#0f766e"/>${GLYPH}</svg>`;

// Full-bleed background with the glyph inside the maskable safe zone (central 80% circle).
const fullBleedSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"><rect width="512" height="512" fill="#0f766e"/><g transform="translate(256 256) scale(0.78) translate(-256 -256)">${GLYPH}</g></svg>`;

fs.writeFileSync(path.join(publicDir, 'favicon.svg'), roundedSvg);
fs.writeFileSync(path.join(iconsDir, 'icon.svg'), roundedSvg);

async function render(svg, size, file) {
  const buffer = await sharp(Buffer.from(svg)).resize(size, size).png().toBuffer();
  fs.writeFileSync(path.join(iconsDir, file), buffer);
}

await render(roundedSvg, 192, 'icon-192.png');
await render(roundedSvg, 512, 'icon-512.png');
await render(fullBleedSvg, 512, 'icon-maskable-512.png');
await render(fullBleedSvg, 180, 'apple-touch-icon.png');

console.log('Icons generated in', iconsDir);
