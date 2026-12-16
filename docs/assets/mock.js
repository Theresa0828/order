// 預覽模式用的假後端（只在 config.js 的 API_URL 留空時使用）。資料存在這台電腦的瀏覽器裡。
(function () {
  'use strict';
  if (window.APP_CONFIG && window.APP_CONFIG.API_URL) return;

  const KEY = 'gb_mock_v11';
  const ADMINS = ['admin@demo.tw'];
  const FIELDS = ['orderId', 'product', 'productName', 'sourceRow', 'formTime', 'rawEmail', 'email', 'name', 'phone', 'variant', 'qty', 'amount',
    'payLast5', 'payAmount', 'payTime', 'expected', 'payRaw', 'social', 'notify', 'store', 'buyerNote', 'payStatus', 'shipStatus', 'noteCustomer', 'noteInternal',
    'amountCheck', 'changed', 'sourceMissing', 'importedAt', 'updatedAt', 'updatedBy', 'version', 'haomaiNo', 'haomaiAt'];
  const LABELS = {
    payStatus: '對帳狀態', shipStatus: '好賣+出貨狀態', haomaiNo: '好賣+訂單編號', noteCustomer: '給消費者備註', noteInternal: '內部備註', email: '查詢Email', changed: '內容已變動',
  };
  const PAY = ['未匯款', '待對帳', '下單成功', '金額有誤', '已取消', '已退款'];
  const SHIP = ['等開好賣+', '請到好賣+下單', '已在好賣+下單', '已出貨', '缺貨'];
  // 和真實表單一樣：選項文字帶價格，應匯 = 訂購金額 +5（包材）-21（開賣場）
  const ADJUST = -16;
  const PRODUCTS = [
    { code: 'A', name: '刺青吊飾', opts: [['一組10條', 450], ['一組20條', 900], ['一組30條', 1350]] },
    { code: 'B', name: '最短的捷徑就是繞遠路吊飾', opts: [['單個', 220], ['三個', 600]] },
    { code: 'C', name: '最短的捷徑就是繞遠路手環', opts: [['S', 350], ['M', 350], ['L', 380]] },
    { code: 'D', name: '虎爺紅色春聯', unit: 150 }, // 真實表單：填組數，1組5張 $150，沒有門市題
    { code: 'E', name: '機甲吊飾', opts: [['銀色', 250], ['黑色', 250], ['金色', 280]] },
  ];
  const F = {}; FIELDS.forEach((f, i) => { F[f] = i; });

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
    const n = p.unit ? 1 + ri(3) : 1;
    const [opt, amount] = p.unit ? ['', n * p.unit] : p.opts[ri(p.opts.length)];
    const expected = amount + ADJUST;
    const last5 = rnd() < 0.95 ? pad(ri(100000), 5) : '';
    const x = rnd();
    const payAmount = !last5 ? '' : x < 0.86 ? expected : amount + 5; // 少數人忘了扣 21
    const payRaw = last5 && x > 0.7 && x < 0.86 ? '匯款金額填「' + amount + '+5-21=' + expected + '」' : '';
    const r = new Array(FIELDS.length).fill('');
    Object.assign(r, {
      [F.orderId]: p.code + '-' + pad(i + 1, 4), [F.product]: p.code, [F.productName]: p.name, [F.sourceRow]: i + 2,
      [F.formTime]: '2026-12-' + pad(Math.min(1 + Math.floor(i / 4), 14), 2) + ' ' + pad(9 + ri(12), 2) + ':' + pad(ri(60), 2) + ':00',
      [F.rawEmail]: email, [F.email]: email, [F.name]: name, [F.phone]: '09' + pad(ri(100000000), 8),
      [F.variant]: opt, [F.qty]: n, [F.amount]: amount, [F.payLast5]: last5, [F.payAmount]: payAmount, [F.expected]: expected, [F.payRaw]: payRaw,
      [F.social]: ['mei', 'yu', 'chen', 'lin', 'hsu', 'tsai'][ri(6)] + '_' + pad(ri(1000), 3), [F.notify]: rnd() < 0.75 ? 'Threads' : 'LINE',
      [F.store]: p.unit ? '' : '全家' + ['中山', '信義', '板橋文化', '台中公益', '高雄民族'][ri(5)] + '店 ' + pad(ri(1000000), 6),
      [F.buyerNote]: rnd() < 0.12 ? '想跟朋友一起寄' : '',
      [F.payStatus]: last5 ? '待對帳' : '未匯款', [F.shipStatus]: '等開好賣+',
      [F.amountCheck]: payAmount === '' ? '未填' : payAmount === expected ? '相符' : '不符（多 ' + (payAmount - expected) + '）',
      [F.importedAt]: now(), [F.updatedAt]: now(), [F.updatedBy]: '自動更新', [F.version]: 1,
    });
    return r;
  }

  function seedDb() {
    const rows = [];
    PRODUCTS.forEach((p) => { for (let i = 0; i < 40; i++) rows.push(fakeRow(p, i)); });
    const set = (id, o) => { const r = rows.find((x) => x[F.orderId] === id); Object.keys(o).forEach((k) => { r[F[k]] = o[k]; }); return r; };
    // C 團已經開好賣+：前 15 筆已對帳，部分已下單、已出貨
    rows.filter((r) => r[F.product] === 'C').slice(0, 15).forEach((r, i) => {
      r[F.payStatus] = '下單成功';
      r[F.shipStatus] = i < 4 ? '已出貨' : i < 9 ? '已在好賣+下單' : '請到好賣+下單';
      if (i < 11) { r[F.haomaiNo] = 'HM' + (2612150 + i); r[F.haomaiAt] = now(); } // 前幾筆已回報好賣+訂單編號（示範消費者的 C-0012 還沒回報）
    });
    // A 團對帳到一半
    rows.filter((r) => r[F.product] === 'A').slice(0, 12).forEach((r) => { if (r[F.payLast5]) r[F.payStatus] = '下單成功'; });
    // 示範消費者 demo.buyer@gmail.com：四筆在不同階段
    const demo = { rawEmail: 'demo.buyer@gmail.com', email: 'demo.buyer@gmail.com', name: '林佳穎', phone: '0957641327', social: 'jiaying.lin' };
    set('A-0020', Object.assign({}, demo, { payLast5: '24680', payStatus: '待對帳', payAmount: 434, variant: '一組10條', amount: 450, expected: 434, amountCheck: '相符' }));
    set('B-0006', Object.assign({}, demo, { payLast5: '24680', payStatus: '下單成功' }));
    set('C-0012', Object.assign({}, demo, { payLast5: '24680' }));
    set('D-0009', Object.assign({}, demo, { payLast5: '13579', payStatus: '金額有誤', noteCustomer: '少匯 50 元，補匯後在記事本留言告訴我，謝謝！' }));
    // 同一個人在同一團又填了一次：手機一樣，但 Email 和末五碼不同
    set('A-0021', { rawEmail: 'jiaying.work@gmail.com', email: 'jiaying.work@gmail.com', name: '林佳穎', phone: '0957641327', payLast5: '97531', social: 'jiaying.lin' });
    // 沒有 Gmail 的消費者：用電話＋末五碼查
    set('E-0007', { rawEmail: 'mei.chen@yahoo.com.tw', email: 'mei.chen@yahoo.com.tw', name: '陳美玲', phone: '0912345678', payLast5: '11223', social: 'meimei_chen' });
    set('B-0015', { payStatus: '金額有誤', noteCustomer: '多匯 100 元，出貨時退' });
    set('E-0004', { changed: '是' });
    // 取消、退款的訂單（後台「🚫 已取消」看得到）
    set('D-0020', { payStatus: '已取消', noteCustomer: '買家私訊說不要了' });
    set('B-0031', { payStatus: '已退款', noteCustomer: '缺貨，已全額退款' });
    // 好賣+已開的團（C）：對完帳的請他到好賣+下單；其他團停在等開好賣+
    rows.forEach((r) => {
      if (r[F.payStatus] !== '下單成功') return;
      if (r[F.product] === 'C' && r[F.shipStatus] === '等開好賣+') r[F.shipStatus] = '請到好賣+下單';
      else if (r[F.product] !== 'C' && r[F.shipStatus] === '請到好賣+下單') r[F.shipStatus] = '等開好賣+';
    });
    return {
      rows,
      haomai: { C: 'https://example.com/haomai/C' },
      log: [[now(), '自動更新', '同步新增', '', '', '', '預覽資料 200 筆']],
      // 訂單問題：[時間, 訂單編號, 角色, 誰, 內容]
      msgs: [
        ['2026-12-14 21:03:00', 'B-0006', '消費者', '消費者（demo.buyer@gmail.com）', '請問飄帶可以換成藍色嗎？'],
        ['2026-12-15 09:12:00', 'B-0006', '團主', 'admin@demo.tw', '可以喔，已經幫你改成藍色了！'],
        ['2026-12-15 10:20:00', 'A-0007', '消費者', '消費者（電話 0912-***-007）', '我匯款時末五碼好像填錯了，應該是 55123'],
        ['2026-12-15 11:45:00', 'C-0003', '消費者', '消費者（電話 0912-***-003）', '收件人想改成我媽媽，可以嗎？'],
      ],
      nextRow: { A: 42, B: 42, C: 42, D: 42, E: 42 },
    };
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
      haomaiUrl: r[F.shipStatus] === '請到好賣+下單' ? (db.haomai[r[F.product]] || '') : '',
      noteCustomer: r[F.noteCustomer], haomaiNo: r[F.haomaiNo] || '', name: maskName(r[F.name]), phone: maskPhone(r[F.phone]), updatedAt: r[F.updatedAt],
      msgs: (db.msgs || []).filter((m) => m[1] === r[F.orderId] && (m[2] === '消費者' || m[2] === '團主')).map((m) => ({ t: m[0], me: m[2] === '消費者', x: m[4] })),
    };
  }
  const askTries = {};
  function ask(db, r, raw, who) {
    if (!r) return err('FORBIDDEN', '這筆不是你的訂單');
    const x = String(raw || '').trim();
    if (!x) return err('BAD_REQUEST', '請寫下想問的內容');
    if (x.length > 300) return err('BAD_REQUEST', '最多 300 個字，請精簡一下');
    const id = r[F.orderId];
    if ((askTries[id] || 0) >= 5) return err('LIMIT', '這筆訂單留言太多次了，請等團主回覆，或 1 小時後再試');
    askTries[id] = (askTries[id] || 0) + 1;
    db.msgs = db.msgs || [];
    db.msgs.push([now(), id, '消費者', who, x]);
    save(db);
    return { ok: true, orderId: id, msgs: publicOrder(r, db).msgs };
  }
  const allMsgs = (db) => (db.msgs || []).map((m) => ({ t: m[0], id: m[1], r: m[2], w: m[3], x: m[4] }));
  const fails = {};

  function reportHaomai(db, r, raw, who) {
    if (!r) return err('FORBIDDEN', '這筆不是你的訂單');
    const no = String(raw || '').replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\s+/g, '').replace(/^#/, '');
    if (!/^[A-Za-z0-9_-]{4,40}$/.test(no)) return err('BAD_REQUEST', '好賣+訂單編號要 4～40 個英文或數字，請照好賣+上的編號填');
    if (r[F.payStatus] !== '下單成功' || r[F.shipStatus] !== '請到好賣+下單') return err('STATE', '團主已經確認好賣+訂單，要修改請私訊團主');
    if (r[F.haomaiNo] !== no) {
      db.log.push([now(), who, '消費者回報', r[F.orderId], '好賣+訂單編號', r[F.haomaiNo] || '', no]);
      r[F.haomaiNo] = no; r[F.haomaiAt] = now(); r[F.version]++; r[F.updatedAt] = now(); r[F.updatedBy] = who;
      save(db);
    }
    return { ok: true, order: publicOrder(r, db) };
  }

  async function handle(req) {
    await new Promise((r) => setTimeout(r, 200));
    const settings0 = { title: '一滴成島', notice: '', contact: 'Threads @xiii__y' };
    if (req.action === 'lookup') {
      const p = String(req.phone || '').replace(/\D/g, '');
      const l = String(req.last5 || '').replace(/\D/g, '');
      if (!/^09\d{8}$/.test(p) || !/^\d{5}$/.test(l)) return err('BAD_REQUEST', '請輸入 10 碼手機號碼和 5 碼匯款末五碼');
      if ((fails[p] || 0) >= 5) return err('LIMIT', '這支電話試太多次了，請 1 小時後再試，或私訊團主');
      const db = load();
      const mine = db.rows.filter((r) => String(r[F.phone]) === p);
      if (!mine.some((r) => String(r[F.payLast5]).split('/').includes(l))) {
        fails[p] = (fails[p] || 0) + 1;
        return err('NOT_FOUND', '電話或末五碼對不上，請確認是下單時填的（這支電話還能試 ' + (5 - fails[p]) + ' 次）');
      }
      return { ok: true, phone: maskPhone(p), settings: settings0, orders: mine.map((r) => publicOrder(r, db)) };
    }
    if (req.action === 'ask' && !req.token) {
      const p = String(req.phone || '').replace(/\D/g, '');
      const l = String(req.last5 || '').replace(/\D/g, '');
      const db = load();
      const mine = db.rows.filter((r) => String(r[F.phone]) === p);
      if (!mine.some((r) => String(r[F.payLast5]).split('/').includes(l))) return err('NOT_FOUND', '電話或末五碼對不上');
      return ask(db, mine.find((r) => r[F.orderId] === req.orderId), req.text, '消費者（電話 ' + maskPhone(p) + '）');
    }
    if (req.action === 'reportHaomai' && !req.token) {
      const p = String(req.phone || '').replace(/\D/g, '');
      const l = String(req.last5 || '').replace(/\D/g, '');
      const db = load();
      const mine = db.rows.filter((r) => String(r[F.phone]) === p);
      if (!mine.some((r) => String(r[F.payLast5]).split('/').includes(l))) return err('NOT_FOUND', '電話或末五碼對不上');
      return reportHaomai(db, mine.find((r) => r[F.orderId] === req.orderId), req.haomaiNo, '消費者（電話 ' + maskPhone(p) + '）');
    }
    const tok = String(req.token || '');
    if (!tok.startsWith('mock:')) return err('AUTH', '請重新登入');
    const email = tok.slice(5);
    const db = load();
    const isAdmin = ADMINS.includes(email);
    const settings = { title: '一滴成島', notice: '', contact: 'Threads @xiii__y' };

    if (req.action === 'reportHaomai') {
      return reportHaomai(db, db.rows.find((r) => r[F.orderId] === req.orderId && normEmail(r[F.email]) === normEmail(email)), req.haomaiNo, '消費者（' + email + '）');
    }
    if (req.action === 'ask') {
      return ask(db, db.rows.find((r) => r[F.orderId] === req.orderId && normEmail(r[F.email]) === normEmail(email)), req.text, '消費者（' + email + '）');
    }
    if (req.action === 'myOrders') {
      const ne = normEmail(email);
      const mineRows = db.rows.filter((r) => normEmail(r[F.email]) === ne);
      const phones = new Set(mineRows.map((r) => String(r[F.phone])).filter(Boolean));
      const otherPhoneOrders = db.rows.filter((r) => phones.has(String(r[F.phone])) && normEmail(r[F.email]) !== ne && r[F.payStatus] !== '已取消' && r[F.payStatus] !== '已退款').length;
      return { ok: true, email, isAdmin, settings, orders: mineRows.map((r) => publicOrder(r, db)), otherPhoneOrders };
    }
    if (!isAdmin) return err('FORBIDDEN', '這個帳號不是團主');

    if (req.action === 'previewAs') {
      const row = db.rows.find((r) => r[F.orderId] === req.orderId);
      if (!row) return err('NOT_FOUND', '找不到這筆訂單，請重新整理後台');
      const ne = normEmail(row[F.email]);
      const p = String(row[F.phone]).replace(/\D/g, '');
      const okPhone = /^09\d{8}$/.test(p);
      return {
        ok: true, preview: true, name: maskName(row[F.name]), email: String(row[F.email] || '').trim(), phone: okPhone ? maskPhone(p) : '', settings,
        emailOrders: ne ? db.rows.filter((r) => normEmail(r[F.email]) === ne).map((r) => publicOrder(r, db)) : [],
        phoneOrders: okPhone ? db.rows.filter((r) => String(r[F.phone]).replace(/\D/g, '') === p).map((r) => publicOrder(r, db)) : [],
      };
    }
    if (req.action === 'adminList') {
      return {
        ok: true, user: email, fields: FIELDS, labels: LABELS, rows: db.rows,
        products: PRODUCTS.map((p) => ({ code: p.code, name: p.name, enabled: true, haomaiUrl: db.haomai[p.code] || '' })),
        payStatus: PAY, shipStatus: SHIP, lastSync: db.lastSync || null, settings, messages: allMsgs(db),
      };
    }
    if (req.action === 'reply') {
      if (!db.rows.some((r) => r[F.orderId] === req.orderId)) return err('NOT_FOUND', '找不到這筆訂單');
      const x = String(req.text || '').trim();
      if (req.done !== true && !x) return err('BAD_REQUEST', '請寫下想問的內容');
      db.msgs = db.msgs || [];
      db.msgs.push([now(), req.orderId, req.done === true ? '已處理' : '團主', email, req.done === true ? '' : x]);
      save(db);
      return { ok: true, orderId: req.orderId, messages: allMsgs(db).filter((m) => m.id === req.orderId) };
    }
    if (req.action === 'update') {
      for (const c of req.changes || []) {
        if ('payStatus' in c.fields && !PAY.includes(c.fields.payStatus)) return err('BAD_REQUEST', '對帳狀態不正確');
        if ('shipStatus' in c.fields && !SHIP.includes(c.fields.shipStatus)) return err('BAD_REQUEST', '出貨狀態不正確');
        if ('email' in c.fields) {
          c.fields.email = String(c.fields.email).replace(/\s+/g, '').toLowerCase();
          if (c.fields.email.length > 120 || !/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(c.fields.email)) return err('BAD_REQUEST', 'Email 格式不正確，只能有英文、數字和 . _ - +：' + c.fields.email.slice(0, 60));
        }
      }
      const results = [];
      const changed = [];
      (req.changes || []).forEach((c) => {
        const r = db.rows.find((x) => x[F.orderId] === c.orderId);
        if (!r) { results.push({ orderId: c.orderId, ok: false, reason: 'NOT_FOUND' }); return; }
        if (r[F.version] !== c.version) { results.push({ orderId: c.orderId, ok: false, reason: 'CONFLICT' }); return; }
        const payAfter = 'payStatus' in c.fields ? c.fields.payStatus : r[F.payStatus];
        if ('shipStatus' in c.fields && c.fields.shipStatus !== '等開好賣+' && payAfter !== '下單成功' && c.fields.shipStatus !== r[F.shipStatus]) {
          results.push({ orderId: c.orderId, ok: false, reason: 'NOT_PAID' }); return;
        }
        let any = false;
        Object.keys(c.fields).forEach((k) => {
          const v = String(c.fields[k]).trim();
          if (String(r[F[k]]) !== v) { db.log.push([now(), email, '後台修改', c.orderId, LABELS[k] || k, String(r[F[k]]), v]); r[F[k]] = v; any = true; }
        });
        if (any && !('shipStatus' in c.fields)) {
          const s0 = r[F.shipStatus];
          const auto = r[F.payStatus] === '下單成功' ? (s0 === '等開好賣+' && db.haomai[r[F.product]] ? '請到好賣+下單' : s0) : (s0 === '請到好賣+下單' ? '等開好賣+' : s0);
          if (auto !== s0) { r[F.shipStatus] = auto; db.log.push([now(), email, '自動：跟著對帳狀態', c.orderId, LABELS.shipStatus, s0, auto]); }
        }
        if (any) { r[F.version]++; r[F.updatedAt] = now(); r[F.updatedBy] = email; changed.push(r); }
        results.push({ orderId: c.orderId, ok: true });
      });
      save(db);
      return { ok: true, results, rows: changed };
    }
    if (req.action === 'setHaomai') {
      const url = String(req.url || '').trim();
      if (url && !/^https:\/\//.test(url)) return err('BAD_REQUEST', '好賣+連結要是 https:// 開頭的網址');
      db.haomai[req.product] = url;
      const rows = [];
      if (url) {
        db.rows.forEach((r) => {
          if (r[F.product] === req.product && r[F.payStatus] === '下單成功' && r[F.shipStatus] === '等開好賣+') {
            r[F.shipStatus] = '請到好賣+下單'; r[F.version]++; r[F.updatedAt] = now(); rows.push(r);
          }
        });
      }
      db.log.push([now(), email, '設定好賣+連結', '', '', '', req.product + '：' + url]);
      save(db);
      return { ok: true, advanced: rows.length, rows };
    }
    if (req.action === 'sync') {
      const report = PRODUCTS.map((p) => {
        const add = ri(3);
        for (let k = 0; k < add; k++) { db.rows.push(fakeRow(p, db.nextRow[p.code] - 2)); db.nextRow[p.code]++; }
        const count = db.rows.filter((r) => r[F.product] === p.code && r[F.sourceMissing] !== '是').length;
        return { product: p.code, productName: p.name, ok: true, blocked: false, sourceCount: count, systemCount: count, added: add, changed: 0, missing: 0, restored: 0, verified: true, message: '', identity: [] };
      });
      db.lastSync = { time: now(), by: email, report };
      save(db);
      return { ok: true, report };
    }
    if (req.action === 'log') {
      let e = db.log.slice().reverse();
      if (req.orderId) e = e.filter((x) => x[3] === req.orderId);
      return { ok: true, entries: e.slice(0, req.limit || 300) };
    }
    return err('BAD_REQUEST', '未知的操作');
  }

  window.MockAPI = { handle };
})();
