const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const core = require(path.join(__dirname, '..', 'assets', 'js', 'core.js'));

test('date keys use local calendar days and survive month, leap-day and year edges', () => {
  assert.equal(core.dateKey(new Date(2024, 1, 29, 23, 59)), '2024-02-29');
  assert.equal(core.addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(core.addDays('2024-02-29', 1), '2024-03-01');
  assert.equal(core.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(core.addDays('2024-03-01', -1), '2024-02-29');
  assert.equal(core.diffDays('2024-02-28', '2024-03-01'), 2);
  assert.equal(core.diffDays('2026-12-31', '2027-01-01'), 1);
  assert.equal(core.todayKey(new Date(2026, 11, 28, 0, 5)), '2026-12-28');
});

test('date parsing rejects impossible or malformed keys', () => {
  assert.equal(core.parseKey('2024-02-30'), null);
  assert.equal(core.parseKey('2024-13-01'), null);
  assert.equal(core.parseKey('2024-2-01'), null);
  assert.equal(core.parseKey('not-a-date'), null);
  assert.equal(core.isDateKey('2024-02-29'), true);
  assert.equal(core.isDateKey('2023-02-29'), false);
});

test('weekdays and Chinese date labels are correct', () => {
  assert.equal(core.weekdayCN('2024-01-01'), '星期一');
  assert.equal(core.weekdayCN('2024-02-29'), '星期四');
  assert.equal(core.weekdayCN('2023-12-31'), '星期日');
  assert.equal(core.weekdayCN('2024-01-01', true), '周一');
  assert.equal(core.weekdayChar('2024-01-01'), '一');
  assert.equal(core.formatMD('2026-09-03'), '9月3日');
  assert.equal(core.formatYMD('2026-09-03'), '2026年9月3日');
});

test('four-day ranges label same-year and cross-year books correctly', () => {
  assert.equal(core.formatRangeCN('2026-09-03'), '2026年9月3日 — 9月6日');
  assert.equal(core.formatRangeCN('2023-12-30'), '2023年12月30日 — 2024年1月2日');
  assert.deepEqual(core.groupDays('2026-09-03'), [
    '2026-09-03',
    '2026-09-04',
    '2026-09-05',
    '2026-09-06',
  ]);
});

test('groupStart keeps four consecutive days from the anchor, including before it', () => {
  const anchor = '2024-01-01';
  assert.equal(core.groupStart('2024-01-01', anchor), '2024-01-01');
  assert.equal(core.groupStart('2024-01-04', anchor), '2024-01-01');
  assert.equal(core.groupStart('2024-01-05', anchor), '2024-01-05');
  assert.equal(core.groupStart('2024-02-29', anchor), '2024-02-26');
  assert.equal(core.groupStart('2023-12-31', anchor), '2023-12-28');
  assert.equal(core.groupStart('2026-12-28', '2026-09-03'), '2026-12-28');
});

test('entries count only when they hold real content', () => {
  assert.equal(core.entryHasContent(core.makeEntry({ time: '08:00' })), false);
  assert.equal(core.entryHasContent(core.makeEntry({ time: '08:00', food: '燕麦' })), true);
  assert.equal(core.entryHasContent(core.makeEntry({ place: '厨房' })), true);
  assert.equal(core.entryHasContent(core.makeEntry({ star: true })), true);
  assert.equal(core.entryHasContent(core.makeEntry({ vl: 'V' })), true);
  assert.equal(core.entryHasContent(core.makeEntry({ feeling: '有点累' })), true);
});

test('V/L is normalized to the form vocabulary', () => {
  assert.equal(core.makeEntry({ vl: 'v' }).vl, 'V');
  assert.equal(core.makeEntry({ vl: ' l ' }).vl, 'L');
  assert.equal(core.makeEntry({ vl: 'v / l' }).vl, 'V/L');
  assert.equal(core.makeEntry({ vl: 'VL' }).vl, 'V/L');
  assert.equal(core.makeEntry({ vl: 'x' }).vl, '');
});

test('entries sort by time and leave untimed entries at the end in original order', () => {
  const entries = [
    core.makeEntry({ id: 'a', time: '', food: '无时间一' }),
    core.makeEntry({ id: 'b', time: '18:45', food: '晚餐' }),
    core.makeEntry({ id: 'c', time: '08:40', food: '早餐' }),
    core.makeEntry({ id: 'd', time: '', food: '无时间二' }),
    core.makeEntry({ id: 'e', time: '08:40', food: '第二份早餐' }),
  ];
  assert.deepEqual(
    core.sortEntries(entries).map((entry) => entry.id),
    ['c', 'e', 'b', 'a', 'd'],
  );
  assert.deepEqual(entries.map((entry) => entry.id), ['a', 'b', 'c', 'd', 'e']);
});

test('freshState starts empty with a valid anchor', () => {
  assert.deepEqual(core.freshState('2026-12-28'), {
    version: 1,
    anchorDate: '2026-12-28',
    days: {},
  });
});

test('normalizeState cleans malformed days, blank rows, duplicate ids and bad values', () => {
  const raw = {
    anchorDate: '2024-01-02',
    days: {
      '2024-02-30': { plan: '不该存在', entries: [{ food: 'x' }] },
      '2024-01-02': {
        plan: '  早餐  ',
        issue: '',
        entries: [
          { id: 'one', time: '08:00', food: ' 燕麦 ', place: '厨房', star: 1, vl: 'x', feeling: '' },
          { id: 'one', time: '09:00', food: '咖啡' },
          { id: 'blank', time: '10:00', food: '   ', place: '', star: false, vl: '', feeling: ' ' },
          { id: 'two', time: '25:99', food: '午饭', vl: 'v / l' },
        ],
      },
      '2024-01-03': { plan: '', issue: '   ', entries: [{ time: '07:00' }] },
    },
  };
  const state = core.normalizeState(raw, '2026-12-28');
  assert.equal(state.anchorDate, '2024-01-02');
  assert.deepEqual(Object.keys(state.days), ['2024-01-02']);
  const day = state.days['2024-01-02'];
  assert.equal(day.plan, '早餐');
  assert.equal(day.entries.length, 3);
  assert.equal(day.entries[0].food, '燕麦');
  assert.equal(day.entries[0].star, true);
  assert.equal(day.entries[0].vl, '');
  assert.equal(day.entries[1].vl, '');
  assert.notEqual(day.entries[0].id, day.entries[1].id);
  assert.equal(day.entries[2].vl, 'V/L');
  assert.equal(day.entries[2].time, '');
});

test('normalizeState survives null, arrays and junk input with today fallback', () => {
  assert.deepEqual(core.normalizeState(null, '2026-12-28'), core.freshState('2026-12-28'));
  assert.deepEqual(core.normalizeState([], '2026-12-28'), core.freshState('2026-12-28'));
  assert.deepEqual(core.normalizeState({ days: 'oops' }, '2026-12-28'), core.freshState('2026-12-28'));
  const state = core.normalizeState({ anchorDate: 'bad', days: null }, '2026-12-28');
  assert.equal(state.anchorDate, '2026-12-28');
});

test('serializeState strips drafts, blank days and trims text', () => {
  const state = {
    version: 1,
    anchorDate: '2024-01-02',
    days: {
      '2024-01-02': {
        plan: '   ',
        issue: '',
        entries: [
          core.makeEntry({ id: 'a', time: '08:00', food: ' 燕麦 ' }),
          core.makeEntry({ id: 'b', time: '09:00' }),
        ],
      },
      '2024-01-03': { plan: '', issue: '', entries: [] },
    },
  };
  const clean = core.serializeState(state);
  assert.deepEqual(Object.keys(clean.days), ['2024-01-02']);
  assert.equal(clean.days['2024-01-02'].entries.length, 1);
  assert.equal(clean.days['2024-01-02'].entries[0].food, '燕麦');
  assert.equal(clean.days['2024-01-02'].plan, '');
});

test('counting and group stats only count real entries', () => {
  const state = core.normalizeState(
    {
      anchorDate: '2026-09-03',
      days: {
        '2026-09-03': {
          entries: [
            core.makeEntry({ time: '08:40', food: '咖啡' }),
            core.makeEntry({ time: '12:40', food: '午餐' }),
          ],
        },
        '2026-09-05': { entries: [core.makeEntry({ time: '18:45', food: '晚餐' })] },
      },
    },
    '2026-09-03',
  );
  assert.equal(core.countEntries(state, '2026-09-03'), 2);
  assert.equal(core.countEntries(state, '2026-09-04'), 0);
  assert.deepEqual(core.groupStats(state, '2026-09-03'), { entries: 3, daysWritten: 2 });
});

test('defaultTime rounds down to five minutes', () => {
  assert.equal(core.defaultTime(new Date(2026, 11, 28, 9, 58, 59)), '09:55');
  assert.equal(core.defaultTime(new Date(2026, 11, 28, 0, 3)), '00:00');
  assert.equal(core.defaultTime(new Date(2026, 11, 28, 23, 59)), '23:55');
});

test('the sample day mirrors figure 24 with six entries, a plan and an issue note', () => {
  const day = core.makeSampleDay();
  assert.equal(day.entries.length, 6);
  assert.equal(day.entries.filter((entry) => entry.star).length, 1);
  assert.equal(day.entries.find((entry) => entry.star).food, '2 块饼干');
  assert.deepEqual(day.entries.map((entry) => entry.time), [
    '08:40',
    '10:45',
    '12:40',
    '15:15',
    '18:45',
    '21:15',
  ]);
  assert.match(day.plan, /早餐/);
  assert.match(day.issue, /今晚要早点睡/);
  assert.equal(core.entryHasContent(day.entries[2]), true);
});

test('pdf filenames carry the four-day range', () => {
  assert.equal(core.pdfFilename('2026-12-30'), '四页-2026-12-30_2027-01-02.pdf');
});
