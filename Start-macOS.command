#!/bin/bash
# auto-job-optimus: double-click this file to install what is needed and open the setup page (docs/START-HERE.md).
# Network use: only "brew install node" (when Homebrew is there and you agree) and "npm ci" (the project's packages).
cd "$(dirname "$0")" || exit 1
echo
echo " auto-job-optimus"
echo " ================"
echo

finish() { echo; read -r -p " Press Enter to close this window. " _; exit "$1"; }

node_ok() { command -v node >/dev/null 2>&1 && node -e "process.exit(+process.versions.node.split('.')[0] >= 20 ? 0 : 1)"; }

if ! node_ok; then
  if command -v node >/dev/null 2>&1; then echo " Your Node.js is too old. This tool needs version 20 or newer."
  else echo " Node.js is not installed. This tool needs it: it is the free program that runs the tool."; fi
  echo
  if command -v brew >/dev/null 2>&1; then
    read -r -p " Install Node.js now with Homebrew? (y/n) " a
    if [ "$a" = "y" ] || [ "$a" = "Y" ]; then
      brew install node && node_ok && { echo; echo " Node.js is installed."; echo; }
    fi
  fi
  if ! node_ok; then
    echo " Please install Node.js yourself, it takes two minutes:"
    echo "   1. Your browser now opens https://nodejs.org/en/download"
    echo "   2. Download the \"macOS Installer\" (.pkg) for the LTS version and open it."
    echo "   3. Click Continue until it is finished. macOS asks for your password: installing a program needs it once."
    echo "   4. Double-click Start-macOS.command again."
    open "https://nodejs.org/en/download"
    finish 1
  fi
fi

if ! node bin/deps-ok.js; then
  echo " Installing the tool's packages. The first time this takes a few minutes..."
  if ! npm ci --no-audit --no-fund; then
    echo
    echo " The packages could not be installed. Check that this Mac is online, then double-click"
    echo " Start-macOS.command again. If it keeps failing, copy the messages above when you ask for help."
    finish 1
  fi
fi

echo
node bin/autoapply.js web || { echo; echo " The setup page could not start. The message above says why. See docs/START-HERE.md."; finish 1; }
