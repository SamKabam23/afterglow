import * as SH from './shaders.js';
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

/** Two vivid, distinct colours from album art pixels (40x40 RGBA). Returns [[r,g,b],[r,g,b]] in 0...1. */
export function albumColors(px) {
  const N = 24, w = new Float64Array(N), sat = new Float64Array(N), bri = new Float64Array(N);
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255, mx = Math.max(r, g, b), df = mx - Math.min(r, g, b);
    if (mx <= 0.12 || df <= 0.06) continue;
    let h = mx === r ? (g - b) / df : mx === g ? 2 + (b - r) / df : 4 + (r - g) / df;
    h = (h / 6 + 1) % 1;
    const s = df / mx, k = Math.floor(h * N) % N, q = s * s * mx;
    w[k] += q; sat[k] += s * q; bri[k] += mx * q;
  }
  const rgb = (h, s, v) => [5, 3, 1].map(n => { const k = (n + h * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); });
  const col = k => [(k + 0.5) / N, clamp(sat[k] / w[k] * 1.1, 0.35, 0.92), clamp(bri[k] / w[k] * 1.3, 0.75, 1)];
  let a = 0; for (let k = 1; k < N; k++) if (w[k] > w[a]) a = k;
  if (w[a] <= 1.5) return [rgb(0.6, 0.08, 0.95), rgb(0.62, 0.25, 0.45), rgb(0.58, 0.12, 0.8), rgb(0.6, 0.04, 1)];
  let far = -1; for (let k = 0; k < N; k++) { const d = Math.abs(k - a); if (Math.min(d, N - d) >= 3 && (far < 0 || w[k] > w[far])) far = k; }
  const c = col(a), d = w[far] > w[a] * 0.06 ? col(far) : [(c[0] + 0.09) % 1, c[1], c[2] * 0.55];
  // Two more for the waves: other colours really on the cover, or close relatives of the first two.
  const more = [], used = [a, far];
  for (const k of [...w.keys()].sort((x, y) => w[y] - w[x])) if (more.length < 2 && w[k] > w[a] * 0.05 && used.every(u => Math.min(Math.abs(k - u), N - Math.abs(k - u)) >= 2)) { used.push(k); more.push(col(k)); }
  if (more.length < 1) more.push([(c[0] + 0.05) % 1, c[1] * 0.9, 1]);
  if (more.length < 2) more.push([(d[0] + 0.95) % 1, d[1] * 0.85, Math.max(d[2], 0.85)]);
  return [c, d, ...more].map(k => rgb(...k));
}
function boxBlur(d, n, r) {
  const t = new Float32Array(n * n * 4); let src = Float32Array.from(d), dst = t;
  for (let pass = 0; pass < 6; pass++) {
    const step = pass % 2 ? n * 4 : 4, line = pass % 2 ? 4 : n * 4;
    for (let j = 0; j < n; j++) for (let c = 0; c < 4; c++) {
      const o = j * line + c; let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[o + clamp(k, 0, n - 1) * step];
      for (let i = 0; i < n; i++) { dst[o + i * step] = sum / (2 * r + 1); sum += src[o + Math.min(i + r + 1, n - 1) * step] - src[o + Math.max(i - r, 0) * step]; }
    }
    [src, dst] = [dst, src];
  }
  return Uint8Array.from(src);
}

