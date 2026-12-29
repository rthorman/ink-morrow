'use strict';

const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { receiveImageUpload } = require('../imagery/upload');
const { SAVE_MIME, MAX_PACKED } = require('./saves');
const { fail, keys, text } = require('./model');
const { parseReasoningEffort } = require('../../core/validation');
const { catalogue } = require('./scenarios');

function createFictionRouter({ store, service, providers = null, media, publication, saves, library = null, drafts = null, allowManualOpening = false }) {
  const router = express.Router();
  const expose=require('./story-exposure').createStoryExposure(providers);
  const revision = (req) => req.body?.expected_revision;
  // Explicit optional action destination, independent of historical inspection.
  router.use('/api/fiction/:id', (req,res,next) => {
    if(req.path==='/operation-plans')return next();
    if (!['POST','PUT','PATCH'].includes(req.method) || !req.body || !Object.hasOwn(req.body,'expected_head_beat_id')) return next();
    if(req.body.idempotency_key||req.get('Idempotency-Key')) {
      // The durable request journal handles exact replay before revision checks.
      return next();
    }
    const current=store.current(req.params.id);
    if(req.body.target_branch_id!==current.branch.id || req.body.expected_head_beat_id!==current.branch.head_beat_id) fail('The action destination changed. Review the latest path before submitting.','STORY_TARGET_CHANGED',409);
    delete req.body.target_branch_id;delete req.body.expected_head_beat_id;next();
  });
  router.get('/api/fiction', (req, res) => {
    const offset = Number(req.query.offset || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000000) fail('Invalid story page.');
    const query=text(req.query.q,'Story search',200,{optional:true});if(req.query.genre!==undefined&&!['drama','mystery','exploration','cozy'].includes(req.query.genre))fail('Unsupported genre filter.');
    const stories = store.list(offset,{query,genre:req.query.genre||null});
    res.json({ stories: stories.slice(0, 80), next_offset: stories.length > 80 ? offset + 80 : null });
  });
  router.post('/api/fiction', (req, res) => {
    if (!allowManualOpening && Object.hasOwn(req.body || {}, 'opening')) fail('Manual prose writing is not part of InkMorrow 5.0. Choose a curated opening or supply a situation.', 'MANUAL_PROSE_RETIRED');
    const { library: selection, creation, ...input } = req.body || {};
    const command=creation && drafts ? drafts.prepareCreation('story',creation,{...input,...(selection!==undefined?{library:selection}:{})}) : null;
    if(command?.replayed) { try { return res.json({story:expose(store.view(command.result_id)),replayed:true}); } catch { fail('The previously created story is no longer available.','CREATION_RESULT_DELETED',410); } }
    res.status(201).json({ story: expose(selection !== undefined && library ? library.createStory(input, selection,command?.finish) : store.create(input,{onCreated:command?.finish})) });
  });
  router.get('/api/fiction/scenarios', (req, res) => res.json({ scenarios: catalogue() }));
  router.get('/api/fiction/:id/memory', (req, res) => res.json({ facts: store.recall(req.params.id, req.query.q || '') }));
  router.get('/api/fiction/:id/recap', (req, res) => res.json({ recap: store.recap(req.params.id) }));
  router.get('/api/fiction/:id/evidence/:beat', (req, res) => res.json({ beat: store.evidence(req.params.id, req.params.beat) }));
  router.post('/api/fiction/:id/challenge-review', (req, res) => {
    keys(req.body, ['expected_revision', 'input'], 'Review challenge');
    res.json({ review: service.reviewChallenge(req.params.id, revision(req), req.body.input) });
  });
  const saveBody = express.raw({ type: SAVE_MIME, limit: MAX_PACKED });
  router.post('/api/fiction/saves/preview', saveBody, async (req, res, next) => {
    try { res.json({ preview: await saves.preview(req.body) }); } catch (error) { next(error); }
  });
  router.post('/api/fiction/saves/import', saveBody, async (req, res, next) => {
    try { res.status(201).json({ story: expose(await saves.importSave(req.body,req.get('Idempotency-Key')||null)) }); } catch (error) { next(error); }
  });
  router.get('/api/fiction/:id/save', async (req, res, next) => {
    try { res.set('Cache-Control', 'private, no-store').attachment('InkMorrow-story.inkmorrow5').type(SAVE_MIME).send(await saves.exportSave(req.params.id)); }
    catch (error) { next(error); }
  });
  router.get('/api/fiction/:id/images/:asset', (req, res) => {
    const image = media.read(req.params.id, req.params.asset);
    res.set('Cache-Control', 'private, no-store').type(image.media_type).send(image.buffer);
  });
  router.post('/api/fiction/:id/images/upload', async (req, res, next) => {
    let upload;
    try {
      upload = await receiveImageUpload(req, path.join(media.directory, 'staging'));
      keys(upload.fields, ['expected_revision', 'beat_id', 'kind', 'subject_id', 'alt_text', 'caption'], 'Illustration upload');
      if (upload.fields.kind && (upload.fields.beat_id !== undefined || upload.fields.caption !== undefined)) fail('Choose one image target.');
      if (!upload.fields.kind && upload.fields.subject_id !== undefined) fail('Only reference images have a subject.');
      if (!/^\d+$/.test(upload.fields.expected_revision || '')) fail('The current story revision is required.');
      const { expected_revision, ...placement } = upload.fields;
      const story = await media.upload(req.params.id, Number(expected_revision), upload, placement);
      res.status(201).json({ story: expose(story) });
    } catch (error) { next(error); }
    finally { if (upload) { try { fs.unlinkSync(upload.path); } catch { /* already cleaned */ } } }
  });
  router.post('/api/fiction/:id/images/generate', async (req, res, next) => {
    try {
      keys(req.body, ['expected_revision', 'idempotency_key', 'input'], 'Illustrate story');
      const result = await media.generate(req.params.id, revision(req), req.get('Idempotency-Key') || req.body.idempotency_key, req.body.input);
      res.status(result.reused ? 200 : 201).json({ ...result, story: expose(result.story) });
    } catch (error) { next(error); }
  });
  router.post('/api/fiction/:id/images/remove', (req, res) => {
    keys(req.body, ['expected_revision', 'beat_id'], 'Remove illustration');
    res.json({ story: expose(store.removeIllustration(req.params.id, revision(req), text(req.body.beat_id, 'Moment', 80))) });
  });
  router.post('/api/fiction/:id/images/describe', (req, res) => {
    keys(req.body, ['expected_revision', 'beat_id', 'alt_text'], 'Describe illustration');
    res.json({ story: expose(store.describeIllustration(req.params.id, revision(req), req.body)) });
  });
  router.post('/api/fiction/:id/visuals/remove', (req, res) => {
    keys(req.body, ['expected_revision', 'kind', 'subject_id'], 'Remove story image');
    res.json({ story: expose(store.editVisual(req.params.id, revision(req), req.body, true)) });
  });
  router.post('/api/fiction/:id/visuals/describe', (req, res) => {
    keys(req.body, ['expected_revision', 'kind', 'subject_id', 'alt_text'], 'Describe story image');
    res.json({ story: expose(store.editVisual(req.params.id, revision(req), req.body)) });
  });
  router.get('/api/fiction/:id/book/:format', async (req, res, next) => {
    try {
      const exported = await publication.export(req.params.id, req.params.format, req.query);
      res.set('Cache-Control', 'private, no-store').attachment(`InkMorrow-story.${exported.extension}`).type(exported.contentType).send(exported.buffer);
    } catch (error) { next(error); }
  });
  router.get('/api/fiction/:id', (req, res) => res.json({ story: expose(store.view(req.params.id, { before: req.query.before || null, limit: req.query.limit ? Number(req.query.limit) : 60 })) }));
  router.post('/api/fiction/:id/branches', (req, res) => {
    keys(req.body, ['expected_revision', 'name', 'beat_id'], 'Alternate path');
    res.status(201).json({ story: expose(store.fork(req.params.id, revision(req), { name: req.body.name, beat_id: req.body.beat_id })) });
  });
  router.put('/api/fiction/:id/branch', (req, res) => {
    keys(req.body, ['expected_revision', 'branch_id'], 'Select path');
    res.json({ story: expose(store.selectBranch(req.params.id, revision(req), text(req.body.branch_id, 'Path ID', 80))) });
  });
  router.put('/api/fiction/:id/control', (req, res) => {
    keys(req.body, ['expected_revision', 'character_id'], 'Character control');
    res.json({ story: expose(store.control(req.params.id, revision(req), req.body.character_id)) });
  });
  router.post('/api/fiction/:id/corrections', (req, res) => {
    keys(req.body, ['expected_revision', 'fact', 'remove_id', 'reason'], 'Correction');
    res.status(201).json({ story: expose(store.correct(req.params.id, revision(req), { fact: req.body.fact, remove_id: req.body.remove_id, reason: req.body.reason })) });
  });
  router.post('/api/fiction/:id/episodes', (req, res) => {
    keys(req.body, ['expected_revision', 'action', 'title', 'summary', 'question','closure_kind'], 'Episode');
    res.status(201).json({ story: expose(store.episode(req.params.id, revision(req), { action: req.body.action, title: req.body.title, summary: req.body.summary, question: req.body.question,closure_kind:req.body.closure_kind })) });
  });
  router.put('/api/fiction/:id/preferences', (req, res) => {
    keys(req.body, ['expected_revision', 'pacing', 'consequences', 'boundaries', 'voice', 'focus', 'play_style', 'fourth_wall', 'quality_mode'], 'Story preferences');
    const { expected_revision, ...input } = req.body;
    res.json({ story: expose(store.preferences(req.params.id, expected_revision, input)) });
  });
  router.post('/api/fiction/:id/cast', (req, res) => {
    keys(req.body, ['expected_revision', 'character'], 'Add cast member');
    res.status(201).json({ story: expose(store.addCast(req.params.id, revision(req), req.body.character)) });
  });
  router.post('/api/fiction/:id/operation-plans',(req,res)=>{
    keys(req.body,['expected_revision','target_branch_id','expected_head_beat_id','input','model','reasoning_effort','provider_id'],'Narration preflight');
    const reasoningEffort=parseReasoningEffort(req.body.reasoning_effort);if(req.body.reasoning_effort!=null&&!reasoningEffort)fail('Unsupported reasoning effort.');
    res.json({plan:service.preparePlan({gameId:req.params.id,expectedRevision:req.body.expected_revision,targetBranchId:req.body.target_branch_id,expectedHeadBeatId:req.body.expected_head_beat_id,input:req.body.input,model:req.body.model===undefined?undefined:text(req.body.model,'Model',300),reasoningEffort,providerId:req.body.provider_id===undefined?null:text(req.body.provider_id,'Provider',80)})});
  });
  router.post('/api/fiction/:id/passage-repairs/:request', (req, res) => {
    keys(req.body, ['expected_revision', 'edit', 'action', 'quote'], 'Passage repair');
    const result = service.recover(req.params.id, req.params.request, revision(req), req.body.edit, req.body.action, req.body.quote);
    res.json({ ...result, story: expose(store.view(req.params.id)) });
  });
  router.post('/api/fiction/:id/replies', async (req, res, next) => {
    try {
      keys(req.body, ['expected_revision', 'idempotency_key', 'input', 'model', 'reasoning_effort', 'provider_id', 'quality_review','operation_plan_id','target_branch_id','expected_head_beat_id'], 'Continue story');
      const model = req.body.model === undefined ? undefined : text(req.body.model, 'Model', 300);
      const reasoningEffort = parseReasoningEffort(req.body.reasoning_effort);
      if (req.body.reasoning_effort != null && !reasoningEffort) fail('The reasoning effort is not supported.');
      const providerId = req.body.provider_id === undefined ? null : text(req.body.provider_id, 'Provider ID', 80);
      const qualityReview = req.body.quality_review === undefined ? null : text(req.body.quality_review, 'Quality review', 64);
      if (qualityReview !== null && !/^[a-f0-9]{64}$/.test(qualityReview)) fail('Review the current quality configuration.');
      const result = await service.reply({ gameId: req.params.id, expectedRevision: revision(req), idempotencyKey: req.get('Idempotency-Key') || req.body.idempotency_key, input: req.body.input, model, reasoningEffort, providerId, qualityReview,operationPlanId:req.body.operation_plan_id||null, ...(Object.hasOwn(req.body,'expected_head_beat_id')?{target:{branch_id:req.body.target_branch_id,head_beat_id:req.body.expected_head_beat_id}}:{}) });
      res.status(result.reused ? 200 : 201).json({ ...result, story: expose(result.story) });
    } catch (error) { next(error); }
  });
  return router;
}

module.exports = { createFictionRouter };
