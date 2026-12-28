// Real beat data. The page can't hear Spotify, so this studies a short public preview of the same song:
// its tempo, and how loud each of 64 frequency bands is over time. That is then looped, locked to the beat.
const RATE = 22050, N = 1024, HOP = 256, FPS = RATE / HOP, BANDS = 64;
const pause = () => new Promise(r => setTimeout(r));
const plain = s => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\s*(\(|\[| - ).*$/, '').replace(/[^\p{L}\p{N}]+/gu, '');

async function preview(t) {
  const title = t.title.replace(/\s*(\(|\[| - ).*$/, '') || t.title;
  const r = await fetch('https://itunes.apple.com/search?' + new URLSearchParams({ term: t.artist + ' ' + title, entity: 'song', limit: 25 }));
  if (!r.ok) throw new Error('preview ' + r.status);
  const near = (await r.json()).results.filter(x => x.previewUrl && plain(x.trackName) === plain(t.title) && Math.abs(x.trackTimeMillis / 1000 - t.duration) < 4
    && (plain(x.artistName).includes(plain(t.artist)) || plain(t.artist).includes(plain(x.artistName))));
  near.sort((a, b) => Math.abs(a.trackTimeMillis / 1000 - t.duration) - Math.abs(b.trackTimeMillis / 1000 - t.duration));
  return near[0]?.previewUrl;
}

/** Loudness of 64 bands over time, plus how sharply sound starts at each moment. */
async function spectrum(x) {
  const frames = Math.floor((x.length - N) / HOP), out = new Float32Array(frames * BANDS), onset = new Float32Array(frames);
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)), re = new Float32Array(N), im = new Float32Array(N), mag = new Float32Array(N / 2);
  const rev = new Uint16Array(N); for (let i = 0; i < N; i++) rev[i] = (rev[i >> 1] >> 1) | (i & 1 ? N / 2 : 0);
  const cos = Float32Array.from({ length: N / 2 }, (_, i) => Math.cos(2 * Math.PI * i / N)), sin = Float32Array.from({ length: N / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / N));
  const edge = Array.from({ length: BANDS + 1 }, (_, i) => 35 * Math.pow(10000 / 35, i / BANDS) * N / RATE);
  let old = new Float32Array(BANDS);
  for (let f = 0; f < frames; f++) {
    if (f % 150 === 149) await pause();                        // keeps the animation smooth meanwhile
    for (let i = 0; i < N; i++) { re[rev[i]] = x[f * HOP + i] * win[i]; im[i] = 0; }
    for (let len = 2; len <= N; len <<= 1) for (let h = len >> 1, s = N / len, i = 0; i < N; i += len) for (let j = 0; j < h; j++) {
      const a = i + j, b = a + h, c = cos[j * s], d = sin[j * s], tr = re[b] * c - im[b] * d, ti = re[b] * d + im[b] * c;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
    for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    const cur = new Float32Array(BANDS);
    for (let b = 0; b < BANDS; b++) {
      let v = 0; const lo = edge[b], hi = edge[b + 1];
      if (hi - lo < 1) { const c = (lo + hi) / 2, k = Math.floor(c); v = mag[k] + (mag[k + 1] - mag[k]) * (c - k); }
      else { let n = 0; for (let k = Math.floor(lo); k <= hi; k++) { v += mag[k]; n++; } v /= n; }
      out[f * BANDS + b] = v; cur[b] = Math.log1p(v * 4);
      if (f) onset[f] += Math.max(cur[b] - old[b], 0) * (b < 16 ? 2 : 1);
    }
    old = cur;
  }
  return { frames, out, onset };
}

/** Finds the beat length and where the beats fall, both in seconds. */
export function tempo(onset) {
  const n = onset.length, o = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let k = Math.max(0, i - 20); k < Math.min(n, i + 21); k++) { s += onset[k]; c++; } o[i] = Math.max(onset[i] - s / c, 0); }
  const ac = lag => { const L = Math.floor(lag), f = lag - L; let s = 0; for (let i = 0; i + L + 1 < n; i++) s += o[i] * (o[i + L] * (1 - f) + o[i + L + 1] * f); return s / (n - L); };
  let best = 0, bpm = 120;
  for (let b = 65; b < 185; b += 0.5) {
    const lag = FPS * 60 / b, v = (ac(lag) + 0.6 * ac(lag * 2) + 0.4 * ac(lag * 4)) * Math.exp(-0.5 * (Math.log2(b / 118) / 0.75) ** 2);
    if (v > best) { best = v; bpm = b; }
  }
  const comb = b => {                                         // strongest evenly spaced grid at this tempo
    const lag = FPS * 60 / b, steps = Math.ceil(lag); let top = [0, 0];
    for (let p = 0; p < steps; p++) { let s = 0, c = 0; for (let i = p; i < n - 2; i += lag) { const k = Math.floor(i), f = i - k; s += o[k] * (1 - f) + o[k + 1] * f; c++; } if (s / c > top[0]) top = [s / c, p / FPS]; }
    return top;
  };
  // A tempo can be mistaken for a simple fraction of the real one. Keep the grid whose beats are most evenly filled:
  // square roots stop a few huge hits from making up for beats with nothing on them.
  const even = b => { let m = 0; for (let x = b * 0.99; x <= b * 1.01; x += b * 0.0025) { const lag = FPS * 60 / x; let s = 0, c = 0;
    for (let i = comb(x)[1] * FPS; i < n - 3; i += lag) { const k = Math.max(Math.round(i), 1); s += Math.sqrt(Math.max(o[k - 1], o[k], o[k + 1])); c++; } m = Math.max(m, s / (c || 1)); } return m; };
  const own = even(bpm); for (const k of [1.5, 0.75, 4 / 3, 2 / 3]) if (bpm * k > 65 && bpm * k < 185 && even(bpm * k) > own * 1.08) { bpm *= k; break; }
  // Under 80 a minute is nearly always a faster song counted at half speed, as long as something lands in between.
  if (bpm < 80 && comb(bpm * 2)[0] > comb(bpm)[0] * 0.5) bpm *= 2;
  let fine = [0, 0, bpm];
  for (let b = bpm * 0.985; b < bpm * 1.015; b += 0.05) { const c = comb(b); if (c[0] > fine[0]) fine = [...c, b]; }
  // Fit a straight line through the strongest moment near every beat, which pins the tempo down far more finely.
  let lag = FPS * 60 / fine[2], from = fine[1] * FPS;
  for (const reach of [6, 4, 3]) {
    let sw = 0, sk = 0, sx = 0, skk = 0, skx = 0;
    for (let k = 0, x = from; x < n - 8; k++, x += lag) {
      const c = Math.round(x); let top = 0, w = 0, m = 0;
      for (let d = -reach; d <= reach; d++) top = Math.max(top, o[c + d] || 0);
      for (let d = -reach; d <= reach; d++) { const v = o[c + d] || 0; if (v > top * 0.5) { w += v; m += v * (c + d); } }
      if (w) { const y = m / w; sw += top; sk += top * k; sx += top * y; skk += top * k * k; skx += top * k * y; }
    }
    const det = sw * skk - sk * sk, slope = (sw * skx - sk * sx) / det;
    if (!(det > 0) || Math.abs(slope / lag - 1) > 0.02) break;
    from = (sx - slope * sk) / sw; lag = slope; if (from < 0) from += lag;
  }
  fine = [fine[0], from / FPS, FPS * 60 / lag];
  // Most modern songs are made at a whole-number tempo; use it when the measurement agrees.
  const whole = fine[2] < 95 ? Math.round(fine[2] * 2) / 2 : Math.round(fine[2]);
  if (Math.abs(whole - fine[2]) < 0.25) { const mid = from + Math.round((n / 2 - from) / lag) * lag, l = FPS * 60 / whole; fine = [fine[0], ((mid % l) + l) % l / FPS, whole]; }
  let mean = 0; for (const v of o) mean += v / n;
  return { bpm: fine[2], first: fine[1] + N / 2 / RATE, clear: fine[0] / (mean || 1) };
}

