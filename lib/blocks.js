// Rich content inside boxes, as typed blocks: the diagram says what the content is,
// the style decides how each kind looks. Text in any block understands **bold**, `code` and blank lines.
import { measureChart } from './chart.js';
import { measureText, wrapRuns, wrapText } from './text.js';

const LINE = 1.3;
const GAP = 8; // between blocks
export const BLOCK_FIELDS = {
  title: ['text'], subtitle: ['text'], text: ['text'], list: ['items', 'ordered'], chips: ['items'], chat: ['turns'], code: ['text'], divider: [],
  rows: ['rows'], cells: ['count', 'columns', 'lit', 'soft', 'bracket', 'size'], lines: ['count', 'lit'], graph: ['nodes', 'links', 'lit', 'height'], chart: ['kind', 'labels', 'values', 'series', 'unit', 'bins', 'marks', 'lit', 'width', 'height'],
};
const ROW_FIELDS = ['tag', 'tone', 'text', 'meta', 'mark', 'mono'];
export const rowWarnings = (rows) => (Array.isArray(rows) ? rows : []).flatMap((r, i) => Object.keys(r || {}).filter((k) => !ROW_FIELDS.includes(k)).map((k) => `rows[${i}] "${k}" isn't drawn`));

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const MONO_CHAR = 0.6;

// What a box shows as blocks: its `content`, or its label and tags turned into blocks.
export function blocksOf(e) {
  if (Array.isArray(e.content)) return e.content;
  const L = e.type === 'note' ? { text: e.text } : e.label || {};
  const out = [];
  if (L.title) out.push({ type: 'title', text: L.title });
  if (L.text) out.push({ type: 'text', text: L.text });
  for (const line of L.lines || []) {
    const bullet = /^\s*[-•*]\s+/.exec(line);
    if (bullet && out.at(-1)?.type === 'list' && out.at(-1)._fromLines) out.at(-1).items.push(line.slice(bullet[0].length));
    else if (bullet) out.push({ type: 'list', items: [line.slice(bullet[0].length)], _fromLines: true });
    else out.push({ type: 'text', text: line, _fromLines: true });
  }
  if (e.tags?.length) out.push({ type: 'chips', items: e.tags });
  return out;
}

// Rich boxes read better left-aligned; a plain one-line label stays centered.
export const alignOf = (e) => e.align || e.label?.align || (e.content || e.label?.lines || e.type === 'note' ? 'left' : 'center');

export const blockText = (b) =>
  [b.text, ...(b.items || []), ...(b.turns || []).flatMap((t) => [t.who, t.text]), ...(b.rows || []).flatMap((r) => [r.tag, r.text, r.meta]), ...(b.nodes || []), ...(b.labels || []), ...(b.series || []).map((s) => s.name)].filter(Boolean).join(' ');

// Scene content can be given as rows directly ([{tag, text, meta, mark}, ...]); turn that into blocks.
export const asBlocks = (content) =>
  Array.isArray(content) && content.length && content.every((x) => x && typeof x === 'object' && !x.type && 'text' in x) ? [{ type: 'rows', rows: content }] : Array.isArray(content) ? content : [];

// ---------- markdown-lite ----------

// "Some **bold** and `code`" -> runs carrying their style, per line.
function parse(text, { mono = false, muted = false } = {}) {
  return String(text ?? '').split('\n').map((line) => {
    const words = [];
    for (const part of line.trim().split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
      if (!part) continue;
      const bold = part.startsWith('**') && part.endsWith('**') && part.length > 4;
      const code = part.startsWith('`') && part.endsWith('`') && part.length > 2;
      const inner = bold ? part.slice(2, -2) : code ? part.slice(1, -1) : part;
      words.push({ t: inner.replace(/\s+/g, ' '), bold, code: code || mono, muted, noBreak: muted }); // runs of spaces read as one, like before
    }
    return words;
  });
}

const wordW = (w, size, S, bold) => measureText(w.t, size, w.code ? MONO_CHAR : S.charWidth, w.bold || bold);
const SPACE = (size, S) => size * S.charWidth * 0.9;

