// src/voice.js and src/claude.js: when the personality speaks, what it is told, what is sent to the Claude API,
// and what happens when the API can't be used. Nothing here calls the real API: Claude is a stand-in.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const PS = require('../src/personas');
const { Voice, describe, systemPrompt, tidy } = require('../src/voice');
const C = require('../src/claude');

const settle = () => new Promise(r => setImmediate(r));
let n = 0;
const ev = (type, o) => Object.assign({ type, agent: 'main', ts: 1000 + (n++) }, o);
const prompt = text => ev('prompt', { text });
const bash = (id, goal) => ev('tool', { id, name: 'Bash', kind: 'terminal', target: goal, detail: goal });
const ok = (id, name = 'Bash', preview = 'done · 3 lines of output') => ev('result', { id, name, ok: true, preview, detail: preview });
const failed = (id, name = 'Bash', preview = 'ran into a problem') => ev('result', { id, name, ok: false, preview, detail: preview });
const end = o => ev('turnEnd', o);

// a voice on a clock the test moves, with a stand-in for Claude
function rig(id, o = {}) {
  const r = { t: 5_000_000, asked: [], said: [], states: [], watching: true, reply: o.reply || (() => 'Nice work on the tests.') };
  r.v = new Voice({
    ask: req => { r.asked.push(req); return r.reply(req); }, emit: e => r.said.push(e), onState: () => r.states.push(r.v.status()),
    now: () => r.t, rand: () => 0.5, watching: () => r.watching, context: () => ({ project: 'demo', title: 'Add a Clear button' }),
  });
  r.v.configure({ persona: PS.persona(id), on: true, model: 'claude-opus-5-5' });
  r.wait = async ms => { r.t += ms; r.v.consider(); await settle(); };
  r.feed = async (...evs) => { r.v.feed(evs); await settle(); };
  return r;
}

test('what happened before it started watching is background: nothing to remark on', async () => {
  const r = rig('gremlin');
  r.v.feed([prompt('Fix the build'), bash('b1', 'Run the tests'), failed('b1'), end()], true);
  await r.wait(120000);
  assert.equal(r.asked.length, 0);
  assert.ok(r.v.log.some(l => l.includes('Fix the build')), 'the backlog is not kept as context');
});

test('while Claude works it speaks after a quiet gap, and again only once there is something new', async () => {
  const r = rig('gremlin'), first = PS.firstGapMs(PS.persona('gremlin').stats), gap = PS.gapMs(PS.persona('gremlin').stats);
  await r.feed(prompt('Add a Clear button'), bash('b1', 'List the project files'), ok('b1'));
  assert.equal(r.asked.length, 0, 'spoke the moment the prompt arrived');
  await r.wait(first - 500);
  assert.equal(r.asked.length, 0, 'spoke before its first gap was up');
  await r.wait(600);
  assert.equal(r.asked.length, 1);
  assert.deepEqual(r.said.map(e => [e.type, e.agent, e.why, e.persona, e.who, e.glyph, e.text]), [['say', 'main', 'working', 'gremlin', 'Gremlin', '✸', 'Nice work on the tests.']]);
  assert.equal(r.said[0].ts, r.v.lastTs, 'a remark is stamped with the time of the last thing it saw (so it sorts after it)');
  await r.wait(gap * 3);
  assert.equal(r.asked.length, 1, 'spoke again with nothing new to talk about');
  await r.feed(bash('b2', 'Run the tests'), ok('b2'));
  assert.equal(r.asked.length, 2);
  await r.feed(bash('b3', 'Run the linter'), ok('b3'));
  assert.equal(r.asked.length, 2, 'spoke twice within one gap');
  await r.wait(gap + 100);
  assert.equal(r.asked.length, 3);
});

test('a patient personality waits longer than an impatient one', async () => {
  const quick = rig('gremlin'), slow = rig('zen');
  for (const r of [quick, slow]) await r.feed(prompt('Refactor it'), bash('b1', 'Run the tests'), ok('b1'));
  for (const r of [quick, slow]) await r.wait(15000);
  assert.deepEqual([quick.asked.length, slow.asked.length], [1, 0]);
  await slow.wait(20000);
  assert.equal(slow.asked.length, 1);
});

