// 手機、門市、取貨時間沒弄好，就看不到訂單（consumer.js 的 locked、todoView）：node tests/gate.test.js
// 這條規則不能放寬：手機和門市錯了，包裹寄不到。改版時這個測試沒過，就是規則被改掉了
const assert = require('assert');
const { open, consumerPage: page, goodOrder } = require('./fake-dom.js');

(async () => {
  const S = open({ now: Date.now() }).GB.ship, T = S.today();
  const plan = (n, more) => { const d = S.add(T, n), a = S.arrive(d); return Object.assign({ date: d, arrive: a, pickBy: S.pickBy(a), askBy: '', open: true, ans: 'yes' }, more); };
  const good = (more) => goodOrder(Object.assign({ updatedAt: T + ' 09:00:00' }, more));
  const BAD = {
    還沒核對手機: [{ phoneOk: false }, '核對手機號碼', '手機'],
    手機少一碼: [{ phoneBad: '少 1 碼', phoneOk: false }, '改手機號碼', '手機'],
    還沒輸入通關碼: [{ codeNeed: true, storeCode: '', storeName: '' }, '輸入社群通關碼', '通關碼、門市'],
    還沒填門市: [{ storeCode: '', storeName: '' }, '填取貨門市', '門市'],
    店號和店名對不起來: [{ storeBad: { official: null, byName: null } }, '改取貨門市', '門市'],
    還沒回答能不能取貨: [{ ship: plan(5, { ans: '' }) }, '回答能不能去取貨', '取貨時間'],
  };

  // 1 都弄好了：看得到訂單
  {
    const p = await page([good(), good({ orderId: 'A-0002', ship: plan(5) })]);
    assert.strictEqual(p.cards(), 2);
    assert.ok(!p.lock());
  }

  // 2 少一件就全部鎖住，同一張清單寫出要做的事，最後一格寫鎖著的訂單；按了就去做那一件
  for (const [name, [more, title, need]] of Object.entries(BAD)) {
    const p = await page([good({ orderId: 'A-0002' }), good(more)]);
    assert.strictEqual(p.cards(), 0, name + '：不能列出訂單');
    assert.strictEqual(p.root.textContent.split(title).length, 2, name + '：「' + title + '」只寫一次，不要上下重複');
    assert.ok(p.lock().textContent.includes('我的訂單 2 筆先弄好' + need + '，就看得到'), name + '：' + p.lock().textContent);
    assert.ok(!/\d+ 件/.test(p.lock().textContent), name + '：不寫件數（一種事可能要做兩次，寫了會不準）');
    assert.ok(!p.root.textContent.includes('A-000'), name + '：沒有訂單編號');
    await p.press('我的訂單');
    assert.ok(p.root.querySelector('.gate'), name + '：去做那一件');
    assert.ok(p.root.querySelector('.gate .it-n').textContent.includes('測試吊飾'), name + '：寫是哪一筆');
    assert.strictEqual(p.cards(), 0, name);
    await p.press('回第一頁');
    assert.strictEqual(p.cards(), 0, name + '：沒做完就回來，還是鎖著');
    assert.ok(p.lock(), name);
  }

  // 3 不只一件沒弄好：每一種都寫
  {
    const p = await page([good({ phoneOk: false, storeCode: '', storeName: '' })]);
    assert.ok(/2 件事.*核對手機號碼.*填取貨門市.*先弄好手機、門市，就看得到/.test(p.root.textContent));
    const q = await page([good({ phoneBad: '少 1 碼', phoneOk: false }), good({ orderId: 'A-0002', phone: '0900***111', phoneOk: false })]);
    assert.ok(/改手機號碼.*核對手機號碼.*先弄好手機，/.test(q.root.textContent), '一支要改、一支要核對：兩個都寫');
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

  // 8 要通關碼的只有一部分：線上原本就可以按「先看其他訂單」。看得到訂單，但「輸入社群通關碼」還在；按了又鎖起來
  {
    const p = await page([good(), good({ orderId: 'A-0002', codeNeed: true, storeCode: '', storeName: '' })], { community: { url: '', pw: '', ready: true } });
    assert.strictEqual(p.cards(), 0);
    await p.press('開始做');
    await p.press('先看其他訂單');
    assert.strictEqual(p.cards(), 2);
    assert.ok(!p.lock());
    assert.ok(/1 件事.*輸入社群通關碼/.test(p.root.textContent), p.root.textContent);
    await p.press('開始做');
    assert.ok(p.root.querySelector('.jc'), '回去輸入通關碼');
    await p.press('回第一頁');
    assert.strictEqual(p.cards(), 0);
    const all = await page([good({ codeNeed: true })], { community: { url: '', pw: '', ready: true } });
    await all.press('開始做');
    assert.ok(!all.root.textContent.includes('先看其他訂單'), '每一筆都要通關碼：不能先看');
  }

  console.log('gate.test.js：沒弄好就看不到訂單 全部通過');
})().catch((e) => { console.error(e); process.exit(1); });
