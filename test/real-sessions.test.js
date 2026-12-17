// Runs the parser over every real Claude Code transcript on this machine (~/.claude/projects), read-only.
// Nothing is copied or sent anywhere. Output is counts and plain-English goals only, never transcript text.
// Set CLAUDE_VIZ_SKIP_REAL=1 to skip.
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('../src/transcript');

const TYPES = new Set(['prompt', 'thinking', 'text', 'tool', 'result', 'agentStart', 'agentEnd', 'turnEnd', 'interrupt', 'model', 'effort']);
const SHELL = new Set(['Bash', 'PowerShell', 'Monitor']);
const OUTCOME = /^(done|ran into a problem|now running in the background|still going, so it moved to the background|stopped|stopped before it finished|now watching in the background|couldn't stop it)\b/;
const sessions = process.env.CLAUDE_VIZ_SKIP_REAL ? [] : T.allProjectDirs().flatMap(d => T.sessionsIn(d)).sort((a, b) => b.mtime - a.mtime);

function transcriptFiles(file) {
  const out = [file];
  (function walk(d) {
    let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/^agent-.*\.jsonl$/.test(e.name)) out.push(p); }
  })(path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents'));
  return out;
}
// every shell call's raw input, by tool-use id
function shellCalls(file) {
  const calls = new Map();
  for (const f of transcriptFiles(file)) for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!l.includes('"tool_use"')) continue;
    let o; try { o = JSON.parse(l); } catch { continue; }
    if (o.type !== 'assistant' || !o.message || !Array.isArray(o.message.content)) continue;
    for (const b of o.message.content) if (b.type === 'tool_use' && SHELL.has(b.name) && b.input)
      calls.set(b.id, { command: String(b.input.command || '').trim(), description: String(b.input.description || '').trim() });
  }
  return calls;
}

const translated = [];        // goals plain.js worked out for commands Claude gave no description
const stats = { sessions: 0, events: 0, tools: 0, unanswered: 0, unendedTurns: 0, shell: 0, undescribed: 0 };

describe('real transcripts on this machine', { skip: !sessions.length && 'no transcripts found (or CLAUDE_VIZ_SKIP_REAL is set)' }, () => {
  for (const s of sessions) {
    const mb = (fs.statSync(s.file).size / 1e6).toFixed(1);
    test(`${s.id.slice(0, 8)} · ${mb} MB · …${s.project.slice(-30)}`, () => {
      const t0 = Date.now();
      const evs = T.readSession(s.file);
      const ms = Date.now() - t0;
      assert.ok(ms < 20000, 'reading took ' + ms + 'ms');
      assert.equal(typeof T.sessionTitle(s.file), 'string');
      stats.sessions++; stats.events += evs.length;

      // well-formed, and in time order
      let prev = -Infinity;
      evs.forEach((e, i) => {
        assert.ok(TYPES.has(e.type), `event ${i}: unknown type ${e.type}`);
        assert.equal(typeof e.agent, 'string', `event ${i}: agent`);
        assert.ok(Number.isFinite(e.ts), `event ${i}: ts`);
        assert.ok(e.ts >= prev, `event ${i} (${e.type}) is out of time order`);
        prev = e.ts;
      });

      // every result answers a call that came before it
      const seen = new Set(), tools = evs.filter(e => e.type === 'tool');
      for (const e of evs) {
        if (e.type === 'tool') seen.add(e.id);
        if (e.type === 'result') assert.ok(seen.has(e.id), `a ${e.name || '?'} result arrives before (or without) its call`);
      }
      const answered = new Set(evs.filter(e => e.type === 'result').map(e => e.id));
      stats.tools += tools.length;
      stats.unanswered += tools.filter(e => !answered.has(e.id)).length;

      // every turn but the last ends (turnEnd or interrupt) before the next prompt
      let open = false;
      for (const e of evs) if (e.agent === 'main') {
        if (e.type === 'prompt') { if (open) stats.unendedTurns++; open = true; }
        else if (e.type === 'turnEnd' || e.type === 'interrupt') open = false;
      }

      // shell commands: the panel gets their goal and how they went, in plain words, never the raw command
      const calls = shellCalls(s.file);
      for (const e of evs) {
        const c = calls.get(e.id);
        if (!c) continue;
        const blob = JSON.stringify(e);
        if (c.command.length >= 12 && c.command !== c.description)
          assert.ok(!blob.includes(JSON.stringify(c.command).slice(1, -1)), `a raw command reached a ${e.type} event`);
        if (e.type === 'tool') {
          stats.shell++;
          assert.ok(e.target && e.target.length <= 160 && !/[\n\u0000]/.test(e.target), 'bad goal: ' + JSON.stringify(e.target));
          if (!c.description) { stats.undescribed++; translated.push(e.target); }
        }
        if (e.type === 'result') assert.match(e.detail, OUTCOME);
      }
    });
  }

  test('commands without a description still read as plain English', t => {
    t.diagnostic(`${stats.sessions} sessions, ${stats.events} events, ${stats.tools} tool calls (${stats.unanswered} never answered), ` +
      `${stats.unendedTurns} turns that never ended, ${stats.shell} shell calls (${stats.undescribed} without a description)`);
    const counts = {};
    for (const g of translated) counts[g] = (counts[g] || 0) + 1;
    for (const [g, k] of Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 40)) t.diagnostic(`${String(k).padStart(4)} × ${g}`);
    const odd = translated.filter(g => /^Use the “[\d$"'“(]/.test(g) || /\$\(|\|\||&&|\s;\s|[{}]/.test(g));
    assert.deepEqual([...new Set(odd)], [], 'goals that look like leftovers of the command');
  });
});
