// Renders the PWA icons from the SVG sources. Run: node scripts/generate-icons.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const sharp = require(require.resolve('sharp', { paths: [require.resolve('next')] }));
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

const jobs = [
  ['icon.svg', '../public/icons/icon-192.png', 192],
  ['icon.svg', '../public/icons/icon-512.png', 512],
  ['icon-maskable.svg', '../public/icons/icon-maskable-512.png', 512],
  // iOS ignores transparency and rounds corners itself, so use the full-bleed variant.
  ['icon-maskable.svg', '../app/apple-icon.png', 180],
];
for (const [src, out, size] of jobs) {
  await sharp(here(src), { density: 300 }).resize(size, size).png().toFile(here(out));
  console.log('wrote', out, size);
}
