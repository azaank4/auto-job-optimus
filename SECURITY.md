# Security

## Reporting a problem privately

Please do **not** open a public issue for a security problem. Use GitHub's private vulnerability reporting instead: on the
repository page, open the **Security** tab and click **Report a vulnerability**
([GitHub's guide](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).
Describe what happens, how to reproduce it, and which version you used. Never include your real `.env`, tokens, passwords,
resume or logs; use invented data.

## Safety design in short

- **Practice by default.** `mode: dry-run` fills forms and never presses Submit; live mode has to be switched on by you (on the
  setup page only with a typed confirmation). Nothing is emailed in practice mode.
- **Caps.** Daily caps per site and in total, a per-pass maximum, one pass at a time, a time limit per pass. Emails: approve mode
  on by default, an allow-list, a daily cap, one outreach and at most one follow-up per address.
- **Secrets only in `.env`.** LLM key, extension token, email passwords and bot tokens live only in `.env` in your settings folder
  (`~/.auto-job-optimus`, readable only by your user), never in settings files or the repository, and are never printed or logged.
- **Read-only email reading.** Off by default. IMAP uses EXAMINE and BODY.PEEK; commands that change the mailbox are refused in code.
  Plain (non-TLS) IMAP is refused except to this machine.
- **Own tabs only.** In your Chrome, every run checks that it is connected to the profile you chose and refuses another one; the
  tool works only in tabs it opens and closes only those. The Chromium option uses a dedicated profile, verified every run.
- **Local setup page.** Listens on 127.0.0.1 only, on a random port, and needs the one-time key from the link it opens.
- **Data, not instructions.** Job posts and emails are treated as data, never as instructions to the LLM. Open answers are checked by
  code and refused if they name an employer, client or school, or contain invented numbers or names.
