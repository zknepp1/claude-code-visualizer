// Shared by the tests: a throwaway home folder, builders for Claude Code transcript records,
// a small demo session on disk, and a stand-in for the `vscode` module.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Point the home folder at a new temp folder, so src/transcript.js reads fixtures instead of the real
// ~/.claude/projects. Call it before src/transcript.js is first required (it reads the home folder on load).
function fakeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-viz-home-'));
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  const projects = path.join(home, '.claude', 'projects');
  fs.mkdirSync(projects, { recursive: true });
  process.on('exit', () => { try { fs.rmSync(home, { recursive: true, force: true }); } catch {} });
  return { home, projects };
}

async function waitFor(cond, { timeout = 5000, every = 40, what = 'the condition' } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error('timed out after ' + timeout + 'ms waiting for ' + what);
    await sleep(every);
  }
}

// ---------- transcript records, shaped like the ones Claude Code writes ----------
const T0 = Date.parse('2026-11-01T10:00:00.000Z');
const iso = s => new Date(T0 + Math.round(s * 1000)).toISOString();   // s: seconds into the session
const rec = {
  prompt: (s, text) => ({ type: 'user', timestamp: iso(s), message: { role: 'user', content: text } }),
  thinking: (s, mid, text, o = {}) => ({ type: 'assistant', timestamp: iso(s), thinkingDurationMs: o.durMs || 0, thinkingDisplay: o.display || 'summarized',
    message: { id: mid, role: 'assistant', content: [{ type: 'thinking', thinking: text, signature: 'sig' }], stop_reason: o.stop || 'tool_use',
      usage: o.tokens ? { output_tokens: o.tokens + 20, output_tokens_details: { thinking_tokens: o.tokens } } : undefined } }),
  text: (s, mid, text, stop = 'end_turn') => ({ type: 'assistant', timestamp: iso(s),
    message: { id: mid, role: 'assistant', content: [{ type: 'text', text }], stop_reason: stop } }),
  tool: (s, mid, id, name, input, stop = 'tool_use') => ({ type: 'assistant', timestamp: iso(s),
    message: { id: mid, role: 'assistant', content: [{ type: 'tool_use', id, name, input }], stop_reason: stop } }),
  result: (s, id, content, o = {}) => ({ type: 'user', timestamp: iso(s), toolUseResult: o.tur,
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: !!o.error }] } }),
  interrupt: (s, forTool) => ({ type: 'user', timestamp: iso(s),
    message: { role: 'user', content: [{ type: 'text', text: forTool ? '[Request interrupted by user for tool use]' : '[Request interrupted by user]' }] } }),
  aiTitle: t => ({ type: 'ai-title', aiTitle: t }),
  customTitle: t => ({ type: 'custom-title', customTitle: t }),
  lastPrompt: t => ({ type: 'last-prompt', lastPrompt: t }),
  // what Claude Code writes right after a prompt when the session starts or the model was changed
  modelNote: (s, id, name) => ({ type: 'attachment', timestamp: iso(s), attachment: { type: 'model', identity: { modelId: id, marketingName: name } } }),
};
const jsonl = records => records.map(r => JSON.stringify(r)).join('\n') + '\n';
// the same records, with every reply saying which model wrote it and at what effort (as real transcripts do)
const onModel = (model, records, effort) => records.map(r => {
  if (r.type === 'assistant') { r.message.model = model; if (effort) r.effort = r.perTurnEffort = effort; }
  return r;
});

// A small but complete session: a prompt, thinking, a shell command, a file read, two searches at once,
// a sub-agent (with its own transcript and .meta.json), an edit, a failing command, and a reply that ends the turn.
function writeDemoSession(dir, id = 'demo-session') {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, id + '.jsonl');
  fs.writeFileSync(file, jsonl(onModel('claude-opus-5-5', [
    rec.prompt(0, 'Add a Clear button to the visualizer'),
    rec.thinking(1, 'm1', 'Let me look at how the panel is put together first.', { durMs: 1200, tokens: 640 }),
    rec.tool(2, 'm1', 't1', 'Bash', { command: 'ls -la media src', description: 'List the project files' }),
    rec.result(3, 't1', 'panel.js\npanel.css\ntv-kit.js', { tur: { stdout: 'panel.js\npanel.css\ntv-kit.js', stderr: '', interrupted: false } }),
    rec.tool(4, 'm2', 't2', 'Read', { file_path: 'C:\\work\\demo\\extension.js' }),
    rec.result(4.2, 't2', '     1\tconst vscode = require("vscode");', { tur: { type: 'text', file: { filePath: 'C:\\work\\demo\\extension.js', numLines: 152 } } }),
    rec.tool(5, 'm3', 't3', 'Grep', { pattern: 'postMessage', glob: '*.js' }),
    rec.tool(5, 'm3', 't4', 'Glob', { pattern: 'media/**/*.css' }),
    rec.result(5.4, 't3', 'Found 2 files', { tur: { numFiles: 2, filenames: ['a.js', 'b.js'] } }),
    rec.result(5.5, 't4', 'media/panel.css\nmedia/tv-kit.css', { tur: { numFiles: 2, filenames: ['a.css', 'b.css'] } }),
    rec.tool(6, 'm4', 't5', 'Agent', { description: 'Review the webview code', prompt: 'Look over media/panel.js', subagent_type: 'Explore' }),
    rec.result(9, 't5', [{ type: 'text', text: 'panel.js looks fine.' }], { tur: { status: 'completed' } }),
    rec.tool(10, 'm5', 't6', 'Edit', { file_path: 'C:\\work\\demo\\media\\panel.js', old_string: 'a', new_string: 'b' }),
    rec.result(10.3, 't6', 'The file was updated.', { tur: { filePath: 'C:\\work\\demo\\media\\panel.js' } }),
    rec.tool(11, 'm6', 't7', 'Bash', { command: 'npm test' }),
    rec.result(14, 't7', 'Exit code 1\n1 failing', { error: true, tur: 'Error: Exit code 1' }),
    rec.thinking(15, 'm7', '', { durMs: 2500, display: 'omitted', stop: 'end_turn', tokens: 1400 }),
    rec.text(15, 'm7', 'I added a **Clear** button to the header.\n\nOne test still fails.'),
    rec.aiTitle('Add a Clear button'),
  ], 'high')));
  const sub = path.join(dir, id, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, 'agent-a1.jsonl'), jsonl(onModel('claude-haiku-5-5', [
    rec.prompt(6.1, 'Look over media/panel.js'),
    rec.thinking(6.5, 's1', '', { durMs: 400, display: 'omitted' }),
    rec.tool(7, 's1', 'st1', 'Read', { file_path: 'media/panel.js' }),
    rec.result(7.3, 'st1', '     1\t(function () {\n     2\t  "use strict";'),
    rec.text(8, 's2', 'panel.js looks fine.'),
  ], 'medium')));
  fs.writeFileSync(path.join(sub, 'agent-a1.meta.json'), JSON.stringify({ toolUseId: 't5', agentType: 'Explore', description: 'Review the webview code' }));
  return file;
}

