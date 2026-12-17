// Reads Claude Code transcripts (~/.claude/projects/<project>/<session>.jsonl) and turns
// their records into a small event vocabulary the webview animates:
//   prompt, thinking, text, tool, result, agentStart, agentEnd, turnEnd, interrupt, model, effort
// Every event carries { agent, ts }. agent is 'main', or the toolUseId of the Agent call
// that spawned a sub-agent (looked up from the sub-agent's .meta.json).
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { StringDecoder } = require('string_decoder');
const P = require('./plain');
const M = require('./model');

const PROJECTS = path.join(os.homedir(), '.claude', 'projects');

// Claude Code names a project folder after its cwd with every non-alphanumeric char -> '-'
function encodeCwd(cwd) { return cwd.replace(/[^a-zA-Z0-9]/g, '-'); }

function projectDirsFor(folders) {
  let entries = [];
  try { entries = fs.readdirSync(PROJECTS); } catch { return []; }
  const wanted = new Set(folders.map(f => encodeCwd(f).toLowerCase()));
  return entries.filter(e => wanted.has(e.toLowerCase())).map(e => path.join(PROJECTS, e));
}

function allProjectDirs() {
  try { return fs.readdirSync(PROJECTS).map(e => path.join(PROJECTS, e)).filter(p => fs.statSync(p).isDirectory()); }
  catch { return []; }
}

function sessionsIn(dir) {
  let out = [];
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue;
      const p = path.join(dir, f);
      try { out.push({ file: p, id: f.slice(0, -6), mtime: fs.statSync(p).mtimeMs, project: path.basename(dir) }); } catch {}
    }
  } catch {}
  return out;
}

// title from the last ~96KB of the file (ai-title / custom-title / last-prompt records repeat as the session goes)
function sessionTitle(file) {
  try {
    const st = fs.statSync(file), len = Math.min(st.size, 96 * 1024), buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r'); fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd);
    let custom = '', ai = '', last = '';
    for (const l of buf.toString('utf8').split('\n')) {
      if (l.includes('"custom-title"')) { try { custom = JSON.parse(l).customTitle || custom; } catch {} }
      else if (l.includes('"ai-title"')) { try { ai = JSON.parse(l).aiTitle || ai; } catch {} }
      else if (l.includes('"last-prompt"')) { try { last = JSON.parse(l).lastPrompt || last; } catch {} }
    }
    return custom || ai || (last ? last.slice(0, 80) : '');
  } catch { return ''; }
}

