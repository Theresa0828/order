// 後端測試：node tests/backend.test.js
'use strict';
const assert = require('assert');
const { createEnv } = require('./gas-mock');

const results = [];
function test(name, fn) {
  try { fn(); results.push(['✔', name]); } catch (e) { results.push(['✘', name, e]); }
}

// ---------- 建立環境：setup + 5 張各 500 筆的測試回應表 ----------
const E = createEnv();
const { gas, call, owner } = E;
gas.setup();
E.setSetting('GOOGLE_CLIENT_ID', E.CLIENT_ID);
gas.createDemoData();

const F = gas.F;
// 消費者回報好賣+編號時，除了編號、回報時間、版本、更新時間、更新者，其他欄位都不能變
const ORDER_FIELDS_KEEP = gas.ORDER_FIELDS.map((f) => f[0]).filter((k) => ['haomaiNo', 'haomaiAt', 'version', 'updatedAt', 'updatedBy'].indexOf(k) < 0);
const sourceIds = () => {
  const sh = E.master.getSheetByName('產品來源');
  return sh.getDataRange().getValues().slice(1).map((r) => ({ code: r[0], id: r[2] }));
};
const srcSheet = (code) => E.files[sourceIds().find((s) => s.code === code).id].getSheets()[0];
const orders = () => gas.readOrders_().rows;
const ordersOf = (code) => orders().filter((r) => r[F.product] === code);
const byId = (id) => orders().find((r) => r[F.orderId] === id);
// 今天起第 n 天（寄出日要選明天以後，測試用相對日期）
const day = (n) => gas.addDays_(gas.today_(), n);
const setPlan = (product, n, more) => call(owner, 'setShipPlan', Object.assign({ product, ship: day(n), rest: true }, more));
// 團主看過備註、選好怎麼寄了（假資料很多同一個人下兩筆，沒選的不能分批）
const seenOf = (ids) => Object.fromEntries(ids.filter((id) => byId(id)).map((id) => [id, { note: byId(id)[F.buyerNote], msgs: 99 }]));
const wished = (ids) => { const r = call(owner, 'setWish', { act: 'send', orderIds: ids, seen: seenOf(ids) }); assert.ok(r.ok, JSON.stringify(r)); };
// 手機核對過、也說這次可以取貨（沒核對、沒確認的不能分批、匯出、改成已出貨）；特別要求也看過了
const phoneSeen = (ids) => {
  const t = gas.readOrders_();
  const touched = {};
  ids.forEach((id) => { const i = t.byId[id]; t.rows[i][F.phoneCheck] = gas.phoneMark_(gas.normPhone_(t.rows[i][F.phone]), '2026-12-20 10:00:00'); touched[i] = 1; });
  Array.from(new Set(ids.map((id) => t.rows[t.byId[id]][F.product]))).filter((p) => !gas.plans_()[p]).forEach((p) => assert.ok(setPlan(p, 10).ok));
  ids.forEach((id) => { const r = t.rows[t.byId[id]]; const p = gas.plans_()[r[F.product]]; r[F.shipAsk] = gas.shipMark_(p.ship, p.arrive, '可以', 'x'); r[F.wishSeen] = ['照常寄', 'x', 99, String(r[F.buyerNote]).trim()].join('｜'); });
  gas.writeOrders_(t, touched);
  gas.bumpDataVersion_();
};
const sync = (payload = {}) => {
  const res = call(owner, 'sync', payload);
  assert.ok(res.ok, JSON.stringify(res));
  return Object.fromEntries(res.report.map((r) => [r.product, r]));
};
const appendResponse = (code, values) => {
  const sh = srcSheet(code);
  const head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const row = head.map((h) => (values[h] === undefined ? '' : values[h]));
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
};
const colOf = (code, header) => srcSheet(code).getRange(1, 1, 1, srcSheet(code).getLastColumn()).getValues()[0].indexOf(header) + 1;
// 真實表單的長標題
const H_PAY = '匯款金額：\n**訂購金額+5(包材費)-21(開賣場)=實際轉帳金額**';
const H_L5 = '匯款末五碼： (匯款後請再次通知小編~以便確認收件資訊)*';
const H_NOTIFY = '【出貨通知】\n**請務必幫小編填寫正確~~以便訂單確認及出貨通知**';
const post = (body) => JSON.parse(gas.doPost({ postData: { contents: JSON.stringify(body) } }).getContent());

test('setup 建立 5 個工作表，且不覆蓋已存在的工作表', () => {
  const names = E.master.getSheets().map((s) => s.getName());
  ['設定', '管理員', '產品來源', '訂單', '修改紀錄'].forEach((n) => assert.ok(names.includes(n), n));
  E.master.getSheetByName('設定').getRange(3, 2).setValue('自訂名稱');
  gas.setup();
  assert.strictEqual(E.master.getSheetByName('設定').getRange(3, 2).getValues()[0][0], '自訂名稱');
  E.master.getSheetByName('設定').getRange(3, 2).setValue('團購訂單查詢');
});

test('第一次同步：5 個產品各 500 筆，全部匯入且筆數核對一致', () => {
  const rep = sync();
  ['A', 'B', 'C', 'D', 'E'].forEach((c) => {
    assert.strictEqual(rep[c].ok, true, c + ' ' + rep[c].message);
    assert.strictEqual(rep[c].sourceCount, 500);
    assert.strictEqual(rep[c].systemCount, 500);
    assert.strictEqual(rep[c].added, 500);
    assert.strictEqual(rep[c].verified, true);
  });
  const all = orders();
  assert.strictEqual(all.length, 2500);
  assert.strictEqual(new Set(all.map((r) => r[F.orderId])).size, 2500, '訂單編號不可重複');
  assert.strictEqual(byId('A-0001')[F.sourceRow], 2);
  assert.strictEqual(byId('E-0500')[F.sourceRow], 501);
});

test('電話開頭的 0、末五碼開頭的 0 都被完整保留', () => {
  const all = orders();
  assert.ok(all.every((r) => /^09\d{8}$/.test(r[F.phone])), '電話格式');
  const z = all.filter((r) => r[F.payLast5] !== '');
  assert.ok(z.every((r) => /^\d{5}$/.test(r[F.payLast5])), '末五碼應保留 5 碼');
});

test('重複同步不會重複匯入，也不會產生變動', () => {
  const rep = sync();
  Object.values(rep).forEach((r) => {
    assert.strictEqual(r.added, 0);
    assert.strictEqual(r.changed, 0);
    assert.strictEqual(r.verified, true);
  });
  assert.strictEqual(orders().length, 2500);
});

test('匯入時自動判斷對帳狀態：有後五碼＝待對帳，沒有＝未匯款', () => {
  orders().forEach((r) => {
    assert.strictEqual(r[F.payStatus], r[F.payLast5] === '' ? '未匯款' : '待對帳');
    assert.strictEqual(r[F.shipStatus], '未匯入');
  });
  assert.strictEqual(gas.initialPayStatus_({ payLast5: '12345', payAmount: 300, amount: 350 }), '待對帳', '金額對不上也先待對帳，由團主看銀行決定');
  assert.strictEqual(gas.initialPayStatus_({ payLast5: '12345', payAmount: 350, amount: 350 }), '待對帳');
  assert.strictEqual(gas.amountCheck_(350, 300), '不符（少 50）');
  assert.strictEqual(gas.amountCheck_(350, ''), '未填');
});

test('消費者只看得到自己的訂單，姓名電話有遮蔽', () => {
  const res = call(owner, 'myOrders');
  assert.ok(res.ok);
  assert.deepStrictEqual(res.orders.map((o) => o.orderId).sort(), ['A-0003', 'B-0010', 'C-0020']);
  res.orders.forEach((o) => {
    assert.ok(!('rawEmail' in o) && !('email' in o) && !('noteInternal' in o) && !('payAmount' in o) && !('updatedBy' in o), '不可回傳內部欄位');
    assert.ok(o.payLast5 === '' || /^\d{5}$/.test(o.payLast5), '自己的後五碼要原樣回傳（保留開頭的 0）');
    assert.ok(/^09\d{2}-\*\*\*-\d{3}$/.test(o.phone), o.phone);
    assert.ok(o.name.includes('○'));
  });
  const other = call('someone.else@gmail.com', 'myOrders');
  assert.strictEqual(other.orders.length, 0);
});

test('Gmail 登入時，同手機但用其他 Email 下的訂單只回傳筆數，不回傳內容', () => {
  const myPhone = byId('A-0003')[F.phone];
  const before = call(owner, 'myOrders');
  const t = gas.readOrders_();
  const i = t.rows.findIndex((r) => gas.normEmail_(r[F.email]) !== gas.normEmail_(owner) && r[F.phone] !== myPhone);
  const other = t.rows[i][F.orderId];
  const oldPhone = t.rows[i][F.phone];
  const oldPay = t.rows[i][F.payStatus];
  const setPhone = (p) => { const tt = gas.readOrders_(); const j = tt.rows.findIndex((r) => r[F.orderId] === other); tt.rows[j][F.phone] = p; gas.writeOrders_(tt, { [j]: true }); gas.bumpDataVersion_(); };
  try {
    setPhone(myPhone);
    const res = call(owner, 'myOrders');
    assert.strictEqual(res.otherPhoneOrders, before.otherPhoneOrders + 1);
    assert.deepStrictEqual(res.orders.map((o) => o.orderId).sort(), before.orders.map((o) => o.orderId).sort(), '只列自己 Email 的訂單');
    assert.ok(!JSON.stringify(res).includes(other), '別的 Email 的訂單內容不能回傳');
    // 取消的不算
    call(owner, 'update', { changes: [{ orderId: other, version: byId(other)[F.version], fields: { payStatus: '已取消' } }] });
    assert.strictEqual(call(owner, 'myOrders').otherPhoneOrders, before.otherPhoneOrders);
    // 用電話＋末五碼查就看得到全部
    const l5 = String(byId('A-0003')[F.payLast5]);
    if (/^\d{5}$/.test(l5)) {
      const ph = post({ action: 'lookup', phone: myPhone, last5: l5 });
      assert.ok(ph.ok && ph.orders.some((o) => o.orderId === other), JSON.stringify(ph).slice(0, 200));
    }
  } finally {
    setPhone(oldPhone);
    call(owner, 'update', { changes: [{ orderId: other, version: byId(other)[F.version], fields: { payStatus: oldPay } }] });
  }
});

test('Gmail 的點、大小寫、+後綴不影響查詢', () => {
  assert.strictEqual(call('OwnerTest@Gmail.com', 'myOrders').orders.length, 3);
  assert.strictEqual(call('ownertest+abc@gmail.com', 'myOrders').orders.length, 3);
});

test('無效、偽造、過期、別的網站的憑證都會被拒絕', () => {
  assert.strictEqual(call('', 'myOrders').error, 'AUTH');
  assert.strictEqual(call(owner, 'myOrders', {}, { badSig: true }).error, 'AUTH');
  assert.strictEqual(call(owner, 'myOrders', {}, { expIn: -10 }).error, 'AUTH');
  assert.strictEqual(call(owner, 'myOrders', {}, { aud: 'other-site' }).error, 'AUTH');
});

test('非管理員不能使用任何後台功能', () => {
  ['adminList', 'sync', 'update', 'log', 'setHaomai', 'previewAs', 'reply', 'msgStatus', 'messages'].forEach((a) => {
    assert.strictEqual(call('hacker@gmail.com', a, { changes: [] }).error, 'FORBIDDEN', a);
  });
});

test('後台修改狀態：有版本檢查，兩人同時改同一筆不會互相覆蓋', () => {
  const v = byId('A-0001')[F.version];
  const r1 = call(owner, 'update', { changes: [{ orderId: 'A-0001', version: v, fields: { payStatus: '下單成功', noteCustomer: '已收到，謝謝' } }] });
  assert.ok(r1.ok && r1.results[0].ok);
  const r2 = call(owner, 'update', { changes: [{ orderId: 'A-0001', version: v, fields: { payStatus: '未匯款' } }] });
  assert.strictEqual(r2.results[0].reason, 'CONFLICT');
  assert.strictEqual(byId('A-0001')[F.payStatus], '下單成功');
  assert.strictEqual(byId('A-0001')[F.version], v + 1);
  const log = call(owner, 'log', { orderId: 'A-0001' });
  assert.ok(log.entries.some((e) => e[2] === '後台修改' && e[4] === '對帳狀態' && e[6] === '下單成功' && e[1] === owner));
});

test('批次更新 300 筆一次完成，其他訂單不受影響', () => {
  const before = orders();
  const targets = before.filter((r) => r[F.product] === 'B').slice(0, 300);
  phoneSeen(targets.map((r) => r[F.orderId]));
  const res = call(owner, 'update', {
    changes: targets.map((r) => ({ orderId: r[F.orderId], version: r[F.version], fields: { payStatus: '下單成功', shipStatus: '已出貨' } })),
  });
  assert.ok(res.results.every((x) => x.ok));
  const after = orders();
  assert.strictEqual(after.filter((r) => r[F.shipStatus] === '已出貨').length, 300);
  after.forEach((r, i) => {
    if (r[F.product] !== 'B') assert.deepStrictEqual(r, before[i]);
  });
});

test('改一筆狀態：只動那一筆；沒對帳不能匯入好賣+或出貨；對帳退回不會洗掉出貨進度', () => {
  const before = orders();
  const r0 = before.find((r) => r[F.product] === 'C' && r[F.payStatus] === '待對帳' && r[F.shipStatus] === '未匯入');
  const id = r0[F.orderId];
  // 沒對帳就要出貨、匯入好賣+：擋下，一個欄位都不動
  for (const st of ['已出貨', '已匯入好賣+']) {
    const res = call(owner, 'update', { changes: [{ orderId: id, version: r0[F.version], fields: { shipStatus: st } }] });
    assert.strictEqual(res.results[0].ok, false);
    assert.strictEqual(res.results[0].reason, 'NOT_PAID');
  }
  assert.deepStrictEqual(byId(id), r0);
  // 對帳成功：只改對帳，出貨狀態不會自己跑；其他訂單完全不變
  let res = call(owner, 'update', { changes: [{ orderId: id, version: r0[F.version], fields: { payStatus: '下單成功' } }] });
  assert.ok(res.results[0].ok, JSON.stringify(res));
  assert.strictEqual(res.rows.length, 1);
  assert.strictEqual(res.rows[0][F.orderId], id, '回傳改好的那一列');
  assert.strictEqual(byId(id)[F.shipStatus], '未匯入');
  orders().forEach((r, i) => { if (r[F.orderId] !== id) assert.deepStrictEqual(r, before[i]); });
  // 手機還沒核對：對帳成功了也不能直接改成匯入好賣+、已出貨；核對過才可以
  for (const st of ['已出貨', '已匯入好賣+']) {
    const no = call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { shipStatus: st } }] });
    assert.strictEqual(no.results[0].reason, 'PHONE_WAIT');
  }
  assert.strictEqual(byId(id)[F.shipStatus], '未匯入');
  phoneSeen([id]);
  // 已匯入好賣+之後退回待對帳：出貨進度不會被洗掉（團主自己決定要不要到好賣+取消）
  call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { shipStatus: '已匯入好賣+' } }] });
  res = call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { payStatus: '金額有誤' } }] });
  assert.ok(res.results[0].ok);
  assert.strictEqual(byId(id)[F.shipStatus], '已匯入好賣+');
  // 改回「未匯入」隨時可以（例：匯出後發現上傳失敗）
  res = call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { shipStatus: '未匯入' } }] });
  assert.ok(res.results[0].ok);
  // 舊流程的狀態不能再寫入
  assert.strictEqual(call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { shipStatus: '請到好賣+下單' } }] }).error, 'BAD_REQUEST');
  // 版本不對（別人剛改過）還是擋下
  assert.strictEqual(call(owner, 'update', { changes: [{ orderId: id, version: 1, fields: { noteInternal: 'x' } }] }).results[0].reason, 'CONFLICT');
});

test('一次性換流程：舊的出貨狀態換成新的，其他不動；再跑一次不會再改', () => {
  const sh = E.master.getSheetByName('訂單');
  const rows = orders();
  const idx = (code) => rows.findIndex((r, k) => r[F.product] === code && r[F.payStatus] === '待對帳' && k > 0);
  const a = idx('D');
  const b = idx('E');
  const c = rows.findIndex((r, k) => r[F.product] === 'B' && r[F.payStatus] === '待對帳');
  sh.getRange(a + 2, F.shipStatus + 1).setValue('等開好賣+');
  sh.getRange(b + 2, F.shipStatus + 1).setValue('請到好賣+下單');
  sh.getRange(c + 2, F.shipStatus + 1).setValue('已在好賣+下單');
  const before = orders();
  assert.strictEqual(gas.migrateShipFlow(), 3);
  const after = orders();
  assert.strictEqual(after[a][F.shipStatus], '未匯入');
  assert.strictEqual(after[b][F.shipStatus], '未匯入');
  assert.strictEqual(after[c][F.shipStatus], '已匯入好賣+');
  after.forEach((r, k) => { if (k !== a && k !== b && k !== c) assert.deepStrictEqual(r, before[k]); });
  assert.ok(!after.some((r) => r[F.storeCode]), '不會自動帶入門市，一定要消費者自己確認');
  assert.strictEqual(gas.migrateShipFlow(), 0, '再跑一次不會再改');
  sh.getRange(c + 2, F.shipStatus + 1).setValue('未匯入'); // 還原，不影響後面的測試
});

test('表單上寫的門市只當提示：猜得出店號和店名', () => {
  assert.deepStrictEqual(gas.storeHint_('全家中山店 012345'), { code: '012345', name: '中山店' });
  assert.deepStrictEqual(gas.storeHint_('全家便利商店 六張黎店（店號：０２２１３０）'), { code: '022130', name: '六張黎店' });
  assert.deepStrictEqual(gas.storeHint_('板橋文化'), { code: '', name: '板橋文化店' });
  assert.deepStrictEqual(gas.storeHint_(''), { code: '', name: '' });
  assert.deepStrictEqual(gas.storeHint_('0912345678'), { code: '', name: '' }, '電話不是店號');
  assert.strictEqual(gas.storeKey_('全家 臺北六張黎店'), gas.storeKey_('台北六張黎'));
  assert.notStrictEqual(gas.storeKey_('八德新市店'), gas.storeKey_('八德興豐店'));
});

test('不合法的狀態值整批拒絕，一筆都不寫入', () => {
  const a = byId('C-0001'), b = byId('C-0002');
  const res = call(owner, 'update', { changes: [
    { orderId: 'C-0001', version: a[F.version], fields: { payStatus: '下單成功' } },
    { orderId: 'C-0002', version: b[F.version], fields: { payStatus: '亂寫的狀態' } },
  ] });
  assert.strictEqual(res.error, 'BAD_REQUEST');
  assert.strictEqual(byId('C-0001')[F.payStatus], a[F.payStatus]);
  const res2 = call(owner, 'update', { changes: [{ orderId: 'C-0001', version: a[F.version], fields: { amount: 1 } }] });
  assert.strictEqual(res2.error, 'BAD_REQUEST', '不能從後台改表單原始欄位');
});

test('消費者修改表單回應：內容更新並標記「內容已變動」，對帳狀態保留', () => {
  const sh = srcSheet('A');
  sh.getRange(2, colOf('A', '訂購數量')).setValue('一組10條 450, 一組20條 $900');
  const t = new Date(); // 修改後時間會變晚
  sh.getRange(2, colOf('A', '時間戳記')).setValue(t);
  const rep = sync();
  assert.strictEqual(rep.A.changed, 1);
  assert.strictEqual(rep.A.verified, true);
  const o = byId('A-0001');
  assert.strictEqual(o[F.qty], 2);
  assert.strictEqual(o[F.amount], 1350);
  assert.strictEqual(o[F.expected], 1334);
  assert.strictEqual(o[F.changed], '是');
  assert.strictEqual(o[F.payStatus], '下單成功', '已對帳狀態不可被覆蓋');
  assert.strictEqual(o[F.noteCustomer], '已收到，謝謝');
  const log = call(owner, 'log', { orderId: 'A-0001' });
  const changes = log.entries.filter((e) => e[2] === '同步：表單內容變動');
  // 原本的數量或金額可能剛好一樣，至少其中一個有變動並記下來
  assert.ok(changes.some((e) => (e[4] === '數量' && e[6] === '2') || (e[4] === '應付金額' && e[6] === '1350')), JSON.stringify(changes));
  assert.ok(changes.some((e) => e[4] === '款式'), '款式的變動也要記下來');
});

test('新增回應：接續編號、筆數一致', () => {
  for (let i = 0; i < 3; i++) {
    appendResponse('B', { 時間戳記: new Date(), 電子郵件地址: `new${i}@gmail.com`, 名字: '新客人', 電話: "'0911222333", '第 3 欄': '繞遠路吊飾', 訂購數量: '單個 220' });
  }
  const rep = sync();
  assert.strictEqual(rep.B.added, 3);
  assert.strictEqual(rep.B.sourceCount, 503);
  assert.strictEqual(rep.B.verified, true);
  assert.ok(byId('B-0501') && byId('B-0502') && byId('B-0503'));
  assert.strictEqual(byId('B-0501')[F.payStatus], '未匯款');
});

test('有人在回應表刪除中間一列：該產品暫停同步，一筆都不寫入，強制同步也不行', () => {
  const sh = srcSheet('C');
  const backup = sh.data.map((r) => r.slice());
  const before = JSON.stringify(ordersOf('C'));
  sh.data.splice(100, 1); // 刪掉第 101 列，後面全部往上移
  const rep = sync();
  assert.strictEqual(rep.C.ok, false);
  assert.strictEqual(rep.C.blocked, true);
  assert.strictEqual(rep.C.canForce, false);
  assert.ok(rep.C.identity.length > 0);
  assert.strictEqual(JSON.stringify(ordersOf('C')), before, 'C 的訂單不可有任何改變');
  assert.strictEqual(rep.A.ok, true, '其他產品照常同步');
  const forced = sync({ force: true });
  assert.strictEqual(forced.C.ok, false);
  assert.strictEqual(JSON.stringify(ordersOf('C')), before);
  sh.data = backup; // 復原（例如用版本紀錄還原）
  const rep2 = sync();
  assert.strictEqual(rep2.C.ok, true);
  assert.strictEqual(rep2.C.changed, 0);
  assert.strictEqual(rep2.C.verified, true);
});

