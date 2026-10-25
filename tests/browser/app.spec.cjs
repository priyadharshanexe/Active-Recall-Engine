const {test, expect} = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const question = {question: 'Which text includes quotes?', options: ['He said "yes"', 'No', 'Maybe', 'Never'], answer_index: 0, topic: 'Quoted text', explanation: 'The first option contains quotation marks.'};
async function mock(page, data, status = 200) {
  await page.route('**/generate', route => route.fulfill({status, json: data}));
}
async function generate(page, mode) {
  await page.locator(`#${mode}Text`).fill('Cells are the basic units of living organisms.');
  await page.locator(`#${mode}Btn`).click();
}

test.beforeEach(async ({page}) => { await page.goto('/'); });

test('flashcards render hostile strings as text and reveal via keyboard', async ({page}) => {
  const payload = '<img src=x onerror="window.injected=true">';
  await mock(page, {flashcards: [{term: payload, definition: 'A "quoted" answer'}]});
  await generate(page, 'flashcard');
  const card = page.locator('#flashcardOutput button');
  await expect(card.locator('.flashcard-term')).toHaveText(payload);
  await expect(card.locator('img')).toHaveCount(0);
  await expect(card.locator('.flashcard-definition')).toBeHidden();
  await card.focus();
  await page.keyboard.press('Enter');
  await expect(card).toHaveAttribute('aria-expanded', 'true');
  await expect(card.locator('.flashcard-definition')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(card.locator('.flashcard-definition')).toBeHidden();
  await expect(page.locator('#flashcardBtn')).toHaveText('Generate Flashcards');
  expect(await page.evaluate(() => window.injected)).toBeUndefined();
});

test('quiz requires answers, grades quoted options, and submits once', async ({page}) => {
  await mock(page, {quiz: [question]});
  await generate(page, 'quiz');
  await page.locator('#submitQuizBtn').click();
  await expect(page.locator('#quizStatus')).toContainText('Answer every question');
  await page.getByLabel('He said "yes"', {exact: true}).check();
  await page.locator('#submitQuizBtn').click();
  await expect(page.locator('.quiz-score')).toHaveText('Score: 1 / 1');
  await expect(page.locator('#submitQuizBtn')).toBeDisabled();
  await expect(page.locator('.answer-feedback')).toContainText(question.explanation);
  await expect(page.locator('.quiz-card')).toHaveClass(/correct/);
  await expect(page.locator('.quiz-card')).not.toHaveClass(/wrong/);
  await expect(page.locator('.quiz-score')).toHaveCount(1);
  await expect(page.getByLabel('He said "yes"', {exact: true})).toBeChecked();
  await expect(page.getByLabel('He said "yes"', {exact: true})).toBeDisabled();
});

test('new quiz clears old revision and score state', async ({page}) => {
  await mock(page, {quiz: [question]});
  await generate(page, 'quiz');
  await page.getByLabel('No', {exact: true}).check();
  await page.locator('#submitQuizBtn').click();
  await expect(page.locator('#weakAreaOutput')).toContainText('Quoted text');
  await expect(page.locator('.quiz-card')).toHaveClass(/wrong/);
  await generate(page, 'quiz');
  await expect(page.locator('#weakAreaOutput')).toHaveText('Complete a quiz to see what to revise.');
  await expect(page.locator('.quiz-score')).toHaveCount(0);
  await expect(page.locator('#submitQuizBtn')).toBeEnabled();
});

test('empty quiz never permits a misleading submission', async ({page}) => {
  await mock(page, {quiz: []});
  await generate(page, 'quiz');
  await expect(page.locator('#quizStatus')).toContainText('No valid quiz');
  await expect(page.locator('#submitQuizBtn')).toHaveCount(0);
  await expect(page.locator('#weakAreaOutput')).not.toContainText('All answers correct');
});

test('simplification and summary show literal content safely', async ({page}) => {
  await mock(page, {simplified_explanation: '<b>Literal explanation</b>'});
  await generate(page, 'simplify');
  await expect(page.locator('#simplifyOutput')).toHaveText('<b>Literal explanation</b>');
  await expect(page.locator('#simplifyOutput b')).toHaveCount(0);
  await page.unroute('**/generate');
  await mock(page, {summary: ['First point', '<script>window.injected=true</script>']});
  await generate(page, 'summary');
  await expect(page.locator('#summaryOutput li')).toHaveCount(2);
  await expect(page.locator('#summaryOutput script')).toHaveCount(0);
});

test('real backend missing-key error is visible and button recovers', async ({page}) => {
  await generate(page, 'summary');
  await expect(page.locator('#summaryStatus')).toContainText('not configured');
  await expect(page.locator('#summaryBtn')).toHaveText('Generate Summary');
  await expect(page.locator('#summaryBtn')).toBeEnabled();
  await expect(page.locator('#summaryOutput')).toHaveAttribute('aria-busy', 'false');
});

test('HTTP error text is safe and retry succeeds', async ({page}) => {
  await mock(page, {error: '<img src=x onerror="window.injected=true">'}, 429);
  await generate(page, 'summary');
  await expect(page.locator('#summaryStatus')).toContainText('<img');
  await expect(page.locator('#summaryStatus img')).toHaveCount(0);
  await page.unroute('**/generate');
  await mock(page, {summary: ['Recovered']});
  await generate(page, 'summary');
  await expect(page.locator('#summaryOutput')).toHaveText('Recovered');
  await expect(page.locator('#summaryStatus')).not.toHaveClass(/error/);
});

test('empty input and malformed response have useful errors', async ({page}) => {
  await page.locator('#summaryBtn').click();
  await expect(page.locator('#summaryStatus')).toHaveText('Enter some study notes first.');
  await mock(page, {summary: 'wrong type'});
  await generate(page, 'summary');
  await expect(page.locator('#summaryStatus')).toContainText('No valid summary');
  await page.unroute('**/generate');
  await page.route('**/generate', route => route.fulfill({status: 502, contentType: 'text/html', body: '<h1>Gateway error</h1>'}));
  await generate(page, 'summary');
  await expect(page.locator('#summaryStatus')).toContainText('unreadable response');
});

test('timeout restores controls and permits retry', async ({page}) => {
  await page.clock.install();
  await page.route('**/generate', () => {});
  await generate(page, 'summary');
  await expect(page.locator('#summaryBtn')).toBeDisabled();
  await page.clock.runFor(45001);
  await expect(page.locator('#summaryStatus')).toContainText('timed out');
  await expect(page.locator('#summaryBtn')).toBeEnabled();
});

test('navigation is keyboard accessible and long sections update indicator', async ({page}) => {
  const link = page.locator('.mode-card[href="#flashcards"]');
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#flashcards$/);
  await mock(page, {flashcards: Array.from({length: 20}, (_, i) => ({term: `Term ${i}`, definition: 'Answer'}))});
  await generate(page, 'flashcard');
  await page.locator('#flashcardOutput button').nth(10).scrollIntoViewIfNeeded();
  await expect(page.locator('#current-section')).toHaveText('Flashcards');
});

test('layout fits viewport and has no automated accessibility violations', async ({page}, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const id of ['hero', 'flashcards', 'quiz', 'simplify', 'summary', 'weak-area']) {
    await page.locator(`#${id}`).scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  }
  const results = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
  expect(results.violations).toEqual([]);
  expect(errors).toEqual([]);
  await page.locator('#hero').scrollIntoViewIfNeeded();
  await page.screenshot({path: testInfo.outputPath('home.png')});
});

