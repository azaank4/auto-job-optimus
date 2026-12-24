'use strict';
// Gmail through the official Gmail API with OAuth for installed apps (no dependency): you create your own OAuth client in Google Cloud
// (docs/GMAIL.md), `autoapply gmail connect` opens Google's consent page in your browser, and the token is stored only on this machine
// (<AUTOAPPLY_HOME>/state/gmail-token.json, readable only by you). Scopes: send, plus read-only when email reading is on (optional).
// Env: GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET (from your OAuth client of type "Desktop app").
const http = require('http'), crypto = require('crypto'), cp = require('child_process');
const paths = require('../paths'), store = require('../store');
require('../env').load();

// gmail.readonly is asked for only when email reading is switched on with method gmail_api (scopesFor); sending needs gmail.send only.
const READ_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly', SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const SCOPES = [READ_SCOPE, SEND_SCOPE];
const scopesFor = settings => { const r = settings && settings.email && settings.email.read; return r && r.enabled === true && /gmail/i.test(String(r.method || '')) ? [SEND_SCOPE, READ_SCOPE] : [SEND_SCOPE]; };
const TOKEN = () => paths.state('gmail-token.json');
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const client = () => { const id = process.env.GMAIL_CLIENT_ID, secret = process.env.GMAIL_CLIENT_SECRET; if (!id || !secret) throw Error('GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET are not set (see docs/GMAIL.md)'); return { id, secret }; };
const b64url = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const openUrl = u => { const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', u]] : process.platform === 'darwin' ? ['open', [u]] : ['xdg-open', [u]]; try { cp.spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref(); } catch { } };

/** The installed-app flow with PKCE and a loopback redirect. Prints the URL too (for a machine without a browser). */
async function connect({ fetchFn = globalThis.fetch, log = console.log, scopes = SCOPES } = {}) {
  const { id, secret } = client(), verifier = b64url(crypto.randomBytes(32)), challenge = b64url(crypto.createHash('sha256').update(verifier).digest()), state = b64url(crypto.randomBytes(12));
  const code = await new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/') { res.writeHead(404); res.end(); return; }
      const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
      res.writeHead(200, { 'content-type': 'text/plain' }); res.end(ok ? 'Gmail connected. You can close this tab.' : 'Gmail was not connected: ' + (u.searchParams.get('error') || 'state mismatch'));
      srv.close(); ok ? resolve({ code: u.searchParams.get('code'), redirect: `http://127.0.0.1:${srv.address() ? srv.address().port : port}` }) : reject(Error(u.searchParams.get('error') || 'state mismatch'));
    });
    let port; srv.listen(0, '127.0.0.1', () => {
      port = srv.address().port;
      const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: id, redirect_uri: `http://127.0.0.1:${port}`, response_type: 'code', scope: scopes.join(' '), access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256' });
      log('Open this address to connect Gmail (it should open by itself):\n' + url); openUrl(url);
    });
    setTimeout(() => { srv.close(); reject(Error('no answer from Google within 5 minutes')); }, 5 * 60e3).unref();
  });
  const r = await fetchFn('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: code.code, client_id: id, client_secret: secret, redirect_uri: code.redirect, grant_type: 'authorization_code', code_verifier: verifier }) });
  const j = await r.json(); if (!r.ok || !j.refresh_token) throw Error('token exchange failed: ' + (j.error_description || j.error || r.status));
  store.writeJson(TOKEN(), { refresh_token: j.refresh_token, access_token: j.access_token, expires_at: Date.now() + (j.expires_in - 60) * 1000, scope: j.scope });
  const me = await profile({ fetchFn });
  return me.emailAddress;
}

async function accessToken({ fetchFn = globalThis.fetch } = {}) {
  const t = store.readJson(TOKEN(), null); if (!t || !t.refresh_token) throw Error('Gmail is not connected: run `autoapply gmail connect`');
  if (t.access_token && t.expires_at > Date.now()) return t.access_token;
  const { id, secret } = client();
  const r = await fetchFn('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: t.refresh_token, grant_type: 'refresh_token' }) });
  const j = await r.json(); if (!r.ok) throw Error('Gmail token refresh failed: ' + (j.error_description || j.error || r.status));
  store.writeJson(TOKEN(), { ...t, access_token: j.access_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 });
  return j.access_token;
}
async function api(pathq, { method = 'GET', body, fetchFn = globalThis.fetch } = {}) {
  const tok = await accessToken({ fetchFn });
  const r = await fetchFn(API + pathq, { method, headers: { authorization: 'Bearer ' + tok, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Error(`Gmail API ${r.status}: ${(j.error && j.error.message) || ''}`.slice(0, 200));
  return j;
}
const profile = o => api('/profile', o);
async function search(q, { max = 20, ...o } = {}) { const j = await api('/messages?' + new URLSearchParams({ q, maxResults: String(max) }), o); return j.messages || []; }
async function get(id, o) { return api('/messages/' + encodeURIComponent(id) + '?format=full', o); }
/** raw RFC 5322 text -> { id, threadId } */
async function sendRaw(raw, { threadId, ...o } = {}) { return api('/messages/send', { method: 'POST', body: { raw: b64url(Buffer.from(raw, 'utf8')), ...(threadId ? { threadId } : {}) }, ...o }); }

// all text/html and text/plain parts of a message, decoded
function bodies(msg) {
  const out = [], walk = p => { if (!p) return; if (p.body && p.body.data && /^text\/(html|plain)/.test(p.mimeType || '')) out.push({ type: p.mimeType, text: Buffer.from(p.body.data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8') }); (p.parts || []).forEach(walk); };
  walk(msg && msg.payload); return out;
}
const header = (msg, name) => (((msg && msg.payload && msg.payload.headers) || []).find(h => h.name.toLowerCase() === name.toLowerCase()) || {}).value || '';
const connected = () => !!(store.readJson(TOKEN(), null) || {}).refresh_token;
module.exports = { connect, accessToken, profile, search, get, sendRaw, bodies, header, connected, SCOPES, scopesFor };
