import { Renderer } from './render.js';
import { fetchLyrics, parse } from './lyrics.js';
import { analyse, phaseFromLyrics, fromTaps, Beat, Shape } from './beat.js';
import * as sp from './spotify.js';
const $ = id => document.getElementById(id), secs = () => performance.now() / 1000;

// ---- Settings ----
const DEFAULTS = { display: 0, font: 0, ink: 0, motion: 0, size: 1, offset: 0, lyricsOn: true, glowOn: true, glowAnim: 1, thickness: 3, glow: 14, effect: 0, behind: 0.5, corner: 52, lock: true };
const CHOICES = {
  display: ['Cover', 'Vinyl', 'Waves'], font: ['Modern', 'Heavy', 'Rounded'], ink: ['Silver', 'White', 'Album'],
  motion: [['Blur', 0], ['Rise', 1], ['Pop', 4], ['Fade', 5]], glowAnim: [['Flow', 1], ['Breathe', 2], ['Pulse', 3], ['Comet', 4]], effect: ['Bloom', 'Melt', 'Spectrum'],
};
let saved = {}; try { saved = JSON.parse(localStorage.getItem('settings')) || {}; } catch {}
const S = { ...DEFAULTS, ...saved };
const share = () => sp.tell({ type: 'settings', display: S.display, offset: S.offset, lock: S.lock });
const save = () => { share(); const { corner, ...rest } = S; localStorage.setItem('settings', JSON.stringify(rest)); };
const fill = el => el.style.setProperty('--p', (el.value - el.min) / (el.max - el.min) * 100 + '%');
const showOffset = () => { $('offsetOut').textContent = (S.offset > 0 ? '+' : '') + S.offset.toFixed(1) + ' s'; };
for (const el of document.querySelectorAll('[data-set]')) {
  const k = el.dataset.set;
  if (el.classList.contains('seg')) {
    CHOICES[k].forEach((c, i) => {
      const [name, v] = Array.isArray(c) ? c : [c, i], b = document.createElement('button');
      b.type = 'button'; b.textContent = name; b.setAttribute('aria-pressed', S[k] === v);
      b.onclick = () => { S[k] = v; save(); for (const o of el.children) o.setAttribute('aria-pressed', o === b); };
      el.append(b);
    });
  } else if (el.type === 'checkbox') { el.checked = S[k]; el.onchange = () => { S[k] = el.checked; save(); }; }
  else { el.value = S[k]; fill(el); el.oninput = () => { S[k] = +el.value; fill(el); showOffset(); save(); }; }
}
showOffset(); share(); $('lockRow').hidden = !sp.inApp;

// ---- State ----
const P = { track: null, playing: false, basePos: 0, baseTime: 0, duration: 0, lines: [], colors: [[0.62, 0.45, 1], [1, 0.42, 0.62], [0.4, 0.7, 1], [1, 0.6, 0.4]] };
let demo = false, renderer = null, timer = 0, failures = 0, heldUntil = 0, skipping = null, dragging = false, asked = 0;
const position = () => Math.min(P.playing ? P.basePos + secs() - P.baseTime : P.basePos, P.duration || Infinity);
function setClock(pos, at, playing) {
  // Spotify's reported position wobbles, so small differences are eased in rather than jumped to.
  if (playing && P.playing) { const diff = pos + secs() - at - position(); if (Math.abs(diff) < 0.6) pos -= diff * 0.75; }
  P.basePos = pos; P.baseTime = at; if (P.playing !== playing) { P.playing = playing; drawToggle(); awake(); poke(); }
}
let toastTimer;
function toast(text) { $('toast').textContent = text; $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 3200); }