/** Where beats fall in the full song, judged from when lyric lines start. */
export function phaseFromLyrics(lines, period) {
  let x = 0, y = 0;
  for (const l of lines) { const a = 2 * Math.PI * l.start / period; x += Math.cos(a); y += Math.sin(a); }
  const n = lines.length || 1, r = Math.hypot(x, y) / n;
  return { phase: ((Math.atan2(y, x) / (2 * Math.PI)) + 1) % 1 * period, sure: n * r * r, r };
}

export class Beat {
  constructor(period, first = 0, data = null) { Object.assign(this, { period, first, data, phase: 0, source: 'guess' }); this.loop = data ? Math.floor((data.frames / FPS - first - 0.1) / (period * 4)) * period * 4 : 0; if (this.loop <= 0) this.data = null; }
  /** How hard the beat is landing right now, 0 to 1: rises just before each beat, peaks exactly on it, then falls away smoothly. */
  hit(pos) {
    const b = (pos - this.phase) / this.period, n = Math.floor(b), f = b - n, len = Math.max(this.period, 0.25);
    const fall = Math.exp(-f * len * 5.5), up = Math.min(Math.max((f - 1) * len / 0.08 + 1, 0), 1);
    return Math.max(this.force(n) * fall, this.force(n + 1) * up * up * (3 - 2 * up));
  }
  /** Strength of one beat: how much bass the preview has there. */
  force(n) {
    if (!this.data) return n % 2 ? 0.8 : 1;
    const beats = Math.round(this.loop / this.period);
    if (!this.forces) {
      const v = Array.from({ length: beats }, (_, i) => { let s = 0; const at = Math.round((this.first + i * this.period - N / 2 / RATE) * FPS);
        for (let k = Math.max(at - 2, 0); k < Math.min(at + 7, this.data.frames); k++) { let e = 0; for (let b = 0; b < 14; b++) e += this.data.levels[k * BANDS + b]; s = Math.max(s, e); } return s; });
      const top = v.slice().sort((a, b) => a - b)[Math.floor(beats * 0.9)] || 1; this.forces = v.map(x => 0.6 + 0.4 * Math.min(x / top, 1));
    }
    return this.forces[((n % beats) + beats) % beats];
  }
  /** Fills the 64 bands for this moment in the song. */
  read(pos, into) {
    const since = pos - this.phase;
    if (!this.data) { const k = Math.exp(-(((since / this.period) % 1 + 1) % 1) * 5); for (let i = 0; i < BANDS; i++) into[i] = i < 14 ? k * 0.85 : 0.12 + k * 0.25 * (0.5 + 0.5 * Math.sin(i * 1.7 + pos)); return; }
    const t = ((since % this.loop) + this.loop) % this.loop + this.first - N / 2 / RATE, x = Math.max(t * FPS, 0), k = Math.min(Math.floor(x), this.data.frames - 2), f = x - k, d = this.data.levels;
    for (let i = 0; i < BANDS; i++) { const a = d[k * BANDS + i], b = d[(k + 1) * BANDS + i]; into[i] = (a + (b - a) * f) / 255; }
  }
}

