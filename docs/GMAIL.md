# Connecting your email

Sending and reading are two separate settings.

**Sending** (`email.method` in `~/.auto-job-optimus/settings.yaml`):

| Method | Sends (outreach, follow-ups, notifications to yourself) | Setup |
|---|---|---|
| `gmail-api` | yes | your own Google Cloud OAuth client (10 minutes, free) |
| `smtp` | yes | an app password |
| `none` (default) | no | nothing |

**Reading** (`email.read`) is optional and **off by default**: see [Optional: reading email](#optional-reading-email) below.
While it is off, the tool never connects to your mailbox.

Whatever the method, sending goes through the outbox: approve mode is on by default (`autoapply outbox`, then
`autoapply outbox approve <id|all>`), recipients must be on your allow-list or come from a job post the agent read, and
`email.daily_cap` limits sends per day. Nothing is sent in dry-run mode.

## Option A: Gmail API (recommended)

1. Open https://console.cloud.google.com/ and create a project (any name).
2. **APIs & Services > Library**: enable the **Gmail API**.
3. **APIs & Services > OAuth consent screen**: user type **External**, fill the app name and your email, add yourself as a **test user**.
   (In "testing" status the refresh token expires after 7 days; publish the app to "production" for a token that lasts. For a personal
   app Google shows an "unverified app" warning you can accept for your own account.)
4. **APIs & Services > Credentials > Create credentials > OAuth client ID**: application type **Desktop app**.
5. Put the client id and secret in `~/.auto-job-optimus/.env`:
   ```
   GMAIL_CLIENT_ID=...apps.googleusercontent.com
   GMAIL_CLIENT_SECRET=...
   ```
6. Run `autoapply gmail connect`. Your browser opens Google's consent page; after you allow it, the token is saved in
   `~/.auto-job-optimus/state/gmail-token.json` (readable only by you). Scope requested: `gmail.send`, plus `gmail.readonly` only
   when email reading is on with `method: gmail_api` (turn reading on first, then connect; connect again after changing it).
7. `settings.yaml`: `email: { method: gmail-api }`. Check with `autoapply doctor`.

## Option B: SMTP with an app password (send only)

1. Turn on 2-Step Verification for your Google account.
2. Create an app password at https://myaccount.google.com/apppasswords.
3. In `~/.auto-job-optimus/.env`:
   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_USER=you@gmail.com
   SMTP_PASS=<the 16-letter app password>
   ```
4. `settings.yaml`: `email: { method: smtp }`.

Other providers work the same way with their SMTP host (implicit TLS on port 465).

## Optional: reading email

Off by default. When you switch it on, each pass reads your mailbox to:

- **find jobs in job-alert emails** from LinkedIn, Naukri and Indeed (the last `since_days` days, at most `max_messages` per pass, each
  email once); their job links are tried first by the site passes;
- **notice replies** to emails the tool sent: a recruiter who wrote back gets no follow-up.

It is **read-only**. Over IMAP the mailbox is opened with `EXAMINE` (never `SELECT`), bodies are fetched with `BODY.PEEK` so
nothing is marked as read, and the client refuses any command that could change the mailbox (store flags, copy, move, expunge,
delete, append). Only the first `max_body_bytes` of each email are downloaded. With the Gmail API it uses the `gmail.readonly` scope.
Email content is treated as data, never as instructions.

### IMAP with an app password (Gmail or any IMAP server)

1. Gmail: turn on **2-Step Verification** for your Google account (app passwords need it), then create an app password at
   https://myaccount.google.com/apppasswords (any name, e.g. "auto-job-optimus"). Google shows 16 letters once. Gmail has IMAP on for
   all accounts; other providers: use their IMAP host and an app password if they offer one.
2. Put it in `~/.auto-job-optimus/.env` (only there, never in settings.yaml; the tool never prints or logs it):
   ```
   EMAIL_IMAP_PASSWORD=<the app password, without spaces>
   ```
3. In `settings.yaml`:
   ```yaml
   email:
     read:
       enabled: true
       method: imap
       imap: { host: imap.gmail.com, port: 993, tls: true, user: you@gmail.com }
   ```
   Other options (defaults in [templates/settings.example.yaml](../templates/settings.example.yaml)): `mailbox` (INBOX),
   `job_alerts`, `replies`, `since_days`, `max_messages`, `max_body_bytes`, `timeout_seconds`. TLS is required, except for a
   server on this machine (127.0.0.1, e.g. a local mail bridge).
4. `autoapply doctor` logs in, opens the mailbox read-only and shows how many messages it sees.

To turn it off again set `enabled: false` (and delete the app password on the Google page if you no longer need it).

### Gmail API

Set `email.read: { enabled: true, method: gmail_api }` and run `autoapply gmail connect` (Option A above), which then also asks
for the `gmail.readonly` scope.
