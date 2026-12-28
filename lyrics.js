// Lyrics from LRCLIB. It times whole lines, so word times are estimated from word length.
export function parse(text, duration) {
  const raw = [];
  for (const l of text.split(/\r?\n/)) {
    const tags = [...l.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
    if (!tags.length) continue;
    const last = tags.at(-1), body = l.slice(last.index + last[0].length).trim();
    for (const t of tags) raw.push([+t[1] * 60 + parseFloat(t[2].replace(':', '.')), body]);
  }
  raw.sort((a, b) => a[0] - b[0]);
  const out = [];
  raw.forEach(([start, body], i) => {
    const words = body.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w));
    if (!words.length) return;
    const next = i + 1 < raw.length ? raw[i + 1][0] : Math.max(duration, start + 4);
    out.push(build(words, start, Math.max(next, start + 0.3)));
  });
  return out;
}
export function build(words, start, next) {
  const weights = words.map(w => w.length + 2.2), total = weights.reduce((a, b) => a + b, 0);
  const sing = Math.min((next - start) * 0.88, total * 0.085 + 0.35);
  let t = start;
  const timed = words.map((text, i) => { const dur = sing * weights[i] / total, w = { text, start: t, dur }; t += dur; return w; });
  const end = Math.min(next, start + sing + 3), groups = [];
  let cur = [], n = 0;
  for (const w of timed) {
    if (cur.length && n + w.text.length > 13) { groups.push(cur); cur = []; n = 0; }
    cur.push(w); n += w.text.length + 1;
  }
  if (cur.length) groups.push(cur);
  return { start, end, rows: groups.map((words, i) => ({ words, exit: i + 2 < groups.length ? groups[i + 2][0].start - 0.12 : end - 0.22 })) };
}
// Finds the best lyrics there are. Same method as LyricFinder in the Mac and iPhone apps: properly timed lyrics first,
// then ones timed for another version, then plain words spread over the song.
const plain = s => s.replace(/&/g, 'and').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const clean = s => s.replace(/\s*(\(|\[| - | feat\.? | ft\.? ).*$/i, '') || s;
const KINDS = ['live', 'remix', 'mix', 'acoustic', 'instrumental', 'karaoke', 'demo', 'sped', 'slowed', 'nightcore', 'unplugged', 'reprise'], SPEED = /\b(sped|slowed|nightcore)\b/i;
const kind = s => { const w = new Set(s.toLowerCase().split(/[^\p{L}]+/u)); return KINDS.filter(k => w.has(k)).join(); };
function isSong(h, title, artist) {
  if (!h.trackName || !h.artistName || !(plain(h.trackName) === plain(title) || plain(clean(h.trackName)) === plain(clean(title)))) return false;
  const a = plain(h.artistName), all = plain(artist), first = plain(artist.split(', ')[0]);
  return a === all || a === first || (first.length > 2 && a.includes(first)) || (a.length > 2 && all.includes(a));
}
const stamp = t => `[${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}]`;
/** Listed lengths are often wrong, or differ only by silence at the end. So when none match, lyrics are still fully
    trusted if most versions, and at least three, start and end their singing at the same moments, within this song. */
export function agreed(all, duration) {
  const spans = all.map(s => { const l = parse(s, duration); return l.length ? [l[0].start, l.at(-1).start] : [-9, 9e9]; });
  const like = spans.map(a => spans.filter(b => Math.abs(a[0] - b[0]) < 0.7 && Math.abs(a[1] - b[1]) < 0.7).length), i = like.indexOf(Math.max(...like));
  if (i < 0 || like[i] < 3 || like[i] * 2 <= all.length || spans[i][0] < 0 || spans[i][1] > duration - 1 || spans[i][1] < duration * 0.6) return null;
  return all[i];
}
/** Spreads untimed words over the song: longer lines get more time, and gaps between verses get a pause. */
export function spread(text, duration) {
  const rows = []; let gap = 0;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) { gap = rows.length ? 14 : 0; continue; }
    if (/^\[.*\]$/.test(l) || !/[\p{L}\p{N}]/u.test(l)) continue;
    if (gap) { rows.at(-1)[1] += gap; gap = 0; }
    rows.push([l, l.length + 12]);
  }
  if (rows.length < 2 || duration <= 20) return null;
  const from = Math.min(duration * 0.08, 15), total = rows.reduce((a, r) => a + r[1], 0); let at = from;
  return rows.map(([l, w]) => { const s = stamp(at) + l; at += w / total * (duration * 0.95 - from); return s; }).join('\n');
}
/** Returns { text, note, guessed }, or { instrumental } when there are none. Throws if the service can't be reached.
    `last`: no more tries are coming, so settle for less. */