test('有人排序回應表：暫停同步，不寫入', () => {
  const sh = srcSheet('D');
  const backup = sh.data.map((r) => r.slice());
  const before = JSON.stringify(ordersOf('D'));
  const body = sh.data.slice(1);
  const ec = colOf('D', '名字') - 1;
  body.sort((a, b) => String(a[ec]).localeCompare(String(b[ec])) * -1);
  sh.data = [sh.data[0]].concat(body);
  const rep = sync();
  assert.strictEqual(rep.D.blocked, true);
  assert.strictEqual(JSON.stringify(ordersOf('D')), before);
  sh.data = backup;
  assert.strictEqual(sync().D.changed, 0);
});

test('回應被清空：預設暫停；確認後強制同步只標記「來源已消失」，不刪訂單', () => {
  const sh = srcSheet('D');
  const last = sh.getLastRow();
  const width = sh.getLastColumn();
  const backup = sh.getRange(last, 1, 1, width).getValues()[0];
  sh.getRange(last, 1, 1, width).clearContent();
  const rep = sync();
  assert.strictEqual(rep.D.blocked, true);
  assert.strictEqual(rep.D.canForce, true);
  const forced = sync({ force: true });
  assert.strictEqual(forced.D.ok, true);
  assert.strictEqual(forced.D.missing, 1);
  assert.strictEqual(forced.D.sourceCount, 499);
  assert.strictEqual(forced.D.systemCount, 499);
  assert.strictEqual(forced.D.verified, true);
  assert.strictEqual(ordersOf('D').length, 500, '訂單不會被刪除');
  assert.strictEqual(byId('D-0500')[F.sourceMissing], '是');
  sh.getRange(last, 1, 1, width).setValues([backup.map((v) => (typeof v === 'string' ? "'" + v : v))]);
  const rep3 = sync();
  assert.strictEqual(rep3.D.restored, 1);
  assert.strictEqual(byId('D-0500')[F.sourceMissing], '');
});

test('消費者改了 Email：需要團購主確認後才套用，並更新查詢 Email', () => {
  const sh = srcSheet('A');
  sh.getRange(11, colOf('A', '電子郵件地址')).setValue('fixed.typo@gmail.com');
  const rep = sync();
  assert.strictEqual(rep.A.blocked, true);
  assert.deepStrictEqual(rep.A.identity.map((x) => x.orderId), ['A-0010']);
  const rep2 = sync({ accept: ['A-0010'] });
  assert.strictEqual(rep2.A.ok, true);
  assert.strictEqual(byId('A-0010')[F.email], 'fixed.typo@gmail.com');
  assert.strictEqual(call('fixedtypo@gmail.com', 'myOrders').orders.length, 1);
});

test('公式注入與特殊字元原樣存成文字', () => {
  appendResponse('E', { 時間戳記: new Date(), 電子郵件地址: 'evil@gmail.com', 名字: "'=IMPORTRANGE(\"x\",\"A1\")", 電話: "'0987000111", '第 3 欄': "'+cmd", 訂購數量: '銀色 250' });
  const rep = sync();
  assert.strictEqual(rep.E.added, 1);
  const o = byId('E-0501');
  assert.strictEqual(o[F.name], '=IMPORTRANGE("x","A1")');
  assert.strictEqual(o[F.variant], '+cmd・銀色');
  assert.strictEqual(o[F.phone], '0987000111');
  const raw = E.master.getSheetByName('訂單').data.flat();
  assert.ok(!raw.some((v) => v && v.__formula), '訂單工作表不可出現公式');
});

test('後台把 Yahoo 信箱改成 Gmail 後，消費者馬上查得到（快取會更新）', () => {
  const o = orders().find((r) => r[F.email].endsWith('@yahoo.com.tw'));
  assert.ok(o);
  assert.strictEqual(call('real.buyer@gmail.com', 'myOrders').orders.length, 0);
  const res = call(owner, 'update', { changes: [{ orderId: o[F.orderId], version: o[F.version], fields: { email: 'Real.Buyer@gmail.com' } }] });
  assert.ok(res.results[0].ok);
  const mine = call('realbuyer@gmail.com', 'myOrders').orders;
  assert.deepStrictEqual(mine.map((x) => x.orderId), [o[F.orderId]]);
  assert.strictEqual(byId(o[F.orderId])[F.rawEmail], o[F.rawEmail], '原始表單 Email 保留');
});

test('同步不會把後台改過的查詢 Email 改回去', () => {
  const o = orders().find((r) => r[F.email] === 'real.buyer@gmail.com');
  sync();
  assert.strictEqual(byId(o[F.orderId])[F.email], 'real.buyer@gmail.com');
});

test('有人在「訂單」工作表插入欄位：系統停止，不會錯位寫入', () => {
  const sh = E.master.getSheetByName('訂單');
  const backup = sh.data.map((r) => r.slice());
  sh.data.forEach((r) => r.splice(3, 0, ''));
  const res = call(owner, 'sync');
  assert.strictEqual(res.error, 'SCHEMA');
  sh.data = backup;
});

test('修改後的回應表欄位標題對不上：該產品回報錯誤，不寫入', () => {
  const sh = srcSheet('B');
  const c = colOf('B', '名字');
  sh.getRange(1, c).setValue('訂購人名字');
  const rep = sync();
  assert.strictEqual(rep.B.ok, false);
  assert.ok(rep.B.message.includes('找不到欄位「名字」'));
  sh.getRange(1, c).setValue('名字');
});

test('最後總核對：每一列表單回應都恰好對應一筆訂單', () => {
  const rep = sync();
  ['A', 'B', 'C', 'D', 'E'].forEach((code) => {
    const sh = srcSheet(code);
    const nonEmpty = sh.getDataRange().getDisplayValues().slice(1).filter((r) => r.some((x) => x !== '')).length;
    assert.strictEqual(rep[code].sourceCount, nonEmpty);
    assert.strictEqual(rep[code].systemCount, nonEmpty);
    assert.strictEqual(rep[code].verified, true);
  });
});

test('clearTestData 在有真實來源時拒絕執行', () => {
  const sh = E.master.getSheetByName('產品來源');
  const old = sh.getRange(2, 3).getValues()[0][0];
  sh.getRange(2, 3).setValue('REALSHEETID0000000000000000000');
  assert.throws(() => gas.clearTestData(), /非測試/);
  assert.strictEqual(orders().length > 0, true);
  sh.getRange(2, 3).setValue(old);
});

test('打不開的回應表：只有那一團顯示白話原因，其他團照常同步', () => {
  const sh = E.master.getSheetByName('產品來源');
  const old = sh.getRange(2, 3).getValues()[0][0];
  sh.getRange(2, 3).setValue('NOSUCHSHEET0000000000000000000');
  try {
    const res = call(owner, 'sync', {});
    assert.ok(res.ok, JSON.stringify(res));
    const bad = res.report[0];
    assert.strictEqual(bad.ok, false);
    assert.ok(/打不開/.test(bad.message), bad.message);
    assert.ok(res.report.slice(1).every((r) => r.ok), '其他團不受影響');
  } finally {
    sh.getRange(2, 3).setValue(old);
  }
});

test('真實表單的各種填法：匯款金額算式、末五碼夾文字、上午下午時間', () => {
  [['434', 434], ['450+5-21=434', 434], ['$900+5-21=884', 884], ['（450+5）-21=434', 434], ['450元+5-21=434', 434],
    ['434+900,共匯款兩次', 1334], ['450+5-21=434‧', 434], ['450+5-21= 434', 434], ['450+5-21=$434', 434], ['$450+$5-21=434', 434],
    ['450+5=455', 455], ['１３３４', 1334], ['沒有數字', '']].forEach(([i, o]) => assert.strictEqual(gas.parsePay_(i), o, i));
  [['12345', '12345'], ['（帳號123）54321', '54321'], ['末五碼： 12345', '12345'], ['12345 (12/13/10:30)', '12345'],
    ['12345(67890)', '12345/67890'], ['12345已匯款', '12345'], ['０２４６８', '02468']].forEach(([i, o]) => assert.strictEqual(gas.parseLast5_(i, false), o, i));
  assert.strictEqual(gas.parseLast5_('1234', true), '01234', '試算表吃掉開頭的 0 要補回來');
  assert.strictEqual(gas.parseFormTime_('2026/12/13 上午 10:01:00'), '2026-12-13 10:01:00');
  assert.strictEqual(gas.parseFormTime_('2026/12/13 下午 1:05:09'), '2026-12-13 13:05:09');
  assert.strictEqual(gas.parseFormTime_('2026/12/13 上午 12:30:00'), '2026-12-13 00:30:00');
  assert.strictEqual(gas.parseAdjust_('+5-21'), -16);
  assert.strictEqual(gas.parseAdjust_(''), 0);
});

test('真實表單格式匯入：選項算數量和金額、應匯金額比對、保留原文、社群帳號與門市', () => {
  appendResponse('A', {
    時間戳記: new Date(), 電子郵件地址: 'shape.one@yahoo.com.tw', 名字: '形狀一', 'Threads帳號': '', '脆帳號/LINE': 'shape_one', 電話: 912000111,
    '第 3 欄': '刺青吊飾', 訂購數量: '一組10條 450, 一組20條 $900, 一組30條 $1350',
    [H_PAY]: '2700+5-21=2684', [H_L5]: "'（帳號末五碼）02468", [H_NOTIFY]: 'Threads', 全家門市及門市店號: '全家中山店 012345', 備註或特殊需求: '想一起寄',
  });
  appendResponse('A', {
    時間戳記: new Date(), 電子郵件地址: 'shape.two@gmail.com', 名字: '形狀二', '脆帳號/LINE': 'line_two', 電話: "'0912000222",
    '第 3 欄': '刺青吊飾', 訂購數量: '一組10條 450', [H_PAY]: 455, [H_L5]: 1357, [H_NOTIFY]: 'LINE', 全家門市及門市店號: '全家信義店 654321',
  });
  const rep = sync();
  assert.strictEqual(rep.A.added, 2);
  const [a, b] = ordersOf('A').slice(-2);
  assert.strictEqual(a[F.qty], 3);
  assert.strictEqual(a[F.amount], 2700);
  assert.strictEqual(a[F.expected], 2684);
  assert.strictEqual(a[F.payAmount], 2684);
  assert.strictEqual(a[F.amountCheck], '相符');
  assert.strictEqual(a[F.variant], '刺青吊飾・一組10條、一組20條、一組30條');
  assert.strictEqual(a[F.payLast5], '02468');
  assert.ok(a[F.payRaw].includes('末五碼填「(帳號末五碼)02468」'), a[F.payRaw]);
  assert.ok(a[F.payRaw].includes('匯款金額填「2700+5-21=2684」'));
  assert.strictEqual(a[F.phone], '0912000111', '試算表把電話變數字也要補回 0');
  assert.strictEqual(a[F.social], 'shape_one');
  assert.strictEqual(a[F.notify], 'Threads');
  assert.strictEqual(a[F.store], '全家中山店 012345');
  assert.strictEqual(a[F.buyerNote], '想一起寄');
  assert.strictEqual(a[F.payStatus], '待對帳');
  assert.strictEqual(b[F.amountCheck], '不符（多 21）');
  assert.strictEqual(b[F.payStatus], '待對帳', '金額對不上先待對帳');
  assert.strictEqual(b[F.payLast5], '01357');
  assert.strictEqual(sync().A.changed, 0, '再同步一次不會誤判成有變動');
});

test('虎爺表單格式：單價寫在標題、組數用填的、兩個 Email 欄、沒有門市題也能匯入', () => {
  assert.strictEqual(gas.unitPrice_('訂購數量（1組5張$150）\n請填組數'), 150);
  assert.strictEqual(gas.unitPrice_('訂購數量'), 0);
  [['1', 1], ['2組', 2], ['1組5張', 1], ['20組', 20], ['３', 3]].forEach(([v, n]) => assert.strictEqual(gas.qtyOf_(v.replace('３', '3'), 150), n, v));
  assert.strictEqual(gas.qtyOf_('一組10條 450', 0), 1);
  assert.strictEqual(gas.qtyOf_('一組10條 450, 一組20條 $900', 0), 2);
  assert.strictEqual(gas.parsePay_('305(多轉的就不用退.忘記扣21元.）'), 305);
  assert.strictEqual(gas.parsePay_('150*2+5-21=284 '), 284);
  const d = ordersOf('D');
  assert.strictEqual(d.length, 500);
  d.forEach((r) => {
    assert.strictEqual(r[F.amount], r[F.qty] * 150, r[F.orderId]);
    assert.strictEqual(r[F.expected], r[F.qty] * 150 - 16);
    assert.ok(r[F.rawEmail].includes('@'), '兩個 Email 欄取有填的那個');
    assert.strictEqual(r[F.variant], '', '款式和團名一樣時不重複顯示');
    assert.strictEqual(r[F.store], '');
  });
  assert.ok(d.some((r) => String(r[F.amountCheck]).startsWith('不符')), '有忘記扣 21 的會被標出來');
  assert.ok(d.filter((r) => r[F.payAmount] !== '').every((r) => r[F.payAmount] >= 134), '括號裡的說明數字不能算進匯款金額');
});

test('奇怪的數量和匯款填法：中文數字、乘法、看不懂就留空不算成 0 元', () => {
  [['兩組', 2], ['三組', 3], ['十組', 10], ['十二組', 12], ['二十組', 20]].forEach(([v, n]) => assert.strictEqual(gas.qtyOf_(v, 150), n, v));
  assert.strictEqual(gas.parsePay_('150*2+5-21'), 284);
  assert.strictEqual(gas.parsePay_('150x3+5-21'), 434);
  assert.strictEqual(gas.parsePay_('150*2+5-21=284'), 284);
  assert.strictEqual(gas.parsePay_('434+900,共匯款兩次'), 1334);
  appendResponse('D', { 時間戳記: new Date(), 電子郵件: 'odd.qty@gmail.com', 名字: '測試', 電話: '0911222333', '訂購數量（1組5張$150）\n請填組數': '看照片' });
  appendResponse('D', { 時間戳記: new Date(), 電子郵件: 'zh.qty@gmail.com', 名字: '測試', 電話: '0911222444', '訂購數量（1組5張$150）\n請填組數': '兩組' });
  sync();
  const d = ordersOf('D');
  const odd = d.find((r) => r[F.rawEmail] === 'odd.qty@gmail.com');
  assert.strictEqual(odd[F.qty], '');
  assert.strictEqual(odd[F.amount], '');
  assert.strictEqual(odd[F.expected], '', '看不懂數量時不能算出負的應匯金額');
  assert.ok(odd[F.payRaw].includes('數量填「看照片」'));
  const zh = d.find((r) => r[F.rawEmail] === 'zh.qty@gmail.com');
  assert.strictEqual(zh[F.amount], 300);
  assert.strictEqual(zh[F.expected], 284);
});

test('表單的「全家門市」題目被改名：這團停止更新，不會默默漏掉新訂單的門市', () => {
  const ci = colOf('A', '全家門市及門市店號');
  assert.ok(ci > 0);
  const sh = srcSheet('A');
  const old = sh.getRange(1, ci).getValues()[0][0];
  sh.getRange(1, ci).setValue('取貨門市（請填全家）');
  const before = ordersOf('A').map((r) => r[F.store]).join();
  const res = call(owner, 'sync', {});
  const a = res.report.find((r) => r.product === 'A');
  assert.strictEqual(a.ok, false);
  assert.ok(a.message.includes('全家門市'), a.message);
  assert.strictEqual(ordersOf('A').map((r) => r[F.store]).join(), before, '門市資料不能被清掉');
  sh.getRange(1, ci).setValue(old);
  assert.strictEqual(sync().A.ok, true);
});

test('電話雜湊有祕密鹽：同一支電話的快取鍵不等於單純 SHA-256', () => {
  assert.notStrictEqual(gas.keyedHash_('0912345678'), gas.sha256_('0912345678'));
  assert.strictEqual(gas.keyedHash_('0912345678'), gas.keyedHash_('0912345678'));
});

test('沒有 Gmail：用電話＋末五碼查詢，不用登入；只回傳該電話的訂單，個資遮蔽', () => {
  const res = post({ action: 'lookup', phone: '0912-000-111', last5: '02468' });
  assert.ok(res.ok, JSON.stringify(res));
  assert.strictEqual(res.phone, '0912-***-111');
  assert.strictEqual(res.orders.length, 1);
  const o = res.orders[0];
  assert.ok(!('store' in o) && !('social' in o) && !('email' in o) && !('buyerNote' in o), '門市、社群帳號、Email 不給消費者頁');
  assert.strictEqual(o.name, '形○一');
  assert.strictEqual(post({ action: 'lookup', phone: '0912000111', last5: '1234' }).error, 'BAD_REQUEST');
  assert.strictEqual(post({ action: 'lookup', phone: '12345', last5: '02468' }).error, 'BAD_REQUEST');
});

test('輕量自動同步：沒有新回覆就跳過，有新回覆才匯入；超過 1 小時會完整核對一次', () => {
  const props = E.env.PropertiesService.getScriptProperties();
  sync(); // 先完整同步一次，記下每張回應表的列數
  const before = orders().length;
  // 1. 沒有新回覆：不做完整同步
  props.setProperty('LAST_FULL_SYNC_MS', String(Date.now() - 5 * 60 * 1000));
  const mark = props.getProperty('LAST_FULL_SYNC_MS');
  gas.autoSync();
  assert.strictEqual(props.getProperty('LAST_FULL_SYNC_MS'), mark, '沒有新回覆不應該完整同步');
  // 2. 有新回覆：馬上匯入
  const sh = srcSheet('A');
  const row = sh.getRange(2, 1, 1, sh.getLastColumn()).getValues()[0].slice();
  row[colOf('A', '時間戳記') - 1] = new Date();
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
  gas.autoSync();
  assert.notStrictEqual(props.getProperty('LAST_FULL_SYNC_MS'), mark, '有新回覆要完整同步');
  assert.strictEqual(orders().length, before + 1);
  // 3. 消費者改了自己的回覆（列數沒變）：1 小時內不抓，超過 1 小時的那次會抓進來
  const target = ordersOf('A').find((r) => r[F.changed] === '' && r[F.sourceMissing] !== '是');
  const rn = target[F.sourceRow];
  sh.getRange(rn, colOf('A', '時間戳記')).setValue(new Date(Date.now() + 60000));
  sh.getRange(rn, colOf('A', '訂購數量')).setValue('一組10條 450, 一組20條 $900, 一組10條 450');
  props.setProperty('LAST_FULL_SYNC_MS', String(Date.now() - 5 * 60 * 1000));
  gas.autoSync();
  assert.strictEqual(byId(target[F.orderId])[F.changed], '', '1 小時內只看列數');
  props.setProperty('LAST_FULL_SYNC_MS', String(Date.now() - 61 * 60 * 1000));
  gas.autoSync();
  assert.strictEqual(byId(target[F.orderId])[F.changed], '是', '超過 1 小時要完整核對');
});

test('團主「看他的畫面」：和消費者自己用 Gmail 登入、用電話查看到的完全一樣', () => {
  // Gmail 登入
  const mine = call(owner, 'myOrders').orders;
  const pv = call(owner, 'previewAs', { orderId: 'A-0003' });
  assert.ok(pv.ok && pv.preview, JSON.stringify(pv));
  assert.deepStrictEqual(pv.emailOrders, mine);
  assert.ok(pv.name.includes('○'), '姓名一樣遮蔽');
  // 電話查詢
  const row = orders().find((r) => r[F.phone] === '0912000111');
  const pv2 = call(owner, 'previewAs', { orderId: row[F.orderId] });
  const lk = post({ action: 'lookup', phone: '0912000111', last5: '02468' });
  assert.ok(lk.ok);
  assert.deepStrictEqual(pv2.phoneOrders, lk.orders);
  assert.strictEqual(pv2.phone, '0912-***-111');
  [].concat(pv.emailOrders, pv.phoneOrders, pv2.phoneOrders).forEach((o) => {
    assert.ok(!('noteInternal' in o) && !('store' in o) && !('rawEmail' in o) && !('updatedBy' in o), '不多給內部欄位');
  });
  assert.strictEqual(call(owner, 'previewAs', { orderId: 'Z-9999' }).error, 'NOT_FOUND');
  assert.strictEqual(call(owner, 'previewAs', {}).error, 'NOT_FOUND');
});

test('舊總表（沒有好賣+訂單編號欄）第一次讀取時自動補欄位，原本的資料完全不動', () => {
  const S = createEnv();
  S.gas.setup();
  S.gas.createDemoData();
  const sh = S.master.getSheetByName('訂單');
  const before = JSON.stringify(S.gas.readOrders_().rows.map((r) => r.slice(0, 32)));
  sh.data = sh.data.map((r) => r.slice(0, 32)); // 模擬加欄位之前的總表：只有 32 欄
  sh.maxCols = 32;
  const t = S.gas.readOrders_();
  assert.strictEqual(JSON.stringify(t.rows.map((r) => r.slice(0, 32))), before, '原本 32 欄的資料不變');
  assert.deepStrictEqual(sh.data[0].slice(32, 40), ['好賣+訂單編號', '好賣+回報時間', '全家店號', '全家店名', '門市填寫時間', '匯出好賣+時間', '好賣+取件門市', '寄件編號']);
  assert.ok(t.rows.every((r) => r[S.gas.F.haomaiNo] === ''));
});

