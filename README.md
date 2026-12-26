# auto-job-optimus

<a href="docs/demo.mp4"><img src="docs/demo-preview.gif" alt="Demo: install, set up and a practice run, sped up. Click for the full video." width="800"></a>

*Demo, sped up: install, set up, and a practice run. [Watch the full 78-second video](docs/demo.mp4). The career site and AI service in it are local test stand-ins, and the person is invented.*

A self-hosted job application agent that runs **in the background on your own machine**, on **free LLMs** (any OpenAI-compatible
endpoint; built for [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi)), and fills job portal forms **only from your own
answers and your resume**. It never invents an answer: a question it cannot answer stops that application, the job goes to your
"needs you" list and you get a notification with the exact question.

> **New here, or never used a terminal? Start with [docs/START-HERE.md](docs/START-HERE.md):** double-click one Start file for your
> system (Windows, macOS, Linux) and answer simple questions on a page in your browser.

> **Status: early release (0.1.0).** Not only fake tests: on 25-26 Dec 2026 it ran on a real Windows PC with a real Chrome
> profile, from a fresh download to practice runs on the live LinkedIn and Naukri sites (details under [Tested on a real PC](#tested-on-a-real-pc)).
> Not tried on real sites or accounts yet:
> - Indeed, Hirist, Foundit, and your own YAML/JavaScript site adapters on a real career page
> - real email accounts: Gmail API, SMTP sending, IMAP reading
> - a cloud LLM endpoint (the real runs used a local model through Ollama)
> - the Start files and the background switch on real Windows, macOS and Linux desktops; desktop and Telegram notifications
>
> Details per part: [SCOPE.md](SCOPE.md). Changes: [CHANGELOG.md](CHANGELOG.md). Security: [SECURITY.md](SECURITY.md).

**Demo:** see the video at the top, or [docs/demo.md](docs/demo.md).

> **Read this first.** Automating job portals may break their terms of service, and accounts can be restricted for it. You are
> responsible for how you use this tool. It starts in **dry-run mode** (fills forms, never submits), with low daily caps, and
> keeps emails waiting for your approval. Check several dry runs before you switch anything on.

## What it does

| | |
|---|---|
| **Applies** | LinkedIn Easy Apply, Naukri (incl. its question drawer), Indeed Apply *(experimental)*, Hirist incl. screening questions *(experimental)*, Foundit *(experimental, read-only: lists matching jobs)* |
| **Answers** | From your `questionnaire.yaml` (CTC, notice period, cities, authorization, years per skill, policies...), then answers you gave later, then facts from your resume for open questions ("Describe a project...") written by the LLM and **checked by code** (no invented numbers or names, no employer/client names, length limits) |
| **Asks you** | Questions it could not answer (`autoapply questions`), follow-up questions generated from your resume (skills without years, missing fields), and a "needs you" list of jobs it stopped on. Your answer is reused everywhere and the stopped jobs are retried |
| **Resume** | Reads PDF / DOCX / TeX / TXT. You give two paths: where your resume is now, and where an updated one will appear (e.g. your Downloads folder). The newer one wins; a change rebuilds the facts and the follow-ups |
| **Browser** | **Your own Chrome** (default), through the Playwright MCP server and its Chrome extension: you stay logged in, nothing to log in to again. The tool checks every run that it is connected to the Chrome profile you chose, works only in tabs it opens, and closes only those ([docs/BROWSER.md](docs/BROWSER.md)). Or (`browser.backend: chromium`) a **dedicated browser profile** of the tool, verified before every run |
| **Background** | A pass every N minutes via systemd (Linux), launchd (macOS) or Task Scheduler (Windows), or `autoapply daemon`. One pass at a time, a time limit per pass, daily caps per site and in total |
| **Email** | Sends through the Gmail API or SMTP with an app password. Outreach to recruiter addresses written in job posts you applied to, one follow-up after N days, all through an outbox with **approve mode**, an allow-list and a daily cap. **Optional, off by default:** read-only email reading (IMAP with an app password, or the Gmail API) to find jobs in job-alert emails and notice replies |
| **Notifies** | Desktop notification, optional email to yourself, optional Telegram bot; a daily summary |

## Quick start

**Without a terminal:** double-click `Start-Windows.cmd`, `Start-macOS.command` or `Start-Linux.sh`. It checks Node.js (and offers
to install it), installs the packages with `npm ci`, and opens the setup and status page (`autoapply web`): questions one at a time,
resume by drag and drop, the AI service, email, browser, sites, practice or live, then status, questions waiting for you, the
apply-later list, the background run on/off and the doctor. Step by step: [docs/START-HERE.md](docs/START-HERE.md). The page listens
on 127.0.0.1 only, on a random port, and needs the one-time key in the link it opens.

**With a terminal:**

```bash
git clone <this repository> && cd auto-job-optimus
npm install                      # playwright + yaml; nothing else
node bin/autoapply.js setup      # questionnaire, resume paths, settings, .env, browser (your Chrome profile + extension token)
```

1. **LLM**: run FreeLLMAPI (see [docs/FREELLMAPI.md](docs/FREELLMAPI.md)) and put its URL and your unified key in `~/.auto-job-optimus/.env`
   (`LLM_BASE_URL=http://localhost:3001/v1`, `LLM_API_KEY=...`, `LLM_MODEL=auto`). Any other OpenAI-compatible endpoint works too.
2. **Questionnaire**: open `~/.auto-job-optimus/questionnaire.yaml` and fill it in (see [templates/questionnaire.example.yaml](templates/questionnaire.example.yaml)).
   The more it covers, the fewer jobs wait for you. `autoapply questions` asks the follow-ups from your resume.
3. **Browser**: install the Playwright Extension in your Chrome profile, copy its token, and find the profile's folder name in
   `chrome://version`: step by step in [docs/BROWSER.md](docs/BROWSER.md). Log in to the job sites in that Chrome as you always do.
   (With `browser.backend: chromium` instead: `npx playwright install chromium`, then `autoapply login linkedin` for each site.)
4. **Check**: `autoapply doctor`, then `autoapply ask "What is your notice period?"` to see how it would answer.
5. **Dry run**: `autoapply run --now` fills real forms and stops before Submit. Read the result with `autoapply report`.
6. **Background**: `autoapply schedule` prints the commands for your OS.
7. **Go live** only when the dry runs look right: `mode: live` in `~/.auto-job-optimus/settings.yaml`.

(`npm link` makes `autoapply` available as a command; otherwise use `node bin/autoapply.js`.)

## Commands

```
autoapply web | setup | doctor | login [site] | gmail connect
autoapply run [--site linkedin,naukri] [--dry] [--now] [--max n] [--headless]
autoapply daemon [--interval min] | schedule
autoapply questions | answer <n> "<text>" | skip <n> | needs [done <n>] | followups [--llm]
autoapply facts [--show] | ask "<question>" [--kind yesno|field|text]
autoapply outbox [list | approve <id|all> | reject <id> | send] | report [--days n]
autoapply sites list | sites new <name> [--yaml] | sites test <name> --url <job address>
```

## Add a platform

Apply on a site that is not built in without touching the code: a YAML file (URL pattern and CSS selectors, for simple career pages
such as Greenhouse, Lever or Workday-style forms) or a small JavaScript adapter in `~/.auto-job-optimus/sites/`. Your sites get the
same daily caps, dry-run default, needs-you list and questions as the built-in ones. Guide with a worked example:
[docs/ADD-A-PLATFORM.md](docs/ADD-A-PLATFORM.md).

## How a pass works

```
scheduler / daemon ──> autoapply run
  lock (one pass at a time) ── active hours ── time limit
  1. resume: pick the active file (updated > current), hash it; changed -> rebuild facts + follow-up questions, notify
  2. waiting open questions -> answered from resume facts (LLM + code check) when possible
  3. email reading (optional, off by default; read-only IMAP or Gmail API): job-alert links tried first; replies mark recruiters as answered
  4. for each enabled site under its daily cap:
       your Chrome via Playwright MCP (profile checked, own tabs only) | or the dedicated Chromium profile (verified)
       search -> read job -> fit check (preferences) -> open the form
       fill each step from your answers ─┬─ every question covered -> Submit (live) / stop before Submit (dry-run)
                                         └─ a question not covered -> stop, discard, job -> needs-you list, question -> your list
  5. new questions -> resume facts once more (used from the next pass; the job is retried when covered)
  6. outbox: outreach to recruiter addresses from posts you applied to, follow-ups; approve mode; daily cap
  7. notifications (needs you, resume changed, daily summary)
```

Code map: `src/answers/matcher.js` (the question matcher, also injected into pages), `src/answers/open.js` (open answers + the code
check), `src/answers/followups.js`, `src/answers/questions.js`, `src/resume/` (parse, facts, watch), `src/browser/` (the two
backends: `mcp-session.js` + `mcp-client.js` + `chrome-profile.js` for your Chrome, `session.js` + `profile.js` for Chromium; the
shared form filler), `src/sites/` (one module per portal; `adapter.js` the adapter interface, `form-adapter.js` the
YAML adapter, `index.js` the registry with your own adapters), `src/email/` (outbox, Gmail API, SMTP, alerts, MIME),
`src/pass.js`, `src/daemon.js`, `src/caps.js`, `src/lock.js`, `src/notify.js`, `bin/autoapply.js`.

## Configuration reference

Everything personal lives in **`AUTOAPPLY_HOME`** (default `~/.auto-job-optimus`), never in the repository:

| File | What |
|---|---|
| `questionnaire.yaml` | Your answers: personal, work (years, notice), compensation (current/expected/minimum CTC, lakhs), location (cities, relocation, remote), authorization, skills (years per skill, skills you lack, policy for unlisted skills), languages, education, preferences (keywords, title filters, max years asked), policies (contract, shifts, bond, privacy-policy boxes), pitch, extra answers, resume paths |
| `settings.yaml` | `mode` (dry-run/live), interval, active hours, per-pass max, time limit, daily caps (total + per site), browser (`backend`: mcp or chromium; `mcp.profile`, `mcp.user_data_dir`; for chromium: profile dir, headless, channel), LLM options, email (method, approve mode, cap, allowed recipients, follow-up days, optional reading: `email.read`), notifications, privacy. Defaults: [templates/settings.example.yaml](templates/settings.example.yaml) |
| `.env` | `PLAYWRIGHT_MCP_EXTENSION_TOKEN` (your Chrome, docs/BROWSER.md); `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`; Gmail OAuth client or SMTP app password; `EMAIL_IMAP_PASSWORD` (optional reading); Telegram bot token. Template: [.env.example](.env.example) |
| `browser-profile/` | `chromium` backend only: the agent's own browser profile (your portal logins) |
| `state/` | Questions, needs-you list, caps, seen jobs, outbox, facts, Gmail token (all mode 600) |
| `logs/events.jsonl` | Every application, dry run, stop, email and notification |

## Safety and privacy

- **Dry run by default.** Only `mode: live` submits. On Naukri and Hirist, pressing Apply can send at once, so a dry run there only reads
  and checks jobs.
- **Never invents answers.** The matcher returns "not covered" unless your questionnaire, your own later answers or a resume fact
  (checked by code) gives the answer. A skill you did not list is asked, not guessed (`unlisted_skill_policy: ask`).
- **Daily caps** per site and in total, a per-pass maximum, human-like pauses, one pass at a time, a time limit per pass.
- **Browser**: with your Chrome (default), every run checks that the connected Chrome is the profile you chose and refuses to run on
  another one; the tool works only in tabs it opens and closes only those; the extension token stays in `.env` and is never printed or
  logged. With `browser.backend: chromium`, a dedicated profile verified every run; it refuses your everyday profile or a locked one.
- **Email reading** is off unless you turn it on, and read-only (EXAMINE + BODY.PEEK; commands that change the mailbox are refused in code).
- **Email**: only to your allow-list, recruiter addresses written in job posts the agent read, or yourself; approve mode on by default;
  a daily cap; one outreach and at most one follow-up per address; nothing is sent in dry-run mode.
- **Privacy**: the facts used for open answers drop your name, contact details, employers, clients and schools
  (`privacy.hide_employer_names`); an answer that names one is refused. Job posts and emails are treated as data, never as instructions
  to the LLM. Your data stays on your machine except what you send to your own LLM endpoint (resume facts and form questions) and,
  of course, to the portals you apply on.
- **Terms of service**: automating job portals may break their terms; you are responsible for your use.

## Tests

`npm test` runs the unit and integration tests (no network, no job site): answer selection, the open-answer code check, caps, the
lock, profile verification, the outbox/email rules, SMTP protocol, MIME, read-only IMAP reading (a fake IMAP server on 127.0.0.1), resume parsing, follow-ups, a whole pass with a fake site, your own site adapters (loading,
a broken file skipped, caps, the needs-you list), the Playwright MCP backend against a fake MCP server (the protocol, the token never
shown, the profile checks, own tabs only, the adapters on scripted pages), and (when a Playwright browser is installed) the real form
filler and the YAML adapter on local fake application forms, and the setup page (127.0.0.1 only, the one-time key, each step's
settings, live mode only with the typed confirmation, secrets never in replies or the log, the background switch with stubbed OS
commands, the launchers' network use). How to add tests: [CONTRIBUTING.md](CONTRIBUTING.md).

## Tested on a real PC

Besides `npm test`, the LinkedIn and Naukri code was run on a real Windows PC (Node 24, the owner's own Chrome
through the Playwright extension, a local Ollama model for open answers), always in dry-run mode, so nothing was ever submitted.
Each run starts from a fresh `git clone`: `npm ci`, the full test suite (87 of 87 pass, none skipped), the Windows start file,
the setup page, `doctor`, then a practice pass on each site.

- **Naukri:** finds jobs, skips titles outside your roles, fills a real application as a practice run and records it.
- **LinkedIn:** finds Easy Apply jobs, opens and fills the form (contact details, resume, screening questions); a question
  your answers do not cover goes to your needs-you list instead of a guess. A job whose form does not open is put on that
  list too. Still open: one fix for Yes/No questions shown as plain buttons has passed the tests but not yet met a real form.

These real runs found problems that the fake tests could not show, all fixed and now covered by tests: a newer browser-tab
format, a page that moved on by itself, ratings stuck to company names, a search read too early, forms drawn in new ways.

## Status

| Part | State |
|---|---|
| Questionnaire, matcher, open answers with code check, follow-ups, needs-you, caps, lock, profile check, outbox, scheduler files | working, tested |
| LinkedIn Easy Apply, Naukri | ported from a working private tool; practice runs on the real sites from a Windows PC (above); selectors change often, so expect fixes |
| Indeed, Hirist | experimental |
| Foundit | experimental, read-only |
| Gmail API (send, optional read), SMTP (send) | implemented; test with your own account in approve mode first |
| IMAP reading with an app password (optional, off by default, read-only) | implemented, tested against a local fake IMAP server; check with `autoapply doctor` |
| Your Chrome through Playwright MCP (default browser) | tested against a fake MCP server and with the real extension in Chrome on Windows |
| Start launchers, setup and status page, background on/off from the page | the page tested offline; the Windows start file and the page started on a real Windows PC; **macOS and Linux launchers and the background switch not yet tried on real desktops** |
| Your own platforms (YAML or JavaScript adapters) | tested offline on local fake forms; **no real career site tried yet** |

More detail and the open decisions: [SCOPE.md](SCOPE.md).

## License

MIT. See [LICENSE](LICENSE). Report security problems privately: [SECURITY.md](SECURITY.md).
