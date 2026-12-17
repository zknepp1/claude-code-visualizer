// src/plain.js: what each tool call is drawn as, and each shell command's goal in plain English.
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/plain');

const bash = cmd => P.shellGoal(cmd, '', false);
const ps = cmd => P.shellGoal(cmd, '', true);

describe("Claude's own description wins", () => {
  test('it is used as-is, tidied', () => {
    assert.equal(P.shellGoal('npm ci --prefer-offline', 'install dependencies.', false), 'Install dependencies');
    assert.equal(P.shellGoal('x', '  Check   npm install progress  ', false), 'Check npm install progress');
  });
  test('it is cut to one line of at most 160 characters', () => {
    const g = P.shellGoal('x', 'word '.repeat(80), false);
    assert.ok(g.length <= 160, g.length);
    assert.ok(g.endsWith('…'));
  });
});

describe('commands without a description are translated', () => {
  const cases = [
    // the README's own examples
    ['cd x; cat README.md; ls', 'Read README.md, then list the files in x'],
    ['npm ci --prefer-offline', "Install the project's packages"],
    ['foo --bar', 'Use the “foo” program'],
    // everyday commands
    ['git status', 'Check which files have changed'],
    ['git -C repo log --oneline -5', "Look through the project's history"],
    ['git diff --stat src/app.js', 'Look at what changed in app.js'],
    ['git checkout -- src/app.js', 'Undo the changes to app.js'],
    ['git commit -m "fix: the thing"', 'Save a snapshot of the changes'],
    ['gh pr create --fill', 'Open a pull request on GitHub'],
    ['npx jest --runInBand src/', 'Run the tests'],
    ['npx tsc --noEmit', 'Check the TypeScript code for errors'],
    ['npx eslint src/app.ts', 'Check app.ts for problems'],
    ['npm run dev', 'Start the app'],
    ['pnpm lint', 'Check the code for problems'],
    ['yarn', "Install the project's packages"],
    ['npm install && npm run build && npm test', "Install the project's packages, then build the project (and 1 more step)"],
    ['X=1 npm test', 'Run the tests'],
    ['uv run pytest -x', 'Run the tests'],
    ['python -m pytest tests/ -q', 'Run the tests'],
    ['python3 -m venv .venv', 'Create a Python environment'],
    ['python script.py --flag', 'Run the script.py script'],
    ["python - <<'EOF'\nprint(1)\nEOF", 'Run a bit of Python code'],
    ['pip install -r requirements.txt', "Install the project's Python packages"],
    ['pip install numpy pandas==2.1', 'Install numpy and pandas'],
    ['node -e "console.log(1)"', 'Run a bit of JavaScript'],
    ['node --version', 'Check which version of Node.js is installed'],
    ['cat file.txt | python process.py', 'Run the process.py script'],
    ['cat a.md; cat b.md; cat c.md', 'Read 3 files'],
    ['ls -la', 'List the files here'],
    ['ls *.md | head', 'List the .md files'],
    ['grep -rn "TODO|FIXME" src', 'Search src for “TODO” or “FIXME”'],
    ['find . -name "*.py" -mtime -1', 'Find recently changed .py files in this folder'],
    ["sed -i 's/a/b/' file.txt", 'Edit file.txt'],
    ["sed -n '10,20p' app.js", 'Read part of app.js'],
    ['tail -f server.log', 'Keep watching server.log'],
    ['mkdir -p src/components', 'Create the components folder'],
    ['cp a.txt backup/', 'Copy a.txt to the backup folder'],
    ['for f in *.txt; do wc -l "$f"; done', 'Count the lines in each file'],
    ["cat <<'EOF' > notes.md\nhello\nEOF", 'Write notes.md'],
    ['echo hello', 'Print a note'],
    ['cd "My Folder" && npm run build', 'Build the project'],
    ['./scripts/deploy.sh', 'Run the deploy.sh script'],
    ['bash -c "npm test"', 'Run the tests'],
    ['curl -s https://api.github.com/repos/x/y', 'Contact api.github.com'],
    ["curl -X POST localhost:3000/api -d '{}'", 'Send a test request to the app running on this computer'],
    ['docker compose up -d', "Start the app's containers"],
    ['', 'Run a command'],
    ['# just a comment', 'Run a command'],
  ];
  for (const [cmd, want] of cases) test(JSON.stringify(cmd), () => assert.equal(bash(cmd), want));

  const psCases = [
    ['Get-ChildItem -Path src -Recurse -Filter *.ts', 'List all the .ts files in src'],
    ['Remove-Item -Recurse -Force build', 'Delete build'],
    ['Start-Sleep 5; Get-Content .\\log.txt -Tail 50', 'Read the end of log.txt'],
    ['Invoke-WebRequest -Uri https://example.com/f.zip -OutFile f.zip', 'Download a file from example.com'],
    ['New-Item -ItemType Directory -Path build', 'Create the build folder'],
    ['Test-Path C:\\foo\\bar.txt', 'Check whether bar.txt exists'],
    ['powershell -Command "Get-Process | Sort-Object CPU"', 'Check which programs are running'],
    ['$files = Get-ChildItem *.txt', 'List the .txt files'],
  ];
  for (const [cmd, want] of psCases) test('PowerShell: ' + JSON.stringify(cmd), () => assert.equal(ps(cmd), want));
});

describe('flags that take a value are not mistaken for search terms or paths', () => {
  test('rg -t py TODO src', () => assert.equal(bash('rg -t py TODO src'), 'Search src for “TODO”'));
  test('rg --glob "*.ts" useState', () => assert.equal(bash('rg --glob "*.ts" useState'), 'Search the files for “useState”'));
  test("grep's --color takes no value", () => assert.equal(bash('grep --color -n TODO app.js'), 'Search app.js for “TODO”'));
});