test('消費者填取貨門市：只能填自己的、店號 6 碼＋店名、可以一次套用到自己其他訂單；匯出好賣+後就鎖住', () => {
  const KEEP = gas.ORDER_FIELDS.map((f) => f[0]).filter((k) => ['storeCode', 'storeName', 'storeAt', 'storeCheck', 'version', 'updatedAt', 'updatedBy'].indexOf(k) < 0);
  const id = 'A-0003'; // owner 自己的訂單
  const keep = byId(id).slice();
  const res = call(owner, 'setStore', { orderId: id, storeCode: ' ０２２１３０ ', storeName: ' 全家六張黎店 ' });
  assert.ok(res.ok, JSON.stringify(res));
  assert.strictEqual(res.orders[0].storeCode, '022130', '全形轉半形、去空白');
  assert.strictEqual(res.orders[0].storeName, '六張黎店', '存官方店名');
  const after = byId(id);
  KEEP.forEach((k) => assert.strictEqual(after[F[k]], keep[F[k]], k + ' 不能被改到'));
  assert.strictEqual(after[F.version], keep[F.version] + 1);
  assert.ok(after[F.storeAt], '記下填寫時間');
  const mineNow = call(owner, 'myOrders').orders.find((o) => o.orderId === id);
  assert.strictEqual(mineNow.storeCode, '022130', '消費者頁看得到');
  assert.strictEqual(mineNow.storeHint, null, '填過就不再給提示');
  assert.ok(call(owner, 'log', { orderId: id }).entries.some((e) => e[2] === '消費者填門市' && e[6] === '022130 六張黎店'));
  // 別人不能幫你填、格式不對
  assert.strictEqual(call('someone.else@gmail.com', 'setStore', { orderId: id, storeCode: '022130', storeName: '六張黎店' }).error, 'FORBIDDEN');
  assert.strictEqual(call(owner, 'setStore', { orderId: id, storeCode: '22130', storeName: '六張黎店' }).error, 'BAD_REQUEST', '少一碼');
  assert.strictEqual(call(owner, 'setStore', { orderId: id, storeCode: '0221300', storeName: '六張黎店' }).error, 'BAD_REQUEST', '多一碼');
  assert.strictEqual(call(owner, 'setStore', { orderId: id, storeCode: '022130', storeName: '' }).error, 'BAD_REQUEST', '店名必填');
  assert.strictEqual(call(owner, 'setStore', { orderId: id, storeCode: '022130', storeName: '店' }).error, 'BAD_REQUEST', '店名太短');
  // 團主用舊版本改同一筆 → 被擋（消費者剛填過），不會悄悄蓋掉
  const stale = call(owner, 'update', { changes: [{ orderId: id, version: keep[F.version], fields: { noteInternal: 'x' } }] });
  assert.strictEqual(stale.results[0].reason, 'CONFLICT');
  // 同步不會清掉填好的門市
  sync();
  assert.strictEqual(byId(id)[F.storeCode], '022130');
  // 一次套用：自己其他還沒填的都填上；已經填過、別人的不動
  const isOwner = (r) => gas.normEmail_(r[F.email]) === gas.normEmail_(owner);
  const mineIds = orders().filter((r) => isOwner(r) && r[F.orderId] !== id).map((r) => r[F.orderId]);
  assert.ok(mineIds.length >= 1, '測試資料要有同一人的其他訂單');
  const locked = mineIds.filter((x) => byId(x)[F.shipStatus] === '已出貨');
  const other = mineIds.find((x) => byId(x)[F.shipStatus] === '未匯入' && !byId(x)[F.storeCode]);
  assert.ok(other && locked.length, '測試資料要有一筆還能填、一筆已出貨的');
  const lockedBefore = locked.map((x) => byId(x).slice());
  const others = orders().filter((r) => !isOwner(r)).map((r) => r.slice());
  const all = call(owner, 'setStore', { orderId: id, storeCode: '022131', storeName: '樹林新柑園店', applyAll: true });
  assert.ok(all.ok, JSON.stringify(all));
  assert.strictEqual(byId(id)[F.storeCode], '022131');
  assert.strictEqual(byId(other)[F.storeCode], '022131', '其他還沒填的一起填');
  assert.deepStrictEqual(locked.map((x) => byId(x)), lockedBefore, '已經出貨的不動');
  assert.deepStrictEqual(orders().filter((r) => !isOwner(r)), others, '別人的訂單完全不動');
  // 已經填過的，下次一次套用不會被蓋掉
  call(owner, 'setStore', { orderId: other, storeCode: '011111', storeName: '別間店' });
  call(owner, 'setStore', { orderId: id, storeCode: '022130', storeName: '六張黎店', applyAll: true });
  assert.strictEqual(byId(other)[F.storeCode], '011111', '已經填過的不動');
  assert.strictEqual(byId(id)[F.storeCode], '022130');
  // 匯出好賣+之後：消費者不能再改
  phoneSeen([id]);
  call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { payStatus: '下單成功', shipStatus: '已匯入好賣+' } }] });
  assert.strictEqual(call(owner, 'setStore', { orderId: id, storeCode: '022132', storeName: '八德新市店' }).error, 'STATE');
  assert.strictEqual(byId(id)[F.storeCode], '022130');
  assert.strictEqual(call(owner, 'myOrders').orders.find((o) => o.orderId === id).storeLocked, true);
  // 團主可以在後台改（例如消費者留言說要換店）
  const fix = call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { storeCode: '022132', storeName: '八德新市店' } }] });
  assert.ok(fix.results[0].ok, JSON.stringify(fix));
  assert.strictEqual(call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { storeCode: '12' } }] }).error, 'BAD_REQUEST');
  // 還原，不影響後面的測試
  call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { shipStatus: '未匯入' } }] });
});

test('門市檢查：店號和店名互對，對不上的不能存，並告訴他兩邊各是哪一間', () => {
  const chk = (code, name) => gas.checkStorePairs_([{ code, name }])[0];
  assert.strictEqual(chk('022130', '六張黎店').state, 'ok');
  assert.strictEqual(chk('022130', '全家便利商店 六張黎 門市').state, 'ok', '寫法不同一樣算對');
  assert.strictEqual(chk('019399', '臺北101').state, 'ok', '全形數字、臺＝台');
  assert.strictEqual(chk('022130', '台北六張黎店').state, 'ok', '多寫幾個字，沒有另一間叫這名字');
  assert.strictEqual(chk('026048', '中山店').state, 'ok', '少寫幾個字，沒有剛好叫中山的店');
  const a = chk('022132', '六張黎店');
  assert.strictEqual(a.state, 'bad');
  assert.strictEqual(a.official.name, '八德新市店');
  assert.strictEqual(a.byName.code, '022130', '用店名反查店號');
  const b = chk('022132', '新市店');
  assert.strictEqual(b.state, 'bad', '名字像，但真的有另一間叫新市店');
  assert.strictEqual(b.byName.code, '015555');
  const near = (code, name) => { const c = chk(code, name); return [c.state, c.byName && c.byName.code]; };
  // 店號對、店名只差一個字：算對（確認畫面會顯示地址）
  ['六張犁店', '六張店', '六張黎黎店'].forEach((n) => assert.strictEqual(chk('022130', n).state, 'ok', n));
  ['樹林柑園店', '樹林新甘園店'].forEach((n) => assert.strictEqual(chk('022131', n).state, 'ok', n));
  assert.strictEqual(chk('022131', '樹林園店').state, 'bad', '差兩個字就要確認');
  assert.strictEqual(chk('026048', '宜蘭中山店').state, 'bad', '真的有另一間叫這名字');
  // 店號打錯、店名對：用店名找回來
  ['022131', '022310', '022730', '221300'].forEach((c) => assert.deepStrictEqual(near(c, '六張黎店'), ['bad', '022130'], c));
  // 兩個都打錯一點
  assert.deepStrictEqual(near('022310', '六張店'), ['bad', '022130']);
  assert.deepStrictEqual(near('022133', '樹林柑園店'), ['bad', '022131']);
  assert.deepStrictEqual(near('022123', '八德心市店'), ['bad', '022132']);
  // 好幾間都像：店號只差一碼的那間才建議；分不出來就不亂猜
  assert.deepStrictEqual(near('026047', '中山店'), ['bad', '026048']);
  assert.deepStrictEqual(near('999999', '中山店'), ['bad', null]);
  const none = chk('999999', '六張黎店');
  assert.deepStrictEqual([none.state, none.official, none.byName.code], ['bad', null, '022130'], '沒有這個店號');
  // 地圖連不上、壞掉、改版：是「沒辦法檢查」，不可以說人家填錯
  E.cache.clear();
  ['503', 'throw'].forEach((d) => { E.map.down = d; assert.strictEqual(chk('999999', '六張黎店').state, 'unknown', d); });
  E.map.down = '';
  ['<html>維護中</html>', '店鋪代號(022130)搜尋 goNext(&quot;A-1&quot;)'].forEach((x) => { E.map.html = x; assert.strictEqual(chk('022130', '六張黎店').state, 'unknown'); });
  E.map.html = '';
  // 查過的記住，不會一直去問地圖
  chk('022130', '六張黎店');
  const n = E.map.count;
  chk('022130', '六張黎店');
  assert.strictEqual(E.map.count, n);

  const id = 'A-0003';
  const before = byId(id).slice();
  const c = call(owner, 'checkStore', { storeCode: '022131', storeName: '六張黎店' });
  assert.deepStrictEqual([c.check.state, c.check.official.name, c.check.byName.code], ['bad', '樹林新柑園店', '022130']);
  const bad = call(owner, 'setStore', { orderId: id, storeCode: '022131', storeName: '六張黎店' });
  assert.strictEqual(bad.error, 'STORE');
  assert.ok(/樹林新柑園店/.test(bad.message));
  assert.deepStrictEqual(byId(id), before, '沒有存進去');
  assert.strictEqual(call('', 'checkStore', { phone: '0900000000', last5: '00000', storeCode: '022130', storeName: '六張黎店' }).error, 'NOT_FOUND', '沒登入要用電話＋末五碼');
});

test('門市檢查：已經填的也檢查，填錯的擋住不能分批；團主可以按沒問題；改了門市就重新檢查', () => {
  const [good, wrong, gone, paidOff, inBatch] = orders().filter((r) => r[F.product] === 'D' && !r[F.batch] && r[F.shipStatus] === '未匯入').slice(0, 5).map((r) => r[F.orderId]);
  const up = (id, f) => call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: f }] });
  up(good, { payStatus: '下單成功', storeCode: '022130', storeName: '全家六張黎' });
  up(wrong, { payStatus: '下單成功', storeCode: '022132', storeName: '六張黎店' });
  up(gone, { payStatus: '待對帳', storeCode: '999999', storeName: '不存在店' });
  up(paidOff, { payStatus: '已取消', storeCode: '999999', storeName: '不存在店' });
  up(inBatch, { payStatus: '下單成功', storeCode: '022131', storeName: '樹林新柑園店' });
  const state = (id) => gas.storeCheckOf_(byId(id)).state;
  assert.strictEqual(state(wrong), '', '還沒檢查');
  E.cache.clear();
  E.map.down = '503';
  const off = call(owner, 'checkStores');
  assert.ok(off.ok && off.unknown > 0 && !off.rows.length, '地圖連不上就先不記');
  assert.strictEqual(state(wrong), '');
  E.map.down = '';
  const snap = orders().map((r) => r.slice());
  const res = call(owner, 'checkStores');
  assert.ok(res.ok, JSON.stringify(res));
  assert.strictEqual(res.left, 0);
  orders().forEach((r, i) => { const a = r.slice(); const b = snap[i]; a[F.storeCheck] = b[F.storeCheck] = ''; assert.deepStrictEqual(a, b, '只寫門市檢查這一欄'); });
  assert.deepStrictEqual([good, wrong, gone, paidOff, inBatch].map(state), ['ok', 'bad', 'bad', '', 'ok']);
  assert.strictEqual(byId(good)[F.storeName], '全家六張黎', '不幫他改字');
  assert.strictEqual(call(owner, 'checkStores').rows.length, 0, '檢查過的不重複檢查');
  assert.ok(call(owner, 'log', { orderId: wrong }).entries.some((e) => e[2] === '門市檢查' && /八德新市店/.test(e[6])));
  // 填錯的不能排進批次
  phoneSeen([good, wrong]);
  const mb = call(owner, 'makeBatch', { product: 'D', orderIds: [good, wrong] });
  assert.deepStrictEqual(mb.rows.map((r) => r[F.orderId]), [good]);
  assert.ok(/對不起來/.test(mb.skipped[0].reason));
  call(owner, 'unbatch', { orderIds: [good] });
  // 團主按「沒問題」
  assert.strictEqual(up(wrong, { storeCheck: '✓｜亂寫' }).error, 'BAD_REQUEST');
  up(wrong, { storeCheck: '人工' });
  assert.strictEqual(state(wrong), 'manual');
  // 改了店號：之前的檢查不算數
  up(wrong, { storeCode: '022130' });
  assert.strictEqual(state(wrong), '');
  call(owner, 'checkStores');
  assert.strictEqual(state(wrong), 'ok');
  assert.strictEqual(call('nobody@gmail.com', 'checkStores').error, 'FORBIDDEN');
});

test('門市檢查：消費者自己看得到填錯了，改一次，填錯成一樣的其他訂單一起改', () => {
  const mine = orders().filter((r) => gas.normEmail_(r[F.email]) === gas.normEmail_(owner) && r[F.shipStatus] === '未匯入').map((r) => r[F.orderId]);
  assert.ok(mine.length >= 2);
  const saved = mine.map((id) => byId(id).slice());
  mine.forEach((id) => call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { storeCode: '022131', storeName: '六張黎店' } }] }));
  call(owner, 'checkStores');
  const seen = call(owner, 'myOrders').orders.filter((o) => mine.includes(o.orderId));
  assert.ok(seen.every((o) => o.storeBad && o.storeBad.official.name === '樹林新柑園店' && o.storeBad.byName.code === '022130'));
  const r = call(owner, 'setStore', { orderId: mine[0], storeCode: '022130', storeName: '六張黎店', applyAll: true });
  assert.ok(r.ok, JSON.stringify(r));
  mine.forEach((id) => assert.deepStrictEqual([byId(id)[F.storeCode], gas.storeCheckOf_(byId(id)).state], ['022130', 'ok'], id));
  assert.ok(r.orders.every((o) => o.storeBad === null));
  // 地圖連不上時先收下，之後後台會補檢查
  E.cache.clear();
  E.map.down = 'throw';
  assert.ok(call(owner, 'setStore', { orderId: mine[0], storeCode: '022132', storeName: '八德新市店' }).ok);
  E.map.down = '';
  assert.strictEqual(gas.storeCheckOf_(byId(mine[0])).state, '');
  mine.forEach((id, i) => call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { storeCode: saved[i][F.storeCode], storeName: saved[i][F.storeName] } }] }));
});

test('更正電話：電話不對的消費者自己改，填錯成一樣的一起改；電話沒錯的、別人的、別人在用的號碼都不行；同步不會蓋回去', () => {
  const ne = gas.normEmail_(owner);
  const mine = orders().filter((r) => gas.normEmail_(r[F.email]) === ne && r[F.shipStatus] === '未匯入' && !/取消|退款/.test(r[F.payStatus])).map((r) => r[F.orderId]);
  assert.ok(mine.length >= 2, '測試資料要有同一人的兩筆');
  const [a, b] = mine;
  const keep = [a, b].map((id) => byId(id)[F.phone]);
  const put = (id, v) => { const t = gas.readOrders_(); const i = t.byId[id]; t.rows[i][F.phone] = v; gas.writeOrders_(t, { [i]: 1 }); gas.bumpDataVersion_(); };
  const fix = (phone, who, id) => call(who === undefined ? owner : who, 'setPhone', { orderId: id || a, phone });
  const seen = (id) => { E.cache.clear(); return call(owner, 'myOrders').orders.find((o) => o.orderId === id).phoneBad; };
  // 電話沒問題的不能從這裡改
  assert.strictEqual(seen(a), '');
  assert.strictEqual(fix('0966123987').error, 'STATE');
  assert.strictEqual(byId(a)[F.phone], keep[0]);
  put(a, '091234567'); put(b, '091234567');
  assert.strictEqual(seen(a), '少 1 碼');
  // 格式不對、別人的訂單、沒登入
  ['091234567', '0223456789', '09123456789', ''].forEach((v) => assert.strictEqual(fix(v).error, 'BAD_REQUEST', v));
  assert.strictEqual(fix('0966123987', 'someone.else@gmail.com').error, 'FORBIDDEN');
  assert.strictEqual(fix('0966123987', '').error, 'AUTH');
  // 別人（別的 Email）在用的號碼：不能改過去，不然用電話＋自己的末五碼就看得到別人的訂單
  const other = orders().find((r) => gas.normEmail_(r[F.email]) !== ne && /^09\d{8}$/.test(r[F.phone]) && !keep.includes(r[F.phone]));
  assert.match(fix(other[F.phone]).message, /別的 Email/);
  assert.strictEqual(byId(a)[F.phone], '091234567', '被擋的都沒有寫進去');
  const others = orders().filter((r) => r[F.orderId] !== a && r[F.orderId] !== b).map((r) => r.slice());
  const r1 = fix(' 0966-123-987 ');
  assert.ok(r1.ok, JSON.stringify(r1));
  assert.deepStrictEqual([r1.count, byId(a)[F.phone], byId(b)[F.phone]], [2, '0966123987', '0966123987'], '填錯成一樣的一起改');
  assert.ok(r1.orders.every((o) => o.phoneBad === '' && !/0966123987/.test(JSON.stringify(o))), '回傳的電話一樣遮蔽');
  assert.deepStrictEqual(orders().filter((r) => r[F.orderId] !== a && r[F.orderId] !== b), others, '其他訂單不動');
  assert.ok(call(owner, 'log', { orderId: a }).entries.some((e) => e[2] === '消費者更正電話' && e[5] === '091234567' && e[6] === '0966123987'));
  sync();
  assert.strictEqual(byId(a)[F.phone], '0966123987', '同步不會蓋回表單上的');
  // 已經交給好賣+、已取消的不再提醒，也不能改
  put(a, '091234567');
  E.cache.clear();
  const st = (f) => call(owner, 'update', { changes: [{ orderId: a, version: byId(a)[F.version], fields: f }] });
  const pay0 = byId(a)[F.payStatus];
  st({ payStatus: '已取消' });
  assert.deepStrictEqual([seen(a), fix('0966123987').error], ['', 'STATE']);
  st({ payStatus: pay0 });
  // 改太多次會暫停
  E.cache.clear();
  let last;
  for (let i = 0; i < 11; i++) last = fix(other[F.phone]);
  assert.strictEqual(last.error, 'LIMIT');
  E.cache.clear();
  // 還原
  [a, b].forEach((id, i) => { const r = call(owner, 'editOrder', { orderId: id, version: byId(id)[F.version], fields: { phone: keep[i] }, reason: '測試還原' }); assert.ok(r.ok, JSON.stringify(r)); });
});

test('核對手機：打對就記下來、打錯只說第幾碼不同；本人確認後可以改，包貨後、別人在用的不行；電話再改就要重新核對', () => {
  E.cache.clear();
  const ne = gas.normEmail_(owner);
  const mine = orders().filter((r) => gas.normEmail_(r[F.email]) === ne && r[F.shipStatus] === '未匯入' && !/取消|退款/.test(r[F.payStatus]) && !r[F.batch]).map((r) => r[F.orderId]);
  const [a, b] = mine;
  const snap = [a, b].map((id) => byId(id).slice());
  const put = (id, o) => { const t = gas.readOrders_(); const i = t.byId[id]; Object.keys(o).forEach((k) => { t.rows[i][F[k]] = o[k]; }); gas.writeOrders_(t, { [i]: 1 }); gas.bumpDataVersion_(); };
  const seen = (id) => { E.cache.clear(); return call(owner, 'myOrders').orders.find((o) => o.orderId === id).phoneOk; };
  const check = (phone, who, id) => call(who === undefined ? owner : who, 'checkPhone', { orderId: id || a, phone });
  put(a, { phone: '0966123456', phoneCheck: '' }); put(b, { phone: '0966123456', phoneCheck: '' });
  assert.strictEqual(seen(a), false);
  // 打錯：什麼都沒寫，也不會洩漏下單時填的號碼
  const v0 = byId(a).slice();
  const no = check('0966123465');
  assert.deepStrictEqual([no.same, no.diff, no.why], [false, [8, 9], '']);
  assert.ok(!/0966123456/.test(JSON.stringify(no)), '不回傳下單時填的號碼');
  assert.deepStrictEqual(byId(a), v0);
  // 格式不對、別人的訂單、沒登入
  ['096612345', '0223456789', ''].forEach((v) => assert.strictEqual(check(v).error, 'BAD_REQUEST', v));
  assert.strictEqual(check('0966123456', 'someone.else@gmail.com').error, 'FORBIDDEN');
  assert.ok(check('0966123456', '').error, '沒登入、也沒有末五碼不能核對');
  // 打對（全形、+886 都可以）：填同一支的一起記，只動「手機核對」這一格，版本不變
  const rest = orders().filter((r) => ![a, b].includes(r[F.orderId])).map((r) => r.slice());
  const yes = check('+886 966-123-456');
  assert.ok(yes.same && yes.count === 2 && yes.orders.every((o) => o.phoneOk), JSON.stringify(yes));
  const v1 = byId(a).slice();
  assert.match(v1[F.phoneCheck], /^0966123456｜/);
  v1[F.phoneCheck] = '';
  assert.deepStrictEqual(v1, v0, '其他欄位和版本都沒動');
  assert.deepStrictEqual(orders().filter((r) => ![a, b].includes(r[F.orderId])), rest, '其他訂單不動');
  assert.ok(call(owner, 'log', { orderId: a }).entries.some((e) => e[2] === '消費者核對手機'));
  assert.strictEqual(check('0966123456').count, 0, '核對過的不會重複記');
  // 團主之後改了電話：核對自動失效
  put(a, { phone: '0966123457' });
  assert.deepStrictEqual([seen(a), seen(b)], [false, true]);
  // 本人確認剛打的才對：要帶 confirmed；改好就算核對過
  const fix = (phone, confirmed) => call(owner, 'setPhone', { orderId: a, phone, confirmed });
  assert.strictEqual(fix('0966123999').error, 'STATE', '沒有經過核對的不能改');
  const ok = fix('0966123999', true);
  assert.ok(ok.ok && ok.count === 1 && ok.orders[0].phoneOk, JSON.stringify(ok));
  assert.deepStrictEqual([byId(a)[F.phone], byId(b)[F.phone]], ['0966123999', '0966123456']);
  // 別人（別的 Email）在用的號碼
  const other = orders().find((r) => gas.normEmail_(r[F.email]) !== ne && /^09\d{8}$/.test(r[F.phone]));
  assert.match(check(other[F.phone]).why, /別的 Email/);
  assert.strictEqual(fix(other[F.phone], true).error, 'STATE');
  // 開始包貨：還能核對，不能自己改
  put(a, { batch: 'Z1' });
  assert.match(check('0966123000').why, /包貨/);
  assert.match(fix('0966123000', true).message, /包貨/);
  assert.ok(check('0966123999').same);
  // 交給好賣+後不用核對
  put(a, { batch: '', shipStatus: '已匯入好賣+' });
  assert.strictEqual(check('0966123999').error, 'STATE');
  // 用電話＋末五碼查的人：查得到就直接記
  put(a, { shipStatus: '未匯入', phoneCheck: '', phone: '0966555111', payLast5: '31313' });
  assert.ok(call('', 'checkPhone', { phone: '0966555111', last5: '00000' }).error);
  const byTel = call('', 'checkPhone', { phone: '0966555111', last5: '31313' });
  assert.ok(byTel.ok && byTel.same && byTel.count === 1, JSON.stringify(byTel));
  assert.strictEqual(seen(a), true);
  // 一直猜會暫停
  E.cache.clear();
  let last;
  for (let i = 0; i < 11; i++) last = check('0966000' + String(100 + i));
  assert.strictEqual(last.error, 'LIMIT');
  E.cache.clear();
  // 還原
  const t = gas.readOrders_();
  [a, b].forEach((id, i) => { t.rows[t.byId[id]] = snap[i]; gas.writeOrders_(t, { [t.byId[id]]: 1 }); });
  gas.bumpDataVersion_();
});

