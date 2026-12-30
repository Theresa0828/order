// 共用：建立畫面元素、登入、呼叫後端
(function () {
  'use strict';
  const CFG = window.APP_CONFIG || {};
  const MOCK = !CFG.API_URL;
  // 試用版會把兩個頁面並排，各自用不同的示範帳號登入，所以登入資料分開存
  // consumer.html?as=訂單編號 是團主在後台按「看他的畫面」，要用團主的登入
  const PREVIEW_AS = /admin|privacy|ship/.test(location.pathname) ? '' : (new URLSearchParams(location.search).get('as') || '');
  // 試用版：每個並排的畫面（iframe name）是一個人，換頁也還是同一個人（團主從後台點進出貨幫手頁，還是團主）
  const PAGE = MOCK && CFG.DEMO_USERS && window.name in CFG.DEMO_USERS ? window.name // 帳號留空＝不自動登入（看登入頁用）
    : /ship/.test(location.pathname) ? 'ship' : /admin/.test(location.pathname) || PREVIEW_AS ? 'admin' : 'consumer';
  const DEMO_USER = MOCK && CFG.DEMO_USERS ? CFG.DEMO_USERS[PAGE] : '';
  // 防點擊劫持：正式頁面不能被別的網站用 iframe 包起來（試用版本來就是用 iframe 並排）
  if (!CFG.DEMO_USERS && window.top !== window.self) {
    document.documentElement.style.display = 'none';
    try { window.top.location = window.location.href; } catch (e) { /* 被擋就維持空白 */ }
  }
  const TOKEN_KEY = MOCK && CFG.DEMO_USERS ? 'gb_id_token_' + PAGE : 'gb_id_token';
  const OUT_KEY = TOKEN_KEY + '_out'; // 這個分頁上次按「登出」的時間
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

  // 瀏覽器儲存空間：被封鎖時（無痕、內嵌頁面）改存在記憶體，不會壞掉。
  // 存得進去就不能在記憶體多留一份：別頁登出後，這一頁會以為還登入著
  function store(kind) {
    const mem = {};
    const st = () => { try { return window[kind]; } catch (e) { return null; } };
    return {
      get: (k) => { try { const v = st().getItem(k); return v === null ? (mem[k] || null) : v; } catch (e) { return mem[k] || null; } },
      set: (k, v) => { mem[k] = v; try { st().setItem(k, v); if (st().getItem(k) === String(v)) delete mem[k]; } catch (e) { /* 只存在記憶體 */ } },
      del: (k) => { delete mem[k]; try { st().removeItem(k); } catch (e) { /* ignore */ } },
    };
  }
  const ss = store('sessionStorage');
  const ls = store('localStorage');

  /** 頁面內的確認視窗（取代瀏覽器的 confirm，手機上比較好按） */
  // msg 可以是文字或畫面元素；no＝左邊按鈕的字（預設「不要」）
  function ask(msg, yes, danger, only, no) {
    return new Promise((resolve) => {
      const done = (v) => { bg.remove(); resolve(v); };
      const text = typeof msg === 'string';
      const bg = h('div', { class: 'sheet-bg ask', onclick: (e) => { if (e.target === bg) done(false); } },
        h('div', { class: 'sheet', role: 'alertdialog', 'aria-label': text ? msg : (yes || '確認') },
          h(text ? 'p' : 'div', { class: 'ask-msg' }, msg),
          h('div', { class: 'ask-btns' },
            only ? null : h('button', { class: 'btn big', onclick: () => done(false) }, no || '不要'),
            h('button', { class: 'btn big ' + (danger ? 'danger' : 'go'), onclick: () => done(true) }, yes || '確定'))));
      document.body.appendChild(bg);
      bg.querySelector('.ask-btns .btn:last-child').focus();
    });
  }

  /**
   * 按「已寄出」：交寄的日子和原本說的一樣就只確認；不一樣（太晚、隔天才按）就選是什麼時候交寄的，到店日照那天重算。
   * m＝{ ship, arrive } 原本說的（沒有選過寄出日的舊批次給 null）。回傳 false＝不要，否則是算哪一天寄
   */
  async function askSent(lines, m) {
    const T = ship.today();
    const auto = ship.sentDay();
    if (!m || !m.ship || m.ship === auto) return (await ask(lines.join('\n'), '都寄出了')) ? auto : false;
    const night = auto > T;
    const opts = night ? [[auto, '今天，晚上 8 點以後'], [T, '今天，晚上 8 點以前']] : [[T, '今天']];
    for (let d = ship.add(T, -1), i = 1; i <= 3 && d >= m.ship; i++, d = ship.add(T, -i)) opts.push([d, i === 1 ? '昨天' : ship.text(d)]);
    let day = auto;
    const when = (d) => { const a = d === m.ship ? m.arrive : ship.arriveIf(m, d); return ship.text(a) + '到店，' + ship.md(ship.pickBy(a)) + ' 前取貨'; };
    const box = h('div', { class: 'sent-ask' }, lines.filter((x) => !x.startsWith('按了之後')).map((x) => h('p', null, x)), // 下面會寫到店日，不用再說一次
      h('fieldset', null, h('legend', null, '什麼時候交寄的？'), opts.map(([d, t], i) => h('label', null,
        h('input', { type: 'radio', name: 'sentOn', checked: i === 0, onchange: () => { day = d; } }),
        h('span', null, h('b', null, t), h('small', null, when(d)))))),
      h('p', { class: 'fine' }, '原本跟消費者說 ' + ship.text(m.arrive) + '到店，會照你選的改。'));
    return (await ask(box, '都寄出了')) ? day : false;
  }

  // 「門市檢查」欄（格式見 Code.gs 的 storeCheckOf_）：記著檢查時的店號和店名，門市改過就不算數
  function storeCheck(o) {
    const p = String(o.storeCheck || '').split('｜');
    if (!o.storeCode || p[1] !== String(o.storeCode) || p[2] !== String(o.storeName)) return { state: '' };
    return {
      state: { '✓': 'ok', '✓人工': 'manual', '✗': 'bad' }[p[0]] || '', code: p[1], name: p[2],
      official: p[3] ? { code: p[1], name: p[3], addr: p[4] || '' } : null,
      byName: p[5] ? { code: p[5], name: p[6] || '', addr: p[7] || '' } : null,
    };
  }

  // 電話：和 Code.gs 的 normPhone_、phoneBadText_ 一樣。phoneBad 回傳哪裡不對，空字串＝沒問題
  function normPhone(v) {
    let d = String(v == null ? '' : v).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\D/g, '');
    if (d.startsWith('886') && d.length === 12) d = '0' + d.slice(3);
    return d.length === 9 && d[0] === '9' ? '0' + d : d;
  }
  /** 和 Code.gs 的 normEmail_ 一樣：小寫，Gmail 不看點和 + 後面 */
  const half = (v) => String(v == null ? '' : v).replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
  function normEmail(v) {
    const e = half(v).replace(/\s+/g, '').toLowerCase();
    const m = e.match(/^([^@]+)@(gmail\.com|googlemail\.com)$/);
    return m ? m[1].split('+')[0].replace(/\./g, '') + '@gmail.com' : e;
  }
  /** 「手機核對」欄（格式見 Code.gs 的 phoneOk_）：回傳核對時間；沒核對過、或之後電話改過＝空字串 */
  function phoneOk(o) {
    const p = String(o.phoneCheck || '').split('｜');
    return p[0] && p[0] === normPhone(o.phone) ? p[1] || '已核對' : '';
  }
  function phoneBad(v) {
    const p = normPhone(v);
    if (/^09\d{8}$/.test(p)) return '';
    if (!p) return '沒有填電話';
    if (!p.startsWith('09')) return '不是 09 開頭的手機';
    return p.length < 10 ? '少 ' + (10 - p.length) + ' 碼' : '多 ' + (p.length - 10) + ' 碼';
  }

  // ---------- 出貨時間：寄出日 → 到店日（和 Code.gs 的 HOLIDAYS、arriveOf_、shipTime_ 一樣，tests/ship.test.js 會比對）----------
  const HOLIDAYS = {
    '2026-12-25': '行憲紀念日', '2027-01-01': '元旦',
    '2027-02-04': '春節', '2027-02-05': '春節', '2027-02-06': '春節', '2027-02-07': '春節', '2027-02-08': '春節', '2027-02-09': '春節', '2027-02-10': '春節',
    '2027-02-28': '和平紀念日', '2027-03-01': '和平紀念日', '2027-04-04': '兒童節', '2027-04-05': '清明節', '2027-04-06': '清明節',
    '2027-04-30': '勞動節', '2027-05-01': '勞動節', '2027-06-09': '端午節', '2027-09-15': '中秋節', '2027-09-28': '教師節',
    '2027-10-10': '國慶日', '2027-10-11': '國慶日', '2027-10-25': '光復節', '2027-12-24': '行憲紀念日', '2027-12-25': '行憲紀念日',
    '2027-12-31': '元旦', '2028-01-01': '元旦',
  };
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d));
  const ship = {
    HOLIDAYS,
    KNOWN_TO: '2027-12-31', // 這天以後的國定假日還沒放進來
    today: () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10), // 一律用台灣時間
    add: (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10),
    gap: (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), // 從 a 到 b 差幾天
    week: (d) => '日一二三四五六'[new Date(d + 'T00:00:00Z').getUTCDay()],
    md: (d) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)),
    text: (d) => (isDay(d) ? ship.md(d) + '（' + ship.week(d) + '）' : ''),
    arrive(day) {
      let d = day;
      while (HOLIDAYS[d]) d = ship.add(d, 1);
      for (let n = 0; n < 2;) { d = ship.add(d, 1); if (!HOLIDAYS[d]) n++; }
      return d;
    },
    pickBy: (arrive) => ship.add(arrive, 6), // 到店那天算第 1 天，7 天內要取
    dates(day, arrive, today) {
      let batchOn = ship.add(day, -2); if (batchOn < today) batchOn = today;
      let askBy = ship.add(batchOn, -1); if (askBy < today) askBy = today;
      return { ship: day, arrive, askBy, batchOn };
    },
    /** 寄出到到店中間有哪些國定假日 */
    holidays(a, b) { const out = []; for (let d = a; d <= b; d = ship.add(d, 1)) if (HOLIDAYS[d] && !out.includes(HOLIDAYS[d])) out.push(HOLIDAYS[d]); return out; },
    NO_DAYS: 14, // 好賣+：寄件編號 14 天內要寄（拿到那天算第 1 天）
    noEnd: (info) => ship.add(info && info.noAt ? info.noAt.slice(0, 10) : ship.today(), ship.NO_DAYS - 1),
    /**
     * 標籤倒數：全家機台印的常溫標籤 24 小時內要到櫃檯繳費，過期作廢；超過 12 小時先提醒。
     * 回傳 null＝還沒印，或 { left 還剩幾分鐘, soon 剩不到 12 小時, over 過期了, until「明天 14:30」 }
     */
    LABEL_HOURS: 24,
    label(info, now) {
      if (!info || !info.printedAt) return null;
      const end = Date.parse(info.printedAt.replace(' ', 'T') + '+08:00') + ship.LABEL_HOURS * 3600e3;
      const left = Math.floor((end - (now || Date.now())) / 60000);
      const at = new Date(end + 8 * 3600e3).toISOString();
      const g = ship.gap(new Date((now || Date.now()) + 8 * 3600e3).toISOString().slice(0, 10), at.slice(0, 10));
      return { left, over: left <= 0, soon: left > 0 && left <= 12 * 60, until: (g === 0 ? '今天 ' : g === 1 ? '明天 ' : g === -1 ? '昨天 ' : ship.md(at.slice(0, 10)) + ' ') + at.slice(11, 16),
        rest: left >= 60 ? '還有 ' + Math.floor(left / 60) + ' 小時' : '剩 ' + Math.max(left, 0) + ' 分鐘' };
    },
    mark: (o) => { const p = String(o.shipAsk || '').split('｜'); return { ship: p[0] || '', arrive: p[1] || '', ans: p[2] || '', at: p[3] || '', extra: p[4] || '', wasShip: p[5] || '', wasArrive: p[6] || '' }; },
    // 晚上 8 點以後交寄，全家隔天才收走，算隔天寄（和 Code.gs 的 sentDay_、sentMark_ 一樣）
    SEND_CUT: 20,
    SEND_BY: '下午 5 點前交寄，太晚會晚一天到',
    sentDay(now) { const t = new Date((now || Date.now()) + 8 * 3600e3).toISOString(); return Number(t.slice(11, 13)) >= ship.SEND_CUT ? ship.add(t.slice(0, 10), 1) : t.slice(0, 10); },
    arriveIf(m, day) { const a = ship.arrive(day); return m.arrive && m.arrive !== ship.arrive(m.ship) && (day < m.ship || m.arrive > a) ? m.arrive : a; },
    /** 這筆預計哪天寄、他回答了沒；null＝還沒選寄出日，或選的那天過了 */
    time(o, plans, today) {
      let m = ship.mark(o);
      if (o.batch) return m.ship ? m : null;
      const p = (plans || {})[o.product];
      if (!p || p.ship < (today || ship.today())) return null;
      if (m.ship !== p.ship || m.arrive !== p.arrive) m = { ship: p.ship, arrive: p.arrive, ans: '', at: '', extra: '' };
      m.askBy = p.askBy;
      return m;
    },
    /** ③ 分批：這筆算哪一種。ans＝回答（yes／no／wait 沒回／none 沒選日期），held＝手機、門市等資料還沒好 */
    kind: (ans, held) => (ans === 'no' ? 'no' : ans !== 'yes' ? 'wait' : held ? 'fix' : 'yes'), // fix＝說可以，但資料還沒好
    /** ③ 分批：這一團在第幾步。0 選寄出日、1 等大家確認、2 可以分批。n＝整團（還沒分批的）每一種各幾筆 */
    step(n, p, today, early) {
      if (!p || p.ship < today || !(n.yes + n.wait + n.fix)) return 0;
      return n.yes && (early || today >= p.batchOn || !n.wait) ? 2 : 1;
    },
  };

  // ---------- 出貨各步驟的圖示（同一套線條、同粗細）----------
  // 顏色：分批＝藍、好賣+＝灰、包貨＝牛皮紙棕、貼單＝紫、交寄＝綠；紅色只用在錯誤和警告
  const ICONS = {
    batch: '<path class="i-top" d="M12 3 3 7.5l9 4.5 9-4.5z"/><path d="M3 12l9 4.5 9-4.5"/><path d="M3 16.5 12 21l9-4.5"/>',
    pack: '<path d="M3 8 12 4l9 4v9l-9 4-9-4z"/><path d="M3 8l9 4 9-4M12 12v9"/><path class="i-lid" d="M7.5 6 16.5 10"/>',
    label: '<g class="i-swing"><path d="M3.5 12.5V4.5h8l9 9-8 8z"/><circle cx="7.8" cy="8.8" r="1.6"/></g>',
    send: '<g class="i-drive"><path d="M2 6.5h11v9.5H2z"/><path d="M13 9.5h4l4 4v2.5h-8z"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></g>',
    up: '<path class="i-arrow" d="M12 15V4M7.5 8.5 12 4l4.5 4.5"/><path d="M4 14v6h16v-6"/>',
    down: '<path class="i-arrow" d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M4 14v6h16v-6"/>',
    image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.6"/><path d="M3.5 17.5 9 13l3.5 3 3-2.5 5 4"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path class="i-shackle" d="M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11"/>',
    form: '<rect x="5" y="4.5" width="14" height="16.5" rx="2"/><path d="M9 6V3h6v3M8.5 11h7M8.5 15.5h5"/>',
    make: '<path d="M3 20.5V10.5l5.5 3.5v-3.5l5.5 3.5V4h5l2 16.5z"/><path d="M7.5 17.5h1.5M12.5 17.5H14"/>',
    shop: '<path d="M4.5 11v9.5h15V11"/><path d="M3 9l2-5.5h14L21 9a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/><path d="M10 20.5V15h4v5.5"/>',
    clock: '<circle cx="12" cy="12.5" r="8.5"/><path d="M12 8v4.5l3 2"/>',
    phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
    chat: '<path d="M4 5h16v11.5h-9L6.5 20.5v-4H4z"/><path d="M8 9.5h8M8 12.5h5"/>',
  };
  function icon(name, cls) {
    const sp = document.createElement('span');
    sp.className = 'ic ic-' + name + (cls ? ' ' + cls : '');
    sp.setAttribute('aria-hidden', 'true');
    sp.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || '') + '</svg>';
    return sp;
  }
  // 動畫只在第一次看到時播（回到同一個畫面不重播）
  const played = new Set();
  function once(key) { if (played.has(key)) return ''; played.add(key); return ' play'; }
  // 140 打勾完成：先畫圓再打勾
  function doneMark(cls) {
    const sp = document.createElement('span');
    sp.className = 'done-mark' + (cls || '');
    sp.setAttribute('aria-hidden', 'true');
    sp.innerHTML = '<svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="22" fill="none" stroke="currentColor" stroke-width="4"/><path d="M15 27l7.5 7.5L37.5 19" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    return sp;
  }
  // 遮住姓名中間（包裹外面看得到，只留頭尾）：許怡冠 → 許○冠、陳琳 → 陳○
  function maskName(n) {
    const a = Array.from(String(n || '').trim());
    if (a.length <= 1) return a.join('');
    if (a.length === 2) return a[0] + '○';
    return a[0] + '○'.repeat(a.length - 2) + a[a.length - 1];
  }

  // ---------- 一堆：同款式＋同數量的包裹內容一模一樣，可以混著貼 ----------
  const CN = { 單: 1, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const qtyOf = (x) => { const n = Number(x.qty); return n > 0 ? n : 1; };
  // 一份裡有幾條／幾個：「一組20條」→ 20、「三個」→ 3，看不出來就當 1
  function perUnit(v) {
    v = String(v || '');
    const d = v.match(/(\d+)/);
    if (d) return Number(d[1]) || 1;
    const c = v.match(/([單一二兩三四五六七八九十])\s*[個條入件組]/);
    return c ? CN[c[1]] : 1;
  }
  // 有些表單多一題「產品名稱」，款式變成「飄帶迷你款吊飾・一組10條」。整團都是同一個名稱時它不算款式：
  // 有人漏填、或選到表單留著的「選項 2」，內容還是一樣，要在同一堆。名稱有兩種以上（M／L）就完全不動。
  const FORM_NAME = {}; // 團 → 整團共用的產品名稱
  const BLANK_OPT = /^(選項|option)\s*\d+$/i;
  function learnNames(code, list) { // list：整團所有訂單的 [款式, 筆數]
    const names = new Map();
    let total = 0; let odd = false;
    list.forEach(([v, n]) => {
      const p = String(v || '').trim().split('・');
      total += n;
      if (p.length > 2 || /[：:]/.test(v)) odd = true; // 「M：2・L：1」這種是每款各填數量
      if (p.length === 2 && !BLANK_OPT.test(p[0])) names.set(p[0], (names.get(p[0]) || 0) + n);
    });
    const [name, n] = names.size === 1 ? names.entries().next().value : ['', 0];
    const ok = !odd && total >= 5 && n >= total * 0.8 && name.length >= 4 && !/\d|[單一二兩三四五六七八九十]\s*[個條入件組張]/.test(name);
    if (ok) FORM_NAME[code] = name; else delete FORM_NAME[code];
  }
  function styleOf(x) {
    const v = String(x.variant || '').trim();
    const p = v.split('・');
    const name = FORM_NAME[x.product];
    return name && p.length === 2 && (p[0] === name || BLANK_OPT.test(p[0])) ? p[1] : v;
  }
  const countStyles = (xs) => { const m = new Map(); xs.forEach((x) => { const v = String(x.variant || '').trim(); m.set(v, (m.get(v) || 0) + 1); }); return Array.from(m); };
  const OVER_RE = /多[匯付繳轉]|溢[匯繳付收]|[匯轉付繳]款?多(?![久少次])|退款|要退|退[還回]?給?[他她]?(錢|差額)|(退[還回]?給?[他她]?|還給?[他她])(nt)?\$?\d+(?![\d組個條件筆張份包次\/月號日-])|多[給收]?了?(nt)?\$?\d+[元塊]/i; // 和 Code.gs 的 OVER_RE 一樣
  const NOT_OVER_RE = /差不多|[請要需][他她您你]?再?多[匯付繳轉收](?![了的到])/g; // 「差不多 50 元」「還要多付 21」「請他多匯 21」不是多匯（和 Code.gs 一樣）
  const saysOver = (o) => [o.noteInternal, o.noteCustomer].some((v) => OVER_RE.test(half(String(v || '').replace(/【好賣\+退件[^】]*】\s*/g, '')).replace(/\s+/g, '').replace(NOT_OVER_RE, '、')));
  const pile = {
    learn: learnNames,
    hmItem: 21, // 開賣場的商品金額；後台載入設定後會換成設定的數字
    learnAll(orders) { new Set(orders.map((o) => o.product)).forEach((c) => learnNames(c, countStyles(orders.filter((o) => o.product === c)))); },
    // 要放退款的、兩筆合成一包的：每一包都不一樣，不能混著拿。自己一堆，排在最後面包
    refund: (x) => Number(x.refund) || 0,
    also: (x) => x.also || [], // 合成一包的其他筆
    all: (x) => [x].concat(pile.also(x)),
    // 團主自己寫的備註提到多匯、要退錢：一定排最後包（和 Code.gs 的 noteOver_ 一樣）。出貨幫手拿到的只有 over 這個是或否
    over: (x) => pile.all(x).some((y) => y.over === true || pile.noteOver(y, pile.all(x))),
    /** 這一筆的備註寫了多匯。xs＝同一包的每一筆：多匯的錢都拿去抵 21 了，就不用再退 */
    noteOver: (y, xs) => !pile.cod(y) && saysOver(y) && !(pile.cutUsed(xs || [y], y) && wish.over(y) <= pile.hmItem),
    noMoney: (x) => pile.over(x) && !pile.refund(x), // 寫了多匯，還沒填要放多少錢
    last: (x) => pile.refund(x) > 0 || pile.also(x).length > 0 || pile.over(x),
    LAST: 'last',
    /** 訂單 → 包裹：合成一包的併成一個，用第一筆代表，其他筆放在 also（後端的 shipParcel_ 也是這樣） */
    parcels(os) {
      const m = new Map();
      os.forEach((o) => { const k = o.join ? o.join + '|' + (o.batch || '') : o.orderId; if (!m.has(k)) m.set(k, []); m.get(k).push(o); });
      return Array.from(m.values(), (xs) => {
        if (xs.length < 2) return xs[0];
        xs.sort((a, b) => (a.orderId < b.orderId ? -1 : 1));
        const every = (k) => (xs.every((x) => x[k]) ? xs[0][k] : '');
        return Object.assign({}, xs[0], { also: xs.slice(1), refund: xs.reduce((n, x) => n + pile.refund(x), 0) || '', packedAt: every('packedAt'), labeledAt: every('labeledAt') });
      });
    },
    /**
     * 取貨時商品金額（21）要收幾份（和 Code.gs 的 payUnits_ 一樣）。xs＝同一包的每一筆。
     * 匯款時先扣了的，每筆收一份；沒先扣的（noCut）不用再收。寄好賣+最少收一份；面交沒有最低
     */
    live: (xs) => { const a = xs.filter((x) => x.payStatus !== '已取消' && x.payStatus !== '已退款'); return a.length ? a : xs; }, // 取消的不算
    units: (xs) => { const a = pile.live(xs); const n = a.filter((x) => x.noCut !== '是').length; return a[0].deliver === '面交' ? n : Math.max(1, n); },
    /** 這筆多匯的錢（over），抵掉不用再收的 21 之後還要退多少（和 Code.gs 的 overLeft_ 一樣） */
    extra: (xs, x, over, item) => Math.max(0, over - (pile.cutUsed(xs, x) ? item : 0)),
    // ---------- 取貨付款：不用先匯款，取貨時付全額，每筆金額不同（和 Code.gs 的 itemDue_、codBox_、codBad_、codLocked_ 一樣，tests/cod.test.js 會比對）----------
    COD: '取貨付款',
    RULE: { itemMin: 10, itemMax: 20000, shipMax: 200, sumMin: 60, sumMax: 20000 }, // 好賣+收的金額範圍（一包）
    fits: (a, b) => a >= pile.RULE.itemMin && a <= pile.RULE.itemMax && b >= 0 && b <= pile.RULE.shipMax && a + b >= pile.RULE.sumMin && a + b <= pile.RULE.sumMax,
    cod: (x) => x.payWay === pile.COD,
    /** 這筆取貨時要收多少（不含運費）；看不懂、0 或負的＝0，代表還不知道 */
    codMoney: (x) => { const n = x.expected === '' || x.expected === null || x.expected === undefined ? 0 : Number(x.expected); return Number.isInteger(n) && n > 0 ? n : 0; },
    /** 這筆的應收金額裡有多少包材費（應收－訂購金額）。0＝沒有，或看不出來（例：團主自己改過金額，差太多就不是包材） */
    BOX_MAX: 50,
    codBox: (x) => { const n = pile.codMoney(x), a = Number(x.amount), box = n - a; return n && Number.isInteger(a) && a > 0 && box > 0 && box <= pile.BOX_MAX ? box : 0; },
    /** 幾筆裝同一包，只用一份包材：每多一筆就少收一份（用最少的那份算，不會少收到商品的錢）。例：195＋5 兩筆 → 少收 5 */
    codBoxCut(xs) { const b = xs.map(pile.codBox).filter((n) => n > 0); return b.length > 1 ? (b.length - 1) * Math.min(...b) : 0; },
    /** 這一包取貨（或見面）時的商品金額，含一份包材、不含運費。item＝「設定」的商品金額（匯款的團用）。取貨付款有一筆看不懂就是 0 */
    due(xs, item) {
      const a = pile.live(xs);
      if (!pile.cod(a[0])) return Number(item) * pile.units(a);
      return a.some((x) => !pile.codMoney(x)) ? 0 : a.reduce((n, x) => n + pile.codMoney(x), 0) - pile.codBoxCut(a);
    },
    /**
     * 取貨付款的面交：和他一起付錢的每一筆（all＝全部訂單）。同一團、同一個人（Email 或手機一樣）、都還沒交（或都交了）的，
     * 沒有先按「裝同一包」也是見面一次付，包材只收一份。和 Code.gs 的 payRows_ 一樣
     */
    meetWith(o, all) {
      const who = (x) => wish.keys(x).filter((k) => /^[^|]*\|(em|tel):/.test(k));
      const rest = all.filter((x) => x.orderId && x.orderId !== o.orderId && x.product === o.product && pile.cod(x) && x.deliver === '面交' && !wishGone(x) && x.shipStatus === o.shipStatus);
      const out = [o], keys = new Set(who(o));
      for (let i = 0; i < rest.length; i++) {
        const mine = who(rest[i]);
        if (!mine.some((k) => keys.has(k))) continue;
        out.push(rest[i]);
        mine.forEach((k) => keys.add(k));
        rest.splice(i, 1);
        i = -1; // 他的另一個 Email、手機可能又連到前面看過的，從頭再找
      }
      return out;
    },
    /** 取貨付款的這一包，金額為什麼不能寄（空字串＝可以） */
    codBad(xs, ship) {
      const a = pile.live(xs);
      if (!pile.cod(a[0])) return '';
      const n = pile.due(a), b = Number(ship);
      if (!n) return '取貨金額看不懂';
      if (a[0].deliver === '面交' || pile.fits(n, b)) return '';
      if (!(b >= 0 && b <= pile.RULE.shipMax)) return '好賣+運費的設定不對';
      return n + b > pile.RULE.sumMax ? '取貨金額超過 ' + pile.RULE.sumMax : '取貨金額太少，好賣+不收';
    },
    /** 取貨付款怎麼算：「商品 $450＋包材 $5＋運費 $39」；兩筆一包「2 筆商品 $900＋包材 $5＋運費 $39」。o＝這一筆；n＝整包的商品金額；k＝幾筆一包；ship＝運費（面交 0） */
    codParts(o, n, k, ship) {
      const box = Number(o.expected) - Number(o.amount);
      const one = pile.codBox(o); // 幾筆一包：包材只有一份
      return (k > 1 ? k + ' 筆商品' + (one && n > one ? ' ' + money(n - one) + '＋包材 ' + money(one) : '和包材 ' + money(n)) : Number(o.amount) > 0 && box > 0 ? '商品 ' + money(o.amount) + '＋包材 ' + money(box) : '商品 ' + money(n)) + (ship ? '＋運費 ' + money(ship) : '');
    },
    /** 金額已經交給好賣+（或已經交貨），不能只改系統這邊 */
    codLocked: (x) => pile.cod(x) && (x.shipStatus === '已匯入好賣+' || x.shipStatus === '已出貨' || (x.shipStatus === '缺貨' && !!x.batch && !!(x.exportedAt || x.haomaiNo))),
    /** 這筆沒先扣的 21，有沒有真的抵掉一份（取貨付款的沒有這回事；和 Code.gs 的 cutUsed_ 一樣） */
    cutUsed(xs, x) {
      if (pile.cod(x)) return false;
      const a = pile.live(xs);
      const i = a.filter((y) => y.noCut === '是').map((y) => y.orderId).sort().indexOf(x.orderId);
      return i >= 0 && i < a.length - pile.units(a);
    },
    key: (x) => (pile.last(x) ? pile.LAST : styleOf(x) + '|' + qtyOf(x)),
    one: (x) => [styleOf(x), '×' + qtyOf(x)].filter(Boolean).join(' '),
    item: (x) => pile.all(x).map(pile.one).join('＋'),
    name: (x) => (pile.last(x) ? '最後包的' : pile.one(x)),
    size: (x) => pile.all(x).reduce((n, y) => n + perUnit(styleOf(y)) * qtyOf(y), 0), // 這一包總共幾條／幾個
    // 條數多的排前面；一樣多的，同一堆排在一起
    cmp: (a, b) => pile.last(a) - pile.last(b) || pile.size(b) - pile.size(a) || pile.key(a).localeCompare(pile.key(b)),
    group(xs) {
      const m = new Map();
      xs.slice().sort(pile.cmp).forEach((x) => { const k = pile.key(x); if (!m.has(k)) m.set(k, { key: k, name: pile.name(x), size: pile.size(x), items: [] }); m.get(k).items.push(x); });
      return Array.from(m.values());
    },
  };

  // ---------- 特別要求：併單、面交、沒先扣 21（和 Code.gs 的 wishOf_ 等規則一樣，tests/wish.test.js 會比對）----------
  const WISH_RE = /面交|自取|自領|當面|見面|親自|親取|親領|不用寄|不寄|[併并]|[並拼湊]單|合[並單寄包]|一起|一同|同一?[包箱]|同一?[個次]?(包裹|寄|出)|追加|加[購買訂點]|多[買訂]|再[買訂加]|另[外]?一?[筆單張]|[兩二2]\s*[筆單張]|[前上]一?[筆單張]/;
  const WISH_OWN = '｜🔒';
  const wishGone = (o) => o.payStatus === '已取消' || o.payStatus === '已退款';
  const wish = {
    word: (v) => WISH_RE.test(half(v).replace(/\s+/g, '')),
    /** 團主自己的備註有提到的話，回傳備註（好賣+退件那段是系統寫的，不算） */
    own: (o) => { const v = String(o.noteInternal || '').replace(/【好賣\+退件[^】]*】\s*/g, '').trim(); return wish.word(v) ? v : ''; },
    /** 剛好多匯 21（沒先扣）或 16（連 5 元包材也沒加） */
    over: (o) => { const m = String(o.amountCheck || '').match(/不符（多\s*(\d+)）/); return m ? Number(m[1]) : 0; },
    cut: (o, item) => { const n = wish.over(o); return n > 0 && (n === item || n === item - 5); },
    keys(o) {
      const p = o.product + '|';
      const tel = normPhone(o.phone);
      const name = half(o.name).replace(/\s+/g, '');
      const social = half(o.social).replace(/[\s@]+/g, '').toLowerCase();
      return [normEmail(o.email) ? p + 'em:' + normEmail(o.email) : '', tel.length >= 8 ? p + 'tel:' + tel : '', name.length >= 2 ? p + 'nm:' + name : '', social.length >= 3 ? p + 'so:' + social : ''].filter(Boolean);
    },
    /** 整張表先看一遍；msgs＝全部留言 [{ id, r 角色, x 內容 }] */
    index(rows, msgs, item) {
      const ix = { by: new Map(), msgs: new Map(), item: Number(item) };
      rows.forEach((o) => {
        if (!o.orderId || wishGone(o) || o.shipStatus === '已出貨') return;
        wish.keys(o).forEach((k) => { if (!ix.by.has(k)) ix.by.set(k, []); ix.by.get(k).push(o.orderId); });
      });
      msgs.forEach((m) => { if (m.r === '消費者' && wish.word(m.x)) ix.msgs.set(m.id, (ix.msgs.get(m.id) || 0) + 1); });
      return ix;
    },
    /** 同一團裡和他一樣的其他訂單。how：'em|tel' 同一個人、'nm|so' 可能是同一人 */
    twins: (o, ix, how) => Array.from(new Set([].concat(...wish.keys(o).filter((k) => how.split('|').includes(k.split('|')[1].split(':')[0])).map((k) => ix.by.get(k) || [])))).filter((id) => id !== o.orderId),
    /** 為什麼要先看：note 客人備註、own 團主自己的備註、msg 留言、over 剛好多匯 21 或 16、same 同一個人下兩筆、maybe 可能是同一人 */
    why(o, ix) {
      if (wishGone(o) || o.shipStatus === '已出貨') return [];
      const same = wish.twins(o, ix, 'em|tel').length > 0;
      return [wish.word(o.buyerNote) ? 'note' : '', wish.own(o) ? 'own' : '', ix.msgs.get(o.orderId) ? 'msg' : '', wish.cut(o, ix.item) ? 'over' : '', same ? 'same' : '', !same && wish.twins(o, ix, 'nm|so').length ? 'maybe' : ''].filter(Boolean);
    },
    /** 團主選過的（空字串＝還沒選，或選了之後他又改備註、又留言；選照常寄後團主自己又備註要併單、面交也算） */
    seen(o, ix) {
      const p = String(o.wishSeen || '').split('｜');
      const was = p.slice(3).join('｜'), note = String(o.buyerNote || '').trim(), own = wish.own(o);
      if (!p[0] || (was !== note && !was.startsWith(note + WISH_OWN)) || Number(p[2]) < (ix.msgs.get(o.orderId) || 0)) return '';
      return p[0] !== '照常寄' || !own || was === note + WISH_OWN + own ? p[0] : '';
    },
    /** 記進「特別要求已看」的備註：團主畫面上看到的自己備註和現在一樣才一起記 */
    mark: (o, note, own) => note + (wish.own(o) && wish.own(o) === own ? WISH_OWN + own : ''),
    open: (o, ix) => !wish.seen(o, ix) && wish.why(o, ix).length > 0,
  };

  /** 只是告訴使用者一件事（只有一顆「好」） */
  function tell(msg) { return ask(msg, '好', false, true); }

  /** 每一團的色塊＋第一個字（同一團在每個畫面都一樣） */
  const THUMB = ['#E5763A', '#7FB6D3', '#2F2C2A', '#D84A2B', '#1E86D6'];
  function thumb(code, name) {
    const i = Math.abs(String(code || '?').charCodeAt(0) - 65) % THUMB.length;
    return h('div', { class: 'thumb', style: 'background:' + THUMB[i], 'aria-hidden': 'true' }, String(name || code || '?').slice(0, 1));
  }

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
    // 有「復原」的留久一點；不見了也沒關係：卡片和清單上都找得到改回的按鈕
    setTimeout(() => t.remove(), action ? 12000 : isError ? 6000 : 2500);
  }

  // ---------- 訂單問題：處理狀態、圖片 ----------
  /** 一筆訂單的對話處理到哪。他留言＝待回覆（處理完、封存了也會跳回來）；團主回覆＝處理中；其他由團主標示 */
  function msgState(list) {
    let s = '';
    list.forEach((m) => {
      if (m.r === '消費者') s = '待回覆';
      else if (m.r === '狀態') s = m.x;
      else if (m.r === '已處理') s = '處理完'; // 舊版的「不用回覆」
      else if (m.r === '團主' && (!s || s === '待回覆')) s = '處理中';
    });
    return s;
  }

  const IMG_MAX = 240000; // 和 Code.gs 的 IMG_MAX_B64 一致
  /** 把照片縮小成 JPEG（長邊 1400），轉帳截圖的字還看得清楚；重新畫過，照片裡的拍攝地點也會去掉 */
  function shrinkImage(file) {
    return new Promise((resolve, reject) => {
      const bad = () => reject(new Error('這張圖片打不開，請改用螢幕截圖'));
      if (!file || (file.type && !/^image\//.test(file.type))) { reject(new Error('請選圖片檔')); return; }
      if (file.size > 25 * 1024 * 1024) { reject(new Error('圖片太大了，請改用螢幕截圖')); return; }
      const rd = new FileReader();
      rd.onerror = bad;
      rd.onload = () => {
        const im = new Image();
        im.onerror = bad;
        im.onload = () => {
          const w0 = im.naturalWidth;
          const h0 = im.naturalHeight;
          if (!w0 || !h0) { bad(); return; }
          for (const [side, q] of [[1400, 0.8], [1400, 0.65], [1200, 0.6], [1000, 0.55], [800, 0.5], [600, 0.45]]) {
            const k = Math.min(1, side / Math.max(w0, h0));
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(w0 * k));
            c.height = Math.max(1, Math.round(h0 * k));
            const g = c.getContext('2d');
            g.fillStyle = '#fff';
            g.fillRect(0, 0, c.width, c.height);
            g.drawImage(im, 0, 0, c.width, c.height);
            const url = c.toDataURL('image/jpeg', q);
            if (url.indexOf('data:image/jpeg') === 0 && url.length - url.indexOf(',') - 1 <= IMG_MAX) { resolve(url); return; }
          }
          bad();
        };
        im.src = rd.result;
      };
      rd.readAsDataURL(file);
    });
  }

  /** 附圖片的按鈕＋預覽。box.value＝縮好的圖片（沒有＝''）；onChange 在選好或拿掉時呼叫 */
  function imagePicker(value, onChange) {
    const input = h('input', { type: 'file', accept: 'image/*', class: 'hidden', 'aria-hidden': 'true', tabindex: '-1' });
    const btn = h('button', { class: 'btn sm img-btn', type: 'button', onclick: () => input.click() }, icon('image'), '附圖片');
    const prev = h('div', { class: 'img-prev' });
    const box = h('div', { class: 'img-pick' }, prev, btn, input);
    box.busy = false;
    const show = () => {
      clear(prev);
      btn.classList.toggle('hidden', !!box.value);
      if (box.value) {
        prev.append(h('img', { src: box.value, alt: '要送出的圖片', onclick: () => viewImage(box.value) }),
          h('button', { class: 'btn sm', type: 'button', onclick: () => set('') }, '拿掉圖片'));
      }
    };
    const set = (v) => { box.value = v; show(); if (onChange) onChange(v); };
    input.addEventListener('change', async () => {
      const f = input.files[0];
      if (!f) return;
      box.busy = true;
      btn.disabled = true;
      try { set(await shrinkImage(f)); } catch (e) { toast(e.message, true); }
      input.value = '';
      box.busy = false;
      btn.disabled = false;
    });
    box.value = value || '';
    show();
    return box;
  }

  // 圖片要看到時才向後端拿；拿過的留在記憶體，不存在手機裡
  const imgCache = new Map();
  /** 對話裡的圖片。id＝圖片編號；load＝向後端拿的函式 */
  function chatImage(id, load) {
    const el = h('button', { class: 'chat-img', type: 'button', 'aria-label': '看大圖' });
    const done = (url) => { clear(el).appendChild(h('img', { src: url, alt: '附上的圖片' })); el.onclick = () => viewImage(url); };
    if (typeof imgCache.get(id) === 'string') { done(imgCache.get(id)); return el; }
    const start = () => {
      clear(el).append(h('span', { class: 'spinner' }), '圖片載入中');
      el.onclick = null;
      if (!imgCache.has(id)) {
        imgCache.set(id, load(id).then((r) => {
          if (!/^data:image\/jpeg;base64,/.test(r.image)) throw new Error('圖片格式不正確');
          imgCache.set(id, r.image);
          return r.image;
        }).catch((e) => { imgCache.delete(id); throw e; }));
      }
      Promise.resolve(imgCache.get(id)).then(done).catch(() => {
        clear(el).append('圖片沒有載入，點一下再試');
        el.onclick = start;
      });
    };
    if (!window.IntersectionObserver) { start(); return el; }
    el.append('圖片');
    const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { io.disconnect(); start(); } });
    io.observe(el);
    return el;
  }
  function viewImage(url) {
    const back = document.activeElement;
    const close = () => { bg.remove(); document.removeEventListener('keydown', key); if (back && back.focus) back.focus(); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    const bg = h('div', { class: 'img-view', role: 'dialog', 'aria-label': '圖片', onclick: (e) => { if (e.target.tagName !== 'IMG') close(); } },
      h('button', { class: 'btn', type: 'button' }, '✕ 關閉'), h('div', { class: 'img-scroll' }, h('img', { src: url, alt: '附上的圖片' })));
    bg.querySelector('img').addEventListener('click', (e) => e.target.classList.toggle('big'));
    document.addEventListener('keydown', key);
    document.body.appendChild(bg);
    bg.querySelector('button').focus();
  }

  function money(n) {
    if (n === '' || n === null || n === undefined || isNaN(Number(n))) return '—';
    return '$' + Number(n).toLocaleString('zh-TW');
  }

  // ---------- App 內建瀏覽器（LINE / FB / IG）----------
  /** 在 FB、IG、脆、LINE 裡面打開的（那裡不能用 Google 登入）；Barcelona 是脆的 App 名稱 */
  const inApp = () => /FBAN|FBAV|Instagram|Barcelona|\bLine\//i.test(navigator.userAgent || '');
  /** LINE 自動改用手機瀏覽器開；其他的請他自己開。quiet＝這一頁會自己在登入卡片上說明，不用最上面那條 */
  function handleInAppBrowser(quiet) {
    const ua = navigator.userAgent || '';
    if (/\bLine\//i.test(ua)) {
      const u = new URL(location.href);
      if (!u.searchParams.has('openExternalBrowser')) {
        u.searchParams.set('openExternalBrowser', '1');
        location.replace(u.toString());
        return true;
      }
    }
    if (inApp() && !quiet) document.body.prepend(h('div', { class: 'banner' }, '請點右上角「⋯」→「在瀏覽器中開啟」，才能用 Google 登入'));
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

  // ---------- iPhone、iPad：整頁跳到 Google 登入，登入完再跳回來 ----------
  // Google 規定 iPhone、iPad 要用整頁跳轉；跳出小視窗的，有些 iPhone 會停在空白頁。
  // https://developers.google.com/identity/siwg/supported-browsers
  // 一律回到首頁（Google 後台「已授權的重新導向 URI」只要填這一個），再轉回剛剛那一頁
  const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent || '') || (/Macintosh/.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1); // 新的 iPad 說自己是 Mac
  const GO_KEY = 'gb_go'; // 跳過去之前記下來的檢查碼和要回哪一頁，用一次就丟
  const random = () => Array.from(window.crypto.getRandomValues(new Uint8Array(16))).map((n) => n.toString(16).padStart(2, '0')).join('');
  const herePath = () => location.pathname + location.search + (location.hash || '');

  function goGoogle() {
    const go = { state: random(), nonce: random(), back: herePath() };
    ss.set(GO_KEY, JSON.stringify(go));
    keepPlace(); // 回來時還在剛剛那個分頁、打到一半的字還在
    ss.set(GO_KEY + '_lost', page.lost());
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: CFG.GOOGLE_CLIENT_ID,
      redirect_uri: new URL('./', location.href.split(/[?#]/)[0]).href,
      response_type: 'id_token',
      response_mode: 'fragment',
      scope: 'openid email',
      state: go.state,
      nonce: go.nonce,
      prompt: 'select_account', // 每次都讓他選帳號，也不會登出後又自動登入回去
      hl: 'zh-TW',
    }));
  }

  let goNote = ''; // 沒有登入成功時，登入頁要說的話
  let leaving = false; // 正要轉回剛剛那一頁，這一頁不用畫
  (function backFromGoogle() {
    const q = new URLSearchParams((location.hash || '').slice(1));
    if (MOCK || !q.has('state') || !(q.has('id_token') || q.has('error'))) return;
    history.replaceState(null, '', location.pathname + location.search); // 登入憑證不留在網址和上一頁裡
    let go = null;
    try { go = JSON.parse(ss.get(GO_KEY)); } catch (e) { /* 當作沒有 */ }
    ss.del(GO_KEY);
    // 檢查碼不對＝不是從這個分頁按出去的（例如別人給的連結）：不能用，不然會登入成別人
    const mine = !!go && go.state === q.get('state');
    const p = mine && decodeJwt(q.get('id_token') || '');
    if (p && p.nonce === go.nonce && p.aud === CFG.GOOGLE_CLIENT_ID) {
      ss.set(TOKEN_KEY, q.get('id_token'));
      if (!getToken()) goNote = '登入沒有成功。請看手機的日期和時間對不對，再按一次';
    } else goNote = q.get('error') === 'access_denied' ? '還沒有登入，請再按一次' : '登入沒有完成，請再按一次';
    if (!mine) return;
    if (go.back.split(/[?#]/)[0] === location.pathname) { history.replaceState(null, '', go.back); return; }
    if (goNote) ss.set(GO_KEY + '_note', goNote);
    leaving = true;
    document.documentElement.style.display = 'none';
    location.replace(location.origin + go.back);
  })();
  /** 從 Google 回來但沒有登入成功的原因（只拿得到一次） */
  function signInNote() {
    const s = goNote || ss.get(GO_KEY + '_note') || '';
    goNote = '';
    ss.del(GO_KEY + '_note');
    return s;
  }

  /** 整頁登入之前，登入頁說過「沒有存到」的事：登入後各頁要再說一次（只拿得到一次） */
  function lostBefore() { const s = ss.get(GO_KEY + '_lost') || ''; ss.del(GO_KEY + '_lost'); return s; }

  let era = 0; // 第幾次回到登入頁
  /** 回到登入頁＝重新開始：關掉視窗、圖片、提示，還沒回來的結果也不要了（見 api）。記憶體裡的訂單由各頁自己清 */
  function forget() {
    era++;
    document.querySelectorAll('.sheet-bg, .img-view, .cv-bg, .toast').forEach((x) => x.remove());
    imgCache.clear();
  }

  /** 先蓋住畫面，再整頁重來：記憶體裡的訂單、電話、末五碼、還沒回來的查詢全部丟掉 */
  function startOver() {
    document.documentElement.style.display = 'none';
    window.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), true); // 不要再問「要離開嗎」
    location.reload();
  }

  async function signOut() {
    // 整頁重來後，還沒存完的結果（匯出檔、送出失敗的提醒）就看不到了，先問過
    if (writing && !(await ask('還在儲存，請等幾秒。\n現在登出，剛剛按的可能沒有存到。', '還是要登出', true, false, '等一下'))) return;
    ss.del(TOKEN_KEY);
    ss.set(OUT_KEY, String(Date.now()));
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    startOver();
  }

  // 按「上一頁」時，瀏覽器會把離開前的畫面原封不動叫回來。離開後登出過、換過人或登入過期，就不能再給人看
  let leftAs = null;
  window.addEventListener('pagehide', () => { leftAs = [ss.get(TOKEN_KEY), ss.get(OUT_KEY)]; });
  window.addEventListener('pageshow', () => { // leftAs 有值＝離開過又回來（第一次打開是空的）
    if (leftAs && (getToken() !== leftAs[0] || ss.get(OUT_KEY) !== leftAs[1])) startOver();
    else {
      if (leftAs) ss.del(KEEP_KEY); // 畫面原封不動回來了，記下來的那份用不到；留著的話，下次會叫回舊的草稿
      checkNew();
    }
  });

  // ---------- 上線後，還開著的舊分頁自己換成新版 ----------
  // 打開網頁、或切回這個分頁時，看線上是不是出了新版。沒在忙就重新整理；在忙就在最下面放一條提示，讓他自己按。
  // VER＝這支程式的版本，和五個 html 的 ?v= 一起換（tests/refresh.test.js 會檢查）。寫在程式裡，不看網址上的 ?v=：
  // GitHub 的暫存不分 ?v=，剛上線時可能是新的網頁配到舊的程式，那樣還是要再更新一次
  const VER = '20261231a';
  const TRY_KEY = 'gb_ver_try_' + location.pathname; // 這一頁為了哪一版、什麼時候自動重新整理過（每一頁的暫存各自不同）
  const AGAIN = 10 * 60e3; // 同一版 10 分鐘內只自動重來一次（GitHub 的網頁最多暫存 10 分鐘）
  const KEEP_KEY = 'gb_keep_' + PAGE;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // 各頁自己登記。unsaved＝更新後會不見的東西（回傳要說的話，空字串＝沒有）；hold＝事情做到一半，先不要自動更新；keep＝更新後要回到哪裡
  // expired＝要重新登入時怎麼回到登入頁：不管是哪一個動作，都由 api 叫它（沒登記的頁，自己看錯誤代碼 AUTH）
  // safe＝打到一半的都會由 keep 記下來，可以整頁跳去登入；lost＝剛剛沒存到、登入後要再說一次的
  const page = { unsaved: () => '', hold: () => false, keep: () => null, safe: () => false, lost: () => '', expired: null };
  let newer = ''; // 線上的新版本，空字串＝沒有
  let checking = false;
  let checkedAt = 0;
  let touched = 0; // 上次按、打字、捲動的時間
  const typed = new Set(); // 打過字的格子
  ['pointerdown', 'keydown', 'wheel', 'input', 'change'].forEach((k) => document.addEventListener(k, () => { touched = Date.now(); }, { capture: true, passive: true }));
  document.addEventListener('input', (e) => {
    typed.forEach((x) => { if (!x.isConnected) typed.delete(x); });
    if (/^(textarea|text|search|tel|email|date)$/.test(e.target.type)) typed.add(e.target); // 勾選和選單不算
  }, true);
  document.addEventListener('visibilitychange', () => checkNew());

  const typing = (search) => Array.from(typed).some((x) => x.isConnected && x.value && (search || x.type !== 'search'));
  const unsaved = () => page.unsaved() || (typing() ? '打到一半的內容會不見。' : '');
  // 正在登入 Google（焦點在 Google 的框裡）、開著視窗或對話、還沒看到的錯誤、還能按「復原」：都先不要動
  const inUse = () => writing > 0 || !!unsaved() || typing(true) || page.hold()
    || !!document.querySelector('.sheet-bg, .img-view, .cv-bg, .toast.error, .toast button') || (document.activeElement || {}).tagName === 'IFRAME';

  /** 線上現在是哪一版；沒有網路、看不懂就回傳空字串 */
  async function liveVersion() {
    let timer;
    try {
      const stop = new AbortController();
      timer = setTimeout(() => stop.abort(), 8000);
      // reload＝不看瀏覽器的暫存，而且把暫存換成新的，等一下重新整理才會拿到新版
      const r = await fetch(location.href.split('#')[0], { cache: 'reload', credentials: 'omit', signal: stop.signal });
      const m = r.ok && (await r.text()).match(/assets\/common\.js\?v=([\w.-]+)/);
      return m ? m[1] : '';
    } catch (e) { return ''; } finally { clearTimeout(timer); }
  }

  const tries = () => { try { return JSON.parse(ss.get(TRY_KEY)) || {}; } catch (e) { return {}; } };
  /** 記下來才能自動重來。記不住（儲存空間被封鎖）就回傳 false，不然會一直重來 */
  function markTry(v) {
    const s = JSON.stringify(Object.assign(tries(), { [v]: Date.now() }));
    ss.set(TRY_KEY, s);
    try { return window.sessionStorage.getItem(TRY_KEY) === s; } catch (e) { return false; }
  }

  async function checkNew() {
    const at = Date.now();
    if (leaving || document.hidden || checking || (!newer && at - checkedAt < 30e3)) return;
    checking = true;
    try {
      checkedAt = at;
      // 等 1 秒：剛從 Google 登入、選檔案回來的，結果會晚一點點才到
      const [v] = await Promise.all([liveVersion(), wait(1000)]);
      if (!v) return; // 連不上：就算知道有新版也先不動，重新整理會變成「沒有網路」的畫面
      newer = v === VER ? '' : v;
      const bar = document.querySelector('.new-ver');
      if (!newer && bar) bar.remove(); // 線上退回這一版了
      if (!newer || document.hidden || Date.now() - (tries()[newer] || 0) < AGAIN) return;
      if (touched > at - 2000 || inUse() || !markTry(newer)) { showNewBar(); return; }
      keepPlace();
      location.reload();
    } finally { checking = false; }
  }

  function keepPlace() { const k = page.keep(); if (k) ss.set(KEEP_KEY, JSON.stringify(k)); }
  /** 更新前在哪裡（只拿得到一次） */
  function kept() {
    let k = null;
    try { k = JSON.parse(ss.get(KEEP_KEY)); } catch (e) { /* 看不懂就從頭開始 */ }
    ss.del(KEEP_KEY);
    return k || {};
  }

  function showNewBar() {
    if (document.querySelector('.new-ver')) return;
    document.body.appendChild(h('div', { class: 'new-ver', role: 'status' }, h('span', null, '網頁有新版本，忙完再按'),
      h('button', { type: 'button', onclick: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        const v = await liveVersion();
        btn.disabled = false;
        if (!v) { tell('現在連不上網路，等一下再按「更新」。'); return; }
        if (writing) { tell('還在儲存，請等幾秒再按「更新」。'); return; }
        const lose = unsaved();
        if (lose && !(await ask('現在更新，' + lose, '更新', false, false, '等一下'))) return;
        keepPlace();
        startOver();
      } }, '更新')));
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

  /**
   * 登入頁最上面的動畫：一滴水落下（79 彈性落下）→ 水波散開（225 同心圓擴散）→ 小島浮起來。
   * 只播一次、約 1 秒；播的時候下面的按鈕就能按。
   */
  function loginScene() {
    const el = h('div', { class: 'ls' + once('login-scene'), 'aria-hidden': 'true' });
    el.innerHTML = '<svg viewBox="0 0 320 132">' + // 固定的圖，沒有放任何使用者的字
      '<g class="ls-w"><ellipse cx="160" cy="108" rx="92" ry="15"/><ellipse cx="160" cy="108" rx="124" ry="21"/><ellipse cx="160" cy="108" rx="152" ry="24"/></g>' +
      '<g class="ls-i"><path d="M88 110c10-24 40-36 72-36s62 12 72 36c-20 9-124 9-144 0z" class="ls-land"/><path d="M103 93c14-12 34-19 57-19s43 7 57 19c-16-5-31 2-45-1s-22 4-35 0-22-3-34 1z" class="ls-grass"/>' +
      '<path d="M149 78l4-42h14l4 42z" class="ls-t"/><path d="M151.4 54h17.2l1.2 12h-19.6z" class="ls-s"/><path d="M149 36h22M153 36v-9h14v9M150 27l10-9 10 9z" class="ls-r"/></g>' +
      '<path class="ls-d" d="M160 60s-13 17-13 25a13 13 0 0 0 26 0c0-8-13-25-13-25z"/></svg>';
    return el;
  }

  /** 動畫出處：網站的動畫參考 Hannah 整理的素材（程式註解裡的編號就是那邊的編號），作者請大家標註。放在各團進度頁、客人訂單頁的最下面 */
  const credit = () => ['動畫參考 ', h('a', { href: 'https://motion.kittenjam.com/', target: '_blank', rel: 'noopener noreferrer' }, "Hannah's Motion Library")];

  /** 試用版的「選擇帳戶」：正式版按下去是 Google 自己的畫面，所以長得像、但不收密碼 */
  function mockChooser(tries, go) {
    const input = h('input', { type: 'email', placeholder: '別的 Email', 'aria-label': '用別的 Email 試' });
    const close = () => { bg.remove(); document.removeEventListener('keydown', esc); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    const pick = (email) => { if (go(email)) close(); };
    const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) close(); } },
      h('div', { class: 'sheet g-pick', role: 'dialog', 'aria-label': '選擇帳戶' },
        h('div', { class: 'row' }, h('h2', { class: 'grow' }, '選擇帳戶'), h('button', { class: 'btn icon', type: 'button', 'aria-label': '關閉', onclick: close }, '✕')),
        h('p', { class: 'fine' }, '試用版的假畫面。正式版這裡是 Google，會列出手機上登入過的帳號。'),
        tries.map((s) => h('button', { class: 'g-acc', type: 'button', onclick: () => pick(s.email) },
          h('span', { class: 'g-av', 'aria-hidden': 'true' }, s.email[0].toUpperCase()), h('span', { class: 'grow' }, h('b', null, s.label), h('small', null, s.email)))),
        h('form', { onsubmit: (e) => { e.preventDefault(); pick(input.value); } }, input, h('button', { class: 'btn', type: 'submit' }, '用這個'))));
    document.body.appendChild(bg);
    document.addEventListener('keydown', esc);
    bg.querySelector('.g-acc, input').focus();
  }

  /** 和 Google 給的黑色按鈕長得一樣 */
  function googleBtn(onclick) {
    const g = h('span', { 'aria-hidden': 'true' });
    g.innerHTML = '<svg viewBox="0 0 48 48" width="20" height="20">' + // 固定的圖，沒有放任何使用者的字
      '<path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>' +
      '<path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>' +
      '<path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>' +
      '<path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
    return h('div', { class: 'signin-btn' }, h('button', { class: 'g-btn', type: 'button', onclick }, g, '使用 Google 帳戶登入'));
  }

  /** 整頁跳走會不見的東西（空字串＝沒有） */
  const loseByLeaving = () => (writing ? '剛剛按的可能沒有存到。' : page.safe() ? '' : unsaved());
  /** 有東西會不見：先用跳出視窗的，整頁的放在「登入不了」裡 */
  const fullPage = () => IOS && !loseByLeaving();

  /** 「登入不了？」：給他另一種登入方式。打開才載入 */
  function signInHelp(onSignedIn, opts) {
    const full = !fullPage(); // 上面那顆不是整頁的，這裡就給整頁的
    const lose = full ? loseByLeaving() : '';
    const box = h('div', { class: 'lg-alt' });
    const el = h('details', { class: 'lg-more' }, h('summary', null, '登入不了，或畫面空白？'), h('div', null,
      h('ol', null,
        h('li', null, full || MOCK ? '關掉空白的那一頁，回到這裡' : '按「上一頁」，回到這裡'),
        h('li', null, '改按下面這顆登入')),
      lose ? h('p', { class: 'lg-err' }, '按下去，' + lose) : null,
      box,
      h('p', null, '還是不行，換瀏覽器或用電腦打開。')));
    el.addEventListener('toggle', () => {
      if (!el.open || box.firstChild) return;
      if (full && !MOCK) box.appendChild(googleBtn(goGoogle));
      else renderPopup(box, onSignedIn, Object.assign({}, opts, { more: true }));
    });
    return el;
  }

  /** 在 container 畫出登入按鈕；登入成功後呼叫 onSignedIn() */
  function renderSignIn(container, onSignedIn, opts = {}) {
    if (!MOCK && CFG.GOOGLE_CLIENT_ID && fullPage()) { clear(container).appendChild(googleBtn(goGoogle)); return; }
    renderPopup(container, onSignedIn, opts);
  }

  /** 跳出視窗的登入（電腦、安卓）。more＝「登入不了」裡的那顆：不要自動登入 */
  function renderPopup(container, onSignedIn, opts = {}) {
    clear(container);
    if (MOCK) {
      const go = (email) => {
        email = String(email || '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { toast('請輸入 email', true); return false; }
        ss.set(TOKEN_KEY, 'mock:' + email);
        onSignedIn();
        return true;
      };
      const filled = opts.forBuyer ? ls.get('gb_mock_form') : ''; // 剛剛在試用表單填單的帳號，放第一個
      const tries = (filled ? [{ label: '剛剛填表單的帳號', email: filled }] : []).concat(opts.mockSuggestions || []);
      container.append(googleBtn(() => mockChooser(tries, go)));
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
        auto_select: !opts.more && !ss.get(OUT_KEY), // 按過登出：不要又自動登入回去
        cancel_on_tap_outside: false,
        use_fedcm_for_prompt: true,
      });
      if (ss.get(OUT_KEY)) google.accounts.id.disableAutoSelect(); // 登出那時 Google 的程式可能還沒載入，這裡補做
      clear(btn);
      google.accounts.id.renderButton(btn, { theme: 'filled_black', size: 'large', text: 'signin_with', shape: 'pill', locale: 'zh-TW', width: Math.min(320, Math.max(220, container.clientWidth || 280)) });
      if (!opts.more) google.accounts.id.prompt();
    }).catch((e) => { clear(btn).appendChild(h('p', null, e.message)); });
  }

  // ---------- 有問題找誰（「設定」的「聯絡方式」）：信箱不寫在公開的網頁檔裡，從後端拿，這支手機記著 ----------
  const MAIL = /[^\s@：:（(]+@[^\s@]+\.[A-Za-z]{2,}/;
  const contact = () => String(ls.get('gb_contact') || '').trim();
  const adminMail = () => (contact().match(MAIL) || [''])[0];
  const askAdmin = () => (adminMail() ? '寄信給系統管理者 ' + adminMail() : '聯絡系統管理者' + (contact() ? '（' + contact() + '）' : '')); // 和 Code.gs 的 askAdmin_ 一樣
  const mailTo = (subject, body) => 'mailto:' + adminMail() + '?subject=' + encodeURIComponent(subject) + (body ? '&body=' + encodeURIComponent(body) : '');

  // ---------- 呼叫後端 ----------
  // 只拿資料的動作；其他都算「正在儲存」，登出前要先問
  const READS = /^(adminList|shipList|myOrders|lookup|contact|board|previewAs|getImage|messages|log|checkStore|checkStores|checkPhone|backupList|backupCompare|backupRead|testGroups)$/;
  let writing = 0;
  async function api(action, payload, open) {
    const at = era;
    const saving = !READS.test(action);
    let res;
    let err;
    if (saving) writing++;
    try { res = await call(action, payload, open); } catch (e) { err = e; }
    const over = !!err && err.code === 'AUTH' && !!page.expired;
    if (over) await wait(0); // 有些按鈕先改畫面再等後端：讓那一步先做完。同時有別的也沒存到，還算「正在存」，才會一起說明
    if (saving) writing--;
    if (at !== era) return new Promise(() => {}); // 等的時候回到登入頁了：不回答，等它的那件事就停在這裡
    if (over) { page.expired(err, { action, saving, payload: payload || {} }); return new Promise(() => {}); }
    if (err) throw err;
    return res;
  }
  // open = true：不用登入的查詢（電話＋末五碼）
  async function call(action, payload, open) {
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
        throw new Error('伺服器回應不正確，請稍後再試；一直這樣請' + askAdmin()); // 例：Google 用量超過時回傳的是網頁，不是資料
      }
    }
    if (!res.ok) {
      const e = new Error(res.message || '發生錯誤');
      e.code = res.error;
      if (res.error === 'AUTH' && ss.get(TOKEN_KEY) === token) ss.del(TOKEN_KEY); // 晚回來的，可能已經重新登入了：不要把新的登入刪掉
      throw e;
    }
    const c = res.settings ? res.settings.contact : res.contact;
    if (c !== undefined) ls.set('gb_contact', String(c || ''));
    return res;
  }

  function resetDemo() {
    ls.del(window.MockAPI.KEY);
    try { sessionStorage.clear(); } catch (e) { /* ignore */ }
    if (DEMO_USER) ss.set(TOKEN_KEY, 'mock:' + DEMO_USER);
    location.reload();
  }

  // 試用版：直接以示範帳號登入，不用打 email（按過登出就停在登入頁）
  if (MOCK && DEMO_USER && !ss.get(TOKEN_KEY) && !ss.get(OUT_KEY)) ss.set(TOKEN_KEY, 'mock:' + DEMO_USER);

  function mockBanner() {
    if (!MOCK || CFG.DEMO_HIDE_BANNER) return;
    document.body.prepend(h('div', { class: 'banner' },
      '預覽模式・假資料',
      h('button', { onclick: () => { GB.resetDemo(); } }, '重設')));
  }

  /** 標籤倒數（團主後台和出貨幫手頁一樣）。lab＝ship.label() 的結果 */
  function labelBar(lab, helper) {
    return h('div', { class: 'lab-t' + (lab.over ? ' over' : lab.soon ? ' soon' : ''), role: 'status' },
      h('b', null, lab.over ? '⚠ 標籤過期了' : (lab.soon ? '⏰ ' : '⏱ ') + '標籤' + lab.rest),
      h('span', null, lab.over ? lab.until + ' 到期。' + (helper ? '先不要寄，等團主重印再重新貼' : '到全家機台重印，再請出貨幫手重新貼') : lab.until + ' 前要到全家櫃檯交寄，過期要重印'));
  }

  // 社群通關碼：誰還要輸入。規則和 Code.gs 的 codeEarly_、codeNeed_ 一樣（tests/joincode.test.js 會比對）；g＝{ on, product, since }
  const gate = (() => {
    const isTime = (t) => { const m = String(t).match(/^(\d{4}-\d\d-\d\d) ([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/); const d = m && new Date(m[1] + 'T00:00:00Z'); return !!m && !isNaN(d) && d.toISOString().slice(0, 10) === m[1]; };
    // 開始以前就下單的。也看匯入時間：之後改表單，表單時間會變晚
    const early = (o, g) => [o.formTime, o.importedAt].some((t) => isTime(t) && String(t) < g.since);
    const typed = (o) => /^本人輸入/.test(String(o.joinOk || ''));
    /** 還要輸入的訂單編號（Set）。同一個人（Email 或手機一樣）在這一團以前買過、或別筆輸入過，都不用 */
    function need(rows, g) {
      if (!g || !g.on) return new Set();
      const same = rows.filter((o) => o.orderId && o.product === g.product);
      const pass = new Set();
      same.forEach((o) => { if (typed(o) || early(o, g)) [normEmail(o.email), normPhone(o.phone)].filter(Boolean).forEach((k) => pass.add(k)); });
      return new Set(same.filter((o) => !String(o.joinOk || '') && !early(o, g) && !pass.has(normEmail(o.email)) && !pass.has(normPhone(o.phone))).map((o) => o.orderId));
    }
    /** 後台顯示用：'typed' 本人輸入｜'pass' 團主放行｜'need' 還沒輸入｜'free' 以前買過，不用｜'' 不是這一團 */
    const state = (o, g, set) => (!g || !g.on || o.product !== g.product ? '' : typed(o) ? 'typed' : String(o.joinOk || '') ? 'pass' : set.has(o.orderId) ? 'need' : 'free');
    return { early, need, state, at: (o) => String(o.joinOk || '').split('｜')[1] || '' };
  })();

  window.GB = { gate, page, kept, labelBar, askSent, CFG, MOCK, DEMO_USER, PREVIEW_AS, h, clear, drop, thumb, toast, money, ask, tell, storeCheck, normPhone, normEmail, wish, phoneBad, phoneOk, ship, icon, once, doneMark, maskName, pile, msgState, imagePicker, chatImage, imgCache, ls, ss, resetDemo, inApp, handleInAppBrowser, loginScene, credit, renderSignIn, signInHelp, signInNote, lostBefore, leaving, getToken, forget, saving: () => writing > 0, signOut, askAdmin, adminMail, mailTo, api, mockBanner, decodeJwt };
})();
