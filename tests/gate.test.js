// 手機、門市、取貨時間沒弄好，就看不到訂單（consumer.js 的 locked、lockView）：node tests/gate.test.js
// 這條規則不能放寬：手機和門市錯了，包裹寄不到。改版時這個測試沒過，就是規則被改掉了
const vm = require('vm');
const assert = require('assert');
const { read, settle, Node, open } = require('./fake-dom.js');

const el = (tag, id, parent) => { const n = new Node(tag); n.attrs.id = id; parent.appendChild(n); return n; };

/** 打開查詢頁。orders＝後端給的訂單；old＝沒有載入 progress.js；as＝團主預覽 */
async function page(orders, { old, as } = {}) {
  const p = open({ path: '/order/index.html', now: Date.now() });
  el('div', 'brand', p.body);
  p.root = el('div', 'view', p.body);
  if (as) p.GB.PREVIEW_AS = as;
  if (!old) vm.runInContext(read('assets/progress.js'), p.win);
  const settings = { hmItem: 21, hmShip: 39 };
  p.win.MockAPI = { handle: async (b) => (b.action === 'previewAs'
    ? { ok: true, preview: true, name: '王○明', email: 'a@example.com', phone: '', settings, emailOrders: orders, phoneOrders: [], board: null }
    : { ok: true, email: 'a@example.com', settings, orders, board: null }) };
  vm.runInContext(read('assets/consumer.js'), p.win);
  await settle();
  p.cards = () => p.root.querySelectorAll('.co').length;
  p.lock = () => p.root.querySelector('.my-lock');
  p.press = async (t) => { const x = p.body.querySelectorAll('button').filter((b) => b.textContent.includes(t))[0]; assert.ok(x, '找不到按鈕：' + t); x.click(); await settle(); };
  return p;
}

(async () => {
  const S = open({ now: Date.now() }).GB.ship, T = S.today();
  const plan = (n, more) => { const d = S.add(T, n), a = S.arrive(d); return Object.assign({ date: d, arrive: a, pickBy: S.pickBy(a), askBy: '', open: true, ans: 'yes' }, more); };
  // 都弄好的一筆
  const good = (more) => Object.assign({ orderId: 'A-0001', productName: '測試吊飾', variant: '紅色', qty: 1, amount: 100, expected: 100, payLast5: '00000', payStatus: '下單成功', payAsk: '', shipStatus: '未匯入',
    storeCode: '000001', storeName: '測試店', storeHint: null, storeLocked: false, storeBad: null, phoneBad: '', phoneOk: true, ship: null, packing: false, together: 1, payUnits: 1, meet: '', codItem: null, name: '王○明', phone: '0900-***-000', msgs: [] }, more);
  const BAD = {
    還沒核對手機: [{ phoneOk: false }, '核對手機號碼'],
    手機少一碼: [{ phoneBad: '少 1 碼', phoneOk: false }, '改手機號碼'],
    還沒填門市: [{ storeCode: '', storeName: '' }, '填取貨門市'],
    店號和店名對不起來: [{ storeBad: { official: null, byName: null } }, '改取貨門市'],
    還沒回答能不能取貨: [{ ship: plan(5, { ans: '' }) }, '回答能不能去取貨'],
  };

  // 1 都弄好了：看得到訂單
  {
    const p = await page([good(), good({ orderId: 'A-0002', ship: plan(5) })]);
    assert.strictEqual(p.cards(), 2);
    assert.ok(!p.lock());
  }

  // 2 少一件就全部鎖住，寫出還差什麼；按「去做」就去做那一件
  for (const [name, [more, title]] of Object.entries(BAD)) {
    const p = await page([good({ orderId: 'A-0002' }), good(more)]);
    assert.strictEqual(p.cards(), 0, name + '：不能列出訂單');
    assert.ok(p.lock().textContent.includes(title), name + '：寫出「' + title + '」');
    assert.ok(p.lock().textContent.includes('這 1 件'), name);
    assert.ok(!p.root.textContent.includes('A-000'), name + '：沒有訂單編號');
    await p.press('去做');
    assert.ok(p.root.querySelector('.gate'), name + '：去做那一件');
    assert.strictEqual(p.cards(), 0, name);
    await p.press('回第一頁');
    assert.strictEqual(p.cards(), 0, name + '：沒做完就回來，還是鎖著');
    assert.ok(p.lock(), name);
  }

  // 3 兩件都沒弄好：兩件都寫
  {
    const p = await page([good({ phoneOk: false, storeCode: '', storeName: '' })]);
    assert.ok(/這 2 件.*核對手機號碼.*填取貨門市/.test(p.lock().textContent));
  }

  // 4 網頁還沒載入進度的程式（剛上線）：一樣先填好
  {
    const p = await page([good({ phoneOk: false })], { old: true });
    assert.strictEqual(p.cards(), 0);
    assert.ok(p.root.querySelector('.gate'));
    assert.strictEqual((await page([good()], { old: true })).cards(), 1);
  }

  // 5 已經到店的，訂單鎖著也要看得到去哪取、要付多少
  {
    const there = good({ orderId: 'A-0002', shipStatus: '已出貨', storeLocked: true, shipNo: 'S1', ship: { date: S.add(T, -3), arrive: S.add(T, -1), pickBy: S.add(T, 5), open: false, ans: 'yes' } });
    const p = await page([there, good({ phoneOk: false })]);
    await p.press('看取貨資料');
    const box = p.body.querySelector('.do-pick');
    assert.ok(/測試店.*\$60.*S1/.test(box.textContent), box.textContent);
    assert.strictEqual(p.cards(), 0);
  }

  // 6 自己改不了、已經請團主改手機的：先讓他看訂單（還是不會寄出）；取消的不用弄
  {
    const p = await page([good({ phoneOk: false, msgs: [{ me: true, x: '手機要改成 0900000000', t: T + ' 10:00:00', id: '1' }] })]);
    assert.strictEqual(p.cards(), 1);
    assert.strictEqual((await page([good({ payStatus: '已取消', storeCode: '', phoneOk: true })])).cards(), 1);
  }

  // 7 團主預覽：和客人看到的一樣鎖著，只有預覽可以跳過
  {
    const p = await page([good({ phoneOk: false })], { as: 'A-0001' });
    assert.strictEqual(p.cards(), 0);
    await p.press('跳過，看他的訂單');
    assert.strictEqual(p.cards(), 1);
    const q = await page([good({ phoneOk: false })]);
    assert.ok(!q.root.textContent.includes('跳過'), '客人自己不能跳過');
  }

  console.log('gate.test.js：沒弄好就看不到訂單 全部通過');
})().catch((e) => { console.error(e); process.exit(1); });
