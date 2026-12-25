'use strict';
// A minimal MCP client over stdio (JSON-RPC 2.0, one JSON message per line), enough to drive the Playwright MCP server:
// initialize -> notifications/initialized -> tools/list -> tools/call. The server is a child process we start; its environment
// carries the secrets it needs (PLAYWRIGHT_MCP_EXTENSION_TOKEN). This file never prints or logs the environment, and anything the
// server writes to stderr is kept only in memory, with every secret value replaced by "***", for error messages.
const { spawn } = require('child_process');

const PROTOCOL = '2025-06-18';
const redact = (text, secrets) => { let s = String(text == null ? '' : text); for (const v of secrets) if (v && v.length >= 4) s = s.split(v).join('***'); return s; };

class McpClient {
  /** command, args: the server to start; env: its environment; secrets: values never shown in any message; roots: folders it may read */
  constructor({ command, args = [], env = process.env, cwd, secrets = [], roots = [], timeoutMs = 90000 }) {
    Object.assign(this, { command, args, env, cwd, secrets: secrets.filter(Boolean), roots, timeoutMs });
    this.proc = null; this.seq = 0; this.waiting = new Map(); this.buf = ''; this.stderr = ''; this.exited = null; this.server = null;
  }
  clean(text) { return redact(text, this.secrets); }

  async start() {
    this.proc = spawn(this.command, this.args, { env: this.env, cwd: this.cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc.stdout.setEncoding('utf8'); this.proc.stderr.setEncoding('utf8');
    this.proc.stdout.on('data', d => this.onData(d));
    this.proc.stderr.on('data', d => { this.stderr = (this.stderr + d).slice(-4000); });
    this.proc.stdin.on('error', () => { });
    const failAll = why => { for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(Error(why)); } this.waiting.clear(); };
    this.proc.on('error', e => { this.exited = e.code === 'ENOENT' ? `could not start "${this.command}" (not installed or not on the PATH)` : this.clean(e.message); failAll(this.exited); });
    // 'close' (not 'exit'): after stderr is fully read, so the message has the server's last words
    this.proc.on('close', (code, sig) => { this.exited = this.exited || `the browser bridge (MCP server) stopped (${sig || 'exit ' + code})${this.lastErr()}`; failAll(this.exited); });
    const init = await this.request('initialize', { protocolVersion: PROTOCOL, capabilities: { roots: { listChanged: false } }, clientInfo: { name: 'auto-job-optimus', version: '0.1.0' } });
    this.server = init || {};
    this.notify('notifications/initialized');
    return this.server;
  }
  lastErr() { const t = this.clean(this.stderr).trim().split('\n').filter(Boolean).slice(-3).join(' | '); return t ? ': ' + t.slice(0, 400) : ''; }

  onData(d) {
    this.buf += d;
    for (let i; (i = this.buf.indexOf('\n')) >= 0;) {
      const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      let m; try { m = JSON.parse(line); } catch { continue; }       // not a protocol message: ignored
      if (m.id != null && m.method) { this.onRequest(m); continue; }  // the server asks us something
      if (m.id == null) continue;                                     // a notification (logging, progress): ignored
      const w = this.waiting.get(m.id); if (!w) continue;
      this.waiting.delete(m.id); clearTimeout(w.timer);
      if (m.error) w.reject(Error(this.clean(m.error.message || JSON.stringify(m.error)))); else w.resolve(m.result);
    }
  }
  // requests from the server: roots/list (the folders it may read files from, e.g. the resume to upload) and ping
  onRequest(m) {
    const reply = x => this.write({ jsonrpc: '2.0', id: m.id, ...x });
    if (m.method === 'roots/list') return reply({ result: { roots: this.roots.map(p => ({ uri: require('url').pathToFileURL(p).href, name: 'auto-job-optimus' })) } });
    if (m.method === 'ping') return reply({ result: {} });
    reply({ error: { code: -32601, message: 'method not supported by this client: ' + m.method } });
  }
  write(obj) { if (this.proc && this.proc.stdin.writable) this.proc.stdin.write(JSON.stringify(obj) + '\n'); }
  notify(method, params) { this.write({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }); }
  request(method, params, timeoutMs = this.timeoutMs) {
    if (this.exited) return Promise.reject(Error(this.exited));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(Error(`the browser bridge did not answer ${method}${params && params.name ? ' ' + params.name : ''} within ${Math.round(timeoutMs / 1000)} s`)); }, timeoutMs);
      timer.unref && timer.unref();
      this.waiting.set(id, { resolve, reject, timer });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }
  async listTools() { const r = await this.request('tools/list', {}); return (r && r.tools) || []; }
  /** Calls a tool; returns its text. A tool error (isError) is thrown with the server's message. */
  async call(name, args = {}, timeoutMs) {
    const r = await this.request('tools/call', { name, arguments: args }, timeoutMs);
    const text = ((r && r.content) || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    if (r && r.isError) throw Error(this.clean(section(text, 'Error') || text).slice(0, 500));
    return text;
  }
  async close() {
    if (!this.proc) return;
    const p = this.proc; this.proc = null;
    if (p.exitCode != null || p.signalCode) return;
    await new Promise(res => {
      const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { } res(); }, 3000); t.unref && t.unref();
      p.once('exit', () => { clearTimeout(t); res(); });
      try { p.stdin.end(); } catch { }
      try { p.kill('SIGTERM'); } catch { }
    });
  }
}

/** The text of one "### <title>" section of a Playwright MCP reply (null when absent). */
function section(text, title) {
  const lines = String(text || '').split('\n'), i = lines.findIndex(l => l.trim() === '### ' + title);
  if (i < 0) return null;
  const out = []; for (const l of lines.slice(i + 1)) { if (/^### /.test(l)) break; out.push(l); }
  return out.join('\n').trim();
}
/** "- 0: (current) [Title](url)" lines of the "Open tabs" section -> [{ index, current, title, url }]. The bridge's answer to
 * browser_tabs itself (`fromResult`): since @playwright/mcp 0.0.88 (Dec 2026) the list comes under "### Result" instead */
function parseTabs(text, { fromResult = false } = {}) {
  const body = section(text, 'Open tabs') || (fromResult ? section(text, 'Result') : '') || '', out = [];
  for (const l of body.split('\n')) {
    const m = l.match(/^- (\d+):( \(current\))? \[(.*)\]\((\S*)\)/);   // a URL has no spaces; "[crashed]" etc. may follow
    if (m) out.push({ index: +m[1], current: !!m[2], title: m[3], url: m[4] });
  }
  return out;
}
module.exports = { McpClient, section, parseTabs, redact, PROTOCOL };
