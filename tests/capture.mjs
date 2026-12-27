// Development aid: render screenshots of representative states for visual review.
// Usage: node tests/capture.mjs [name ...]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';

const require = createRequire(import.meta.url);
const C = require('../assets/js/core.js');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'tests/screenshots');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 4192;
const BASE = `http://127.0.0.1:${PORT}`;
const FIXED_NOW = new Date('2026-09-03T09:58:00+08:00').getTime();
const TODAY = '2026-09-03';

mkdirSync(OUT, { recursive: true });

function stateWith(dayOverrides) {
  const state = C.freshState(TODAY);
  for (const [key, day] of Object.entries(dayOverrides)) state.days[key] = day;
  return state;
}

function longDay(count = 11) {
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    entries.push(
      C.makeEntry({
        id: `long-${i}`,
        time: `${String(7 + (Math.floor(i / 2) % 14)).padStart(2, '0')}:${i % 2 ? '35' : '05'}`,
        food: i % 3 === 0 ? '一碗热汤面\n半份蔬菜\n温水' : i % 3 === 1 ? '咖啡' : '一份水果',
        place: i % 2 ? '厨房' : '工作',
        star: i === 4,
        vl: i === 7 ? 'V/L' : '',
        feeling:
          i % 2
            ? '今天的事情比想象中多，我吃得很急，脑子里一直在想下午的安排。写下来只是为了看清当时发生了什么。'
            : '坐下来慢慢吃完，中间停下来喝了口水。',
      }),
    );
  }
  return { plan: '早餐 —— 8:00\n午餐 —— 12:30\n晚餐 —— 6:30', issue: '今晚早点睡。', entries };
}

const sampleState = stateWith({
  [TODAY]: C.makeSampleDay(),
  '2026-09-04': longDay(),
  '2026-09-05': {
    plan: '',
    issue: '今天没有记录也没关系。',
    entries: [C.makeEntry({ id: 'light-1', time: '12:10', food: '番茄汤\n面包', place: '厨房', feeling: '今天中午吃得很安稳。' })],
  },
});

async function contextWith(browser, options) {
  const context = await browser.newContext({
    viewport: options.viewport,
    timezoneId: 'Asia/Shanghai',
    deviceScaleFactor: options.dsf || 1,
    isMobile: Boolean(options.mobile),
    hasTouch: Boolean(options.mobile),
    acceptDownloads: true,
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
      if (!sessionStorage.getItem('__siye_shot_seeded')) {
        localStorage.setItem('siye.journal.v1', seedJson);
        sessionStorage.setItem('__siye_shot_seeded', '1');
      }
    }, JSON.stringify(options.state));
  }
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(options.url || BASE, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return { context, page, errors };
}

async function main() {
  const wanted = new Set(process.argv.slice(2));
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const desktop = { viewport: { width: 1440, height: 900 }, dsf: 1 };
  const phone = { viewport: { width: 390, height: 844 }, dsf: 2, mobile: true };
  const tablet = { viewport: { width: 768, height: 1024 }, dsf: 1 };
  try {
    const shots = [
      { name: 'record-empty', options: { ...desktop }, after: async () => {} },
      { name: 'record-sample', options: { ...desktop, state: sampleState }, after: async () => {} },
      {
        name: 'record-sample-phone',
        options: { ...phone, state: sampleState },
        after: async () => {},
      },
      {
        name: 'record-long-day',
        options: { ...desktop, state: sampleState },
        after: async (page) => {
          await page.locator('#bookletTabs .day-tab[data-date="2026-09-04"]').click();
        },
      },
      {
        name: 'booklet-preview',
        options: { ...desktop, state: sampleState, url: `${BASE}/#booklet` },
        after: async (page) => {
          await page.waitForSelector('.preview-card');
          await page.evaluate(() => window.SiyePrint.fitPreviews(document.querySelector('#previewGrid')));
        },
      },
      {
        name: 'booklet-preview-phone',
        options: { ...phone, state: sampleState, url: `${BASE}/#booklet` },
        after: async (page) => {
          await page.waitForSelector('.preview-card');
          await page.evaluate(() => window.SiyePrint.fitPreviews(document.querySelector('#previewGrid')));
        },
      },
      {
        name: 'booklet-preview-tablet',
        options: { ...tablet, state: sampleState, url: `${BASE}/#booklet` },
        after: async (page) => {
          await page.waitForSelector('.preview-card');
          await page.evaluate(() => window.SiyePrint.fitPreviews(document.querySelector('#previewGrid')));
        },
      },
      {
        name: 'guide-dialog',
        options: { ...desktop, state: sampleState },
        after: async (page) => {
          await page.locator('button[data-open="guide"]').first().click();
          await page.waitForSelector('#guideDialog[open]');
        },
      },
      {
        name: 'privacy-dialog',
        options: { ...desktop, state: sampleState },
        after: async (page) => {
          await page.locator('button[data-open="privacy"]').first().click();
          await page.waitForSelector('#privacyDialog[open]');
        },
      },
    ];

    for (const shot of shots) {
      if (wanted.size && !wanted.has(shot.name)) continue;
      const run = await contextWith(browser, shot.options);
      await shot.after(run.page);
      await run.page.waitForTimeout(150);
      const path = resolve(OUT, `${shot.name}.png`);
      await run.page.screenshot({ path, fullPage: true });
      console.log(`${shot.name}: ${path}${run.errors.length ? ` | errors: ${run.errors.join(' | ')}` : ''}`);
      await run.context.close();
    }
  } finally {
    await browser.close();
    server.kill('SIGTERM');
  }
}

main();
