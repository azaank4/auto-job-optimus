#!/bin/bash
# auto-job-optimus: double-click this file (choose "Run in Terminal" if asked) to install what is needed and open the setup page
# (docs/START-HERE.md). Network use: only "npm ci" (the project's packages). Node.js itself is installed from the link it shows.
cd "$(dirname "$0")" || exit 1

# started without a terminal window (a plain double-click): open one and run there, so you can read the messages
if [ ! -t 0 ] && [ -z "$AUTOAPPLY_IN_TERMINAL" ]; then
  export AUTOAPPLY_IN_TERMINAL=1
  for t in x-terminal-emulator gnome-terminal konsole xfce4-terminal mate-terminal xterm; do
    if command -v "$t" >/dev/null 2>&1; then
      case "$t" in
        gnome-terminal) exec "$t" -- "$0" ;;
        *) exec "$t" -e "$0" ;;
      esac
    fi
  done
fi

echo
echo " auto-job-optimus"
echo " ================"
echo

finish() { echo; read -r -p " Press Enter to close this window. " _; exit "$1"; }

if ! { command -v node >/dev/null 2>&1 && node -e "process.exit(+process.versions.node.split('.')[0] >= 20 ? 0 : 1)"; }; then
  if command -v node >/dev/null 2>&1; then echo " Your Node.js is too old. This tool needs version 20 or newer."
  else echo " Node.js is not installed. This tool needs it: it is the free program that runs the tool."; fi
  echo
  echo " Please install Node.js 20 or newer (the LTS version):"
  echo "   1. Your browser now opens https://nodejs.org/en/download"
  echo "   2. Choose Linux and follow the commands shown there (they need no admin rights),"
  echo "      or install \"nodejs\" version 20 or newer from your system's software centre."
  echo "   3. Double-click Start-Linux.sh again."
  xdg-open "https://nodejs.org/en/download" >/dev/null 2>&1 &
  finish 1
fi

if ! node bin/deps-ok.js; then
  echo " Installing the tool's packages. The first time this takes a few minutes..."
  if ! npm ci --no-audit --no-fund; then
    echo
    echo " The packages could not be installed. Check that this computer is online, then start"
    echo " Start-Linux.sh again. If it keeps failing, copy the messages above when you ask for help."
    finish 1
  fi
fi

echo
node bin/autoapply.js web || { echo; echo " The setup page could not start. The message above says why. See docs/START-HERE.md."; finish 1; }
