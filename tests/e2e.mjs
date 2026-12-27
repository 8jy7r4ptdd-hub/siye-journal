import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const C = require('../assets/js/core.js');
const PORT = Number(process.env.E2E_PORT) || 4188;
const BASE = process.env.BASE_URL || `http://127.0.0.1:${PORT}`;
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HEADLESS = process.env.HEADED ? false : true;
const FIXED_NOW = new Date('2026-09-03T09:58:00+08:00').getTime();
const TODAY = '2026-09-03';
const FILTER = process.env.E2E_FILTER || '';

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

let serverProcess = null;
let browser = null;

async function waitForServer(url, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // not ready yet
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw new Error(`Server did not become ready at ${url}`);
}

async function beforeAll() {
  if (!process.env.BASE_URL) {
    serverProcess = spawn(process.execPath, ['server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT) },
      stdio: 'ignore',
    });
    await waitForServer(`${BASE}/tests/print-harness.html`);
  }
  browser = await chromium.launch({ executablePath: CHROME, headless: HEADLESS });
}

async function afterAll() {
  if (browser) await browser.close();
  if (serverProcess) serverProcess.kill('SIGTERM');
}

async function openPrintHarness() {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const page = await context.newPage();
  await page.goto(`${BASE}/tests/print-harness.html`, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return { context, page };
}

async function openApp(options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport || { width: 1440, height: 900 },
    timezoneId: 'Asia/Shanghai',
    acceptDownloads: true,
    isMobile: Boolean(options.isMobile),
    hasTouch: Boolean(options.isMobile),
  });
  await context.addInitScript((fixed) => {
    const RealDate = Date;
    class FixedDate extends RealDate {
      constructor(...args) {
        if (args.length === 0) super(fixed);
        else super(...args);
      }
      static now() {
        return fixed;
      }
    }
    Object.setPrototypeOf(FixedDate, RealDate);
    window.Date = FixedDate;
  }, FIXED_NOW);
  if (options.state) {
    await context.addInitScript((seedJson) => {
      if (!sessionStorage.getItem('__siye_e2e_seeded')) {
        localStorage.setItem('siye.journal.v1', seedJson);
        sessionStorage.setItem('__siye_e2e_seeded', '1');
      }
    }, JSON.stringify(options.state));
  }
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  await page.goto(options.path ? `${BASE}/${options.path}` : BASE, { waitUntil: 'load' });
  const finish = async () => {
    await context.close();
    assert.deepEqual(errors, [], `browser reported errors: ${errors.join(' | ')}`);
  };
  return { context, page, errors, finish };
}

async function stored(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('siye.journal.v1') || 'null'));
}

async function waitStored(page, predicate, timeout = 4000) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeout) {
    last = await stored(page);
    try {
      if (last && predicate(last)) return last;
    } catch {
      // predicate can throw while the shape is incomplete
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 60));
  }
  throw new Error(`stored state did not match: ${JSON.stringify(last)}`);
}

async function waitText(page, selector, needle, timeout = 4000) {
  await page.waitForFunction(
    ({ selector: sel, needle: text }) => {
      const node = document.querySelector(sel);
      return Boolean(node && node.textContent.includes(text));
    },
    { selector, needle },
    { timeout },
  );
}

function stateWith(dayOverrides) {
  const state = C.freshState(TODAY);
  for (const [key, day] of Object.entries(dayOverrides)) state.days[key] = day;
  return state;
}

function sampleDay() {
  return C.makeSampleDay();
}

function heavyDay(count = 24) {
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    entries.push(
      C.makeEntry({
        id: `heavy-${i}`,
        time: `${String(7 + (i % 15)).padStart(2, '0')}:${i % 2 ? '35' : '05'}`,
        food: `第 ${i + 1} 份：一碗热汤面、半份蔬菜和一杯温水`,
        place: i % 2 ? '厨房' : '工作',
        star: i === 8,
        vl: i === 12 ? 'V' : '',
        feeling:
          '今天的事情比想象中多，我吃得很急，脑子里一直在想下午的会议。' +
          '写下来只是为了看清当时发生了什么，而不是责怪自己。',
      }),
    );
  }
  return {
    plan: '早餐 —— 8:00\n午餐 —— 12:30',
    issue: '今晚早点睡。',
    entries,
  };
}

function countPdfPages(file) {
  const text = readFileSync(file).toString('latin1');
  return (text.match(/\/Type\s*\/Page\b/g) || []).length;
}

async function previewInfo(page) {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll('.preview-card')];
    const stage = [...document.querySelectorAll('#printStage .print-page')];
    return {
      cards: cards.length,
      stage: stage.length,
      days: stage.map((p) => p.dataset.day),
      pages: stage.map((p) => p.dataset.page),
      gridColumns: getComputedStyle(document.querySelector('#previewGrid')).gridTemplateColumns,
      boxes: cards.slice(0, 4).map((card) => {
        const rect = card.getBoundingClientRect();
        return { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width) };
      }),
      sub: document.querySelector('#bookletSub').textContent,
      frames: [...document.querySelectorAll('.print-frame')].map((frame) => ({
        width: Math.round(frame.clientWidth),
        height: Math.round(frame.clientHeight),
        transform: frame.querySelector('.print-page')?.style.transform || '',
      })),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

async function openBooklet(app) {
  await app.page.locator('#openBooklet').click();
  await app.page.waitForSelector('#view-booklet:not([hidden])');
  await app.page.waitForFunction(() => document.querySelectorAll('.preview-card').length >= 4, null, { timeout: 5000 });
  await app.page.waitForTimeout(200);
}

async function downloadPdf(page, target) {
  mkdirSync(resolve(ROOT, 'tests/downloads'), { recursive: true });
  const downloadPromise = page.waitForEvent('download', { timeout: 90000 });
  await page.locator('#downloadPdf').click();
  const download = await downloadPromise;
  const filename = download.suggestedFilename();
  const file = resolve(ROOT, 'tests/downloads', filename);
  await download.saveAs(file);
  await page.waitForFunction(() => {
    const button = document.querySelector('#downloadPdf');
    return button && !button.disabled;
  });
  return { filename, file, target };
}

async function openPrivacy(app) {
  await app.page.locator('.top-actions [data-open="privacy"]').click();
  await app.page.waitForSelector('#privacyDialog[open]');
  await app.page.waitForTimeout(80);
}

async function exportBackupFile(app) {
  mkdirSync(resolve(ROOT, 'tests/downloads'), { recursive: true });
  const downloadPromise = app.page.waitForEvent('download', { timeout: 15000 });
  await app.page.locator('#exportBackup').click();
  const download = await downloadPromise;
  const filename = download.suggestedFilename();
  const file = resolve(ROOT, 'tests/downloads', filename);
  await download.saveAs(file);
  return { filename, file, json: JSON.parse(readFileSync(file, 'utf8')) };
}