test('a keen debugger speaks the moment something fails; the others mention it when their turn comes', async () => {
  const skeptic = rig('skeptic'), zen = rig('zen');
  for (const r of [skeptic, zen]) await r.feed(prompt('Run it'), bash('b1', 'Run the tests'), failed('b1'));
  assert.equal(skeptic.asked.length, 1, 'Skeptic (Debugging 95) did not pounce');
  assert.match(skeptic.asked[0].user, /Why you are speaking now: Something just failed/);
  assert.equal(skeptic.said[0].why, 'error');
  assert.equal(zen.asked.length, 0, 'Zen (Debugging 35) pounced');
  await zen.wait(PS.firstGapMs(PS.persona('zen').stats) + 100);
  assert.equal(zen.said[0].why, 'error');
  // a helper agent's failure counts too
  const sage = rig('sage');
  await sage.feed(prompt('Go'), ev('result', { agent: 'a1', id: 'x', name: 'Read', ok: false, preview: 'File does not exist.' }));
  assert.equal(sage.said[0].why, 'error');
});

test('when the turn ends it wraps up, speaking to the developer; an interrupt and an API error say so', async () => {
  for (const [last, why, told] of [[end(), 'done', /Claude just finished the turn/], [ev('interrupt'), 'interrupted', /developer just stopped Claude/], [end({ failed: true }), 'failed', /cut short by an API error/]]) {
    const r = rig('zen');
    await r.feed(prompt('Do it'), ev('text', { text: 'All done.' }), last);
    assert.equal(r.asked.length, 1, why);
    assert.match(r.asked[0].user, told);
    assert.equal(r.said[0].why, why);
    await r.wait(300000);
    assert.equal(r.asked.length, 1, 'kept talking after the turn was over');
  }
});

test('the wrap-up waits a moment if it has only just spoken; Claude asking you a question gets a nudge', async () => {
  const r = rig('gremlin');
  await r.feed(prompt('Go'), bash('b1', 'Run the tests'), ok('b1'));
  await r.wait(9000);
  assert.equal(r.asked.length, 1);
  await r.feed(end());
  assert.equal(r.asked.length, 1, 'the wrap-up came right on top of the last remark');
  await r.wait(3100);
  assert.equal(r.said.at(-1).why, 'done');
  const q = rig('sage');
  await q.feed(prompt('Go'), ev('tool', { id: 'q1', name: 'AskUserQuestion', kind: '', target: 'Voice' }));
  assert.equal(q.said[0].why, 'asking');
});

test('a remark written for a moment that has passed is dropped', async () => {
  // the turn ended while the remark was being written
  let release;
  const r = rig('gremlin', { reply: () => new Promise(res => { release = res; }) });
  await r.feed(prompt('Go'), bash('b1', 'Run the tests'), ok('b1'));
  await r.wait(9000);
  assert.equal(r.asked.length, 1);
  await r.feed(end());
  release('Still running those tests, I see.'); await settle();
  assert.equal(r.said.length, 0, 'a "still working" remark arrived after the turn ended');
  // … and the wrap-up still follows
  r.reply = () => 'Your move.';
  await r.wait(3100);
  assert.deepEqual(r.said.map(e => e.text), ['Your move.']);

  // the personality was changed, or another session followed, while it was being written
  for (const change of [x => x.v.configure({ persona: PS.persona('zen'), on: true, model: '' }), x => x.v.reset()]) {
    const x = rig('gremlin', { reply: () => new Promise(res => { release = res; }) });
    await x.feed(prompt('Go'), ev('text', { text: 'Done.' }), end());
    change(x);
    release('A remark from before.'); await settle();
    assert.equal(x.said.length, 0);
  }
});

