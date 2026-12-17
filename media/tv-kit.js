/* Thinking Visualizer kit: the pieces and their animations as flat functions on window.TV.
   No dependencies. Elements you animate must share one positioned container (position: relative). */
(function () {
  'use strict';
  var HEX = 'M-4.33,-19.50Q0.00,-22.00 4.33,-19.50L14.72,-13.50Q19.05,-11.00 19.05,-6.00L19.05,6.00Q19.05,11.00 14.72,13.50L4.33,19.50Q0.00,22.00 -4.33,19.50L-14.72,13.50Q-19.05,11.00 -19.05,6.00L-19.05,-6.00Q-19.05,-11.00 -14.72,-13.50Z';
  var OK = '86,212,168', BAD = '255,107,122';
  // the accent color of the look that is on (see LOOKS): as a CSS variable, so what is drawn with it follows a change of look
  var ACCENT = 'var(--tv-thinking)';
  var PERSONAS = {
    calculator: { glyph: '∑', accent: '#ffb454', verb: 'crunching numbers' },
    get_time: { glyph: '◷', accent: '#7fd1ff', verb: 'checking the clock' },
    slow_lookup: { glyph: '⌕', accent: '#c3e88d', verb: 'digging in the archive' },
    run_code: { glyph: '▷', accent: '#ff8f70', verb: 'running code' },
    web_search: { glyph: '◎', accent: '#8ea2ff', verb: 'searching the web' },
    // Claude Code's own tools (added for the VS Code visualizer)
    Read: { glyph: '▤', accent: '#7fd1ff', verb: 'reading' },
    Write: { glyph: '✎', accent: '#c3e88d', verb: 'writing' },
    Edit: { glyph: '✂', accent: '#c3e88d', verb: 'editing' },
    MultiEdit: { glyph: '✂', accent: '#c3e88d', verb: 'editing' },
    NotebookEdit: { glyph: '✂', accent: '#c3e88d', verb: 'editing notebook' },
    // label: the name people see (default: the tool's own name)
    Bash: { glyph: '❯', accent: '#ff8f70', verb: '', label: 'Terminal' },
    PowerShell: { glyph: '❯', accent: '#ff8f70', verb: '', label: 'Terminal' },
    Monitor: { glyph: '❯', accent: '#ff8f70', verb: '', label: 'Terminal' },
    Grep: { glyph: '⌕', accent: '#ffd580', verb: 'searching for', label: 'Search' },
    Glob: { glyph: '✱', accent: '#ffd580', verb: 'finding', label: 'Find files' },
    WebSearch: { glyph: '◎', accent: '#8ea2ff', verb: 'searching the web for', label: 'Web search' },
    WebFetch: { glyph: '⇣', accent: '#8ea2ff', verb: 'reading', label: 'Web page' },
    TodoWrite: { glyph: '☑', accent: '#b392f0', verb: 'planning', label: 'To-do list' },
    Skill: { glyph: '✦', accent: '#f29bc1', verb: 'loading skill' },
    ToolSearch: { glyph: '⌘', accent: '#9ba2b4', verb: 'looking up tools', label: 'Tool lookup' },
    AskUserQuestion: { glyph: '?', accent: '#56d4a8', verb: 'asking you', label: 'Question' },
    TaskStop: { glyph: '■', accent: '#9ba2b4', verb: '', label: 'Stop task' },
    Artifact: { glyph: '◩', accent: '#f29bc1', verb: 'publishing' },
    Workflow: { glyph: '⋔', accent: '#b392f0', verb: 'orchestrating' }
  };
  var FALLBACK = { glyph: '⚙', accent: '#e5c07b', verb: 'working' };

  // quiet: skip every animation (used to fast-forward a replay); state still changes.
  // CSS transitions too (the tv-quiet class): a scene rebuilt in one go must not fade out what it passed through,
  // like effort dots shown during a thought that ended long ago.
  var quiet = false;
  function setQuiet(q) {
    q = !!q;
    if (!q && quiet) void document.documentElement.offsetWidth;     // settle the rebuilt scene before transitions return
    quiet = q;
    document.documentElement.classList.toggle('tv-quiet', q);
  }
  function reduced() { return quiet || !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function div(cls, parent) { var d = document.createElement('div'); d.className = cls; if (parent) parent.appendChild(d); return d; }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  // center of el in the coordinates of layer (default: el's positioned container)
  // Uses layout position, so an element that is mid-animation still reports its resting slot.
  function docPos(el) {
    var x = 0, y = 0;
    for (var n = el; n; n = n.offsetParent) {
      x += n.offsetLeft; y += n.offsetTop;
      if (n.offsetParent) { x += n.offsetParent.clientLeft; y += n.offsetParent.clientTop; }
    }
    return { x: x, y: y };
  }
  function center(el, layer) {
    var a = docPos(el), b = docPos(layer || el.offsetParent || document.body);
    layer = layer || el.offsetParent || document.body;
    return { x: a.x - b.x - layer.clientLeft + el.offsetWidth / 2, y: a.y - b.y - layer.clientTop + el.offsetHeight / 2, w: el.offsetWidth, h: el.offsetHeight };
  }
  function anim(el, frames, opts) {
    if (reduced()) return { finished: Promise.resolve() };
    return el.animate(frames, opts);
  }

  // ---------- looks: one per personality (src/personas.js) ----------
  // A look is a set of colors (tv-kit.css: body[data-look="…"]) and what the orchestrator's face wears, drawn here in
  // the hexagon's own units (its box is 48 across, centered on 0,0; the eyes sit at x ±7.5, y -1).
  // Every orchestrator hexagon carries all of them; CSS shows the one whose look is on.
  var LOOKS = {
    // half-moon reading glasses
    sage: '<path class="s" d="M-13.2,.6a5.7,5.7 0 0 0 11.4,0M1.8,.6a5.7,5.7 0 0 0 11.4,0M-1.8,.6q1.8,-1.7 3.6,0"/>',
    // a big smile, rosy cheeks, and sparkles that twinkle
    hype: '<path class="s" d="M-5,8.3q5,4.6 10,0"/><circle class="c" cx="-13" cy="6" r="2"/><circle class="c" cx="13" cy="6" r="2"/>' +
      '<path class="star" d="M17,-22.5l1.3,3.2 3.2,1.3 -3.2,1.3 -1.3,3.2 -1.3,-3.2 -3.2,-1.3 3.2,-1.3z"/>' +
      '<path class="star b" d="M-18.5,-13l.9,2.1 2.1,.9 -2.1,.9 -.9,2.1 -.9,-2.1 -2.1,-.9 2.1,-.9z"/>',
    // heavy eyelids, one eyebrow raised, a flat mouth
    skeptic: '<path class="lid" d="M-13,-7.2h11v4.4h-11zM2,-7.2h11v2.6h-11z"/><path class="s" d="M-12.5,-8.6L-3,-7.4M3,-10.4L12.5,-12.6M-4.5,9.6h7l2.4,-1.3"/>',
    // horns and a zigzag grin (its eyes are two sizes: tv-kit.css)
    gremlin: '<path class="a" d="M-15,-13.5L-19.5,-24L-8.5,-17.5zM15,-13.5L19.5,-24L8.5,-17.5z"/><path class="s" d="M-7,8L-4.7,11L-2.3,8L0,11L2.3,8L4.7,11L7,8"/>',
    // a small smile, a dot on the brow and a faint halo (its eyes are half closed: tv-kit.css)
    zen: '<path class="s" d="M-4,9q4,2.6 8,0"/><circle class="a" cx="0" cy="-11.5" r="1.5"/><path class="s halo" d="M-9,-25.5q9,-4 18,0"/>',
    // a fedora pulled low over the eyes (crown, band, brim) and a wry mouth
    detective: '<path class="hat" d="M-11.5,-12C-11.5,-22 -9,-26.5 -4.5,-26.5Q0,-24.5 4.5,-26.5C9,-26.5 11.5,-22 11.5,-12z"/>' +
      '<path class="a" d="M-11.5,-16.4Q0,-19 11.5,-16.4L11.5,-13Q0,-15.6 -11.5,-13z"/>' +
      '<path class="hat" d="M-22,-9.5Q0,-17 22,-9.5Q0,-6.5 -22,-9.5z"/><path class="s" d="M-4,9.8q3.4,1.5 7.4,-.9"/>',
    // a bandana knotted at the side, a patch over one eye on a strap, and a crooked grin
    captain: '<path class="a" d="M-18.6,-11.2L-14.72,-13.5L-4.33,-19.5Q0,-22 4.33,-19.5L14.72,-13.5L18.6,-11.2Q0,-8.2 -18.6,-11.2zM18,-12l6,-3.2l-1.4,4.4zM18,-11.4l5.2,3l-4.4,1.4z"/>' +
      '<circle class="dk" cx="-8" cy="-14.6" r="1"/><circle class="dk" cx="0" cy="-16.6" r="1"/><circle class="dk" cx="8" cy="-14.6" r="1"/>' +
      '<path class="s" d="M-15.5,-9.6L2.4,-5.4M12.6,-4.6L18.4,-2.6"/><path class="patch" d="M2.2,-6h10.6v5.2q0,5 -5.3,5q-5.3,0 -5.3,-5z"/>' +
      '<path class="s" d="M-5.5,9q4.5,3.4 10,-.8"/>',
    // an antenna with a light that blinks, a visor round the eyes, bolts, and a speaker grille for a mouth
    robot: '<path class="s" d="M0,-21.6v-6"/><circle class="a lamp" cx="0" cy="-29.6" r="2.1"/>' +
      '<rect class="s vis" x="-14.6" y="-8.6" width="29.2" height="15.2" rx="2.6"/><circle class="a" cx="-16.9" cy="-1" r="1.2"/><circle class="a" cx="16.9" cy="-1" r="1.2"/>' +
      '<path class="s" d="M-6,9.2h12v4h-12zM-3,9.2v4M0,9.2v4M3,9.2v4"/>',
    // grey hair in a bun with two knitting needles through it, round gold glasses, a smile and rosy cheeks
    nana: '<path class="s" d="M-6.6,-30.4L5.4,-19.6M6.6,-30.4L-5.4,-19.6"/><circle class="hair" cx="0" cy="-24" r="5.2"/>' +
      '<path class="hair" d="M-17.4,-11.9L-14.72,-13.5L-4.33,-19.5Q0,-22 4.33,-19.5L14.72,-13.5L17.4,-11.9Q8,-15.6 0,-15.8Q-8,-15.6 -17.4,-11.9z"/>' +
      '<circle class="gold" cx="-7.5" cy="-1" r="6.8"/><circle class="gold" cx="7.5" cy="-1" r="6.8"/><path class="gold" d="M-.9,-2.4q.9,-1 1.8,0"/>' +
      '<path class="s" d="M-4,9.4q4,3 8,0"/><circle class="c" cx="-14" cy="7" r="1.8"/><circle class="c" cx="14" cy="7" r="1.8"/>',
    // eyebrows tilted up in the middle, a wobbly mouth, and a drop of sweat that keeps falling (its pupils are small: tv-kit.css)
    worrier: '<path class="s" d="M-12.8,-8L-3.4,-11.6M3.4,-11.6L12.8,-8M-6,10.4q1.5,-2.2 3,0t3,0t3,0t3,0"/>' +
      '<path class="drop" d="M17.2,-19q2.5,3.6 2.5,5.1a2.5,2.5 0 0 1 -5,0q0,-1.5 2.5,-5.1z"/>',
    // a sheet: straight sides down to a scalloped hem, and a round mouth (its eyes are hollow: tv-kit.css)
    ghost: '<path class="sheet" d="M-19.05,5V20.6q3.175,5 6.35,0q3.175,5 6.35,0q3.175,5 6.35,0q3.175,5 6.35,0q3.175,5 6.35,0q3.175,5 6.35,0V5"/>' +
      '<ellipse class="dk" cx="0" cy="11.6" rx="2.6" ry="3.3"/>',
    // scowling eyebrows, a monocle on a chain, a mustache curled up at the ends over a smirk, and a high collar
    villain: '<path class="a" d="M-18.6,10.6L-24,-1.5L-13.6,13.6zM18.6,10.6L24,-1.5L13.6,13.6z"/>' +
      '<path class="s" d="M-13.4,-12.4L-3.2,-8.8M3.2,-8.8L13.4,-12.4"/><circle class="gold" cx="7.5" cy="-1" r="7"/><path class="gold thin" d="M13.6,2.6q3.6,5.6 1.8,11.4"/>' +
      '<path class="tash" d="M0,7C-3,11 -9,10.5 -11.5,4.5C-9,7.6 -4.5,6.6 0,5.8C4.5,6.6 9,7.6 11.5,4.5C9,10.5 3,11 0,7z"/><path class="s" d="M-2.6,13.2q2.6,1.5 5.6,-.5"/>',
    // a tall white mitre with a gold band and stripe, and a gentle smile
    pope: '<path class="mitre" d="M-9.4,-15.4V-21.5Q-9.4,-26 0,-31.5Q9.4,-26 9.4,-21.5V-15.4Q0,-18 -9.4,-15.4z"/>' +
      '<path class="gold" d="M-9.4,-18.6Q0,-21.2 9.4,-18.6M0,-30.6V-20"/><path class="s" d="M-4.5,9.2q4.5,3 9,0"/>'
  };
  function faces() { return Object.keys(LOOKS).map(function (k) { return '<g class="tv-acc tv-acc-' + k + '">' + LOOKS[k] + '</g>'; }).join(''); }
  // turn a look on (id: a key of LOOKS; anything else: the first one)
  function setLook(id) { document.body.dataset.look = LOOKS[id] ? id : Object.keys(LOOKS)[0]; }

  // ---------- hexagon: orchestrator, or sub-agent with {agent: true, color} ----------
  function hexNode(opts) {
    opts = opts || {};
    var el = div('tv-hex' + (opts.agent ? ' tv-hex--agent' : ''));
    if (opts.color) el.style.setProperty('--tv-c', opts.color);
    var eye = function (x) { return '<g class="tv-eye ' + (x < 0 ? 'l' : 'r') + '"><ellipse cx="' + x + '" cy="-1" rx="5" ry="5.6"/><circle cx="' + x + '" cy="-1" r="2.4"/></g>'; };
    // rank rings (see setModel): hidden until the node is given a model tier that wears them
    var rings = RING_K.map(function (k, i) { return '<path class="tv-hex-ring r' + (i + 1) + '" d="' + hexPath(k) + '"/>'; }).join('') +
      '<path class="tv-hex-spark" pathLength="100" d="' + hexPath(RING_K[RING_K.length - 1]) + '"/>';
    el.innerHTML = '<div class="tv-hex-glow"></div><svg viewBox="-24 -24 48 48" aria-hidden="true">' + rings +
      '<path class="tv-hex-pulse" d="' + HEX + '"/><path class="tv-hex-body" d="' + HEX + '"/>' +
      (opts.face === false ? '<text class="tv-hex-glyph" text-anchor="middle" dominant-baseline="central">◆</text>' : eye(-7.5) + eye(7.5) + (opts.agent ? '' : faces())) + '</svg>' +
      '<div class="tv-hex-orbit"></div>';       // effort dots (see setEffort)
    setHex(el, { state: 'idle' });
    return el;
  }
  // s: { state: thinking|watching|answering|idle|finished|waiting, thinkingLen, gaze: [dx, dy], spawned }
  // waiting: nothing to do until the user speaks. No pulse or glow; it looks straight out at you and blinks now and then.
  function setHex(el, s) {
    var st = s.state || 'idle', k = el.classList.contains('tv-hex--agent') ? 0.73 : 1;
    el.classList.toggle('current', st !== 'finished' && st !== 'waiting');
    el.classList.toggle('active', st === 'thinking' || st === 'answering');
    el.classList.toggle('thinking', st === 'thinking');
    el.classList.toggle('finished', st === 'finished');
    el.classList.toggle('waiting', st === 'waiting');
    var extra = st === 'waiting' ? 0 : Math.min(18, 18 * Math.sqrt(Math.max(0, s.thinkingLen || 0) / 4000));   // glow grows with thinking
    el.style.setProperty('--tv-glow', ((22 + extra) * 2 * k).toFixed(1) + 'px');
    var g = [0, 0];
    if (st === 'thinking') g = [0, -1.4];
    else if (st === 'answering') g = [0, 2];
    else if (st === 'finished') g = [0, s.spawned ? 1.6 : 0];
    else if (st === 'watching' && s.gaze) { var m = Math.hypot(s.gaze[0], s.gaze[1]) || 1; g = [s.gaze[0] / m * 2, s.gaze[1] / m * 2]; }
    el.style.setProperty('--tv-px', g[0].toFixed(2) + 'px');
    el.style.setProperty('--tv-py', g[1].toFixed(2) + 'px');
  }
  // ---------- model tiers: a bigger model is a bigger hexagon wearing more rank rings ----------
  // tier: 0 unknown (the plain hexagon) · 1 Haiku · 2 Sonnet · 3 Opus · 4 Fable (from src/model.js)
  var MODEL_LOOK = [{ scale: 1, rings: 0 }, { scale: .83, rings: 0 }, { scale: 1, rings: 1 }, { scale: 1.12, rings: 2 }, { scale: 1.25, rings: 3 }];
  var RING_K = [1.16, 1.3, 1.44];                  // each ring: the hexagon's outline, this many times its size
  function hexPath(k) { return HEX.replace(/-?\d+\.\d+/g, function (n) { return (n * k).toFixed(2); }); }
  // Draw el as a model of this tier. The size change animates (CSS), except while quiet / reduced motion.
  // opts.size === false: keep the node's size and only add the rings (sub-agents: their row has no room to grow).
  // Size is the CSS `scale` property, so the layout box (and every center() the animations aim at) stays put, and
  // it composes with the transform animations (windUp, shake). Returns how far the drawing now reaches from its
  // center, in px, so the caller can make room around it.
  function setModel(el, tier, opts) {
    tier = MODEL_LOOK[tier] ? +tier : 0;
    var look = MODEL_LOOK[tier], scale = opts && opts.size === false ? 1 : look.scale, snap = reduced();
    if (snap) el.classList.add('tv-snap');
    el.dataset.tier = tier;
    el.style.setProperty('--tv-scale', scale);
    if (snap) { void el.offsetWidth; el.classList.remove('tv-snap'); }
    return fit(el);
  }

  // ---------- effort: dots orbiting the hexagon while it thinks, one per level (low 1 … max 5) ----------
  // They circle just outside the outermost ring, so a bigger model's orbit is wider. rank 0: no dots.
  // opts.boost: this turn's level was raised above the setting (the dots burn brighter).
  var ORBIT_GAP = 5, DOT = 3.5;
  function setEffort(el, rank, opts) {
    rank = Math.max(0, Math.min(5, +rank || 0));
    var orbit = el.querySelector('.tv-hex-orbit');
    if (orbit && +el.dataset.effort !== rank) {
      orbit.innerHTML = '';
      for (var i = 0; i < rank; i++) { var d = document.createElement('i'); d.style.setProperty('--a', (360 / rank * i) + 'deg'); orbit.appendChild(d); }
    }
    el.dataset.effort = rank;
    el.classList.toggle('boost', !!(opts && opts.boost));
    return fit(el);
  }
  // Sizes the orbit to the hexagon and its rings, and returns how far the drawing reaches from its center, in px
  // (rings, and the effort orbit when there is one), so the caller can make room around it.
  function fit(el) {
    var look = MODEL_LOOK[+el.dataset.tier || 0] || MODEL_LOOK[0], k = parseFloat(el.style.getPropertyValue('--tv-scale')) || 1;
    var base = (el.classList.contains('tv-hex--agent') ? 36 : 48) / 48 * 22;       // the hexagon is 44 of its box's 48 units tall
    var r = base * (look.rings ? RING_K[look.rings - 1] : 1), orbitR = r + ORBIT_GAP + DOT / 2;
    el.style.setProperty('--tv-orbit-r', orbitR.toFixed(1) + 'px');
    if (+el.dataset.effort) r = orbitR + DOT / 2;
    return Math.round(r * k);
  }

  // point a node's eyes at another element
  function lookAt(el, target, extra) {
    var a = center(el, document.body), b = center(target, document.body);
    setHex(el, Object.assign({ state: 'watching', gaze: [b.x - a.x, b.y - a.y] }, extra || {}));
  }

  // ---------- tool card ----------
  function worker(name, persona) {
    var p = Object.assign({}, FALLBACK, PERSONAS[name] || {}, persona || {});
    var el = div('tv-worker');
    el.style.setProperty('--tv-accent', p.accent);
    el.dataset.verb = p.verb;
    el.innerHTML = '<div class="tv-worker-badge"><span></span><div class="tv-worker-orbit"></div></div>' +
      '<div class="tv-worker-text"><div class="tv-worker-name"></div><div class="tv-worker-status"></div></div>' +
      '<div class="tv-worker-bar"><i></i></div>';
    el.querySelector('span').textContent = p.glyph;
    el.querySelector('.tv-worker-name').textContent = name;
    setWorker(el, { status: 'streaming' });
    return el;
  }
  // s: { status: streaming|queued|running|done|error|notrun, preview, exec, bar (0-100) }
  function setWorker(el, s) {
    ['streaming', 'queued', 'running', 'done', 'error', 'notrun'].forEach(function (c) { el.classList.toggle(c, c === s.status); });
    var pv = String(s.preview || '').replace(/\s+/g, ' ').trim();
    if (pv.length > 15) pv = pv.slice(0, 14) + '…';
    var ex = s.exec || '';
    el.querySelector('.tv-worker-status').textContent = {
      streaming: 'preparing input…', queued: 'queued', running: el.dataset.verb + '…',
      done: (pv ? pv + ' · ' : '') + ex, error: 'error · ' + ex, notrun: 'not run'
    }[s.status] || '';
    el.querySelector('.tv-worker-bar i').style.width = Math.max(2, Math.min(100, s.bar == null ? 100 : s.bar)) + '%';
  }

  // ---------- animations ----------
  // child appears out of parent: parent's center, tiny -> child's own slot, with overshoot
  function popOut(el, fromEl, opts) {
    opts = opts || {};
    var a = center(el, document.body), b = center(fromEl, document.body);
    return anim(el, [
      { transform: 'translate(' + (b.x - a.x) + 'px,' + (b.y - a.y) + 'px) scale(.15)', opacity: 0 },
      { transform: 'none', opacity: 1 }
    ], { duration: 560, delay: opts.delay || 0, easing: 'cubic-bezier(.34,1.56,.64,1)', fill: 'backwards' });
  }
  // glow green (or red), fly back into parent, vanish; parent takes it in. Resolves when done.
  // opts.glow === false: no verdict, just tuck it away (a tool window being put back)
  function returnTo(el, toEl, opts) {
    opts = opts || {};
    var rgb = opts.ok === false ? BAD : OK;
    if (reduced()) { el.remove(); return Promise.resolve(); }
    // aimed when it sets off, not when asked: the target may have moved (glided) while this one glowed.
    // el._tvFlying tells a layout to stop moving it: the flight is relative to where it stands now.
    function fly(frames, duration) {
      if (!el.isConnected) return Promise.resolve();
      el._tvFlying = true;
      var a = center(el, document.body), b = center(toEl, document.body), to = 'translate(' + (b.x - a.x) + 'px,' + (b.y - a.y) + 'px)';
      return el.animate(frames(to), { duration: duration, easing: 'cubic-bezier(.55,0,.75,.35)', fill: 'forwards' }).finished.then(function () { el.remove(); });
    }
    if (opts.glow === false) {
      return fly(function (to) { return [{ transform: 'none', opacity: 1 }, { transform: to + ' scale(.12)', opacity: 0 }]; }, 520);
    }
    var on = '0 0 0 2px rgba(' + rgb + ',.9), 0 0 22px 6px rgba(' + rgb + ',.55)', off = '0 0 0 0 rgba(' + rgb + ',0)';
    el.animate([{ boxShadow: off }, { boxShadow: on, offset: .2 }, { boxShadow: '0 0 0 2px rgba(' + rgb + ',.5), 0 0 14px 3px rgba(' + rgb + ',.3)', offset: .45 },
      { boxShadow: on, offset: .65 }, { boxShadow: '0 0 18px 4px rgba(' + rgb + ',.6)' }], { duration: 800, fill: 'forwards' });
    if (opts.ok === false) shake(toEl, 1300);
    return wait(750).then(function () {
      if (!el.isConnected) return;
      absorb(toEl, 'rgb(' + rgb + ')', 500);          // the parent takes it in as it arrives
      return fly(function (to) {
        return [{ transform: 'none', opacity: 1 }, { transform: 'translate(0,4px) scale(1.04)', opacity: 1, offset: .15 }, { transform: to + ' scale(.15)', opacity: 0 }];
      }, 600);
    });
  }
  function ring(el, color, frames, opts) {
    if (reduced()) return;
    var layer = el.offsetParent || document.body, c = center(el, layer), r = div('tv-fx', layer);
    r.style.cssText += 'left:' + (c.x - 26) + 'px;top:' + (c.y - 26) + 'px;width:52px;height:52px;border:2px solid ' + color + ';opacity:0';
    r.animate(frames, opts).finished.then(function () { r.remove(); });
  }
  // ring pushing outward from a node: it is making something
  function burst(el, color) {
    ring(el, color || ACCENT, [{ transform: 'scale(.5)', opacity: .95 }, { transform: 'scale(2.8)', opacity: 0 }], { duration: 700, easing: 'ease-out' });
  }
  // ring closing in on a node: it is taking something in
  function absorb(el, color, delay) {
    ring(el, color || 'rgb(' + OK + ')', [{ transform: 'scale(2.4)', opacity: 0 }, { transform: 'scale(1)', opacity: .95, offset: .55 }, { transform: 'scale(.5)', opacity: 0 }],
      { duration: 480, delay: delay || 0, easing: 'ease-out' });
  }
  // a dot (or a text chip, with opts.label) travelling from one element to another
  function pulse(fromEl, toEl, opts) {
    opts = opts || {};
    if (reduced()) return Promise.resolve();
    var layer = fromEl.offsetParent || document.body, a = center(fromEl, layer), b = center(toEl, layer);
    var size = opts.size || 10, color = opts.color || ACCENT, d = div('tv-fx', layer);
    d.style.cssText += 'left:' + a.x + 'px;top:' + a.y + 'px;translate:-50% -50%;background:' + color + ';box-shadow:0 0 12px ' + color + ';opacity:0;';
    if (opts.label) { d.textContent = opts.label; d.style.cssText += 'padding:3px 9px;border-radius:11px;color:#0e1016;font:700 11px/16px ui-monospace,Menlo,monospace;white-space:nowrap;'; }
    else d.style.cssText += 'width:' + size + 'px;height:' + size + 'px;';
    return d.animate([{ transform: 'translate(0,0)', opacity: 0 }, { opacity: 1, offset: .1 }, { opacity: 1, offset: .9 },
      { transform: 'translate(' + (b.x - a.x) + 'px,' + (b.y - a.y) + 'px)', opacity: 0 }],
      { duration: opts.duration || 540, delay: opts.delay || 0, easing: 'ease-in-out' }).finished.then(function () { d.remove(); });
  }
  // flinch
  function shake(el, delay) {
    return anim(el, [{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)', offset: .15 }, { transform: 'translateX(5px)', offset: .3 },
      { transform: 'translateX(-4px)', offset: .45 }, { transform: 'translateX(3px)', offset: .6 }, { transform: 'translateX(0)' }], { duration: 380, delay: delay || 0 });
  }
  // squeeze before making something
  function windUp(el) {
    return anim(el, [{ transform: 'scale(1)' }, { transform: 'scale(.88)', offset: .4 }, { transform: 'scale(1.06)', offset: .75 }, { transform: 'scale(1)' }], { duration: 360 });
  }
  // cancelled: drop away and vanish
  function cancel(el) {
    if (reduced()) { el.remove(); return Promise.resolve(); }
    return el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(12px) scale(.96)' }],
      { duration: 500, easing: 'ease-in', fill: 'forwards' }).finished.then(function () { el.remove(); });
  }

  // ---------- edges ----------
  function edgeD(layer, a, b) {
    var p = center(a, layer), q = center(b, layer), y1 = p.y + p.h / 2, y2 = q.y - q.h / 2, my = (y1 + y2) / 2;
    return 'M' + p.x + ',' + y1 + ' C' + p.x + ',' + my + ' ' + q.x + ',' + my + ' ' + q.x + ',' + y2;
  }
  // curved line from the bottom of a to the top of b, drawn in. layer = the shared container.
  // The path remembers its two ends, so reroute() can re-aim it after they move.
  function edge(layer, a, b, opts) {
    opts = opts || {};
    var svg = layer.querySelector(':scope > svg.tv-edges');
    if (!svg) { svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'tv-edges'); layer.insertBefore(svg, layer.firstChild); }
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', edgeD(layer, a, b));
    path._tvEnds = [a, b];
    if (opts.dashed) path.setAttribute('stroke-dasharray', '4 4');
    svg.appendChild(path);
    if (!opts.dashed) {
      var len = path.getTotalLength();
      anim(path, [{ strokeDasharray: len, strokeDashoffset: len }, { strokeDasharray: len, strokeDashoffset: 0 }], { duration: 420, delay: opts.delay || 0, easing: 'ease-out', fill: 'backwards' });
    }
    return path;
  }
  // re-aim every edge in layer at its two ends (call after they move). Fading edges follow too, until an end is gone.
  function reroute(layer) {
    var svg = layer.querySelector(':scope > svg.tv-edges');
    if (!svg) return;
    [].forEach.call(svg.children, function (p) {
      var e = p._tvEnds;
      if (e && e[0].isConnected && e[1].isConnected) p.setAttribute('d', edgeD(layer, e[0], e[1]));
    });
  }
  function removeEdge(path, delay) {
    if (reduced()) { path.remove(); return; }
    path.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 450, delay: delay || 0, fill: 'forwards' }).finished.then(function () { path.remove(); });
  }

  // ---------- thought bubble ----------
  function thoughtBubble(text) { var el = div('tv-bubble'); el.textContent = text || ''; return el; }
  // tail of three shrinking circles from the bubble to the thinker, plus particles while on.
  // opts: { count (5), duration ms (1100), size px (5) } for the particles.
  // Returns { start(), stop(), remove() }.
  function thoughtFlow(bubble, target, opts) {
    opts = opts || {};
    var count = opts.count || 5, dur = opts.duration || 1100, size = opts.size || 5;
    var layer = bubble.offsetParent || document.body, a = center(bubble, layer), b = center(target, layer);
    var sx = a.x + Math.sign(b.x - a.x) * (a.w / 2 - 30), sy = a.y + Math.sign(b.y - a.y || 1) * (a.h / 2 - 8);
    var dots = [[.22, 26], [.5, 18], [.74, 12]].map(function (t) {
      var d = div('tv-bubble-dot', layer);
      d.style.cssText += 'width:' + t[1] + 'px;height:' + t[1] + 'px;left:' + (sx + (b.x - sx) * t[0] - t[1] / 2) + 'px;top:' + (sy + (b.y - sy) * t[0] - t[1] / 2) + 'px';
      return d;
    });
    var parts = [];
    function stop() { parts.forEach(function (p) { p.remove(); }); parts = []; }
    function start() {
      stop();
      if (reduced()) return;
      for (var i = 0; i < count; i++) {
        var p = div('tv-fx', layer), j = (i % 3 - 1) * 4;
        p.style.cssText += 'width:' + size + 'px;height:' + size + 'px;left:' + sx + 'px;top:' + (sy + j) + 'px;background:' + ACCENT + ';box-shadow:0 0 8px ' + ACCENT + ';opacity:0';
        p.animate([{ transform: 'translate(0,0) scale(1)', opacity: 0 }, { opacity: 1, offset: .12 }, { opacity: 1, offset: .85 },
          { transform: 'translate(' + (b.x - sx) + 'px,' + (b.y - sy - j) + 'px) scale(.4)', opacity: 0 }], { duration: dur, delay: i * (dur / count), iterations: Infinity });
        parts.push(p);
      }
    }
    return { start: start, stop: stop, remove: function () { stop(); dots.forEach(function (d) { d.remove(); }); } };
  }

  // ---------- hexagon activity: what its eyes are doing while it uses a tool window ----------
  // reading: pupils sweep along a line and drop to the next · viewing: they roam a picture ·
  // typing: eyes down on the keys, a small bob per keystroke. '' stops it.
  function setActivity(el, what) {
    ['reading', 'viewing', 'typing'].forEach(function (c) { el.classList.toggle('do-' + c, c === what); });
  }

  // ---------- terminal window: Claude types its goal (in plain words), then the outcome appears under it ----------
  function terminal(title) {
    var el = div('tv-term');
    el.innerHTML = '<div class="tv-term-bar"><i></i><i></i><i></i><span></span></div><div class="tv-term-body"><div class="tv-term-lines"></div></div>';
    el.querySelector('.tv-term-bar span').textContent = title || 'Terminal';
    return el;
  }
  // opts: { keep (6 lines), max typing ms (950) }. Returns { el, cursor, dur, typed: Promise (resolves once it's all typed) }
  function termLine(term, text, opts) {
    opts = opts || {};
    var box = term.querySelector('.tv-term-lines'), ln = div('tv-term-line running', box);
    ln.innerHTML = '<div class="tv-term-cmd"><span class="tv-term-p">❯ </span><span class="tv-term-t"></span><span class="tv-term-cur"></span></div><div class="tv-term-out"></div>';
    while (box.childElementCount > (opts.keep || 6)) box.removeChild(box.firstChild);
    var tEl = ln.querySelector('.tv-term-t'), res = { el: ln, cursor: ln.querySelector('.tv-term-cur'), dur: 0, typed: null };
    text = String(text || '');
    if (reduced()) { tEl.textContent = text; ln.classList.add('typed'); res.typed = Promise.resolve(); return res; }
    var dur = res.dur = Math.min(opts.max || 950, 140 + text.length * 22), t0 = performance.now();
    ln.classList.add('typing');
    res.typed = new Promise(function (done) {
      (function tick() {
        var k = Math.min(text.length, Math.ceil(text.length * (performance.now() - t0) / dur));
        tEl.textContent = text.slice(0, k);
        if (k >= text.length || !ln.isConnected) { tEl.textContent = text; ln.classList.remove('typing'); ln.classList.add('typed'); done(); return; }
        setTimeout(tick, 30);
      })();
    });
    return res;
  }
  // icon: '✓' / '✗' by default, or e.g. '⟳' for "still running in the background"
  function termResult(line, ok, text, icon) {
    var ln = line.el || line, term = ln.closest('.tv-term'), rgb = ok === false ? BAD : OK;
    ln.classList.remove('running', 'typing'); ln.classList.add(ok === false ? 'error' : 'done');
    ln.querySelector('.tv-term-out').textContent = (icon || (ok === false ? '✗' : '✓')) + ' ' + (text || '');
    if (term) anim(term, [{ boxShadow: '0 0 0 2px rgba(' + rgb + ',.85), 0 0 18px 4px rgba(' + rgb + ',.45)' }, { boxShadow: '0 0 0 0 rgba(' + rgb + ',0)' }], { duration: 700, easing: 'ease-out' });
  }

  // ---------- document sheet: a page Claude is reading ----------
  // kind: doc | code | sheet | image | web. The page's lines light up one by one (a picture gets a scan line).
  var DOC_ICON = { doc: '▤', code: '{}', sheet: '▦', image: '▣', web: '◎' };
  var DOC_LINES = {
    doc: [[0, 100], [0, 92], [0, 97], [0, 64], [0, 95], [0, 80]],
    web: [[0, 62], [0, 100], [0, 94], [0, 70], [0, 98]],          // one line fewer: the address bar takes its room
    code: [[0, 46], [12, 70], [24, 52], [24, 60], [12, 30], [0, 18]],
    sheet: [[0, 100], [0, 100], [0, 100], [0, 100], [0, 100], [0, 100]]
  };
  function docSheet(kind, name) {
    kind = DOC_ICON[kind] ? kind : 'doc';
    var el = div('tv-doc tv-doc--' + kind), page = '';
    if (kind === 'image') page = '<svg class="tv-doc-pic" viewBox="0 0 60 44" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><circle cx="45" cy="12" r="6"/><path d="M0 44 L18 19 L29 31 L39 23 L60 44Z"/></svg>';
    else page = DOC_LINES[kind].map(function (l) { return '<i style="margin-left:' + l[0] + '%;width:' + Math.min(l[1], 100 - l[0]) + '%"></i>'; }).join('');
    el.innerHTML = '<div class="tv-doc-head"><span class="tv-doc-ic"></span><span class="tv-doc-name"></span></div>' +
      (kind === 'web' ? '<div class="tv-doc-url"><i></i><i></i><i></i><b></b></div>' : '') +
      '<div class="tv-doc-page">' + page + '<div class="tv-doc-scan"></div></div><div class="tv-doc-foot"></div>';
    el.querySelector('.tv-doc-ic').textContent = DOC_ICON[kind];
    el.querySelector('.tv-doc-name').textContent = name || '';
    setDoc(el, 'reading');
    return el;
  }
  // status: reading | done | error; text: what it found ("312 lines")
  function setDoc(el, status, text) {
    ['reading', 'done', 'error'].forEach(function (c) { el.classList.toggle(c, c === status); });
    el.querySelector('.tv-doc-foot').textContent = status === 'reading' ? (el.classList.contains('tv-doc--image') ? 'looking…' : 'reading…') :
      (status === 'error' ? '✗ ' : '✓ ') + (text || (status === 'error' ? "couldn't open" : 'read'));
  }

  function pill(text) { var el = div('tv-pill'); el.textContent = text || 'answer'; return el; }
  function popIn(el, delay) {
    return anim(el, [{ transform: 'scale(.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 360, delay: delay || 0, easing: 'cubic-bezier(.34,1.56,.64,1)', fill: 'backwards' });
  }

  window.TV = {
    PERSONAS: PERSONAS, LOOKS: LOOKS, ACCENT: ACCENT, setLook: setLook, hexNode: hexNode, setHex: setHex, setModel: setModel, setEffort: setEffort, lookAt: lookAt, worker: worker, setWorker: setWorker,
    popOut: popOut, returnTo: returnTo, burst: burst, absorb: absorb, pulse: pulse, shake: shake, windUp: windUp, cancel: cancel,
    edge: edge, reroute: reroute, removeEdge: removeEdge, thoughtBubble: thoughtBubble, thoughtFlow: thoughtFlow, pill: pill, popIn: popIn,
    setActivity: setActivity, terminal: terminal, termLine: termLine, termResult: termResult, docSheet: docSheet, setDoc: setDoc,
    wait: wait, reduced: reduced, setQuiet: setQuiet, isQuiet: function () { return quiet; }, center: center
  };
})();
