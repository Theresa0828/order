// 併單、面交、沒先扣 21（後台「📌 要先看的」「🤝 面交」）：node tests/wish.test.js
// 每個情境在真的後端（Code.gs）和預覽用的假後端（mock.js）各跑一次，結果要一樣。資料都是假的。
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const { createEnv } = require('./gas-mock');

const results = [];
async function test(name, fn) {
  try { await fn(); results.push(['✔', name]); } catch (e) { results.push(['✘', name, e]); }
}

// ---------- 真的後端 ----------
const E = createEnv();
const { gas, owner } = E;
gas.setup();
E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID);
gas.createDemoData();
E.call(owner, 'sync');
const HELPER = 'helper.one@gmail.com';
E.master.getSheetByName('管理員').appendRow([HELPER, '小幫', '是', '出貨幫手']);
E.cache.clear();
const F = gas.F;
const FIELDS = gas.ORDER_FIELDS.map((f) => f[0]);
const objOf = (r) => Object.fromEntries(FIELDS.map((k, i) => [k, r[i]]));

// ---------- 預覽用的假後端 ----------
const mem = {};
const store = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
const win = { localStorage: store, sessionStorage: store, location: { search: '', hash: '', href: 'http://127.0.0.1/', pathname: '/' }, navigator: { userAgent: '' }, addEventListener() {}, APP_CONFIG: { API_URL: '' } };
win.window = win; win.top = win.self = win;
win.document = { addEventListener() {}, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), body: {}, documentElement: { style: {} } };
Object.assign(win, { URLSearchParams, URL, console, setTimeout: (f) => setTimeout(f, 0), clearTimeout, Date, JSON, Math });
vm.createContext(win);
['common', 'mock'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '../docs/assets/' + f + '.js'), 'utf8'), win));
const { wish, pile } = win.GB;
const plain = (x) => JSON.parse(JSON.stringify(x));

// 兩個後端用同一種寫法操作：api(動作)、get(編號)、put(編號, 欄位) 直接改表
const REAL = {
  name: '正式後端', admin: owner, helper: HELPER,
  api: async (who, a, p) => { E.cache.clear(); return plain(E.call(who, a, p || {})); },
  get: async (id) => { const r = gas.readOrders_().rows.find((x) => x[F.orderId] === id); return r && plain(objOf(r)); },
  put: async (list) => { const t = gas.readOrders_(); const w = {}; Object.keys(list).forEach((id) => { const i = t.byId[id]; Object.keys(list[id]).forEach((k) => { t.rows[i][F[k]] = list[id][k]; }); w[i] = 1; }); gas.writeOrders_(t, w); gas.bumpDataVersion_(); },
  // 留言：[時間, 訂單編號, 角色, 誰, 內容]
  say: async (id, email, text) => { const r = await REAL.api(email, 'ask', { orderId: id, text }); assert.ok(r.ok, JSON.stringify(r)); },
};
const MOCK = {
  name: '預覽', admin: 'admin@demo.tw', helper: 'helper@demo.tw',
  api: async (who, a, p) => plain(await win.MockAPI.handle(Object.assign({ action: a }, who ? { token: 'mock:' + who } : {}, p || {}))),
  db: () => JSON.parse(mem[win.MockAPI.KEY] || mem['gb_' + win.MockAPI.KEY]),
  get: async (id) => { const r = MOCK.db().rows.find((x) => x[0] === id); return r && Object.fromEntries(FIELDS.map((k, i) => [k, r[i]])); },
  put: async (list) => { const db = MOCK.db(); Object.keys(list).forEach((id) => { const r = db.rows.find((x) => x[0] === id); Object.keys(list[id]).forEach((k) => { r[F[k]] = list[id][k]; }); }); store.setItem(win.MockAPI.KEY in mem ? win.MockAPI.KEY : 'gb_' + win.MockAPI.KEY, JSON.stringify(db)); },
  say: async (id, email, text) => { const r = await MOCK.api(email, 'ask', { orderId: id, text }); assert.ok(r.ok, JSON.stringify(r)); },
};
const both = (name, fn) => [REAL, MOCK].reduce((p, B) => p.then(() => test(B.name + '：' + name, () => fn(B))), Promise.resolve());