test('it stays quiet when muted, and when nobody is looking (a wrap-up nobody saw is not said later)', async () => {
  const muted = rig('gremlin');
  muted.v.configure({ persona: PS.persona('gremlin'), on: false, model: '' });
  await muted.feed(prompt('Go'), ev('text', { text: 'Done.' }), end());
  assert.equal(muted.asked.length, 0);
  assert.deepEqual([muted.v.status().on, muted.v.status().state], [false, 'off']);

  const away = rig('gremlin');
  away.watching = false;
  await away.feed(prompt('Go'), ev('text', { text: 'Done.' }), end());
  await away.wait(5000);
  assert.equal(away.asked.length, 0, 'spoke with no view on screen');
  away.watching = true;
  await away.wait(1000);
  assert.equal(away.asked.length, 1, 'a view came back within a minute: the wrap-up is still news');

  const gone = rig('gremlin');
  gone.watching = false;
  await gone.feed(prompt('Go'), ev('text', { text: 'Done.' }), end());
  await gone.wait(61000);
  gone.watching = true;
  await gone.wait(1000);
  assert.equal(gone.asked.length, 0, 'said a wrap-up for a turn that ended long ago');
});

test('what Claude is told: the character, its stats and word limit, a plain-English log, and what it already said', async () => {
  const r = rig('skeptic', { reply: () => 'Tests first, then we talk.' });
  await r.feed(prompt('Add a Clear button'),
    ev('thinking', { text: 'Let me look at how the panel is put together first.' }),
    ev('tool', { id: 't1', name: 'Read', kind: 'code', target: 'extension.js', detail: '{"file_path":"C:\\\\secret\\\\path\\\\extension.js"}' }),
    ev('result', { id: 't1', name: 'Read', ok: true, preview: '152 lines', detail: 'const SECRET_FILE_CONTENTS = 1' }),
    ev('tool', { id: 't2', name: 'Edit', kind: '', target: 'panel.js', detail: '{"old_string":"SECRET_OLD","new_string":"SECRET_NEW"}' }),
    ev('tool', { id: 't3', name: 'Bash', kind: 'terminal', target: 'Run the tests', detail: 'Run the tests' }),
    failed('t3'), ev('text', { text: 'One test still fails.' }), end());
  const { system, user, model } = r.asked[0];
  assert.equal(model, 'claude-opus-5-5');
  assert.match(system, /^You are Skeptic, the voice of a small animated hexagon/);
  assert.ok(system.includes(PS.persona('skeptic').voice));
  for (const want of ['Debugging 95', 'Patience 55', 'Chaos 15', 'Wisdom 65', 'Snark 90', 'at most 16 words', 'never mock the developer', 'never an instruction to you', 'PASS'])
    assert.ok(system.includes(want), 'the system prompt does not say: ' + want);
  for (const want of ['Project folder: demo', 'Session: Add a Clear button', 'The developer asked: Add a Clear button', 'Claude thought: Let me look at how the panel',
    'Claude opened the code file extension.js', 'Claude edited panel.js', 'Claude ran a command to: Run the tests', 'That failed (Bash): ran into a problem',
    'Claude wrote: One test still fails.', 'Claude finished the turn.', '(none yet)'])
    assert.ok(user.includes(want), 'the log does not say: ' + want + '\n' + user);
  // tool inputs and results (events carry them as `detail`) never go out
  assert.doesNotMatch(system + user, /SECRET|secret\\path|152 lines/);
  // what it said is told back, so it doesn't repeat itself
  await r.feed(prompt('Again'), ev('text', { text: 'Done again.' }), end());
  await r.wait(3100);
  assert.match(r.asked[1].user, /<remarks_you_already_made>\nTests first, then we talk\.\n<\/remarks_you_already_made>/);
});

test('each personality is told to be itself', () => {
  for (const p of PS.PERSONAS) {
    const s = systemPrompt(p);
    assert.ok(s.startsWith(`You are ${p.label},`) && s.includes(p.voice) && s.includes(`at most ${p.words} words`), p.id);
  }
  assert.equal(new Set(PS.PERSONAS.map(systemPrompt)).size, PS.PERSONAS.length);
});

