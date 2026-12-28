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
/** Listed lengths are often wrong, or differ only by silence at the end. So when none match, lyrics are still
    trusted if most versions, and at least three, start and end their singing at the same moments, within this song. */
export function agreed(all, duration) {
  const spans = all.map(s => { const l = parse(s, duration); return l.length ? [l[0].start, l.at(-1).start] : [-9, 9e9]; });
  const like = spans.map(a => spans.filter(b => Math.abs(a[0] - b[0]) < 0.7 && Math.abs(a[1] - b[1]) < 0.7).length), i = like.indexOf(Math.max(...like));
  if (i < 0 || like[i] < 3 || like[i] * 2 <= all.length || spans[i][0] < 0 || spans[i][1] > duration - 1 || spans[i][1] < duration * 0.6) return null;
  return all[i];
}
/** Returns LRC text, or null when there are no synced lyrics. Throws if the service can't be reached. */
export async function fetchLyrics(t) {
  const key = 'lrc:' + t.id, hit = localStorage.getItem(key);
  if (hit) return hit;
  const get = async (path, q) => {
    const r = await fetch('https://lrclib.net/api/' + path + '?' + new URLSearchParams(q));
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('lyrics ' + r.status);
    return r.json();
  };
  let found = (await get('get', { artist_name: t.artist, track_name: t.title, album_name: t.album, duration: Math.round(t.duration) }))?.syncedLyrics;
  if (!found) {
    const clean = t.title.replace(/\s*(\(|\[| - ).*$/, '');
    for (const title of new Set([t.title, clean || t.title])) {
      const hits = (await get('search', { artist_name: t.artist, track_name: title }) || [])
        .filter(h => h.syncedLyrics), near = hits.filter(h => Math.abs(h.duration - t.duration) < 4)
        .sort((a, b) => Math.abs(a.duration - t.duration) - Math.abs(b.duration - t.duration));
      found = near[0]?.syncedLyrics || agreed(hits.map(h => h.syncedLyrics), t.duration);
      if (found) break;
    }
  }
  if (!found) return null;
  try { localStorage.setItem(key, found); }
  catch { for (const k of Object.keys(localStorage)) if (k.startsWith('lrc:')) localStorage.removeItem(k); }
  return found;
}