describe('PowerShell variable assignments', () => {
  // `$x = <value>` with no command in it has no goal of its own; it must not read as running a program called <value>
  test('$i = 0', () => assert.equal(ps('$i = 0'), 'Run a command'));
  test('$name = "report"; Get-Content data.csv', () => assert.equal(ps('$name = "report"; Get-Content data.csv'), 'Read data.csv'));
  test('$tool = "git" (a string that happens to name a program)', () => assert.equal(ps('$tool = "git"'), 'Run a command'));
  test('a command or script on the right still counts', () => {
    assert.equal(ps('$out = .\\build.ps1'), 'Run the build.ps1 script');
    assert.equal(ps('$status = git status'), 'Check which files have changed');
  });
});

describe('secrets inside commands never reach the panel', () => {
  const secret = 'sk-live-4f9a2c71';
  const cmds = [
    [`export TOKEN=${secret} && curl -H "Authorization: Bearer ${secret}" https://api.example.com/v1`, false],
    [`API_KEY=${secret} node app.js`, false],
    [`echo "${secret}" > .env`, false],
    [`mysql -u root -p${secret} mydb`, false],
    [`git clone https://user:${secret}@github.com/x/y.git`, false],
    [`$env:API_KEY = "${secret}"`, true],
    [`$token = "${secret}"`, true],
  ];
  for (const [cmd, isPs] of cmds) test(cmd.replace(secret, '<secret>'), () => {
    const g = P.shellGoal(cmd, '', isPs);
    assert.ok(!g.toLowerCase().includes(secret), 'goal leaks the secret: ' + g);
  });
});

describe('every goal is one short line', () => {
  const nasty = ['a'.repeat(500), 'echo "unterminated', "cat 'x", 'ls $(find . -name "*.js" | head -1)', '{ cd x; } && ( ls )',
    'cmd /c "dir /s"', 'powershell -EncodedCommand ZQBjAGgAbwA=', 'git', 'npm', '\\', '|', '&&', ';;;', '$(', '`', '\u0000'];
  for (const cmd of nasty) test(JSON.stringify(cmd.slice(0, 40)), () => {
    for (const g of [bash(cmd), ps(cmd)]) {
      assert.ok(g && g.length <= 160, 'length ' + g.length);
      assert.doesNotMatch(g, /[\n\u0000]/);
    }
  });
});

describe('describe(): what a tool call is drawn as', () => {
  const cases = [
    ['Bash', { command: 'ls', description: 'List files' }, { kind: 'terminal', title: 'List files' }],
    ['PowerShell', { command: 'Get-ChildItem' }, { kind: 'terminal', title: 'List the files here' }],
    ['Monitor', { command: 'tail -f build.log' }, { kind: 'terminal', title: 'Keep watching build.log' }],
    ['Monitor', { command: 'npm run build', description: 'Watch the build' }, { kind: 'terminal', title: 'Watch the build' }],
    ['BashOutput', {}, { kind: 'terminal', title: 'Check on a task running in the background' }],
    ['Read', { file_path: 'C:\\x\\data.csv' }, { kind: 'sheet', title: 'data.csv' }],
    ['Read', { file_path: '/x/photo.PNG' }, { kind: 'image', title: 'photo.PNG' }],
    ['Read', { file_path: 'src/app.ts' }, { kind: 'code', title: 'app.ts' }],
    ['Read', { file_path: 'Dockerfile' }, { kind: 'code', title: 'Dockerfile' }],
    ['Read', { file_path: 'notes.md' }, { kind: 'doc', title: 'notes.md' }],
    ['Read', {}, { kind: 'doc', title: 'a file' }],
    ['WebFetch', { url: 'https://www.example.com/a?b=1' }, { kind: 'web', title: 'example.com' }],
    ['WebFetch', { url: 'not a url' }, { kind: 'web', title: 'web page' }],
    ['Grep', { pattern: 'TODO|FIXME', glob: '*.js' }, { kind: '', title: '“TODO” or “FIXME” in .js files' }],
    ['Grep', { pattern: 'function\\s+\\w+', type: 'py' }, { kind: '', title: '“function” in .py files' }],
    ['Glob', { pattern: 'src/**/*.ts' }, { kind: '', title: '.ts files in src' }],
    ['Glob', { pattern: '**/package.json' }, { kind: '', title: 'files named package.json' }],
    ['mcp__claude_ai_Google_Docs__read_doc', {}, { kind: 'doc', title: 'Google Doc' }],
    ['mcp__claude_ai_Google_Sheets__get_values', {}, { kind: 'sheet', title: 'Google Sheet' }],
    ['mcp__claude-in-chrome__get_page_text', {}, { kind: 'web', title: 'web page' }],
    ['Edit', { file_path: 'a.js' }, { kind: '', title: '' }],
    ['SomethingNew', undefined, { kind: '', title: '' }],
  ];
  for (const [name, input, want] of cases) test(name + ' ' + JSON.stringify(input || null), () => assert.deepEqual(P.describe(name, input), want));
});

describe('search patterns read as words', () => {
  test('alternatives', () => assert.equal(P.humanPattern('a|b|c|d'), '“a” or “b” or “c” and more'));
  test('an escaped pipe is not an alternative', () => assert.equal(P.humanPattern('foo\\|bar'), '“foo|bar”'));
  test('nothing left', () => assert.equal(P.humanPattern('.*'), 'a pattern'));
});