test('print: an empty four-day book renders four blank A4 forms', async () => {
  const { context, page } = await openPrintHarness();
  try {
    const result = await page.evaluate(() => {
      const C = window.SiyeCore;
      const state = C.freshState('2026-09-03');
      const built = window.SiyePrint.buildPages(document.getElementById('stage'), state, '2026-09-03');
      const pages = [...document.querySelectorAll('.print-page')];
      return {
        count: built.pages.length,
        days: pages.map((p) => p.dataset.day),
        widths: pages.map((p) => Math.round(p.getBoundingClientRect().width)),
        heights: pages.map((p) => Math.round(p.getBoundingClientRect().height)),
        headers: pages.map((p) => [...p.querySelectorAll('th')].map((th) => th.textContent.trim())),
        entries: pages.map((p) => p.querySelectorAll('.pp-entry-row').length),
        overflow: pages.map((p) => p.scrollHeight - p.clientHeight),
      };
    });
    assert.equal(result.count, 4);
    assert.deepEqual(result.days, ['2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06']);
    for (const width of result.widths) assert.ok(Math.abs(width - 794) <= 2, `width ${width}`);
    for (const height of result.heights) assert.ok(Math.abs(height - 1123) <= 2, `height ${height}`);
    for (const header of result.headers) {
      assert.deepEqual(header, ['时间', '进食的食物和饮料', '进食地点', '*', 'V/L', '情境、想法和感受']);
    }
    assert.deepEqual(result.entries, [0, 0, 0, 0]);
    assert.deepEqual(result.overflow, [0, 0, 0, 0]);
  } finally {
    await context.close();
  }
});

test('print: sample day keeps figure 24 order, plan, star and issue note', async () => {
  const { context, page } = await openPrintHarness();
  try {
    const result = await page.evaluate(() => {
      const C = window.SiyeCore;
      const state = C.freshState('2026-09-03');
      state.days['2026-09-03'] = C.makeSampleDay();
      const built = window.SiyePrint.buildPages(document.getElementById('stage'), state, '2026-09-03');
      const first = built.pages[0];
      const rows = [...first.querySelectorAll('.pp-table tbody tr')].map((row) => row.className);
      return {
        pageCount: built.pages.length,
        rowClasses: rows,
        plan: first.querySelector('.pp-plan-row .pp-cell-text')?.textContent || '',
        issue: first.querySelector('.pp-issue-row .pp-cell-text')?.textContent || '',
        stars: [...first.querySelectorAll('.pp-star')].map((cell) => cell.textContent.trim()),
        foods: [...first.querySelectorAll('.pp-entry-row .pp-food')].map((cell) => cell.textContent.trim()),
        vls: [...first.querySelectorAll('.pp-vl')].map((cell) => cell.textContent.trim()),
        overflow: first.scrollHeight - first.clientHeight,
      };
    });
    assert.equal(result.pageCount, 4);
    assert.match(result.plan, /早餐/);
    assert.match(result.issue, /今晚要早点睡/);
    assert.equal(result.rowClasses[0], 'pp-plan-row');
    assert.equal(result.rowClasses[1], 'pp-entry-row');
    const beforeFiller = result.rowClasses.filter((name) => name !== 'pp-filler');
    assert.equal(beforeFiller[beforeFiller.length - 1], 'pp-issue-row');
    assert.equal(result.rowClasses[result.rowClasses.length - 1], 'pp-filler');
    assert.equal(result.stars.filter(Boolean).length, 1);
    assert.deepEqual(result.vls, ['', '', '', '', '', '']);
    assert.deepEqual(result.foods, [
      '咖啡\n1 碗燕麦片',
      '咖啡',
      '番茄汤\n1 片面包\n橙子\n咖啡',
      '2 块饼干',
      '番茄意面（大份）\n沙拉\n无糖可乐',
      '1 碗水果沙拉',
    ]);
    assert.equal(result.overflow, 0);
  } finally {
    await context.close();
  }
});

test('print: a heavy day continues on new pages without clipping any entry', async () => {
  const { context, page } = await openPrintHarness();
  try {
    const result = await page.evaluate(() => {
      const C = window.SiyeCore;
      const state = C.freshState('2026-09-03');
      const entries = [];
      for (let i = 0; i < 24; i += 1) {
        entries.push(
          C.makeEntry({
            id: `heavy-${i}`,
            time: `${String(7 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`,
            food: `第 ${i + 1} 份：一碗热汤面、半份蔬菜和一杯温水`,
            place: '厨房',
            star: i === 8,
            vl: i === 12 ? 'V' : '',
            feeling:
              '今天的事情比想象中多，我吃得很急，脑子里一直在想下午的会议。' +
              '写下来只是为了看清当时发生了什么，而不是责怪自己。',
          }),
        );
      }
      state.days['2026-09-03'] = {
        plan: '早餐 —— 8:00\n午餐 —— 12:30',
        issue: '今晚早点睡。',
        entries,
      };
      const built = window.SiyePrint.buildPages(document.getElementById('stage'), state, '2026-09-03');
      const pages = built.pages;
      return {
        total: pages.length,
        dayPages: built.dayMeta[0].pageIndexes.length,
        entries: pages.flatMap((p) => [...p.querySelectorAll('.pp-entry-row .pp-food')].map((c) => c.textContent.trim())),
        plans: pages.reduce((n, p) => n + p.querySelectorAll('.pp-plan-row').length, 0),
        issues: pages.reduce((n, p) => n + p.querySelectorAll('.pp-issue-row').length, 0),
        headers: pages.map((p) => p.querySelectorAll('th').length),
        overflow: pages.map((p) => p.scrollHeight - p.clientHeight),
        tableFit: pages.map((p) => {
          const table = p.querySelector('.pp-table').getBoundingClientRect();
          const sheet = p.querySelector('.pp-sheet').getBoundingClientRect();
          return Math.ceil(table.bottom - sheet.bottom);
        }),
        continuationSuffix: pages.filter((p) => p.querySelector('.pp-meta').textContent.includes('续')).length,
      };
    });
    assert.ok(result.dayPages >= 2, `dayPages ${result.dayPages}`);
    assert.equal(result.total, 4 + result.dayPages - 1);
    assert.equal(result.entries.length, 24);
    assert.equal(new Set(result.entries).size, 24);
    assert.equal(result.plans, 1);
    assert.equal(result.issues, 1);
    assert.ok(result.headers.every((count) => count === 6));
    assert.ok(result.overflow.every((gap) => gap <= 0), JSON.stringify(result.overflow));
    assert.ok(result.tableFit.every((gap) => gap <= 1), JSON.stringify(result.tableFit));
    assert.ok(result.continuationSuffix >= 1);
  } finally {
    await context.close();
  }
});

