'use strict';

const { createDb } = require('../src/db');
const { createFictionStore } = require('../src/modules/fiction/store');
const { createFictionService } = require('../src/modules/fiction/service');
const { createFictionSaves } = require('../src/modules/fiction/saves');
const { chooseScene, recordScene } = require('../src/modules/fiction/director');

const follow = { kind: 'follow', text: '' };
const game = { genre: 'drama' };
const publicFact = (id, kind, actor_id) => ({ id, kind, actor_id, status: 'active', visibility: 'public', text: id });
const pledges = Array.from({ length: 12 }, (_, i) => publicFact('promise-' + i, 'commitment', i % 2 ? 'li' : 'mira'));
const ambitions = Array.from({ length: 4 }, (_, i) => publicFact('goal-' + i, 'goal', 'mira'));
const initial = () => ({
  version: 2, episode: { number: 1, phase: 'opening' }, pacing: 'balanced', focus: '',
  cast: [{ id: 'mira', name: 'Mira' }, { id: 'li', name: 'Li' }],
  scene_history: [], scene_count: 0, opportunity_round: { round: 0, used: [] },
  facts: structuredClone([...pledges, ...ambitions]),
});
function play(state, count) {
  return Array.from({ length: count }, (_, i) => {
    const plan = chooseScene(game, state, follow);
    recordScene(state, plan, 'beat-' + i);
    return plan;
  });
}

test('twelve rounds reach all twelve promises and all four goals without crowding out quiet', () => {
  const state = initial();
  const before = structuredClone(state.facts);
  const plans = play(state, 48);
  const reversed = initial();
  reversed.facts.reverse();
  expect(play(reversed, 48)).toEqual(plans);
  expect(state.facts).toEqual(before);
  expect(state.scene_history).toHaveLength(12);
  for (const kind of ['quiet', 'relationship', 'opportunity', 'commitment'])
    expect(plans.filter(p => p.kind === kind)).toHaveLength(12);
  const selected = kind => plans.filter(p => p.kind === kind).flatMap(p => p.fact_ids);
  expect(new Set(selected('commitment')).size).toBe(12);
  expect(new Set(selected('opportunity').slice(0, 4)).size).toBe(4);
});

test('named focus takes priority over presence without summoning, resolving or choosing for anyone', () => {
  const state = initial();
  state.scene_frame = { present_ids: ['mira'] };
  state.focus = 'Stay with Li for a while.';
  expect(chooseScene(game, state, follow).fact_ids).toEqual(['promise-1']);
  state.focus = 'Listen to the tide.';
  expect(chooseScene(game, state, follow).fact_ids).toEqual(['promise-0']);
  state.focus = '';
  state.scene_frame.present_ids = ['li'];
  expect(chooseScene(game, state, follow).fact_ids).toEqual(['promise-1']);
  expect(chooseScene(game, state, { kind: 'steer', text: 'Stop here.' }).kind).toBe('response');
  expect(state.scene_history).toEqual([]);
});

test('payoff gets a pause, then the ordinary round resumes without repeated forced aftermath', () => {
  const state = initial();
  state.episode = { number: 1, phase: 'payoff', payoff_beat_id: 'won' };
  state.facts.push({ ...publicFact('done', 'goal', 'li'), status: 'resolved', resolution_disposition: 'achieved' });
  expect(play(state, 1)[0].kind).toBe('rest');
  state.episode.phase = 'aftermath';
  const after = play(state, 9);
  expect(after.filter(p => p.kind === 'rest')).toHaveLength(1);
  expect(after.filter(p => p.kind === 'quiet')).toHaveLength(2);
  expect(state.episode.payoff_beat_id).toBe('won');
});

test('a saved continuation retains the next promise, while a fork before the choice starts independently', async () => {
  const db = createDb(':memory:');
  try {
    const store = createFictionStore(db);
    const story = store.create({
      title: 'The orchard', premise: 'Two neighbours keep their word.',
      opening: 'They meet at the gate.', cast: initial().cast,
      facts: [publicFact('a', 'commitment', 'li'), publicFact('b', 'commitment', 'mira'),
        { ...publicFact('hidden', 'commitment', 'li'), visibility: 'secret' }],
    });
    const answer = { prose: 'They weed in companionable silence.', summary: 'The garden is quiet.', effects: [] };
    const complete = jest.fn(async () => ({ content: JSON.stringify(answer), billed_attempts: 1, cost_usd: 0.01 }));
    const service = createFictionService({ store, chatCompletion: complete });
    const plan = id => JSON.parse(service.buildMessages(store.current(id), follow)[1].content).scene_plan;
    let latest = story;
    for (let i = 0; i < 3; i++)
      latest = (await service.reply({ gameId: story.id, expectedRevision: latest.revision,
        idempotencyKey: 'fixture-turn-' + i, input: { kind: 'follow' } })).story;
    expect(complete).toHaveBeenCalledTimes(3);
    const saves = createFictionSaves({ db, store, media: {} });
    const copy = await saves.importSave(await saves.exportSave(story.id));
    expect(plan(copy.id)).toEqual(plan(story.id));
    expect(plan(copy.id).fact_ids).toEqual(['b']);
    store.fork(story.id, latest.revision, { name: 'Other path', beat_id: story.head_beat_id });
    expect(plan(story.id).fact_ids).toEqual(['a']);
    expect(plan(copy.id).fact_ids).toEqual(['b']);
    expect(complete).toHaveBeenCalledTimes(3);
  } finally { db.close(); }
});