// ---- Songs ----
async function setTrack(t) {
  P.track = t; P.lines = []; P.guessed = false; P.beat = null; P.shape = null; taps = []; P.duration = t.duration; P.playing = false;
  $('title').textContent = t.title; $('artist').textContent = t.artists || t.artist; $('len').textContent = clock(t.duration);
  poke(); loadArt(t);
  if (demo) return;
  findBeat(t);
  for (const [i, wait] of [0, 3, 8, 15, 45].entries()) {          // the service is sometimes busy
    if (wait) await new Promise(r => setTimeout(r, wait * 1000));
    if (P.track !== t) return;
    try {
      const l = await fetchLyrics(t, i === 3);
      if (P.track !== t) return;
      if (l.text) { P.lines = parse(l.text, t.duration); P.guessed = !!l.guessed; alignBeat(); if (l.note && i < 4) toast(l.note); }
      else if (!P.lines.length) toast(l.instrumental ? 'Instrumental, no lyrics' : 'No lyrics found for this song');
      if (i !== 3 || !l.note) return;                             // settled for a guess while the service was busy: look once more
    } catch {}
  }
  if (P.track === t && !P.lines.length) toast("Couldn't reach the lyrics service");
}
function loadArt(t) {
  if (!t.art) return;
  const img = new Image(); img.crossOrigin = 'anonymous';
  img.onload = () => { if (P.track === t && renderer) P.colors = renderer.setArt(img); };
  img.src = t.art;
}
// ---- Beat ----
let taps = [];
const tapped = id => { try { return JSON.parse(localStorage.getItem('beat:' + id)); } catch { return null; } };
async function findBeat(t) {
  beatNote('Finding the beat\u2026');
  let b = null; try { b = await analyse(t); } catch (e) { console.warn('beat', e); }
  if (P.track !== t) return;
  const own = tapped(t.id);
  P.beat = b || (own ? new Beat(own.period) : null); alignBeat();
}
function alignBeat() {
  const b = P.beat, own = P.track && tapped(P.track.id);
  const shape = () => { P.shape = new Shape(P.guessed ? [] : P.lines, P.beat); };
  if (!b) { shape(); return beatNote('No beat found for this song. Tap along to set it.'); }
  if (own) { b.phase = own.phase; b.source = 'taps'; }
  else { const l = phaseFromLyrics(P.guessed ? [] : P.lines, b.period); b.phase = l.phase; b.source = l.sure > 4 ? 'lyrics' : 'guess'; }
  shape();
  beatNote(Math.round(60 / b.period) + ' beats a minute. ' + { taps: 'Matched to your taps.', lyrics: 'Position estimated from the lyrics; tap along to make it exact.', guess: 'Tap along to line it up.' }[b.source]);
}
const beatNote = text => { $('beatNote').textContent = text; };
$('tap').addEventListener('pointerdown', e => {
  if (!P.track || !P.playing) return beatNote('Play a song first.');
  const at = position() - Math.max(performance.now() - e.timeStamp, 0) / 1000;
  if (taps.length && (at - taps.at(-1) > 2.5 || at < taps.at(-1))) taps = [];
  taps.push(at);
  if (taps.length < 4) return beatNote('Keep tapping\u2026');
  const g = fromTaps(taps, P.beat?.data ? P.beat.period : 0);
  if (g.r < 0.6) return beatNote("Those taps don't match a steady beat yet. Keep going.");
  try { localStorage.setItem('beat:' + P.track.id, JSON.stringify({ period: g.period, phase: g.phase })); } catch {}
  if (!P.beat?.data) P.beat = new Beat(g.period);
  alignBeat();
});
$('untap').onclick = () => { if (!P.track) return; localStorage.removeItem('beat:' + P.track.id); taps = []; if (!P.beat?.data) P.beat = null; alignBeat(); };

async function poll() {
  clearTimeout(timer);
  if (demo || document.hidden || !sp.signedIn()) return;
  let wait = 3000; const mine = ++asked;
  try {
    const n = await sp.nowPlaying(); failures = 0;
    if (mine !== asked) return;
    if (skipping && (secs() > skipping.until || n?.track?.id !== skipping.id || n.pos < skipping.pos - 1)) skipping = null;
    if (skipping) wait = 400;                                  // Spotify still reports the old song
    else if (secs() < heldUntil) wait = 1000;                       // a tap was just sent; let Spotify catch up
    else if (!n || n.other) { setClock(position(), secs(), false); idle(n ? 'Waiting for the next song' : 'Play something in Spotify'); wait = 5000; }
    else {
      if (P.track?.id !== n.track.id) setTrack(n.track);
      setClock(n.pos, n.at, n.playing);
      sp.tell({ type: 'state', ...P.track, pos: position(), playing: n.playing });
      const left = (P.duration - position()) * 1000 + 350;      // look again just as the song ends
      wait = n.playing ? Math.max(400, Math.min(3000, left)) : 5000;
    }
  } catch (e) {
    if (mine !== asked) return;
    if (e.message === 'signin') return welcome('Please connect Spotify again.');
    if (e.message === 'forbidden') return welcome("Spotify didn't allow this account. The owner of the Client ID needs Premium, and other people must be added under User Management.");
    failures++; wait = (e.wait || Math.min(2 ** failures * 2, 30)) * 1000;
    if (failures === 3) toast("Can't reach Spotify. Still trying.");
  }
  timer = setTimeout(poll, wait);
}
function idle(text) { if (!P.track) { $('title').textContent = text; $('artist').textContent = ''; poke(); } }

