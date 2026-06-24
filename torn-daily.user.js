// ==UserScript==
// @name         Torn Daily Checklist
// @namespace    foid.mom
// @version      1.0
// @description  Daily task tracker with cooldown timers and resource bars
// @author       chuje [2886081]
// @match        https://www.torn.com/*
// @updateURL    https://foid.mom/u/torn-daily.user.js
// @downloadURL  https://foid.mom/u/torn-daily.user.js
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @connect      api.torn.com
// ==/UserScript==

(function () {
  'use strict';

  // ── COLOUR TOKENS ────────────────────────────────────────────
  const PRIMARY       = '#69D98C';
  const ON_PRIMARY    = '#003918';
  const SURFACE       = '#1C1B1F';
  const SURF_CONT     = '#211F26';
  const SURF_CONT_HI  = '#2B2930';
  const ON_SURF       = '#E6E1E5';
  const ON_SURF_VAR   = '#CAC4D0';
  const OUTLINE_VAR   = '#49454E';

  // ── GUIDE LINKS ──────────────────────────────────────────────
  const GUIDE_BASE = 'https://torn.foid.mom';
  const GUIDES = {
    gym:     GUIDE_BASE + '/training/',
    crimes:  GUIDE_BASE + '/crimes/',
    drugs:   GUIDE_BASE + '/getting-started/',
    travel:  GUIDE_BASE + '/travel/',
  };

  // ── STATE ─────────────────────────────────────────────────────
  let apiKey = GM_getValue('apiKey', '');
  let userData = GM_getValue('userData', null);
  let lastFetch = GM_getValue('lastFetch', 0);
  let todayKey = new Date().toDateString();
  let tasks = GM_getValue('tasks_' + todayKey, {
    gym: false, crimes: false, drug: false, booster: false, medical: false, work: false,
  });

  // ── SHARED UTILS ─────────────────────────────────────────────
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    if (props.id)    node.id = props.id;
    if (props.cls)   node.className = props.cls;
    if (props.text)  node.textContent = props.text;
    if (props.title) node.title = props.title;
    if (props.href)  { node.href = props.href; node.target = '_blank'; }
    for (const [k, v] of Object.entries(props)) {
      if (!['id','cls','text','title','href'].includes(k)) node.setAttribute(k, v);
    }
    for (const c of children) if (c) node.appendChild(c);
    return node;
  }

  function makeSvg(pathD, extra = {}) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    if (extra.width)  svg.setAttribute('width',  extra.width);
    if (extra.height) svg.setAttribute('height', extra.height);
    if (extra.fill)   svg.setAttribute('fill', extra.fill);
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', pathD);
    svg.appendChild(path);
    return svg;
  }

  function saveTasks() {
    GM_setValue('tasks_' + todayKey, tasks);
  }

  function fmtTime(secs) {
    if (secs <= 0) return 'ready';
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) return h + 'h ' + m + 'm';
    if (m > 0) return m + 'm ' + s + 's';
    return s + 's';
  }

  function apiGet(path) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url: 'https://api.torn.com/v2/' + path + '&key=' + apiKey,
        onload: r => {
          try { resolve(JSON.parse(r.responseText)); }
          catch (e) { reject(e); }
        },
        onerror: reject,
      });
    });
  }

  // ── STYLES ───────────────────────────────────────────────────
  GM_addStyle(`
    #td-fab {
      position: fixed; bottom: 20px; right: 20px; width: 56px; height: 56px;
      border-radius: 16px; background: ${PRIMARY}; border: none;
      cursor: pointer; z-index: 999999; display: flex; align-items: center;
      justify-content: center; box-shadow: 0 3px 8px rgba(0,0,0,0.5);
      transition: box-shadow 0.2s;
    }
    #td-fab:hover { box-shadow: 0 6px 14px rgba(0,0,0,0.6); }
    #td-fab svg { width: 24px; height: 24px; fill: ${ON_PRIMARY}; }

    #td-panel {
      position: fixed; bottom: 20px; right: 20px; width: 320px;
      background: ${SURF_CONT}; border-radius: 20px;
      font-family: system-ui, sans-serif; font-size: 14px;
      color: ${ON_SURF}; z-index: 999999;
      box-shadow: 0 4px 16px rgba(0,0,0,0.5); overflow: hidden;
      user-select: none;
    }

    #td-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 16px 16px 12px; cursor: move;
    }
    #td-header-left { display: flex; align-items: center; gap: 10px; }
    #td-icon {
      width: 32px; height: 32px; border-radius: 8px;
      background: color-mix(in srgb, ${PRIMARY} 16%, ${SURF_CONT_HI});
      display: flex; align-items: center; justify-content: center; flex-shrink: 0;
    }
    #td-icon svg { width: 18px; height: 18px; fill: ${PRIMARY}; }
    #td-title { font-size: 14px; font-weight: 500; color: ${ON_SURF}; }
    #td-brand {
      font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.6;
      text-decoration: none; font-weight: 400;
    }
    #td-brand:hover { opacity: 1; }
    #td-close {
      background: none; border: none; color: ${ON_SURF_VAR}; opacity: 0.5;
      cursor: pointer; font-size: 20px; line-height: 1; padding: 0 4px;
      margin-left: 4px;
    }
    #td-close:hover { opacity: 1; }

    .td-divider { border: none; border-top: 1px solid ${OUTLINE_VAR}; margin: 0; }

    #td-api-prompt { padding: 16px; }
    #td-api-label { font-size: 12px; color: ${ON_SURF_VAR}; margin-bottom: 8px; }
    #td-api-input {
      width: 100%; box-sizing: border-box;
      background: ${SURF_CONT_HI}; border: 1px solid ${OUTLINE_VAR};
      border-radius: 8px; color: ${ON_SURF}; font-family: ui-monospace, 'Cascadia Mono', 'Courier New', monospace;
      font-size: 12px; padding: 8px 10px; outline: none;
    }
    #td-api-input:focus { border-color: ${PRIMARY}; }
    #td-api-save {
      margin-top: 8px; width: 100%; background: ${PRIMARY}; color: ${ON_PRIMARY};
      border: none; border-radius: 100px; padding: 10px; font-family: system-ui;
      font-size: 13px; font-weight: 500; cursor: pointer;
    }
    #td-api-save:hover { filter: brightness(1.1); }

    #td-bars { padding: 14px 16px 10px; display: flex; flex-direction: column; gap: 10px; }
    .td-bar-row { display: flex; flex-direction: column; gap: 4px; }
    .td-bar-top { display: flex; justify-content: space-between; align-items: baseline; }
    .td-bar-label { font-size: 12px; color: ${ON_SURF_VAR}; font-weight: 500; }
    .td-bar-val { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.7; font-family: ui-monospace, 'Cascadia Mono', 'Courier New', monospace; }
    .td-bar-track {
      height: 4px; border-radius: 2px;
      background: color-mix(in srgb, ${PRIMARY} 16%, ${SURF_CONT_HI});
      overflow: hidden;
    }
    .td-bar-fill { height: 100%; border-radius: 2px; background: ${PRIMARY}; width: 100%; transform-origin: left center; transform: scaleX(0); transition: transform 0.6s ease; }

    #td-tasks { padding: 8px 0 4px; }
    .td-task {
      display: flex; align-items: center; gap: 12px;
      padding: 10px 16px; cursor: pointer; transition: background 0.1s;
    }
    .td-task:hover { background: color-mix(in srgb, ${ON_SURF} 4%, ${SURF_CONT}); }
    .td-check {
      width: 20px; height: 20px; border-radius: 50%; border: 2px solid ${OUTLINE_VAR};
      flex-shrink: 0; display: flex; align-items: center; justify-content: center;
      transition: background 0.15s, border-color 0.15s;
    }
    .td-check.done { background: ${PRIMARY}; border-color: ${PRIMARY}; }
    .td-check.done::after { content: ''; display: block; width: 6px; height: 10px; border: 2px solid ${ON_PRIMARY}; border-top: none; border-left: none; transform: rotate(45deg) translate(-1px, -2px); }
    .td-task-body { flex: 1; min-width: 0; }
    .td-task-name { font-size: 14px; color: ${ON_SURF}; line-height: 1.3; }
    .td-task-sub { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.65; margin-top: 1px; font-family: ui-monospace, 'Cascadia Mono', 'Courier New', monospace; }
    .td-task-link {
      font-size: 12px; color: ${PRIMARY}; opacity: 0.7; text-decoration: none;
      padding: 4px; border-radius: 6px; flex-shrink: 0;
    }
    .td-task-link:hover { opacity: 1; background: color-mix(in srgb, ${PRIMARY} 10%, transparent); }

    #td-cooldowns { padding: 12px 16px 14px; display: flex; flex-direction: column; gap: 8px; }
    .td-cd-row { display: flex; align-items: center; justify-content: space-between; }
    .td-cd-name { font-size: 12px; color: ${ON_SURF_VAR}; }
    .td-cd-val {
      font-size: 13px; color: ${ON_SURF}; font-family: ui-monospace, 'Cascadia Mono', 'Courier New', monospace;
      background: color-mix(in srgb, ${PRIMARY} 8%, ${SURF_CONT_HI});
      padding: 3px 10px; border-radius: 100px;
    }
    .td-cd-val.ready { color: ${PRIMARY}; }

    #td-status { padding: 10px 16px; display: flex; align-items: center; justify-content: flex-end; }
    #td-status-chip {
      font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.5;
    }
  `);

  // ── DOM ───────────────────────────────────────────────────────
  function buildPanel() {
    const panel = el('div', { id: 'td-panel' });

    // header
    const hdr = el('div', { id: 'td-header' });
    const hdrLeft = el('div', { id: 'td-header-left' });
    const icon = el('div', { id: 'td-icon' });
    icon.appendChild(makeSvg('M19 3H14.82C14.4 1.84 13.3 1 12 1s-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm-2 14l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z'));
    const brand = el('a', { id: 'td-brand', href: 'https://torn.foid.mom', text: 'chuje | foid.mom' });
    hdrLeft.appendChild(icon);
    const titleWrap = el('div', {});
    titleWrap.appendChild(el('div', { id: 'td-title', text: 'Daily Checklist' }));
    titleWrap.appendChild(brand);
    hdrLeft.appendChild(titleWrap);
    hdr.appendChild(hdrLeft);
    const closeBtn = el('button', { id: 'td-close', text: '×', title: 'minimise' });
    hdr.appendChild(closeBtn);
    panel.appendChild(hdr);
    panel.appendChild(el('hr', { cls: 'td-divider' }));

    // API key prompt (shown when no key)
    const apiPrompt = el('div', { id: 'td-api-prompt' });
    apiPrompt.appendChild(el('div', { id: 'td-api-label', text: 'Enter your Torn API key to get started' }));
    const apiInput = el('input', { id: 'td-api-input', placeholder: 'your public or full access key' });
    apiInput.type = 'text';
    apiPrompt.appendChild(apiInput);
    const apiSave = el('button', { id: 'td-api-save', text: 'Save key' });
    apiPrompt.appendChild(apiSave);
    panel.appendChild(apiPrompt);

    // resource bars (hidden until key set)
    const bars = el('div', { id: 'td-bars' });
    for (const [label, valId, barId] of [
      ['Energy', 'td-energy-val', 'td-energy-bar'],
      ['Nerve',  'td-nerve-val',  'td-nerve-bar'],
      ['Happy',  'td-happy-val',  'td-happy-bar'],
    ]) {
      const row  = el('div', { cls: 'td-bar-row' });
      const top  = el('div', { cls: 'td-bar-top' });
      top.appendChild(el('span', { cls: 'td-bar-label', text: label }));
      top.appendChild(el('span', { cls: 'td-bar-val', id: valId, text: 'loading' }));
      const track = el('div', { cls: 'td-bar-track' });
      track.appendChild(el('div', { cls: 'td-bar-fill', id: barId }));
      row.appendChild(top);
      row.appendChild(track);
      bars.appendChild(row);
    }

    const taskList = el('div', { id: 'td-tasks' });
    const taskDefs = [
      { key: 'gym',     name: 'Gym',         sub: 'train today',     guide: GUIDES.gym,    nav: '/gym.php' },
      { key: 'crimes',  name: 'Crimes',      sub: 'use your nerve',  guide: GUIDES.crimes, nav: '/crimes.php' },
      { key: 'drug',    name: 'Drug',        sub: null,              guide: null,          nav: '/item.php#drugs' },
      { key: 'booster', name: 'Booster',     sub: null,              guide: null,          nav: '/item.php#boosters' },
      { key: 'medical', name: 'Medical',     sub: null,              guide: null,          nav: '/item.php#medical' },
      { key: 'work',    name: 'Company work', sub: null,             guide: null,          nav: '/joblist.php' },
    ];

    for (const t of taskDefs) {
      const row = el('div', { cls: 'td-task', id: 'td-task-' + t.key });
      const chk = el('div', { cls: 'td-check' + (tasks[t.key] ? ' done' : ''), id: 'td-chk-' + t.key });
      const body = el('div', { cls: 'td-task-body' });
      body.appendChild(el('div', { cls: 'td-task-name', text: t.name }));
      const sub = el('div', { cls: 'td-task-sub', id: 'td-sub-' + t.key, text: t.sub || '' });
      body.appendChild(sub);
      row.appendChild(chk);
      row.appendChild(body);
      if (t.guide) {
        const link = el('a', { cls: 'td-task-link', href: t.guide, title: 'guide' });
        link.appendChild(makeSvg('M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z', { width: '14', height: '14', fill: 'currentColor' }));
        row.appendChild(link);
      }
      row.addEventListener('click', (e) => {
        if (e.target.closest('.td-task-link')) return;
        tasks[t.key] = !tasks[t.key];
        saveTasks();
        chk.className = 'td-check' + (tasks[t.key] ? ' done' : '');
      });
      taskList.appendChild(row);
    }

    const cooldowns = el('div', { id: 'td-cooldowns' });
    for (const [label, valId] of [
      ['Drug cooldown', 'td-cd-drug'], ['Booster cooldown', 'td-cd-boost'], ['Medical cooldown', 'td-cd-med'],
    ]) {
      const row = el('div', { cls: 'td-cd-row' });
      row.appendChild(el('span', { cls: 'td-cd-name', text: label }));
      row.appendChild(el('span', { cls: 'td-cd-val', id: valId, text: 'loading' }));
      cooldowns.appendChild(row);
    }

    const statusBar = el('div', { id: 'td-status' });
    statusBar.appendChild(el('span', { id: 'td-status-chip', text: 'updating...' }));

    panel.appendChild(bars);
    panel.appendChild(el('hr', { cls: 'td-divider' }));
    panel.appendChild(taskList);
    panel.appendChild(el('hr', { cls: 'td-divider' }));
    panel.appendChild(cooldowns);
    panel.appendChild(el('hr', { cls: 'td-divider' }));
    panel.appendChild(statusBar);

    document.body.appendChild(panel);

    // FAB (collapsed state)
    const fab = el('button', { id: 'td-fab', title: 'Daily Checklist' });
    fab.appendChild(makeSvg('M19 3H14.82C14.4 1.84 13.3 1 12 1s-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm-2 14l-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z'));
    document.body.appendChild(fab);

    return { panel, fab, closeBtn, apiInput, apiSave, bars, taskList, cooldowns, statusBar };
  }

  // ── DATA & RENDER ─────────────────────────────────────────────
  function renderBars(d) {
    const bars = d.bars || {};
    const cd = d.cooldowns || {};
    const now = Math.floor(Date.now() / 1000);

    function setBar(id, barId, cur, max, extraText) {
      const frac = max > 0 ? Math.min(1, cur / max) : 0;
      const valEl = document.getElementById(id);
      const barEl = document.getElementById(barId);
      if (valEl) valEl.textContent = cur + ' / ' + max + (extraText ? ' ' + extraText : '');
      if (barEl) barEl.style.transform = 'scaleX(' + frac + ')';
    }

    // energy
    const eCur = bars.energy?.current ?? 0;
    const eMax = bars.energy?.maximum ?? 150;
    const eFull = bars.energy?.fulltime ?? 0;
    const eTime = eFull > now ? fmtTime(eFull - now) : null;
    setBar('td-energy-val', 'td-energy-bar', eCur, eMax, eTime ? '(full in ' + eTime + ')' : '');

    // nerve
    const nCur = bars.nerve?.current ?? 0;
    const nMax = bars.nerve?.maximum ?? 25;
    const nFull = bars.nerve?.fulltime ?? 0;
    const nTime = nFull > now ? fmtTime(nFull - now) : null;
    setBar('td-nerve-val', 'td-nerve-bar', nCur, nMax, nTime ? '(full in ' + nTime + ')' : '');

    // happy
    const hCur = bars.happy?.current ?? 0;
    const hMax = bars.happy?.maximum ?? 1000;
    setBar('td-happy-val', 'td-happy-bar', hCur, hMax, '');

    // cooldowns — API returns seconds remaining, not epoch
    // cd values are stored as epoch after transform on fetch, so ts - now = real remaining
    function setCd(id, epochExpiry, taskKey) {
      const el = document.getElementById(id);
      if (!el) return;
      const rem = Math.max(0, epochExpiry - now);
      if (rem <= 0) {
        el.textContent = 'ready';
        el.classList.add('ready');
        tasks[taskKey] = false;
      } else {
        el.textContent = fmtTime(rem);
        el.classList.remove('ready');
        tasks[taskKey] = true;
      }
      updateTaskDom(taskKey);
    }

    setCd('td-cd-drug',  cd.drug,    'drug');
    setCd('td-cd-boost', cd.booster, 'booster');
    setCd('td-cd-med',   cd.medical, 'medical');
    saveTasks(); // batch write once per render, not per setCd

    // update status text
    const chip = document.getElementById('td-status-chip');
    if (chip) chip.textContent = 'updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function updateTaskDom(key) {
    const chk = document.getElementById('td-chk-' + key);
    if (chk) chk.className = 'td-check' + (tasks[key] ? ' done' : '');
  }

  async function fetchAndRender() {
    if (!apiKey) return;
    try {
      const d = await apiGet('user?selections=bars,cooldowns');
      if (d.error) { console.warn('[torn-daily] API error:', d.error.error); return; }
      // API returns cooldowns as seconds remaining; convert to epoch once on fetch
      // so the render tick can do simple `epoch - now` arithmetic
      const fetchNow = Math.floor(Date.now() / 1000);
      if (d.cooldowns) {
        d.cooldowns.drug    = d.cooldowns.drug    > 0 ? fetchNow + d.cooldowns.drug    : 0;
        d.cooldowns.booster = d.cooldowns.booster > 0 ? fetchNow + d.cooldowns.booster : 0;
        d.cooldowns.medical = d.cooldowns.medical > 0 ? fetchNow + d.cooldowns.medical : 0;
      }
      userData = d;
      GM_setValue('userData', d);
      GM_setValue('lastFetch', Date.now());
      renderBars(d);
    } catch (e) {
      console.warn('[torn-daily] fetch failed:', e);
    }
  }

  // ── DRAG ──────────────────────────────────────────────────────
  function makeDraggable(panel, handle) {
    let ox, oy, startX, startY, dragging = false;
    handle.addEventListener('mousedown', e => {
      dragging = true;
      const r = panel.getBoundingClientRect();
      ox = e.clientX - r.left;
      oy = e.clientY - r.top;
      e.preventDefault();
    });
    document.addEventListener('mousemove', e => {
      if (!dragging) return;
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
      panel.style.left = (e.clientX - ox) + 'px';
      panel.style.top  = (e.clientY - oy) + 'px';
    });
    document.addEventListener('mouseup', () => { dragging = false; });
  }

  // ── INIT ──────────────────────────────────────────────────────
  async function init() {
    await sleep(800); // wait for torn to fully render

    const { panel, fab, closeBtn, apiInput, apiSave, bars, taskList, cooldowns } = buildPanel();

    // show / hide based on key
    const hasKey = !!apiKey;
    document.getElementById('td-api-prompt').style.display = hasKey ? 'none' : 'block';
    bars.style.display = hasKey ? 'flex' : 'none';
    taskList.style.display = hasKey ? 'block' : 'none';
    cooldowns.style.display = hasKey ? 'flex' : 'none';

    // minimise state
    let minimised = GM_getValue('minimised', false);
    panel.style.display = minimised ? 'none' : 'block';
    fab.style.display   = minimised ? 'flex'  : 'none';

    closeBtn.addEventListener('click', () => {
      minimised = true; GM_setValue('minimised', true);
      panel.style.display = 'none'; fab.style.display = 'flex';
    });
    fab.addEventListener('click', () => {
      minimised = false; GM_setValue('minimised', false);
      panel.style.display = 'block'; fab.style.display = 'none';
    });

    // API key save
    apiSave.addEventListener('click', () => {
      const k = apiInput.value.trim();
      if (!k) return;
      apiKey = k;
      GM_setValue('apiKey', k);
      document.getElementById('td-api-prompt').style.display = 'none';
      bars.style.display = 'flex';
      taskList.style.display = 'block';
      cooldowns.style.display = 'flex';
      fetchAndRender();
    });

    makeDraggable(panel, document.getElementById('td-header'));

    if (apiKey) {
      fetchAndRender();
      setInterval(fetchAndRender, 60000);

      // tick cooldown displays every second
      setInterval(() => {
        const d = userData;
        if (d) renderBars(d);
      }, 1000);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
