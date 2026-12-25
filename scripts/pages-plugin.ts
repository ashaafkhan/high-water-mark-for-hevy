// Writes the pages that src/app/pages.ts describes, from index.html as the build leaves it, with the sitemap and robots.txt.
import type { Plugin } from 'vite';
import { APP, PAGES, pageAt, SHARE, TEXTS, type RealPage } from '../src/app/pages.ts';
import { BRAND } from '../src/brand.ts';

const ORIGIN = `https://${BRAND.address}`;
const HEAD = '<!--page-head-->';
const TEXT = '<!--page-text-->';

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const named = (name: string, content: string) => `<meta name="${name}" content="${escaped(content)}">`;
const og = (property: string, content: string | number) => `<meta property="og:${property}" content="${escaped(String(content))}">`;

/** An address without a page of its own has no canonical one either. */
function headOf({ title, description }: Omit<RealPage, 'path'>, path?: string): string {
  const address = path && ORIGIN + path;
  return [
    `<title>${escaped(title)}</title>`,
    named('description', description),
    address ? `<link rel="canonical" href="${address}">` : named('robots', 'noindex'),
    og('type', 'website'), og('title', title), og('description', description), address && og('url', address),
    og('image', ORIGIN + SHARE.file), og('image:width', SHARE.width), og('image:height', SHARE.height), og('image:alt', SHARE.alt),
    named('twitter:card', 'summary_large_image'),
  ].filter(Boolean).join('\n');
}

const NEEDS_SCRIPT = '<p>The maps are drawn in your browser, so this page needs JavaScript.</p>';

function textOf(path?: string): string {
  const text = path && TEXTS[path];
  if (!text) return `<h1>${escaped(BRAND.fullName)}</h1>\n${NEEDS_SCRIPT}`;
  const links = PAGES.filter(page => page.path !== path).map(page => `<li><a href="${page.path}">${escaped(TEXTS[page.path]!.link)}</a></li>`);
  return [
    '<main class="reading">', `<h1>${escaped(text.h1)}</h1>`, ...text.paragraphs.map(p => `<p>${escaped(p)}</p>`), NEEDS_SCRIPT,
    `<ul>${links.join('')}</ul>`, `<p>${escaped(BRAND.independence)}</p>`, '</main>',
  ].join('\n');
}

/** The shell with the words of `path`, or with those of the app page. */
export function fill(shell: string, path?: string): string {
  const page = path === undefined ? undefined : pageAt(path);
  return shell.replace(HEAD, () => headOf(page ?? APP, page?.path)).replace(TEXT, () => textOf(page?.path));
}

const sitemap = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PAGES.map(({ path }) => `<url><loc>${ORIGIN}${path}</loc></url>`).join('\n')}
</urlset>
`;
const robots = () => `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`;

export function pages(): Plugin {
  return {
    name: 'pages',
    enforce: 'post',
    transformIndexHtml(html, { server, originalUrl }) {
      // In a build the marks stay until every file is written at once.
      return server ? fill(html, new URL(originalUrl ?? '/', 'http://localhost').pathname) : html;
    },
    generateBundle(_, bundle) {
      const index = bundle['index.html'];
      if (index?.type !== 'asset') return this.error('index.html is not in the build yet');
      const shell = String(index.source);
      if (!shell.includes(HEAD) || !shell.includes(TEXT)) return this.error('index.html has lost the marks for the words of each page');
      const write = (fileName: string, source: string) => this.emitFile({ type: 'asset', fileName, source });
      index.source = fill(shell, '/');
      for (const { path } of PAGES) if (path !== '/') write(`${path.slice(1)}/index.html`, fill(shell, path));
      // The host answers unknown addresses with 404.html, and the app says so in its own words.
      for (const file of ['app.html', '404.html']) write(file, fill(shell));
      write('sitemap.xml', sitemap());
      write('robots.txt', robots());
    },
  };
}
