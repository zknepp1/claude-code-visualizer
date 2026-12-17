// src/personas.js: the personalities and their stats, that everything which lists them agrees
// (the settings in package.json, the looks in media/tv-kit.css, the faces in media/tv-kit.js), and how stats set the pace.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const PS = require('../src/personas');
const C = require('../src/claude');
const pkg = require('../package.json');

const ROOT = path.join(__dirname, '..');
const ids = PS.PERSONAS.map(p => p.id);
const by = id => PS.persona(id);

test('thirteen personalities, each with the five stats (0 to 100) and something to say', () => {
  assert.deepEqual(ids, ['sage', 'hype', 'skeptic', 'gremlin', 'zen', 'detective', 'captain', 'robot', 'nana', 'worrier', 'ghost', 'villain', 'pope']);
  assert.deepEqual(PS.STATS.map(s => s.key), ['debugging', 'patience', 'chaos', 'wisdom', 'snark']);
  for (const p of PS.PERSONAS) {
    assert.deepEqual(Object.keys(p.stats), PS.STATS.map(s => s.key), p.id + ': stats');
    for (const [k, n] of Object.entries(p.stats)) assert.ok(Number.isInteger(n) && n >= 0 && n <= 100, `${p.id}: ${k} is ${n}`);
    for (const k of ['label', 'glyph', 'tagline', 'voice', 'hello']) assert.ok(p[k] && typeof p[k] === 'string', `${p.id}: no ${k}`);
    assert.ok(p.words >= 5 && p.words <= 30, p.id + ': words');
    assert.ok(p.hello.split(/\s+/).length <= p.words + 4, p.id + ': its hello is longer than what it says at once');
  }
  for (const k of ['label', 'glyph', 'tagline', 'hello']) assert.equal(new Set(PS.PERSONAS.map(p => p[k])).size, ids.length, 'two personalities share a ' + k);
  // no two are the same character
  assert.equal(new Set(PS.PERSONAS.map(p => JSON.stringify(p.stats))).size, ids.length);
  assert.equal(new Set(PS.PERSONAS.map(p => p.voice)).size, ids.length);
});

test('a setting we do not know is the default personality', () => {
  assert.equal(PS.persona('gremlin').id, 'gremlin');
  for (const v of [undefined, '', 'nobody', 42]) assert.equal(PS.persona(v).id, PS.DEFAULT_PERSONA);
});

test('the settings in package.json offer exactly these personalities and voice models', () => {
  const props = pkg.contributes.configuration.properties;
  assert.deepEqual(props['claudeViz.personality'].enum, ids);
  assert.equal(props['claudeViz.personality'].default, PS.DEFAULT_PERSONA);
  // the values are the ids, which no longer say who is who: the settings editor shows each one's name, and what it does
  assert.deepEqual(props['claudeViz.personality'].enumItemLabels, PS.PERSONAS.map(p => p.label));
  assert.equal(props['claudeViz.personality'].enumDescriptions.length, ids.length);
  PS.PERSONAS.forEach((p, i) => assert.ok(props['claudeViz.personality'].enumDescriptions[i].startsWith(p.label + ': '), p.id + ': its description in the settings'));
  assert.deepEqual(props['claudeViz.voiceModel'].enum, C.MODELS);
  assert.equal(props['claudeViz.voiceModel'].default, C.DEFAULT_MODEL);
  assert.equal(props['claudeViz.voice'].default, true);
});

test('every personality has a look (colors) and a face in the kit, and the kit has no others', () => {
  const css = fs.readFileSync(path.join(ROOT, 'media', 'tv-kit.css'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'media', 'tv-kit.js'), 'utf8');
  const looks = [...new Set([...css.matchAll(/body\[data-look="(\w+)"\]\s*\{/g)].map(m => m[1]))];
  assert.deepEqual(looks.sort(), [...ids].sort(), 'tv-kit.css: body[data-look] blocks');
  const block = js.slice(js.indexOf('var LOOKS = {'), js.indexOf('function faces()'));
  const faces = [...block.matchAll(/^\s{4}(\w+): '</gm)].map(m => m[1]);
  assert.deepEqual(faces, ids, 'tv-kit.js: TV.LOOKS');
  for (const id of ids) assert.ok(css.includes(`body[data-look="${id}"] .tv-acc-${id}`), `tv-kit.css never shows ${id}'s face`);
  // each look has its own accent color (Sage keeps the kit's own)
  const accents = ids.filter(id => id !== 'sage').map(id => new RegExp(`body\\[data-look="${id}"\\] \\{[^}]*--tv-thinking: (#\\w+)`).exec(css)[1]);
  assert.equal(new Set(accents).size, ids.length - 1, 'two looks share an accent: ' + accents.join(' '));
});

test('stats set the pace: more patience means longer gaps, chaos shortens them, always 4 to 18 seconds', () => {
  const gaps = Object.fromEntries(ids.map(id => [id, PS.gapMs(by(id).stats)]));
  for (const [id, g] of Object.entries(gaps)) assert.ok(g >= 4000 && g <= 18000, `${id}: ${g}ms`);
  assert.ok(gaps.gremlin < gaps.hype && gaps.hype < gaps.skeptic && gaps.skeptic < gaps.sage && gaps.sage < gaps.zen, JSON.stringify(gaps));
  assert.equal(PS.gapMs({ patience: 0, chaos: 100 }), 4000);
  assert.equal(PS.gapMs({ patience: 100, chaos: 0 }), 16000);
  // the talkative ones and the quiet ones among the newer personalities
  assert.ok(gaps.worrier < gaps.captain && gaps.captain < gaps.villain && gaps.villain < gaps.detective, JSON.stringify(gaps));
  assert.ok(gaps.detective < gaps.ghost && gaps.ghost < gaps.robot && gaps.robot < gaps.nana && gaps.nana < gaps.pope, JSON.stringify(gaps));
  for (const id of ids) assert.ok(PS.firstGapMs(by(id).stats) < gaps[id], id + ': the first report of a turn should come sooner');
});

test('chaos makes the timing irregular; debugging decides who pounces on an error', () => {
  assert.equal(PS.jitter(by('zen').stats, 0), 1);                    // no chaos: always the same gap
  assert.equal(PS.jitter(by('zen').stats, 1), 1);
  assert.equal(PS.jitter(by('gremlin').stats, 0), 0.5);              // full chaos: half as long …
  assert.equal(PS.jitter(by('gremlin').stats, 1), 1.5);              // … to half as long again
  assert.deepEqual(ids.filter(id => PS.pouncesOnErrors(by(id).stats)), ['sage', 'skeptic', 'detective', 'robot', 'worrier']);
});
