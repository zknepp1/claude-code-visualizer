// extension.js: what it registers, the page it gives webviews, following sessions, and the messages it sends.
// Runs against a stand-in vscode module and a throwaway home folder, with the extension's real timers.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const H = require('./helpers');

const { projects } = H.fakeHome();
const WS = process.platform === 'win32' ? 'C:\\work\\demo' : '/work/demo';
const mock = H.mockVscode({ folders: [WS] });
const T = require('../src/transcript');
const ext = require('../extension');
const pkg = require('../package.json');
const PS = require('../src/personas');

const projDir = path.join(projects, T.encodeCwd(WS));
const otherDir = path.join(projects, T.encodeCwd(WS + '-other'));
let ctx, mainFile, view, hub;
// Claude, for these tests: what the voice asked it, and what it answers ('' = nothing to say)
const voice = { asked: [], reply: '' };
let clock = Date.now() / 1000;
// a session whose mtime is newer than every one before it
function newerSession(dir, id, records) {
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, id + '.jsonl');
  fs.writeFileSync(f, H.jsonl(records || [H.rec.prompt(0, 'Hello from ' + id), H.rec.aiTitle(id + ' title')]));
  clock += 10; fs.utimesSync(f, clock, clock);
  return f;
}
const resetFor = (host, id, more = () => true) => () => { const m = host.last('reset'); return m && m.session && m.session.id === id && more(m) ? m : null; };

before(() => {
  mainFile = H.writeDemoSession(projDir, 'demo-session');
  clock += 10; fs.utimesSync(mainFile, clock, clock);
  ctx = { extensionPath: H.ROOT, subscriptions: [], secrets: mock.secrets };
  hub = ext.activate(ctx).hub;
  hub.voice.ask = async req => { voice.asked.push(req); return voice.reply; };      // never the real API
});
after(() => { for (const s of ctx.subscriptions) s.dispose(); });

test('registers every command and view package.json declares', () => {
  assert.deepEqual(Object.keys(mock.state.commands).sort(), pkg.contributes.commands.map(c => c.command).sort());
  for (const v of pkg.contributes.views.claudeViz) assert.ok(mock.state.providers[v.id], 'no provider for ' + v.id);
  for (const c of pkg.contributes.viewsContainers.activitybar) assert.ok(fs.existsSync(path.join(H.ROOT, c.icon)), c.icon);
  assert.ok(fs.existsSync(path.join(H.ROOT, pkg.main)));
});

test('the webview page: its own scripts only, under one nonce, and every element panel.js needs', () => {
  view = mock.makeHost('view');
  mock.state.providers['claudeViz.panel'].resolveWebviewView(view);
  const { html, options } = view.webview;
  assert.equal(options.enableScripts, true);
  assert.deepEqual(options.localResourceRoots.map(u => u.fsPath), [path.join(H.ROOT, 'media')]);
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  const nonce = csp.match(/script-src 'nonce-([A-Za-z0-9]+)'/)[1];
  assert.ok(nonce.length >= 16, 'nonce too short: ' + nonce);
  const scripts = [...html.matchAll(/<script\b([^>]*)>/g)].map(m => m[1]);
  assert.equal(scripts.length, 2);
  for (const s of scripts) assert.ok(s.includes(`nonce="${nonce}"`), 'script without the nonce: ' + s);
  for (const m of html.matchAll(/(?:src|href)="vscode-webview:\/\/test\/([^"]+)"/g)) assert.ok(fs.existsSync(m[1]), 'missing ' + m[1]);
  const panelJs = fs.readFileSync(path.join(H.ROOT, 'media', 'panel.js'), 'utf8');
  for (const id of new Set([...panelJs.matchAll(/\$\('([\w-]+)'\)/g)].map(m => m[1]))) assert.ok(html.includes(`id="${id}"`), 'page has no #' + id);
  // a fresh nonce every time
  const again = mock.makeHost('view');
  mock.state.providers['claudeViz.panel'].resolveWebviewView(again);
  again.close();
  assert.notEqual(again.webview.html.match(/'nonce-([^']+)'/)[1], nonce);
});