// Wrap styled runs without inventing whitespace at their boundaries.
function wrapRich(text, room, size, S, bold = false, extra = []) {
  const paras = typeof text === 'string' || text == null ? parse(text) : text;
  if (extra.length) paras[paras.length - 1] = [...paras[paras.length - 1], { t: ' ' }, ...extra];
  return paras.flatMap((runs) => wrapRuns(runs, room, (r) => (r.t === ' ' ? SPACE(size, S) : wordW(r, size, S, bold))));
}

function richLine(line, x, y, size, color, anchor, S, { bold = false, cls = 'g-label', font } = {}) {
  // Neighboring words in the same style share one tspan.
  const runs = [];
  line.words.forEach((w) => {
    const text = w.t;
    const last = runs.at(-1);
    if (last && last.bold === w.bold && last.code === w.code && last.muted === w.muted) last.t += text;
    else runs.push({ t: text, bold: w.bold, code: w.code, muted: w.muted });
  });
  const tspans = runs.length
    ? runs.map((r) => {
        const attrs = (r.bold || bold ? ' font-weight="700"' : '') + (r.code ? ` font-family="${esc(S.codeFont)}"${r.muted ? '' : ` fill="${esc(S.codeText || color)}"`}` : '') + (r.muted ? ' fill-opacity="0.6" font-size="0.88em"' : '');
        return attrs ? `<tspan${attrs}>${esc(r.t)}</tspan>` : esc(r.t);
      }).join('')
    : '\u00a0'; // keeps a blank line from collapsing
  return `<text class="${cls}" x="${x}" y="${y}" font-size="${size}" font-weight="${esc(S.fontWeight)}" fill="${esc(color)}" text-anchor="${anchor}" dominant-baseline="central" font-family="${esc(font || S.labelFont || S.font)}" xml:space="preserve">${tspans}</text>`;
}

// ---------- each block: measure for a width, then draw ----------

function pills(items, room, S) {
  const size = S.tagSize, h = size + 8, rows = [[]];
  let x = 0;
  for (const t of items || []) {
    const w = measureText(t, size, S.charWidth) + 14;
    if (x && x + w > room) rows.push([]), (x = 0);
    rows.at(-1).push({ t, x, w });
    x += w + 5;
  }
  const used = rows[0].length ? rows : [];
  return { rows: used, h: used.length ? used.length * (h + 5) - 5 : 0, w: Math.max(0, ...used.map((r) => r.at(-1).x + r.at(-1).w)), pill: h, size };
}

// Lines an agent broke by hand at some other width read ragged once wrapped again ("…the" / "cheapest" /
// "evidence…"). When a line would wrap anyway, and the break falls mid-sentence (the line doesn't end a
// sentence and the next starts lowercase), the two become one paragraph and wrap as one. Lines that fit stay
// as written.
function reflow(lines, room, size, S) {
  const fits = (t) => measureText(t, size, S.charWidth) <= room;
  const out = [];
  for (const line of lines) {
    const prev = out.at(-1);
    if (prev != null && prev.trim() && line.trim() && !/[.!?:]\s*$/.test(prev) && /^\s*[a-z]/.test(line) && (!fits(prev) || !fits(line))) out[out.length - 1] = `${prev.trimEnd()} ${line.trimStart()}`;
    else out.push(line);
  }
  return out;
}

