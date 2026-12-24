# Changelog

All notable changes to this project are listed here. Versions follow [Semantic Versioning](https://semver.org/).

## 0.1.0 (early release)

First public release. Everything below is tested offline (fake servers and local fake pages, no network, no real accounts);
see [SCOPE.md](SCOPE.md) for what has not been tried on real job sites or real accounts yet.

### Added

- **Questionnaire and resume answers**: form questions are answered from your `questionnaire.yaml`, then from answers you gave
  later, then from facts read from your resume (PDF, DOCX, TeX, TXT). A question it cannot answer stops that application and is
  put on your list; it never invents an answer. Follow-up questions are generated from your resume, and a changed resume rebuilds
  the facts.
- **Open answers with a code check**: answers to open questions ("Describe a project...") are written by an LLM (any
  OpenAI-compatible endpoint, e.g. FreeLLMAPI) from your resume facts only, then checked by code: no invented numbers or names,
  no employer, client or school names, length limits.
- **Email sending**: through the Gmail API or SMTP with an app password. Outreach to recruiter addresses written in job posts you
  applied to and one follow-up, through an outbox with approve mode on by default, an allow-list and a daily cap.
- **Optional email reading** (off by default, read-only): IMAP with an app password, or the Gmail API, to find jobs in job-alert
  emails and notice replies. Commands that change the mailbox are refused in code.
- **Add your own platforms**: a config-only YAML adapter (URL pattern and CSS selectors) for simple career pages, or a small
  JavaScript adapter, in your settings folder. `autoapply sites list | new | test`. Same caps, practice mode and needs-you list as
  the built-in sites. Built in: LinkedIn Easy Apply, Naukri, Indeed and Hirist (experimental), Foundit (experimental, read-only).
- **Your own Chrome through Playwright MCP** (default browser): the Playwright MCP server and its Chrome extension, so you stay
  logged in. Every run checks that it is connected to the Chrome profile you chose; it works only in tabs it opens and closes only
  those. The extension token stays in `.env`.
- **Chromium option** (`browser.backend: chromium`): a dedicated browser profile of the tool, verified before every run.
- **Double-click start and setup page**: `Start-Windows.cmd`, `Start-macOS.command`, `Start-Linux.sh` check Node.js, install the
  packages and open a local setup page (127.0.0.1 only, one-time key) that asks plain questions one at a time. Guide:
  [docs/START-HERE.md](docs/START-HERE.md).
- **Status page**: status, questions waiting for you, the apply-later list, the background run on/off, the doctor.
- **Caps and practice mode**: practice (dry-run) mode by default fills forms and never submits; live mode only with a typed
  confirmation. Daily caps per site and in total, a per-pass maximum, one pass at a time, a time limit per pass.
- Background runs via systemd (Linux), launchd (macOS), Task Scheduler (Windows) or `autoapply daemon`; notifications by desktop,
  email to yourself or Telegram; a daily summary.
