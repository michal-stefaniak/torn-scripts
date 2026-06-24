// ==UserScript==
// @name         Torn Travel Profit Calculator
// @namespace    foid.mom
// @version      1.0
// @description  In-page overlay showing real-time profit per energy for each travel destination
// @author       chuje [2886081]
// @match        https://www.torn.com/travelagency.php*
// @match        https://www.torn.com/loader.php?sid=travel*
// @updateURL    https://foid.mom/u/torn-travel.user.js
// @downloadURL  https://foid.mom/u/torn-travel.user.js
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @connect      api.torn.com
// ==/UserScript==

(function () {
  'use strict';

  const PRIMARY      = '#CFBCFF';
  const ON_PRIMARY   = '#260066';
  const SURF_CONT    = '#211F26';
  const SURF_CONT_HI = '#2B2930';
  const ON_SURF      = '#E6E1E5';
  const ON_SURF_VAR  = '#CAC4D0';
  const OUTLINE_VAR  = '#49454E';
  const MONO         = "ui-monospace, 'Cascadia Mono', 'Courier New', monospace";

  let apiKey = GM_getValue('apiKey', '');
  const CACHE_TTL = 10 * 60 * 1000; // 10 minutes

  // ── TRAVEL DATA ───────────────────────────────────────────────
  // Energy costs per destination (round trip from Torn City)
  // Item IDs are the top profit items per country (from community guides on torn.foid.mom)
  // Item IDs verified against Torn API v2 and community sources on 2026-06-20.
  // Drugs: Cannabis=196, Ecstasy=197, Ketamine=198, LSD=199, Opium=200, PCP=201,
  //        Shrooms=203, Speed=204, Vicodin=205, Xanax=206
  // Country/item mapping sourced from torntravel.com + Torn wiki.
  const DESTINATIONS = [
    {
      name: 'Mexico', energy: 50,
      items: [
        { id: 258, name: 'Jaguar Plushie' },
        { id: 260, name: 'Dahlia' },
      ],
    },
    {
      name: 'Cayman Islands', energy: 50,
      items: [
        { id: 618, name: 'Stingray Plushie' },
        { id: 617, name: 'Banana Orchid' },
      ],
    },
    {
      name: 'Canada', energy: 50,
      items: [
        { id: 196, name: 'Cannabis' },
        { id: 197, name: 'Ecstasy' },
        { id: 261, name: 'Wolverine Plushie' },
        { id: 263, name: 'Crocus' },
      ],
    },
    {
      name: 'Hawaii', energy: 60,
      items: [
        { id: 421, name: 'Large Suitcase' },
        { id: 420, name: 'Medium Suitcase' },
        { id: 264, name: 'Orchid' },
      ],
    },
    {
      name: 'UK', energy: 70,
      items: [
        { id: 206, name: 'Xanax' },
        { id: 197, name: 'Ecstasy' },
        { id: 203, name: 'Shrooms' },
        { id: 198, name: 'Ketamine' },
        { id: 201, name: 'PCP' },
        { id: 266, name: 'Nessie Plushie' },
        { id: 268, name: 'Red Fox Plushie' },
        { id: 267, name: 'Heather' },
      ],
    },
    {
      name: 'Argentina', energy: 80,
      items: [
        { id: 199, name: 'LSD' },
        { id: 203, name: 'Shrooms' },
        { id: 196, name: 'Cannabis' },
        { id: 198, name: 'Ketamine' },
        { id: 205, name: 'Vicodin' },
        { id: 204, name: 'Speed' },
        { id: 269, name: 'Monkey Plushie' },
        { id: 271, name: 'Ceibo Flower' },
      ],
    },
    {
      name: 'Switzerland', energy: 90,
      items: [
        { id: 196, name: 'Cannabis' },
        { id: 203, name: 'Shrooms' },
        { id: 198, name: 'Ketamine' },
        { id: 199, name: 'LSD' },
        { id: 201, name: 'PCP' },
        { id: 204, name: 'Speed' },
        { id: 273, name: 'Chamois Plushie' },
        { id: 272, name: 'Edelweiss' },
      ],
    },
    {
      name: 'Japan', energy: 100,
      items: [
        { id: 206, name: 'Xanax' },
        { id: 200, name: 'Opium' },
        { id: 197, name: 'Ecstasy' },
        { id: 198, name: 'Ketamine' },
        { id: 205, name: 'Vicodin' },
        { id: 204, name: 'Speed' },
        { id: 203, name: 'Shrooms' },
        { id: 276, name: 'Peony' },
        { id: 277, name: 'Cherry Blossom' },
      ],
    },
    {
      name: 'China', energy: 100,
      items: [
        { id: 200, name: 'Opium' },
        { id: 197, name: 'Ecstasy' },
        { id: 199, name: 'LSD' },
        { id: 204, name: 'Speed' },
        { id: 201, name: 'PCP' },
        { id: 274, name: 'Panda Plushie' },
        { id: 385, name: 'Tribulus Omanense' },
      ],
    },
    {
      name: 'UAE', energy: 110,
      items: [
        { id: 384, name: 'Camel Plushie' },
      ],
    },
    {
      name: 'South Africa', energy: 110,
      items: [
        { id: 200, name: 'Opium' },
        { id: 199, name: 'LSD' },
        { id: 203, name: 'Shrooms' },
        { id: 198, name: 'Ketamine' },
        { id: 206, name: 'Xanax' },
        { id: 201, name: 'PCP' },
        { id: 281, name: 'Lion Plushie' },
        { id: 282, name: 'African Violet' },
      ],
    },
  ];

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

  function fmtMoney(n) {
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e3) return '$' + Math.round(n / 1e3) + 'k';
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

  // ── PRICE CACHE ───────────────────────────────────────────────
  let priceCache = {};  // { itemId: { price, ts } }

  async function getLowestPrice(itemId) {
    const cached = priceCache[itemId];
    if (cached && Date.now() - cached.ts < CACHE_TTL) return cached.price;

    try {
      const d = await apiGet('market/' + itemId + '/itemmarket?');
      const listings = d?.itemmarket ?? [];
      const price = listings.length ? listings[0].cost : 0;
      priceCache[itemId] = { price, ts: Date.now() };
      GM_setValue('priceCache', JSON.stringify(priceCache));
      return price;
    } catch {
      return 0;
    }
  }

  // ── STYLES ───────────────────────────────────────────────────
  GM_addStyle(`
    #tt-panel {
      position: fixed; top: 20px; right: 20px; width: 340px;
      background: ${SURF_CONT}; border-radius: 20px;
      font-family: system-ui, sans-serif; font-size: 14px;
      color: ${ON_SURF}; z-index: 999999;
      box-shadow: 0 4px 16px rgba(0,0,0,0.5); overflow: hidden;
    }
    #tt-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 16px 16px 12px; cursor: move;
    }
    #tt-header-left { display: flex; align-items: center; gap: 10px; }
    #tt-icon {
      width: 32px; height: 32px; border-radius: 8px; flex-shrink: 0;
      background: color-mix(in srgb, ${PRIMARY} 16%, ${SURF_CONT_HI});
      display: flex; align-items: center; justify-content: center;
    }
    #tt-icon svg { width: 18px; height: 18px; fill: ${PRIMARY}; }
    #tt-title { font-size: 14px; font-weight: 500; }
    #tt-brand { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.6; text-decoration: none; }
    #tt-brand:hover { opacity: 1; }
    #tt-close {
      background: none; border: none; color: ${ON_SURF_VAR}; opacity: 0.5;
      cursor: pointer; font-size: 20px; line-height: 1; padding: 0 4px;
    }
    #tt-close:hover { opacity: 1; }
    .tt-divider { border: none; border-top: 1px solid ${OUTLINE_VAR}; margin: 0; }

    #tt-api-prompt { padding: 16px; }
    #tt-api-label { font-size: 12px; color: ${ON_SURF_VAR}; margin-bottom: 8px; }
    #tt-api-input {
      width: 100%; box-sizing: border-box;
      background: ${SURF_CONT_HI}; border: 1px solid ${OUTLINE_VAR};
      border-radius: 8px; color: ${ON_SURF}; font-family: ${MONO};
      font-size: 12px; padding: 8px 10px; outline: none;
    }
    #tt-api-input:focus { border-color: ${PRIMARY}; }
    #tt-api-save {
      margin-top: 8px; width: 100%; background: ${PRIMARY}; color: ${ON_PRIMARY};
      border: none; border-radius: 100px; padding: 10px; font-family: system-ui;
      font-size: 13px; font-weight: 500; cursor: pointer;
    }

    #tt-loading { padding: 20px 16px; text-align: center; font-size: 13px; color: ${ON_SURF_VAR}; }

    #tt-dest-list { max-height: 480px; overflow-y: auto; }
    #tt-dest-list::-webkit-scrollbar { width: 3px; }
    #tt-dest-list::-webkit-scrollbar-thumb { background: ${OUTLINE_VAR}; border-radius: 2px; }

    .tt-dest {
      padding: 12px 16px; border-bottom: 1px solid ${OUTLINE_VAR};
      transition: background 0.1s;
    }
    .tt-dest:last-child { border-bottom: none; }
    .tt-dest:hover { background: color-mix(in srgb, ${ON_SURF} 3%, ${SURF_CONT}); }
    .tt-dest.best { background: color-mix(in srgb, ${PRIMARY} 7%, ${SURF_CONT}); }
    .tt-dest-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
    .tt-dest-name { font-size: 14px; font-weight: 500; display: flex; align-items: center; gap: 6px; }
    .tt-dest-flag { font-size: 16px; }
    .tt-ppe {
      font-size: 13px; font-family: ${MONO};
      color: ${PRIMARY}; font-weight: 500;
    }
    .tt-dest-items { display: flex; flex-direction: column; gap: 3px; }
    .tt-item-row { display: flex; justify-content: space-between; align-items: center; }
    .tt-item-name { font-size: 12px; color: ${ON_SURF_VAR}; }
    .tt-item-profit {
      font-size: 11px; font-family: ${MONO}; color: ${ON_SURF_VAR};
    }
    .tt-item-profit.good { color: ${PRIMARY}; }
    .tt-energy-badge {
      font-size: 10px; padding: 2px 6px; border-radius: 100px;
      background: color-mix(in srgb, ${PRIMARY} 10%, ${SURF_CONT_HI});
      color: ${PRIMARY}; font-family: ${MONO};
    }
    .tt-best-badge {
      font-size: 10px; padding: 2px 8px; border-radius: 100px;
      background: ${PRIMARY}; color: ${ON_PRIMARY}; font-weight: 600;
    }

    #tt-footer { padding: 10px 16px; }
    #tt-footer-text { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.5; }

    #tt-fab {
      position: fixed; top: 20px; right: 20px; width: 56px; height: 56px;
      border-radius: 16px; background: ${PRIMARY}; border: none;
      cursor: pointer; z-index: 999999; display: none;
      align-items: center; justify-content: center;
      box-shadow: 0 3px 8px rgba(0,0,0,0.5);
    }
    #tt-fab svg { width: 24px; height: 24px; fill: ${ON_PRIMARY}; }
  `);

  // ── BUILD ─────────────────────────────────────────────────────
  function buildPanel() {
    const panel = el('div', { id: 'tt-panel' });

    const hdr = el('div', { id: 'tt-header' });
    const hLeft = el('div', { id: 'tt-header-left' });
    const icon = el('div', { id: 'tt-icon' });
    icon.appendChild(makeSvg('M21 3L3 10.53v.98l6.84 2.65L12.48 21h.98L21 3z'));
    const titleWrap = el('div', {});
    titleWrap.appendChild(el('div', { id: 'tt-title', text: 'Travel Profit' }));
    titleWrap.appendChild(el('a', { id: 'tt-brand', href: 'https://torn.foid.mom/travel/', text: 'chuje | foid.mom' }));
    hLeft.appendChild(icon);
    hLeft.appendChild(titleWrap);
    hdr.appendChild(hLeft);
    hdr.appendChild(el('button', { id: 'tt-close', text: '×', title: 'minimise' }));
    panel.appendChild(hdr);
    panel.appendChild(el('hr', { cls: 'tt-divider' }));

    const apiPrompt = el('div', { id: 'tt-api-prompt' });
    apiPrompt.appendChild(el('div', { id: 'tt-api-label', text: 'Enter your Torn API key' }));
    const apiInput = el('input', { id: 'tt-api-input', placeholder: 'public or full access key' });
    apiInput.type = 'text';
    apiPrompt.appendChild(apiInput);
    const apiSave = el('button', { id: 'tt-api-save', text: 'Save key' });
    apiPrompt.appendChild(apiSave);
    panel.appendChild(apiPrompt);

    panel.appendChild(el('div', { id: 'tt-loading', text: 'Fetching market prices...' }));
    panel.appendChild(el('div', { id: 'tt-dest-list' }));
    panel.appendChild(el('hr', { cls: 'tt-divider' }));
    const footer = el('div', { id: 'tt-footer' });
    footer.appendChild(el('div', { id: 'tt-footer-text', text: 'prices cached 10 min' }));
    panel.appendChild(footer);

    document.body.appendChild(panel);

    const fab = el('button', { id: 'tt-fab', title: 'Travel Profit' });
    fab.appendChild(makeSvg('M21 3L3 10.53v.98l6.84 2.65L12.48 21h.98L21 3z'));
    document.body.appendChild(fab);

    return { panel, fab, apiInput, apiSave, apiPrompt };
  }

  // ── RENDER ────────────────────────────────────────────────────
  async function fetchAndRender() {
    const listEl    = document.getElementById('tt-dest-list');
    const loadingEl = document.getElementById('tt-loading');
    if (!listEl || !apiKey) return;

    if (loadingEl) loadingEl.style.display = 'block';
    listEl.textContent = '';

    // fetch all item prices in parallel
    const allItemIds = [...new Set(DESTINATIONS.flatMap(d => d.items.map(i => i.id)))];
    await Promise.all(allItemIds.map(id => getLowestPrice(id)));

    // calculate PPE (profit per energy) per destination
    const results = DESTINATIONS.map(dest => {
      const itemProfits = dest.items.map(item => {
        const price = priceCache[item.id]?.price ?? 0;
        return { name: item.name, profit: price };
      });
      const totalProfit = itemProfits.reduce((a, b) => a + b.profit, 0);
      const ppe = dest.energy > 0 ? Math.round(totalProfit / dest.energy) : 0;
      return { ...dest, itemProfits, totalProfit, ppe };
    }).sort((a, b) => b.ppe - a.ppe);

    if (loadingEl) loadingEl.style.display = 'none';

    results.forEach((dest, i) => {
      const row = el('div', { cls: 'tt-dest' + (i === 0 ? ' best' : '') });

      const top = el('div', { cls: 'tt-dest-top' });
      const nameWrap = el('div', { cls: 'tt-dest-name' });
      nameWrap.appendChild(el('span', { text: dest.name }));
      nameWrap.appendChild(el('span', { cls: 'tt-energy-badge', text: dest.energy + 'E' }));
      if (i === 0) nameWrap.appendChild(el('span', { cls: 'tt-best-badge', text: 'best' }));
      top.appendChild(nameWrap);
      top.appendChild(el('span', { cls: 'tt-ppe', text: fmtMoney(dest.ppe) + '/E' }));
      row.appendChild(top);

      const items = el('div', { cls: 'tt-dest-items' });
      dest.itemProfits.forEach(item => {
        const iRow = el('div', { cls: 'tt-item-row' });
        iRow.appendChild(el('span', { cls: 'tt-item-name', text: item.name }));
        const profEl = el('span', { cls: 'tt-item-profit' + (item.profit > 50000 ? ' good' : ''), text: fmtMoney(item.profit) });
        iRow.appendChild(profEl);
        items.appendChild(iRow);
      });
      row.appendChild(items);
      listEl.appendChild(row);
    });

    const ftEl = document.getElementById('tt-footer-text');
    if (ftEl) ftEl.textContent = 'updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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
    await sleep(700);

    // restore price cache from storage
    try {
      const stored = GM_getValue('priceCache', '{}');
      priceCache = JSON.parse(stored);
    } catch { priceCache = {}; }

    const { panel, fab, apiInput, apiSave, apiPrompt } = buildPanel();

    const hasKey = !!apiKey;
    apiPrompt.style.display = hasKey ? 'none' : 'block';
    document.getElementById('tt-loading').style.display = hasKey ? 'block' : 'none';

    let minimised = GM_getValue('tt_min', false);
    panel.style.display = minimised ? 'none' : 'block';
    fab.style.display   = minimised ? 'flex'  : 'none';

    document.getElementById('tt-close').addEventListener('click', () => {
      minimised = true; GM_setValue('tt_min', true);
      panel.style.display = 'none'; fab.style.display = 'flex';
    });
    fab.addEventListener('click', () => {
      minimised = false; GM_setValue('tt_min', false);
      panel.style.display = 'block'; fab.style.display = 'none';
    });

    apiSave.addEventListener('click', () => {
      const k = apiInput.value.trim();
      if (!k) return;
      apiKey = k; GM_setValue('apiKey', k);
      apiPrompt.style.display = 'none';
      document.getElementById('tt-loading').style.display = 'block';
      fetchAndRender();
    });

    makeDraggable(panel, document.getElementById('tt-header'));

    if (apiKey) fetchAndRender();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
