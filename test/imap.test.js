'use strict';
// Optional email reading over IMAP, against a fake IMAP server on 127.0.0.1 (plain TCP is accepted only for loopback hosts; no network).
// Covers: off by default and no connection while off, login, EXAMINE (never SELECT), UID SEARCH, UID FETCH with literals split across
// packets, BODY.PEEK only, base64 / quoted-printable bodies, replies, the read-only guard, and the password never logged.
const test = require('node:test'), assert = require('node:assert');
const net = require('net'), fs = require('fs'), path = require('path');
const { tempHome } = require('./helpers'); const HOME = tempHome();
const config = require('../src/config'), store = require('../src/store'), paths = require('../src/paths');
const imap = require('../src/email/imap'), read = require('../src/email/read'), outbox = require('../src/email/outbox'), mime = require('../src/email/mime');

const USER = 'robin.sample@example.com', PASS = 'fake-app-pass-7351';
const now = Date.now();
const b64 = s => Buffer.from(s).toString('base64').replace(/.{1,76}/g, '$&\r\n');
const MSGS = [
  { uid: 5, from: 'Someone <someone@example.net>', date: now - 3600e3, ct: 'text/plain', body: 'Hello, nothing here.' },
  { uid: 11, from: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>', date: now - 7200e3, ct: 'multipart/alternative; boundary="b1"',
    body: `--b1\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nNew jobs\r\n--b1\r\nContent-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64('<a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trk=x">Python Developer</a> café')}--b1--\r\n` },
  { uid: 12, from: 'Naukri <jobalerts@naukri.com>', date: now - 7200e3, ct: 'text/html; charset=UTF-8', cte: 'quoted-printable',
    body: '<a href=3D"https://www.naukri.com/job-listings-python-developer-acme-pune-2-to-4-years-01122400=\r\n0123?src=3Dalert">Apply</a>' },
  { uid: 20, from: 'Hiring <hiring@acme.example.com>', date: now - 600e3, ct: 'text/plain', body: 'Thanks, let us talk.' },
];

