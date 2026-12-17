// src/model.js: a model id as a name and a tier (how big the panel draws the hexagon).
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { describeModel } = require('../src/model');

describe('model ids read as a name and a tier', () => {
  const cases = [
    ['claude-haiku-5-5', 'Haiku 5.5', 1],
    ['claude-sonnet-5-5', 'Sonnet 5.5', 2],
    ['claude-opus-5-5', 'Opus 5.5', 3],
    ['claude-opus-5', 'Opus 5', 3],
    ['claude-fable-5-2', 'Fable 5.2', 4],
    // other shapes an id comes in: the old order, a date, a context-window suffix, cloud providers
    ['claude-3-5-haiku-20241022', 'Haiku 3.5', 1],
    ['claude-sonnet-4-5-20250929', 'Sonnet 4.5', 2],
    ['claude-opus-5-5[1m]', 'Opus 5.5', 3],
    ['us.anthropic.claude-sonnet-4-5-20250929-v1:0', 'Sonnet 4.5', 2],
    ['claude-opus-4-5@20251101', 'Opus 4.5', 3],
    ['CLAUDE-FABLE-5-2', 'Fable 5.2', 4],
  ];
  for (const [id, name, tier] of cases) test(id, () => {
    const m = describeModel(id);
    assert.deepEqual([m.model, m.name, m.tier], [id, name, tier]);
  });
  test('bigger models get a higher tier: Haiku < Sonnet < Opus < Fable', () => {
    const tiers = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2'].map(id => describeModel(id).tier);
    assert.deepEqual(tiers, [...tiers].sort((a, b) => a - b));
    assert.equal(new Set(tiers).size, 4);
  });
  test("the transcript's own display name wins", () => assert.equal(describeModel('claude-fable-5-2', 'Fable 5.2 (preview)').name, 'Fable 5.2 (preview)'));
  test("a model we don't know keeps its id and the plain look", () => {
    assert.deepEqual(describeModel('some-other-model-9'), { model: 'some-other-model-9', name: 'some-other-model-9', family: '', tier: 0 });
    assert.equal(describeModel('').name, 'Claude');
    assert.ok(describeModel('x'.repeat(80)).name.length <= 24);
  });
});