test('print: one oversized entry is split into safe row parts instead of being clipped', async () => {
  const { context, page } = await openPrintHarness();
  try {
    const result = await page.evaluate(() => {
      const C = window.SiyeCore;
      const longFood = Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 份：一碗热汤面和半份蔬菜，外加一杯温水`).join('\n');
      const longFeeling =
        '今天的事情比想象中多，我吃得很急，脑子里一直在想下午的会议。写下来只是为了看清当时发生了什么，而不是责怪自己。'.repeat(12);
      const longPlace = '厨房'.repeat(80);
      const state = C.freshState('2026-09-03');
      state.days['2026-09-03'] = {
        plan: '',
        issue: '',
        entries: [
          C.makeEntry({
            id: 'huge',
            time: '12:10',
            food: longFood,
            place: longPlace,
            star: true,
            vl: 'L',
            feeling: longFeeling,
          }),
        ],
      };
      const built = window.SiyePrint.buildPages(document.getElementById('stage'), state, '2026-09-03');
      const pages = built.pages;
      const parts = [...document.querySelectorAll('.pp-entry-row')];
      const squash = (value) => value.replace(/\s+/g, '');
      return {
        rows: parts.length,
        pages: pages.length,
        food: squash(parts.map((row) => row.querySelector('.pp-food').textContent).join('')),
        feeling: squash(parts.map((row) => row.querySelector('.pp-feeling').textContent).join('')),
        place: squash(parts.map((row) => row.querySelector('.pp-place').textContent).join('')),
        expectedFood: squash(longFood),
        expectedFeeling: squash(longFeeling),
        expectedPlace: squash(longPlace),
        stars: document.querySelectorAll('.pp-entry-row .pp-star').length
          ? [...document.querySelectorAll('.pp-entry-row .pp-star')].filter((cell) => cell.textContent.trim()).length
          : 0,
        vls: [...document.querySelectorAll('.pp-entry-row .pp-vl')].filter((cell) => cell.textContent.trim()).map((cell) => cell.textContent.trim()),
        overflow: pages.map((p) => p.scrollHeight - p.clientHeight),
        tableFit: pages.map((p) => {
          const table = p.querySelector('.pp-table').getBoundingClientRect();
          const sheet = p.querySelector('.pp-sheet').getBoundingClientRect();
          return Math.ceil(table.bottom - sheet.bottom);
        }),
        continuations: [...document.querySelectorAll('.pp-entry-row .pp-time')].filter((cell) => cell.textContent.includes('续')).length,
      };
    });
    assert.ok(result.rows >= 3, `rows ${result.rows}`);
    assert.equal(result.food, result.expectedFood);
    assert.equal(result.feeling, result.expectedFeeling);
    assert.equal(result.place, result.expectedPlace);
    assert.equal(result.stars, 1);
    assert.deepEqual(result.vls, ['L']);
    assert.ok(result.continuations >= 2);
    assert.ok(result.overflow.every((gap) => gap <= 0), JSON.stringify(result.overflow));
    assert.ok(result.tableFit.every((gap) => gap <= 1), JSON.stringify(result.tableFit));
  } finally {
    await context.close();
  }
});

test('record: first load shows a blank paper page and four day tabs', async () => {
  const app = await openApp();
  try {
    const { page } = app;
    await page.waitForSelector('#view-record');
    assert.equal(await page.locator('#view-record').isVisible(), true);
    assert.equal(await page.locator('#view-booklet').isVisible(), false);
    assert.match(await page.locator('#dayTitle').textContent(), /9月3日，星期四/);
    assert.match(await page.locator('#groupRange').textContent(), /9月3日\s*—\s*9月6日/);
    const tabs = await page.locator('#bookletTabs .day-tab').evaluateAll((nodes) =>
      nodes.map((node) => ({ date: node.dataset.date, selected: node.getAttribute('aria-selected') })),
    );
    assert.deepEqual(tabs, [
      { date: '2026-09-03', selected: 'true' },
      { date: '2026-09-04', selected: 'false' },
      { date: '2026-09-05', selected: 'false' },
      { date: '2026-09-06', selected: 'false' },
    ]);
    assert.deepEqual(
      await page.locator('#entryTable thead th').allTextContents(),
      ['时间', '进食的食物和饮料', '进食地点', '*', 'V/L', '情境、想法和感受'],
    );
    assert.equal(await page.locator('#emptyState').isVisible(), true);
    assert.equal(await page.locator('.entry-row').count(), 0);
    assert.match(await page.locator('#saveStatus').textContent(), /已保存在本机/);
    assert.match(await page.locator('#openBooklet').textContent(), /四日合订/);
  } finally {
    await app.finish();
  }
});

test('record: adding a row, filling every field, saving and reloading keeps the entry', async () => {
  const app = await openApp();
  try {
    const { page } = app;
    await page.locator('#emptyAdd').click();
    const row = page.locator('.entry-row').first();
    await row.waitFor();
    assert.equal(await row.locator('.field-time').inputValue(), '09:55');
    await row.locator('.field-food').fill('燕麦粥\n温水');
    await row.locator('.field-place').fill('厨房');
    await row.locator('.field-feeling').fill('早上有点赶，但坐下来吃完了。');
    await waitStored(page, (state) => state.days[TODAY]?.entries?.[0]?.feeling === '早上有点赶，但坐下来吃完了。');
    await waitText(page, '#saveStatus', '已保存在本机');
    assert.match(await page.locator('#entryCount').textContent(), /1\s*条/);
    assert.match(await page.locator(`#bookletTabs .day-tab[data-date="${TODAY}"]`).textContent(), /1\s*条/);
    const saved = await stored(page);
    assert.deepEqual(
      {
        time: saved.days[TODAY].entries[0].time,
        food: saved.days[TODAY].entries[0].food,
        place: saved.days[TODAY].entries[0].place,
        feeling: saved.days[TODAY].entries[0].feeling,
        star: saved.days[TODAY].entries[0].star,
        vl: saved.days[TODAY].entries[0].vl,
      },
      {
        time: '09:55',
        food: '燕麦粥\n温水',
        place: '厨房',
        feeling: '早上有点赶，但坐下来吃完了。',
        star: false,
        vl: '',
      },
    );
    await page.reload({ waitUntil: 'load' });
    const reloaded = page.locator('.entry-row').first();
    await reloaded.waitFor();
    assert.equal(await reloaded.locator('.field-food').inputValue(), '燕麦粥\n温水');
    assert.equal(await reloaded.locator('.field-place').inputValue(), '厨房');
    assert.equal(await reloaded.locator('.field-feeling').inputValue(), '早上有点赶，但坐下来吃完了。');
    assert.match(await page.locator('#saveStatus').textContent(), /已保存在本机/);
  } finally {
    await app.finish();
  }
});

test('record: star and V/L save, delete offers undo, and blank drafts are discarded', async () => {
  const app = await openApp();
  try {
    const { page } = app;
    await page.locator('#emptyAdd').click();
    const row = page.locator('.entry-row').first();
    await row.locator('.field-food').fill('2 块饼干');
    await row.locator('.field-place').fill('办公室');
    await row.locator('.field-star').check();
    await row.locator('.field-vl').selectOption('V/L');
    await row.locator('.field-feeling').fill('有点累，想歇一会儿。');
    await waitStored(page, (state) => state.days[TODAY]?.entries?.[0]?.star === true && state.days[TODAY].entries[0].vl === 'V/L');

    await page.locator('#addEntry').click();
    await page.locator('.entry-row').nth(1).waitFor();
    await page.locator('#bookletTabs .day-tab[data-date="2026-09-04"]').click();
    await waitText(page, '#dayTitle', '9月4日');
    await page.locator('#bookletTabs .day-tab[data-date="2026-09-03"]').click();
    await waitText(page, '#dayTitle', '9月3日');
    await page.locator('.entry-row').first().waitFor();
    assert.equal(await page.locator('.entry-row').count(), 1);
    const afterDraft = await stored(page);
    assert.equal(afterDraft.days[TODAY].entries.length, 1);

    await page.locator('.row-delete').first().click();
    await page.locator('#emptyState').waitFor();
    assert.equal(await page.locator('.entry-row').count(), 0);
    await page.locator('#toastUndo').click();
    await page.locator('.entry-row').first().waitFor();
    assert.equal(await page.locator('.entry-row').count(), 1);
    assert.equal(await page.locator('.field-food').inputValue(), '2 块饼干');
    assert.equal(await page.locator('.field-star').isChecked(), true);
    assert.equal(await page.locator('.field-vl').inputValue(), 'V/L');
    await waitStored(page, (state) => state.days[TODAY]?.entries?.length === 1);
  } finally {
    await app.finish();
  }
});

test('record: the example button fills a figure-24 page and saves it', async () => {
  const app = await openApp();
  try {
    const { page } = app;
    await page.locator('#loadSample').click();
    await page.locator('.entry-row').nth(5).waitFor();
    assert.equal(await page.locator('.entry-row').count(), 6);
    assert.equal(await page.locator('#planInput').inputValue(), C.makeSampleDay().plan);
    assert.equal(await page.locator('#issueInput').inputValue(), C.makeSampleDay().issue);
    assert.equal(await page.locator('.field-star').nth(3).isChecked(), true);
    assert.equal(await page.locator('.field-food').nth(0).inputValue(), '咖啡\n1 碗燕麦片');
    assert.match(await page.locator('#entryCount').textContent(), /6\s*条/);
    await waitStored(page, (state) => state.days[TODAY]?.entries?.length === 6);
    await page.reload({ waitUntil: 'load' });
    await page.locator('.entry-row').nth(5).waitFor();
    assert.equal(await page.locator('.entry-row').count(), 6);
    assert.equal(await page.locator('#issueInput').inputValue(), C.makeSampleDay().issue);
  } finally {
    await app.finish();
  }
});

test('record: day tabs, group arrows, date jump and today navigation keep the four-day book coherent', async () => {
  const app = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  try {
    const { page } = app;
    await page.locator('.entry-row').first().waitFor();
    await page.locator('#bookletTabs .day-tab[data-date="2026-09-04"]').click();
    await waitText(page, '#dayTitle', '9月4日，星期五');
    assert.equal(await page.locator('#emptyState').isVisible(), true);
    assert.match(await page.locator('#sheetDate').textContent(), /9\s*月\s*4\s*日/);

    await page.locator('#nextGroup').click();
    await waitText(page, '#groupRange', '9月7日');
    await waitText(page, '#dayTitle', '9月7日，星期一');
    assert.deepEqual(
      await page.locator('#bookletTabs .day-tab').evaluateAll((nodes) => nodes.map((node) => node.dataset.date)),
      ['2026-09-07', '2026-09-08', '2026-09-09', '2026-09-10'],
    );
    await page.locator('#prevGroup').click();
    await waitText(page, '#dayTitle', '9月3日，星期四');

    await page.locator('#dateJump').fill('2026-12-31');
    await waitText(page, '#dayTitle', '12月31日，星期四');
    assert.match(await page.locator('#groupRange').textContent(), /2026年12月28日\s*—\s*12月31日/);
    assert.deepEqual(
      await page.locator('#bookletTabs .day-tab').evaluateAll((nodes) => nodes.map((node) => node.dataset.date)),
      ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'],
    );
    assert.equal(
      await page.locator('#bookletTabs .day-tab[data-date="2026-12-31"]').getAttribute('aria-selected'),
      'true',
    );

    await page.locator('#bookletTabs .day-tab[data-date="2026-12-31"]').focus();
    await page.keyboard.press('ArrowRight');
    await waitText(page, '#dayTitle', '1月1日，星期五');
    assert.match(await page.locator('#groupRange').textContent(), /2027年1月1日\s*—\s*1月4日/);
    assert.equal(
      await page.locator('#bookletTabs .day-tab[data-date="2027-01-01"]').getAttribute('aria-selected'),
      'true',
    );

    await page.locator('#goToday').click();
    await waitText(page, '#dayTitle', '9月3日，星期四');
    assert.equal(await page.locator('.entry-row').count(), 6);
  } finally {
    await app.finish();
  }
});

test('record: the guide dialog opens with the column explanations and closes', async () => {
  const app = await openApp();
  try {
    const { page } = app;
    await page.locator('button[data-open="guide"]').first().click();
    const dialog = page.locator('#guideDialog');
    await dialog.waitFor({ state: 'visible' });
    const text = await dialog.textContent();
    assert.match(text, /困扰/);
    assert.match(text, /V\s*\/\s*L|V\/L/);
    assert.match(text, /只保存在/);
    await dialog.locator('[data-close]').first().click();
    await page.waitForFunction(() => !document.querySelector('#guideDialog').open);
  } finally {
    await app.finish();
  }
});

test('record: loading the example over existing notes asks before replacing them', async () => {
  const app = await openApp();
  try {
    const { page } = app;
    await page.locator('#planInput').fill('今天先按平时的时间吃饭。');
    await waitStored(page, (state) => state.days[TODAY]?.plan === '今天先按平时的时间吃饭。');
    await page.locator('#loadSample').click();
    await page.waitForSelector('#confirmDialog[open]');
    assert.match(await page.locator('#confirmTitle').textContent(), /示例/);
    await page.locator('#confirmCancel').click();
    await page.waitForFunction(() => document.querySelector('#confirmDialog').open === false);
    assert.equal(await page.locator('.entry-row').count(), 0);
    assert.equal(await page.locator('#planInput').inputValue(), '今天先按平时的时间吃饭。');

    await page.locator('#loadSample').click();
    await page.waitForSelector('#confirmDialog[open]');
    await page.locator('#confirmAction').click();
    await page.locator('.entry-row').nth(5).waitFor();
    assert.equal(await page.locator('#planInput').inputValue(), C.makeSampleDay().plan);
    await waitStored(page, (state) => state.days[TODAY]?.entries?.length === 6);
  } finally {
    await app.finish();
  }
});

test('record: a failed local save is reported instead of pretending the entry is safe', async () => {
  const app = await openApp();
  try {
    const { page } = app;
    await page.evaluate(() => {
      Storage.prototype.setItem = function blockedSetItem() {
        throw new DOMException('storage is full', 'QuotaExceededError');
      };
    });
    await page.locator('#emptyAdd').click();
    await page.locator('.field-food').first().fill('燕麦粥');
    await waitText(page, '#saveStatus', '保存失败');
    assert.match(await page.locator('#saveStatus').textContent(), /请先导出备份/);
    assert.equal(await page.locator('#saveStatus').evaluate((node) => node.classList.contains('is-error')), true);
    assert.equal(await page.locator('.entry-row').count(), 1);
  } finally {
    await app.finish();
  }
});

test('booklet: preview opens as a 2x2 spread of four A4 pages from the record screen', async () => {
  const app = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  try {
    const { page } = app;
    await openBooklet(app);
    assert.equal(await page.locator('#view-record').isVisible(), false);
    assert.equal(await page.locator('#view-booklet').isVisible(), true);
    assert.match(await page.locator('#bookletTitle').textContent(), /四日合订/);
    assert.equal(await page.evaluate(() => window.location.hash), '#booklet');
    const info = await previewInfo(page);
    assert.equal(info.cards, 4);
    assert.equal(info.stage, 4);
    assert.deepEqual(info.days, ['2026-09-03', '2026-09-04', '2026-09-05', '2026-09-06']);
    assert.match(info.sub, /9月3日\s*—\s*9月6日/);
    assert.match(info.sub, /共 4 页/);
    assert.equal(info.gridColumns.split(' ').length, 2);
    assert.ok(Math.abs(info.boxes[0].top - info.boxes[1].top) <= 1, JSON.stringify(info.boxes));
    assert.ok(info.boxes[2].top > info.boxes[0].top + 100, JSON.stringify(info.boxes));
    assert.ok(Math.abs(info.boxes[0].left - info.boxes[2].left) <= 1, JSON.stringify(info.boxes));
    assert.ok(info.boxes[1].left > info.boxes[0].left + 100, JSON.stringify(info.boxes));
    for (const frame of info.frames) {
      assert.ok(frame.height > 200, JSON.stringify(frame));
      assert.match(frame.transform, /^scale\(/);
    }
    assert.equal(info.overflow, 0);
    assert.match(await page.locator('#previewGrid .preview-card').first().textContent(), /第 1 页/);
    assert.equal(await page.locator('#printStage .pp-entry-row').count(), 6);
    assert.equal(await page.locator('#printStage .pp-plan-row').count(), 1);
    assert.equal(await page.locator('#printStage .pp-issue-row').count(), 1);
    assert.match(await page.locator('#bookletStart').inputValue(), /2026-09-03/);
  } finally {
    await app.finish();
  }
});

test('booklet: changing the start date re-renders four consecutive days and arrow/today controls work', async () => {
  const app = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  try {
    const { page } = app;
    await openBooklet(app);
    await page.locator('#bookletStart').fill('2026-09-04');
    await waitText(page, '#bookletSub', '9月4日');
    let info = await previewInfo(page);
    assert.deepEqual(info.days, ['2026-09-04', '2026-09-05', '2026-09-06', '2026-09-07']);
    assert.match(info.sub, /9月4日\s*—\s*9月7日/);
    assert.equal(await page.locator('#printStage .pp-entry-row').count(), 0);

    await page.locator('#bookletPrev').click();
    await waitText(page, '#bookletSub', '8月31日');
    info = await previewInfo(page);
    assert.deepEqual(info.days, ['2026-08-31', '2026-09-01', '2026-09-02', '2026-09-03']);
    assert.equal(await page.locator('#printStage .pp-entry-row').count(), 6);

    await page.locator('#bookletNext').click();
    await waitText(page, '#bookletSub', '9月4日');
    assert.equal((await previewInfo(page)).days[0], '2026-09-04');

    await page.locator('#bookletToday').click();
    await waitText(page, '#bookletSub', '9月3日');
    info = await previewInfo(page);
    assert.equal(info.days[0], '2026-09-03');
    assert.equal(info.cards, 4);
  } finally {
    await app.finish();
  }
});

test('booklet: downloading creates a PDF whose pages match the rendered preview', async () => {
  const app = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  try {
    const { page } = app;
    await openBooklet(app);
    const info = await previewInfo(page);
    const download = await downloadPdf(page, info.stage);
    assert.equal(download.filename, '四页-2026-09-03_2026-09-06.pdf');
    const stats = await page.evaluate(() => ({
      toast: document.querySelector('#toastMessage').textContent,
      label: document.querySelector('#downloadPdf').textContent.trim(),
    }));
    assert.match(stats.label, /下载 PDF/);
    assert.equal(countPdfPages(download.file), info.stage);
    assert.ok(readFileSync(download.file).length > 30000, 'PDF should contain the four page images');
    assert.equal(await page.locator('#bookletNotice').isVisible(), false);
  } finally {
    await app.finish();
  }
});

test('booklet: native print hides the app, keeps A4 pages and produces four PDF pages', async () => {
  const app = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  try {
    const { page } = app;
    await openBooklet(app);
    await page.emulateMedia({ media: 'print' });
    const printView = await page.evaluate(() => ({
      topbar: getComputedStyle(document.querySelector('.app-topbar')).display,
      main: getComputedStyle(document.querySelector('#main')).display,
      mobileNav: getComputedStyle(document.querySelector('.mobile-nav')).display,
      stage: getComputedStyle(document.querySelector('#printStage')).position,
      pages: document.querySelectorAll('#printStage .print-page').length,
      size: [...document.querySelectorAll('#printStage .print-page')].map((p) => {
        const style = getComputedStyle(p);
        return { breakAfter: style.breakAfter, pageBreakAfter: style.pageBreakAfter };
      }),
    }));
    assert.equal(printView.topbar, 'none');
    assert.equal(printView.main, 'none');
    assert.equal(printView.mobileNav, 'none');
    assert.equal(printView.stage, 'static');
    assert.equal(printView.pages, 4);
    for (const entry of printView.size.slice(0, -1)) {
      assert.ok(entry.breakAfter === 'page' || entry.pageBreakAfter === 'always', JSON.stringify(entry));
    }
    await page.emulateMedia({ media: 'screen' });
    mkdirSync(resolve(ROOT, 'tests/downloads'), { recursive: true });
    const file = resolve(ROOT, 'tests/downloads', 'native-print.pdf');
    await page.pdf({ path: file, format: 'A4', printBackground: true, preferCSSPageSize: true });
    assert.equal(countPdfPages(file), 4);
  } finally {
    await app.finish();
  }
});

test('record: browser print from the record view prints the current four-day book', async () => {
  const app = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  try {
    const { page } = app;
    await page.locator('.entry-row').first().waitFor();
    assert.equal(await page.locator('#printStage .print-page').count(), 0);
    await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    assert.equal(await page.locator('#printStage .print-page').count(), 4);
    assert.equal(await page.locator('#printStage .pp-entry-row').count(), 6);
    mkdirSync(resolve(ROOT, 'tests/downloads'), { recursive: true });
    const file = resolve(ROOT, 'tests/downloads', 'native-print-from-record.pdf');
    await page.pdf({ path: file, format: 'A4', printBackground: true, preferCSSPageSize: true });
    assert.equal(countPdfPages(file), 4);
  } finally {
    await app.finish();
  }
});

test('booklet: a day with 24 entries continues across pages in preview and in the downloaded PDF', async () => {
  const app = await openApp({ state: stateWith({ '2026-09-04': heavyDay() }) });
  try {
    const { page } = app;
    await openBooklet(app);
    await page.locator('#bookletStart').fill('2026-09-03');
    await waitText(page, '#bookletSub', '9月3日');
    const info = await previewInfo(page);
    assert.ok(info.stage > 4, `stage pages: ${info.stage}`);
    assert.equal(info.cards, info.stage);
    assert.equal(
      info.cards,
      Number((info.sub.match(/共\s*(\d+)\s*页/) || [])[1]),
      info.sub,
    );
    const dayPages = info.days.filter((day) => day === '2026-09-04').length;
    assert.ok(dayPages >= 2, `continuation pages for 09-04: ${dayPages}`);
    assert.equal(await page.locator('#printStage .pp-plan-row').count(), 1);
    assert.equal(await page.locator('#printStage .pp-issue-row').count(), 1);
    const download = await downloadPdf(page, info.stage);
    assert.equal(countPdfPages(download.file), info.stage);
  } finally {
    await app.finish();
  }
});

test('privacy: backup exports the real saved data and explains what it counts', async () => {
  const state = stateWith({
    [TODAY]: sampleDay(),
    '2026-09-05': {
      plan: '',
      issue: '',
      entries: [C.makeEntry({ id: 'extra-1', time: '12:10', food: '番茄汤', place: '厨房' })],
    },
  });
  const app = await openApp({ state });
  try {
    const { page } = app;
    await openPrivacy(app);
    assert.match(await page.locator('#privacyStats').textContent(), /已记录 2 天\s*·\s*7 条/);
    const backup = await exportBackupFile(app);
    assert.match(backup.filename, /^四页备份-2026-09-03\.json$/);
    assert.equal(backup.json.app, 'siye');
    assert.equal(backup.json.version, 1);
    assert.equal(backup.json.anchorDate, TODAY);
    assert.deepEqual(Object.keys(backup.json.days).sort(), ['2026-09-03', '2026-09-05']);
    assert.equal(backup.json.days[TODAY].entries.length, 6);
    assert.equal(backup.json.days['2026-09-05'].entries[0].food, '番茄汤');
    assert.match(await page.locator('#privacyNotice').textContent(), /备份/);
  } finally {
    await app.finish();
  }
});

test('privacy: a valid backup replaces current data after file pick and confirmation', async () => {
  const first = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  let backup;
  try {
    await openPrivacy(first);
    backup = await exportBackupFile(first);
  } finally {
    await first.finish();
  }

  const oldState = stateWith({
    '2026-09-04': {
      plan: '',
      issue: '',
      entries: [C.makeEntry({ id: 'old-1', time: '09:00', food: '旧记录', place: '家' })],
    },
  });
  oldState.anchorDate = '2026-09-04';
  const app = await openApp({ state: oldState });
  try {
    const { page } = app;
    await openPrivacy(app);
    const chooserPromise = page.waitForEvent('filechooser');
    await page.locator('#importBackup').click();
    const chooser = await chooserPromise;
    await chooser.setFiles(backup.file);
    await page.waitForSelector('#confirmDialog[open]');
    assert.match(await page.locator('#confirmTitle').textContent(), /替换/);
    assert.match(await page.locator('#confirmMessage').textContent(), /1 天/);
    assert.match(await page.locator('#confirmMessage').textContent(), /6 条/);
    assert.equal(await page.locator('#privacyDialog').evaluate((dialog) => dialog.open), false);
    await page.locator('#confirmAction').click();
    await page.locator('.entry-row').nth(5).waitFor();
    const after = await stored(page);
    assert.deepEqual(Object.keys(after.days), [TODAY]);
    assert.equal(after.days[TODAY].entries.length, 6);
    assert.equal(after.days['2026-09-04'], undefined);
    assert.equal(after.anchorDate, TODAY);
    assert.equal(await page.locator('.entry-row').count(), 6);
    await page.waitForFunction(() => document.querySelector('#confirmDialog').open === false);
  } finally {
    await app.finish();
  }
});

test('privacy: unreadable or foreign JSON is rejected without changing data', async () => {
  const seeded = stateWith({ [TODAY]: sampleDay() });
  const app = await openApp({ state: seeded });
  try {
    const { page } = app;
    await openPrivacy(app);
    const before = await page.evaluate(() => localStorage.getItem('siye.journal.v1'));
    await page.locator('#importFile').setInputFiles({
      name: 'not-json.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{not json', 'utf8'),
    });
    await page.waitForSelector('#privacyNotice:not([hidden])');
    assert.match(await page.locator('#privacyNotice').textContent(), /无法读取|不是四页/);
    assert.equal(await page.locator('#confirmDialog').evaluate((dialog) => dialog.open), false);
    assert.equal(await page.evaluate(() => localStorage.getItem('siye.journal.v1')), before);

    await page.locator('#importFile').setInputFiles({
      name: 'other-app.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ app: 'another-app', version: 1, days: {} }), 'utf8'),
    });
    await page.waitForFunction(() => {
      const notice = document.querySelector('#privacyNotice');
      return notice && !notice.hidden && /不是四页/.test(notice.textContent);
    });
    assert.equal(await page.locator('#confirmDialog').evaluate((dialog) => dialog.open), false);
    assert.equal(await page.evaluate(() => localStorage.getItem('siye.journal.v1')), before);
    assert.equal(await page.locator('.entry-row').count(), 6);
  } finally {
    await app.finish();
  }
});

test('privacy: changing the booklet anchor re-groups the four day tabs and persists', async () => {
  const app = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  try {
    const { page } = app;
    await openPrivacy(app);
    await page.locator('#anchorInput').fill('2026-09-01');
    await waitStored(page, (state) => state.anchorDate === '2026-09-01');
    await page.locator('#privacyDialog [data-close]').first().click();
    await page.waitForFunction(() => document.querySelector('#privacyDialog').open === false);
    await waitText(page, '#groupRange', '2026年9月1日 — 9月4日');
    assert.deepEqual(
      await page.locator('#bookletTabs .day-tab').evaluateAll((nodes) => nodes.map((node) => node.dataset.date)),
      ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04'],
    );
    assert.equal(
      await page.locator('#bookletTabs .day-tab[data-date="2026-09-03"]').getAttribute('aria-selected'),
      'true',
    );
    assert.equal(await page.locator('.entry-row').count(), 6);
  } finally {
    await app.finish();
  }
});

test('record: clearing one day asks first, removes only that day and can be cancelled', async () => {
  const state = stateWith({
    [TODAY]: sampleDay(),
    '2026-09-05': {
      plan: '',
      issue: '',
      entries: [C.makeEntry({ id: 'keep-1', time: '12:10', food: '番茄汤', place: '厨房' })],
    },
  });
  const app = await openApp({ state });
  try {
    const { page } = app;
    await page.locator('.entry-row').first().waitFor();
    assert.equal(await page.locator('#clearDay').isVisible(), true);
    await page.locator('#clearDay').click();
    await page.waitForSelector('#confirmDialog[open]');
    assert.match(await page.locator('#confirmTitle').textContent(), /清空/);
    assert.match(await page.locator('#confirmMessage').textContent(), /这一页/);
    await page.locator('#confirmCancel').click();
    await page.waitForFunction(() => document.querySelector('#confirmDialog').open === false);
    assert.equal(await page.locator('.entry-row').count(), 6);
    assert.ok((await stored(page)).days[TODAY]);

    await page.locator('#clearDay').click();
    await page.waitForSelector('#confirmDialog[open]');
    await page.locator('#confirmAction').click();
    await page.locator('#emptyState').waitFor();
    assert.equal(await page.locator('.entry-row').count(), 0);
    assert.equal(await page.locator('#planInput').inputValue(), '');
    assert.equal(await page.locator('#issueInput').inputValue(), '');
    assert.equal(await page.locator('#clearDay').isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'emptyAdd');
    await waitStored(page, (s) => !s.days[TODAY] && Boolean(s.days['2026-09-05']));
    assert.equal((await stored(page)).days['2026-09-05'].entries[0].food, '番茄汤');
  } finally {
    await app.finish();
  }
});

test('booklet: changing the anchor while open keeps the displayed book, its arrows and PDF filename together', async () => {
  const app = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  try {
    const { page } = app;
    await openBooklet(app);
    const before = await previewInfo(page);
    await page.locator('.top-actions [data-open="privacy"]').click();
    await page.waitForSelector('#privacyDialog[open]');
    await page.locator('#anchorInput').fill('2026-09-01');
    await waitStored(page, (state) => state.anchorDate === '2026-09-01');
    await page.locator('#privacyDialog [data-close]').first().click();
    await page.waitForFunction(() => document.querySelector('#privacyDialog').open === false);

    let info = await previewInfo(page);
    assert.deepEqual(info.days, before.days, 'the open preview should not silently change under the reader');
    assert.equal(info.stage, before.stage);
    const download = await downloadPdf(page, info.stage);
    assert.equal(download.filename, '四页-2026-09-03_2026-09-06.pdf');
    assert.equal(countPdfPages(download.file), info.stage);

    await page.locator('#bookletNext').click();
    await waitText(page, '#bookletSub', '9月7日');
    info = await previewInfo(page);
    assert.equal(info.days[0], '2026-09-07');
    assert.equal(info.days[3], '2026-09-10');
  } finally {
    await app.finish();
  }
});

test('booklet: undo after deleting a record still refreshes the visible preview', async () => {
  const app = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  try {
    const { page } = app;
    await page.locator('.entry-row').first().waitFor();
    await page.locator('.row-delete').first().click();
    await page.locator('#toastUndo').waitFor();
    await page.locator('#openBooklet').click();
    await page.waitForSelector('#view-booklet:not([hidden])');
    await page.waitForFunction(() => document.querySelectorAll('.preview-card').length >= 4);
    assert.equal(await page.locator('#printStage .pp-entry-row').count(), 5);

    await page.locator('#toastUndo').click();
    await page.waitForFunction(() => document.querySelectorAll('#printStage .pp-entry-row').length === 6);
    assert.match(await page.locator('#printStage').textContent(), /咖啡/);
    await waitStored(page, (state) => state.days[TODAY]?.entries?.length === 6);
    assert.equal(await page.locator('.preview-card').count(), 4);
  } finally {
    await app.finish();
  }
});

test('navigation: the skip link focuses main content without changing views', async () => {
  const app = await openApp({ state: stateWith({ [TODAY]: sampleDay() }) });
  try {
    const { page } = app;
    await openBooklet(app);
    await page.locator('.skip-link').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(() => window.location.hash), '#booklet');
    assert.equal(await page.locator('#view-booklet').isVisible(), true);
    assert.equal(await page.locator('#view-record').isVisible(), false);
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'main');
  } finally {
    await app.finish();
  }
});

