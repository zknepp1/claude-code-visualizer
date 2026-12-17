// Plain English for tool calls: the panel says what Claude is trying to do ("Run the tests"), never the raw
// command ("npx jest --runInBand src/"). All of it is worked out here, on this machine; nothing is sent anywhere.
//   describe(name, input) -> { kind, title }
//     kind:  terminal | doc | code | sheet | image | web | ''   (what the panel draws for the call)
//     title: the short text shown for the call ('' = the caller picks one)
//   shellGoal(command, description, powershell) -> 'Read README.md, then list the files in Cost Tables'
//     Claude's own description wins (it writes one for most commands); otherwise the command is translated.
'use strict';

function base(p) { return p ? String(p).split(/[\\/]/).filter(Boolean).pop() || '' : ''; }
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }
function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function quote(s) { return '“' + clip(s, 40) + '”'; }
function uniq(a) { return a.filter((x, i) => x && a.indexOf(x) === i); }
// 'a' · 'a and b' · 'a, b and 3 more'
function names(list) {
  const a = uniq(list);
  if (a.length <= 2) return a.join(' and ');
  return a.slice(0, 2).join(', ') + ' and ' + (a.length - 2) + ' more';
}
// a folder or file as a person would say it
function place(p) {
  p = String(p || '').replace(/[\\/]+$/, '');
  if (!p || p === '.') return 'this folder';
  if (p === '..') return 'the parent folder';
  if (p === '~' || /^\$(home|env:userprofile)$/i.test(p)) return 'the home folder';
  return clip(base(p) || p, 40);
}
function folder(p) { const s = place(p); return /folder$/.test(s) ? s : 'the ' + s + ' folder'; }

// ---------- what a tool call reads ----------
const IMAGE = /\.(png|jpe?g|gif|webp|bmp|svg|ico|tiff?|heic|avif)$/i;
const SHEET = /\.(csv|tsv|xlsx?|xlsm|ods|parquet)$/i;
const CODE = /\.(py|pyw|ipynb|js|mjs|cjs|jsx|ts|tsx|java|kt|kts|scala|c|h|cc|cpp|hpp|cs|go|rs|rb|php|swift|dart|lua|r|jl|sh|bash|zsh|ps1|psm1|bat|cmd|sql|sps|html?|css|scss|less|vue|svelte|json|jsonc|ya?ml|toml|ini|cfg|xml|gradle|lock)$/i;
function fileKind(p) {
  const b = base(p);
  if (IMAGE.test(b)) return 'image';
  if (SHEET.test(b)) return 'sheet';
  if (CODE.test(b) || /^(makefile|dockerfile|gemfile|rakefile|procfile)$/i.test(b)) return 'code';
  return 'doc';
}
// connector tools that read a document or a page (matched on the name's tail: the server prefix varies)
const READERS = [
  [/Google_Docs__read_doc$/, 'doc', 'Google Doc'],
  [/Google_Drive__(read_file_content|download_file_content)$/, 'doc', 'Google Drive file'],
  [/Google_Sheets__(get_values|get_spreadsheet)$/, 'sheet', 'Google Sheet'],
  [/Google_Slides__(read_presentation|read_slide_page)$/, 'doc', 'Google Slides'],
  [/Claude_Docs__read$/, 'doc', 'Claude doc'],
  [/(Claude_Browser|claude-in-chrome)__(get_page_text|read_page)$/, 'web', 'web page']
];
// tools that run in (or check on) a shell: the panel puts them all in its one terminal window
const SHELLS = new Set(['Bash', 'PowerShell', 'Monitor', 'BashOutput', 'TaskOutput', 'KillShell']);
function isTerminal(name) { return SHELLS.has(name); }

