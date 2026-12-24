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
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomUUID()}@auto-apply-agent>`,
    ...(inReplyTo ? [`In-Reply-To: ${clean(inReplyTo)}`, `References: ${clean(references || inReplyTo)}`] : [])];
  const body = String(text || '').replace(/\r?\n/g, '\r\n');
  if (!attach) return [...head, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap76(Buffer.from(body, 'utf8').toString('base64'))].join('\r\n');
  const b = 'b_' + crypto.randomBytes(12).toString('hex'), name = path.basename(attach), type = TYPES[path.extname(name).toLowerCase()] || 'application/octet-stream';
  return [...head, `Content-Type: multipart/mixed; boundary="${b}"`, '', `--${b}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap76(Buffer.from(body, 'utf8').toString('base64')),
    `--${b}`, `Content-Type: ${type}; name="${enc(name)}"`, `Content-Disposition: attachment; filename="${enc(name)}"`, 'Content-Transfer-Encoding: base64', '', wrap76(fs.readFileSync(attach).toString('base64')), `--${b}--`, ''].join('\r\n');
}
module.exports = { build };