test('privacy: plan or question only days count as recorded data before clearing everything', async () => {
  const app = await openApp({
    state: stateWith({
      [TODAY]: { plan: '今天先按平时的时间吃饭。', issue: '今晚早点睡。', entries: [] },
    }),
  });
  try {
    const { page } = app;
    assert.equal(await page.locator('#planInput').inputValue(), '今天先按平时的时间吃饭。');
    await openPrivacy(app);
    assert.match(await page.locator('#privacyStats').textContent(), /已记录 1 天\s*·\s*0 条/);
    await page.locator('#clearAll').click();
    await page.waitForSelector('#confirmDialog[open]');
    const message = await page.locator('#confirmMessage').textContent();
    assert.match(message, /1 天/);
    assert.match(message, /计划 \/ 问题/);
    assert.doesNotMatch(message, /没有记录/);
    await page.locator('#confirmCancel').click();
    await page.waitForFunction(() => document.querySelector('#confirmDialog').open === false);
    assert.equal(await page.locator('#planInput').inputValue(), '今天先按平时的时间吃饭。');
    assert.ok((await stored(page)).days[TODAY]);
  } finally {
    await app.finish();
  }
});

test('record: markup typed into entries stays inert in the editor and printed booklet', async () => {
  const app = await openApp();
  try {
    const { page } = app;
    const payload = '<img src=x onerror="window.__siyeXss=1"><script>window.__siyeXss=2</script>';
    await page.locator('#emptyAdd').click();
    await page.locator('.field-food').fill(payload);
    await page.locator('.field-feeling').fill(payload);
    await page.locator('.field-place').fill('<b>厨房</b>');
    assert.equal(await page.locator('.entry-row img, .entry-row b').count(), 0);
    await waitStored(page, (state) => state.days[TODAY]?.entries?.[0]?.food === payload);
    await page.locator('#openBooklet').click();
    await page.waitForSelector('.preview-card');
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => window.__siyeXss), undefined);
    assert.equal(await page.locator('#printStage img, #printStage script, #previewGrid img, #previewGrid script').count(), 0);
    assert.match(await page.locator('#printStage').textContent(), /<img src=x onerror=/);
    assert.match((await page.locator('#printStage').textContent()).replace(/\s+/g, ''), /<b>厨房<\/b>/);
  } finally {
    await app.finish();
  }
});

