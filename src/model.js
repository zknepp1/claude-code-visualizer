// Which Claude model is this, in words, and how big is it?
//   describeModel('claude-opus-5-5') -> { model: 'claude-opus-5-5', name: 'Opus 5.5', family: 'opus', tier: 3 }
// tier decides how the panel draws the hexagon: 1 Haiku · 2 Sonnet · 3 Opus · 4 Fable · 0 a model we don't know
// (drawn as the plain hexagon). Older versions of a family share its tier.
'use strict';

const TIERS = { haiku: 1, sonnet: 2, opus: 3, fable: 4 };

// name: the model's own display name when the transcript gives one ("Opus 5.5"); otherwise it is read off the id.
// Ids come in several shapes: claude-opus-5-5 · claude-3-5-haiku-20241022 · claude-opus-5-5[1m] ·
// us.anthropic.claude-sonnet-4-5-20250929-v1:0 · claude-sonnet-4-5@20250929
function describeModel(id, name) {
  id = String(id || '').trim();
  const lower = id.toLowerCase();
  const family = (lower.match(/haiku|sonnet|opus|fable/) || [''])[0];
  if (!name) {
    const rest = lower.replace(/^.*claude[-_]?/, '').replace(/\[[^\]]*\]/g, '').replace(/-v\d+(:\d+)?$/, '');
    const version = rest.split(/[^a-z0-9]+/).filter(p => /^\d{1,2}$/.test(p)).slice(0, 2).join('.');
    name = family ? family.charAt(0).toUpperCase() + family.slice(1) + (version ? ' ' + version : '') : (id.length > 24 ? id.slice(0, 23) + '…' : id) || 'Claude';
  }
  return { model: id, name: String(name), family, tier: TIERS[family] || 0 };
}

// Effort levels, least to most: how hard the model is set to think. rank 0: a level we don't know.
const EFFORT = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
function effortRank(level) { return EFFORT[String(level || '').toLowerCase()] || 0; }

module.exports = { describeModel, TIERS, EFFORT, effortRank };
