import { seoFiles } from '../scripts/seo.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { formatPhone } from '../src/phone.js';

for (const raw of ['88005553535','78005553535','+7 (800) 555-35-35','88005553535999','9123456789']) {
  test('Вставка и ввод по цифрам ' + raw, () => {
    const expected = raw.startsWith('9') ? '+7-912-345-67-89' : '+7-800-555-35-35';
    assert.equal(formatPhone(raw), expected);
    assert.equal([...raw].reduce((value, char) => formatPhone(value + char), ''), expected);
  });
}

test('В собранной странице видны услуги, цены и корректные ссылки', async () => {
  const html = new TextDecoder('utf-8', { fatal: true }).decode(await readFile('dist/index.html'));
  assert.match(html, /<title>Аренда трактора и КамАЗа/);
  assert.match(html, /<meta name="description" content="[^"]+"/);
  assert.equal(html.split('<h1>').length, 2);
  for (const text of ['Расчистка снега', '6 000 ₽', 'Доставка песка с карьера']) assert.ok(html.includes(text), text);
  for (const [,id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes('id="' + id + '"'), id);
});

test('Город в поисковой выдаче и микроразметке', async () => {
  const html = await readFile('dist/index.html', 'utf8');
  assert.match(html, /<title>[^<]*в Нягани/);
  assert.match(html, /name="description" content="[^"]*в Нягани/);
  assert.ok(html.split('<h1>')[1].split('</h1>')[0].includes('Нягани'));
  const json = html.split('type="application/ld+json">')[1].split('</script>')[0];
  assert.equal(JSON.parse(json).areaServed.name, 'Нягань');
  assert.equal(await readFile('dist/robots.txt', 'utf8'), seoFiles(process.env.SITE_URL).robots);
});

test('Адрес страницы и карта сайта зависят от домена', () => {
  assert.equal(seoFiles().sitemap, undefined);
  assert.ok(!seoFiles().head.includes('canonical'));
  const files = seoFiles('https://example.org');
  assert.ok(files.head.includes('rel="canonical" href="https://example.org/"'));
  assert.ok(files.robots.includes('Sitemap: https://example.org/sitemap.xml'));
  assert.ok(files.sitemap.includes('<loc>https://example.org/</loc>'));
  assert.throws(() => seoFiles('https://example.org/private'));
});