test('storage failures: anchor changes, clearing and importing are refused instead of faking success', async () => {
  const seeded = stateWith({ [TODAY]: sampleDay() });
  const app = await openApp({ state: seeded });
  try {
    const { page } = app;
    await openPrivacy(app);
    await page.evaluate(() => {
      Storage.prototype.setItem = function blockedSetItem() {
        throw new DOMException('storage is full', 'QuotaExceededError');
      };
    });
    const before = await page.evaluate(() => localStorage.getItem('siye.journal.v1'));

    await page.locator('#anchorInput').fill('2026-09-01');
    await page.waitForFunction(() => {
      const notice = document.querySelector('#privacyNotice');
      return notice && !notice.hidden && /保存失败/.test(notice.textContent);
    });
    assert.equal(await page.locator('#anchorInput').inputValue(), TODAY);
    assert.equal(await page.evaluate(() => localStorage.getItem('siye.journal.v1')), before);
    await page.locator('#privacyDialog [data-close]').first().click();
    await page.waitForFunction(() => document.querySelector('#privacyDialog').open === false);

    await page.locator('#clearDay').click();
    await page.waitForSelector('#confirmDialog[open]');
    await page.locator('#confirmAction').click();
    await waitText(page, '#toastMessage', '没有清空');
    assert.equal(await page.locator('.entry-row').count(), 6);
    assert.equal(await page.evaluate(() => localStorage.getItem('siye.journal.v1')), before);

    await openPrivacy(app);
    await page.locator('#clearAll').click();
    await page.waitForSelector('#confirmDialog[open]');
    await page.locator('#confirmAction').click();
    await page.waitForSelector('#privacyDialog[open]');
    await page.waitForFunction(() => {
      const notice = document.querySelector('#privacyNotice');
      return notice && !notice.hidden && /没有清空|没有变化/.test(notice.textContent);
    });
    assert.equal(await page.evaluate(() => localStorage.getItem('siye.journal.v1')), before);
    await page.locator('#privacyDialog [data-close]').first().click();
    await page.waitForFunction(() => document.querySelector('#privacyDialog').open === false);
    assert.equal(await page.locator('.entry-row').count(), 6);
  } finally {
    await app.finish();
  }
});