test("follows this workspace's newest session, and a view that says it's ready gets all of it", async () => {
  await H.waitFor(resetFor(view, 'demo-session'), { what: 'the first reset' });
  view.receive({ cmd: 'ready' });
  const m = view.last('reset');
  assert.equal(m.mode, 'live');
  assert.deepEqual(m.session, { id: 'demo-session', title: 'Add a Clear button' });
  assert.equal(m.pinned, false);
  assert.equal(m.events[0].type, 'prompt');
  assert.ok(m.events.some(e => e.type === 'agentStart' && e.agent === 't5'), 'sub-agent missing');
  assert.ok(m.events.some(e => e.type === 'turnEnd'));
});

test("the live backlog a view starts from is in time order (sub-agent steps where they happened)", () => {
  const evs = view.last('reset').events;
  const late = evs.findIndex((e, i) => i && e.ts < evs[i - 1].ts);
  assert.equal(late, -1, `event ${late} (${late >= 0 && evs[late].type} from ${late >= 0 && evs[late].agent}) is earlier than the one before it`);
});

test('records appended to the session stream to open views', async () => {
  fs.appendFileSync(mainFile, H.jsonl([H.rec.prompt(20, 'Now make it red')]));
  clock += 10; fs.utimesSync(mainFile, clock, clock);
  await H.waitFor(() => view.sent.some(m => m.cmd === 'live' && m.events.some(e => e.text === 'Now make it red')), { what: 'the live event' });
});

test('Replay sends the whole session, in time order, to the view that asked', () => {
  view.receive({ cmd: 'replayCurrent' });
  const m = view.last('reset');
  assert.equal(m.mode, 'replay');
  assert.equal(m.session.id, 'demo-session');
  assert.ok(m.events.some(e => e.text === 'Now make it red'));
  for (let i = 1; i < m.events.length; i++) assert.ok(m.events[i].ts >= m.events[i - 1].ts);
});

test('a newer session in this workspace takes over by itself', async () => {
  newerSession(projDir, 'second-session');
  await H.waitFor(resetFor(view, 'second-session'), { timeout: 4000, what: 'the switch to the newer session' });
});

test('Sessions… → Follow it live pins that session until you unpin it', async () => {
  mock.state.picks.push(items => items.find(i => i.s.id === 'demo-session'), items => items.find(i => i.v === 'follow'));
  view.receive({ cmd: 'pick' });
  await H.waitFor(resetFor(view, 'demo-session', m => m.pinned), { what: 'the pinned session' });
  newerSession(projDir, 'third-session');
  await H.sleep(2600);                                 // longer than a rescan
  assert.equal(view.last('reset').session.id, 'demo-session');
  view.receive({ cmd: 'unpin' });
  await H.waitFor(resetFor(view, 'third-session', m => !m.pinned), { what: 'following the newest again' });
});

test('Sessions… → Replay it goes to the view that asked, not every view', async () => {
  mock.state.commands['claudeViz.openInEditor']();
  const tab = mock.state.panels.at(-1);
  assert.equal(tab.viewType, 'claudeViz.editor');
  assert.match(tab.webview.html, /Content-Security-Policy/);
  const before = view.sent.length;
  mock.state.picks.push(items => items.find(i => i.s.id === 'second-session'), items => items.find(i => i.v === 'replay'));
  tab.receive({ cmd: 'pick' });
  await H.waitFor(resetFor(tab, 'second-session', m => m.mode === 'replay'), { what: 'the replay in the editor tab' });
  assert.ok(!view.sent.slice(before).some(m => m.mode === 'replay'), 'the sidebar view got the replay too');
  tab.close();
});

test('cancelling the session picker changes nothing', async () => {
  const before = view.sent.length;
  view.receive({ cmd: 'pick' });                        // no answer queued: the picker is dismissed
  await H.sleep(100);
  assert.equal(view.sent.slice(before).filter(m => m.cmd === 'reset').length, 0);
});

