export function seoFiles(siteUrl) {
  const services = ['Аренда трактора с водителем', 'Уборка снега', 'Земляные работы',
    'Доставка песка с карьера КамАЗом', 'Вывоз строительного мусора КамАЗом',
    'Совместная работа трактора и КамАЗа'];
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Service',
    name: 'Аренда спецтехники в Нягани',
    areaServed: { '@type': 'City', name: 'Нягань' },
    serviceType: services
  };
  let head = '';
  let robots = 'User-agent: *\nDisallow: /api/\n';
  let sitemap;
  if (siteUrl) {
    const url = new URL(siteUrl);
    if (url.protocol !== 'https:' || url.href !== url.origin + '/') {
      throw new Error('SITE_URL must be an HTTPS origin without credentials, path, query or fragment');
    }
    data.url = url.href;
    head = '<link rel="canonical" href="' + url.href + '" />';
    robots += 'Sitemap: ' + url.href + 'sitemap.xml\n';
    sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>' +
      url.href + '</loc></url></urlset>\n';
  }
  head += '<script type="application/ld+json">' + JSON.stringify(data) + '</script>';
  return { head, robots, sitemap };
}