test('storage failures: importing a valid backup reports the failure and keeps the old state', async () => {
  const old = stateWith({
    '2026-09-04': {
      plan: '',
      issue: '',
      entries: [C.makeEntry({ id: 'old-1', time: '09:00', food: '旧记录', place: '家' })],
    },
  });
  const app = await openApp({ state: old });
  try {
    const { page } = app;
    const before = await page.evaluate(() => localStorage.getItem('siye.journal.v1'));
    await openPrivacy(app);
    await page.evaluate(() => {
      Storage.prototype.setItem = function blockedSetItem() {
        throw new DOMException('storage is full', 'QuotaExceededError');
      };
    });
    const backup = JSON.stringify({ app: 'siye', version: 1, anchorDate: TODAY, days: { [TODAY]: sampleDay() } });
    await page.locator('#importFile').setInputFiles({
      name: 'valid-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backup, 'utf8'),
    });
    await page.waitForSelector('#confirmDialog[open]');
    await page.locator('#confirmAction').click();
    await page.waitForSelector('#privacyDialog[open]');
    await page.waitForFunction(() => {
      const notice = document.querySelector('#privacyNotice');
      return notice && !notice.hidden && /没有保存成功|没有变化/.test(notice.textContent);
    });
    assert.equal(await page.evaluate(() => localStorage.getItem('siye.journal.v1')), before);
    await page.locator('#privacyDialog [data-close]').first().click();
    await page.waitForFunction(() => document.querySelector('#privacyDialog').open === false);
    assert.equal(await page.locator('.entry-row').count(), 0);
    const current = await stored(page);
    assert.equal(current.days['2026-09-04'].entries[0].food, '旧记录');
    assert.equal(current.days[TODAY], undefined);
  } finally {
    await app.finish();
  }
});

