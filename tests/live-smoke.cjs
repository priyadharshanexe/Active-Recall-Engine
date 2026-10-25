// Explicitly opt-in: exercises the real browser, Flask backend, and configured Gemini key.
// At most four generation calls; no retries. Never run as part of npm test or CI.
const {chromium, expect} = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

if (!process.argv.includes('--live')) throw new Error('Pass --live to authorize up to four real Gemini requests.');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'verification-artifacts', 'live');
fs.mkdirSync(output, {recursive: true});
const python = path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const server = spawn(python, ['-c', "from app import create_app; from waitress import serve; serve(create_app(), host='127.0.0.1', port=5077, threads=4)"], {cwd: path.join(root, 'backend'), stdio: ['ignore', 'ignore', 'ignore']});
let serverError;
server.on('error', error => {serverError = error;});
const notes = 'A cell is the basic unit of life. The cell membrane controls what enters and leaves the cell. The nucleus contains genetic material. Mitochondria release energy through cellular respiration. Plant cells have a cell wall and chloroplasts. Chloroplasts carry out photosynthesis.';
const result = {date: '2026-10-25', requests: 0, modes: {}, layouts: [], errors: []};
let browser;
(async () => {
  try {
    const deadline = Date.now() + 20000;
    let ready = false;
    while (Date.now() < deadline) {
      if (serverError) throw serverError;
      try { if ((await fetch('http://127.0.0.1:5077/')).ok) {ready = true; break;} } catch {}
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert(ready, 'Live verification server did not start');
    browser = await chromium.launch();
    const context = await browser.newContext({viewport: {width: 1280, height: 800}, reducedMotion: 'reduce'});
    const page = await context.newPage();
    page.on('pageerror', error => result.errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && !message.text().includes('favicon.ico')) result.errors.push(message.text()); });
    page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname === '/generate') result.requests += 1; });
    await page.goto('http://127.0.0.1:5077/');
    for (const mode of ['flashcard', 'quiz', 'simplify', 'summary']) {
      const button = page.locator(`#${mode}Btn`);
      const label = await button.textContent();
      await page.locator(`#${mode}Text`).fill(notes);
      const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === '/generate' && response.request().method() === 'POST', {timeout: 50000});
      const started = Date.now();
      await button.click();
      const response = await responsePromise;
      const data = await response.json();
      assert.equal(response.status(), 200, `${mode}: ${data.error || 'generation failed'}`);
      await expect(page.locator(`#${mode}Status`)).toHaveText('Study material ready.');
      await expect(button).toBeEnabled();
      await expect(button).toHaveText(label);
      result.modes[mode] = {status: response.status(), seconds: Math.round((Date.now() - started) / 100) / 10};
      if (mode === 'flashcard') {
        assert(data.flashcards.length > 0);
        await expect(page.locator('#flashcardOutput .flashcard')).toHaveCount(data.flashcards.length);
        const first = page.locator('#flashcardOutput .flashcard').first();
        await expect(first.locator('.flashcard-definition')).toBeHidden();
        await first.click();
        await expect(first.locator('.flashcard-definition')).toBeVisible();
        await expect(first.locator('.flashcard-definition')).toHaveText(data.flashcards[0].definition);
        result.modes[mode].cards = data.flashcards.length;
      } else if (mode === 'quiz') {
        assert(data.quiz.length > 0);
        const cards = page.locator('#quizOutput .quiz-card');
        await expect(cards).toHaveCount(data.quiz.length);
        for (let i = 0; i < data.quiz.length; i++) {
          const answer = i === 0 ? (data.quiz[i].answer_index + 1) % 4 : data.quiz[i].answer_index;
          await cards.nth(i).locator('input').nth(answer).check();
        }
        await page.locator('#submitQuizBtn').click();
        await expect(page.locator('.quiz-score')).toHaveText(`Score: ${data.quiz.length - 1} / ${data.quiz.length}`);
        await expect(page.locator('#quizOutput .wrong')).toHaveCount(1);
        await expect(page.locator('#quizOutput .correct')).toHaveCount(data.quiz.length - 1);
        await expect(page.locator('#weakAreaOutput')).toContainText(data.quiz[0].topic);
        await expect(page.locator('.answer-feedback')).toHaveCount(data.quiz.length);
        await expect(page.locator('#submitQuizBtn')).toBeDisabled();
        result.modes[mode].questions = data.quiz.length;
        result.modes[mode].score = `${data.quiz.length - 1}/${data.quiz.length}`;
      } else if (mode === 'simplify') {
        assert(data.simplified_explanation.trim().length > 0);
        await expect(page.locator('#simplifyOutput')).toHaveText(data.simplified_explanation);
      } else {
        assert(data.summary.length > 0);
        await expect(page.locator('#summaryOutput li')).toHaveCount(data.summary.length);
        result.modes[mode].points = data.summary.length;
      }
      await page.locator(`#${mode}Output`).scrollIntoViewIfNeeded();
      await page.screenshot({path: path.join(output, `${mode}-desktop.png`)});
      console.log(mode, 'LIVE UI PASS', JSON.stringify(result.modes[mode]));
    }
    result.generationPassed = Object.keys(result.modes).length === 4;
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({width, height: 844});
      for (const id of ['hero','flashcards','quiz','weak-area','simplify','summary']) {
        await page.locator(`#${id}`).scrollIntoViewIfNeeded();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} overflows ${width}px`);
      }
      const accessibility = await new AxeBuilder({page}).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      assert.deepEqual(accessibility.violations.map(v => ({id: v.id, targets: v.nodes.map(n => n.target)})), [], `Accessibility at ${width}px`);
      result.layouts.push({width, overflow: false, accessibilityViolations: 0});
      if (width === 390) {
        await page.locator('#quizOutput').scrollIntoViewIfNeeded();
        await page.screenshot({path: path.join(output, 'quiz-mobile.png')});
      }
    }
    assert.equal(result.requests, 4);
    assert.deepEqual(result.errors, []);
    result.passed = true;
    console.log('LIVE UI CHECK COMPLETE:', result.requests, 'requests; four widths; no runtime errors.');
  } catch (error) {
    result.passed = false;
    result.failure = error.message;
    console.error('LIVE UI CHECK FAILED:', error.message);
    process.exitCode = 1;
  } finally {
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(result, null, 2));
    if (browser) await browser.close();
    server.kill();
  }
})();
