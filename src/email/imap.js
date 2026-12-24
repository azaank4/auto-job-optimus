'use strict';
// Reading mail over IMAP with an app password (no dependency): node's tls module, a small command/response loop with literal
// handling, and READ-ONLY commands only. OPTIONAL and off by default (settings.email.read.enabled: false).
//
//   settings.yaml  email.read: { enabled: true, method: imap, imap: { host: imap.gmail.com, port: 993, tls: true, user: you@gmail.com } }
//   .env           EMAIL_IMAP_PASSWORD=<app password>        (never in settings, never printed, never logged)
//
// Read-only by construction: the mailbox is opened with EXAMINE (never SELECT), bodies are fetched with BODY.PEEK (nothing is marked
// read), and every command goes through allowed() which refuses STORE, COPY, MOVE, EXPUNGE, DELETE, APPEND, SELECT and anything else.
// Plain (non-TLS) IMAP is refused except to this machine (127.0.0.1 / ::1 / localhost, e.g. a local mail bridge or the tests).
const tls = require('tls'), net = require('net');
require('../env').load();

const MAX_LITERAL = 8 * 1024 * 1024;   // a single literal above this aborts the session (memory guard)
const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|localhost)$/i;

function conf(settings) {
  const r = (settings && settings.email && settings.email.read) || {}, i = r.imap || {};
  const c = { host: String(i.host || 'imap.gmail.com'), port: +i.port || 993, tls: i.tls !== false, user: String(i.user || process.env.EMAIL_IMAP_USER || ''),
    pass: process.env.EMAIL_IMAP_PASSWORD || '', mailbox: String(r.mailbox || 'INBOX'), maxBody: Math.max(1024, +r.max_body_bytes || 100000),
    timeoutMs: Math.max(1000, (+r.timeout_seconds || 30) * 1000) };
  if (!c.user) throw Error('email.read.imap.user is not set in settings.yaml (see docs/GMAIL.md)');
  if (!c.pass) throw Error('EMAIL_IMAP_PASSWORD is not set in .env (an app password, see docs/GMAIL.md)');
  if (!c.tls && !LOOPBACK.test(c.host)) throw Error('plain IMAP without TLS is refused for a remote host (the password would travel in clear): set email.read.imap.tls: true');
  return c;
}

// --- the read-only guard --------------------------------------------------------------------------------------------------------
const FETCH_ITEMS = /^(UID|FLAGS|INTERNALDATE|RFC822\.SIZE|BODY\.PEEK\[[A-Z0-9.() -]*\](<\d+(\.\d+)?>)?)$/i;
function allowed(cmd) {
  const s = String(cmd);
  if (/[\r\n\0]/.test(s)) return false;
  const verb = s.split(' ')[0].toUpperCase();
  if (['CAPABILITY', 'NOOP', 'LOGOUT', 'LOGIN', 'EXAMINE'].includes(verb)) return true;
  if (verb !== 'UID') return false;
  const m = s.match(/^UID (SEARCH|FETCH) (.*)$/i); if (!m) return false;
  if (m[1].toUpperCase() === 'SEARCH') return true;
  const f = m[2].match(/^[0-9,:*]+ \((.*)\)$/); if (!f) return false;
  const items = f[1].match(/[A-Z0-9.]+(\[[^\]]*\])?(<[\d.]+>)?/gi) || [];
  return items.length > 0 && items.every(x => FETCH_ITEMS.test(x)) && f[1].replace(/[A-Z0-9.]+(\[[^\]]*\])?(<[\d.]+>)?/gi, '').trim() === '';
}