test('匯出好賣+：只匯出對帳成功、填了門市、還沒匯出的；匯出後改成已匯入好賣+，不能匯出的說原因', () => {
  const ids = orders().filter((r) => r[F.product] === 'E').slice(0, 6).map((r) => r[F.orderId]);
  const [okId, noStore, notPaid, badPhone, okId2, noBatch] = ids;
  const prep = (id, f) => call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: f }] });
  prep(okId, { payStatus: '下單成功', storeCode: '022130', storeName: '六張黎店' });
  prep(okId2, { payStatus: '下單成功', storeCode: '022131', storeName: '樹林新柑園店' });
  prep(noStore, { payStatus: '下單成功', storeCode: '', storeName: '' });
  prep(notPaid, { payStatus: '待對帳', storeCode: '022132', storeName: '八德新市店' });
  prep(badPhone, { payStatus: '下單成功', storeCode: '022132', storeName: '八德新市店' });
  prep(noBatch, { payStatus: '下單成功', storeCode: '022130', storeName: '六張黎店' });
  const setPhone = (v) => { const t = gas.readOrders_(); const i = t.byId[badPhone]; t.rows[i][F.phone] = v; gas.writeOrders_(t, { [i]: 1 }); gas.bumpDataVersion_(); };
  const phone0 = byId(badPhone)[F.phone];
  // 門市還沒檢查完、電話不對的：分批就先擋下來，不會等到匯出（好賣+一筆錯就整檔退回）
  assert.match(call(owner, 'makeBatch', { product: 'E', orderIds: [okId] }).message, /門市還沒檢查完/);
  call(owner, 'checkStores');
  [['02-2345-6789', /不是 09 開頭/], ['091234567', /少 1 碼/], ['09123456789', /多 1 碼/], ['', /沒有填電話/]].forEach(([v, why]) => {
    setPhone(v);
    assert.match(call(owner, 'makeBatch', { product: 'E', orderIds: [badPhone] }).message, why, v);
  });
  setPhone(phone0);
  // 手機還沒核對的不能分批；團主問過本人可以放行；放行後電話又改了，要重新核對
  assert.match(call(owner, 'makeBatch', { product: 'E', orderIds: [okId] }).message, /手機還沒核對/);
  assert.strictEqual(call(owner, 'update', { changes: [{ orderId: okId, version: byId(okId)[F.version], fields: { phoneCheck: '0912345678｜亂寫' } }] }).error, 'BAD_REQUEST');
  assert.strictEqual(call('someone.else@gmail.com', 'update', { changes: [{ orderId: okId, version: byId(okId)[F.version], fields: { phoneCheck: '人工' } }] }).error, 'FORBIDDEN');
  prep(okId, { phoneCheck: '人工' });
  assert.match(byId(okId)[F.phoneCheck], /^09\d{8}｜.+｜團主$/);
  assert.strictEqual(gas.phoneOk_(byId(okId)), true);
  assert.ok(call(owner, 'log', { orderId: okId }).entries.some((e) => e[4] === '手機核對' && e[1] === owner), '放行有紀錄');
  wished([okId]);
  // 手機放行了，還要先選寄出日、等他確認取貨時間
  assert.match(call(owner, 'makeBatch', { product: 'E', orderIds: [okId] }).message, /還沒選寄出日/);
  phoneSeen([okId2, badPhone, noBatch]);
  assert.match(call(owner, 'makeBatch', { product: 'E', orderIds: [okId] }).message, /還沒確認取貨時間/);
  prep(okId, { shipAsk: '人工' });
  assert.match(byId(okId)[F.shipAsk], /｜可以｜.+｜團主$/);
  const self = byId(okId2)[F.phoneCheck];
  prep(okId2, { phoneCheck: '人工' });
  assert.strictEqual(byId(okId2)[F.phoneCheck], self, '本人已經核對過的，不會被蓋成團主放行');
  // 新流程：先排進出貨批次才能匯出（沒填門市、沒對帳的排不進去）
  const mb = call(owner, 'makeBatch', { product: 'E', orderIds: [okId, noStore, notPaid, badPhone, okId2] });
  assert.ok(mb.ok, JSON.stringify(mb));
  assert.strictEqual(mb.batch, 'E1');
  assert.deepStrictEqual(mb.rows.map((r) => r[F.orderId]), [okId, badPhone, okId2]);
  assert.deepStrictEqual(mb.rows.map((r) => r[F.seq]), [1, 2, 3], '依順序給序號');
  setPhone('02-2345-6789'); // 排進去之後電話才變成不對的（例：消費者改了表單），匯出時還是會擋
  const before = orders();
  const res = call(owner, 'exportHaomai', { orderIds: [okId, noStore, notPaid, badPhone, okId2, okId, 'Z-9999', noBatch] });
  assert.ok(res.ok, JSON.stringify(res));
  assert.deepStrictEqual(res.rows.map((r) => r[F.orderId]).sort(), [okId, okId2].sort(), '只匯出能匯出的，重複的只算一次');
  assert.strictEqual(byId(okId)[F.shipStatus], '已匯入好賣+');
  assert.ok(byId(okId)[F.exportedAt]);
  const why = Object.fromEntries(res.skipped.map((x) => [x.orderId, x.reason]));
  assert.match(why[noStore], /門市/);
  assert.match(why[notPaid], /對帳/);
  assert.match(why[badPhone], /只收 09 開頭/);
  assert.match(why['Z-9999'], /找不到/);
  assert.match(why[noBatch], /批次/);
  [noStore, notPaid, badPhone, noBatch].forEach((id) => assert.deepStrictEqual(byId(id), before.find((r) => r[F.orderId] === id), id + ' 不能匯出的完全不動'));
  assert.strictEqual(res.settings.hmItem, 21);
  assert.strictEqual(res.settings.hmShip, 39);
  // 排進批次之後，手機換成另一支（格式對、沒核對過）：匯出時還是會擋，核對完才過
  setPhone('0966777888');
  assert.match(call(owner, 'exportHaomai', { orderIds: [badPhone] }).skipped[0].reason, /手機還沒核對/);
  assert.strictEqual(byId(badPhone)[F.shipStatus], '未匯入');
  // 再匯出一次：已經匯出過的不會重複
  const again = call(owner, 'exportHaomai', { orderIds: [okId] });
  assert.strictEqual(again.rows.length, 0);
  assert.match(again.skipped[0].reason, /已經匯出/);
  // 非團主不能匯出
  assert.strictEqual(call('someone.else@gmail.com', 'exportHaomai', { orderIds: [okId] }).error, 'FORBIDDEN');
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: [] }).error, 'BAD_REQUEST');
});

test('匯入好賣+訂單檔：用訂單編號對回，填好賣+編號和寄件編號；已寄出的改已出貨；門市不一樣的提醒團主', () => {
  const ids = orders().filter((r) => r[F.product] === 'E' && r[F.shipStatus] === '已匯入好賣+').map((r) => r[F.orderId]);
  assert.strictEqual(ids.length, 2, '接上一個測試：兩筆已匯出');
  const [a, b] = ids;
  const codeA = byId(a)[F.storeCode];
  const others = orders().filter((r) => ids.indexOf(r[F.orderId]) < 0).map((r) => r.slice());
  const res = call(owner, 'importHaomai', { items: [
    { orderId: a, haomaiNo: 'L26C16200G', storeCode: codeA, storeName: '六張黎店' },
    { orderId: b, haomaiNo: 'L26C16200H', storeCode: '022999', storeName: '別的店', shipNo: '12345678901', shipped: true },
    { orderId: 'Z-9999', haomaiNo: 'L26XXXX' },
    { orderId: '', haomaiNo: 'L26YYYY' },
  ] });
  assert.ok(res.ok, JSON.stringify(res));
  assert.strictEqual(res.updated, 2);
  assert.strictEqual(res.shipped, 1);
  assert.deepStrictEqual(res.unknown.sort(), ['Z-9999', '（沒有編號）'].sort());
  assert.deepStrictEqual(res.mismatch, [b], '好賣+的門市和消費者填的不一樣');
  assert.strictEqual(byId(a)[F.haomaiNo], 'L26C16200G');
  assert.strictEqual(byId(a)[F.hmStore], codeA + ' 六張黎店');
  assert.strictEqual(byId(a)[F.shipStatus], '已匯入好賣+');
  assert.strictEqual(byId(b)[F.shipStatus], '已出貨');
  assert.strictEqual(byId(b)[F.shipNo], '12345678901');
  assert.deepStrictEqual(orders().filter((r) => ids.indexOf(r[F.orderId]) < 0), others, '其他訂單完全不動');
  // 消費者頁看得到寄件編號和好賣+門市
  const lookA = call(owner, 'previewAs', { orderId: b }).phoneOrders.concat(call(owner, 'previewAs', { orderId: b }).emailOrders).find((o) => o.orderId === b);
  assert.strictEqual(lookA.shipNo, '12345678901');
  // 同一個檔再匯入一次：沒有變動
  const again = call(owner, 'importHaomai', { items: [{ orderId: a, haomaiNo: 'L26C16200G', storeCode: codeA, storeName: '六張黎店' }] });
  assert.strictEqual(again.updated, 0);
  assert.strictEqual(again.same, 1);
  // 不合法的值不寫入
  const bad = call(owner, 'importHaomai', { items: [{ orderId: a, haomaiNo: '=HYPERLINK("x")', storeCode: 'abc' }] });
  assert.deepStrictEqual(bad.unknown, [a]);
  assert.strictEqual(byId(a)[F.haomaiNo], 'L26C16200G');
  assert.strictEqual(call('someone.else@gmail.com', 'importHaomai', { items: [{ orderId: a, haomaiNo: 'L26ZZZZ' }] }).error, 'FORBIDDEN');
});

test('好賣+退件：只拿掉那一筆，其他序號和狀態不變；改好前不能再排；好賣+已經收的不能拿掉', () => {
  const ids = orders().filter((r) => r[F.product] === 'E' && !r[F.batch] && r[F.shipStatus] === '未匯入').slice(10, 13).map((r) => r[F.orderId]);
  const up = (id, f) => call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: f }] });
  ids.forEach((id) => up(id, { payStatus: '下單成功', storeCode: '022130', storeName: '六張黎店', noteInternal: '原本的備註' }));
  phoneSeen(ids);
  call(owner, 'checkStores');
  const batch = call(owner, 'makeBatch', { product: 'E', orderIds: ids }).batch;
  const rej = (id, o) => call(owner, 'rejectHaomai', Object.assign({ batch, orderId: id, reason: '取件門市【暫停】取貨' }, o));
  assert.strictEqual(rej(ids[1]).error, 'STATE', '還沒匯出的不用這個');
  // 金額設錯：每一筆都會被退，匯出前就擋下來，什麼都不動
  const set = (k, v) => { E.setSetting(k, v); E.cache.clear(); };
  set('好賣+商品金額', '20');
  assert.match(call(owner, 'exportHaomai', { orderIds: ids }).message, /60～20000/);
  assert.ok(ids.every((id) => byId(id)[F.shipStatus] === '未匯入'));
  set('好賣+商品金額', '21');
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: ids }).rows.length, 3);
  const before = orders().filter((r) => r[F.orderId] !== ids[1]).map((r) => r.slice());
  assert.strictEqual(rej(ids[1], { batch: 'E99' }).error, 'STATE');
  assert.strictEqual(call('someone.else@gmail.com', 'rejectHaomai', { batch, orderId: ids[1] }).error, 'FORBIDDEN');
  const r = rej(ids[1]);
  assert.ok(r.ok, JSON.stringify(r));
  const b = byId(ids[1]);
  assert.deepStrictEqual([b[F.batch], b[F.seq], b[F.shipStatus], b[F.exportedAt]], ['', '', '未匯入', '']);
  assert.strictEqual(b[F.noteInternal], '【好賣+退件：取件門市 暫停 取貨】原本的備註');
  assert.deepStrictEqual(orders().filter((x) => x[F.orderId] !== ids[1]), before, '其他筆完全不動');
  assert.match(call(owner, 'makeBatch', { product: 'E', orderIds: [ids[1]] }).message, /改好了/);
  up(ids[1], { noteInternal: '原本的備註' });
  assert.strictEqual(call(owner, 'makeBatch', { product: 'E', orderIds: [ids[1]] }).rows.length, 1, '按「改好了」之後可以再排');
  // 已經有好賣+訂單編號＝好賣+收了
  call(owner, 'importHaomai', { items: [{ orderId: ids[0], haomaiNo: 'L26REJ001', storeCode: '022130', storeName: '六張黎店' }] });
  assert.match(rej(ids[0]).message, /已經收了/);
});

test('出貨批次：同一團、已對帳、填了門市才排得進去；一批最多 50 筆；序號接續；移出後可以加回', () => {
  const pool = orders().filter((r) => r[F.product] === 'B').slice(20, 80).map((r) => r[F.orderId]);
  const prep = (id, f) => call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: f }] });
  pool.forEach((id, k) => prep(id, k === 0 ? { payStatus: '下單成功', shipStatus: '未匯入', storeCode: '', storeName: '' } : { payStatus: '下單成功', shipStatus: '未匯入', storeCode: '022130', storeName: '六張黎店' }));
  phoneSeen(pool);
  call(owner, 'checkStores');
  const others = orders().filter((r) => pool.indexOf(r[F.orderId]) < 0).map((r) => r.slice());
  // 51 筆一次排：超過上限，整批拒絕
  assert.strictEqual(call(owner, 'makeBatch', { product: 'B', orderIds: pool.slice(1, 52) }).error, 'BAD_REQUEST');
  const a = call(owner, 'makeBatch', { product: 'B', orderIds: pool.slice(0, 50) });
  assert.ok(a.ok, JSON.stringify(a));
  assert.strictEqual(a.batch, 'B1');
  assert.strictEqual(a.rows.length, 49, '沒填門市的那筆排不進去');
  assert.match(a.skipped[0].reason, /門市/);
  assert.strictEqual(byId(pool[50])[F.batch], '', '沒選的不動');
  // 別團的訂單、已在批次裡的、團別亂填
  assert.match(call(owner, 'makeBatch', { product: 'B', orderIds: ['A-0001'] }).message, /這一團/);
  assert.strictEqual(call(owner, 'makeBatch', { product: 'B', orderIds: [pool[1]] }).error, 'STATE');
  assert.strictEqual(call(owner, 'makeBatch', { product: 'b1', orderIds: [pool[1]] }).error, 'BAD_REQUEST');
  assert.strictEqual(call(owner, 'makeBatch', { product: 'B', orderIds: [pool[51]], batch: 'A1' }).error, 'BAD_REQUEST');
  // 加回 B1：已經 49 筆，只剩 1 個位子
  const add = call(owner, 'makeBatch', { product: 'B', orderIds: [pool[50], pool[51]], batch: 'B1' });
  assert.ok(add.ok, JSON.stringify(add));
  assert.deepStrictEqual(add.rows.map((r) => [r[F.batch], r[F.seq]]), [['B1', 50]]);
  assert.match(add.skipped[0].reason, /滿 50/);
  // 下一批是 B2
  assert.strictEqual(call(owner, 'makeBatch', { product: 'B', orderIds: [pool[51]] }).batch, 'B2');
  // 移出：序號清掉；加回原本的批次，序號接在最後
  const out = call(owner, 'unbatch', { orderIds: [pool[3]] });
  assert.ok(out.ok, JSON.stringify(out));
  assert.strictEqual(byId(pool[3])[F.batch], '');
  assert.strictEqual(byId(pool[3])[F.seq], '');
  assert.strictEqual(call(owner, 'makeBatch', { product: 'B', orderIds: [pool[3]], batch: 'B1' }).rows[0][F.seq], 51);
  // 按「復原」加回：用原本的序號（沒人用的話）；有人用了就接在最後
  call(owner, 'unbatch', { orderIds: [pool[5]] });
  assert.strictEqual(call(owner, 'makeBatch', { product: 'B', orderIds: [pool[5]], batch: 'B1', seqs: { [pool[5]]: 5 } }).rows[0][F.seq], 5);
  call(owner, 'unbatch', { orderIds: [pool[5]] });
  assert.strictEqual(call(owner, 'makeBatch', { product: 'B', orderIds: [pool[5]], batch: 'B1', seqs: { [pool[5]]: 2 } }).rows[0][F.seq], 52, '2 號有人用了');
  assert.deepStrictEqual(orders().filter((r) => pool.indexOf(r[F.orderId]) < 0), others, '其他訂單完全不動');
  // 非團主不能分批
  assert.strictEqual(call('someone.else@gmail.com', 'makeBatch', { product: 'B', orderIds: [pool[52]] }).error, 'FORBIDDEN');
  assert.strictEqual(call('someone.else@gmail.com', 'unbatch', { orderIds: [pool[3]] }).error, 'FORBIDDEN');
});

test('出貨幫手：只能用出貨幫手頁，看不到 Email、完整電話和金額；包好、貼好、整批寄出、按錯可以改回', () => {
  const helper = 'packer.helper@gmail.com';
  E.master.getSheetByName('管理員').appendRow([helper, '幫手', '是', '出貨幫手']);
  E.cache.clear();
  // 沒有後台權限
  // 出貨幫手從後台網址登入：adminList 回 HELPER（前端改開出貨幫手頁），其他後台功能一樣不行
  assert.strictEqual(call(helper, 'adminList', {}).error, 'HELPER');
  ['update', 'makeBatch', 'exportHaomai', 'importHaomai', 'previewAs'].forEach((a) => {
    assert.strictEqual(call(helper, a, { changes: [] }).error, 'FORBIDDEN', a);
  });
  // 一般消費者不能用出貨幫手頁
  ['shipList', 'shipMark', 'shipBatch'].forEach((a) => assert.strictEqual(call('someone.else@gmail.com', a, {}).error, 'FORBIDDEN', a));
  // 準備一批：C 團 3 筆
  const ids = orders().filter((r) => r[F.product] === 'C').slice(30, 33).map((r) => r[F.orderId]);
  ids.forEach((id) => call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { payStatus: '下單成功', shipStatus: '未匯入', storeCode: '022131', storeName: '樹林新柑園店' } }] }));
  phoneSeen(ids);
  call(owner, 'checkStores');
  const batch = call(owner, 'makeBatch', { product: 'C', orderIds: ids }).batch;
  const list = call(helper, 'shipList');
  assert.ok(list.ok, JSON.stringify(list));
  assert.strictEqual(list.isAdmin, false);
  // 整團有哪些款式（包含還沒分批的），分堆要用
  const cs = list.products.find((p) => p.code === 'C').variants;
  assert.strictEqual(cs.reduce((n, x) => n + x[1], 0), orders().filter((r) => r[F.product] === 'C').length);
  const it = list.items.find((x) => x.orderId === ids[0]);
  assert.deepStrictEqual(Object.keys(it).sort(), ['batch', 'cancelled', 'haomaiNo', 'hmStore', 'labeled', 'last3', 'name', 'orderId', 'over', 'packed', 'product', 'productName',
    'hold', 'qty', 'seq', 'shipNo', 'shipOn', 'arrive', 'refund', 'also', 'shipStatus', 'storeCode', 'storeName', 'updatedAt', 'variant'].sort(), '只有包貨、貼單要用的欄位');
  assert.strictEqual(it.last3, gas.normPhone_(byId(ids[0])[F.phone]).slice(-3));
  assert.strictEqual(it.batch, batch);
  assert.ok(!list.items.some((x) => !x.batch), '沒排進批次的不給');
  // 包好了（再按一次一樣，不重複寫紀錄）
  const v0 = byId(ids[0])[F.version];
  assert.strictEqual(call(helper, 'shipMark', { orderId: ids[0], what: 'packed', on: true }).item.packed, true);
  assert.ok(byId(ids[0])[F.packedAt]);
  call(helper, 'shipMark', { orderId: ids[0], what: 'packed', on: true });
  assert.strictEqual(byId(ids[0])[F.version], v0 + 1);
  assert.strictEqual(call(helper, 'shipMark', { orderId: ids[0], what: 'packed', on: false }).item.packed, false);
  assert.strictEqual(call(helper, 'shipMark', { orderId: ids[0], what: 'boom', on: true }).error, 'BAD_REQUEST');
  // 還沒有寄件編號不能貼單
  assert.match(call(helper, 'shipMark', { orderId: ids[0], what: 'labeled', on: true }).message, /寄件編號/);
  // 團主匯出、匯入好賣+訂單檔（前兩筆有寄件編號）
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: ids }).rows.length, 3);
  // 匯出後就不能移出批次
  assert.match(call(owner, 'unbatch', { orderIds: [ids[2]] }).skipped[0].reason, /好賣\+/);
  call(owner, 'importHaomai', { items: [
    { orderId: ids[0], haomaiNo: 'L26C17000A', storeCode: '022131', storeName: '樹林新柑園店', shipNo: '81234569991' },
    { orderId: ids[1], haomaiNo: 'L26C17000B', storeCode: '022131', storeName: '樹林新柑園店', shipNo: '81234569992' },
  ] });
  assert.match(call(helper, 'shipMark', { orderId: ids[0], what: 'labeled', on: true }).message, /標籤還沒印/);
  assert.strictEqual(call(helper, 'labelPrint', { batch, on: true }).error, 'FORBIDDEN', '出貨幫手不能按「標籤印好了」');
  assert.ok(call(owner, 'labelPrint', { batch, on: true }).ok);
  assert.strictEqual(call(helper, 'shipMark', { orderId: ids[0], what: 'labeled', on: true }).item.labeled, true);
  // 排進批次後才取消的：出貨幫手看得到「已取消」，不能勾、不會被寄出
  call(owner, 'update', { changes: [{ orderId: ids[1], version: byId(ids[1])[F.version], fields: { payStatus: '已取消' } }] });
  assert.strictEqual(call(helper, 'shipList').items.find((x) => x.orderId === ids[1]).cancelled, true);
  assert.match(call(helper, 'shipMark', { orderId: ids[1], what: 'labeled', on: true }).message, /取消/);
  // 消費者看到「包貨理貨中」
  assert.strictEqual(call(owner, 'previewAs', { orderId: ids[0] }).emailOrders.find((o) => o.orderId === ids[0]).packing, true);
  // 整批寄出：有寄件編號的變已出貨；取消的、沒寄件編號的說原因
  const shipped = call(helper, 'shipBatch', { batch });
  assert.ok(shipped.ok, JSON.stringify(shipped));
  assert.strictEqual(shipped.count, 1);
  assert.strictEqual(byId(ids[0])[F.shipStatus], '已出貨');
  const why = Object.fromEntries(shipped.skipped.map((x) => [x.orderId, x.reason]));
  assert.match(why[ids[1]], /取消/);
  assert.match(why[ids[2]], /寄件編號/);
  assert.match(call(helper, 'shipMark', { orderId: ids[0], what: 'packed', on: false }).message, /寄出/);
  // 按錯了：改回
  const undo = call(helper, 'shipBatch', { batch, orderIds: [ids[0]], undo: true });
  assert.strictEqual(undo.count, 1);
  assert.strictEqual(byId(ids[0])[F.shipStatus], '已匯入好賣+');
  assert.strictEqual(call(helper, 'shipBatch', { batch, undo: true }).error, 'BAD_REQUEST', '改回一定要指定哪幾筆');
  assert.strictEqual(call(helper, 'shipBatch', { batch: '=A1' }).error, 'BAD_REQUEST');
  // 修改紀錄記得是誰按的
  const log = call(owner, 'log', { orderId: ids[0] }).entries;
  assert.ok(log.some((e) => e[1] === helper && e[2] === '出貨幫手'));
  // 停用後就不能用
  const sh = E.master.getSheetByName('管理員');
  const row = sh.getDataRange().getValues().findIndex((r) => r[0] === helper) + 1;
  sh.getRange(row, 3).setValue('否');
  E.cache.clear();
  assert.strictEqual(call(helper, 'shipList').error, 'FORBIDDEN');
});