// 五個人、資料都好了的訂單。每個情境開始前重設，彼此不影響
const IDS = ['A-0030', 'A-0031', 'A-0032', 'A-0033', 'A-0034'];
const day = gas.addDays_(gas.today_(), 10);
async function clean(B, more) {
  const plan = (await B.api(B.admin, 'setShipPlan', { product: 'A', ship: day, rest: true })).plans.A;
  const one = (n) => Object.assign({
    name: '測試' + '甲乙丙丁戊'[n], email: 'wish' + n + '@example.com', rawEmail: 'wish' + n + '@example.com', phone: '090000020' + n, social: 'wish_user_' + n, buyerNote: '', payStatus: '下單成功', shipStatus: '未匯入',
    amount: 450, expected: 434, payAmount: 434, payLast5: '1234' + n, amountCheck: '相符', storeCode: '022130', storeName: '六張黎店', storeCheck: '✓人工｜022130｜六張黎店', phoneCheck: '090000020' + n + '｜x', shipAsk: gas.shipMark_(plan.ship, plan.arrive, '可以', 'x'),
    batch: '', seq: '', packedAt: '', labeledAt: '', exportedAt: '', haomaiNo: '', shipNo: '', hmStore: '', refund: '', join: '', deliver: '', noCut: '', wishSeen: '', noteInternal: '', changed: '', sourceMissing: '',
  }, (more || {})[n]);
  const list = {};
  IDS.forEach((id, n) => { list[id] = one(n); });
  await B.put(list);
}
const same0 = { name: '測試甲', email: 'wish0@example.com', phone: '0900000200', phoneCheck: '0900000200｜x' }; // 和第 0 筆同一個人
const over = (n) => ({ payAmount: 434 + n, amountCheck: '不符（多 ' + n + '）' });
const see = async (B, ids, msgs) => Object.fromEntries(await Promise.all(ids.map(async (id) => [id, { note: (await B.get(id)).buyerNote, own: wish.own(await B.get(id)), msgs: msgs === undefined ? 99 : msgs }])));
const batch = (B, ids) => B.api(B.admin, 'makeBatch', { product: 'A', orderIds: ids });
const pay = async (B, email, id) => { const o = (await B.api(email, 'myOrders')).orders.find((x) => x.orderId === id); return [o.together, o.payUnits, o.meet]; };

