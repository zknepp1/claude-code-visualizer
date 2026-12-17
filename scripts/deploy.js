// Copies the extension into ~/.vscode/extensions so the installed copy matches this folder, and installs the one
// package it needs there (the Claude SDK, for the personality's voice). The packages go into the installed copy
// only, so this folder stays small.
// Run with `npm run deploy`, then reload: reopen the panel for media/* changes, or
// "Developer: Reload Window" for extension.js / src/* changes.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const dest = path.join(os.homedir(), '.vscode', 'extensions', `${pkg.publisher}.${pkg.name}-${pkg.version}`);
const items = ['package.json', 'package-lock.json', 'extension.js', 'README.md', 'src', 'media'];

fs.rmSync(dest, { recursive: true, force: true });   // drop files deleted from the project
fs.mkdirSync(dest, { recursive: true });
for (const item of items) fs.cpSync(path.join(root, item), path.join(dest, item), { recursive: true });

// the voice's packages. Without npm (or offline) everything else still works; the panel says the voice needs them.
try {
  execSync('npm ci --omit=dev --no-audit --no-fund', { cwd: dest, stdio: ['ignore', 'ignore', 'pipe'] });
  console.log('Installed the Claude SDK into the deployed copy.');
} catch (e) {
  console.warn("Could not install the Claude SDK (is npm installed, and are you online?). The visualizer will run, but its voice won't speak.");
  console.warn(String((e.stderr || e.message || '')).trim().split('\n').slice(-3).join('\n'));
}

// VS Code keeps a copy of every installed extension's package.json and starts from that copy, so new settings and
// commands would be missing (and saving a setting refused) until a second reload. Drop the copy: it is rebuilt.
try {
  const data = process.platform === 'win32' ? path.join(process.env.APPDATA || '', 'Code')
    : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support', 'Code') : path.join(os.homedir(), '.config', 'Code');
  const profiles = path.join(data, 'CachedProfilesData');
  for (const p of fs.readdirSync(profiles)) fs.rmSync(path.join(profiles, p, 'extensions.user.cache'), { force: true });
} catch { /* no VS Code data folder here: nothing to drop */ }

console.log(`Deployed ${pkg.name} ${pkg.version} -> ${dest}`);
console.log('Now run "Developer: Reload Window" in VS Code. (Reopening the panel is enough when only media/* changed.)');
