// Builds ../Kainow-User-Guide.pdf from the guide's Markdown pages, in contents order: a cover, a contents list,
// then each page on its own sheet. Links between pages become links inside the PDF; images are embedded.
// Usage: node build-pdf.mjs   (CHROME_CHANNEL as for screenshots.mjs)
import { readFileSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { chromium } from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const guide = join(here, '..');

/** Contents order. Stage 2 adds its chapters here. */
export const PAGES = [
  'README.md',
  '01-kainow-in-ten-minutes.md',
  'quick-start-member.md',
  'quick-start-project-manager.md',
  'quick-start-owner-sponsor.md',
  'quick-start-administrator.md',
  'rules-you-will-meet.md',
  'glossary.md',
];

const stem = (file) => file.replace(/\.md$/, '');
const slug = (text) => text.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');

/** Turns one page's Markdown into HTML whose ids and links are unique within the whole guide. */
export function pageHtml(file, markdown) {
  const id = stem(file);
  const renderer = new marked.Renderer();
  renderer.heading = function ({ tokens, depth }) {
    const text = this.parser.parseInline(tokens);
    return depth === 1 ? `<h1 id="${id}">${text}</h1>\n` : `<h${depth} id="${id}--${slug(text)}">${text}</h${depth}>\n`;
  };
  renderer.link = function ({ href, title, tokens }) {
    const text = this.parser.parseInline(tokens);
    let target = href;
    if (!/^[a-z]+:/i.test(href)) {
      const [path, anchor] = href.split('#');
      if (!path) target = `#${id}--${anchor}`;
      else if (path.endsWith('.md')) target = anchor ? `#${stem(path)}--${anchor}` : `#${stem(path)}`;
      else if (path.endsWith('.pdf')) return text; // the PDF itself
    }
    return `<a href="${target}"${title ? ` title="${title}"` : ''}>${text}</a>`;
  };
  renderer.image = function ({ href, text }) {
    const type = extname(href) === '.png' ? 'image/png' : 'image/jpeg';
    const data = readFileSync(join(guide, href)).toString('base64');
    return `<figure><img src="data:${type};base64,${data}" alt="${text}"><figcaption>${text}</figcaption></figure>`;
  };
  renderer.blockquote = function ({ tokens }) {
    const body = this.parser.parse(tokens);
    const kind = /<strong>Kainow says:<\/strong>/.test(body) ? 'rule' : /<strong>(Coming in a later update|Home is changing|This is the first part)/.test(body) ? 'note' : '';
    return `<blockquote${kind ? ` class="${kind}"` : ''}>${body}</blockquote>\n`;
  };
  // A line break inside a rule box separates "Kainow says", "Why" and "What to do".
  const html = marked.parse(markdown, { renderer, breaks: true, gfm: true });
  return `<section class="page" id="page-${id}">${html}</section>`;
}

function titleOf(markdown) {
  return (markdown.match(/^# (.+)$/m) ?? [, 'Untitled'])[1];
}

export function guideHtml(date) {
  const pages = PAGES.map((file) => ({ file, markdown: readFileSync(join(guide, file), 'utf8') }));
  const contents = pages
    .filter((p) => p.file !== 'README.md')
    .map((p) => `<li><a href="#${stem(p.file)}">${marked.parseInline(titleOf(p.markdown))}</a></li>`)
    .join('');
  const css = readFileSync(join(here, 'guide.css'), 'utf8');
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>Kainow user guide</title><style>${css}</style></head><body>
<section class="cover">
  <p class="eyebrow">Kainow</p>
  <h1 class="cover-title">User guide</h1>
  <p class="cover-sub">For Members, Project Managers, Deputies, Owners, Sponsors and Enterprise Administrators</p>
  <p class="cover-meta">For Kainow v0.1 · ${date} · Part 1: quick starts, rules and glossary</p>
</section>
<section class="contents"><h2>Contents</h2><ol>${contents}</ol></section>
${pages.map((p) => pageHtml(p.file, p.markdown)).join('\n')}
</body></html>`;
}

async function main() {
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' }).format(new Date());
  const channel = process.env.CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  const page = await browser.newPage();
  await page.setContent(guideHtml(date), { waitUntil: 'load' });
  const out = join(guide, 'Kainow-User-Guide.pdf');
  await page.pdf({
    path: out,
    format: 'A4',
    printBackground: true,
    margin: { top: '18mm', bottom: '18mm', left: '18mm', right: '18mm' },
    displayHeaderFooter: true,
    headerTemplate: '<div style="font-size:8px;width:100%;padding:0 18mm;color:#6b6b6b;font-family:Segoe UI,Arial,sans-serif">Kainow user guide</div>',
    footerTemplate: '<div style="font-size:8px;width:100%;padding:0 18mm;text-align:right;color:#6b6b6b;font-family:Segoe UI,Arial,sans-serif"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
  });
  await browser.close();
  console.log(out);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
