// 預覽模式用的假後端（只在 config.js 的 API_URL 留空時使用）。資料存在這台電腦的瀏覽器裡。
(function () {
  'use strict';
  if (window.APP_CONFIG && window.APP_CONFIG.API_URL) return;

  const KEY = 'gb_mock_v36';
  const STAFF = [{ email: 'sys@demo.tw', name: '小系', role: '系統管理者' }, { email: 'admin@demo.tw', name: '小主', role: '團主' }, { email: 'helper@demo.tw', name: '小幫', role: '出貨幫手' }];
  const ADMINS = ['sys@demo.tw', 'admin@demo.tw']; // 系統管理者和團主一樣，另外多一個「清除測試團」
  const HELPERS = ['helper@demo.tw']; // 出貨幫手：只能用出貨幫手頁
  const BATCH_MAX = 50;
  const FIELDS = ['orderId', 'product', 'productName', 'sourceRow', 'formTime', 'rawEmail', 'email', 'name', 'phone', 'variant', 'qty', 'amount',
    'payLast5', 'payAmount', 'payTime', 'expected', 'payRaw', 'social', 'notify', 'store', 'buyerNote', 'payStatus', 'shipStatus', 'noteCustomer', 'noteInternal',
    'amountCheck', 'changed', 'sourceMissing', 'importedAt', 'updatedAt', 'updatedBy', 'version', 'haomaiNo', 'haomaiAt',
    'storeCode', 'storeName', 'storeAt', 'exportedAt', 'hmStore', 'shipNo', 'batch', 'seq', 'packedAt', 'labeledAt', 'storeCheck', 'origin', 'edited', 'phoneCheck', 'shipAsk', 'refund', 'join', 'deliver', 'noCut', 'wishSeen', 'payWay', 'joinOk'];
  const LABELS = {
    joinOk: '社群通關碼', payWay: '收款方式',
    deliver: '取貨方式', noCut: '沒先扣21', wishSeen: '特別要求已看', join: '合成一包', refund: '隨包裹退款', shipAsk: '取貨時間確認', payStatus: '對帳狀態', shipStatus: '好賣+出貨狀態', batch: '出貨批次', seq: '批次序號', packedAt: '包好時間', labeledAt: '貼單時間', storeCheck: '門市檢查', haomaiNo: '好賣+訂單編號', storeCode: '全家店號', storeName: '全家店名', shipNo: '寄件編號', hmStore: '好賣+取件門市', noteCustomer: '給消費者備註', noteInternal: '內部備註', email: '查詢Email', changed: '內容已變動',
  };
  const EDIT_LABELS = { name: '姓名', phone: '電話', social: '社群帳號', notify: '通知方式', variant: '款式', qty: '數量', amount: '應付金額', expected: '應匯金額', payLast5: '匯款末五碼', payAmount: '匯款金額', payTime: '匯款時間', buyerNote: '消費者備註' };
  Object.assign(LABELS, EDIT_LABELS);
  const PAY = ['未匯款', '待對帳', '下單成功', '金額有誤', '已取消', '已退款'];
  const SHIP = ['未匯入', '已匯入好賣+', '已出貨', '缺貨'];
  const HM = { hmItem: 21, hmShip: 39 }; // 好賣+匯單：商品 21＋運費 39，取貨時付 60
  // 和真實表單一樣：選項文字帶價格，應匯 = 訂購金額 +5（包材）-21（開賣場）
  const ADJUST = -16;
  const PRODUCTS = [
    { code: 'A', name: '刺青吊飾', formName: '刺青吊飾迷你款', opts: [['一組10條', 450], ['一組20條', 900], ['一組30條', 1350]] },
    { code: 'B', name: '最短的捷徑就是繞遠路吊飾', opts: [['單個', 220], ['三個', 600]] },
    { code: 'C', name: '最短的捷徑就是繞遠路手環', opts: [['S', 350], ['M', 350], ['L', 380]] },
    { code: 'D', name: '虎爺紅色春聯', unit: 150 }, // 真實表單：填組數，1組5張 $150，沒有門市題
    { code: 'E', name: '機甲吊飾', opts: [['銀色', 250], ['黑色', 250], ['金色', 280]] },
    { code: 'F', name: '小魚燈籠吊飾', opts: [['藍色', 450], ['橘色', 450]], n: 14, cod: true, adjust: 5 }, // 取貨付款：不用匯款，應收 = 訂購金額 + 5（包材）
  ];
  // 測試團：T 已經停用、T 之前用過不能用的代碼 TEST（只剩訂單），給「清除測試團」試用；U 還在啟用，不能清
  const TEST_P = [
    { code: 'T', name: '【測試】小魚燈籠吊飾', opts: [['藍色', 450]], n: 4, cod: true, adjust: 5, off: true },
    { code: 'U', name: '【測試】還在試的團', opts: [['藍色', 450]], n: 1, cod: true, adjust: 5 },
  ];
  PRODUCTS.push(...TEST_P);
  // 試用表單的那一團（demo/dist/config.js 的 DEMO_FORM，由 tools/form-preview.js 寫進去）：一開始沒有訂單，自己填單才有
  const FORM = window.APP_CONFIG && window.APP_CONFIG.DEMO_FORM;
  let formP = FORM ? PRODUCTS.find((p) => p.name === FORM.name) : null;
  if (FORM && !formP) { formP = { code: 'G', name: FORM.name, opts: FORM.opts, n: 0, cod: true, adjust: FORM.adjust, form: true }; PRODUCTS.push(formP); }
  const F = {}; FIELDS.forEach((f, i) => { F[f] = i; });
  // 一團已經結束的（全部寄出、取貨時間也過了），給「各團進度」看
  const OVER_P = { code: 'H', name: '海浪杯墊', opts: [['一組', 180]], n: 3, off: true };
  const NEW_P = { code: 'K', name: '小島鑰匙圈', opts: [['一組', 220]], n: 4, cod: true, adjust: 5 }; // 還在收單的一團
  PRODUCTS.push(OVER_P, NEW_P);
  const isTest = (n) => /^\s*【測試】/.test(String(n));
  const codeBad = (c) => (/^[A-Z]$/.test(c) ? '' : '產品代碼「' + c + '」不能用，要剛好是 1 個英文字母（A～Z，半形）。請到「產品來源」換一個還沒用過的字母');
  const prods = (db) => PRODUCTS.filter((p) => !(db.srcGone || []).includes(p.code)); // 清除過的測試團，「產品來源」那一列也沒了
  // 清除過的測試團（和 Code.gs 的 clearedOrder_、clearedLine_ 一樣）
  const clearedOrder = (db, r) => isTest(r[F.productName]) && (db.cleared || []).some((x) => x.c === r[F.product] && String(r[F.importedAt]) <= x.t);
  const clearedLine = (db, id, t) => { const c = String(id).replace(/-\d+$/, ''); return (db.cleared || []).some((x) => x.c === c && t >= x.f && t <= x.t); };
  const adjustOf = (p) => (p.adjust === undefined ? ADJUST : p.adjust);
  const isCod = (r) => r[F.payWay] === GB.pile.COD;
  const codBad = (rs) => GB.pile.codBad(rs.map(objOf), HM.hmShip);

  let seed = 20261215;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const ri = (n) => Math.floor(rnd() * n);
  const pad = (n, w) => String(n).padStart(w, '0');
  const now = () => { const t = new Date(Date.now() + 8 * 3600e3).toISOString(); return t.slice(0, 10) + ' ' + t.slice(11, 19); };

  function normEmail(e) {
    e = String(e || '').replace(/\s+/g, '').toLowerCase();
    const m = e.match(/^([^@]+)@(gmail\.com|googlemail\.com)$/);
    return m ? m[1].split('+')[0].replace(/\./g, '') + '@gmail.com' : e;
  }
  function maskName(s) {
    const c = Array.from(String(s || ''));
    if (c.length <= 1) return c.join('');
    if (c.length === 2) return c[0] + '○';
    return c[0] + c.slice(1, -1).map(() => '○').join('') + c[c.length - 1];
  }
  function maskPhone(p) { const d = String(p || '').replace(/\D/g, ''); return d.length < 7 ? (d ? '***' : '') : d.slice(0, 4) + '-***-' + d.slice(-3); }

  function fakeRow(p, i) {
    const sur = '陳林黃張李王吳劉蔡楊許鄭謝洪郭邱曾廖賴徐';
    const giv = '怡君雅婷家豪志明淑芬冠宇宜蓁承恩佳穎俊傑詩涵柏翰';
    const name = sur[ri(sur.length)] + giv[ri(giv.length)] + giv[ri(giv.length)];
    const email = 'buyer' + pad(i, 3) + p.code.toLowerCase() + '@' + ['gmail.com', 'gmail.com', 'gmail.com', 'yahoo.com.tw'][ri(4)];
    const n = p.unit ? 1 + ri(3) : rnd() < 0.7 ? 1 : 2 + ri(2); // 有款式的也有人一次買 2～3 份
    const [opt, price] = p.unit ? ['', p.unit] : p.opts[ri(p.opts.length)];
    const amount = n * price;
    const expected = amount + adjustOf(p);
    const last5 = rnd() < 0.95 && !p.cod ? pad(ri(100000), 5) : '';
    const x = rnd();
    const payAmount = !last5 ? '' : x < 0.86 ? expected : x < 0.95 ? amount + 5 : expected - 50; // 少數人忘了扣 21、少數人少匯
    const payRaw = last5 && x > 0.7 && x < 0.86 ? '匯款金額填「' + amount + '+5-21=' + expected + '」' : '';
    const r = new Array(FIELDS.length).fill('');
    Object.assign(r, {
      [F.orderId]: p.code + '-' + pad(i + 1, 4), [F.product]: p.code, [F.productName]: p.name, [F.sourceRow]: i + 2,
      [F.formTime]: '2026-12-' + pad(Math.min(1 + Math.floor(i / 4), 14), 2) + ' ' + pad(9 + ri(12), 2) + ':' + pad(ri(60), 2) + ':00',
      [F.rawEmail]: email, [F.email]: email, [F.name]: name, [F.phone]: '09' + pad(ri(100000000), 8),
      [F.variant]: p.formName ? p.formName + '・' + opt : opt, [F.qty]: n, [F.amount]: amount, [F.payLast5]: last5, [F.payAmount]: payAmount, [F.expected]: expected, [F.payRaw]: payRaw,
      [F.social]: ['mei', 'yu', 'chen', 'lin', 'hsu', 'tsai'][ri(6)] + '_' + pad(ri(1000), 3), [F.notify]: rnd() < 0.75 ? 'Threads' : 'LINE',
      [F.store]: p.unit ? '' : '全家' + ['中山', '信義', '板橋文化', '台中公益', '高雄民族'][ri(5)] + '店 ' + pad(ri(1000000), 6),
      [F.buyerNote]: rnd() < 0.12 ? ['謝謝小編', '辛苦了！', '麻煩包裝仔細一點，謝謝'][i % 3] : '',
      [F.payStatus]: last5 ? '待對帳' : '未匯款', [F.shipStatus]: '未匯入',
      [F.amountCheck]: payAmount === '' ? '未填' : payAmount === expected ? '相符' : '不符（' + (payAmount > expected ? '多 ' : '少 ') + Math.abs(payAmount - expected) + '）',
      [F.importedAt]: now(), [F.updatedAt]: now(), [F.updatedBy]: '自動更新', [F.version]: 1,
    }, p.cod ? { [F.payWay]: GB.pile.COD, [F.payStatus]: '下單成功', [F.amountCheck]: GB.pile.COD, [F.store]: '', [F.notify]: '' } : {});
    return r;
  }

  function seedDb() {
    const rows = [];
    PRODUCTS.filter((p) => !TEST_P.includes(p) && p !== OVER_P && p !== NEW_P).forEach((p) => { for (let i = 0; i < (p.n === undefined ? 40 : p.n); i++) rows.push(fakeRow(p, i)); });
    const seed0 = seed; // 後面這幾團不能影響別團的假資料
    TEST_P.concat(OVER_P, NEW_P, { code: 'TEST', name: '【測試】小魚燈籠吊飾', opts: [['藍色', 450]], n: 2, cod: true, adjust: 5 }).forEach((p) => { for (let i = 0; i < p.n; i++) rows.push(fakeRow(p, i)); });
    seed = seed0;
    const set = (id, o) => { const r = rows.find((x) => x[F.orderId] === id); Object.keys(o).forEach((k) => { r[F[k]] = o[k]; }); return r; };
    // 試用資料用的全家門市（店號和店名對得上）
    const STORES = [['022130', '六張黎店'], ['022131', '樹林新柑園店'], ['022132', '八德新市店']];
    const fillStore = (r, k) => { const [c, n] = STORES[k % STORES.length]; r[F.storeCode] = c; r[F.storeName] = n; r[F.storeAt] = now(); };
    // C 團走得最前面：前 15 筆已對帳。C1（4 筆）已寄出；C2（5 筆）匯入好賣+、有寄件編號，包好了，等團主印標籤；接著 3 筆等分批、3 筆還沒填門市
    rows.filter((r) => r[F.product] === 'C').slice(0, 15).forEach((r, i) => {
      r[F.payStatus] = '下單成功';
      if (i < 9) {
        fillStore(r, i);
        const c1 = i < 4;
        Object.assign(r, { [F.batch]: c1 ? 'C1' : 'C2', [F.seq]: c1 ? i + 1 : i - 3, [F.shipStatus]: c1 ? '已出貨' : '已匯入好賣+', [F.exportedAt]: now(),
          [F.haomaiNo]: 'L26C1' + (6100 + i), [F.hmStore]: r[F.storeCode] + ' ' + r[F.storeName], [F.shipNo]: String(81234567000 + i),
          [F.packedAt]: now(), [F.labeledAt]: c1 ? now() : '' });
      } else if (i < 12) fillStore(r, i);
    });
    // A 團對帳到一半；填好門市的排進 A1（還沒匯出好賣+，出貨幫手包了一半）
    let a1 = 0;
    rows.filter((r) => r[F.product] === 'A').slice(0, 12).forEach((r, i) => {
      if (!r[F.payLast5]) return;
      r[F.payStatus] = '下單成功';
      if (i % 2) { fillStore(r, i); a1++; Object.assign(r, { [F.batch]: 'A1', [F.seq]: a1, [F.packedAt]: a1 <= 3 ? now() : '' }); }
    });
    // A 團等分批的 8 筆：A-0024 表單漏填產品名稱、A-0026 選到「選項 2」，內容一樣是一組10條，要和別人同一堆
    for (let i = 22; i <= 29; i++) {
      const ten = i < 28;
      const r = set('A-00' + i, { payStatus: '下單成功', payLast5: String(40000 + i), variant: (i === 24 ? '' : i === 26 ? '選項 2・' : '刺青吊飾迷你款・') + (ten ? '一組10條' : '一組20條'),
        qty: 1, amount: ten ? 450 : 900, expected: ten ? 434 : 884, payAmount: ten ? 434 : 884, payRaw: '', amountCheck: '相符' });
      fillStore(r, i);
    }
    // 示範消費者 demo.buyer@gmail.com：四筆在不同階段
    const demo = { rawEmail: 'demo.buyer@gmail.com', email: 'demo.buyer@gmail.com', name: '林佳穎', phone: '0957641327', social: 'jiaying.lin' };
    set('A-0020', Object.assign({}, demo, { payLast5: '24680', payStatus: '待對帳', payAmount: 434, variant: '刺青吊飾迷你款・一組10條', amount: 450, expected: 434, amountCheck: '相符' }));
    set('B-0006', Object.assign({}, demo, { payLast5: '24680', payStatus: '下單成功', store: '全家六張黎店 022130' }));
    set('C-0012', Object.assign({}, demo, { payLast5: '24680', payStatus: '下單成功', store: '全家六張黎店 022130', storeCode: '', storeName: '', storeAt: '' }));
    set('D-0009', Object.assign({}, demo, { payLast5: '13579', payStatus: '金額有誤', noteCustomer: '少匯 50 元，補匯後在記事本留言告訴我，謝謝！' }));
    // 同一個人在同一團又填了一次：手機一樣，但 Email 和末五碼不同
    set('A-0021', { rawEmail: 'jiaying.work@gmail.com', email: 'jiaying.work@gmail.com', name: '林佳穎', phone: '0957641327', payLast5: '97531', social: 'jiaying.lin' });
    // 沒有 Gmail 的消費者：用電話＋末五碼查
    set('E-0007', { rawEmail: 'mei.chen@yahoo.com.tw', email: 'mei.chen@yahoo.com.tw', name: '陳美玲', phone: '0912345678', payLast5: '11223', social: 'meimei_chen' });
    set('B-0015', { payStatus: '金額有誤', noteCustomer: '多匯 100 元，出貨時退', noteInternal: '已私訊確認，退款記得備註訂單編號' });
    set('E-0004', { changed: '是' });
    // 取消、退款的訂單（後台「🚫 已取消」看得到）
    set('D-0020', { payStatus: '已取消', noteCustomer: '買家私訊說不要了' });
    set('B-0031', { payStatus: '已退款', noteCustomer: '缺貨，已全額退款' });
    // 和「匯出測試版.xlsx」對得上的三筆：已匯出、等匯入好賣+訂單檔回填編號（E-0015 店名故意填不一樣，示範「門市對不上」）
    set('A-0012', { payLast5: '30120', payStatus: '下單成功', variant: '刺青吊飾迷你款・一組20條', qty: 1, amount: 900, expected: 884, payAmount: 884, amountCheck: '相符', storeCode: '022130', storeName: '六張黎店', storeAt: now() });
    // E-0015 店名填錯（022132 其實是八德新市店）
    // 已經填了但填錯的門市（示範後台自動檢查）：店號打錯一碼變成別間、沒有這個店號、店號和店名都打錯一點
    set('B-0006', { storeCode: '022131', storeName: '六張黎店', storeAt: now() });
    set('D-0003', { payStatus: '下單成功', storeCode: '220130', storeName: '六張黎店', storeAt: now() });
    set('D-0005', { payStatus: '下單成功', storeCode: '022310', storeName: '六張犁店', storeAt: now() });
    set('E-0015', { payLast5: '15015', payStatus: '下單成功', storeCode: '022132', storeName: '八德興豐店', storeAt: now() });
    // 示範消費者也有一筆在 C2：消費者看到「包貨理貨中」
    set('C-0008', Object.assign({}, demo, { payLast5: '24680' }));
    // 同名同手機末 3 碼（C2 裡另一筆也叫陳怡君、末 3 碼一樣）：出貨幫手貼單時會提醒「看店名和序號」
    set('C-0007', { name: '陳怡君', phone: '0911222678' });
    set('C-0009', { name: '陳怡君', phone: '0933444678' });
    // E 團剛對完帳：幾筆門市填好了，等團主分批
    rows.filter((r) => r[F.product] === 'E').slice(0, 10).forEach((r, i) => {
      if (r[F.orderId] === 'E-0004' || r[F.orderId] === 'E-0007' || !r[F.payLast5]) return;
      r[F.payStatus] = '下單成功';
      if (i % 3) fillStore(r, i);
    });
    // D 團商品剛到手：5 筆資料都好了，從第 1 步「選寄出日」開始
    ['D-0010', 'D-0011', 'D-0012', 'D-0013', 'D-0014'].forEach((id, i) => fillStore(set(id, { payStatus: '下單成功' }), i));
    // 電話填錯：A-0027 少一碼（排不進批次）、E-0003 填市話
    set('A-0027', { phone: '091234567' });
    set('E-0003', { phone: '0223456789' });
    // 手機核對：大部分的人核對過了。還沒核對的：示範消費者、A1 裡一筆（不能匯出）、等分批的 A-0028、E-0002
    const wait = ['A-0004', 'A-0028', 'E-0002'];
    rows.forEach((r) => { if (r[F.phone] !== demo.phone && !wait.includes(r[F.orderId]) && !GB.phoneBad(r[F.phone])) r[F.phoneCheck] = r[F.phone] + '｜' + now(); });
    // 寄出日：A 團後天分批、B 和 C 同一天寄、E 團今天要分批；D 團還沒選。日期都從今天算，隨時打開都看得到
    const T = GB.ship.today();
    const plan = (n) => { const d = GB.ship.add(T, n); return Object.assign(GB.ship.dates(d, GB.ship.arrive(d), T), { at: now(), by: 'admin@demo.tw' }); };
    const plans = { A: plan(4), B: plan(5), C: plan(5), E: plan(2), F: plan(4) };
    const say = (r, p, ans, extra) => { r[F.shipAsk] = [p.ship, p.arrive, ans, ans ? now() : '', extra || ''].join('｜'); };
    rows.forEach((r) => {
      if (r[F.payStatus] !== '下單成功') return;
      const id = r[F.orderId];
      if (r[F.batch]) say(r, plan({ A1: 1, C1: -3, C2: 0 }[r[F.batch]]), '可以'); // A1 明天要寄、C2 今天要寄
      else if (r[F.phone] !== demo.phone && plans[r[F.product]] && !['A-0026', 'A-0029', 'E-0009'].includes(id)) say(r, plans[r[F.product]], id === 'A-0024' ? '不行' : '可以', id === 'A-0024' ? GB.ship.add(T, 14) : '');
    });
    // 多匯的錢放進包裹：A1 有一包已經勾了、還沒包；E 團等分批的有兩筆多匯，讓團主勾
    const over = (r, n, put) => { r[F.payAmount] = Number(r[F.expected]) + n; r[F.amountCheck] = '不符（多 ' + n + '）'; if (put) { r[F.refund] = String(n); r[F.packedAt] = ''; r[F.labeledAt] = ''; } };
    const inA1 = rows.filter((r) => r[F.batch] === 'A1' && r[F.phone] !== demo.phone && r[F.expected] !== '');
    if (inA1.length) over(inA1[inA1.length - 1], 21, true);
    rows.filter((r) => r[F.product] === 'E' && r[F.payStatus] === '下單成功' && !r[F.batch] && r[F.storeCode] && r[F.expected] !== '' && r[F.shipAsk].includes('可以') && r[F.phoneCheck] && r[F.orderId] !== 'E-0015').slice(0, 2).forEach((r, i) => over(r, i ? 50 : 21));
    // E 團有兩個人下了兩筆：一個可以合成一包；一個兩筆的門市不一樣，合不了
    const eOk = rows.filter((r) => r[F.product] === 'E' && r[F.payStatus] === '下單成功' && !r[F.batch] && r[F.storeCode] && r[F.shipAsk].includes('可以') && r[F.phoneCheck] && r[F.orderId] !== 'E-0015');
    const twice = (from, id, more) => {
      const r = rows.find((x) => x[F.orderId] === id);
      ['rawEmail', 'email', 'name', 'phone', 'social', 'phoneCheck', 'storeCode', 'storeName', 'storeAt', 'storeCheck', 'shipAsk'].forEach((k) => { r[F[k]] = from[F[k]]; });
      Object.assign(r, { [F.payStatus]: '下單成功', [F.shipStatus]: '未匯入', [F.payLast5]: from[F.payLast5], [F.payAmount]: r[F.expected], [F.amountCheck]: '相符', [F.changed]: '' }, more || {});
    };
    if (eOk.length > 2) { twice(eOk[2], 'E-0031'); twice(eOk[0], 'E-0032', Object.assign({ [F.storeCheck]: '' }, eOk[0][F.storeCode] === '022131' ? { [F.storeCode]: '022130', [F.storeName]: '六張黎店' } : { [F.storeCode]: '022131', [F.storeName]: '樹林新柑園店' })); }
    // 特別要求（後台「📌 要先看的」）：B 團有人併單、有人面交、有人沒先扣 21
    const B = rows.filter((r) => r[F.product] === 'B');
    const good = (id, more, cut) => { // 資料都好了的一筆；cut＝多匯多少
      const r = set(id, Object.assign({ payStatus: '下單成功', shipStatus: '未匯入', changed: '', noteCustomer: '', noteInternal: '', buyerNote: '' }, more));
      if (!r[F.payLast5]) r[F.payLast5] = '5' + id.slice(-4);
      r[F.payAmount] = Number(r[F.expected]) + (cut || 0); r[F.amountCheck] = cut ? '不符（多 ' + cut + '）' : '相符';
      r[F.phoneCheck] = r[F.phone] + '｜' + now();
      if (r[F.deliver] !== '面交') { r[F.storeCheck] = ''; fillStore(r, B.indexOf(r)); }
      say(r, plans.B, '可以');
      return r;
    };
    const who = (name, n, social) => ({ rawEmail: 'pack' + n + '@example.com', email: 'pack' + n + '@example.com', name, phone: '09000010' + pad(n, 2), social: social || 'pack_' + n });
    const pair = (a, b, p, na, nb, ca, cb) => { const x = good(a, Object.assign({ buyerNote: na }, p), ca); const y = good(b, Object.assign({ buyerNote: nb }, p), cb); ['storeCode', 'storeName'].forEach((k) => { y[F[k]] = x[F[k]]; }); };
    pair('B-0008', 'B-0009', who('徐一起', 1), '', '這筆跟我上一筆一起寄，已多匯 21', 0, 21);
    pair('B-0010', 'B-0011', who('田合併', 2), '兩單合併寄出，謝謝', '兩單合併寄出，謝謝', 21, 21);
    pair('B-0012', 'B-0013', who('高兩筆', 3), '', '', 0, 0);
    good('B-0014', Object.assign({ buyerNote: '可以約面交嗎？住台北' }, who('方面交', 4)), 21);
    good('B-0016', Object.assign({ buyerNote: '如果還有的話想追加一個' }, who('馬追加', 5)));
    good('B-0017', Object.assign({ buyerNote: '跟燈塔那團一起寄就好' }, who('江一起', 6)));
    good('B-0018', who('沈多匯', 7), 16);
    good('B-0019', Object.assign(who('唐同名', 8, 'same_person'), { buyerNote: '' }));
    good('B-0020', Object.assign(who('唐小同', 9, 'Same_Person'), { buyerNote: '' }));
    good('B-0021', who('石留言', 10));
    good('B-0025', Object.assign({ noteInternal: '他私訊說要跟朋友那筆一起寄' }, who('溫私訊', 13)));
    good('B-0026', Object.assign({ noteInternal: '他多匯 50，跟他說會放在包裹裡' }, who('邱備註', 14)));
    const picked = (o, n) => Object.assign(o, { deliver: '面交', wishSeen: ['面交', now(), 0, n].join('｜'), buyerNote: n });
    good('B-0022', picked(who('葉等交', 11), '想面交'), 21)[F.noCut] = '是';
    good('B-0023', Object.assign(picked(who('夏已交', 12), '面交，謝謝'), { shipStatus: '已出貨' }));
    good('B-0024', Object.assign(picked({}, '可以面交嗎'), demo), 0);
    set('C-0006', { buyerNote: '想跟另一筆合併寄' }); // 已經分批了才看到的
    // F 團取貨付款：不用對帳，進來就是下單成功。前面 8 筆資料都好了，其他的在等本人填
    const FS = rows.filter((r) => r[F.product] === 'F');
    FS.forEach((r, i) => {
      const n = i === 8 ? 2 : 1;
      Object.assign(r, { [F.qty]: n, [F.amount]: 450 * n, [F.expected]: 450 * n + 5, [F.phoneCheck]: '', [F.shipAsk]: '', [F.buyerNote]: '' });
      if (i < 1 || i > 9) return;
      r[F.phoneCheck] = r[F.phone] + '｜' + now();
      fillStore(r, i);
      say(r, plans.F, '可以');
    });
    set('F-0001', Object.assign({}, demo)); // 示範消費者：還沒填門市、沒核對手機
    const twoF = (a, b, p, more) => { const x = set(a, Object.assign({}, p, more)); const y = set(b, Object.assign({}, p, more)); [x, y].forEach((r) => { r[F.phoneCheck] = r[F.phone] + '｜' + now(); }); ['storeCode', 'storeName'].forEach((k) => { y[F[k]] = x[F[k]]; }); };
    twoF('F-0002', 'F-0003', who('洪兩件', 21)); // 同一個人兩筆，團主還沒選怎麼寄
    twoF('F-0004', 'F-0005', who('游同包', 22), { join: 'F-0004+F-0005', wishSeen: ['同一包', now(), 0, ''].join('｜') }); // 已經說好裝同一包：取貨付 944
    set('F-0006', Object.assign(picked(who('尤面交', 23), '可以面交嗎'), { storeCode: '', storeName: '', storeAt: '' }));
    set('F-0010', Object.assign(who('金額空', 24), { qty: '', amount: '', expected: '', payRaw: '數量填「看照片」', phoneCheck: '0900001024｜' + now() })); // 數量看不懂：要團主改單
    set('F-0011', { rawEmail: 'fish.lin@yahoo.com.tw', email: 'fish.lin@yahoo.com.tw' }); // 不是 Gmail：要團主幫他改查詢 Gmail，或代填門市
    set('F-0012', { payStatus: '已取消' });
    // H 團全部寄完、取貨時間也過了
    rows.filter((r) => r[F.product] === 'H').forEach((r, i) => {
      if (!r[F.payLast5]) r[F.payLast5] = '6000' + i;
      fillStore(r, i);
      Object.assign(r, { [F.payStatus]: '下單成功', [F.payAmount]: r[F.expected], [F.amountCheck]: '相符', [F.payRaw]: '', [F.buyerNote]: '', [F.batch]: 'H1', [F.seq]: i + 1, [F.shipStatus]: '已出貨', [F.exportedAt]: now(),
        [F.haomaiNo]: 'L26H1' + (6200 + i), [F.hmStore]: r[F.storeCode] + ' ' + r[F.storeName], [F.shipNo]: String(81234568000 + i), [F.packedAt]: now(), [F.labeledAt]: now(), [F.phoneCheck]: r[F.phone] + '｜' + now() });
      say(r, plan(-13), '可以');
    });
    // 什麼都弄好了、包裹到店了的人
    ['C-0002', 'A-0022'].forEach((id) => set(id, { rawEmail: 'ready.buyer@gmail.com', email: 'ready.buyer@gmail.com' }));
    // F 團的社群通關碼（假的，設定在下面的 gate）：12/20 20:30 以後下單的要先輸入。三種人：只買第二波、兩波都買、只買第一波（F-0002、F-0003 那位）
    const late = (n, o) => { const r = fakeRow(PRODUCTS.find((p) => p.code === 'F'), n - 1); Object.assign(r, { [F.formTime]: '2026-12-20 20:3' + (n % 10) + ':10', [F.importedAt]: '2026-12-20 21:00:00', [F.qty]: 1, [F.amount]: 450, [F.expected]: 455, [F.buyerNote]: '' }); Object.keys(o).forEach((k) => { r[F[k]] = o[k]; }); rows.push(r); return r; };
    const seedF = seed;
    const wave2 = who('只二波', 31);
    late(15, wave2); late(16, wave2); // 只買第二波，兩筆：輸入一次兩筆都好
    late(17, who('兩波買', 32)); // 第一波也買過：不用輸入
    set('F-0013', who('兩波買', 32));
    late(18, who('也二波', 33));
    late(19, Object.assign(who('放行過', 34), { joinOk: '團主放行｜2026-12-20 22:00:00' }));
    late(20, Object.assign(who('輸入過', 35), { joinOk: '本人輸入｜2026-12-20 21:30:00' }));
    seed = seedF;
    // 改過單、補單各一筆，更動紀錄裡看得到
    const ed = rows.find((r) => r[F.orderId] === 'A-0025');
    const was = { name: ed[F.name], qty: 1, amount: 450, expected: 434 };
    set('A-0025', { qty: 2, amount: 900, expected: 884, payAmount: 884, edited: JSON.stringify({ qty: '1', amount: '450', expected: '434', payAmount: '434' }) });
    const extra = new Array(FIELDS.length).fill('');
    Object.assign(extra, { [F.orderId]: 'E-9001', [F.product]: 'E', [F.productName]: '機甲吊飾', [F.formTime]: '2026-12-16 20:10:00', [F.email]: '', [F.name]: '何補單', [F.phone]: '0922333444', [F.variant]: '黑色', [F.qty]: 1,
      [F.amount]: 250, [F.expected]: 234, [F.payLast5]: '77001', [F.payAmount]: 234, [F.amountCheck]: '相符', [F.payStatus]: '待對帳', [F.shipStatus]: '未匯入', [F.origin]: '補單', [F.importedAt]: now(), [F.updatedAt]: now(), [F.updatedBy]: 'admin@demo.tw', [F.version]: 1 });
    rows.push(extra);
    const why = ['客人私訊要多買 1 組，已補匯 450', '表單關了，客人私訊補單'];
    return {
      gate: { product: 'F', since: '2026-12-20 20:30:00', code: '示範通關碼', url: 'https://line.me/ti/g2/DEMO', pw: 'demo1234' }, // 真的那五格在「設定」工作表，不在這裡
      rows, plans, board: seedBoard(T), binfo: { C2: { noAt: now() } }, // C2 今天剛拿到寄件編號
      log: [[now(), '自動更新', '同步新增', '', '', '', '預覽資料 ' + rows.length + ' 筆'],
        ...[['數量', was.qty, 2], ['應付金額', was.amount, 900], ['應匯金額', was.expected, 884], ['匯款金額', 434, 884]].map(([k, x, y]) => ['2026-12-16 18:30:12', 'sys@demo.tw', '手動改單', 'A-0025', k, String(x), String(y), why[0]]),
        ['2026-12-16 20:10:00', 'admin@demo.tw', '手動補單', 'E-9001', '', '', '機甲吊飾 補一筆：何補單', why[1]],
        ...[['姓名', '何補單'], ['電話', '0922333444'], ['款式', '黑色'], ['數量', '1'], ['應付金額', '250'], ['應匯金額', '234'], ['匯款末五碼', '77001'], ['匯款金額', '234']].map(([k, y]) => ['2026-12-16 20:10:00', 'admin@demo.tw', '手動補單', 'E-9001', k, '', y, why[1]])],
      // 訂單問題：[時間, 訂單編號, 角色, 誰, 內容]
      msgs: [
        ['2026-12-14 21:03:00', 'B-0006', '消費者', '消費者（demo.buyer@gmail.com）', '請問飄帶可以換成藍色嗎？'],
        ['2026-12-15 09:12:00', 'B-0006', '團主', 'admin@demo.tw', '可以喔，已經幫你改成藍色了！'],
        // 來回很多則、字很多的對話（示範資料）：看訂單名稱有沒有固定在最上面
        ['2026-12-16 20:11:00', 'A-0020', '消費者', '消費者（demo.buyer@gmail.com）', '您好，想確認我的匯款有沒有收到'],
        ['2026-12-16 21:02:00', 'A-0020', '團主', 'admin@demo.tw', '您好，這兩天匯款的人比較多，我們照順序對帳，會再花一點時間'],
        ['2026-12-17 08:40:00', 'A-0020', '消費者', '消費者（demo.buyer@gmail.com）', '好的謝謝。另外我當時好像是用家人的帳戶轉的，末五碼會不會對不上？'],
        ['2026-12-17 09:15:00', 'A-0020', '團主', 'admin@demo.tw', '有可能喔！麻煩您補充：\n\n1. 轉出帳戶的末五碼\n2. 轉帳的日期和大概時間\n3. 實際轉出的金額（含包材、扣掉賣場折抵後應該是 434）\n\n有轉帳完成的截圖也可以附上來，會更快找到'],
        ['2026-12-17 12:30:00', 'A-0020', '消費者', '消費者（demo.buyer@gmail.com）', '末五碼是 24680，12 月 10 日晚上九點多轉的，金額 434'],
        ['2026-12-17 12:31:00', 'A-0020', '消費者', '消費者（demo.buyer@gmail.com）', '截圖我要回家翻一下手機，晚點補'],
        ['2026-12-17 21:48:00', 'A-0020', '團主', 'admin@demo.tw', '好的，先不用重新匯款，我們查清楚再跟您說。查到後這裡會更新，您也不用一直重新整理'],
        ['2026-12-15 10:20:00', 'A-0007', '消費者', '消費者（電話 0912-***-007）', '我匯款時末五碼好像填錯了，應該是 55123'],
        ['2026-12-15 11:45:00', 'C-0003', '消費者', '消費者（電話 0912-***-003）', '收件人想改成我媽媽，可以嗎？'],
        ['2026-12-14 12:30:00', 'A-0012', '消費者', '消費者（電話 0912-***-012）', '我補匯款了，附上轉帳截圖', 'demo-transfer'],
        ['2026-12-16 14:22:00', 'B-0021', '消費者', '消費者（電話 0900-***-010）', '請問可以改成面交嗎？我平日都在市區'],
        ['2026-12-13 18:00:00', 'D-0003', '消費者', '消費者（電話 0912-***-003）', '請問什麼時候會寄？'],
        ['2026-12-13 19:10:00', 'D-0003', '團主', 'admin@demo.tw', '預計這週五寄出，寄了這裡會更新'],
        ['2026-12-13 19:10:05', 'D-0003', '狀態', 'admin@demo.tw', '處理完'],
        [now(), 'T-0002', '消費者', '消費者（buyer001t@gmail.com）', '測試留言'],
      ],
      nextRow: { A: 42, B: 42, C: 42, D: 42, E: 42, F: 22, H: 5, K: 6, U: 3 },
    };
  }

  // ---------- 各團進度（計算都在 progress.js；沒有載入那一支的頁面和測試就沒有這個功能）----------
  function seedBoard(T) {
    const at = (n) => GB.ship.add(T, n) + ' 21:00:00';
    const on = (stage, more) => Object.assign({ on: true, stage, eta: null, note: '', paid: false, at: at(-2) }, more);
    const ym = (n) => GB.ship.add(T.slice(0, 7) + '-15', n * 30).slice(0, 7);
    return {
      A: on('ready', { paid: true }), B: on('ready', { paid: true }), C: on('ready', { note: '分三次寄，包裹到店全家會傳簡訊' }), D: on('make', { eta: { ym: ym(1), part: '月底' }, note: '工廠說會趕在過年前做好' }),
      E: on('ready'), F: on('ready'), G: on('order'), K: on('order', { eta: { ym: ym(2), part: '月中' } }), H: on('ready', { paid: true }),
    };
  }
  const boardOf = (db, p) => GB.board.make(p, db.rows.filter((r) => r[F.product] === p.code).map(objOf), (db.plans || {})[p.code], (db.board || {})[p.code]);
  /** 不用登入就看得到的：團主放上去的團，只有 GB.board.make 給的欄位 */
  const boards = (db) => prods(db).filter((p) => !isTest(p.name) && ((db.board || {})[p.code] || {}).on).map((p) => boardOf(db, p));
  const withBoard = (db) => (GB.board ? { board: boards(db) } : {}); // 查訂單時順便帶回來，不用再等一次
  /** 團主說這一團對帳完畢了，他還在「待對帳」：請他補匯款截圖。回傳按「對帳完畢」的時間，空的＝不用 */
  const payAsk = (r, db) => { const s = (db.board || {})[r[F.product]] || {}; return r[F.payStatus] === '待對帳' && !isCod(r) && s.paid === true ? s.paidAt || s.at : ''; };
  function setBoard(db, req, email) {
    const p = prods(db).find((x) => x.code === req.product);
    if (!p || isTest(p.name)) return err('BAD_REQUEST', '請先選一團');
    const T = GB.ship.today().slice(0, 7);
    const eta = req.eta || null;
    const note = String(req.note || '').replace(/\s+/g, ' ').trim();
    if (!Object.keys(GB.board.STAGE_TEXT).includes(req.stage)) return err('BAD_REQUEST', '請選現在到哪一步');
    if (eta && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(eta.ym) || eta.ym < T || eta.ym > GB.board.monthAdd(T, 12) || !GB.board.PARTS.includes(eta.part))) return err('BAD_REQUEST', '請選這個月以後的時間');
    if (Array.from(note).length > GB.board.NOTE_MAX) return err('BAD_REQUEST', '一句話最多 ' + GB.board.NOTE_MAX + ' 個字');
    db.board = db.board || {};
    const old = db.board[p.code] || {};
    if (req.seen !== undefined && String(req.seen) !== String(old.at || '')) return err('CONFLICT', '有人剛改過這一團的進度，這次沒有存。請看過最新的再改');
    const paid = !p.cod && req.paid === true;
    const next = { on: req.on === true, stage: req.stage, eta: eta && { ym: eta.ym, part: eta.part }, note, paid, paidAt: !paid ? '' : (old.paid && old.paidAt) || now(), at: now() };
    const say = (s) => [s.on ? '放在進度頁' : '沒放', GB.board.STAGE_TEXT[s.stage] || '', s.eta ? '預計 ' + GB.board.etaText(s.eta) : '', s.paid ? '對帳完畢' : '', s.note || ''].filter(Boolean).join('・');
    db.board[p.code] = next;
    db.log.push([now(), email, '改各團進度', '', p.code + ' 進度', old.stage ? say(old) : '', say(next)]);
    save(db);
    return { ok: true, board: db.board };
  }

  function load() {
    try { const s = JSON.parse(GB.ls.get(KEY)); if (s && s.rows) return s; } catch (e) { /* ignore */ }
    const s = seedDb(); save(s); return s;
  }
  function save(s) { GB.ls.set(KEY, JSON.stringify(s)); }
  function err(code, message) { return { ok: false, error: code, message }; }

  function publicOrder(r, db) {
    return {
      orderId: r[F.orderId], productName: r[F.productName], formTime: String(r[F.formTime]).slice(0, 10), variant: r[F.variant], qty: r[F.qty],
      amount: r[F.amount], expected: r[F.expected], payLast5: r[F.payLast5], payStatus: r[F.payStatus], shipStatus: r[F.shipStatus],
      storeCode: String(r[F.storeCode] || ''), storeName: String(r[F.storeName] || ''),
      storeHint: r[F.storeCode] ? null : (() => { const x = storeHint(r[F.store]); return x.code || x.name ? x : null; })(),
      storeBad: storeState(r).state === 'bad' && !storeLocked(r) ? { official: storeState(r).official, byName: storeState(r).byName } : null,
      storeLocked: !!storeLocked(r), codeNeed: !storeLocked(r) && codeNeed(db, r), phoneBad: phoneAsk(r), phoneOk: !!phoneChecked(r), ship: publicShip(r, db), shipAgain: r[F.payStatus] === '下單成功' && !isMeet(r) && r[F.shipStatus] === '未匯入' && !!shipMark(r).ship && !shipTime(r, db), hmStore: String(r[F.hmStore] || ''), shipNo: String(r[F.shipNo] || ''), packing: !!String(r[F.batch] || ''),
      together: payRows(db, r).length, meet: !isMeet(r) ? '' : r[F.shipStatus] === '已出貨' ? 'done' : 'wait', payUnits: GB.pile.units(packRows(db, r).map(objOf)), codItem: isCod(r) ? GB.pile.due(payRows(db, r).map(objOf)) : null, noteCustomer: r[F.noteCustomer], haomaiNo: r[F.haomaiNo] || '', name: maskName(r[F.name]), phone: maskPhone(r[F.phone]), updatedAt: r[F.updatedAt],
      msgs: (db.msgs || []).filter((m) => m[1] === r[F.orderId] && (m[2] === '消費者' || m[2] === '團主')).map((m) => Object.assign({ t: m[0], me: m[2] === '消費者', x: m[4] }, m[5] ? { img: m[5] } : {})),
      ...(GB.board ? { payAsk: payAsk(r, db) } : {}),
    };
  }
  const askTries = {};
  const MSG_STATES = ['待回覆', '處理中', '處理完', '封存'];
  // 圖片（試用版）：存在同一份假資料裡；demo-transfer 是畫出來的假轉帳截圖
  const badImg = (v) => v && !/^data:image\/jpeg;base64,\/9j\//.test(v);
  function saveImg(db, orderId, url) {
    if (!url) return '';
    const id = 'img-' + Date.now() + '-' + Math.floor(Math.random() * 1e6);
    db.imgs = db.imgs || {};
    db.imgs[id] = [orderId, url];
    return id;
  }
  function getImg(db, id, mayRead) {
    const x = id === 'demo-transfer' ? ['A-0012', demoTransfer()] : (db.imgs || {})[id];
    if (!x) return err('NOT_FOUND', '找不到這張圖片');
    return mayRead(x[0]) ? { ok: true, id, image: x[1] } : err('FORBIDDEN', '這筆不是你的訂單');
  }
  function demoTransfer() {
    const c = document.createElement('canvas');
    c.width = 540; c.height = 760;
    const g = c.getContext('2d');
    g.fillStyle = '#EEF3F6'; g.fillRect(0, 0, 540, 760);
    g.fillStyle = '#fff'; g.fillRect(30, 120, 480, 520);
    g.fillStyle = '#2F2C2A'; g.font = 'bold 34px sans-serif'; g.fillText('轉帳成功（示範）', 60, 80);
    g.font = '26px sans-serif';
    [['轉出帳號', '***-***-12012'], ['轉入帳號', '（示範，不是真的）'], ['金額', 'NT$ 434'], ['時間', '2026/12/14 12:26'], ['手續費', 'NT$ 0']]
      .forEach(([a, b], i) => { g.fillText(a, 60, 190 + i * 90); g.fillText(b, 210, 190 + i * 90); });
    return c.toDataURL('image/jpeg', 0.8);
  }
  function ask(db, r, raw, who, image) {
    if (!r) return err('FORBIDDEN', '這筆不是你的訂單');
    const x = String(raw || '').trim();
    if (badImg(image)) return err('BAD_REQUEST', '圖片格式不正確，請重新選一張');
    if (!x && !image) return err('BAD_REQUEST', '請寫下想問的內容');
    if (x.length > 300) return err('BAD_REQUEST', '最多 300 個字，請精簡一下');
    const id = r[F.orderId];
    if ((askTries[id] || 0) >= 5) return err('LIMIT', '這筆訂單留言太多次了，請等團主回覆，或 1 小時後再試');
    askTries[id] = (askTries[id] || 0) + 1;
    db.msgs = db.msgs || [];
    db.msgs.push([now(), id, '消費者', who, x, saveImg(db, id, image)]);
    save(db);
    return { ok: true, orderId: id, msgs: publicOrder(r, db).msgs };
  }
  const allMsgs = (db) => (db.msgs || []).map((m) => Object.assign({ t: m[0], id: m[1], r: m[2], w: m[3], x: m[4] }, m[5] ? { img: m[5] } : {}));
  const fails = {};
  // ---------- 改單、補單（和 Code.gs 一樣的規則）----------
  function cleanField(k, v) {
    v = String(v == null ? '' : v).trim();
    const bad = (m) => { throw err('BAD_REQUEST', m); };
    const int = (min) => { const t = toHalf(v).replace(/[,$\s元]/g, ''); if (!/^\d{1,6}$/.test(t) || Number(t) < min) bad('「' + LABELS[k] + '」要填 ' + min + ' 以上的整數'); return Number(t); };
    if (k === 'name' && !v) bad('姓名不能空白');
    if (k === 'phone') { v = toHalf(v).replace(/\D/g, ''); if (!/^09\d{8}$/.test(v)) bad('電話要是 09 開頭的 10 碼手機'); return v; }
    if (k === 'qty') return int(1);
    if (k === 'amount' || k === 'expected') return int(0);
    if (k === 'payAmount') return v === '' ? '' : int(0);
    if (k === 'payLast5') { v = toHalf(v).replace(/[\s、,，/]+/g, '/').replace(/^\/|\/$/g, ''); if (v && !/^\d{5}(\/\d{5}){0,4}$/.test(v)) bad('匯款末五碼要是 5 個數字（兩筆以上用 / 分開）'); return v; }
    return k === 'social' ? v.replace(/^@+/, '') : v;
  }
  const checkText = (exp, pay, way) => (way === GB.pile.COD ? GB.pile.COD : pay === '' ? '未填' : Number(pay) === Number(exp) ? '相符' : '不符（' + (pay > exp ? '多 ' : '少 ') + Math.abs(pay - exp) + '）');
  // 取貨付款的訂單能不能這樣改（和 Code.gs 的 codEditOk_ 一樣）
  function codEditOk(r, next) {
    const bad = (m, c) => { throw err(c || 'BAD_REQUEST', m); };
    const has = (k) => k in next;
    if (['payLast5', 'payAmount', 'payTime'].some((k) => has(k) && String(next[k]) !== '' && String(next[k]) !== String(r[F[k]]))) bad('這筆是取貨付款，不用填匯款資料');
    if (has('qty') && String(next.qty) !== String(r[F.qty]) && !has('expected')) bad('改了數量，請一起確認「應收金額」');
    const set = (k) => has(k) && String(next[k]) !== String(r[F[k]]);
    if (has('expected') && !(next.expected > 0)) bad('「應收金額」要大於 0，這是取貨時要收的錢');
    if ((set('expected') || (r[F.join] && set('amount'))) && GB.pile.codLocked(objOf(r))) {
      bad(isMeet(r) ? '這筆已經面交了，要改金額請先按「改回還沒交」' : r[F.shipStatus] === '已出貨' ? '這筆已經寄出，取貨金額不能改了' : '這筆已經匯出好賣+，取貨金額在那邊已經固定。要改請先移出這一批，改好再重新分批、匯出', 'STATE');
    }
  }
  function editOrder(db, req, email) {
    const reason = String(req.reason || '').trim();
    if (reason.length < 2) return err('BAD_REQUEST', '請寫下原因，之後才查得到為什麼改');
    const next = {};
    for (const k of Object.keys(req.fields || {})) { if (!EDIT_LABELS[k]) return err('BAD_REQUEST', '欄位「' + k + '」不能修改'); next[k] = cleanField(k, req.fields[k]); }
    const r = db.rows.find((x) => x[F.orderId] === req.orderId);
    if (!r) return err('NOT_FOUND', '找不到這筆訂單，請重新整理');
    if (r[F.version] !== req.version) return err('CONFLICT', '有人剛改過這筆');
    const t = now();
    const base = JSON.parse(r[F.edited] || '{}');
    const did = new Set();
    if (isCod(r)) codEditOk(r, next);
    const put = (k, v, why) => { db.log.push([t, email, '手動改單', req.orderId, LABELS[k], String(r[F[k]]), String(v), why || reason]); r[F[k]] = v; did.add(k); };
    Object.keys(next).forEach((k) => {
      const old = String(r[F[k]]);
      if (old === String(next[k])) return;
      if (r[F.sourceRow] !== '') { if (!(k in base)) base[k] = old; if (String(base[k]) === String(next[k])) delete base[k]; }
      put(k, next[k]);
    });
    if (!did.size) return err('BAD_REQUEST', '內容都和原本一樣，沒有改到');
    if (r[F.payStatus] === '未匯款' && (did.has('payLast5') || did.has('payAmount')) && (r[F.payLast5] || r[F.payAmount] !== '')) put('payStatus', '待對帳', '補上匯款資料，自動改成待對帳');
    const repack = (did.has('variant') || did.has('qty')) && r[F.shipStatus] !== '已出貨' && !!(r[F.packedAt] || r[F.labeledAt]);
    if (repack) ['packedAt', 'labeledAt'].forEach((k) => { if (r[F[k]]) put(k, '', '內容改了，要重新包貨'); });
    r[F.amountCheck] = checkText(r[F.expected], r[F.payAmount], r[F.payWay]);
    r[F.edited] = Object.keys(base).length ? JSON.stringify(base) : '';
    bump(r, email);
    save(db);
    return { ok: true, row: r, repack };
  }
  function addOrder(db, req, email) {
    const reason = String(req.reason || '').trim();
    if (reason.length < 2) return err('BAD_REQUEST', '請寫下原因，之後才查得到為什麼改');
    const p = prods(db).find((x) => x.code === req.product);
    if (!p) return err('BAD_REQUEST', '請先選一團');
    const raw = req.fields || {};
    const d = {};
    Object.keys(EDIT_LABELS).forEach((k) => { d[k] = cleanField(k, raw[k]); });
    d.email = String(raw.email || '').replace(/\s+/g, '').toLowerCase();
    if (d.email && !/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d.email)) return err('BAD_REQUEST', 'Email 格式不正確');
    d.noteInternal = String(raw.noteInternal || '').trim();
    if (raw.storeCode || raw.storeName) {
      const [bad, code, name] = cleanStore(raw.storeCode, raw.storeName);
      if (bad) return bad;
      d.storeCode = code; d.storeName = name; d.storeAt = now();
    }
    d.payWay = p.cod ? GB.pile.COD : '';
    d.payStatus = raw.payStatus || (p.cod ? '下單成功' : d.payLast5 || d.payAmount !== '' ? '待對帳' : '未匯款');
    if (p.cod) {
      if (d.payLast5 !== '' || d.payAmount !== '' || d.payTime !== '') return err('BAD_REQUEST', '這一團是取貨付款，不用填匯款資料');
      if (d.payStatus !== '下單成功') return err('BAD_REQUEST', '取貨付款的訂單不用對帳，補單後直接是「下單成功」');
      if (!(d.expected > 0)) return err('BAD_REQUEST', '「應收金額」要大於 0，這是取貨時要收的錢');
    }
    db.made = db.made || {};
    const had = db.rows.find((x) => x[F.orderId] === db.made[req.reqId]);
    if (had) return { ok: true, row: had, again: true };
    const n = db.rows.reduce((m, x) => (x[F.product] === p.code ? Math.max(m, Number(x[F.orderId].split('-')[1])) : m), 9000) + 1;
    const id = p.code + '-' + n;
    const t = now();
    const r = new Array(FIELDS.length).fill('');
    Object.assign(r, { [F.orderId]: id, [F.product]: p.code, [F.productName]: p.name, [F.formTime]: t, [F.shipStatus]: '未匯入', [F.origin]: '補單', [F.importedAt]: t, [F.updatedAt]: t, [F.updatedBy]: email, [F.version]: 1 });
    Object.keys(d).forEach((k) => { r[F[k]] = d[k]; });
    r[F.amountCheck] = checkText(d.expected, d.payAmount, d.payWay);
    db.rows.push(r);
    db.log.push([t, email, '手動補單', id, '', '', p.name + ' 補一筆：' + d.name, reason]);
    Object.keys(d).forEach((k) => { if (LABELS[k] && String(d[k]) !== '') db.log.push([t, email, '手動補單', id, LABELS[k], '', String(d[k]), reason]); });
    db.made[req.reqId] = id;
    save(db);
    return { ok: true, row: r };
  }
  function readLog(db, req) {
    const role = (e) => (STAFF.find((x) => x.email === e) || {}).role || '';
    const out = [];
    const q = String(req.q || '').trim().toLowerCase();
    let i = (req.before > 1 ? Math.min(req.before - 2, db.log.length) : db.log.length) - 1; // 第 i 筆＝試算表第 i+2 列
    for (; i >= 0 && out.length < (req.limit || 300); i--) {
      const x = db.log[i];
      const e = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => String(x[k] === undefined ? '' : x[k])).concat(role(x[1]));
      if (req.orderId && (e[3] !== req.orderId || clearedLine(db, e[3], e[0]))) continue;
      if (req.kind === 'manual' && !/^手動|^寫入失敗|^備份|^清除/.test(e[2])) continue;
      if (req.who && e[1] !== req.who) continue;
      if (q && !(req.ids || []).includes(e[3]) && !e.join(' ').toLowerCase().includes(q)) continue;
      out.push(e);
    }
    return { ok: true, entries: out, next: i >= 0 ? i + 3 : 0 };
  }

  const toHalf = (v) => String(v == null ? '' : v).replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
  function storeLocked(r) {
    const p = r[F.payStatus];
    if (p === '已取消' || p === '已退款') return '這筆訂單' + p + '，不用填門市';
    if (isMeet(r)) return '這筆是面交，不用填門市';
    const s = r[F.shipStatus];
    if (s === '已匯入好賣+' || s === '已出貨') return '團主已經交給好賣+寄送，要改門市請在「訂單問題聯絡」留言給團主';
    return '';
  }
  // ---------- 社群通關碼（和 Code.gs 的 gate_、codeNeed_、apiJoinCode_ 一樣的規則）----------
  const NO_STORE = '還沒填全家門市';
  const CODE_CAP = 10;
  const codeFails = {};
  const codeKey = (v) => toHalf(String(v == null ? '' : v).slice(0, 200)).toLowerCase().replace(/[\s\u200B-\u200D\u2060\uFEFF\uFE0F"'“”‘’「」『』]/g, '').replace(/^通關碼(是|:)?/, '');
  function gateOf(db) {
    const c = db.gate || {};
    const bad = [];
    const any = [c.product, c.since, c.code, c.url, c.pw].some(Boolean);
    if (any && !/^[A-Z]$/.test(c.product || '')) bad.push('「通關碼：哪一團」還沒填');
    if (any && !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(c.since || '')) bad.push('「通關碼：什麼時候開始」還沒填');
    const on = any && !bad.length;
    if (any && !codeKey(c.code)) bad.push('「通關碼」還沒填');
    if (any && !/^https:\/\/line\.me\//.test(c.url || '')) bad.push('「社群邀請網址」' + (c.url ? '要是 https://line.me/ 開頭的網址' : '還沒填'));
    if (any && !c.pw) bad.push('「社群加入密碼」還沒填');
    const k = codeKey(c.code);
    return { on, product: c.product || '', since: c.since || '', bad, weak: !!k && (k.length < 4 || (/^\d+$/.test(k) && k.length < 6)) };
  }
  function gateInfo(db) { // 代碼填錯、沒有這一團＝一個人都沒擋到，算沒有開啟
    const g = gateOf(db);
    const ghost = g.on && !prods(db).some((p) => p.code === g.product) && !db.rows.some((r) => r[F.product] === g.product);
    return ghost ? Object.assign(g, { on: false, bad: ['「通關碼：哪一團」填的 ' + g.product + '，在「產品來源」找不到'].concat(g.bad) }) : g;
  }
  const codeNeed = (db, r) => { const g = gateOf(db); return g.on && r[F.product] === g.product && GB.gate.need(db.rows.map(objOf), g).has(r[F.orderId]); };
  const withCommunity = (db, res, orders) => (orders.some((o) => o.codeNeed) ? Object.assign(res, { community: { url: /^https:\/\/line\.me\//.test(db.gate.url || '') ? db.gate.url : '', pw: db.gate.pw || '', ready: !!codeKey(db.gate.code) } }) : res);
  function joinCode(db, req, isMine, who) {
    const said = codeKey(req.code);
    if (!said) return err('BAD_REQUEST', '請輸入通關碼');
    const g = gateOf(db);
    const mine = db.rows.filter((r) => g.on && r[F.product] === g.product && isMine(r));
    const hits = mine.filter((r) => !storeLocked(r) && codeNeed(db, r));
    if (hits.length) {
      if (!codeKey(db.gate.code)) return err('STATE', '通關碼還在準備中，請晚一點再回來');
      const n = codeFails[who] || 0;
      if (n >= CODE_CAP) return err('LIMIT', '輸錯太多次了，請 6 小時後再試，或留言給團主');
      if (said !== codeKey(db.gate.code)) {
        codeFails[who] = n + 1;
        return err('CODE', '通關碼不對，請照社群歡迎訊息或最上面的公告，再打一次' + (n + 1 < CODE_CAP ? '（還能試 ' + (CODE_CAP - n - 1) + ' 次）' : '。輸錯太多次了，請 6 小時後再試，或留言給團主'));
      }
      const t = now();
      hits.forEach((r) => { r[F.joinOk] = '本人輸入｜' + t; db.log.push([t, who, '消費者輸入通關碼', r[F.orderId], LABELS.joinOk, '', r[F.joinOk]]); });
      save(db);
    }
    return { ok: true, count: hits.length, orders: mine.map((r) => publicOrder(r, db)) };
  }
  function storeHint(raw) {
    const s = toHalf(raw);
    const m = s.match(/(^|\D)(\d{6})(\D|$)/);
    let name = s.replace(/\d{5,}/g, ' ').replace(/店號|門市|[()（）:：,，、/]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^(全家便利商店|全家)\s*/, '');
    if (name && !/店$/.test(name)) name += '店';
    return { code: m ? m[2] : '', name: name.length >= 2 && name.length <= 20 ? name : '' };
  }
  const storeKey = (n) => toHalf(n).replace(/\s+/g, '').replace(/臺/g, '台').replace(/^(全家便利商店|全家)/, '').replace(/(門市|店)$/, '');
  function cleanStore(code, name) {
    const c = toHalf(code).replace(/\s+/g, '').replace(/^店號[:：]?/, '');
    if (!/^\d{6}$/.test(c)) return [err('BAD_REQUEST', '全家店號是 6 個數字，請照門市地圖上的「店鋪代號」填')];
    const n = toHalf(name).replace(/[\u0000-\u001F\u007F<>]/g, '').replace(/\s+/g, ' ').trim();
    if (n.length < 2 || n.length > 20) return [err('BAD_REQUEST', '請填全家的店名，例如「六張黎店」')];
    return [null, c, n];
  }
  // ---------- 門市檢查（和 Code.gs 一樣的規則）。試用版連不到全家地圖，只認得這幾間；其他間一律當作對的，正式版才會真的查----------
  const STORE_MAP = [['022130', '六張黎店', '台北市信義區和平東路三段387號'], ['022131', '樹林新柑園店', '新北市樹林區柑園街一段302號1樓'], ['022132', '八德新市店', '桃園市八德區興豐路485號'],
    ['019399', '台北１０１店', '台北市信義區市府路45號B1'], ['018527', '台大醫院店', '台北市中正區中山南路7號B1樓'], ['026048', '竹崎中山店', '嘉義縣竹崎鄉中山路282號']]
    .map(([code, name, addr]) => ({ code, name, addr }));
  const storeState = (r) => GB.storeCheck({ storeCode: r[F.storeCode], storeName: r[F.storeName], storeCheck: r[F.storeCheck] });
  function checkPair(code, name) {
    const key = storeKey(name);
    const off = STORE_MAP.find((s) => s.code === code) || null;
    const c = { state: 'bad', code, name, official: off, byName: null };
    if (off && storeKey(off.name) === key) { c.state = 'ok'; return c; }
    const hits = key ? STORE_MAP.filter((s) => storeKey(s.name).includes(key)) : [];
    const same = hits.find((s) => storeKey(s.name) === key);
    if (same) { c.byName = same; return c; }
    if (off && key.length >= 2 && (storeKey(off.name).includes(key) || key.includes(storeKey(off.name)) || (!hits.length && nearName(storeKey(off.name), key)))) { c.state = 'ok'; return c; }
    let like = hits.length ? hits : STORE_MAP.filter((s) => nearName(storeKey(s.name), key));
    if (like.length > 1) like = like.filter((s) => nearCode(s.code, code));
    if (like.length === 1) c.byName = like[0];
    if (!off && !(c.byName && nearName(storeKey(c.byName.name), key))) return Object.assign(c, { state: 'ok', byName: null, official: { code, name, addr: '試用版不查地址，正式版會顯示這間的地址' } });
    return c;
  }
  function nearCode(a, b) {
    const d = [0, 1, 2, 3, 4, 5].filter((i) => a[i] !== b[i]);
    return d.length === 1 || (d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]]);
  }
  function nearName(a, b) {
    if (a.length < b.length) [a, b] = [b, a];
    if (a.length < 3 || a.length - b.length > 1) return false;
    let i = 0;
    while (i < b.length && a[i] === b[i]) i++;
    return a.slice(i + 1) === (a.length === b.length ? b.slice(i + 1) : b.slice(i));
  }
  const storeMark = (c, name) => { const o = c.official || {}; const n = c.byName || {}; return [c.state === 'ok' ? '✓' : '✗', c.code, name, o.name || '', o.addr || '', n.code || '', n.name || '', n.addr || ''].join('｜'); };
  function checkStore(req) {
    const [bad, code, name] = cleanStore(req.storeCode, req.storeName);
    return bad || { ok: true, check: checkPair(code, name) };
  }
  function setStore(db, r, req, isMine, who) {
    if (!r || !isMine(r)) return err('FORBIDDEN', '這筆不是你的訂單');
    const [bad, code, name0] = cleanStore(req.storeCode, req.storeName);
    if (bad) return bad;
    const chk = checkPair(code, name0);
    if (chk.state === 'bad') return err('STORE', '店號和店名對不起來，請再確認');
    const name = chk.official.name;
    const wrong = storeState(r).state === 'bad' ? r[F.storeCode] + ' ' + r[F.storeName] : '';
    const why = storeLocked(r);
    if (why) return err('STATE', why);
    if (codeNeed(db, r)) return err('CODE', '請先輸入 LINE 社群的通關碼，才能填取貨門市。請重新整理這一頁');
    const ask = req.ship || req.arrive ? req : null; // 可以取貨，但要改門市
    if (ask && !shipAsked(r, ask, db)) return err('STATE', SHIP_OLD);
    const targets = [r].concat(ask ? db.rows.filter((x) => x !== r && (ask.ids || []).includes(x[F.orderId]) && isMine(x) && shipAsked(x, ask, db) && !storeLocked(x) && !codeNeed(db, x)) : req.applyAll === true ? db.rows.filter((x) => x !== r && isMine(x) && (!x[F.storeCode] || (wrong && x[F.storeCode] + ' ' + x[F.storeName] === wrong)) && !storeLocked(x) && !codeNeed(db, x)) : []);
    let n = 0;
    targets.forEach((x) => {
      if (ask) setAns(db, x, ask, '可以', '', who);
      if (String(x[F.storeCode]) === code && String(x[F.storeName]) === name) return;
      x[F.storeCheck] = storeMark(chk, name);
      db.log.push([now(), who, '消費者填門市', x[F.orderId], '取貨門市', [x[F.storeCode], x[F.storeName]].filter(String).join(' '), code + ' ' + name]);
      x[F.storeCode] = code; x[F.storeName] = name; x[F.storeAt] = now();
      x[F.version]++; x[F.updatedAt] = now(); x[F.updatedBy] = who; n++;
    });
    save(db);
    return { ok: true, count: ask ? targets.length : n, orders: targets.map((x) => publicOrder(x, db)) };
  }
  function exportProblem(r) {
    if (r[F.payStatus] !== '下單成功') return '還沒對帳成功';
    if (isMeet(r)) return MEET_TEXT;
    if (r[F.shipStatus] !== '未匯入') return '已經匯出過了（' + r[F.shipStatus] + '）';
    const why = dataProblem(r);
    if (why) return why;
    if (!String(r[F.batch])) return '還沒排進出貨批次';
    const m = shipMark(r);
    if (m.ship && m.ans !== '可以') return m.ans === '不行' ? '他說這天不方便取貨，請移出這批' : '寄出日改過，他還沒確認新的時間';
    return '';
  }
  function dataProblem(r) {
    if (/【好賣\+退件/.test(r[F.noteInternal])) return '好賣+退過這筆，改好後要先按「改好了」';
    if (!/^\d{6}$/.test(String(r[F.storeCode]))) return NO_STORE;
    const state = storeState(r).state;
    if (state === 'bad') return '店號和店名對不起來，要先改好門市';
    if (!state) return '門市還沒檢查完';
    if (GB.phoneBad(r[F.phone])) return '電話' + GB.phoneBad(r[F.phone]) + '，好賣+只收 09 開頭的 10 碼手機';
    if (!phoneChecked(r)) return '手機還沒核對，請他到查詢頁再打一次手機';
    if (!String(r[F.name]).trim()) return '沒有姓名';
    return '';
  }
  // ---------- 出貨時間（和 Code.gs 一樣的規則）----------
  const shipTime = (r, db) => GB.ship.time({ product: r[F.product], batch: r[F.batch], shipAsk: r[F.shipAsk] }, db.plans);
  const shipMark = (r) => GB.ship.mark({ shipAsk: r[F.shipAsk] });
  const shipHold = (r) => { const m = shipMark(r); return !r[F.batch] || !m.ship || m.ans === '可以' || r[F.shipStatus] === '已出貨' ? '' : m.ans === '不行' ? '他說這天不方便取貨' : '寄出日改過，他還沒確認'; };
  const shipOpen = (r, t) => !!t && r[F.payStatus] === '下單成功' && !isMeet(r) && (r[F.batch] ? ['未匯入', '已匯入好賣+'].includes(r[F.shipStatus]) && (!t.ans || t.extra === '延後') && t.ship >= GB.ship.today() : r[F.shipStatus] === '未匯入');
  function publicShip(r, db) {
    const t = r[F.payStatus] === '下單成功' && !isMeet(r) && r[F.shipStatus] !== '缺貨' ? shipTime(r, db) : null;
    return t && { date: t.ship, arrive: t.arrive, pickBy: GB.ship.pickBy(t.arrive), askBy: t.askBy || '', ans: { 可以: 'yes', 不行: 'no' }[t.ans] || '', after: t.ans === '不行' ? t.extra : '', open: shipOpen(r, t), late: !!r[F.batch] && t.extra === '延後' };
  }
  function timeProblem(r, db) {
    const t = shipTime(r, db);
    if (!t) return '還沒選寄出日，要先選好日期讓消費者確認';
    if (t.ans === '不行') return '他說這次不方便取貨，等下一次寄出';
    return t.ans === '可以' ? '' : '還沒確認取貨時間（' + GB.ship.md(t.arrive) + ' 到店）';
  }
  function setShipPlan(db, req, email) {
    const p = String(req.product || '');
    const T = GB.ship.today();
    db.plans = db.plans || {};
    if (!req.clear && codeBad(p)) return err('BAD_REQUEST', p ? codeBad(p) : '請先選一團');
    if (req.clear) { delete db.plans[p]; save(db); return { ok: true, plans: db.plans, rows: [] }; }
    const ship = String(req.ship || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ship)) return err('BAD_REQUEST', '請選寄出日');
    if (ship <= T) return err('BAD_REQUEST', '寄出日最快選明天，要留時間讓消費者確認');
    if (ship > GB.ship.add(T, 120)) return err('BAD_REQUEST', '寄出日太遠了，最多選 120 天內');
    const arrive = req.arrive || GB.ship.arrive(ship);
    if (arrive <= ship || arrive > GB.ship.add(ship, 30)) return err('BAD_REQUEST', '到店日要在寄出後 1～30 天內');
    const old = db.plans[p];
    db.plans[p] = Object.assign(GB.ship.dates(ship, arrive, T), { at: now(), by: email });
    db.log.push([now(), email, '選寄出日', '', p + ' 寄出日', old ? old.ship + ' 寄・' + old.arrive + ' 到店' : '', ship + ' 寄・' + arrive + ' 到店']);
    save(db);
    return { ok: true, plans: db.plans, rows: [] };
  }
  const SHIP_OLD = '團主改了寄出時間，或已經開始包貨，請重新整理看最新的';
  const shipAsked = (r, d, db) => { const t = shipTime(r, db); return shipOpen(r, t) && t.ship === d.ship && t.arrive === d.arrive; };
  function setAns(db, r, d, ans, after, who) {
    db.log.push([now(), who, '消費者確認取貨時間', r[F.orderId], LABELS.shipAsk, shipMark(r).ans, ans + '（' + d.ship + ' 寄・' + d.arrive + ' 到店）' + (after ? '，' + after + ' 以後可以' : '')]);
    r[F.shipAsk] = [d.ship, d.arrive, ans, now(), after].join('｜');
  }
  function shipAnswer(db, req, isMine, who) {
    if (req.ok !== true && req.ok !== false) return err('BAD_REQUEST', '請選可以或不方便');
    const hits = db.rows.filter((r) => isMine(r) && shipAsked(r, req, db));
    if (!hits.length) return err('STATE', SHIP_OLD);
    const after = req.ok ? '' : String(req.after || '');
    hits.forEach((r) => setAns(db, r, req, req.ok ? '可以' : '不行', after, who));
    save(db);
    return { ok: true, count: hits.length, orders: hits.map((r) => publicOrder(r, db)) };
  }
  // ---------- 消費者更正電話、好賣+退件 ----------
  const phoneAsk = (r) => (storeLocked(r) ? '' : GB.phoneBad(r[F.phone]));
  const phoneChecked = (r) => GB.phoneOk({ phone: r[F.phone], phoneCheck: r[F.phoneCheck] });
  const phoneKeep = (r) => (isMeet(r) ? '這筆是面交，要改手機請留言給團主' : storeLocked(r) ? '團主已經交給好賣+寄送，要改手機請留言給團主' : r[F.batch] ? '團主已經開始包貨，要改手機請留言給團主' : '');
  const PHONE_TAKEN = '這支手機有用別的 Email 下過單，為了保護資料不能直接改，請在「訂單問題聯絡」留言給團主';
  const phoneTaken = (db, phone, isMine) => db.rows.some((x) => GB.normPhone(x[F.phone]) === phone && !isMine(x));
  // 本人再打一次手機，和訂單比對（規則同 Code.gs 的 apiCheckPhone_）。email 空白＝用電話＋末五碼查的人
  function checkPhone(db, req, email) {
    const phone = GB.normPhone(req.phone);
    if (GB.phoneBad(phone)) return err('BAD_REQUEST', '手機要 09 開頭、剛好 10 個數字');
    const isMine = (r) => (email ? normEmail(r[F.email]) === normEmail(email) : GB.normPhone(r[F.phone]) === phone);
    if (email) {
      const r = db.rows.find((x) => x[F.orderId] === req.orderId);
      if (!r || !isMine(r)) return err('FORBIDDEN', '這筆不是你的訂單');
      if (storeLocked(r)) return err('STATE', '這筆已經不用核對手機了，請重新整理');
      const was = GB.normPhone(r[F.phone]);
      if (was !== phone) {
        const diff = was.length === phone.length ? Array.from(phone).map((c, i) => (c === was[i] ? -1 : i)).filter((i) => i >= 0) : [];
        return { ok: true, same: false, diff, why: phoneKeep(r) || (phoneTaken(db, phone, isMine) ? PHONE_TAKEN : '') };
      }
    }
    const who = email ? '消費者（' + email + '）' : '消費者（電話 ' + maskPhone(phone) + '）';
    const hits = db.rows.filter((x) => isMine(x) && GB.normPhone(x[F.phone]) === phone && !storeLocked(x) && !phoneChecked(x));
    hits.forEach((x) => {
      db.log.push([now(), who, '消費者核對手機', x[F.orderId], LABELS.phone, '', email ? '本人再打一次，和訂單一樣' : '用這支手機查詢，和訂單一樣']);
      x[F.phoneCheck] = phone + '｜' + now();
    });
    save(db);
    return { ok: true, same: true, count: hits.length, orders: hits.map((x) => publicOrder(x, db)) };
  }
  function setPhone(db, req, email) {
    const isMine = (r) => normEmail(r[F.email]) === normEmail(email);
    const r = db.rows.find((x) => x[F.orderId] === req.orderId);
    const phone = GB.normPhone(req.phone);
    if (GB.phoneBad(phone)) return err('BAD_REQUEST', '手機要 09 開頭、剛好 10 個數字');
    if (!r || !isMine(r)) return err('FORBIDDEN', '這筆不是你的訂單');
    const canFix = (x) => !!phoneAsk(x) || (req.confirmed === true && !phoneKeep(x));
    if (!canFix(r)) return err('STATE', (req.confirmed === true && phoneKeep(r)) || '這筆的電話現在不能在這裡改，要換電話請在「訂單問題聯絡」留言給團主');
    if (phoneTaken(db, phone, isMine)) return err('STATE', PHONE_TAKEN);
    const wrong = GB.normPhone(r[F.phone]);
    const who = '消費者（' + email + '）';
    const targets = db.rows.filter((x) => x === r || (isMine(x) && GB.normPhone(x[F.phone]) === wrong && canFix(x)));
    targets.forEach((x) => {
      const base = JSON.parse(x[F.edited] || '{}');
      if (!('phone' in base)) base.phone = String(x[F.phone]);
      x[F.edited] = JSON.stringify(base);
      db.log.push([now(), who, '消費者更正電話', x[F.orderId], LABELS.phone, String(x[F.phone]), phone]);
      x[F.phone] = phone;
      x[F.phoneCheck] = phone + '｜' + now();
      bump(x, who);
    });
    save(db);
    return { ok: true, count: targets.length, orders: targets.map((x) => publicOrder(x, db)) };
  }
  function rejectHaomai(db, req, email) {
    const r = db.rows.find((x) => x[F.orderId] === req.orderId);
    if (!r) return err('NOT_FOUND', '找不到這筆訂單，請重新整理');
    if (!r[F.batch] || String(r[F.batch]) !== String(req.batch || '')) return err('STATE', '這筆已經不在這一批裡了，請重新整理');
    if (r[F.shipStatus] !== '已匯入好賣+') return err('STATE', '這筆的出貨狀態是「' + r[F.shipStatus] + '」，不用拿掉');
    if (r[F.haomaiNo] || r[F.shipNo]) return err('STATE', '好賣+已經收了這筆（有好賣+訂單編號），要取消請到好賣+');
    const why = String(req.reason || '').replace(/[【】\s]+/g, ' ').trim().slice(0, 80) || '沒寫原因';
    const was = r[F.batch] + '-' + pad2(r[F.seq]);
    const packed = !!r[F.packedAt];
    const group = parcelOf(db, r);
    r[F.noteInternal] = '【好賣+退件：' + why + '】' + String(r[F.noteInternal] || '').replace(/【好賣\+退件[^】]*】\s*/g, '');
    group.forEach((x) => {
      db.log.push([now(), email, '好賣+退件', x[F.orderId], LABELS.batch, was, '', why]);
      x[F.shipStatus] = '未匯入';
      ['exportedAt', 'batch', 'seq', 'packedAt', 'labeledAt'].forEach((k) => { x[F[k]] = ''; });
      bump(x, email);
    });
    save(db);
    return { ok: true, row: r, rows: group, was, packed };
  }
  // ---------- 合成一包（和 Code.gs 一樣的規則）----------
  const joinIds = (r) => (r[F.join] ? String(r[F.join]).split('+') : [r[F.orderId]]);
  const parcelOf = (db, r) => (r[F.join] ? joinIds(r).map((id) => db.rows.find((x) => x[F.orderId] === id)).filter((x) => x && x[F.join] === r[F.join] && String(x[F.batch]) === String(r[F.batch])) : [r]);
  const countParcels = (rs) => new Set(rs.map((r) => r[F.batch] + '-' + r[F.seq])).size;
  function samePack(rs, early) {
    const a = rs[0];
    for (const r of rs) {
      const id = r[F.orderId];
      if (r[F.product] !== a[F.product]) return '不是同一團的訂單';
      if (isCod(r) !== isCod(a)) return id + ' 的收款方式不一樣（一筆匯款、一筆取貨付款）';
      if (r[F.payStatus] !== '下單成功') return id + ' 還沒對帳成功，或取消了';
      if (isMeet(r)) return id + ' 是面交';
      if (r[F.shipStatus] === '缺貨') return id + ' 缺貨';
      if (r[F.shipStatus] !== a[F.shipStatus]) return id + ' 的出貨狀態不一樣';
      if (!GB.normPhone(r[F.phone]) || GB.normPhone(r[F.phone]) !== GB.normPhone(a[F.phone])) return id + ' 的手機不一樣';
      if (!early && !r[F.storeCode]) return id + ' 還沒填門市';
      if (rs.some((x) => x[F.storeCode] && r[F.storeCode] && String(x[F.storeCode]) !== String(r[F.storeCode]))) return id + ' 的門市不一樣';
    }
    return isCod(a) && rs.length > 1 && GB.pile.due(rs.map(objOf)) + HM.hmShip > GB.pile.RULE.sumMax ? '加起來' + codBad(rs) : '';
  }
  function parcelProblem(db, r, fn) {
    const rs = parcelOf(db, r);
    if (r[F.join]) {
      const bad = rs.length !== joinIds(r).length ? '另一筆不在一起了' : samePack(rs);
      if (bad) return '合成一包，但 ' + bad + '，改好或先拆開';
    }
    for (const x of rs) { let why = fn(x); if ((!why || why === NO_STORE) && codeNeed(db, x)) why = '還沒輸入社群通關碼'; if (why) return x === r ? why : '合成一包的 ' + x[F.orderId] + ' ' + why; }
    return codBad(rs);
  }
  function joinOrders(db, req, email) {
    const on = req.on === true;
    const noCut = Array.isArray(req.noCut) ? req.noCut.map(String) : null;
    const seen = req.seen && typeof req.seen === 'object' ? req.seen : null;
    const groups = (Array.isArray(req.groups) ? req.groups : []).map((g) => Array.from(new Set((Array.isArray(g) ? g : []).map(String))));
    if (!groups.length || groups.some((g) => g.length < (on ? 2 : 1))) return err('BAD_REQUEST', '請選要合成一包的訂單');
    if (groups.some((g) => g.length > 5)) return err('BAD_REQUEST', '一包最多合 5 筆');
    const out = [];
    for (const ids of groups) { // 先全部檢查過再改
      const rs = ids.map((id) => db.rows.find((x) => x[F.orderId] === id));
      if (rs.some((r) => !r)) return err('NOT_FOUND', '找不到訂單，請重新整理');
      const keys = new Set(rs.map((r) => r[F.join]).filter(Boolean));
      const old = db.rows.filter((r) => keys.has(r[F.join]) && (on || !r[F.batch])); // 拆開時不管已經在批次裡的
      for (const r of rs.concat(old)) {
        if (r[F.batch]) return err('STATE', r[F.orderId] + ' 已經在第 ' + r[F.batch] + ' 批，要先移出這一批');
        if (r[F.shipStatus] !== '未匯入' && (on || r[F.shipStatus] !== '缺貨')) return err('STATE', r[F.orderId] + ' 的出貨狀態是「' + r[F.shipStatus] + '」');
      }
      if (on && old.some((r) => !ids.includes(r[F.orderId]))) return err('STATE', '其中一筆已經和別筆合成一包，要先拆開');
      const bad = on ? samePack(rs, true) : '';
      if (bad) return err('STATE', bad + '，不能合成一包');
      out.push([on ? rs : old, on ? ids.slice().sort().join('+') : '']);
    }
    for (const [rs] of out) { const why = rs.map((r) => wishOld(r, seen)).find(Boolean); if (why) return why; }
    const rows = new Set();
    out.forEach(([rs, v]) => putWish(db, rs, rs.map((r) => ({
      join: v,
      noCut: isCod(r) ? '' : on ? (noCut ? (noCut.includes(r[F.orderId]) ? '是' : '') : String(r[F.noCut] || '')) : isMeet(r) ? String(r[F.noCut] || '') : '',
      wishSeen: wishMark(r, on ? '同一包' : isMeet(r) ? '面交' : '照常寄', seen),
    })), on ? '合成一包' : '拆開，分開寄', email, rows));
    save(db);
    return { ok: true, rows: Array.from(rows) };
  }
  // ---------- 特別要求：併單、面交、沒先扣 21（和 Code.gs 一樣的規則；判斷用 GB.wish）----------
  const MEET_TEXT = '這筆是面交，不用寄';
  const WISH_TEXT = '還沒選怎麼寄，請先到「📌 要先看的」選';
  const isMeet = (r) => r[F.deliver] === '面交';
  const objOf = (r) => Object.fromEntries(FIELDS.map((k, i) => [k, r[i] == null ? '' : r[i]]));
  const wishGone = (r) => ['已取消', '已退款'].includes(r[F.payStatus]);
  const wishIndex = (db) => GB.wish.index(db.rows.map(objOf), allMsgs(db), HM.hmItem);
  const wishOpen = (r, ix) => GB.wish.open(objOf(r), ix);
  const packRows = (db, r) => (r[F.join] ? parcelOf(db, r).filter((x) => x === r || !wishGone(x)) : [r]);
  const payRows = (db, r) => { // 一起付錢的：取貨付款的面交，同一個人的都算
    if (!isCod(r) || !isMeet(r) || wishGone(r)) return packRows(db, r);
    const ids = GB.pile.meetWith(objOf(r), db.rows.map(objOf)).map((x) => x.orderId);
    return db.rows.filter((x) => ids.includes(x[F.orderId]));
  };
  const seenOf = (r, seen) => (seen && Object.prototype.hasOwnProperty.call(seen, r[F.orderId]) ? seen[r[F.orderId]] : null);
  const wishOld = (r, seen) => { const x = seenOf(r, seen); return x && String(x.note || '').trim() !== String(r[F.buyerNote]).trim() ? err('CONFLICT', r[F.orderId] + ' 的備註剛剛改過，請重新整理再看一次') : null; };
  const wishMark = (r, what, seen) => { const x = seenOf(r, seen); return x ? [what, now(), Math.max(0, Math.floor(Number(x.msgs)) || 0), GB.wish.mark(objOf(r), String(x.note || '').trim(), String(x.own || '').trim())].join('｜') : ''; };
  function putWish(db, rs, nexts, what, email, out) {
    const cut = (v) => { const p = String(v || '').split('｜'); return [p[0]].concat(p.slice(2)).join('｜'); }; // 只差時間＝同一個決定按兩次
    const owed = (r) => { const o = objOf(r); return GB.pile.extra(packRows(db, r).map(objOf), o, GB.wish.over(o), HM.hmItem); };
    const total = (xs) => xs.reduce((a, b) => a + b, 0);
    const met = new Set(); const bumped = new Set();
    const before = rs.map((r) => { // 退款剛好等於「多匯還要退的」的那幾包
      if (met.has(r)) return null;
      const pack = packRows(db, r);
      pack.forEach((x) => met.add(x));
      const refund = total(pack.map((x) => Number(x[F.refund]) || 0));
      return refund && refund === total(pack.map(owed)) ? { rows: pack, refund } : null;
    }).filter(Boolean);
    rs.forEach((r, i) => {
      const next = nexts[i];
      const show = Object.keys(next).filter((k) => (k === 'wishSeen' ? cut(r[F[k]]) !== cut(next[k]) : String(r[F[k]] || '') !== next[k]));
      if (!show.length) return;
      const text = (k, v) => (k === 'wishSeen' ? String(v || '').split('｜')[0] : String(v || ''));
      show.forEach((k) => { db.log.push([now(), email, what, r[F.orderId], LABELS[k], text(k, r[F[k]]), text(k, next[k])]); r[F[k]] = next[k]; });
      bump(r, email); bumped.add(r); out.add(r);
    });
    before.forEach((p) => { // 本來要退的多匯，現在抵掉了：不能又抵又退。團主自己填的金額不動
      const left = p.rows.map(owed);
      if (total(left) >= p.refund || p.rows.some((r) => r[F.labeledAt] || r[F.shipStatus] === '已出貨')) return;
      p.rows.forEach((r, i) => {
        const nv = left[i] ? String(left[i]) : '';
        if (String(r[F.refund] || '') !== nv) { db.log.push([now(), email, what, r[F.orderId], LABELS.refund, String(r[F.refund] || ''), nv, '多匯的已經抵掉，不用再退']); r[F.refund] = nv; }
        if (r[F.packedAt]) { db.log.push([now(), email, '退款改了，要重包', r[F.orderId], LABELS.packedAt, r[F.packedAt], '']); r[F.packedAt] = ''; }
        if (!bumped.has(r)) bump(r, email);
        out.add(r);
      });
    });
  }
  const WISH_ACTS = { meet: '標成面交', send: '照常寄', done: '面交交貨了', undone: '改回還沒面交', clear: '重選怎麼寄' };
  function wishStop(r, act) {
    const s = r[F.shipStatus];
    const meet = isMeet(r);
    if (wishGone(r)) return '已經取消了';
    if (act === 'done' || act === 'undone') {
      if (!meet) return '不是面交';
      if (r[F.payStatus] !== '下單成功') return '還沒對帳成功';
      if (act === 'done' && s !== '已出貨' && codBad([r])) return codBad([r]) + '，要先改單填「應收金額」';
      return s === '未匯入' || s === '已出貨' ? '' : '的出貨狀態是「' + s + '」';
    }
    if (s === '已出貨') return meet ? '已經面交了，要先改回還沒交' : '已經寄出了';
    if (act === 'meet' && String(r[F.batch])) return '已經在第 ' + r[F.batch] + ' 批，要先移出這一批';
    return act === 'meet' && s !== '未匯入' && s !== '缺貨' ? '的出貨狀態是「' + s + '」' : '';
  }
  function setWish(db, req, email) {
    const act = String(req.act || '');
    if (!Object.prototype.hasOwnProperty.call(WISH_ACTS, act)) return err('BAD_REQUEST', '未知的操作');
    const ids = (Array.isArray(req.orderIds) ? req.orderIds : []).map(String);
    if (!ids.length || ids.length > 500) return err('BAD_REQUEST', '請選訂單');
    const noCut = Array.isArray(req.noCut) ? req.noCut.map(String) : null;
    const seen = req.seen && typeof req.seen === 'object' ? req.seen : null;
    if ((act === 'meet' || act === 'send') && !seen) return err('BAD_REQUEST', '請重新整理後再選一次');
    const set = new Set();
    for (const id of ids) {
      const r = db.rows.find((x) => x[F.orderId] === id);
      if (!r) return err('NOT_FOUND', '找不到訂單 ' + id + '，請重新整理');
      packRows(db, r).forEach((x) => set.add(x));
    }
    const rs = Array.from(set);
    for (const r of rs) {
      const why = wishStop(r, act);
      if (why) return err('STATE', r[F.orderId] + ' ' + why);
      const old = act === 'meet' || act === 'send' ? wishOld(r, seen) : null;
      if (old) return old;
    }
    const kept = (r) => String(r[F.noCut] || '');
    putWish(db, rs, rs.map((r) => {
      if (act === 'meet') return { deliver: '面交', noCut: isCod(r) ? '' : noCut ? (noCut.includes(r[F.orderId]) ? '是' : '') : kept(r), wishSeen: wishMark(r, '面交', seen) };
      if (act === 'send') return { deliver: '', noCut: r[F.join] ? kept(r) : '', wishSeen: wishMark(r, r[F.join] ? '同一包' : '照常寄', seen) };
      if (act === 'done') return { shipStatus: '已出貨' };
      if (act === 'undone') return { shipStatus: '未匯入' };
      return String(r[F.batch]) ? { wishSeen: '' } : { deliver: '', noCut: r[F.join] ? kept(r) : '', wishSeen: '' };
    }), WISH_ACTS[act], email, new Set());
    save(db);
    return { ok: true, rows: rs };
  }
  // ---------- 出貨批次（和 Code.gs 一樣的規則）----------
  const pad2 = (n) => String(n).padStart(2, '0');
  function batchProblem(r, db, into, wish) {
    if (r[F.payStatus] !== '下單成功') return '還沒對帳成功';
    if (isMeet(r)) return MEET_TEXT;
    if (String(r[F.batch])) return '已經在第 ' + r[F.batch] + ' 批';
    if (r[F.shipStatus] !== '未匯入') return '出貨狀態是「' + r[F.shipStatus] + '」';
    const why = dataProblem(r) || (wish && !into && wishOpen(r, wish) ? WISH_TEXT : '');
    if (why || !into) return why || timeProblem(r, db);
    const b = into.map(shipMark).filter((m) => m.ship).map((m) => (m.wasShip ? { ship: m.wasShip, arrive: m.wasArrive } : m))[0]; // 太晚交寄順延過的，看原本說的那天
    const m = shipMark(r);
    return !b || (m.ship === b.ship && m.arrive === b.arrive && m.ans === '可以') ? '' : '還沒確認這一批的取貨時間（' + GB.ship.md(b.ship) + ' 寄）';
  }
  function shipItem(r, pack) {
    const d = String(r[F.phone]).replace(/\D/g, '');
    return {
      orderId: r[F.orderId], product: r[F.product], productName: r[F.productName], variant: r[F.variant], qty: r[F.qty], name: String(r[F.name] || ''),
      last3: d.length >= 3 ? d.slice(-3) : '', storeCode: String(r[F.storeCode] || ''), storeName: String(r[F.storeName] || ''), hmStore: String(r[F.hmStore] || ''),
      haomaiNo: String(r[F.haomaiNo] || ''), shipNo: String(r[F.shipNo] || ''), batch: String(r[F.batch] || ''), seq: Number(r[F.seq]) || 0,
      packed: !!String(r[F.packedAt] || ''), labeled: !!String(r[F.labeledAt] || ''), shipStatus: r[F.shipStatus], shipOn: shipMark(r).ship, arrive: shipMark(r).arrive, refund: Number(r[F.refund]) || 0, over: GB.pile.noteOver(objOf(r), (pack || [r]).map(objOf)), hold: r[F.payStatus] === '下單成功' ? shipHold(r) : '', cancelled: r[F.payStatus] !== '下單成功', also: [], updatedAt: r[F.updatedAt],
    };
  }
  function shipParcel(db, r) {
    const all = parcelOf(db, r).map((x) => shipItem(x, packRows(db, x)));
    const x = all[0];
    if (all.length < 2) return x;
    return Object.assign(x, { also: all.slice(1).map((y) => ({ orderId: y.orderId, product: y.product, variant: y.variant, qty: y.qty })), refund: all.reduce((n, y) => n + y.refund, 0), over: all.some((y) => y.over),
      packed: all.every((y) => y.packed), labeled: all.every((y) => y.labeled), cancelled: all.some((y) => y.cancelled), hold: all.map((y) => y.hold).find(Boolean) || '' });
  }
  const shipItems = (db, rs) => { const seen = new Set(); return rs.map((r) => shipParcel(db, r)).filter((x) => !seen.has(x.orderId) && seen.add(x.orderId)); };
  const bump = (r, who) => { r[F.version]++; r[F.updatedAt] = now(); r[F.updatedBy] = who; };
  // 每一批的期限（和 Code.gs 的 setBatchInfo_、shipNoEnd_ 一樣）
  function setInfo(db, b, f) { const all = db.binfo = db.binfo || {}; const one = all[b] = all[b] || {}; Object.keys(f).forEach((k) => { if (f[k]) one[k] = f[k]; else delete one[k]; }); if (!Object.keys(one).length) delete all[b]; }
  const noEnd = (db, b) => GB.ship.noEnd((db.binfo || {})[b]);
  function leaveBatch(r) {
    ['batch', 'seq', 'packedAt', 'labeledAt'].forEach((k) => { r[F[k]] = ''; });
    if (r[F.shipStatus] !== '已匯入好賣+') return;
    r[F.shipStatus] = '未匯入';
    ['exportedAt', 'haomaiNo', 'hmStore', 'shipNo'].forEach((k) => { r[F[k]] = ''; });
  }
  function dissolveBatch(db, req, email) {
    const b = String(req.batch || '');
    const rs = db.rows.filter((r) => b && r[F.batch] === b);
    if (!rs.length) return err('NOT_FOUND', '找不到第 ' + b + ' 批，請重新整理');
    if (rs.some((r) => r[F.shipNo] || r[F.shipStatus] === '已出貨')) return err('STATE', '第 ' + b + ' 批已經拿到寄件編號，不能解散。寄不了的話，請按「晚幾天寄」');
    if (req.cancelled !== true && rs.some((r) => r[F.shipStatus] === '已匯入好賣+')) return err('HM_CANCEL', '第 ' + b + ' 批已經匯出，請先到好賣+取消這幾筆訂單');
    const m = rs.map(shipMark).find((x) => x.ship);
    const gone = { at: now(), n: countParcels(rs), packed: countParcels(rs.filter((r) => r[F.packedAt])) };
    rs.forEach((r) => { db.log.push([now(), email, '解散批次', r[F.orderId], LABELS.batch, b + '-' + pad2(r[F.seq]), '']); leaveBatch(r); bump(r, email); });
    const p = (db.plans || {})[b.charAt(0)];
    if (p && m && p.ship === m.ship && p.arrive === m.arrive) delete db.plans[b.charAt(0)];
    setInfo(db, b, { noAt: '', printedAt: '', gone });
    save(db);
    return { ok: true, plans: db.plans || {}, batchInfo: db.binfo, rows: rs };
  }
  function delayBatch(db, req, email) {
    const b = String(req.batch || '');
    const ship = String(req.ship || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ship)) return err('BAD_REQUEST', '請選寄出日');
    if (ship <= GB.ship.today()) return err('BAD_REQUEST', '請選明天以後的日子');
    const rs = db.rows.filter((r) => r[F.batch] === b && r[F.shipStatus] !== '已出貨');
    if (!rs.some((r) => r[F.shipNo])) return err('STATE', '還沒拿到寄件編號：要改日期請按「解散這批」，重新問大家');
    if (ship > noEnd(db, b)) return err('BAD_REQUEST', '寄件編號 14 天內要寄，最晚 ' + GB.ship.md(noEnd(db, b)));
    const arrive = req.arrive || GB.ship.arrive(ship);
    rs.forEach((r) => {
      const m = shipMark(r); const was = r[F.shipAsk];
      r[F.shipAsk] = (!m.ship || m.ans === '可以' ? [ship, arrive, '可以', now(), '延後'] : [ship, arrive, '', '', '']).join('｜');
      bump(r, email); db.log.push([now(), email, '晚幾天寄', r[F.orderId], LABELS.shipAsk, was, r[F.shipAsk]]);
    });
    save(db);
    return { ok: true, rows: rs };
  }
  function holdShip(db, req, email) {
    const r = db.rows.find((x) => x[F.orderId] === req.orderId);
    if (!r || !r[F.batch] || !r[F.shipNo] || r[F.shipStatus] === '已出貨') return err('STATE', '這筆不能先不寄，請重新整理');
    const group = parcelOf(db, r); const T = GB.ship.today();
    group.forEach((x) => {
      const m = shipMark(x); const was = x[F.shipAsk];
      x[F.shipAsk] = [m.ship || T, m.arrive || GB.ship.arrive(T), '不行', now(), ''].join('｜');
      bump(x, email); db.log.push([now(), email, '這包先不寄', x[F.orderId], LABELS.shipAsk, was, x[F.shipAsk]]);
    });
    save(db);
    return { ok: true, rows: group };
  }
  const packQty = (v) => (v === null || v === undefined || Number.isNaN(v) ? '' : String(v));
  // 這一包為什麼不能跟著整堆一起記（和 Code.gs 的 packStop_ 一樣）
  function packStop(r, x, on) {
    if (!String(r[F.batch] || '') || String(r[F.batch]) !== String(x.batch || '')) return '已經不在這一批裡了';
    if (r[F.shipStatus] === '已出貨') return '已經寄出了';
    if (!on) return r[F.join] ? '改成最後包的了' : '';
    if (r[F.payStatus] !== '下單成功') return '訂單取消了，不要寄，把包裹拿出來';
    if (r[F.join] || Number(r[F.refund]) || GB.pile.noteOver(objOf(r), [objOf(r)])) return '改成最後包的了，要單獨包';
    if (String(r[F.variant]) !== String(x.variant) || packQty(r[F.qty]) !== packQty(x.qty)) return '內容改過了，看新的數量再包';
    return '';
  }
  const shipSeen = (r) => !!String(r[F.batch] || ''); // 出貨幫手看得到的（Code.gs 的 shipSeen_ 還會去掉 14 天前寄出的）
  function staffApi(db, req, email, isAdmin) {
    if (req.action === 'shipList') {
      return { ok: true, user: email, isAdmin, items: shipItems(db, db.rows.filter(shipSeen)), batchInfo: db.binfo || {}, products: prods(db).map((p) => {
        const m = {};
        db.rows.forEach((r) => { if (r[F.product] === p.code) { const v = String(r[F.variant] || '').trim(); m[v] = (m[v] || 0) + 1; } });
        return { code: p.code, name: p.name, variants: Object.entries(m) };
      }) };
    }
    if (req.action === 'shipMark' && req.items !== undefined) { // 一堆一次記好幾個（和 Code.gs 的 apiShipPack_ 一樣）
      const on = req.on === true;
      if (req.what !== 'packed' || !Array.isArray(req.items) || !req.items.length || req.items.length > 200) return err('BAD_REQUEST', '未知的操作');
      const seen = new Set(); const found = []; const skipped = []; let already = 0;
      req.items.map((x) => x || {}).filter((x) => x.orderId && !seen.has(x.orderId) && seen.add(x.orderId)).forEach((x) => {
        const r = db.rows.find((y) => y[F.orderId] === x.orderId);
        if (!r) { skipped.push({ orderId: x.orderId, reason: '找不到這筆訂單' }); return; }
        found.push(r);
        const why = packStop(r, x, on);
        if (why) { skipped.push({ orderId: x.orderId, reason: why }); return; }
        if (!!r[F.packedAt] === on) { already++; return; }
        const nv = on ? now() : '';
        db.log.push([now(), email, '出貨幫手', x.orderId, LABELS.packedAt, String(r[F.packedAt] || ''), nv]);
        r[F.packedAt] = nv; bump(r, email);
      });
      save(db);
      return { ok: true, items: shipItems(db, found.filter(shipSeen)), skipped, already };
    }
    if (req.action === 'shipMark') {
      if (req.what !== 'packed' && req.what !== 'labeled') return err('BAD_REQUEST', '未知的操作');
      const r = db.rows.find((x) => x[F.orderId] === req.orderId);
      const on = req.on === true;
      if (!r) return err('NOT_FOUND', '找不到這筆訂單，請重新整理');
      if (!String(r[F.batch])) return err('STATE', '這筆已經不在出貨批次裡了，請重新整理');
      if (r[F.shipStatus] === '已出貨') return err('STATE', '這筆已經寄出了');
      const group = parcelOf(db, r);
      if (on && group.some((x) => x[F.payStatus] !== '下單成功')) return err('STATE', '這筆訂單已經取消，不要寄，請把包裹拿出來');
      if (req.what === 'packed' && on && (Number(req.refund) || 0) !== group.reduce((n, x) => n + (Number(x[F.refund]) || 0), 0)) return err('STATE', '團主改了這包要放的退款，看一下新的金額再包');
      if (req.what === 'labeled' && on && !String(r[F.shipNo])) return err('STATE', '這筆還沒有寄件編號，請團主先匯入好賣+訂單檔');
      if (req.what === 'labeled' && on && !((db.binfo || {})[r[F.batch]] || {}).printedAt) return err('STATE', '標籤還沒印，等團主按「標籤印好了」再貼');
      const f = req.what === 'packed' ? 'packedAt' : 'labeledAt';
      group.filter((x) => !!String(x[F[f]]) !== on).forEach((x) => {
        const nv = on ? now() : '';
        db.log.push([now(), email, '出貨幫手', x[F.orderId], LABELS[f], String(x[F[f]]), nv]);
        x[F[f]] = nv; bump(x, email);
      });
      save(db);
      return { ok: true, item: shipParcel(db, r) };
    }
    if (req.action === 'shipBatch') {
      const b = String(req.batch || '').trim().toUpperCase();
      if (!/^[A-Z]\d{1,3}$/.test(b)) return err('BAD_REQUEST', '批次編號不正確');
      const only = Array.isArray(req.orderIds) ? req.orderIds.map(String) : null;
      if (req.undo === true && !only) return err('BAD_REQUEST', '請選要改回的訂單');
      const day = String(req.sentOn || '') || GB.ship.sentDay();
      if (req.undo !== true && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day > GB.ship.sentDay() || day < GB.ship.add(GB.ship.today(), -14))) return err('BAD_REQUEST', '交寄的日期不正確，請重新整理再按一次');
      const rows = []; const skipped = []; const why = {};
      const stop = (r) => (r[F.shipStatus] === '已出貨' ? '' : r[F.payStatus] !== '下單成功' ? '訂單已取消' : r[F.shipStatus] !== '已匯入好賣+' || !String(r[F.shipNo]) ? '還沒有寄件編號' : shipHold(r));
      db.rows.forEach((r) => { if (String(r[F.batch]) === b && r[F.shipStatus] !== '已出貨') why[r[F.orderId]] = parcelOf(db, r).map(stop).find(Boolean) || ''; });
      db.rows.forEach((r) => {
        if (String(r[F.batch]) !== b) return;
        const m = shipMark(r);
        const id = r[F.orderId];
        if (only && !joinIds(r).concat(id).some((x) => only.includes(x))) return;
        const s0 = r[F.shipStatus];
        if (req.undo === true) {
          if (s0 !== '已出貨') return;
          r[F.shipStatus] = '已匯入好賣+';
          db.log.push([now(), email, '這批改回未寄出', id, LABELS.shipStatus, s0, '已匯入好賣+']);
          if (m.wasShip) r[F.shipAsk] = [m.wasShip, m.wasArrive, m.ans, m.at, m.extra].join('｜');
        } else {
          if (s0 === '已出貨') return;
          if (why[id]) { if (joinIds(r)[0] === id) skipped.push({ orderId: id, reason: why[id] }); return; }
          r[F.shipStatus] = '已出貨';
          db.log.push([now(), email, '這批已寄出', id, LABELS.shipStatus, s0, '已出貨']);
          if (m.ship && m.ship !== day) {
            const arrive = GB.ship.arriveIf(m, day);
            db.log.push([now(), email, '照交寄時間重算到店日', id, LABELS.shipAsk, m.arrive + ' 到店', arrive + ' 到店（算 ' + day + ' 交寄）']);
            r[F.shipAsk] = [day, arrive, m.ans, m.at, m.extra, m.ship, m.arrive].join('｜');
          }
        }
        bump(r, email); rows.push(r);
      });
      save(db);
      const items = shipItems(db, rows);
      return Object.assign({ ok: true, count: items.length, items, skipped }, isAdmin ? { rows } : {});
    }
    return null;
  }

  // ---------- 備份（和 Code.gs 一樣的規則，簡化版；「假裝出事」只有試用版有）----------
  const BK_SKIP = { storeCheck: 1, importedAt: 1, updatedAt: 1, updatedBy: 1, version: 1, phoneCheck: 1, shipAsk: 1, joinOk: 1 };
  const BK_HIDE = { edited: 1, amountCheck: 1, sourceRow: 1 };
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const ago = (hours) => new Date(Date.now() + (8 - hours) * 3600000).toISOString().slice(0, 19).replace('T', ' ');
  function bkOf(db) {
    if (!db.bk) { // 一開始就有昨天和今天凌晨的兩份
      db.bk = { slots: {}, alert: null, keep: '', dl: '', err: null, late: false, broken: '', master: false, imgLost: 0 };
      bkMake(db, 'd01', '每日自動', '自動備份', 26);
      bkMake(db, 'd02', '每日自動', '自動備份', 2);
      save(db);
    }
    return db.bk;
  }
  function bkMake(db, slot, kind, by, hours, w) {
    db.bk.slots[slot] = { slot, t: ago(hours || 0), kind, by, rows: copy(db.rows), msgs: copy(db.msgs || []), log: copy(db.log), w: w || null, r: (w && w.r) || '' };
  }
  const bkOrder = (db) => Object.values(db.bk.slots).sort((a, b) => (a.t < b.t ? 1 : a.t > b.t ? -1 : a.slot < b.slot ? 1 : -1));
  function bkNext(db, pre, max, avoid) { // 試用版只留幾份，瀏覽器才放得下
    for (let i = 1; i <= max; i++) if (!db.bk.slots[pre + '0' + i]) return pre + '0' + i;
    return bkOrder(db).filter((x) => x.slot[0] === pre && x.slot !== db.bk.keep && x.slot !== avoid).pop().slot;
  }
  function bkHealth(db) {
    const b = bkOf(db);
    const all = bkOrder(db);
    return { last: all[0] ? { slot: all[0].slot, t: all[0].t, o: all[0].rows.length } : null, count: all.length, auto: all[0] ? all.find((x) => x.kind === '每日自動').t : '', late: b.late, err: b.err, alert: b.alert, keep: b.keep, dl: b.dl, dlLate: !b.dl };
  }
  const bkList = (db) => ({ ok: true, health: bkHealth(db), mail: { to: STAFF.filter((x) => x.role === '系統管理者').map((x) => x.email), err: 0 }, slots: bkOrder(db).map((x) => ({ slot: x.slot, t: x.t, kind: x.kind, by: x.by, o: x.rows.length, m: x.msgs.length, w: x.w, r: x.r, keep: db.bk.keep === x.slot })) });
  function bkDiff(old, cur) {
    const m = new Map(cur.map((r) => [r[F.orderId], r]));
    const out = { missing: [], reset: [], tampered: [], taken: [], changed: [] };
    old.forEach((b) => {
      const c = m.get(b[F.orderId]);
      if (!c) { out.missing.push({ b, c: null, d: [] }); return; }
      const d = FIELDS.filter((k) => !BK_SKIP[k] && String(b[F[k]]) !== String(c[F[k]]));
      if (!d.length) return;
      const again = String(c[F.importedAt]) > String(b[F.importedAt]);
      out[again && (b[F.origin] || normEmail(b[F.rawEmail]) !== normEmail(c[F.rawEmail])) ? 'taken' : again || c[F.version] < b[F.version] ? 'reset' : c[F.version] === b[F.version] ? 'tampered' : 'changed'].push({ b, c, d });
    });
    return out;
  }
  const alive = (db, rows) => rows.filter((r) => !clearedOrder(db, r));
  function lostLines(old, cur) {
    const have = new Map();
    cur.forEach((r) => { const k = JSON.stringify(r); have.set(k, (have.get(k) || 0) + 1); });
    return old.filter((r) => { const k = JSON.stringify(r); if (have.get(k)) { have.set(k, have.get(k) - 1); return false; } return true; });
  }
  const LABEL_ALL = Object.assign({ product: '產品代碼', productName: '產品名稱', formTime: '表單時間', rawEmail: '表單Email', store: '全家門市', storeAt: '門市填寫時間', haomaiAt: '好賣+回報時間', exportedAt: '匯出好賣+時間', payRaw: '匯款填寫原文', origin: '訂單來源', sourceMissing: '來源已消失' }, LABELS);
  function bkApi(db, req, email) {
    const b = bkOf(db);
    const x = b.slots[req.slot];
    if (/Compare|Restore|Read$/.test(req.action) && !x) return err('NOT_FOUND', '找不到這份備份，請重新整理');
    if (req.action === 'backupList') return bkList(db);
    if (req.action === 'backupNow') {
      bkMake(db, bkNext(db, 'h', 2), '手動', email);
      b.err = null; b.late = false;
      save(db);
      return Object.assign(bkList(db), { made: { o: db.rows.length } });
    }
    if (req.action === 'backupAck') { b.alert = null; b.keep = ''; save(db); return bkList(db); }
    if (req.action === 'backupSaved') { b.dl = now(); save(db); return bkList(db); }
    if (req.action === 'backupRead') {
      const sheets = { 訂單: [FIELDS.map((k) => LABEL_ALL[k] || k)].concat(x.rows), 修改紀錄: [['時間', '操作者', '動作', '訂單編號', '欄位', '舊值', '新值', '原因']].concat(x.log), 訂單問題: [['時間', '訂單編號', '角色', '誰', '內容', '圖片']].concat(x.msgs) };
      const name = req.sheet || '訂單';
      if (!req.sheet) { db.log.push([now(), email, '備份：下載到電腦', '', '', '', x.t + ' 的備份（' + x.rows.length + ' 筆訂單）']); save(db); }
      return { ok: true, t: x.t, sheets: Object.keys(sheets), sheet: name, rows: sheets[name], next: 0 };
    }
    if (req.action === 'backupCompare') {
      const out = { ok: true, slot: x.slot, t: x.t, broken: b.broken, badBackup: false, missing: [], reset: [], tampered: [], taken: [], changed: [] };
      if (!b.broken) {
        const d = bkDiff(alive(db, x.rows), db.rows);
        Object.keys(d).forEach((k) => { out[k] = d[k].map((y) => ({ id: y.b[F.orderId], p: y.b[F.product], name: y.b[F.name], was: y.b[F.payStatus] + '・' + y.b[F.shipStatus], v: y.c ? y.c[F.version] : '', at: y.c ? y.c[F.updatedAt] : '', by: y.c ? y.c[F.updatedBy] : '',
          d: y.d.filter((f) => !BK_HIDE[f]).map((f) => [LABEL_ALL[f] || f, String(y.c[F[f]]), String(y.b[F[f]])]) })); });
      }
      return Object.assign(out, { msgs: lostLines(x.msgs.filter((m) => !clearedLine(db, m[1], m[0])), db.msgs || []).length, logs: b.broken ? 0 : lostLines(x.log, db.log).length, imgs: b.imgLost });
    }
    // backupRestore
    const why = '從 ' + x.t.slice(0, 16) + ' 的備份還原';
    const log = (...a) => db.log.push([now(), email, '備份還原', ...a, why]);
    if (req.what === 'sheet') { b.broken = ''; log('', '整張「訂單」工作表', '', db.rows.length + ' 筆'); save(db); return { ok: true, count: db.rows.length, saved: db.rows.length, kept: '訂單（壞掉的）', after: [] }; }
    if (req.what === 'images') { const n = b.imgLost; b.imgLost = 0; log('', '圖片', '', '補回 ' + n + ' 張'); save(db); return { ok: true, count: n, left: 0 }; }
    if (req.what === 'msgs' || req.what === 'log') {
      const k = req.what === 'msgs' ? 'msgs' : 'log';
      const add = lostLines(k === 'msgs' ? x.msgs.filter((m) => !clearedLine(db, m[1], m[0])) : x.log, db[k]);
      db[k] = db[k].concat(copy(add)).map((r, i) => [r, i]).sort((p, q) => (p[0][0] < q[0][0] ? -1 : p[0][0] > q[0][0] ? 1 : p[1] - q[1])).map((p) => p[0]);
      log('', k === 'msgs' ? '留言' : '修改紀錄', '', '補回 ' + add.length + (k === 'msgs' ? ' 則' : ' 筆'));
      save(db);
      return { ok: true, count: add.length };
    }
    const want = new Map((req.items || []).map((i) => [i.id, String(i.v)]));
    if (!want.size) return err('BAD_REQUEST', '請先選要還原的訂單');
    bkMake(db, bkNext(db, 'h', 2, x.slot), '還原前', email);
    const d = bkDiff(alive(db, x.rows), db.rows);
    const skipped = [], moved = [];
    x.rows.forEach((r) => { if (clearedOrder(db, r) && want.delete(r[F.orderId])) skipped.push({ id: r[F.orderId], why: '這是清除過的測試單，不會補回來' }); });
    let count = 0;
    Object.keys(d).forEach((k) => d[k].forEach((y) => {
      const id = y.b[F.orderId];
      if (!want.has(id)) return;
      if (k === 'taken') { skipped.push({ id, why: '這個編號已經是別人的訂單' }); return; }
      if (String(y.c ? y.c[F.version] : '') !== want.get(id)) { skipped.push({ id, why: '剛剛又有人改過' }); return; }
      if (k === 'changed' && y.c[F.shipNo] && !y.b[F.shipNo]) { skipped.push({ id, why: '已經有寄件編號，不能退回' }); return; }
      const row = copy(y.b);
      if (y.c) { row[F.joinOk] = y.c[F.joinOk] || row[F.joinOk] || ''; row[F.phoneCheck] = y.c[F.phoneCheck] || row[F.phoneCheck]; if (y.c[F.shipAsk] && y.c[F.batch] === row[F.batch]) row[F.shipAsk] = y.c[F.shipAsk]; }
      if (row[F.batch] && ((db.binfo || {})[row[F.batch]] || {}).gone) { moved.push({ id, seat: row[F.batch] + '-' + row[F.seq] }); leaveBatch(row); }
      if (y.c) y.d.filter((f) => !BK_HIDE[f]).forEach((f) => log(id, LABEL_ALL[f] || f, String(y.c[F[f]]), String(row[F[f]])));
      else log(id, '', '（不見了）', '整筆補回');
      row[F.version] = Math.max(row[F.version], y.c ? y.c[F.version] : 0) + 1;
      row[F.updatedAt] = now(); row[F.updatedBy] = email;
      if (y.c) db.rows[db.rows.indexOf(y.c)] = row; else db.rows.push(row);
      count++;
    }));
    save(db);
    return { ok: true, count, skipped, moved };
  }
  // ---------- 清除測試團（和 Code.gs 一樣的規則）----------
  function testGroups(db) {
    const by = new Map();
    const of = (code) => { if (!by.has(code)) by.set(code, { code, name: '', ids: [], real: 0, hm: 0, lines: [], from: '9' }); return by.get(code); };
    db.rows.forEach((r) => {
      const g = of(String(r[F.product]));
      if (!isTest(r[F.productName])) { g.real++; return; }
      g.ids.push(r[F.orderId]);
      g.name = String(r[F.productName]).trim();
      if (String(r[F.importedAt]) < g.from) g.from = String(r[F.importedAt]);
      if (r[F.shipStatus] === '已匯入好賣+' && r[F.payStatus] !== '已取消' && r[F.payStatus] !== '已退款') g.hm++;
    });
    prods(db).forEach((p) => of(p.code).lines.push({ name: p.name, on: !p.off }));
    return [...by.values()].filter((g) => g.ids.length || g.lines.some((x) => isTest(x.name))).map((g) => {
      const named = g.lines.find((x) => !isTest(x.name));
      if (!g.name) g.name = g.lines[0].name;
      g.why = !g.code ? '訂單沒有產品代碼，不能清除'
        : g.real ? '代碼 ' + g.code + ' 裡有 ' + g.real + ' 筆的產品名稱開頭不是「【測試】」，可能是真的訂單，不能清除'
          : named ? '「產品來源」的代碼 ' + g.code + ' 現在是「' + (named.name || '沒有名稱') + '」，開頭不是「【測試】」，不能清除'
            : g.lines.some((x) => x.on) ? '還在啟用中。先到「產品來源」把代碼 ' + g.code + ' 的「啟用」改成「否」，再回來清除' : '';
      return g;
    });
  }
  function testApi(db, req, email) {
    if (!STAFF.some((x) => x.email === email && x.role === '系統管理者')) return err('FORBIDDEN', '只有系統管理者可以清除測試團');
    if (req.action === 'testGroups') {
      return { ok: true, groups: testGroups(db).map((g) => ({ code: g.code, name: g.name, n: g.ids.length, first: g.ids[0] || '', last: g.ids[g.ids.length - 1] || '', hm: g.hm,
        msgs: (db.msgs || []).filter((m) => g.ids.includes(m[1])).length, source: g.lines.length, why: g.why })) };
    }
    const code = String(req.code || '').trim().toUpperCase();
    const g = testGroups(db).find((x) => x.code === code);
    if (!g) return err('NOT_FOUND', '找不到這個測試團，可能剛剛已經清掉了');
    if (g.why) return err('STATE', g.why);
    if (g.ids.length !== req.count) return err('STATE', '這一團的筆數變了，現在是 ' + g.ids.length + ' 筆。請看過新的內容再按');
    bkOf(db);
    bkMake(db, bkNext(db, 'h', 2), '清除測試團前', email);
    const t = now();
    db.cleared = (db.cleared || []).concat({ c: code, f: g.from, t });
    const had = (db.msgs || []).length;
    db.msgs = (db.msgs || []).filter((m) => !g.ids.includes(m[1]));
    const msgs = had - db.msgs.length;
    let pics = 0;
    Object.keys(db.imgs || {}).forEach((k) => { if (g.ids.includes(db.imgs[k][0])) { delete db.imgs[k]; pics++; } });
    if (db.plans) delete db.plans[code];
    Object.keys(db.binfo || {}).forEach((b) => { if (b.replace(/\d+$/, '') === code) delete db.binfo[b]; });
    if (db.lastSync) db.lastSync.report = db.lastSync.report.filter((r) => r.product !== code);
    db.srcGone = (db.srcGone || []).concat(code);
    db.log.push([t, email, '清除測試團', '', '產品代碼', code + ' ' + g.name, g.ids.length + ' 筆訂單、' + msgs + ' 則留言、' + pics + ' 張圖片', '清除前先備份了一份（' + t.slice(0, 16) + '）']);
    db.rows = db.rows.filter((r) => r[F.product] !== code || !isTest(r[F.productName]));
    save(db);
    return { ok: true, code, name: g.name, count: g.ids.length, msgs, lost: false };
  }

  /** 假裝出事（n＝1～10，和後台「假裝出事」的順序一樣） */
  function bkBreak(n, email) {
    const db = seedDb(); // 每次都從乾淨的狀態開始，才不會幾種狀況混在一起
    const b = bkOf(db);
    const some = (k, f) => db.rows.filter((r) => r[F.product] === k && f(r));
    const found = (w) => { b.keep = 'd02'; b.alert = { t: ago(0), w }; bkMake(db, 'd03', '每日自動', '自動備份', 0, w); };
    if (n === 1) b.master = true;
    if (n === 2) { const ids = some('A', (r) => r[F.payStatus] === '下單成功').slice(0, 2).map((r) => r[F.orderId]).concat('E-9001'); db.rows = db.rows.filter((r) => !ids.includes(r[F.orderId])); found({ o: ids.length }); }
    if (n === 3) {
      const hit = some('E', (r) => r[F.storeCode] && r[F.payStatus] === '下單成功').slice(0, 3);
      hit.forEach((r) => { Object.assign(r, { [F.payStatus]: '待對帳', [F.importedAt]: '2099-01-01 00:00:00', [F.version]: 1 }); ['storeCode', 'storeName', 'storeAt', 'storeCheck', 'noteInternal', 'noteCustomer', 'batch', 'seq'].forEach((k) => { r[F[k]] = ''; }); });
      found({ o: hit.length });
    }
    if (n === 4) { const r = some('B', (o) => o[F.payStatus] === '下單成功')[0]; r[F.name] = '貼錯的人'; r[F.phone] = '0900000000'; found({ o: 1 }); }
    if (n === 5) {
      const t = ago(0);
      some('D', (r) => r[F.payStatus] !== '已取消' && !r[F.batch]).slice(0, 12).forEach((r) => { db.log.push([t, 'admin@demo.tw', '後台修改', r[F.orderId], '對帳狀態', r[F.payStatus], '已取消']); r[F.payStatus] = '已取消'; r[F.version]++; r[F.updatedAt] = t; r[F.updatedBy] = 'admin@demo.tw'; });
    }
    if (n === 6) b.broken = '「訂單」工作表的欄位被改動了（第 4 欄應該是「來源列號」），為避免資料錯亂已停止。';
    if (n === 7) found({ f: 'A', r: 'B' });
    if (n === 8) { const k = db.msgs.length; db.msgs = db.msgs.slice(0, 2); b.imgLost = 1; found({ m: k - 2, i: 1 }); }
    if (n === 9) { b.late = true; b.err = { t: ago(2), m: '雲端硬碟空間滿了，備份寫不進去' }; Object.values(b.slots).forEach((x, i) => { x.t = ago(74 - i * 24); }); }
    save(db);
    return { ok: true, mail: BK_MAIL[n] };
  }
  // 各種狀況會寄的信（和 Code.gs 一樣的意思）：[什麼時候寄, 主旨, ...內容]
  const lostMail = (what) => ['隔天凌晨備份完', '備份發現資料少了', '和上一份備份比：' + what + '。出事前那份已經留住。', '打開後台「備份」，按「看是哪些，補回來」。'];
  const BK_MAIL = {
    1: ['20 分鐘內', '團購管理總表打不開', '可能被刪除了。消費者現在看到的是「系統維護中」。', '先到雲端硬碟垃圾桶找；找不到就到 Apps Script 執行 rebuildMaster。'],
    2: lostMail('3 筆訂單不見或被洗掉'),
    3: lostMail('3 筆訂單不見或被洗掉'),
    4: lostMail('1 筆訂單不見或被洗掉'),
    5: ['10 分鐘內', '有人一次改了 12 筆訂單，請確認', '團主 小主 在 1 小時內改了 12 筆：改成「已取消」12 筆。', '是正常處理的話，不用理會。按錯的話，到後台「備份」整組退回。'],
    6: ['20 分鐘內', '工作表被改壞了，系統已停止寫入', '「訂單」工作表的欄位被改動了。', '打開後台，按「用備份修好」。'],
    7: ['大約 20 分鐘內', '2 團的表單有問題，已暫停更新', '讀不到，或有人刪除、排序了裡面的列。已經匯入的訂單不受影響。', '打開後台的「要處理」看原因。'],
    8: lostMail('少 6 則留言、少 1 張圖片'),
    9: ['備份失敗時馬上', '今天的自動備份沒有成功', '原因：雲端硬碟空間滿了。之前的備份都還在。', '清出空間後，到後台「備份」按「現在備份一次」。'],
  };

  // ---------- 試用表單送出：和真的同步進來的訂單長一樣（tests/form.test.js 會比對）----------
  function mockForm(db, a) {
    const email = String(a.email || '').replace(/\s+/g, '').toLowerCase();
    const mine = db.rows.filter((r) => r[F.product] === formP.code);
    if (FORM.max === 1 && mine.some((r) => r[F.rawEmail] === email)) return err('ONCE', '你已經填過這份表單了，每個 Google 帳號只能填一次。');
    if (FORM.total && mine.filter((r) => r[F.sourceRow] !== '').length >= FORM.total) return err('FULL', '額滿了');
    const [opt, price] = FORM.opts.find((o) => o[0] + ' $' + o[1] === a.款式) || [];
    if (!opt) return err('BAD_REQUEST', '沒有這個款式');
    const qty = FORM.max === 1 ? 1 : Number(a.數量);
    const n = mine.reduce((m, r) => Math.max(m, Number(r[F.sourceRow]) || 1), 1) + 1; // 第幾列；標題是第 1 列
    const r = new Array(FIELDS.length).fill('');
    const t = now();
    const text = (v) => toHalf(v).trim();
    Object.assign(r, { [F.orderId]: formP.code + '-' + pad(n - 1, 4), [F.product]: formP.code, [F.productName]: formP.name, [F.sourceRow]: n, [F.formTime]: t, [F.rawEmail]: email, [F.email]: email,
      [F.name]: text(a.姓名), [F.phone]: GB.normPhone(a.電話), [F.variant]: opt, [F.qty]: qty, [F.amount]: price * qty, [F.expected]: price * qty + FORM.adjust, [F.social]: [a['脆 ID'], a['LINE 社群暱稱']].map(text).filter(Boolean).join(' '),
      [F.buyerNote]: text(a.備註), [F.payStatus]: '下單成功', [F.shipStatus]: '未匯入', [F.amountCheck]: GB.pile.COD, [F.payWay]: GB.pile.COD, [F.importedAt]: t, [F.updatedAt]: t, [F.updatedBy]: '自動更新', [F.version]: 1 });
    db.rows.push(r);
    db.nextRow[formP.code] = n + 1; // 之後假的更新接著編，編號才不會重複
    db.log.push([t, '自動更新', '同步新增', r[F.orderId], '', '', formP.name + ' 新增 1 筆']);
    save(db);
    return { ok: true, orderId: r[F.orderId] };
  }

  async function handle(req) {
    await new Promise((r) => setTimeout(r, 200));
    if (req.action === 'mockForm' && formP) return mockForm(load(), req.answers || {});
    if (req.action === 'mockReset') { save(seedDb()); return { ok: true }; }
    if (req.action === 'mockBreak') return bkBreak(Number(req.n));
    if (req.action === 'mockRebuild') { const x = load(); bkOf(x).master = false; save(x); return { ok: true }; }
    if (bkOf(load()).master) return err('MASTER', '系統維護中，請稍後再試');
    const settings0 = Object.assign({ title: '一滴成島', notice: '', contact: 'help@example.com' }, HM);
    if (req.action === 'contact') return { ok: true, contact: settings0.contact };
    if (req.action === 'board' && GB.board) return { ok: true, groups: boards(load()) };
    if (req.action === 'lookup') {
      const p = String(req.phone || '').replace(/\D/g, '');
      const l = String(req.last5 || '').replace(/\D/g, '');
      if (!/^09\d{8}$/.test(p) || !/^\d{5}$/.test(l)) return err('BAD_REQUEST', '請輸入 10 碼手機號碼和 5 碼匯款末五碼');
      if ((fails[p] || 0) >= 5) return err('LIMIT', '這支電話試太多次了，請 1 小時後再試，或寄信給系統管理者 ' + settings0.contact);
      const db = load();
      const mine = db.rows.filter((r) => String(r[F.phone]) === p);
      if (!mine.some((r) => String(r[F.payLast5]).split('/').includes(l))) {
        fails[p] = (fails[p] || 0) + 1;
        return err('NOT_FOUND', '電話或末五碼對不上，請確認是下單時填的（這支電話還能試 ' + (5 - fails[p]) + ' 次）');
      }
      const orders = mine.map((r) => publicOrder(r, db));
      return withCommunity(db, { ok: true, phone: maskPhone(p), settings: settings0, orders, ...withBoard(db) }, orders);
    }
    if (req.action === 'ask' && !req.token) {
      const p = String(req.phone || '').replace(/\D/g, '');
      const l = String(req.last5 || '').replace(/\D/g, '');
      const db = load();
      const mine = db.rows.filter((r) => String(r[F.phone]) === p);
      if (!mine.some((r) => String(r[F.payLast5]).split('/').includes(l))) return err('NOT_FOUND', '電話或末五碼對不上');
      return ask(db, mine.find((r) => r[F.orderId] === req.orderId), req.text, '消費者（電話 ' + maskPhone(p) + '）', req.image);
    }
    if (req.action === 'getImage' && !req.token) {
      const p = String(req.phone || '').replace(/\D/g, '');
      const l = String(req.last5 || '').replace(/\D/g, '');
      const db = load();
      const mine = db.rows.filter((r) => String(r[F.phone]) === p);
      if (!mine.some((r) => String(r[F.payLast5]).split('/').includes(l))) return err('NOT_FOUND', '電話或末五碼對不上');
      return getImg(db, req.id, (id) => mine.some((r) => r[F.orderId] === id));
    }
    if (req.action === 'checkPhone' && !req.token) {
      const db = load();
      const mine = db.rows.filter((r) => GB.normPhone(r[F.phone]) === GB.normPhone(req.phone));
      if (!mine.some((r) => String(r[F.payLast5]).split('/').includes(String(req.last5 || '')))) return err('NOT_FOUND', '電話或末五碼對不上');
      return checkPhone(db, req, '');
    }
    if (req.action === 'joinCode' && !req.token) {
      const db = load();
      const p = GB.normPhone(req.phone);
      const isMine = (r) => GB.normPhone(r[F.phone]) === p;
      if (!db.rows.some((r) => isMine(r) && String(r[F.payLast5]).split('/').includes(String(req.last5 || '')))) return err('NOT_FOUND', '電話或末五碼對不上');
      return joinCode(db, req, isMine, '消費者（電話 ' + maskPhone(p) + '）');
    }
    if (req.action === 'checkStore') return checkStore(req);
    if (req.action === 'shipAnswer' && !req.token) {
      const db = load();
      const p = GB.normPhone(req.phone);
      const isMine = (r) => GB.normPhone(r[F.phone]) === p;
      if (!db.rows.some((r) => isMine(r) && String(r[F.payLast5]).split('/').includes(String(req.last5 || '')))) return err('NOT_FOUND', '電話或末五碼對不上');
      return shipAnswer(db, req, isMine, '消費者（電話 ' + maskPhone(p) + '）');
    }
    if (req.action === 'setStore' && !req.token) {
      const p = String(req.phone || '').replace(/\D/g, '');
      const l = String(req.last5 || '').replace(/\D/g, '');
      const db = load();
      const mine = db.rows.filter((r) => String(r[F.phone]) === p);
      if (!mine.some((r) => String(r[F.payLast5]).split('/').includes(l))) return err('NOT_FOUND', '電話或末五碼對不上');
      return setStore(db, mine.find((r) => r[F.orderId] === req.orderId), req, (r) => String(r[F.phone]) === p, '消費者（電話 ' + maskPhone(p) + '）');
    }
    const tok = String(req.token || '');
    if (!tok.startsWith('mock:')) return err('AUTH', '請重新登入');
    const email = tok.slice(5);
    const db = load();
    const isAdmin = ADMINS.includes(email);
    const settings = Object.assign({ title: '一滴成島', notice: '', contact: 'help@example.com' }, HM);

    if (req.action === 'setStore') {
      return setStore(db, db.rows.find((r) => r[F.orderId] === req.orderId), req, (r) => normEmail(r[F.email]) === normEmail(email), '消費者（' + email + '）');
    }
    if (req.action === 'ask') {
      return ask(db, db.rows.find((r) => r[F.orderId] === req.orderId && normEmail(r[F.email]) === normEmail(email)), req.text, '消費者（' + email + '）', req.image);
    }
    if (req.action === 'getImage') {
      return getImg(db, req.id, (id) => isAdmin || db.rows.some((r) => r[F.orderId] === id && normEmail(r[F.email]) === normEmail(email)));
    }
    if (req.action === 'joinCode') return joinCode(db, req, (r) => normEmail(r[F.email]) === normEmail(email), '消費者（' + email + '）');
    if (req.action === 'setPhone') return setPhone(db, req, email);
    if (req.action === 'checkPhone') return checkPhone(db, req, email);
    if (req.action === 'shipAnswer') return shipAnswer(db, req, (r) => normEmail(r[F.email]) === normEmail(email), '消費者（' + email + '）');
    if (req.action === 'myOrders') {
      const ne = normEmail(email);
      const mineRows = db.rows.filter((r) => normEmail(r[F.email]) === ne);
      const phones = new Set(mineRows.map((r) => String(r[F.phone])).filter(Boolean));
      const otherPhoneOrders = db.rows.filter((r) => phones.has(String(r[F.phone])) && normEmail(r[F.email]) !== ne && r[F.payStatus] !== '已取消' && r[F.payStatus] !== '已退款');
      const hasPay = new Set(db.rows.filter((r) => !isCod(r)).map((r) => String(r[F.phone]))); // 全部是取貨付款的手機沒有末五碼，只能用另一個 Gmail 登入
      const orders = mineRows.map((r) => publicOrder(r, db));
      return withCommunity(db, { ok: true, email, isAdmin, settings, orders, otherPhoneOrders: otherPhoneOrders.length, otherPhoneGmail: otherPhoneOrders.filter((r) => !hasPay.has(String(r[F.phone]))).length, ...withBoard(db) }, orders);
    }
    if (['shipList', 'shipMark', 'shipBatch'].includes(req.action)) {
      if (!isAdmin && !HELPERS.includes(email)) return err('FORBIDDEN', '此帳號沒有出貨權限');
      return staffApi(db, req, email, isAdmin);
    }
    if (!isAdmin && req.action === 'adminList' && HELPERS.includes(email)) return err('HELPER', '出貨幫手帳號：請用出貨幫手頁');
    if (!isAdmin) return err('FORBIDDEN', '這個帳號不是團主');

    if (req.action === 'makeBatch') {
      const product = String(req.product || '').trim().toUpperCase();
      if (codeBad(product)) return err('BAD_REQUEST', product ? codeBad(product) : '請先選一團');
      const ids = Array.isArray(req.orderIds) ? req.orderIds : [];
      if (!ids.length) return err('BAD_REQUEST', '請選要排進這一批的訂單');
      if (ids.length > BATCH_MAX) return err('BAD_REQUEST', '一批最多 ' + BATCH_MAX + ' 包');
      const want = String(req.batch || '').trim().toUpperCase();
      if (want && !new RegExp('^' + product + '\\d{1,3}$').test(want)) return err('BAD_REQUEST', '批次編號不正確');
      let maxN = 0;
      db.rows.forEach((r) => { const m = String(r[F.batch] || '').match(/^([A-Z])(\d{1,3})$/); if (m && m[1] === product) maxN = Math.max(maxN, Number(m[2])); });
      Object.keys(db.binfo || {}).forEach((b) => { if (b.charAt(0) === product && db.binfo[b].gone) maxN = Math.max(maxN, Number(b.slice(1))); });
      const inBatch = want ? db.rows.filter((r) => String(r[F.batch]) === want) : [];
      if (inBatch.some((r) => r[F.shipStatus] === '已出貨')) return err('STATE', '第 ' + want + ' 批已經寄出，不能再加');
      const id = want || product + (maxN + 1);
      let seq = inBatch.reduce((m, r) => Math.max(m, Number(r[F.seq]) || 0), 0);
      const used = new Set(inBatch.map((r) => Number(r[F.seq])));
      let room = BATCH_MAX - countParcels(inBatch);
      const wish = wishIndex(db);
      const rows = []; const skipped = []; const seen = {};
      ids.forEach((raw) => {
        const oid = String(raw);
        if (seen[oid]) return;
        seen[oid] = 1;
        const r = db.rows.find((x) => x[F.orderId] === oid);
        if (!r) { skipped.push({ orderId: oid, reason: '找不到這筆訂單' }); return; }
        const group = parcelOf(db, r);
        group.forEach((x) => { seen[x[F.orderId]] = 1; });
        let why = parcelProblem(db, r, (x) => (x[F.product] !== product ? '不是這一團的訂單' : batchProblem(x, db, want ? inBatch : null, wish)));
        if (!why && room <= 0) why = '這一批已經滿 ' + BATCH_MAX + ' 包';
        if (why) { skipped.push({ orderId: oid, reason: why }); return; }
        room--;
        const back = want && req.seqs && typeof req.seqs === 'object' ? Number(group.map((x) => req.seqs[x[F.orderId]]).find(Boolean)) : 0;
        let mine;
        if (back >= 1 && back <= 999 && Math.floor(back) === back && !used.has(back)) mine = back;
        else { do { seq++; } while (used.has(seq)); mine = seq; }
        used.add(mine);
        group.forEach((x) => {
          x[F.batch] = id; x[F.seq] = mine; x[F.packedAt] = ''; x[F.labeledAt] = '';
          db.log.push([now(), email, '排進出貨批次', x[F.orderId], LABELS.batch, '', id + '-' + pad2(mine)]);
          bump(x, email); rows.push(x);
        });
      });
      if (!rows.length) return err('STATE', skipped.length ? '沒有可以排進來的訂單：' + skipped[0].orderId + ' ' + skipped[0].reason : '沒有可以排進來的訂單');
      save(db);
      return { ok: true, batch: id, rows, skipped };
    }
    if (req.action === 'setShipPlan') return setShipPlan(db, req, email);
    if (req.action === 'setBoard' && GB.board) return setBoard(db, req, email);
    if (req.action === 'dissolveBatch') return dissolveBatch(db, req, email);
    if (req.action === 'delayBatch') return delayBatch(db, req, email);
    if (req.action === 'holdShip') return holdShip(db, req, email);
    if (req.action === 'joinOrders') return joinOrders(db, req, email);
    if (req.action === 'setWish') return setWish(db, req, email);
    if (req.action === 'labelPrint') {
      const b = String(req.batch || '').toUpperCase();
      const on = req.on === true;
      const rs = db.rows.filter((r) => r[F.batch] === b && r[F.shipStatus] !== '已出貨');
      if (!rs.length) return err('STATE', '第 ' + b + ' 批沒有還沒寄出的包裹，請重新整理');
      if (on && !rs.some((r) => r[F.shipNo])) return err('STATE', '還沒有寄件編號，不能印標籤');
      db.log.push([now(), email, on ? (req.again ? '重印標籤' : '標籤印好了') : '取消標籤倒數', '', '第 ' + b + ' 批', ((db.binfo || {})[b] || {}).printedAt || '', on ? now() : '']);
      if (on && req.again) rs.forEach((r) => { if (r[F.labeledAt]) { r[F.labeledAt] = ''; bump(r, email); } });
      setInfo(db, b, { printedAt: on ? now() : '' });
      save(db);
      return { ok: true, batchInfo: db.binfo, rows: rs };
    }
    if (req.action === 'rejectHaomai') return rejectHaomai(db, req, email);
    if (req.action === 'unbatch') {
      const ask0 = Array.isArray(req.orderIds) ? req.orderIds.map(String) : [];
      if (!ask0.length) return err('BAD_REQUEST', '請選要移出的訂單');
      const ids = Array.from(new Set([].concat(...ask0.map((id) => { const x = db.rows.find((y) => y[F.orderId] === id); return x ? parcelOf(db, x).map((y) => y[F.orderId]) : [id]; })))); // 合成一包的整包一起移出
      const rows = []; const skipped = [];
      ids.forEach((oid) => {
        const r = db.rows.find((x) => x[F.orderId] === oid);
        if (!r) { skipped.push({ orderId: oid, reason: '找不到這筆訂單' }); return; }
        if (!String(r[F.batch])) return;
        const b = r[F.batch];
        if (r[F.shipStatus] !== '未匯入' && r[F.shipStatus] !== '缺貨') {
          const why = r[F.shipStatus] !== '已匯入好賣+' ? '出貨狀態是「' + r[F.shipStatus] + '」' : r[F.shipNo] && ((db.binfo || {})[b] || {}).noAt && noEnd(db, b) >= GB.ship.today() ? '已經拿到寄件編號，好賣+要等 ' + GB.ship.md(noEnd(db, b)) + ' 過期後才能取消' : req.cancelled !== true ? '已經匯出到好賣+，要先在好賣+取消那筆訂單' : '';
          if (why) { skipped.push({ orderId: oid, reason: why }); return; }
        }
        db.log.push([now(), email, '移出出貨批次', oid, LABELS.batch, b + '-' + pad2(r[F.seq]), '', req.no ? '他這次不能取貨' : '']);
        const m = shipMark(r);
        if (req.no && m.ship) r[F.shipAsk] = [m.ship, m.arrive, '不行', now(), ''].join('｜');
        leaveBatch(r);
        bump(r, email); rows.push(r);
      });
      save(db);
      return { ok: true, rows, skipped };
    }

    if (req.action === 'previewAs') {
      const row = db.rows.find((r) => r[F.orderId] === req.orderId);
      if (!row) return err('NOT_FOUND', '找不到這筆訂單，請重新整理後台');
      const ne = normEmail(row[F.email]);
      const p = String(row[F.phone]).replace(/\D/g, '');
      let sameTel = /^09\d{8}$/.test(p) ? db.rows.filter((r) => String(r[F.phone]).replace(/\D/g, '') === p) : [];
      if (sameTel.every(isCod)) sameTel = []; // 全部都是取貨付款：沒有末五碼，不能用電話查
      const emailOrders = ne ? db.rows.filter((r) => normEmail(r[F.email]) === ne).map((r) => publicOrder(r, db)) : [];
      const phoneOrders = sameTel.map((r) => publicOrder(r, db));
      return withCommunity(db, {
        ok: true, preview: true, name: maskName(row[F.name]), email: String(row[F.email] || '').trim(), phone: sameTel.length ? maskPhone(p) : '', settings,
        emailOrders, phoneOrders, ...withBoard(db),
      }, emailOrders.concat(phoneOrders));
    }
    if (req.action === 'testMail') return bkList(db); // 試用版不會真的寄信
    if (/^backup/.test(req.action)) {
      const res = bkApi(db, req, email);
      const k = db.bk.slots[db.bk.keep];
      if (req.action === 'backupRestore' && res.ok && k && req.slot === k.slot && !db.bk.alert.w.f && !db.bk.alert.w.r) { // 少的都補齊了：收起提醒
        const c = bkApi(db, { action: 'backupCompare', slot: k.slot }, email);
        if (!c.broken && !(c.missing.length + c.reset.length + c.tampered.length + c.taken.length + c.msgs + c.logs + c.imgs)) { db.bk.alert = null; db.bk.keep = ''; save(db); }
      }
      return res;
    }
    if (bkOf(db).broken) return err('SCHEMA', db.bk.broken);
    if (req.action === 'testGroups' || req.action === 'clearTest') return testApi(db, req, email);
    if (req.action === 'adminList') {
      return {
        ok: true, user: email, fields: FIELDS, labels: LABELS, rows: db.rows,
        products: prods(db).map((p) => ({ code: p.code, name: p.name, enabled: !p.off, adjust: adjustOf(p), payWay: p.cod ? GB.pile.COD : '', bad: false })), staff: STAFF,
        payStatus: PAY, shipStatus: SHIP, lastSync: db.lastSync || null, settings, messages: allMsgs(db), plans: db.plans || {}, batchInfo: db.binfo || {}, backup: bkHealth(db), gate: gateInfo(db), ...(GB.board ? { board: db.board || {} } : {}),
      };
    }
    if (req.action === 'reply') {
      if (!db.rows.some((r) => r[F.orderId] === req.orderId)) return err('NOT_FOUND', '找不到這筆訂單');
      const x = String(req.text || '').trim();
      if (badImg(req.image)) return err('BAD_REQUEST', '圖片格式不正確，請重新選一張');
      if (req.status && !MSG_STATES.includes(req.status)) return err('BAD_REQUEST', '處理狀態不正確');
      if (!x && !req.image) return err('BAD_REQUEST', '請寫下想問的內容');
      db.msgs = db.msgs || [];
      db.msgs.push([now(), req.orderId, '團主', email, x, saveImg(db, req.orderId, req.image)]);
      if (req.status) db.msgs.push([now(), req.orderId, '狀態', email, req.status]);
      save(db);
      return { ok: true, orderId: req.orderId, messages: allMsgs(db).filter((m) => m.id === req.orderId) };
    }
    if (req.action === 'msgStatus') {
      if (!MSG_STATES.includes(req.status)) return err('BAD_REQUEST', '處理狀態不正確');
      if (!(db.msgs || []).some((m) => m[1] === req.orderId)) return err('NOT_FOUND', '這筆訂單沒有訊息');
      db.msgs.push([now(), req.orderId, '狀態', email, req.status]);
      save(db);
      return { ok: true, orderId: req.orderId, messages: allMsgs(db).filter((m) => m.id === req.orderId) };
    }
    if (req.action === 'editOrder' || req.action === 'addOrder') {
      try { return (req.action === 'editOrder' ? editOrder : addOrder)(db, req, email); } catch (e) { if (e && e.error) return e; throw e; }
    }
    if (req.action === 'messages') return { ok: true, messages: allMsgs(db) };
    if (req.action === 'update') {
      for (const c of req.changes || []) {
        if ('payStatus' in c.fields && !PAY.includes(c.fields.payStatus)) return err('BAD_REQUEST', '對帳狀態不正確');
        if ('shipStatus' in c.fields && !SHIP.includes(c.fields.shipStatus)) return err('BAD_REQUEST', '出貨狀態不正確');
        if ('storeCode' in c.fields && c.fields.storeCode !== '' && !/^\d{6}$/.test(toHalf(c.fields.storeCode).trim())) return err('BAD_REQUEST', '全家店號是 6 個數字');
        if ('joinOk' in c.fields && !['', '人工'].includes(c.fields.joinOk)) return err('BAD_REQUEST', '社群通關碼只能按「放行」');
        if ('shipNo' in c.fields && c.fields.shipNo !== '' && !/^[A-Za-z0-9_-]{4,40}$/.test(String(c.fields.shipNo).trim())) return err('BAD_REQUEST', '寄件編號要 4～40 個英文或數字');
        if ('email' in c.fields) {
          c.fields.email = String(c.fields.email).replace(/\s+/g, '').toLowerCase();
          if (c.fields.email.length > 120 || !/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(c.fields.email)) return err('BAD_REQUEST', 'Email 格式不正確，只能有英文、數字和 . _ - +：' + c.fields.email.slice(0, 60));
        }
      }
      if ((req.changes || []).some((c) => { const m = 'refund' in c.fields ? toHalf(c.fields.refund).replace(/[,$\s元]/g, '') : ''; return m && (!/^\d{1,5}$/.test(m) || Number(m) > 20000); })) return err('BAD_REQUEST', '退款金額要填 1～20000 的整數');
      const results = [];
      const changed = [];
      const split = {}; // 合成一包、已經分批的：狀態和編號要整包一起改
      const askOf = Object.fromEntries((req.changes || []).map((c) => [c.orderId, c]));
      (req.changes || []).forEach((c) => {
        const r = db.rows.find((x) => x[F.orderId] === c.orderId);
        if (!r || !r[F.join] || !(r[F.batch] || isMeet(r))) return;
        (isMeet(r) ? ['shipStatus'] : ['payStatus', 'shipStatus', 'shipNo', 'haomaiNo']).forEach((k) => {
          if (!(k in c.fields) || c.fields[k] === String(r[F[k]])) return;
          if (isMeet(r) && c.fields[k] !== '已出貨' && r[F.shipStatus] !== '已出貨') return; // 面交：只有交貨要整包一起
          if (parcelOf(db, r).some((x) => { const q = askOf[x[F.orderId]]; return !q || q.fields[k] !== c.fields[k] || q.version !== x[F.version]; })) split[c.orderId] = 1;
        });
      });
      (req.changes || []).forEach((c) => {
        const r = db.rows.find((x) => x[F.orderId] === c.orderId);
        if (!r) { results.push({ orderId: c.orderId, ok: false, reason: 'NOT_FOUND' }); return; }
        if (r[F.version] !== c.version) { results.push({ orderId: c.orderId, ok: false, reason: 'CONFLICT' }); return; }
        if (split[c.orderId]) { results.push({ orderId: c.orderId, ok: false, reason: 'JOINED' }); return; }
        const badPay = 'payStatus' in c.fields && c.fields.payStatus !== r[F.payStatus] && !['下單成功', '已取消', '已退款'].includes(c.fields.payStatus);
        if (isCod(r) && (badPay || (['已匯入好賣+', '已出貨'].includes(c.fields.shipStatus) && c.fields.shipStatus !== r[F.shipStatus] && codBad(packRows(db, r))))) { results.push({ orderId: c.orderId, ok: false, reason: badPay ? 'COD' : 'MONEY' }); return; }
        const payAfter = 'payStatus' in c.fields ? c.fields.payStatus : r[F.payStatus];
        if ('shipStatus' in c.fields && c.fields.shipStatus !== '未匯入' && payAfter !== '下單成功' && c.fields.shipStatus !== r[F.shipStatus]) {
          results.push({ orderId: c.orderId, ok: false, reason: 'NOT_PAID' }); return;
        }
        const meet = isMeet(r);
        if (meet && c.fields.shipStatus === '已匯入好賣+') { results.push({ orderId: c.orderId, ok: false, reason: 'MEET' }); return; }
        if (!meet && ['已匯入好賣+', '已出貨'].includes(c.fields.shipStatus) && !phoneChecked(r) && (r[F.shipStatus] === '未匯入' || (r[F.shipStatus] === '缺貨' && !r[F.exportedAt]))) {
          results.push({ orderId: c.orderId, ok: false, reason: 'PHONE_WAIT' }); return;
        }
        if (!meet && ['已匯入好賣+', '已出貨'].includes(c.fields.shipStatus) && (r[F.shipStatus] === '未匯入' || (r[F.shipStatus] === '缺貨' && !r[F.exportedAt])) && codeNeed(db, r)) {
          results.push({ orderId: c.orderId, ok: false, reason: 'CODE_WAIT' }); return;
        }
        const mk = shipMark(r);
        if (!meet && ['已匯入好賣+', '已出貨'].includes(c.fields.shipStatus) && mk.ans !== '可以' && !(r[F.batch] && !mk.ship) && (r[F.shipStatus] === '未匯入' || (r[F.shipStatus] === '缺貨' && !r[F.exportedAt]) || (c.fields.shipStatus === '已出貨' && shipHold(r)))) {
          results.push({ orderId: c.orderId, ok: false, reason: 'TIME_WAIT' }); return;
        }
        const money = 'refund' in c.fields ? toHalf(c.fields.refund).replace(/[,$\s元]/g, '') : '';
        const rf = 'refund' in c.fields && (Number(money) || 0) !== (Number(r[F.refund]) || 0);
        if (rf && (r[F.labeledAt] || r[F.shipStatus] === '已出貨')) { results.push({ orderId: c.orderId, ok: false, reason: 'SEALED' }); return; }
        const st = 'shipAsk' in c.fields ? shipTime(r, db) : null;
        if (c.fields.shipAsk && !st) { results.push({ orderId: c.orderId, ok: false, reason: 'NO_PLAN' }); return; }
        let any = false;
        Object.keys(c.fields).forEach((k) => {
          const v = k === 'refund' ? (Number(money) ? String(Number(money)) : '') : k === 'storeCheck' && c.fields[k] ? ['✓人工', r[F.storeCode], r[F.storeName]].join('｜')
            : k === 'joinOk' ? (/^本人輸入/.test(String(r[F.joinOk])) ? r[F.joinOk] : !c.fields[k] ? '' : r[F.joinOk] || '團主放行｜' + now())
            : k === 'phoneCheck' && c.fields[k] ? (phoneChecked(r) ? r[F.phoneCheck] : GB.normPhone(r[F.phone]) + '｜' + now() + '｜團主')
            : k === 'shipAsk' ? (!st ? '' : [st.ship, st.arrive].concat(c.fields[k] ? ['可以', now(), '團主'] : ['', '', '']).join('｜')) : String(c.fields[k]).trim();
          if (String(r[F[k]]) !== v) { db.log.push([now(), email, '後台修改', c.orderId, LABELS[k] || k, String(r[F[k]]), v]); r[F[k]] = v; any = true; }
        });
        if (mk.wasShip && c.fields.shipStatus && c.fields.shipStatus !== '已出貨') r[F.shipAsk] = [mk.wasShip, mk.wasArrive, mk.ans, mk.at, mk.extra].join('｜');
        if (rf && r[F.packedAt]) { db.log.push([now(), email, '退款改了，要重包', c.orderId, LABELS.packedAt, r[F.packedAt], '']); r[F.packedAt] = ''; }
        if (any) { r[F.version]++; r[F.updatedAt] = now(); r[F.updatedBy] = email; changed.push(r); }
        results.push({ orderId: c.orderId, ok: true });
      });
      save(db);
      return { ok: true, results, rows: changed };
    }
    if (req.action === 'checkStores') {
      const rows = db.rows.filter((r) => /^\d{6}$/.test(String(r[F.storeCode])) && r[F.shipStatus] !== '已出貨' && !['已取消', '已退款'].includes(r[F.payStatus]) && !storeState(r).state);
      rows.forEach((r) => { r[F.storeCheck] = storeMark(checkPair(String(r[F.storeCode]), String(r[F.storeName])), r[F.storeName]); });
      save(db);
      return { ok: true, rows, left: 0, unknown: 0 };
    }
    if (req.action === 'exportHaomai') {
      const ids = Array.isArray(req.orderIds) ? req.orderIds : [];
      if (!ids.length) return err('BAD_REQUEST', '沒有要匯出的訂單');
      if (req.oneBox !== true && ids.some((id) => { const x = db.rows.find((y) => y[F.orderId] === String(id)); return x && isCod(x) && GB.pile.codBoxCut(packRows(db, x).map(objOf)) > 0; })) return err('STATE', '裝同一包的包材現在只收一次，但這個網頁還是舊版，匯單檔會多收錢。請重新整理網頁再匯出（剛更新的話，等 10 分鐘再試）');
      const rows = []; const skipped = []; const seen = {};
      ids.forEach((raw) => {
        const id = String(raw);
        if (seen[id]) return;
        seen[id] = 1;
        const r = db.rows.find((x) => x[F.orderId] === id);
        if (!r) { skipped.push({ orderId: id, reason: '找不到這筆訂單' }); return; }
        const why = parcelProblem(db, r, exportProblem);
        const group = parcelOf(db, r);
        group.forEach((x) => { seen[x[F.orderId]] = 1; });
        if (why) { skipped.push({ orderId: id, reason: why }); return; }
        const at = now();
        group.forEach((x) => {
          db.log.push([at, email, '匯出好賣+匯單檔', x[F.orderId], LABELS.shipStatus, '未匯入', '已匯入好賣+']);
          x[F.shipStatus] = '已匯入好賣+'; x[F.exportedAt] = at; bump(x, email);
          if (String(x[F.shipNo])) x[F.labeledAt] = '';
          ['haomaiNo', 'shipNo', 'hmStore'].forEach((k) => {
            if (!String(x[F[k]])) return;
            db.log.push([at, email, '匯出好賣+匯單檔', x[F.orderId], LABELS[k] || k, String(x[F[k]]), '']);
            x[F[k]] = '';
          });
          rows.push(x);
        });
      });
      save(db);
      return { ok: true, rows, skipped, settings };
    }
    if (req.action === 'importHaomai') {
      const items = Array.isArray(req.items) ? req.items : [];
      if (!items.length) return err('BAD_REQUEST', '檔案裡沒有訂單');
      const out = { ok: true, updated: 0, same: 0, shipped: 0, unknown: [], mismatch: [], cancelled: [], extra: [], meet: [], rows: [] };
      const ok = (v, re) => (re.test(v) ? v : '');
      const alive = new Set(items.filter((x) => x.cancelled !== true && x.haomaiNo).map((x) => String(x.orderId || '').trim().toUpperCase()));
      const each = []; // 合成一包的：好賣+只有一張單，資料填到每一筆
      items.forEach((x) => {
        const r = db.rows.find((y) => y[F.orderId] === String(x.orderId || '').trim().toUpperCase());
        if (!r || !r[F.join]) { each.push(x); return; }
        if (joinIds(r)[0] !== r[F.orderId]) { if (x.cancelled === true) out.same++; else out.extra.push(r[F.orderId]); return; }
        parcelOf(db, r).forEach((y) => each.push(Object.assign({}, x, { orderId: y[F.orderId], mate: y !== r })));
      });
      each.forEach((x0) => {
        if (x0.mate && (!x0.haomaiNo || x0.cancelled === true)) return;
        const x = {
          orderId: String(x0.orderId || '').trim().toUpperCase(),
          haomaiNo: ok(toHalf(x0.haomaiNo).replace(/\s+/g, ''), /^[A-Za-z0-9_-]{4,40}$/),
          shipNo: ok(toHalf(x0.shipNo).replace(/\s+/g, ''), /^[A-Za-z0-9_-]{4,40}$/),
          storeCode: ok(toHalf(x0.storeCode).replace(/\s+/g, ''), /^\d{6}$/),
          storeName: String(x0.storeName || '').replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, 30),
        };
        const r = /^[A-Z]-\d{1,6}$/.test(x.orderId) ? db.rows.find((y) => y[F.orderId] === x.orderId) : null;
        if (r && x0.cancelled === true && (r[F.shipStatus] === '未匯入' || items.some((y) => y.orderId === x0.orderId && y.cancelled !== true))) { out.same++; return; }
        if (!r || !x.haomaiNo) { out.unknown.push(x.orderId || '（沒有編號）'); return; }
        if (x0.cancelled === true) { if (alive.has(x.orderId) || r[F.shipStatus] === '未匯入') out.same++; else out.cancelled.push(x.orderId); return; }
        if (isMeet(r)) { if (!x0.mate) out.meet.push(x.orderId); return; } // 改成面交了，好賣+卻還有單：只提醒
        const next = {};
        const hm = [x.storeCode, x.storeName].filter(String).join(' ');
        if (String(r[F.haomaiNo]) !== x.haomaiNo) next.haomaiNo = x.haomaiNo;
        if (hm && String(r[F.hmStore]) !== hm) next.hmStore = hm;
        if (x.shipNo && String(r[F.shipNo]) !== x.shipNo) next.shipNo = x.shipNo;
        const s0 = String(r[F.shipStatus]);
        if (x0.shipped === true && (s0 === '未匯入' || s0 === '已匯入好賣+')) next.shipStatus = '已出貨';
        else if (s0 === '未匯入' && r[F.payStatus] === '下單成功') next.shipStatus = '已匯入好賣+';
        if (x.storeCode && (x.storeCode !== String(r[F.storeCode]) || (x.storeName && r[F.storeName] && !/^(ok|manual)$/.test(storeState(r).state) && storeKey(x.storeName) !== storeKey(r[F.storeName]))) && !x0.mate) out.mismatch.push(x.orderId);
        const keys = Object.keys(next);
        if (!keys.length) { if (!x0.mate) out.same++; return; }
        keys.forEach((k) => { db.log.push([now(), email, '匯入好賣+訂單檔', x.orderId, LABELS[k] || k, String(r[F[k]]), next[k]]); r[F[k]] = next[k]; });
        if (next.shipStatus === '已出貨' && !x0.mate) out.shipped++;
        if (next.shipNo && r[F.batch] && !((db.binfo || {})[r[F.batch]] || {}).noAt) setInfo(db, r[F.batch], { noAt: now() });
        r[F.version]++; r[F.updatedAt] = now(); r[F.updatedBy] = email;
        out.rows.push(r); if (!x0.mate) out.updated++;
      });
      save(db);
      out.batchInfo = db.binfo || {};
      return out;
    }
    if (req.action === 'sync') {
      const report = prods(db).filter((p) => !p.off).map((p) => {
        const add = p.form || isTest(p.name) ? 0 : ri(3); // 試用表單的那一團只有自己填的
        for (let k = 0; k < add; k++) { db.rows.push(fakeRow(p, db.nextRow[p.code] - 2)); db.nextRow[p.code]++; }
        const count = db.rows.filter((r) => r[F.product] === p.code && r[F.sourceMissing] !== '是' && r[F.sourceRow] !== '').length;
        return { product: p.code, productName: p.name, ok: true, blocked: false, sourceCount: count, systemCount: count, added: add, changed: 0, missing: 0, restored: 0, verified: true, message: '', identity: [] };
      });
      db.lastSync = { time: now(), by: email, report };
      save(db);
      return { ok: true, report };
    }
    if (req.action === 'log') return readLog(db, req);
    return err('BAD_REQUEST', '未知的操作');
  }

  /** 試用按鈕「試試：打對」：這筆假訂單的手機 */
  const tryPhone = (id) => { const r = load().rows.find((x) => x[F.orderId] === id); return r ? GB.normPhone(r[F.phone]) : ''; };

  window.MockAPI = { handle, KEY };
  window.MockAPI.tryPhone = tryPhone;
})();
