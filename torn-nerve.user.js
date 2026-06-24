// ==UserScript==
// @name         Torn Nerve Optimizer
// @namespace    foid.mom
// @version      1.0
// @description  Nerve tracker and crime NNB analyser with session log
// @author       chuje [2886081]
// @match        https://www.torn.com/crimes.php*
// @updateURL    https://foid.mom/u/torn-nerve.user.js
// @downloadURL  https://foid.mom/u/torn-nerve.user.js
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @connect      api.torn.com
// ==/UserScript==

(function () {
  'use strict';

  const PRIMARY      = '#FAB72E';
  const ON_PRIMARY   = '#3D2600';
  const SURFACE      = '#1C1B1F';
  const SURF_CONT    = '#211F26';
  const SURF_CONT_HI = '#2B2930';
  const ON_SURF      = '#E6E1E5';
  const ON_SURF_VAR  = '#CAC4D0';
  const OUTLINE_VAR  = '#49454E';
  const MONO         = "ui-monospace, 'Cascadia Mono', 'Courier New', monospace";

  let apiKey = GM_getValue('apiKey', '');
  let sessionLog = []; // { crime, nerve, reward, nnb, ts }
  let nerveData = { current: 0, maximum: 25, fulltime: 0 };
  let crimesData = {};
  let tickInterval = null;

  // ── UTILS ─────────────────────────────────────────────────────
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

  function makeSvg(pathD) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', pathD);
    svg.appendChild(path);
    return svg;
  }

  function fmtTime(secs) {
    if (secs <= 0) return 'ready';
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return m > 0 ? m + 'm ' + s + 's' : s + 's';
  }

  function fmtMoney(n) {
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'k';
    return '$' + n;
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

  // NNB = average reward / nerve cost (higher is better)
  // We approximate from crime level data returned by /user?selections=crimes
  // Torn crime data includes skill levels per crime category
  const CRIME_NNB_TABLE = {
    // [nerve cost, base avg reward at mid-skill] rough approximations
    'Shoplift':          [1,  2500],
    'Pickpocket':        [2,  5000],
    'Hustle':            [3,  9000],
    'Theft':             [3, 14000],
    'Auto Theft':        [4, 22000],
    'Fraud':             [5, 35000],
    'Computer Crimes':   [5, 45000],
    'Arson':             [5, 65000],
    'Counterfeiting':    [6, 80000],
    'Graffiti':          [1,  3000],
    'Burglary':          [4, 30000],
    'Search for Cash':   [1,  4000],
  };

  function topCrimes() {
    return Object.entries(CRIME_NNB_TABLE)
      .map(([name, [nerve, reward]]) => ({ name, nerve, reward, nnb: Math.round(reward / nerve) }))
      .sort((a, b) => b.nnb - a.nnb)
      .slice(0, 3);
  }

  function sessionAvgNNB() {
    if (!sessionLog.length) return null;
    const sum = sessionLog.reduce((acc, e) => acc + e.nnb, 0);
    return Math.round(sum / sessionLog.length);
  }

  // ── STYLES ───────────────────────────────────────────────────
  GM_addStyle(`
    #tn-panel {
      position: fixed; top: 80px; right: 20px; width: 300px;
      background: ${SURF_CONT}; border-radius: 20px;
      font-family: system-ui, sans-serif; font-size: 14px;
      color: ${ON_SURF}; z-index: 999999;
      box-shadow: 0 4px 16px rgba(0,0,0,0.5); overflow: hidden;
    }
    #tn-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 16px 16px 12px; cursor: move;
    }
    #tn-header-left { display: flex; align-items: center; gap: 10px; }
    #tn-icon {
      width: 32px; height: 32px; border-radius: 8px; flex-shrink: 0;
      background: color-mix(in srgb, ${PRIMARY} 16%, ${SURF_CONT_HI});
      display: flex; align-items: center; justify-content: center;
    }
    #tn-icon svg { width: 18px; height: 18px; fill: ${PRIMARY}; }
    #tn-title { font-size: 14px; font-weight: 500; }
    #tn-brand { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.6; text-decoration: none; }
    #tn-brand:hover { opacity: 1; }
    #tn-close {
      background: none; border: none; color: ${ON_SURF_VAR}; opacity: 0.5;
      cursor: pointer; font-size: 20px; line-height: 1; padding: 0 4px;
    }
    #tn-close:hover { opacity: 1; }
    .tn-divider { border: none; border-top: 1px solid ${OUTLINE_VAR}; margin: 0; }

    #tn-nerve-section { padding: 16px; }
    #tn-nerve-big {
      font: 300 40px/1 ${MONO}; color: ${ON_SURF};
      margin-bottom: 6px;
    }
    #tn-nerve-max { font-size: 20px; opacity: 0.5; }
    #tn-nerve-label { font-size: 12px; color: ${ON_SURF_VAR}; margin-bottom: 12px; }
    .tn-progress-track {
      height: 4px; border-radius: 2px;
      background: color-mix(in srgb, ${PRIMARY} 16%, ${SURF_CONT_HI});
      overflow: hidden; margin-bottom: 8px;
    }
    .tn-progress-fill {
      height: 100%; width: 100%; background: ${PRIMARY};
      transform-origin: left center; transform: scaleX(0);
      transition: transform 0.5s ease;
    }
    #tn-fulltime {
      font-size: 12px; color: ${ON_SURF_VAR}; font-family: ${MONO};
    }
    #tn-fulltime.ready { color: ${PRIMARY}; }

    #tn-top3 { padding: 14px 16px; }
    #tn-top3-title { font-size: 11px; color: ${ON_SURF_VAR}; font-weight: 500; margin-bottom: 10px; }
    .tn-crime-row {
      display: flex; align-items: center; justify-content: space-between;
      padding: 7px 10px; border-radius: 8px; margin-bottom: 4px;
      background: ${SURF_CONT_HI};
    }
    .tn-crime-name { font-size: 13px; color: ${ON_SURF}; }
    .tn-crime-meta { display: flex; gap: 8px; align-items: center; }
    .tn-nerve-badge {
      font-size: 10px; padding: 2px 6px; border-radius: 100px;
      background: color-mix(in srgb, ${PRIMARY} 12%, ${SURF_CONT_HI});
      color: ${PRIMARY}; font-family: ${MONO};
    }
    .tn-nnb { font-size: 12px; color: ${ON_SURF_VAR}; font-family: ${MONO}; }

    #tn-log { padding: 12px 16px; }
    #tn-log-title { font-size: 11px; color: ${ON_SURF_VAR}; font-weight: 500; margin-bottom: 8px; display: flex; justify-content: space-between; }
    #tn-avg { font-family: ${MONO}; color: ${PRIMARY}; }
    #tn-log-list { max-height: 120px; overflow-y: auto; display: flex; flex-direction: column; gap: 3px; }
    #tn-log-list::-webkit-scrollbar { width: 3px; }
    #tn-log-list::-webkit-scrollbar-thumb { background: ${OUTLINE_VAR}; border-radius: 2px; }
    .tn-log-row {
      display: flex; justify-content: space-between; align-items: center;
      padding: 4px 8px; border-radius: 6px;
    }
    .tn-log-row:nth-child(odd) { background: ${SURF_CONT_HI}; }
    .tn-log-crime { font-size: 12px; color: ${ON_SURF}; }
    .tn-log-nnb { font-size: 11px; font-family: ${MONO}; color: ${PRIMARY}; }
    .tn-log-empty { font-size: 12px; color: ${ON_SURF_VAR}; opacity: 0.5; padding: 8px; text-align: center; }

    #tn-api-prompt { padding: 16px; }
    #tn-api-label { font-size: 12px; color: ${ON_SURF_VAR}; margin-bottom: 8px; }
    #tn-api-input {
      width: 100%; box-sizing: border-box;
      background: ${SURF_CONT_HI}; border: 1px solid ${OUTLINE_VAR};
      border-radius: 8px; color: ${ON_SURF}; font-family: ${MONO};
      font-size: 12px; padding: 8px 10px; outline: none;
    }
    #tn-api-input:focus { border-color: ${PRIMARY}; }
    #tn-api-save {
      margin-top: 8px; width: 100%; background: ${PRIMARY}; color: ${ON_PRIMARY};
      border: none; border-radius: 100px; padding: 10px; font-family: system-ui;
      font-size: 13px; font-weight: 500; cursor: pointer;
    }
    #tn-fab {
      position: fixed; top: 80px; right: 20px; width: 56px; height: 56px;
      border-radius: 16px; background: ${PRIMARY}; border: none;
      cursor: pointer; z-index: 999999; display: none;
      align-items: center; justify-content: center;
      box-shadow: 0 3px 8px rgba(0,0,0,0.5);
    }
    #tn-fab svg { width: 24px; height: 24px; fill: ${ON_PRIMARY}; }
  `);

  // ── BUILD ─────────────────────────────────────────────────────
  function buildPanel() {
    const panel = el('div', { id: 'tn-panel' });

    const hdr = el('div', { id: 'tn-header' });
    const hLeft = el('div', { id: 'tn-header-left' });
    const icon = el('div', { id: 'tn-icon' });
    icon.appendChild(makeSvg('M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z'));
    const titleWrap = el('div', {});
    titleWrap.appendChild(el('div', { id: 'tn-title', text: 'Nerve Optimizer' }));
    titleWrap.appendChild(el('a', { id: 'tn-brand', href: 'https://torn.foid.mom', text: 'chuje | foid.mom' }));
    hLeft.appendChild(icon);
    hLeft.appendChild(titleWrap);
    hdr.appendChild(hLeft);
    hdr.appendChild(el('button', { id: 'tn-close', text: '×', title: 'minimise' }));
    panel.appendChild(hdr);
    panel.appendChild(el('hr', { cls: 'tn-divider' }));

    // API key prompt
    const apiPrompt = el('div', { id: 'tn-api-prompt' });
    apiPrompt.appendChild(el('div', { id: 'tn-api-label', text: 'Enter your Torn API key' }));
    const apiInput = el('input', { id: 'tn-api-input', placeholder: 'public or full access key' });
    apiInput.type = 'text';
    apiPrompt.appendChild(apiInput);
    const apiSave = el('button', { id: 'tn-api-save', text: 'Save key' });
    apiPrompt.appendChild(apiSave);
    panel.appendChild(apiPrompt);

    // nerve display
    const nerveSection = el('div', { id: 'tn-nerve-section' });
    // build nerve section via safe DOM methods (no API data in innerHTML)
    const bigWrap = el('div', { id: 'tn-nerve-big' });
    const numNode = el('span', { id: 'tn-nerve-num', text: '0' });
    const maxNode = el('span', { id: 'tn-nerve-max', text: ' / 25' });
    bigWrap.appendChild(numNode);
    bigWrap.appendChild(maxNode);
    nerveSection.appendChild(bigWrap);
    nerveSection.appendChild(el('div', { id: 'tn-nerve-label', text: 'current nerve' }));
    const track = el('div', { cls: 'tn-progress-track' });
    track.appendChild(el('div', { cls: 'tn-progress-fill', id: 'tn-nerve-bar' }));
    nerveSection.appendChild(track);
    nerveSection.appendChild(el('div', { id: 'tn-fulltime', text: 'loading...' }));
    panel.appendChild(nerveSection);
    panel.appendChild(el('hr', { cls: 'tn-divider' }));

    // top 3 NNB crimes
    const top3 = el('div', { id: 'tn-top3' });
    top3.appendChild(el('div', { id: 'tn-top3-title', text: 'Best crimes by NNB right now' }));
    const top = topCrimes();
    for (const c of top) {
      const row = el('div', { cls: 'tn-crime-row' });
      row.appendChild(el('span', { cls: 'tn-crime-name', text: c.name }));
      const meta = el('div', { cls: 'tn-crime-meta' });
      meta.appendChild(el('span', { cls: 'tn-nerve-badge', text: c.nerve + ' nerve' }));
      meta.appendChild(el('span', { cls: 'tn-nnb', text: fmtMoney(c.nnb) + '/n' }));
      row.appendChild(meta);
      top3.appendChild(row);
    }
    panel.appendChild(top3);
    panel.appendChild(el('hr', { cls: 'tn-divider' }));

    // session log
    const logSection = el('div', { id: 'tn-log' });
    const logTitle = el('div', { id: 'tn-log-title' });
    logTitle.appendChild(el('span', { text: 'Session log' }));
    logTitle.appendChild(el('span', { id: 'tn-avg', text: '' }));
    logSection.appendChild(logTitle);
    logSection.appendChild(el('div', { id: 'tn-log-list' }));
    panel.appendChild(logSection);

    document.body.appendChild(panel);

    const fab = el('button', { id: 'tn-fab', title: 'Nerve Optimizer' });
    fab.appendChild(makeSvg('M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z'));
    document.body.appendChild(fab);

    return { panel, fab, apiInput, apiSave, apiPrompt, nerveSection };
  }

  // ── RENDER ────────────────────────────────────────────────────
  function renderNerve() {
    const { current, maximum, fulltime } = nerveData;
    const now = Math.floor(Date.now() / 1000);
    const bigEl = document.getElementById('tn-nerve-big');
    const barEl = document.getElementById('tn-nerve-bar');
    const ftEl  = document.getElementById('tn-fulltime');
    if (!bigEl) return;
    const numEl = document.getElementById('tn-nerve-num');
    const maxEl = document.getElementById('tn-nerve-max');
    if (numEl) numEl.textContent = String(current);
    if (maxEl) maxEl.textContent = ' / ' + maximum;
    if (barEl) barEl.style.transform = 'scaleX(' + Math.min(1, current / maximum) + ')';
    if (ftEl) {
      const rem = fulltime - now;
      if (rem <= 0 || current >= maximum) {
        ftEl.textContent = 'full';
        ftEl.classList.add('ready');
      } else {
        ftEl.textContent = 'full in ' + fmtTime(rem);
        ftEl.classList.remove('ready');
      }
    }
  }

  function renderLog() {
    const listEl = document.getElementById('tn-log-list');
    const avgEl  = document.getElementById('tn-avg');
    if (!listEl) return;
    listEl.textContent = '';
    if (!sessionLog.length) {
      listEl.appendChild(el('div', { cls: 'tn-log-empty', text: 'commit a crime to start tracking' }));
    } else {
      for (const entry of [...sessionLog].reverse().slice(0, 15)) {
        const row = el('div', { cls: 'tn-log-row' });
        row.appendChild(el('span', { cls: 'tn-log-crime', text: entry.crime }));
        row.appendChild(el('span', { cls: 'tn-log-nnb', text: fmtMoney(entry.nnb) + '/n' }));
        listEl.appendChild(row);
      }
    }
    const avg = sessionAvgNNB();
    if (avgEl) avgEl.textContent = avg ? 'avg ' + fmtMoney(avg) + '/n' : '';
  }

  // ── DATA FETCH ────────────────────────────────────────────────
  async function fetchData() {
    if (!apiKey) return;
    try {
      const d = await apiGet('user?selections=bars,crimes');
      if (d.error) return;
      if (d.bars?.nerve) {
        nerveData = {
          current:  d.bars.nerve.current  ?? 0,
          maximum:  d.bars.nerve.maximum  ?? 25,
          fulltime: d.bars.nerve.fulltime ?? 0,
        };
        renderNerve();
      }
    } catch (e) {
      console.warn('[torn-nerve] fetch failed:', e);
    }
  }

  // Watch for successful crime commits by observing DOM changes on the crimes page
  function watchCrimes() {
    const observer = new MutationObserver(() => {
      const successEl = document.querySelector('[class*="result"] [class*="success"], .crime-result-success');
      if (!successEl) return;
      const nameEl   = document.querySelector('[class*="selectedCrime"] span, .crime-name');
      const rewardEl = document.querySelector('[class*="reward"], .crime-reward');
      if (!nameEl || !rewardEl) return;
      const crime  = nameEl.textContent.trim();
      const reward = parseInt(rewardEl.textContent.replace(/\D/g, '') || '0');
      const nerve  = (CRIME_NNB_TABLE[crime] || [1])[0];
      const nnb    = nerve > 0 ? Math.round(reward / nerve) : 0;
      sessionLog.push({ crime, nerve, reward, nnb, ts: Date.now() });
      renderLog();
    });
    observer.observe(document.body, { childList: true, subtree: true });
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
      panel.style.right = 'auto'; panel.style.bottom = 'auto';
      panel.style.left = (e.clientX - ox) + 'px';
      panel.style.top  = (e.clientY - oy) + 'px';
    });
    document.addEventListener('mouseup', () => { dragging = false; });
  }

  // ── INIT ──────────────────────────────────────────────────────
  async function init() {
    await sleep(600);
    const { panel, fab, apiInput, apiSave, apiPrompt, nerveSection } = buildPanel();

    const hasKey = !!apiKey;
    apiPrompt.style.display   = hasKey ? 'none'  : 'block';
    nerveSection.style.display = hasKey ? 'block' : 'none';
    document.getElementById('tn-top3').style.display = hasKey ? 'block' : 'none';
    document.getElementById('tn-log').style.display  = hasKey ? 'block' : 'none';

    let minimised = GM_getValue('tn_min', false);
    panel.style.display = minimised ? 'none' : 'block';
    fab.style.display   = minimised ? 'flex'  : 'none';

    document.getElementById('tn-close').addEventListener('click', () => {
      minimised = true; GM_setValue('tn_min', true);
      panel.style.display = 'none'; fab.style.display = 'flex';
    });
    fab.addEventListener('click', () => {
      minimised = false; GM_setValue('tn_min', false);
      panel.style.display = 'block'; fab.style.display = 'none';
    });

    apiSave.addEventListener('click', () => {
      const k = apiInput.value.trim();
      if (!k) return;
      apiKey = k; GM_setValue('apiKey', k);
      apiPrompt.style.display = 'none';
      nerveSection.style.display = 'block';
      document.getElementById('tn-top3').style.display = 'block';
      document.getElementById('tn-log').style.display  = 'block';
      fetchData(); renderLog();
    });

    makeDraggable(panel, document.getElementById('tn-header'));

    if (apiKey) {
      fetchData();
      setInterval(fetchData, 30000);
      setInterval(renderNerve, 1000);
      renderLog();
      watchCrimes();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