// ---------- record -> events ----------
function short(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
// like short, but keeps line breaks: prompts and replies, whose structure (lists, paragraphs) the panel reads
function clip(s, n) { s = String(s == null ? '' : s).trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function base(p) { return p ? String(p).split(/[\\/]/).filter(Boolean).pop() : ''; }
// '1 file', '3 files'
function count(n, noun) { return n + ' ' + noun + (n === 1 ? '' : 's'); }

// one-line description of what a tool call is about. Shell commands, searches and documents are
// described by plain.js first (see parseRecord); this covers the rest.
function toolTarget(name, input) {
  input = input || {};
  if (P.isTerminal(name)) return '';           // never fall through to the raw command below
  switch (name) {
    case 'Read': case 'Write': case 'Edit': case 'MultiEdit': return base(input.file_path);
    case 'NotebookEdit': return base(input.notebook_path);
    // generous limits: the panel wraps these (sub-agent activity, timeline) and trims what it can't fit itself
    case 'WebSearch': return short(input.query, 160);
    case 'WebFetch': try { return new URL(input.url).hostname; } catch { return short(input.url, 40); }
    case 'Agent': case 'Task': return short(input.description || input.prompt, 160);
    case 'Skill': return short(input.skill, 40);
    case 'ToolSearch': return short(input.query, 40);
    case 'TodoWrite': return (input.todos || []).length + ' items';
    case 'AskUserQuestion': return short(((input.questions || [])[0] || {}).header || 'question', 40);
  }
  for (const v of Object.values(input)) if (typeof v === 'string' && v) return short(v, 50);
  return '';
}

function resultText(block) {
  const c = block.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map(x => x.type === 'text' ? x.text : x.type === 'image' ? '[image]' : '').join('\n');
  return '';
}

// results that would repeat a raw command: shell tools, and TaskStop (its result names the command it stopped)
function hidesOutput(name) { return P.isTerminal(name) || name === 'TaskStop'; }
// how a shell command went, in plain words (its raw output is never shown)
function shellOutcome(name, block, tur) {
  tur = tur && typeof tur === 'object' ? tur : {};
  if (name === 'TaskStop') return block.is_error ? "couldn't stop it" : 'stopped';
  if (tur.backgroundTaskId) return tur.timedOutAfterMs ? 'still going, so it moved to the background' : 'now running in the background';
  if (tur.interrupted) return 'stopped before it finished';
  if (block.is_error) return 'ran into a problem';
  if (name === 'Monitor') return 'now watching in the background';
  if (name === 'KillShell') return 'stopped';
  const out = typeof tur.stdout === 'string' ? tur.stdout + '\n' + (tur.stderr || '') : resultText(block);
  const n = out.split('\n').filter(l => l.trim()).length;
  return n ? 'done · ' + count(n, 'line') + ' of output' : 'done';
}

function resultPreview(name, block, tur) {
  if (hidesOutput(name)) return shellOutcome(name, block, tur);
  const txt = resultText(block);
  if (block.is_error) return short(txt.replace(/<\/?tool_use_error>/g, ''), 80);
  if (name === 'Read' && tur && tur.type === 'image') return 'image';
  if (name === 'Read' && !(tur && tur.file)) {          // sub-agent results carry no toolUseResult: count lines instead
    if (/^\s*\d+\t/.test(txt) || /^\s*1\s/.test(txt)) return count(txt.split('\n').filter(Boolean).length, 'line');
  }
  if (tur && typeof tur === 'object') {
    if (name === 'Read' && tur.file) return tur.file.numLines ? count(tur.file.numLines, 'line') : '? lines';
    if ((name === 'Bash' || name === 'PowerShell') && 'stdout' in tur) {
      const first = String(tur.stdout || tur.stderr || '').split('\n').find(l => l.trim());
      return short(first || 'no output', 60);
    }
    if ((name === 'Grep' || name === 'Glob') && tur.numFiles != null) return count(tur.numFiles, 'file');
    if ((name === 'Edit' || name === 'Write' || name === 'MultiEdit') && tur.filePath) return 'saved';
  }
  return short(txt, 60);
}

// per-file parse context: remembers tool names (for result previews) and which message ids ended a turn
function makeCtx(agent) { return { agent, tools: new Map(), sawFirstPrompt: false, done: false, lastTs: 0, pendingEnd: null, model: '', effort: '', tokMid: null }; }

// An `effort` event whenever an agent's effort level is first seen, and each time it changes. Every reply records
// it: `effort` (the setting) and `perTurnEffort` (this turn's, which can be raised for one turn). The level shown is
// the turn's; base is set only when the turn's level differs from the setting.
function effortEvent(ctx, o, ts) {
  const level = String(o.perTurnEffort || o.effort || ''), setting = String(o.effort || level);
  const key = level + '|' + setting;
  if (!level || key === ctx.effort) return [];
  ctx.effort = key;
  const ev = { type: 'effort', agent: ctx.agent, ts, level, rank: M.effortRank(level) };
  if (setting !== level) ev.base = setting;
  return [ev];
}
// the thinking tokens a reply used. A reply written as several records repeats its usage on each: count it once.
function thinkingTokens(ctx, m) {
  const t = m.usage && m.usage.output_tokens_details && m.usage.output_tokens_details.thinking_tokens;
  if (!t || ctx.tokMid === m.id) return 0;
  ctx.tokMid = m.id;
  return t;
}

// A `model` event whenever the model an agent runs on is first seen, and each time it changes (you ran /model).
// Two sources: the "model" attachment Claude Code writes right after your prompt (it has the display name, and is
// there before the reply), and the model named on every reply (always there: sub-agents, older transcripts).
function modelEvent(ctx, id, name, ts) {
  if (!id || id === '<synthetic>' || id === ctx.model) return [];      // <synthetic>: an API error message, not a model
  ctx.model = id;
  return [Object.assign({ type: 'model', agent: ctx.agent, ts }, M.describeModel(id, name))];
}

// One reply can be written as several records (thinking, then text), and every one of them says end_turn.
// So the end is held back until the reply is complete: the next user/assistant record with another message id,
// or the end of a read. Ending on the first record would put the reply text after the turn's end.
function flushEnd(ctx) {
  const p = ctx.pendingEnd;
  if (!p) return [];
  ctx.pendingEnd = null;
  if (ctx.agent !== 'main') return endAgent(ctx, p.ts);
  const ev = { type: 'turnEnd', agent: 'main', ts: p.ts, mid: p.id };
  if (p.failed) ev.failed = true;          // the turn was cut short by an API error, not finished
  return [ev];
}

// Sub-agents report back through one of these tools instead of ending with end_turn
// (SubagentHandback: Agent-tool sub-agents; StructuredOutput: workflow sub-agents).
// They are lifecycle signals, not cards.
const HANDBACKS = new Set(['SubagentHandback', 'StructuredOutput']);
function endAgent(ctx, ts) {
  if (ctx.agent === 'main' || ctx.done) return [];
  ctx.done = true;
  return [{ type: 'agentEnd', agent: ctx.agent, ts: ts || ctx.lastTs }];
}

function isSystemText(t) {
  t = t.trim();
  return !t || t.startsWith('<') || t.startsWith('Caveat:') || t.startsWith('[Request interrupted');
}

function parseRecord(o, ctx) {
  const out = [];
  const ts = Date.parse(o.timestamp || '') || 0, before = ctx.lastTs;
  if (ts) ctx.lastTs = ts;
  const agent = ctx.agent;
  if (o.type === 'attachment' && o.attachment && o.attachment.type === 'model' && o.attachment.identity) {
    const idn = o.attachment.identity;        // (an attachment's own timestamp can be stale: never go back in time)
    return modelEvent(ctx, idn.modelId, idn.marketingName, Math.max(ts, before));
  }
  if (ctx.pendingEnd && (o.type === 'user' || o.type === 'assistant') &&
      !(o.type === 'assistant' && o.message && o.message.id === ctx.pendingEnd.id)) out.push(...flushEnd(ctx));
  if (o.type === 'user' && o.message) {
    const c = o.message.content;
    if (Array.isArray(c) && c.some(b => b.type === 'tool_result')) {
      for (const b of c) if (b.type === 'tool_result') {
        const name = ctx.tools.get(b.tool_use_id) || '';
        if (agent !== 'main' && HANDBACKS.has(name)) continue;
        const tur = o.toolUseResult, preview = resultPreview(name, b, tur);
        const ev = { type: 'result', agent, ts, id: b.tool_use_id, name, ok: !b.is_error,
          preview, detail: hidesOutput(name) ? preview : short(resultText(b), 1200) };
        if ((name === 'Agent' || name === 'Task') && tur && tur.status === 'async_launched') ev.async = true;
        if (P.isTerminal(name) && tur && tur.backgroundTaskId) ev.bg = true;
        out.push(ev);
      }
      return out;
    }
    const texts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text) : [];
    // /model: its output is written the moment you run it ("Set model to `claude-fable-5-2`"), so the switch shows
    // right then instead of at your next prompt. Only a full id of a model we recognise counts; anything else
    // (an alias, "Default") waits for the model record that follows the next prompt.
    for (const t of texts) {
      const said = /<local-command-stdout>\s*Set model to ([^<]*)/.exec(t);
      if (!said) continue;
      const id = (said[1].replace(/\u001b\[[0-9;]*m/g, '').match(/[\w.:@-]*claude-[\w.:@[\]-]+/i) || [''])[0];
      if (M.describeModel(id).tier) out.push(...modelEvent(ctx, id, '', ts));
      return out;
    }
    if (texts.some(t => t.startsWith('[Request interrupted'))) { out.push({ type: 'interrupt', agent, ts }); return out; }
    if (o.isMeta) return out;
    const real = texts.filter(t => !isSystemText(t));
    if (!real.length) return out;
    // a sub-agent's first user message is the brief its parent wrote; the agentStart event covers it
    if (agent !== 'main' && !ctx.sawFirstPrompt) { ctx.sawFirstPrompt = true; return out; }
    ctx.sawFirstPrompt = true;
    out.push({ type: 'prompt', agent, ts, text: clip(real[real.length - 1], 2000) });
    return out;
  }
  if (o.type === 'assistant' && o.message && Array.isArray(o.message.content)) {
    const m = o.message;
    out.push(...modelEvent(ctx, m.model, '', ts));
    if (m.model !== '<synthetic>') out.push(...effortEvent(ctx, o, ts));
    for (const b of m.content) {
      if (b.type === 'thinking' || b.type === 'redacted_thinking') {
        const ev = { type: 'thinking', agent, ts, mid: m.id, text: (b.thinking || '').trim(), durMs: o.thinkingDurationMs || 0, display: o.thinkingDisplay || '' };
        const tokens = thinkingTokens(ctx, m);
        if (tokens) ev.tokens = tokens;           // how much it actually thought (whatever the display mode shows of it)
        out.push(ev);
      } else if (b.type === 'text' && b.text && b.text.trim()) {
        out.push({ type: 'text', agent, ts, mid: m.id, text: clip(b.text, 4000) });
      } else if (b.type === 'tool_use') {
        ctx.tools.set(b.id, b.name);
        if (agent !== 'main' && HANDBACKS.has(b.name)) { out.push(...endAgent(ctx, ts)); continue; }
        // kind: what the panel draws (terminal, or a document/code/sheet/image/web page being read).
        // Shell calls carry only their plain-English goal: the raw command stays here, in the extension host.
        const d = P.describe(b.name, b.input);
        out.push({ type: 'tool', agent, ts, mid: m.id, id: b.id, name: b.name, kind: d.kind,
          target: d.title || toolTarget(b.name, b.input),
          detail: d.kind === 'terminal' ? d.title : short(JSON.stringify(b.input || {}), 1200) });
      }
    }
    // An API error ends the turn too: Claude Code writes it as a synthetic reply (isApiErrorMessage) that stops on
    // "stop_sequence", never "end_turn".
    if (m.stop_reason === 'end_turn' || o.isApiErrorMessage) {
      const prev = ctx.pendingEnd && ctx.pendingEnd.id === m.id ? ctx.pendingEnd.ts : 0;
      ctx.pendingEnd = { id: m.id, ts: Math.max(ts, prev), failed: !!o.isApiErrorMessage };   // emitted by flushEnd, after the reply's last record
    }
  }
  return out;
}

// ---------- tailing ----------
class Tail {
  constructor(file, ctx, emit) { this.file = file; this.ctx = ctx; this.emit = emit; this.offset = 0; this.partial = ''; this.dec = new StringDecoder('utf8'); }
  poll() {
    let size;
    try { size = fs.statSync(this.file).size; } catch { return; }
    if (size < this.offset) { this.offset = 0; this.partial = ''; this.dec = new StringDecoder('utf8'); }   // file was rewritten
    if (size === this.offset) return;
    const len = size - this.offset, buf = Buffer.alloc(len);
    let fd;
    try { fd = fs.openSync(this.file, 'r'); fs.readSync(fd, buf, 0, len, this.offset); } catch { return; } finally { if (fd != null) fs.closeSync(fd); }
    this.offset = size;
    // the decoder holds back a character whose bytes are split across two reads (an emoji, a curly quote)
    const lines = (this.partial + this.dec.write(buf)).split('\n');
    this.partial = lines.pop();                                         // last piece may be half-written
    const evs = [];
    for (const l of lines) {
      if (!l.trim()) continue;
      let o; try { o = JSON.parse(l); } catch { continue; }
      evs.push(...parseRecord(o, this.ctx));
    }
    evs.push(...flushEnd(this.ctx));      // a reply's records are written together, so the end of a read completes it
    if (evs.length) this.emit(evs);
  }
}

// Events in the order they happened: by time; at the same instant an agentStart goes first, then the order they were read.
// (Sorts in place and returns the same array.)
function inTimeOrder(evs) {
  // agentStart's ts is the file's birth time; pin it just before the sub-agent's first event instead
  const firstTs = new Map();
  for (const e of evs) if (e.type !== 'agentStart' && e.agent !== 'main' && !firstTs.has(e.agent)) firstTs.set(e.agent, e.ts);
  for (const e of evs) if (e.type === 'agentStart' && firstTs.has(e.agent)) e.ts = firstTs.get(e.agent) - 1;
  const order = { agentStart: 0 };
  evs.forEach((e, i) => { e._i = i; });
  evs.sort((a, b) => (a.ts - b.ts) || ((order[a.type] ?? 1) - (order[b.type] ?? 1)) || (a._i - b._i));
  evs.forEach(e => { delete e._i; });
  return evs;
}

// Follows one session: the main transcript plus every sub-agent transcript that appears under it.
// Each poll() emits what it read as one batch, in time order. So the first poll of a session that already ran, or a
// poll that catches a sub-agent's last steps together with its parent's result, hands over the sub-agent's steps
// where they happened, not after everything the main transcript had to say.
class SessionWatch {
  constructor(file, emit) {
    this.file = file; this.emit = emit;
    this.subDir = path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents');
    this.batch = [];                      // what the current poll has read so far
    this.fwd = evs => { this.batch.push(...evs); };
    this.tails = [new Tail(file, makeCtx('main'), this.fwd)];
    this.known = new Set();
    this.keyByAgentId = new Map();        // sub-agent id (from its file name) -> event key, for parentAgentId
  }
  scanSubagents() {
    const found = [];
    const walk = d => { let es; try { es = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of es) { const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else if (/^agent-.*\.jsonl$/.test(e.name)) found.push(p); } };
    walk(this.subDir);
    // pass 1: register every new sub-agent's key, so a parent found in the same scan as its child resolves
    const fresh = [];
    for (const p of found) {
      if (this.known.has(p)) continue;
      this.known.add(p);
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(p.replace(/\.jsonl$/, '.meta.json'), 'utf8')); } catch {}
      const agentId = path.basename(p, '.jsonl').replace(/^agent-/, '');
      const key = meta.toolUseId || 'agent:' + agentId;
      this.keyByAgentId.set(agentId, key);
      fresh.push({ p, meta, key });
    }
    // pass 2: parents before children
    fresh.sort((a, b) => (a.meta.spawnDepth || 1) - (b.meta.spawnDepth || 1));
    for (const { p, meta, key } of fresh) {
      let ts = 0; try { ts = fs.statSync(p).birthtimeMs || 0; } catch {}
      // parent comes from the meta file, not event order: a parent's Agent call and its child's first
      // event can share a millisecond, and then sorting alone can't say which came first
      const parent = meta.parentAgentId ? this.keyByAgentId.get(meta.parentAgentId) : 'main';
      this.fwd([{ type: 'agentStart', agent: key, ts, agentType: meta.agentType || 'agent',
        description: meta.description || '', parentKnown: !!meta.toolUseId, parent }]);
      const tail = new Tail(p, makeCtx(key), this.fwd);
      tail.meta = p.replace(/\.jsonl$/, '.meta.json');
      this.tails.push(tail);
    }
  }
  // backup end signal: Claude Code sets "finished": true in the sub-agent's .meta.json
  checkFinished(t) {
    if (t.ctx.done || !t.meta) return;
    let meta; try { meta = JSON.parse(fs.readFileSync(t.meta, 'utf8')); } catch { return; }
    if (meta.finished) this.fwd(endAgent(t.ctx));
  }
  // main transcript first, so a parent's Agent call is read before its sub-agent's own events
  poll() {
    this.tails[0].poll(); this.scanSubagents();
    for (const t of this.tails.slice(1)) { t.poll(); this.checkFinished(t); }
    const evs = this.batch;
    this.batch = [];
    if (evs.length) this.emit(inTimeOrder(evs));
  }
}

// Whole session at once, sub-agents merged in by timestamp: used for replay.
function readSession(file) {
  const evs = [];
  const w = new SessionWatch(file, e => evs.push(...e));
  w.poll();                  // one poll reads everything, and hands it over in time order
  return evs;
}

module.exports = { PROJECTS, encodeCwd, projectDirsFor, allProjectDirs, sessionsIn, sessionTitle, parseRecord, SessionWatch, readSession, inTimeOrder, makeCtx };