test('a closed view gets nothing more; the others keep going', async () => {
  mock.state.commands['claudeViz.openInEditor']();
  const tab = mock.state.panels.at(-1);
  tab.close();
  const sentBefore = tab.sent.length;
  fs.appendFileSync(path.join(projDir, 'third-session.jsonl'), H.jsonl([H.rec.prompt(30, 'After the tab closed')]));
  clock += 10; fs.utimesSync(path.join(projDir, 'third-session.jsonl'), clock, clock);
  await H.waitFor(() => view.sent.some(m => m.cmd === 'live' && m.events.some(e => e.text === 'After the tab closed')), { what: 'the live event' });
  assert.equal(tab.sent.length, sentBefore);
});

test('the followAllProjects setting follows the newest session anywhere', async () => {
  newerSession(otherDir, 'elsewhere');
  await H.sleep(2600);
  assert.equal(view.last('reset').session.id, 'third-session', 'switched to another project without the setting');
  mock.state.config.followAllProjects = true;
  mock.state.commands['claudeViz.followLatest']();
  await H.waitFor(resetFor(view, 'elsewhere'), { what: 'the other project' });
  mock.state.config.followAllProjects = false;
  mock.state.commands['claudeViz.followLatest']();
  await H.waitFor(resetFor(view, 'third-session'), { what: 'back to this workspace' });
});

test('with no folder open, it follows the newest session anywhere', async () => {
  mock.state.folders = [];
  mock.state.commands['claudeViz.followLatest']();
  await H.waitFor(resetFor(view, 'elsewhere'), { what: 'the newest session anywhere' });
  mock.state.folders = [WS];
});

test('Clear empties what the views show, keeps the model, and keeps following', async () => {
  mock.state.picks.push(items => items.find(i => i.s.id === 'demo-session'), items => items.find(i => i.v === 'follow'));
  view.receive({ cmd: 'pick' });
  await H.waitFor(resetFor(view, 'demo-session', m => m.pinned), { what: 'the demo session' });
  assert.ok(view.last('reset').events.length > 10);
  const show = m => m.events.map(e => e.type + (e.name ? ' ' + e.name : e.level ? ' ' + e.level : e.text ? ' ' + e.text : ''));

  view.receive({ cmd: 'clear' });
  const m = view.last('reset');
  assert.deepEqual([m.mode, m.session.id], ['live', 'demo-session'], 'still on the same live session');
  assert.deepEqual(show(m), ['model Opus 5.5', 'effort high'], 'only the model and effort level are left');

  // what happens next still appears
  fs.appendFileSync(mainFile, H.jsonl([H.rec.prompt(40, 'After the clear')]));
  await H.waitFor(() => view.sent.some(x => x.cmd === 'live' && x.events.some(e => e.text === 'After the clear')), { what: 'activity after the clear' });
  // a view opened afterwards starts from the clear, not from the beginning
  const late = mock.makeHost('view');
  mock.state.providers['claudeViz.panel'].resolveWebviewView(late);
  late.receive({ cmd: 'ready' });
  assert.deepEqual(show(late.last('reset')), ['model Opus 5.5', 'effort high', 'prompt After the clear']);
  late.close();
  // only the picture was cleared: Replay still plays the whole session
  view.receive({ cmd: 'replayCurrent' });
  assert.equal(view.last('reset').events[0].text, 'Add a Clear button to the visualizer');
  // the command palette's Clear does the same
  await mock.state.commands['claudeViz.clear']();
  assert.deepEqual(show(view.last('reset')), ['model Opus 5.5', 'effort high']);
  view.receive({ cmd: 'unpin' });
});

test("'Live' from a replaying view brings it back to the live session", () => {
  view.receive({ cmd: 'replayCurrent' });
  assert.equal(view.last('reset').mode, 'replay');
  view.receive({ cmd: 'live' });
  assert.equal(view.last('reset').mode, 'live');
});

// ---------- personality and voice ----------
const personaMsg = (host, id) => () => { const m = host.last('persona'); return m && m.id === id ? m : null; };
const hellos = (host, id) => host.sent.filter(m => m.cmd === 'live').flatMap(m => m.events).filter(e => e.type === 'say' && e.why === 'hello' && e.persona === id);

