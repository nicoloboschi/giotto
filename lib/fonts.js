// Exported SVGs shown as images (<img>, a blog post, a README) can't load web fonts, so the style's
// fontUrl would fall back to a system font there. This puts the fonts inside the file instead: it asks
// the font server only for the characters the picture uses (Google Fonts' `text=`), and inlines them.

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const IMPORT = /@import url\("([^"]+)"\);/;

const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

// Every character drawn as text in the SVG.
export function usedChars(svg) {
  const chars = new Set(' ');
  for (const m of svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) for (const c of unescapeXml(m[1].replace(/<[^>]+>/g, ''))) chars.add(c);
  return [...chars].sort().join('');
}

async function get(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
  return res;
}

// Replace the style's `@import url("…fonts…")` with the fonts themselves, cut to the characters used.
// Leaves the SVG as it was when there is nothing to embed.
export async function embedFonts(svg, { fetchImpl = fetch } = {}) {
  const m = IMPORT.exec(svg);
  if (!m) return svg;
  const url = new URL(unescapeXml(m[1]));
  if (url.hostname === 'fonts.googleapis.com') url.searchParams.set('text', usedChars(svg));
  let css = await (await get(url.href, fetchImpl)).text();
  for (const [, src] of [...css.matchAll(/url\(([^)]+)\)/g)]) {
    const href = src.replace(/^['"]|['"]$/g, '');
    const res = await get(new URL(href, url).href, fetchImpl);
    const type = res.headers.get('content-type') || 'font/woff2';
    const data = Buffer.from(await res.arrayBuffer()).toString('base64');
    css = css.replace(src, `data:${type};base64,${data}`);
  }
  css = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/</g, '');
  return svg.replace(m[0], css.replace(/&/g, '&amp;'));
}
