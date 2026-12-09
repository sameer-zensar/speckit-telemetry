'use strict';
// Switches Claude Code and GitHub Copilot telemetry export off again (current user only),
// undoing what `node server.js` turned on. Does not start the receiver.
//
//   node unconfigure.js                 both tools
//   node unconfigure.js --claude-only   Claude Code only
//   node unconfigure.js --copilot-only  Copilot (VS Code) only
//
// Only values that still match what was set are removed; values you had before are restored.
// If the server ran on a non-default port, run this with the same PORT so the endpoint
// setting is recognised and removed.
const { configure } = require('./lib/configure');

const argv = process.argv.slice(2);
const claudeOnly = argv.includes('--claude-only');
const copilotOnly = argv.includes('--copilot-only');
const port = Number(process.env.PORT) || 4318;

console.log('Switching Spec Kit telemetry off:');
const changed = configure({
  claude: copilotOnly ? 'skip' : 'off',
  copilot: claudeOnly ? 'skip' : 'off',
  port,
});
if (changed.claude) console.log('Restart Claude Code (or VS Code, if you use the extension) to stop it sending.');
if (changed.copilot) console.log('Quit VS Code completely (Cmd+Q / File > Exit) and reopen it to stop Copilot sending.');
if (!changed.claude && !changed.copilot) console.log('Nothing to change.');