/** The rise and fall of the whole song, judged from its lyrics: the chorus is what gets sung again later on.
    Each chorus after a quieter part counts as a drop: a breath before it, then a burst on the beat. */
export class Shape {
  constructor(lines, beat = null, drops = null) {
    this.lines = lines; this.drops = drops || [];
    const words = lines.map(l => l.rows.flatMap(r => r.words.map(w => w.text)).join(' ').toLowerCase().replace(/[^\p{L}\p{N} ]+/gu, '').trim());
    const loud = words.map((w, i) => w.length > 3 && words.some((o, j) => o === w && Math.abs(lines[j].start - lines[i].start) > 20));
    for (let i = 1; i < loud.length - 1; i++) if (!loud[i] && loud[i - 1] && loud[i + 1]) loud[i] = true;
    this.loud = loud;
    if (!drops) for (let i = 0; i < loud.length;) {
      let j = i; while (j < loud.length && loud[j] === loud[i] && (j === i || lines[j].start - lines[j - 1].start < 14)) j++;
      if (loud[i] && j - i >= 3 && lines[j - 1].end - lines[i].start > 7) this.drops.push(lines[i].start);
      i = j;
    }
    if (beat) this.drops = this.drops.map(t => beat.phase + Math.round((t - beat.phase) / beat.period) * beat.period);
  }
  /** [how big the waves should be, extra burst just after a drop] */
  at(pos) {
    let i = -1; while (i + 1 < this.lines.length && this.lines[i + 1].start <= pos + 0.1) i++;
    let e = !this.lines.length ? 0.85 : i < 0 ? 0.68 : pos > this.lines[i].end + 5 ? 0.85 : this.loud[i] ? 1 : 0.75, burst = 0;
    for (const d of this.drops) { const s = pos - d; if (s > -1.2 && s < 0) e = 0.42; else if (s >= 0 && s < 8) { burst = Math.max(burst, Math.exp(-s / 1.8)); if (s < 4) e = 1; } }
    return [e, burst];
  }
}

export async function analyse(t) {
  const url = await preview(t); if (!url) return null;
  const r = await fetch(url); if (!r.ok) throw new Error('clip');
  const ctx = new OfflineAudioContext(1, 1, RATE), buf = await ctx.decodeAudioData(await r.arrayBuffer());
  const x = buf.getChannelData(0).slice();
  if (buf.numberOfChannels > 1) { const y = buf.getChannelData(1); for (let i = 0; i < x.length; i++) x[i] = (x[i] + y[i]) / 2; }
  const s = await spectrum(x), g = tempo(s.onset), levels = new Uint8Array(s.out.length), col = new Float32Array(s.frames);
  for (let b = 0; b < BANDS; b++) {
    for (let f = 0; f < s.frames; f++) col[f] = s.out[f * BANDS + b];
    const q = col.slice().sort(), lo = q[Math.floor(q.length * 0.15)], hi = q[Math.floor(q.length * 0.97)] || 1;
    for (let f = 0; f < s.frames; f++) levels[f * BANDS + b] = 235 * Math.pow(Math.min(Math.max((col[f] - lo) / (hi - lo || 1), 0), 1), 0.85);
  }
  const beat = new Beat(60 / g.bpm, g.first, { frames: s.frames, levels }); beat.bpm = g.bpm; beat.clear = g.clear;
  return beat;
}

/** Turns taps (song positions) into a beat position, and a tempo when none is known. */
export function fromTaps(taps, period) {
  if (!period) { const gaps = taps.slice(1).map((v, i) => v - taps[i]).sort((a, b) => a - b); period = gaps[gaps.length >> 1];
    const k = taps.map(v => Math.round((v - taps[0]) / period)), mk = k.reduce((a, b) => a + b) / k.length, mt = taps.reduce((a, b) => a + b) / k.length;
    period = k.reduce((s, v, i) => s + (v - mk) * (taps[i] - mt), 0) / k.reduce((s, v) => s + (v - mk) ** 2, 0); }
  return { period, ...phaseFromLyrics(taps.map(start => ({ start })), period) };
}