test('ordinary scene evidence cannot span the inserted words of an inhabited speaker', async () => {
  const db = createDb(':memory:');
  try {
    const store = createFictionStore(db);
    let story = store.create({ scenario_id: 'drowned-bell' });
    story = store.control(story.id, story.revision, 'mara');
    const before = story.head_beat_id;
    const prose = 'Mara steps onto the pier.\n\nIona waves.';
    const complete = jest.fn(async () => ({ content: JSON.stringify({
      prose, summary: 'A greeting.', effects: [], response_version: 2,
      speech_performance: { status: 'performed', paragraph_index: 1, evidence: 'Mara steps onto the pier.' },
      scene: { location: 'Pier', time: '', present_ids: ['mara', 'iona'], evidence: prose },
    }), billed_attempts: 1, cost_usd: 0.01 }));
    const service = createFictionService({ store, chatCompletion: complete });
    await expect(service.reply({ gameId: story.id, expectedRevision: story.revision,
      idempotencyKey: 'fixture-pier-turn', input: { kind: 'say', text: 'Good morning.' } }))
      .rejects.toMatchObject({ code: 'INVALID_STORY_REPLY' });
    expect(store.view(story.id).head_beat_id).toBe(before);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(store.view(story.id).spend.known_usd).toBeCloseTo(0.01);
  } finally { db.close(); }
});

test('Ask and both reviewers see public evidence only and have separate consent from narration', async () => {
  const db = createDb(':memory:');
  try {
    const store = createFictionStore(db);
    let story = store.create({ scenario_id: 'drowned-bell' });
    story = store.correct(story.id, story.revision, { fact: { id: 'key', text: 'FORMERLY-PUBLIC' }, reason: 'PRIVATE-REASON' });
    story = store.correct(story.id, story.revision, { fact: { id: 'key', text: 'SECRET-KEY', visibility: 'secret' }, reason: 'PRIVATE-REASON' });
    story = store.preferences(story.id, story.revision, { quality_mode: 'both', focus: 'PRIVATE-FOCUS' });
    const input = { kind: 'ask', text: 'Who bought the chart? What evidence is visible?' };
    const seen = [];
    async function completion(messages) {
      seen.push(JSON.stringify(messages));
      const answer = { prose: 'Survey ropes lead from the quay.', summary: 'A clue.', effects: [] };
      return { content: JSON.stringify(seen.length === 1 ? answer : { approved: true, issues: [] }),
        billed_attempts: 1, cost_usd: 0.01 };
    }
    const service = createFictionService({ store, chatCompletion: completion, archivistCompletion: completion });
    const ctx = store.current(story.id);
    const plan = request => service.preparePlan({ gameId: story.id, expectedRevision: story.revision,
      targetBranchId: story.active_branch_id, expectedHeadBeatId: story.head_beat_id, input: request });
    const ask = plan(input);
    expect(ask.consent_id).not.toEqual(plan(follow).consent_id);
    expect(ask.manifest.fact_ids).toContain('survey-traces');
    expect(ask.manifest.fact_ids).not.toContain('chart-sale');
    const narration = JSON.stringify(service.buildMessages(ctx, follow));
    expect(narration).toContain('Vale is the buyer');
    expect(narration).toContain('SECRET-KEY');
    const response = await service.reply({ gameId: story.id, expectedRevision: story.revision,
      idempotencyKey: 'fixture-paid-ask', input, qualityReview: ask.quality_review });
    expect(response.billed_attempts).toBe(3);
    expect(seen).toHaveLength(3);
    for (const packet of seen) {
      expect(packet).toContain('Fresh survey ropes');
      expect(packet).not.toMatch(/Vale is the buyer|bell-cause|expensive dredging|PRIVATE-|SECRET-KEY|FORMERLY-PUBLIC|catalogue_context|memory_sources/);
    }
    expect(store.current(story.id).state).toEqual(ctx.state);
  } finally { db.close(); }
});
