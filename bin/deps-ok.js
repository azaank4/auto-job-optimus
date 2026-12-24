#!/usr/bin/env node
'use strict';
// Used by the Start launchers: exits 0 when the dependencies are installed and match package-lock.json, 1 when `npm ci` is needed.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), mark = path.join(root, 'node_modules', '.package-lock.json');
try {
  const ok = ['yaml', 'playwright'].every(m => fs.existsSync(path.join(root, 'node_modules', m, 'package.json')))
    && fs.statSync(mark).mtimeMs >= fs.statSync(path.join(root, 'package-lock.json')).mtimeMs;
  process.exit(ok ? 0 : 1);
} catch { process.exit(1); }
