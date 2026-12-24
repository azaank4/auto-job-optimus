'use strict';
// Sending through SMTP with an app password (no dependency): implicit TLS (port 465), AUTH LOGIN. For Gmail: turn on 2-step
// verification, create an app password (docs/GMAIL.md) and set in .env:
//   SMTP_HOST=smtp.gmail.com  SMTP_PORT=465  SMTP_USER=you@gmail.com  SMTP_PASS=<16-letter app password>
// SEND ONLY: reading job alerts and replies is the separate, optional email.read setting (src/email/read.js, imap.js).
const tls = require('tls');
require('../env').load();

function conf() {
  const c = { host: process.env.SMTP_HOST || 'smtp.gmail.com', port: +process.env.SMTP_PORT || 465, user: process.env.SMTP_USER || '', pass: process.env.SMTP_PASS || '' };
  if (!c.user || !c.pass) throw Error('SMTP_USER / SMTP_PASS are not set (see docs/GMAIL.md)');
  return c;
}

/** Sends one raw RFC 5322 message. Resolves on "250" after DATA. connectFn: tests only. */
function sendRaw(raw, { from, to, connectFn } = {}) {
  const c = conf();
  const envFrom = from || c.user, rcpts = [].concat(to || []).filter(Boolean);
  if (!rcpts.length) return Promise.reject(Error('no recipient'));
  return new Promise((resolve, reject) => {
    const sock = (connectFn || tls.connect)({ host: c.host, port: c.port, servername: c.host });
    let buf = '', step = 0;
    const steps = [
      () => `EHLO auto-job-optimus`, () => 'AUTH LOGIN', () => Buffer.from(c.user).toString('base64'), () => Buffer.from(c.pass).toString('base64'),
      () => `MAIL FROM:<${envFrom}>`, ...rcpts.map(r => () => `RCPT TO:<${r}>`), () => 'DATA',
      () => raw.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..') + '\r\n.', () => 'QUIT',
    ];
    const expect = [220, 250, 334, 334, 235, 250, ...rcpts.map(() => 250), 354, 250, 221];
    const fail = e => { try { sock.destroy(); } catch { } reject(e); };
    sock.setEncoding && sock.setEncoding('utf8');
    sock.on('error', fail);
    sock.setTimeout && sock.setTimeout(30000, () => fail(Error('SMTP timeout')));
    sock.on('data', d => {
      buf += d;
      let m; while ((m = buf.match(/^(\d{3})([ -])[^\r\n]*\r?\n/))) {
        buf = buf.slice(m[0].length); if (m[2] === '-') continue;
        const code = +m[1];
        if (code !== expect[step]) return fail(Error(`SMTP: expected ${expect[step]}, got ${code}${step === 4 ? ' (login refused: check the app password)' : ''}`));
        if (step === expect.length - 1) { sock.end(); return resolve({ ok: true }); }
        sock.write(steps[step]() + '\r\n'); step++;
      }
    });
  });
}
module.exports = { sendRaw, conf };
