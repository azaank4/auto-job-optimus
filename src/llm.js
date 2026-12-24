'use strict';
// The LLM client: any OpenAI-compatible chat endpoint. Meant for FreeLLMAPI (https://github.com/tashfeenahmed/freellmapi), which
// routes each request across free provider tiers; any other OpenAI-compatible server works the same way (a local llama.cpp / Ollama /
// LM Studio, or a hosted one). Settings come from .env:
//   LLM_BASE_URL  e.g. http://localhost:3001/v1      LLM_API_KEY  the unified key from your FreeLLMAPI dashboard
//   LLM_MODEL     "auto" lets FreeLLMAPI pick; or a model id
// The key is sent only to LLM_BASE_URL and never printed or logged.
require('./env').load();

function conf() {
  const base = String(process.env.LLM_BASE_URL || '').replace(/\/+$/, '');
  return { base, key: process.env.LLM_API_KEY || '', model: process.env.LLM_MODEL || 'auto' };
}
const configured = () => !!conf().base;

/** messages -> reply text. Throws on HTTP errors (the message never includes the key). */
async function chat(messages, { maxTokens = 600, temperature = 0.2, timeoutMs = 60000, fetchFn = globalThis.fetch } = {}) {
  const c = conf(); if (!c.base) throw Error('LLM_BASE_URL is not set (see .env.example)');
  const r = await fetchFn(c.base + '/chat/completions', {
    method: 'POST', signal: AbortSignal.timeout(timeoutMs),
    headers: { 'content-type': 'application/json', ...(c.key ? { authorization: 'Bearer ' + c.key } : {}) },
    body: JSON.stringify({ model: c.model, messages, max_tokens: maxTokens, temperature }),
  });
  const txt = await r.text();
  if (!r.ok) throw Error(`LLM HTTP ${r.status}: ${txt.replace(/\s+/g, ' ').slice(0, 160)}`);
  let j; try { j = JSON.parse(txt); } catch { throw Error('LLM: the reply is not JSON'); }
  const out = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
  if (typeof out !== 'string') throw Error('LLM: no message in the reply');
  return out;
}
/** A quick reachability check for `autoapply doctor`. */
async function ping(opts) { const t0 = Date.now(); const r = await chat([{ role: 'user', content: 'Reply with the single word: ok' }], { maxTokens: 5, ...opts }); return { ms: Date.now() - t0, reply: r.trim().slice(0, 20) }; }
module.exports = { chat, ping, configured, conf };