// --- quoting ---------------------------------------------------------------------------------------------------------------------
function quote(v) {
  const s = String(v);
  if (/[\r\n\0]/.test(s) || /[^\x20-\x7e]/.test(s)) throw Error('IMAP: only plain ASCII is accepted in user names, passwords and search values');
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const imapDate = d => { d = new Date(d); return `${d.getUTCDate()}-${MON[d.getUTCMonth()]}-${d.getUTCFullYear()}`; };

// --- response parsing --------------------------------------------------------------------------------------------------------------
// A response is { text, lits }: the line(s) with each literal "{n}" left in place, and the literal bytes in order.
/** Tokens of a response: atoms (with [..] and <..> kept whole), quoted strings, literals (Buffers), '(' and ')'. */
function tokens(resp) {
  const out = [], segs = resp.text.split(/\{\d+\}\r\n/);
  segs.forEach((seg, k) => {
    let i = 0;
    while (i < seg.length) {
      const ch = seg[i];
      if (ch === ' ' || ch === '\r' || ch === '\n') { i++; continue; }
      if (ch === '(' || ch === ')') { out.push(ch); i++; continue; }
      if (ch === '"') {
        let s = ''; i++;
        while (i < seg.length && seg[i] !== '"') { if (seg[i] === '\\') i++; s += seg[i++]; }
        i++; out.push({ str: s }); continue;
      }
      let a = '', depth = 0;
      while (i < seg.length) {
        const c = seg[i];
        if (c === '[') depth++; else if (c === ']') depth--;
        if (depth <= 0 && (c === ' ' || c === '(' || c === ')' || c === '\r' || c === '\n')) break;
        a += c; i++;
      }
      out.push(a);
    }
    if (k < resp.lits.length) out.push({ lit: resp.lits[k] });
  });
  return out;
}
const val = t => t == null ? null : Buffer.isBuffer(t.lit) ? t.lit.toString('utf8') : t.str != null ? t.str : t === 'NIL' ? null : t;

/** "* 3 FETCH (UID 7 BODY[TEXT]<0> {5}\r\nhello)" -> { seq: 3, UID: '7', 'BODY[TEXT]<0>': 'hello' } (nested lists kept as arrays). */
function parseFetch(resp) {
  const t = tokens(resp);
  if (t[0] !== '*' || String(t[2]).toUpperCase() !== 'FETCH' || t[3] !== '(') return null;
  const o = { seq: +t[1] }; let i = 4;
  const readList = () => { const l = []; i++; while (i < t.length && t[i] !== ')') { if (t[i] === '(') l.push(readList()); else l.push(val(t[i++])); } i++; return l; };
  while (i < t.length && t[i] !== ')') {
    const key = String(t[i++]).toUpperCase().replace(/^BODY\.PEEK/, 'BODY');
    if (t[i] === '(') o[key] = readList(); else o[key] = val(t[i++]);
  }
  return o;
}

// --- the session -------------------------------------------------------------------------------------------------------------------
class Imap {
  constructor(c, { connectFn, trace } = {}) { this.c = c; this.connectFn = connectFn; this.trace = trace || (() => { }); this.n = 0; this.buf = Buffer.alloc(0); this.pending = null; this.cur = null; }

  /** Connects and logs in. */
  async open() {
    const c = this.c;
    await new Promise((resolve, reject) => {
      const opts = { host: c.host, port: c.port, servername: net.isIP(c.host) ? undefined : c.host };
      const s = this.connectFn ? this.connectFn(opts) : c.tls ? tls.connect(opts) : net.connect(opts);
      this.sock = s;
      const t = setTimeout(() => { reject(Error('IMAP: no greeting within the time limit')); s.destroy(); }, c.timeoutMs);
      this.greet = line => { clearTimeout(t); /^\* (OK|PREAUTH)/i.test(line) ? resolve() : reject(Error('IMAP: server refused the connection')); };
      s.on('data', d => this.onData(d));
      s.on('error', e => { clearTimeout(t); this.fail(Error('IMAP: ' + e.message)); reject(Error('IMAP: ' + e.message)); });
      s.on('close', () => this.fail(Error('IMAP: connection closed')));
      s.setTimeout && s.setTimeout(c.timeoutMs, () => { this.fail(Error('IMAP: timeout')); s.destroy(); });
    });
    try { await this.cmd(`LOGIN ${quote(this.c.user)} ${quote(this.c.pass)}`, { secret: true }); }
    catch (e) { this.close(); throw Error('IMAP login refused: check email.read.imap.user and EMAIL_IMAP_PASSWORD (an app password)'); }
    return this;
  }

  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    for (;;) {
      if (!this.cur) this.cur = { text: '', lits: [], need: -1 };
      const r = this.cur;
      if (r.need >= 0) {
        if (this.buf.length < r.need) return;
        r.lits.push(this.buf.subarray(0, r.need)); this.buf = this.buf.subarray(r.need); r.need = -1; continue;
      }
      const nl = this.buf.indexOf('\r\n'); if (nl < 0) { if (this.buf.length > 1e6) this.fail(Error('IMAP: line too long')); return; }
      const line = this.buf.subarray(0, nl + 2).toString('utf8'); this.buf = this.buf.subarray(nl + 2);
      r.text += line;
      const m = line.match(/\{(\d+)\}\r\n$/);
      if (m) { const n = +m[1]; if (n > MAX_LITERAL) { this.fail(Error('IMAP: a literal over the size limit')); this.sock.destroy(); return; } r.need = n; continue; }
      this.cur = null; this.onResponse(r);
    }
  }

  onResponse(r) {
    const first = r.text.slice(0, 200).replace(/\r\n$/, '');
    this.trace('S: ' + first);
    if (this.greet) { const g = this.greet; this.greet = null; return g(first); }
    const p = this.pending; if (!p) return;
    if (r.text.startsWith('* ')) { p.untagged.push(r); return; }
    if (r.text.startsWith(p.tag + ' ')) {
      this.pending = null; clearTimeout(p.timer);
      const st = r.text.slice(p.tag.length + 1).match(/^(OK|NO|BAD)\b\s?(.*)/i) || [, 'BAD', ''];
      if (st[1].toUpperCase() === 'OK') p.resolve({ untagged: p.untagged, text: st[2].trim() });
      else p.reject(Error(`IMAP ${st[1].toUpperCase()}: ${st[2].trim().slice(0, 120)}`));
    }
  }

  fail(e) { const p = this.pending; if (p) { this.pending = null; clearTimeout(p.timer); p.reject(e); } if (this.greet) { const g = this.greet; this.greet = null; g('* BYE'); } }

  /** One command; resolves with its untagged responses. Refuses anything that is not read-only. */
  cmd(command, { secret = false } = {}) {
    if (!allowed(command)) return Promise.reject(Error('IMAP: refused a command that is not read-only: ' + String(command).split(' ').slice(0, 2).join(' ')));
    if (this.pending) return Promise.reject(Error('IMAP: one command at a time'));
    if (!this.sock || this.sock.destroyed) return Promise.reject(Error('IMAP: not connected'));
    const tag = 'a' + (++this.n);
    this.trace('C: ' + tag + ' ' + (secret ? command.split(' ')[0] + ' <hidden>' : command));
    return new Promise((resolve, reject) => {
      this.pending = { tag, untagged: [], resolve, reject, timer: setTimeout(() => this.fail(Error('IMAP: timeout on ' + command.split(' ').slice(0, 2).join(' '))), this.c.timeoutMs) };
      this.sock.write(`${tag} ${command}\r\n`);
    });
  }

  /** EXAMINE (read-only open). Returns { uidValidity, exists }. */
  async examine(box = this.c.mailbox) {
    const r = await this.cmd('EXAMINE ' + quote(box));
    const all = r.untagged.map(x => x.text).join('');
    this.uidValidity = (all.match(/\[UIDVALIDITY (\d+)\]/i) || [])[1] || '0';
    return { uidValidity: this.uidValidity, exists: +((all.match(/\* (\d+) EXISTS/i) || [])[1] || 0) };
  }

  /** UID SEARCH with SINCE and FROM. Returns UIDs (numbers, ascending). */
  async search({ since, from } = {}) {
    const crit = [];
    if (since) crit.push('SINCE ' + imapDate(since));
    if (from) crit.push('FROM ' + quote(from));
    const r = await this.cmd('UID SEARCH ' + (crit.join(' ') || 'ALL'));
    const ids = [];
    for (const x of r.untagged) { const m = x.text.match(/^\* SEARCH([\d ]*)/i); if (m) ids.push(...m[1].trim().split(/\s+/).filter(Boolean).map(Number)); }
    return [...new Set(ids)].sort((a, b) => a - b);
  }

  /** Headers (From, Subject, Date, Message-ID, content type) and the first maxBody bytes of the text of each message, all with PEEK. */
  async fetch(uids, { body = true, maxBody = this.c.maxBody } = {}) {
    uids = [].concat(uids).map(Number).filter(n => n > 0); if (!uids.length) return [];
    const items = ['UID', 'INTERNALDATE', 'BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID CONTENT-TYPE CONTENT-TRANSFER-ENCODING)]'];
    if (body) items.push(`BODY.PEEK[TEXT]<0.${Math.floor(maxBody)}>`);
    const r = await this.cmd(`UID FETCH ${uids.join(',')} (${items.join(' ')})`);
    const out = [];
    for (const x of r.untagged) {
      const f = parseFetch(x); if (!f || !f.UID) continue;
      const hk = Object.keys(f).find(k => /^BODY\[HEADER/.test(k)), tk = Object.keys(f).find(k => /^BODY\[TEXT\]/.test(k));
      const head = hk ? String(f[hk] || '') : '', h = n => ((head.replace(/\r?\n[ \t]+/g, ' ').match(new RegExp('^' + n + ':\\s*(.*)$', 'im')) || [])[1] || '').trim();
      out.push({ uid: +f.UID, internalDate: f.INTERNALDATE ? Date.parse(f.INTERNALDATE) : null, from: h('From'), subject: h('Subject'), date: h('Date'), messageId: h('Message-ID'),
        contentType: h('Content-Type'), encoding: h('Content-Transfer-Encoding'), text: tk ? String(f[tk] || '') : '' });
    }
    return out;
  }

  async logout() { try { if (this.sock && !this.sock.destroyed && !this.pending) await this.cmd('LOGOUT'); } catch { } this.close(); }
  close() { try { this.sock && this.sock.destroy(); } catch { } }
}

/** Opens a logged-in session from settings (conf() checks everything first). opts: { connectFn, trace } for tests. */
async function open(settings, opts = {}) { return new Imap(conf(settings), opts).open(); }

module.exports = { conf, open, Imap, allowed, quote, imapDate, tokens, parseFetch, MAX_LITERAL };
