// Spotify sign-in (PKCE, so there is no secret anywhere) and playback calls.
import { CLIENT_ID } from './config.js';
const AUTH = 'https://accounts.spotify.com', API = 'https://api.spotify.com/v1/me/player';
const SCOPES = 'user-read-playback-state user-modify-playback-state';
/** Inside the iPhone app this reaches its lock screen code; in a browser it does nothing. */
const bridge = window.webkit?.messageHandlers?.afterglow;
export const inApp = !!bridge;
export const tell = m => bridge?.postMessage(m).catch(() => {});
const store = {
  get: k => JSON.parse(localStorage.getItem('sp:' + k) || 'null'),
  set: (k, v) => v == null ? localStorage.removeItem('sp:' + k) : localStorage.setItem('sp:' + k, JSON.stringify(v)),
};
export const redirectUri = location.origin + location.pathname.replace(/index\.html$/, '');
export const clientId = () => CLIENT_ID || store.get('client') || '';
export const signedIn = () => !!store.get('token');
export function signOut() { store.set('token', null); tell({ type: 'signOut' }); }

const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = n => b64(crypto.getRandomValues(new Uint8Array(n)));

export async function signIn(id) {
  if (id) store.set('client', id.trim());
  const verifier = random(64), state = random(16);
  store.set('login', { verifier, state });
  const challenge = b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  location.href = AUTH + '/authorize?' + new URLSearchParams({
    client_id: clientId(), response_type: 'code', redirect_uri: redirectUri, scope: SCOPES,
    code_challenge_method: 'S256', code_challenge: challenge, state });
}
async function token(body) {
  const r = await fetch(AUTH + '/api/token', { method: 'POST', body: new URLSearchParams({ client_id: clientId(), ...body }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    // Only a refused grant ends the sign-in; outages and rate limits keep it.
    if (j.error === 'invalid_grant') { signOut(); throw new Error('signin'); }
    throw new Error('token ' + r.status);
  }
  const old = store.get('token');
  const t = { access: j.access_token, refresh: j.refresh_token || old?.refresh, until: Date.now() + (j.expires_in - 60) * 1000 };
  store.set('token', t); await tell({ type: 'token', token: t, client: clientId() }); return t;
}
/** Finishes sign-in when Spotify sends the browser back. Returns an error message, or null. */
export async function finishSignIn() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return null;
  history.replaceState(null, '', redirectUri);
  const l = store.get('login'); store.set('login', null);
  if (q.has('error')) return q.get('error') === 'access_denied' ? 'Spotify sign-in was cancelled.' : 'Spotify refused the sign-in.';
  if (!l || l.state !== q.get('state')) return 'That sign-in link was out of date. Please try again.';
  try { await token({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: redirectUri, code_verifier: l.verifier }); return null; }
  catch { return 'Spotify sign-in did not finish. Please try again.'; }
}
let refreshing = null;
async function access(force) {
  const t = store.get('token');
  if (!t) throw new Error('signin');
  if (bridge) {                                              // the app keeps the one live sign-in
    try { return await bridge.postMessage({ type: 'access', force: !!force, token: t, client: clientId() }); }
    catch (e) { if (String(e?.message || e).includes('signin')) { store.set('token', null); throw new Error('signin'); } throw new Error('token'); }
  }
  if (!force && t.until > Date.now()) return t.access;
  refreshing ||= token({ grant_type: 'refresh_token', refresh_token: t.refresh }).finally(() => { refreshing = null; });
  return (await refreshing).access;
}
async function call(method, path = '', retried = false) {
  const r = await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + await access(retried) } });
  if (r.status === 401 && !retried) return call(method, path, true);
  if (r.status === 429) { const e = new Error('busy'); e.wait = Math.max(+r.headers.get('Retry-After') || 10, 5); throw e; }
  return r;
}
/** What is playing now, on any device, or null. */
export async function nowPlaying() {
  const t0 = performance.now(), r = await call('GET');
  if (r.status === 204) return null;
  if (!r.ok) throw new Error(r.status === 403 ? 'forbidden' : 'player ' + r.status);
  const j = await r.json(), at = (t0 + performance.now()) / 2000, i = j.item;
  if (!i) return { other: true, playing: j.is_playing };
  const images = i.album?.images || i.images || [];
  return { at, playing: j.is_playing, pos: (j.progress_ms || 0) / 1000,
    track: { id: i.uri || i.id, title: i.name, artist: i.artists?.[0]?.name || i.show?.name || '', artists: (i.artists || []).map(a => a.name).join(', ') || i.show?.name || '',
      album: i.album?.name || '', duration: i.duration_ms / 1000, art: images[0]?.url || '' } };
}
export async function command(name, arg) {
  const [m, p] = { play: ['PUT', '/play'], pause: ['PUT', '/pause'], next: ['POST', '/next'], previous: ['POST', '/previous'], seek: ['PUT', '/seek?position_ms=' + Math.round((arg || 0) * 1000)] }[name];
  const r = await call(m, p);
  if (r.status === 404) throw new Error('device');
  if (!r.ok) throw new Error('refused');
}