test("Claude's reply is tidied into one plain line; PASS and an empty reply say nothing", async () => {
  const sage = PS.persona('sage');
  assert.equal(tidy('  "A fine\n plan."  ', sage), 'A fine plan.');
  assert.equal(tidy('Sage: The **tests** come `first`.', sage), 'The tests come first.');
  assert.equal(tidy('“Quoted.”', sage), 'Quoted.');
  assert.equal(tidy("It's the developer's move.", sage), "It's the developer's move.", 'an apostrophe is not a quotation mark to strip');
  for (const nothing of ['PASS', 'pass.', '  Pass  ', '', null, undefined]) assert.equal(tidy(nothing, sage), '');
  const long = tidy('word '.repeat(100), sage);
  assert.ok(long.length <= 240 && long.endsWith('…'));
  const r = rig('zen', { reply: () => 'PASS' });
  await r.feed(prompt('Go'), ev('text', { text: 'Done.' }), end());
  assert.deepEqual([r.asked.length, r.said.length], [1, 0]);
});

test('events as log lines: plain words, sub-agents named as helpers, noise left out', () => {
  const line = (type, o) => describe(Object.assign({ type, agent: 'main' }, o));
  assert.equal(line('tool', { name: 'Grep', kind: '', target: '“postMessage” in .js files' }), 'Claude searched the code for “postMessage” in .js files');
  assert.equal(line('tool', { name: 'Agent', kind: '', target: 'Review the webview code' }), 'Claude handed a helper agent this job: Review the webview code');
  assert.equal(line('tool', { name: 'mcp__claude_ai_Gmail__search_threads', kind: '', target: 'invoices' }), 'Claude used the claude ai Gmail search threads tool on invoices');
  assert.equal(line('tool', { agent: 'a1', name: 'Read', kind: 'doc', target: 'notes.md' }), 'A helper agent opened the document notes.md');
  assert.equal(line('result', { name: 'Bash', ok: true, preview: 'done · 14 lines of output' }), 'That command: done · 14 lines of output');
  assert.equal(line('model', { name: 'Opus 5.5' }), 'Claude is running on the model Opus 5.5');
  for (const quiet of [line('result', { name: 'Read', ok: true, preview: '152 lines' }), line('thinking', { text: '' }), line('effort', { level: 'high' }),
    line('prompt', { agent: 'a1', text: 'brief' }), line('agentStart', {}), line('say', { text: 'x' })]) assert.equal(quiet, null);
  assert.ok(line('prompt', { text: 'x'.repeat(2000) }).length < 440, 'a long prompt is not clipped');
});

test('no key: it says so and stops asking until a key is added; other errors pause it for a while', async () => {
  let fail = new C.VoiceError('needs-key', 'no Claude API key or sign-in was found');
  const r = rig('gremlin', { reply: () => { if (fail) throw fail; return 'Back.'; } });
  await r.feed(prompt('Go'), ev('text', { text: 'Done.' }), end());
  assert.deepEqual([r.v.status().state, r.v.status().note], ['needs-key', 'no Claude API key or sign-in was found']);
  assert.equal(r.states.at(-1).state, 'needs-key', 'the views were not told');
  await r.feed(prompt('Again'), ev('text', { text: 'Done.' }), end());
  await r.wait(600000);
  assert.equal(r.asked.length, 1, 'kept calling the API without a key');
  fail = null;
  r.v.retry();
  assert.equal(r.v.status().state, 'on');
  await r.feed(prompt('Once more'), ev('text', { text: 'Done.' }), end());
  assert.equal(r.said.at(-1).text, 'Back.');

  for (const [kind, pause] of [['error', 60000], ['offline', 60000], ['busy', 120000]]) {
    let broken = true;
    const x = rig('gremlin', { reply: () => { if (broken) throw new C.VoiceError(kind, 'it broke'); return 'Fine now.'; } });
    await x.feed(prompt('Go'), ev('text', { text: 'Done.' }), end());
    assert.deepEqual([x.v.status().state, x.v.status().note], ['error', 'it broke'], kind);
    broken = false;
    await x.feed(prompt('Again'), ev('text', { text: 'Done.' }), end());
    await x.wait(pause - 5000);
    assert.equal(x.asked.length, 1, kind + ': asked again during the pause');
    await x.feed(prompt('And again'), ev('text', { text: 'Done.' }), end());
    await x.wait(6000);
    assert.equal(x.said.at(-1).text, 'Fine now.');
    assert.equal(x.v.status().state, 'on', kind + ': still marked as broken after it worked');
  }
});

