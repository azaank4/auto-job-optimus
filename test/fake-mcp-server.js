'use strict';
// A fake Playwright MCP server for the tests (stdio, JSON-RPC, one message per line), with scripted page replies. It answers in the
// real server's text format ("### Result", "### Open tabs" with "- 0: (current) [title](url)"). Nothing here touches a network
// or a browser. State (tabs, scripted replies, the emulated per-profile local storage) is read from and written back to the JSON
// file in FAKE_MCP_STATE; every message is appended to FAKE_MCP_LOG. It records only a hash of the extension token, never the token.
// `node --test` also loads this file as a test file: without FAKE_MCP_STATE it does nothing.
if (!process.env.FAKE_MCP_STATE) return;
const fs = require('fs'), crypto = require('crypto'), path = require('path');
const STATE = process.env.FAKE_MCP_STATE, LOG = process.env.FAKE_MCP_LOG;
const read = () => JSON.parse(fs.readFileSync(STATE, 'utf8')), save = s => fs.writeFileSync(STATE, JSON.stringify(s, null, 1));
const log = o => LOG && fs.appendFileSync(LOG, JSON.stringify(o) + '\n');
const send = o => process.stdout.write(JSON.stringify(o) + '\n');
const tok = process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN || '';

let st = read();
log({ argv: process.argv.slice(2), tokenSha: tok ? crypto.createHash('sha256').update(tok).digest('hex') : null });
if (st.chatty) process.stderr.write(`debug: connecting with token ${tok}\n`);   // a server that prints its token: the client must hide it
if (st.failInit) { process.stderr.write(`fatal: extension refused token ${tok}\n`); process.exit(3); }

const TOOLS = st.tools || ['browser_navigate', 'browser_navigate_back', 'browser_evaluate', 'browser_tabs', 'browser_click', 'browser_type', 'browser_file_upload', 'browser_take_screenshot', 'browser_snapshot'];
const tabsText = s => '### Open tabs\n' + s.tabs.map((t, i) => `- ${i}:${i === s.current ? ' (current)' : ''} [${t.title || ''}](${t.url})`).join('\n');
const lsFile = s => path.join(s.storageDir, `localstorage-${s.profile}.json`);
const b64 = o => Buffer.from(JSON.stringify(o), 'utf8').toString('base64');

function evaluate(s, code) {
  const name = ((code.match(/const __fn = (?:async\s+)?function\s*\*?\s*(\w+)/) || [])[1]) || 'anonymous';
  const arg = JSON.parse((code.match(/^const __arg = (.*);$/m) || [, 'null'])[1]);
  const tab = s.tabs[s.current];
  log({ tool: 'browser_evaluate', fn: name, arg: name === 'fillStep' || name === 'clickStep' ? { which: arg && arg.which } : arg, tab: s.current });
  let r = null;
  if (name === 'pageProfileMarker') {
    const origin = new URL(tab.url).origin, ls = fs.existsSync(lsFile(s)) ? JSON.parse(fs.readFileSync(lsFile(s), 'utf8')) : {};
    if (!ls[origin] && arg && arg.write) { ls[origin] = arg.write; fs.writeFileSync(lsFile(s), JSON.stringify(ls)); r = { id: arg.write, wrote: true }; }
    else r = { id: ls[origin] || null, wrote: false };
  } else if (name === 'pageSet' && !(s.pages || {}).pageSet) r = { ok: true, a: String(arg.value) };
  else if (name === 'pageMarkUploads' && !(s.pages || {}).pageMarkUploads) r = 0;
  else {
    const v = (s.pages || {})[name];
    if (v && Array.isArray(v.seq)) r = v.seq.length > 1 ? v.seq.shift() : v.seq[0]; else if (v !== undefined) r = v;
  }
  if (s.popupOn && s.popupOn.fn === name && (s.popupOn.arg == null || s.popupOn.arg === arg)) { s.tabs.push({ url: s.popupOn.url, title: 'Pop-up' }); delete s.popupOn; }
  return `### Result\n${JSON.stringify('AJ:' + b64({ r, href: tab.url }))}\n### Ran Playwright code\n\`\`\`js\nawait page.evaluate('...');\n\`\`\``;
}

function tool(name, a) {
  const s = read();
  if (!TOOLS.includes(name)) return { isError: true, text: `### Error\nTool "${name}" not found` };
  let text = '';
  if (name === 'browser_tabs') {
    log({ tool: name, action: a.action, index: a.index });
    if (a.action === 'new') { s.tabs.push({ url: 'about:blank', title: '' }); s.current = s.tabs.length - 1; }
    else if (a.action === 'select') { if (!s.tabs[a.index]) return { isError: true, text: '### Error\nTab ' + a.index + ' not found' }; s.current = a.index; }
    else if (a.action === 'close') { const i = a.index == null ? s.current : a.index; if (!s.tabs[i]) return { isError: true, text: '### Error\nTab ' + i + ' not found' }; s.tabs.splice(i, 1); s.current = Math.min(s.current, s.tabs.length - 1); }
    // FAKE_MCP_NEW_TABS: the format of @playwright/mcp 0.0.88 and later (the list under "### Result")
    text = process.env.FAKE_MCP_NEW_TABS ? tabsText(s).replace('### Open tabs', '### Result') : tabsText(s);
  } else if (name === 'browser_navigate' && s.abortNav && a.url.includes(s.abortNav.match) && (s.abortNav.done = (s.abortNav.done || 0) + 1) <= s.abortNav.times) {
    // the site starts its own navigation: the bridge reports ERR_ABORTED and the tab ends up at landUrl
    log({ tool: name, url: a.url, tab: s.current, aborted: true }); s.tabs[s.current].url = s.abortNav.landUrl || a.url; save(s);
    return { isError: true, text: '### Error\nError: browserBackend.callTool: net::ERR_ABORTED at ' + a.url };
  } else if (name === 'browser_navigate') { log({ tool: name, url: a.url, tab: s.current }); s.tabs[s.current].url = a.url; text = `### Page\n- Page URL: ${a.url}`; }
  else if (name === 'browser_evaluate') text = evaluate(s, a.function);
  else { log({ tool: name, args: a, tab: s.current }); text = '### Result\nDone'; }
  if (s.tabs.length !== (s.lastCount == null ? s.tabs.length : s.lastCount) && name !== 'browser_tabs' && !process.env.FAKE_MCP_NEW_TABS) text += '\n' + tabsText(s);
  s.lastCount = s.tabs.length;
  save(s);
  return { text };
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) >= 0;) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1); if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.method && m.id == null) { log({ notification: m.method }); if (m.method === 'notifications/initialized') send({ jsonrpc: '2.0', id: 'roots-1', method: 'roots/list' }); continue; }
    if (!m.method) { log({ reply: m.id, result: m.result, error: m.error }); continue; }
    log({ method: m.method, params: m.method === 'tools/call' ? { name: m.params.name } : m.params });
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake-playwright-mcp', version: '0.0.0' } } });
    else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: TOOLS.map(name => ({ name, inputSchema: { type: 'object' } })) } });
    else if (m.method === 'tools/call') { const r = tool(m.params.name, m.params.arguments || {}); send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: r.text }], ...(r.isError ? { isError: true } : {}) } }); }
    else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unknown method ' + m.method } });
  }
});
process.stdin.on('end', () => process.exit(0));