test('訂單問題：消費者只能在自己的訂單留言，團主回覆後消費者看得到，看不到團主 Email', () => {
  const id = 'A-0003';
  const before = (call(owner, 'myOrders').orders.find((o) => o.orderId === id).msgs || []).length;
  const r = call(owner, 'ask', { orderId: id, text: '  請問什麼時候出貨？\r\n謝謝  ' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(r.msgs.length, before + 1);
  assert.deepStrictEqual(Object.keys(r.msgs[r.msgs.length - 1]).sort(), ['me', 't', 'x']);
  assert.strictEqual(r.msgs[r.msgs.length - 1].x, '請問什麼時候出貨？\n謝謝');
  // 別人、空白、太長、公式注入
  assert.strictEqual(call('someone.else@gmail.com', 'ask', { orderId: id, text: 'hi' }).error, 'FORBIDDEN');
  assert.strictEqual(call(owner, 'ask', { orderId: id, text: '   ' }).error, 'BAD_REQUEST');
  assert.strictEqual(call(owner, 'ask', { orderId: id, text: 'x'.repeat(301) }).error, 'BAD_REQUEST');
  assert.strictEqual(call(owner, 'ask', { orderId: 'Z-9999', text: 'hi' }).error, 'FORBIDDEN', '不存在的訂單也只說不是你的，不透露有沒有這筆');
  // 留言不會讓訂單快取失效（訂單查詢維持快）
  const dv = E.props.get('DATA_VERSION'); assert.ok(dv, '要有訂單版本');
  assert.ok(call(owner, 'ask', { orderId: id, text: '再問一次' }).ok);
  assert.strictEqual(E.props.get('DATA_VERSION'), dv, '留言不可讓訂單快取失效');
  // 沒有「我的訂單」快取時（例如團主剛對完帳），一樣只有本人能留言
  E.cache.clear();
  assert.ok(call(owner, 'ask', { orderId: id, text: '快取清掉後再問' }).ok);
  E.cache.clear();
  assert.strictEqual(call('someone.else@gmail.com', 'ask', { orderId: id, text: 'hi' }).error, 'FORBIDDEN');
  assert.ok(call(owner, 'ask', { orderId: id, text: '=HYPERLINK("http://x")' }).ok);
  const msgSh = E.master.getSheetByName('訂單問題');
  assert.ok(!msgSh.data.flat().some((v) => v && v.__formula), '訂單問題工作表不可出現公式');
  assert.strictEqual(msgSh.getDataRange().getValues().slice(-1)[0][4], '=HYPERLINK("http://x")', '原樣存成文字');
  // 團主看得到全部、可以回覆；消費者看到回覆，但看不到團主的 Email 和「已處理」
  const list = call(owner, 'adminList');
  assert.ok(list.messages.some((m) => m.id === id && m.r === '消費者' && /消費者（/.test(m.w)));
  assert.ok(call(owner, 'reply', { orderId: id, text: '下週出貨，謝謝等待' }).ok);
  assert.ok(call(owner, 'reply', { orderId: id, done: true }).ok);
  const mine = call(owner, 'myOrders').orders.find((o) => o.orderId === id).msgs;
  const lastMsg = mine[mine.length - 1];
  assert.strictEqual(lastMsg.me, false);
  assert.strictEqual(lastMsg.x, '下週出貨，謝謝等待', '「已處理」不給消費者看');
  assert.ok(!JSON.stringify(mine).includes(owner), '不能回傳團主 Email');
  // 非團主不能回覆
  assert.strictEqual(call('someone.else@gmail.com', 'reply', { orderId: id, text: 'x' }).error, 'FORBIDDEN');
  assert.strictEqual(call(owner, 'reply', { orderId: id, text: '' }).error, 'BAD_REQUEST');
  assert.strictEqual(call(owner, 'reply', { orderId: '<x>', text: 'hi' }).error, 'NOT_FOUND');
});

test('訂單問題：每筆訂單每小時最多 5 則；電話＋末五碼也能留言，末五碼錯就不行', () => {
  const row = orders().find((r) => r[F.phone] === '0912000111');
  const id = row[F.orderId];
  assert.strictEqual(post({ action: 'ask', phone: '0912000111', last5: '99999', orderId: id, text: 'hi' }).error, 'NOT_FOUND');
  let ok = 0;
  for (let k = 0; k < 7; k++) { if (post({ action: 'ask', phone: '0912000111', last5: '02468', orderId: id, text: '第' + k + '則' }).ok) ok++; }
  assert.strictEqual(ok, 5);
  assert.strictEqual(post({ action: 'ask', phone: '0912000111', last5: '02468', orderId: id, text: 'x' }).error, 'LIMIT');
  const look = post({ action: 'lookup', phone: '0912000111', last5: '02468' });
  assert.strictEqual(look.orders.find((o) => o.orderId === id).msgs.filter((m) => m.me).length, 5);
  // 別人的訂單不能用自己的電話留言
  const other = orders().find((r) => r[F.phone] !== '0912000111')[F.orderId];
  assert.strictEqual(post({ action: 'ask', phone: '0912000111', last5: '02468', orderId: other, text: 'x' }).error, 'FORBIDDEN');
});

// 假圖片：真的 JPEG 檔頭＋指定長度（4 的倍數）
const jpg = (len = 400, ch = 'A') => 'data:image/jpeg;base64,/9j/' + ch.repeat(len - 4);

test('訂單問題附圖片：可以只傳圖片；團主和本人看得到，別人看不到', () => {
  const id = 'A-0003';
  E.cache.clear();
  const big = jpg(200000, '+'); // 跨好幾格，而且切開後有 + 開頭的（會被試算表當公式）
  const r = call(owner, 'ask', { orderId: id, text: '', image: big });
  assert.ok(r.ok, JSON.stringify(r));
  const m = r.msgs[r.msgs.length - 1];
  assert.strictEqual(m.x, '');
  assert.match(m.img, /^[0-9a-f-]{36}$/);
  // 存在另一份試算表，不在總表
  const book = E.files[E.props.get('IMG_SS_ID')];
  assert.ok(book && book !== E.master);
  assert.ok(!JSON.stringify(E.master.getSheetByName('訂單問題').data).includes('/9j/'));
  assert.ok(!book.getSheetByName('圖片').data.flat().some((v) => v && v.__formula));
  // 本人、團主拿回來一模一樣；陌生人不行
  assert.strictEqual(call(owner, 'getImage', { id: m.img }).image, big);
  assert.strictEqual(call('someone.else@gmail.com', 'getImage', { id: m.img }).error, 'FORBIDDEN');
  assert.strictEqual(post({ action: 'getImage', phone: '0912000111', last5: '02468', id: m.img }).error, 'FORBIDDEN', '別人的電話查不到這張');
  assert.strictEqual(post({ action: 'getImage', id: m.img }).error, 'BAD_REQUEST', '沒有身分不能看');
  ['', '../x', '00000000-0000-0000-0000-000000000000'].forEach((x) => assert.strictEqual(call(owner, 'getImage', { id: x }).error, 'NOT_FOUND'));
  // 團主列表看得到圖片編號；團主也可以回圖片
  assert.ok(call(owner, 'messages').messages.some((x) => x.id === id && x.img === m.img));
  const rr = call(owner, 'reply', { orderId: id, text: '這樣嗎？', image: jpg(800, 'B') });
  assert.strictEqual(call(owner, 'getImage', { id: rr.messages[rr.messages.length - 1].img }).image, jpg(800, 'B'));
  assert.strictEqual(E.files[E.props.get('IMG_SS_ID')], book, '只建立一份');
});

test('訂單問題附圖片：不是圖片、太大的不收，而且什麼都不寫', () => {
  const id = 'A-0003';
  E.cache.clear();
  const n = call(owner, 'messages').messages.length;
  ['data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,PHNjcmlwdD4=', 'https://x.example/a.jpg', jpg(400) + '"><img', jpg(240004), { a: 1 }].forEach((image) => {
    assert.strictEqual(call(owner, 'ask', { orderId: id, text: 'hi', image }).error, 'BAD_REQUEST', String(image).slice(0, 40));
    assert.strictEqual(call(owner, 'reply', { orderId: id, text: 'hi', image }).error, 'BAD_REQUEST');
  });
  assert.ok(call(owner, 'ask', { orderId: id, text: '剛好上限', image: jpg(240000) }).ok);
  assert.strictEqual(call('someone.else@gmail.com', 'ask', { orderId: id, text: 'hi', image: jpg() }).error, 'FORBIDDEN');
  assert.strictEqual(call(owner, 'messages').messages.length, n + 1);
});

test('訂單問題附圖片：沒有 Gmail 的人用電話＋末五碼也能傳、能看；每筆訂單最多 10 張', () => {
  const id = orders().find((r) => r[F.phone] === '0912000111')[F.orderId];
  const me = { phone: '0912000111', last5: '02468' };
  let img = '';
  for (let k = 0; k < 10; k++) {
    E.cache.clear();
    const r = post(Object.assign({ action: 'ask', orderId: id, image: jpg(400 + k * 4) }, me));
    assert.ok(r.ok, JSON.stringify(r));
    img = r.msgs[r.msgs.length - 1].img;
  }
  E.cache.clear();
  assert.strictEqual(post(Object.assign({ action: 'ask', orderId: id, image: jpg() }, me)).error, 'LIMIT');
  assert.ok(post(Object.assign({ action: 'ask', orderId: id, text: '只寫字還可以' }, me)).ok);
  assert.strictEqual(post(Object.assign({ action: 'getImage', id: img }, me)).image, jpg(436));
  assert.strictEqual(post({ action: 'getImage', id: img, phone: '0912000111', last5: '99999' }).error, 'NOT_FOUND');
});

test('訊息處理狀態：團主標示、可以改回；消費者看不到；舊的工作表自動補「圖片」標題', () => {
  const id = 'A-0003';
  const sh = E.master.getSheetByName('訂單問題');
  sh.getRange(1, 6).setValue('');
  const rows = sh.getLastRow();
  const r = call(owner, 'msgStatus', { orderId: id, status: '處理完' });
  assert.ok(r.ok, JSON.stringify(r));
  assert.strictEqual(sh.getRange(1, 6).getValues()[0][0], '圖片');
  assert.strictEqual(sh.getLastRow(), rows + 1, '只加一列，原本的留言不動');
  assert.deepStrictEqual([r.messages.slice(-1)[0].r, r.messages.slice(-1)[0].x], ['狀態', '處理完']);
  ['處理中', '封存', '待回覆'].forEach((s) => assert.ok(call(owner, 'msgStatus', { orderId: id, status: s }).ok, s));
  assert.strictEqual(call(owner, 'msgStatus', { orderId: id, status: '亂寫' }).error, 'BAD_REQUEST');
  assert.strictEqual(call(owner, 'msgStatus', { orderId: 'E-0499', status: '封存' }).error, 'NOT_FOUND', '沒有訊息的訂單');
  const both = call(owner, 'reply', { orderId: id, text: '已處理好', status: '處理完' }).messages.slice(-2);
  assert.deepStrictEqual(both.map((m) => [m.r, m.x]), [['團主', '已處理好'], ['狀態', '處理完']]);
  assert.strictEqual(call(owner, 'reply', { orderId: id, text: 'x', status: '亂寫' }).error, 'BAD_REQUEST');
  E.cache.clear();
  const mine = call(owner, 'myOrders').orders.find((o) => o.orderId === id).msgs;
  assert.strictEqual(mine[mine.length - 1].x, '已處理好');
  assert.ok(!mine.some((m) => ['處理完', '封存'].includes(m.x)), '狀態不給消費者看');
});

test('沒有 Gmail 的人用電話＋末五碼填門市；末五碼錯或不是自己的訂單都不行', () => {
  const row = orders().find((r) => r[F.phone] === '0912000111');
  const id = row[F.orderId];
  const ok = post({ action: 'setStore', phone: '0912000111', last5: '02468', orderId: id, storeCode: '022130', storeName: '六張黎店' });
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.strictEqual(byId(id)[F.storeCode], '022130');
  assert.ok(String(byId(id)[F.updatedBy]).includes('0912-***-111'), '修改紀錄記電話（遮蔽）');
  assert.strictEqual(post({ action: 'setStore', phone: '0912000111', last5: '13579', orderId: id, storeCode: '011111', storeName: '別間店' }).error, 'NOT_FOUND');
  assert.strictEqual(post({ action: 'setStore', phone: '0912000111', last5: '02468', orderId: 'A-0003', storeCode: '011111', storeName: '別間店' }).error, 'FORBIDDEN');
  assert.strictEqual(byId(id)[F.storeCode], '022130');
});

test('電話＋末五碼猜錯 5 次就鎖住那支電話，猜對也不行', () => {
  for (let i = 0; i < 5; i++) assert.strictEqual(post({ action: 'lookup', phone: '0912000222', last5: '9999' + i }).error, 'NOT_FOUND');
  const locked = post({ action: 'lookup', phone: '0912000222', last5: '01357' });
  assert.strictEqual(locked.error, 'LIMIT');
  assert.ok(post({ action: 'lookup', phone: '0912000111', last5: '02468' }).ok, '別的電話不受影響');
});

test('獨立專案：setup 自動建立總表，再執行一次不會建第二份', () => {
  const S = createEnv({ standalone: true });
  const before = Object.keys(S.files).length;
  S.gas.setup();
  const after1 = Object.keys(S.files).length;
  assert.strictEqual(after1, before + 1, '第一次建立一份總表');
  S.gas.setup();
  assert.strictEqual(Object.keys(S.files).length, after1, '第二次沿用同一份');
  const created = Object.values(S.files).find((f) => f.name === '一滴成島 團購管理總表');
  ['設定', '管理員', '產品來源', '訂單', '修改紀錄'].forEach((n) => assert.ok(created.getSheetByName(n), n));
});

test('applyLocalSources：只改回應試算表和啟用，好賣+連結和匯款加減不動', () => {
  const S = createEnv({ standalone: true, localSources: [
    ['B', '', 'https://docs.google.com/spreadsheets/d/AAA/edit', '是'],
    ['C', '', '', '否'],
    ['Z', '不存在', 'x', '是'],
  ] });
  S.gas.setup();
  const ss = Object.values(S.files).find((f) => f.name === '一滴成島 團購管理總表');
  const sh = ss.getSheetByName('產品來源');
  const head = sh.getDataRange().getValues()[0];
  const col = (h) => head.indexOf(h);
  sh.getRange(3, col('好賣+連結') + 1).setValue('https://haomai.example/b');
  const done = S.gas.applyLocalSources();
  const v = sh.getDataRange().getValues();
  const rowB = v.find((r) => r[0] === 'B'), rowC = v.find((r) => r[0] === 'C'), rowA = v.find((r) => r[0] === 'A');
  assert.strictEqual(rowB[col('回應試算表ID或網址')], 'https://docs.google.com/spreadsheets/d/AAA/edit');
  assert.strictEqual(rowB[col('啟用')], '是');
  assert.strictEqual(rowB[col('好賣+連結')], 'https://haomai.example/b', '好賣+連結沒被清掉');
  assert.strictEqual(rowB[col('匯款加減')], '+5-21');
  assert.ok(rowB[col('產品名稱')], '產品名稱空白時保留原本的名稱');
  assert.strictEqual(rowC[col('啟用')], '否');
  assert.strictEqual(rowA[col('啟用')], '是', '沒列在檔案裡的團不動');
  assert.ok(done.some((d) => d.startsWith('Z：')), '不存在的代碼會說明略過');
});

test('moveProductOrders_：整批改到別團，編號和狀態跟著走，再同步不會重複', () => {
  const S = createEnv();
  S.gas.setup();
  S.setSetting('GOOGLE_CLIENT_ID', S.CLIENT_ID);
  S.gas.createDemoData();
  S.gas.syncAll_('t', { force: false, accept: [] });
  const F = S.gas.F;
  const bRows = S.gas.readOrders_().rows.filter((r) => r[F.product] === 'B');
  assert.ok(bRows.length > 0);
  // 標一筆已對帳，確認狀態跟著走
  const sampleId = bRows[0][F.orderId];
  const ver = bRows[0][F.version];
  assert.ok(S.call(S.owner, 'update', { changes: [{ orderId: sampleId, version: ver, fields: { payStatus: '下單成功' } }] }).ok);
  const two = [bRows[1][F.orderId], bRows[2][F.orderId]];
  const t0 = S.gas.readOrders_(); // 合成一包的編號也要跟著改，不然搬過去就找不到另一筆
  two.forEach((id) => { t0.rows[t0.byId[id]][F.join] = two.join('+'); });
  S.gas.writeOrders_(t0, { [t0.byId[two[0]]]: 1, [t0.byId[two[1]]]: 1 });
  // 目標團已經有訂單 → 拒絕，什麼都不改
  assert.throws(() => S.gas.moveProductOrders_('B', 'C'), /已經有/);
  assert.strictEqual(S.gas.readOrders_().rows.filter((r) => r[F.product] === 'B').length, bRows.length);

  const n = S.gas.moveProductOrders_('B', 'F', '刺青吊飾');
  assert.strictEqual(n, bRows.length);
  const after = S.gas.readOrders_().rows;
  assert.strictEqual(after.filter((r) => r[F.product] === 'B').length, 0);
  const fRows = after.filter((r) => r[F.product] === 'F');
  assert.strictEqual(fRows.length, bRows.length);
  assert.ok(fRows.every((r) => /^F-\d{4}$/.test(r[F.orderId]) && r[F.productName] === '刺青吊飾'));
  const moved = fRows.find((r) => r[F.orderId] === 'F' + sampleId.slice(1));
  assert.strictEqual(moved[F.payStatus], '下單成功', '對帳狀態保留');
  const inF = two.map((id) => 'F' + id.slice(1));
  assert.deepStrictEqual(fRows.filter((r) => r[F.join]).map((r) => [r[F.orderId], r[F.join]]), inF.map((id) => [id, inF.join('+')]));

  // 「產品來源」把同一張回應表改成 F 再同步：一筆都不新增、不變動
  const src = S.master.getSheetByName('產品來源');
  const v = src.getDataRange().getValues();
  src.getRange(v.findIndex((r) => r[0] === 'B') + 1, 1).setValue('F');
  const rep = S.gas.syncAll_('t', { force: false, accept: [] }).find((r) => r.product === 'F');
  assert.ok(rep.ok, rep.message);
  assert.strictEqual(rep.added, 0);
  assert.strictEqual(rep.changed, 0);
});

const clearWindows = () => [...E.cache.keys()].filter((k) => /^(tokfail|lfall)_/.test(k)).forEach((k) => E.cache.delete(k));
// 時間固定在某個 10 分鐘區間的中間，測試途中不會剛好跨到下一個區間（計數歸零）
const inOneWindow = (fn) => () => { const real = Date.now; const base = Math.floor(real() / 600000) * 600000 + 300000; Date.now = () => base; try { return fn(); } finally { Date.now = real; } };
const withTime = (offsetMs, fn) => { const real = Date.now; Date.now = () => real() + offsetMs; try { return fn(); } finally { Date.now = real; } };

test('大量假登入憑證：10 分鐘內超過上限就不再問 Google，額度不會被用光；已登入的人不受影響', inOneWindow(() => {
  clearWindows();
  assert.ok(call(owner, 'adminList').ok, '先登入一次（之後走快取）');
  const before = E.fetchCount();
  for (let i = 0; i < 60; i++) assert.strictEqual(call('attacker' + i + '@gmail.com', 'myOrders', {}, { badSig: true }).error, 'AUTH');
  assert.strictEqual(E.fetchCount() - before, 60, '前 60 個假憑證才會去問 Google');
  for (let i = 60; i < 260; i++) call('attacker' + i + '@gmail.com', 'myOrders', {}, { badSig: true });
  assert.strictEqual(E.fetchCount() - before, 60, '超過上限後，再多假請求也不會用到 Google 額度');
  const blocked = call('new.buyer@gmail.com', 'myOrders');
  assert.strictEqual(blocked.error, 'AUTH');
  assert.ok(blocked.message.includes('電話＋末五碼'), '新登入的人會看到改用電話查詢的提示');
  assert.ok(call(owner, 'adminList').ok, '已經驗證過的團主不受影響');
  withTime(11 * 60000, () => assert.ok(call('new.buyer@gmail.com', 'myOrders').ok, '10 分鐘後自動恢復'));
  clearWindows();
}));

test('有人亂猜電話＋末五碼：10 分鐘內全站錯 60 次才暫停，時間到自動恢復，不會一直被鎖住', inOneWindow(() => {
  clearWindows();
  for (let i = 0; i < 60; i++) {
    const r = post({ action: 'lookup', phone: '0930' + String(100000 + i), last5: '00000' });
    assert.strictEqual(r.error, 'NOT_FOUND', '第 ' + (i + 1) + ' 次');
  }
  const r61 = post({ action: 'lookup', phone: '0930999999', last5: '00000' });
  assert.strictEqual(r61.error, 'LIMIT');
  assert.ok(r61.message.includes('10 分鐘'));
  withTime(11 * 60000, () => assert.strictEqual(post({ action: 'lookup', phone: '0930999999', last5: '00000' }).error, 'NOT_FOUND', '10 分鐘後恢復'));
  clearWindows();
}));

test('試算表裡直接打的好賣+連結：不是 https:// 的一律不給消費者', () => {
  const sh = E.master.getSheetByName('產品來源');
  const vals = sh.getDataRange().getValues();
  const c = vals[0].indexOf('好賣+連結');
  const r = vals.findIndex((row, i) => i > 0 && row[0] === 'A');
  const before = vals[r][c];
  const hm = () => gas.readSources_().find((x) => x.code === 'A').haomaiUrl;
  ['javascript:alert(1)', 'http://haomai.example', 'https://ok.example/x "onx=', 'data:text/html,hi'].forEach((u) => {
    sh.getRange(r + 1, c + 1).setValue(u);
    assert.strictEqual(hm(), '', u);
  });
  sh.getRange(r + 1, c + 1).setValue('https://haomai.example/shop/1');
  assert.strictEqual(hm(), 'https://haomai.example/shop/1');
  sh.getRange(r + 1, c + 1).setValue(before);
});

test('到店日：今天寄、後天到；國定假日不配送往後延，週末照算', () => {
  const at = (d) => gas.arriveOf_(d);
  assert.strictEqual(at('2026-12-28'), '2026-12-30');
  assert.strictEqual(at('2027-01-08'), '2027-01-10', '週末照常配送');
  assert.strictEqual(at('2026-12-24'), '2026-12-27', '12/25 行憲紀念日不算');
  assert.strictEqual(at('2026-12-31'), '2027-01-03', '跨年，元旦不算');
  assert.strictEqual(at('2027-02-02'), '2027-02-11', '春節');
  assert.strictEqual(at('2027-02-06'), '2027-02-13', '春節期間交寄，開工後才收走');
  const p = gas.planDates_('2026-12-28', '2026-12-30', '2026-12-20');
  assert.deepStrictEqual([p.askBy, p.batchOn], ['2026-12-25', '2026-12-26'], '寄出前 2 天分批，再前 1 天回覆截止');
  const q = gas.planDates_('2026-12-21', '2026-12-23', '2026-12-20');
  assert.deepStrictEqual([q.askBy, q.batchOn], ['2026-12-20', '2026-12-20'], '來不及就從今天算');
});

test('沒有人核對手機，也能選寄出日；大家都會被問，但手機核對好才能分批', () => {
  const pool = ordersOf('D').filter((r) => r[F.shipStatus] === '未匯入' && !r[F.batch] && /^09\d{8}$/.test(r[F.phone])).slice(-2).map((r) => r[F.orderId]);
  const [a, b] = pool;
  const t = gas.readOrders_();
  const before = pool.map((id) => t.rows[t.byId[id]].slice());
  const put = (rows) => { const x = gas.readOrders_(); const w = {}; pool.forEach((id, n) => { x.rows[x.byId[id]] = rows[n](x.rows[x.byId[id]]); w[x.byId[id]] = 1; }); gas.writeOrders_(x, w); gas.bumpDataVersion_(); };
  const set = (n, more) => (r) => Object.assign(r, { [F.payStatus]: '下單成功', [F.name]: '王測試', [F.storeCode]: '022130', [F.storeName]: '六張黎店', [F.storeCheck]: '✓人工｜022130｜六張黎店', [F.email]: 'no.tel' + n + '@gmail.com', [F.phoneCheck]: '', [F.shipAsk]: '' }, more);
  put([set(0), set(1, { [F.payStatus]: '待對帳', [F.storeCode]: '', [F.storeName]: '' })]);
  wished([a]);
  assert.ok(setPlan('D', 5).ok);
  const see = (n, id) => call('no.tel' + n + '@gmail.com', 'myOrders').orders.find((o) => o.orderId === id);
  assert.deepStrictEqual([see(0, a).phoneOk, see(0, a).ship.open, see(0, a).ship.ans], [false, true, ''], '手機還沒核對也會被問');
  assert.strictEqual(see(1, b).ship, null, '還沒對帳成功的不會被問');
  const s = see(0, a).ship;
  assert.ok(call('no.tel0@gmail.com', 'shipAnswer', { ship: s.date, arrive: s.arrive, ok: true }).ok);
  assert.match(call(owner, 'makeBatch', { product: 'D', orderIds: [a] }).message, /手機/, '說可以了，手機沒核對還是不能排');
  assert.ok(call('no.tel0@gmail.com', 'checkPhone', { orderId: a, phone: byId(a)[F.phone] }).ok);
  assert.strictEqual(call(owner, 'makeBatch', { product: 'D', orderIds: [a] }).rows.length, 1);
  assert.ok(call(owner, 'setShipPlan', { product: 'D', clear: true }).ok);
  put(before.map((x) => () => x));
});

test('建立批次按兩次（或兩個人同時按）：第二次不會重複排，序號不變', () => {
  const pool = ordersOf('E').filter((r) => r[F.shipStatus] === '未匯入' && !String(r[F.batch]) && String(r[F.name]).trim() && /^09\d{8}$/.test(r[F.phone])).slice(0, 3).map((r) => r[F.orderId]);
  assert.strictEqual(pool.length, 3);
  const t = gas.readOrders_();
  const before = pool.map((id) => t.rows[t.byId[id]].slice());
  const w = {};
  pool.forEach((id) => { const i = t.byId[id]; Object.assign(t.rows[i], { [F.payStatus]: '下單成功', [F.join]: '', [F.noteInternal]: '', [F.storeCode]: '022130', [F.storeName]: '六張黎店', [F.storeCheck]: '✓人工｜022130｜六張黎店' }); w[i] = 1; });
  gas.writeOrders_(t, w);
  phoneSeen(pool);
  const one = call(owner, 'makeBatch', { product: 'E', orderIds: pool });
  assert.ok(one.ok, JSON.stringify(one));
  const seqs = pool.map((id) => byId(id)[F.batch] + '-' + byId(id)[F.seq]);
  const two = call(owner, 'makeBatch', { product: 'E', orderIds: pool });
  assert.strictEqual(two.ok, false);
  assert.match(two.message, /已經在第/);
  assert.deepStrictEqual(pool.map((id) => byId(id)[F.batch] + '-' + byId(id)[F.seq]), seqs, '序號沒變');
  assert.strictEqual(new Set(seqs).size, 3, '沒有兩包同一個序號');
  assert.ok(call(owner, 'unbatch', { orderIds: pool }).ok);
  const x = gas.readOrders_();
  const w2 = {};
  pool.forEach((id, n) => { x.rows[x.byId[id]] = before[n]; w2[x.byId[id]] = 1; });
  gas.writeOrders_(x, w2);
  gas.bumpDataVersion_();
});

test('出貨時間：選寄出日 → 本人確認才能分批；說不方便的等下一次；日期改了要重新確認', () => {
  const pool = ordersOf('D').filter((r) => r[F.shipStatus] === '未匯入' && !r[F.batch] && String(r[F.name]).trim() && /^09\d{8}$/.test(r[F.phone])).slice(0, 4).map((r) => r[F.orderId]);
  const [a, b, c, d] = pool;
  const mail = 'ship.time@gmail.com';
  const t = gas.readOrders_();
  const touched = {};
  pool.forEach((id, n) => {
    const r = t.rows[t.byId[id]];
    Object.assign(r, { [F.payStatus]: '下單成功', [F.storeCode]: '022130', [F.storeName]: '六張黎店', [F.storeCheck]: '✓人工｜022130｜六張黎店', [F.email]: n < 2 ? mail : 'ship.time' + n + '@yahoo.com.tw', [F.phoneCheck]: gas.phoneMark_(r[F.phone], 'x'), [F.noteInternal]: '', [F.shipAsk]: '' });
    touched[t.byId[id]] = 1;
  });
  gas.writeOrders_(t, touched);
  wished(pool);
  call(owner, 'setShipPlan', { product: 'D', clear: true });
  const mine = (id, who) => call(who || mail, 'myOrders').orders.find((o) => o.orderId === id);
  const batch = (ids, more) => call(owner, 'makeBatch', Object.assign({ product: 'D', orderIds: ids }, more));

  // 還沒選日期：消費者不會被問，也不能分批
  assert.strictEqual(mine(a).ship, null);
  assert.match(batch([a]).message, /還沒選寄出日/);
  // 日期不合理的不收；只有團主能選
  [gas.today_(), day(-1), day(121), '2027-02-30', '12/28', ''].forEach((ship) => assert.strictEqual(call(owner, 'setShipPlan', { product: 'D', ship, rest: true }).error, 'BAD_REQUEST', ship));
  assert.strictEqual(setPlan('D', 5, { arrive: day(5) }).error, 'BAD_REQUEST', '到店不能和寄出同一天');
  assert.strictEqual(call(mail, 'setShipPlan', { product: 'D', ship: day(5), rest: true }).error, 'FORBIDDEN');

  const plan = setPlan('D', 5).plans.D;
  assert.strictEqual(plan.arrive, gas.arriveOf_(day(5)));
  assert.strictEqual(call(owner, 'adminList').plans.D.ship, day(5));
  const s = mine(a).ship;
  assert.deepStrictEqual([s.date, s.arrive, s.pickBy, s.ans, s.open], [plan.ship, plan.arrive, gas.addDays_(plan.arrive, 6), '', true]);
  assert.match(batch([a]).message, /還沒確認取貨時間/);

  // 一次回答，他自己同一天寄的都算；別人的不動；版本不變
  const v = byId(a)[F.version];
  const say = (who, ok, more) => call(who, 'shipAnswer', Object.assign({ ship: plan.ship, arrive: plan.arrive, ok }, more));
  assert.strictEqual(say(mail, true).count, 2);
  assert.strictEqual(byId(a)[F.version], v);
  assert.strictEqual(mine(b).ship.ans, 'yes');
  assert.strictEqual(gas.shipTime_(byId(c)).ans, '');
  // 分批前可以改變主意，也可以說幾號以後可以
  assert.strictEqual(say(mail, false, { after: day(20) }).orders[0].ship.after, day(20));
  assert.match(batch([a]).message, /這次不方便/);
  assert.strictEqual(say(mail, false, { after: '亂寫' }).error, 'BAD_REQUEST');
  assert.strictEqual(say(mail, 'yes').error, 'BAD_REQUEST');
  assert.strictEqual(say(mail, true, { ship: day(6) }).error, 'STATE', '看到的是舊日期，要重新整理');
  assert.strictEqual(say('someone.else@gmail.com', true).error, 'STATE', '不是自己的改不到');
  assert.ok(call(owner, 'log', { orderId: a }).entries.some((e) => e[2] === '消費者確認取貨時間'));
  // 用電話＋末五碼查的人也能回答
  const rc = byId(c);
  const l5 = String(rc[F.payLast5]).split('/')[0] || '13579';
  if (!rc[F.payLast5]) { const t2 = gas.readOrders_(); t2.rows[t2.byId[c]][F.payLast5] = l5; gas.writeOrders_(t2, { [t2.byId[c]]: 1 }); gas.bumpDataVersion_(); }
  assert.ok(call('', 'shipAnswer', { phone: rc[F.phone], last5: l5, ship: plan.ship, arrive: plan.arrive, ok: true }).ok);
  assert.ok(call('', 'shipAnswer', { phone: rc[F.phone], last5: '00000' === l5 ? '11111' : '00000', ship: plan.ship, arrive: plan.arrive, ok: true }).error);

  // 沒說可以的，也不能直接改成已出貨；團主問過本人可以放行
  const put = (id, fields) => call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields }] }).results[0];
  assert.strictEqual(put(d, { shipStatus: '已出貨' }).reason, 'TIME_WAIT');
  assert.ok(put(d, { shipAsk: '人工' }).ok);
  assert.strictEqual(gas.shipTime_(byId(d)).extra, '團主');
  assert.ok(put(d, { shipAsk: '' }).ok);
  assert.strictEqual(gas.shipTime_(byId(d)).ans, '', '復原');
  assert.strictEqual(call(owner, 'update', { changes: [{ orderId: d, version: byId(d)[F.version], fields: { shipAsk: '亂寫' } }] }).error, 'BAD_REQUEST');

  // 分批後就固定，不能再自己改
  say(mail, true);
  const b1 = batch([a, b, c]);
  assert.strictEqual(b1.rows.length, 3, JSON.stringify(b1));
  assert.strictEqual(mine(a).ship.open, false);
  assert.strictEqual(say(mail, false).error, 'STATE');
  // 選下一次寄出日：已經分批的不受影響；加回原本那批要看那一批的日期
  setPlan('D', 12);
  assert.strictEqual(mine(a).ship.date, day(5));
  assert.strictEqual(gas.shipTime_(byId(d)).ship, day(12));
  call(owner, 'unbatch', { orderIds: [c] });
  assert.match(batch([c]).message, /還沒確認取貨時間/, '移出後跟著下一次，要重新確認');
  assert.strictEqual(batch([c], { batch: b1.batch }).rows.length, 1, '按復原可以加回原本那一批');
  assert.match(batch([d], { batch: b1.batch }).message, /這一批的取貨時間/);
  // 解散：全部回到未分批。這一團已經選了下一次（day 12），就加入那一次，重新問
  const full = (o) => byId(o);
  const info = () => JSON.parse(E.props.get('BATCH_INFO') || '{}');
  const at = (id, f) => { const t9 = gas.readOrders_(); Object.keys(f).forEach((k) => { t9.rows[t9.byId[id]][F[k]] = f[k]; }); gas.writeOrders_(t9, { [t9.byId[id]]: 1 }); gas.bumpDataVersion_(); };
  assert.strictEqual(call(mail, 'dissolveBatch', { batch: b1.batch }).error, 'FORBIDDEN');
  call(owner, 'shipMark', { orderId: a, what: 'packed', on: true });
  const out1 = call(owner, 'dissolveBatch', { batch: b1.batch });
  assert.strictEqual(out1.rows.length, 3, JSON.stringify(out1));
  assert.strictEqual(out1.plans.D.ship, day(12), '下一次的日期留著');
  assert.deepStrictEqual([out1.batchInfo[b1.batch].gone.n, out1.batchInfo[b1.batch].gone.packed], [3, 1]);
  assert.deepStrictEqual([full(a)[F.batch], full(a)[F.seq], full(a)[F.packedAt]], ['', '', '']);
  assert.deepStrictEqual([mine(a).ship.date, mine(a).ship.ans, mine(a).packing], [day(12), '', false], '用新的日期重新問');
  assert.ok(call(owner, 'shipList').batchInfo[b1.batch].gone, '出貨幫手頁看得到這批解散了');
  assert.strictEqual(call(owner, 'dissolveBatch', { batch: b1.batch }).error, 'NOT_FOUND', '重複按');
  ['', 'D', 'D1x', '<b>', null, {}].forEach((x) => ['dissolveBatch', 'delayBatch', 'labelPrint'].forEach((act) => assert.ok(call(owner, act, { batch: x, on: true, ship: day(3) }).error, act + JSON.stringify(x))));

  // 沒有選下一次：解散後日期清掉，回到第 1 步；消費者看到「等新日期」。未分批、說過可以的也一起重新問
  const yes = (who, plan2) => call(who, 'shipAnswer', { ship: plan2.ship, arrive: plan2.arrive, ok: true });
  const p6 = setPlan('D', 6).plans.D;
  yes(mail, p6);
  [c, d].forEach((id) => put(id, { shipAsk: '人工' }));
  const b2 = batch([a, b, c]);
  assert.notStrictEqual(b2.batch, b1.batch, '解散過的編號不再用');
  const out2 = call(owner, 'dissolveBatch', { batch: b2.batch });
  assert.strictEqual(out2.plans.D, undefined);
  assert.deepStrictEqual([mine(a).ship, mine(a).shipAgain], [null, true]);
  const p8 = setPlan('D', 8).plans.D;
  assert.strictEqual(gas.shipTime_(byId(d)).ans, '', '沒分批的也要重新問');
  assert.strictEqual(mine(a).shipAgain, false);

  // 已經匯出：要先在好賣+取消，才能解散；解散後好賣+的資料清掉
  yes(mail, p8);
  [c, d].forEach((id) => put(id, { shipAsk: '人工' }));
  const b3 = batch([a, b, c]).batch;
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: [a, b, c] }).rows.length, 3);
  assert.strictEqual(call(owner, 'dissolveBatch', { batch: b3 }).error, 'HM_CANCEL');
  assert.strictEqual(full(a)[F.batch], b3, '沒取消就不動');
  at(a, { haomaiNo: 'L26OLD0001' });
  assert.strictEqual(call(owner, 'dissolveBatch', { batch: b3, cancelled: true }).rows.length, 3);
  assert.deepStrictEqual([full(a)[F.shipStatus], full(a)[F.exportedAt], full(a)[F.haomaiNo]], ['未匯入', '', '']);
  // 之後匯入的檔案裡還有取消的舊訂單：不能又變成已匯出
  const oldOne = { orderId: a, haomaiNo: 'L26OLD0001', storeCode: '022131', storeName: '樹林新柑園店', cancelled: true };
  call(owner, 'importHaomai', { items: [oldOne] });
  assert.strictEqual(full(a)[F.shipStatus], '未匯入');

  // 拿到寄件編號後就鎖住
  const p9 = setPlan('D', 9).plans.D;
  yes(mail, p9);
  [c, d].forEach((id) => put(id, { shipAsk: '人工' }));
  const b4 = batch([a, b, c]).batch;
  assert.strictEqual(call(owner, 'delayBatch', { batch: b4, ship: day(10) }).error, 'STATE', '還沒拿編號不能用「晚幾天寄」');
  assert.strictEqual(call(owner, 'labelPrint', { batch: b4, on: true }).error, 'STATE', '還沒拿編號不能印標籤');
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: [a, b, c] }).rows.length, 3);
  assert.strictEqual(call(owner, 'holdShip', { orderId: a }).error, 'STATE');
  const items = [a, b, c].map((id, n) => ({ orderId: id, haomaiNo: 'L26NEW000' + n, storeCode: '022131', storeName: '樹林新柑園店', shipNo: '8123000000' + n }));
  const got = call(owner, 'importHaomai', { items: [items[0], oldOne, items[1], items[2]] });
  assert.ok(got.batchInfo[b4].noAt, JSON.stringify(got.batchInfo));
  assert.strictEqual(full(a)[F.haomaiNo], 'L26NEW0000', '同一個編號有取消和新的兩筆：用新的');
  assert.strictEqual(call(owner, 'dissolveBatch', { batch: b4, cancelled: true }).error, 'STATE');
  assert.match(call(owner, 'unbatch', { orderIds: [a], cancelled: true }).skipped[0].reason, /過期後才能取消/);
  assert.strictEqual(mine(a).ship.open, false);

  // 標籤是團主印的：沒按「標籤印好了」不能貼；重印要清掉貼好；按錯可以取消
  assert.match(call(owner, 'shipMark', { orderId: a, what: 'labeled', on: true }).message, /標籤還沒印/);
  assert.strictEqual(call(mail, 'labelPrint', { batch: b4, on: true }).error, 'FORBIDDEN');
  assert.ok(call(owner, 'labelPrint', { batch: b4, on: true }).batchInfo[b4].printedAt);
  call(owner, 'shipMark', { orderId: a, what: 'labeled', on: true });
  const re = call(owner, 'labelPrint', { batch: b4, on: true, again: true });
  assert.strictEqual(re.rows.find((x) => x[F.orderId] === a)[F.labeledAt], '');
  assert.ok(re.batchInfo[b4].noAt, '編號的時間不能被洗掉');
  assert.strictEqual(call(owner, 'labelPrint', { batch: b4, on: false }).batchInfo[b4].printedAt, undefined);

  // 一個人臨時不能取貨：只有那包不寄；放行後才會寄
  const onShip = (id) => call(owner, 'shipList').items.find((x) => x.orderId === id);
  assert.ok(call(owner, 'holdShip', { orderId: c }).ok);
  assert.match(onShip(c).hold, /不方便/);
  assert.strictEqual(put(c, { shipStatus: '已出貨' }).reason, 'TIME_WAIT');
  // 晚幾天寄：編號 14 天內。說過可以的照寄、但可以改說不方便；不方便的重新問
  assert.strictEqual(call(owner, 'delayBatch', { batch: b4, ship: day(14) }).error, 'BAD_REQUEST', '超過 14 天');
  assert.strictEqual(call(owner, 'delayBatch', { batch: b4, ship: day(0) }).error, 'BAD_REQUEST');
  assert.strictEqual(call(owner, 'delayBatch', { batch: b4, ship: day(13) }).rows.length, 3);
  const late = mine(a).ship;
  assert.deepStrictEqual([late.date, late.ans, late.open, late.late], [day(13), 'yes', true, true]);
  assert.strictEqual(onShip(a).hold, '');
  assert.match(onShip(c).hold, /還沒確認/);
  assert.strictEqual(call(mail, 'shipAnswer', { ship: late.date, arrive: late.arrive, ok: false }).count, 2);
  assert.match(onShip(a).hold, /不方便/);
  assert.ok(put(c, { shipAsk: '人工' }).ok);
  const sent = call(owner, 'shipBatch', { batch: b4 });
  assert.deepStrictEqual([sent.items.map((x) => x.orderId), sent.skipped.length], [[c], 2]);
  // 編號過期後：好賣+取消好了才能移出，移出時標成不方便
  const bi = info(); bi[b4].noAt = day(-14) + ' 10:00:00'; E.props.set('BATCH_INFO', JSON.stringify(bi));
  assert.match(call(owner, 'unbatch', { orderIds: [a] }).skipped[0].reason, /要先在好賣\+取消/);
  assert.strictEqual(call(owner, 'unbatch', { orderIds: [a, b], cancelled: true, no: true }).rows.length, 2);
  assert.deepStrictEqual([full(a)[F.batch], full(a)[F.shipNo], full(a)[F.shipStatus], gas.readMark_(full(a)).ans], ['', '', '未匯入', '不行']);
  // 每一批的資料太多：舊的清掉，還沒寄完的留著
  const many = {}; for (let n = 1; n <= 120; n++) many['Z' + n] = { noAt: day(-60) + ' 10:00:00', printedAt: day(-60) + ' 10:00:00' };
  many.Z200 = { gone: { at: day(-1) + ' 10:00:00', n: 1, packed: 0 } };
  E.props.set('BATCH_INFO', JSON.stringify(many));
  call(owner, 'adminList'); // 重新讀一次
  gas.setBatchInfo_(gas.readOrders_(), 'Z300', { noAt: day(0) + ' 10:00:00' });
  assert.deepStrictEqual(Object.keys(info()).sort(), ['Z200', 'Z300']);
  E.props.set('BATCH_INFO', '{}');
  setPlan('D', 12);
  // 奇怪的輸入：都要擋下，不能寫進試算表，也不能當掉
  ['<img src=x onerror=alert(1)>', '=HYPERLINK("x")', "' OR 1=1 --", '9'.repeat(20000), null, {}, [], 0].forEach((x) => {
    const bad = JSON.stringify(x).slice(0, 30);
    assert.strictEqual(call(owner, 'setShipPlan', { product: 'D', ship: x, rest: true }).error, 'BAD_REQUEST', '寄出日 ' + bad);
    assert.ok(['BAD_REQUEST', 'NOT_FOUND'].includes(call(owner, 'setShipPlan', { product: x, ship: day(5), rest: true }).error), '團 ' + bad);
    assert.ok(['STATE', 'BAD_REQUEST', 'LIMIT'].includes(call('weird.input@gmail.com', 'shipAnswer', { ship: x, arrive: x, ok: false, after: x }).error), '回答 ' + bad);
    assert.ok(call(mail, 'checkPhone', { orderId: a, phone: x }).error, '手機 ' + bad);
  });
  // 選的那天過了：當作還沒選
  const plans = JSON.parse(E.props.get('SHIP_PLANS'));
  plans.D.ship = day(-1);
  E.props.set('SHIP_PLANS', JSON.stringify(plans));
  assert.strictEqual(call(owner, 'adminList').plans.D.ship, day(-1));
  assert.strictEqual(gas.shipTime_(byId(d)), null);
  assert.match(batch([d]).message, /還沒選寄出日/);
  call(owner, 'setShipPlan', { product: 'D', clear: true });
  assert.strictEqual(call(owner, 'adminList').plans.D, undefined);
});