function measureBlock(b, room, size, S, align) {
  const lh = size * LINE;
  const at = (x, width, w) => (align === 'center' ? x + width / 2 : x);
  const anchor = align === 'center' ? 'middle' : 'start';
  switch (b.type) {
    case 'title': {
      const ts = Math.round(size * 1.12), lines = wrapRich(b.text, room, ts, S, true);
      return { w: Math.max(0, ...lines.map((l) => l.w)), h: lines.length * ts * LINE,
        draw: (x, y, width, color) => lines.map((l, i) => richLine(l, at(x, width), y + ts * LINE * (i + 0.5), ts, color, anchor, S, { bold: true })).join('') };
    }
    case 'text': {
      const lines = wrapRich(reflow(String(b.text ?? '').split('\n'), room, size, S).join('\n'), room, size, S);
      return { w: Math.max(0, ...lines.map((l) => l.w)), h: lines.length * lh,
        draw: (x, y, width, color) => lines.map((l, i) => richLine(l, at(x, width), y + lh * (i + 0.5), size, color, anchor, S)).join('') };
    }
    case 'list': {
      const indent = size * (b.ordered ? 1.5 : 1.1);
      const items = (b.items || []).map((it) => wrapRich(it, room - indent, size, S));
      const n = items.reduce((s, l) => s + l.length, 0);
      return { w: Math.max(0, ...items.flat().map((l) => l.w + indent)), h: n * lh,
        draw: (x, y, width, color) => {
          let out = '', row = 0;
          items.forEach((lines, i) => {
            const cy = y + lh * (row + 0.5);
            out += b.ordered
              ? `<text class="g-label" x="${x}" y="${cy}" font-size="${size}" fill="${esc(color)}" dominant-baseline="central" font-family="${esc(S.labelFont || S.font)}" font-weight="600">${i + 1}.</text>`
              : `<circle cx="${x + size * 0.35}" cy="${cy}" r="${size * 0.14}" fill="${esc(color)}"/>`;
            lines.forEach((l) => (out += richLine(l, x + indent, y + lh * (row++ + 0.5), size, color, 'start', S)));
          });
          return out;
        } };
    }
    case 'chips': {
      const p = pills(b.items, room, S);
      return { w: p.w, h: p.h,
        draw: (x, y, width) => {
          let out = '', ty = y;
          for (const row of p.rows) {
            const rowW = row.at(-1).x + row.at(-1).w, x0 = align === 'center' ? x + (width - rowW) / 2 : x;
            for (const c of row) {
              out += `<rect class="g-tag" x="${x0 + c.x}" y="${ty}" width="${c.w}" height="${p.pill}" rx="${p.pill / 2}" fill="${esc(S.tagFill)}"/>`;
              out += `<text class="g-tag-text" x="${x0 + c.x + c.w / 2}" y="${ty + p.pill / 2}" font-size="${p.size}" font-weight="500" fill="${esc(S.tagText)}" text-anchor="middle" dominant-baseline="central" font-family="${esc(S.labelFont || S.font)}">${esc(c.t)}</text>`;
            }
            ty += p.pill + 5;
          }
          return out;
        } };
    }
    case 'chat': {
      // The first speaker's bubbles sit left, everyone else's right, like a messaging app.
      const first = b.turns?.[0]?.who, ws = Math.round(size * 0.78), maxW = room * 0.84;
      const turns = (b.turns || []).map((t) => {
        const lines = wrapRich(t.text, maxW - 16, size, S);
        const w = Math.min(maxW, Math.max(...lines.map((l) => l.w), measureText(t.who || '', ws, S.charWidth, true)) + 16);
        return { t, lines, w, h: lines.length * lh + 12, mine: t.who === first };
      });
      const whoH = ws * 1.4;
      return { w: Math.max(0, ...turns.map((t) => t.w / 0.84)), h: turns.reduce((s, t) => s + whoH + t.h + 6, -6),
        draw: (x, y, width) => {
          let out = '', ty = y;
          for (const t of turns) {
            const bx = t.mine ? x : x + width - t.w;
            out += `<text class="g-chat-who" x="${t.mine ? bx + 4 : bx + t.w - 4}" y="${ty + whoH / 2}" font-size="${ws}" font-weight="700" fill="${esc(S.chatWho)}" text-anchor="${t.mine ? 'start' : 'end'}" dominant-baseline="central" font-family="${esc(S.labelFont || S.font)}">${esc(t.t.who || '')}</text>`;
            ty += whoH;
            out += `<rect class="g-chat-bubble" x="${bx}" y="${ty}" width="${t.w}" height="${t.h}" rx="10" fill="${esc(t.mine ? S.chatFill : S.chatAltFill)}"/>`;
            t.lines.forEach((l, i) => (out += richLine(l, bx + 8, ty + 6 + lh * (i + 0.5), size, S.chatText, 'start', S)));
            ty += t.h + 6;
          }
          return out;
        } };
    }
    case 'code': {
      const cs = Math.round(size * 0.9), clh = cs * LINE;
      const lines = wrapText(b.text ?? '', room - 16, cs, MONO_CHAR, { preserveSpace: true });
      return { w: Math.max(...lines.map((l) => measureText(l, cs, MONO_CHAR))) + 16, h: lines.length * clh + 12,
        draw: (x, y, width) => `<rect class="g-code" x="${x}" y="${y}" width="${width}" height="${lines.length * clh + 12}" rx="${Math.min(6, S.radius)}" fill="${esc(S.codeFill)}"/>` +
          lines.map((l, i) => `<text class="g-code-text" x="${x + 8}" y="${y + 6 + clh * (i + 0.5)}" font-size="${cs}" fill="${esc(S.codeText)}" dominant-baseline="central" font-family="${esc(S.codeFont)}" xml:space="preserve">${esc(l || '\u00a0')}</text>`).join('') };
    }
    case 'subtitle': {
      const ss = Math.round(size * 0.85), lines = wrapRich(b.text, room, ss, S);
      return { w: Math.max(0, ...lines.map((l) => l.w)), h: lines.length * ss * LINE,
        draw: (x, y, width, color) => lines.map((l, i) => richLine(l, at(x, width), y + ss * LINE * (i + 0.5), ss, color, anchor, S).replace('<text ', '<text fill-opacity="0.65" ')).join('') };
    }
    case 'rows': {
      // tag pill · text · muted meta · mark on the right; long text wraps under itself.
      // In a narrow card the tag and mark would leave the text a sliver (a fixed-width box wrapped it every
      // two words), so the tag heads its row on a line of its own, with the mark beside it.
      const rs = Math.round(size * 0.8), rlh = rs * LINE, ts = Math.round(rs * 0.82), ph = ts + 7, tagLine = Math.max(rlh, ph) + 2;
      const sized = (b.rows || []).map((r) => {
        const tagW = r.tag ? measureText(r.tag, ts, S.charWidth) * 1.05 + 12 : 0;
        const markW = r.mark ? measureText(r.mark, rs, S.charWidth) + 10 : 0;
        return { r, tagW, markW, inline: room - tagW - (tagW ? 6 : 0) - markW };
      });
      // Decided once per card, so its rows line up: all tags inline, or all on their own line.
      const heads = sized.some((x) => x.r.tag && x.inline < room * 0.6);
      const rows = sized.map(({ r, tagW, markW, inline }) => {
        const head = heads && !!r.tag;
        const meta = r.meta ? parse(String(r.meta).replace(/ /g, '\u00a0'), { muted: true })[0] : []; // a detail never splits
        const lines = wrapRich(parse(String(r.text ?? ''), { mono: r.mono }), head ? room : inline, rs, S, false, meta);
        const textW = Math.max(...lines.map((l) => l.w));
        return { r, tagW, markW, lines, heads: head,
          w: head ? Math.max(tagW + 6 + markW, textW) : tagW + (tagW ? 6 : 0) + textW + markW,
          h: head ? tagLine + lines.length * rlh : Math.max(lines.length * rlh, r.tag ? ph : 0) };
      });
      const gap = 5;
      return { w: Math.max(0, ...rows.map((x) => x.w)), h: rows.reduce((s, x) => s + x.h + gap, -gap),
        draw: (x, y, width, color) => {
          let out = '', ty = y;
          for (const row of rows) {
            const t = S.tones[row.r.tone] || {};
            if (row.r.tag) {
              out += `<rect class="g-row-tag" x="${x}" y="${ty + (rlh - ph) / 2}" width="${row.tagW}" height="${ph}" rx="${Math.min(4, S.radius)}" fill="${esc(t.fill || S.tagFill)}" stroke="${esc(t.stroke || 'none')}" stroke-opacity="0.5"/>`;
              out += `<text x="${x + row.tagW / 2}" y="${ty + rlh / 2}" font-size="${ts}" font-weight="600" fill="${esc(t.text || S.tagText)}" text-anchor="middle" dominant-baseline="central" font-family="${esc(S.labelFont || S.font)}">${esc(row.r.tag)}</text>`;
            }
            const tx = row.heads ? x : x + row.tagW + (row.tagW ? 6 : 0), top = row.heads ? ty + tagLine : ty;
            row.lines.forEach((l, i) => (out += richLine(l, tx, top + rlh * (i + 0.5), rs, color, 'start', S)));
            if (row.r.mark) out += `<text class="g-row-mark" x="${x + width}" y="${ty + rlh / 2}" font-size="${rs}" font-weight="600" fill="${esc(S.accent)}" text-anchor="end" dominant-baseline="central" font-family="${esc(S.labelFont || S.font)}">${esc(row.r.mark)}</text>`;
            ty += row.h + gap;
          }
          return out;
        } };
    }
    case 'graph': {
      // A tiny entity graph: nodes on an ellipse, links as lines, `lit` nodes in the accent color.
      const gs = Math.round(size * 0.72), nodes = b.nodes || [], lit = new Set(b.lit || []);
      const h = Math.max(44, Math.min(400, +b.height || (nodes.length > 2 ? 86 : 44))); // `height` gives a busy graph room
      // Shared text widths decide where nodes may sit.
      const lw = Object.fromEntries(nodes.map((n) => [n, measureText(n, gs, S.charWidth, lit.has(n))]));
      const sideBySide = (nodes.length === 2 ? lw[nodes[0]] + lw[nodes[1]] : 0) + 16;
      return { w: Math.min(room, Math.max(200, sideBySide)), h,
        draw: (x, y, width, color) => {
          const cx = x + width / 2, cy = y + h / 2, rx = Math.max(8, width / 2 - 34), ry = h / 2 - 12;
          const pos = Object.fromEntries(nodes.map((n, i) => {
            const a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, nodes.length);
            return [n, nodes.length === 1 ? { x: cx, y: cy } : { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) * (nodes.length === 2 ? 0 : 1) }];
          }));
          // Two nodes sit on one line, so their labels meet in the middle of a narrow card: when they
          // don't fit side by side, the first label goes above its node and the second below...
          const stacked = nodes.length === 2 && sideBySide > width;
          // ...and the two nodes spread corner to corner, so they still read as two linked things.
          if (stacked) (pos[nodes[0]] = { x: x + width * 0.25, y: cy - 5 }), (pos[nodes[1]] = { x: x + width * 0.75, y: cy + 5 });
          const below = (n, p) => (stacked ? n === nodes[1] : p.y >= cy - 1);
          // Every label stays inside the card, whatever the node positions.
          const labelX = (n, p) => Math.min(Math.max(p.x, x + lw[n] / 2), x + width - lw[n] / 2);
          let out = '';
          for (const [a, c] of b.links || []) if (pos[a] && pos[c]) out += `<line x1="${pos[a].x}" y1="${pos[a].y}" x2="${pos[c].x}" y2="${pos[c].y}" stroke="${esc(lit.has(a) && lit.has(c) ? S.accent : color)}" stroke-opacity="${lit.has(a) && lit.has(c) ? 0.9 : 0.35}" stroke-width="1.4"/>`;
          for (const n of nodes) {
            const p = pos[n], on = lit.has(n);
            out += `<circle cx="${p.x}" cy="${p.y}" r="4.5" fill="${esc(on ? S.accent : S.background)}" stroke="${esc(on ? S.accent : color)}" stroke-width="1.4"/>`;
            out += `<text x="${labelX(n, p)}" y="${p.y + (below(n, p) ? 12 : -12)}" font-size="${gs}" fill="${esc(color)}" fill-opacity="${on ? 1 : 0.7}" font-weight="${on ? 700 : 400}" text-anchor="middle" dominant-baseline="central" font-family="${esc(S.labelFont || S.font)}">${esc(n)}</text>`;
          }
          return out;
        } };
    }
    case 'cells': {
      // A grid of small squares, one per thing (a turn, a request, a row): gray shades, `lit` ones in the
      // accent with a ring, `soft` ones in the accent's wash, and an optional bracket under a range.
      const n = Math.max(0, Math.min(2000, b.count | 0)), cs = b.size || 10, gap = Math.max(3, Math.round(cs * 0.4));
      const cols = Math.max(1, Math.min(n || 1, b.columns || Math.floor((room + gap) / (cs + gap)) || 1));
      const rowsN = Math.ceil(n / cols), lit = new Set(b.lit || []), soft = new Set(b.soft || []);
      const br = Array.isArray(b.bracket) && b.bracket.length === 2 ? b.bracket.map((i) => Math.max(0, Math.min(n - 1, i | 0))) : null;
      const gridH = rowsN * (cs + gap) - gap, bracketH = br ? 12 : 0, fills = S.cellFills?.length ? S.cellFills : ['#e5e7eb'];
      // the same index always gets the same gray, so a diagram doesn't change between renders
      const shade = (i) => fills[((i * 2654435761) >>> 0) % 7 % fills.length];
      return { w: cols * (cs + gap) - gap, h: gridH + bracketH,
        draw: (x, y) => {
          let out = '';
          for (let i = 0; i < n; i++) {
            const cx = x + (i % cols) * (cs + gap), cy = y + Math.floor(i / cols) * (cs + gap);
            out += `<rect class="g-cell" x="${cx}" y="${cy}" width="${cs}" height="${cs}" fill="${esc(lit.has(i) ? S.accent : soft.has(i) ? S.accentSoft : shade(i))}"/>`;
            // a ring marks a lone lit cell; a run of them reads as a run without one
            const alone = !lit.has(i - 1) && !lit.has(i + 1);
            if (lit.has(i) && alone) out += `<rect class="g-cell-ring" x="${cx - 3.5}" y="${cy - 3.5}" width="${cs + 6}" height="${cs + 6}" fill="none" stroke="${esc(S.accent)}" stroke-width="1"/>`;
          }
          if (br) {
            // under the last row the range touches
            const [a, z] = br[0] <= br[1] ? br : [br[1], br[0]], row = Math.floor(z / cols);
            const x0 = x + (row === Math.floor(a / cols) ? a % cols : 0) * (cs + gap), x1 = x + (z % cols) * (cs + gap) + cs;
            const by = y + row * (cs + gap) + cs + 5;
            out += `<path class="g-cell-bracket" d="M${x0 + 0.5} ${by} V${by + 6.5} H${x1 - 0.5} V${by}" fill="none" stroke="${esc(S.accent)}" stroke-width="1"/>`;
          }
          return out;
        } };
    }
    case 'lines': {
      // Placeholder text: a few gray bars that read as "a document", in the accent when lit.
      const n = Math.max(1, Math.min(40, b.count || 4)), lh = Math.max(9, Math.round(size * 0.7));
      return { w: 0, h: n * lh - (lh - 3),
        draw: (x, y, width) => {
          let out = '';
          for (let i = 0; i < n; i++) {
            const w = Math.max(8, width * (i === n - 1 && n > 1 ? 0.6 : [1, 0.82, 0.92, 0.74][i % 4]));
            out += `<rect class="g-line" x="${x}" y="${y + i * lh}" width="${w}" height="3" fill="${esc(b.lit ? S.accent : S.text)}" fill-opacity="${b.lit ? 0.6 : 0.18}"/>`;
          }
          return out;
        } };
    }
    case 'chart':
      return measureChart(b, room, size, S);
    case 'divider':
      return { w: 0, h: 9, draw: (x, y, width, color) => `<line x1="${x}" y1="${y + 4.5}" x2="${x + width}" y2="${y + 4.5}" stroke="${esc(color)}" stroke-opacity="0.25" stroke-width="1"/>` };
    default:
      return { w: 0, h: 0, draw: () => '' }; // unknown types are reported as warnings, not drawn
  }
}

// All blocks of a box, stacked: returns the size they need and a draw(x, y, width, color).
export function measureBlocks(blocks, room, S, { align = 'left', size = S.fontSize } = {}) {
  // A label's lines (each a text block) join up where they were broken by hand mid-sentence (see reflow).
  const joined = [];
  for (const b of blocks) {
    const prev = joined.at(-1);
    if (b._fromLines && prev?._fromLines) {
      const r = reflow([prev.text, b.text], room, size, S);
      if (r.length === 1) { joined[joined.length - 1] = { ...prev, text: r[0] }; continue; }
    }
    joined.push(b);
  }
  const parts = joined.map((b) => measureBlock(b, room, size, S, align)).filter((p) => p.h > 0);
  return {
    w: Math.max(0, ...parts.map((p) => p.w)),
    h: parts.reduce((s, p) => s + p.h, 0) + GAP * Math.max(0, parts.length - 1),
    draw(x, y, width, color) {
      let out = '', ty = y;
      for (const p of parts) (out += p.draw(x, ty, width, color)), (ty += p.h + GAP);
      return out;
    },
  };
}
