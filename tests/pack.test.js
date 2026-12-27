// 包貨：全部包好、填一共包好幾個、按了馬上變、背景一次存；分批：選內容物。用試用版的假後端：node tests/pack.test.js
const vm = require('vm');
const assert = require('assert');
const { read, settle, Node, open } = require('./fake-dom.js');
const el = (tag, id, parent) => { const n = new Node(tag); n.attrs.id = id; parent.appendChild(n); return n; };

async function page(name, who) {
  const p = open({ path: '/order/' + name + '.html', token: null, now: Date.now() });
  const wrap = new Node('div'); wrap.className = 'wrap'; p.body.appendChild(wrap);
  el('small', '', el('div', 'brand', wrap));
  ['saveState', 'syncBtn', 'consumerLink', 'reloadBtn', 'logoutBtn'].forEach((id) => el('button', id, wrap));
  p.root = el('div', 'root', wrap);
  p.win.history.back = () => {};
  Node.prototype.select = () => {};
  Node.prototype.blur = () => {};
  vm.runInContext(read('assets/mock.js'), p.win);
  const real = p.win.MockAPI.handle;
  p.sent = []; p.answer = {}; p.held = null;
  p.win.MockAPI.handle = async (b) => { p.sent.push(b); const r = p.answer[b.action] || await real(b); if (p.held) await new Promise((ok) => p.held.push(ok)); return r; };
  vm.runInContext(read('assets/' + name + '.js'), p.win);
  await settle();
  p.all = (sel, t) => p.body.querySelectorAll(sel).filter((x) => !t || x.textContent.includes(t));
  p.press = async (sel, t) => { const x = p.all(sel, t)[0]; assert.ok(x, '找不到按鈕：' + sel + ' ' + (t || '')); x.click(); await settle(); };
  p.db = () => JSON.parse(p.win.localStorage.getItem(p.win.MockAPI.KEY));
  p.marks = () => p.sent.filter((b) => b.action === 'shipMark');
  await p.press('.mock-g'); await p.press('.g-acc', who);
  return p;
}