test('權限表：消費者／團主／出貨幫手 每個操作能不能用（和 README「角色與權限」一致）', () => {
  const helper = 'perm.helper@gmail.com';
  const sh = E.master.getSheetByName('管理員');
  sh.appendRow([helper, '幫手', '是', '出貨幫手']);
  E.cache.clear();
  const ADMIN_ONLY = ['sync', 'update', 'log', 'exportHaomai', 'importHaomai', 'makeBatch', 'setShipPlan', 'unbatch', 'dissolveBatch', 'delayBatch', 'holdShip', 'labelPrint', 'rejectHaomai', 'previewAs', 'reply', 'msgStatus', 'messages', 'editOrder', 'addOrder', 'joinOrders', 'setWish'];
  const SHIP = ['shipList', 'shipMark', 'shipBatch'];
  const denied = (who, a) => ['FORBIDDEN', 'HELPER'].includes(call(who, a, { changes: [], orderIds: [], items: [] }).error);
  // 消費者（不在管理員名單）：後台、出貨幫手頁都不行
  ADMIN_ONLY.concat(SHIP, ['adminList']).forEach((a) => assert.ok(denied('someone.else@gmail.com', a), '消費者 ' + a));
  // 出貨幫手：出貨幫手頁可以，後台一律不行（含回覆消費者訊息）
  ADMIN_ONLY.forEach((a) => assert.ok(denied(helper, a), '出貨幫手 ' + a));
  assert.strictEqual(call(helper, 'adminList').error, 'HELPER');
  assert.ok(call(helper, 'shipList').ok);
  // 團主：全部可以
  assert.ok(call(owner, 'adminList').ok);
  assert.ok(call(owner, 'shipList').ok);
  assert.strictEqual(call(owner, 'shipList').isAdmin, true);
  // 角色欄寫「團主」或空白＝團主；名稱欄寫什麼都不影響
  const r = sh.getDataRange().getValues().findIndex((x) => x[0] === helper) + 1;
  sh.getRange(r, 4).setValue('');
  E.cache.clear();
  assert.ok(call(helper, 'adminList').ok, '角色空白＝團主');
  sh.getRange(r, 4).setValue('出貨幫手');
  sh.getRange(r, 3).setValue('否');
  E.cache.clear();
  SHIP.concat(['adminList']).forEach((a) => assert.ok(denied(helper, a), '停用的出貨幫手 ' + a));
  sh.getRange(r, 1, 1, 4).setValues([['', '', '', '']]);
  E.cache.clear();
});

