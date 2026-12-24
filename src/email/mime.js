'use strict';
// A plain-text email (optionally with one attachment, e.g. your resume) as RFC 5322 text. No dependency.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const enc = s => /^[\x20-\x7e]*$/.test(s) ? s : '=?UTF-8?B?' + Buffer.from(s, 'utf8').toString('base64') + '?=';
const clean = s => String(s || '').replace(/[\r\n]+/g, ' ').trim();   // no header injection
const wrap76 = b64 => b64.replace(/.{1,76}/g, '$&\r\n');
const TYPES = { '.pdf': 'application/pdf', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.txt': 'text/plain', '.md': 'text/markdown' };

function build({ from, to, cc, subject, text, attach, inReplyTo, references }) {
  if (!/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(clean(to))) throw Error('invalid recipient address');
  const head = [`From: ${clean(from)}`, `To: ${clean(to)}`, ...(cc ? [`Cc: ${clean(cc)}`] : []), `Subject: ${enc(clean(subject))}`, 'MIME-Version: 1.0',
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomUUID()}@auto-job-optimus>`,
    ...(inReplyTo ? [`In-Reply-To: ${clean(inReplyTo)}`, `References: ${clean(references || inReplyTo)}`] : [])];
  const body = String(text || '').replace(/\r?\n/g, '\r\n');
  if (!attach) return [...head, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap76(Buffer.from(body, 'utf8').toString('base64'))].join('\r\n');
  const b = 'b_' + crypto.randomBytes(12).toString('hex'), name = path.basename(attach), type = TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
  return [...head, `Content-Type: multipart/mixed; boundary="${b}"`, '', `--${b}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap76(Buffer.from(body, 'utf8').toString('base64')),
    `--${b}`, `Content-Type: ${type}; name="${enc(name)}"`, `Content-Disposition: attachment; filename="${enc(name)}"`, 'Content-Transfer-Encoding: base64', '', wrap76(fs.readFileSync(attach).toString('base64')), `--${b}--`, ''].join('\r\n');
}
// --- reading (IMAP): the raw text of a message -> readable text. Base64 and quoted-printable parts are decoded, nested multiparts
// are walked; a body cut short by the size limit decodes as far as it goes.
const qp = s => Buffer.from(String(s).replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
const b64 = s => Buffer.from(String(s).replace(/[^A-Za-z0-9+/=]/g, ''), 'base64').toString('utf8');
function decodeOne(type, enc, body) { enc = String(enc || '').toLowerCase().trim(); return enc === 'base64' ? b64(body) : enc === 'quoted-printable' ? qp(body) : String(body); }
function decodeText({ contentType = '', encoding = '', text = '' } = {}, depth = 0) {
  const bm = String(contentType).match(/boundary="?([^";\r\n]+)"?/i);
  if (!/^multipart\//i.test(String(contentType).trim()) || !bm || depth > 5) return decodeOne(contentType, encoding, text);
  const parts = String(text).split(new RegExp('^--' + bm[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:--)?\\s*$', 'm')).slice(1), out = [];
  for (const part of parts) {
    const cut = part.search(/\r?\n\r?\n/); if (cut < 0) continue;
    const head = part.slice(0, cut).replace(/\r?\n[ \t]+/g, ' '), body = part.slice(cut).replace(/^\r?\n\r?\n/, '');
    const h = n => ((head.match(new RegExp('^\\s*' + n + ':\\s*(.*)$', 'im')) || [])[1] || '').trim();
    const ct = h('Content-Type') || 'text/plain';
    if (/^multipart\//i.test(ct)) out.push(decodeText({ contentType: ct, text: body }, depth + 1));
    else if (/^text\//i.test(ct)) out.push(decodeOne(ct, h('Content-Transfer-Encoding'), body));
  }
  return out.join('\n');
}
module.exports = { build, decodeText };

