'use strict';

const { mentionsName } = require('./memory-attention');

// A bounded, deterministic scene selector. Plans guide one narration; they are
// not world truth and cannot fulfil a promise, reveal a secret, or end an episode.
function chooseLegacyScene(game, state, intent) {
  const history = state.scene_history.filter((entry) => entry.episode === state.episode.number);
  const recent = history.slice(-2);
  const available = (kind, factId = null) => !recent.some((entry) => entry.kind === kind && (!factId || entry.fact_ids.includes(factId)));
  const active = state.facts.filter((fact) => fact.status === 'active' && fact.visibility === 'public');
  const focused = state.focus.toLowerCase();
  const rank = (facts) => [...facts].sort((a, b) => Number(focused.includes(b.actor_id || '\0')) - Number(focused.includes(a.actor_id || '\0')));
  const plan = (kind, guidance, facts = []) => ({ kind, guidance, fact_ids: facts.map((fact) => fact.id) });
  if (intent.kind === 'ask') return plan('clarification', 'Answer only from reader-known information. Do not advance time, reveal secrets, or create effects.');
  if (intent.kind !== 'follow') return plan('response', 'Respond to the supplied direction or explicit character intent before any scene pattern. This does not guarantee success or dictate the reader’s character.');
  if (state.episode.payoff_beat_id && available('rest')) return plan('rest', 'Let the cast experience what this episode\'s recorded resolution means: a practical consequence, changed expectation or quiet aftermath. Do not undo the payoff to force a new crisis. The reader decides when to end or move on.');
  const promise = rank(active.filter((fact) => fact.kind === 'commitment')).find((fact) => available('commitment', fact.id));
  if (promise) return plan('commitment', 'Create a plausible opportunity, complication, or acknowledgement specifically because this recorded commitment exists. Do not declare it fulfilled without an event that fulfils it.', [promise]);
  if (history.length && available('quiet') && (state.pacing === 'reflective' || (state.scene_count || history.length) % 3 === 2)) return plan('quiet', 'Let the cast absorb what happened through ordinary activity or conversation. No compulsory escalation, quest, or permanent consequence.');
  const goal = rank(active.filter((fact) => fact.kind === 'goal')).find((fact) => available('opportunity', fact.id));
  if (goal && available('opportunity')) return plan('opportunity', 'Offer a concrete, plausible way to pursue this established desire, without forcing anyone to accept it. Relationships and prior actions should alter how the opportunity appears.', [goal]);
  const resolved = state.facts.filter((fact) => fact.visibility === 'public' && fact.status === 'resolved');
  if (history.length >= 3 && resolved.length && available('rest')) return plan('rest', 'Allow a satisfying resting point or aftermath. A thread has resolved. Do not add a cliffhanger to prevent stopping; episode status remains the reader’s decision.', resolved.slice(-2));
  if (game.genre === 'mystery' && state.facts.some((fact) => fact.visibility === 'secret') && available('discovery')) return plan('discovery', 'Offer a fair observable clue consistent with fixed hidden truth and prior discoveries. Never alter the solution after a deduction. Only a genuine on-page discovery can justify a reveal effect.');
  if (game.genre === 'cozy') return plan('connection', 'Develop a small act of care, a practical shared activity, or a gentle difference of wishes. Meaning does not require danger or a reward counter.');
  if (game.genre === 'exploration') return plan('exploration', 'Let a concrete place or discovery invite curiosity, shaped by previous discoveries. Avoid an arbitrary checklist or mandatory peril.');
  return plan('relationship', state.consequences === 'dramatic' ? 'Develop an established tension or relationship with proportionate consequences. Do not manufacture a new crisis every beat.' : 'Develop the cast’s different wishes through a grounded encounter. Low-stakes expression is a complete contribution.');
}

const OPPORTUNITIES = ['commitment', 'quiet', 'opportunity', 'rest', 'discovery', 'connection', 'exploration', 'relationship'];

