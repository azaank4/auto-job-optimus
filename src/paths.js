'use strict';
// Where everything lives. One folder per user (AUTOAPPLY_HOME, default ~/.auto-job-optimus) holds the questionnaire, the settings,
// the browser profile, the logs and every state file. Nothing personal is ever written inside the repository.
const os = require('os'), path = require('path');

const expand = p => {
  if (!p) return p;
  let s = String(p).trim();
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = path.join(os.homedir(), s.slice(1));
  s = s.replace(/\$\{?HOME\}?|%USERPROFILE%/g, os.homedir());
  return path.resolve(s);
};

const home = () => expand(process.env.AUTOAPPLY_HOME || path.join(os.homedir(), '.auto-job-optimus'));
const file = (...parts) => path.join(home(), ...parts);
const REPO = path.join(__dirname, '..');

module.exports = {
  expand, home, file, REPO,
  questionnaire: () => file('questionnaire.yaml'),
  settings: () => file('settings.yaml'),
  env: () => file('.env'),
  state: (...p) => file('state', ...p),
  logs: (...p) => file('logs', ...p),
};