// a search pattern as words: 'TODO|FIXME' -> “TODO” or “FIXME”;  'function\s+\w+' -> “function”
function humanPattern(p) {
  const alts = String(p || '').split(/(?<!\\)\|/).map(a => {
    let out = '';
    for (let i = 0; i < a.length; i++) {
      const c = a[i];
      if (c === '\\') { const n = a[++i] || ''; out += /[sSwWdDbBnrtAZz]/.test(n) ? ' ' : n; }
      else if (c === '[') { while (i < a.length && a[i] !== ']') i++; out += ' '; }
      else if (c === '{' && /^\{\d/.test(a.slice(i))) { while (i < a.length && a[i] !== '}') i++; out += ' '; }
      else out += /[\^$.*+?(){}]/.test(c) ? ' ' : c;
    }
    return out.replace(/\s+/g, ' ').trim();
  }).filter(Boolean);
  if (!alts.length) return 'a pattern';
  return alts.slice(0, 3).map(quote).join(' or ') + (alts.length > 3 ? ' and more' : '');
}
// a file pattern as words: '*.py' -> '.py files', 'package.json' -> 'files named package.json'
function globWhat(pat, noun) {
  noun = noun || 'files';
  const last = base(pat) || String(pat || '');
  let m;
  if ((m = last.match(/^\*\.([\w-]+)$/))) return '.' + m[1] + ' ' + noun;
  if ((m = last.match(/^\*\.\{([\w,-]+)\}$/))) return m[1].split(',').map(e => '.' + e).join(' and ') + ' ' + noun;
  if (!/[*?[{]/.test(last)) return noun + ' named ' + last;
  if (/^\*+$/.test(last)) return 'all ' + noun;
  return noun + ' matching ' + quote(last);
}
function globText(pat, path) {
  const segs = String(pat || '').split(/[\\/]/).filter(Boolean);
  segs.pop();
  const dir = segs.filter(s => !/[*?[{]/.test(s)).pop() || (path ? place(path) : '');
  return globWhat(pat) + (dir ? ' in ' + dir : '');
}

function describe(name, input) {
  input = input || {};
  switch (name) {
    case 'Bash': return { kind: 'terminal', title: shellGoal(input.command, input.description, false) };
    case 'PowerShell': return { kind: 'terminal', title: shellGoal(input.command, input.description, true) };
    case 'Monitor': {
      const d = tidy(input.description), g = d ? '' : shellGoal(input.command, '', false);
      return { kind: 'terminal', title: d || (/^keep watching/i.test(g) ? g : 'Keep watching: ' + lowerFirst(g)) };
    }
    case 'BashOutput': case 'TaskOutput': return { kind: 'terminal', title: 'Check on a task running in the background' };
    case 'KillShell': return { kind: 'terminal', title: 'Stop a task running in the background' };
    case 'TaskStop': return { kind: '', title: 'stop a background task' };
    case 'Read': return { kind: fileKind(input.file_path), title: base(input.file_path) || 'a file' };
    case 'WebFetch': { let h = ''; try { h = new URL(input.url).hostname.replace(/^www\./, ''); } catch {} return { kind: 'web', title: h || 'web page' }; }
    case 'Grep': {
      const where = input.glob ? ' in ' + globWhat(input.glob) : input.type ? ' in .' + input.type + ' files' : input.path ? ' in ' + place(input.path) : '';
      return { kind: '', title: humanPattern(input.pattern) + where };
    }
    case 'Glob': return { kind: '', title: globText(input.pattern, input.path) };
  }
  for (const [re, kind, title] of READERS) if (re.test(name)) return { kind, title };
  return { kind: '', title: '' };
}

// ---------- shell commands ----------
function tidy(d) { return cap(String(d || '').replace(/\s+/g, ' ').trim().replace(/[.。]+$/, '')); }
function lowerFirst(s) { return s && !/^[A-Z]{2}/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s; }

function shellGoal(command, description, ps) {
  const d = tidy(description);
  if (d) return clip(d, 160);
  let g = '';
  try { g = translate(String(command || ''), !!ps, 0); } catch { g = ''; }
  return clip(cap(g) || 'Run a command', 160);
}

const HD = '\u0000heredoc';      // stands in for a here-doc body, so `python - <<EOF` still reads as inline code
function prep(src) {
  return src.replace(/\r/g, '')
    .replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2[ \t]*(?=\n|$)/g, (m, q, w, rest) => ' ' + HD + ' ' + rest)
    .replace(/@(['"])\n[\s\S]*?\n\1@/g, ' ' + HD + ' ')                // PowerShell here-strings
    .replace(/\\\n/g, ' ').replace(/`\n/g, ' ');                       // line continuations
}

// command line -> pipelines -> simple commands { argv, quoted, out, append, heredoc }. Quotes are honoured; $( … ) stays one word.
// quoted[i]: argv[i] began with a quote (a string, as in `$name = "report"`).
function parse(src, ps) {
  src = prep(src);
  const pipes = [];
  let pipe = [], cmd = { argv: [], quoted: [] }, tok = null, tokQ = false, q = null, depth = 0, redir = null;
  const endTok = () => {
    if (tok === null) return;
    if (tok === HD) cmd.heredoc = true;
    else if (redir) { if (redir !== 'skip') { cmd.out = tok; cmd.append = redir === '>>'; } }
    else { cmd.argv.push(tok); cmd.quoted.push(tokQ); }
    tok = null; tokQ = false; redir = null;
  };
  const endCmd = () => { endTok(); redir = null; if (cmd.argv.length || cmd.out) pipe.push(cmd); cmd = { argv: [], quoted: [] }; };
  const endPipe = () => { endCmd(); if (pipe.length) pipes.push(pipe); pipe = []; };
  const ws = c => c === undefined || /\s/.test(c);
  for (let i = 0; i < src.length; i++) {
    const c = src[i], n = src[i + 1];
    if (q) {
      if (c === q) q = null;
      else if (c === '\\' && q === '"' && !ps && (n === '"' || n === '\\')) { tok += n; i++; }
      else tok += c;
      continue;
    }
    if (depth) { tok += c; if (c === '(') depth++; else if (c === ')') depth--; continue; }
    if (c === "'" || c === '"') { q = c; if (tok === null) { tok = ''; tokQ = true; } continue; }
    if (c === '$' && n === '(') { if (tok === null) tok = ''; tok += '$('; i++; depth = 1; continue; }
    if (c === '\\' && !ps) { if (tok === null) tok = ''; if (n !== undefined) { tok += n; i++; } continue; }
    if (c === '#' && tok === null) { while (i < src.length && src[i] !== '\n') i++; endPipe(); continue; }
    if (c === ' ' || c === '\t') { endTok(); continue; }
    if (c === '\n' || c === ';') { endPipe(); continue; }
    if ((c === '{' || c === '}') && tok === null && ws(n)) { endPipe(); continue; }
    if (c === '&') {
      if (n === '&') { i++; endPipe(); continue; }
      if (n === '>') { endTok(); redir = '>'; i++; continue; }
      endPipe(); continue;
    }
    if (c === '|') { if (n === '|') { i++; endPipe(); } else endCmd(); continue; }
    if (c === '>' || c === '<') {
      let fd = null;
      if (tok !== null && /^\d$/.test(tok)) { fd = tok; tok = null; } else endTok();
      let op = c;
      if (c === '>' && n === '>') { op = '>>'; i++; }
      if (src[i + 1] === '&') { i++; while (/[\d-]/.test(src[i + 1] || '')) i++; continue; }     // 2>&1: no target
      redir = c === '<' || fd === '2' ? 'skip' : op;
      continue;
    }
    if (tok === null) tok = '';
    tok += c;
  }
  endPipe();
  return pipes;
}

// steps: { t: text } or a mergeable { v: verb, o: [objects], n: plural noun }; weak steps (cd, echo…) only count alone
function t(text, weak) { return { t: text, weak: !!weak }; }
function m(verb, objs, noun) { return { v: verb, o: uniq(objs), n: noun || 'files' }; }
function stepText(s) { return s.v ? s.v + ' ' + (s.o.length > 2 ? s.o.length + ' ' + s.n : s.o.join(' and ')) : s.t; }

function translate(cmd, ps, depth) {
  const ctx = { ps, depth, cwd: '' }, steps = [];
  for (const pipe of parse(cmd, ps)) { const s = pipeline(pipe, ctx); if (s) steps.push(s); }
  return summarize(steps);
}
function summarize(steps) {
  const strong = steps.filter(s => !s.weak), list = strong.length ? strong : steps, merged = [];
  for (const s of list) {
    const prev = merged[merged.length - 1];
    if (s.v && prev && prev.v === s.v) { prev.o = uniq(prev.o.concat(s.o)); continue; }
    if (merged.some(x => stepText(x) === stepText(s))) continue;
    merged.push(s.v ? m(s.v, s.o, s.n) : s);
  }
  if (!merged.length) return '';
  let out = stepText(merged[0]);
  if (merged.length > 1) out += ', then ' + stepText(merged[1]);
  if (merged.length > 2) out += ' (and ' + (merged.length - 2) + ' more step' + (merged.length > 3 ? 's' : '') + ')';
  return out;
}

const NULL_SINK = /^(\/dev\/null|nul|\$null)$/i;
// later pipeline stages only filter or format what the first one prints
const FILTERS = new Set(('head tail grep egrep rg sort uniq wc cut tr awk sed jq xargs less more cat column fmt nl tee ' +
  'select-object select where-object where ? foreach-object foreach % sort-object sort measure-object measure group-object ' +
  'format-table ft format-list fl out-string out-null out-host convertto-json convertfrom-json select-string sls findstr').split(' '));
function pipeline(pipe, ctx) {
  let main = pipe[0];
  // `cat x | python y.py`: the reader only feeds the real program
  if (pipe.length > 1 && /^(cat|echo|printf|type|get-content|gc|write-output)$/.test(progOf(main)) && !FILTERS.has(progOf(pipe[1]))) main = pipe[1];
  const s = simple(main, ctx);
  if (!s) return null;
  const last = pipe[pipe.length - 1];
  let save = main.out || (last !== main && last.out);
  const tee = pipe.slice(1).find(c => /^(tee|tee-object|out-file|set-content)$/.test(progOf(c)));
  if (!save && tee) save = pos(tee.argv.slice(1))[0];
  if (save && !NULL_SINK.test(save) && !/^(write|add to|add a line to) /.test(stepText(s))) return t(stepText(s) + ', saving the result to ' + place(save), s.weak);
  return s;
}

function progOf(c) {
  const a = c.argv[0] || '';
  return base(a).toLowerCase().replace(/\.exe$/, '');
}
// positional words: no flags, no bare numbers (flag values like `-n 20`), no variables
function pos(a) { return a.filter(x => x && x !== HD && !/^-/.test(x) && !/^\d+$/.test(x) && !/^\$/.test(x) && !/^\/[a-z?]$/i.test(x)); }
// file arguments as names: '*.js' -> 'the .js files', '.' -> 'this folder', a loop's "$f" -> 'each file'
function files(a) {
  const p = pos(a);
  if (!p.length && a.some(x => /^\$\{?\w/.test(x))) return ['each file'];
  return p.map(x => /[*?]/.test(x) ? 'the ' + globWhat(x) : x === '.' || x === './' ? 'this folder' : clip(base(x) || x, 40));
}
function dirOf(p) { const s = String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/); s.pop(); return s.join('/'); }
// PowerShell named parameter value: -Path x
function param(a, keys) {
  for (let i = 0; i < a.length - 1; i++) if (keys.indexOf(a[i].toLowerCase()) >= 0) return a[i + 1];
  return '';
}
function host(x) {
  try { return new URL(/^\w+:\/\//.test(x) ? x : 'http://' + x).hostname.replace(/^www\./, ''); } catch { return ''; }
}

const WRAPPERS = new Set(['sudo', 'time', 'nohup', 'exec', 'env', 'nice', 'caffeinate', 'winpty', 'call', 'xargs']);
const DROP = new Set(('if for while until case select function foreach elseif elif switch catch param trap local declare ' +
  'readonly shopt set return exit break continue esac fi done true false : [ [[ test import-module add-type clear cls ' +
  'write-error throw $erroractionpreference').split(' '));
const SKIP = new Set(['do', 'then', 'else', 'try', 'finally', '!', '(', ')']);

function simple(c, ctx) {
  let a = c.argv.slice(), assigned = false;
  while (a.length) {
    const w = a[0].toLowerCase();
    if (/^[A-Za-z_]\w*=/.test(a[0])) { a.shift(); continue; }                               // FOO=1 cmd
    if (/^\$[\w:.]+$/.test(a[0]) && a[1] === '=') { a.splice(0, 2); assigned = true; continue; }   // $x = cmd
    if (/^\$[\w:.]+=/.test(a[0])) { a[0] = a[0].replace(/^\$[\w:.]+=/, ''); if (!a[0]) a.shift(); assigned = true; continue; }
    if (WRAPPERS.has(w)) { a.shift(); continue; }
    if (/^(uv|poetry|pipenv|pdm|hatch|conda|mamba|rye)$/.test(w) && a[1] === 'run') {
      a.splice(0, 2);
      while (a[0] && /^-/.test(a[0])) a.splice(0, /^(-n|--name|-p|--prefix|--with|--python)$/.test(a[0]) ? 2 : 1);
      continue;
    }
    if (w === 'bundle' && a[1] === 'exec') { a.splice(0, 2); continue; }
    if (w === 'timeout' && /^\d/.test(a[1] || '')) { a.splice(0, 2); continue; }
    if (w === 'command' && a[1] === '-v') return t(installed(pos(a.slice(2))));
    if (w === 'command') { a.shift(); continue; }
    if (SKIP.has(w)) { a.shift(); continue; }
    if (DROP.has(w)) return null;
    break;
  }
  if (!a.length) return c.out && !NULL_SINK.test(c.out) ? t('write ' + place(c.out)) : null;
  const raw = a[0], args = a.slice(1);
  if (/^[$(@[{]/.test(raw)) return null;                         // a variable, sub-expression or .NET call: no clear goal
  let p = base(raw).toLowerCase().replace(/\.exe$/, '');
  if (/^python[\d.]*w?$|^py$/.test(p)) p = 'python';
  if (/^pip[\d.]*$/.test(p)) p = 'pip';
  if (/^(node|nodejs)$/.test(p)) p = 'node';
  const verbNoun = raw.match(/^([A-Za-z]+)-([A-Za-z]+)$/), cmdlet = verbNoun && PS_VERBS[verbNoun[1].toLowerCase()];
  // `$x = 5`, `$token = "abc"`: what's assigned is a value, not a program to run. It has no goal of its own, and it
  // must never be shown (it may be a secret). Only a command we know, or a script, counts: `$files = Get-ChildItem *.txt`.
  // (Words are only ever dropped from the front of argv, so the first one left lines up with c.quoted.)
  if (assigned && ((c.quoted && c.quoted[c.argv.length - a.length]) || !(TABLE[p] || cmdlet || /\.(sh|ps1|bat|cmd|py|js|mjs|ts)$/i.test(p)))) return null;
  // version / help checks read the same for every program
  if (args.length === 1 && /^(-v|-V|--version|version|-version)$/.test(args[0])) return t('check which version of ' + nice(p) + ' is installed');
  if (args.length === 1 && /^(-h|--help|help|-\?)$/.test(args[0])) return t('look up how to use ' + nice(p));
  if (/\.(sh|ps1|bat|cmd)$/i.test(p)) return t('run the ' + base(raw) + ' script');
  const fn = TABLE[p];
  if (fn) return fn(args, c, p, ctx);
  if (/\.(py|js|mjs|ts)$/i.test(p)) return t('run the ' + base(raw) + ' script');
  if (cmdlet) return t(cmdlet + ' ' + nounWords(verbNoun[2]));
  if (/[\\/]/.test(raw)) return t('run ' + base(raw));
  if (!/^[\w.+-]+$/.test(p)) return null;
  return t('use the “' + clip(p, 24) + '” program');
}
const PS_VERBS = { get: 'look up', set: 'change', new: 'create', remove: 'remove', add: 'add', start: 'start', stop: 'stop',
  restart: 'restart', test: 'check', invoke: 'run', install: 'install', uninstall: 'uninstall', update: 'update', copy: 'copy',
  move: 'move', rename: 'rename', export: 'save', import: 'load', convertto: 'convert to', convertfrom: 'convert from',
  enable: 'turn on', disable: 'turn off', show: 'show', find: 'find', register: 'register', unregister: 'unregister',
  expand: 'unpack', compress: 'pack', measure: 'measure', resolve: 'work out', wait: 'wait for', read: 'read', write: 'write', out: 'output' };
function nounWords(n) {
  return n.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').split(' ')
    .map(w => /^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase()).join(' ');
}
const NICE = { python: 'Python', node: 'Node.js', npm: 'npm', git: 'Git', pip: 'pip', java: 'Java', go: 'Go', cargo: 'Rust', dotnet: '.NET',
  docker: 'Docker', gh: 'the GitHub tool', code: 'VS Code', flutter: 'Flutter', dart: 'Dart', claude: 'Claude Code', powershell: 'PowerShell', pwsh: 'PowerShell' };
function nice(p) { return NICE[p] || p; }

// ---------- the command table ----------
const TABLE = {};
function def(list, fn) { list.split(' ').forEach(n => { TABLE[n] = fn; }); }

// reading and writing files
def('cat type get-content gc bat', (a, c) => {
  if (c.out && !NULL_SINK.test(c.out)) return t((c.append ? 'add to ' : 'write ') + place(c.out));
  const tail = param(a, ['-tail', '-last']), head = param(a, ['-totalcount', '-head', '-first']);
  const f = param(a, ['-path', '-literalpath']) ? [base(param(a, ['-path', '-literalpath']))] : files(a);
  if (!f.length) return null;
  if (tail) return t((a.some(x => /^-wait$/i.test(x)) ? 'keep watching ' : 'read the end of ') + names(f));
  if (head) return t('read the start of ' + names(f));
  return m('read', f);
});
def('head', a => { const f = files(a); return f.length ? t('read the start of ' + names(f)) : null; });
def('tail', a => { const f = files(a); return f.length ? t((a.some(x => /^-[fF]$|^--follow/.test(x)) ? 'keep watching ' : 'read the end of ') + names(f)) : null; });
def('less more nl', a => { const f = files(a); return f.length ? m('read', f) : null; });
def('sed', a => {
  const inPlace = a.some(x => /^-i/.test(x) || x === '--in-place'), ps = pos(a);
  const f = (a.includes('-e') ? ps : ps.slice(1)).map(base);
  if (!f.length) return null;
  if (inPlace) return t('edit ' + names(f));
  return a.includes('-n') ? t('read part of ' + names(f)) : m('read', f);
});
def('awk gawk', a => { const f = files(a).slice(1); return f.length ? t('pull details out of ' + names(f)) : null; });
def('wc', a => { const f = files(a); return f.length ? t('count the lines in ' + names(f)) : null; });
def('echo printf write-output write-host', (a, c) => {
  if (c.out && !NULL_SINK.test(c.out)) return t((c.append ? 'add a line to ' : 'write ') + place(c.out));
  return t('print a note', true);
});
def('set-content out-file add-content ac tee tee-object', (a, c, p) => {
  const f = param(a, ['-path', '-filepath', '-literalpath']) || pos(a)[0];
  return t((/^(add-content|ac)$/.test(p) || a.some(x => /^(-a|-append)$/i.test(x)) ? 'add to ' : 'write ') + (f ? place(f) : 'a file'));
});
def('touch', a => t('create ' + (names(files(a)) || 'a file')));
def('mkdir md', a => { const f = pos(a).map(place); return t(f.length > 1 ? 'create the ' + names(f) + ' folders' : 'create ' + folder(pos(a)[0] || '')); });
def('new-item ni', a => {
  const ty = (param(a, ['-itemtype', '-type']) || '').toLowerCase();
  const pth = param(a, ['-path', '-name']) || pos(a).filter(x => x.toLowerCase() !== ty)[0] || '';
  if (ty === 'directory') return t('create ' + folder(pth));
  if (/link|junction/.test(ty)) return t('create a shortcut');
  return t('create ' + (pth ? place(pth) : 'a file'));
});
def('rm del erase rmdir rd remove-item ri unlink shred', a => {
  const f = (param(a, ['-path', '-literalpath']) ? [param(a, ['-path', '-literalpath'])] : pos(a)).map(place);
  return t('delete ' + (f.length ? names(f) : 'some files'));
});
def('cp copy copy-item cpi xcopy robocopy rsync', a => {
  const src = param(a, ['-path', '-literalpath']), dst = param(a, ['-destination']), f = pos(a);
  const s = src || f[0], d = dst || (f.length > 1 ? f[f.length - 1] : '');
  if (!s || !d) return t('copy files');
  // `cp a.txt backup/a.txt` and `cp a.txt backup/` both copy into a folder: name the folder
  const into = /[\\/]$/.test(d) ? place(d) : base(d) === base(s) && dirOf(d) ? place(dirOf(d)) : '';
  return t('copy ' + place(s) + ' to ' + (into ? folder(into) : place(d)));
});
def('mv move move-item mi ren rename rename-item rni', (a, c, p) => {
  const f = pos(a), v = /^(ren|rename|rename-item|rni)$/.test(p) ? 'rename ' : 'move ';
  return t(f.length > 1 ? v + place(f[0]) + ' to ' + place(f[f.length - 1]) : v + 'files');
});
def('ln mklink', () => t('create a shortcut to a file'));
def('chmod chown chgrp icacls attrib takeown', a => t('change who can use ' + (names(files(a).slice(-1)) || 'a file')));
def('diff fc cmp comm compare-object', a => { const f = files(a); return t(f.length > 1 ? 'compare ' + f[0] + ' and ' + f[1] : 'compare two files'); });
def('test-path', a => t('check whether ' + place(param(a, ['-path', '-literalpath']) || pos(a)[0] || 'a file') + ' exists'));
def('get-item gi get-itemproperty gp', a => t('look up details of ' + place(param(a, ['-path', '-literalpath']) || pos(a)[0] || 'a file')));
def('get-filehash certutil md5sum sha256sum shasum', a => t('check the fingerprint of ' + (names(files(a)) || 'a file')));
def('unzip gunzip bunzip2 unrar expand-archive 7z', (a, c, p) => {
  const f = param(a, ['-path', '-literalpath']) || pos(a).find(x => /\.(zip|gz|tgz|7z|rar|bz2|xz)$/i.test(x)) || '';
  if (p === '7z' && a[0] === 'a') return t('pack files into an archive');
  return t('unpack ' + (f ? place(f) : 'an archive'));
});
def('tar', a => {
  const fl = (a[0] || '').replace(/^-/, ''), f = pos(a.slice(1)).find(x => /\.(tar|gz|tgz|bz2|xz|zst)$/i.test(x)) || '';
  return t(/c/.test(fl) ? 'pack files into ' + (f ? place(f) : 'an archive') : 'unpack ' + (f ? place(f) : 'an archive'));
});
def('zip gzip compress-archive', a => {
  const d = param(a, ['-destinationpath']) || pos(a).find(x => /\.(zip|gz)$/i.test(x)) || '';
  return t('pack files into ' + (d ? place(d) : 'an archive'));
});

// looking around
def('ls dir ll la gci get-childitem tree', (a, c, p, ctx) => {
  const recurse = a.some(x => /^(-R|-r|-recurse|--recursive)$/i.test(x) || (/^-[a-zA-Z]*R/.test(x) && p !== 'tree'));
  const filter = param(a, ['-filter', '-include']), pth = param(a, ['-path', '-literalpath']);
  const ps = pth ? [pth] : pos(a).filter(x => x !== filter), dirs = ps.filter(x => !/[*?]/.test(x)), pat = filter || ps.find(x => /[*?]/.test(x));
  const where = dirs.length ? dirs.map(place) : ctx.cwd ? [ctx.cwd] : [];
  if (p === 'tree') return t('map out the folders' + (where.length ? ' in ' + names(where) : ''));
  if (!pat && !recurse) return where.length ? m('list the files in', where, 'folders') : t('list the files here');
  return t('list ' + (recurse ? 'all the ' : 'the ') + (pat ? globWhat(pat).replace(/^(\.\w+ )?files named /, 'files named ') : 'files') +
    (where.length ? ' in ' + names(where) : ''));
});
def('find fd', (a, c, p) => {
  const i = a.findIndex(x => /^-i?name$/.test(x)), nm = i >= 0 ? a[i + 1] : p === 'fd' ? pos(a)[0] : '';
  const dir = p === 'find' ? (a[0] && !/^-/.test(a[0]) ? a[0] : '') : pos(a)[1] || '';
  const ti = a.indexOf('-type'), noun = ti >= 0 && a[ti + 1] === 'd' ? 'folders' : 'files';
  let what = nm ? globWhat(nm, noun) : noun;
  if (a.some(x => /^-(m|c|a)(time|min)$|^-newer/.test(x))) what = 'recently changed ' + what;
  const del = a.includes('-delete') || (a.includes('-exec') && /^(rm|del)$/.test(a[a.indexOf('-exec') + 1] || ''));
  return t((del ? 'delete ' : 'find ') + what + (dir ? ' in ' + place(dir) : ''));
});
// search flags that take a value (`rg -t py TODO src`): the value is neither the pattern nor a place to look.
// -t/-T/-g/-j are ripgrep's; grep uses those letters for switches.
const GREP_VALUE = /^(-[fm]|--(file|max-count|max-depth|type|type-not|glob|iglob|threads|encoding|replace|include|exclude|exclude-dir|context|after-context|before-context))$/;
const RG_VALUE = /^(-[tTgj]|--(colors?|sortr?))$/;      // grep's --color takes no separate value
function dropFlagValues(a, rgLike) {
  const out = [];
  for (let i = 0; i < a.length; i++) { out.push(a[i]); if (GREP_VALUE.test(a[i]) || (rgLike && RG_VALUE.test(a[i]))) i++; }
  return out;
}
def('grep egrep fgrep rg ag ack findstr select-string sls', (a, c, p) => {
  if (!/^(select-string|sls|findstr)$/.test(p)) a = dropFlagValues(a, /^(rg|ag|ack)$/.test(p));
  let pat, rest;
  const ps = pos(a), ei = a.findIndex(x => x === '-e' || x === '--regexp');
  if (/^(select-string|sls)$/.test(p)) { pat = param(a, ['-pattern']) || ps[0]; const pth = param(a, ['-path', '-literalpath']); rest = pth ? [pth] : ps.slice(param(a, ['-pattern']) ? 0 : 1); }
  else if (ei >= 0) { pat = a[ei + 1]; rest = ps.filter(x => x !== pat); }
  else { pat = ps[0]; rest = ps.slice(1); }
  if (!pat) return null;
  const globs = rest.filter(x => /[*?]/.test(x)), plain = rest.filter(x => !/[*?]/.test(x)).map(place);
  const where = globs.length ? 'the ' + globWhat(globs[0]) : plain.length ? names(plain) : 'the files';
  return t('search ' + where + ' for ' + humanPattern(pat));
});
def('pwd get-location gl', () => t('check which folder it is in', true));
def('cd chdir set-location sl pushd popd', (a, c, p, ctx) => {
  const d = param(a, ['-path', '-literalpath']) || pos(a)[0] || '';
  if (d && p !== 'popd') ctx.cwd = place(d);
  return t('go to ' + folder(d || '~'), true);
});
function installed(list) { const n = uniq(list); return 'check whether ' + (names(n) || 'a program') + (n.length > 1 ? ' are' : ' is') + ' installed'; }
def('which where get-command gcm whereis', a => t(installed(pos(a))));
def('get-nettcpconnection netstat', a => { const port = param(a, ['-localport']); return t(port ? 'check what is using port ' + port : 'check the network connections'); });
def('ps tasklist get-process gps top htop pgrep', () => t('check which programs are running'));
def('kill taskkill stop-process spps pkill killall', () => t('stop a running program'));
def('sleep start-sleep timeout', () => t('wait a moment', true));
def('date get-date', () => t('check the date and time', true));
def('du df get-psdrive free', () => t('check how much disk space is used'));
def('printenv', () => t('look at the environment settings'));
def('export setx unset', () => t('change a setting', true));
def('source .', a => t('load settings from ' + place(pos(a)[0] || 'a file'), true));
def('code cursor code-insiders', a => a.some(x => /install-extension/.test(x)) ? t('install a VS Code extension') : t('open ' + (names(files(a)) || 'the editor') + ' in VS Code'));
def('open start start-process saps xdg-open invoke-item ii explorer', a => { const f = param(a, ['-filepath', '-path']) || pos(a)[0]; return t('open ' + (f ? place(f) : 'a program')); });
def('get-help man', a => t('look up how to use ' + (pos(a)[0] || 'a command')));
def('invoke-expression iex', () => t('run a command'));
def('get-service', () => t('check which services are running'));

// the internet
def('curl wget invoke-webrequest iwr invoke-restmethod irm http https xh', (a, c, p) => {
  const url = param(a, ['-uri']) || a.find(x => /^(https?:\/\/|localhost|127\.|www\.)/i.test(x)) || '';
  const h = host(url), local = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/.test(h);
  const xi = a.findIndex(x => x === '-X' || x === '--request' || /^-method$/i.test(x));
  const send = (xi >= 0 && /post|put|patch|delete/i.test(a[xi + 1] || '')) || a.some(x => /^(-d|--data.*|-F|--form|--json|-body)$/i.test(x));
  const save = (c.out && !NULL_SINK.test(c.out)) || p === 'wget' || a.some(x => /^(-o|-O|--output|--remote-name|-outfile)$/i.test(x));
  if (local) return t(send ? 'send a test request to the app running on this computer' : 'check the app running on this computer');
  const where = h || 'a website';
  return t(save ? 'download a file from ' + where : send ? 'send data to ' + where : 'contact ' + where);
});
def('ping test-connection test-netconnection tnc', a => { const h = pos(a)[0]; return t('check whether ' + (h ? host(h) || h : 'the network') + ' can be reached'); });
def('ssh', () => t('connect to another computer'));
def('scp sftp', () => t('copy files to or from another computer'));

// version history and GitHub
def('git', a => {
  a = a.slice();
  while (a[0] && /^-/.test(a[0])) a.splice(0, /^-(C|c)$/.test(a[0]) ? 2 : 1);          // git -C dir status
  const sub = (a[0] || '').toLowerCase(), r = a.slice(1), f = pos(r).filter(x => /\.\w+$/.test(x) && x.indexOf('..') < 0).map(base);
  switch (sub) {
    case 'status': return t('check which files have changed');
    case 'diff': return t('look at what changed' + (f.length ? ' in ' + names(f) : ''));
    case 'log': case 'shortlog': case 'reflog': return t("look through the project's history");
    case 'show': return t('look at a past change');
    case 'blame': return t('see who last changed each line' + (f.length ? ' of ' + names(f) : ''));
    case 'add': return t('mark the changes to be saved');
    case 'commit': return t('save a snapshot of the changes');
    case 'push': return t('upload the saved changes');
    case 'pull': return t('download the latest changes');
    case 'fetch': return t('check for new changes online');
    case 'clone': return t('download a copy of a project');
    case 'checkout': case 'switch':
      if (r.some(x => /^-[bcB]$/.test(x))) return t('start a new branch');
      return t(r.includes('--') || f.length ? 'undo the changes to ' + (names(f) || 'some files') : 'switch to another branch');
    case 'restore': return t('undo the changes to ' + (names(f) || 'some files'));
    case 'branch': return t(r.some(x => /^-[dD]$/.test(x)) ? 'delete a branch' : 'look at the branches');
    case 'merge': return t('combine two branches');
    case 'rebase': return t('move the changes onto another branch');
    case 'reset': return t('undo recent changes');
    case 'revert': return t('undo a past change');
    case 'stash': return t(/^(pop|apply)$/.test(r[0] || '') ? 'bring back changes set aside earlier' : 'set the changes aside for later');
    case 'init': return t('start tracking changes in this folder');
    case 'remote': return t('check where the project is stored online');
    case 'tag': return t('label this version');
    case 'rm': return t('remove ' + (names(f) || 'files') + ' from the project');
    case 'mv': return t('rename ' + (names(f) || 'a file'));
    case 'cherry-pick': return t('copy a change from another branch');
    case 'worktree': return t('set up a separate working copy');
    case 'config': return t('change a version-control setting', true);
    case 'ls-files': case 'ls-tree': return t("list the project's files");
    case 'rev-parse': case 'describe': return t('check which version this is');
    default: return t("work with the project's version history");
  }
});
def('gh', a => {
  const s = a[0], s2 = a[1];
  if (s === 'pr') return t(s2 === 'create' ? 'open a pull request on GitHub' : s2 === 'merge' ? 'merge a pull request on GitHub' : 'check on a pull request on GitHub');
  if (s === 'issue') return t(s2 === 'create' ? 'open an issue on GitHub' : 'look at issues on GitHub');
  if (s === 'repo') return t(s2 === 'clone' ? 'download a project from GitHub' : s2 === 'create' ? 'create a project on GitHub' : 'look at a project on GitHub');
  if (s === 'run' || s === 'workflow') return t("check GitHub's automatic checks");
  if (s === 'auth') return t('check the GitHub sign-in');
  if (s === 'release') return t('work with a release on GitHub');
  return t('ask GitHub for information');
});

// packages, builds and tests
const SCRIPT_GOALS = [[/^(test|tests|t|unit|e2e|spec)\b/, 'run the tests'], [/^(build|compile|bundle)/, 'build the project'],
  [/^(dev|start|serve|preview|watch)/, 'start the app'], [/^lint/, 'check the code for problems'], [/^(format|fmt|prettier)/, 'tidy up the code formatting'],
  [/^(typecheck|type-check|check-types|tsc)/, 'check the code for type errors'], [/^(deploy|release|publish)/, 'deploy the project'], [/^(package|pack)\b/, 'package the project']];
function scriptGoal(s) { for (const [re, g] of SCRIPT_GOALS) if (re.test(s)) return t(g); return t('run the project’s “' + clip(s, 24) + '” script'); }
function pkgName(x) { return x.replace(/(.)@[^/]*$/, '$1'); }
def('npm pnpm yarn bun', (a, c, p, ctx) => {
  const s = (a[0] || '').toLowerCase(), r = pos(a.slice(1));
  if (!s) return t(p === 'yarn' || p === 'bun' ? "install the project's packages" : 'use ' + p);
  if (/^(install|i|ci|add)$/.test(s)) return t(r.length ? 'install ' + names(r.map(pkgName)) : "install the project's packages");
  if (/^(uninstall|remove|rm|un)$/.test(s)) return t('remove ' + (names(r.map(pkgName)) || 'packages'));
  if (/^(run|run-script)$/.test(s)) return r[0] ? scriptGoal(r[0]) : t("list the project's scripts");
  if (/^(test|t|tst)$/.test(s)) return t('run the tests');
  if (s === 'start') return t('start the app');
  if (/^(exec|x|dlx)$/.test(s)) return toolGoal(pkgName(r[0] || ''), r.slice(1));
  if (s === 'outdated') return t('check for package updates');
  if (/^(ls|list)$/.test(s)) return t('list the installed packages');
  if (/^(init|create)$/.test(s)) return t('set up a new project');
  if (s === 'audit') return t('check the packages for security problems');
  if (s === 'publish') return t('publish the package');
  if (/^(update|upgrade|up)$/.test(s)) return t('update the packages');
  if (/^(view|info|show)$/.test(s)) return t('look up a package');
  if (s === 'config') return t('change a package setting', true);
  if (p !== 'npm' && !/^-/.test(s)) return scriptGoal(s);               // yarn build, pnpm dev
  return t('use ' + p);
});
const TOOLS = { jest: 'run the tests', vitest: 'run the tests', mocha: 'run the tests', ava: 'run the tests', pytest: 'run the tests', cypress: 'run the browser tests',
  playwright: 'run the browser tests', tsc: 'check the TypeScript code for errors', eslint: 'check the code for problems', prettier: 'tidy up the code formatting',
  vite: 'start the app', next: 'start the app', nodemon: 'start the app', electron: 'start the app', expo: 'start the app', webpack: 'build the project',
  esbuild: 'build the project', rollup: 'build the project', parcel: 'build the project', vsce: 'package the VS Code extension', 'ts-node': 'run a TypeScript file',
  tsx: 'run a TypeScript file', serve: 'start a local web server', 'http-server': 'start a local web server', black: 'tidy up the code formatting',
  isort: 'tidy up the code formatting', ruff: 'check the code for problems', flake8: 'check the code for problems', pylint: 'check the code for problems',
  pyflakes: 'check the code for problems', shellcheck: 'check the script for problems', mypy: 'check the code for type errors', pyright: 'check the code for type errors',
  jupyter: 'work with a notebook', streamlit: 'start the app', uvicorn: 'start the app', gunicorn: 'start the app', flask: 'start the app' };
function toolGoal(name, rest) {
  if (!name) return null;
  name = name.toLowerCase();
  if (/^create-/.test(name)) return t('create a new project');
  if (name === 'vsce' && rest[0] === 'publish') return t('publish the VS Code extension');
  if (name === 'ruff' && rest[0] === 'format') return t('tidy up the code formatting');
  const g = TOOLS[name];
  if (!g) return t('run the “' + clip(name, 24) + '” tool');
  const f = rest.filter(x => /\.\w+$/.test(x) && !/[*?]/.test(x)).map(base);
  if (/^check the code for problems$/.test(g) && f.length) return t('check ' + names(f) + ' for problems');
  return t(g);
}
Object.keys(TOOLS).forEach(k => { if (!TABLE[k]) TABLE[k] = a => toolGoal(k, pos(a)); });
def('npx bunx pnpx', a => { const r = a.filter(x => !/^-/.test(x)); return toolGoal(pkgName(r[0] || ''), r.slice(1)); });
def('python', (a, c) => {
  let i = 0;
  while (a[i] && /^-/.test(a[i]) && !/^(-c|-m|-V|--version|-)$/.test(a[i])) i += /^-[XW]$/.test(a[i]) ? 2 : 1;
  const x = a[i];
  if (!x) return t(c.heredoc ? 'run a bit of Python code' : 'start Python');
  if (x === '-c' || x === '-') return t('run a bit of Python code');
  if (x === '-V' || x === '--version') return t('check which version of Python is installed');
  if (x === '-m') {
    const mod = a[i + 1] || '', r = a.slice(i + 2);
    if (/^(pytest|unittest|nose2?)$/.test(mod)) return t('run the tests');
    if (mod === 'pip') return TABLE.pip(r, c, 'pip');
    if (mod === 'http.server') return t('start a local web server');
    if (/^(venv|virtualenv)$/.test(mod)) return t('create a Python environment');
    if (/^(py_compile|compileall)$/.test(mod)) return t('check ' + (names(files(r)) || 'the code') + ' for errors');
    if (mod === 'json.tool') return t('tidy up some JSON data');
    if (TOOLS[mod]) return toolGoal(mod, pos(r));
    return t('run the “' + clip(mod, 24) + '” Python module');
  }
  return t('run the ' + base(x) + ' script');
});
def('pip uv pipx', (a, c, p) => {
  let s = a[0] || '', r = a.slice(1);
  if (p === 'uv' && s === 'pip') { s = r[0] || ''; r = r.slice(1); }
  if (/^(install|add)$/.test(s)) {
    if (r.includes('-r') || r.includes('-e') || r.includes('.')) return t("install the project's Python packages");
    const pk = pos(r).map(x => x.replace(/[<>=~!].*$/, ''));
    return t(pk.length ? 'install ' + names(pk) : 'install Python packages');
  }
  if (/^(uninstall|remove)$/.test(s)) return t('remove ' + (names(pos(r)) || 'Python packages'));
  if (/^(list|freeze|tree)$/.test(s)) return t('list the installed Python packages');
  if (s === 'show') return t('look up ' + (names(pos(r)) || 'a Python package'));
  if (/^(sync|lock)$/.test(s)) return t("install the project's Python packages");
  if (s === 'venv') return t('create a Python environment');
  return t('manage Python packages');
});
def('node deno', (a, c, p) => {
  for (const y of a) {
    if (/^(-e|-p|--eval|--print)$/.test(y)) return t('run a bit of JavaScript');
    if (/^(-c|--check)$/.test(y)) return t('check ' + (names(files(a)) || 'the code') + ' for errors');
    if (y === '--test') return t('run the tests');
    if (p === 'deno' && /^(run|test|task)$/.test(y)) continue;
    if (!/^-/.test(y)) return t('run the ' + base(y) + ' script');
  }
  return t(c.heredoc ? 'run a bit of JavaScript' : 'start ' + nice(p));
});
def('cargo go dotnet swift', (a, c, p) => {
  const s = a[0] || '';
  if (/^(build|b)$/.test(s)) return t('build the project');
  if (/^(test|t)$/.test(s)) return t('run the tests');
  if (/^(run|r)$/.test(s)) return t('run the program');
  if (/^(check|vet|clippy)$/.test(s)) return t('check the code for problems');
  if (/^(fmt|format)$/.test(s)) return t('tidy up the code formatting');
  if (/^(add|get|install|restore)$/.test(s)) return t('install packages');
  if (s === 'mod') return t("update the project's packages");
  if (/^(new|init)$/.test(s)) return t('set up a new project');
  return t('use ' + nice(p));
});
def('make cmake ninja mvn gradle gradlew ant msbuild', a => {
  const s = pos(a).join(' ');
  return t(/test|check/.test(s) ? 'run the tests' : /clean/.test(s) ? 'clean up old build files' : /install/.test(s) ? 'install the program' : /run|start|serve/.test(s) ? 'start the app' : 'build the project');
});
def('gcc g++ clang clang++ rustc javac cl', () => t('compile the code'));
def('java', a => { const j = a.indexOf('-jar'); return t(j >= 0 ? 'run the ' + base(a[j + 1]) + ' program' : 'run a Java program'); });
def('flutter dart', (a, c, p) => {
  const s = a[0] || '';
  if (s === 'run') return t('start the app');
  if (s === 'test') return t('run the tests');
  if (s === 'build') return t('build the app');
  if (/^(pub|packages)$/.test(s)) return t('install packages');
  if (s === 'analyze') return t('check the code for problems');
  if (s === 'format') return t('tidy up the code formatting');
  if (s === 'doctor') return t('check the Flutter setup');
  return t('use ' + nice(p));
});
def('docker podman docker-compose', (a, c, p) => {
  const compose = p === 'docker-compose' || a[0] === 'compose', s = compose ? (p === 'docker-compose' ? a[0] : a[1]) || '' : a[0] || '';
  if (compose) return t(s === 'up' ? "start the app's containers" : /^(down|stop)$/.test(s) ? 'stop the containers' : s === 'logs' ? "read the containers' logs" : s === 'build' ? 'build the containers' : 'manage the containers');
  return t({ build: 'build a container image', run: 'start a container', ps: 'check which containers are running', logs: "read a container's logs",
    exec: 'run a command inside a container', pull: 'download a container image', push: 'upload a container image', stop: 'stop a container',
    rm: 'remove a container', images: 'list the container images' }[s] || 'work with containers');
});
def('kubectl helm', () => t('work with the Kubernetes cluster'));
def('jq yq', a => { const f = files(a).slice(1); return f.length ? t('pull details out of ' + names(f)) : null; });
def('sqlite3 psql mysql duckdb sqlcmd mongosh redis-cli', () => t('look things up in the database'));
def('ffmpeg', () => t('convert a video or audio file'));
def('ffprobe', () => t('inspect a video or audio file'));
def('magick convert', () => t('edit an image'));
def('pandoc libreoffice soffice', () => t('convert a document'));
def('claude', () => t('run Claude Code'));
// a shell inside the shell: bash -c "…", powershell -Command "…", cmd /c …
def('bash sh zsh fish powershell pwsh cmd', (a, c, p, ctx) => {
  const ci = a.findIndex(x => /^(-c|-command|\/c|\/k|-encodedcommand)$/i.test(x));
  if (ci >= 0) {
    if (/encoded/i.test(a[ci]) || ctx.depth >= 2) return t('run a ' + (/^(powershell|pwsh)$/.test(p) ? 'PowerShell' : 'shell') + ' command');
    const inner = translate(a.slice(ci + 1).join(' '), /^(powershell|pwsh)$/.test(p), ctx.depth + 1);
    return inner ? t(inner) : null;
  }
  const fi = a.findIndex(x => /^-file$/i.test(x)), script = fi >= 0 ? a[fi + 1] : pos(a)[0];
  return t(script ? 'run the ' + base(script) + ' script' : 'open a new ' + nice(p) + ' shell');
});

module.exports = { describe, shellGoal, isTerminal, fileKind, humanPattern, globText };
