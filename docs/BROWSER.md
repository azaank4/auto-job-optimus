# The browser: use your own Chrome

auto-job-optimus fills job applications in **your own Chrome**, in the profile where you are already logged in to LinkedIn, Naukri
and the other sites. You do not log in again anywhere. It connects through the free **Playwright Extension** from Microsoft and the
Playwright MCP server (it starts that server by itself; it needs Node.js, which you installed for this tool anyway).

This is the default (`browser.backend: mcp` in `settings.yaml`). The older way, a separate browser profile of the tool, is still
there: see [The other way: a separate browser](#the-other-way-a-separate-browser) at the end.

## What you need

- Google Chrome on Windows, macOS or Linux.
- About 5 minutes.

## Step 1: choose the Chrome profile

If you use more than one Chrome profile (for example "Work" and "Personal"), choose the one where you are logged in to the job sites.
Do steps 2 to 4 **in that profile's Chrome window**.

## Step 2: install the Playwright Extension

1. Open this page in that Chrome window:
   <https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm>
2. Click **Add to Chrome**, then **Add extension**.
3. Optional: click the puzzle-piece icon at the top right of Chrome and pin the Playwright Extension, so its icon stays visible.

## Step 3: copy the token

1. Click the **Playwright Extension** icon at the top right of Chrome (in the puzzle-piece menu if you did not pin it).
2. It shows a value named `PLAYWRIGHT_MCP_EXTENSION_TOKEN`. Copy that value.
3. Keep it to yourself: it lets a program on your computer use this Chrome profile. It belongs to this one profile.

## Step 4: find the profile's folder name

1. In the same Chrome window, type `chrome://version` in the address bar and press Enter.
2. Find the line **Profile Path**. It ends with the profile's folder name, for example:
   - `...\Google\Chrome\User Data\Default` (Windows), folder name **Default**
   - `.../Google/Chrome/Profile 2` (macOS), folder name **Profile 2**
   - `.../google-chrome/Profile 1` (Linux), folder name **Profile 1**
3. Write down the folder name (the last part), and keep this page open for step 5.

## Step 5: tell auto-job-optimus

On the setup page (the Start file, [START-HERE.md](START-HERE.md)), open **Browser**, choose **My own Chrome**, and fill in the
token, the profile folder name and (optional) the user data folder. Or, in a terminal, run `autoapply setup` (or
`node bin/autoapply.js setup`) and answer the browser questions:

1. **Browser: mcp or chromium**: press Enter (mcp).
2. **Chrome profile folder name**: the folder name from step 4, for example `Profile 2`.
3. **Chrome user data folder**: optional. Copy the **Profile Path** from step 4 and remove its last part (for example
   `...\AppData\Local\Google\Chrome\User Data` on Windows: the whole line up to, but not including, the folder name). When you give it, the tool also checks that this profile exists and has
   the extension. Press Enter to skip.
4. **Token**: paste the token from step 3 and press Enter. Nothing is shown while you paste; that is on purpose.

The token is saved only in the `.env` file in your settings folder (`~/.auto-job-optimus/.env`), which only your user can read. The
tool never prints it, never writes it to a log, and passes it only to the Playwright MCP server it starts on your computer.
If you prefer to edit the files yourself: put `PLAYWRIGHT_MCP_EXTENSION_TOKEN=<your token>` in `.env`, and in `settings.yaml`:

```yaml
browser:
  backend: mcp
  mcp:
    profile: "Profile 2"
    user_data_dir: ""
```

## Step 6: check it

1. Keep Chrome open with that profile.
2. Run `autoapply doctor`. The browser lines should start with `OK`.
3. Run `autoapply run --now` (a dry run: it fills forms and never presses Submit).
   - The first time, a tab opens on `127.0.0.1` for a moment: the tool **pairs** itself with this Chrome profile (see below).
   - Then the tool's tabs open in a tab group named **auto-job-optimus**, and close again at the end.

## What the tool can and cannot see

| It can | It cannot |
|---|---|
| Open new tabs of its own (the **auto-job-optimus** tab group) and read and fill the pages in them, as you, with your logins | See or touch your other tabs: the extension gives it only the tabs it opened (and pop-ups those tabs open) |
| Upload your resume file into an application form (a copy is put in the tool's own folder first) | Read your saved passwords, your browsing history or files on your computer through the browser |
| Close the tabs it opened | Close your tabs: before closing a tab it checks that the tab still shows its own page; if you used that tab meanwhile, it leaves it open |

Only fixed scripts from this project run in the pages. No AI model writes browser code.

## Why it checks the profile every time

Every run, before it opens any job site, the tool checks that it is connected to the profile you chose, and **refuses to run** if not:

1. The profile folder name is set (and, if you gave the user data folder, the profile exists there and has the extension).
2. It opens a small page of its own on your computer (`http://127.0.0.1:47913`) in its own tab and reads a random marker it saved
   there on the first run. Chrome keeps such markers separately for each profile, so another profile does not have it.

If you see "refusing to run": check that the token in `.env` comes from the extension in the right profile (step 3), and that
`browser.mcp.profile` is that profile's folder name (step 4). If port 47913 is used by another program, set another number in
`browser.mcp.check_port` (the tool then pairs once more).

## When it runs in the background

- Chrome must be open, with that profile, while a pass runs. If Chrome is closed, the pass stops with an error and tries again next time.
- The computer must be awake and you must be logged in to it.
- With the token, Chrome does not ask you to approve each connection.

## Settings

| Setting (`settings.yaml`, under `browser:`) | Default | What |
|---|---|---|
| `backend` | `mcp` | `mcp` = your Chrome (this page); `chromium` = a separate browser of the tool |
| `mcp.profile` | `Default` | the profile's folder name from `chrome://version` |
| `mcp.user_data_dir` | empty | optional: the Profile Path without its last part, for the extra folder check |
| `mcp.check_port` | `47913` | the port of the tool's profile-check page on your computer |
| `mcp.timeout_seconds` | `90` | the longest wait for one browser step |
| `mcp.command`, `mcp.args` | empty | how to start the Playwright MCP server; empty = `npx -y @playwright/mcp@latest` |

The tool adds `--extension --profile-dir-name <your profile> --session-name auto-job-optimus` when it starts the server.

## The other way: a separate browser

Set `browser.backend: chromium` in `settings.yaml`. The tool then uses its own browser profile (`browser.profile_dir`), separate
from your Chrome. Install the browser once with `npx playwright install chromium`, then log in to each site in it once:
`autoapply login linkedin` (a window opens; log in; close it).

## Not tried yet

The Playwright MCP backend is tested against a fake MCP server that answers in the real server's format. It has **not yet been tried
with the real Playwright Extension and a real Chrome**. Please report what happens on your machine.
