// ==UserScript==
// @name         Torn Stat Build Tracker
// @namespace    foid.mom
// @version      1.0
// @description  Tracks gym stat gains over time, shows best gym for today, days to next merit
// @author       chuje [2886081]
// @match        https://www.torn.com/gym.php*
// @match        https://www.torn.com/profiles.php*
// @updateURL    https://foid.mom/u/torn-stats.user.js
// @downloadURL  https://foid.mom/u/torn-stats.user.js
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @connect      api.torn.com
// ==/UserScript==

(function () {
  'use strict';

  const PRIMARY      = '#9ECAFF';
  const ON_PRIMARY   = '#003258';
  const SURF_CONT    = '#211F26';
  const SURF_CONT_HI = '#2B2930';
  const ON_SURF      = '#E6E1E5';
  const ON_SURF_VAR  = '#CAC4D0';
  const OUTLINE_VAR  = '#49454E';
  const MONO         = "ui-monospace, 'Cascadia Mono', 'Courier New', monospace";

  let apiKey = GM_getValue('apiKey', '');

  // stat history: array of { ts, str, def, spd, dex }
  let history = GM_getValue('statHistory', []);

  // Merit thresholds (total battle stats) — key breakpoints
  const MERIT_THRESHOLDS = [
    100, 500, 1000, 5000, 10000, 25000, 50000, 100000,
    250000, 500000, 1000000, 2500000, 5000000, 10000000,
    25000000, 50000000, 100000000,
  ];

  function nextMerit(total) {
    return MERIT_THRESHOLDS.find(t => t > total) ?? null;
  }

  function daysToMerit(total, dailyGain) {
    const next = nextMerit(total);
    if (!next || dailyGain <= 0) return null;
    return Math.ceil((next - total) / dailyGain);
  }

  function avgDailyGain(stat) {
    if (history.length < 2) return 0;
    const recent = history.slice(-7);
    const oldest = recent[0];
    const newest = recent[recent.length - 1];
    const days = Math.max(1, (newest.ts - oldest.ts) / 86400000);
    return Math.round(((newest[stat] ?? 0) - (oldest[stat] ?? 0)) / days);
  }

  function fmtNum(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return Math.round(n / 1e3) + 'k';
    return String(n);
  }

  function fmtGain(n) {
    return (n >= 0 ? '+' : '') + fmtNum(n);
  }

  // ── UTILS ─────────────────────────────────────────────────────
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    if (props.id)    node.id = props.id;
    if (props.cls)   node.className = props.cls;
    if (props.text)  node.textContent = props.text;
    if (props.title) node.title = props.title;
    if (props.href)  { node.href = props.href; node.target = '_blank'; }
    for (const c of children) if (c) node.appendChild(c);
    return node;
  }

  function makeSvg(pathD) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', pathD);
    svg.appendChild(path);
    return svg;
  }

  function apiGet(path) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url: 'https://api.torn.com/v2/' + path + '&key=' + apiKey,
        onload: r => { try { resolve(JSON.parse(r.responseText)); } catch(e) { reject(e); } },
        onerror: reject,
      });
    });
  }

  // ── STYLES ───────────────────────────────────────────────────
  GM_addStyle(`
    #ts-panel {
      position: fixed; top: 20px; right: 20px; width: 310px;
      background: ${SURF_CONT}; border-radius: 20px;
      font-family: system-ui, sans-serif; font-size: 14px;
      color: ${ON_SURF}; z-index: 999999;
      box-shadow: 0 4px 16px rgba(0,0,0,0.5); overflow: hidden;
    }
    #ts-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 16px 16px 12px; cursor: move;
    }
    #ts-header-left { display: flex; align-items: center; gap: 10px; }
    #ts-icon {
      width: 32px; height: 32px; border-radius: 8px; flex-shrink: 0;
      background: color-mix(in srgb, ${PRIMARY} 16%, ${SURF_CONT_HI});
      display: flex; align-items: center; justify-content: center;
    }
    #ts-icon svg { width: 18px; height: 18px; fill: ${PRIMARY}; }
    #ts-title { font-size: 14px; font-weight: 500; }
    #ts-brand { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.6; text-decoration: none; }
    #ts-brand:hover { opacity: 1; }
    #ts-close {
      background: none; border: none; color: ${ON_SURF_VAR}; opacity: 0.5;
      cursor: pointer; font-size: 20px; line-height: 1; padding: 0 4px;
    }
    #ts-close:hover { opacity: 1; }
    .ts-divider { border: none; border-top: 1px solid ${OUTLINE_VAR}; margin: 0; }

    #ts-api-prompt { padding: 16px; }
    #ts-api-label { font-size: 12px; color: ${ON_SURF_VAR}; margin-bottom: 8px; }
    #ts-api-input {
      width: 100%; box-sizing: border-box;
      background: ${SURF_CONT_HI}; border: 1px solid ${OUTLINE_VAR};
      border-radius: 8px; color: ${ON_SURF}; font-family: ${MONO};
      font-size: 12px; padding: 8px 10px; outline: none;
    }
    #ts-api-input:focus { border-color: ${PRIMARY}; }
    #ts-api-save {
      margin-top: 8px; width: 100%; background: ${PRIMARY}; color: ${ON_PRIMARY};
      border: none; border-radius: 100px; padding: 10px; font-family: system-ui;
      font-size: 13px; font-weight: 500; cursor: pointer;
    }

    #ts-stats { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
    .ts-stat-row {
      display: flex; align-items: center; justify-content: space-between;
      padding: 8px 10px; border-radius: 10px; background: ${SURF_CONT_HI};
    }
    .ts-stat-left { display: flex; flex-direction: column; gap: 2px; }
    .ts-stat-name { font-size: 12px; color: ${ON_SURF_VAR}; font-weight: 500; }
    .ts-stat-val { font-size: 18px; font-family: ${MONO}; color: ${ON_SURF}; }
    .ts-stat-right { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
    .ts-stat-gain { font-size: 12px; font-family: ${MONO}; color: ${PRIMARY}; }
    .ts-stat-merit { font-size: 10px; color: ${ON_SURF_VAR}; opacity: 0.65; }

    #ts-total-row {
      display: flex; justify-content: space-between; align-items: center;
      padding: 8px 0 4px;
    }
    #ts-total-label { font-size: 12px; color: ${ON_SURF_VAR}; }
    #ts-total-val { font-size: 14px; font-family: ${MONO}; color: ${ON_SURF}; font-weight: 500; }

    #ts-merit-section { padding: 12px 16px; }
    #ts-merit-label { font-size: 11px; color: ${ON_SURF_VAR}; font-weight: 500; margin-bottom: 6px; }
    #ts-merit-next { font-size: 13px; color: ${ON_SURF}; margin-bottom: 8px; font-family: ${MONO}; }
    .ts-progress-track {
      height: 4px; border-radius: 2px;
      background: color-mix(in srgb, ${PRIMARY} 16%, ${SURF_CONT_HI});
      overflow: hidden; margin-bottom: 4px;
    }
    .ts-progress-fill {
      height: 100%; width: 100%; background: ${PRIMARY};
      transform-origin: left center; transform: scaleX(0);
      transition: transform 0.6s ease;
    }
    #ts-merit-days { font-size: 11px; color: ${ON_SURF_VAR}; }

    #ts-footer { padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; }
    #ts-footer-text { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.5; }
    #ts-sessions { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.5; font-family: ${MONO}; }

    #ts-fab {
      position: fixed; top: 20px; right: 20px; width: 56px; height: 56px;
      border-radius: 16px; background: ${PRIMARY}; border: none;
      cursor: pointer; z-index: 999999; display: none;
      align-items: center; justify-content: center;
      box-shadow: 0 3px 8px rgba(0,0,0,0.5);
    }
    #ts-fab svg { width: 24px; height: 24px; fill: ${ON_PRIMARY}; }
  `);

  // ── BUILD ─────────────────────────────────────────────────────
  function buildPanel() {
    const panel = el('div', { id: 'ts-panel' });

    const hdr = el('div', { id: 'ts-header' });
    const hLeft = el('div', { id: 'ts-header-left' });
    const icon = el('div', { id: 'ts-icon' });
    icon.appendChild(makeSvg('M13 2.05v2.02c3.95.49 7 3.85 7 7.93 0 3.21-1.81 6-4.72 7.28L13 17v5h5l-1.22-1.22C19.91 19.07 22 15.76 22 12c0-5.18-3.95-9.45-9-9.95zM11 2.05C5.95 2.55 2 6.82 2 12c0 3.76 2.09 7.07 5.22 8.78L6 22h5V2.05z'));
    const titleWrap = el('div', {});
    titleWrap.appendChild(el('div', { id: 'ts-title', text: 'Stat Tracker' }));
    titleWrap.appendChild(el('a', { id: 'ts-brand', href: 'https://torn.foid.mom/training/', text: 'chuje | foid.mom' }));
    hLeft.appendChild(icon);
    hLeft.appendChild(titleWrap);
    hdr.appendChild(hLeft);
    hdr.appendChild(el('button', { id: 'ts-close', text: '×', title: 'minimise' }));
    panel.appendChild(hdr);
    panel.appendChild(el('hr', { cls: 'ts-divider' }));

    const apiPrompt = el('div', { id: 'ts-api-prompt' });
    apiPrompt.appendChild(el('div', { id: 'ts-api-label', text: 'Enter your Torn API key' }));
    const apiInput = el('input', { id: 'ts-api-input', placeholder: 'full access key needed for battle stats' });
    apiInput.type = 'text';
    apiPrompt.appendChild(apiInput);
    const apiSave = el('button', { id: 'ts-api-save', text: 'Save key' });
    apiPrompt.appendChild(apiSave);
    panel.appendChild(apiPrompt);

    // stat rows
    const statsSection = el('div', { id: 'ts-stats' });
    for (const [key, label] of [['str','Strength'],['def','Defence'],['spd','Speed'],['dex','Dexterity']]) {
      const row = el('div', { cls: 'ts-stat-row', id: 'ts-row-' + key });
      const left = el('div', { cls: 'ts-stat-left' });
      left.appendChild(el('span', { cls: 'ts-stat-name', text: label }));
      left.appendChild(el('span', { cls: 'ts-stat-val', id: 'ts-val-' + key, text: '...' }));
      const right = el('div', { cls: 'ts-stat-right' });
      right.appendChild(el('span', { cls: 'ts-stat-gain', id: 'ts-gain-' + key, text: '' }));
      right.appendChild(el('span', { cls: 'ts-stat-merit', id: 'ts-merit-' + key, text: '' }));
      row.appendChild(left);
      row.appendChild(right);
      statsSection.appendChild(row);
    }
    const totalRow = el('div', { id: 'ts-total-row' });
    totalRow.appendChild(el('span', { id: 'ts-total-label', text: 'Total battle stats' }));
    totalRow.appendChild(el('span', { id: 'ts-total-val', text: '...' }));
    statsSection.appendChild(totalRow);
    panel.appendChild(statsSection);
    panel.appendChild(el('hr', { cls: 'ts-divider' }));

    // merit progress section
    const meritSection = el('div', { id: 'ts-merit-section' });
    meritSection.appendChild(el('div', { id: 'ts-merit-label', text: 'Next total stats merit' }));
    meritSection.appendChild(el('div', { id: 'ts-merit-next', text: '...' }));
    const track = el('div', { cls: 'ts-progress-track' });
    track.appendChild(el('div', { cls: 'ts-progress-fill', id: 'ts-merit-bar' }));
    meritSection.appendChild(track);
    meritSection.appendChild(el('div', { id: 'ts-merit-days', text: '' }));
    panel.appendChild(meritSection);
    panel.appendChild(el('hr', { cls: 'ts-divider' }));

    const footer = el('div', { id: 'ts-footer' });
    footer.appendChild(el('span', { id: 'ts-footer-text', text: 'no data yet' }));
    footer.appendChild(el('span', { id: 'ts-sessions', text: '' }));
    panel.appendChild(footer);

    document.body.appendChild(panel);

    const fab = el('button', { id: 'ts-fab', title: 'Stat Tracker' });
    fab.appendChild(makeSvg('M13 2.05v2.02c3.95.49 7 3.85 7 7.93 0 3.21-1.81 6-4.72 7.28L13 17v5h5l-1.22-1.22C19.91 19.07 22 15.76 22 12c0-5.18-3.95-9.45-9-9.95zM11 2.05C5.95 2.55 2 6.82 2 12c0 3.76 2.09 7.07 5.22 8.78L6 22h5V2.05z'));
    document.body.appendChild(fab);

    return { panel, fab, apiInput, apiSave, apiPrompt, statsSection };
  }

  // ── RENDER ────────────────────────────────────────────────────
  function renderStats(current) {
    const prev = history.length >= 2 ? history[history.length - 2] : null;
    const total = (current.str ?? 0) + (current.def ?? 0) + (current.spd ?? 0) + (current.dex ?? 0);

    for (const key of ['str','def','spd','dex']) {
      const val  = current[key] ?? 0;
      const gain = avgDailyGain(key);
      const valEl   = document.getElementById('ts-val-' + key);
      const gainEl  = document.getElementById('ts-gain-' + key);
      const meritEl = document.getElementById('ts-merit-' + key);
      if (valEl)   valEl.textContent  = fmtNum(val);
      if (gainEl)  gainEl.textContent = gain ? fmtGain(gain) + '/day' : '';
      if (meritEl) meritEl.textContent = '';
    }

    const totalEl = document.getElementById('ts-total-val');
    if (totalEl) totalEl.textContent = fmtNum(total);

    // merit progress
    const next = nextMerit(total);
    const prev2 = MERIT_THRESHOLDS.filter(t => t <= total).pop() ?? 0;
    const nextEl = document.getElementById('ts-merit-next');
    const barEl  = document.getElementById('ts-merit-bar');
    const daysEl = document.getElementById('ts-merit-days');
    if (next) {
      const range = next - prev2;
      const done  = total - prev2;
      const frac  = range > 0 ? Math.min(1, done / range) : 0;
      if (nextEl) nextEl.textContent = fmtNum(total) + ' / ' + fmtNum(next);
      if (barEl)  barEl.style.transform = 'scaleX(' + frac + ')';
      const dailyTotal = ['str','def','spd','dex'].reduce((s, k) => s + avgDailyGain(k), 0);
      const days = daysToMerit(total, dailyTotal);
      if (daysEl) daysEl.textContent = days ? days + ' days at current pace' : 'tracking gain data...';
    } else {
      if (nextEl) nextEl.textContent = 'all milestones reached';
      if (barEl)  barEl.style.transform = 'scaleX(1)';
    }

    const footerEl   = document.getElementById('ts-footer-text');
    const sessionsEl = document.getElementById('ts-sessions');
    if (footerEl)   footerEl.textContent   = 'updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (sessionsEl) sessionsEl.textContent = history.length + ' sessions';
  }

  // ── DATA ──────────────────────────────────────────────────────
  async function fetchAndRecord() {
    if (!apiKey) return;
    try {
      const d = await apiGet('user?selections=battlestats');
      if (d.error || !d.battlestats) return;
      const bs = d.battlestats;
      const entry = {
        ts:  Date.now(),
        str: bs.strength    ?? 0,
        def: bs.defense     ?? 0,
        spd: bs.speed       ?? 0,
        dex: bs.dexterity   ?? 0,
      };
      // deduplicate: only append if any stat changed
      const last = history[history.length - 1];
      if (!last || last.str !== entry.str || last.def !== entry.def || last.spd !== entry.spd || last.dex !== entry.dex) {
        history.push(entry);
        if (history.length > 90) history = history.slice(-90); // keep 90 data points max
        GM_setValue('statHistory', history);
      }
      renderStats(entry);
    } catch (e) {
      console.warn('[torn-stats] fetch failed:', e);
    }
  }

  // ── DRAG ──────────────────────────────────────────────────────
  function makeDraggable(panel, handle) {
    let ox, oy, dragging = false;
    handle.addEventListener('mousedown', e => {
      dragging = true;
      const r = panel.getBoundingClientRect();
      ox = e.clientX - r.left; oy = e.clientY - r.top;
      e.preventDefault();
    });
    document.addEventListener('mousemove', e => {
      if (!dragging) return;
      panel.style.right = 'auto'; panel.style.top = 'auto';
      panel.style.left = (e.clientX - ox) + 'px';
      panel.style.top  = (e.clientY - oy) + 'px';
    });
    document.addEventListener('mouseup', () => { dragging = false; });
  }

  // ── INIT ──────────────────────────────────────────────────────
  async function init() {
    await sleep(600);
    const { panel, fab, apiInput, apiSave, apiPrompt, statsSection } = buildPanel();

    const hasKey = !!apiKey;
    apiPrompt.style.display    = hasKey ? 'none'  : 'block';
    statsSection.style.display = hasKey ? 'flex'  : 'none';
    document.getElementById('ts-merit-section').style.display = hasKey ? 'block' : 'none';

    let minimised = GM_getValue('ts_min', false);
    panel.style.display = minimised ? 'none' : 'block';
    fab.style.display   = minimised ? 'flex'  : 'none';

    document.getElementById('ts-close').addEventListener('click', () => {
      minimised = true; GM_setValue('ts_min', true);
      panel.style.display = 'none'; fab.style.display = 'flex';
    });
    fab.addEventListener('click', () => {
      minimised = false; GM_setValue('ts_min', false);
      panel.style.display = 'block'; fab.style.display = 'none';
    });

    apiSave.addEventListener('click', () => {
      const k = apiInput.value.trim();
      if (!k) return;
      apiKey = k; GM_setValue('apiKey', k);
      apiPrompt.style.display = 'none';
      statsSection.style.display = 'flex';
      document.getElementById('ts-merit-section').style.display = 'block';
      fetchAndRecord();
    });

    makeDraggable(panel, document.getElementById('ts-header'));

    if (apiKey) {
      // render last known data immediately then fetch fresh
      if (history.length) renderStats(history[history.length - 1]);
      fetchAndRecord();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
