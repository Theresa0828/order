// 共用：建立畫面元素、登入、呼叫後端
(function () {
  'use strict';
  const CFG = window.APP_CONFIG || {};
  const MOCK = !CFG.API_URL;
  // 試用版會把兩個頁面並排，各自用不同的示範帳號登入，所以登入資料分開存
  // consumer.html?as=訂單編號 是團主在後台按「看他的畫面」，要用團主的登入
  const PREVIEW_AS = /admin|privacy|ship/.test(location.pathname) ? '' : (new URLSearchParams(location.search).get('as') || '');
  const PAGE = /ship/.test(location.pathname) ? 'ship' : /admin/.test(location.pathname) || PREVIEW_AS ? 'admin' : 'consumer';
  const DEMO_USER = MOCK && CFG.DEMO_USERS ? CFG.DEMO_USERS[PAGE] : '';
  // 防點擊劫持：正式頁面不能被別的網站用 iframe 包起來（試用版本來就是用 iframe 並排）
  if (!CFG.DEMO_USERS && window.top !== window.self) {
    document.documentElement.style.display = 'none';
    try { window.top.location = window.location.href; } catch (e) { /* 被擋就維持空白 */ }
  }
  const TOKEN_KEY = DEMO_USER ? 'gb_id_token_' + PAGE : 'gb_id_token';
  const SVG = 'http://www.w3.org/2000/svg';

  // 建立 DOM 元素。所有文字都用 textNode，避免消費者輸入的內容被當成 HTML 執行。
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'value') el.value = v;
        else if (k === 'checked' || k === 'selected' || k === 'disabled' || k === 'open') el[k] = !!v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    kids.flat(Infinity).forEach((c) => {
      if (c === null || c === undefined || c === false) return;
      el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    });
    return el;
  }

  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  // 瀏覽器儲存空間：被封鎖時（無痕、內嵌頁面）改存在記憶體，不會壞掉
  function store(kind) {
    const mem = {};
    const st = () => { try { return window[kind]; } catch (e) { return null; } };
    return {
      get: (k) => { try { const v = st().getItem(k); return v === null ? (mem[k] || null) : v; } catch (e) { return mem[k] || null; } },
      set: (k, v) => { mem[k] = v; try { st().setItem(k, v); } catch (e) { /* 只存在記憶體 */ } },
      del: (k) => { delete mem[k]; try { st().removeItem(k); } catch (e) { /* ignore */ } },
    };
  }
  const ss = store('sessionStorage');
  const ls = store('localStorage');

  /** 頁面內的確認視窗（取代瀏覽器的 confirm，手機上比較好按） */
  function ask(msg, yes, danger, only) {
    return new Promise((resolve) => {
      const done = (v) => { bg.remove(); resolve(v); };
      const bg = h('div', { class: 'sheet-bg ask', onclick: (e) => { if (e.target === bg) done(false); } },
        h('div', { class: 'sheet', role: 'alertdialog', 'aria-label': msg },
          h('p', { class: 'ask-msg' }, msg),
          h('div', { class: 'ask-btns' },
            only ? null : h('button', { class: 'btn big', onclick: () => done(false) }, '不要'),
            h('button', { class: 'btn big ' + (danger ? 'danger' : 'go'), onclick: () => done(true) }, yes || '確定'))));
      document.body.appendChild(bg);
      bg.querySelector('.ask-btns .btn:last-child').focus();
    });
  }

  /** 只是告訴使用者一件事（只有一顆「好」） */
  function tell(msg) { return ask(msg, '好', false, true); }

  /** 小水滴 logo */
  function drop(cls) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 30 40');
    s.setAttribute('aria-hidden', 'true');
    if (cls) s.setAttribute('class', cls);
    const g = document.createElementNS(SVG, 'linearGradient');
    const gid = 'dg' + Math.random().toString(36).slice(2, 7);
    g.setAttribute('id', gid); g.setAttribute('x1', '0'); g.setAttribute('y1', '0'); g.setAttribute('x2', '0'); g.setAttribute('y2', '1');
    [['0', '#7FD0F7'], ['1', '#1E86D6']].forEach(([o, c]) => {
      const st = document.createElementNS(SVG, 'stop'); st.setAttribute('offset', o); st.setAttribute('stop-color', c); g.appendChild(st);
    });
    const defs = document.createElementNS(SVG, 'defs'); defs.appendChild(g); s.appendChild(defs);
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', 'M15 1C15 1 2 18 2 26a13 13 0 0 0 26 0C28 18 15 1 15 1z');
    p.setAttribute('fill', 'url(#' + gid + ')');
    s.appendChild(p);
    return s;
  }

  /** 提示訊息；action = { label, fn } 會出現在右邊（例如「復原」） */
  function toast(msg, isError, action) {
    let wrap = document.querySelector('.toast-wrap');
    if (!wrap) { wrap = h('div', { class: 'toast-wrap', 'aria-live': 'polite' }); document.body.appendChild(wrap); }
    // 只留最新一則，不要疊起來蓋住畫面（錯誤訊息留著）
    wrap.querySelectorAll('.toast:not(.error)').forEach((x) => x.remove());
    const t = h('div', { class: 'toast' + (isError ? ' error' : ''), role: 'status' }, h('span', null, msg));
    if (action) t.appendChild(h('button', { onclick: () => { t.remove(); action.fn(); } }, action.label));
    wrap.appendChild(t);
    setTimeout(() => t.remove(), action ? 7000 : isError ? 6000 : 2500);
  }

  function money(n) {
    if (n === '' || n === null || n === undefined || isNaN(Number(n))) return '—';
    return '$' + Number(n).toLocaleString('zh-TW');
  }

  // ---------- App 內建瀏覽器（LINE / FB / IG）----------
  function handleInAppBrowser() {
    const ua = navigator.userAgent || '';
    if (/\bLine\//i.test(ua)) {
      const u = new URL(location.href);
      if (!u.searchParams.has('openExternalBrowser')) {
        u.searchParams.set('openExternalBrowser', '1');
        location.replace(u.toString());
        return true;
      }
    }
    if (/FBAN|FBAV|Instagram|\bLine\//i.test(ua)) {
      document.body.prepend(h('div', { class: 'banner' }, '請點右上角「⋯」→「在瀏覽器中開啟」，才能用 Google 登入'));
    }
    return false;
  }

  // ---------- 登入 ----------
  function decodeJwt(t) {
    try {
      const p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = decodeURIComponent(Array.from(atob(p)).map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
      return JSON.parse(json);
    } catch (e) { return null; }
  }

  function getToken() {
    const t = ss.get(TOKEN_KEY);
    if (!t) return null;
    if (MOCK) return t;
    const p = decodeJwt(t);
    if (!p || p.exp * 1000 < Date.now() + 60 * 1000) { ss.del(TOKEN_KEY); return null; }
    return t;
  }

  function signOut() {
    ss.del(TOKEN_KEY);
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
  }

  let gisLoading = null;
  function loadGis() {
    if (gisLoading) return gisLoading;
    gisLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error('無法載入 Google 登入，請檢查網路'));
      document.head.appendChild(s);
    });
    return gisLoading;
  }

  /** 在 container 畫出登入按鈕；登入成功後呼叫 onSignedIn() */
  function renderSignIn(container, onSignedIn, opts = {}) {
    clear(container);
    if (MOCK) {
      const input = h('input', { type: 'email', placeholder: '輸入 email 模擬登入', value: opts.mockDefault || '' });
      const go = (email) => {
        email = String(email || '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('請輸入 email', true); return; }
        ss.set(TOKEN_KEY, 'mock:' + email);
        onSignedIn();
      };
      container.appendChild(h('div', { class: 'mock-signin' },
        input,
        h('button', { class: 'btn go big', onclick: () => go(input.value) }, '用 Google 登入（模擬）'),
        (opts.mockSuggestions || []).map((s) => h('button', { class: 'btn sm', onclick: () => go(s.email) }, s.label))));
      return;
    }
    if (!CFG.GOOGLE_CLIENT_ID) {
      container.appendChild(h('p', null, '尚未設定 GOOGLE_CLIENT_ID（config.js）'));
      return;
    }
    const btn = h('div', { class: 'signin-btn' }, h('span', { class: 'spinner' }));
    container.appendChild(btn);
    loadGis().then(() => {
      google.accounts.id.initialize({
        client_id: CFG.GOOGLE_CLIENT_ID,
        callback: (resp) => { ss.set(TOKEN_KEY, resp.credential); onSignedIn(); },
        auto_select: true,
        cancel_on_tap_outside: false,
        use_fedcm_for_prompt: true,
      });
      clear(btn);
      google.accounts.id.renderButton(btn, { theme: 'filled_black', size: 'large', text: 'signin_with', shape: 'pill', locale: 'zh-TW', width: 260 });
      google.accounts.id.prompt();
    }).catch((e) => { clear(btn).appendChild(h('p', null, e.message)); });
  }

  // ---------- 呼叫後端 ----------
  // open = true：不用登入的查詢（電話＋末五碼）
  async function api(action, payload, open) {
    const token = open ? '' : getToken();
    if (!token && !open) { const e = new Error('請重新登入'); e.code = 'AUTH'; throw e; }
    const body = Object.assign({ action, token }, payload || {});
    let res;
    if (MOCK) {
      res = await window.MockAPI.handle(JSON.parse(JSON.stringify(body)));
    } else {
      let r;
      try {
        r = await fetch(CFG.API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(body),
          referrerPolicy: 'no-referrer',
          credentials: 'omit',
        });
      } catch (e) {
        throw new Error('連線失敗，請檢查網路後再試一次');
      }
      if (!r.ok) throw new Error('伺服器忙碌中（' + r.status + '），請稍後再試');
      try { res = await r.json(); } catch (e) {
        throw new Error('伺服器回應不正確，請稍後再試；一直這樣請私訊團主'); // 例：Google 用量超過時回傳的是網頁，不是資料
      }
    }
    if (!res.ok) {
      const e = new Error(res.message || '發生錯誤');
      e.code = res.error;
      if (res.error === 'AUTH') ss.del(TOKEN_KEY);
      throw e;
    }
    return res;
  }

  function resetDemo() {
    ls.del('gb_mock_v13');
    try { sessionStorage.clear(); } catch (e) { /* ignore */ }
    if (DEMO_USER) ss.set(TOKEN_KEY, 'mock:' + DEMO_USER);
    location.reload();
  }

  // 試用版：直接以示範帳號登入，不用打 email
  if (MOCK && DEMO_USER && !ss.get(TOKEN_KEY)) ss.set(TOKEN_KEY, 'mock:' + DEMO_USER);

  function mockBanner() {
    if (!MOCK || CFG.DEMO_HIDE_BANNER) return;
    document.body.prepend(h('div', { class: 'banner' },
      '預覽模式・假資料',
      h('button', { onclick: () => { GB.resetDemo(); } }, '重設')));
  }

  window.GB = { CFG, MOCK, DEMO_USER, PREVIEW_AS, h, clear, drop, toast, money, ask, tell, ls, ss, resetDemo, handleInAppBrowser, renderSignIn, getToken, signOut, api, mockBanner, decodeJwt };
})();
