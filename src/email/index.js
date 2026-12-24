'use strict';
// The email method chosen in settings.email.method: 'gmail-api' (read + send) or 'smtp' (send only) or 'none'.
const mime = require('./mime');

function sender(settings, Q) {
  const method = settings.email && settings.email.method;
  const p = (Q && Q.personal) || {}, name = [p.first_name, p.last_name].filter(Boolean).join(' ');
  if (method === 'gmail-api') {
    const g = require('./gmail-api');
    return async x => {
      const me = (await g.profile()).emailAddress;
      const raw = mime.build({ from: name ? `${name} <${me}>` : me, to: x.to, subject: x.subject, text: x.text, attach: x.attach, inReplyTo: x.replyTo });
      return g.sendRaw(raw, { threadId: x.threadId });
    };
  }
  if (method === 'smtp') {
    const s = require('./smtp');
    return async x => {
      const user = s.conf().user;
      await s.sendRaw(mime.build({ from: name ? `${name} <${user}>` : user, to: x.to, subject: x.subject, text: x.text, attach: x.attach, inReplyTo: x.replyTo }), { from: user, to: [x.to] });
      return { id: null };
    };
  }
  return null;
}
const canRead = settings => settings.email && settings.email.method === 'gmail-api';
module.exports = { sender, canRead };