test('the page opens as the current personality, and a view that says it is ready is told who that is', () => {
  const fresh = mock.makeHost('view');
  mock.state.providers['claudeViz.panel'].resolveWebviewView(fresh);
  const html = fresh.webview.html;
  assert.match(html, /<body data-look="sage" data-boot="/);
  const boot = JSON.parse(html.match(/data-boot="([^"]*)"/)[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&amp;/g, '&'));
  assert.deepEqual([boot.cmd, boot.id, boot.list.map(p => p.id)], ['persona', 'sage', PS.PERSONAS.map(p => p.id)]);
  assert.deepEqual(boot.list[0], { id: 'sage', label: 'Wise old wizard', glyph: '◈', tagline: 'Weighs every line like a spell', stats: PS.persona('sage').stats });
  assert.deepEqual(boot.stats.map(s => s.label + ' ' + s.short), ['Debugging DBG', 'Patience PAT', 'Chaos CHA', 'Wisdom WIS', 'Snark SNK']);
  assert.deepEqual(boot.voice, { on: true, state: 'on', note: '', every: 15 });
  assert.ok(!html.includes(PS.persona('sage').voice), "the prompt text has no business in the page");
  fresh.receive({ cmd: 'ready' });
  assert.deepEqual(fresh.sent.slice(-2).map(m => m.cmd), ['persona', 'reset']);
  fresh.close();
});

test('picking a personality in a view saves it, tells every view, and the new one says hello once', async () => {
  mock.state.commands['claudeViz.openInEditor']();
  const tab = mock.state.panels.at(-1);
  view.receive({ cmd: 'persona', id: 'gremlin' });
  const m = await H.waitFor(personaMsg(tab, 'gremlin'), { what: 'the other view to hear about Gremlin' });
  assert.equal(mock.state.config.personality, 'gremlin');
  assert.equal(m.voice.every, 4);
  await H.sleep(50);
  assert.deepEqual(hellos(view, 'gremlin').map(e => [e.who, e.glyph, e.text]), [['Sassy 16-year-old', '✸', PS.persona('gremlin').hello]]);
  // its hello is part of what a view opened later starts from
  tab.receive({ cmd: 'ready' });
  assert.ok(tab.last('reset').events.some(e => e.type === 'say' && e.persona === 'gremlin'));
  assert.match(tab.webview.html, /<body data-look="sage"/);            // (this tab's page was built before the change)
  // a personality nobody has heard of changes nothing
  view.receive({ cmd: 'persona', id: 'nobody' });
  await H.sleep(50);
  assert.equal(mock.state.config.personality, 'gremlin');
  tab.close();
});

test('the command palette and the Settings editor change the personality too', async () => {
  let offered;
  mock.state.picks.push(items => { offered = items; return items.find(i => i.id === 'zen'); });
  await mock.state.commands['claudeViz.pickPersonality']();
  await H.waitFor(personaMsg(view, 'zen'), { what: 'Zen' });
  assert.deepEqual(offered.map(i => i.id), PS.PERSONAS.map(p => p.id));
  assert.match(offered.find(i => i.id === 'gremlin').description, /\(current\)/);
  assert.match(offered[0].detail, /Debugging ▮▮▮▮▯ {3}Patience ▮▮▮▮▮/);
  assert.equal(hellos(view, 'zen').length, 1);
  await mock.vscode.workspace.getConfiguration('claudeViz').update('personality', 'skeptic');
  await H.waitFor(personaMsg(view, 'skeptic'), { what: 'Skeptic' });
  assert.equal(hellos(view, 'skeptic').length, 1);
  // dismissing the picker changes nothing
  await mock.state.commands['claudeViz.pickPersonality']();
  assert.equal(view.last('persona').id, 'skeptic');
});

test('the voice reports on the live session: its report joins the live events, in character, without raw commands, and the thought it retells is marked', async () => {
  const dir = path.join(projects, T.encodeCwd(WS)), id = 'voice-session';
  const file = (() => { fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, id + '.jsonl');
    fs.writeFileSync(f, H.jsonl([H.rec.prompt(0, 'Make the button red'), H.rec.aiTitle('Red button')])); clock += 10; fs.utimesSync(f, clock, clock); return f; })();
  await H.waitFor(resetFor(view, id), { timeout: 4000, what: 'the new session' });
  voice.asked.length = 0; voice.reply = '"Red. Bold. Untested."';
  fs.appendFileSync(file, H.jsonl([
    H.rec.thinking(0.5, 'v0', 'The button color is set in panel.css.'),
    H.rec.tool(1, 'v1', 'e1', 'Edit', { file_path: 'C:\\work\\demo\\media\\panel.css', old_string: 'SECRET_OLD', new_string: 'SECRET_NEW' }),
    H.rec.result(1.2, 'e1', 'The file was updated.', { tur: { filePath: 'C:\\work\\demo\\media\\panel.css' } }),
    H.rec.tool(2, 'v2', 'b1', 'Bash', { command: 'npm test -- --secret-flag' }),
    H.rec.result(4, 'b1', 'Exit code 1', { error: true, tur: 'Error: Exit code 1' }),
    H.rec.text(5, 'v3', 'The button is red. One test fails.'),
  ]));
  clock += 10; fs.utimesSync(file, clock, clock);
  const said = () => view.sent.filter(m => m.cmd === 'live').flatMap(m => m.events).filter(e => e.type === 'say' && e.why !== 'hello');
  await H.waitFor(() => said().length, { what: 'a report' });
  const e = said().at(-1);
  assert.deepEqual([e.agent, e.persona, e.who, e.text], ['main', 'skeptic', "Grumpy old man who doesn't buy it", 'Red. Bold. Untested.']);
  const { system, user, model } = voice.asked.at(-1);
  assert.equal(model, 'claude-haiku-5-5');
  assert.match(system, /^You are "Grumpy old man who doesn't buy it",/);
  assert.match(user, /Project folder: demo\nSession: Red button/);
  for (const want of ['Claude thought: The button color is set in panel.css.', 'Claude edited panel.css', 'Claude ran a command to: Run the tests', 'That failed (Bash): ran into a problem', 'Claude wrote: The button is red.'])
    assert.ok(user.includes(want), 'the log does not say: ' + want + '\n' + user);
  assert.doesNotMatch(system + user, /SECRET|secret-flag|npm test/);
  // the thought it retells is marked for the views, so they show the report in its place
  const thought = evs => evs.find(x => x.type === 'thinking' && x.text === 'The button color is set in panel.css.');
  assert.equal(thought(view.sent.filter(m => m.cmd === 'live').flatMap(m => m.events)).told, true);
  // it is in time order with the rest, and a view opened later gets it too (and the same mark)
  const late = mock.makeHost('view');
  mock.state.providers['claudeViz.panel'].resolveWebviewView(late);
  late.receive({ cmd: 'ready' });
  const evs = late.last('reset').events;
  assert.ok(evs.some(x => x.type === 'say' && x.text === 'Red. Bold. Untested.'));
  assert.equal(thought(evs).told, true);
  for (let i = 1; i < evs.length; i++) assert.ok(evs[i].ts >= evs[i - 1].ts, 'event ' + i + ' (' + evs[i].type + ') is out of order');
  late.close();
  // Clear clears reports with the rest
  view.receive({ cmd: 'clear' });
  assert.ok(!view.last('reset').events.some(x => x.type === 'say'));
});