(async () => {
  await MOCK.api(null, 'mockReset');

  // ---------- 判斷規則 ----------
  await test('備註關鍵字：想併單、面交、追加的都抓得到；道謝和一般叮嚀不會跳出來', () => {
    const yes = ['可以併單嗎', '併另外一筆訂單，謝謝', '跟上一張單一起寄出', '兩筆訂單麻煩合併', '想要面交', '可以自取嗎', '跟燈塔那團一起寄', '想再追加一個', '和前一筆寄同一個包裹', '２筆合寄', '另一筆是我朋友的', '拼單', '想加購', '不用寄 我去拿', '合 併 寄 出', '同包裹'];
    const no = ['', '無', '謝謝', '謝謝小編～辛苦了', '感謝！期待收到', '麻煩包裝仔細一點', '匯款後五碼 12345', 'nope', '款式要黑色', '第一次跟團，請多指教', '出貨請通知'];
    yes.forEach((x) => { assert.strictEqual(gas.wishWord_(x), true, x); assert.strictEqual(wish.word(x), true, x); });
    no.forEach((x) => { assert.strictEqual(gas.wishWord_(x), false, x); assert.strictEqual(wish.word(x), false, x); });
  });

  await test('網頁和後端的判斷完全一樣（同一批訂單逐筆比）', () => {
    const pick = (a, i) => a[i % a.length];
    const rows = [];
    for (let i = 0; i < 400; i++) {
      const r = FIELDS.map(() => '');
      const o = { orderId: 'A-' + (1000 + i), product: pick(['A', 'B'], i), email: pick(['a.b+x@gmail.com', 'ab@gmail.com', 'c@example.com', '', 'AB@googlemail.com', 'u' + i + '@example.com'], i * 7), phone: pick(['0900000001', '０９００００００01', '', '0900-000-002', '123', '09' + (30000000 + i)], i * 5 + (i >> 3)),
        name: pick(['王一', '王 一', '李', '', '人' + i], i * 3 + (i >> 2)), social: pick(['@Abc_1', 'abc_1', 'ab', '', 'user' + i], i * 11 + (i >> 4)), buyerNote: pick(['', '謝謝', '一起寄', ' 面交 ', '一起｜寄'], i + (i >> 3)),
        noteInternal: pick(['', '', '已私訊確認', '約好面交', '【好賣+退件：姓名和別筆一起】', '【好賣+退件：x】 要併單', '他多匯50', '問他匯多少', '還要多付 21', '差不多 50 元', '【好賣+退件：退款】', '退他 ５０', '溢繳', '匯款多久了', '退 2 組'], i * 3 + (i >> 4)), noteCustomer: pick(['', '', '', '要　退你 21'], i >> 2),
        payStatus: pick(['下單成功', '待對帳', '已取消', '已退款'], i >> 1), shipStatus: pick(['未匯入', '未匯入', '已匯入好賣+', '已出貨'], i >> 2), amountCheck: pick(['相符', '不符（多 21）', '不符（多 16）', '不符（多 50）', '不符（少 21）', '未填', ''], i),
        wishSeen: pick(['', '照常寄｜t｜0｜', '同一包｜t｜1｜一起寄', '面交｜t｜0｜面交', '照常寄｜t｜0｜一起｜寄', '｜t｜0｜', '照常寄｜t｜0｜｜🔒約好面交', '照常寄｜t｜0｜謝謝｜🔒要併單', '面交｜t｜0｜一起寄｜🔒約好面交'], i * 13 + (i >> 5)), noCut: pick(['', '是'], i >> 3), deliver: pick(['', '', '面交'], i) };
      Object.keys(o).forEach((k) => { r[F[k]] = o[k]; });
      rows.push(r);
    }
    const msgs = [3, 3, 9, 20, 41].map((i, k) => ({ id: 'A-' + (1000 + i), r: k === 3 ? '團主' : '消費者', x: k === 2 ? '謝謝' : '想併單' }));
    const a = gas.wishIndex_(rows, msgs);
    const b = wish.index(rows.map(objOf), msgs, 21);
    let hits = 0;
    rows.forEach((r) => {
      const o = objOf(r);
      const why = plain(gas.wishOf_(r, a));
      assert.deepStrictEqual(plain(wish.why(o, b)), why, o.orderId);
      assert.strictEqual(wish.seen(o, b), gas.wishSeen_(r, a), o.orderId);
      assert.strictEqual(wish.open(o, b), gas.wishOpen_(r, a), o.orderId);
      assert.strictEqual(wish.over(o), gas.overOf_(r));
      assert.strictEqual(pile.over(o), gas.noteOver_(r), o.orderId);
      hits += why.length > 0;
    });
    assert.ok(hits > 100 && hits < 400, '有抓到也有沒抓到的：' + hits);
    // 金額：1～3 筆一包，每種勾法
    for (let n = 1; n <= 3; n++) for (let m = 0; m < 1 << n; m++) ['', '面交'].forEach((deliver) => [21, 16, 50, 0].forEach((extra) => {
      const g = rows.slice(0, n).map((r, i) => { const x = r.slice(); x[F.noCut] = m >> i & 1 ? '是' : ''; x[F.deliver] = deliver; x[F.payStatus] = '下單成功'; x[F.amountCheck] = extra ? '不符（多 ' + extra + '）' : '相符'; return x; });
      const go = g.map(objOf);
      assert.strictEqual(pile.units(go), gas.payUnits_(g));
      g.forEach((r, i) => assert.strictEqual(pile.extra(go, go[i], extra, 21), gas.overLeft_(g, r)));
    }));
  });

  await test('取貨、見面要付多少：三種併單、面交，和人工算的一樣', () => {
    const o = (n, noCut, more) => Object.assign({ orderId: 'A-' + n, noCut: noCut ? '是' : '', payStatus: '下單成功' }, more);
    const bill = (xs, paidOver) => [pile.units(xs) * 21 + (xs[0].deliver ? 0 : 39), xs.reduce((n, x, i) => n + pile.extra(xs, x, paidOver[i], 21), 0)];
    assert.deepStrictEqual(bill([o(1)], [0]), [60, 0], '一般一筆');
    assert.deepStrictEqual(bill([o(1), o(2)], [0, 0]), [81, 0], '兩筆都先扣了');
    assert.deepStrictEqual(bill([o(1), o(2, true)], [0, 21]), [60, 0], '其中一筆沒先扣：多匯的 21 抵掉');
    assert.deepStrictEqual(bill([o(1, true), o(2, true)], [21, 21]), [60, 21], '兩筆都沒先扣：另外退 21');
    assert.deepStrictEqual(bill([o(1, true), o(2, true)], [16, 16]), [60, 16], '兩筆都多匯 16');
    assert.deepStrictEqual(bill([o(1), o(2, true), o(3, true)], [0, 21, 21]), [60, 0], '三筆');
    const M = { deliver: '面交' };
    assert.deepStrictEqual(bill([o(1, false, M)], [0]), [21, 0], '面交：先扣了，見面付 21');
    assert.deepStrictEqual(bill([o(1, true, M)], [21]), [0, 0], '面交：沒先扣，見面不用付');
    assert.deepStrictEqual(bill([o(1, false, M), o(2, true, M)], [0, 21]), [21, 0]);
    assert.deepStrictEqual(bill([o(1), o(2, false, { payStatus: '已取消' })], [0, 0]), [60, 0], '取消的不算');
  });

  // ---------- 兩個後端都跑 ----------
  await both('提到併單、同一個人下兩筆、剛好多匯 21 的：沒選怎麼寄不能分批；其他人照常', async (B) => {
    await clean(B, { 0: { buyerNote: '兩筆一起寄' }, 1: over(21), 2: { buyerNote: '謝謝小編' }, 4: over(50) });
    for (const id of [IDS[0], IDS[1]]) assert.match((await batch(B, [id])).message, /要先看的/, id);
    const all = await batch(B, IDS);
    assert.deepStrictEqual([all.rows.length, all.skipped.map((x) => x.orderId)], [3, [IDS[0], IDS[1]]]);
    await clean(B, { 3: Object.assign({}, same0, { email: 'other@example.com' }) }); // 手機一樣
    assert.match((await batch(B, [IDS[0]])).message, /要先看的/);
    const r = await B.api(B.admin, 'setWish', { act: 'send', orderIds: [IDS[0], IDS[3]], seen: await see(B, [IDS[0], IDS[3]]) });
    assert.ok(r.ok, JSON.stringify(r));
    assert.strictEqual((await batch(B, [IDS[0], IDS[3]])).rows.length, 2, '選照常寄就能分批');
  });

  await both('選好之後他改備註、又留言提到：再跳出來；按下去之前他剛好又留言，不會被當成看過', async (B) => {
    await clean(B, { 0: { buyerNote: '想併單', email: 'wish.zero@gmail.com', rawEmail: 'wish.zero@gmail.com' } });
    const id = IDS[0];
    const send = async (msgs) => B.api(B.admin, 'setWish', { act: 'send', orderIds: [id], seen: await see(B, [id], msgs) });
    const n0 = (await B.api(B.admin, 'messages')).messages.filter((m) => m.id === id && m.r === '消費者' && wish.word(m.x)).length;
    assert.ok((await send(n0)).ok);
    const stuck = async () => /要先看的/.test((await batch(B, [id])).message || '');
    await B.put({ [id]: { buyerNote: '改成面交好了' } });
    assert.strictEqual(await stuck(), true, '備註改了');
    assert.strictEqual((await B.api(B.admin, 'setWish', { act: 'send', orderIds: [id], seen: { [id]: { note: '想併單', msgs: n0 } } })).error, 'CONFLICT', '畫面還是舊備註，要先重新整理');
    assert.ok((await send(n0)).ok);
    await B.say(id, 'wish.zero@gmail.com', '那我可以自取嗎');
    assert.strictEqual(await stuck(), true, '又留言提到');
    assert.ok((await send(n0)).ok);
    assert.strictEqual(await stuck(), true, '按的時候畫面上還沒有那則留言');
    assert.ok((await send(n0 + 1)).ok);
    await B.say(id, 'wish.zero@gmail.com', '謝謝');
    const ok = await batch(B, [id]);
    assert.strictEqual(ok.ok && ok.rows.length, 1, '和怎麼寄無關的留言不會再跳出來 ' + JSON.stringify(ok).slice(0, 200));
  });

  await both('團主自己的備註提到也算：沒選不能分批；選照常寄後才寫的再跳出來；選了面交、同一包後自己補寫的不用再選', async (B) => {
    await clean(B, { 0: { noteInternal: '他私訊說要一起寄' }, 1: { noteInternal: '已私訊確認' }, 2: { noteInternal: '【好賣+退件：姓名和別筆一起】' } });
    const [a, b] = IDS;
    const send = async (what, id, seen) => B.api(B.admin, 'setWish', { act: what, orderIds: [id], seen: seen || await see(B, [id]) });
    const stuck = async (id) => /要先看的/.test((await batch(B, [id])).message || '');
    assert.strictEqual(await stuck(a), true, '自己的備註提到');
    assert.doesNotMatch((await batch(B, [IDS[2]])).message || '', /要先看的/, '好賣+退件的原因是系統寫的，不算');
    assert.ok((await send('send', a, { [a]: { note: '', msgs: 99 } })).ok);
    assert.strictEqual(await stuck(a), true, '畫面上沒看到自己的備註（別人剛寫的）：不當成看過');
    assert.ok((await send('send', a)).ok);
    const v = (await B.get(a)).version;
    assert.ok((await send('send', a)).ok);
    assert.strictEqual((await B.get(a)).version, v, '按兩次什麼都不變');
    const note = async (id, text) => { const o = await B.get(id); const r = await B.api(B.admin, 'update', { changes: [{ orderId: id, version: o.version, fields: { noteInternal: text } }] }); assert.ok(r.results[0].ok, JSON.stringify(r)); };
    await note(a, '改成面交');
    assert.strictEqual(await stuck(a), true, '照常寄之後才備註要面交');
    assert.ok((await send('meet', a)).ok);
    await note(a, '約週六車站面交');
    const ix = wish.index([await B.get(a)], [], 21);
    assert.strictEqual(wish.seen(await B.get(a), ix), '面交', '選了面交，自己補寫不用再選');
    const mine = (await B.api('wish0@example.com', 'myOrders')).orders.find((x) => x.orderId === a);
    assert.doesNotMatch(JSON.stringify(mine), /週六|🔒/, '客人看不到團主自己的備註');
    assert.ok((await send('send', a)).ok);
    await note(a, '');
    assert.strictEqual((await batch(B, [a, b])).rows.length, 2, '刪掉備註、和怎麼寄無關的備註都能分批');
  });

  await both('團主備註寫了多匯：出貨幫手看得到「多匯」、排最後包，看不到備註內容；填了金額才算準備好', async (B) => {
    await clean(B, { 3: { noteInternal: '他多匯 50 住內湖' }, 4: { buyerNote: '我好像多匯了' } });
    const [a, b] = IDS.slice(3);
    const m = await batch(B, [a, b]);
    assert.strictEqual(m.ok && m.rows.length, 2, '只提醒，不擋分批 ' + JSON.stringify(m).slice(0, 200));
    const list = async () => { const r = await B.api(B.helper, 'shipList'); assert.ok(r.ok, JSON.stringify(r).slice(0, 200)); return r; };
    const r = await list();
    const x = r.items.find((y) => y.orderId === a), y = r.items.find((z) => z.orderId === b);
    assert.deepStrictEqual([x.over, pile.last(x), pile.noMoney(x), y.over, pile.last(y)], [true, true, true, false, false]);
    assert.doesNotMatch(JSON.stringify(r), /內湖/);
    const o = await B.get(a);
    const u = await B.api(B.admin, 'update', { changes: [{ orderId: a, version: o.version, fields: { refund: '50' } }] });
    assert.ok(u.results[0].ok, JSON.stringify(u));
    const z = (await list()).items.find((q) => q.orderId === a);
    assert.deepStrictEqual([z.refund, pile.last(z), pile.noMoney(z)], [50, true, false]);
  });

  await both('裝同一包：沒先扣的 21 抵掉、不再退；同序號；客人看到的筆數和金額一樣；按兩次不重複', async (B) => {
    await clean(B, { 0: { buyerNote: '兩筆合併' }, 1: Object.assign({}, same0, over(21), { refund: '21' }) });
    const [a, b] = IDS;
    const go = async () => B.api(B.admin, 'joinOrders', { groups: [[a, b]], on: true, noCut: [b], seen: await see(B, [a, b]) });
    const r = await go();
    assert.ok(r.ok, JSON.stringify(r));
    assert.strictEqual(r.rows.length, 2);
    const y = await B.get(b);
    assert.deepStrictEqual([y.join, y.noCut, y.refund, y.wishSeen.split('｜')[0]], [a + '+' + b, '是', '', '同一包'], '本來要退的 21 自動拿掉');
    const v = [(await B.get(a)).version, y.version];
    assert.strictEqual((await go()).rows.length, 0, '按兩次什麼都不變');
    assert.deepStrictEqual([(await B.get(a)).version, (await B.get(b)).version], v);
    assert.deepStrictEqual(await pay(B, 'wish0@example.com', a), [2, 1, '']);
    const m = await batch(B, [b]);
    assert.strictEqual(m.ok && m.rows.length, 2, JSON.stringify(m));
    assert.strictEqual((await B.get(a)).seq, (await B.get(b)).seq);
    assert.match((await B.api(B.admin, 'setWish', { act: 'meet', orderIds: [a], seen: await see(B, [a, b]) })).message, /先移出/, '分批後要先移出才能改面交');
  });

  await both('裝同一包：兩筆都沒先扣，只留一份要退；門市還沒填也能先合，兩筆門市不同就不行；拆開回復原狀', async (B) => {
    await clean(B, { 0: Object.assign({ storeCode: '', storeName: '' }, over(21)), 1: Object.assign({}, same0, over(21), { refund: '21' }) });
    const [a, b, c] = IDS;
    assert.ok((await B.put({ [a]: { refund: '21' } }), true));
    const j = await B.api(B.admin, 'joinOrders', { groups: [[a, b]], on: true, noCut: [a, b], seen: await see(B, [a, b]) });
    assert.ok(j.ok, JSON.stringify(j));
    assert.deepStrictEqual([(await B.get(a)).refund, (await B.get(b)).refund], ['', '21'], '共多匯 42，抵 21、退 21');
    assert.deepStrictEqual((await pay(B, 'wish0@example.com', a)).slice(0, 2), [2, 1]);
    assert.match((await batch(B, [a])).message, /還沒填門市/);
    assert.ok((await B.api(B.admin, 'joinOrders', { groups: [[a]], on: false })).ok);
    const x = await B.get(b);
    assert.deepStrictEqual([x.join, x.noCut, x.wishSeen], ['', '', '']);
    await B.put({ [a]: { storeCode: '022131', storeName: '樹林新柑園店' } });
    assert.match((await B.api(B.admin, 'joinOrders', { groups: [[a, b]], on: true })).message, /門市不一樣/);
    assert.match((await B.api(B.admin, 'joinOrders', { groups: [[b, c]], on: true })).message, /手機不一樣/);
  });

  await both('面交：不進批次、不進好賣+匯單檔、不問門市和取貨時間；交貨、改回、改回寄送', async (B) => {
    await clean(B, { 0: Object.assign({ buyerNote: '想面交', storeCode: '', storeName: '', phoneCheck: '', shipAsk: '' }, over(21)) });
    const [a, b] = IDS;
    const act = async (what, more) => B.api(B.admin, 'setWish', Object.assign({ act: what, orderIds: [a], seen: await see(B, [a]) }, more));
    assert.strictEqual((await B.api(B.admin, 'setWish', { act: 'meet', orderIds: [a] })).error, 'BAD_REQUEST', '沒說看到什麼備註不收');
    assert.match((await act('done')).message, /不是面交/);
    assert.ok((await act('meet', { noCut: [a] })).ok);
    assert.deepStrictEqual(await pay(B, 'wish0@example.com', a), [1, 0, 'wait'], '沒先扣的見面不用付');
    const o = (await B.api('wish0@example.com', 'myOrders')).orders.find((x) => x.orderId === a);
    assert.deepStrictEqual([o.storeLocked, o.ship, o.shipAgain, o.storeBad], [true, null, false, null]);
    assert.match((await batch(B, [a])).message, /面交/);
    assert.match((await B.api(B.admin, 'exportHaomai', { orderIds: [a] })).message || (await B.api(B.admin, 'exportHaomai', { orderIds: [a, b] })).skipped[0].reason, /面交/);
    const imp = await B.api(B.admin, 'importHaomai', { items: [{ orderId: a, haomaiNo: 'QMEET1', shipNo: '77001', storeCode: '022130', storeName: '六張黎店' }] });
    assert.deepStrictEqual([imp.meet, imp.updated, (await B.get(a)).shipNo], [[a], 0, ''], '好賣+有單只提醒');
    const cur = await B.get(a);
    assert.strictEqual((await B.api(B.admin, 'update', { changes: [{ orderId: a, version: cur.version, fields: { shipStatus: '已匯入好賣+' } }] })).results[0].reason, 'MEET');
    assert.strictEqual((await act('undone')).ok, true, '還沒交時按改回，什麼都不變');
    assert.ok((await act('done')).ok);
    const v = (await B.get(a)).version;
    assert.ok((await act('done')).ok);
    assert.deepStrictEqual([(await B.get(a)).shipStatus, (await B.get(a)).version], ['已出貨', v], '按兩次不重複');
    assert.strictEqual((await pay(B, 'wish0@example.com', a))[2], 'done');
    assert.match((await act('send')).message, /先改回/);
    assert.ok((await act('undone')).ok);
    assert.ok((await act('send')).ok);
    const e = await B.get(a);
    assert.deepStrictEqual([e.deliver, e.noCut, e.shipStatus], ['', '', '未匯入']);
    assert.match((await batch(B, [a])).message, /門市/, '改回寄送就要填門市');
  });

  await both('兩筆都面交：一起標、一起交；一筆不行就全部不改；重選會回到清單', async (B) => {
    await clean(B, { 1: same0, 2: { shipStatus: '已出貨' } });
    const [a, b, c] = IDS;
    const seen = await see(B, [a, b, c]);
    assert.match((await B.api(B.admin, 'setWish', { act: 'meet', orderIds: [a, c], seen })).message, /已經寄出/);
    assert.strictEqual((await B.get(a)).deliver, '');
    assert.ok((await B.api(B.admin, 'joinOrders', { groups: [[a, b]], on: true, seen })).ok);
    assert.strictEqual((await B.api(B.admin, 'setWish', { act: 'meet', orderIds: [a], seen })).rows.length, 2, '合成一包的整包一起');
    assert.strictEqual((await B.api(B.admin, 'setWish', { act: 'done', orderIds: [b] })).rows.length, 2);
    assert.strictEqual((await B.get(a)).shipStatus, '已出貨');
    await B.api(B.admin, 'setWish', { act: 'undone', orderIds: [b] });
    assert.ok((await B.api(B.admin, 'setWish', { act: 'clear', orderIds: [a] })).ok);
    assert.deepStrictEqual([(await B.get(b)).deliver, (await B.get(b)).wishSeen], ['', '']);
  });

  await both('退款：整包的錢記在第一筆時，再按一次照常寄不會把還要退的錢拿掉；團主自己填的金額不動', async (B) => {
    await clean(B, { 0: over(21), 1: Object.assign({}, same0, over(21)) });
    const [a, b] = IDS;
    const S = async () => see(B, [a, b]);
    assert.ok((await B.api(B.admin, 'joinOrders', { groups: [[a, b]], on: true, noCut: [a, b], seen: await S() })).ok);
    await B.put({ [a]: { refund: '21' } }); // 網頁把整包要退的 21 記在第一筆
    const m = await batch(B, [a]);
    assert.strictEqual(m.ok && m.rows.length, 2, JSON.stringify(m).slice(0, 200));
    await B.put({ [a]: { packedAt: 'x' }, [b]: { packedAt: 'x' } });
    assert.ok((await B.api(B.admin, 'setWish', { act: 'send', orderIds: [a, b], seen: { [a]: { note: '', msgs: 120 }, [b]: { note: '', msgs: 120 } } })).ok);
    assert.deepStrictEqual([(await B.get(a)).refund, (await B.get(b)).refund, (await B.get(a)).packedAt], ['21', '', 'x'], '還要退的 21 還在，也不用重包');
    // 自己填的 50（和系統算的不一樣）：改成面交也留著
    await clean(B, { 0: Object.assign({ refund: '50' }, over(21)) });
    assert.ok((await B.api(B.admin, 'setWish', { act: 'meet', orderIds: [a], noCut: [a], seen: await see(B, [a]) })).ok);
    assert.strictEqual((await B.get(a)).refund, '50');
  });

  await both('退款變少時：已經包好的要重包、版本會加；貼好單的不動', async (B) => {
    const [a, b] = IDS;
    const two = async (more) => { await clean(B, { 0: Object.assign({ refund: '21' }, over(21), more), 1: Object.assign({}, same0, more) }); return B.api(B.admin, 'joinOrders', { groups: [[a, b]], on: true, noCut: [a], seen: await see(B, [a, b]) }); };
    assert.ok((await two({ packedAt: 'x' })).ok);
    let x = await B.get(a);
    assert.deepStrictEqual([x.refund, x.packedAt], ['', ''], '錢變了，要打開重包');
    assert.ok((await two({ packedAt: 'x', labeledAt: 'x' })).ok);
    x = await B.get(a);
    assert.deepStrictEqual([x.refund, x.packedAt], ['21', 'x'], '已經封起來的不改');
    // 整包的錢記在第二筆沒動到的列：那一列的版本也要加
    await clean(B, { 0: over(21), 1: Object.assign({}, same0, over(21)) });
    assert.ok((await B.api(B.admin, 'joinOrders', { groups: [[a, b]], on: true, noCut: [a], seen: await see(B, [a, b]) })).ok);
    await B.put({ [b]: { refund: '21' } });
    const v = (await B.get(b)).version;
    assert.ok((await B.api(B.admin, 'setWish', { act: 'meet', orderIds: [a], noCut: [a, b], seen: await see(B, [a, b]) })).ok);
    x = await B.get(b);
    assert.deepStrictEqual([x.refund, x.version], ['', v + 1], '見面都抵掉了，版本只加一次');
  });

  await both('兩筆一起面交：客人看到的是全部加起來的金額和筆數；一筆取消就只算自己', async (B) => {
    await clean(B, { 1: same0 });
    const [a, b] = IDS;
    const seen = await see(B, [a, b]);
    assert.ok((await B.api(B.admin, 'joinOrders', { groups: [[a, b]], on: true, seen })).ok);
    assert.ok((await B.api(B.admin, 'setWish', { act: 'meet', orderIds: [a], seen })).ok);
    assert.deepStrictEqual(await pay(B, 'wish0@example.com', a), [2, 2, 'wait']);
    await B.put({ [b]: { payStatus: '已取消' } });
    assert.deepStrictEqual(await pay(B, 'wish0@example.com', a), [1, 1, 'wait']);
  });

  await both('兩筆一起面交、其中一筆缺貨：可以自己按到貨；交貨還是要整包一起', async (B) => {
    await clean(B, { 1: same0 });
    const [a, b] = IDS;
    const seen = await see(B, [a, b]);
    const up = async (id, shipStatus) => (await B.api(B.admin, 'update', { changes: [{ orderId: id, version: (await B.get(id)).version, fields: { shipStatus } }] })).results[0];
    assert.ok((await B.api(B.admin, 'joinOrders', { groups: [[a, b]], on: true, seen })).ok);
    assert.ok((await up(a, '缺貨')).ok);
    assert.ok((await B.api(B.admin, 'setWish', { act: 'meet', orderIds: [a], seen })).ok);
    assert.ok((await up(a, '未匯入')).ok, '到貨了');
    assert.strictEqual((await up(a, '已出貨')).reason, 'JOINED', '不能只交一筆');
    assert.ok((await B.api(B.admin, 'setWish', { act: 'done', orderIds: [a] })).ok);
    assert.strictEqual((await up(a, '未匯入')).reason, 'JOINED', '不能只改回一筆');
  });

  await both('只有團主和系統管理者能用；亂傳的內容不收', async (B) => {
    await clean(B);
    for (const who of ['wish0@example.com', B.helper]) assert.ok(['FORBIDDEN', 'HELPER'].includes((await B.api(who, 'setWish', { act: 'meet', orderIds: [IDS[0]], seen: {} })).error), who);
    const bad = [{ act: 'x' }, { act: 'constructor', orderIds: [IDS[0]] }, { act: 'send', orderIds: [] }, { act: 'send', orderIds: 'A-0030', seen: {} }, { act: 'send', orderIds: [IDS[0]] }];
    for (const p of bad) assert.strictEqual((await B.api(B.admin, 'setWish', p)).error, 'BAD_REQUEST', JSON.stringify(p));
    assert.strictEqual((await B.api(B.admin, 'setWish', { act: 'send', orderIds: ['Z-9999'], seen: {} })).error, 'NOT_FOUND');
    const cur = await B.get(IDS[0]);
    if (B === REAL) for (const k of ['deliver', 'noCut', 'wishSeen']) assert.strictEqual((await B.api(B.admin, 'update', { changes: [{ orderId: IDS[0], version: cur.version, fields: { [k]: '是' } }] })).error, 'BAD_REQUEST', '不能用一般修改硬塞 ' + k);
  });

  await both('筆數：每一筆都剛好在一個地方（還沒選、面交、可以分批、已分批），沒有訂單不見', async (B) => {
    await clean(B, { 0: { buyerNote: '想面交' }, 1: { buyerNote: '一起寄' } });
    await B.api(B.admin, 'setWish', { act: 'meet', orderIds: [IDS[0]], seen: await see(B, [IDS[0]]) });
    const r = await batch(B, IDS);
    assert.deepStrictEqual([r.rows.length, r.skipped.length], [3, 2]);
    assert.deepStrictEqual(r.skipped.map((x) => /面交，不用寄/.test(x.reason) ? 'meet' : /要先看的/.test(x.reason) ? 'wish' : x.reason), ['meet', 'wish']);
    const total = (await B.api(B.admin, 'adminList')).rows.length;
    await B.api(B.admin, 'setWish', { act: 'done', orderIds: [IDS[0]] });
    assert.strictEqual((await B.api(B.admin, 'adminList')).rows.length, total);
  });

  await test('舊訂單（試算表還沒有這三欄）：新版自動補欄位，舊資料不動、照常處理', () => {
    const E2 = createEnv();
    E2.gas.setup(); E2.setSetting('GOOGLE_CLIENT_ID', E2.CLIENT_ID); E2.gas.createDemoData(); E2.call(E2.owner, 'sync');
    const sh = E2.files[E2.props.get('SS_ID')].getSheetByName('訂單');
    const n = FIELDS.indexOf('deliver'); // 這三欄和之後才加的都還沒有
    const before = sh.data.map((r) => { r.length = Math.min(r.length, n); return JSON.stringify(r); });
    assert.ok(!sh.data[0].includes('取貨方式'));
    E2.cache.clear();
    const list = E2.call(E2.owner, 'adminList');
    assert.ok(list.ok, JSON.stringify(list).slice(0, 300));
    assert.strictEqual(list.rows.length, before.length - 1);
    const id = list.rows.find((r) => r[F.payStatus] === '待對帳')[F.orderId];
    const w = E2.call(E2.owner, 'setWish', { act: 'meet', orderIds: [id], seen: { [id]: { note: list.rows.find((r) => r[F.orderId] === id)[F.buyerNote], msgs: 0 } } });
    assert.ok(w.ok, JSON.stringify(w).slice(0, 300));
    assert.deepStrictEqual(sh.data[0].slice(n, n + 3), ['取貨方式', '沒先扣21', '特別要求已看']);
    const changed = sh.data.slice(1).filter((r, i) => JSON.stringify(r.slice(0, JSON.parse(before[i + 1]).length)) !== before[i + 1]);
    assert.deepStrictEqual(changed.map((r) => r[0]), [id], '其他訂單一個字都沒動');
  });

  results.forEach(([m, n, e]) => console.log(m, n, e ? '\n   ' + (e.stack || e).split('\n').slice(0, 14).join('\n   ') : ''));
  const bad = results.filter((r) => r[0] === '✘').length;
  console.log('\n併單與面交：' + (results.length - bad) + ' / ' + results.length + ' 通過');
  process.exit(bad ? 1 : 0);
})();
