# Start here

This guide is for everyone, also if you have never used a terminal. You click a file, answer simple questions on a page in your
browser, and the tool does the rest. About 15 minutes.

**What the tool does:** it fills in job applications for you on sites such as LinkedIn, using only your own answers and your
resume. It starts in **practice mode**: it fills the forms but never presses Submit, until you switch that on yourself.

## 1. Download the tool

1. On the tool's GitHub page, click the green **Code** button, then **Download ZIP**.
2. Open your Downloads folder and unzip the file:
   - **Windows**: right-click the zip file, click **Extract All...**, then **Extract**.
   - **macOS**: double-click the zip file.
   - **Linux**: right-click the zip file, click **Extract Here**.
3. Move the unzipped folder somewhere you will keep it, for example your Documents folder. (If you move it later, turn the
   background run off first and on again afterwards.)

## 2. Start it

### Windows

1. Open the unzipped folder.
2. Double-click **Start-Windows.cmd**.
3. If a blue window says "Windows protected your PC": click **More info**, then **Run anyway**. (Windows says this about every file
   downloaded from the internet that is not from a big company.)
4. If the tool says Node.js is missing, type **Y** and press Enter. Node.js is the free program that runs the tool. Windows asks for
   your permission once, because Node.js is installed for all users of the computer: click **Yes**. When it is done, close the
   window and double-click **Start-Windows.cmd** again.
   - If that does not work, your browser opens the Node.js download page: download the **Windows Installer (.msi)** of the
     **LTS** version, open it, click **Next** until it is finished, then double-click **Start-Windows.cmd** again.
5. The first time, it installs the tool's own parts (a few minutes). Then your browser opens the setup page.

### macOS

1. Open the unzipped folder.
2. Double-click **Start-macOS.command**.
3. If macOS says it "cannot be opened because it is from an unidentified developer": click **Done** (or **OK**), then
   **right-click** (or Control-click) **Start-macOS.command**, click **Open**, and click **Open** again. You only do this once.
4. If the tool says Node.js is missing, your browser opens the Node.js download page: download the **macOS Installer (.pkg)** of
   the **LTS** version, open it, click **Continue** until it is finished (macOS asks for your password once, because it installs a
   program), then double-click **Start-macOS.command** again. (If you use Homebrew, the tool offers to install Node.js with it.)
5. The first time, it installs the tool's own parts (a few minutes). Then your browser opens the setup page.

### Linux

1. Open the unzipped folder.
2. Double-click **Start-Linux.sh**. If you are asked what to do, click **Run in Terminal** (or **Run**).
   - If it opens in a text editor instead: close it, right-click **Start-Linux.sh**, click **Run as a Program**.
   - Or right-click **Start-Linux.desktop**, click **Allow Launching**, then double-click it.
3. If the tool says Node.js is missing, your browser opens the Node.js download page: choose **Linux** and follow the steps shown
   there (they need no admin rights), or install **Node.js 20 or newer** from your software centre. Then start **Start-Linux.sh**
   again.
4. The first time, it installs the tool's own parts (a few minutes). Then your browser opens the setup page.

**Keep the small window open** while you use the setup page; it is the tool. Closing it closes the page. To open the page again
later, start the same file again.

## 3. Answer the questions on the setup page

The page asks one thing at a time. Click **Save and next** after each answer; **Skip** when you do not know yet. Nothing is sent
anywhere while you do this.

1. **About you**: name, contact, experience, salary, cities. Leave a question empty and the tool asks you whenever a job needs it;
   it never guesses.
2. **Your resume**: drag your resume file (PDF or Word) onto the page, or click **Choose file**.
3. **AI service**: the address and key of FreeLLMAPI, a free AI service. The page links to the guide ([FREELLMAPI.md](FREELLMAPI.md)).
4. **Email**: choose **No email** to start.
5. **Browser**: the page shows five numbered steps: install the Playwright Extension in your Chrome, copy its token, and find your
   Chrome profile's folder name in `chrome://version` ([BROWSER.md](BROWSER.md) has the same steps with more detail).
6. **Job sites**: tick the sites to use and how many applications each may make per day.
7. **Practice or live**: keep **Practice (dry run)**. It is already chosen for you.

Your key, token and passwords are saved only on your computer, in a private settings file. The page never shows them again.

## 4. Check it

1. Click the **Status** tab at the top of the page.
2. Click **Run the check (doctor)**. Every line should say **OK**. A line that says **Needs attention** tells you what to click to fix it.

## 5. Let it run

1. Keep Chrome open, in the profile you chose, and stay logged in to the job sites.
2. On the **Status** page, click **Turn on** under **Background run**. The tool now works by itself every half hour while you are
   logged in to your computer, also after the setup window is closed. (It uses the scheduler of Windows, macOS or Linux, for your
   user only, and does not ask for admin rights. If your system refuses, the page shows why.)
3. Come back to the **Status** page now and then (start the Start file again to open it):
   - **Questions waiting for you**: questions a job asked that your answers did not cover. Type your answer and click **Save answer**;
     the tool uses it for every later job.
   - **Apply later**: jobs it stopped on. Click **Open the job** to apply yourself, then **Done**.

## 6. Going live

Only when several practice runs look right: open **Set up**, go to **Practice or live**, choose **Live**, and type the sentence the
page shows. Live mode submits real applications in your name, within the daily limits you set.

## When something goes wrong

- The page tells you what happened and what to click next. A link **Open the log** shows the details: send that file when you
  ask someone for help (your passwords and keys are hidden in it).
- **"This page only opens with the link shown in the Start window"**: the page was opened with an old link. Start the Start file again.
- **"The setup page stopped answering"**: the small window was closed. Start the Start file again.
- **The background run cannot be turned on**: the page shows the reason. On Linux, it needs a desktop with systemd (most have it).
  You can also keep the setup window open and run passes by hand from a terminal: `node bin/autoapply.js run --now`.

## Running in the background

| System | What **Turn on** does | Turn it off |
|---|---|---|
| Windows | adds a task "auto-job-optimus" to Task Scheduler, for your user | the **Turn off** button, or delete the task in Task Scheduler |
| macOS | adds a launch agent in your Library/LaunchAgents folder | the **Turn off** button |
| Linux | adds a systemd user timer "auto-apply.timer" | the **Turn off** button, or `systemctl --user disable --now auto-apply.timer` |

The computer must be awake and you must be logged in. Chrome must be open for the tool to apply.