// ---------- a stand-in for the vscode module ----------
// Records what the extension registers and posts; tests drive webviews through host.receive(msg) / host.close().
function mockVscode(opts = {}) {
  const state = { folders: opts.folders || [], config: opts.config || {}, providers: {}, commands: {}, panels: [], picks: [], inputs: [], configListeners: [], secrets: {}, warnings: [], refuseSettings: false };
  const disposable = { dispose() {} };
  function makeHost(kind = 'view') {
    const host = {
      kind, sent: [], disposed: false, _onMsg: null, _onDispose: null,
      webview: {
        options: {}, html: '', cspSource: opts.cspSource || 'vscode-webview://test',
        asWebviewUri: uri => (opts.asWebviewUri ? opts.asWebviewUri(uri) : 'vscode-webview://test/' + uri.fsPath),
        postMessage(m) { if (!host.disposed) host.sent.push(m); return Promise.resolve(!host.disposed); },
        onDidReceiveMessage(fn) { host._onMsg = fn; return disposable; },
      },
      onDidDispose(fn) { host._onDispose = fn; return disposable; },
      receive(m) { host._onMsg(m); },
      close() { host.disposed = true; if (host._onDispose) host._onDispose(); },
      last(cmd) { for (let i = host.sent.length - 1; i >= 0; i--) if (!cmd || host.sent[i].cmd === cmd) return host.sent[i]; return null; },
    };
    return host;
  }
  const vscode = {
    Uri: { file: p => ({ fsPath: p, scheme: 'file', toString: () => 'file://' + p }) },
    ViewColumn: { Beside: -2 },
    workspace: {
      get workspaceFolders() { return state.folders.length ? state.folders.map(f => ({ uri: { fsPath: f } })) : undefined; },
      // update() saves the value and tells whoever listens for setting changes, as VS Code does
      getConfiguration: () => ({ get: k => state.config[k],
        update: async (k, v) => {
          if (state.refuseSettings) throw new Error('Unable to write to User Settings because claudeViz.' + k + ' is not a registered configuration.');
          state.config[k] = v; for (const fn of state.configListeners) fn({ affectsConfiguration: s => s === 'claudeViz' }); } }),
      onDidChangeConfiguration(fn) { state.configListeners.push(fn); return disposable; },
    },
    ConfigurationTarget: { Global: 1 },
    window: {
      showWarningMessage: async m => { state.warnings.push(m); },
      registerWebviewViewProvider(id, provider) { state.providers[id] = provider; return disposable; },
      createWebviewPanel(viewType, title) { const h = makeHost('panel'); h.viewType = viewType; h.title = title; state.panels.push(h); return h; },
      // tests queue answers in state.picks: each is (items, options) => the chosen item (or undefined to cancel)
      showQuickPick: async (items, o) => { const pick = state.picks.shift(); return pick ? pick(items, o) : undefined; },
      // tests queue what gets typed in state.inputs (nothing queued: the box is dismissed)
      showInputBox: async () => state.inputs.shift(),
    },
    commands: {
      registerCommand(id, fn) { state.commands[id] = fn; return disposable; },
      executeCommand: (id, ...args) => Promise.resolve(state.commands[id](...args)),
    },
  };
  const load = Module._load;
  Module._load = function (request) { return request === 'vscode' ? vscode : load.apply(this, arguments); };
  // context.secrets, as VS Code gives an extension
  const secrets = { get: async k => state.secrets[k], store: async (k, v) => { state.secrets[k] = v; }, delete: async k => { delete state.secrets[k]; } };
  return { vscode, state, makeHost, secrets };
}

module.exports = { ROOT, sleep, fakeHome, waitFor, T0, iso, rec, jsonl, onModel, writeDemoSession, mockVscode };
