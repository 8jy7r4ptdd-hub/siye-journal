(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SiyeCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = 1;
  const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const WEEKDAY_CHARS = '日一二三四五六';
  const KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function dateKey(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      throw new TypeError('dateKey expects a valid Date');
    }
    return `${String(date.getFullYear()).padStart(4, '0')}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function parseKey(key) {
    if (typeof key !== 'string') return null;
    const match = KEY_RE.exec(key);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const date = new Date(year, month - 1, day, 12, 0, 0, 0);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  }

  function isDateKey(key) {
    return parseKey(key) !== null;
  }

  function todayKey(now) {
    return dateKey(now instanceof Date ? now : new Date());
  }

  function addDays(key, amount) {
    const date = parseKey(key);
    if (!date) throw new RangeError(`Invalid date key: ${key}`);
    const days = Number(amount) || 0;
    date.setDate(date.getDate() + days);
    return dateKey(date);
  }

  function diffDays(fromKey, toKey) {
    const from = parseKey(fromKey);
    const to = parseKey(toKey);
    if (!from || !to) throw new RangeError('diffDays expects valid date keys');
    return Math.round((to.getTime() - from.getTime()) / 86400000);
  }

  function weekdayCN(key, short) {
    const date = parseKey(key);
    if (!date) throw new RangeError(`Invalid date key: ${key}`);
    const name = WEEKDAYS[date.getDay()];
    return short ? `周${name.slice(2)}` : name;
  }

  function weekdayChar(key) {
    const date = parseKey(key);
    if (!date) throw new RangeError(`Invalid date key: ${key}`);
    return WEEKDAY_CHARS[date.getDay()];
  }

  function formatMD(key) {
    const date = parseKey(key);
    if (!date) throw new RangeError(`Invalid date key: ${key}`);
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }

  function formatYMD(key) {
    const date = parseKey(key);
    if (!date) throw new RangeError(`Invalid date key: ${key}`);
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  }

  function formatRangeCN(startKey) {
    const start = parseKey(startKey);
    if (!start) throw new RangeError(`Invalid date key: ${startKey}`);
    const end = parseKey(addDays(startKey, 3));
    const sameYear = start.getFullYear() === end.getFullYear();
    if (!sameYear) return `${formatYMD(startKey)} — ${formatYMD(addDays(startKey, 3))}`;
    return `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日 — ${end.getMonth() + 1}月${end.getDate()}日`;
  }

  function groupStart(key, anchorKey) {
    const anchor = isDateKey(anchorKey) ? anchorKey : key;
    if (!isDateKey(key)) throw new RangeError(`Invalid date key: ${key}`);
    const index = Math.floor(diffDays(anchor, key) / 4);
    return addDays(anchor, index * 4);
  }

  function groupDays(startKey) {
    if (!isDateKey(startKey)) throw new RangeError(`Invalid date key: ${startKey}`);
    return [0, 1, 2, 3].map((offset) => addDays(startKey, offset));
  }

  function uid() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    return `e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function text(value) {
    if (value === null || value === undefined) return '';
    return String(value).replace(/\r\n?/g, '\n').trim();
  }

  function normalizeTime(value) {
    const raw = text(value);
    return TIME_RE.test(raw) ? raw : '';
  }

  function normalizeVl(value) {
    const compact = text(value).toUpperCase().replace(/[\s/]+/g, '');
    if (compact === 'V') return 'V';
    if (compact === 'L') return 'L';
    if (compact === 'VL') return 'V/L';
    return '';
  }

  function makeEntry(overrides) {
    const source = overrides && typeof overrides === 'object' ? overrides : {};
    return {
      id: text(source.id) || uid(),
      time: normalizeTime(source.time),
      food: text(source.food),
      place: text(source.place),
      star: Boolean(source.star),
      vl: normalizeVl(source.vl),
      feeling: text(source.feeling),
    };
  }

  function entryHasContent(entry) {
    if (!entry || typeof entry !== 'object') return false;
    return Boolean(
      text(entry.food) ||
        text(entry.place) ||
        text(entry.feeling) ||
        entry.star === true ||
        normalizeVl(entry.vl),
    );
  }

  function sortEntries(entries) {
    return (Array.isArray(entries) ? entries : [])
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => {
        const aTime = normalizeTime(a.entry && a.entry.time);
        const bTime = normalizeTime(b.entry && b.entry.time);
        if (aTime && bTime && aTime !== bTime) return aTime < bTime ? -1 : 1;
        if (aTime && !bTime) return -1;
        if (!aTime && bTime) return 1;
        return a.index - b.index;
      })
      .map((item) => item.entry);
  }

  function freshState(today) {
    return {
      version: VERSION,
      anchorDate: isDateKey(today) ? today : todayKey(),
      days: {},
    };
  }

  function normalizeState(raw, today) {
    const fallbackDay = isDateKey(today) ? today : todayKey();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return freshState(fallbackDay);
    const anchorDate = isDateKey(raw.anchorDate) ? raw.anchorDate : fallbackDay;
    const state = { version: VERSION, anchorDate, days: {} };
    if (!raw.days || typeof raw.days !== 'object' || Array.isArray(raw.days)) return state;
    const seenIds = new Set();
    for (const key of Object.keys(raw.days)) {
      if (!isDateKey(key)) continue;
      const source = raw.days[key];
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
      const entries = [];
      if (Array.isArray(source.entries)) {
        for (const item of source.entries) {
          if (!item || typeof item !== 'object') continue;
          const entry = makeEntry(item);
          if (!entryHasContent(entry)) continue;
          if (seenIds.has(entry.id)) entry.id = uid();
          seenIds.add(entry.id);
          entries.push(entry);
        }
      }
      const day = {
        plan: text(source.plan),
        issue: text(source.issue),
        entries,
      };
      if (day.plan || day.issue || day.entries.length) state.days[key] = day;
    }
    return state;
  }

  function serializeState(state) {
    const source = state && typeof state === 'object' ? state : {};
    const clean = {
      version: VERSION,
      anchorDate: isDateKey(source.anchorDate) ? source.anchorDate : todayKey(),
      days: {},
    };
    if (!source.days || typeof source.days !== 'object' || Array.isArray(source.days)) return clean;
    for (const key of Object.keys(source.days)) {
      if (!isDateKey(key)) continue;
      const day = source.days[key];
      if (!day || typeof day !== 'object') continue;
      const entries = (Array.isArray(day.entries) ? day.entries : [])
        .filter(entryHasContent)
        .map((entry) => {
          const cleanEntry = makeEntry(entry);
          return {
            id: cleanEntry.id,
            time: cleanEntry.time,
            food: cleanEntry.food,
            place: cleanEntry.place,
            star: cleanEntry.star,
            vl: cleanEntry.vl,
            feeling: cleanEntry.feeling,
          };
        });
      const plan = text(day.plan);
      const issue = text(day.issue);
      if (plan || issue || entries.length) clean.days[key] = { plan, issue, entries };
    }
    return clean;
  }

  function countEntries(state, key) {
    const day = state && state.days && state.days[key];
    if (!day || !Array.isArray(day.entries)) return 0;
    return day.entries.filter(entryHasContent).length;
  }

  function groupStats(state, startKey) {
    let entries = 0;
    let daysWritten = 0;
    for (const key of groupDays(startKey)) {
      const count = countEntries(state, key);
      entries += count;
      if (count > 0) daysWritten += 1;
    }
    return { entries, daysWritten };
  }

  function defaultTime(now) {
    const date = now instanceof Date ? now : new Date();
    const hours = date.getHours();
    const minutes = Math.floor(date.getMinutes() / 5) * 5;
    return `${pad2(hours)}:${pad2(minutes)}`;
  }

  function makeSampleDay() {
    return {
      plan: '早餐 —— 8:00\n午餐 —— 12:30\n午后点心 —— 3:00\n晚餐 —— 6:30\n晚间点心 —— 9:30',
      issue: '没有暴食也能活！\n今晚要早点睡。',
      entries: [
        makeEntry({ id: 'sample-1', time: '08:40', food: '咖啡\n1 碗燕麦片', place: '厨房' }),
        makeEntry({
          id: 'sample-2',
          time: '10:45',
          food: '咖啡',
          place: '工作',
          feeling: '工作很多，有点喘不过气。',
        }),
        makeEntry({
          id: 'sample-3',
          time: '12:40',
          food: '番茄汤\n1 片面包\n橙子\n咖啡',
          place: '工作',
          feeling: '简短的午餐，想快点回去工作。',
        }),
        makeEntry({
          id: 'sample-4',
          time: '15:15',
          food: '2 块饼干',
          place: '办公室',
          star: true,
          feeling: '太累了……当时很烦，想停下来歇一会儿。',
        }),
        makeEntry({
          id: 'sample-5',
          time: '18:45',
          food: '番茄意面（大份）\n沙拉\n无糖可乐',
          place: '厨房',
          feeling: '菜是昨天剩下的。我吃得太快了，也没怎么想。压力很大。',
        }),
        makeEntry({
          id: 'sample-6',
          time: '21:15',
          food: '1 碗水果沙拉',
          place: '厨房',
        }),
      ],
    };
  }

  function pdfFilename(startKey) {
    if (!isDateKey(startKey)) throw new RangeError(`Invalid date key: ${startKey}`);
    return `四页-${startKey}_${addDays(startKey, 3)}.pdf`;
  }

  return {
    VERSION,
    WEEKDAYS,
    dateKey,
    parseKey,
    isDateKey,
    todayKey,
    addDays,
    diffDays,
    weekdayCN,
    weekdayChar,
    formatMD,
    formatYMD,
    formatRangeCN,
    groupStart,
    groupDays,
    makeEntry,
    entryHasContent,
    sortEntries,
    freshState,
    normalizeState,
    serializeState,
    countEntries,
    groupStats,
    defaultTime,
    makeSampleDay,
    pdfFilename,
    normalizeTime,
    normalizeVl,
  };
});