test('generated quiz passes accessibility checks', async ({page}, testInfo) => {
  await mock(page, {quiz: [question]});
  await generate(page, 'quiz');
  const results = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
  expect(results.violations).toEqual([]);
  await page.screenshot({path: testInfo.outputPath('quiz.png')});
});

test('invalid JSON value and network failure recover without internal errors', async ({page}) => {
  await mock(page, null);
  await generate(page, 'summary');
  await expect(page.locator('#summaryStatus')).toContainText('invalid response');
  await page.unroute('**/generate');
  await page.route('**/generate', route => route.abort('failed'));
  await generate(page, 'summary');
  await expect(page.locator('#summaryStatus')).toContainText('Unable to reach the server');
  await expect(page.locator('#summaryBtn')).toBeEnabled();
});

test('populated study tools fit narrow phone and tablet layouts', async ({page}, testInfo) => {
  await mock(page, {flashcards: [{term: 'What does the nucleus contain?', definition: 'Genetic material.'}]});
  await generate(page, 'flashcard');
  await page.unroute('**/generate');
  await mock(page, {quiz: [question]});
  await generate(page, 'quiz');
  await page.getByLabel('No', {exact: true}).check();
  await page.locator('#submitQuizBtn').click();
  await page.unroute('**/generate');
  await mock(page, {simplified_explanation: 'Cells are the building blocks of life.\nThe nucleus stores genetic material.'});
  await generate(page, 'simplify');
  await page.unroute('**/generate');
  await mock(page, {summary: ['A cell is the basic unit of life.', 'The nucleus contains genetic material.']});
  await generate(page, 'summary');
  for (const width of [320, 768]) {
    await page.setViewportSize({width, height: 844});
    for (const id of ['hero', 'flashcards', 'quiz', 'weak-area', 'simplify', 'summary']) {
      await page.locator(`#${id}`).scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} at ${width}px`).toBeTruthy();
    }
    const results = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
    expect(results.violations).toEqual([]);
    await page.locator('#quizOutput').scrollIntoViewIfNeeded();
    await page.screenshot({path: testInfo.outputPath(`populated-${width}.png`)});
  }
});

test('an older cached template cannot strand the generation button', async ({page}) => {
  await page.route('**/static/script.js', route => route.continue());
  await page.route('http://127.0.0.1:5057/', async route => {
    const response = await route.fetch();
    let html = await response.text();
    html = html.replace(/<p id="(?:flashcard|quiz|simplify|summary)Status"[^>]*><\/p>/g, '');
    html = html.replace(/<main[^>]*>/, '').replace('</main>', '');
    await route.fulfill({response, body: html});
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await mock(page, {flashcards: [{term: 'A question', definition: 'An answer'}]});
  await generate(page, 'flashcard');
  await expect(page.locator('#flashcardStatus')).toHaveText('Study material ready.');
  await expect(page.locator('#flashcardBtn')).toBeEnabled();
  await expect(page.locator('#flashcardOutput .flashcard')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('temporary Simplify failure keeps notes and needs an explicit retry', async ({page}) => {
  let requests = 0;
  await page.route('**/generate', route => {
    requests += 1;
    return requests === 1
      ? route.fulfill({status: 503, headers: {'Retry-After': '5'}, json: {code: 'provider_unavailable', error: 'Gemini is temporarily unavailable. Wait a few seconds, then click the generate button again. Your notes are still here.'}})
      : route.fulfill({json: {simplified_explanation: 'Plants turn sunlight into energy stored in sugar.'}});
  });
  const notes = 'Plants use sunlight, water, and carbon dioxide to make glucose.';
  await page.locator('#simplifyText').fill(notes);
  await page.locator('#simplifyBtn').click();
  await expect(page.locator('#simplifyStatus')).toContainText('temporarily unavailable');
  await expect(page.locator('#simplifyText')).toHaveValue(notes);
  await expect(page.locator('#simplifyBtn')).toBeEnabled();
  expect(requests).toBe(1);
  await page.locator('#simplifyBtn').click();
  await expect(page.locator('#simplifyOutput')).toHaveText('Plants turn sunlight into energy stored in sugar.');
  await expect(page.locator('#simplifyStatus')).not.toHaveClass(/error/);
  expect(requests).toBe(2);
});

test('summary has a readable panel aligned with the notes input', async ({page}, testInfo) => {
  await mock(page, {summary: [
    'Photosynthesis converts light energy into chemical energy stored in glucose, using carbon dioxide and water within plant chloroplasts.',
    'The process occurs in two stages: light-dependent reactions within thylakoid membranes and the Calvin cycle within the stroma.',
    'Glucose supports plant growth, is used for cellular respiration, or is stored as starch for future energy needs.',
    'Photosynthetic rates are constrained by light intensity, carbon dioxide levels, and temperature.'
  ]});
  await page.locator('#summaryText').fill(require('node:fs').readFileSync('tests/fixtures/photosynthesis.txt', 'utf8'));
  await page.locator('#summaryBtn').click();
  await expect(page.locator('#summaryStatus')).toHaveText('Study material ready.');
  const input = await page.locator('#summaryText').boundingBox();
  const output = await page.locator('#summaryOutput').boundingBox();
  expect(input.width).toBeCloseTo(output.width, 0);
  expect(input.height).toBeGreaterThanOrEqual(160);
  expect(await page.locator('#summaryText').evaluate(e => getComputedStyle(e).fontFamily)).toContain('Segoe UI');
  expect(await page.locator('#summaryOutput li').first().evaluate(e => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
  await page.locator('#summary').scrollIntoViewIfNeeded();
  const results = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
  expect(results.violations).toEqual([]);
  await page.screenshot({path: testInfo.outputPath('summary-refined.png'), fullPage: false});
});
