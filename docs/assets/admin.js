// 團主後台：① 對帳 → ② 好賣+ → ③ 出貨
(function () {
  'use strict';
  const { h, clear, toast, money } = window.GB;
  const $ = (s) => document.querySelector(s);

  if (GB.handleInAppBrowser()) return;
  GB.mockBanner();
  $('#brand').prepend(GB.drop());

  const PAGE = 40;
  const S = {
    fields: [], rows: [], byId: new Map(), products: [], pay: [], ship: [], user: '',
    lastSync: null, lastReport: null,
    product: '', view: 'pay', q: { pay: '', hm: '', ship: '', all: '', todo: '', closed: '' }, limit: PAGE,
  };
  const EDIT_KEYS = ['payStatus', 'shipStatus', 'noteCustomer', 'noteInternal', 'email', 'changed', 'haomaiNo'];

  // ---------- 階段判斷 ----------
  const closed = (o) => o.payStatus === '已取消' || o.payStatus === '已退款';
  const ok = (o) => o.payStatus === '下單成功';
  const STAGE = {
    pay: (o) => o.payStatus === '待對帳' || o.payStatus === '未匯款',
    hm: (o) => ok(o) && o.shipStatus === '請到好賣+下單',
    hmWait: (o) => ok(o) && o.shipStatus === '等開好賣+',
    ship: (o) => ok(o) && o.shipStatus === '已在好賣+下單',
    shipped: (o) => o.shipStatus === '已出貨',
    todo: (o) => !closed(o) && (o.payStatus === '金額有誤' || o.changed === '是' || o.sourceMissing === '是' || o.shipStatus === '缺貨'),
  };
  function stageText(o) {
    if (closed(o)) return [o.payStatus, 'gray'];
    if (o.payStatus === '金額有誤') return ['金額有誤', 'red'];
    if (o.payStatus === '未匯款') return ['沒填後五碼', 'gray'];
    if (o.payStatus === '待對帳') return ['待對帳', 'b'];
    return ({
      '等開好賣+': ['下單成功・等好賣+', 'green'], '請到好賣+下單': ['等他在好賣+下單', 'o'], '已在好賣+下單': ['待出貨', 'o'],
      已出貨: ['已出貨', 'green'], 缺貨: ['缺貨', 'red'],
    })[o.shipStatus] || [o.shipStatus, 'gray'];
  }

  // ============ 登入與載入 ============
  const root = $('#root');
  const CONSUMER_URL = GB.CFG.DEMO_USERS ? 'consumer.html' : './';
  $('#consumerLink').setAttribute('href', CONSUMER_URL);
  const topBtns = (show) => ['#syncBtn', '#consumerLink', '#logoutBtn'].forEach((s) => $(s).classList.toggle('hidden', !show));

  // 不是團主的人登入：帶他去查自己的訂單（登入狀態保留，到消費者頁不用再登入一次）
  function showNotAdmin() {
    topBtns(false);
    clear(root).appendChild(h('div', { class: 'card signin' },
      GB.drop('drop-big'),
      h('h2', null, '這個帳號不是團主'),
      h('a', { class: 'btn go big full', href: CONSUMER_URL }, '查我的訂單 ›'),
      h('button', { class: 'btn ghost', style: 'margin-top:12px', onclick: () => { GB.signOut(); showSignIn(); } }, '換帳號登入')));
  }

  function showSignIn(msg) {
    topBtns(false);
    clear(root);
    const box = h('div');
    root.appendChild(h('div', { class: 'card signin' },
      GB.drop('drop-big'),
      h('h2', null, '團主登入'),
      msg ? h('p', { class: 'fine' }, msg) : null,
      box,
      h('p', { class: 'fine', style: 'margin-top:16px' }, '不是團主？', h('a', { href: CONSUMER_URL }, '查我的訂單 ›'))));
    GB.renderSignIn(box, loadAll, { mockDefault: 'admin@demo.tw', mockSuggestions: [{ label: '團主帳號 admin@demo.tw', email: 'admin@demo.tw' }] });
  }

  async function loadAll(keepView) {
    if (!keepView) clear(root).appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '載入中'));
    let res;
    try {
      res = await GB.api('adminList');
    } catch (e) {
      if (e.code === 'FORBIDDEN') return showNotAdmin();
      if (e.code === 'AUTH') return showSignIn(e.message);
      clear(root).appendChild(h('div', { class: 'card done-state' }, h('div', { class: 'big' }, '載入失敗'), h('p', null, e.message),
        h('button', { class: 'btn go', onclick: () => loadAll() }, '再試一次')));
      return;
    }
    S.fields = res.fields; S.products = res.products.filter((p) => p.enabled !== false);
    S.pay = res.payStatus; S.ship = res.shipStatus; S.user = res.user; S.lastSync = res.lastSync;
    S.rows = res.rows.map(toObj);
    setMsgs(res.messages || []);
    reindex();
    topBtns(true);
    render();
  }

  function toObj(arr) { const o = {}; S.fields.forEach((f, i) => { o[f] = arr[i]; }); return o; }
  function reindex() { S.byId = new Map(S.rows.map((o, i) => [o.orderId, i])); }
  function get(id) { const i = S.byId.get(id); return i === undefined ? null : S.rows[i]; }
  function pname(code) { const p = S.products.find((x) => x.code === code); return p ? p.name : code; }
  function mine() { return S.rows.filter((o) => !S.product || o.product === S.product); }

  // ============ 儲存（含復原）============
  function change(o, fields) {
    const f = {};
    Object.keys(fields).forEach((k) => { if (String(o[k]) !== String(fields[k])) f[k] = fields[k]; });
    return { orderId: o.orderId, version: o.version, fields: f };
  }

  // 對帳狀態決定好賣+／出貨能走到哪（和後端 linkedShip_ 一樣）：下單成功要等這團貼好賣+連結，才到「請到好賣+下單」
  function linkedShip(pay, ship, product) {
    const p = S.products.find((x) => x.code === product);
    if (pay === '下單成功') return ship === '等開好賣+' && p && p.haomaiUrl ? '請到好賣+下單' : ship;
    return ship === '請到好賣+下單' ? '等開好賣+' : ship;
  }

  // 按下去畫面先改好，背景依序送出；送不出去就還原、重新載入並說明
  const queue = [];
  let pumping = false;
  function save(changes) {
    changes = changes.filter((c) => Object.keys(c.fields).length);
    changes.forEach((c) => {
      const o = get(c.orderId);
      if (!o) return;
      Object.assign(o, c.fields);
      if (c.fields.shipStatus === undefined) o.shipStatus = linkedShip(o.payStatus, o.shipStatus, o.product);
    });
    if (changes.length) { queue.push(changes); pump(); }
    return Promise.resolve(true);
  }
  function saveState(text) {
    const el = $('#saveState');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('hidden', !text);
  }
  async function pump() {
    if (pumping) return;
    pumping = true;
    saveState('儲存中…');
    while (queue.length) {
      // 版本用畫面上最新的（前一筆送完會更新），別人剛改過才會被擋
      const payload = queue[0].map((c) => ({ orderId: c.orderId, version: (get(c.orderId) || {}).version, fields: c.fields }));
      let res = null;
      let err = null;
      try { res = await GB.api('update', { changes: payload }); } catch (e) { err = e; }
      if (!err && res.results.some((r) => !r.ok)) {
        err = { message: res.results.some((r) => r.reason === 'NOT_PAID') ? '要先對帳成功，才能改好賣+／出貨' : '有人剛改過這筆' };
      }
      if (err) {
        queue.length = 0;
        pumping = false;
        saveState('');
        if (err.code === 'AUTH') { showSignIn(err.message); return; }
        toast('沒有存到：' + err.message + '，已重新載入', true);
        await loadAll(true);
        return;
      }
      queue.shift();
      let differs = false;
      res.rows.forEach((arr) => {
        const srv = toObj(arr);
        const i = S.byId.get(srv.orderId);
        if (i === undefined) return;
        const cur = S.rows[i];
        if (queue.some((q) => q.some((c) => c.orderId === srv.orderId))) { cur.version = srv.version; return; }
        if (cur.payStatus !== srv.payStatus || cur.shipStatus !== srv.shipStatus) differs = true;
        Object.assign(cur, srv); // 同一個物件：打開中的詳細資料也拿得到新版本
      });
      if (differs) render();
    }
    pumping = false;
    saveState('✓ 已儲存');
    setTimeout(() => { if (!pumping) saveState(''); }, 2000);
  }
  window.addEventListener('beforeunload', (e) => { if (queue.length) { e.preventDefault(); e.returnValue = ''; } });

  /** 改一筆，畫面上提供「復原」 */
  async function act(o, fields, msg) {
    const before = Object.assign({}, o);
    if (!(await save([change(o, fields)]))) return;
    const after = get(o.orderId);
    const undo = {};
    EDIT_KEYS.forEach((k) => { if (String(before[k]) !== String(after[k])) undo[k] = before[k]; });
    const typed = S.view !== 'todo' && S.view !== 'all' && S.q[S.view];
    if (typed) S.q[S.view] = ''; // 對完一筆就清空，直接輸入下一筆
    render();
    if (typed) { const s = root.querySelector('.search input'); if (s) s.focus(); }
    toast(msg, false, {
      label: '復原',
      fn: async () => { if (await save([change(get(o.orderId), undo)])) { render(); toast('已復原'); } },
    });
  }

  // ============ 畫面 ============
  let body; // 會隨操作更新的區塊（搜尋框以外）
  let doneBox = null; // ① 對帳的「✓ 已對好帳」，放在「找人」上方，搜尋時一起更新

  function render() {
    clear(root);
    const all = mine();
    const count = (fn) => all.filter((o) => !closed(o) && fn(o)).length;

    root.appendChild(h('div', { class: 'prod-tabs', role: 'tablist' },
      [{ code: '', name: '全部' }].concat(S.products).map((p) => h('button', {
        class: S.product === p.code ? 'on' : '', role: 'tab', 'aria-selected': S.product === p.code ? 'true' : 'false',
        onclick: () => { S.product = p.code; S.limit = PAGE; render(); },
      }, p.name))));

    const blocked = syncProblems();
    const todoN = count(STAGE.todo) + blocked.length + questions().length;
    if (todoN) {
      root.appendChild(h('button', { class: 'alert', onclick: () => go('todo') },
        h('span', null, '⚠ ' + todoN + ' 筆要處理'), '›'));
    }

    const tile = (view, n, t, c) => h('button', {
      class: 'step' + (S.view === view ? ' on' : '') + (c ? '' : ' zero'), onclick: () => go(view),
    }, h('div', { class: 'n' }, n), h('div', { class: 't' }, t), h('div', { class: 'c' }, c));
    root.appendChild(h('div', { class: 'steps' },
      tile('pay', '1', '對帳', count(STAGE.pay)),
      tile('hm', '2', '好賣+', count(STAGE.hm)),
      tile('ship', '3', '出貨', count(STAGE.ship))));
    doneBox = S.view === 'pay' ? h('div', { class: 'done-box' }) : null;
    if (doneBox) root.appendChild(doneBox);
    const closedN = all.filter(closed).length;
    root.appendChild(h('div', { class: 'findall' },
      h('button', { class: 'btn' + (S.view === 'all' ? ' on' : ''), onclick: () => go('all') }, '👤 找人・看他的全部訂單'),
      h('button', { class: 'btn closed-btn' + (S.view === 'closed' ? ' on' : ''), onclick: () => go('closed') }, '🚫 已取消（' + closedN + '）')));

    const view = S.view;
    if (view === 'hm') root.appendChild(haomaiPanel());
    if (view !== 'todo') root.appendChild(searchBox(view));
    body = h('div');
    root.appendChild(body);
    renderBody();
  }

  function go(view) { S.view = view; S.limit = PAGE; render(); window.scrollTo(0, 0); }

  function searchBox(view) {
    const ph = { pay: '輸入後五碼或脆／LINE 帳號', hm: '好賣+訂單編號、姓名或電話', ship: '姓名、電話或脆帳號', all: '姓名、電話、後五碼、脆帳號或 Email', closed: '姓名、電話、後五碼或脆帳號' }[view];
    const input = h('input', {
      type: 'search', placeholder: ph, value: S.q[view], 'aria-label': '搜尋',
      inputmode: 'search', autocomplete: 'off',
      oninput: (e) => { S.q[view] = e.target.value; S.limit = PAGE; renderBody(); },
    });
    return h('label', { class: 'search' }, '🔍', input,
      h('button', { class: 'x', 'aria-label': '清除', onclick: (e) => { e.preventDefault(); S.q[view] = ''; input.value = ''; renderBody(); input.focus(); } }, '✕'));
  }

  function matches(o, q) {
    q = q.trim().toLowerCase();
    if (!q) return true;
    return [o.payLast5, o.name, o.phone, o.email, o.rawEmail, o.orderId, o.social, o.store, o.haomaiNo].join(' ').toLowerCase().includes(q);
  }

  function renderBody() {
    if (!body) return;
    clear(body);
    // 重新算上方數字
    const all = mine();
    const count = (fn) => all.filter((o) => !closed(o) && fn(o)).length;
    root.querySelectorAll('.step .c').forEach((el, i) => {
      const n = count([STAGE.pay, STAGE.hm, STAGE.ship][i]);
      el.textContent = n;
      el.parentElement.classList.toggle('zero', !n);
    });
    PID = personIds();
    SAME = new Map();
    S.rows.forEach((o) => { if (!closed(o)) { const k = PID.get(o.orderId) + '|' + o.product; SAME.set(k, (SAME.get(k) || 0) + 1); } });
    ({ pay: viewPay, hm: viewHm, ship: viewShip, all: viewAll, todo: viewTodo, closed: viewClosed })[S.view]();
  }

  // ---------- 同一個人 ----------
  // Email 或電話其中一個相同就算同一個人（留了不同 Email、但手機一樣的也會連在一起）
  let PID = new Map();
  let SAME = new Map();
  function personIds() {
    const parent = new Map();
    const find = (x) => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
    const add = (x) => { if (!parent.has(x)) parent.set(x, x); };
    const join = (a, b) => { add(a); add(b); const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb); };
    S.rows.forEach((o) => {
      const me = 'id:' + o.orderId;
      add(me);
      const em = String(o.email || '').trim().toLowerCase();
      const ph = String(o.phone || '').replace(/\D/g, '');
      if (em) join(me, 'em:' + em);
      if (ph.length >= 8) join(me, 'tel:' + ph);
    });
    const id = new Map();
    S.rows.forEach((o) => id.set(o.orderId, find('id:' + o.orderId)));
    return id;
  }
  const sameCount = (o) => (closed(o) ? 0 : SAME.get(PID.get(o.orderId) + '|' + o.product) || 0);
  function showPerson(o) {
    S.q.all = o.phone || o.email || o.name || o.orderId;
    go('all');
  }

  // ---------- 訂單卡片 ----------
  function card(o, opt) {
    const q = S.q[S.view].trim();
    let key;
    if (opt.key === 'last5') {
      key = o.payLast5 ? h('div', { class: 'key mono' }, hl(o.payLast5, q)) : h('div', { class: 'key none' }, '沒填後五碼');
    } else if (opt.key === 'haomai') {
      key = h('div', { class: 'key mono' }, hl(o.haomaiNo, q));
    } else {
      key = h('div', { class: 'key name' }, hl(o.name || '（沒填姓名）', q));
    }
    const what = [S.product ? '' : pname(o.product), o.variant, o.qty > 1 ? '×' + o.qty : ''].filter(Boolean).join(' ');
    const who = [o.name, o.social ? '@' + o.social : ''].filter(Boolean).join(' ');
    const info = opt.key === 'last5' || opt.key === 'haomai'
      ? [who, what]
      : [o.social ? '@' + o.social : o.phone, what, opt.key === 'name+5' && o.payLast5 ? '後五碼 ' + o.payLast5 : '', o.haomaiNo ? '好賣+ ' + o.haomaiNo : ''];
    const payView = opt.key === 'last5' && o.expected !== '' && o.expected !== undefined;
    const flags = (opt.flags || []).slice();
    if (payView && String(o.amountCheck).indexOf('不符') === 0) flags.push(h('span', { class: 'pill red' }, '他填 ' + money(o.payAmount)));
    if (waiting(o)) flags.push(h('button', { class: 'pill b same', type: 'button', onclick: () => openDetail(o.orderId) }, '💬 等你回覆 ›'));
    const same = sameCount(o);
    if (same > 1) flags.push(h('button', { class: 'pill o same', type: 'button', onclick: () => showPerson(o) }, '同團共 ' + same + ' 筆 ›'));
    return h('div', { class: 'card oc' + (opt.dim ? ' dim' : '') },
      h('div', { class: 'top' }, key, h('div', { class: 'amt' }, payView ? [h('span', { class: 'amt-tag' }, '應匯'), money(o.expected)] : money(o.amount))),
      h('div', { class: 'info' }, hl(info.filter(Boolean).join('・'), q)),
      flags.length ? h('div', { class: 'flags' }, flags) : null,
      payView && o.payRaw ? h('div', { class: 'fine raw' }, o.payRaw) : null,
      o.buyerNote && opt.key === 'last5' ? h('div', { class: 'fine raw' }, '💬 ' + o.buyerNote) : null,
      o.noteCustomer && opt.showNote ? h('div', { class: 'note' }, o.noteCustomer) : null,
      h('div', { class: 'acts' },
        (opt.actions || []).map(([label, cls, fn]) => h('button', { class: 'btn ' + cls, onclick: fn }, label)),
        h('button', { class: 'btn icon', 'aria-label': '詳細資料', title: '詳細資料', onclick: () => openDetail(o.orderId) }, '⋯')));
  }

  function hl(text, q) {
    text = String(text);
    if (!q) return text;
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return text;
    return [text.slice(0, i), h('mark', null, text.slice(i, i + q.length)), text.slice(i + q.length)];
  }

  function list(rows, opt, emptyMsg) {
    if (!rows.length) {
      body.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, emptyMsg)));
      return;
    }
    rows.slice(0, S.limit).forEach((o) => body.appendChild(card(o, typeof opt === 'function' ? opt(o) : opt)));
    if (rows.length > S.limit) {
      body.appendChild(h('button', { class: 'btn showmore', onclick: () => { S.limit += PAGE; renderBody(); } }, '再看 ' + Math.min(PAGE, rows.length - S.limit) + ' 筆'));
    }
  }

  function more(title, rows, opt, open, emptyText, target) {
    const box = target || body;
    if (!rows.length) {
      if (!emptyText) return null;
      const d0 = h('details', { class: 'more' }, h('summary', null, title + '（0）'), h('div', { class: 'fine pad' }, emptyText));
      box.appendChild(d0);
      return d0;
    }
    const d = h('details', { class: 'more', open: !!open }, h('summary', null, title + '（' + rows.length + '）'));
    rows.slice(0, 200).forEach((o) => d.appendChild(card(o, typeof opt === 'function' ? opt(o) : opt)));
    box.appendChild(d);
    return d;
  }

  const byTime = (a, b) => String(a.formTime).localeCompare(String(b.formTime));
  function pick(fn) {
    const q = S.q[S.view];
    return mine().filter((o) => !closed(o) && fn(o) && matches(o, q)).sort(byTime);
  }

  // ---------- 已取消／已退款 ----------
  // 最近取消的排前面；可以恢復（有後五碼回到待對帳，沒有就回到沒填後五碼），或標成已退款
  function viewClosed() {
    const q = S.q.closed;
    const rows = mine().filter((o) => closed(o) && matches(o, q))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const nc = rows.filter((o) => o.payStatus === '已取消').length;
    if (rows.length) body.appendChild(h('div', { class: 'count-line' }, '已取消 ' + nc + ' 筆・已退款 ' + (rows.length - nc) + ' 筆'));
    const back = (o) => (o.payLast5 ? '待對帳' : '未匯款');
    list(rows, (o) => ({
      key: 'name', dim: true, showNote: true,
      flags: [h('span', { class: 'pill gray' }, o.payStatus), o.updatedAt ? h('span', { class: 'fine' }, String(o.updatedAt).slice(0, 16)) : null].filter(Boolean),
      actions: o.payStatus === '已取消'
        ? [['恢復訂單', 'sm', () => act(o, { payStatus: back(o) }, (o.name || o.orderId) + ' 已恢復，回到' + (back(o) === '待對帳' ? '待對帳' : '沒填後五碼'))],
          ['已退款', 'sm', () => act(o, { payStatus: '已退款' }, (o.name || o.orderId) + ' 標成已退款')]]
        : [['改回已取消', 'sm', () => act(o, { payStatus: '已取消' }, (o.name || o.orderId) + ' 改回已取消')]],
    }), q ? '找不到「' + q + '」' : '沒有取消的訂單');
  }

  // ---------- ① 對帳 ----------
  function viewPay() {
    const q = S.q.pay.trim();
    const rows = pick((o) => o.payStatus === '待對帳');
    if (q) rows.sort((a, b) => (b.payLast5 === q) - (a.payLast5 === q));
    // 已經對好帳的人：最近對的排前面；搜尋時一起找，不會「消失」
    const done = pick((o) => o.payStatus === '下單成功')
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    list(rows, (o) => ({
      key: 'last5',
      actions: [
        ['✓ 對到了', 'go big', () => act(o, { payStatus: '下單成功' }, (o.name || o.orderId) + ' 下單成功')],
        ['金額不對', 'sm', () => act(o, { payStatus: '金額有誤' }, (o.name || o.orderId) + ' 移到「要處理」')],
      ],
    }), q ? (done.length ? '「' + q + '」已經對好帳了，在上面「✓ 已對好帳」' : '找不到「' + q + '」') : '全部對完了！');
    more('沒填後五碼', pick((o) => o.payStatus === '未匯款'), (o) => ({
      key: 'name+5', actions: [['✓ 對到了', 'go', () => act(o, { payStatus: '下單成功' }, (o.name || o.orderId) + ' 下單成功')]],
    }));
    if (doneBox) {
      clear(doneBox);
      const d = more('✓ 已對好帳', done, (o) => ({
        key: 'last5', dim: true, flags: [h('span', { class: 'pill green' }, '下單成功')],
        actions: [['改回待對帳', 'sm', () => act(o, { payStatus: '待對帳' }, (o.name || o.orderId) + ' 改回待對帳')]],
      // 平常收合，團主自己點開才記住；只有搜尋的人「已經對好帳、待對帳裡找不到」時才自動打開給他看
      }), (!!q && !rows.length && done.length > 0) || S.doneOpen, '按「✓ 對到了」的人會在這裡，可以搜尋、改回待對帳', doneBox);
      const sum = d && d.querySelector('summary');
      if (sum) sum.addEventListener('click', () => { S.doneOpen = !d.open; });
    }
  }

  // ---------- ② 好賣+ ----------
  let hmEditing = false;
  function haomaiPanel() {
    if (!S.product) {
      return h('div', { class: 'card hm-list' }, S.products.map((p) => {
        const waiting = S.rows.filter((o) => o.product === p.code && STAGE.hmWait(o)).length;
        return h('div', { class: 'row' },
          h('div', { class: 'grow' }, h('b', null, p.name), ' ',
            p.haomaiUrl ? h('span', { class: 'pill green' }, '好賣+已開') : h('span', { class: 'pill gray' }, '好賣+還沒開'),
            !p.haomaiUrl && waiting ? h('div', { class: 'fine' }, waiting + ' 人下單成功，在等好賣+') : null),
          h('button', { class: 'btn sm', onclick: () => { S.product = p.code; render(); } }, p.haomaiUrl ? '看名單' : '開好賣+'));
      }));
    }
    const p = S.products.find((x) => x.code === S.product);
    if (!p) return h('div');
    const waiting = S.rows.filter((o) => o.product === p.code && STAGE.hmWait(o)).length;
    if (p.haomaiUrl && !hmEditing) {
      return h('div', { class: 'card hm' },
        h('div', { class: 'row' }, h('span', { class: 'pill green' }, '✓ 好賣+已開'), h('div', { class: 'grow' }),
          h('button', { class: 'btn ghost', onclick: () => { hmEditing = true; render(); } }, '換連結')),
        h('a', { class: 'link', href: p.haomaiUrl, target: '_blank', rel: 'noopener noreferrer' }, p.haomaiUrl));
    }
    const input = h('input', { type: 'url', placeholder: '貼上好賣+連結', value: p.haomaiUrl || '', inputmode: 'url' });
    return h('div', { class: 'card soft-o hm' },
      h('h2', null, p.name + ' 的好賣+開好了嗎？'),
      input,
      h('button', {
        class: 'btn go big full', onclick: async (e) => {
          const url = input.value.trim();
          if (!/^https:\/\//.test(url)) { toast('請貼上 https:// 開頭的好賣+連結', true); input.focus(); return; }
          e.target.disabled = true;
          try {
            const res = await GB.api('setHaomai', { product: p.code, url });
            res.rows.forEach((arr) => { const o = toObj(arr); const i = S.byId.get(o.orderId); if (i !== undefined) S.rows[i] = o; });
            p.haomaiUrl = url;
            hmEditing = false;
            render();
            toast(res.advanced ? res.advanced + ' 人查詢時會看到「請到好賣+下單」' : '已儲存好賣+連結');
          } catch (err) { toast(err.message, true); e.target.disabled = false; }
        },
      }, '開好了 ✓'),
      waiting ? h('div', { class: 'fine' }, waiting + ' 人會看到「請到好賣+下單」') : null,
      hmEditing ? h('button', { class: 'btn ghost', onclick: () => { hmEditing = false; render(); } }, '取消') : null);
  }

  function viewHm() {
    // 消費者回報了好賣+訂單編號的排前面：拿編號到好賣+後台對，對到就按
    const rows = pick(STAGE.hm);
    const q = S.q.hm.trim();
    const reported = rows.filter((o) => o.haomaiNo);
    if (q) reported.sort((a, b) => (b.haomaiNo === q) - (a.haomaiNo === q));
    const notYet = rows.filter((o) => !o.haomaiNo);
    list(reported, (o) => ({
      key: 'haomai',
      actions: [['✓ 對到了', 'go big', () => act(o, { shipStatus: '已在好賣+下單' }, (o.name || o.orderId) + ' 已在好賣+下單')]],
    }), q ? '找不到「' + q + '」' : notYet.length ? '還沒有人回報訂單編號' : '沒有人在等了');
    more('還沒回報編號', notYet, (o) => ({
      key: 'name',
      actions: [['✓ 已在好賣+下單', 'go', () => act(o, { shipStatus: '已在好賣+下單' }, (o.name || o.orderId) + ' 已在好賣+下單')]],
    }));
    more('下單成功・等好賣+開', pick(STAGE.hmWait), { key: 'name' });
  }

  // ---------- ③ 出貨 ----------
  function viewShip() {
    list(pick(STAGE.ship), (o) => ({
      key: 'name',
      actions: [
        ['✓ 已出貨', 'go big', () => act(o, { shipStatus: '已出貨' }, (o.name || o.orderId) + ' 已出貨')],
        ['缺貨', 'sm', () => act(o, { shipStatus: '缺貨' }, (o.name || o.orderId) + ' 移到「要處理」')],
      ],
    }), S.q.ship ? '找不到「' + S.q.ship + '」' : '都出完了！');
    more('已出貨', pick(STAGE.shipped).reverse(), { key: 'name', dim: true });
  }

  // ---------- 找人：同一個人在 5 團的所有訂單 ----------
  // Email 或電話相同就算同一個人（見 personIds）
  const personKey = (o) => PID.get(o.orderId) || o.orderId;

  function people(q) {
    const map = new Map();
    S.rows.forEach((o) => { const k = personKey(o); if (!map.has(k)) map.set(k, []); map.get(k).push(o); });
    let list = Array.from(map.values());
    if (S.product) list = list.filter((os) => os.some((o) => o.product === S.product));
    if (q.trim()) list = list.filter((os) => os.some((o) => matches(o, q)));
    list.forEach((os) => os.sort((a, b) => String(a.orderId).localeCompare(String(b.orderId))));
    return list.sort((a, b) => String(a[0].name).localeCompare(String(b[0].name), 'zh-Hant'));
  }

  function personCard(os, q) {
    const live = os.filter((o) => !closed(o));
    const total = live.reduce((t, o) => t + (Number(o.amount) || 0), 0);
    const p = os[0];
    const uniq = (arr) => Array.from(new Set(arr.filter(Boolean)));
    const names = uniq(os.map((o) => o.name));
    return h('div', { class: 'card oc pc' },
      h('div', { class: 'top' },
        h('div', { class: 'key name' }, hl(names.join('／') || '（沒填姓名）', q.trim())),
        h('div', { class: 'amt' }, money(total))),
      h('div', { class: 'info' }, uniq(os.map((o) => (o.social ? '@' + o.social : ''))).concat(uniq(os.map((o) => o.phone)), uniq(os.map((o) => o.email)))
        .map((t, i) => [i ? '・' : '', hl(t, q.trim())])),
      p.store ? h('div', { class: 'fine' }, '🏪 ' + p.store) : null,
      h('div', { class: 'ol' }, os.map((o) => {
        const [t, c] = stageText(o);
        return h('button', { class: 'orow' + (closed(o) ? ' dim' : '') + (S.product && o.product !== S.product ? ' other' : ''), onclick: () => openDetail(o.orderId) },
          h('span', { class: 'pn' }, pname(o.product)),
          h('span', { class: 'pv' }, [o.variant, o.qty !== '' ? '×' + o.qty : ''].filter(Boolean).join(' '),
            o.payLast5 ? h('span', { class: 'mono' }, ' ・', hl(o.payLast5, q.trim())) : null),
          h('span', { class: 'pa' }, money(o.amount)),
          h('span', { class: 'pill ' + c }, t));
      })));
  }

  function viewAll() {
    const q = S.q.all;
    const list = people(q);
    if (!list.length) {
      body.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, q ? '找不到「' + q + '」' : '還沒有訂單')));
      return;
    }
    body.appendChild(h('div', { class: 'count-line' }, list.length + ' 人・' + list.reduce((n, os) => n + os.length, 0) + ' 筆'));
    list.slice(0, S.limit).forEach((os) => body.appendChild(personCard(os, q)));
    if (list.length > S.limit) {
      body.appendChild(h('button', { class: 'btn showmore', onclick: () => { S.limit += PAGE; renderBody(); } }, '再看 ' + Math.min(PAGE, list.length - S.limit) + ' 人'));
    }
    if (!GB.DEMO_USER) {
      const rows = [].concat(...list);
      body.appendChild(h('button', { class: 'btn ghost showmore', onclick: () => exportCsv(rows) }, '⬇ 下載 Excel（' + rows.length + ' 筆）'));
    }
  }

  // ---------- 要處理 ----------
  function syncProblems() {
    const rep = S.lastReport || (S.lastSync && S.lastSync.report) || [];
    return rep.filter((r) => !r.ok && (!S.product || r.product === S.product));
  }

  // ---------- 訂單問題：消費者在系統內留言，團主在這裡回覆 ----------
  let MSG = new Map();
  function setMsgs(list) {
    MSG = new Map();
    list.forEach((m) => { if (!MSG.has(m.id)) MSG.set(m.id, []); MSG.get(m.id).push(m); });
  }
  const msgsOf = (id) => MSG.get(id) || [];
  const waiting = (o) => { const ms = msgsOf(o.orderId); return ms.length > 0 && ms[ms.length - 1].r === '消費者'; };
  const lastAt = (o) => { const ms = msgsOf(o.orderId); return ms.length ? ms[ms.length - 1].t : ''; };
  const questions = () => mine().filter(waiting).sort((a, b) => String(lastAt(a)).localeCompare(String(lastAt(b))));

  function chat(o) {
    return h('div', { class: 'chat' }, msgsOf(o.orderId).map((m) => (m.r === '已處理'
      ? h('div', { class: 'fine done-t' }, '✓ 標成不用回覆・' + String(m.t).slice(5, 16))
      : h('div', { class: 'bubble ' + (m.r === '團主' ? 'mine' : 'theirs') },
        h('div', { class: 'who-t' }, (m.r === '團主' ? '團主' : '消費者') + '・' + String(m.t).slice(5, 16)),
        h('div', { class: 'tx' }, m.x)))));
  }

  function replyBox(o, onDone) {
    const ta = h('textarea', { rows: 2, maxlength: 500, placeholder: '回覆他…', 'aria-label': '回覆內容' });
    const send = async (done) => {
      const text = ta.value.trim();
      if (!done && !text) { toast('請寫下回覆內容', true); ta.focus(); return; }
      try {
        const res = await GB.api('reply', done ? { orderId: o.orderId, done: true } : { orderId: o.orderId, text });
        MSG.set(o.orderId, res.messages);
        render();
        if (onDone) onDone();
        toast(done ? '已標成不用回覆' : '已回覆，他查訂單時會看到');
      } catch (e) { toast(e.message, true); }
    };
    return h('div', { class: 'reply' }, ta,
      h('div', { class: 'acts' },
        h('button', { class: 'btn go big', type: 'button', onclick: () => send(false) }, '送出回覆'),
        waiting(o) ? h('button', { class: 'btn sm', type: 'button', onclick: () => send(true) }, '不用回覆') : null));
  }

  function questionCard(o) {
    const what = [pname(o.product), o.variant, o.qty > 1 ? '×' + o.qty : ''].filter(Boolean).join(' ');
    const [st, sc] = stageText(o);
    return h('div', { class: 'card oc qc' },
      h('div', { class: 'top' }, h('div', { class: 'key name' }, '💬 ' + (o.name || '（沒填姓名）')), h('span', { class: 'pill ' + sc }, st)),
      h('div', { class: 'info' }, [o.orderId, what, o.social ? '@' + o.social : o.phone].filter(Boolean).join('・')),
      chat(o),
      replyBox(o),
      h('div', { class: 'acts' }, h('div', { class: 'grow' }),
        h('button', { class: 'btn icon', 'aria-label': '詳細資料', title: '詳細資料', onclick: () => openDetail(o.orderId) }, '⋯')));
  }

  function viewTodo() {
    const qs = questions();
    if (qs.length) body.appendChild(h('div', { class: 'count-line' }, '💬 ' + qs.length + ' 個問題等你回覆'));
    qs.forEach((o) => body.appendChild(questionCard(o)));
    syncProblems().forEach((r) => body.appendChild(syncCard(r)));
    const rows = mine().filter(STAGE.todo).sort(byTime);
    rows.forEach((o) => {
      const flags = [];
      const actions = [];
      if (o.payStatus === '金額有誤') {
        flags.push(h('span', { class: 'pill red' }, '金額有誤'));
        actions.push(['✓ 補款完成', 'go', () => act(o, { payStatus: '下單成功' }, (o.name || o.orderId) + ' 下單成功')]);
      }
      if (o.shipStatus === '缺貨') {
        flags.push(h('span', { class: 'pill red' }, '缺貨'));
        actions.push(['✓ 到貨了', 'go', () => act(o, { shipStatus: '已在好賣+下單' }, (o.name || o.orderId) + ' 回到出貨')]);
      }
      if (o.changed === '是') {
        flags.push(h('span', { class: 'pill o' }, '表單內容有改'));
        actions.push(['看過了', 'sm', () => act(o, { changed: '' }, '已清除提醒')]);
      }
      if (o.sourceMissing === '是') {
        flags.push(h('span', { class: 'pill gray' }, '表單裡找不到這筆'));
        actions.push(['取消這筆', 'sm danger', async () => (await GB.ask('取消 ' + (o.name || o.orderId) + ' 的訂單？', '取消訂單', true)) && act(o, { payStatus: '已取消' }, '已取消訂單')]);
      }
      body.appendChild(card(o, { key: o.payLast5 ? 'last5' : 'name', flags, actions, showNote: true }));
    });
    if (!rows.length && !syncProblems().length && !qs.length) {
      body.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, '沒有要處理的')));
    }
  }

  function syncCard(r) {
    const c = h('div', { class: 'card soft-o' },
      h('h2', null, '⚠ ' + r.productName + ' 暫停更新'),
      h('p', null, r.blocked
        ? '有人動過這團的表單回應試算表（排序、刪除或插入了列），為了不弄亂訂單，這團先暫停更新。請到那份試算表「檔案 → 版本記錄」還原，再按上方「⟳ 更新訂單」。'
        : r.message));
    if (r.blocked && r.canForce) {
      c.appendChild(h('button', { class: 'btn sm danger', onclick: async () => (await GB.ask('確定試算表沒問題，要繼續更新嗎？', '繼續更新', true)) && runSync({ force: true }) }, '試算表沒問題，繼續更新'));
    }
    if (r.identity && r.identity.length) {
      const checks = r.identity.map(() => h('input', { type: 'checkbox' }));
      c.appendChild(h('div', { style: 'overflow-x:auto;margin-top:8px' }, h('table', { class: 'tbl' },
        h('tbody', null, r.identity.map((x, i) => h('tr', null, h('td', null, checks[i]),
          h('td', { class: 'wrap' }, x.orderId + '\n' + x.oldName + ' → ' + x.newName + '\n' + x.oldEmail + ' → ' + x.newEmail)))))));
      c.appendChild(h('p', { class: 'fine' }, '如果確定是消費者自己改了 Email，勾選後按：'));
      c.appendChild(h('button', {
        class: 'btn sm', onclick: () => {
          const accept = r.identity.filter((x, i) => checks[i].checked).map((x) => x.orderId);
          if (!accept.length) return toast('請先勾選', true);
          runSync({ accept });
        },
      }, '是本人修改，套用'));
    }
    return c;
  }

  // ============ 詳細資料 ============
  async function openDetail(id) {
    const o = get(id);
    if (!o) return;
    const close = () => bg.remove();
    const f = {
      payStatus: h('select', { 'aria-label': '對帳' }, S.pay.map((v) => h('option', { value: v, selected: v === o.payStatus }, v))),
      shipStatus: h('select', { 'aria-label': '好賣+／出貨' }, S.ship.map((v) => h('option', { value: v, selected: v === o.shipStatus }, v))),
      noteCustomer: h('textarea', { maxlength: 500, placeholder: '例：少匯 50 元，請補匯' }, o.noteCustomer),
      noteInternal: h('textarea', { maxlength: 500, placeholder: '只有後台看得到' }, o.noteInternal),
      email: h('input', { type: 'email', value: o.email }),
      haomaiNo: h('input', { type: 'text', value: o.haomaiNo || '', maxlength: 40, autocomplete: 'off', placeholder: '消費者還沒回報' }),
    };
    const hist = h('div', { class: 'hist' }, h('span', { class: 'spinner' }));
    const [st, sc] = stageText(o);
    const pill = h('span', { class: 'pill ' + sc }, st);
    // 畫面跟著最新資料：好賣+／出貨要對帳成功才能選
    const refresh = () => {
      const cur = get(id);
      if (!cur) return;
      Object.keys(f).forEach((k) => { if (document.activeElement !== f[k]) f[k].value = cur[k] === undefined ? '' : cur[k]; });
      f.shipStatus.disabled = cur.payStatus !== '下單成功';
      const [t2, c2] = stageText(cur);
      pill.className = 'pill ' + c2;
      pill.textContent = t2;
    };
    // 改了就存，不用按儲存；可以復原
    const autoSave = async (fields, msg) => {
      const cur = get(id);
      const before = Object.assign({}, cur);
      const ch = change(cur, fields);
      if (!Object.keys(ch.fields).length) return;
      await save([ch]);
      render();
      refresh();
      const after = get(id);
      const undo = {};
      EDIT_KEYS.forEach((k) => { if (String(before[k]) !== String(after[k])) undo[k] = before[k]; });
      toast(msg, false, { label: '復原', fn: async () => { await save([change(get(id), undo)]); render(); refresh(); toast('已復原'); } });
    };
    f.payStatus.addEventListener('change', () => autoSave({ payStatus: f.payStatus.value }, '已改成「' + f.payStatus.value + '」'));
    f.shipStatus.addEventListener('change', () => autoSave({ shipStatus: f.shipStatus.value }, '已改成「' + f.shipStatus.value + '」'));
    ['noteCustomer', 'noteInternal', 'haomaiNo'].forEach((k) => {
      f[k].addEventListener('change', () => autoSave({ [k]: f[k].value.trim() }, '已儲存'));
    });
    // 查詢 Gmail 改了會影響誰查得到這筆，先確認再存；按「不要」就放回原本的
    f.email.addEventListener('change', async () => {
      const v = f.email.value.replace(/\s+/g, '').toLowerCase();
      const cur = get(id).email;
      if (v === String(cur)) { f.email.value = cur; return; }
      if (!v) { toast('查詢 Gmail 不能空白', true); f.email.value = cur; return; }
      if (v.length > 120 || !/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v)) {
        toast('Email 格式不對，只能有英文、數字和 . _ - +', true); f.email.value = cur; return;
      }
      const ok = await GB.ask('把查詢 Gmail 改成\n' + v + '？\n改了之後，只有這個 Gmail 登入才查得到這筆', '改成這個');
      if (!ok) { f.email.value = cur; return; }
      autoSave({ email: v }, '查詢 Gmail 已改成 ' + v);
    });
    f.shipStatus.disabled = o.payStatus !== '下單成功';
    const kv = [['產品', pname(o.product)], ['款式', [o.variant, o.qty > 1 ? '×' + o.qty : ''].join(' ')], ['金額', money(o.amount)],
      o.expected !== '' && o.expected !== undefined ? ['應匯', money(o.expected)] : null,
      ['後五碼', o.payLast5 || '沒填'], o.haomaiNo ? ['好賣+訂單編號', o.haomaiNo] : null, o.payAmount !== '' ? ['他填匯款', money(o.payAmount) + (String(o.amountCheck).indexOf('不符') === 0 ? '　' + o.amountCheck : '')] : null,
      o.payRaw ? ['原文', o.payRaw] : null, o.payTime ? ['匯款時間', o.payTime] : null,
      ['姓名', o.name], ['電話', o.phone], o.social ? ['脆／LINE', o.social + (o.notify ? '（' + o.notify + ' 通知）' : '')] : null,
      o.store ? ['全家門市', o.store] : null, o.buyerNote ? ['他的備註', o.buyerNote] : null,
      ['表單 Email', o.rawEmail], ['下單時間', o.formTime], ['編號', o.orderId]].filter(Boolean);
    const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) close(); } },
      h('div', { class: 'sheet', role: 'dialog', 'aria-label': '訂單詳細資料' },
        h('div', { class: 'row' }, h('h2', { class: 'grow' }, o.name || o.orderId), pill,
          h('button', { class: 'btn icon', 'aria-label': '關閉', onclick: close }, '✕')),
        h('dl', { class: 'kv' }, kv.map(([k, v]) => [h('dt', null, k), h('dd', null, v === '' ? '—' : v)])),
        msgsOf(o.orderId).length ? h('div', { class: 'qbox' }, h('h3', null, '💬 訂單問題'), chat(o), replyBox(o, close)) : null,
        h('div', { class: 'form' },
          h('div', { class: 'two' }, h('label', null, '對帳', f.payStatus), h('label', null, '好賣+／出貨', f.shipStatus)),
          h('label', null, '給消費者看的話', f.noteCustomer),
          h('label', null, '自己的備註', f.noteInternal),
          h('label', null, '好賣+訂單編號', f.haomaiNo),
          h('label', null, '消費者登入用的 Gmail', f.email)),
        h('div', { class: 'row', style: 'margin-top:12px' },
          h('a', { class: 'btn sm', href: (GB.CFG.DEMO_USERS ? 'consumer.html' : './') + '?as=' + encodeURIComponent(o.orderId) }, '👀 看他的畫面'),
          h('div', { class: 'grow' }),
          !closed(o) ? h('button', {
            class: 'btn sm danger', onclick: async () => {
              if (!(await GB.ask('取消這筆訂單？', '取消訂單', true))) return;
              if (await save([change(get(id), { payStatus: '已取消' })])) { close(); render(); toast('已取消訂單'); }
            },
          }, '取消這筆訂單') : null),
        h('h3', { style: 'margin:18px 0 6px;font-size:16px' }, '修改紀錄'), hist));
    document.body.appendChild(bg);
    try {
      const res = await GB.api('log', { orderId: id, limit: 100 });
      clear(hist);
      if (!res.entries.length) hist.appendChild(h('div', { class: 'fine' }, '沒有紀錄'));
      res.entries.forEach((e) => hist.appendChild(h('div', { class: 'h' },
        h('b', null, e[0].slice(5, 16)), '　', e[4] ? e[4] + '：' + (e[5] || '空白') + ' → ' + (e[6] || '空白') : e[2] + ' ' + e[6],
        h('div', { class: 'fine' }, e[1]))));
    } catch (e) { clear(hist).appendChild(h('div', { class: 'fine' }, e.message)); }
  }

  // ============ 更新訂單（同步表單）============
  async function runSync(payload) {
    const btn = $('#syncBtn');
    btn.disabled = true;
    btn.textContent = '更新中…';
    try {
      const res = await GB.api('sync', payload || {});
      S.lastReport = res.report;
      const added = res.report.reduce((s, r) => s + (r.ok ? r.added : 0), 0);
      const bad = res.report.filter((r) => !r.ok).length;
      await loadAll(true);
      if (bad) { toast(bad + ' 團暫停更新，請看「要處理」', true); go('todo'); } else toast(added ? '新增 ' + added + ' 筆訂單' : '已是最新');
    } catch (e) {
      toast(e.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '⟳ 更新訂單';
    }
  }

  // ============ 匯出 ============
  function exportCsv(rows) {
    const cols = [['orderId', '編號'], ['productName', '產品'], ['name', '姓名'], ['phone', '電話'], ['email', 'Email'], ['variant', '款式'], ['qty', '數量'],
      ['amount', '金額'], ['expected', '應匯'], ['payAmount', '他填匯款'], ['payLast5', '後五碼'], ['social', '脆／LINE'], ['notify', '通知方式'], ['store', '全家門市'], ['buyerNote', '消費者備註'], ['payStatus', '對帳'], ['shipStatus', '好賣+／出貨'], ['noteCustomer', '給消費者的話'], ['noteInternal', '自己的備註']];
    const cell = (v) => {
      let s = String(v === undefined || v === null ? '' : v);
      if (/^[=+\-@]/.test(s)) s = "'" + s; // 防止 Excel 公式注入
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const csv = '﻿' + [cols.map((c) => cell(c[1])).join(',')]
      .concat(rows.map((o) => cols.map(([k]) => cell(k === 'phone' || k === 'payLast5' ? (o[k] ? '\t' + o[k] : '') : o[k])).join(','))).join('\r\n');
    const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: '訂單_' + new Date().toISOString().slice(0, 10) + '.csv' });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ============ 啟動 ============
  $('#syncBtn').addEventListener('click', () => runSync({}));
  $('#logoutBtn').addEventListener('click', () => { GB.signOut(); showSignIn(); });

  if (GB.getToken()) loadAll(); else showSignIn();
})();