test('Mute from a view turns the voice off for every view (the personality stays), and Unmute brings it back', async () => {
  view.receive({ cmd: 'voice', on: false });
  await H.waitFor(() => { const m = view.last('persona'); return m && !m.voice.on; }, { what: 'the voice to go off' });
  assert.deepEqual([mock.state.config.voice, view.last('persona').voice.state, view.last('persona').id], [false, 'off', 'skeptic']);
  voice.asked.length = 0; voice.reply = 'Should not be said.';
  const file = path.join(projects, T.encodeCwd(WS), 'voice-session.jsonl');
  fs.appendFileSync(file, H.jsonl([H.rec.prompt(30, 'And now blue'), H.rec.thinking(30.5, 'v8', 'Blue, then.'), H.rec.text(31, 'v9', 'Blue it is.')]));
  clock += 10; fs.utimesSync(file, clock, clock);          // (still the newest session, so it stays the one followed)
  await H.waitFor(() => view.sent.some(m => m.cmd === 'live' && m.events.some(e => e.type === 'turnEnd' && e.mid === 'v9')), { what: 'the turn to end' });
  await H.sleep(500);
  assert.equal(voice.asked.length, 0, 'the muted voice called the API');
  const blue = view.sent.filter(m => m.cmd === 'live').flatMap(m => m.events).find(e => e.type === 'thinking' && e.text === 'Blue, then.');
  assert.ok(blue && !blue.told, 'with the voice muted, a thought is shown as Claude wrote it');
  view.receive({ cmd: 'voice', on: true });
  await H.waitFor(() => view.last('persona').voice.on, { what: 'the voice to come back' });
  await H.waitFor(() => voice.asked.length === 1, { what: 'the wrap-up it owed' });
  voice.reply = '';
});