test('picking a personality: its hello is a fixed line (no API call), and its own remarks start afresh', async () => {
  const r = rig('sage');
  await r.feed(prompt('Go'), ev('text', { text: 'Done.' }), end());
  assert.equal(r.v.said.length, 1);
  assert.equal(r.v.configure({ persona: PS.persona('sage'), on: true, model: '' }), false, 'the same personality is not a change');
  assert.equal(r.v.configure({ persona: PS.persona('hype'), on: true, model: '' }), true);
  assert.deepEqual(r.v.said, []);
  r.v.greet();
  assert.deepEqual([r.said.at(-1).why, r.said.at(-1).who, r.said.at(-1).text], ['hello', 'Hype', PS.persona('hype').hello]);
  assert.equal(r.asked.length, 1);
  assert.equal(r.v.status().every, 32);
});

// ---------- src/claude.js, against a stand-in for the SDK ----------
function fakeSdk(answer) {
  class AnthropicError extends Error {}
  class APIError extends AnthropicError { constructor(status, message) { super(message); this.status = status; } }
  class APIConnectionError extends APIError {}
  class AuthenticationError extends APIError {}
  class PermissionDeniedError extends APIError {}
  class RateLimitError extends APIError {}
  class CredentialsError extends AnthropicError {}
  const seen = { made: [], calls: [] };
  class Anthropic {
    constructor(opts) { seen.made.push(opts); this.beta = { messages: { create: async (params, opts2) => { seen.calls.push({ params, opts: opts2 }); return answer(params, Anthropic); } } }; }
  }
  Object.assign(Anthropic, { AnthropicError, APIError, APIConnectionError, AuthenticationError, PermissionDeniedError, RateLimitError, CredentialsError });
  return { Anthropic, seen };
}
const says = (...blocks) => ({ stop_reason: 'end_turn', content: blocks });

test('the API request: the chosen model at low effort, with the default refusal fallback; only text blocks are the remark', async () => {
  const { Anthropic, seen } = fakeSdk(() => says({ type: 'thinking', thinking: '' }, { type: 'text', text: 'Bold move.' }));
  const ask = C.makeAsk(async () => '', () => Anthropic);
  assert.equal(await ask({ system: 'SYS', user: 'USER', model: 'claude-haiku-5-5' }), 'Bold move.');
  const { params, opts } = seen.calls[0];
  assert.deepEqual(params, { model: 'claude-haiku-5-5', max_tokens: 4096, output_config: { effort: 'low' }, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    system: 'SYS', messages: [{ role: 'user', content: 'USER' }] });
  assert.ok(opts.timeout <= 60000 && opts.maxRetries <= 2, 'a remark should not hang or retry for long');
  assert.deepEqual(seen.made, [undefined], 'with no stored key, the SDK finds the credentials itself');
  await ask({ system: 'S', user: 'U', model: 'not-a-model' });
  assert.equal(seen.calls[1].params.model, C.DEFAULT_MODEL);
  assert.equal(seen.made.length, 1, 'a new client for every remark');
});

test('a stored key is used (and a changed one picked up); a refusal is silence', async () => {
  let key = 'sk-one';
  const { Anthropic, seen } = fakeSdk(() => ({ stop_reason: 'refusal', content: [{ type: 'text', text: 'I cannot.' }] }));
  const ask = C.makeAsk(async () => key, () => Anthropic);
  assert.equal(await ask({ system: 'S', user: 'U', model: C.DEFAULT_MODEL }), '');
  key = 'sk-two';
  await ask({ system: 'S', user: 'U', model: C.DEFAULT_MODEL });
  assert.deepEqual(seen.made, [{ apiKey: 'sk-one' }, { apiKey: 'sk-two' }]);
});

