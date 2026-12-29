'use strict';

const { createDb } = require('../src/db');
const { createFictionStore } = require('../src/modules/fiction/store');
const { createFictionService } = require('../src/modules/fiction/service');
const { createFictionSaves } = require('../src/modules/fiction/saves');

describe('submitted intentions, recorded actions and lasting consequences', () => {
  let db, store, story, complete, service, sequence;
  const say = { kind: 'say', text: 'I promise to bring the coins.' };
  const act = { kind: 'act', text: 'I try to fetch the coins.' };
  const voice = 'Mara speaks from the pier.';
  const reaction = 'Iona raises her hand and offers Mara two coins.';
  const resource = { id: 'coins', text: 'Mara carries two coins.', kind: 'resource', value: 2, actor_id: 'mara' };
  const promise = { id: 'pledge', kind: 'commitment', text: 'Mara promises to bring coins.', actor_id: 'mara' };
  const claim = (fact, input = say) => ({
    op: 'remember', fact, source_kind: 'submitted_input', evidence: input.text,
    claim_kind: input.kind === 'act' ? 'attempt' : 'reported-claim',
  });
  const narrated = (change, evidence) => ({ ...change, source_kind: 'narration', evidence, claim_kind: 'occurred-event' });
  beforeEach(() => {
    db = createDb(':memory:');
    store = createFictionStore(db);
    story = store.create({ scenario_id: 'drowned-bell' });
    story = store.control(story.id, story.revision, 'mara');
    complete = jest.fn();
    service = createFictionService({ store, chatCompletion: complete });
    sequence = 0;
  });
  afterEach(() => db.close());

  async function reply(input, effects, prose = voice) {
    complete.mockResolvedValueOnce({
      content: JSON.stringify({
        response_version: 2, prose, summary: 'On the pier.', effects,
        ...(input.kind === 'say' && {
          speech_performance: { status: 'performed', paragraph_index: 0, evidence: voice },
        }),
      }),
      cost_usd: 0.01, billed_attempts: 1,
    });
    const result = await service.reply({
      gameId: story.id, expectedRevision: story.revision, idempotencyKey: 'fixture-' + ++sequence, input,
    });
    story = result.story;
  }

  test.each([
    ['a resource', say, claim(resource)],
    ['a listener', say, claim({ ...promise, known_by: ['mara', 'iona'] })],
    ['another person’s promise', say, claim({ ...promise, actor_id: 'iona' })],
    ['another person’s feelings', say, { ...claim(), op: 'develop', id: 'iona-trust', text: 'Iona trusts Mara.' }],
    ['someone else’s intention', act, claim({ ...promise, kind: 'goal', actor_id: 'iona' }, act)],
    ['an achieved goal', act, claim({ ...promise, kind: 'goal', status: 'resolved', resolution_disposition: 'achieved' }, act)],
    ['a completed task', say, { ...claim(promise), claim_kind: 'occurred-event' }],
  ])('submitted words alone cannot establish %s', async (_label, input, effect) => {
    await expect(reply(input, [effect])).rejects.toMatchObject({ code: 'INVALID_EFFECT_SOURCE', billedAttempts: 1 });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(store.view(story.id).head_beat_id).toBe(story.head_beat_id);
  });

  test('an echoed Steer direction cannot grant the narrator control of the inhabited person', async () => {
    const text = 'Mara promises to bring coins.';
    await expect(reply({ kind: 'steer', text }, [narrated({ op: 'remember', fact: promise }, text)], text))
      .rejects.toMatchObject({ code: 'OWNED_CHARACTER_BOUNDARY' });
  });

  test('a performed promise and a witnessed response retain their separate evidence in a playable copy', async () => {
    await reply(say, [claim({ ...promise, known_by: ['mara'] }),
      narrated({ op: 'remember', fact: { id: 'offer', text: reaction, known_by: ['iona', 'mara'] } }, reaction)],
    voice + ' ' + reaction);
    const saves = createFictionSaves({ db, store, media: {} });
    const copy = await saves.importSave(await saves.exportSave(story.id));
    expect(copy.state.facts).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'pledge', status: 'active', known_by: ['mara'], claim_kind: 'reported-claim' }),
      expect.objectContaining({ id: 'offer', known_by: ['iona', 'mara'], claim_kind: 'occurred-event' }),
    ]));
    expect(copy.beats.at(-1).prose.split(say.text)).toHaveLength(2);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  test('a narrated outcome on the same beat cannot rewrite the original intention', async () => {
    const input = { kind: 'act', text: 'I want to get through the gate.' };
    const goal = { id: 'exit', kind: 'goal', actor_id: 'mara', text: 'Mara wants to get through the gate.' };
    const obstacle = 'The gate collapses, blocking the only exit.';
    await reply(input, [
      { ...claim(goal, input), claim_kind: 'intention' },
      narrated({ op: 'resolve', id: goal.id, resolution_disposition: 'failed' }, obstacle),
    ], obstacle);
    const saves = createFictionSaves({ db, store, media: {} });
    const copy = await saves.importSave(await saves.exportSave(story.id));
    const [intention, outcome] = copy.beats.at(-1).changes;
    expect(intention.fact).toMatchObject({ status: 'active', claim_kind: 'intention' });
    expect(outcome.fact).toMatchObject({ status: 'resolved', resolution_disposition: 'failed' });
    expect(store.memory.get(copy.id, copy.head_beat_id, goal.id)).toEqual(outcome.fact);
  });

  test('a failed episode cannot be converted into a payoff by resolving its goals again', async () => {
    const ids = story.state.episode.goal_ids;
    const outcome = (disposition, prose) => ids.map(id =>
      narrated({ op: 'resolve', id, resolution_disposition: disposition }, prose));
    const failed = 'The storm takes the evidence and the last boat.';
    const achieved = 'The sisters celebrate their perfect success.';
    await reply({ kind: 'follow' }, outcome('failed', failed), failed);
    await expect(reply({ kind: 'follow' }, outcome('achieved', achieved), achieved))
      .rejects.toMatchObject({ code: 'INVALID_STORY_REPLY' });
    const current = store.view(story.id);
    expect(current.state.episode.payoff_beat_id).toBeNull();
    expect(current.head_beat_id).toBe(story.head_beat_id);
    for (const id of ids)
      expect(current.state.facts.find(fact => fact.id === id).resolution_disposition).toBe('failed');
  });
});
