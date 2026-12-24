'use strict';
// Notifications: a desktop notification (Linux notify-send, macOS osascript, Windows PowerShell toast), optionally an email to yourself
// (through the outbox, kind "notify") and a Telegram message (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID in .env). Failures never stop a pass.
const cp = require('child_process');
require('./env').load();

function desktop(title, body) {
  const t = String(title).slice(0, 80), b = String(body).slice(0, 400);
  try {
    if (process.platform === 'linux') cp.spawnSync('notify-send', ['-a', 'auto-job-optimus', t, b], { timeout: 5000, stdio: 'ignore' });
    else if (process.platform === 'darwin') cp.spawnSync('osascript', ['-e', `display notification ${JSON.stringify(b)} with title ${JSON.stringify(t)}`], { timeout: 5000, stdio: 'ignore' });
    else if (process.platform === 'win32') {
      const ps = `$t=${psq(t)};$b=${psq(b)};[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]>$null;` +
        `$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);` +
        `$n=$x.GetElementsByTagName('text');$n.Item(0).AppendChild($x.CreateTextNode($t))>$null;$n.Item(1).AppendChild($x.CreateTextNode($b))>$null;` +
        `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('auto-job-optimus').Show([Windows.UI.Notifications.ToastNotification]::new($x))`;
      cp.spawnSync('powershell', ['-NoProfile', '-Command', ps], { timeout: 10000, stdio: 'ignore', windowsHide: true });
    }
    return true;
  } catch { return false; }
}
const psq = s => "'" + String(s).replace(/'/g, "''") + "'";

async function telegram(text, { fetchFn = globalThis.fetch } = {}) {
  const tok = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID; if (!tok || !chat) return false;
  try { const r = await fetchFn(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: String(text).slice(0, 3900), disable_web_page_preview: true }), signal: AbortSignal.timeout(15000) }); return r.ok; }
  catch { return false; }
}

/** Sends one notification on every channel the settings turn on. */
async function send(settings, title, body, { Q } = {}) {
  const n = settings.notify || {}, done = [];
  if (n.desktop && desktop(title, body)) done.push('desktop');
  if (n.telegram && await telegram(`${title}\n\n${body}`)) done.push('telegram');
  if (n.email_self && settings.email.method !== 'none' && Q && Q.personal && Q.personal.email) {
    const ob = require('./email/outbox'); const r = ob.queue({ to: Q.personal.email, subject: 'auto-job-optimus: ' + title, text: body, kind: 'notify' }, settings, Q);
    if (!r.refused) done.push('email (queued)');
  }
  require('./store').log('NOTIFY', 'agent', `${title}: ${String(body).slice(0, 200)}`, { channels: done });
  return done;
}
module.exports = { send, desktop, telegram };
