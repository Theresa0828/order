// 登入過期、沒有權限，回到登入頁（common.js 的 forget、admin.js、ship.js）：node tests/expiry.test.js
const vm = require('vm');
const assert = require('assert');
const { read, settle, Node, open } = require('./fake-dom.js');

const KEY = 'gb_id_token';
const el = (tag, id, parent) => { const n = new Node(tag); n.attrs.id = id; parent.appendChild(n); return n; };

/** 打開後台或幫手頁，用試用版的假後端。沒有登入，要在頁面上按登入 */
async function page(name) {
  const p = open({ path: '/order/' + name + '.html', token: null, now: Date.now() });
  const wrap = new Node('div'); wrap.className = 'wrap'; p.body.appendChild(wrap);
  el('small', '', el('div', 'brand', wrap));
  ['saveState', 'syncBtn', 'consumerLink', 'reloadBtn', 'logoutBtn'].forEach((id) => el('button', id, wrap));
  p.root = el('div', 'root', wrap);
  p.win.history.back = () => {};
  vm.runInContext(read('assets/mock.js'), p.win);
  // 後端的回答可以先扣著：p.held 有值時，之後送出的都排在裡面，叫它才回答。p.answer＝指定某個動作怎麼回答
  const real = p.win.MockAPI.handle;
  p.held = null;
  p.answer = {};
  p.sent = [];
  p.win.MockAPI.handle = async (b) => { p.sent.push(b.action); const r = p.answer[b.action] || await real(b); if (p.held) await new Promise((ok) => p.held.push(ok)); return r; };
  vm.runInContext(read('assets/' + name + '.js'), p.win);
  await settle();
  p.all = (sel, t) => p.body.querySelectorAll(sel).filter((x) => !t || x.textContent.includes(t));
  p.press = async (sel, t) => { const x = p.all(sel, t)[0]; assert.ok(x, '找不到按鈕：' + sel + ' ' + (t || '')); x.click(); await settle(); };
  p.signIn = async (who) => { await p.press('.mock-g'); await p.press('.g-acc', who); };
  p.expire = () => { delete p.session[KEY]; };
  p.err = () => (p.body.querySelector('.lg-err') || { textContent: '' }).textContent;
  // 停在登入頁：沒有清單、視窗、提示
  p.atLogin = (say) => {
    assert.ok(p.body.querySelector('.mock-g'), say + '：有登入按鈕');
    assert.strictEqual(p.root.kids.length, 1, say + '：只有登入卡片');
    assert.strictEqual(p.all('.sheet-bg').length, 0, say + '：視窗關掉');
    assert.strictEqual(p.all('.toast').length, 0, say + '：沒有提示');
    assert.strictEqual(p.all('#saveState')[0].textContent, '', say + '：不會一直寫「儲存中」');
  };
  return p;
}