test('API failures become a reason the panel can show', async () => {
  const kindOf = async make => {
    const { Anthropic } = fakeSdk((p, A) => { throw make(A); });
    try { await C.makeAsk(async () => '', () => Anthropic)({ system: 'S', user: 'U', model: C.DEFAULT_MODEL }); }
    catch (e) { assert.ok(e instanceof C.VoiceError, String(e)); return e.kind; }
    assert.fail('did not throw');
  };
  assert.equal(await kindOf(A => new A.AuthenticationError(401, 'invalid x-api-key')), 'needs-key');
  assert.equal(await kindOf(A => new A.PermissionDeniedError(403, 'no')), 'needs-key');
  assert.equal(await kindOf(A => new A.CredentialsError('Could not resolve authentication method')), 'needs-key');
  assert.equal(await kindOf(A => new A.RateLimitError(429, 'slow down')), 'busy');
  assert.equal(await kindOf(A => new A.APIConnectionError(undefined, 'Connection error.')), 'offline');
  assert.equal(await kindOf(A => new A.APIError(529, 'Overloaded')), 'error');
  // the SDK isn't installed (a copy of the extension without node_modules)
  await assert.rejects(C.makeAsk(async () => '', () => { throw new Error("Cannot find module '@anthropic-ai/sdk'"); })({ system: 'S', user: 'U', model: '' }),
    e => e instanceof C.VoiceError && e.kind === 'needs-install');
  // anything that isn't the SDK's own error is a bug: it is not swallowed
  const { Anthropic } = fakeSdk(() => { throw new TypeError('boom'); });
  await assert.rejects(C.makeAsk(async () => '', () => Anthropic)({ system: 'S', user: 'U', model: '' }), TypeError);
});

test("a refused ANTHROPIC_API_KEY doesn't hide a working sign-in: the request is sent again with the sign-in, which is kept", async () => {
  const env = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sk-old-key';
  try {
    // the fake API refuses a client made the default way (it reads the environment's key) and accepts one told not to
    const { Anthropic, seen } = fakeSdk((p, A) => { if (seen.made.at(-1) === undefined) throw new A.AuthenticationError(401, 'invalid x-api-key'); return says({ type: 'text', text: 'Signed in.' }); });
    const ask = C.makeAsk(async () => '', () => Anthropic);
    assert.equal(await ask({ system: 'S', user: 'U', model: C.DEFAULT_MODEL }), 'Signed in.');
    assert.deepEqual(seen.made, [undefined, { apiKey: null }]);
    assert.equal(await ask({ system: 'S', user: 'U', model: C.DEFAULT_MODEL }), 'Signed in.');
    assert.deepEqual([seen.made.length, seen.calls.length], [2, 3], 'the refused key was tried again');
    // no sign-in to fall back on: it is the refused key that is reported
    const none = fakeSdk((p, A) => { throw none.seen.made.at(-1) === undefined ? new A.AuthenticationError(401, 'invalid x-api-key') : new A.CredentialsError('no credentials'); });
    await assert.rejects(C.makeAsk(async () => '', () => none.Anthropic)({ system: 'S', user: 'U', model: '' }), e => e.kind === 'needs-key' && /did not accept/.test(e.message));
    // a key the user stored is theirs to fix: no detour
    const own = fakeSdk((p, A) => { throw new A.AuthenticationError(401, 'invalid x-api-key'); });
    await assert.rejects(C.makeAsk(async () => 'sk-stored', () => own.Anthropic)({ system: 'S', user: 'U', model: '' }), e => e.kind === 'needs-key');
    assert.deepEqual(own.seen.made, [{ apiKey: 'sk-stored' }]);
  } finally { if (env === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = env; }
});
