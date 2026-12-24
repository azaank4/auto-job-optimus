# Scope

## What it does for you

auto-job-optimus applies to jobs for you, in the background, on your own computer. You answer a questionnaire once (salary,
notice period, cities, skills...) and point it at your resume. It then searches the job sites you switch on, opens application
forms in your own Chrome (or a separate browser profile), and fills them **only** from your answers and your resume. When a form
asks something it cannot answer, it stops that application, puts the job on your "needs you" list and asks you the question; your
answer is reused from then on. It can also email recruiters whose address is in a job post you applied to (waiting for your
approval by default), and, if you allow it, read job-alert emails to find more jobs.

It starts in practice mode: it fills forms but never presses Submit until you switch to live mode.

## Deliberately left out

- **No invented answers.** No guessing of salary, years, skills or anything else; no "best effort" filling.
- **No hosted service, no account with us.** Everything runs on your machine; nothing is sent anywhere except to the LLM endpoint
  you choose and the job sites you apply on.
- **No paid LLM required**, and no bundled LLM: you bring an OpenAI-compatible endpoint (e.g. FreeLLMAPI, run by yourself).
- **No logging in for you**: you log in to the job sites yourself, in your own Chrome (or once with `autoapply login`).
- **No changes to your mailbox**: email reading is read-only and off by default.
- **No control of your other browser tabs**: the tool works only in tabs it opens.
- **No mass emailing**: only recruiter addresses written in job posts you applied to, your allow-list, or yourself; one outreach
  and at most one follow-up per address; a daily cap.
- **No personal data in this repository**: no real names, resumes, accounts or logs; tests use invented people (Robin Sample, Acme,
  example.com).

## Status of each part

"Tested offline" means automated tests with fake servers and local fake pages: no network, no real site, no real account.

| Part | Status |
|---|---|
| Questionnaire, question matcher, follow-ups, needs-you list, caps, lock, practice mode | tested offline |
| Open answers from resume facts and their code check | tested offline (LLM replaced by a fake); not tried with FreeLLMAPI or another real LLM yet |
| Resume reading (PDF, DOCX, TeX, TXT), resume change detection | tested offline on invented resumes |
| Email sending: SMTP, MIME, outbox rules | tested offline (fake SMTP); **not tried with a real Gmail or SMTP account yet** |
| Gmail API (send, optional read) | implemented; **not tried with a real Google account yet** |
| Optional IMAP reading (read-only) | tested offline against a fake IMAP server; **not tried with a real mailbox yet** |
| Your Chrome through Playwright MCP (default) | tested offline against a fake MCP server; **not tried with the real Playwright extension yet** |
| Chromium backend, form filler, YAML adapter | tested offline on local fake forms (when a Playwright browser is installed) |
| LinkedIn Easy Apply, Naukri | ported from a working private tool; **not tried on the real sites in this release**; selectors change often |
| Indeed, Hirist | experimental; **not tried on the real sites** |
| Foundit | experimental, read-only; **not tried on the real site** |
| Your own platforms (YAML or JavaScript adapters) | tested offline on local fake forms; **no real career site tried yet** |
| Setup and status page | tested offline (127.0.0.1, one-time key, each step, secrets never in replies or logs) |
| Start files (Windows, macOS, Linux), background on/off | OS commands tested with stubs; **not tried on real Windows, macOS and Linux desktops yet** |
| Notifications (desktop, email to self, Telegram) | implemented; **not tried on real desktops or a real Telegram bot yet** |

## Open decisions

1. **Public or private**: the repository stays private until you say to make it public.
2. **Name**: "auto-job-optimus" contains the name of your private assistant (Optimus). Keep it, or pick a neutral name before
   going public? The name appears in the code, docs, scheduler task names and the settings folder `~/.auto-job-optimus`.
3. **Licence**: MIT, copyright "The auto-job-optimus contributors". Confirm.
4. **npm**: `package.json` keeps `"private": true` (cannot be published to npm by mistake). Keep, or publish to npm later?
5. **Demo video**: `docs/demo.md` waits for the link.
6. **Real-site trial**: nothing in the "not tried" rows above has been checked on a real site or account. Release as an early
   release with these marked (as now), or try some of them first?
7. **Terms of service**: automating job portals may break their terms; the README says so plainly. Confirm that wording is
   enough for you.
