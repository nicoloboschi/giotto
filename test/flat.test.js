import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toSvg, resolve } from '../lib/render.js';
import { styleWarnings } from '../lib/styles.js';
import { elementWarnings } from '../lib/edit.js';
import { usedChars, embedFonts } from '../lib/fonts.js';

const flat = JSON.parse(readFileSync(new URL('../styles/flat.json', import.meta.url), 'utf8'));

test('the flat style has no unknown fields', () => {
  assert.deepEqual(styleWarnings(flat), []);
});

test('cells: one square per item, lit ones in the accent, a lone lit one ringed, a bracket under a range', () => {
  const doc = { elements: [{ id: 'c', type: 'rectangle', content: [{ type: 'cells', count: 12, columns: 6, lit: [2, 7, 8], soft: [10], bracket: [6, 11] }] }] };
  const svg = toSvg(doc, flat);
  assert.equal((svg.match(/class="g-cell"/g) || []).length, 12);
  assert.equal((svg.match(new RegExp(`class="g-cell"[^>]*fill="${flat.accent}"`, 'g')) || []).length, 3);
  assert.equal((svg.match(/class="g-cell-ring"/g) || []).length, 1); // 7 and 8 are a run: no rings
  assert.match(svg, new RegExp(`fill="${flat.accentSoft}"`));
  assert.equal((svg.match(/class="g-cell-bracket"/g) || []).length, 1);
  assert.deepEqual(elementWarnings(doc.elements).filter((w) => /isn't drawn/.test(w)), []);
});

test('lines: placeholder text bars that fill the box', () => {
  const svg = toSvg({ elements: [{ id: 'd', type: 'rectangle', width: 80, content: [{ type: 'lines', count: 3, lit: true }] }] }, flat);
  assert.equal((svg.match(/class="g-line"/g) || []).length, 3);
});

test('group titles: upper case, a quiet note after them, and under the children on request', () => {
  const doc = { elements: [
    { id: 'g', type: 'group', x: 0, y: 0, label: { title: 'Sessions', note: 'every turn', position: 'bottom' }, children: ['a'], layout: { direction: 'row' } },
    { id: 'a', type: 'rectangle', label: { text: 'A' } },
  ] };
  const svg = toSvg(doc, flat);
  assert.match(svg, />SESSIONS</);
  assert.match(svg, /class="g-group-note"[^>]*>every turn</);
  const [g, a] = resolve(doc, flat);
  assert.equal(a.y, g.y); // the title is below, so the child starts at the top
});

test('the style arrowRoute applies to arrows that do not pick one', () => {
  const doc = { elements: [
    { id: 'a', type: 'rectangle', x: 0, y: 0, width: 80, height: 40 },
    { id: 'b', type: 'rectangle', x: 300, y: 200, width: 80, height: 40 },
    { id: 'ab', type: 'arrow', start: { id: 'a' }, end: { id: 'b' } },
  ] };
  const ab = resolve(doc, { arrowRoute: 'elbow' })[2];
  assert.ok(ab.points.length > 2);
  assert.ok(ab.points.every(([x, y], i, p) => !i || x === p[i - 1][0] || y === p[i - 1][1])); // only straight segments
});

test('fonts: the characters drawn, and the font server asked for just those', async () => {
  const svg = '<svg><style>@import url("https://fonts.googleapis.com/css2?family=Inter&amp;display=swap");</style><text>Ab<tspan>c &amp;</tspan></text></svg>';
  assert.equal(usedChars(svg), ' &Abc');
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    return url.includes('css2')
      ? { ok: true, text: async () => "@font-face{font-family:'Inter';src:url(https://fonts.gstatic.com/x.woff2) format('woff2')}" }
      : { ok: true, headers: { get: () => 'font/woff2' }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
  };
  const out = await embedFonts(svg, { fetchImpl });
  assert.match(new URL(asked[0]).searchParams.get('text'), /^ &Abc$/);
  assert.match(out, /src:url\(data:font\/woff2;base64,AQID\)/);
  assert.doesNotMatch(out, /@import/);
});
