(function (global) {
  'use strict';

  const COLUMNS = [
    { label: '时间', width: '8%' },
    { label: '进食的食物和饮料', width: '26%' },
    { label: '进食地点', width: '12%' },
    { label: '*', width: '5%', center: true },
    { label: 'V/L', width: '7%', center: true },
    { label: '情境、想法和感受', width: '42%' },
  ];

  // Conservative line budgets per column. A table row that exceeds these is split into
  // continuation rows before pagination, so a single very long entry can never be clipped.
  const FIELD_LIMITS = {
    food: { units: 11, lines: 20 },
    place: { units: 4.5, lines: 9 },
    feeling: { units: 18.5, lines: 28 },
  };

  function element(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function spacedMD(key, C) {
    const date = C.parseKey(key);
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
  }

  function charUnits(char) {
    if (char === '\t') return 1.6;
    if (char === ' ') return 0.55;
    const code = char.codePointAt(0);
    if (code >= 0x1f000) return 1.2;
    if (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(char)) {
      return 1;
    }
    if (/[MW@#%&]/.test(char)) return 0.95;
    if (/[A-Z]/.test(char)) return 0.75;
    if (/[a-z0-9]/.test(char)) return 0.6;
    return 0.45;
  }

  function splitField(value, limits) {
    const source = String(value || '');
    if (!source) return [''];
    const lines = [];
    for (const paragraph of source.split('\n')) {
      if (!paragraph) {
        lines.push('');
        continue;
      }
      let line = '';
      let used = 0;
      for (const char of Array.from(paragraph)) {
        const units = charUnits(char);
        if (used + units > limits.units && line) {
          lines.push(line);
          line = '';
          used = 0;
        }
        line += char;
        used += units;
      }
      lines.push(line);
    }
    const chunks = [];
    for (let index = 0; index < lines.length; index += limits.lines) {
      const chunk = lines.slice(index, index + limits.lines).join('\n');
      if (chunk.trim()) chunks.push(chunk);
    }
    return chunks.length ? chunks : [''];
  }

  function entryParts(entry, C) {
    const food = splitField(entry.food, FIELD_LIMITS.food);
    const place = splitField(entry.place, FIELD_LIMITS.place);
    const feeling = splitField(entry.feeling, FIELD_LIMITS.feeling);
    const count = Math.max(food.length, place.length, feeling.length, 1);
    const parts = [];
    for (let index = 0; index < count; index += 1) {
      parts.push({
        time: index === 0 ? entry.time || '' : '（续）',
        food: food[index] || '',
        place: place[index] || '',
        star: index === 0 ? Boolean(entry.star) : false,
        vl: index === 0 ? C.normalizeVl(entry.vl) : '',
        feeling: feeling[index] || '',
      });
    }
    return parts;
  }

  function createPage(doc, state, startKey, dayKey, dayIndex, continuation) {
    const C = global.SiyeCore;
    const article = element(doc, 'article', 'print-page');
    article.dataset.day = dayKey;
    article.dataset.continuation = continuation ? 'true' : 'false';

    const head = element(doc, 'header', 'pp-head');
    head.appendChild(element(doc, 'span', 'pp-brand', '四页'));
    head.appendChild(element(doc, 'span', 'pp-range', `${C.formatRangeCN(startKey)} · 四日合订`));
    head.appendChild(element(doc, 'span', 'pp-day', `第 ${dayIndex + 1} 天 / 共 4 天`));
    article.appendChild(head);

    const meta = element(doc, 'div', 'pp-meta');
    const weekday = element(doc, 'span', 'pp-weekday', `星期（${C.weekdayChar(dayKey)}）`);
    if (continuation) weekday.appendChild(element(doc, 'span', 'pp-cont', '　续页'));
    meta.appendChild(weekday);
    meta.appendChild(element(doc, 'span', 'pp-date', `日期：${spacedMD(dayKey, C)}`));
    article.appendChild(meta);

    const sheet = element(doc, 'div', 'pp-sheet');
    const table = element(doc, 'table', 'pp-table');
    table.setAttribute('aria-label', `${C.formatMD(dayKey)} ${C.weekdayCN(dayKey)} 的饮食与感受记录`);

    const colgroup = element(doc, 'colgroup');
    for (const column of COLUMNS) {
      const col = element(doc, 'col');
      col.style.width = column.width;
      colgroup.appendChild(col);
    }
    table.appendChild(colgroup);

    const thead = element(doc, 'thead');
    const headRow = element(doc, 'tr');
    for (const column of COLUMNS) {
      const th = element(doc, 'th', column.center ? 'pp-center' : '', column.label);
      th.scope = 'col';
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = element(doc, 'tbody');
    table.appendChild(tbody);
    sheet.appendChild(table);
    article.appendChild(sheet);

    const foot = element(doc, 'footer', 'pp-foot');
    foot.appendChild(element(doc, 'span', 'pp-foot-left', '四页 · 饮食与感受记录'));
    foot.appendChild(element(doc, 'span', 'pp-foot-right pp-page-num', ''));
    article.appendChild(foot);

    return { article, table, tbody, sheet };
  }

  function emptyCells(doc, count) {
    const cells = [];
    for (let i = 0; i < count; i += 1) cells.push(element(doc, 'td'));
    return cells;
  }

  function planRow(doc, text, continued) {
    const row = element(doc, 'tr', 'pp-plan-row');
    row.appendChild(element(doc, 'td'));
    const food = element(doc, 'td', 'pp-food');
    food.appendChild(element(doc, 'span', 'pp-plan-label', continued ? '计划（续）' : '计划'));
    food.appendChild(element(doc, 'span', 'pp-cell-text', text));
    row.appendChild(food);
    row.appendChild(element(doc, 'td'));
    row.appendChild(element(doc, 'td'));
    row.appendChild(element(doc, 'td'));
    row.appendChild(element(doc, 'td'));
    return row;
  }

  function entryRow(doc, C, entry) {
    const row = element(doc, 'tr', 'pp-entry-row');
    row.dataset.entryId = entry.id || '';

    const time = element(doc, 'td', 'pp-time');
    time.appendChild(element(doc, 'span', 'pp-cell-text', entry.time || ''));
    row.appendChild(time);

    const food = element(doc, 'td', 'pp-food');
    food.appendChild(element(doc, 'span', 'pp-cell-text', entry.food || ''));
    row.appendChild(food);

    const place = element(doc, 'td', 'pp-place');
    place.appendChild(element(doc, 'span', 'pp-cell-text', entry.place || ''));
    row.appendChild(place);

    row.appendChild(element(doc, 'td', 'pp-star', entry.star ? '*' : ''));
    row.appendChild(element(doc, 'td', 'pp-vl', C.normalizeVl(entry.vl)));

    const feeling = element(doc, 'td', 'pp-feeling');
    feeling.appendChild(element(doc, 'span', 'pp-cell-text', entry.feeling || ''));
    row.appendChild(feeling);
    return row;
  }

  function issueRow(doc, text, continued) {
    const row = element(doc, 'tr', 'pp-issue-row');
    row.appendChild(element(doc, 'td'));
    row.appendChild(element(doc, 'td'));
    row.appendChild(element(doc, 'td'));
    row.appendChild(element(doc, 'td'));
    row.appendChild(element(doc, 'td'));
    const feeling = element(doc, 'td', 'pp-feeling');
    feeling.appendChild(element(doc, 'span', 'pp-issue-label', continued ? '问题（续）' : '问题'));
    feeling.appendChild(element(doc, 'span', 'pp-cell-text', text));
    row.appendChild(feeling);
    return row;
  }

  function fillerRow(doc, height) {
    const row = element(doc, 'tr', 'pp-filler');
    for (let i = 0; i < 6; i += 1) row.appendChild(element(doc, 'td'));
    if (height > 0) row.style.height = `${height}px`;
    return row;
  }

  function buildPages(container, state, startKey) {
    const C = global.SiyeCore;
    if (!container) throw new TypeError('buildPages needs a container');
    const doc = container.ownerDocument;
    container.replaceChildren();
    container.dataset.start = startKey;

    const pages = [];
    const dayMeta = [];
    const sourceState = state && state.days ? state : C.freshState(startKey);

    function makePage(dayKey, dayIndex, continuation) {
      const page = createPage(doc, sourceState, startKey, dayKey, dayIndex, continuation);
      container.appendChild(page.article);
      pages.push(page.article);
      const available = page.sheet.clientHeight - 1;
      const current = {
        ...page,
        available,
        rowsAdded: 0,
        closed: false,
      };
      return current;
    }

    function measure(current) {
      return current.table.getBoundingClientRect().height;
    }

    function finalize(current) {
      if (current.closed) return;
      const used = measure(current);
      const fill = Math.max(0, Math.floor(current.available - used));
      current.tbody.appendChild(fillerRow(doc, fill));
      current.closed = true;
    }

    for (const [dayIndex, dayKey] of C.groupDays(startKey).entries()) {
      const day = sourceState.days && sourceState.days[dayKey];
      const entries = C.sortEntries(
        ((day && Array.isArray(day.entries) && day.entries) || []).filter(C.entryHasContent),
      );
      const plan = day && typeof day.plan === 'string' ? day.plan.trim() : '';
      const issue = day && typeof day.issue === 'string' ? day.issue.trim() : '';

      const pageIndexes = [];
      let current = makePage(dayKey, dayIndex, false);
      pageIndexes.push(pages.length - 1);

      function addRow(row) {
        current.tbody.appendChild(row);
        const tooTall = measure(current) > current.available;
        if (tooTall && current.rowsAdded > 0) {
          row.remove();
          finalize(current);
          current = makePage(dayKey, dayIndex, true);
          pageIndexes.push(pages.length - 1);
          current.tbody.appendChild(row);
        }
        current.rowsAdded += 1;
      }

      if (plan) {
        splitField(plan, FIELD_LIMITS.food).forEach((chunk, index) => {
          addRow(planRow(doc, chunk, index > 0));
        });
      }
      for (const entry of entries) {
        for (const part of entryParts(entry, C)) addRow(entryRow(doc, C, part));
      }
      if (issue) {
        splitField(issue, FIELD_LIMITS.feeling).forEach((chunk, index) => {
          addRow(issueRow(doc, chunk, index > 0));
        });
      }
      finalize(current);

      dayMeta.push({ key: dayKey, pageIndexes });
    }

    pages.forEach((article, index) => {
      article.dataset.page = String(index + 1);
      const number = article.querySelector('.pp-page-num');
      if (number) number.textContent = `第 ${index + 1} 页 / 共 ${pages.length} 页`;
    });

    return { pages, dayMeta };
  }

  function fitPreviews(root) {
    if (!root) return;
    const frames = root.querySelectorAll('.print-frame');
    for (const frame of frames) {
      const page = frame.querySelector('.print-page');
      if (!page) continue;
      const width = frame.clientWidth;
      if (!width) continue;
      const naturalWidth = page.offsetWidth;
      const naturalHeight = page.offsetHeight;
      if (!naturalWidth || !naturalHeight) continue;
      const scale = width / naturalWidth;
      page.style.transform = `scale(${scale})`;
      frame.style.height = `${naturalHeight * scale}px`;
    }
  }

  global.SiyePrint = { buildPages, fitPreviews, COLUMNS };
})(typeof window !== 'undefined' ? window : globalThis);
