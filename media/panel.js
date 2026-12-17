/* Claude Thinking Visualizer: the webview. Turns transcript events into tv-kit scenes.
   Events (from src/transcript.js): prompt, thinking, text, tool, result, agentStart, agentEnd, turnEnd, interrupt.
   Plus `say` (from src/voice.js, live only): the personality's report of what Claude thought and did (it stands in for the thoughts marked `told`).
   Layout, top to bottom: chat stream (your prompts, Claude's thoughts and replies, the personality's reports) ·
   Claude hexagon (its personality's stats to its left, its status to its right) ·
   sub-agent row(s) · tool windows (the terminal, then the documents being read) · tool-card grid.
   Slots are sticky: a card, document or sub-agent keeps its slot while others come and go. */
(function () {
  'use strict';
  var vscode = acquireVsCodeApi();
  var $ = function (id) { return document.getElementById(id); };
  var stage = $('stage'), tl = $('timeline');
  var saved = vscode.getState() || {};
  var SUB_COLORS = ['#f29bc1', '#8ea2ff', '#ffb454', '#56d4a8', '#7fd1ff', '#ff8f70', '#c3e88d'];
  // The stage fills the panel. Claude sits at its vertical center (higher only if the sub-agents and cards below
  // need the room, but never above HEX_MIN). The chat fills everything above Claude, from the very top of the stage
  // down to TAIL_GAP above the hexagon, so old messages float up and leave off the top edge.
  // Sub-agent rows start ROW_OFF below the hexagon's top.
  // AG_COL / AG_ROW: a sub-agent's column and row, with room for its aura, 2-line name, model and 3-line activity.
  // The hexagon's size depends on the model (TV.setModel); S.ex is how much further than the plain hexagon it reaches,
  // and everything that hangs off it (chat, tail, name, status, the rows below) keeps that much more distance.
  var PAD = 12, CHAT_W = 560, TAIL_GAP = 42, HEX_MIN = 110, ROW_OFF = 74, AG_COL = 132, AG_ROW = 134, AG_LABEL = 44, CARD_W = 180, CARD_H = 56, CARD_GAP = 10, MAX_CARDS = 8;
  var HEX_REACH = 22;      // px from the plain 48px hexagon's center to its top point
  // the stats sheet left of the hexagon: its widest, the width from which stat names are written in full, and
  // the width below which there is no room for it at all
  var STATS_W = 150, STATS_FULL = 124, STATS_MIN = 58;
  // tool windows under Claude: one terminal shared by every shell command, and a sheet per document being read
  var TERM_W = 320, TERM_H = 100, DOC_W = 84, DOC_H = 104, DOC_GAP = 12, PROP_GAP = 12, MAX_DOCS = 4;
  var MIN_READ = 1600;     // ms a sheet stays up being read, even if the read took 20ms (divided by the replay speed)
  var TERM_IDLE = 25000;   // transcript ms without a shell command before the terminal is put away
  var AGENT_TOOLS = { Agent: 1, Task: 1 };
  // the tool-window kinds (event.kind, from src/plain.js): timeline glyph, accent, timeline title, status verb
  var LOOK = {
    terminal: { glyph: '❯', color: '#ff8f70', label: 'Terminal', verb: '' },
    doc: { glyph: '▤', color: '#7fd1ff', label: 'Document', verb: 'reading' },
    code: { glyph: '{}', color: '#c3e88d', label: 'Code file', verb: 'reading' },
    sheet: { glyph: '▦', color: '#56d4a8', label: 'Spreadsheet', verb: 'reading' },
    image: { glyph: '▣', color: '#f29bc1', label: 'Image', verb: 'looking at' },
    web: { glyph: '◎', color: '#8ea2ff', label: 'Web page', verb: 'reading' }
  };

  var S = null;            // the scene
  var mode = 'live';       // live | replay
  var R = { events: [], i: 0, playing: false, speed: +(saved.speed || 2), timer: null };

  // ---------- small helpers ----------
  function el(tag, cls, parent, text) { var d = document.createElement(tag); if (cls) d.className = cls; if (text != null) d.textContent = text; if (parent) parent.appendChild(d); return d; }
  function fmt(ms) {
    if (!(ms >= 0)) return '';
    if (ms < 1000) return Math.round(ms) + 'ms';
    if (ms < 60000) return (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + 's';
    return Math.floor(ms / 60000) + 'm ' + Math.round((ms % 60000) / 1000) + 's';
  }
  function short(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  // run fn once an animation promise settles, or right now while fast-forwarding (quiet)
  function after(p, fn) { if (TV.reduced()) fn(); else Promise.resolve(p).then(fn); }
  function firstFree(slots) { var i = 0; while (slots[i]) i++; return i; }

  function persona(name) {
    if (/^mcp__/.test(name)) {
      var parts = name.split('__'), server = (parts[1] || 'mcp').replace(/^claude_ai_/, '').replace(/^plugin_[^_]+_/, '').replace(/_/g, ' ');
      return { label: server + ' · ' + parts.slice(2).join(' ').replace(/_/g, ' '), p: { glyph: '⧉', accent: '#9ba2b4', verb: 'calling ' + server } };
    }
    var p = TV.PERSONAS[name] || { glyph: '⚙', accent: '#e5c07b', verb: 'working' };
    return { label: p.label || name, p: p };
  }

  // ---------- scene ----------
  function newScene() {
    stage.textContent = '';
    var chat = el('div', 'chat abs', stage), chatIn = el('div', 'chat-in', chat);
    // thought tail: three dots rising from Claude into the chat; they pulse upward while Claude is thinking
    var tail = [0, 1, 2].map(function (i) { var d = el('i', 'tail-dot abs', stage); d.style.animationDelay = (i * 0.18) + 's'; return d; });
    var hex = TV.hexNode(); hex.classList.add('abs'); stage.appendChild(hex);
    var name = el('div', 'hex-name abs', stage, 'Claude');
    var status = el('div', 'hex-status abs', stage, '');
    var stats = el('div', 'hex-stats abs', stage);     // the personality's five stats, like a character sheet beside it
    S = { chat: chat, chatIn: chatIn, tail: tail, stats: stats, pending: null, pendT: null, endMid: null,
      hexTop: HEX_MIN, row0: HEX_MIN + ROW_OFF, hex: hex, name: name, status: status, flowOn: false, model: null, effort: null, ex: 0,
      agents: {}, agentSlots: [], gone: {}, cards: {}, cardSlots: [], hidden: {}, tlItems: {}, thinkingLen: 0,
      term: null, termAway: null, docs: {}, docSlots: [], docRows: 0, typingN: 0,
      turnStart: 0, pill: null, colorIdx: 0, agentRows: 0, cardRows: 1, lastTs: 0 };
    TV.setHex(hex, { state: 'waiting' });            // nothing has happened yet: just look at the user
    drawStats();
    gliding = [];                                    // the old scene's pieces are gone; new ones start where they belong
    layout();
  }

  function colsFor(W, unit, gap) { return Math.max(1, Math.floor((W - 2 * PAD + gap) / (unit + gap))); }
  // slots in use, counting up to the last filled one (a gap left by a piece that went home still counts)
  function usedSlots(slots) { var n = slots.length; while (n && !slots[n - 1]) n--; return n; }
  function usedRows(slots, cols) { return Math.ceil(usedSlots(slots) / cols); }
  // Left edge of a row of pieces, centered under Claude for the columns in use: in a wide panel a lone card sits
  // below the hexagon, not at the far left of a mostly empty grid. Slots stay sticky; the row re-centers (gliding)
  // only when its last slot fills or empties.
  function rowLeft(W, cols, unit, gap, slots) {
    var n = Math.max(1, Math.min(cols, usedSlots(slots)));
    return Math.max(gap ? PAD : 0, (W - (n * (unit + gap) - gap)) / 2);
  }
  function agentPos(slot) {
    var W = stage.clientWidth, cols = colsFor(W, AG_COL, 0), x0 = rowLeft(W, cols, AG_COL, 0, S.agentSlots);
    return { x: x0 + (slot % cols) * AG_COL + AG_COL / 2, y: S.row0 + Math.floor(slot / cols) * AG_ROW };
  }
  // below the sub-agents: the terminal, then the document sheets, then the tool cards
  function propTop() { return S.agentRows ? S.row0 + S.agentRows * AG_ROW + 4 : S.row0; }
  function termSpace() { return !!(S.term || S.termAway); }        // a terminal on stage, or one on its way back in
  function sheetTop() { return propTop() + (termSpace() ? TERM_H + PROP_GAP : 0); }
  function sheetPos(slot) {
    var W = stage.clientWidth, cols = colsFor(W, DOC_W, DOC_GAP), x0 = rowLeft(W, cols, DOC_W, DOC_GAP, S.docSlots);
    return { x: x0 + (slot % cols) * (DOC_W + DOC_GAP), y: sheetTop() + Math.floor(slot / cols) * (DOC_H + DOC_GAP) };
  }
  function cardTop() { return sheetTop() + S.docRows * (DOC_H + DOC_GAP); }
  function cardPos(slot) {
    var W = stage.clientWidth, cols = colsFor(W, CARD_W, CARD_GAP), x0 = rowLeft(W, cols, CARD_W, CARD_GAP, S.cardSlots);
    return { x: x0 + (slot % cols) * (CARD_W + CARD_GAP), y: cardTop() + Math.floor(slot / cols) * (CARD_H + CARD_GAP) };
  }

  // ---------- gliding ----------
  // layout() decides where things go; glide() takes them there. Whatever is already on stage slides over GLIDE_MS
  // (Claude easing back to the center, cards closing a gap). New pieces, a new panel width, quiet replays and reduced
  // motion go straight there. Positions stay real left/top, so the edges and every center() the animations use agree
  // with what's on screen; each frame re-aims the edges.
  var GLIDE_MS = 520, gliding = [], glideRaf = 0;
  function setXY(e, x, y) { e.style.left = x + 'px'; e.style.top = y + 'px'; e._at = { x: x, y: y }; }
  function glide(e, x, y, jump) {
    if (e._tvFlying) return;                                       // on its way home (TV.returnTo): it flies straight
    if (!e._at || jump || TV.reduced()) { e._glide = null; setXY(e, x, y); return; }
    var to = e._glide ? e._glide.to : e._at;
    if (to.x === x && to.y === y) return;                          // already there, or on its way
    // from wherever it is right now, so a new target mid-glide just bends the path
    e._glide = { from: { x: e._at.x, y: e._at.y }, to: { x: x, y: y }, t0: performance.now() };
    if (gliding.indexOf(e) < 0) gliding.push(e);
    if (!glideRaf) glideRaf = requestAnimationFrame(glideFrame);
  }
  function ease(k) { return k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; }   // ease-in-out (cubic)
  function glideFrame(now) {
    glideRaf = 0;
    gliding = gliding.filter(function (e) {
      var g = e._glide;
      if (!g || !e.isConnected || e._tvFlying) return false;
      var k = Math.min(1, Math.max(0, (now - g.t0) / GLIDE_MS)), q = ease(k);
      setXY(e, g.from.x + (g.to.x - g.from.x) * q, g.from.y + (g.to.y - g.from.y) * q);
      if (k >= 1) e._glide = null;
      return k < 1;
    });
    if (S) { hang(); TV.reroute(stage); }
    if (gliding.length) glideRaf = requestAnimationFrame(glideFrame);
  }
  // what hangs off Claude follows the hexagon wherever it is right now (mid-glide too):
  // the chat above it (its bottom edge rides just above the tail), the tail dots, name, status and pill
  function hang() {
    var W = S.W, at = S.hex._at || { x: W / 2 - 24, y: S.hexTop }, cx = at.x + 24, hy = at.y, ex = S.ex;
    var cw = Math.min(W - 2 * PAD, CHAT_W), c = S.chat.style, chatH = Math.max(0, Math.round(hy - TAIL_GAP - ex));
    c.left = Math.round((W - cw) / 2) + 'px'; c.top = '0px'; c.width = cw + 'px'; c.height = chatH + 'px';
    S.chat.classList.toggle('full', S.chatIn.offsetHeight > chatH);   // a thin fade at the top edge once it spills over
    // tail: up and slightly left from the top of the hexagon; spaced so the dots never touch
    [[-11, -9, 6], [-19, -21, 8], [-22, -35, 11]].forEach(function (d, i) {
      var s = S.tail[i].style;
      s.left = (cx + d[0] - d[2] / 2) + 'px'; s.top = (hy + d[1] - ex - d[2] / 2) + 'px'; s.width = s.height = d[2] + 'px';
    });
    S.name.style.cssText = 'left:' + (cx - 80) + 'px;top:' + (hy + 50 + ex) + 'px;width:160px';
    S.status.style.cssText = 'left:' + (cx + 34 + ex) + 'px;top:' + (hy + 15) + 'px;width:' + Math.max(40, W - cx - 34 - ex - PAD) + 'px';
    if (S.pill) { S.pill.style.left = (cx + 34 + ex) + 'px'; S.pill.style.top = (hy + 10) + 'px'; }
    // the stats mirror the status: to the left of the hexagon, as wide as there is room for (full names from STATS_FULL)
    var sw = Math.min(STATS_W, Math.floor(cx - 34 - ex - PAD));
    // (50px tall, ending 2px above the hexagon's box: under a small model the name label comes up closer)
    S.stats.style.cssText = 'left:' + (cx - 34 - ex - sw) + 'px;top:' + (hy - 4) + 'px;width:' + Math.max(0, sw) + 'px';
    S.stats.classList.toggle('wide', sw >= STATS_FULL);
    S.stats.classList.toggle('none', sw < STATS_MIN);
  }

  // decide where everything goes, and send it there (gliding: see above)
  function layout() {
    if (!S) return;
    var W = stage.clientWidth, H = stage.clientHeight;
    var aRows = usedRows(S.agentSlots, colsFor(W, AG_COL, 0)), dRows = usedRows(S.docSlots, colsFor(W, DOC_W, DOC_GAP)), term = termSpace();
    // an empty card row is kept for the first card, unless a tool window already holds that space
    var cRows = Math.max(term || dRows ? 0 : 1, usedRows(S.cardSlots, colsFor(W, CARD_W, CARD_GAP)));
    // Claude at the vertical center; moved up only as far as the sub-agent rows, tool windows and cards below it need
    var below = ROW_OFF + S.ex + (aRows ? aRows * AG_ROW + 4 : 0) + (term ? TERM_H + PROP_GAP : 0) + dRows * (DOC_H + DOC_GAP) + cRows * (CARD_H + CARD_GAP) + 6;
    var hexTop = Math.max(HEX_MIN, Math.min(Math.round(H / 2 - 24), H - below));
    // a new panel width: everything jumps (gliding would only trail behind a sidebar being dragged)
    var jump = W !== S.W;
    S.agentRows = aRows; S.cardRows = cRows; S.docRows = dRows; S.W = W; S.hexTop = hexTop; S.row0 = hexTop + ROW_OFF + S.ex;
    glide(S.hex, W / 2 - 24, hexTop, jump);
    hang();
    // by slot, not by the live maps: a finished card or sheet keeps its slot (and keeps moving with the layout)
    // while it glows, until it takes off for home (glide ignores it from then on)
    Object.keys(S.agents).forEach(function (k) { placeAgent(S.agents[k], jump); });
    if (S.term) placeTerm(jump);
    S.docSlots.forEach(function (d) { if (d) placeSheet(d, jump); });
    S.cardSlots.forEach(function (c) { if (c) placeCard(c, jump); });
    // (no stage height to set: it fills the panel; in a very short panel it scrolls to whatever sits below)
    TV.reroute(stage);
  }
  function placeAgent(a, jump) {
    var p = agentPos(a.slot);
    glide(a.hex, p.x - 18, p.y, jump);
    glide(a.lab, p.x - AG_COL / 2 + 4, p.y + AG_LABEL, jump);
    a.lab.style.width = (AG_COL - 8) + 'px';
    a.nameEl.style.color = a.color;
  }
  function placeCard(c, jump) { var p = cardPos(c.slot); glide(c.el, p.x, p.y, jump); }
  window.addEventListener('resize', function () { layout(); });
  // the stage's height also changes without a window resize: timeline opened/closed, replay controls shown
  if (window.ResizeObserver) new ResizeObserver(function () { layout(); }).observe(stage);

  function parentHex(key) { return key && key !== 'main' && S.agents[key] ? S.agents[key].hex : S.hex; }
  function setMain(state) { TV.setHex(S.hex, { state: state, thinkingLen: S.thinkingLen, spawned: Object.keys(S.agents).length > 0 }); }
  // "Claude is thinking": the tail dots pulse upward
  function flow(on) { S.flowOn = on; S.tail.forEach(function (d) { d.classList.toggle('on', !!on); }); }
  // ---------- chat stream: your prompts, Claude's thoughts and replies, newest at the bottom ----------
  // one or two whole sentences that fit in max chars. fromEnd: the latest ones (where a thought has got to);
  // otherwise the first ones (a reply's or prompt's lead). Markdown and code blocks are dropped.
  // Claude's words as plain text on one line: code blocks, list markers and markdown symbols dropped
  function plainText(text) {
    return String(text || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
      .replace(/[`*#>|]+/g, '').replace(/\s+/g, ' ').trim();
  }
  function gist(text, max, fromEnd) {
    var t = plainText(text);
    if (t.length <= max) return t;
    var parts = (t.match(/[^.!?]+(?:[.!?]+["'”’)\]]*|$)/g) || [t]).map(function (s) { return s.trim(); }).filter(Boolean);
    var out;
    if (fromEnd) {
      out = parts.pop();
      while (parts.length && out.length + 1 + parts[parts.length - 1].length <= max) out = parts.pop() + ' ' + out;
      if (out.length > max) out = '…' + out.slice(out.length - max + 1).replace(/^\S*\s/, '');
    } else {
      out = parts.shift();
      while (parts.length && out.length + 1 + parts[0].length <= max) out += ' ' + parts.shift();
      if (out.length > max) out = out.slice(0, max - 1).replace(/\s\S*$/, '') + '…';
    }
    return out;
  }
  var CHAT_KEEP = 12;                                   // older messages are well above the fade by then
  // kind: user | thought | reply | pending (Claude thinking, no text yet: animated dots, replaced by what comes next)
  //   | say (the personality's report of what Claude thought and did: the hexagon talking, under the personality's name)
  function chatAdd(kind, text) {
    // characters per line: a report's bubble is wider than the others (92% of the chat, not 82%: see panel.css)
    var cpl = Math.max(18, Math.floor((Math.min(stage.clientWidth - 2 * PAD, CHAT_W) * (kind === 'say' ? 0.92 : 0.82) - 30) / 6.4));
    var t = kind === 'pending' ? '' : gist(text, cpl * (kind === 'say' ? 6 : 3), kind === 'thought');    // ~3 lines (a report: 6); CSS clamps as a backstop
    if (kind !== 'pending' && !t) return null;
    // whatever comes next takes the place of the thinking dots (a report too: with the dots under it, a long one would
    // not fit above Claude in a narrow panel; they come back under it when Claude's next thought starts)
    chatUnpend(true);
    var before = S.chatIn.offsetHeight;
    var m = el('div', 'msg ' + kind, null);
    S.chatIn.appendChild(m);
    if (kind === 'pending') {
      el('span', 'dots', m).innerHTML = '<i></i><i></i><i></i>';
      S.pendT = el('span', 'pend-t', m, ''); S.pending = m;
    } else setText(el('div', 'msg-t', m), t);
    while (S.chatIn.childElementCount > CHAT_KEEP) S.chatIn.removeChild(S.chatIn.firstChild);
    tailUpdate(); layout();
    if (!TV.reduced()) {
      // the chat's height is fixed, so everything above floats up by exactly the new message's height
      var shift = S.chatIn.offsetHeight - before;
      if (shift > 0) S.chatIn.animate([{ transform: 'translateY(' + shift + 'px)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
      m.animate([{ opacity: 0, transform: 'translateY(10px) scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.34,1.4,.64,1)' });
    }
    return m;
  }
  // Claude is thinking but there's no text to show (or not yet): one dots bubble, updated in place
  function chatPending(label) {
    if (!S.pending) chatAdd('pending');
    S.pendT.textContent = label || '';
  }
  function chatUnpend(quietly) {
    if (!S.pending) return;
    S.pending.remove(); S.pending = null; S.pendT = null;
    if (!quietly) { tailUpdate(); layout(); }
  }
  // a new prompt: what came before is history
  function chatAgeOut() { [].forEach.call(S.chatIn.children, function (m) { m.classList.add('old'); }); }
  // the tail links Claude to its latest bubble while a turn is on
  function tailUpdate() {
    var last = S.chatIn.lastElementChild, show = !!last && !last.classList.contains('user') && !S.turnOver;
    S.tail.forEach(function (d) { d.classList.toggle('show', show); });
  }
  // the personality reports: a bubble of its own, a little bounce, and a line in the timeline
  function say(ev) {
    var m = chatAdd('say', ev.text);
    if (!m) return;
    m.dataset.who = (ev.glyph ? ev.glyph + ' ' : '') + (ev.who || '');
    m.title = ev.text;
    TV.windUp(S.hex);
    tlAdd(ev, { glyph: ev.glyph || '◈', color: TV.ACCENT, status: 'say', title: ev.who || 'Voice', detail: ev.text, body: ev.text });
  }
  function status(text) { S.status.textContent = text || ''; }
  function clearPill() { if (S.pill) { S.pill.remove(); S.pill = null; } }
  // Claude is generating its next step (between tool results and the next block)
  function busy() {
    // turn over: once the last background sub-agent has come home, go back to waiting for the user
    if (S.turnOver) { if (!Object.keys(S.agents).length) setMain('waiting'); return; }
    setMain('thinking'); flow(true); status('thinking…');
  }
  // main-agent tool calls still out: cards, documents being read, commands running in the terminal
  function pendingCards() { return Object.keys(S.cards).length + Object.keys(S.docs).length + (S.term ? S.term.running : 0); }

  // ---------- sub-agents ----------
  function ensureAgent(key, info) {
    info = info || {};
    var a = S.agents[key];
    if (a) { if (info.description && !a.desc) { a.desc = info.description; setText(a.nameEl, info.description); } return a; }
    var color = SUB_COLORS[S.colorIdx++ % SUB_COLORS.length];
    var hex = TV.hexNode({ agent: true, color: color }); hex.classList.add('abs'); stage.appendChild(hex);
    a = { key: key, hex: hex, color: color, parent: info.parent || 'main', desc: info.description || '', done: false, thinkingLen: 0,
      lab: el('div', 'ag-label abs', stage), slot: firstFree(S.agentSlots) };
    // name, model and activity stack in one label under the hexagon and wrap (CSS clamps them); hover shows the full text
    a.nameEl = setText(el('div', 'ag-name', a.lab), info.description || info.agentType || 'sub-agent');
    a.modelEl = el('div', 'ag-model', a.lab);        // filled in once its transcript says which model it runs on
    a.actEl = setText(el('div', 'ag-act', a.lab), 'starting…');
    S.agentSlots[a.slot] = a; S.agents[key] = a;
    layout();
    var from = parentHex(a.parent);
    TV.windUp(from); TV.burst(from, color);
    TV.popOut(hex, from, { delay: 200 });
    a.line = TV.edge(stage, from, hex, { delay: 200 });
    TV.setHex(hex, { state: 'thinking', thinkingLen: 300 });
    if (a.parent === 'main') TV.lookAt(S.hex, hex, { thinkingLen: S.thinkingLen });
    return a;
  }
  function setText(e, text) { e.textContent = text; e.title = text; return e; }
  // "Opus 5.5 · high" under Claude, and the same on a sub-agent's model line. A turn raised above the setting
  // reads "max (this turn)".
  function effortWords(ef) { return ef ? ef.level + (ef.base ? ' (this turn)' : '') : ''; }
  function nameLabel() {
    var m = S.model, ef = S.effort, n = S.name;
    n.textContent = m ? m.name : 'Claude';
    if (ef) el('span', 'hex-eff', n, ' · ' + effortWords(ef));
    n.title = S.hex.title = (m ? m.name + ' · ' + m.model : 'Claude') + (ef ? ' · ' + effortWords(ef) + ' effort' + (ef.base ? ' (setting: ' + ef.base + ')' : '') : '');
  }
  function agentModelLine(a) {
    var words = [a.modelName, effortWords(a.effort)].filter(Boolean).join(' · ');
    setText(a.modelEl, words);
    a.hex.title = words;
  }
  // 1.4k
  function fmtTokens(n) { return n < 1000 ? String(n) : n < 10000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : Math.round(n / 1000) + 'k'; }
  function agentAct(a, text, state) { setText(a.actEl, text); if (state) TV.setHex(a.hex, { state: state, thinkingLen: a.thinkingLen, gaze: [0, 1] }); }
  function finishAgent(a, ok) {
    if (a.done) return;
    a.done = true; S.gone[a.key] = 1;            // late events from this agent must not resurrect it
    TV.setHex(a.hex, { state: 'finished', thinkingLen: a.thinkingLen });
    if (a.line) TV.removeEdge(a.line, 1300);
    a.hex.style.borderRadius = '50%';            // returnTo's glow ring is a box-shadow: keep it round
    var to = parentHex(a.parent), labels = [a.lab];
    setText(a.actEl, ok === false ? 'failed' : 'done');
    after(TV.returnTo(a.hex, to, { ok: ok !== false }), function () {
      labels.forEach(function (x) { x.remove(); });
      S.agentSlots[a.slot] = null; delete S.agents[a.key];
      layout();
      if (a.parent === 'main' && !pendingCards() && !Object.keys(S.agents).length) busy();
    });
  }

  // ---------- tool cards (main agent's own calls) ----------
  function spawnCard(ev) {
    if (Object.keys(S.cards).length >= MAX_CARDS) { S.hidden[ev.id] = 1; return; }
    var per = persona(ev.name);
    // short targets (file names, patterns) fit on the card's name line; long ones stay in the status line
    var card = TV.worker(ev.target && ev.target.length <= 18 && !/^mcp__/.test(ev.name) ? per.label + ' ' + ev.target : per.label, per.p);
    card.classList.add('abs');
    card.dataset.verb = (per.p.verb + ' ' + (ev.target || '')).trim();
    card.title = per.label + (ev.target ? ': ' + ev.target : '');
    stage.appendChild(card);
    var c = { id: ev.id, el: card, ts: ev.ts, slot: firstFree(S.cardSlots), done: false };
    S.cardSlots[c.slot] = c; S.cards[ev.id] = c;
    layout();
    TV.windUp(S.hex); TV.burst(S.hex);
    TV.popOut(card, S.hex, { delay: 200 });
    c.line = TV.edge(stage, S.hex, card, { delay: 200 });
    TV.setWorker(card, { status: 'running' });
    if (!TV.reduced()) setTimeout(function () { if (card.isConnected) TV.pulse(S.hex, card, { color: per.p.accent }); }, 450);
    TV.lookAt(S.hex, card, { thinkingLen: S.thinkingLen });
    flow(false);
    status(card.dataset.verb);
  }
  function finishCard(c, ev) {
    c.done = true;
    TV.setWorker(c.el, { status: ev.ok ? 'done' : 'error', preview: ev.preview, exec: fmt(ev.ts - c.ts) });
    if (c.line) TV.removeEdge(c.line, 1300);
    delete S.cards[c.id];
    after(TV.returnTo(c.el, S.hex, { ok: ev.ok }), function () {
      if (S.cardSlots[c.slot] === c) S.cardSlots[c.slot] = null;
      layout();
      if (!pendingCards() && !liveAgents()) busy();
      else { var k = Object.keys(S.cards)[0]; if (k) TV.lookAt(S.hex, S.cards[k].el, { thinkingLen: S.thinkingLen }); }
    });
  }
  function liveAgents() { return Object.keys(S.agents).filter(function (k) { return !S.agents[k].done && S.agents[k].parent === 'main'; }).length; }

  // ---------- tool windows: the terminal, and the documents Claude reads ----------
  // Claude's eyes: typing beats reading (it's brief); pictures get looked around rather than read line by line
  function activity() {
    var ds = Object.keys(S.docs).map(function (k) { return S.docs[k]; });
    TV.setActivity(S.hex, S.typingN > 0 ? 'typing' : !ds.length ? '' :
      ds.every(function (d) { return d.kind === 'image'; }) ? 'viewing' : 'reading');
  }
  // One terminal for every shell command: it pops out for the first one and stays while commands keep coming.
  // It's put away when the turn ends, or once TERM_IDLE of transcript time passes without one (see apply).
  function ensureTerm() {
    if (S.term) return S.term;
    var el = TV.terminal('Terminal'); el.classList.add('abs'); stage.appendChild(el);
    S.term = { el: el, lines: {}, running: 0, lastTs: 0, line: null };
    layout();
    TV.windUp(S.hex); TV.burst(S.hex, LOOK.terminal.color);
    TV.popOut(el, S.hex, { delay: 150 });
    S.term.line = TV.edge(stage, S.hex, el, { delay: 150 });
    return S.term;
  }
  function placeTerm(jump) {
    var W = stage.clientWidth, w = Math.min(TERM_W, W - 2 * PAD);
    S.term.el.style.width = w + 'px';
    glide(S.term.el, Math.round((W - w) / 2), propTop(), jump);
  }
  // Claude types the command's goal (plain words, from src/plain.js): eyes on the keys, keystrokes flying to the cursor
  function termRun(ev) {
    var tm = ensureTerm(), scene = S, ln = TV.termLine(tm.el, ev.target || 'Run a command');
    ln.ts = ev.ts; tm.lines[ev.id] = ln; tm.running++; tm.lastTs = ev.ts;
    flow(false); status(ev.target);
    TV.lookAt(S.hex, tm.el, { thinkingLen: S.thinkingLen });
    S.typingN++; activity();
    if (!TV.reduced()) for (var k = 0; k < Math.min(5, Math.ceil(ln.dur / 200)); k++) setTimeout(function () {
      if (S === scene && ln.el.classList.contains('typing')) TV.pulse(S.hex, ln.cursor, { color: LOOK.terminal.color, size: 4, duration: 240 });
    }, 120 + k * 200);
    after(ln.typed, function () { if (S !== scene) return; S.typingN = Math.max(0, S.typingN - 1); activity(); });
  }
  // the outcome appears under the line once it's typed, and flows back to Claude
  function termDone(ev) {
    var tm = S.term, ln = tm.lines[ev.id], scene = S;
    delete tm.lines[ev.id]; tm.running = Math.max(0, tm.running - 1); tm.lastTs = ev.ts;
    after(ln.typed, function () {
      if (S !== scene) return;
      if (ln.el.isConnected) {                      // (a burst of commands can scroll an old line out of the window)
        TV.termResult(ln, ev.ok, (ev.preview || (ev.ok ? 'done' : 'ran into a problem')) + ' · ' + fmt(ev.ts - ln.ts), ev.bg ? '⟳' : null);
        TV.pulse(tm.el, S.hex, { color: ev.ok ? '#56d4a8' : '#ff6b7a', size: 7 });
        if (!ev.ok) TV.shake(S.hex, 150);
      }
      if (!pendingCards() && !liveAgents()) busy();
    });
  }
  // the terminal keeps its space (S.termAway) until it's back inside Claude, so Claude glides only after it lands
  function closeTerm() {
    var tm = S.term;
    if (!tm) return;
    S.term = null; S.termAway = tm; S.typingN = 0; activity();
    if (tm.line) TV.removeEdge(tm.line);
    after(TV.returnTo(tm.el, S.hex, { glow: false }), function () { if (S.termAway === tm) S.termAway = null; layout(); });
  }

  // A sheet per document: it pops out, Claude reads it (lines light up, eyes sweep along them), then it goes back in
  function docOpen(ev) {
    if (Object.keys(S.docs).length >= MAX_DOCS) return false;        // more at once: they get ordinary cards
    var look = LOOK[ev.kind], el = TV.docSheet(ev.kind, ev.target);
    el.classList.add('abs'); el.title = look.label + (ev.target ? ': ' + ev.target : '');
    stage.appendChild(el);
    var d = { id: ev.id, el: el, ts: ev.ts, kind: ev.kind, slot: firstFree(S.docSlots), shown: Date.now() };
    S.docSlots[d.slot] = d; S.docs[ev.id] = d;
    layout();
    TV.windUp(S.hex); TV.burst(S.hex, look.color);
    TV.popOut(el, S.hex, { delay: 150 });
    d.line = TV.edge(stage, S.hex, el, { delay: 150 });
    TV.lookAt(S.hex, el, { thinkingLen: S.thinkingLen });
    flow(false); status(look.verb + ' ' + (ev.target || ''));
    activity();
    return true;
  }
  function placeSheet(d, jump) { var p = sheetPos(d.slot); glide(d.el, p.x, p.y, jump); }
  // most reads take a few ms: the sheet stays up at least MIN_READ so you can see it being read
  function docDone(d, ev) {
    var scene = S, wait = TV.reduced() ? 0 : d.shown + MIN_READ / (mode === 'replay' ? R.speed : 1) - Date.now();
    if (wait <= 0) finishDoc(d, ev);
    else setTimeout(function () { if (S === scene && S.docs[d.id] === d) finishDoc(d, ev); }, wait);
  }
  function finishDoc(d, ev) {
    delete S.docs[d.id]; activity();
    // the footer says what it found: "312 lines" for files, "seen" for pictures (a page's raw text is never shown)
    TV.setDoc(d.el, ev.ok ? 'done' : 'error', ev.ok ? (d.kind === 'image' ? 'seen' : /^\d+ lines?$/.test(ev.preview || '') ? ev.preview : '') : '');
    if (d.line) TV.removeEdge(d.line, 1300);
    after(TV.returnTo(d.el, S.hex, { ok: ev.ok }), function () {
      if (S.docSlots[d.slot] === d) S.docSlots[d.slot] = null;
      layout();
      if (!pendingCards() && !liveAgents()) busy();
    });
  }

  // leftover cards (no result ever came) are cancelled, with the tool windows; with agentsToo, sub-agents are dropped as well
  function dropEverything(agentsToo) {
    Object.keys(S.cards).forEach(function (k) { var c = S.cards[k]; TV.setWorker(c.el, { status: 'notrun' }); if (c.line) TV.removeEdge(c.line); TV.cancel(c.el); S.cardSlots[c.slot] = null; });
    S.cards = {};
    Object.keys(S.docs).forEach(function (k) { var d = S.docs[k]; if (d.line) TV.removeEdge(d.line); TV.cancel(d.el); S.docSlots[d.slot] = null; });
    S.docs = {};
    if (S.term) { var tm = S.term; S.term = null; if (tm.line) TV.removeEdge(tm.line); TV.cancel(tm.el); }
    S.typingN = 0; activity();
    if (agentsToo) {
      Object.keys(S.agents).forEach(function (k) { var a = S.agents[k]; S.gone[k] = 1; if (a.line) TV.removeEdge(a.line); TV.cancel(a.hex); a.lab.remove(); });
      S.agents = {}; S.agentSlots = [];
    }
    layout();
  }

  // ---------- timeline ----------
  function tlAdd(ev, o) {
    var li = el('li', 'tl-item' + (ev.agent !== 'main' ? ' sub' : '') + (o.status ? ' ' + o.status : ''), null);
    li.dataset.i = ev._i;
    if (ev.agent !== 'main' && S.agents[ev.agent]) li.style.borderLeftColor = S.agents[ev.agent].color;
    var g = el('span', 'g', li, o.glyph || '·'); if (o.color) g.style.color = o.color;
    var tx = el('div', 'tx', li), t1 = el('div', 't1', tx);
    el('b', null, t1, o.title); if (o.detail) el('span', 'd', t1, ' ' + o.detail);
    var right = el('span', 'right', li);
    el('button', 'seek', right, '⤺').title = 'Replay from here';
    el('span', 'dur', right, o.dur || '');
    if (o.body) el('div', 'more', li, o.body);
    tl.appendChild(li);
    while (tl.childElementCount > 1500) tl.removeChild(tl.firstChild);
    tlCount();
    if (!TV.reduced() && (tl.scrollHeight - tl.scrollTop - tl.clientHeight < 80)) tl.scrollTop = tl.scrollHeight;
    return li;
  }
  function tlFinish(id, ev, extra) {
    var li = S.tlItems[id]; if (!li) return;
    li.classList.remove('pending'); li.classList.add(ev.ok === false ? 'err' : 'ok');
    var start = +li.dataset.ts; li.querySelector('.dur').textContent = fmt(ev.ts - start);
    var more = li.querySelector('.more') || el('div', 'more', li);
    more.textContent += '\n\n→ ' + (extra || ev.detail || ev.preview || '');
  }
  tl.addEventListener('click', function (e) {
    var li = e.target.closest('.tl-item'); if (!li) return;
    if (e.target.classList.contains('seek')) { seek(+li.dataset.i); return; }
    li.classList.toggle('open');
  });
  $('t-sub').checked = saved.showSub !== false;
  function applySubFilter() { tl.classList.toggle('hide-sub', !$('t-sub').checked); }
  $('t-sub').onchange = function () { applySubFilter(); saveState(); };

  // collapsed: the timeline shrinks to its header bar and the stage centers in the freed space (see panel.css)
  var tlOpen = saved.tlOpen !== false;
  function tlCount() { $('t-count').textContent = tl.childElementCount ? tl.childElementCount + ' steps' : ''; }
  function setTimeline(open) {
    tlOpen = open;
    document.body.classList.toggle('tl-collapsed', !open);
    $('t-toggle').setAttribute('aria-expanded', String(open));
    if (open) tl.scrollTop = tl.scrollHeight;     // items added while hidden: land on the newest
    layout();                                     // the stage changed height: Claude glides to its new center
  }
  $('t-toggle').onclick = function () { setTimeline(!tlOpen); saveState(); };
  applySubFilter();

  // ---------- personality ----------
  // Who the visualizer is being: its look (colors and face: TV.setLook), its five stats, and its voice. The choice is
  // a setting the extension owns; it is in the page from the start (data-boot) and then comes in `persona` messages.
  var P = { id: '', list: [], stats: [], voice: { on: true, state: 'on', note: '', every: 0 } };
  function who() { return P.list.filter(function (p) { return p.id === P.id; })[0] || P.list[0] || null; }
  function setPersona(m) {
    if (m.list) P.list = m.list;
    if (m.stats) P.stats = m.stats;
    if (m.voice) P.voice = m.voice;
    if (m.id) P.id = m.id;
    TV.setLook(P.id);
    drawPersona();
  }
  function voiceWords(v) {
    if (!v.on || v.state === 'off') return 'Voice muted';
    if (v.state === 'needs-key') return 'The voice needs a Claude API key';
    if (v.state === 'needs-install') return 'The voice needs its packages: run “npm run deploy”';
    if (v.state === 'error') return 'Voice paused: ' + (v.note || 'something went wrong');
    return 'Reports' + (v.every ? ' about every ' + v.every + 's' : '') + ' while Claude works';
  }
  // the five stats beside the hexagon: a short name (the full one where there's room), a bar and the number
  function drawStats() {
    var p = who(), box = S && S.stats;
    if (!p || !box) return;
    if (box.childElementCount !== P.stats.length) {
      box.textContent = '';
      P.stats.forEach(function (s) {
        var r = el('div', 'hs', box), k = el('span', 'k', r);
        r.title = s.label + ': ' + s.means;
        el('span', 'abbr', k, s.short || s.label.slice(0, 3)); el('span', 'full', k, s.label);
        el('i', null, el('span', 'meter', r)); el('span', 'v', r);
      });
    }
    // the bars slide to the new personality's numbers (CSS)
    P.stats.forEach(function (s, i) { var r = box.children[i], n = +p.stats[s.key] || 0; r.dataset.key = s.key; r.querySelector('i').style.width = n + '%'; r.querySelector('.v').textContent = n; });
  }
  // the choices scroll (three rows show at a time): keep the one that is picked in sight
  function showPicked() {
    var pick = $('p-pick'), b = pick.querySelector('[aria-checked="true"]');
    if (!b || !pick.clientHeight) return;                // (folded away: it is shown again when the picker opens)
    if (b.offsetTop < pick.scrollTop || b.offsetTop + b.offsetHeight > pick.scrollTop + pick.clientHeight) pick.scrollTop = b.offsetTop;
  }
  function drawPersona() {
    var p = who();
    if (!p) return;
    $('p-glyph').textContent = p.glyph; $('p-name').textContent = p.label; $('p-tag').textContent = p.tagline;
    var pick = $('p-pick'), v = P.voice;
    drawStats();
    if (pick.childElementCount !== P.list.length) {
      pick.textContent = '';
      P.list.forEach(function (x) { var b = el('button', 'p-chip', pick, x.glyph + ' ' + x.label); b.dataset.id = x.id; b.setAttribute('role', 'radio'); b.title = x.tagline; });
    }
    [].forEach.call(pick.children, function (b) { b.setAttribute('aria-checked', String(b.dataset.id === p.id)); });
    showPicked();
    $('p-voice').textContent = voiceWords(v);
    $('p-voice').parentNode.classList.toggle('warn', v.on && v.state !== 'on');
    $('p-key').hidden = !(v.on && v.state === 'needs-key');
    $('p-mute').textContent = v.on ? 'Mute' : 'Unmute'; $('p-mute').setAttribute('aria-pressed', String(!v.on));
  }
  // picking one shows right away; the extension saves it, tells every view, and has the new one say hello
  $('p-pick').onclick = function (e) {
    var b = e.target.closest('.p-chip');
    if (!b || b.dataset.id === P.id) return;
    setPersona({ id: b.dataset.id, voice: Object.assign({}, P.voice, { every: 0 }) });     // (its pace comes with the extension's answer)
    vscode.postMessage({ cmd: 'persona', id: b.dataset.id });
  };
  $('p-mute').onclick = function () {
    var on = !P.voice.on;
    setPersona({ voice: Object.assign({}, P.voice, { on: on, state: on ? 'on' : 'off', note: '' }) });
    vscode.postMessage({ cmd: 'voice', on: on });
  };
  $('p-key').onclick = function () { vscode.postMessage({ cmd: 'setKey' }); };
  // collapsed: just the bar that names the personality; the stage gets the room
  var pOpen = saved.pOpen !== false;
  function setPersonaOpen(open) {
    pOpen = open;
    document.body.classList.toggle('p-collapsed', !open);
    $('p-toggle').setAttribute('aria-expanded', String(open));
    if (open) showPicked();
    layout();
  }
  $('p-toggle').onclick = function () { setPersonaOpen(!pOpen); saveState(); };
  try { setPersona(JSON.parse(document.body.dataset.boot || '{}')); } catch (e) { console.error('[claude-viz] could not read the personality', e); }

  // ---------- events -> scene ----------
  // one bad event must not take the rest of its batch (or the scene) down with it
  function safeApply(ev) {
    try { apply(ev); } catch (e) { console.error('[claude-viz] could not apply ' + (ev && ev.type) + ' event', e, ev); }
  }
  function apply(ev) {
    if (ev.type === 'say') { say(ev); return; }        // not something Claude did: the scene and its clock are untouched
    S.lastTs = ev.ts || S.lastTs;
    // Claude has moved on from the shell for a while: put the terminal away. (Transcript time, not a timer,
    // so a replay or a seek ends up with the same scene as the live view did.)
    if (S.term && !S.term.running && ev.ts && ev.ts - S.term.lastTs > TERM_IDLE && ev.kind !== 'terminal') closeTerm();
    if (ev.agent !== 'main' && S.gone[ev.agent]) return;
    var sub = ev.agent !== 'main' && ev.type !== 'agentStart' ? ensureAgent(ev.agent) : null;
    // Claude working again with no prompt from you (e.g. answering a sub-agent's hand-back): that's a new turn too.
    // Not if it's more of the reply that just ended (same message id): that would start a turn that never ends.
    if (!sub && S.turnOver && (ev.type === 'thinking' || ev.type === 'text' || ev.type === 'tool') && !(ev.mid && ev.mid === S.endMid)) {
      S.turnOver = false; S.turnStart = ev.ts; clearPill();
    }
    switch (ev.type) {
      // the model this agent runs on: first seen, or changed (you ran /model). ev.tier: see TV.setModel
      case 'model': {
        if (sub) {                                         // sub-agents keep their size: the aura and a name line
          TV.setModel(sub.hex, ev.tier, { size: false });
          sub.modelName = ev.name; agentModelLine(sub);
          break;
        }
        var was = S.model;
        if (was && was.name === ev.name && was.tier === ev.tier) break;     // the same model under another id
        S.model = ev;
        S.ex = TV.setModel(S.hex, ev.tier) - HEX_REACH;
        nameLabel();
        layout();                                          // a bigger or smaller Claude: what's around it makes room
        if (was) {                                         // a switch mid-session: the hexagon grows or shrinks into it
          (ev.tier >= was.tier ? TV.burst : TV.absorb)(S.hex, TV.ACCENT);
          TV.popIn(S.name);
          tlAdd(ev, { glyph: '⬢', color: TV.ACCENT, title: 'Model', detail: 'Switched to ' + ev.name + ' (from ' + was.name + ')' });
        }
        break;
      }
      // how hard the agent is set to think (ev.rank: low 1 … max 5): Claude's pulse while it thinks (TV.setEffort), and
      // the level beside its name. A sub-agent's model line names its level.
      case 'effort': {
        if (sub) { sub.effort = ev; agentModelLine(sub); break; }
        var had = S.effort;
        S.effort = ev;
        S.ex = TV.setEffort(S.hex, ev.rank, { boost: !!ev.base }) - HEX_REACH;
        nameLabel();
        layout();                                          // the name is longer or shorter now
        if (had) {                                         // a change mid-session
          (ev.rank >= had.rank ? TV.burst : TV.absorb)(S.hex, TV.ACCENT);
          tlAdd(ev, { glyph: '◌', color: TV.ACCENT, title: 'Effort', detail: ev.base ? ev.level + ' for this turn (setting: ' + ev.base + ')'
            : had.base && had.base === ev.level ? 'back to ' + ev.level : had.level + ' → ' + ev.level });
        }
        break;
      }
      case 'prompt': {
        if (sub) break;
        dropEverything(); clearPill();
        S.turnOver = false; S.turnStart = ev.ts; S.thinkingLen = 0;
        chatAgeOut(); chatAdd('user', ev.text);
        busy(); chatPending('');                         // Claude starts thinking about it
        tlAdd(ev, { glyph: '❝', color: '#56d4a8', title: 'You', detail: short(ev.text, 140), body: ev.text });
        break;
      }
      case 'thinking': {
        var secs = ev.durMs ? ' · ' + fmt(ev.durMs) : '';
        // the glow grows with how much it has thought: the real token count where the transcript has it,
        // otherwise a guess from the text and the time it took
        var amount = ev.tokens || (ev.text || '').length + (ev.durMs || 0) / 20;
        if (sub) { sub.thinkingLen += amount; agentAct(sub, 'thinking' + secs, 'thinking'); break; }
        S.thinkingLen += amount;
        // told: the personality is about to retell this thought (src/voice.js), so the chat shows dots until its
        // report arrives; the thought as Claude wrote it is the Thought step in the timeline
        if (ev.text && !ev.told) chatAdd('thought', ev.text);          // every thought with text is its own bubble
        else chatPending(ev.durMs && !ev.told ? fmt(ev.durMs) : '');   // no text (updates/omitted modes), or retold: the dots bubble
        setMain('thinking'); flow(true); status('thinking' + secs);
        // how long, and how much it really thought ("2.5s · 1.4k tokens"): a high setting doesn't mean every thought is long
        if (ev.text || ev.durMs >= 2000 || ev.tokens >= 1000)
          tlAdd(ev, { glyph: '💭', color: TV.ACCENT, title: 'Thought', detail: ev.text ? short(plainText(ev.text), 160) : (ev.display === 'omitted' ? '(hidden)' : ''),
            dur: [ev.durMs ? fmt(ev.durMs) : '', ev.tokens ? fmtTokens(ev.tokens) + ' tokens' : ''].filter(Boolean).join(' · '), body: ev.text || '' });
        break;
      }
      case 'text': {
        if (sub) { agentAct(sub, 'writing', 'answering'); break; }
        chatAdd('reply', ev.text);
        flow(false); setMain('answering'); status('writing');
        // one line, as plain text (like the chat bubble); the full reply, as written, is in the step's details
        tlAdd(ev, { glyph: '✦', color: '#e7e9f0', title: 'Claude', detail: short(plainText(ev.text), 160), body: ev.text });
        break;
      }
      case 'tool': {
        if (!sub) chatUnpend();                            // Claude is acting now, not thinking
        var per = persona(ev.name), isAgent = AGENT_TOOLS[ev.name], look = LOOK[ev.kind];
        var li = tlAdd(ev, { glyph: isAgent ? '⬡' : look ? look.glyph : per.p.glyph, color: isAgent ? null : look ? look.color : per.p.accent,
          status: 'pending', title: isAgent ? 'Sub-agent' : look ? look.label : per.label, detail: ev.target, body: ev.detail });
        li.dataset.ts = ev.ts; S.tlItems[ev.id] = li;
        if (isAgent) {
          var a = ensureAgent(ev.id, { description: ev.target, parent: ev.agent });
          li.querySelector('.g').style.color = a.color;
          if (!sub) { flow(false); status('delegating: ' + ev.target); }
        } else if (sub) {
          // sub-agents are too small for tool windows: their activity line says it ("❯ Run the tests", "▤ reading notes.md")
          agentAct(sub, look ? look.glyph + ' ' + (look.verb ? look.verb + ' ' : '') + ev.target : per.p.glyph + ' ' + per.label + (ev.target ? ': ' + ev.target : ''), 'watching');
          TV.pulse(sub.hex, sub.actEl, { color: sub.color, size: 7 });
        } else if (ev.kind === 'terminal') termRun(ev);
        else if (!(look && docOpen(ev))) spawnCard(ev);
        break;
      }
      case 'result': {
        tlFinish(ev.id, ev);
        var ag = S.agents[ev.id];
        if (ag) { if (ev.async) agentAct(ag, 'working in background'); else finishAgent(ag, ev.ok); break; }
        if (sub) { agentAct(sub, (ev.ok ? '✓ ' : '✗ ') + (ev.preview || ''), 'thinking'); break; }
        var c = S.cards[ev.id];
        if (c) finishCard(c, ev);
        else if (S.docs[ev.id]) docDone(S.docs[ev.id], ev);
        else if (S.term && S.term.lines[ev.id]) termDone(ev);
        else if (S.hidden[ev.id]) { delete S.hidden[ev.id]; if (!pendingCards()) busy(); }
        break;
      }
      case 'agentStart': {
        var known = !!S.agents[ev.agent];
        var na = ensureAgent(ev.agent, { description: ev.description, agentType: ev.agentType, parent: ev.parent });
        if (!known && !ev.parentKnown) tlAdd(ev, { glyph: '⬡', color: na.color, title: 'Sub-agent', detail: ev.description || ev.agentType });
        break;
      }
      case 'agentEnd': if (sub) finishAgent(sub, true); break;
      case 'turnEnd':
      case 'interrupt': {
        if (sub) break;
        // interrupt: you stopped it · failed: an API error cut the turn short (its message is the last reply) · else done
        var bad = ev.type === 'interrupt', failed = !bad && !!ev.failed, red = bad || failed;
        var how = bad ? 'interrupted' : failed ? 'stopped by an error' : 'done';
        S.turnOver = true; S.endMid = ev.mid || null; flow(false);
        chatUnpend(); tailUpdate();                      // your turn: no more thinking dots, tail off
        if (bad) dropEverything(true);
        else closeTerm();                                 // turn's over: the terminal goes back in
        if (red) TV.shake(S.hex);
        // background sub-agents still out: keep an eye on them; otherwise look at you (busy() switches later)
        setMain(Object.keys(S.agents).length ? 'finished' : 'waiting'); status('');
        clearPill();
        S.pill = TV.pill(how + (S.turnStart ? ' · ' + fmt(ev.ts - S.turnStart) : ''));
        S.pill.classList.add('abs'); if (red) S.pill.classList.add('bad');
        stage.appendChild(S.pill); layout(); TV.popIn(S.pill);
        TV.absorb(S.hex, red ? '#ff6b7a' : '#56d4a8');
        tlAdd(ev, { glyph: bad ? '■' : failed ? '✗' : '✓', color: red ? '#ff6b7a' : '#56d4a8', title: how.charAt(0).toUpperCase() + how.slice(1),
          dur: S.turnStart ? fmt(ev.ts - S.turnStart) : '' });
        break;
      }
    }
  }

  // ---------- modes ----------
  function setHeader(m, session) {
    mode = m;
    var badge = $('mode'); badge.textContent = m; badge.className = 'mode ' + m;
    $('title').textContent = session ? (session.title || session.id) : 'Waiting for a Claude Code session…';
    $('title').title = session ? session.id : '';
    $('controls').hidden = m !== 'replay';
    document.body.classList.toggle('replaying', m === 'replay');
  }
  function rebuild(events, upTo) {
    newScene(); tl.textContent = ''; tlCount();
    TV.setQuiet(true);
    for (var j = 0; j < upTo; j++) { events[j]._i = j; safeApply(events[j]); }
    TV.setQuiet(false);
    tl.scrollTop = tl.scrollHeight;
  }
  var liveEvents = [];
  function goLive(msg) {
    stopReplay();
    setHeader('live', msg.session);
    liveEvents = msg.events || [];
    rebuild(liveEvents, liveEvents.length);
    if (!msg.session) chatAdd('reply', 'Start a Claude Code chat in this workspace and it will play out here.');
  }

  // replay
  function startReplay(msg) {
    stopReplay();
    setHeader('replay', msg.session);
    R.events = msg.events || []; R.i = 0;
    $('c-seek').max = R.events.length; $('c-speed').value = String(R.speed);
    rebuild(R.events, 0);
    play(true);
  }
  function stopReplay() { clearTimeout(R.timer); R.playing = false; }
  function play(on) { R.playing = on; $('c-play').textContent = on ? '⏸' : '▶'; clearTimeout(R.timer); if (on) { if (R.i >= R.events.length) seek(0); step(); } }
  function hold(ev) {          // how long an event deserves on screen (ms at 1x), so fast bursts stay readable
    switch (ev.type) {
      case 'thinking': return ev.text ? Math.min(3500, 700 + ev.text.length * 12) : 600;
      case 'text': return Math.min(3500, 700 + ev.text.length * 8);
      case 'prompt': return 1400;
      case 'tool': return 650;
      case 'result': return 500;
      case 'turnEnd': return 1500;
      case 'model': return ev.agent === 'main' ? 700 : 150;      // long enough to watch the hexagon change size
      case 'effort': return ev.agent === 'main' ? 500 : 150;
      default: return 150;
    }
  }
  function step() {
    if (!R.playing) return;
    if (R.i >= R.events.length) { play(false); return; }
    var ev = R.events[R.i]; ev._i = R.i;
    safeApply(ev); R.i++; showPos();
    var nx = R.events[R.i], gap = nx ? Math.max(0, nx.ts - ev.ts) : 0;
    gap = Math.max(Math.min(gap, 2500), nx && nx.agent !== ev.agent ? 120 : hold(ev));
    R.timer = setTimeout(step, gap / R.speed);
  }
  function seek(i) {
    if (mode !== 'replay') return;
    clearTimeout(R.timer);
    R.i = Math.max(0, Math.min(i, R.events.length));
    rebuild(R.events, R.i); showPos();
    if (R.playing) R.timer = setTimeout(step, 300);
  }
  function showPos() { $('c-seek').value = R.i; $('c-pos').textContent = R.i + ' / ' + R.events.length; }
  $('c-play').onclick = function () { play(!R.playing); };
  $('c-speed').onchange = function () { R.speed = +this.value; saveState(); };
  $('c-seek').oninput = function () { seek(+this.value); };
  $('c-live').onclick = function () { stopReplay(); vscode.postMessage({ cmd: 'live' }); };
  // Clear: the extension forgets what the live session has shown and sends an empty scene back (from a replay,
  // that also returns to the live view). New activity keeps appearing.
  $('b-clear').onclick = function () { stopReplay(); vscode.postMessage({ cmd: 'clear' }); };
  $('b-replay').onclick = function () { vscode.postMessage({ cmd: 'replayCurrent' }); };
  $('b-pick').onclick = function () { vscode.postMessage({ cmd: 'pick' }); };
  function saveState() { vscode.setState({ speed: R.speed, showSub: $('t-sub').checked, tlOpen: tlOpen, pOpen: pOpen }); }

  window.addEventListener('message', function (e) {
    var m = e.data;
    if (m.cmd === 'reset') { if (m.mode === 'replay') startReplay(m); else goLive(m); }
    else if (m.cmd === 'persona') setPersona(m);
    else if (m.cmd === 'live' && mode === 'live') {
      m.events.forEach(function (ev) { ev._i = liveEvents.length; liveEvents.push(ev); safeApply(ev); });
    }
  });

  newScene();
  setPersonaOpen(pOpen);
  setTimeline(tlOpen);
  vscode.postMessage({ cmd: 'ready' });
})();