(async () => {
  // ---------- common.js ----------
  // 1 回到登入頁後，之前送出的（成功、失敗）都不回答；「正在儲存」要放掉，之後的照常
  {
    const p = open();
    const got = [];
    const wait = [];
    p.win.MockAPI = { handle: () => new Promise((ok) => wait.push(ok)) };
    p.GB.api('adminList').then(() => got.push('資料'), () => got.push('資料失敗'));
    p.GB.api('update', {}).then(() => got.push('存好'), () => got.push('沒存到'));
    await settle();
    p.GB.forget();
    wait[0]({ ok: true }); wait[1]({ ok: false, error: 'SERVER', message: 'x' }); await settle();
    assert.deepStrictEqual(got, []);
    const next = p.GB.api('adminList'); await settle(); wait[2]({ ok: true, n: 1 });
    assert.strictEqual((await next).n, 1);
    p.GB.signOut(); await settle();
    assert.strictEqual(p.reloads, 1, '沒有東西在存，登出不用再問');
  }

  // 2 後端說登入不對：清掉登入。晚回來、已經重新登入的，不清新的
  {
    const p = open();
    const wait = [];
    p.win.MockAPI = { handle: () => new Promise((ok) => wait.push(ok)) };
    const bad = { ok: false, error: 'AUTH', message: '請重新登入' };
    const a = p.GB.api('adminList'); a.catch(() => {}); p.GB.api('adminList').catch(() => {}); await settle();
    wait[0](bad); await assert.rejects(a);
    assert.strictEqual(p.GB.getToken(), null);
    p.GB.forget();
    p.session[KEY] = 'mock:b@example.com';
    wait[1](bad); await settle();
    assert.strictEqual(p.GB.getToken(), 'mock:b@example.com');
  }

  // 2b 要重新登入時，由 api 叫那一頁登記的 expired，不回答按鈕；同時好幾個只叫一次。沒登記的頁（客人頁）照舊拿到錯誤代碼
  {
    const p = open();
    p.win.MockAPI = { handle: async () => ({ ok: false, error: 'AUTH', message: '請重新登入' }) };
    await assert.rejects(p.GB.api('myOrders'), (e) => e.code === 'AUTH');
    p.session[KEY] = 'mock:a@example.com';
    const told = []; const got = [];
    p.GB.page.expired = (e, o) => { told.push([e.message, o.action, o.saving, o.payload.orderId, p.GB.saving()]); p.GB.forget(); };
    const call = (...a) => p.GB.api(...a).then(() => got.push('好'), () => got.push('錯'));
    call('shipMark', { orderId: 'A-1' }); call('adminList');
    await settle();
    assert.deepStrictEqual(JSON.parse(JSON.stringify(told)), [['請重新登入', 'shipMark', true, 'A-1', false]]);
    // 先回來的只是看資料，同一瞬間還有一個要存的也沒存到：那一頁看得到「還有別的在存」
    told.length = 0; p.session[KEY] = 'mock:a@example.com';
    call('adminList'); call('shipMark', { orderId: 'A-2' });
    await settle();
    assert.deepStrictEqual(told.map((x) => [x[1], x[4]]), [['adminList', true]]);
    assert.deepStrictEqual(got, []);
    assert.ok(!p.GB.saving());
    // 只是看有哪些測試團，不算在存東西；真的清除才算
    p.session[KEY] = 'mock:a@example.com'; p.win.MockAPI = { handle: () => new Promise(() => {}) };
    p.GB.api('testGroups'); assert.ok(!p.GB.saving());
    p.GB.api('clearTest'); assert.ok(p.GB.saving());
  }

  // 2c 後台、幫手頁用到的每一個動作（從程式裡找，之後新加的也會測到）：開著視窗時過期，都回到登入頁
  for (const [name, who, ready] of [['admin', '系統管理者', '.prod-tabs'], ['ship', '幫手', '.sp-batch']]) {
    const src = read('assets/' + name + '.js');
    assert.ok(!src.includes("'AUTH'"), name + '.js：過期只在 common.js 的 api 處理，不要每個按鈕各寫一次');
    const acts = Array.from(new Set(Array.from(src.matchAll(/(?:GB\.api|bkCall|demoDo)\('(\w+)'|\[+'(setWish|joinOrders)', \{/g)).map((m) => m[1] || m[2])));
    assert.ok(acts.length >= (name === 'admin' ? 30 : 3), name + '：找到 ' + acts.length + ' 個動作');
    const p = await page(name);
    for (const a of acts) {
      await p.signIn(who); assert.ok(p.all(ready).length, a + '：登入後看得到清單');
      p.GB.tell('測試'); assert.strictEqual(p.all('.sheet-bg').length, 1);
      p.answer = { [a]: { ok: false, error: 'AUTH', message: '請重新登入' } };
      p.GB.api(a, {}); await settle();
      p.atLogin(name + ' ' + a);
      p.answer = {};
    }
  }

  // ---------- 後台 ----------
  const admin = async () => { const p = await page('admin'); await p.signIn('團主'); assert.ok(p.all('.prod-tabs').length, '看得到後台'); return p; };
  const pay = async (p) => { await p.press('button', '還沒對帳'); assert.ok(p.all('.oc').length > 10); };
  const okBtn = '.oc .btn.go';

  // 3 存的時候過期：回到登入頁，說可能沒存到。重新登入後清單、「復原」照常
  {
    const p = await admin(); await pay(p);
    await p.press(okBtn); assert.ok(p.all('.toast button', '復原').length);
    p.expire(); await p.press(okBtn);
    p.atLogin('存的時候過期');
    assert.ok(p.err().includes('可能沒有存到'));
    await p.signIn('團主');
    assert.ok(p.all('.oc').length > 10, '回到 ① 對帳');
    assert.ok(p.all('.toast.error', '可能沒有存到').length, '自動登入時登入頁一閃就過去，登入後再說一次');
    await p.press(okBtn); await p.press('.toast button', '復原');
    assert.ok(p.all('.toast', '已復原').length);
    assert.ok(!p.err());
  }

  // 4 開著訂單視窗時過期
  {
    const p = await admin(); await pay(p);
    p.all('.oc button').find((x) => x.attrs.title === '詳細資料').click(); await settle();
    const t = p.all('.sheet textarea').find((x) => x.attrs.placeholder === '只有後台看得到');
    p.expire(); t.value = '測試'; t.on.change.forEach((f) => f()); await settle();
    p.atLogin('開著訂單視窗');
    t.on.change.forEach((f) => f()); await settle(); // 視窗關掉時，瀏覽器可能再送一次
    p.atLogin('視窗關掉之後');
  }

  // 5 清單還沒回來就過期：晚回來也停在登入頁；「更新訂單」要放開
  {
    const p = await admin(); await pay(p);
    p.held = []; await p.press('#syncBtn'); p.held.shift()(); await settle(); // 同步好了，正在拿清單
    const late = p.held; assert.strictEqual(late.length, 1); p.held = null;
    p.expire(); await p.press(okBtn);
    p.atLogin('過期');
    late[0](); await settle();
    p.atLogin('清單晚回來');
    const b = p.all('#syncBtn')[0];
    assert.ok(!b.disabled && b.textContent.includes('更新訂單'));
  }

  // 6 打到一半的改單：過期時留著，登入後再打開還在
  {
    const p = await admin(); await pay(p);
    const edit = async () => { p.all('.oc button').find((x) => x.attrs.title === '詳細資料').click(); await settle(); await p.press('.edit-btn'); };
    const qty = () => p.all('.sheet input').find((x) => x.attrs.maxlength === '3' && x.attrs.inputmode === 'numeric');
    const why = () => p.all('.sheet .why textarea')[0];
    const type = (x, v) => { x.value = v; x.on.input.forEach((f) => f()); };
    await edit(); type(qty(), '7'); type(why(), '測試原因');
    p.expire(); await p.press('.pin-foot .btn.go');
    p.atLogin('改單');
    assert.ok(p.err().includes('剛剛打的還在'));
    await p.signIn('團主'); await edit();
    assert.strictEqual(qty().value, '7'); assert.strictEqual(why().value, '測試原因');
  }

  // 7 換沒有權限的人登入：只看到說明
  {
    const p = await admin(); await pay(p);
    p.expire(); await p.press(okBtn);
    await p.press('.mock-g');
    p.all('.g-pick input')[0].value = 'nobody@example.com';
    p.all('.g-pick form')[0].on.submit.forEach((f) => f({ preventDefault() {} })); await settle();
    assert.ok(p.root.textContent.includes('這個帳號不是團主'));
    assert.strictEqual(p.all('#saveState')[0].textContent, '');
    assert.ok(!p.all('.oc').length && !p.all('.prod-tabs').length && !p.all('.toast').length && !p.all('.sheet-bg').length);
  }

  // 8 備份、清除測試團這兩頁過期：登入後回到「今天」，不會一直顯示載入中
  for (const view of ['備份', '清除測試團']) {
    const p = await page('admin'); await p.signIn('系統管理者');
    await p.press('.more-btn'); p.expire(); await p.press('button', view);
    p.atLogin(view);
    await p.signIn('系統管理者');
    assert.ok(p.all('.tb').length && !p.all('.loading').length);
  }

  // 8b 停在登入頁時，之前畫面上的按鈕就算還按得到，也不會有反應；登入後拿不到清單時，也沒有前一次的
  {
    const p = await admin(); await pay(p);
    const tab = p.all('.prod-tabs button')[1];
    p.expire(); await p.press(okBtn);
    tab.click(); await settle();
    p.atLogin('按之前的按鈕');
    p.answer.adminList = { ok: false, error: 'SERVER', message: '忙碌中' };
    await p.signIn('團主'); assert.ok(p.root.textContent.includes('載入失敗'));
    tab.click(); await settle();
    assert.strictEqual(p.all('.oc').length, 0);
  }

  // 8c 訊息：狀態還在存的時候回到登入頁，之後也不會有提示
  {
    const p = await admin();
    await p.press('.tb', '訊息'); await p.press('.ib-row'); await p.press('.ib-state button', '處理完');
    const undo = p.all('.toast button', '復原')[0];
    await p.press('button', '‹ 今天'); await p.press('.more-btn'); p.expire(); await p.press('button', '更動紀錄');
    p.atLogin('更動紀錄');
    undo.click(); await settle();
    p.atLogin('按之前的「復原」');
  }

  // 8d 還有一筆在存就回到登入頁：登入後再改的，照常存得進去
  {
    const p = await admin(); await pay(p);
    p.held = []; await p.press(okBtn);
    await p.press('.more-btn'); p.expire(); await p.press('button', '更動紀錄');
    p.atLogin('還在存');
    p.held = null; await p.signIn('團主'); await p.press('button', '‹ 今天'); await pay(p);
    const n = p.sent.filter((x) => x === 'update').length;
    await p.press(okBtn);
    assert.strictEqual(p.sent.filter((x) => x === 'update').length, n + 1);
  }

  // 8e 更新訂單到一半，重新載入時才說過期、或權限被拿掉：後面的事不做了
  for (const error of ['AUTH', 'FORBIDDEN']) {
    const p = await admin(); await pay(p); await p.press(okBtn);
    const tab = p.all('.prod-tabs button')[1];
    p.answer.sync = { ok: true, report: [{ ok: false, product: 'A', name: '測試團', message: '測試' }] };
    p.answer.adminList = { ok: false, error, message: '請重新登入' };
    await p.press('#syncBtn');
    if (error === 'AUTH') p.atLogin('重新載入時過期'); else assert.ok(p.root.textContent.includes('這個帳號不是團主'));
    tab.click(); await settle();
    assert.ok(!p.all('.prod-tabs').length && !p.all('.toast').length && !p.all('.sheet-bg').length);
    p.answer = {};
    if (error === 'AUTH') { await p.signIn('團主'); assert.ok(p.all('.oc').length > 10, '還在 ① 對帳，沒有跳到「要處理」'); }
  }

  // 8f 正在送出的回覆：回到登入頁時要提醒，不然登入後可能再送一次
  {
    const p = await admin();
    await p.press('.tb', '訊息'); await p.press('.ib-row');
    const ta = p.all('.reply textarea')[0]; ta.value = '測試回覆'; ta.on.input.forEach((f) => f());
    p.held = []; await p.press('.reply button', '送出並處理完');
    await p.press('button', '‹ 今天'); await p.press('.more-btn'); p.expire(); await p.press('button', '更動紀錄');
    p.atLogin('回覆還在送');
    assert.ok(p.err().includes('可能沒有存到'));
    p.held = null; await p.signIn('團主');
    assert.ok(p.all('.toast.error', '可能沒有存到').length);
  }

  // 8g 帳號改成出貨幫手：轉到幫手頁之前，清單先收起來
  {
    const p = await admin(); await pay(p);
    let to = ''; p.win.location.replace = (u) => { to = u; };
    p.answer.adminList = { ok: false, error: 'HELPER', message: '出貨幫手帳號' };
    await p.press('#syncBtn');
    assert.strictEqual(to, 'ship.html');
    assert.ok(!p.all('.oc').length && !p.all('.prod-tabs').length && !p.all('.toast').length);
  }

  // 8h 按「再下載一次」時 Excel 工具還在載入就回到登入頁：載入好了也不再下載
  for (const back of [false, true]) {
    const p = await admin();
    let files = 0; let sc = null;
    const add = p.doc.head.appendChild.bind(p.doc.head);
    p.doc.head.appendChild = (x) => { if (/xlsx/.test(x.src || '')) sc = x; return add(x); };
    const tool = { utils: new Proxy({}, { get: () => () => ({}) }), writeFile: () => { files++; }, write: () => { files++; return ''; } };
    p.win.XLSX = tool;
    await p.press('.tb', '今天寄出'); await p.press('button', '匯出'); await p.press('.sheet-bg.ask .btn.go'); // 先匯出一批
    assert.strictEqual(files, 1);
    files = 0; delete p.win.XLSX;
    await p.press('.up-guide button', '再下載一次'); assert.ok(sc, '開始載入 Excel 工具');
    p.expire(); await p.press('.more-btn'); await p.press('button', '更動紀錄');
    p.atLogin('Excel 工具還在載入');
    if (back) await p.signIn('團主');
    p.win.XLSX = tool;
    sc.onload(); await settle();
    assert.strictEqual(files, 0);
    assert.strictEqual(p.all('.sheet-bg').length, 0);
    if (!back) p.atLogin('Excel 工具載入好了');
  }

  // 8i 會存東西的按鈕：按下去才過期，說沒有成功；登入後再說一次。[走到那裡, 按哪個, 登入頁要說的]
  const ask = '.sheet-bg.ask .ask-btns .btn.go';
  const xlsx = (p) => { p.win.XLSX = { utils: new Proxy({}, { get: () => () => ({}) }), writeFile() {}, write: () => '' }; };
  const AGAIN = '剛剛按的沒有成功，請再做一次';
  for (const [what, to, btn, say] of [
    ['更新訂單', [], ['#syncBtn'], AGAIN],
    ['匯出', [['.tb', '今天寄出'], ['button', '匯出']], [ask], AGAIN],
    ['標籤印好了', [['.tb', '今天寄出']], ['button', '標籤印好了'], AGAIN],
    ['解散這批', [['.tb', '今天寄出'], ['button', '解散這批']], ['.sheet-bg.ask .ask-btns .btn.danger'], AGAIN],
    ['怎麼寄', [['.tb-r', '特別要求']], ['.wish button', '照常寄'], AGAIN],
    ['面交改回寄送', [['.tb-r', '面交']], ['button', '改回寄送'], AGAIN],
    ['對帳', [['button', '還沒對帳']], [okBtn], '剛剛改的可能沒有存到，請再看一次'],
    ['拿新訊息（只是要看）', [], ['.tb', '訊息'], ''],
  ]) {
    const p = await admin(); xlsx(p);
    for (const x of to) await p.press(...x);
    p.answer.messages = { ok: false, error: 'AUTH', message: '請重新登入' }; p.now += 60e3;
    p.expire(); await p.press(...btn);
    if (p.all(ask).length) await p.press(ask);
    p.atLogin(what);
    assert.strictEqual(p.err(), '請重新登入' + (say ? '。' + say : ''), what);
    p.answer = {}; await p.signIn('團主');
    assert.strictEqual(p.all('.toast.error', say || '沒有').length, say ? 1 : 0, what + '：登入後再說一次');
    assert.ok(p.all('.prod-tabs').length && !p.all('.loading').length, what);
  }

  // 8i-2 對帳還在存，又按了別的才過期：兩件都要說
  {
    const p = await admin(); await pay(p);
    p.held = []; await p.press(okBtn);
    const hold = p.held; assert.strictEqual(hold.length, 1); p.held = null;
    p.expire(); await p.press('#syncBtn');
    p.atLogin('對帳還在存');
    assert.strictEqual(p.err(), '請重新登入。' + AGAIN + '。其他剛剛改的可能沒有存到，請再看一次');
    hold.forEach((f) => f()); await settle();
    p.atLogin('對帳晚回來');
  }

  // 8j 回覆打好按送出才過期：說還沒送出，登入後還在，也送得出去
  {
    const p = await admin();
    await p.press('.tb', '訊息'); await p.press('.ib-row');
    const ta = () => p.all('.reply textarea')[0];
    ta().value = '測試回覆'; ta().on.input.forEach((f) => f());
    p.expire(); await p.press('.reply button', '送出並處理完');
    p.atLogin('回覆');
    assert.ok(p.err().includes('回覆還沒送出，剛剛打的還在'));
    await p.signIn('團主');
    assert.strictEqual(ta().value, '測試回覆');
    const n = p.sent.filter((x) => x === 'reply').length;
    await p.press('.reply button', '送出並處理完');
    assert.strictEqual(p.sent.filter((x) => x === 'reply').length, n + 1);
    assert.ok(p.all('.toast', '已回覆').length);
    // 打到一半、還沒送出，按別的才過期：說還在
    const q = await admin();
    await q.press('.tb', '訊息'); await q.press('.ib-row');
    const tb = q.all('.reply textarea')[0]; tb.value = '打到一半'; tb.on.input.forEach((f) => f());
    await q.press('button', '‹ 今天'); await q.press('.more-btn'); q.expire(); await q.press('button', '更動紀錄');
    q.atLogin('打到一半');
    assert.ok(q.err().includes('打到一半的內容還在'));
  }

  // 8k 補單、改登入帳號；做完之後才按「復原」
  {
    const p = await admin();
    await p.press('.more-btn'); await p.press('button', '補單');
    const type = (x, v) => { x.value = v; (x.on.input || []).forEach((f) => f()); };
    const f = (l) => p.all('.sheet label', l).pop().querySelector('input');
    const go = p.all('.sheet select')[0]; go.value = 'A'; go.on.change.forEach((x) => x());
    type(f('姓名'), '測試補單'); type(f('電話'), '0900000000'); type(f('數量'), '1'); type(f('訂購金額'), '100'); type(f('應匯金額'), '100');
    type(p.all('.sheet .why textarea')[0], '測試原因');
    p.expire(); await p.press('.pin-foot .btn.go');
    p.atLogin('補單');
    assert.ok(p.err().includes('補單還沒存檔'));
    await p.signIn('團主'); await p.press('button', '補單');
    assert.strictEqual(f('姓名').value, '測試補單');
    assert.strictEqual(p.all('.sheet .why textarea')[0].value, '測試原因');
    await p.press('.pin-foot .btn.go');
    assert.ok(p.all('.toast', '已補單').length);

    const q = await admin(); await pay(q);
    q.all('.oc button').find((x) => x.attrs.title === '詳細資料').click(); await settle(); await q.press('.sheet button', '改登入帳號');
    type(q.all('.sheet input').find((x) => x.attrs.type === 'email'), 'new@gmail.com');
    q.expire(); await q.press('.pin-foot .btn.go');
    q.atLogin('改登入帳號');
    assert.ok(q.err().includes(AGAIN));

    const r = await admin(); xlsx(r);
    await r.press('.tb-r', '特別要求'); await r.press('.wish button', '照常寄');
    if (r.all(ask).length) await r.press(ask);
    r.expire(); await r.press('.toast button', '復原');
    r.atLogin('怎麼寄的「復原」');
    assert.ok(r.err().includes(AGAIN));
  }

  // ---------- 幫手頁 ----------
  const ship = async () => { const p = await page('ship'); await p.signIn('幫手'); assert.ok(p.all('.sp-batch').length, '看得到批次'); return p; };

  // 9 開著確認視窗時過期（手機按上一頁才發現）；重新登入後照常
  {
    const p = await ship();
    await p.press('.sp-batch.dim'); await p.press('.stepper button', '貼單');
    const only = p.all('.sp-toggle input')[0]; if (only.checked) { only.checked = false; only.on.change.forEach((f) => f()); await settle(); }
    await p.press('.chk.on'); assert.strictEqual(p.all('.sheet-bg.ask').length, 1);
    p.expire(); p.win_('popstate'); await settle();
    p.atLogin('幫手頁');
    await p.signIn('幫手');
    assert.ok(p.root.textContent.includes('批'));
  }

  // 10 按「包好了」才發現過期：說沒有存到。剛包好的「復原」也收起來
  {
    const p = await ship();
    await p.press('.sp-batch', 'A1'); await p.press('.btn.st', '包好了');
    assert.ok(p.all('.toast button', '復原').length);
    p.expire(); await p.press('#reloadBtn');
    p.atLogin('幫手頁，剛包好');
    const q = await ship();
    await q.press('.sp-batch', 'A1'); q.expire(); await q.press('.btn.st', '包好了');
    q.atLogin('幫手頁，沒存到');
    assert.ok(q.err().includes('沒有存到'));
    await q.signIn('幫手');
    assert.ok(q.all('.toast.error', '沒有存到').length, '自動登入時登入頁一閃就過去，登入後再說一次');
    // 還在存的時候按重新整理才發現過期
    const r = await ship();
    await r.press('.sp-batch', 'A1'); r.held = []; await r.press('.btn.st', '包好了');
    r.expire(); await r.press('#reloadBtn');
    r.atLogin('幫手頁，還在存');
    assert.ok(r.err().includes('可能沒有存到'));
    // 換沒有權限的人：前一個人的提醒也不留
    r.held = null; r.answer.shipList = { ok: false, error: 'FORBIDDEN', message: 'x' };
    await r.signIn('幫手'); assert.ok(r.root.textContent.includes('沒有出貨權限'));
    assert.strictEqual(r.all('.toast').length, 0);
  }
  // 11 「都交寄了」、它的「復原」、「改回還沒寄」、「包好了」的「復原」：過期時說沒有存到；重新登入後做得成
  {
    const done = '.sp-batch.dim';
    const sendBtn = (p) => p.all('.btn.big.full').find((x) => /這批都交寄了|數字還不一樣/.test(x.textContent));
    const p = await ship();
    await p.press('.sp-batch', 'C2'); await p.press('.stepper button', '交寄');
    assert.ok(sendBtn(p)); sendBtn(p).click(); await settle();
    p.expire(); await p.press(ask);
    p.atLogin('都交寄了');
    assert.ok(p.err().includes('第 C2 批還沒記成「都交寄了」'), p.err());
    await p.signIn('幫手');
    assert.ok(p.all('.toast.error', '還沒記成').length);
    sendBtn(p).click(); await settle(); await p.press(ask);
    assert.ok(p.root.textContent.includes('這批寄出了'));
    p.expire(); await p.press('.toast button', '復原');
    p.atLogin('都交寄了的「復原」');
    assert.ok(p.err().includes('第 C2 批沒有改回來'), p.err());
    await p.signIn('幫手');
    assert.ok(p.all('.sp-batch.dim', 'C2').length, '沒有存到，所以還是寄出');

    const q = await ship();
    await q.press(done); await q.press('.stepper button', '交寄');
    q.expire(); await q.press('button', '改回還沒寄');
    q.atLogin('改回還沒寄');
    assert.ok(q.err().includes('沒有改回來'), q.err());

    const r = await ship();
    await r.press('.sp-batch', 'A1'); await r.press('.btn.st', '包好了');
    r.expire(); await r.press('.toast button', '復原');
    r.atLogin('包好了的「復原」');
    assert.ok(/剛剛取消的 A1-\d+ 沒有存到/.test(r.err()), r.err());
    // 連按兩個，都還在存就過期：兩個都要提醒
    const t = await ship();
    await t.press(done); await t.press('.stepper button', '貼單');
    const only = t.all('.sp-toggle input')[0]; if (only.checked) { only.checked = false; only.on.change.forEach((f) => f()); await settle(); }
    const [one, two] = t.all('.chk.on');
    t.held = []; one.click(); await settle(); await t.press(ask);
    const hold = t.held; assert.strictEqual(hold.length, 1); t.held = null;
    t.expire(); two.click(); await settle(); await t.press(ask);
    t.atLogin('連按兩個');
    assert.ok(t.err().includes('其他剛剛按的也請再看一次'), t.err());
    hold.forEach((f) => f()); await settle();
    t.atLogin('晚回來');
  }
  console.log('expiry.test.js 全部通過');
})().catch((e) => { console.error(e); process.exit(1); });