const FONTS = [['600', '-apple-system, system-ui, Roboto, sans-serif', 1, -0.022], ['900', '-apple-system, system-ui, Roboto, sans-serif', 0.92, -0.022],
  ['700', 'ui-rounded, "SF Pro Rounded", system-ui, Roboto, sans-serif', 1, 0]];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas; this.maxScale = Math.min(devicePixelRatio || 1, 2); this.scale = this.maxScale;
    this.pulse = { bass: 0, mid: 0, treble: 0, level: 0, beat: 0, sp: new Float32Array(64), flow: 0, time: 0, spin: 0, presence: 0, avg: 0, hit: 0, energy: 0.7, burst: 0 };
    this.dim = 0; this.fade = 0; this.mode = null; this.modeFade = 1; this.shown = null; this.last = 0;
    this.waveData = new Float32Array(1280); this.artChanged = -10; this.artSource = null;
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.gl = null; });
    canvas.addEventListener('webglcontextrestored', () => this.init());
    this.init();
  }
  init() {
    const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('webgl');
    this.words = new Map(); this.rendered = 0;
    const make = (v, f) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
      const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name.replace('[0]', '')] = gl.getUniformLocation(p, name); }
      return { p, u };
    };
    this.gl = gl;
    this.pArt = make(SH.fullV, SH.artF); this.pGlow = make(SH.fullV, SH.glowF); this.pLyr = make(SH.lyrV, SH.lyrF);
    gl.bindVertexArray(gl.createVertexArray());
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const black = this.tex(1, 1, new Uint8Array([0, 0, 0, 255]));
    this.art = [black, black]; this.blur = [black, black];
    this.wave = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.wave);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, 160, 8);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    if (this.artSource) this.setArt(this.artSource, true);
  }
  tex(w, h, src, mips) {
    const gl = this.gl, t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    if (src instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (mips) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  /** Takes an image or canvas, fades to it, and returns its two colours. */
  setArt(img, instant) {
    this.artSource = img;
    const draw = n => { const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d', { willReadFrequently: n < 640 }); x.drawImage(img, 0, 0, n, n); return [c, x]; };
    const [big] = draw(640), [, sx] = draw(160), [, tx] = draw(40);
    if (this.gl) {
      const old = [this.art[0], this.blur[0]];
      this.art = [this.art[1], this.tex(640, 640, big, true)];
      this.blur = [this.blur[1], this.tex(160, 160, boxBlur(sx.getImageData(0, 0, 160, 160).data, 160, 13))];
      for (const [i, t] of old.entries()) if (t !== [this.art, this.blur][i][0]) this.gl.deleteTexture(t);
    }
    this.artChanged = instant ? -10 : performance.now() / 1000;
    return albumColors(tx.getImageData(0, 0, 40, 40).data);
  }
  /** A word drawn once, then scaled and blurred on the GPU. */
  word(text, style, px) {
    const key = style + '|' + px + '|' + text, hit = this.words.get(key);
    if (hit) { this.words.delete(key); this.words.set(key, hit); return hit; }
    this.rendered++;
    const [weight, family, , track] = FONTS[style], c = this.pen ||= document.createElement('canvas'), x = c.getContext('2d'), pad = Math.ceil(px * 0.5);
    const set = () => { x.font = `${weight} ${px}px ${family}`; if ('letterSpacing' in x) x.letterSpacing = (px * track) + 'px'; };
    set();
    const adv = x.measureText(text).width, w = Math.ceil(adv + pad * 2) + 1, h = Math.ceil(px * 1.2 + pad * 2);
    c.width = w; c.height = h; set();
    x.fillStyle = '#000'; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.fillText(text, pad, pad + px * 0.95);
    const stops = [0]; for (let i = 1; i <= text.length; i++) stops.push(x.measureText(text.slice(0, i)).width / Math.max(adv, 1));
    const word = { tex: this.tex(w, h, c, true), w, h, pad, stops };
    this.words.set(key, word);
    if (this.words.size > 120) for (const [k, v] of [...this.words].slice(0, 50)) { this.gl.deleteTexture(v.tex); this.words.delete(k); }
    return word;
  }
  /** Motion follows the song's own beat data when there is some, otherwise a gentle pulse. */
  step(t, playing, pos, beat, shape) {
    const m = this.pulse, dt = clamp(t - this.last, 0, 0.1), sp = m.sp; this.last = t;
    const kick = Math.pow(0.5 + 0.5 * Math.cos(pos * 2 * Math.PI * 1.6), 5);
    const live = this.live ||= new Float32Array(64); if (beat && playing) beat.read(pos + 0.03, live);   // slightly early, to cover the easing below
    for (let i = 0; i < 64; i++) {
      const v = playing ? beat ? live[i] : (i < 14 ? kick * 0.6 : 0.12) + 0.22 * (0.5 + 0.5 * Math.sin(pos * (1.3 + i * 0.07) + i * 1.7)) : 0;
      sp[i] += (v - sp[i]) * (1 - Math.exp(-dt * (v > sp[i] ? 28 : 7)));
    }
    const avg = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += sp[i]; return s / (b - a); };
    m.bass = avg(0, 14); m.mid = avg(14, 40); m.treble = avg(40, 64); m.level = avg(0, 64);
    m.avg += (m.bass - m.avg) * (1 - Math.exp(-dt * 1.2));
    m.beat = Math.max(m.beat * Math.exp(-dt * 6), clamp((m.bass - m.avg * 1.15) * 3, 0, 1));
    // The jump comes straight from the song position, so it can't drift or arrive late.
    const hit = playing && beat ? beat.hit(pos + 0.035) : m.beat * 0.5; m.hit += (hit * m.presence - m.hit) * (1 - Math.exp(-dt * 90));   // early by what the smoothing and the screen take
    if (beat) m.beat = m.hit;                                  // so the cover, record and edge glow move on it too
    const [en, burst] = shape && playing ? shape.at(pos) : [0.75, 0];
    m.energy += (en - m.energy) * (1 - Math.exp(-dt * (en > m.energy ? 9 : 2.5))); m.burst += (burst - m.burst) * (1 - Math.exp(-dt * 22));
    m.presence += ((playing ? 1 : 0) - m.presence) * (1 - Math.exp(-dt * 3));
    m.flow = (m.flow + dt * (0.05 + m.level * 0.12)) % 1; m.time += dt * (0.35 + m.level * 1.1);
    m.spin = (m.spin + dt * 2.6 * m.presence) % (2 * Math.PI);
    return dt;
  }
  /** Four sheets of light, each a row of rounded peaks. Peaks follow their own part of the sound; all of them jump on the beat. */
  waves(dt) {
    const m = this.pulse, h = this.peaks ||= new Float32Array(12), t = m.time, N = 160, en = m.presence * m.energy;
    for (let i = 0; i < 12; i++) {
      const b = (i * 5) % 12 * 3.6, j = Math.floor(b), v = (m.sp[j] + m.sp[j + 1] + m.sp[j + 2]) / 3;
      h[i] += (v - h[i]) * (1 - Math.exp(-dt * (v > h[i] ? 15 : 4.5)));
    }
    for (let i = 0; i < 4; i++) {
      const F = i * 2 * N, B = F + N; this.waveData.fill(0.006, F, B + N);
      for (let p = 0; p < 3; p++) {
        const q = i * 3 + p, s = q * 2.399, c = 0.15 + 0.275 * p + 0.062 * ((i * 3) % 4) + 0.03 * Math.sin(t * 0.55 + s), mid = 1 - Math.abs(c - 0.5) * 0.95;
        const size = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(s * 3.1 + t * 0.21)), wide = (0.034 + 0.026 * (0.5 + 0.5 * Math.sin(s * 1.7))) * (1 + 0.25 * m.hit);
        const tall = Math.min((0.02 + en * size * mid * (0.07 + 0.16 * h[q] + 0.19 * m.hit)) * (1 + 0.45 * m.burst), 0.4), lean = 0.022 * Math.sin(s + t * 0.4);
        for (let k = 0; k < N; k++) {
          const x = k / (N - 1), a = (x - c) / wide, d = (x - c - lean - wide * 0.7) / (wide * 1.35);
          if (a * a < 14) this.waveData[F + k] += tall * Math.exp(-a * a * 0.62);
          if (d * d < 14) this.waveData[B + k] += tall * 0.5 * Math.exp(-d * d * 0.55);
        }
      }
    }
  }
  /** Lowers the resolution a notch if the phone can't keep up, and undoes it if that made no difference
      (Low Power Mode caps the screen at 30 frames a second however little there is to draw). */
  adapt(t) {
    const gap = t - this.last, q = this.quality ||= { sum: 0, n: 0, before: 0, settled: false };
    if (q.settled || gap <= 0 || gap > 0.2) return;
    q.sum += gap; if (++q.n < 90) return;
    const mean = q.sum / q.n; q.sum = q.n = 0;
    if (q.before && mean > q.before * 0.88) { this.scale = q.from; q.settled = true; return; }
    q.before = 0;
    if (mean > 0.0195 && this.scale > 1) { q.before = mean; q.from = this.scale; this.scale = Math.max(1, this.scale - 0.35); }
  }
  frame(t, s, p) {
    const gl = this.gl; if (!gl || gl.isContextLost()) return;
    this.adapt(t); this.rendered = 0;
    const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight, k = this.scale, W = Math.round(cw * k), H = Math.round(ch * k);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    const raw = p.playing ? p.basePos + t - p.baseTime : p.basePos, pos = raw + s.offset, dt = this.step(t, p.playing, raw, p.beat, p.shape), m = this.pulse;
    this.shown ||= p.colors.map(c => [...c]);
    this.shown.forEach((c, i) => c.forEach((v, j) => { c[j] += (p.colors[i][j] - v) * (1 - Math.exp(-dt * 4)); }));
    this.fade += ((s.glowOn && p.playing ? 1 : 0) - this.fade) * (1 - Math.exp(-dt * 3));
    const active = s.lyricsOn && p.lines.some(l => pos > l.start - 0.6 && pos < l.end + 0.8);
    this.dim += ((active ? 1 : 0) - this.dim) * (1 - Math.exp(-dt * 2.6));
    this.mode ??= s.display;
    if (this.mode !== s.display) { this.modeFade -= dt * 5; if (this.modeFade <= 0) { this.modeFade = 0; this.mode = s.display; } } else this.modeFade = Math.min(this.modeFade + dt * 2.5, 1);
    const tall = ch > cw, mixv = clamp((t - this.artChanged) / 0.9, 0, 1), [c1, c2, c3, c4] = this.shown;
    const place = this.mode === 2 ? [tall ? 0.55 : 0.62, 1] : tall ? [0.4, this.mode === 1 ? 0.74 : 0.9] : [0.435, 0.74];
    if (tall && this.mode !== 2) {                             // small phones: stay clear of the title and buttons
      const room = ch - 250, wide = this.mode === 0 && s.effect === 2 ? 0.565 : 0.53;
      place[0] = Math.min(place[0], room / 2 / ch); place[1] = Math.min(place[1], (Math.min(place[0] * ch, room - place[0] * ch) - 6) / wide / cw);
    }
    // With the title and buttons hidden, the cover or record glides to the middle, and back up when they return.
    this.glide = clamp((this.glide || 0) + (document.body.classList.contains('quiet') ? dt / 0.9 : -dt / 0.5), 0, 1);
    if (this.mode !== 2) place[0] += (0.5 - place[0]) * this.glide * this.glide * (3 - 2 * this.glide);
    this.place = place[0];
    const use = q => {
      gl.useProgram(q.p); const v = (n, a, b, c, d) => q.u[n] && gl.uniform4f(q.u[n], a, b, c, d);
      v('uRes', W, H, k, m.time); v('uAudio', m.bass, m.presence, m.treble, m.level); v('uC1', ...c1, 1); v('uC2', ...c2, 1); v('uC3', ...c3, 1); v('uC4', ...c4, 1); v('uWave', m.hit, m.energy, m.burst, 0);
      v('uGlow', s.thickness, s.glow, this.fade, s.glowAnim); v('uMisc', mixv * mixv * (3 - 2 * mixv), s.effect, this.dim, m.beat);
      v('uExtra', s.corner, 0, m.flow, 1); v('uDisp', this.mode, s.behind, m.spin, p.duration ? clamp(raw / p.duration, 0, 1) : 0); v('uPlace', ...place, 0, this.modeFade);
    };
    gl.viewport(0, 0, W, H);
    use(this.pArt); gl.uniform1fv(this.pArt.u.sp, m.sp);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.wave);
    if (this.mode === 2) { this.waves(dt); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 160, 8, gl.RED, gl.FLOAT, this.waveData); }
    [this.wave, ...this.art, ...this.blur].forEach((x, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, x); gl.uniform1i(this.pArt.u[['wv', 'a0', 'a1', 'b0', 'b1'][i]], i); });
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.activeTexture(gl.TEXTURE0);
    if (this.fade > 0.004) { use(this.pGlow); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    if (s.lyricsOn) { use(this.pLyr); this.lyrics(s, p.lines, pos, cw, ch, k, tall); }
  }
  lyrics(s, lines, pos, w, h, scale, tall) {
    const gl = this.gl, u = this.pLyr.u, fs = clamp(Math.min(w * (tall ? 0.135 : 0.088), h * 0.15) * s.size * FONTS[s.font][2], 14, 200);
    const px = Math.round(Math.pow(1.25, Math.ceil(Math.log(fs * scale) / Math.log(1.25)))), unit = px / fs;
    gl.uniform1i(u.tx, 0);
    lines.forEach((line, li) => {
      if (pos <= line.start - 1.2 || pos >= line.end + 0.7) return;
      line.rows.forEach((row, ri) => {
        if (pos >= row.exit + 0.6) return;
        if (pos < row.words[0].start - 0.05) { for (const x of row.words) if (!this.rendered) this.word(x.text, s.font, px); return; }
        const tex = row.words.map(x => this.word(x.text, s.font, px)), space = fs * 0.24, adv = tex.map(x => (x.w - x.pad * 2) / unit);
        const total = adv.reduce((a, b) => a + b, 0) + space * (adv.length - 1), fit = Math.min(1, w * 0.86 / total);
        const rnd = q => { const v = Math.sin((li * 57 + ri * 131 + q * 17) * 12.9898) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
        const lower = ri % 2 === 1, single = line.rows.length === 1, room = Math.max((w * 0.92 - total * fit) / 2, 0), side = (li % 2 === 0) === lower ? -1 : 1;
        const cx = w / 2 + (single ? rnd(1) * 0.25 : side * (0.3 + 0.25 * Math.abs(rnd(1)))) * Math.min(room, w * 0.26);
        const cy = h * (tall ? 0.4 : 0.46) + (single ? 0 : (lower ? 0.62 : -0.62) * fs) + rnd(2) * fs * 0.08, age = pos - row.words[0].start;
        let x = -total / 2;
        row.words.forEach((word, i) => {
          const x0 = x; x += adv[i] + space;
          const rv = (pos - word.start) / clamp(word.dur * 1.5, 0.3, 0.95); if (rv <= 0) return;
          const g = tex[i], pad = g.pad / unit; let shown = Math.min(rv, 1);
          if (s.motion === 2) shown = g.stops[Math.min(Math.floor(shown * (g.stops.length - 1) + 0.999), g.stops.length - 1)];
          gl.uniform4f(u.wRect, x0 - pad, -g.h / unit / 2, g.w / unit, g.h / unit);
          gl.uniform4f(u.wRow, cx, cy - age * fs * 0.018, rnd(3) * 0.035 + (lower ? 0.035 : -0.035), fit * (1 + age * 0.012));
          gl.uniform4f(u.wAnim, shown, clamp((pos - row.exit) / 0.55, 0, 1), fs * 0.07, age * 0.7 + rnd(4) * 3);
          gl.uniform4f(u.wFont, fs, pad, g.w, g.h); gl.uniform4f(u.wInk, 1, 1, 1, s.ink); gl.uniform4f(u.wFx, s.motion, 1, px, 0);
          gl.bindTexture(gl.TEXTURE_2D, g.tex); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 50);
        });
      });
    });
  }
}