// Rotate within a category, without giving a prolific character extra turns
// ahead of everyone else. Only committed nominations move the cursor. A fork
// or a save copy carries the same small scene history and stable fact IDs.
function nextThread(candidates, history, kind, focus, present) {
  const priority = fact => focus.has(fact.actor_id) ? 2 : present.has(fact.actor_id) ? 1 : 0;
  const counts = new Map();
  const order = candidates
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    .map(fact => {
      const index = counts.get(fact.actor_id) || 0;
      counts.set(fact.actor_id, index + 1);
      return { fact, index };
    })
    .sort((a, b) => a.index - b.index || priority(b.fact) - priority(a.fact));
  const previous = history.findLast(entry => entry.kind === kind)?.fact_ids[0];
  const last = order.findIndex(({ fact }) => fact.id === previous);
  return order[(last + 1) % order.length].fact;
}

function chooseScene(game, state, intent) {
  if (state.version !== 2 || intent.kind !== 'follow') return chooseLegacyScene(game, state, intent);
  const history = state.scene_history.filter(entry => entry.episode === state.episode.number);
  let round = state.opportunity_round?.round || 0;
  let used = history.length ? state.opportunity_round?.used || [] : [];
  if (state.episode.phase === 'payoff' && state.episode.payoff_beat_id) {
    return { kind: 'rest', guidance: 'Allow aftermath of the recorded achievement without manufacturing another crisis. Ending remains the reader’s choice.',
      fact_ids: [], round, round_used: used };
  }

  const active = state.facts.filter(fact => fact.status === 'active' && fact.visibility === 'public');
  const nominees = [];
  const add = (kind, guidance, candidates) => nominees.push({ kind, guidance, candidates });
  const promises = active.filter(fact => fact.kind === 'commitment');
  if (promises.length) add('commitment', 'Let this promise shape a choice, delay or acknowledgment if it fits. Check who is present and what they know. An absent person can matter without arriving. A reminder creates no due date or fulfillment.', promises);
  const quiet = () => add('quiet', 'Give ordinary activity, reflection or connection room. No compulsory crisis, reward or lasting effect.');
  if (history.length && state.pacing === 'reflective') quiet();
  if (state.episode.payoff_beat_id || (history.length >= 3 && state.facts.some(fact => fact.visibility === 'public' && fact.status === 'resolved')))
    add('rest', 'Show how the recorded result changes a practical detail or expectation, or allow quiet aftermath. Distinguish achievement from failure or abandonment. The reader decides when to end.');
  const goals = active.filter(fact => fact.kind === 'goal');
  if (goals.length) add('opportunity', 'Offer a plausible next possibility for this desire. Do not decide acceptance or manufacture achievement.', goals);
  if (game.genre === 'mystery' && state.facts.some(fact => fact.visibility === 'secret'))
    add('discovery', 'Offer a fair observable clue consistent with fixed truth. Disclosure requires its own narrated evidence.');
  else if (game.genre === 'cozy') add('connection', 'Explore care, shared practical activity or a gentle difference of wishes. A quest is optional.');
  else if (game.genre === 'exploration') add('exploration', 'Let a concrete place invite curiosity, shaped by established discoveries rather than a checklist.');
  else add('relationship', 'Explore the cast’s distinct wishes in proportionate circumstances, without manufacturing another crisis.');
  if (history.length && state.pacing !== 'reflective') quiet();

  let selected = nominees.find(nominee => !used.includes(nominee.kind));
  if (!selected) {
    round++;
    used = [];
    selected = nominees[0];
  }
  const { kind, guidance, candidates } = selected;
  const fact_ids = [];
  if (candidates) {
    const focus = new Set(state.cast.filter(person => mentionsName(state.focus, person.name)).map(person => person.id));
    const present = new Set(state.scene_frame?.present_ids);
    fact_ids.push(nextThread(candidates, history, kind, focus, present).id);
  }
  return { kind, guidance, fact_ids, round, round_used: used,
    nomination_policy: 'one nomination per eligible category per round; independent of fact cardinality' };
}

function recordScene(state, plan, beatId) {
  if (plan.kind === 'clarification') return;
  if(state.version===2&&OPPORTUNITIES.includes(plan.kind)){const used=plan.round_used||state.opportunity_round?.used||[];state.opportunity_round={round:plan.round??state.opportunity_round?.round??0,used:[...new Set([...used,plan.kind])].slice(-12)};}
  state.scene_count = (state.scene_count || 0) + 1;
  state.scene_history = [...state.scene_history, { kind: plan.kind, fact_ids: plan.fact_ids, beat_id: beatId, episode: state.episode.number }].slice(-12);
}

module.exports = { chooseScene, recordScene };
