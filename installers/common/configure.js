'use strict';
// Turns Spec Kit telemetry export on or off for Claude Code and GitHub Copilot (VS Code).
//   node configure.js --claude on|off|skip --copilot on|off|skip [--port 4318]
// The logic lives in lib/configure.js (also used by server.js). This file is kept so the
// installers and existing instructions keep working. It finds lib/ next to it (installed
// app) or two folders up (source tree).
const fs = require('fs');
const path = require('path');
const lib = [path.join(__dirname, 'lib', 'configure.js'), path.join(__dirname, '..', '..', 'lib', 'configure.js')]
  .find((p) => fs.existsSync(p));
if (!lib) { console.error('  lib/configure.js not found'); process.exit(0); }
require(lib).cli();
