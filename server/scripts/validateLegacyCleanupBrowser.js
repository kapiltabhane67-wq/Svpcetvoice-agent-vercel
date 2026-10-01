import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/kapil/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
const report = { checks: [], pageErrors: [], questions: [] };
page.on('pageerror', error => report.pageErrors.push(error.message));
page.on('request', request => { if (request.url().endsWith('/api/knowledge/query')) report.questions.push(request.postDataJSON().question); });
try {
  await page.goto('http://127.0.0.1:3199');
  await page.waitForSelector('.program-card[data-assertion-id]', { timeout: 20000 });
  report.programmeCards = await page.locator('.program-card[data-assertion-id]').count();
  assert.ok(report.programmeCards > 0);
  assert.equal(await page.locator('#programs [data-knowledge-status]').getAttribute('data-knowledge-status'), 'ok');
  report.checks.push('real Stage-8 programmes rendered with assertion IDs');
  await page.locator('#programs').screenshot({ path: 'docs/stage-11-programmes.png' });
  await page.goto('http://127.0.0.1:3199/apply');
  await page.waitForSelector('#verified-programmes option', { state: 'attached', timeout: 20000 });
  await page.locator('input[name="courseInterest"]').fill('Requested programme for staff review');
  assert.equal(await page.locator('input[name="courseInterest"]').inputValue(), 'Requested programme for staff review');
  report.checks.push('application suggestions use Stage 8; manual/draft interests remain editable');
  for (const url of ['/api/website/context','/api/website/programs','/api/telephony/voice']) {
    assert.equal((await page.request.get('http://127.0.0.1:3199'+url)).status(),410);
  }
  report.checks.push('retired knowledge/telephone routes return 410');
  await page.goto('http://127.0.0.1:3199/login');
  assert.ok(await page.locator('input[type="password"]').count());
  report.checks.push('login renders');
  await page.route('**/api/knowledge/query', route => route.fulfill({ status: 503, json: { status: 'service_unavailable' } }));
  await page.goto('http://127.0.0.1:3199');
  await page.waitForSelector('#programs [data-knowledge-status="service_unavailable"]');
  assert.equal(await page.locator('.program-card').count(),0);
  report.checks.push('knowledge outage shows status, never static programme fallback');
  assert.deepEqual(report.pageErrors,[]); report.pass=true;
} catch(error) { report.pass=false; report.failure=error.message; throw error; }
finally { await fs.writeFile('docs/stage-11-browser-validation.json', JSON.stringify(report,null,2)); await browser.close(); }
console.log(JSON.stringify(report));