/** A tiny IMAP server: answers the read-only subset, says BAD to anything else, writes responses in 7-byte chunks. */
function fakeServer() {
  const st = { conns: 0, cmds: [], refused: [], raw: '' };
  const srv = net.createServer(sock => {
    st.conns++;
    const send = s => { const b = Buffer.from(s); for (let i = 0; i < b.length; i += 7) sock.write(b.subarray(i, i + 7)); };
    send('* OK fake IMAP ready\r\n');
    let buf = '', authed = false;
    sock.on('error', () => { });
    sock.on('data', d => {
      buf += d; st.raw += d;
      let nl; while ((nl = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, nl); buf = buf.slice(nl + 2);
        const [tag, verb0, ...rest] = line.split(' '), verb = (verb0 || '').toUpperCase(), args = rest.join(' ');
        st.cmds.push(verb === 'UID' ? 'UID ' + rest[0].toUpperCase() : verb);
        if (verb === 'LOGIN') { const m = args.match(/^"(.*)" "(.*)"$/); if (m && m[1] === USER && m[2] === PASS) { authed = true; send(`${tag} OK logged in\r\n`); } else send(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`); continue; }
        if (verb === 'LOGOUT') { send(`* BYE bye\r\n${tag} OK done\r\n`); sock.end(); continue; }
        if (verb === 'CAPABILITY') { send(`* CAPABILITY IMAP4rev1\r\n${tag} OK\r\n`); continue; }
        if (!authed) { send(`${tag} BAD login first\r\n`); continue; }
        if (verb === 'EXAMINE') { send(`* ${MSGS.length} EXISTS\r\n* OK [UIDVALIDITY 777] ok\r\n${tag} OK [READ-ONLY] EXAMINE done\r\n`); continue; }
        if (verb === 'UID' && /^SEARCH /i.test(args)) {
          const from = (args.match(/FROM "([^"]*)"/i) || [])[1];
          const hits = MSGS.filter(m => !from || m.from.toLowerCase().includes(from.toLowerCase())).map(m => m.uid);
          send(`* SEARCH${hits.map(u => ' ' + u).join('')}\r\n${tag} OK search done\r\n`); continue;
        }
        if (verb === 'UID' && /^FETCH /i.test(args)) {
          if (/BODY\[(?!.*PEEK)/i.test(args.replace(/BODY\.PEEK\[/gi, ''))) st.refused.push(line);
          const uids = args.split(' ')[1].split(',').map(Number), wantText = /BODY\.PEEK\[TEXT\]<0\.(\d+)>/i.exec(args);
          let out = '';
          for (const m of MSGS.filter(x => uids.includes(x.uid))) {
            const head = `From: ${m.from}\r\nSubject: s\r\nContent-Type: ${m.ct}\r\n${m.cte ? 'Content-Transfer-Encoding: ' + m.cte + '\r\n' : ''}\r\n`;
            const body = wantText ? Buffer.from(m.body).subarray(0, +wantText[1]) : null;
            out += `* ${m.uid} FETCH (UID ${m.uid} INTERNALDATE "${new Date(m.date).toUTCString()}" BODY[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID CONTENT-TYPE CONTENT-TRANSFER-ENCODING)] {${Buffer.byteLength(head)}}\r\n${head}`;
            out += body ? ` BODY[TEXT]<0> {${body.length}}\r\n${body.toString('latin1')})\r\n` : ')\r\n';
          }
          send(Buffer.from(out, 'latin1').toString('latin1') + `${tag} OK fetch done\r\n`); continue;
        }
        st.refused.push(line); send(`${tag} BAD not supported here\r\n`);
      }
    });
  });
  return new Promise(res => srv.listen(0, '127.0.0.1', () => res({ srv, st, port: srv.address().port })));
}

const S = (port, read = {}) => config.merge(config.settings(), { email: { read: { enabled: true, method: 'imap', imap: { host: '127.0.0.1', port, tls: false, user: USER }, timeout_seconds: 5, ...read } } });

test('reading is off by default: no method, nothing connects, doctor says so', async () => {
  const { srv, st, port } = await fakeServer();
  try {
    const s = config.merge(config.settings(), { email: { read: { imap: { host: '127.0.0.1', port, tls: false, user: USER } } } });
    assert.strictEqual(s.email.read.enabled, false, 'default off');
    assert.strictEqual(read.method(s), null);
    assert.strictEqual(require('../src/email').canRead(s), false);
    const r = await read.run(s, { outbox });
    assert.deepStrictEqual(r.alerts.linkedin, []);
    assert.strictEqual((await read.check(s)).text, 'email reading: off (optional, see docs/GMAIL.md)');
    await new Promise(r => setTimeout(r, 50));
    assert.strictEqual(st.conns, 0, 'nothing connected while reading is off');
  } finally { srv.close(); }
});

test('plain IMAP to a remote host is refused; password must come from .env', () => {
  process.env.EMAIL_IMAP_PASSWORD = PASS;
  assert.throws(() => imap.conf(S(993, { imap: { host: 'imap.example.com', port: 143, tls: false, user: USER } })), /plain IMAP without TLS is refused/);
  delete process.env.EMAIL_IMAP_PASSWORD;
  assert.throws(() => imap.conf(S(993)), /EMAIL_IMAP_PASSWORD is not set/);
});

test('the read-only guard refuses every command that could change the mailbox', () => {
  for (const c of ['SELECT "INBOX"', 'STORE 1 +FLAGS (\\Seen)', 'UID STORE 1 +FLAGS (\\Deleted)', 'EXPUNGE', 'UID EXPUNGE 1', 'COPY 1 "Trash"', 'UID MOVE 1 "Trash"',
    'DELETE "INBOX"', 'APPEND "INBOX" {3}', 'UID FETCH 1 (BODY[TEXT])', 'UID FETCH 1 (RFC822)', 'UID FETCH 1 (BODY.PEEK[TEXT] BODY[])', 'EXAMINE "x"\r\nSTORE 1 +FLAGS (\\Seen)'])
    assert.strictEqual(imap.allowed(c), false, c);
  for (const c of ['LOGIN "a" "b"', 'EXAMINE "INBOX"', 'UID SEARCH SINCE 1-Dec-2026 FROM "x"', 'UID FETCH 1,2 (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)] BODY.PEEK[TEXT]<0.100>)', 'LOGOUT'])
    assert.strictEqual(imap.allowed(c), true, c);
});

test('login, EXAMINE, search, fetch with literals; job alerts and replies; read-only commands only; password never logged', async () => {
  const { srv, st, port } = await fakeServer();
  process.env.EMAIL_IMAP_PASSWORD = PASS;
  const logged = [], keep = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  console.log = console.error = console.warn = console.info = (...a) => logged.push(a.join(' '));
  const trace = [];
  try {
    store.writeJson(outbox.FILE(), [{ id: 'o1', kind: 'outreach', status: 'sent', to: 'hiring@acme.example.com', sentAt: now - 3 * 864e5 },
      { id: 'o2', kind: 'outreach', status: 'sent', to: 'quiet@acme.example.com', sentAt: now - 3 * 864e5 }]);
    const s = S(port);
    const r = await read.run(s, { outbox, imap: { trace: l => trace.push(l) } });
    assert.deepStrictEqual(r.alerts.linkedin, ['4012345678'], 'base64 html part decoded');
    assert.deepStrictEqual(r.alerts.naukri, ['https://www.naukri.com/job-listings-python-developer-acme-pune-2-to-4-years-011224000123'], 'quoted-printable decoded');
    assert.strictEqual(r.alerts.read, 2);
    assert.deepStrictEqual(r.replies, ['hiring@acme.example.com']);
    assert.ok(outbox.all().find(x => x.to === 'hiring@acme.example.com').replied, 'reply marked');
    assert.ok(!outbox.all().find(x => x.to === 'quiet@acme.example.com').replied);
    assert.ok(st.cmds.includes('LOGIN') && st.cmds.includes('EXAMINE') && st.cmds.includes('UID SEARCH') && st.cmds.includes('UID FETCH') && st.cmds.includes('LOGOUT'));
    assert.ok(!st.cmds.includes('SELECT'), 'never SELECT');
    assert.deepStrictEqual(st.refused, [], 'only read-only commands reached the server');
    assert.ok(!/BODY\[TEXT\]|BODY\[\]/i.test(st.raw.replace(/BODY\.PEEK\[/gi, '')), 'bodies only with BODY.PEEK');
    // second pass: each alert email is read once
    assert.strictEqual((await read.run(s, { outbox })).alerts.read, 0);
    // a wrong password: a clear error, without the password
    process.env.EMAIL_IMAP_PASSWORD = 'wrong-pass-0000';
    const bad = await read.run(s, { outbox });
    assert.match(bad.notes.join(' '), /IMAP login refused/);
    const chk = await read.check(s); assert.strictEqual(chk.ok, false); assert.match(chk.text, /login refused/);
    process.env.EMAIL_IMAP_PASSWORD = PASS;
    const ok = await read.check(s); assert.strictEqual(ok.ok, true, ok.text); assert.match(ok.text, /4 message\(s\) in INBOX \(read-only\)/);
    // nothing written anywhere holds the password
    assert.ok(trace.some(l => /LOGIN <hidden>/.test(l)), 'trace hides LOGIN');
    const files = []; const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(path.join(d, f.name)) : files.push(fs.readFileSync(path.join(d, f.name), 'utf8')); }; walk(HOME);
    for (const t of [...logged, ...trace, ...bad.notes, chk.text, ...files]) { assert.ok(!t.includes(PASS), 'password leaked: ' + t.slice(0, 80)); assert.ok(!t.includes('wrong-pass-0000')); }
  } finally {
    Object.assign(console, keep);
    delete process.env.EMAIL_IMAP_PASSWORD; srv.close();
  }
});

test('a body larger than the limit is cut by the server (partial fetch) and a dead server times out', async () => {
  const { srv, port } = await fakeServer();
  process.env.EMAIL_IMAP_PASSWORD = PASS;
  try {
    const s = await imap.open(S(port, { max_body_bytes: 1024 })); await s.examine();
    const [m] = await s.fetch([11], { maxBody: 1024 }); assert.ok(m.text.length <= 1024); assert.strictEqual(m.uid, 11);
    await s.logout();
  } finally { srv.close(); }
  const mute = net.createServer(() => { }); await new Promise(r => mute.listen(0, '127.0.0.1', r));
  try { await assert.rejects(imap.open(S(mute.address().port, { timeout_seconds: 1 })), /no greeting|timeout|closed/); }
  finally { mute.close(); delete process.env.EMAIL_IMAP_PASSWORD; }
});

test('MIME decode: nested multipart, base64, quoted-printable', () => {
  const t = mime.decodeText({ contentType: 'multipart/mixed; boundary="o"', text: `--o\r\nContent-Type: multipart/alternative; boundary="i"\r\n\r\n--i\r\nContent-Type: text/plain\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\na=3Db caf=C3=A9\r\n--i--\r\n--o\r\nContent-Type: application/pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nAAAA\r\n--o--\r\n` });
  assert.match(t, /a=b café/); assert.ok(!/AAAA/.test(t));
});
