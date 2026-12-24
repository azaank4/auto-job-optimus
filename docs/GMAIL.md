# Connecting your email

Set `email.method` in `~/.auto-job-optimus/settings.yaml` to one of:

| Method | Reads job-alert emails | Sends (outreach, follow-ups, notifications to yourself) | Setup |
|---|---|---|---|
| `gmail-api` | yes | yes | your own Google Cloud OAuth client (10 minutes, free) |
| `smtp` | no | yes | an app password |
| `none` (default) | no | no | nothing |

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
   `~/.auto-job-optimus/state/gmail-token.json` (readable only by you). Scopes requested: `gmail.readonly` and `gmail.send`.
7. `settings.yaml`: `email: { method: gmail-api }`. Check with `autoapply doctor`.

The agent reads only job-alert emails (from LinkedIn, Naukri and Indeed, last 3 days) and checks whether recruiters you emailed wrote
back; it never changes, labels or deletes anything in your mailbox.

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

Other providers work the same way with their SMTP host (implicit TLS on port 465). Reading mail over IMAP with an app password is not
implemented yet: use the Gmail API method to have job-alert emails read.
