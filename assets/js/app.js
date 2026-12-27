(function () {
  'use strict';

  const C = window.SiyeCore;
  const P = window.SiyePrint;
  const STORAGE_KEY = 'siye.journal.v1';
  const TOAST_MS = 6000;

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const els = {};
  let state = C.freshState(C.todayKey());
  let selectedDate = C.todayKey();
  let bookletStart = null;
  let currentView = 'record';
  let saveTimer = null;
  let toastTimer = null;
  let undoCallback = null;
  let pdfBusy = false;
  let pendingConfirm = null;

  function icon(name, className = 'icon') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', className);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#${name}`);
    svg.appendChild(use);
    return svg;
  }

  function today() {
    return C.todayKey(new Date());
  }

  function spacedMD(key) {
    const date = C.parseKey(key);
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
  }

  function cacheElements() {
    const ids = [
      'view-record',
      'view-booklet',
      'dayTitle',
      'dayYear',
      'dayMeta',
      'saveStatus',
      'openBooklet',
      'prevGroup',
      'nextGroup',
      'groupRange',
      'dateJump',
      'goToday',
      'bookletTabs',
      'sheetPanel',
      'sheetWeekday',
      'sheetDate',
      'entryCount',
      'addEntry',
      'entryTable',
      'entryBody',
      'planInput',
      'issueInput',
      'clearDay',
      'bookletTitle',
      'bookletSub',
      'bookletStart',
      'bookletPrev',
      'bookletNext',
      'bookletToday',
      'printPages',
      'downloadPdf',
      'downloadLabel',
      'previewGrid',
      'bookletNotice',
      'printStage',
      'toast',
      'toastMessage',
      'toastUndo',
      'guideDialog',
      'privacyDialog',
      'confirmDialog',
      'confirmTitle',
      'confirmMessage',
      'confirmCancel',
      'confirmAction',
      'privacyStats',
      'privacyNotice',
      'exportBackup',
      'importBackup',
      'importFile',
      'anchorInput',
      'clearAll',
    ];
    for (const id of ids) {
      els[id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = document.getElementById(id);
    }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return C.freshState(today());
      return C.normalizeState(JSON.parse(raw), today());
    } catch {
      return C.freshState(today());
    }
  }

  function ensureDay(key) {
    if (!state.days[key] || typeof state.days[key] !== 'object') {
      state.days[key] = { plan: '', issue: '', entries: [] };
    }
    const day = state.days[key];
    if (!Array.isArray(day.entries)) day.entries = [];
    if (typeof day.plan !== 'string') day.plan = '';
    if (typeof day.issue !== 'string') day.issue = '';
    return day;
  }

  function dayOf(key) {
    return state.days[key] && typeof state.days[key] === 'object' ? state.days[key] : null;
  }

  function pruneDrafts(key) {
    const day = dayOf(key);
    if (!day) return;
    day.entries = (day.entries || []).filter(C.entryHasContent);
    const plan = (day.plan || '').trim();
    const issue = (day.issue || '').trim();
    if (!plan && !issue && day.entries.length === 0) delete state.days[key];
  }

  function setSaveStatus(message, mode) {
    if (!els.saveStatus) return;
    els.saveStatus.textContent = message;
    els.saveStatus.classList.toggle('is-saving', mode === 'saving');
    els.saveStatus.classList.toggle('is-error', mode === 'error');
  }

  function persist(nextState) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(C.serializeState(nextState)));
      setSaveStatus('已保存在本机', 'saved');
      return true;
    } catch {
      setSaveStatus('保存失败，请先导出备份', 'error');
      return false;
    }
  }

  function saveNow() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    return persist(state);
  }

  function scheduleSave() {
    setSaveStatus('正在保存…', 'saving');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveNow();
    }, 260);
  }

  function showToast(message, options = {}) {
    if (!els.toast) return;
    els.toastMessage.textContent = message;
    undoCallback = typeof options.undo === 'function' ? options.undo : null;
    els.toastUndo.hidden = !undoCallback;
    els.toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => hideToast(), options.duration || TOAST_MS);
  }

  function hideToast() {
    if (!els.toast) return;
    els.toast.hidden = true;
    els.toastUndo.hidden = true;
    undoCallback = null;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  }

  function autosizeField(field) {
    if (!field || field.tagName !== 'TEXTAREA') return;
    if (field.offsetParent === null) return;
    field.style.height = 'auto';
    const style = window.getComputedStyle(field);
    const border = (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    const minimum = parseFloat(style.minHeight) || 0;
    const next = Math.max(minimum, field.scrollHeight + border);
    field.style.height = `${next}px`;
  }

  function entryRow(entry, index) {
    const row = document.createElement('tr');
    row.className = 'entry-row';
    row.dataset.entryId = entry.id;

    const number = index + 1;

    const timeCell = document.createElement('td');
    timeCell.className = 'cell-time';
    timeCell.dataset.label = '时间';
    const timeInput = document.createElement('input');
    timeInput.type = 'time';
    timeInput.className = 'field field-time';
    timeInput.value = C.normalizeTime(entry.time);
    timeInput.setAttribute('aria-label', `第 ${number} 条：时间`);
    timeCell.appendChild(timeInput);
    row.appendChild(timeCell);

    const foodCell = document.createElement('td');
    foodCell.className = 'cell-food';
    foodCell.dataset.label = '进食的食物和饮料';
    const foodInput = document.createElement('textarea');
    foodInput.className = 'field field-food';
    foodInput.rows = 1;
    foodInput.placeholder = '吃了什么、喝了什么';
    foodInput.setAttribute('aria-label', `第 ${number} 条：进食的食物和饮料`);
    foodInput.value = entry.food || '';
    foodCell.appendChild(foodInput);
    row.appendChild(foodCell);

    const placeCell = document.createElement('td');
    placeCell.className = 'cell-place';
    placeCell.dataset.label = '进食地点';
    const placeInput = document.createElement('input');
    placeInput.type = 'text';
    placeInput.className = 'field field-place';
    placeInput.placeholder = '在哪里';
    placeInput.autocomplete = 'off';
    placeInput.setAttribute('aria-label', `第 ${number} 条：进食地点`);
    placeInput.value = entry.place || '';
    placeCell.appendChild(placeInput);
    row.appendChild(placeCell);

    const starCell = document.createElement('td');
    starCell.className = 'cell-star';
    starCell.dataset.label = '困扰时刻 *';
    const starLabel = document.createElement('label');
    starLabel.className = 'star-control';
    const starInput = document.createElement('input');
    starInput.type = 'checkbox';
    starInput.className = 'field field-star';
    starInput.checked = Boolean(entry.star);
    starInput.setAttribute('aria-label', `第 ${number} 条：标记困扰时刻`);
    const starGlyph = document.createElement('span');
    starGlyph.className = 'star-glyph';
    starGlyph.setAttribute('aria-hidden', 'true');
    starGlyph.textContent = '*';
    starLabel.append(starInput, starGlyph);
    starCell.appendChild(starLabel);
    row.appendChild(starCell);

    const vlCell = document.createElement('td');
    vlCell.className = 'cell-vl';
    vlCell.dataset.label = 'V/L';
    const vlWrap = document.createElement('span');
    vlWrap.className = 'vl-wrap';
    const vlSelect = document.createElement('select');
    vlSelect.className = 'field field-vl';
    vlSelect.setAttribute('aria-label', `第 ${number} 条：V/L`);
    for (const [value, label] of [
      ['', '—'],
      ['V', 'V'],
      ['L', 'L'],
      ['V/L', 'V/L'],
    ]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      vlSelect.appendChild(option);
    }
    vlSelect.value = C.normalizeVl(entry.vl);
    vlWrap.append(vlSelect, icon('i-chevron-down', 'vl-chevron'));
    vlCell.appendChild(vlWrap);
    row.appendChild(vlCell);

    const feelingCell = document.createElement('td');
    feelingCell.className = 'cell-feeling';
    feelingCell.dataset.label = '情境、想法和感受';
    const feelingInput = document.createElement('textarea');
    feelingInput.className = 'field field-feeling';
    feelingInput.rows = 1;
    feelingInput.placeholder = '当时在想什么、感觉怎样？';
    feelingInput.setAttribute('aria-label', `第 ${number} 条：情境、想法和感受`);
    feelingInput.value = entry.feeling || '';
    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'row-delete';
    deleteButton.setAttribute('aria-label', `删除第 ${number} 条记录`);
    deleteButton.title = '删除这一条';
    deleteButton.appendChild(icon('i-trash'));
    feelingCell.append(feelingInput, deleteButton);
    row.appendChild(feelingCell);

    return row;
  }

  function emptyRow() {
    const row = document.createElement('tr');
    row.className = 'empty-row';
    row.id = 'emptyState';
    const cell = document.createElement('td');
    cell.colSpan = 6;
    const inner = document.createElement('div');
    inner.className = 'empty-inner';

    const title = document.createElement('p');
    title.className = 'empty-title';
    title.textContent = '这一页还空着';
    const copy = document.createElement('p');
    copy.className = 'empty-copy';
    copy.textContent = '从第一条开始，记下吃了什么、在哪里、当时心里在想什么。不用写得完整。';

    const actions = document.createElement('div');
    actions.className = 'empty-actions';
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn btn-primary';
    add.id = 'emptyAdd';
    add.append(icon('i-plus'), document.createTextNode('记下第一条'));
    const sample = document.createElement('button');
    sample.type = 'button';
    sample.className = 'text-link';
    sample.id = 'loadSample';
    sample.textContent = '看看填好的示例页';
    actions.append(add, sample);

    inner.append(title, copy, actions);
    cell.appendChild(inner);
    row.appendChild(cell);
    return row;
  }

  function renderRows() {
    const day = dayOf(selectedDate);
    const stored = day && Array.isArray(day.entries) ? day.entries : [];
    const entries = stored.length > 1 ? C.sortEntries(stored) : stored;
    const fragment = document.createDocumentFragment();
    if (entries.length === 0) {
      fragment.appendChild(emptyRow());
    } else {
      entries.forEach((entry, index) => fragment.appendChild(entryRow(entry, index)));
    }
    els.entryBody.replaceChildren(fragment);
    autosizeField(els.planInput);
    autosizeField(els.issueInput);
    $$('textarea', els.entryBody).forEach(autosizeField);
  }

  function buildTab(key) {
    const count = C.countEntries(state, key);
    const active = key === selectedDate;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'day-tab';
    button.id = `tab-${key}`;
    button.dataset.date = key;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.setAttribute('aria-controls', 'sheetPanel');
    button.tabIndex = active ? 0 : -1;

    const weekday = document.createElement('span');
    weekday.className = 'tab-weekday';
    weekday.textContent = C.weekdayCN(key, true);
    const date = document.createElement('span');
    date.className = 'tab-date';
    date.textContent = C.formatMD(key);
    const countWrap = document.createElement('span');
    countWrap.className = 'tab-count';
    const dot = document.createElement('span');
    dot.className = count > 0 ? 'tab-dot' : 'tab-dot is-empty';
    dot.setAttribute('aria-hidden', 'true');
    countWrap.append(dot, document.createTextNode(`${count} 条`));

    button.append(weekday, date, countWrap);
    return button;
  }

  function renderTabs(groupStartKey) {
    const fragment = document.createDocumentFragment();
    for (const key of C.groupDays(groupStartKey)) fragment.appendChild(buildTab(key));
    els.bookletTabs.replaceChildren(fragment);
    els.sheetPanel.setAttribute('aria-labelledby', `tab-${selectedDate}`);
  }

  function refreshCounts() {
    const count = C.countEntries(state, selectedDate);
    const groupStartKey = C.groupStart(selectedDate, state.anchorDate);
    els.entryCount.textContent = `${count} 条`;
    els.dayMeta.textContent = selectedDate === today() ? `今天已记 ${count} 条` : `这一天已记 ${count} 条`;
    renderTabs(groupStartKey);
    const day = dayOf(selectedDate);
    const rowCount = day && Array.isArray(day.entries) ? day.entries.length : 0;
    const hasNotes = Boolean(day && ((day.plan || '').trim() || (day.issue || '').trim()));
    els.addEntry.hidden = rowCount === 0;
    els.clearDay.hidden = !(count > 0 || hasNotes);
  }

  function renderRecord(options = {}) {
    const groupStartKey = C.groupStart(selectedDate, state.anchorDate);
    const parsed = C.parseKey(selectedDate);
    const day = dayOf(selectedDate);

    els.dayTitle.textContent = `${C.formatMD(selectedDate)}，${C.weekdayCN(selectedDate)}`;
    els.dayYear.textContent = `${parsed.getFullYear()}年`;
    els.groupRange.textContent = C.formatRangeCN(groupStartKey);
    els.dateJump.value = selectedDate;
    els.sheetWeekday.textContent = `星期（${C.weekdayChar(selectedDate)}）`;
    els.sheetDate.textContent = spacedMD(selectedDate);
    els.planInput.value = day && typeof day.plan === 'string' ? day.plan : '';
    els.issueInput.value = day && typeof day.issue === 'string' ? day.issue : '';
    els.groupRange.dataset.start = groupStartKey;
    els.bookletTabs.dataset.start = groupStartKey;

    renderTabs(groupStartKey);
    renderRows();
    refreshCounts();

    if (options.focusTab) {
      const active = $('.day-tab[aria-selected="true"]', els.bookletTabs);
      if (active) active.focus({ preventScroll: true });
    }
  }

  function switchDate(key, options = {}) {
    if (!C.isDateKey(key)) {
      renderRecord();
      return;
    }
    saveNow();
    if (key === selectedDate) {
      if (options.focusTab) {
        const active = $('.day-tab[aria-selected="true"]', els.bookletTabs);
        if (active) active.focus({ preventScroll: true });
      }
      return;
    }
    pruneDrafts(selectedDate);
    selectedDate = key;
    renderRecord({ focusTab: Boolean(options.focusTab) });
  }

  function goToGroup(delta) {
    const currentStart = C.groupStart(selectedDate, state.anchorDate);
    const nextStart = C.addDays(currentStart, delta * 4);
    const todayKey = today();
    const inGroup = todayKey >= nextStart && todayKey <= C.addDays(nextStart, 3);
    switchDate(inGroup ? todayKey : nextStart, { focusTab: true });
  }

  function addEntry() {
    const day = ensureDay(selectedDate);
    const entry = C.makeEntry({
      time: selectedDate === today() ? C.defaultTime(new Date()) : '',
    });
    day.entries.push(entry);
    renderRows();
    refreshCounts();
    const row = $$('.entry-row', els.entryBody).find((node) => node.dataset.entryId === entry.id);
    if (!row) return;
    if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
    const food = $('.field-food', row);
    if (food) food.focus({ preventScroll: true });
  }

  function loadSample() {
    const day = ensureDay(selectedDate);
    const hasContent =
      day.entries.some(C.entryHasContent) || Boolean(day.plan.trim() || day.issue.trim());
    const applySample = () => {
      const target = ensureDay(selectedDate);
      const sample = C.makeSampleDay();
      target.plan = sample.plan;
      target.issue = sample.issue;
      target.entries = sample.entries.map((entry) => C.makeEntry(entry));
      els.planInput.value = target.plan;
      els.issueInput.value = target.issue;
      renderRows();
      refreshCounts();
      autosizeField(els.planInput);
      autosizeField(els.issueInput);
      scheduleSave();
      showToast('已填入示例页，可以直接修改；不需要时点「清空这一页」。');
    };
    if (hasContent) {
      askConfirm({
        title: '用示例页替换这一页？',
        message: '这一页里已经写了一些内容。示例会把当前的记录、计划和问题换成示例内容。',
        confirmLabel: '替换为示例',
        danger: true,
        onConfirm: applySample,
      });
      return;
    }
    applySample();
  }

  function deleteRow(row) {
    const day = dayOf(selectedDate);
    if (!day) return;
    const id = row.dataset.entryId;
    const index = day.entries.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    const [removed] = day.entries.splice(index, 1);
    const dateKey = selectedDate;
    const hadContent = C.entryHasContent(removed);
    renderRows();
    refreshCounts();
    saveNow();
    const focusTarget = els.addEntry.hidden ? $('#emptyAdd') : els.addEntry;
    if (focusTarget) focusTarget.focus({ preventScroll: true });
    if (hadContent) {
      showToast('已删除这一条', {
        undo: () => {
          const targetDay = ensureDay(dateKey);
          if (targetDay.entries.some((entry) => entry.id === removed.id)) return;
          const at = Math.min(index, targetDay.entries.length);
          targetDay.entries.splice(at, 0, removed);
          const saved = saveNow();
          if (currentView === 'booklet') {
            renderBookletView();
          } else if (selectedDate === dateKey) {
            renderRows();
            refreshCounts();
          }
          showToast(saved ? '已撤销删除' : '已撤销，但本地保存失败，请先导出备份。', {
            duration: saved ? 2400 : 6500,
          });
        },
      });
    }
  }

  function entryFromRow(row) {
    const day = dayOf(selectedDate);
    if (!day) return null;
    const id = row.dataset.entryId;
    return day.entries.find((entry) => entry.id === id) || null;
  }

  function onEntryInput(event) {
    const field = event.target;
    if (!(field instanceof HTMLElement)) return;
    const row = field.closest('.entry-row');
    if (!row) return;
    const entry = entryFromRow(row);
    if (!entry) return;
    if (field.classList.contains('field-food')) entry.food = field.value;
    else if (field.classList.contains('field-place')) entry.place = field.value;
    else if (field.classList.contains('field-feeling')) entry.feeling = field.value;
    else if (field.classList.contains('field-time')) entry.time = field.value;
    else return;
    autosizeField(field);
    scheduleSave();
    refreshCounts();
  }

  function onEntryChange(event) {
    const field = event.target;
    if (!(field instanceof HTMLElement)) return;
    const row = field.closest('.entry-row');
    if (!row) return;
    const entry = entryFromRow(row);
    if (!entry) return;
    if (field.classList.contains('field-star')) entry.star = field.checked;
    else if (field.classList.contains('field-vl')) entry.vl = field.value;
    else return;
    scheduleSave();
    refreshCounts();
  }

  function onEntryClick(event) {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button) return;
    if (button.id === 'emptyAdd') {
      addEntry();
      return;
    }
    if (button.id === 'loadSample') {
      loadSample();
      return;
    }
    if (button.classList.contains('row-delete')) {
      const row = button.closest('.entry-row');
      if (row) deleteRow(row);
    }
  }

  function onTabsKeydown(event) {
    const key = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    const tabs = $$('.day-tab', els.bookletTabs);
    if (!tabs.length) return;
    const index = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
    event.preventDefault();
    if (key === 'ArrowLeft') {
      if (index === 0) switchDate(C.addDays(selectedDate, -1), { focusTab: true });
      else switchDate(tabs[index - 1].dataset.date, { focusTab: true });
    } else if (key === 'ArrowRight') {
      if (index === tabs.length - 1) switchDate(C.addDays(selectedDate, 1), { focusTab: true });
      else switchDate(tabs[index + 1].dataset.date, { focusTab: true });
    } else if (key === 'Home') {
      switchDate(tabs[0].dataset.date, { focusTab: true });
    } else if (key === 'End') {
      switchDate(tabs[tabs.length - 1].dataset.date, { focusTab: true });
    }
  }

  function onNoteInput(which) {
    return () => {
      const day = ensureDay(selectedDate);
      const field = which === 'plan' ? els.planInput : els.issueInput;
      day[which] = field.value;
      autosizeField(field);
      scheduleSave();
      refreshCounts();
    };
  }

  function routeFromHash() {
    const hash = window.location.hash;
    if (hash === '#booklet') return 'booklet';
    if (!hash || hash === '#' || hash === '#record') return 'record';
    return null;
  }

  function updateNav() {
    $$('[data-route]').forEach((link) => {
      if (link.classList.contains('nav-link') || link.classList.contains('mobile-nav-item')) {
        if (link.dataset.route === currentView) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
      }
    });
  }

  function renderAll(options = {}) {
    updateNav();
    els.viewRecord.hidden = currentView !== 'record';
    els.viewBooklet.hidden = currentView !== 'booklet';
    document.title = currentView === 'booklet' ? '四日合订 · 四页' : '四页 · 饮食与感受记录';
    if (currentView === 'record') renderRecord(options);
    else renderBookletView();
  }

  function enterRoute(options = {}) {
    const nextView = routeFromHash();
    if (!nextView) return;
    if (currentView === 'record' && nextView !== 'record') {
      saveNow();
      pruneDrafts(selectedDate);
    }
    const changed = nextView !== currentView || options.force;
    currentView = nextView;
    renderAll(options);
    if (changed && options.scroll !== false) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
  }

  function navigate(hash) {
    if (window.location.hash === hash) {
      enterRoute({ force: true });
    } else {
      window.location.hash = hash;
    }
  }

  function openBooklet() {
    saveNow();
    pruneDrafts(selectedDate);
    bookletStart = C.groupStart(selectedDate, state.anchorDate);
    navigate('#booklet');
  }

  function openDialog(dialog) {
    if (!dialog) return;
    if (dialog === els.privacyDialog) {
      setPrivacyNotice('');
      refreshPrivacySummary();
    }
    if (!dialog.open) dialog.showModal();
  }

  function closeDialog(dialog) {
    if (dialog && dialog.open) dialog.close();
  }

  function refreshPrivacySummary() {
    if (els.privacyStats) {
      const summary = summarize(state);
      els.privacyStats.textContent = `已记录 ${summary.days} 天 · ${summary.entries} 条`;
    }
    if (els.anchorInput) els.anchorInput.value = state.anchorDate;
  }

  function setPrivacyNotice(message, isError) {
    if (!els.privacyNotice) return;
    els.privacyNotice.textContent = message || '';
    els.privacyNotice.hidden = !message;
    els.privacyNotice.classList.toggle('is-error', Boolean(isError));
    els.privacyNotice.setAttribute('role', isError ? 'alert' : 'status');
  }

  function summarize(source) {
    let days = 0;
    let entries = 0;
    for (const key of Object.keys(source.days || {})) {
      const day = source.days[key];
      const count = C.countEntries(source, key);
      entries += count;
      const hasNotes = Boolean(
        day && typeof day === 'object' && ((day.plan || '').trim() || (day.issue || '').trim()),
      );
      if (count > 0 || hasNotes) days += 1;
    }
    return { days, entries };
  }

  function askConfirm(options) {
    if (!els.confirmDialog) return;
    if (els.privacyDialog && els.privacyDialog.open) els.privacyDialog.close();
    pendingConfirm = typeof options.onConfirm === 'function' ? options.onConfirm : null;
    els.confirmTitle.textContent = options.title || '请确认';
    els.confirmMessage.textContent = options.message || '';
    els.confirmAction.textContent = options.confirmLabel || '确认';
    if (typeof options.danger === 'boolean') {
      els.confirmAction.classList.toggle('btn-danger-solid', options.danger);
      els.confirmAction.classList.toggle('btn-primary', !options.danger);
    }
    if (els.confirmDialog.open) els.confirmDialog.close();
    els.confirmDialog.showModal();
  }

  function cancelConfirm() {
    pendingConfirm = null;
    closeDialog(els.confirmDialog);
  }

  function runConfirm() {
    const action = pendingConfirm;
    pendingConfirm = null;
    closeDialog(els.confirmDialog);
    if (action) action();
  }

  function exportBackup() {
    const clean = C.serializeState(state);
    const payload = {
      app: 'siye',
      version: 1,
      exportedAt: new Date().toISOString(),
      anchorDate: clean.anchorDate,
      days: clean.days,
    };
    const filename = `四页备份-${today()}.json`;
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    setPrivacyNotice(`备份文件「${filename}」已开始下载，请把它收好。`);
  }

  function isSiyeBackup(raw) {
    return Boolean(
      raw &&
        typeof raw === 'object' &&
        !Array.isArray(raw) &&
        raw.app === 'siye' &&
        raw.version === 1 &&
        raw.days &&
        typeof raw.days === 'object' &&
        !Array.isArray(raw.days),
    );
  }

  async function importBackupFile(file) {
    if (!file) return;
    let raw;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      setPrivacyNotice('这个文件无法读取，或者不是四页导出的备份。当前记录没有变化。', true);
      return;
    }
    if (!isSiyeBackup(raw)) {
      setPrivacyNotice('这个文件不是四页导出的备份。当前记录没有变化。', true);
      return;
    }
    const imported = C.normalizeState({ anchorDate: raw.anchorDate, days: raw.days }, today());
    const summary = summarize(imported);
    const notesOnly = summary.days > 0 && summary.entries === 0 ? '（计划 / 问题）' : '';
    closeDialog(els.privacyDialog);
    askConfirm({
      title: '用这份备份替换全部记录？',
      message: `备份里有 ${summary.days} 天、${summary.entries} 条记录${notesOnly}。导入后，这台设备上现在的记录会被替换，而且无法撤销。`,
      confirmLabel: '替换并导入',
      danger: true,
      onConfirm: () => {
        if (!persist(imported)) {
          openDialog(els.privacyDialog);
          setPrivacyNotice(
            '导入没有保存成功：浏览器无法写入本地存储。当前记录没有变化，请先导出备份或检查浏览器设置。',
            true,
          );
          return;
        }
        state = imported;
        bookletStart = null;
        if (currentView === 'record') renderRecord();
        else renderBookletView();
        showToast(`已导入备份 · ${summary.days} 天、${summary.entries} 条`, { duration: 3800 });
      },
    });
  }

  function clearCurrentDay() {
    const dateKey = selectedDate;
    const day = dayOf(dateKey);
    if (!day) return;
    askConfirm({
      title: `清空 ${C.formatMD(dateKey)} 的这一页？`,
      message: '这一页里的记录、计划和问题都会被删除，其他日期不受影响。',
      confirmLabel: '清空这一页',
      danger: true,
      onConfirm: () => {
        const nextState = { ...state, days: { ...state.days } };
        delete nextState.days[dateKey];
        if (!persist(nextState)) {
          showToast('没有清空：浏览器无法写入本地存储，当前记录没有变化。请先导出备份。', {
            duration: 6500,
          });
          return;
        }
        state = nextState;
        if (selectedDate === dateKey) renderRecord();
        const focusTarget = selectedDate === dateKey ? $('#emptyAdd') : null;
        if (focusTarget) focusTarget.focus({ preventScroll: true });
        showToast('已清空这一页，其他日期不受影响。', { duration: 3500 });
      },
    });
  }

  function bindEvents() {
    els.openBooklet.addEventListener('click', openBooklet);
    els.prevGroup.addEventListener('click', () => goToGroup(-1));
    els.nextGroup.addEventListener('click', () => goToGroup(1));
    els.goToday.addEventListener('click', () => switchDate(today(), { focusTab: true }));
    els.dateJump.addEventListener('change', () => {
      if (C.isDateKey(els.dateJump.value)) switchDate(els.dateJump.value, { focusTab: true });
      else els.dateJump.value = selectedDate;
    });
    els.bookletTabs.addEventListener('click', (event) => {
      const tab = event.target instanceof Element ? event.target.closest('.day-tab') : null;
      if (!tab) return;
      switchDate(tab.dataset.date, { focusTab: true });
    });
    els.bookletTabs.addEventListener('keydown', onTabsKeydown);
    els.addEntry.addEventListener('click', addEntry);
    els.entryBody.addEventListener('input', onEntryInput);
    els.entryBody.addEventListener('change', onEntryChange);
    els.entryBody.addEventListener('click', onEntryClick);
    els.clearDay.addEventListener('click', clearCurrentDay);
    els.planInput.addEventListener('input', onNoteInput('plan'));
    els.issueInput.addEventListener('input', onNoteInput('issue'));
    els.toastUndo.addEventListener('click', () => {
      const callback = undoCallback;
      hideToast();
      if (callback) callback();
    });

    if (els.bookletStart) {
      els.bookletStart.addEventListener('change', () => {
        if (C.isDateKey(els.bookletStart.value)) {
          bookletStart = els.bookletStart.value;
          renderBookletView();
        } else {
          els.bookletStart.value = bookletStart || C.groupStart(selectedDate, state.anchorDate);
        }
      });
    }
    if (els.bookletPrev) {
      els.bookletPrev.addEventListener('click', () => {
        bookletStart = C.addDays(bookletStart || C.groupStart(selectedDate, state.anchorDate), -4);
        renderBookletView();
      });
    }
    if (els.bookletNext) {
      els.bookletNext.addEventListener('click', () => {
        bookletStart = C.addDays(bookletStart || C.groupStart(selectedDate, state.anchorDate), 4);
        renderBookletView();
      });
    }
    if (els.bookletToday) {
      els.bookletToday.addEventListener('click', () => {
        bookletStart = C.groupStart(today(), state.anchorDate);
        renderBookletView();
      });
    }
    els.printPages.addEventListener('click', () => {
      if (currentView !== 'booklet') return;
      window.print();
    });
    els.downloadPdf.addEventListener('click', downloadPdf);
    els.confirmCancel.addEventListener('click', cancelConfirm);
    els.confirmAction.addEventListener('click', runConfirm);
    els.confirmDialog.addEventListener('close', () => {
      pendingConfirm = null;
    });
    els.exportBackup.addEventListener('click', exportBackup);
    els.importBackup.addEventListener('click', () => {
      if (!els.importFile) return;
      els.importFile.value = '';
      els.importFile.click();
    });
    els.importFile.addEventListener('change', async () => {
      const file = els.importFile.files && els.importFile.files[0];
      els.importFile.value = '';
      if (file) await importBackupFile(file);
    });
    els.anchorInput.addEventListener('change', () => {
      const key = els.anchorInput.value;
      if (!C.isDateKey(key)) {
        els.anchorInput.value = state.anchorDate;
        setPrivacyNotice('请选择一个有效的日期。', true);
        return;
      }
      if (key === state.anchorDate) return;
      const nextState = { ...state, anchorDate: key };
      if (!persist(nextState)) {
        els.anchorInput.value = state.anchorDate;
        setPrivacyNotice('保存失败：浏览器无法写入本地存储，分组起点没有改变。请先导出备份。', true);
        return;
      }
      state = nextState;
      if (currentView === 'record') renderRecord();
      refreshPrivacySummary();
      setPrivacyNotice(`现在每册从 ${C.formatYMD(key)} 开始，每 4 天一本。`);
    });
    els.clearAll.addEventListener('click', () => {
      const summary = summarize(state);
      let message = '这台设备上现在没有记录。清空后，分组起点会回到今天。';
      if (summary.days > 0 && summary.entries > 0) {
        message = `这会删除这台设备上的 ${summary.days} 天、${summary.entries} 条记录，并且无法恢复。建议先导出备份。`;
      } else if (summary.days > 0) {
        message = `这会删除这台设备上的 ${summary.days} 天计划 / 问题笔记，并且无法恢复。建议先导出备份。`;
      }
      askConfirm({
        title: '清空全部记录？',
        message,
        confirmLabel: '清空全部记录',
        danger: true,
        onConfirm: () => {
          const nextState = C.freshState(today());
          if (!persist(nextState)) {
            openDialog(els.privacyDialog);
            setPrivacyNotice(
              '没有清空：浏览器无法写入本地存储，当前记录没有变化。请先导出备份或检查浏览器设置。',
              true,
            );
            return;
          }
          state = nextState;
          selectedDate = today();
          bookletStart = null;
          renderAll();
          if (currentView === 'record') {
            const focusTarget = $('#emptyAdd');
            if (focusTarget) focusTarget.focus({ preventScroll: true });
          }
          showToast('已清空全部记录。', { duration: 3500 });
        },
      });
    });

    document.addEventListener('click', (event) => {
      const opener = event.target instanceof Element ? event.target.closest('[data-open]') : null;
      if (opener) {
        if (opener.dataset.open === 'guide') openDialog(els.guideDialog);
        else if (opener.dataset.open === 'privacy') openDialog(els.privacyDialog);
        return;
      }
      const closer = event.target instanceof Element ? event.target.closest('[data-close]') : null;
      if (closer) {
        closeDialog(closer.closest('dialog'));
      }
    });

    const skipLink = $('[data-skip]');
    if (skipLink) {
      skipLink.addEventListener('click', (event) => {
        event.preventDefault();
        const main = document.getElementById('main');
        if (!main) return;
        main.focus({ preventScroll: true });
        main.scrollIntoView({ block: 'start' });
      });
    }

    $$('dialog.modal').forEach((dialog) => {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) closeDialog(dialog);
      });
    });

    window.addEventListener('hashchange', () => enterRoute());
    window.addEventListener('beforeprint', () => {
      const start = currentView === 'booklet' ? bookletStart : C.groupStart(selectedDate, state.anchorDate);
      if (!start || !C.isDateKey(start)) return;
      try {
        P.buildPages(els.printStage, state, start);
      } catch {
        // The browser print dialog still opens; explicit exports report their own errors.
      }
    });
    window.addEventListener('beforeunload', () => saveNow());
    window.addEventListener('pagehide', () => saveNow());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') saveNow();
    });
    window.addEventListener('resize', () => {
      if (currentView === 'booklet') {
        window.requestAnimationFrame(() => P.fitPreviews(els.previewGrid));
      }
    });
  }

  function setBookletNotice(message) {
    if (!els.bookletNotice) return;
    els.bookletNotice.textContent = message || '';
    els.bookletNotice.hidden = !message;
  }

  function pageLabel(page) {
    const C = window.SiyeCore;
    const day = page.dataset.day;
    const extra = page.dataset.continuation === 'true' ? ' · 续页' : '';
    return `${C.formatMD(day)} ${C.weekdayCN(day)}${extra}`;
  }

  function previewCard(page, index) {
    const C = window.SiyeCore;
    const card = document.createElement('figure');
    card.className = 'preview-card';

    const caption = document.createElement('figcaption');
    caption.className = 'preview-caption';
    const number = document.createElement('span');
    number.textContent = `第 ${index + 1} 页`;
    const day = document.createElement('span');
    day.className = 'preview-day';
    day.textContent = pageLabel(page);
    caption.append(number, day);

    const frame = document.createElement('div');
    frame.className = 'print-frame';
    frame.setAttribute('role', 'img');
    frame.setAttribute('aria-label', `第 ${index + 1} 页打印预览：${C.formatMD(page.dataset.day)} ${C.weekdayCN(page.dataset.day)}`);

    const clone = page.cloneNode(true);
    clone.setAttribute('aria-hidden', 'true');
    clone.removeAttribute('id');
    $$('[id]', clone).forEach((node) => node.removeAttribute('id'));
    frame.appendChild(clone);
    card.append(caption, frame);
    return card;
  }

  function renderBookletView() {
    if (!bookletStart || !C.isDateKey(bookletStart)) {
      bookletStart = C.groupStart(selectedDate, state.anchorDate);
    }
    let built;
    try {
      built = P.buildPages(els.printStage, state, bookletStart);
    } catch {
      setBookletNotice('预览没有生成成功。请刷新页面后再试，或先回到记录页导出一份备份。');
      els.previewGrid.replaceChildren();
      return;
    }
    const pages = built.pages;
    els.bookletStart.value = bookletStart;
    els.bookletSub.textContent = `${C.formatRangeCN(bookletStart)} · 共 ${pages.length} 页 · 可打印或存为 PDF`;

    const fragment = document.createDocumentFragment();
    pages.forEach((page, index) => fragment.appendChild(previewCard(page, index)));
    els.previewGrid.replaceChildren(fragment);
    P.fitPreviews(els.previewGrid);
    window.requestAnimationFrame(() => {
      P.fitPreviews(els.previewGrid);
    });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (currentView === 'booklet') P.fitPreviews(els.previewGrid);
      });
    }
  }

  function setPdfBusy(busy, label) {
    pdfBusy = busy;
    els.downloadPdf.disabled = busy;
    els.printPages.disabled = busy;
    els.bookletStart.disabled = busy;
    els.bookletPrev.disabled = busy;
    els.bookletNext.disabled = busy;
    els.bookletToday.disabled = busy;
    els.downloadPdf.setAttribute('aria-busy', busy ? 'true' : 'false');
    if (els.downloadLabel) els.downloadLabel.textContent = label || '下载 PDF';
  }

  async function downloadPdf() {
    if (pdfBusy) return;
    const pages = $$('.print-page', els.printStage);
    if (!pages.length) {
      setBookletNotice('还没有可导出的页面，请先回到记录页。');
      return;
    }
    const exportStart = C.isDateKey(els.printStage.dataset.start)
      ? els.printStage.dataset.start
      : bookletStart;
    if (!C.isDateKey(exportStart)) {
      setBookletNotice('预览的日期不完整，请重新选择这一册的起始日期后再试。');
      return;
    }
    const html2canvas = window.html2canvas;
    const JsPdf = window.jspdf && window.jspdf.jsPDF;
    if (typeof html2canvas !== 'function' || typeof JsPdf !== 'function') {
      setBookletNotice('PDF 组件没有加载成功。请点「打印」，在打印窗口里选择「另存为 PDF」。');
      return;
    }
    setBookletNotice('');
    setPdfBusy(true, '正在整理…');
    try {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const pdf = new JsPdf({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
      for (let index = 0; index < pages.length; index += 1) {
        if (els.downloadLabel) els.downloadLabel.textContent = `正在整理 ${index + 1}/${pages.length}`;
        const page = pages[index];
        const canvas = await html2canvas(page, {
          scale: 2.5,
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false,
          width: Math.ceil(page.offsetWidth),
          height: Math.ceil(page.offsetHeight),
          windowWidth: Math.ceil(page.offsetWidth),
          windowHeight: Math.ceil(page.offsetHeight),
          scrollX: 0,
          scrollY: 0,
        });
        const image = canvas.toDataURL('image/jpeg', 0.93);
        if (index > 0) pdf.addPage();
        pdf.addImage(image, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
        canvas.width = 0;
        canvas.height = 0;
      }
      pdf.save(C.pdfFilename(exportStart));
      showToast(`已开始下载 PDF · 共 ${pages.length} 页`, { duration: 3600 });
    } catch {
      setBookletNotice('PDF 生成失败。可以点右上角的「打印」，在打印窗口里选择「另存为 PDF」。');
    } finally {
      setPdfBusy(false);
    }
  }

  function init() {
    cacheElements();
    state = loadState();
    selectedDate = today();
    currentView = routeFromHash() || 'record';
    if (currentView === 'booklet') bookletStart = C.groupStart(selectedDate, state.anchorDate);
    bindEvents();
    renderAll();
  }

  init();
})();
