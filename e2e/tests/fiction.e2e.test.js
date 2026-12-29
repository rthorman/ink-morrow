import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { openUnlocked, apiPost, E2E_PASSWORD } from '../auth.js';

async function startFixture(page, overrides = {}) {
  const response = await apiPost(page, '/api/fiction', {
    title: `The reunion ${Date.now()}`, premise: 'Mara returns to the quay.',
    scenario_id: 'drowned-bell',
    ...overrides,
  });
  const story = (await response.json()).story;
  await page.goto(`/#/story/${story.id}`);
  await expect(page.locator('#fictionStoryTitle')).toHaveText(story.title);
  return story;
}

async function goRoom(page, name) {
  await page.locator('#workspaceRooms').getByRole('link', { name, exact: true }).click();
  await expect(page.locator('#workspaceRooms').getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
}
async function openContribution(page) {
  // A reloaded task route restores asynchronously; wait for its sheet instead
  // of clicking the room navigation while the restored sheet is opening.
  if(new URLSearchParams(new URL(page.url()).hash.split('?')[1]||'').has('task')){await expect(page.locator('#workspaceTask')).toBeVisible();return;}
  if (await page.locator('#workspaceTask').isVisible()) return;
  await goRoom(page, 'Desk');
  await page.locator('#workspaceSteer').click();
}

async function approve(page) {
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Continue with AI', exact: true }).click();
}

test.describe('5.0 playable fiction', () => {
  test.beforeEach(async ({ page }) => openUnlocked(page));

  test('visual catalogues upload all reference kinds, freeze setup images and show a story cover', async ({ page }, testInfo) => {
    test.setTimeout(90000); const suffix = `${Date.now()}`; let paid = 0;
    await page.route('**/api/fiction/**/images/generate', async (route) => { paid++; await route.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"No live image purchase in this fixture"}' }); });
    const picture = { name: 'reference.webp', mimeType: 'image/webp', buffer: readFileSync(path.join(__dirname, '../../frontend/brand/cinder-cast.webp')) };
    await page.getByRole('link', { name: 'Visual Library', exact: true }).click();
    for (const [kind, tab] of [['world', 'Worlds'], ['character', 'Characters'], ['scribe', 'Scribes']]) {
      await page.locator('#catalogTabs').getByRole('link', { name: tab, exact: true }).click();
      await page.getByRole('button', { name: 'New entry', exact: true }).click();
      await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill(`${kind} ${suffix}`);
      await page.getByRole('dialog').getByLabel('What players notice first', { exact: true }).fill(`A visible ${kind} reference.`);
      await page.getByRole('button', { name: 'Save details', exact: true }).click(); await expect(page.getByRole('dialog')).toBeHidden();
      const card = page.locator('#catalogEntries article').filter({ has: page.getByRole('heading', { name: `${kind} ${suffix}`, exact: true }) });
      await card.getByRole('button', { name: 'Paint or upload', exact: true }).click();
      await page.getByRole('dialog').getByLabel('Image description', { exact: true }).fill(`${kind} uploaded picture`);
      await page.getByRole('dialog').getByLabel('Upload an image instead (up to 20 MB)', { exact: true }).setInputFiles(picture);
      await page.getByRole('button', { name: 'Upload image', exact: true }).click(); await expect(page.getByRole('dialog')).toBeHidden();
      await expect(card.locator('img')).toBeVisible();
    }
    await page.getByRole('link', { name: 'Your stories', exact: true }).click(); await page.getByRole('link', { name: 'Start a story', exact: true }).click();
    await page.getByRole('button', { name: 'Begin with The Garden After Rain', exact: true }).click();
    await page.getByLabel('Story title', { exact: true }).fill(`Visual story ${suffix}`);
    await page.getByText('Choose from the Visual Library (optional)', { exact: true }).click();
    await page.getByLabel('Selected world', { exact: true }).selectOption({ label: `world ${suffix}` });
    await page.getByLabel('Selected scribe', { exact: true }).selectOption({ label: `scribe ${suffix}` });
    await page.getByLabel(`character ${suffix}`, { exact: true }).check();
    await page.getByRole('button', { name: 'Begin this story', exact: true }).click(); await expect(page.locator('#fictionStoryTitle')).toHaveText(`Visual story ${suffix}`);
    await goRoom(page, 'Codex');
    await expect(page.locator('#fictionReferences img')).toHaveCount(2); await expect(page.locator('#fictionCast img')).toHaveCount(1);
    await goRoom(page, 'Gallery');
    await page.getByRole('button', { name: 'Story cover: upload or paint', exact: true }).click();
    await page.getByLabel('Image description (required for readers and export)', { exact: true }).fill('Our story cover');
    await page.getByLabel('Upload an image instead (up to 20 MB)', { exact: true }).setInputFiles(picture);
    await page.getByRole('button', { name: 'Upload image', exact: true }).click(); await expect(page.getByRole('dialog')).toBeHidden();
    await page.locator('#fictionCover img').scrollIntoViewIfNeeded();
    await expect.poll(() => page.locator('#fictionCover img').evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
    await goRoom(page, 'Desk');
    await expect(page.locator('#fictionDetails')).toBeHidden();
    await page.screenshot({ path: testInfo.outputPath('visual-reference-story.png'), fullPage: true });
    await page.getByRole('link', { name: 'Your stories', exact: true }).click();
    await expect(page.locator('#fictionShelf article').filter({ hasText: `Visual story ${suffix}` }).locator('img')).toBeVisible();
    expect(paid).toBe(0);
  });

  test('catalogue studio develops an editable AI character draft without silently saving it', async ({ page }, testInfo) => {
    await page.route('**/api/fiction/catalog/draft', async (route) => route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({
      entry: { name: 'Neris Vale', description: 'A courteous guide who never removes her rain-dark gloves.', data: {
        appearance: 'Tall, deliberate, with a silver scar beneath one eye.', personality: 'Attentive, exacting, privately superstitious.',
        background: 'She learned the drowned roads while carrying messages between rival harbours.', motive: 'Keep the old beacon from being relit.' },
      }, model: 'e2e-model', cost_usd: 0.014, billed_attempts: 1,
    }) }));
    await page.getByRole('link', { name: 'Visual Library', exact: true }).click();
    await page.locator('#catalogTabs').getByRole('link', { name: 'Characters', exact: true }).click();
    await page.getByRole('button', { name: 'New entry', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Name', { exact: true }).fill('A gloved guide');
    await page.getByRole('dialog').getByLabel('Personality', { exact: true }).fill('Careful with strangers.');
    await page.getByRole('dialog').getByRole('button', { name: 'Develop with AI', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('All currently entered reference fields');
    await page.getByRole('button', { name: 'Develop this reference', exact: true }).click();
    await expect(page.getByRole('button',{name:'Use selected candidate fields',exact:true})).toBeVisible();
    await expect(page.getByRole('dialog').getByLabel('Name',{exact:true})).toHaveValue('A gloved guide');
    await page.getByRole('button',{name:'Use selected candidate fields',exact:true}).click();
    await expect(page.getByRole('dialog').getByLabel('Name', { exact: true })).toHaveValue('Neris Vale');
    await expect(page.getByRole('dialog')).toContainText('Selected candidate fields accepted');
    await expect(page.locator('#catalogEntries article').filter({ hasText: 'Neris Vale' })).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('character-catalogue-studio.png'), fullPage: true });
    await page.getByRole('dialog').getByLabel('Name',{exact:true}).fill('Neris Vale — revised');
    await page.getByRole('button',{name:'Restore previous fields…',exact:true}).click();
    await expect(page.getByRole('dialog').getByLabel('Use name · changed since request',{exact:true})).not.toBeChecked();
    await page.getByRole('button',{name:'Restore selected previous fields',exact:true}).click();
    await expect(page.getByRole('dialog').getByLabel('Name',{exact:true})).toHaveValue('Neris Vale — revised');
    await expect(page.getByRole('dialog').getByLabel('Personality',{exact:true})).toHaveValue('Careful with strangers.');
    await page.getByRole('button', { name: 'Save & add portrait', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('image studio');
  });

  test('the running game and locked threshold share the canonical README logo', async ({ page }, testInfo) => {
    await startFixture(page);
    const logo = page.locator('.fiction-brand img');
    await expect(logo).toHaveAttribute('src', 'brand/ink-morrow-lockup.svg'); await expect(logo).toBeVisible();
    expect(await logo.evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('canonical-logo-reader.png'), fullPage: true });
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await expect(page.locator('.auth-surface__lockup')).toHaveAttribute('src', 'brand/ink-morrow-lockup.svg');
    await expect(page.locator('.auth-surface__lockup')).toBeVisible();
  });

  test('starts a reader-director story without choosing an avatar or making a paid call', async ({ page }) => {
    let paid = 0;
    await page.route('**/api/fiction/*/replies', () => { paid++; });
    await page.getByRole('link', { name: 'Start a story', exact: true }).click();
    await page.getByLabel('Story title', { exact: true }).fill('A garden opens');
    await page.getByLabel('The situation', { exact: true }).fill('An abandoned garden opens to its neighbours.');
    await page.getByRole('button', { name: 'Begin this story' }).click();
    await expect(page.locator('#fictionStoryTitle')).toHaveText('A garden opens');
    await expect(page.locator('#fictionControl')).toContainText('reader-director');
    await expect(page.locator('#fictionInputKind option')).toHaveCount(2);
    expect(paid).toBe(0);
  });

  test('clarification reviews the reader-visible scope and preserves a cancelled question', async ({ page }) => {
    await startFixture(page);
    let paid = 0;
    await page.route('**/api/fiction/*/replies', async route => { paid++; await route.abort(); });
    await openContribution(page);
    await page.locator('#fictionInputKind').selectOption('ask');
    await page.locator('#fictionDirection').fill('What did Iona see?');
    await page.locator('#fictionSend').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('public cast and facts');
    await expect(dialog).not.toContainText('hidden world truth');
    await expect(dialog).toContainText('One clarification');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.locator('#fictionDirection')).toHaveValue('What did Iona see?');
    expect(paid).toBe(0);
  });

  test('optional quality uses a separate paid review, names both roles and preserves cancelled direction', async ({ page }) => {
    await startFixture(page); let paid = 0;
    await page.route('**/api/fiction/*/replies', async (route) => { paid++; await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Fixture: no live provider request.', billed_attempts: 0 }) }); });
    await page.evaluate(() => localStorage.setItem('im-paid-consent-v1', '1'));
    await goRoom(page, 'Codex');
    await page.getByRole('button', { name: 'Story preferences', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Optional consistency quality', { exact: true }).selectOption('both');
    await page.getByRole('button', { name: 'Save preferences', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden(); await expect(page.locator('#fictionQualityState')).toContainText('up to 6');
    await openContribution(page);
    await page.locator('#fictionDirection').fill('Let the sisters take their time.'); await page.locator('#fictionSend').click();
    await expect(page.getByRole('dialog')).toContainText('Memory support'); await expect(page.getByRole('dialog')).toContainText('Standard storyteller');
    await expect(page.getByRole('dialog')).toContainText('Up to 6 model calls'); await expect(page.getByRole('dialog')).toContainText('hidden truth');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click(); expect(paid).toBe(0);
    await expect(page.locator('#fictionDirection')).toHaveValue('Let the sisters take their time.');
    await page.locator('#fictionSend').click(); await page.getByRole('button', { name: 'Continue with quality checks', exact: true }).click();
    await expect(page.locator('#fictionStatus')).toContainText('Fixture: no live provider request'); expect(paid).toBe(1);
    await page.reload(); await expect(page.locator('#fictionQualityState')).toContainText('Both model roles');
  });

  test('resumes saved prose without administration or a provider request', async ({ page }) => {
    const story = await startFixture(page);
    await page.getByRole('link', { name: 'Your stories', exact: true }).click();
    await page.locator('.fiction-card', { hasText: story.title }).getByRole('link', { name: 'Return to this story' }).click();
    await expect(page.locator('#fictionProse')).toContainText('Mara waited on the quay');
    await expect(page.locator('#fictionDetails')).toBeHidden();
    await page.reload();
    await expect(page.locator('#fictionProse')).toContainText('When Iona arrived');
  });

  test('a long story renders one passage with local Previous, Next and Latest navigation', async ({ page }) => {
    const story = await startFixture(page);
    const beats = Array.from({ length: 30 }, (_, index) => ({ ...story.beats[0], id: `page-${index}`, kind: 'scene', prose: `Readable passage ${index + 1}.` }));
    let reads = 0;
    await page.route(`**/api/fiction/${story.id}`, async (route) => {
      reads++;
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ story: { ...story, beats, head_beat_id: beats.at(-1).id } }) });
    });
    // This mocked history replaces real beat identities; begin without a device bookmark.
    await page.addInitScript(() => localStorage.removeItem('im-fiction-bookmarks-v1'));
    await page.reload(); await expect(page.locator('#fictionPageLabel')).toHaveText('Page 30 of 30');
    await expect(page.locator('.fiction-beat')).toHaveCount(1);
    await page.locator('#fictionPreviousPage').click();
    await expect(page.locator('#fictionProse')).toHaveText('Readable passage 29.');
    await expect(page.locator('#fictionPageContext')).toBeVisible();
    await page.locator('#fictionNextPage').click();
    await expect(page.locator('#fictionPageLabel')).toHaveText('Page 30 of 30');
    await page.locator('#fictionPreviousPage').click(); await page.locator('#fictionLatestPage').click();
    await expect(page.locator('#fictionProse')).toHaveText('Readable passage 30.');
    await expect(page.locator('.fiction-beat')).toHaveCount(1); expect(reads).toBe(1);
  });

  test('Continue failure stays in view beside the button instead of disappearing above the story', async ({ page }) => {
    await startFixture(page); let attempts = 0;
    await page.route('**/api/fiction/*/replies', async (route) => {
      attempts++;
      await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ code: 'AI_PROVIDER_AUTH_FAILED', error: 'The AI provider rejected its API key (401). Check the provider credential in Settings. Your InkMorrow login is still valid.' }) });
    });
    await page.locator('#fictionContinue').click(); await approve(page);
    const feedback = page.locator('#fictionActionStatus');
    await expect(feedback).toContainText('API key (401)');
    await expect(feedback).toBeInViewport();
    await expect(page.locator('#fictionContinue')).toBeEnabled();
    await expect(page.locator('#fictionProse')).toContainText('Mara waited on the quay');
    await openContribution(page);
    await page.locator('#fictionDirection').fill('Let Mara wait.');
    await expect(feedback).toContainText('API key (401)');
    expect(attempts).toBe(1);
  });

  test('illustrated manuscript and EPUB use different image layouts, and a save restores the whole story', async ({ page }, testInfo) => {
    test.setTimeout(60000);
    const story = await startFixture(page);
    await goRoom(page, 'Codex');
    await goRoom(page, 'Gallery');
    await page.getByRole('button', { name: 'Illustrate a moment', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByLabel('Image description (required for readers and export)', { exact: true }).fill('Mara waits beside the bell.');
    await page.getByLabel('Upload an image instead (up to 20 MB)', { exact: true }).setInputFiles({ name: 'cast.webp', mimeType: 'image/webp', buffer: readFileSync(path.join(__dirname, '../../frontend/brand/cinder-cast.webp')) });
    await page.getByRole('button', { name: 'Upload image', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await goRoom(page, 'Desk');
    const image = page.locator('.fiction-illustration img'); await expect(image).toBeVisible();
    await expect(image).toHaveAttribute('alt', 'Mara waits beside the bell.');
    expect(await page.locator('.fiction-beat').first().evaluate((node) => node.firstElementChild.tagName)).toBe('FIGURE');
    await page.screenshot({ path: testInfo.outputPath('illustrated-reader.png'), fullPage: true });
    await goRoom(page, 'Gate');
    await page.getByRole('button', { name: 'Make a readable book', exact: true }).click();
    await page.getByRole('button', { name: 'Preview readable book', exact: true }).click();
    await page.getByRole('button', { name: 'Build frozen edition', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Download EPUB', exact: true })).toBeVisible();
    const bookEvent = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download EPUB', exact: true }).click();
    const book = readFileSync(await (await bookEvent).path()).toString('utf8');
    expect(book).toContain('rendition:layout-pre-paginated'); expect(book).toContain('image-2.xhtml'); expect(book).toContain('text-3.xhtml');
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await goRoom(page, 'Gate');
    await page.getByRole('button', { name: 'Download a playable save', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('hidden story truth');
    const saveEvent = page.waitForEvent('download'); await page.getByRole('button', { name: 'Download private save', exact: true }).click();
    const save = await saveEvent; const buffer = readFileSync(await save.path());
    await page.getByRole('link', { name: 'Your stories', exact: true }).click();
    await page.getByRole('button', { name: 'Import a playable save', exact: true }).click();
    await page.getByLabel('InkMorrow 5 save file (up to 64 MB)', { exact: true }).setInputFiles({ name: 'story.inkmorrow5', mimeType: 'application/vnd.inkmorrow.fiction-save', buffer });
    await page.getByRole('button', { name: 'Check this save', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('1 paths');
    await page.getByRole('button', { name: 'Import as a new story', exact: true }).click();
    await expect(page.locator('#fictionStoryTitle')).toHaveText(story.title);
    expect(page.url()).not.toContain(story.id);
    await expect(page.locator('.fiction-illustration img')).toBeVisible();
  });

  test('painting shows immediate feedback, prevents duplicates and keeps direction after failure', async ({ page }) => {
    await startFixture(page); let attempts = 0; let finish;
    await page.route('**/api/fiction/*/assets/paint', async (route) => {
      attempts++; await new Promise((resolve) => { finish = resolve; });
      await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Illustrator unavailable.', billed_attempts: 1, cost_usd: null }) });
    });
    await goRoom(page, 'Codex');
    await goRoom(page, 'Gallery');
    await page.getByRole('button', { name: 'Illustrate a moment', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByLabel('Image description (required for readers and export)', { exact: true }).fill('The quay.');
    await page.getByLabel('Art direction (AI only)', { exact: true }).fill('A blue watercolor.');
    await page.getByRole('button', { name: 'Paint with AI', exact: true }).click();
    await page.getByRole('button', { name: 'Paint this image', exact: true }).click();
    await expect(page.locator('#fictionIllustrate')).toBeDisabled();
    await expect(page.locator('#fictionActionStatus')).toContainText('being handled');
    await expect.poll(() => attempts).toBe(1); finish();
    await expect(page.getByRole('dialog')).toContainText('Illustrator unavailable');
    await expect(page.getByLabel('Art direction (AI only)', { exact: true })).toHaveValue('A blue watercolor.');
    expect(attempts).toBe(1);
  });

  test('authored openings include a cast without requiring an avatar or exposing the solution', async ({ page }) => {
    await page.getByRole('link', { name: 'Start a story', exact: true }).click();
    await page.getByRole('button', { name: 'Begin with The Drowned Bell', exact: true }).click();
    await page.getByRole('button', { name: 'Begin this story' }).click();
    await expect(page.locator('#fictionProse')).toContainText('The bell had been underwater');
    await expect(page.locator('#fictionControl')).toContainText('reader-director');
    await goRoom(page, 'Codex');
    await expect(page.locator('#fictionCast')).toContainText('Iona');
    await expect(page.locator('#fictionDetails')).not.toContainText('Vale is the buyer');
  });

  test('preferences and fact retirement are explicit local changes', async ({ page }) => {
    const story = await startFixture(page, { facts: [{ id: 'old', text: 'An old detail.' }] });
    await goRoom(page, 'Codex');
    await page.getByRole('button', { name: 'Story preferences', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Pacing', { exact: true }).selectOption('reflective');
    await page.getByRole('dialog').getByLabel('Play style', { exact: true }).selectOption('living-world');
    await page.getByRole('dialog').getByLabel('Narration voice', { exact: true }).fill('Warm, unhurried prose.');
    await page.getByRole('button', { name: 'Save preferences', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    const saved = await (await page.request.get(`/api/fiction/${story.id}`)).json();
    expect(saved.story.state.voice).toBe('Warm, unhurried prose.');
    await expect(page.locator('#fictionPlayStyle')).toContainText('Living-world');
    await page.getByRole('button', { name: 'Retire a fact', exact: true }).click();
    await page.getByLabel('Fact to retire', { exact: true }).selectOption('old');
    await page.getByLabel('Reason for retiring it').fill('No longer relevant.');
    await page.getByRole('button', { name: 'Retire this fact', exact: true }).click();
    await expect(page.locator('#fictionFacts')).not.toContainText('An old detail.');
  });
  test('play style, direction scope and optional invitations are explicit without requiring a role', async ({ page }) => {
    await page.getByRole('link', { name: 'Start a story', exact: true }).click();
    await page.getByRole('button', { name: 'Begin with The Garden After Rain', exact: true }).click();
    await page.getByLabel('Play style', { exact: true }).selectOption('living-world');
    await page.getByRole('button', { name: 'Begin this story', exact: true }).click();
    await expect(page.locator('#fictionPlayStyle')).toContainText('Living-world');
    await expect(page.locator('#fictionControl')).toContainText('reader-director');
    await expect(page.locator('#fictionDirectionScope')).toHaveValue('moment');
    await openContribution(page);
    await page.getByText('Possible directions (optional)', { exact: true }).click();
    await page.locator('#fictionInvitations button').first().click();
    await expect(page.locator('#fictionDirection')).not.toHaveValue('');
    await expect(page.locator('#fictionStatus')).toContainText('nothing has happened');
    await expect(page.locator('.dialog-manager')).toBeHidden();
    await page.locator('#fictionDirectionScope').selectOption('ongoing');
    await page.getByRole('button', { name: 'Send direction', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#fictionDirectionScope')).toHaveValue('ongoing');
    await expect(page.locator('#fictionDirection')).not.toHaveValue('');
  });
  test('older memory is searchable and evidence is readable without an AI call', async ({ page }) => {
    const story = await startFixture(page);
    await apiPost(page, `/api/fiction/${story.id}/corrections`, { expected_revision: story.revision, fact: { id: 'promise', text: 'Mara promised to bring tea.' }, reason: 'A private repair reason.' });
    await page.reload(); await goRoom(page, 'Codex');
    await page.getByRole('button', { name: 'Recall older facts', exact: true }).click();
    await page.getByLabel('Find a remembered fact', { exact: true }).fill('bring tea');
    await page.getByRole('button', { name: 'Search memory', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Mara promised to bring tea.');
    await page.getByRole('dialog').getByRole('button', { name: 'Read recorded evidence', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('earlier prose was not rewritten');
    await expect(page.getByRole('dialog')).not.toContainText('A private repair reason');
  });

  test('fourth-wall preference is Living-world only and survives reload without purchasing', async ({ page }) => {
    const story = await startFixture(page); let paid = 0;
    await page.route('**/api/fiction/*/replies', () => { paid++; });
    await goRoom(page, 'Codex');
    await page.getByRole('button', { name: 'Story preferences', exact: true }).click();
    const setting = page.getByRole('dialog').getByLabel('Characters may break the fourth wall', { exact: true });
    await expect(setting).toBeHidden();
    await page.getByRole('dialog').getByLabel('Play style', { exact: true }).selectOption('living-world');
    await expect(setting).toBeVisible(); await expect(setting).toHaveValue('never');
    await setting.selectOption('rarely'); await page.getByRole('button', { name: 'Save preferences', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.locator('#fictionPlayStyle')).toContainText('Fourth-wall dialogue: Rarely');
    await page.reload(); await expect(page.locator('#fictionStoryTitle')).toHaveText(story.title);
    await expect(page.locator('#fictionPlayStyle')).toContainText('Fourth-wall dialogue: Rarely'); expect(paid).toBe(0);
  });

  test('return recap and episode questions remain local and survive reload', async ({ page }) => {
    await page.getByRole('link', { name: 'Start a story', exact: true }).click();
    await page.getByRole('button', { name: 'Begin with The Garden After Rain', exact: true }).click();
    await page.getByRole('button', { name: 'Begin this story', exact: true }).click();
    let paid = 0; await page.route('**/api/fiction/*/replies', () => { paid++; });
    await page.getByRole('button', { name: 'Catch me up', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('welcoming to all three neighbours');
    await expect(page.getByRole('dialog')).toContainText('Time away does not advance the story');
    await expect(page.getByRole('dialog')).toContainText('cooperation');
    await page.keyboard.press('Escape');
    await goRoom(page, 'Codex');
    await goRoom(page, 'Chronicle');
    await page.getByRole('button', { name: 'End this episode', exact: true }).click();
    await page.getByRole('button', { name: 'End episode', exact: true }).click();
    await goRoom(page, 'Desk');
    await page.getByRole('button', { name: 'Begin another episode', exact: true }).click();
    await page.getByLabel('Episode title', { exact: true }).fill('The next morning');
    await page.getByLabel('What question might this episode explore? (optional)', { exact: true }).fill('Who comes back?');
    await page.getByRole('button', { name: 'Begin episode', exact: true }).click();
    await page.reload(); await page.getByRole('button', { name: 'Catch me up', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Who comes back?'); expect(paid).toBe(0);
  });

  test('character inhabiting requires an explicit handoff and can be released', async ({ page }) => {
    await startFixture(page);
    await goRoom(page, 'Codex');
    await page.getByRole('button', { name: 'Inhabit Mara', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('You will decide');
    await page.getByRole('button', { name: 'Take this role', exact: true }).click();
    await expect(page.locator('#fictionControl')).toContainText('You control Mara');
    await expect(page.locator('#fictionInputKind option')).toHaveCount(4);
    await page.getByRole('button', { name: 'Return to reader-director', exact: true }).click();
    await expect(page.locator('#fictionControl')).toContainText('reader-director');
    await expect(page.locator('#fictionInputKind option')).toHaveCount(2);
  });

  test('corrects a fact and keeps it after reload without changing earlier prose', async ({ page }) => {
    await startFixture(page);
    await goRoom(page, 'Codex');
    await page.getByRole('button', { name: 'Correct a story fact' }).click();
    await page.getByLabel('What is true?').fill('Mara promised to protect her sister.');
    await page.getByLabel('Why are you correcting it?').fill('The promise was missing.');
    await page.getByRole('button', { name: 'Save correction', exact: true }).click();
    await expect(page.locator('#fictionFacts')).toContainText('promised to protect');
    await page.reload();
    await goRoom(page, 'Codex');
    await expect(page.locator('#fictionFacts')).toContainText('promised to protect');
    await expect(page.locator('#fictionProse')).toContainText('When Iona arrived');
  });

  test('rewind restores complete state while retaining the original path', async ({ page }) => {
    const story = await startFixture(page);
    await apiPost(page, `/api/fiction/${story.id}/corrections`, { expected_revision: story.revision, fact: { id: 'promise', kind: 'commitment', text: 'Mara promised to conceal the sale.', actor_id: 'mara' }, reason: 'A commitment.' });
    await page.reload();
    await goRoom(page, 'Codex');
    await expect(page.locator('#fictionFacts')).toContainText('conceal the sale');
    await goRoom(page, 'Chronicle');
    await page.getByRole('button', { name: 'Rewind a choice' }).click();
    await page.getByLabel('Continue from after this moment').selectOption(story.head_beat_id);
    await page.getByLabel('Name this path').fill('Without the promise');
    await page.getByRole('button', { name: 'Create this path', exact: true }).click();
    await expect(page.locator('#fictionFacts')).not.toContainText('conceal the sale');
    await page.locator('#fictionBranch').selectOption(story.active_branch_id);
    await expect(page.locator('#fictionFacts')).toContainText('conceal the sale');
  });

  test('hidden world facts do not appear in the reader recap', async ({ page }) => {
    await startFixture(page, { facts: [{ id: 'secret', text: 'The mayor bought the map.', visibility: 'secret', known_by: ['mara'] }] });
    await goRoom(page, 'Codex');
    await expect(page.locator('#fictionDetails')).not.toContainText('The mayor bought the map.');
    await expect(page.locator('#fictionDetails')).not.toContainText('Vale is the buyer');
  });

  test('ends and starts episodes without calling a provider', async ({ page }) => {
    await startFixture(page);
    await goRoom(page, 'Codex');
    await goRoom(page, 'Chronicle');
    await page.getByRole('button', { name: 'End this episode', exact: true }).click();
    await page.getByLabel('A short recap (optional)').fill('They can finally talk.');
    await page.getByRole('button', { name: 'End episode', exact: true }).click();
    await goRoom(page, 'Desk');
    await expect(page.locator('#fictionEnded')).toBeVisible();
    await expect(page.locator('#fictionComposer')).toBeHidden();
    await page.reload();
    await expect(page.locator('#fictionEnded')).toContainText('They can finally talk.');
    await page.getByRole('button', { name: 'Begin another episode', exact: true }).click();
    await page.getByLabel('Episode title', { exact: true }).fill('The visit');
    await page.getByRole('button', { name: 'Begin episode', exact: true }).click();
    await expect(page.locator('#fictionEpisode')).toContainText('Episode 2');
  });

  test('paid review cancellation preserves the direction', async ({ page }) => {
    await startFixture(page);
    await openContribution(page);
    await page.locator('#fictionDirection').fill('Let them speak privately.');
    await page.getByRole('button', { name: 'Send direction' }).click();
    await expect(page.getByRole('dialog')).toContainText('hidden world truth');
    await expect(page.getByRole('dialog')).toContainText('source evidence');
    await expect(page.getByRole('dialog')).toContainText('chapter handoff');
    await page.keyboard.press('Escape');
    await expect(page.locator('#fictionDirection')).toHaveValue('Let them speak privately.');
    await expect(page.locator('#fictionContinue')).toBeEnabled();
  });

  test('slow replies provide immediate feedback and cannot double-submit', async ({ page }) => {
    const story = await startFixture(page); let count = 0; let release;
    await page.route('**/api/fiction/*/replies', async (route) => {
      count++;
      await new Promise((resolve) => { release = resolve; });
      await route.fulfill({ json: { story, cost_usd: 0.01, billed_attempts: 1 } });
    });
    await page.locator('#fictionContinue').click();
    await expect(page.locator('#fictionContinue')).toBeDisabled();
    await approve(page);
    await expect.poll(() => count).toBe(1);
    await expect(page.locator('#fictionActionStatus')).toContainText('handled');
    await page.locator('#fictionSend').evaluate((node) => node.click());
    expect(count).toBe(1);
    release(); await expect(page.locator('#fictionContinue')).toBeEnabled();
  });

  test('a late reply cannot move the reader back from the shelf', async ({ page }) => {
    const story = await startFixture(page); let release;
    await page.route('**/api/fiction/*/replies', async (route) => {
      await new Promise((resolve) => { release = resolve; });
      await route.fulfill({ json: { story } });
    });
    await page.locator('#fictionContinue').click(); await approve(page);
    await expect.poll(() => Boolean(release)).toBe(true);
    await page.getByRole('link', { name: 'Your stories', exact: true }).click();
    await expect(page.locator('#shelfScreen')).toBeVisible(); release();
    await expect(page.locator('#readerScreen')).toBeHidden();
  });

  test('failed paid work keeps the draft and does not retry automatically', async ({ page }) => {
    await startFixture(page); let count = 0;
    await page.route('**/api/fiction/*/replies', async (route) => {
      count++; await route.fulfill({ status: 502, json: { error: 'The story response was invalid.', billed_attempts: 1, cost_usd: 0.01 } });
    });
    await openContribution(page);
    await page.locator('#fictionDirection').fill('Keep the reunion quiet.');
    await page.getByRole('button', { name: 'Send direction' }).click(); await approve(page);
    await expect(page.locator('#fictionStatus')).toContainText('invalid');
    await expect(page.locator('#fictionDirection')).toHaveValue('Keep the reunion quiet.');
    await expect(page.locator('#fictionContinue')).toBeEnabled(); expect(count).toBe(1);
  });

  test('locking clears prose and requires authentication again', async ({ page }) => {
    await startFixture(page);
    const deliverLogout = Promise.withResolvers();
    let revoked = false;
    await page.route('**/api/auth/logout', async (route) => {
      const response = await route.fetch();
      revoked = response.ok();
      await deliverLogout.promise;
      await route.fulfill({ response });
    });
    try {
      await page.locator('#lockBtn').click();
      await expect(page.locator('.container')).toBeHidden();
      await expect(page.locator('#fictionProse')).toBeEmpty();
      await expect.poll(() => revoked).toBe(true);
      expect((await page.request.get('/api/fiction')).status()).toBe(401);
      await expect(page.locator('#authPassword')).toBeDisabled();
      await expect(page.locator('#authLoginForm button[type="submit"]')).toBeDisabled();
    } finally {
      deliverLogout.resolve();
    }
    await expect(page.locator('#authLoginForm')).toBeVisible();
    await page.locator('#authPassword').fill(E2E_PASSWORD);
    await page.locator('#authLoginForm button[type="submit"]').click();
    await expect(page.locator('#fictionProse')).toContainText('Mara waited');
  });

  test('read-only path inspection excludes future and sibling facts without changing the active destination',async({page},testInfo)=>{
    const original=await startFixture(page);
    const corrected=(await(await apiPost(page,`/api/fiction/${original.id}/corrections`,{expected_revision:original.revision,fact:{id:'future-promise',kind:'fact',text:'A later promise belongs to the original path.',visibility:'public'},reason:'Private evidence reason'})).json()).story;
    const sibling=(await(await apiPost(page,`/api/fiction/${original.id}/branches`,{expected_revision:corrected.revision,name:'An unread alternative',beat_id:original.head_beat_id})).json()).story;
    await page.reload();await goRoom(page,'Chronicle');
    await page.getByLabel('Browse path',{exact:true}).selectOption(original.active_branch_id);
    await expect(page.locator('#workspaceHistory')).toContainText('A story fact was corrected');await page.screenshot({path:testInfo.outputPath('b2-chronicle.png')});
    const after=await(await page.request.get(`/api/fiction/${original.id}`)).json();expect(after.story.active_branch_id).toBe(sibling.active_branch_id);expect(after.story.revision).toBe(sibling.revision);
    await page.goto(`/#/story/${original.id}/codex?branch=${original.active_branch_id}&at=${original.head_beat_id}`);
    await expect(page.locator('#inspectionCodex')).toContainText('Inspect this moment');
    await expect(page.locator('#inspectionCodex')).not.toContainText('A later promise');
    await expect(page.locator('#workspaceCurrentCodex')).toBeHidden();await page.screenshot({path:testInfo.outputPath('b2-codex.png')});
    await page.getByRole('button',{name:'Open private owner planning…'}).click();await expect(page.locator('#inspectionPlanning')).toContainText('Private owner planning');
    await goRoom(page,'Desk');await expect(page.locator('#inspectionPlanning')).toHaveCount(0);
    await expect(page.locator('#inspectionReader')).toContainText('Read-only inspection');await page.screenshot({path:testInfo.outputPath('b2-inspected-desk.png')});
  });

  test('private contributions survive reload and Lock while browser storage holds no draft prose',async({page})=>{
    const story=await startFixture(page);await openContribution(page);const text='Stay with this private unfinished direction.';
    await page.locator('#fictionDirection').fill(text);await expect(page.locator('#contributionDraftState')).toContainText('saved on the server');
    const stored=await page.evaluate(()=>JSON.stringify({...localStorage}));expect(stored).not.toContain(text);
    await page.reload();await openContribution(page);await expect(page.locator('#fictionDirection')).toHaveValue(text);
    await page.locator('#workspaceTaskClose').click();await page.locator('#lockBtn').click();await expect(page.locator('#fictionDirection')).toHaveValue('');
    const response=await page.request.get(`/api/fiction/${story.id}/planning`);expect(response.status()).toBe(401);
  });

  test('a lost setup creation response recovers the original story after reload',async({page})=>{
    await page.goto('/#/new');await page.locator('#fictionTitle').fill('A recovered creation');await page.locator('#fictionPremise').fill('A quiet harbour after the rain.');
    let createdId=null;
    await page.route('**/api/fiction',async route=>{
      if(route.request().method()!=='POST'){await route.continue();return;}
      const response=await route.fetch();const result=await response.json();createdId=result.story?.id;await route.abort();
    });
    await page.getByRole('button',{name:'Begin this story',exact:true}).click();
    await expect(page.locator('#fictionStatus')).toContainText('Cannot reach the server');expect(createdId).toBeTruthy();
    await page.unroute('**/api/fiction');await page.reload();
    await expect(page.getByRole('button',{name:'Open the created story',exact:true})).toBeVisible();
    await page.getByRole('button',{name:'Open the created story',exact:true}).click();
    await expect(page.locator('#fictionStoryTitle')).toHaveText('A recovered creation');expect(page.url()).toContain(createdId);
  });

  test('core surfaces have no detected WCAG A/AA violations', async ({ page }) => {
    test.setTimeout(60000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const story = await startFixture(page);
    for (const route of ['/#/stories', '/#/new', `/#/story/${story.id}`, '/#/settings']) {
      await page.goto(route);
      await page.waitForFunction(() => !document.body.classList.contains('im-gated'));
      await expect(page.locator('#fictionMain h1:visible')).toBeVisible();
      const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(result.violations, `${route}: ${result.violations.map((item) => item.id).join(', ')}`).toEqual([]);
    }
  });

  test('reading and controls reflow on narrow and enlarged layouts', async ({ page }) => {
    await startFixture(page);
    for (const width of [320, 390, 768, 1200]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.documentElement.style.setProperty('--fiction-reading-size', '24px'));
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await expect(page.locator('#fictionContinue')).toBeVisible();
      const nav = await page.locator('#workspaceRooms').boundingBox();
      if (width < 900) expect(Math.abs(nav.y + nav.height - 900)).toBeLessThanOrEqual(2);
    }
  });

  test('five production rooms preserve reading return and reach every existing tool without buying generation', async ({ page }, testInfo) => {
    const story = await startFixture(page); let paid = 0;
    const beats = [story.beats[0], ...['second', 'third'].map(id => ({ ...story.beats[0], id, kind: 'scene', prose: `The ${id} saved passage.`, summary: `The ${id} moment` }))];
    await page.route(`**/api/fiction/${story.id}`, route => route.fulfill({ json: { story: { ...story, beats, head_beat_id: 'third' } } }));
    await page.route('**/api/fiction/*/replies', async route => { paid++; await route.abort(); });
    await page.reload(); await expect(page.locator('#fictionStoryTitle')).toHaveText(story.title);
    await page.locator('#fictionLatestPage').click(); await page.locator('#fictionPreviousPage').click();
    for (const room of ['Chronicle', 'Codex', 'Gallery', 'Gate', 'Desk']) {
      await goRoom(page, room);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      expect(results.violations, room).toEqual([]);
    }
    await expect(page.locator('#fictionProse')).toHaveText('The second saved passage.');
    await page.reload(); await expect(page.locator('#fictionProse')).toHaveText('The second saved passage.');
    await goRoom(page, 'Codex'); await expect(page.getByText('Inspect public records at a chosen moment.', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Correct a story fact', exact: true })).toBeVisible();
    await goRoom(page, 'Gallery'); await expect(page.getByRole('button', { name: 'Illustrate a moment', exact: true })).toBeVisible();
    await goRoom(page, 'Gate'); await expect(page.getByRole('button', { name: 'Make a readable book', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download a playable save', exact: true })).toBeVisible();
    await goRoom(page, 'Desk'); await page.screenshot({ path: testInfo.outputPath('b1-production-desk.png') });
    expect(paid).toBe(0);
  });

  test('browser Back cancels the paid review and keeps the contribution draft without a request', async ({ page }) => {
    await startFixture(page); let paid = 0;
    await page.route('**/api/fiction/*/replies', async route => { paid++; await route.abort(); });
    await openContribution(page); await page.locator('#fictionDirection').fill('Let the reunion remain awkward.');
    await page.getByRole('button', { name: 'Send direction', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('hidden world truth');
    await expect(page.getByRole('dialog')).toContainText('source evidence');
    await expect(page.getByRole('dialog')).toContainText('chapter handoff');
    await page.goBack(); await expect(page.locator('#workspaceTask')).toBeHidden();
    await expect(page.locator('.dialog-manager')).toBeHidden();
    await expect(page.locator('#workspaceSteer')).toBeEnabled();
    await openContribution(page); await expect(page.locator('#fictionDirection')).toHaveValue('Let the reunion remain awkward.');
    await page.keyboard.press('Escape'); await expect(page.locator('#workspaceTask')).toBeHidden();
    expect(paid).toBe(0);
  });

  test('late completion while browsing Chronicle does not steal the room or reading cursor', async ({ page }) => {
    const story = await startFixture(page); let finish;
    await page.route('**/api/fiction/*/replies', async route => {
      await new Promise(resolve => { finish = resolve; });
      await route.fulfill({ json: { story: { ...story, revision: 2, head_beat_id: 'new', beats: [...story.beats, { ...story.beats[0], id: 'new', kind: 'scene', prose: 'A newly completed passage.' }] } } });
    });
    await page.locator('#fictionContinue').click(); await approve(page);
    await expect.poll(() => Boolean(finish)).toBe(true); await goRoom(page, 'Chronicle');
    finish(); await expect(page.locator('#fictionContinue')).toBeEnabled();
    await expect(page.locator('#workspaceChronicle')).toBeVisible();
    await goRoom(page, 'Desk'); await expect(page.locator('#fictionProse')).not.toContainText('A newly completed passage.');
    await expect(page.locator('#workspaceNewPassage')).toBeVisible();
    await page.locator('#fictionLatestPage').click(); await expect(page.locator('#fictionProse')).toContainText('A newly completed passage.');
  });

  test('Settings reading preferences are local and Lock clears content before logout returns', async ({ page }) => {
    await startFixture(page); await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByLabel('Reading typeface', { exact: true }).selectOption('system');
    await page.getByLabel('Line spacing', { exact: true }).selectOption('2.1');
    await page.getByLabel('Reading paper', { exact: true }).selectOption('dusk');
    await page.locator('#workspaceReturn').click();
    await expect(page.locator('#fictionProse')).toHaveCSS('line-height', '37.8px');
    let finish;
    await page.route('**/api/auth/logout', async route => { await new Promise(resolve => { finish = resolve; }); await route.fulfill({ json: { state: 'locked' } }); });
    await page.getByRole('button', { name: 'Lock', exact: true }).click();
    await expect(page.locator('#fictionProse')).toBeEmpty(); await expect(page.locator('#workspaceHistory')).toBeEmpty();
    await expect(page.locator('#authLoginForm')).toBeVisible();
    await expect.poll(() => Boolean(finish)).toBe(true); finish();
  });

  test('a late media failure cannot replace a recap opened after changing rooms', async ({ page }) => {
    await startFixture(page); let finish;
    await page.route('**/api/fiction/*/assets/paint', async route => {
      await new Promise(resolve => { finish = resolve; });
      await route.fulfill({ status: 502, json: { error: 'Illustrator unavailable.', billed_attempts: 1 } });
    });
    await goRoom(page, 'Gallery'); await page.getByRole('button', { name: 'Illustrate a moment', exact: true }).click();
    await page.getByLabel('Image description (required for readers and export)', { exact: true }).fill('The harbour.');
    await page.getByRole('button', { name: 'Paint with AI', exact: true }).click();
    await page.getByRole('button', { name: 'Paint this image', exact: true }).click();
    await expect.poll(() => Boolean(finish)).toBe(true);
    await goRoom(page, 'Desk'); await page.getByRole('button', { name: 'Catch me up', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Return to this story');
    finish(); await expect(page.locator('#fictionContinue')).toBeEnabled();
    await expect(page.getByRole('dialog')).toContainText('Return to this story');
    await expect(page.getByRole('dialog')).not.toContainText('Illustrator unavailable.');
  });

  test('Back from a painting review cancels without reopening the abandoned Gallery task', async ({ page }) => {
    await startFixture(page); let attempts = 0;
    await page.route('**/api/fiction/*/assets/paint', async route => { attempts++; await route.abort(); });
    await goRoom(page, 'Gallery'); await page.getByRole('button', { name: 'Illustrate a moment', exact: true }).click();
    await page.getByLabel('Image description (required for readers and export)', { exact: true }).fill('The harbour.');
    await page.getByRole('button', { name: 'Paint with AI', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Paint this moment?');
    await page.goBack(); await expect(page.locator('#workspaceDesk')).toBeVisible();
    await expect(page.locator('#fictionContinue')).toBeEnabled(); await expect(page.getByRole('dialog')).toBeHidden();
    expect(attempts).toBe(0);
  });
});