test('server: CSP is present and dotfiles or node_modules are never served', async () => {
  const home = await fetch(`${BASE}/`);
  assert.equal(home.status, 200);
  const csp = home.headers.get('content-security-policy') || '';
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /connect-src 'none'/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  for (const blocked of ['/.git/HEAD', '/.taste-skill/direction.json', '/node_modules/playwright-core/package.json']) {
    const response = await fetch(`${BASE}${blocked}`);
    assert.ok([400, 403, 404].includes(response.status), `${blocked} returned ${response.status}`);
  }
});

test('privacy: clearing everything needs confirmation and resets the journal', async () => {
  const state = stateWith({
    [TODAY]: sampleDay(),
    '2026-09-05': {
      plan: '',
      issue: '',
      entries: [C.makeEntry({ id: 'extra-1', time: '12:10', food: '番茄汤', place: '厨房' })],
    },
  });
  const app = await openApp({ state });
  try {
    const { page } = app;
    await openPrivacy(app);
    await page.locator('#clearAll').click();
    await page.waitForSelector('#confirmDialog[open]');
    assert.match(await page.locator('#confirmMessage').textContent(), /2 天/);
    assert.match(await page.locator('#confirmMessage').textContent(), /7 条/);
    assert.equal(await page.locator('#privacyDialog').evaluate((dialog) => dialog.open), false);
    await page.locator('#confirmCancel').click();
    await page.waitForFunction(() => document.querySelector('#confirmDialog').open === false);
    assert.equal((await stored(page)).days[TODAY].entries.length, 6);

    await openPrivacy(app);
    await page.locator('#clearAll').click();
    await page.waitForSelector('#confirmDialog[open]');
    await page.locator('#confirmAction').click();
    await page.locator('#emptyState').waitFor();
    const after = await stored(page);
    assert.deepEqual(after.days, {});
    assert.equal(after.anchorDate, TODAY);
    assert.equal(await page.locator('.entry-row').count(), 0);
    assert.match(await page.locator('#saveStatus').textContent(), /已保存在本机/);
  } finally {
    await app.finish();
  }
});

async function main() {
  await beforeAll();
  let failed = 0;
  let ran = 0;
  try {
    for (const item of tests) {
      if (FILTER && !item.name.includes(FILTER)) continue;
      ran += 1;
      try {
        await item.fn();
        console.log(`  ok  ${item.name}`);
      } catch (error) {
        failed += 1;
        console.error(`FAIL  ${item.name}`);
        console.error(String(error && error.stack ? error.stack : error));
      }
    }
  } finally {
    await afterAll();
  }
  console.log(`\n${ran - failed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}

main();
