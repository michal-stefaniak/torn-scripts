// ==UserScript==
// @name         Torn Market Sniper
// @namespace    foid.mom
// @version      1.0
// @description  Price alerts for Torn item market. Free for 3 items, unlimited with license.
// @author       chuje [2886081]
// @match        https://www.torn.com/*
// @updateURL    https://foid.mom/u/torn-sniper.user.js
// @downloadURL  https://foid.mom/u/torn-sniper.user.js
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addStyle
// @grant        GM_xmlhttpRequest
// @grant        GM_notification
// @connect      api.torn.com
// @connect      foid.mom
// ==/UserScript==

(function () {
  'use strict';

  const FREE_LIMIT   = 3;
  const CHECK_INTERVAL = 2 * 60 * 1000; // 2 minutes

  // free tier accent
  const PRIMARY_FREE = '#FFB59D';
  const ON_FREE      = '#5A1B00';
  // paid tier accent (switches when licensed)
  const PRIMARY_PAID = '#FFB2B8';
  const ON_PAID      = '#680017';

  const SURF_CONT    = '#211F26';
  const SURF_CONT_HI = '#2B2930';
  const ON_SURF      = '#E6E1E5';
  const ON_SURF_VAR  = '#CAC4D0';
  const OUTLINE_VAR  = '#49454E';
  const MONO         = "ui-monospace, 'Cascadia Mono', 'Courier New', monospace";

  let apiKey    = GM_getValue('apiKey', '');
  let licenseKey = GM_getValue('licenseKey', '');
  let licensed   = GM_getValue('licensed', false);
  let watchList  = GM_getValue('watchList', []); // [{ id, name, target, current }]
  let checkTimer = null;

  function primary()   { return licensed ? PRIMARY_PAID : PRIMARY_FREE; }
  function onPrimary() { return licensed ? ON_PAID      : ON_FREE; }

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
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', pathD);
    svg.appendChild(p);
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

  // ── LICENSE CHECK ─────────────────────────────────────────────
  function validateLicense(key) {
    return new Promise(resolve => {
      if (!key || !/^SNPR-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(key)) {
        return resolve(false);
      }
      GM_xmlhttpRequest({
        method: 'GET',
        url: 'https://foid.mom/u/sniper-license?key=' + encodeURIComponent(key),
        onload: r => {
          try {
            const d = JSON.parse(r.responseText);
            resolve(d.valid === true);
          } catch { resolve(false); }
        },
        onerror: () => resolve(false),
      });
    });
  }

  // ── PRICE CHECK ───────────────────────────────────────────────
  async function checkPrices() {
    if (!apiKey || !watchList.length) return;
    for (const item of watchList) {
      try {
        const d = await apiGet('market/' + item.id + '/itemmarket?');
        const listings = d?.itemmarket ?? [];
        const lowest = listings.length ? listings[0].cost : 0;
        item.current = lowest;
        if (lowest > 0 && lowest <= item.target) {
          fireAlert(item, lowest);
        }
      } catch { /* skip this item */ }
    }
    GM_setValue('watchList', watchList);
    renderList();
    const lastEl = document.getElementById('snp-last');
    if (lastEl) lastEl.textContent = 'checked ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function fireAlert(item, price) {
    // in-page banner
    const banner = el('div', { id: 'snp-alert-' + item.id, cls: 'snp-alert' });
    const msg = el('a', {
      cls: 'snp-alert-text',
      href: 'https://www.torn.com/imarket.php#/p=shop&step=shop&type=&searchname=' + encodeURIComponent(item.name),
      text: item.name + ' is now ' + fmtMoney(price) + '. Buy now.',
    });
    const dismiss = el('button', { cls: 'snp-alert-dismiss', text: '×' });
    dismiss.addEventListener('click', () => banner.remove());
    banner.appendChild(msg);
    banner.appendChild(dismiss);
    document.body.appendChild(banner);
    setTimeout(() => banner.remove(), 30000);

    // browser notification
    GM_notification({
      title: 'Market Sniper',
      text: item.name + ' dropped to ' + fmtMoney(price),
      onclick: () => window.open('https://www.torn.com/imarket.php#/p=shop&step=shop&type=&searchname=' + encodeURIComponent(item.name)),
    });
  }

  // ── STYLES ───────────────────────────────────────────────────
  GM_addStyle(`
    #snp-panel {
      position: fixed; bottom: 20px; right: 20px; width: 300px;
      background: ${SURF_CONT}; border-radius: 20px;
      font-family: system-ui, sans-serif; font-size: 14px;
      color: ${ON_SURF}; z-index: 999999;
      box-shadow: 0 4px 16px rgba(0,0,0,0.5); overflow: hidden;
    }
    #snp-header {
      display: flex; align-items: center; justify-content: space-between;
      padding: 16px 16px 12px; cursor: move;
    }
    #snp-header-left { display: flex; align-items: center; gap: 10px; }
    #snp-icon {
      width: 32px; height: 32px; border-radius: 8px; flex-shrink: 0;
      background: color-mix(in srgb, var(--snp-primary) 16%, ${SURF_CONT_HI});
      display: flex; align-items: center; justify-content: center;
    }
    #snp-icon svg { width: 18px; height: 18px; fill: var(--snp-primary); }
    #snp-title { font-size: 14px; font-weight: 500; }
    #snp-brand { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.6; text-decoration: none; }
    #snp-brand:hover { opacity: 1; }
    #snp-tier-chip {
      font-size: 10px; padding: 2px 8px; border-radius: 100px; font-weight: 600;
      background: var(--snp-primary); color: var(--snp-on-primary);
    }
    #snp-close {
      background: none; border: none; color: ${ON_SURF_VAR}; opacity: 0.5;
      cursor: pointer; font-size: 20px; line-height: 1; padding: 0 4px;
    }
    #snp-close:hover { opacity: 1; }
    .snp-divider { border: none; border-top: 1px solid ${OUTLINE_VAR}; margin: 0; }

    #snp-api-prompt, #snp-license-prompt { padding: 16px; }
    .snp-input-label { font-size: 12px; color: ${ON_SURF_VAR}; margin-bottom: 8px; }
    .snp-input {
      width: 100%; box-sizing: border-box;
      background: ${SURF_CONT_HI}; border: 1px solid ${OUTLINE_VAR};
      border-radius: 8px; color: ${ON_SURF}; font-family: ${MONO};
      font-size: 12px; padding: 8px 10px; outline: none;
    }
    .snp-input:focus { border-color: var(--snp-primary); }
    .snp-btn-primary {
      margin-top: 8px; width: 100%; background: var(--snp-primary); color: var(--snp-on-primary);
      border: none; border-radius: 100px; padding: 10px; font-family: system-ui;
      font-size: 13px; font-weight: 500; cursor: pointer;
    }
    .snp-btn-tonal {
      margin-top: 6px; width: 100%;
      background: color-mix(in srgb, var(--snp-primary) 12%, ${SURF_CONT_HI});
      color: var(--snp-primary); border: none; border-radius: 100px; padding: 8px;
      font-family: system-ui; font-size: 12px; cursor: pointer;
    }

    #snp-list { padding: 8px 0 4px; max-height: 200px; overflow-y: auto; }
    #snp-list::-webkit-scrollbar { width: 3px; }
    #snp-list::-webkit-scrollbar-thumb { background: ${OUTLINE_VAR}; border-radius: 2px; }
    .snp-item {
      display: flex; align-items: center; justify-content: space-between;
      padding: 8px 16px; transition: background 0.1s;
    }
    .snp-item:hover { background: color-mix(in srgb, ${ON_SURF} 3%, ${SURF_CONT}); }
    .snp-item-left { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .snp-item-name { font-size: 13px; color: ${ON_SURF}; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .snp-item-prices { display: flex; gap: 6px; align-items: center; }
    .snp-target { font-size: 11px; font-family: ${MONO}; color: ${ON_SURF_VAR}; }
    .snp-current { font-size: 11px; font-family: ${MONO}; }
    .snp-current.hit { color: var(--snp-primary); }
    .snp-current.miss { color: ${ON_SURF_VAR}; opacity: 0.6; }
    .snp-del {
      background: none; border: none; color: ${ON_SURF_VAR}; opacity: 0.35;
      cursor: pointer; font-size: 16px; padding: 2px 4px; flex-shrink: 0;
    }
    .snp-del:hover { opacity: 1; }

    #snp-add { padding: 10px 16px; }
    #snp-add-row { display: flex; gap: 6px; }
    #snp-add-id, #snp-add-name, #snp-add-target {
      background: ${SURF_CONT_HI}; border: 1px solid ${OUTLINE_VAR};
      border-radius: 8px; color: ${ON_SURF}; font-family: system-ui;
      font-size: 12px; padding: 6px 8px; outline: none;
    }
    #snp-add-id    { width: 60px; font-family: ${MONO}; }
    #snp-add-name  { flex: 1; }
    #snp-add-target { width: 80px; font-family: ${MONO}; }
    #snp-add-id:focus, #snp-add-name:focus, #snp-add-target:focus { border-color: var(--snp-primary); }
    #snp-add-btn {
      background: color-mix(in srgb, var(--snp-primary) 12%, ${SURF_CONT_HI});
      color: var(--snp-primary); border: none; border-radius: 8px;
      padding: 6px 10px; cursor: pointer; font-size: 16px; flex-shrink: 0;
    }
    #snp-add-limit { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.6; margin-top: 5px; }

    #snp-footer { padding: 10px 16px; display: flex; justify-content: space-between; }
    #snp-last { font-size: 11px; color: ${ON_SURF_VAR}; opacity: 0.5; }
    #snp-license-link {
      font-size: 11px; color: var(--snp-primary); opacity: 0.7;
      text-decoration: none; cursor: pointer; background: none; border: none;
      font-family: system-ui;
    }
    #snp-license-link:hover { opacity: 1; }

    .snp-alert {
      position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
      background: ${SURF_CONT}; border: 1px solid ${OUTLINE_VAR};
      border-radius: 12px; padding: 12px 16px; z-index: 9999999;
      display: flex; align-items: center; gap: 12px;
      box-shadow: 0 6px 20px rgba(0,0,0,0.6); max-width: 400px;
    }
    .snp-alert-text { color: var(--snp-primary); text-decoration: none; font-size: 13px; flex: 1; }
    .snp-alert-dismiss {
      background: none; border: none; color: ${ON_SURF_VAR}; cursor: pointer;
      font-size: 18px; opacity: 0.6; flex-shrink: 0;
    }
    .snp-alert-dismiss:hover { opacity: 1; }

    #snp-fab {
      position: fixed; bottom: 20px; right: 20px; width: 56px; height: 56px;
      border-radius: 16px; background: var(--snp-primary); border: none;
      cursor: pointer; z-index: 999999; display: none;
      align-items: center; justify-content: center;
      box-shadow: 0 3px 8px rgba(0,0,0,0.5);
    }
    #snp-fab svg { width: 24px; height: 24px; fill: var(--snp-on-primary); }
  `);

  function applyTheme() {
    const p = primary();
    const op = onPrimary();
    document.documentElement.style.setProperty('--snp-primary',    p);
    document.documentElement.style.setProperty('--snp-on-primary', op);
    const chip = document.getElementById('snp-tier-chip');
    if (chip) chip.textContent = licensed ? 'PRO' : 'FREE';
  }

  // ── BUILD ─────────────────────────────────────────────────────
  function buildPanel() {
    const panel = el('div', { id: 'snp-panel' });

    const hdr = el('div', { id: 'snp-header' });
    const hLeft = el('div', { id: 'snp-header-left' });
    const icon = el('div', { id: 'snp-icon' });
    icon.appendChild(makeSvg('M12 22q-.825 0-1.413-.588T10 20h4q0 .825-.588 1.413T12 22zm-4-3v-2h8v2H8zm6.75-7.5q1.125.9 1.688 2.1T17 16H7q0-1.35.563-2.5t1.687-2.1L10 10V6q0-.825.588-1.413T12 4q.825 0 1.413.588T14 6v4l.75 1.5z'));
    const titleWrap = el('div', {});
    titleWrap.appendChild(el('div', { id: 'snp-title', text: 'Market Sniper' }));
    titleWrap.appendChild(el('a', { id: 'snp-brand', href: 'https://torn.foid.mom', text: 'chuje | foid.mom' }));
    hLeft.appendChild(icon);
    hLeft.appendChild(titleWrap);
    hdr.appendChild(hLeft);
    const hRight = el('div', { cls: 'snp-header-right', id: 'snp-tier-chip' });
    hdr.appendChild(hRight);
    hdr.appendChild(el('button', { id: 'snp-close', text: '×', title: 'minimise' }));
    panel.appendChild(hdr);
    panel.appendChild(el('hr', { cls: 'snp-divider' }));

    // API key prompt
    const apiPrompt = el('div', { id: 'snp-api-prompt' });
    apiPrompt.appendChild(el('div', { cls: 'snp-input-label', text: 'Enter your Torn API key' }));
    const apiInput = el('input', { id: 'snp-api-input', cls: 'snp-input', placeholder: 'public or full access key' });
    apiInput.type = 'text';
    apiPrompt.appendChild(apiInput);
    const apiSave = el('button', { cls: 'snp-btn-primary', text: 'Save key' });
    apiSave.id = 'snp-api-save';
    apiPrompt.appendChild(apiSave);
    panel.appendChild(apiPrompt);

    // watch list
    panel.appendChild(el('div', { id: 'snp-list' }));
    panel.appendChild(el('hr', { cls: 'snp-divider' }));

    // add item row
    const addSection = el('div', { id: 'snp-add' });
    const addRow = el('div', { id: 'snp-add-row' });
    const idInput     = el('input', { id: 'snp-add-id',     placeholder: 'ID' });
    const nameInput   = el('input', { id: 'snp-add-name',   placeholder: 'Item name' });
    const targetInput = el('input', { id: 'snp-add-target', placeholder: 'Target $' });
    const addBtn      = el('button', { id: 'snp-add-btn', text: '+' });
    idInput.type = nameInput.type = targetInput.type = 'text';
    addRow.appendChild(idInput);
    addRow.appendChild(nameInput);
    addRow.appendChild(targetInput);
    addRow.appendChild(addBtn);
    addSection.appendChild(addRow);
    const limitEl = el('div', { id: 'snp-add-limit' });
    // Show item ID hint below the add row always
    const hintEl = el('div', { cls: 'snp-add-limit', text: 'Item ID: open torn.com/item.php?step=shop&type=&searchname=ITEMNAME to find it in the URL, or check wiki.torn.com' });
    hintEl.style.marginTop = '4px';
    addSection.appendChild(limitEl);
    addSection.appendChild(hintEl);
    panel.appendChild(addSection);
    panel.appendChild(el('hr', { cls: 'snp-divider' }));

    // license prompt (hidden by default)
    const licPrompt = el('div', { id: 'snp-license-prompt' });
    licPrompt.appendChild(el('div', { cls: 'snp-input-label', text: 'License key (send 500k to chuje [2886081] on Torn for unlimited items)' }));
    const licInput = el('input', { id: 'snp-lic-input', cls: 'snp-input', placeholder: 'SNPR-XXXX-XXXX-XXXX' });
    licInput.type = 'text';
    licPrompt.appendChild(licInput);
    const licBtn = el('button', { cls: 'snp-btn-primary', text: 'Activate' });
    licBtn.id = 'snp-lic-btn';
    licPrompt.appendChild(licBtn);
    licPrompt.style.display = 'none';
    panel.appendChild(licPrompt);

    const footer = el('div', { id: 'snp-footer' });
    footer.appendChild(el('span', { id: 'snp-last', text: 'not checked yet' }));
    const licLink = el('button', { id: 'snp-license-link', text: licensed ? 'PRO active' : 'upgrade to PRO' });
    footer.appendChild(licLink);
    panel.appendChild(footer);

    document.body.appendChild(panel);

    const fab = el('button', { id: 'snp-fab', title: 'Market Sniper' });
    fab.appendChild(makeSvg('M12 22q-.825 0-1.413-.588T10 20h4q0 .825-.588 1.413T12 22zm-4-3v-2h8v2H8zm6.75-7.5q1.125.9 1.688 2.1T17 16H7q0-1.35.563-2.5t1.687-2.1L10 10V6q0-.825.588-1.413T12 4q.825 0 1.413.588T14 6v4l.75 1.5z'));
    document.body.appendChild(fab);

    return { panel, fab, apiInput, apiSave, apiPrompt, licInput, licBtn, licPrompt, licLink, addBtn, idInput, nameInput, targetInput };
  }

  // ── RENDER LIST ───────────────────────────────────────────────
  function renderList() {
    const listEl = document.getElementById('snp-list');
    const limitEl = document.getElementById('snp-add-limit');
    if (!listEl) return;

    listEl.textContent = '';
    if (!watchList.length) {
      listEl.appendChild(el('div', { cls: 'snp-item', text: 'No items being watched' }));
    } else {
      for (let i = 0; i < watchList.length; i++) {
        const item = watchList[i];
        const row = el('div', { cls: 'snp-item' });
        const left = el('div', { cls: 'snp-item-left' });
        left.appendChild(el('span', { cls: 'snp-item-name', text: item.name }));
        const prices = el('div', { cls: 'snp-item-prices' });
        prices.appendChild(el('span', { cls: 'snp-target', text: 'target: ' + fmtMoney(item.target) }));
        const cur = el('span', { cls: 'snp-current' });
        if (item.current) {
          const hit = item.current <= item.target;
          cur.textContent = 'now: ' + fmtMoney(item.current);
          cur.classList.add(hit ? 'hit' : 'miss');
        } else {
          cur.textContent = 'pending';
          cur.classList.add('miss');
        }
        prices.appendChild(cur);
        left.appendChild(prices);
        row.appendChild(left);
        const delBtn = el('button', { cls: 'snp-del', text: '×', title: 'remove' });
        const idx = i;
        delBtn.addEventListener('click', () => {
          watchList.splice(idx, 1);
          GM_setValue('watchList', watchList);
          renderList();
        });
        row.appendChild(delBtn);
        listEl.appendChild(row);
      }
    }

    if (limitEl) {
      if (licensed) {
        limitEl.textContent = watchList.length + ' items watched, unlimited';
      } else {
        limitEl.textContent = watchList.length + ' / ' + FREE_LIMIT + ' free slots used';
      }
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
      panel.style.bottom = 'auto'; panel.style.right = 'auto';
      panel.style.left = (e.clientX - ox) + 'px';
      panel.style.top  = (e.clientY - oy) + 'px';
    });
    document.addEventListener('mouseup', () => { dragging = false; });
  }

  // ── INIT ──────────────────────────────────────────────────────
  async function init() {
    await sleep(500);
    const { panel, fab, apiInput, apiSave, apiPrompt, licInput, licBtn, licPrompt, licLink, addBtn, idInput, nameInput, targetInput } = buildPanel();

    applyTheme();

    const hasKey = !!apiKey;
    apiPrompt.style.display = hasKey ? 'none' : 'block';

    let minimised = GM_getValue('snp_min', false);
    panel.style.display = minimised ? 'none' : 'block';
    fab.style.display   = minimised ? 'flex'  : 'none';

    document.getElementById('snp-close').addEventListener('click', () => {
      minimised = true; GM_setValue('snp_min', true);
      panel.style.display = 'none'; fab.style.display = 'flex';
    });
    fab.addEventListener('click', () => {
      minimised = false; GM_setValue('snp_min', false);
      panel.style.display = 'block'; fab.style.display = 'none';
    });

    apiSave.addEventListener('click', () => {
      const k = apiInput.value.trim();
      if (!k) return;
      apiKey = k; GM_setValue('apiKey', k);
      apiPrompt.style.display = 'none';
      startChecking();
    });

    addBtn.addEventListener('click', () => {
      const id     = parseInt(idInput.value.trim());
      const name   = nameInput.value.trim();
      const target = parseInt(targetInput.value.trim().replace(/[^0-9]/g, ''));
      if (!id || !name || !target) return;
      if (!licensed && watchList.length >= FREE_LIMIT) {
        const limitEl = document.getElementById('snp-add-limit');
        if (limitEl) limitEl.textContent = 'Free limit reached. Upgrade to PRO for unlimited items.';
        return;
      }
      watchList.push({ id, name, target, current: 0 });
      GM_setValue('watchList', watchList);
      idInput.value = nameInput.value = targetInput.value = '';
      renderList();
    });

    licLink.addEventListener('click', () => {
      const visible = licPrompt.style.display !== 'none';
      licPrompt.style.display = visible ? 'none' : 'block';
    });

    licBtn.addEventListener('click', async () => {
      const k = licInput.value.trim().toUpperCase();
      licBtn.textContent = 'Checking...';
      licBtn.disabled = true;
      const valid = await validateLicense(k);
      if (valid) {
        licensed = true; licenseKey = k;
        GM_setValue('licensed', true);
        GM_setValue('licenseKey', k);
        licPrompt.style.display = 'none';
        const ll = document.getElementById('snp-license-link');
        if (ll) ll.textContent = 'PRO active';
        applyTheme();
        renderList();
      } else {
        licBtn.textContent = 'Invalid key. Try again.';
        licBtn.disabled = false;
      }
    });

    makeDraggable(panel, document.getElementById('snp-header'));
    renderList();

    if (apiKey) startChecking();
  }

  function startChecking() {
    checkPrices();
    if (checkTimer) clearInterval(checkTimer);
    checkTimer = setInterval(checkPrices, CHECK_INTERVAL);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