test('教學影片連結：https 才顯示，其他當沒填', () => {
  const sh = E.master.getSheetByName('設定');
  const n = sh.getDataRange().getValues().length;
  sh.getRange(n + 1, 1, 2, 2).setValues([['好賣+上傳教學影片', 'https://youtu.be/abc123'], ['好賣+寄件編號教學影片', 'javascript:alert(1)']]);
  E.cache.clear();
  let s1 = gas.publicSettings_();
  assert.strictEqual(s1.hmVideoUp, 'https://youtu.be/abc123');
  assert.strictEqual(s1.hmVideoNo, '');
  sh.getRange(n + 2, 2).setValue('http://drive.example/x');
  E.cache.clear();
  assert.strictEqual(gas.publicSettings_().hmVideoNo, '');
  sh.getRange(n + 1, 1, 2, 2).setValues([['', ''], ['', '']]);
  E.cache.clear();
  assert.strictEqual(gas.publicSettings_().hmVideoUp, '');
});

test('好賣+匯單金額：設定分頁沒有這兩列、空白或不是數字，都用 21 和 39', () => {
  const sh = E.master.getSheetByName('設定');
  const v = sh.getDataRange().getValues();
  const rowOf = (k) => { const i = v.findIndex((r) => r[0] === k); assert.ok(i > 0, k); return i + 1; };
  const rows = [rowOf('好賣+商品金額'), rowOf('好賣+運費')];
  const keep = rows.map((r) => v[r - 1].slice(0, 2));
  const amounts = (a, b) => {
    [a, b].forEach((x, i) => sh.getRange(rows[i], 1, 1, 2).setValues([x]));
    E.cache.clear();
    const s = gas.publicSettings_();
    return [s.hmItem, s.hmShip];
  };
  const set = (a, b) => amounts(['好賣+商品金額', a], ['好賣+運費', b]);
  try {
    assert.deepStrictEqual(amounts(['', ''], ['', '']), [21, 39], '舊的設定分頁沒有這兩列');
    assert.deepStrictEqual(set('', '  '), [21, 39], '空白');
    assert.deepStrictEqual(set('未定', '免運'), [21, 39], '不是數字');
    assert.deepStrictEqual(set('25', '３５元'), [25, 35], '有填就用填的');
    assert.deepStrictEqual(set('60', '0'), [60, 0], '運費真的填 0 要照用');
  } finally { amounts(keep[0], keep[1]); }
});

test('後台改查詢 Email：中文、空白夾雜、沒有網域的一律拒絕，正確的才寫入', () => {
  const o = byId('A-0010');
  ['de關掉前mo.buyer@gmail.com', 'abc@gmail', '<x>@gmail.com', 'a@b.c', 'x'.repeat(130) + '@gmail.com'].forEach((bad) => {
    const r = call(owner, 'update', { changes: [{ orderId: 'A-0010', version: byId('A-0010')[F.version], fields: { email: bad } }] });
    assert.ok(r.error === 'BAD_REQUEST' || (r.results && !r.results[0].ok), bad);
  });
  assert.strictEqual(byId('A-0010')[F.email], o[F.email], '錯的都沒有寫進去');
  const ok = call(owner, 'update', { changes: [{ orderId: 'A-0010', version: byId('A-0010')[F.version], fields: { email: ' New.Buyer+x@Gmail.com ' } }] });
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.strictEqual(byId('A-0010')[F.email], 'new.buyer+x@gmail.com');
});

test('遮蔽規則', () => {
  assert.strictEqual(gas.maskName_('王小明'), '王○明');
  assert.strictEqual(gas.maskName_('林一'), '林○');
  assert.strictEqual(gas.maskName_('歐陽小明'), '歐○○明');
  assert.strictEqual(gas.maskPhone_('0912345678'), '0912-***-678');
});

// ---------- 2026-12-21 審核補測：批次、匯單 ----------
test('審核：出貨幫手按「這批已寄出」拿不到 Email、完整電話、金額；重新匯出清舊編號；好賣+已取消的不寫入', () => {
  const S0 = E.map.stores[0];
  const hp = 'review.helper@gmail.com';
  E.master.getSheetByName('管理員').appendRow([hp, '幫手', '是', '出貨幫手']);
  E.cache.clear();
  const upd = (id, fields) => { const r = call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields }] }); assert.ok(r.ok && r.results[0].ok, JSON.stringify(r)); };
  const ids = ['A-0061', 'A-0062', 'A-0063'];
  ids.forEach((id) => { upd(id, { payStatus: '下單成功', storeCode: S0[0], storeName: S0[1], shipStatus: '未匯入' }); upd(id, { storeCheck: '人工' }); });
  phoneSeen(ids);
  const bt = call(owner, 'makeBatch', { product: 'A', orderIds: ids });
  assert.ok(bt.ok, JSON.stringify(bt));
  const b = byId(ids[0])[F.batch];
  const item = (id, no, ship, o) => Object.assign({ orderId: id, haomaiNo: no, shipNo: ship, storeCode: S0[0], storeName: S0[1] }, o);
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: ids }).rows.length, 3);
  assert.ok(call(owner, 'importHaomai', { items: ids.map((id, i) => item(id, 'RV00' + i, '7000000' + i)) }).ok);

  const r = call(hp, 'shipBatch', { batch: b, orderIds: [ids[0]] });
  assert.ok(r.ok && r.count === 1);
  assert.strictEqual(r.rows, undefined, '出貨幫手不能拿到整列');
  const txt = JSON.stringify(r);
  [F.email, F.phone].forEach((k) => assert.ok(!txt.includes(String(byId(ids[0])[k]))));
  const back = call(hp, 'shipBatch', { batch: b, orderIds: [ids[0]], undo: true });
  assert.ok(back.ok && back.rows === undefined);
  assert.strictEqual(call(owner, 'shipBatch', { batch: b, orderIds: [ids[0]] }).rows.length, 1, '團主還是拿得到，畫面才會更新');

  // 重新匯出：舊編號、舊標籤清掉，沒有新編號不能貼單
  assert.ok(call(owner, 'labelPrint', { batch: b, on: true }).ok);
  assert.ok(call(hp, 'shipMark', { orderId: ids[1], what: 'labeled', on: true }).ok);
  upd(ids[1], { shipStatus: '未匯入' });
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: [ids[1]] }).rows.length, 1);
  ['haomaiNo', 'shipNo', 'hmStore', 'labeledAt'].forEach((k) => assert.strictEqual(String(byId(ids[1])[F[k]]), '', k));
  assert.strictEqual(call(hp, 'shipMark', { orderId: ids[1], what: 'labeled', on: true }).error, 'STATE');
  assert.ok(JSON.stringify(call(owner, 'log', { orderId: ids[1] })).includes('70000001'), '舊編號在紀錄裡找得到');

  // 檔案裡新的在前、已取消的在後：要留新的
  const im = call(owner, 'importHaomai', { items: [item(ids[1], 'NEW01', '90000001'), item(ids[1], 'RV001', '70000001', { cancelled: true })] });
  assert.deepStrictEqual(im.cancelled, [], '有新的那筆，不用提醒');
  assert.strictEqual(byId(ids[1])[F.haomaiNo], 'NEW01');
  assert.strictEqual(String(byId(ids[1])[F.shipNo]), '90000001');
  const only = call(owner, 'importHaomai', { items: [item(ids[2], 'BAD01', '60000001', { cancelled: true })] });
  assert.deepStrictEqual(only.cancelled, [ids[2]]);
  assert.strictEqual(byId(ids[2])[F.haomaiNo], 'RV002', '已取消的編號不寫進訂單');
});

test('審核：好賣+退件加上原因時，原本的長備註一個字都不能少', () => {
  const S0 = E.map.stores[0];
  const id = 'A-0064';
  const upd = (fields) => { const r = call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields }] }); assert.ok(r.ok && r.results[0].ok, JSON.stringify(r)); };
  upd({ payStatus: '下單成功', storeCode: S0[0], storeName: S0[1], shipStatus: '未匯入' });
  upd({ storeCheck: '人工' });
  const long = '備'.repeat(495) + '尾巴不能丟';
  upd({ noteInternal: long });
  phoneSeen([id]);
  assert.ok(call(owner, 'makeBatch', { product: 'A', orderIds: [id] }).ok);
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: [id] }).rows.length, 1);
  assert.ok(call(owner, 'rejectHaomai', { orderId: id, batch: byId(id)[F.batch], reason: '電話錯誤' }).ok);
  assert.strictEqual(byId(id)[F.noteInternal], '【好賣+退件：電話錯誤】' + long);
  upd({ noteInternal: long }); // 按「改好了」
  assert.strictEqual(byId(id)[F.noteInternal], long);
});

// ---------- 2026-12-22：太晚交寄順延、多匯退款最後包 ----------
const at = (iso, fn) => { // 把「現在」固定在某個台灣時間
  const Real = Date;
  const t0 = Real.parse(iso.replace(' ', 'T') + '+08:00');
  global.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [t0])); } static now() { return t0; } };
  try { return fn(); } finally { global.Date = Real; }
};
const readyBatch = (ids, ship, arrive) => {
  const S0 = E.map.stores[0];
  const upd = (id, fields) => { const r = call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields }] }); assert.ok(r.ok && r.results[0].ok, JSON.stringify(r)); };
  ids.forEach((id) => { upd(id, { payStatus: '下單成功', storeCode: S0[0], storeName: S0[1], shipStatus: '未匯入' }); upd(id, { storeCheck: '人工' }); });
  phoneSeen(ids);
  assert.ok(call(owner, 'makeBatch', { product: ids[0][0], orderIds: ids }).ok);
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: ids }).rows.length, ids.length);
  assert.ok(call(owner, 'importHaomai', { items: ids.map((id, i) => ({ orderId: id, haomaiNo: 'Q' + id.slice(-4) + i, shipNo: '55' + id.slice(-4) + i, storeCode: S0[0], storeName: S0[1] })) }).ok);
  const t = gas.readOrders_(); const touched = {};
  ids.forEach((id) => { const i = t.byId[id]; t.rows[i][F.shipAsk] = gas.shipMark_(ship, arrive || gas.arriveOf_(ship), '可以', 'x', '團主'); touched[i] = 1; });
  gas.writeOrders_(t, touched);
  return byId(ids[0])[F.batch];
};

test('太晚交寄：晚上 8 點以後按「已寄出」，到店日和取貨期限自動往後算；按錯改回就還原', () => {
  const id = 'A-0070';
  const b = readyBatch([id], '2026-12-24');
  const mark = () => gas.readMark_(byId(id));
  const pub = () => gas.publicShip_(byId(id));
  const go = (iso, more) => at(iso, () => call(owner, 'shipBatch', Object.assign({ batch: b }, more)));
  const back = () => { assert.ok(call(owner, 'shipBatch', { batch: b, orderIds: [id], undo: true }).ok); assert.strictEqual(byId(id)[F.shipAsk], '2026-12-24｜2026-12-27｜可以｜x｜團主', '改回後一個字都不差'); };
  assert.strictEqual(go('2026-12-24 19:59:00').count, 1);
  assert.deepStrictEqual([pub().arrive, pub().pickBy], ['2026-12-27', '2027-01-02'], '8 點前不變');
  back();
  assert.strictEqual(go('2026-12-24 21:00:00').count, 1);
  assert.deepStrictEqual([pub().date, pub().arrive, pub().pickBy], ['2026-12-25', '2026-12-28', '2027-01-03']);
  assert.strictEqual(mark().ans, '可以');
  assert.ok(JSON.stringify(call(owner, 'log', { orderId: id })).includes('照交寄時間重算到店日'));
  back();
  // 9 點多才按，但其實 8 點前就交了：畫面會問，選了就照選的
  assert.strictEqual(go('2026-12-24 21:00:00', { sentOn: '2026-12-24' }).count, 1);
  assert.strictEqual(pub().arrive, '2026-12-27');
  back();
  // 隔兩天才寄
  assert.strictEqual(go('2026-12-26 10:00:00').count, 1);
  assert.strictEqual(pub().arrive, '2026-12-28');
  back();
  // 不是按「改回」，是在詳細資料把已出貨改回去：也要還原，不然下次會從錯的日期開始算
  assert.strictEqual(go('2026-12-24 21:00:00').count, 1);
  assert.ok(call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { shipStatus: '已匯入好賣+' } }] }).results[0].ok);
  assert.strictEqual(byId(id)[F.shipAsk], '2026-12-24｜2026-12-27｜可以｜x｜團主');
  ['2026-12-25', '2026-12-26', '2026-12-01', '亂打'].forEach((d) => assert.strictEqual(go('2026-12-24 15:00:00', { sentOn: d }).error, 'BAD_REQUEST', d));
  assert.strictEqual(byId(id)[F.shipStatus], '已匯入好賣+');
});

test('太晚交寄：團主照全家公告填過比較晚的到店日，順延時不會變早', () => {
  const m = (ship, arrive) => gas.readMark_({ [F.shipAsk]: gas.shipMark_(ship, arrive, '可以') });
  const next = (x, d) => gas.sentMark_(x, d).split('｜')[1];
  assert.strictEqual(next(m('2027-02-02', '2027-02-13'), '2027-02-03'), '2027-02-13');
  assert.strictEqual(next(m('2026-12-24', '2026-12-28'), '2026-12-29'), '2026-12-31', '比公告還晚就用新算的');
  assert.strictEqual(next(m('2026-12-29', '2026-12-31'), '2026-12-28'), '2026-12-30', '提早寄也重算');
});

test('退多匯：團主填金額，出貨幫手只看得到要放多少；包好後改要重包，貼單後不能改', () => {
  const hp = 'refund.helper@gmail.com';
  E.master.getSheetByName('管理員').appendRow([hp, '幫手', '是', '出貨幫手']);
  E.cache.clear();
  const ids = ['A-0071', 'A-0072'];
  const b = readyBatch(ids, day(10));
  const put = (id, refund) => call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { refund } }] });
  ['-5', '1.5', '20001', 'abc', '=1+1'].forEach((v) => assert.strictEqual(put(ids[0], v).error, 'BAD_REQUEST', v));
  assert.ok(put(ids[0], '１００ 元').results[0].ok);
  assert.strictEqual(byId(ids[0])[F.refund], '100');
  assert.strictEqual(call(hp, 'update', { changes: [{ orderId: ids[0], version: 1, fields: { refund: '1' } }] }).error, 'FORBIDDEN');
  const seen = () => call(hp, 'shipList', {}).items.find((x) => x.orderId === ids[0]);
  assert.strictEqual(seen().refund, 100);
  ['payAmount', 'expected', 'payLast5', 'email', 'phone'].forEach((k) => assert.ok(!(k in seen()), k));
  // 幫手的畫面還是舊的：不能包好（錢會漏放）
  assert.strictEqual(call(hp, 'shipMark', { orderId: ids[0], what: 'packed', on: true }).error, 'STATE');
  assert.strictEqual(call(hp, 'shipMark', { orderId: ids[0], what: 'packed', on: true, refund: 50 }).error, 'STATE');
  assert.ok(call(hp, 'shipMark', { orderId: ids[0], what: 'packed', on: true, refund: 100 }).ok);
  assert.ok(call(hp, 'shipMark', { orderId: ids[1], what: 'packed', on: true, refund: 0 }).ok, '沒有退款的照舊');
  assert.ok(put(ids[0], '100').results[0].ok);
  assert.ok(byId(ids[0])[F.packedAt], '金額沒變，不用重包');
  assert.ok(put(ids[0], '120').results[0].ok);
  assert.strictEqual(byId(ids[0])[F.packedAt], '', '改了金額要重包');
  assert.ok(put(ids[0], '0').results[0].ok);
  assert.strictEqual(byId(ids[0])[F.refund], '', '填 0 就是不放');
  assert.ok(put(ids[0], '21').results[0].ok);
  assert.ok(call(hp, 'shipMark', { orderId: ids[0], what: 'packed', on: true, refund: 21 }).ok);
  assert.ok(call(owner, 'labelPrint', { batch: b, on: true }).ok);
  assert.ok(call(hp, 'shipMark', { orderId: ids[0], what: 'labeled', on: true }).ok);
  assert.strictEqual(put(ids[0], '30').results[0].reason, 'SEALED');
  assert.strictEqual(byId(ids[0])[F.refund], '21');
});

