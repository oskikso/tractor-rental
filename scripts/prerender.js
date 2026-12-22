import { seoFiles } from './seo.js';
import { readFile, writeFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true }
});
try {
  const { default: App } = await vite.ssrLoadModule('/src/App.jsx');
  const { head, robots, sitemap } = seoFiles(process.env.SITE_URL);
  await writeFile('dist/robots.txt', robots);
  if (sitemap) await writeFile('dist/sitemap.xml', sitemap);
  const html = (await readFile('dist/index.html', 'utf8')).replace('</head>', head + '</head>');
  const marker = '<div id="root"></div>';
  if (!html.includes(marker)) throw new Error('Missing React root');
  const content = renderToString(createElement(App));
  await writeFile('dist/index.html', html.replace(marker, () => '<div id="root">' + content + '</div>'));
} finally {
  await vite.close();
}