// ---- Controls ----
const clock = s => { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function drawToggle() {
  $('toggle').setAttribute('aria-label', P.playing ? 'Pause' : 'Play');
  $('toggle').querySelector('path').setAttribute('d', P.playing ? 'M6.5 5h4v14h-4zM13.5 5h4v14h-4z' : 'M7 4.5v15L20 12z');
}
async function send(name, arg) {
  poke();
  if (demo) return;
  const skip = name === 'next' || name === 'previous';
  heldUntil = skip ? 0 : secs() + 0.9;
  if (skip) skipping = { id: P.track?.id, pos: position(), until: secs() + 3 };
  try { await sp.command(name, arg); }
  catch (e) { heldUntil = 0; skipping = null; toast(e.message === 'device' ? 'Open Spotify and press play first' : e.message === 'signin' ? 'Please connect Spotify again' : 'Spotify refused that. Its controls need Premium.'); }
  clearTimeout(timer); timer = setTimeout(poll, skip ? 200 : 950);
}
$('toggle').onclick = () => { if (!P.track) return; const go = !P.playing; setClock(position(), secs(), go); send(go ? 'play' : 'pause'); };
for (const b of document.querySelectorAll('[data-cmd]')) b.onclick = () => { if (demo) jump(0); send(b.dataset.cmd); };
const jump = pos => { P.basePos = pos; P.baseTime = secs(); };
$('seek').oninput = () => { dragging = true; fill($('seek')); $('now').textContent = clock($('seek').value / 1000 * P.duration); poke(); };
$('seek').onchange = () => { dragging = false; if (!P.track) return; const to = $('seek').value / 1000 * P.duration; jump(to); send('seek', to); };
function tick() {
  if (dragging || document.hidden) return;
  const pos = position(); $('now').textContent = clock(pos);
  $('seek').value = P.duration ? pos / P.duration * 1000 : 0; fill($('seek'));
  if (demo && P.playing && pos >= P.duration) jump(0);
}
setInterval(tick, 250);

// Controls fade while music plays and come back on a tap.
let quietTimer;
function poke() {
  document.body.classList.remove('quiet'); clearTimeout(quietTimer);
  quietTimer = setTimeout(() => { if (P.playing && $('sheet').hidden && !dragging) document.body.classList.add('quiet'); }, 4500);
}
$('player').addEventListener('click', e => {
  if ($('bar').contains(e.target)) return poke();
  if (document.body.classList.contains('quiet') || !P.playing) poke(); else document.body.classList.add('quiet');
});
const sheet = open => { $('sheet').hidden = $('shade').hidden = !open; $('bar').style.visibility = open ? 'hidden' : ''; poke(); };
$('gear').onclick = () => sheet(true); $('done').onclick = $('shade').onclick = () => sheet(false);
$('out').onclick = () => { sheet(false); sp.signOut(); welcome(); };

// Keeps the screen on while music plays.
let lock = null;
async function awake() {
  try {
    if (P.playing && !document.hidden) { if (!lock || lock.released) lock = await navigator.wakeLock?.request('screen'); }
    else { const l = lock; lock = null; await l?.release(); }
  } catch {}
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { poll(); awake(); } });
document.addEventListener('click', awake);

// ---- Screens ----
function welcome(problem = '') {
  clearTimeout(timer); demo = false; P.track = null; P.lines = []; P.playing = false; awake();
  $('player').hidden = true; $('welcome').hidden = false; $('problem').textContent = problem;
  $('setup').hidden = !!sp.clientId(); $('uri').textContent = sp.redirectUri;
}
function start() { $('welcome').hidden = true; $('player').hidden = false; idle('Connecting to Spotify'); drawToggle(); poll(); }
$('setup').onsubmit = e => { e.preventDefault(); $('connect').click(); };
$('connect').onclick = () => {
  const id = sp.clientId() || $('cid').value.trim();
  if (!/^[0-9a-z]{32}$/i.test(id)) { $('problem').textContent = 'A Client ID is 32 letters and numbers.'; return; }
  sp.signIn(id);
};
$('demo').onclick = async () => {
  demo = true; $('welcome').hidden = true; $('player').hidden = false;
  const c = document.createElement('canvas'); c.width = c.height = 640; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 640, 640);
  g.addColorStop(0, '#ff5a36'); g.addColorStop(0.5, '#c2217a'); g.addColorStop(1, '#23107a'); x.fillStyle = g; x.fillRect(0, 0, 640, 640);
  x.fillStyle = '#ffd9a0'; x.beginPath(); x.arc(320, 300, 130, 0, 7); x.fill(); x.fillStyle = '#23107a';
  for (let i = 0; i < 6; i++) x.fillRect(150, 330 + i * 20, 340, 4 + i * 2);
  setTrack({ id: 'demo', title: 'Neon Hours', artist: 'Afterglow Demo', duration: 32 }); P.colors = renderer.setArt(c);
  P.lines = parse('[00:01]City lights are calling out\n[00:05]Every window hums along\n[00:09]Hold the quiet, hold the sound\n[00:13]We are glowing\n[00:16]Falling slowly through the neon hours\n[00:21]Stay until the colors fade\n[00:26]Stay with me', 32);
  P.beat = new Beat(0.5); P.shape = new Shape(P.lines, P.beat, [8, 21]);
  setClock(0, secs(), true); tick();
};

// ---- Start ----
function loop(ms) {
  // rAF time can trail performance.now(), so use one clock throughout.
  renderer.frame(Math.max(ms / 1000, renderer.last), S, P); requestAnimationFrame(loop);
}
try { renderer = new Renderer($('stage')); requestAnimationFrame(loop); }
catch (e) { console.error(e); toast("This browser can't draw the visuals. Please update it."); }
const problem = await sp.finishSignIn();
if (problem) welcome(problem); else if (sp.signedIn()) start(); else welcome();