export async function fetchLyrics(t, last = false) {
  const key = 'lrc2:' + t.id, saved = localStorage.getItem(key);
  if (saved) return { text: saved };
  let failed = null;
  const get = async (url, q) => {
    try {
      const r = await fetch(url + (q ? '?' + new URLSearchParams(q) : ''), { signal: AbortSignal.timeout(15000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('lyrics ' + r.status);
      return await r.json();
    } catch (e) { failed = e; return null; }
  };
  const sure = text => {
    try { localStorage.setItem(key, text); }
    catch { for (const k of Object.keys(localStorage)) if (k.startsWith('lrc')) localStorage.removeItem(k); }
    return { text };
  };
  const api = 'https://lrclib.net/api/', artist = t.artists || t.artist, first = t.artist, short = clean(t.title), mine = kind(t.title);
  const sung = h => h.syncedLyrics ? parse(h.syncedLyrics, t.duration) : [], away = h => Math.abs((h.duration || 0) - t.duration);
  let hits = [];
  const h = await get(api + 'get', { artist_name: first, track_name: t.title, album_name: t.album, duration: Math.round(t.duration) });
  if (h) { if (sung(h).length) return sure(h.syncedLyrics); hits.push(h); }
  const asks = [{ artist_name: first, track_name: t.title }, { artist_name: first, track_name: short }, { q: first + ' ' + short }], asked = new Set();
  for (const q of asks) {
    const id = JSON.stringify(q); if (asked.has(id)) continue; asked.add(id);
    hits = hits.concat((await get(api + 'search', q) || []).filter(h => isSong(h, t.title, artist) && !hits.some(o => o.id === h.id)));
    const same = hits.filter(h => kind(h.trackName || '') === mine && sung(h).length).sort((a, b) => away(a) - away(b));
    if (same.length && away(same[0]) < 4) return sure(same[0].syncedLyrics);
    const a = agreed(same.map(h => h.syncedLyrics), t.duration); if (a) return sure(a);
  }
  if (failed && !last) throw failed;
  const off = 'Timing may be slightly off for this version', guess = 'Only plain lyrics exist, so the timing is estimated';
  const cost = h => away(h) + (sung(h).at(-1).start > t.duration ? 30 : 0) + (kind(h.trackName || '') === mine ? 0 : 60);
  const best = hits.filter(h => sung(h).length).sort((a, b) => cost(a) - cost(b))[0];
  if (best) {
    // Sped-up and slowed versions are the same song at another speed.
    if (best.duration > 20 && SPEED.test(t.title) && !SPEED.test(best.trackName))
      return { note: off, text: best.syncedLyrics.replace(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g, (_, m, s) => stamp((+m * 60 + +s.replace(':', '.')) * t.duration / best.duration)) };
    return { text: best.syncedLyrics, note: off };
  }
  const words = hits.map(h => h.plainLyrics).find(p => p?.length > 20), a = words && spread(words, t.duration);
  if (a) return { text: a, note: guess, guessed: true };
  if (hits.some(h => h.instrumental) || mine.includes('instrumental')) return { instrumental: true };
  const o = await get(`https://api.lyrics.ovh/v1/${encodeURIComponent(first)}/${encodeURIComponent(short)}`), b = o?.lyrics && spread(o.lyrics, t.duration);
  if (b) return { text: b, note: guess, guessed: true };
  if (failed) throw failed;
  return {};
}