test('Set API Key keeps the key in secret storage, removes it when left empty, and lets the voice try again', async () => {
  hub.voice.blocked = true; hub.voice.setState('needs-key', 'no Claude API key or sign-in was found');
  assert.equal(view.last('persona').voice.state, 'needs-key');
  await mock.state.commands['claudeViz.setApiKey']();              // dismissed
  assert.deepEqual([mock.state.secrets['claudeViz.apiKey'], hub.voice.blocked], [undefined, true]);
  mock.state.inputs.push('  sk-ant-test-key  ');
  view.receive({ cmd: 'setKey' });                                 // the panel's "Add key…" button
  await H.waitFor(() => mock.state.secrets['claudeViz.apiKey'], { what: 'the key to be stored' });
  assert.equal(mock.state.secrets['claudeViz.apiKey'], 'sk-ant-test-key');
  await H.waitFor(() => view.last('persona').voice.state === 'on', { what: 'the voice to be ready again' });
  assert.equal(hub.voice.blocked, false);
  mock.state.inputs.push('');
  await mock.state.commands['claudeViz.setApiKey']();
  assert.equal('claudeViz.apiKey' in mock.state.secrets, false);
  assert.ok(!JSON.stringify(view.sent).includes('sk-ant-test-key'), 'the key was sent to a webview');
});

test('a choice VS Code refuses to save (it is still on the old settings list) applies in this window anyway, with one warning', async () => {
  const saved = mock.state.config.personality;
  mock.state.refuseSettings = true;
  view.receive({ cmd: 'persona', id: 'zen' });
  await H.waitFor(() => view.last('persona').id === 'zen', { what: 'Zen to be applied' });
  view.receive({ cmd: 'voice', on: false });
  await H.waitFor(() => !view.last('persona').voice.on, { what: 'the voice to go off' });
  view.receive({ cmd: 'persona', id: 'gremlin' });
  await H.waitFor(() => view.last('persona').id === 'gremlin', { what: 'Gremlin to be applied' });
  assert.deepEqual([mock.state.config.personality, view.last('persona').voice.on], [saved, false], 'nothing could be saved, and both choices still hold');
  assert.equal(mock.state.warnings.length, 1);
  assert.match(mock.state.warnings[0], /Reload Window/);
  // once VS Code knows the settings, choices are saved again
  mock.state.refuseSettings = false;
  view.receive({ cmd: 'persona', id: 'hype' });
  await H.waitFor(() => view.last('persona').id === 'hype', { what: 'Hype to be applied' });
  view.receive({ cmd: 'voice', on: true });
  await H.waitFor(() => view.last('persona').voice.on, { what: 'the voice to come back' });
  assert.deepEqual([mock.state.config.personality, mock.state.config.voice, mock.state.warnings.length], ['hype', true, 1]);
});
