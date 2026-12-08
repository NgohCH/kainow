// Shrinks screenshots for the repository: width at most 1000 px, JPEG quality 0.6. Usage: node shrink.mjs <file.jpg>...
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage();
for (const f of process.argv.slice(2)) {
  const src = 'data:image/jpeg;base64,' + readFileSync(f).toString('base64');
  const out = await p.evaluate(async (src) => {
    const img = new Image(); img.src = src; await img.decode();
    const w = Math.min(1000, img.width), h = Math.round(img.height * (w / img.width));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.6).split(',')[1];
  }, src);
  writeFileSync(f, Buffer.from(out, 'base64'));
}
await b.close();