test('一堆一次記好幾個包好：有問題的跳過，其他照記；重按不重複；和一個一個按的結果一樣', () => {
  const hp = 'pack.helper@gmail.com';
  E.master.getSheetByName('管理員').appendRow([hp, '幫手', '是', '出貨幫手']);
  E.cache.clear();
  const ids = ['A-0074', 'A-0075', 'A-0076', 'A-0077', 'A-0078'];
  const b = readyBatch(ids, day(10));
  const items = (xs) => xs.map((id) => ({ orderId: id, batch: b, variant: byId(id)[F.variant], qty: byId(id)[F.qty] }));
  const pack = (xs, on = true, who = hp) => call(who, 'shipMark', { what: 'packed', on, items: xs });
  // 只有團主和出貨幫手；格式不對、想用來貼單的都不行
  assert.strictEqual(pack(items(ids), true, 'someone.else@gmail.com').error, 'FORBIDDEN');
  [[], 'x', {}, null, new Array(201).fill({ orderId: ids[0] })].forEach((x) => assert.strictEqual(pack(x).error, 'BAD_REQUEST'));
  assert.strictEqual(call(hp, 'shipMark', { what: 'labeled', on: true, items: items(ids) }).error, 'BAD_REQUEST');
  assert.strictEqual(pack([null, 5, { orderId: '__proto__' }, { orderId: 'X-1' }]).skipped.length, 2);
  // 全部包好：每筆記一次紀錄；重複給的只算一次
  const v = byId(ids[0])[F.version];
  const r = pack(items(ids).concat(items(ids)));
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepStrictEqual([r.items.length, r.items.every((x) => x.packed), r.skipped, r.already], [5, true, [], 0]);
  ids.forEach((id) => assert.ok(byId(id)[F.packedAt], id));
  assert.strictEqual(byId(ids[0])[F.version], v + 1);
  assert.ok(!('email' in r.items[0]) && !('phone' in r.items[0]), '只給包貨要用的資料');
  // 再按一次（或兩個人同時按）：不會變兩次，回報早就記過幾包
  assert.strictEqual(pack(items(ids.slice(0, 2))).already, 2);
  assert.strictEqual(byId(ids[0])[F.version], v + 1);
  // 改回，和一筆一筆按一樣
  assert.strictEqual(pack(items(ids), false).items.filter((x) => x.packed).length, 0);
  assert.strictEqual(byId(ids[4])[F.packedAt], '');
  // 幫手畫面還是舊的：取消的、內容改過的、要放退款的、換批的跳過，好的照記
  const old = items(ids);
  call(owner, 'update', { changes: [{ orderId: ids[0], version: byId(ids[0])[F.version], fields: { payStatus: '已取消' } }] });
  call(owner, 'update', { changes: [{ orderId: ids[1], version: byId(ids[1])[F.version], fields: { refund: '30' } }] });
  old[2].qty = Number(old[2].qty) + 1;
  old[3].batch = 'A99';
  const s = pack(old);
  assert.strictEqual(s.skipped.length, 4, JSON.stringify(s.skipped));
  [/取消/, /最後包/, /內容改過/, /不在這一批/].forEach((re, i) => { assert.strictEqual(s.skipped[i].orderId, ids[i]); assert.match(s.skipped[i].reason, re); assert.ok(!byId(ids[i])[F.packedAt], ids[i]); });
  assert.ok(byId(ids[4])[F.packedAt]);
  assert.strictEqual(s.items.find((x) => x.orderId === ids[0]).cancelled, true, '跳過的也回傳最新的樣子');
  // 幫手只拿得到出貨清單上本來就有的：還沒分批的、14 天前就寄出的，猜編號來問也只說沒有記，不給資料
  const leak = (xs) => { const got = pack(xs); return [got.ok, got.items.length, got.skipped.length]; };
  const free = orders().filter((x) => x[F.orderId] && !x[F.batch]).slice(0, 6).map((x) => x[F.orderId]);
  assert.strictEqual(free.length, 6);
  [undefined, '', b].forEach((batch) => [free, free.slice(0, 1)].forEach((xs) => { // 1 筆和好幾筆，讀試算表的方法不一樣
    assert.deepStrictEqual(leak(xs.map((orderId) => ({ orderId, batch }))), [true, 0, xs.length], '還沒分批的：' + batch);
  }));
  free.forEach((id) => assert.ok(!byId(id)[F.packedAt], id));
  const shop = E.master.getSheetByName('訂單');
  const cell = (k) => shop.getRange(gas.readOrders_().byId[ids[3]] + 2, F[k] + 1);
  const was = ['shipStatus', 'updatedAt'].map((k) => byId(ids[3])[F[k]]);
  cell('shipStatus').setValue('已出貨');
  assert.deepStrictEqual(leak(items([ids[3]])), [true, 1, 1], '剛寄出的：清單上還有，給最新的樣子');
  cell('updatedAt').setValue('2020-01-01 00:00:00');
  assert.deepStrictEqual(leak(items([ids[3]])), [true, 0, 1], '很久以前寄出的不給');
  assert.ok(!call(hp, 'shipList').items.some((x) => x.orderId === ids[3]), '和出貨清單同一條規則');
  cell('shipStatus').setValue(was[0]); cell('updatedAt').setValue(was[1]);
  // 數量欄是看不懂的字：照樣記得成（來回一趟會變成空值）
  const sh = E.master.getSheetByName('訂單');
  const t = gas.readOrders_();
  sh.getRange(t.byId[ids[4]] + 2, F.qty + 1).setValue('2個');
  assert.strictEqual(pack(JSON.parse(JSON.stringify(items([ids[4]]))), false).skipped.length, 0);
  assert.deepStrictEqual(pack(JSON.parse(JSON.stringify(items([ids[4]])))).skipped, []);
  assert.ok(byId(ids[4])[F.packedAt]);
  // 預覽用的假後端和真的後端規則一樣（GB-4）：同樣的情況問兩邊
  const src = require('fs').readFileSync(require('path').join(__dirname, '../docs/assets/mock.js'), 'utf8');
  const cut = src.slice(src.indexOf('  const packQty ='), src.indexOf('  function staffApi('));
  const objOf = (r) => ({ over: /多匯/.test(r[F.noteInternal]) });
  const mock = new Function('F', 'GB', 'objOf', cut + 'return packStop;')(F, { pile: { noteOver: (o) => o.over } }, objOf);
  const base = byId(ids[4]).slice(); base[F.qty] = 1; base[F.packedAt] = '';
  const ask = { orderId: ids[4], batch: b, variant: base[F.variant], qty: 1 };
  const seen = new Set();
  [{}, { batch: '' }, { batch: 'A98' }, { shipStatus: '已出貨' }, { payStatus: '已取消' }, { payStatus: '已退款' }, { join: ids[3] + '+' + ids[4] }, { refund: '30' }, { noteInternal: '多匯 50 元' }, { variant: '別款' }, { qty: 2 }, { qty: '' }, { qty: NaN }].forEach((x) => [true, false].forEach((on) => [ask, Object.assign({}, ask, { qty: null })].forEach((q) => {
    const r = base.slice(); Object.keys(x).forEach((k) => { r[F[k]] = x[k]; });
    const a = gas.packStop_(null, r, q, on);
    assert.strictEqual(mock(r, q, on), a, JSON.stringify([x, on, q.qty]));
    seen.add(a);
  })));
  assert.strictEqual(seen.size, 7, Array.from(seen).join('／'));
});

// ---------- 合成一包 ----------
// 把幾筆變成「同一個人、資料都好了、等分批」
const sameGuy = (ids, more) => {
  const S0 = E.map.stores[0];
  const t = gas.readOrders_(); const touched = {};
  const phone = t.rows[t.byId[ids[0]]][F.phone];
  ids.forEach((id) => {
    const r = t.rows[t.byId[id]];
    Object.assign(r, { [F.phone]: phone, [F.payStatus]: '下單成功', [F.shipStatus]: '未匯入', [F.storeCode]: S0[0], [F.storeName]: S0[1] }, more || {});
    ['batch', 'seq', 'packedAt', 'labeledAt', 'exportedAt', 'haomaiNo', 'shipNo', 'hmStore', 'refund', 'join', 'shipAsk', 'noteInternal'].forEach((k) => { r[F[k]] = ''; });
    touched[t.byId[id]] = 1;
  });
  gas.writeOrders_(t, touched);
  ids.forEach((id) => assert.ok(call(owner, 'update', { changes: [{ orderId: id, version: byId(id)[F.version], fields: { storeCheck: '人工' } }] }).results[0].ok));
  phoneSeen(ids);
};
const join = (ids, on) => call(owner, 'joinOrders', { groups: [ids], on: on !== false, seen: seenOf(ids) });
const joinOf = (ids) => ids.map((id) => byId(id)[F.join]);

test('合成一包：只有團主能勾；手機、門市、團不同或還沒對帳都不行；一組不行就全部不改；拆開會清乾淨', () => {
  const [a, b, c, d] = ['A-0080', 'A-0081', 'A-0082', 'A-0083'];
  sameGuy([a, b, c]);
  sameGuy([d]);
  const hp = 'refund.helper@gmail.com';
  [hp, 'nobody@gmail.com'].forEach((who) => assert.strictEqual(call(who, 'joinOrders', { groups: [[a, b]], on: true }).error, 'FORBIDDEN', who));
  [[], [[a]], [[a, a]], [['A-0080', 'A-0081', 'A-0082', 'A-0083', 'A-0084', 'A-0085']], 'x', [a, b], null].forEach((g) => assert.strictEqual(call(owner, 'joinOrders', { groups: g, on: true }).error, 'BAD_REQUEST', JSON.stringify(g)));
  assert.strictEqual(join([a, 'Z-9999']).error, 'NOT_FOUND');
  assert.match(join([a, d]).message, /手機不一樣/);
  assert.strictEqual(call(owner, 'joinOrders', { groups: [[a, b], [c, d]], on: true }).error, 'STATE');
  assert.deepStrictEqual(joinOf([a, b, c, d]), ['', '', '', ''], '一組不行就全部不改');
  const set = (id, k, v) => { const t = gas.readOrders_(); t.rows[t.byId[id]][F[k]] = v; gas.writeOrders_(t, { [t.byId[id]]: 1 }); };
  const S1 = E.map.stores[1];
  set(b, 'storeCode', S1[0]);
  assert.match(join([a, b]).message, /門市不一樣/);
  set(b, 'storeCode', E.map.stores[0][0]);
  set(b, 'payStatus', '待對帳');
  assert.match(join([a, b]).message, /還沒對帳/);
  set(b, 'payStatus', '下單成功');
  assert.strictEqual(join([b, a]).rows.length, 2);
  assert.deepStrictEqual(joinOf([a, b, c]), [a + '+' + b, a + '+' + b, '']);
  assert.match(join([b, c]).message, /先拆開/);
  assert.ok(join([a, b, c]).ok, '把原本那組都帶進來就可以再加一筆');
  assert.strictEqual(byId(c)[F.join], [a, b, c].join('+'));
  assert.strictEqual(join([b], false).rows.length, 3, '給其中一筆就整組拆開');
  assert.deepStrictEqual(joinOf([a, b, c]), ['', '', '']);
  // 不能用一般修改硬塞
  assert.strictEqual(call(owner, 'update', { changes: [{ orderId: a, version: byId(a)[F.version], fields: { join: 'x' } }] }).error, 'BAD_REQUEST');
});

test('合成一包：整條出貨流程都是一包（同序號、一列匯單、一個寄件編號、一起包好貼好交寄、按錯一起改回）', () => {
  const [a, b, c] = ['A-0080', 'A-0081', 'A-0083'];
  const hp = 'refund.helper@gmail.com';
  sameGuy([a, b]); sameGuy([c]);
  assert.ok(join([a, b]).ok);
  assert.strictEqual(gas.publicOrder_(byId(b), gas.readOrders_()).together, 2, '消費者看得到是 2 筆一包');
  assert.strictEqual(gas.publicOrder_(byId(c), {}, {}).together, 1);
  // 只帶其中一筆，整組一起排、序號一樣
  const mk = call(owner, 'makeBatch', { product: 'A', orderIds: [c, b] });
  assert.deepStrictEqual(mk.rows.map((r) => r[F.orderId]).sort(), [a, b, c].sort());
  const bt = mk.batch;
  assert.strictEqual(byId(a)[F.seq], byId(b)[F.seq]);
  assert.notStrictEqual(byId(a)[F.seq], byId(c)[F.seq]);
  assert.match(join([a, b], false).message, /先移出/);
  // 移出一筆＝整包；加回來序號照舊
  const seq = byId(a)[F.seq];
  assert.strictEqual(call(owner, 'unbatch', { orderIds: [b] }).rows.length, 2);
  assert.deepStrictEqual([byId(a)[F.batch], byId(b)[F.batch]], ['', '']);
  assert.ok(byId(a)[F.join], '移出後還是合在一起');
  assert.strictEqual(call(owner, 'makeBatch', { product: 'A', orderIds: [a, b], batch: bt, seqs: { [b]: seq } }).rows.length, 2);
  assert.deepStrictEqual([byId(a)[F.seq], byId(b)[F.seq]], [seq, seq]);
  // 只改其中一筆的狀態、編號會被擋；整包一起可以
  const ch = (id, fields) => ({ orderId: id, version: byId(id)[F.version], fields });
  [{ shipStatus: '缺貨' }, { payStatus: '已取消' }, { shipNo: '99999' }, { haomaiNo: 'QQQQ1' }].forEach((f) => assert.strictEqual(call(owner, 'update', { changes: [ch(a, f)] }).results[0].reason, 'JOINED', JSON.stringify(f)));
  assert.ok(call(owner, 'update', { changes: [ch(a, { noteInternal: '可以改' })] }).results[0].ok);
  // 匯出、匯入：好賣+只有一張單（第一筆的編號）
  assert.deepStrictEqual(call(owner, 'exportHaomai', { orderIds: [a, c] }).rows.map((r) => r[F.orderId]).sort(), [a, b, c].sort());
  assert.strictEqual(byId(a)[F.exportedAt], byId(b)[F.exportedAt]);
  assert.ok(call(owner, 'update', { changes: [ch(a, { shipStatus: '未匯入' }), ch(b, { shipStatus: '未匯入' })] }).results.every((r) => r.ok), '整包改回未匯出');
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: [a, c] }).rows.length, 2);
  const S0 = E.map.stores[0];
  const imp = (items) => call(owner, 'importHaomai', { items: items.map((x) => Object.assign({ storeCode: S0[0], storeName: S0[1] }, x)) });
  const r = imp([{ orderId: a, haomaiNo: 'QJ001', shipNo: '66001' }, { orderId: c, haomaiNo: 'QJ002', shipNo: '66002' }, { orderId: b, haomaiNo: 'QJ009', shipNo: '66009' }]);
  assert.deepStrictEqual([r.updated, r.extra], [2, [b]], '另一筆自己的舊單只提醒，不寫進去');
  assert.deepStrictEqual([a, b].map((id) => [byId(id)[F.haomaiNo], byId(id)[F.shipNo]]), [['QJ001', '66001'], ['QJ001', '66001']]);
  assert.strictEqual(imp([{ orderId: a, haomaiNo: 'QJ001', shipNo: '66001' }]).same, 1);
  // 幫手只看到一包，退款加總
  assert.ok(call(owner, 'update', { changes: [ch(b, { refund: '30' })] }).results[0].ok);
  const mine = () => call(hp, 'shipList', {}).items.filter((x) => x.batch === bt);
  assert.deepStrictEqual(mine().map((x) => x.orderId).sort(), [a, c]);
  const it = () => mine().find((x) => x.orderId === a);
  assert.deepStrictEqual([it().also.length, it().also[0].orderId, it().refund], [1, b, 30]);
  assert.deepStrictEqual(Object.keys(it().also[0]).sort(), ['orderId', 'product', 'qty', 'variant']);
  assert.strictEqual(call(hp, 'shipMark', { orderId: a, what: 'packed', on: true }).error, 'STATE', '另一筆有退款，畫面沒更新就不能包好');
  assert.strictEqual(call(hp, 'shipMark', { orderId: a, what: 'packed', on: true, refund: 30 }).item.packed, true);
  assert.ok(byId(a)[F.packedAt] && byId(b)[F.packedAt]);
  assert.ok(call(owner, 'update', { changes: [ch(b, { refund: '' })] }).results[0].ok);
  assert.strictEqual(it().packed, false, '退款改了，整包要重包');
  assert.ok(call(hp, 'shipMark', { orderId: a, what: 'packed', on: true }).ok);
  assert.ok(call(owner, 'labelPrint', { batch: bt, on: true }).ok);
  assert.strictEqual(call(hp, 'shipMark', { orderId: a, what: 'labeled', on: true }).item.labeled, true);
  // 其中一筆說不方便：整包不寄；c 照常
  const t = gas.readOrders_();
  [a, b, c].forEach((id) => { t.rows[t.byId[id]][F.shipAsk] = gas.shipMark_(gas.today_(), gas.arriveOf_(gas.today_()), id === b ? '不行' : '可以', 'x', ''); });
  gas.writeOrders_(t, { [t.byId[a]]: 1, [t.byId[b]]: 1, [t.byId[c]]: 1 });
  const s1 = call(owner, 'shipBatch', { batch: bt, orderIds: [a] });
  assert.deepStrictEqual([s1.count, s1.skipped.length, byId(a)[F.shipStatus]], [0, 1, '已匯入好賣+'], '一包只提醒一次，而且一筆都不能改');
  const t2 = gas.readOrders_();
  t2.rows[t2.byId[b]][F.shipAsk] = t2.rows[t2.byId[a]][F.shipAsk];
  gas.writeOrders_(t2, { [t2.byId[b]]: 1 });
  const s2 = call(hp, 'shipBatch', { batch: bt });
  assert.deepStrictEqual([s2.count, s2.items.length], [2, 2], '3 筆是 2 包');
  assert.deepStrictEqual([a, b, c].map((id) => byId(id)[F.shipStatus]), ['已出貨', '已出貨', '已出貨']);
  assert.strictEqual(call(owner, 'shipBatch', { batch: bt, orderIds: [a], undo: true }).count, 1);
  assert.deepStrictEqual([a, b, c].map((id) => byId(id)[F.shipStatus]), ['已匯入好賣+', '已匯入好賣+', '已出貨']);
  assert.strictEqual(call(owner, 'holdShip', { orderId: a }).rows.length, 2, '先不寄也是整包');
});

test('合成一包：合好之後門市改了就整包擋下來；好賣+退件整包拿掉；50 包上限照包算', () => {
  const [a, b] = ['A-0085', 'A-0086'];
  sameGuy([a, b]);
  assert.ok(join([a, b]).ok);
  const set = (id, k, v) => { const t = gas.readOrders_(); t.rows[t.byId[id]][F[k]] = v; gas.writeOrders_(t, { [t.byId[id]]: 1 }); };
  set(b, 'phoneCheck', '');
  assert.match(call(owner, 'makeBatch', { product: 'A', orderIds: [a] }).message, /A-0086.*手機/, '另一筆還沒核對手機，整包不能排');
  phoneSeen([b]);
  const bt = call(owner, 'makeBatch', { product: 'A', orderIds: [a] }).batch;
  set(b, 'storeCode', E.map.stores[1][0]);
  const x = call(owner, 'exportHaomai', { orderIds: [a, b] });
  assert.deepStrictEqual([x.rows.length, x.skipped.length], [0, 1]);
  assert.match(x.skipped[0].reason, /門市不一樣/);
  set(b, 'storeCode', E.map.stores[0][0]);
  assert.strictEqual(call(owner, 'exportHaomai', { orderIds: [a] }).rows.length, 2);
  const rj = call(owner, 'rejectHaomai', { batch: bt, orderId: a, reason: '姓名有錯' });
  assert.strictEqual(rj.rows.length, 2);
  assert.deepStrictEqual([a, b].map((id) => [byId(id)[F.batch], byId(id)[F.shipStatus]]), [['', '未匯入'], ['', '未匯入']]);
  assert.match(call(owner, 'makeBatch', { product: 'A', orderIds: [b] }).message, /退件|好賣/, '退件的那筆改好前，另一筆也不能排');
  // 名額：49 包之後，合成一包的 2 筆還排得進去；再來就滿了
  const ids = Array.from({ length: 53 }, (_, i) => 'A-0' + (100 + i));
  sameGuy(ids);
  assert.ok(join([ids[49], ids[50]]).ok);
  const m1 = call(owner, 'makeBatch', { product: 'A', orderIds: ids.slice(0, 50) });
  assert.deepStrictEqual([m1.rows.length, m1.skipped.length], [51, 0]);
  assert.strictEqual(call(owner, 'makeBatch', { product: 'A', orderIds: [ids[51]], batch: m1.batch }).ok, false);
  assert.strictEqual(call(owner, 'dissolveBatch', { batch: m1.batch }).batchInfo[m1.batch].gone.n, 50, '解散時算包裹數');
});

// ---------- 結果 ----------
let fail = 0;
results.forEach(([mark, name, err]) => {
  console.log(mark + ' ' + name);
  if (err) { fail++; console.log('   ' + (err.stack || err).split('\n').slice(0, 4).join('\n   ')); }
});
console.log(`\n${results.length - fail} / ${results.length} 通過`);
const errs = E.logs.filter((l) => String(l).startsWith('ERR'));
if (errs.length) console.log('伺服器錯誤紀錄：\n' + errs.join('\n'));
process.exit(fail ? 1 : 0);