(async () => {
  /** 打開一批，回傳第一堆有好幾個、還沒包完的卡片 */
  const openPack = async () => {
    const p = await page('ship', '幫手');
    // 試用資料沒有「一堆好幾個」的：把 A 團等分批的 8 筆（一組10條 6 筆、一組20條 2 筆）排成 A2，10 條的包好 1 個
    const db = p.db();
    const f = vm.runInNewContext(read('assets/mock.js').match(/const FIELDS = (\[[\s\S]*?\]);/)[1]);
    for (let i = 22; i <= 29; i++) {
      const r = db.rows.find((x) => x[0] === 'A-00' + i);
      const put = { batch: 'A2', seq: i - 21, packedAt: i === 22 ? '2026-12-27 10:00:00' : '', qty: 1, payStatus: '下單成功', shipStatus: '未匯入', refund: '', join: '', deliver: '', noteInternal: '', noteCustomer: '', shipAsk: '' };
      Object.keys(put).forEach((k) => { r[f.indexOf(k)] = put[k]; });
    }
    p.win.localStorage.setItem(p.win.MockAPI.KEY, JSON.stringify(db));
    await p.press('#reloadBtn');
    await p.press('.sp-batch', 'A2');
    p.card = () => p.all('.pile-card').find((c) => /這堆 6 個都一樣/.test(c.textContent));
    assert.ok(p.card(), '試用資料要有一堆好幾個、還沒包完的');
    const c = p.c = p.card();
    p.n = Number(c.textContent.match(/這堆 (\d+) 個/)[1]);
    p.k = () => Number(c.querySelector('.pile-cnt').textContent.split('/')[0]);
    p.btn = (t) => c.querySelectorAll('button').find((b) => b.textContent.includes(t));
    return p;
  };

  // 1 連按：畫面馬上變，不用等；只存一次；存的途中再按的接著存
  {
    const p = await openPack();
    const k0 = p.k();
    assert.ok(p.n - k0 >= 3, '至少還有 3 個');
    p.held = [];
    p.btn('＋').click(); p.btn('＋').click();
    assert.strictEqual(p.k(), k0 + 2, '按了馬上變');
    await settle();
    assert.strictEqual(p.marks().length, 1, '兩下只存一次');
    assert.strictEqual(p.marks()[0].items.length, 2);
    assert.match(p.c.querySelector('.pile-save').textContent, /儲存中/);
    assert.ok(p.GB.page.unsaved(), '還沒存好就不要自動更新');
    p.btn('−').click(); await settle(); // 還在存就改主意
    assert.strictEqual(p.k(), k0 + 1);
    assert.strictEqual(p.marks().length, 1, '上一次存完才送下一次');
    const h = p.held; p.held = null; h.forEach((f) => f()); await settle();
    assert.strictEqual(p.marks().length, 2);
    assert.strictEqual(p.marks()[1].on, false);
    assert.strictEqual(p.k(), k0 + 1);
    assert.strictEqual(p.GB.page.unsaved(), '');
    assert.match(p.c.querySelector('.pile-save').textContent, /存好了/);
    assert.ok(p.c.isConnected, '只改數字，卡片沒有重畫');
  }

  // 2 全部包好 → 復原；包好的堆留在原地；填數字
  {
    const p = await openPack();
    const k0 = p.k();
    p.c.querySelectorAll('button')[0].click(); await settle();
    assert.strictEqual(p.k(), p.n);
    assert.strictEqual(p.marks().length, 1, '一整堆只存一次');
    assert.strictEqual(p.marks()[0].items.length, p.n - k0);
    if (p.c.isConnected) assert.ok(p.c.querySelectorAll('button')[0].disabled, '連按兩下不會按到別的');
    await p.press('.toast button', '復原');
    const cnt = () => Number((p.card() || p.c).querySelector('.pile-cnt').textContent.split('/')[0]);
    assert.strictEqual(cnt(), k0, '復原只改剛剛那幾個');
    const c = p.card();
    const input = c.querySelector('input');
    const type = async (v) => { input.value = v; (input.on.input || []).forEach((f) => f({ target: input })); input.on.change.forEach((f) => f({ target: input })); await settle(); };
    await type(String(k0 + 2)); assert.strictEqual(cnt(), k0 + 2);
    const sent = p.marks().length;
    await type(String(p.n + 1)); assert.strictEqual(cnt(), k0 + 2); assert.match(p.all('.toast.error')[0].textContent, /只有/);
    await type(''); await type('1.5'); await type('-1');
    assert.strictEqual(p.marks().length, sent, '看不懂的不存');
    await type('0'); // 變少的先問：可能以為是填「這次包了幾個」
    assert.strictEqual(cnt(), k0 + 2);
    assert.ok(p.all('.sheet-bg').length || p.all('button', '改成 0 個').length, '有先問');
    await p.press('button', '改成 0 個'); assert.strictEqual(cnt(), 0);
  }

  // 3 沒網路：數字留著，回來後再存一次就好；後端說不行的：改回原本
  {
    const p = await openPack();
    const k0 = p.k();
    p.answer.shipMark = { ok: false, error: 'BUSY', message: '忙碌中' };
    p.btn('＋').click(); await settle();
    assert.strictEqual(p.k(), k0 + 1);
    assert.match(p.c.querySelector('.pile-save').textContent, /還沒存到/);
    assert.ok(p.GB.page.unsaved());
    delete p.answer.shipMark;
    p.btn('＋').click(); await settle();
    assert.strictEqual(p.GB.page.unsaved(), '');
    assert.strictEqual(p.k(), k0 + 2);
    p.answer.shipMark = { ok: false, error: 'STATE', message: '不行' };
    p.btn('＋').click(); await settle();
    delete p.answer.shipMark;
    assert.strictEqual(Number(p.card().querySelector('.pile-cnt').textContent.split('/')[0]), k0 + 2, '沒存到就改回來');
    assert.strictEqual(p.GB.page.unsaved(), '');
  }

  // 後端說不行：重新拿清單，用後端的數字；離開包貨頁後才存好的，不重畫清單（正在按的那一下才不會沒反應）
  {
    const p = await openPack();
    p.answer.shipMark = { ok: false, error: 'SCHEMA', message: '不行' };
    const lists = p.sent.filter((b) => b.action === 'shipList').length;
    p.btn('＋').click(); await settle();
    assert.strictEqual(p.sent.filter((b) => b.action === 'shipList').length, lists + 1);
    delete p.answer.shipMark;
    p.held = [];
    p.card().querySelectorAll('button')[0].click(); await settle();
    await p.press('button', '所有批次');
    const b = p.all('.sp-batch', 'A2')[0];
    assert.match(b.textContent, /6 \/ 8|8 \/ 8|7 \/ 8/, '清單上馬上是新的數字');
    const f = p.held; p.held = null; f.forEach((x) => x()); await settle();
    assert.strictEqual(p.GB.page.unsaved(), '');
    assert.ok(b.isConnected, '數字沒變就不重畫');
  }

  // 4 存的途中登入過期：回登入頁、說沒存到，不再送
  {
    const p = await openPack();
    p.answer.shipMark = { ok: false, error: 'AUTH', message: '請重新登入' };
    p.btn('＋').click(); await settle();
    assert.ok(p.body.querySelector('.mock-g'));
    const say = '第 A2 批剛剛記的 1 包沒有存到，請看一下數量，再記一次';
    assert.strictEqual(p.body.querySelector('.lg-err').textContent, '請重新登入。' + say);
    assert.strictEqual(p.GB.page.unsaved(), '');
    assert.strictEqual(p.all('.pile-card').length, 0);
    // 重新登入：回到同一批、再說一次、數字是真的，而且還記得進去（上一次的存檔不會卡住）
    delete p.answer.shipMark;
    await p.press('.mock-g'); await p.press('.g-acc', '幫手');
    assert.strictEqual(p.all('.toast.error', say).length, 1);
    const k = () => Number(p.card().querySelector('.pile-cnt').textContent.split('/')[0]);
    assert.strictEqual(k(), 1, '沒存到的不能算包好');
    const n = p.marks().length;
    p.card().querySelectorAll('button')[0].click(); await settle();
    assert.strictEqual(p.marks().length, n + 1);
    assert.strictEqual(p.GB.page.unsaved(), '');
    assert.strictEqual(p.marks().pop().items.length, p.n - 1, '剩下的一次存好');
    assert.strictEqual(p.db().rows.filter((r) => /^A-002[2-9]$/.test(r[0]) && r[42]).length, p.n);
  }

  // 4-2 正在存 2 包、又排了別的，這時才過期：全部算進去，只說一次；晚回來的不影響登入頁
  {
    const p = await openPack();
    p.held = [];
    p.btn('＋').click(); p.btn('＋').click(); await settle();
    p.btn('＋').click(); await settle();
    const hold = p.held; p.held = null;
    p.answer.shipMark = { ok: false, error: 'AUTH', message: '請重新登入' };
    delete p.session.gb_id_token; await p.press('#reloadBtn'); // 按重新整理才發現過期，存的那一次還沒回來
    assert.strictEqual(p.body.querySelector('.lg-err').textContent, '請重新登入。剛剛按的可能沒有存到，請再看一次');
    hold.forEach((f) => f()); await settle();
    assert.ok(p.body.querySelector('.mock-g')); assert.strictEqual(p.all('.pile-card').length, 0);
    assert.strictEqual(p.marks().length, 1, '回到登入頁後不再送');

    const q = await openPack();
    q.answer.shipMark = { ok: false, error: 'AUTH', message: '請重新登入' };
    q.held = [];
    q.btn('＋').click(); q.btn('＋').click(); await settle();
    q.btn('＋').click(); await settle();
    const h = q.held; q.held = null; h.forEach((f) => f()); await settle();
    assert.strictEqual(q.body.querySelector('.lg-err').textContent, '請重新登入。第 A2 批剛剛記的 3 包沒有存到，請看一下數量，再記一次');
  }

  // 5 分批：可以勾好幾種內容物；只排勾起來的；再按一次取消，全部取消就回到全部
  {
    const p = await page('admin', '團主');
    await p.press('button', '3分批');
    await p.press('.bp button', '刺青吊飾');
    await p.press('button', '現在就分批');
    const make = () => Number(p.all('button').find((b) => /^建立第/.test(b.textContent)).textContent.match(/（(\d+) 包）/)[1]);
    const chips = () => p.all('.pk-box .chip');
    const num = (c) => Number(c.querySelector('.n').textContent.match(/\d+/)[0]);
    assert.ok(chips().length >= 3, '全部＋至少兩種');
    const ns = chips().map(num);
    assert.strictEqual(ns[0], ns.slice(1).reduce((a, b) => a + b, 0), '每一種加起來等於全部，沒有漏');
    assert.strictEqual(make(), ns[0]);
    chips()[1].click(); await settle(); assert.strictEqual(make(), ns[1]);
    chips()[2].click(); await settle(); assert.strictEqual(make(), ns[1] + ns[2], '可以勾兩種');
    assert.deepStrictEqual(chips().slice(0, 3).map((c) => c.getAttribute('aria-pressed')), ['false', 'true', 'true']);
    chips()[1].click(); await settle(); assert.strictEqual(make(), ns[2]);
    chips()[2].click(); await settle(); assert.strictEqual(make(), ns[0], '都取消＝全部');
    chips()[2].click(); await settle();
    const key = chips()[2].getAttribute('data-k');
    p.all('button').find((b) => /^建立第/.test(b.textContent)).click(); await settle();
    await p.press('.sheet-bg button', '建立批次');
    const sent = p.sent.find((b) => b.action === 'makeBatch');
    assert.strictEqual(sent.orderIds.length, ns[2]);
    const rows = p.db().rows.filter((r) => sent.orderIds.includes(r[0]));
    assert.deepStrictEqual(Array.from(new Set(rows.map((r) => (r[9].split('・').pop()) + '|' + r[10]))), [key], '這批只有選的那一種');
  }
  console.log('包貨、分批測試全部通過');
})().catch((e) => { console.error(e); process.exit(1); });
