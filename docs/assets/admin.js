// 團主後台：① 對帳 → ② 門市（消費者自己填）→ ③ 分批（一批最多 50 筆，給序號）→ ④ 出貨（每批：包貨、匯出匯單檔、匯入好賣+訂單檔、貼單、交寄）
(function () {
  'use strict';
  const { h, clear, money } = window.GB;
  const $ = (s) => document.querySelector(s);

  if (GB.handleInAppBrowser()) return;
  GB.mockBanner();
  $('#brand').prepend(GB.drop());

  const PAGE = 40;
  const S = {
    fields: [], rows: [], byId: new Map(), products: [], pay: [], ship: [], user: '', staff: [],
    lastSync: null, lastReport: null,
    product: '', view: 'home', q: { pay: '', store: '', batch: '', ship: '', all: '', wish: '', meet: '', todo: '', closed: '', filter: '', msg: '', log: '', board: '' }, limit: PAGE, // q＝每一頁的搜尋字。更新、重新登入後要回得去的頁都要列在這裡
    filter: 'note', more: false, // more＝「更多」打開了沒
    from: '', to: '', // 下單日期範圍（YYYY-MM-DD，空白＝不限），① 對帳和 🔎 篩選共用
    logKind: 'manual', logWho: '', // 📜 更動紀錄：只看改單補單、只看誰
    msgTab: '', thread: '', // 💬 訊息：目前的分頁、打開的對話（訂單編號）
    info: {}, // 每一批的期限：拿到寄件編號、標籤印好的時間，解散過的批次
    plans: null, early: {}, // 每一團選的寄出日；early＝不等還沒回的，先分批
    bopen: undefined, bstep: {}, blist: '', bmore: '', bshow: 100, // ③ 分批：展開哪一團（''＝都收起來）、上次看到它在第幾步、打開「看名單」「其他」的是哪一團
    bpick: {}, // 建批次：每一團勾了哪幾種內容物（沒勾＝全部，條數多的先）
  };
  // 有新版本時（common.js 的 checkNew）：還沒存完、草稿還在就先問；開著對話、在備份頁、在讀檔案就先不動；更新後回到同一頁
  GB.page.unsaved = () => (queue.length || msgWait.size ? '剛剛按的可能沒有存到。' : editDraft.size || addDraft || replying() ? '打到一半的內容會不見。' : '');
  GB.page.hold = () => !!S.thread || S.view === 'backup' || S.view === 'clear' || (!!xlsxP && !window.XLSX);
  GB.page.keep = () => ({ view: S.view, product: S.product, filter: S.filter, from: S.from, to: S.to, bopen: S.bopen, early: S.early, bpick: S.bpick });
  const back = GB.kept();
  if (back.view in S.q) Object.assign(S, back);
  const EDIT_KEYS = ['payStatus', 'shipStatus', 'noteCustomer', 'noteInternal', 'email', 'changed', 'haomaiNo', 'storeCode', 'storeName', 'shipNo'];

  // ---------- 階段判斷 ----------
  const closed = (o) => o.payStatus === '已取消' || o.payStatus === '已退款';
  const ok = (o) => o.payStatus === '下單成功';
  // 好賣+帶回來的取件門市（「店號 店名」）和消費者填的不一樣
  const storeKey = (n) => String(n || '').replace(/\s+/g, '').replace(/臺/g, '台').replace(/^(全家便利商店|全家)/, '').replace(/(門市|店)$/, '');
  function mismatch(o) {
    if (!o.hmStore) return false;
    const [code, ...rest] = String(o.hmStore).split(' ');
    const name = rest.join(' ');
    if (/^(ok|manual)$/.test(GB.storeCheck(o).state)) return code !== String(o.storeCode); // 店名已經對過，只比店號
    return code !== String(o.storeCode) || (!!name && !!o.storeName && storeKey(name) !== storeKey(o.storeName));
  }
  const storeLabel = (o) => (o.storeCode ? '全家' + String(o.storeName || '').replace(/^全家(便利商店)?/, '') + '（' + o.storeCode + '）' : '');
  // 出貨批次序號：A1-07＝A 團第 1 批第 7 個包裹（包裹上、貼單對照表上都寫這個）
  const seqLabel = (o) => (o.batch ? o.batch + '-' + String(o.seq).padStart(2, '0') : '');
  // 門市填錯：店號和店名對不上全家門市資料（還沒寄出的才算）
  const isMeet = (o) => o.deliver === '面交'; // 面交：不寄，離開 ② 門市 ③ 分批 ④ 出貨
  const storeBad = (o) => o.shipStatus !== '已出貨' && !isMeet(o) && GB.storeCheck(o).state === 'bad';
  const inShip = (o) => !!o.batch || o.shipStatus !== '未匯入'; // 已經分批或匯出：門市填錯放在「要處理」，其他放在 ② 門市
  const phoneBad = (o) => (o.shipStatus === '已出貨' || isMeet(o) ? '' : GB.phoneBad(o.phone)); // 例：「少 1 碼」
  const noCheck = (o) => !!o.storeCode && !GB.storeCheck(o).state; // 門市還沒檢查完（正在查，或全家地圖連不上）
  // 手機還沒核對：交給好賣+後就不能改收件手機，所以沒核對不能分批、不能匯出（後端還是舊版就不擋）
  const TEL_WAIT = '手機還沒核對';
  // 社群通關碼：有些團的人要先輸入，才能填門市（規則在 common.js 的 GB.gate；舊版後端沒有 S.gate＝沒有這個功能）
  const CODE_WAIT = '還沒輸入通關碼';
  let GS = null; // 還要輸入的訂單編號，資料一變就重算
  const codeState = (o) => GB.gate.state(o, S.gate, GS || (GS = GB.gate.need(S.rows, S.gate)));
  const codeWait = (o) => codeState(o) === 'need' && !closed(o) && !isMeet(o) && (o.shipStatus === '未匯入' || o.shipStatus === '缺貨');
  const telWait = (o) => S.fields.indexOf('phoneCheck') >= 0 && o.shipStatus === '未匯入' && !isMeet(o) && !phoneBad(o) && !GB.phoneOk(o);
  // 取貨時間：團主選寄出日 → 消費者確認那幾天能取貨 → 才能分批（後端還是舊版就沒有這一段）
  const timeOf = (o) => (S.plans ? GB.ship.time(o, S.plans) : null);
  // 合成一包（同一團下兩筆的人）：o.join 是同一包的編號。mates＝同一包的每一筆（沒有合的＝只有自己）
  const { parcels, all: inPack } = GB.pile;
  const mates = (o) => (o.join ? S.rows.filter((x) => x.join === o.join && String(x.batch || '') === String(o.batch || '')) : [o]);
  const timeOne = (o) => { if (!S.plans) return 'yes'; const t = timeOf(o); return t ? { 可以: 'yes', 不行: 'no' }[t.ans] || 'wait' : 'none'; };
  const timeState = (o) => { const s = mates(o).map(timeOne); return ['no', 'none', 'wait'].find((k) => s.includes(k)) || 'yes'; }; // 有一筆還沒說可以，整包都等
  const TIME_WAIT = '新的寄出日還沒確認';
  const TIME_NO = '這天不方便取貨';
  const timeHeld = (o) => { const w = o.batch ? mates(o).map((x) => timeOf(x)).filter((t) => t && t.ans !== '可以') : []; return !w.length ? '' : w.some((t) => t.ans) ? TIME_NO : TIME_WAIT; }; // 已經分批，後來說不方便（或晚幾天寄、還沒回）
  // 好賣+退過的：備註裡有「【好賣+退件：原因】」，按「改好了」才能再排
  const HM_BACK = /【好賣\+退件：?([^】]*)】\s*/;
  const hmBack = (o) => { const m = String(o.noteInternal || '').match(HM_BACK); return m && o.shipStatus === '未匯入' ? m[1] || '沒寫原因' : ''; };
  // 特別要求（備註提到併單、面交，剛好多匯 21，同一個人下兩筆）：團主要先選怎麼寄才能分批。規則在 common.js 的 GB.wish
  const WISH_WAIT = '還沒選怎麼寄';
  // 脆帳號前面加 @；他自己打了 @ 就不重複加。填「無 暱稱」（沒有脆）只寫暱稱
  const socialTag = (v) => { const t = String(v).trim().replace(/\s+無$/, ''); return /^無(\s|$)/.test(t) ? t.replace(/^無\s*/, '') || '沒有社群帳號' : '@' + t.replace(/^@+/, ''); };
  const hasWish = () => S.fields.indexOf('wishSeen') >= 0; // 後端還是舊版就沒有
  const hmItem = () => Number(S.settings.hmItem) || 21;
  const hmShip = () => Number(S.settings.hmShip) || 0;
  // 取貨付款的團：不用對帳，取貨時付全額（每筆金額不同）。規則在 common.js 的 GB.pile
  const cod = (o) => GB.pile.cod(o);
  const codGroup = (code) => S.products.some((p) => p.code === code && p.payWay === GB.pile.COD);
  const moneyBad = (o) => (cod(o) ? GB.pile.codBad(closed(o) ? [o] : mates(o), hmShip()) : ''); // 金額為什麼不能寄（空字串＝可以）
  const payMates = (o) => (closed(o) ? [o] : cod(o) && isMeet(o) ? GB.pile.meetWith(o, S.rows) : mates(o)); // 一起付錢的：同一包；面交的是同一個人的每一筆
  const codDue = (o) => GB.pile.due(payMates(o));
  const codTotal = (o) => (codDue(o) ? money(codDue(o) + (isMeet(o) ? 0 : hmShip())) : '還不知道'); // 他取貨（見面）時一次付多少
  const codParts = (o) => (codDue(o) ? GB.pile.codParts(o, codDue(o), payMates(o).length, isMeet(o) ? 0 : hmShip()) : '');
  let WX = null; // 整張表看一遍的結果，資料一變就重看
  const wx = () => WX || (WX = GB.wish.index(S.rows, [].concat(...MSG.values()), hmItem()));
  const wishOpen = (o) => hasWish() && !isMeet(o) && GB.wish.open(o, wx()); // 已經選面交的，新留言在「🤝 面交」卡片上看
  const wishWait = (o) => ok(o) && o.shipStatus === '未匯入' && !o.batch && wishOpen(o); // 等團主選，選好才能分批
  // 已經分批才看到的：只提醒，不擋。多匯的已經放退款了就是處理過
  const wishLate = (o) => !!o.batch && o.shipStatus !== '已出貨' && wishOpen(o) && !(refundOf(o) && GB.wish.why(o, wx()).join() === 'over');
  const onlyWish = (o) => held(o).endsWith(WISH_WAIT); // 資料都好了，只差選怎麼寄
  /** 為什麼不能交給好賣+（空字串＝可以）。和 Code.gs 的 dataProblem_ 一樣：一筆錯，好賣+整個檔案都不收 */
  function held(o) { return heldOne(o) || packBad(o) || moneyBad(o); }
  /** 合成一包、但現在合不起來的原因（後端的 parcelProblem_ 也是這樣擋） */
  function packBad(o) {
    if (!o.join) return '';
    const xs = mates(o);
    if (xs.length !== o.join.split('+').length) return '合成一包的另一筆不在一起';
    const other = xs.filter((x) => x.orderId !== o.orderId);
    const why = cantJoin(xs);
    if (why) return '合成一包，但' + why;
    const bad = other.find(heldOne);
    return bad ? '合成一包的另一筆' + heldOne(bad) : '';
  }
  function cantJoin(xs, early) { // early＝分批前先說好要合，門市還沒填也可以
    const a = xs[0];
    if (xs.some(closed)) return '有一筆取消了';
    if (xs.some((x) => cod(x) !== cod(a))) return '一筆匯款、一筆取貨付款';
    if (xs.some(isMeet)) return '有一筆是面交';
    if (xs.some((x) => !ok(x))) return '有一筆還沒對帳成功';
    if (xs.some((x) => x.shipStatus === '缺貨')) return '有一筆缺貨';
    if (xs.some((x) => x.shipStatus !== a.shipStatus)) return '出貨狀態不一樣';
    if (xs.some((x) => GB.normPhone(x.phone) !== GB.normPhone(a.phone))) return '手機不一樣';
    if (!early && xs.some((x) => !x.storeCode)) return '有一筆還沒填門市';
    if (new Set(xs.map((x) => String(x.storeCode || '')).filter(Boolean)).size > 1) return '門市不一樣';
    return xs.length > 1 && cod(a) && GB.pile.due(xs) + hmShip() > GB.pile.RULE.sumMax ? '加起來' + GB.pile.codBad(xs, hmShip()) : '';
  }
  function heldOne(o) {
    if (isMeet(o)) return '';
    if (hmBack(o)) return '好賣+退件';
    if (codeWait(o)) return CODE_WAIT;
    if (!o.storeCode) return '還沒填門市';
    if (storeBad(o)) return '門市填錯';
    if (phoneBad(o)) return '電話' + phoneBad(o);
    if (noCheck(o)) return '門市還沒檢查完';
    if (telWait(o)) return TEL_WAIT;
    if (timeHeld(o)) return timeHeld(o);
    if (!String(o.name || '').trim()) return '沒有姓名';
    return wishWait(o) ? WISH_WAIT : '';
  }
  const STAGE = {
    pay: (o) => o.payStatus === '待對帳' || o.payStatus === '未匯款',
    store: (o) => ok(o) && o.shipStatus === '未匯入' && !isMeet(o) && !!held(o) && !onlyWish(o) && !hmBack(o) && held(o) !== moneyBad(o) && !o.batch, // 下單成功、還沒填門市，或門市、電話有問題
    batch: (o) => ok(o) && o.shipStatus === '未匯入' && !isMeet(o) && !held(o) && !o.batch, // 資料都沒問題，等團主分批
    ship: (o) => ok(o) && !!o.batch && o.shipStatus !== '已出貨' && o.shipStatus !== '缺貨', // 在出貨批次裡、還沒寄出
    meet: (o) => ok(o) && isMeet(o) && o.shipStatus === '未匯入', // 面交、還沒交貨
    shipped: (o) => o.shipStatus === '已出貨',
    todo: (o) => !closed(o) && (o.payStatus === '金額有誤' || o.changed === '是' || o.sourceMissing === '是' || o.shipStatus === '缺貨' || mismatch(o) || !!hmBack(o) || (ok(o) && o.shipStatus === '未匯入' && !!moneyBad(o)) || (storeBad(o) && inShip(o)) || (!!phoneBad(o) && !!o.batch && o.shipStatus === '未匯入')),
  };
  // 還沒分批的整團（下單成功、還沒寄）：不管手機、門市好了沒，都可以先選寄出日、問能不能取貨（和後端 shipOpen_ 一樣）
  const toShip = (o) => ok(o) && o.shipStatus === '未匯入' && !o.batch && !isMeet(o);
  function stageText(o) {
    if (closed(o)) return [o.payStatus, 'gray'];
    if (o.payStatus === '金額有誤') return ['金額有誤', 'red'];
    if (o.payStatus === '未匯款') return ['沒填後五碼', 'gray'];
    if (o.payStatus === '待對帳') return ['待對帳', 'b'];
    if (isMeet(o) && o.shipStatus !== '缺貨') return o.shipStatus === '已出貨' ? ['已面交', 'green'] : ['等面交', 'o'];
    if (o.batch && o.shipStatus !== '已出貨' && o.shipStatus !== '缺貨') return [seqLabel(o) + (o.shipStatus === '未匯入' ? ' 包貨中' : ' 待寄出'), 'o'];
    if (o.shipStatus === '未匯入' && o.storeCode && held(o)) return [held(o), held(o) === TEL_WAIT || held(o) === CODE_WAIT || onlyWish(o) ? 'o' : noCheck(o) && !phoneBad(o) ? 'b' : 'red'];
    if (o.shipStatus === '未匯入') return o.storeCode ? { yes: ['待分批', 'b'], no: ['等下次寄出', 'gray'], wait: ['等他確認時間', 'o'], none: ['等選寄出日', 'b'] }[timeState(o)] : [codeWait(o) ? '等通關碼' : '等填門市', 'o'];
    return ({ '已匯入好賣+': ['已匯入好賣+', 'o'], 已出貨: ['已出貨', 'green'], 缺貨: ['缺貨', 'red'] })[o.shipStatus] || [o.shipStatus, 'gray'];
  }

  // ============ 登入與載入 ============
  const root = $('#root');
  let out = false; // 停在登入頁：不畫清單，也不放提示
  let outs = 0; // 第幾次回到登入頁
  let lost = GB.lostBefore(); // 可能沒存到的提醒：Google 自動登入時，登入頁一閃就過去，登入後再說一次
  GB.page.lost = () => lost;
  const toast = (...a) => { if (!out) GB.toast(...a); };
  /**
   * 回到登入頁＝重新開始：訂單、訊息、紀錄、備份、等著存的都清掉，視窗關掉。
   * 打到一半的改單、補單、回覆留著，登入後再打開還在
   */
  function forget() {
    out = true;
    outs++;
    S.rows = []; S.products = []; S.allProducts = []; S.board = null; S.staff = []; S.user = ''; S.info = {}; S.plans = null; S.lastReport = null;
    Object.keys(S.q).forEach((k) => { S.q[k] = ''; });
    if (S.view === 'backup' || S.view === 'clear') S.view = 'home'; // 這兩頁的清單要重新打開才會再拿
    reindex();
    WX = GS = null; S.gate = null; PID = new Map(); SAME = new Map(); MSG = new Map(); msgWait.clear(); msgQueue.clear();
    body = h('div'); doneBox = null; filterBar = null; dateUI = null; IB = null; ibTabs = null;
    clearTimeout(LOG.timer);
    Object.assign(LOG, { key: null, entries: [], next: 0, busy: false, err: '' });
    Object.assign(BK, { health: null, list: null, cmp: null, mail: null, busy: false, err: '' });
    Object.assign(CT, { list: null, err: '' });
    // 還沒回來的結果不會再回來了（GB.forget），「正在忙」的記號要自己放掉
    queue.length = 0; pumping = false; recheck = false; wishBusy = false;
    Object.assign(SC, { busy: false, again: false, fail: '' });
    syncBtn(false);
    saveState('');
    if (shutForm) shutForm();
    GB.forget();
  }
  const CONSUMER_URL = GB.CFG.DEMO_USERS ? 'consumer.html' : './';
  const SHIP_PAGE = 'ship.html';
  const HM_URL = 'https://famistore.famiport.com.tw/'; // 全家好賣+ 賣家（手機有裝好賣+ App 時，可能會直接跳進 App）
  const hmBtn = (cls) => h('a', { class: 'btn ' + (cls || 'sm'), href: HM_URL, target: '_blank', rel: 'noopener noreferrer' }, '打開好賣+ ↗');
  const videoBtn = (url, label) => (url ? h('a', { class: 'btn sm', href: url, target: '_blank', rel: 'noopener noreferrer' }, '▶ ' + label) : null);
  $('#consumerLink').setAttribute('href', CONSUMER_URL);
  const topBtns = (show) => ['#syncBtn', '#consumerLink', '#logoutBtn'].forEach((s) => $(s).classList.toggle('hidden', !show));

  // 不是團主的人登入：帶他去查自己的訂單（登入狀態保留，到消費者頁不用再登入一次）
  function showNotAdmin() {
    forget();
    editDraft.clear(); replyDraft.clear(); addDraft = null; // 換成沒有權限的人：打到一半的也不留
    topBtns(false);
    clear(root).appendChild(h('div', { class: 'card signin' },
      GB.drop('drop-big'),
      h('h2', null, '這個帳號不是團主'),
      h('a', { class: 'btn go big full', href: CONSUMER_URL }, '查我的訂單 ›'),
      h('button', { class: 'btn ghost', style: 'margin-top:12px', onclick: () => GB.signOut() }, '換帳號登入')));
  }

  /** miss＝剛剛按的沒有做成，要怎麼接著做 */
  function showSignIn(msg, miss) {
    if (queue.length || msgWait.size || GB.saving()) miss = (miss ? miss + '。其他' : '') + '剛剛改的可能沒有存到，請再看一次';
    if (miss) { lost = miss; msg += '。' + miss; }
    forget();
    if (!miss && (editDraft.size || replying())) msg += '。打到一半的內容還在';
    topBtns(false);
    clear(root);
    const box = h('div');
    const opts = { mockSuggestions: [{ label: '系統管理者', email: 'sys@demo.tw' }, { label: '團主', email: 'admin@demo.tw' }, { label: '出貨幫手', email: 'helper@demo.tw' }] };
    root.appendChild(h('div', { class: 'card signin lg' },
      GB.loginScene(),
      h('h1', null, '團主後台'),
      msg ? h('p', { class: 'lg-err', role: 'alert' }, msg) : null,
      h('p', { class: 'lg-same' }, '團主、出貨幫手都按這裡'),
      h('div', { class: 'lg-go cue' + GB.once('login-cue') }, box),
      h('div', { class: 'lg-help' }, GB.signInHelp(loadAll, opts), h('a', { class: 'btn full', href: CONSUMER_URL }, '我是來查訂單的 ›'))));
    GB.renderSignIn(box, loadAll, opts);
  }

  // 不管按哪一個按鈕，要重新登入時都到這裡（GB.api）。後端先看登入才做事，所以剛剛按的一定還沒做
  GB.page.expired = (e, { action, saving }) => {
    let miss = '剛剛按的沒有成功，請再做一次';
    if (!saving || action === 'msgStatus' || (action === 'update' && queue.length)) miss = ''; // 只是要看資料，或 showSignIn 會說
    else if (action === 'editOrder' && shutForm) miss = '改單還沒存檔，再打開這筆按「改單」，剛剛打的還在';
    else if (action === 'addOrder') miss = '補單還沒存檔，再按「補單」，剛剛填的還在';
    else if (action === 'reply') miss = '回覆還沒送出，剛剛打的還在';
    showSignIn(e.message, miss);
  };

  async function loadAll(keepView) {
    out = false; // 有人登入了。沒有權限、又過期的，下面會再關起來
    if (!keepView) clear(root).appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '載入中'));
    let res;
    try {
      res = await GB.api('adminList');
    } catch (e) {
      if (e.code === 'HELPER' || e.code === 'FORBIDDEN') {
        if (e.code === 'HELPER') { forget(); clear(root); location.replace(SHIP_PAGE); } // 出貨幫手：同一個後台網址，直接進出貨幫手頁
        else showNotAdmin();
        return new Promise(() => {}); // 等著重新載入的（更新訂單、還原備份…），後面的事都不用做了
      }
      if (e.code === 'MASTER') return showMasterGone();
      const broken = e.code === 'SCHEMA' || e.code === 'SETUP'; // 工作表被改壞或刪掉：備份頁還是能用
      if (broken) topBtns(false);
      clear(root).appendChild(h('div', { class: 'card done-state' }, h('div', { class: 'big' }, broken ? '工作表被改壞了' : '載入失敗'), h('p', null, e.message),
        broken ? h('button', { class: 'btn go big full', onclick: async (ev) => slow(ev.currentTarget, '打開備份中…', async () => { const r = await GB.api('backupList'); openBackup(r.slots.length ? r.slots[0].slot : ''); }) }, '用備份修好') : null,
        h('button', { class: 'btn' + (broken ? ' ghost' : ' go'), onclick: () => loadAll() }, '再試一次')));
      return;
    }
    S.fields = res.fields; S.products = res.products.filter((p) => p.enabled !== false); S.allProducts = res.products;
    S.pay = res.payStatus; S.ship = res.shipStatus; S.user = res.user; S.staff = res.staff || []; S.lastSync = res.lastSync; S.settings = res.settings || {}; GB.pile.hmItem = hmItem(); S.plans = res.plans || null; S.info = res.batchInfo || {}; S.gate = res.gate || null;
    S.board = (GB.board && res.board) || null; // 舊版後端沒有各團進度
    S.rows = res.rows.map(toObj);
    BK.health = res.backup || null; // 舊版後端沒有備份功能
    setMsgs(res.messages || []);
    reindex();
    GB.pile.learnAll(S.rows); // 用整團的訂單判斷哪些字只是產品名稱
    topBtns(true);
    const me = $('#brand small');
    if (me) me.textContent = roleOf(S.user) === '系統管理者' ? '系統管理者' : '團主後台';
    render();
    if (lost) { toast(lost, true); lost = ''; }
    verifyStores();
  }

  function toObj(arr) { const o = {}; S.fields.forEach((f, i) => { o[f] = arr[i]; }); return o; }
  function reindex() { S.byId = new Map(S.rows.map((o, i) => [o.orderId, i])); }
  function get(id) { const i = S.byId.get(id); return i === undefined ? null : S.rows[i]; }
  // 後台的人：email → 身分、名稱（紀錄和訊息上看得出是系統管理者還是團主）
  const staffOf = (email) => S.staff.find((x) => x.email === String(email || '').toLowerCase()) || null;
  const roleOf = (email) => (staffOf(email) || {}).role || '';
  /** 紀錄上的操作者：「系統管理者 小系（email）」；role＝當時記下來的身分 */
  function whoText(email, role) {
    const p = staffOf(email);
    const r = role || (p && p.role) || '';
    return r ? r + (p && p.name && p.name !== r ? ' ' + p.name : '') + '（' + email + '）' : email;
  }
  function pname(code) { const p = S.products.find((x) => x.code === code); return p ? p.name : code; }
  function mine() { return S.rows.filter((o) => !S.product || o.product === S.product); }

  // ============ 儲存（含復原）============
  function change(o, fields) {
    const f = {};
    Object.keys(fields).forEach((k) => { if (String(o[k]) !== String(fields[k])) f[k] = fields[k]; });
    return { orderId: o.orderId, version: o.version, fields: f };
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
        const why = (k) => res.results.some((r) => r.reason === k);
        err = { message: why('NOT_PAID') ? '要先對帳成功，才能匯入好賣+／出貨' : why('PHONE_WAIT') ? '手機還沒核對，不能出貨' : why('CODE_WAIT') ? '他還沒輸入社群通關碼，不能出貨。確定他在社群裡，請先按「放行」' : why('TIME_WAIT') ? '他還沒確認取貨時間，不能出貨' : why('MEET') ? '這筆是面交，不用交給好賣+' : why('NO_PLAN') ? '還沒選寄出日' : why('SEALED') ? '這包已經貼單或寄出了，不能再改退款' : why('COD') ? '取貨付款的訂單不用對帳，只能改成下單成功、已取消或已退款' : why('MONEY') ? '取貨金額不對，不能出貨，請先按「改單」填應收金額' : why('JOINED') ? '這筆和別筆合成一包，不能只改一筆。要分開就先移出這批，再拆開' : '有人剛改過這筆' };
      }
      if (err) {
        queue.length = 0;
        pumping = false;
        saveState('');
        toast('沒有存到：' + err.message + '，已重新載入', true);
        await loadAll(true);
        return;
      }
      const storeTouched = queue[0].some((c) => 'storeCode' in c.fields || 'storeName' in c.fields || c.fields.storeCheck === '');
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
      if (storeTouched) recheck = true;
    }
    pumping = false;
    saveState('✓ 已儲存');
    setTimeout(() => { if (!pumping) saveState(''); }, 2000);
    if (recheck) { recheck = false; verifyStores(); }
  }

  // ---------- 門市檢查：已經填的門市，用全家門市資料對店號和店名 ----------
  // 打開後台、或改了門市後自動檢查還沒檢查過的；查過的記在試算表，不會重複查
  let recheck = false;
  const SC = { busy: false, again: false, fail: '' };
  const unchecked = (o) => !closed(o) && o.shipStatus !== '已出貨' && /^\d{6}$/.test(String(o.storeCode || '')) && !GB.storeCheck(o).state;
  async function verifyStores() {
    if (S.fields.indexOf('storeCheck') < 0) return; // 後端還是舊版
    if (SC.busy) { SC.again = true; return; }
    if (!S.rows.some(unchecked)) return;
    SC.busy = true;
    SC.fail = '';
    showStoreState();
    let found = 0;
    let got = 0;
    try {
      for (let i = 0; i < 50; i++) {
        const res = await GB.api('checkStores', {});
        res.rows.map(toObj).forEach((srv) => {
          const o = get(srv.orderId);
          if (!o) return;
          o.storeCheck = srv.storeCheck; // 只更新檢查結果，不動畫面上正在改的其他欄位
          if (storeBad(o)) found++;
          got++;
        });
        if (res.unknown) SC.fail = '有 ' + res.unknown + ' 間暫時查不到';
        if (!res.left || (res.unknown && !res.rows.length)) break;
      }
    } catch (e) { SC.fail = e.message; }
    SC.busy = false;
    if (found) {
      render();
      if (S.view !== 'home') toast('有 ' + found + ' 筆門市的店號和店名對不起來，請看 ② 門市', true); // 「今天」那一頁已經寫在門市那一行
    } else {
      if (got || S.view === 'store') stagesMoved();
      showStoreState();
    }
    if (SC.again) { SC.again = false; verifyStores(); }
  }
  // 檢查完，「可以分批」的數字會變：更新畫面，但不打斷正在打的字
  function stagesMoved() {
    if (S.view === 'msg' || document.querySelector('.sheet-bg')) quietRefresh();
    else if (!/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) render();
    else if (/^(store|batch|ship)$/.test(S.view)) renderBody();
  }
  function storeStateText() {
    const n = S.rows.filter(unchecked).length;
    if (SC.busy) return '⏳ 正在用全家門市資料檢查店號和店名…';
    if (n) return '還有 ' + n + ' 筆門市沒檢查到' + (SC.fail ? '（' + SC.fail + '）' : '');
    return '✓ 填好的門市都檢查過了（對照全家門市資料）';
  }
  function showStoreState() {
    const el = document.getElementById('scState');
    if (!el) return;
    clear(el).append(storeStateText());
    if (!SC.busy && S.rows.some(unchecked)) el.append(' ', h('button', { class: 'btn sm', type: 'button', onclick: verifyStores }, '再檢查一次'));
  }
  /** 門市填錯的卡片：兩邊各是哪一間，按一下改成對的 */
  function badStoreCard(o) {
    const c = GB.storeCheck(o);
    const a = c.official;
    const b = c.byName && !(a && c.byName.code === a.code) ? c.byName : null;
    const nm = String(o.storeName).replace(/^全家(便利商店)?/, '');
    const use = (s) => act(o, { storeCode: s.code, storeName: s.name }, (o.name || o.orderId) + ' 改成全家' + s.name);
    return {
      flags: [h('span', { class: 'pill red' }, '門市填錯'), h('div', { class: 'sc-info' },
        h('div', null, '他填：', h('b', null, o.storeCode + ' ' + o.storeName)),
        h('div', null, '店號 ' + o.storeCode + '：', a ? [h('b', null, '全家' + a.name), '・' + a.addr] : '全家沒有這個店號'),
        h('div', null, '店名「' + nm + '」：', c.byName ? [storeKey(c.byName.name) === storeKey(nm) ? '' : '可能是 ', h('b', null, c.byName.code + ' 全家' + c.byName.name), '・' + c.byName.addr] : '找不到叫這個名字的店'),
        o.store ? h('div', null, '下單時寫：' + o.store) : null)],
      actions: [a ? ['用店號：' + a.name, 'sm', () => use(a)] : null, b ? ['用店名：' + b.code, 'sm', () => use(b)] : null,
        ['沒問題', 'sm', () => okStore(o)]].filter(Boolean),
    };
  }
  async function okStore(o) {
    if (!(await GB.ask('確定「' + o.storeCode + ' ' + o.storeName + '」沒問題嗎？\n之後不會再提醒這筆。', '沒問題'))) return;
    await save([{ orderId: o.orderId, version: o.version, fields: { storeCheck: '人工' } }]);
    const cur = get(o.orderId);
    if (cur.storeCheck === '人工') cur.storeCheck = ['✓人工', cur.storeCode, cur.storeName].join('｜'); // 存好前畫面先改
    render();
    toast('已標成沒問題');
  }
  async function okStores(rows) {
    if (!(await GB.ask('這 ' + rows.length + ' 筆的店號和店名，你都對過了嗎？\n放行後就可以分批。有一筆錯，好賣+會整個檔案退回。', '都對過了，放行'))) return;
    await save(rows.map((o) => ({ orderId: o.orderId, version: o.version, fields: { storeCheck: '人工' } })));
    rows.forEach((x) => { const cur = get(x.orderId); if (cur.storeCheck === '人工') cur.storeCheck = ['✓人工', cur.storeCode, cur.storeName].join('｜'); });
    render();
    toast(rows.length + ' 筆放行了，到 ③ 分批');
  }
  const fixPhone = (o) => ['改電話', 'sm', () => openEdit(o.orderId, 'phone', phoneBad(o) ? '電話' + phoneBad(o) + '，問本人後更正' : '本人說手機要改')];
  // 放行：不會用查詢頁的人，團主自己問過就可以出貨。同一個人填同一支手機的一起放行
  async function okPhone(o) {
    const p = GB.normPhone(o.phone);
    const rows = S.rows.filter((x) => x.orderId === o.orderId || (((o.email && x.email === o.email) || (o.join && x.join === o.join)) && !closed(x) && telWait(x) && GB.normPhone(x.phone) === p));
    if (!(await GB.ask('你跟本人確認過這支手機了嗎？\n' + (o.name || o.orderId) + '　' + p.slice(0, 4) + ' ' + p.slice(4, 7) + ' ' + p.slice(7) + (rows.length > 1 ? '\n（他的 ' + rows.length + ' 筆一起放行）' : '') + '\n\n交給好賣+後就不能改，錯了會收不到取貨簡訊。', '確認過了，放行'))) return;
    const put = (v) => save(rows.map((x) => ({ orderId: x.orderId, version: get(x.orderId).version, fields: { phoneCheck: v } })));
    if (!(await put('人工'))) return;
    rows.forEach((x) => { const cur = get(x.orderId); if (cur.phoneCheck === '人工') cur.phoneCheck = p + '｜已放行｜團主'; }); // 存好前畫面先改
    render();
    toast((o.name || o.orderId) + ' 的手機放行了', false, { label: '復原', fn: async () => { if (await put('')) { render(); toast('已復原'); } } });
  }
  // 社群通關碼：一次放行一筆（他別筆還是要輸入）。on＝false 是取消放行；本人輸入過的不能取消
  async function okCode(o, on) {
    if (on && !(await GB.ask((o.name || o.orderId) + ' 不用輸入通關碼，就能填門市。\n\n確定他已經在 LINE 社群裡嗎？不在社群會看不到到貨、出貨的通知。', '放行這一筆'))) return false;
    const put = (v) => save([{ orderId: o.orderId, version: get(o.orderId).version, fields: { joinOk: v } }]);
    if (!(await put(on ? '人工' : ''))) return false;
    render();
    toast((o.name || o.orderId) + (on ? ' 放行了，可以填門市' : ' 取消放行了，要輸入通關碼'), false, { label: '復原', fn: async () => { if (await put(on ? '' : '人工')) { render(); toast('已復原'); } } });
    return true;
  }
  // 取貨時間也一樣：團主問過本人就可以放行。同一個人、同一天寄的一起放行
  async function okTime(o) {
    const t = timeOf(o);
    const rows = S.rows.filter((x) => { const y = timeOf(x); return y && y.ans !== '可以' && (x.orderId === o.orderId || (((o.email && x.email === o.email) || (o.join && x.join === o.join)) && ok(x) && x.shipStatus === o.shipStatus && y.ship === t.ship && y.arrive === t.arrive)); });
    if (!rows.length) return;
    if (!(await GB.ask('你問過 ' + (o.name || o.orderId) + ' 了嗎？\n' + GB.ship.text(t.arrive) + '到店，' + GB.ship.text(GB.ship.pickBy(t.arrive)) + '前可以去取貨' + (rows.length > 1 ? '\n（他的 ' + rows.length + ' 筆一起放行）' : ''), '問過了，可以取貨'))) return;
    const put = (v) => save(rows.map((x) => ({ orderId: x.orderId, version: get(x.orderId).version, fields: { shipAsk: v } })));
    if (!(await put('人工'))) return;
    const face = (ans) => rows.forEach((x) => { const cur = get(x.orderId); if (cur.shipAsk === '人工' || cur.shipAsk === '') cur.shipAsk = [t.ship, t.arrive, ans, '', ''].join('｜'); }); // 存好前畫面先改
    face('可以');
    render();
    toast((o.name || o.orderId) + ' 可以寄了', false, { label: '復原', fn: async () => { if (await put('')) { face(''); render(); toast('已復原'); } } });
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
  let filterBar = null; // 🔎 篩選的條件按鈕（有寫備註／多匯／少匯），放在搜尋框上方，搜尋時數字一起更新

  let dateUI = null; // 📅 下單日期（每天的按鈕＋從／到），① 對帳和 🔎 篩選才有

  function render() {
    if (out) return; // 停在登入頁
    WX = GS = null;
    clear(root);
    const all = mine();
    const count = (fn) => all.filter((o) => !closed(o) && fn(o)).length;

    if (S.view !== 'backup' && S.view !== 'clear') root.appendChild(h('div', { class: 'prod-tabs', role: 'tablist' },
      [{ code: '', name: '全部' }].concat(S.products).map((p) => h('button', {
        class: S.product === p.code ? 'on' : '', role: 'tab', 'aria-selected': S.product === p.code ? 'true' : 'false',
        onclick: () => { S.product = p.code; S.limit = PAGE; if (S.view === 'pay' && codGroup(p.code)) S.view = 'store'; render(); }, // 取貨付款的團不用對帳，不要停在空的那一步
      }, p.name))));
    const tab = root.querySelector('.prod-tabs .on'); // 選中的團排在右邊時，捲到看得見
    if (tab) tab.parentElement.scrollLeft = tab.offsetLeft - (tab.parentElement.clientWidth - tab.offsetWidth) / 2;

    const inbox = S.view === 'msg';
    $('.wrap').classList.toggle('inbox-on', inbox);
    if (inbox) { // 訊息是獨立的畫面：不放步驟和找人，空間留給對話
      doneBox = null; filterBar = null; dateUI = null;
      ibTabs = h('div', { class: 'prod-tabs ctabs', role: 'tablist', 'aria-label': '處理狀態' });
      root.appendChild(h('div', { class: 'ib-head' },
        h('button', { class: 'btn', onclick: () => go('home') }, '‹ 今天'),
        h('h2', null, '💬 訊息'), ibTabs,
        h('button', { class: 'btn sm', onclick: () => loadMsgs(true) }, '⟳ 更新訊息')));
      root.appendChild(searchBox('msg'));
      body = h('div');
      root.appendChild(body);
      renderBody();
      return;
    }
    if (S.view === 'backup') { // 備份也是獨立的畫面：一次只看一件事
      doneBox = null; filterBar = null; dateUI = null;
      root.appendChild(h('div', { class: 'ib-head' },
        BK.cmp ? h('button', { class: 'btn', onclick: () => { BK.cmp = null; render(); } }, '‹ 備份')
          : h('button', { class: 'btn', onclick: () => { S.view = 'home'; if (S.rows.length) go('home'); else loadAll(); } }, '‹ 今天'),
        h('h2', null, '💾 備份')));
      body = h('div');
      root.appendChild(body);
      viewBackup();
      return;
    }
    if (S.view === 'clear') { // 清除測試團也是獨立的畫面
      doneBox = null; filterBar = null; dateUI = null;
      root.appendChild(h('div', { class: 'ib-head' },
        h('button', { class: 'btn', onclick: () => go('home') }, '‹ 今天'),
        h('h2', null, '🧹 清除測試團')));
      body = h('div');
      root.appendChild(body);
      viewClear();
      return;
    }
    if (S.view === 'board') { // 各團進度也是獨立的畫面
      doneBox = null; filterBar = null; dateUI = null;
      if (!S.board) { go('home'); return; }
      root.appendChild(h('div', { class: 'ib-head' },
        h('button', { class: 'btn', onclick: () => go('home') }, '‹ 今天'),
        h('h2', null, '📅 各團進度')));
      body = h('div');
      root.appendChild(body);
      renderBody();
      return;
    }
    if (S.view === 'log') { // 更動紀錄也是獨立的畫面
      doneBox = null; filterBar = null; dateUI = null;
      root.appendChild(h('div', { class: 'ib-head log-head' },
        h('button', { class: 'btn', onclick: () => go('home') }, '‹ 今天'),
        h('h2', null, '📜 更動紀錄'),
        h('div', { class: 'prod-tabs ctabs', role: 'tablist', 'aria-label': '看哪些紀錄' }, [['manual', '改單・補單'], ['', '全部']].map(([k, t]) => h('button', {
          class: S.logKind === k ? 'on' : '', role: 'tab', 'aria-selected': String(S.logKind === k), onclick: () => { S.logKind = k; render(); },
        }, t))),
        h('select', { class: 'log-who', 'aria-label': '誰改的', onchange: (e) => { S.logWho = e.target.value; renderBody(); } },
          [['', '所有人']].concat(S.staff.map((p) => [p.email, p.role + (p.name && p.name !== p.role ? ' ' + p.name : '')])).map(([v, t]) => h('option', { value: v, selected: v === S.logWho }, t)))));
      root.appendChild(searchBox('log'));
      body = h('div');
      root.appendChild(body);
      renderBody();
      return;
    }
    if (S.view === 'wish' || S.view === 'meet') { // 📌 要先看的、🤝 面交也是獨立的畫面：不用滑過上面的提醒和步驟
      doneBox = null; filterBar = null; dateUI = null;
      root.appendChild(h('div', { class: 'ib-head' },
        h('button', { class: 'btn', onclick: () => go('home') }, '‹ 今天'),
        h('div', { class: 'prod-tabs ctabs', role: 'tablist' }, [['wish', '📌 要先看的', count(wishWait)], ['meet', '🤝 面交', count(STAGE.meet)]].map(([k, t, n]) => h('button', {
          class: S.view === k ? 'on' : '', role: 'tab', 'aria-selected': String(S.view === k), onclick: () => go(k),
        }, t, h('span', { class: 'cnt' }, n))))));
      root.appendChild(searchBox(S.view));
      body = h('div');
      root.appendChild(body);
      renderBody();
      return;
    }
    if (S.view === 'home') { // 今天：只放要做的事，沒有清單、搜尋和日期
      doneBox = null; filterBar = null; dateUI = null;
      body = h('div', { class: 'home' });
      root.appendChild(body);
      root.appendChild(toolBox(all));
      renderBody();
      return;
    }
    root.appendChild(stepBar(count));
    doneBox = S.view === 'pay' ? h('div', { class: 'done-box' }) : null;
    if (doneBox) root.appendChild(doneBox);
    const tools = toolBox(all);
    const toolsLast = S.view === 'batch' || S.view === 'ship'; // ③ 分批、④ 出貨：要做的事先看到，工具放下面
    if (!toolsLast) root.appendChild(tools);

    const view = S.view;
    filterBar = view === 'filter' ? h('div', { class: 'prod-tabs filter-tabs', role: 'tablist', 'aria-label': '篩選條件' }) : null;
    if (filterBar) root.appendChild(filterBar);
    dateUI = view === 'pay' || view === 'filter' ? dateBox() : null;
    if (dateUI) root.appendChild(dateUI.el);
    if (view !== 'todo' && view !== 'batch') root.appendChild(searchBox(view));
    body = h('div');
    root.appendChild(body);
    if (toolsLast) root.appendChild(tools);
    renderBody();
  }

  // ============ 今天（打開後台的第一頁）============
  /** 「要處理」的一筆是卡在哪裡 */
  const todoWhy = (o) => (o.payStatus === '金額有誤' ? '金額有誤' : o.shipStatus === '缺貨' ? '缺貨' : hmBack(o) ? '好賣+退件' : ok(o) && o.shipStatus === '未匯入' && moneyBad(o) ? '取貨金額要填'
    : mismatch(o) || storeBad(o) ? '門市不對' : o.sourceMissing === '是' ? '表單裡不見了' : o.changed === '是' ? '表單有改' : '電話不對');
  const tally = (os, fn) => { const m = new Map(); os.forEach((o) => m.set(fn(o), (m.get(fn(o)) || 0) + 1)); return Array.from(m).sort((a, b) => b[1] - a[1]); };
  const daysFrom = (d) => GB.ship.gap(String(d).slice(0, 10), GB.ship.today());

  /**
   * 每個區塊現在要做的事。items＝[{ hot, tag, text, verb, go }]；沒事的區塊是空的
   * hot＝今天要做；rank 小的先做：0 過期、1 訂單卡住、2 今天到期、3 客人等太久（訊息過 1 天、對帳過 3 天）
   */
  function homeBlocks() {
    const live = mine().filter((o) => !closed(o));
    const due = dueItems();
    const dueOf = (batch) => due.filter((x) => !!x.batch === batch).map((x) => ({ hot: !x.soon, rank: x.late ? 0 : 2, tag: x.when, text: x.text, verb: x.verb, go: x.go }));
    const say = (text, go2) => ({ text, go: go2 });
    const blocks = [];

    const stuck = live.filter(STAGE.todo);
    const sync = syncProblems();
    const bk = backupTrouble(BK.health);
    const hot = [];
    if (sync.length) hot.push({ hot: true, rank: 1, tag: '暫停更新', text: sync.map((r) => r.productName).join('、') + ' 的表單有問題', verb: '看怎麼處理', go: () => go('todo') });
    if (stuck.length) hot.push({ hot: true, rank: 1, tag: '卡住了', text: tally(stuck, todoWhy).map(([k, n]) => k + '\u00A0' + n + '\u00A0筆').join('、'), verb: '處理這 ' + stuck.length + ' 筆', go: () => go('todo') });
    if (bk) hot.push({ hot: true, rank: 1, tag: '備份', text: bk[0], verb: '看備份', go: () => openBackup() });
    const gateBad = S.gate && S.gate.bad.length;
    if (gateBad) hot.push({ hot: true, rank: 1, tag: '通關碼', text: S.gate.on && live.some(codeWait) ? '還沒設定好，客人會卡住' : '還沒設定好', verb: '看要填什麼', go: () => go('store') });
    if (hot.length) blocks.push({ k: 'todo', n: '!', name: '要處理', items: hot }); // 沒有就不用出現

    const pay = live.filter(STAGE.pay);
    const said = pay.filter((o) => o.payStatus === '待對帳'); // 填了匯款資料、真的可以對的；沒匯款的另外寫
    const old = said.filter(dayOf).sort(byTime)[0];
    const payWait = old ? daysFrom(dayOf(old)) : 0;
    if (!codGroup(S.product)) blocks.push({ k: 'pay', n: '1', name: '對帳', go: () => go('pay'), items: !pay.length ? []
      : payWait >= 3 ? [{ hot: true, rank: 3, tag: '等了 ' + payWait + ' 天', text: said.length + ' 筆還沒對帳', verb: '去對帳', go: () => go('pay') }]
        : [say([said.length ? said.length + ' 筆等你對帳' : '', pay.length > said.length ? pay.length - said.length + ' 筆還沒匯款' : ''].filter(Boolean).join('・'), () => go('pay'))] });

    const st = live.filter(STAGE.store);
    const wrong = st.filter((o) => storeBad(o) || phoneBad(o)).length;
    blocks.push({ k: 'store', n: '2', name: '門市', go: () => go('store'), items: st.length ? [say(wrong ? wrong + ' 筆填錯了，請他們改' : live.some(codeWait) ? live.filter(codeWait).length + ' 筆還沒輸入社群通關碼' : st.length + ' 筆等客人填，可以貼提醒', () => go('store'))] : [] });

    const bt = dueOf(true);
    const open = live.filter(S.plans ? toShip : STAGE.batch);
    const next = S.plans ? open.map((o) => (S.plans[o.product] || {}).batchOn).filter((d) => d && d >= GB.ship.today()).sort()[0] : '';
    if (!bt.length && open.length) bt.push(say(!S.plans ? open.length + ' 筆可以分批' : next ? '最近的一團 ' + GB.ship.md(next) + ' 分批'
      : open.some((o) => !S.plans[o.product]) ? '還沒選寄出日，商品到了再選' : open.length + ' 筆還沒排，有人回覆就能再排', () => go('batch'))); // 分批那天過了、批次也排好了，剩沒回覆的
    const wish = hasWish() ? live.filter(wishWait).length : 0;
    if (wish) bt.push(say(wish + ' 筆有特別要求，先選怎麼寄', () => go('wish')));
    blocks.push({ k: 'batch', n: '3', name: '分批', go: () => go('batch'), items: bt });

    const packs = live.filter(STAGE.ship);
    const sh = dueOf(false);
    const later = hasWish() ? live.filter(wishLate).length : 0;
    if (later) sh.unshift({ hot: sh.some((x) => x.hot), rank: 2, tag: '寄出前先看', text: later + ' 筆分批後才說要併單、面交', verb: '看是哪幾筆', go: () => go('wish') });
    if (!sh.length && packs.length) { // 還不急的，說最近的一批哪天寄
      const near = batches((x) => !isDone(x)).map((x) => [batchDay(liveOf(x.os)), x.b]).filter(([d]) => d).sort((p, q) => p[0].ship.localeCompare(q[0].ship))[0];
      sh.push(say(near ? '第 ' + near[1] + ' 批 ' + GB.ship.md(near[0].ship) + ' 寄' : packs.length + ' 筆在批次裡', () => go('ship')));
    }
    blocks.push({ k: 'ship', n: '4', name: '出貨', go: () => go('ship'), items: sh });

    const ask = threads('待回覆');
    const doing = threads('處理中').length;
    const wait = ask.length ? Math.max(...ask.map((o) => daysFrom(lastTalk(o).t))) : 0;
    blocks.push({ k: 'msg', n: '💬', name: '訊息', go: () => openInbox(), items: wait >= 1 ? [{ hot: true, rank: 3, tag: '等了 ' + wait + ' 天', text: ask.length + ' 則等你回', verb: '去回訊息', go: () => openInbox() }]
      : ask.length ? [say(ask.length + ' 則等你回', () => openInbox())] : doing ? [say('處理中 ' + doing + ' 則', () => openInbox())] : [] });

    const stale = S.board ? bdGroups().filter((p) => (!S.product || p.code === S.product) && bdStale(p)) : [];
    if (stale.length) blocks.push({ k: 'board', n: '📅', name: '各團進度', items: [say(stale.map((p) => p.name).join('、') + '：' + (stale.length > 1 ? '該更新了' : bdStale(stale[0])), () => go('board'))] });

    const meet = hasWish() ? live.filter(STAGE.meet).length : 0;
    if (meet) blocks.push({ k: 'meet', n: '🤝', name: '面交', items: [say(meet + ' 筆，和他們約時間', () => go('meet'))] });
    return blocks;
  }
  const isHot = (b) => b.items.some((x) => x.hot);

  /** 今天要做的放上面，一件一格：第一件最大、直接給按鈕。有空再做的在下面，一件一行；沒事的區塊打勾 */
  function viewHome() {
    const all = homeBlocks();
    const each = (want) => [].concat(...all.map((b) => b.items.filter((x) => !!x.hot === want).map((x) => ({ b, x }))));
    const hot = each(true).sort((p, q) => p.x.rank - q.x.rank);
    const calm = each(false);
    const none = all.filter((b) => !b.items.length);
    const play = GB.once('home'); // 動畫只在打開時播一次（104 卡片依序浮現）
    const num = (b) => h('span', { class: 'tb-n tb-' + b.k, 'aria-hidden': 'true' }, b.n);

    body.appendChild(hot.length ? h('h1', { class: 'tb-t' }, '今天先做 ', h('span', { class: 'hl' + play }, hot.length + ' 件'))
      : h('div', { class: 'tb-done' }, GB.doneMark(play), h('h1', { class: 'tb-t' }, '今天沒有急的事')));

    hot.forEach(({ b, x }, i) => {
      const at = { style: '--i:' + i, class: 'card tb' + (i ? '' : ' first') + play };
      body.appendChild(i ? h('button', Object.assign({ type: 'button', onclick: x.go }, at),
        num(b), h('span', { class: 'grow' }, h('span', { class: 'tb-k' }, h('b', null, b.name), h('span', { class: 'pill red' }, x.tag)), h('span', { class: 'tb-x' }, x.text)), h('span', { 'aria-hidden': 'true' }, '›'))
        : h('section', Object.assign({ 'aria-label': '先做這個' }, at),
          h('div', { class: 'tb-k' }, num(b), h('b', null, b.name), h('span', { class: 'pill red' }, x.tag), h('span', { class: 'tb-1st' }, '先做這個')),
          h('p', null, x.text),
          h('button', { class: 'btn go big full cue' + play, type: 'button', onclick: x.go }, (x.verb || '去看看') + ' ›')));
    });

    body.appendChild(h('section', { class: 'tb-calm' + play, style: '--i:' + hot.length },
      hot.length ? h('h2', null, '有空再做') : null,
      h('div', { class: 'card' },
        calm.map(({ b, x }) => h('button', { class: 'tb-r', type: 'button', onclick: x.go }, num(b), h('b', null, b.name), h('span', { class: 'grow' }, x.tag ? x.tag + '・' + x.text : x.text), h('span', { 'aria-hidden': 'true' }, '›'))),
        none.map((b) => h('button', { class: 'tb-r none', type: 'button', onclick: b.go }, num(b), h('b', null, b.name), h('span', { class: 'grow' }, '沒有要做的'), h('span', { class: 'tb-ok', 'aria-hidden': 'true' }, '✓'))))));
  }

  /** 步驟列：今天 → 對帳 → 門市 → 分批 → 出貨。有急事的那一步亮紅點 */
  function stepBar(count) {
    const blocks = homeBlocks();
    const hot = (k) => blocks.some((b) => b.k === k && isHot(b));
    const n = blocks.reduce((t, b) => t + b.items.filter((x) => x.hot).length, 0);
    const tile = (view, no, t, c) => h('button', { class: 'step' + (S.view === view ? ' on' : '') + (c ? '' : ' zero'), type: 'button', 'data-k': view, 'aria-current': S.view === view ? 'page' : null, onclick: () => go(view) },
      h('span', { class: 'tb-n tb-' + view, 'aria-hidden': 'true' }, no), h('span', { class: 't' }, t), h('span', { class: 'c' }, c),
      view !== 'home' && hot(view) ? h('span', { class: 'dot', role: 'img', 'aria-label': '今天要做' }) : null);
    return h('nav', { class: 'steps', 'aria-label': '步驟' },
      tile('home', '‹', '今天', n),
      tile('pay', '1', '對帳', count(STAGE.pay)), tile('store', '2', '門市', count(STAGE.store)),
      tile('batch', '3', '分批', count(STAGE.batch)), tile('ship', '4', '出貨', count(STAGE.ship)));
  }

  /** 找人常用，放外面；其他不常用的收進「更多」，正在看的那一頁會自己打開 */
  function toolBox(all) {
    const inside = S.view === 'filter' || S.view === 'closed';
    const open = S.more || inside;
    const tool = (text, view, fn) => h('button', { class: 'btn' + (view && S.view === view ? ' on' : ''), type: 'button', onclick: fn || (() => go(view)) }, text);
    const panel = open ? h('div', { class: 'more-box', id: 'more-box' },
      tool('💬 訊息', '', () => openInbox()),
      S.board ? tool('📅 各團進度', 'board') : null,
      hasWish() ? tool('📌 要先看的', 'wish') : null,
      hasWish() && all.some(isMeet) ? tool('🤝 面交', 'meet') : null,
      tool('🔎 備註・多匯・少匯', 'filter'),
      tool('🚫 已取消（' + all.filter(closed).length + '）', 'closed'),
      tool('➕ 補單', '', () => openAdd()),
      tool('📜 更動紀錄', '', () => { LOG.key = null; go('log'); }),
      BK.health ? tool('💾 備份', '', () => openBackup()) : null,
      roleOf(S.user) === '系統管理者' ? tool('🧹 清除測試團', '', () => openClear()) : null) : null;
    return h('div', { class: 'findall' },
      tool('👤 找人・看他的全部訂單', 'all'),
      h('button', { class: 'btn more-btn', type: 'button', 'aria-expanded': String(!!open), 'aria-controls': 'more-box', onclick: () => {
        if (inside) { S.more = false; go('home'); return; }
        S.more = !S.more; render(); $('.more-btn').focus({ preventScroll: true }); // 畫面重畫了，焦點放回來
      } }, open ? '收起 ▴' : '更多 ▾'), panel);
  }

  function go(view) { S.view = view; S.limit = PAGE; render(); window.scrollTo(0, 0); }

  function searchBox(view) {
    const ph = { pay: '輸入後五碼或脆／LINE 帳號', store: '姓名、電話或脆帳號', batch: '姓名、電話、店號或店名', ship: '姓名、序號、好賣+訂單編號或寄件編號', all: '姓名、電話、後五碼、脆帳號或 Email', wish: '姓名、電話、訂單編號或備註', meet: '姓名、電話或脆帳號', filter: '姓名、後五碼、電話或備註裡的字', closed: '姓名、電話、後五碼或脆帳號', msg: '姓名、訂單編號或訊息', log: '姓名、訂單編號、日期或內容' }[view];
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
    return [o.payLast5, o.name, o.phone, o.email, o.rawEmail, o.orderId, o.social, o.store, o.haomaiNo, o.storeCode, o.storeName, o.shipNo, seqLabel(o), o.join, S.view === 'filter' ? o.noteInternal + ' ' + o.noteCustomer + ' ' + o.buyerNote : ''].join(' ').toLowerCase().includes(q);
  }

  function renderBody() {
    if (!body) return;
    if (S.view === 'backup' || S.view === 'clear') { render(); return; }
    WX = GS = null;
    clear(body);
    // 重新算上方數字
    const all = mine();
    const live = all.filter((o) => !closed(o));
    root.querySelectorAll('.step').forEach((el) => { // 打字搜尋時只更新數字；紅點和「今天」的件數，整頁重畫時才算
      const fn = STAGE[el.dataset.k];
      if (!fn) return;
      const n = live.filter(fn).length;
      el.querySelector('.c').textContent = n;
      el.classList.toggle('zero', !n);
    });
    PID = personIds();
    SAME = new Map();
    S.rows.forEach((o) => { if (!closed(o)) { const k = PID.get(o.orderId) + '|' + o.product; SAME.set(k, (SAME.get(k) || 0) + 1); } });
    ({ home: viewHome, pay: viewPay, store: viewStore, batch: viewBatch, ship: viewShip, all: viewAll, wish: viewWish, meet: viewMeet, todo: viewTodo, closed: viewClosed, filter: viewFilter, msg: viewMsg, log: viewLog, board: viewBoard })[S.view]();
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
    S.odd = false; // 之前只看「不是 Gmail」的話，會找不到這個人
    go('all');
  }

  const otherIds = (o) => o.join.split('+').filter((id) => id !== o.orderId).join('、');
  // ---------- 訂單卡片 ----------
  function card(o, opt) {
    const q = S.q[S.view].trim();
    if (cod(o) && opt.key === 'last5') opt = Object.assign({}, opt, { key: 'name' }); // 取貨付款沒有後五碼
    let key;
    if (opt.key === 'last5') {
      key = o.payLast5 ? h('div', { class: 'key mono' }, hl(o.payLast5, q)) : h('div', { class: 'key none' }, '沒填後五碼');
    } else if (opt.key === 'haomai') {
      key = h('div', { class: 'key mono' }, hl(o.haomaiNo, q));
    } else if (opt.key === 'seq') {
      key = h('div', { class: 'key name' }, h('span', { class: 'seq mono' }, seqLabel(o)), ' ', hl(o.name || '（沒填姓名）', q));
    } else {
      key = h('div', { class: 'key name' }, hl(o.name || '（沒填姓名）', q));
    }
    const what = [S.product ? '' : pname(o.product), inPack(o).map((x) => [x.variant, x.qty > 1 || o.also ? '×' + x.qty : ''].filter(Boolean).join(' ')).join(' ＋ ')].filter(Boolean).join(' ');
    const who = [o.name, o.social ? socialTag(o.social) : ''].filter(Boolean).join(' ');
    const info = opt.key === 'last5' || opt.key === 'haomai'
      ? [who, what]
      : opt.key === 'seq' ? [String(o.phone || '').replace(/\D/g, '').slice(-3) ? '末 3 碼 ' + String(o.phone).replace(/\D/g, '').slice(-3) : '', what]
      : [o.social ? socialTag(o.social) : o.phone, what, opt.key === 'name+5' && o.payLast5 ? '後五碼 ' + o.payLast5 : '', o.haomaiNo ? '好賣+訂單 ' + o.haomaiNo : '', o.shipNo ? '寄件編號 ' + o.shipNo : ''];
    if (dateUI && timeText(o)) info.push('下單 ' + timeText(o));
    const payView = opt.key === 'last5' && o.expected !== '' && o.expected !== undefined;
    const flags = (opt.flags || []).slice();
    if (payView && String(o.amountCheck).indexOf('不符') === 0) flags.push(h('span', { class: 'pill red' }, '他填 ' + money(o.payAmount)));
    const ms = stateOf(o);
    if (ms === '待回覆' || ms === '處理中') flags.push(h('button', { class: 'pill same' + (ms === '待回覆' ? ' b' : ''), type: 'button', onclick: () => openInbox(o.orderId) }, '💬 ' + (ms === '待回覆' ? '等你回覆' : '訊息處理中') + ' ›'));
    if (o.origin === '補單') flags.push(h('span', { class: 'pill gray' }, '補單'));
    if (isMeet(o) && !flags.some((x) => /面交/.test(x.textContent))) flags.push(h('span', { class: 'pill o' }, '面交'));
    if (editedList(o).length) flags.push(h('span', { class: 'pill gray' }, '改過單'));
    const same = sameCount(o);
    if (o.join) flags.push(h('span', { class: 'pill o' }, o.also ? (1 + o.also.length) + ' 筆裝同一包' : '和 ' + otherIds(o) + ' 裝同一包'));
    else if (same > 1) flags.push(h('button', { class: 'pill o same', type: 'button', onclick: () => showPerson(o) }, '同團共 ' + same + ' 筆 ›'));
    return h('div', { class: 'card oc' + (opt.dim ? ' dim' : '') },
      h('div', { class: 'top' }, key, h('div', { class: 'amt' }, payView ? [h('span', { class: 'amt-tag' }, '應匯'), money(o.expected)] : cod(o) && !closed(o) ? [h('span', { class: 'amt-tag' }, isMeet(o) ? '見面收' : '取貨付'), codTotal(o)] : money(inPack(o).reduce((n, x) => n + (Number(x.amount) || 0), 0)))),
      h('div', { class: 'info' }, hl(info.filter(Boolean).join('・'), q)),
      flags.length ? h('div', { class: 'flags' }, flags) : null,
      payView && o.payRaw ? h('div', { class: 'fine raw' }, o.payRaw) : null,
      opt.said ? inPack(o).map(saidBox) : inPack(o).filter((x) => x.buyerNote).map((x) => h('div', { class: 'fine raw' }, '💬 ' + (o.also ? x.orderId + ' ' : '') + '他的備註：', hl(x.buyerNote, S.view === 'filter' ? q : ''))),
      o.noteInternal && opt.showInternal ? h('div', { class: 'note internal' }, h('b', null, '🔒 自己的備註：'), o.noteInternal) : null,
      o.noteCustomer && opt.showNote ? h('div', { class: 'note' }, opt.showInternal ? h('b', null, '💬 給消費者的話：') : null, o.noteCustomer) : null,
      opt.showStore && o.storeCode ? h('div', { class: 'fine' }, '📍 ' + storeLabel(o)) : null,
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
  function pick(fn, anyDate) {
    const q = S.q[S.view];
    return mine().filter((o) => !closed(o) && fn(o) && matches(o, q) && (anyDate || !dateUI || inDates(o))).sort(byTime);
  }

  // ---------- 📅 依下單日期篩選 ----------
  const dayOf = (o) => (String(o.formTime || '').match(/^\d{4}-\d{2}-\d{2}/) || [''])[0];
  const dayText = (d) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
  const timeText = (o) => (dayOf(o) ? dayText(dayOf(o)) + ' ' + String(o.formTime).slice(11, 16) : '');
  // 從、到填反了也照樣找得到
  const dateRange = () => (S.from && S.to && S.from > S.to ? [S.to, S.from] : [S.from, S.to]);
  function inDates(o) {
    const [a, b] = dateRange();
    if (!a && !b) return true;
    const d = dayOf(o);
    return !!d && (!a || d >= a) && (!b || d <= b);
  }
  function rangeText() {
    const [a, b] = dateRange();
    if (!a && !b) return '';
    return a === b ? dayText(a) : (a ? dayText(a) : '最早') + '～' + (b ? dayText(b) : '最新');
  }
  function setDates(from, to) { S.from = from; S.to = to; S.limit = PAGE; renderBody(); }
  function dateBox() {
    const input = (key, label) => h('input', {
      type: 'date', value: S[key], 'aria-label': label,
      onchange: (e) => setDates(key === 'from' ? e.target.value : S.from, key === 'to' ? e.target.value : S.to),
    });
    const ui = { days: h('div', { class: 'prod-tabs day-tabs', role: 'group', 'aria-label': '選一天' }), from: input('from', '下單日期從'), to: input('to', '下單日期到') };
    ui.el = h('div', { class: 'datebox' },
      h('div', { class: 'date-t' }, '📅 下單日期'),
      ui.days,
      h('div', { class: 'date-range' }, h('label', null, '從', ui.from), h('label', null, '到', ui.to)));
    return ui;
  }
  /** 每天一顆按鈕，數字是那天還有幾筆；fn＝目前這頁列出來的訂單 */
  function refreshDates(fn) {
    if (!dateUI) return;
    const rows = pick(fn, true);
    const days = new Map();
    rows.forEach((o) => { const d = dayOf(o); if (d) days.set(d, (days.get(d) || 0) + 1); });
    const one = S.from && S.from === S.to ? S.from : '';
    if (one && !days.has(one)) days.set(one, 0); // 那天對完了，按鈕還留著
    const left = dateUI.days.scrollLeft;
    clear(dateUI.days);
    const btn = (on, text, go) => dateUI.days.appendChild(h('button', { type: 'button', class: on ? 'on' : '', 'aria-pressed': on ? 'true' : 'false', onclick: go }, text));
    btn(!S.from && !S.to, '全部（' + rows.length + '）', () => setDates('', ''));
    Array.from(days.keys()).sort().forEach((d) => btn(d === one, dayText(d) + '（' + days.get(d) + '）', () => setDates(d, d)));
    dateUI.days.scrollLeft = left;
    // 對完一筆整頁會重畫：選到的那天捲回看得到的地方
    const on = dateUI.days.querySelector('.on');
    if (on) {
      const box = dateUI.days.getBoundingClientRect();
      const r = on.getBoundingClientRect();
      if (r.left < box.left || r.right > box.right) dateUI.days.scrollLeft += r.left - box.left - (box.width - r.width) / 2;
    }
    if (dateUI.from.value !== S.from) dateUI.from.value = S.from;
    if (dateUI.to.value !== S.to) dateUI.to.value = S.to;
  }
  /** 選了日期時找不到：告訴團主其他日期有沒有，免得以為沒這筆 */
  function emptyInDates(fn, q, doneMsg) {
    const other = pick(fn, true).length;
    return [q ? rangeText() + ' 找不到「' + q + '」' : doneMsg,
      other ? h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn', type: 'button', onclick: () => setDates('', '') }, '其他日期有 ' + other + ' 筆，看全部日期')) : null];
  }

  // ---------- 已取消／已退款 ----------
  // 最近取消的排前面；可以恢復（有後五碼回到待對帳，沒有就回到沒填後五碼；取貨付款的回到下單成功），或標成已退款
  function viewClosed() {
    const q = S.q.closed;
    const rows = mine().filter((o) => closed(o) && matches(o, q))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const nc = rows.filter((o) => o.payStatus === '已取消').length;
    if (rows.length) body.appendChild(h('div', { class: 'count-line' }, '已取消 ' + nc + ' 筆・已退款 ' + (rows.length - nc) + ' 筆'));
    const back = (o) => (cod(o) ? '下單成功' : o.payLast5 ? '待對帳' : '未匯款');
    list(rows, (o) => ({
      key: 'name', dim: true, showNote: true,
      flags: [h('span', { class: 'pill gray' }, o.payStatus), o.updatedAt ? h('span', { class: 'fine' }, String(o.updatedAt).slice(0, 16)) : null].filter(Boolean),
      actions: o.payStatus === '已取消'
        ? [['恢復訂單', 'sm', () => act(o, { payStatus: back(o) }, (o.name || o.orderId) + ' 已恢復，回到' + (back(o) === '未匯款' ? '沒填後五碼' : back(o)))],
          ['已退款', 'sm', () => act(o, { payStatus: '已退款' }, (o.name || o.orderId) + ' 標成已退款')]]
        : [['改回已取消', 'sm', () => act(o, { payStatus: '已取消' }, (o.name || o.orderId) + ' 改回已取消')]],
    }), q ? '找不到「' + q + '」' : '沒有取消的訂單');
  }

  // ---------- 🔎 篩選：有寫備註（團主寫的：自己的備註、給消費者的話）／系統試算多匯／系統試算少匯 ----------
  // 系統試算＝消費者在表單填的匯款金額 − 應匯金額（後端存在「金額比對」：「不符（多 16）」「不符（少 50）」）
  function payDiff(o) {
    const m = String(o.amountCheck || '').match(/不符（(多|少)\s*(\d+)）/);
    if (m) return (m[1] === '多' ? 1 : -1) * Number(m[2]);
    if (o.amountCheck) return 0; // 相符、未填、無應付金額
    const pay = Number(o.payAmount);
    const exp = Number(o.expected !== '' && o.expected !== undefined ? o.expected : o.amount);
    return o.payAmount === '' || o.payAmount === undefined || !isFinite(pay) || !isFinite(exp) ? 0 : pay - exp;
  }
  // 還要退他多少：多匯的扣掉已經抵的 21（合成一包、面交時，沒先扣的 21 不用再收）
  const backOf = (o) => inPack(o).reduce((n, x) => n + GB.pile.extra(mates(x), x, Math.max(0, payDiff(x)), hmItem()), 0);
  const FILTERS = [
    { k: 'buyer', t: '客人有寫備註', fn: (o) => !!String(o.buyerNote || '').trim(), empty: '沒有客人寫備註' },
    { k: 'note', t: '你有寫備註', fn: (o) => !!(String(o.noteInternal || '').trim() || String(o.noteCustomer || '').trim()), empty: '沒有寫了備註的訂單（自己的備註、給消費者的話）' },
    { k: 'over', t: '多匯', fn: (o) => payDiff(o) > 0 && backOf(o) > 0, empty: '沒有多匯的訂單' },
    { k: 'under', t: '少匯', fn: (o) => payDiff(o) < 0, empty: '沒有少匯的訂單' },
  ];
  function viewFilter() {
    const f = FILTERS.find((x) => x.k === S.filter) || FILTERS[0];
    const isPay = f.k === 'over' || f.k === 'under';
    if (filterBar) {
      clear(filterBar);
      FILTERS.forEach((x) => filterBar.appendChild(h('button', {
        class: x.k === f.k ? 'on' : '', role: 'tab', 'aria-selected': x.k === f.k ? 'true' : 'false',
        onclick: () => { S.filter = x.k; S.limit = PAGE; renderBody(); },
      }, x.t + '（' + pick(x.fn).length + '）')));
    }
    const rows = pick(f.fn);
    const q = S.q.filter.trim();
    refreshDates(f.fn);
    if (rows.length) {
      const sum = rows.reduce((t, o) => t + (f.k === 'over' ? backOf(o) : Math.abs(payDiff(o))), 0);
      body.appendChild(h('div', { class: 'count-line' }, (rangeText() ? rangeText() + ' 下單：' : '') + rows.length + ' 筆' + (!isPay ? '' : '・合計' + (f.k === 'over' ? '多匯 ' : '少匯 ') + money(sum)) + '（不含已取消）'));
      if (isPay) body.appendChild(h('p', { class: 'fine pad' }, '用消費者在表單填的匯款金額和系統算的應匯金額比對；他填錯數字也會出現在這裡，請以銀行入帳為準。'));
    }
    list(rows, (o) => {
      const d = payDiff(o);
      const [st, sc] = stageText(o);
      const flags = [h('span', { class: 'pill ' + sc }, st)];
      if (d) flags.push(h('span', { class: 'pill ' + (d < 0 ? 'red' : backOf(o) ? 'o' : 'gray') }, (d > 0 ? '多匯 ' : '少匯 ') + money(Math.abs(d)) + (d > 0 && backOf(o) < d ? '（抵掉 ' + (d - backOf(o)) + '）' : '')));
      return {
        key: 'last5', flags, showNote: true, showInternal: true,
        actions: o.payStatus === '待對帳' ? [
          ['✓ 對到了', 'go', () => act(o, { payStatus: '下單成功' }, (o.name || o.orderId) + ' 下單成功')],
          ['金額不對', 'sm', () => act(o, { payStatus: '金額有誤' }, (o.name || o.orderId) + ' 移到「要處理」')],
        ] : [],
      };
    }, rangeText() ? emptyInDates(f.fn, q, rangeText() + ' ' + f.empty) : q ? '找不到「' + q + '」' : f.empty);
    if (rows.length && !GB.DEMO_USER) body.appendChild(h('button', { class: 'btn ghost showmore', onclick: () => exportCsv(rows) }, '⬇ 下載 Excel（' + rows.length + ' 筆）'));
  }

  // ---------- 📌 要先看的：備註或留言提到併單、面交，剛好多匯 21，同一個人下兩筆 → 選好怎麼寄才能分批 ----------
  const WHY = { note: '備註有要求', own: '你的備註有寫', msg: '留言有要求', same: '同團下了兩筆以上', maybe: '可能是同一人' };
  const isCut = (o) => !cod(o) && (o.noCut === '是' || !!o.join || isMeet(o) ? o.noCut === '是' : GB.wish.cut(o, hmItem())); // 這筆沒先扣 21：還沒選過的照匯款金額先勾好
  /** 送出時附上「畫面上看到的備註和留言」：他剛好又改、又留言的話，後端才知道團主還沒看過新的 */
  const seenOf = (os) => Object.fromEntries(os.map((o) => [o.orderId, { note: String(o.buyerNote || '').trim(), own: GB.wish.own(o), msgs: wx().msgs.get(o.orderId) || 0 }]));
  /** 這樣寄要收多少、另外退多少。how：pack 裝同一包、meet 面交、send 分開寄 */
  function billOf(os, cuts, how) {
    const item = hmItem();
    const xs = os.map((o) => Object.assign({}, o, { deliver: how === 'meet' ? '面交' : '', noCut: how !== 'send' && cuts.includes(o.orderId) ? '是' : '' }));
    const sets = how === 'send' ? xs.map((x) => [x]) : [xs];
    const left = new Map();
    sets.forEach((g) => g.forEach((x) => left.set(x.orderId, GB.pile.extra(g, x, Math.max(0, payDiff(x)), item))));
    const sum = (list, fn) => list.reduce((n, x) => n + fn(x), 0);
    const packs = new Map();
    os.forEach((o) => { const k = o.join || o.orderId; if (!packs.has(k)) packs.set(k, []); packs.get(k).push(o); });
    // 退款是團主自己填的（和系統算的不一樣）：照他填的
    const back = sum(Array.from(packs.values()), (g) => { const r = sum(g, refundOf); return r && r !== sum(g, (o) => GB.pile.extra(mates(o), o, Math.max(0, payDiff(o)), item)) ? r : sum(g, (o) => left.get(o.orderId)); });
    // null＝取貨付款，但金額看不懂，還不知道要收多少
    return { pay: sets.map((g) => { const n = GB.pile.due(g, item); return !n && cod(g[0]) ? null : n + (how === 'meet' ? 0 : hmShip()); }), back };
  }
  const NO_MONEY = '取貨金額看不懂，先改單';
  let wishBusy = false;
  /** 存「怎麼寄」。os＝會動到的訂單；undo＝復原時要送的 [動作, 內容]，連同被拿掉的退款一起放回去 */
  async function sendWish(call, os, msg, undo) {
    if (wishBusy) return false;
    wishBusy = true;
    body.querySelectorAll('.wish button, .wish input').forEach((x) => { x.disabled = true; });
    const was = os.map((o) => [o.orderId, String(o.refund || '')]);
    let done = false;
    try {
      const res = await GB.api(call[0], call[1]);
      applyRows(res.rows);
      done = true;
      render();
      toast(msg, false, undo ? { label: '復原', fn: async () => {
        if (!(await sendWish(undo, os, '已復原'))) return;
        await save(was.filter(([id, v]) => String(get(id).refund || '') !== v).map(([id, v]) => change(get(id), { refund: v })));
        render();
      } } : undefined);
    } catch (e) {
      toast('沒有存到：' + e.message, true);
      if (e.code === 'CONFLICT' || e.code === 'NOT_FOUND') await loadAll(true); else render();
    }
    wishBusy = false;
    return done;
  }
  const idsOf = (os) => os.map((o) => o.orderId);
  const whoName = (os) => os[0].name || os[0].orderId;
  const setMeet = (os, cuts) => sendWish(['setWish', { act: 'meet', orderIds: idsOf(os), noCut: cuts, seen: seenOf(os) }], os, whoName(os) + ' 面交，在「🤝 面交」', ['setWish', { act: 'clear', orderIds: idsOf(os) }]);
  const setPack = (os, cuts) => sendWish(['joinOrders', { groups: [idsOf(os)], on: true, noCut: cuts, seen: seenOf(os) }], os, whoName(os) + ' 的 ' + os.length + ' 筆裝同一包', ['joinOrders', { groups: [idsOf(os)], on: false }]);
  /** 照常寄：已經合成一包的要先拆開 */
  const setSend = (os) => (os.some((o) => o.join && !o.batch)
    ? sendWish(['joinOrders', { groups: [[os.find((o) => o.join).orderId]], on: false, seen: seenOf(os) }], os, whoName(os) + ' 照常寄', null).then((ok1) => { const left = os.map((o) => get(o.orderId)).filter(wishOpen); return ok1 && left.length ? sendWish(['setWish', { act: 'send', orderIds: idsOf(left), seen: seenOf(left) }], left, whoName(os) + ' 照常寄', null) : ok1; })
    : sendWish(['setWish', { act: 'send', orderIds: idsOf(os), seen: seenOf(os) }], os, whoName(os) + ' 照常寄', ['setWish', { act: 'clear', orderIds: idsOf(os) }]));
  /** 面交的改回寄送 */
  const backToSend = (os) => sendWish(['setWish', { act: 'send', orderIds: idsOf(os), seen: seenOf(os) }], os, whoName(os) + ' 改回寄送' + (os.some((o) => !o.storeCode) ? '，要等他填門市' : ''), ['setWish', { act: 'meet', orderIds: idsOf(os), noCut: idsOf(os.filter(isCut)), seen: seenOf(os) }]);

  /** 他說的話：備註＋提到併單、面交的留言 */
  function saidBox(o) {
    const ms = msgsOf(o.orderId).filter((m) => m.r === '消費者' && GB.wish.word(m.x)).slice(-3);
    return [o.buyerNote ? h('div', { class: 'said' }, h('small', null, '他的備註'), o.buyerNote) : null,
      ms.map((m) => h('button', { class: 'said', type: 'button', onclick: () => openInbox(o.orderId) }, h('small', null, '留言 ' + String(m.t).slice(5, 16) + ' ›'), m.x))];
  }
  const whyPills = (os) => {
    const ks = new Set([].concat(...os.map((o) => GB.wish.why(o, wx()))));
    const over = Array.from(new Set(os.filter((o) => GB.wish.cut(o, hmItem())).map((o) => payDiff(o))));
    return ['note', 'own', 'msg', 'over', 'same', 'maybe'].filter((k) => ks.has(k)).map((k) => h('span', { class: 'pill ' + (k === 'maybe' ? 'gray' : 'o') }, k === 'over' ? '剛好多匯 ' + over.join('、') : WHY[k]));
  };
  /** 同一團、同一個人的放一起（和「同團共 N 筆」一樣用 Email 或手機認人） */
  function byPerson(rows) {
    const m = new Map();
    rows.forEach((o) => { const k = PID.get(o.orderId) + '|' + o.product; if (!m.has(k)) m.set(k, []); m.get(k).push(o); });
    return Array.from(m.values());
  }
  const cutBox = (o, on, fn) => cod(o) ? null : h('label', { class: 'w-cut' }, h('input', { type: 'checkbox', checked: on, onchange: (e) => fn(e.target.checked) }),
    h('span', null, '這筆沒先扣 ' + hmItem(), payDiff(o) > 0 && payDiff(o) < hmItem() ? h('small', null, '只多匯 ' + payDiff(o) + '，勾了少收 ' + (hmItem() - payDiff(o)) + ' 元') : null));

  function wishCard(os) {
    const a = os[0];
    const mates1 = S.rows.filter((o) => PID.get(o.orderId) === PID.get(a.orderId) && o.product === a.product && !closed(o) && o.shipStatus !== '已出貨' && !os.includes(o)).sort(byTime);
    const free = mates1.filter((o) => toShip(o)); // 同一個人的其他筆，已經選過的也能一起重選
    os = os.concat(free).sort(byTime);
    const busy = mates1.filter((o) => !free.includes(o)); // 還沒對帳、已經分批、面交的：這裡不能一起選
    const ps = Array.from(new Set([].concat(...os.map((o) => GB.wish.twins(o, wx(), 'nm|so'))))).map(get).filter((o) => o && PID.get(o.orderId) !== PID.get(a.orderId));
    const cuts = new Set(idsOf(os.filter(isCut)));
    const list = () => Array.from(cuts);
    const no = os.length < 2 ? '' : os.length > 5 ? '一包最多合 5 筆' : cantJoin(os, true);
    const sub = { pack: h('small'), meet: h('small'), send: h('small') };
    const fill = () => {
      ['pack', 'meet', 'send'].forEach((k) => {
        const b = billOf(k === 'meet' ? os.concat(busy.filter((o) => cod(o) && STAGE.meet(o))) : os, list(), k); // 他已經有一筆要面交：見面一次付
        const all = Array.from(new Set(b.pay));
        clear(sub[k]).appendChild(document.createTextNode((k === 'pack' && no ? no : all.includes(null) ? NO_MONEY : (k === 'meet' ? (b.pay[0] ? '見面收 ' : '見面不用收') : os.length > 1 && k === 'send' ? '取貨各付 ' : '取貨付 ') + (k === 'meet' && !b.pay[0] ? '' : all.map(money).join('、')) + (b.back ? '・要退 ' + money(b.back) : ''))));
      });
    };
    fill();
    const btn = (k, label, fn) => h('button', { class: 'btn w-go', type: 'button', disabled: k === 'pack' && !!no, onclick: fn }, h('b', null, label), sub[k]);
    return h('section', { class: 'card wish', 'data-id': a.orderId },
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 'key name' }, a.name || '（沒填姓名）'), h('div', { class: 'fine' }, [S.product ? '' : pname(a.product), a.social ? socialTag(a.social) : ''].filter(Boolean).join('・'))),
        h('button', { class: 'btn sm', type: 'button', onclick: () => showPerson(a) }, '看他的訂單')),
      h('div', { class: 'flags' }, whyPills(os)),
      os.map((o) => h('div', { class: 'w-one' },
        h('button', { class: 'w-id', type: 'button', onclick: () => openDetail(o.orderId) }, h('b', { class: 'mono' }, o.orderId), ' ' + GB.pile.one(o) + ' ›'),
        h('div', { class: 'fine' }, [(cod(o) ? '取貨付款，應收 ' : '應匯 ') + (cod(o) && !GB.pile.codMoney(o) ? '還不知道' : money(o.expected)), o.payAmount === '' ? '' : '他匯 ' + money(o.payAmount), GB.wish.seen(o, wx()) ? '上次選：' + GB.wish.seen(o, wx()) : ''].filter(Boolean).join('・')),
        saidBox(o),
        o.noteInternal ? h('div', { class: 'note internal' }, h('b', null, '🔒 自己的備註：'), o.noteInternal) : null,
        cutBox(o, cuts.has(o.orderId), (v) => { if (v) cuts.add(o.orderId); else cuts.delete(o.orderId); fill(); }))),
      busy.length ? h('p', { class: 'fine' }, '同團還有：' + busy.map((o) => o.orderId + '（' + stageText(o)[0] + '）').join('、') + '。要裝同一包，' + [busy.some((o) => o.batch) ? '已經分批的要先移出那一批' : '', busy.some(isMeet) ? '面交的要先改回寄送' : '', busy.some((o) => !ok(o)) ? '等都對好帳再選' : ''].filter(Boolean).join('，') + '。') : null,
      ps.length ? h('p', { class: 'fine' }, '可能是同一人：' + ps.map((o) => o.orderId + ' ' + (o.name || '')).join('、') + '（姓名或社群帳號一樣，手機和 Email 都不同）。問過本人是同一個人，先用「改單」把手機改成一樣，就能裝同一包。') : null,
      h('div', { class: 'w-acts' },
        os.length > 1 ? btn('pack', '裝同一包', () => setPack(os, list())) : null,
        btn('meet', '面交', () => setMeet(os, list())),
        btn('send', os.length > 1 ? '分開寄' : '照常寄', () => setSend(os))));
  }
  function viewWish() {
    if (!hasWish()) { body.appendChild(h('p', { class: 'card' }, '後端還沒更新，這個功能暫時不能用')); return; }
    const q = S.q.wish.trim();
    const hit = (o) => matches(o, q) || String(o.buyerNote).includes(q) || String(o.noteInternal).includes(q);
    const all = mine().filter((o) => !closed(o) && o.shipStatus !== '已出貨').sort(byTime);
    const now = byPerson(all.filter(wishWait)).filter((os) => os.some(hit));
    body.appendChild(h('p', { class: 'fine pad' }, '客人備註、留言或你自己的備註提到併單、面交、追加，剛好多匯 ' + hmItem() + '，或同團下了兩筆的人。每筆選好怎麼寄才能分批，其他人照常。'));
    now.slice(0, S.limit).forEach((os) => body.appendChild(wishCard(os)));
    if (now.length > S.limit) body.appendChild(h('button', { class: 'btn showmore', onclick: () => { S.limit += PAGE; renderBody(); } }, '再看 ' + Math.min(PAGE, now.length - S.limit) + ' 人'));
    if (!now.length) body.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, q ? '找不到「' + q + '」' : '都選好了')));
    const rest = all.filter(hit);
    const flag = (o, ...more1) => more1.concat(whyPills([o]));
    more('已經分批才看到的', rest.filter(wishLate), (o) => ({ key: 'seq', flags: flag(o), said: true, showInternal: true, actions: [['看過了，照常寄', 'sm', () => setSend(mates(o))]] }), true);
    more('還沒對帳的，對好帳再選', rest.filter((o) => !o.batch && !ok(o) && wishOpen(o)), (o) => ({ key: 'name+5', said: true, showInternal: true, flags: flag(o, h('span', { class: 'pill ' + stageText(o)[1] }, stageText(o)[0])) }));
    more('已經選好的', rest.filter((o) => toShip(o) && !wishOpen(o) && GB.wish.seen(o, wx())), (o) => ({ key: 'name', said: true, showInternal: true, flags: [h('span', { class: 'pill green' }, '選了：' + GB.wish.seen(o, wx()))],
      actions: [['重選', 'sm', () => sendWish(['setWish', { act: 'clear', orderIds: [o.orderId] }], mates(o), whoName([o]) + ' 回到上面重選', null)]] }));
    more('其他有寫備註的，不影響分批', rest.filter((o) => (String(o.buyerNote || '').trim() || String(o.noteInternal || '').replace(HM_BACK, '').trim()) && !GB.wish.word(o.buyerNote) && !GB.wish.own(o) && !wishOpen(o)), (o) => ({ key: 'name', showInternal: true, flags: [h('span', { class: 'pill ' + stageText(o)[1] }, stageText(o)[0])] }));
  }

  // ---------- 🤝 面交：不寄，不用門市、不用核對手機、不進好賣+ ----------
  function meetCard(os, done) {
    const a = os[0];
    const cuts = idsOf(os.filter(isCut));
    const b = billOf(os, cuts, 'meet');
    const act1 = (act, msg, undo) => sendWish(['setWish', { act, orderIds: idsOf(os) }], os, msg, ['setWish', { act: undo, orderIds: idsOf(os) }]);
    const tel = GB.normPhone(a.phone);
    return h('section', { class: 'card wish' + (done ? ' dim' : ''), 'data-id': a.orderId },
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 'key name' }, a.name || '（沒填姓名）'), h('div', { class: 'fine' }, [S.product ? '' : pname(a.product), a.social ? (a.notify ? a.notify + ' ' : '') + socialTag(a.social) : ''].filter(Boolean).join('・'))),
        done ? h('span', { class: 'pill green' }, '已面交') : null),
      a.phone ? h('a', { class: 'btn sm', href: 'tel:' + tel }, '📞 ' + a.phone) : null,
      os.map((o) => h('div', { class: 'w-one' },
        h('button', { class: 'w-id', type: 'button', onclick: () => openDetail(o.orderId) }, h('b', { class: 'mono' }, o.orderId), ' ' + GB.pile.one(o) + ' ›'),
        saidBox(o),
        o.noteInternal ? h('div', { class: 'note internal' }, h('b', null, '🔒 自己的備註：'), o.noteInternal) : null,
        done ? null : cutBox(o, cuts.includes(o.orderId), (v) => { const next = v ? cuts.concat(o.orderId) : cuts.filter((x) => x !== o.orderId);
          sendWish(['setWish', { act: 'meet', orderIds: idsOf(os), noCut: next, seen: seenOf(os) }], os, '改好了，見面收 ' + money(billOf(os, next, 'meet').pay[0]), ['setWish', { act: 'meet', orderIds: idsOf(os), noCut: cuts, seen: seenOf(os) }]); }))),
      h('div', { class: 'w-pay' }, h('b', null, b.pay[0] === null ? NO_MONEY : b.pay[0] ? '見面收 ' + money(b.pay[0]) : '見面不用收錢'), b.back ? h('b', null, '要退他 ' + money(b.back)) : null),
      h('div', { class: 'acts' }, done
        ? h('button', { class: 'btn sm', type: 'button', onclick: () => act1('undone', whoName(os) + ' 改回還沒交', 'done') }, '按錯了，改回還沒交')
        : [h('button', { class: 'btn go', type: 'button', onclick: () => act1('done', whoName(os) + ' 已經面交', 'undone') }, '✓ 交貨了'),
          h('button', { class: 'btn sm', type: 'button', onclick: () => backToSend(os) }, '改回寄送')]));
  }
  function viewMeet() {
    const all = mine().filter((o) => isMeet(o) && !closed(o)).sort(byTime);
    const rows = all.filter((o) => matches(o, S.q.meet));
    const people = (fn) => byPerson(all.filter(fn)).filter((os) => os.some((o) => rows.includes(o))); // 只搜到其中一筆，也整個人一起看：錢是一次收的
    const wait = people(STAGE.meet);
    if (wait.length) body.appendChild(h('p', { class: 'fine pad' }, '和他約好時間地點，交完按「✓ 交貨了」。他在查詢頁會看到「團主會跟你約面交」。'));
    wait.forEach((os) => body.appendChild(meetCard(os)));
    if (!wait.length) body.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, S.q.meet ? '找不到「' + S.q.meet + '」' : '沒有等面交的'), h('p', { class: 'fine' }, '要面交的，在「📌 要先看的」或那筆的「⋯」選面交')));
    more('還沒對帳，或缺貨的', rows.filter((o) => o.shipStatus !== '已出貨' && !STAGE.meet(o)), (o) => ({ key: 'name+5', flags: [h('span', { class: 'pill ' + stageText(o)[1] }, stageText(o)[0])] }));
    const done = people((o) => o.shipStatus === '已出貨');
    if (done.length) body.appendChild(h('details', { class: 'more' }, h('summary', null, '已經面交的（' + done.length + ' 人）'), done.map((os) => meetCard(os, true))));
  }

  // ---------- ① 對帳 ----------
  function viewPay() {
    const q = S.q.pay.trim();
    const isWait = (o) => o.payStatus === '待對帳';
    const rows = pick(isWait);
    refreshDates(isWait);
    if (q) rows.sort((a, b) => (b.payLast5 === q) - (a.payLast5 === q));
    // 已經對好帳的人：最近對的排前面；搜尋時一起找，不會「消失」
    const done = pick((o) => o.payStatus === '下單成功' && !cod(o)) // 取貨付款的沒有對過帳，不列在這裡
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    if (rangeText()) {
      const sum = (os) => money(os.reduce((t, o) => t + (Number(o.expected !== '' && o.expected !== undefined ? o.expected : o.amount) || 0), 0));
      body.appendChild(h('div', { class: 'count-line' }, rangeText() + ' 下單：待對帳 ' + rows.length + ' 筆（應匯 ' + sum(rows) + '）・已對好 ' + done.length + ' 筆（' + sum(done) + '）'));
    }
    list(rows, (o) => ({
      key: 'last5',
      actions: [
        ['✓ 對到了', 'go big', () => act(o, { payStatus: '下單成功' }, (o.name || o.orderId) + ' 下單成功')],
        ['金額不對', 'sm', () => act(o, { payStatus: '金額有誤' }, (o.name || o.orderId) + ' 移到「要處理」')],
      ],
    }), q && done.length ? '「' + q + '」已經對好帳了，在上面「✓ 已對好帳」'
      : rangeText() ? emptyInDates((o) => isWait(o) || (!!q && ok(o)), q, rangeText() + ' 沒有待對帳的訂單')
        : q ? '找不到「' + q + '」' : codGroup(S.product) ? '這團是取貨付款，不用對帳。訂單進來直接到「② 門市」' : '全部對完了！');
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

  // ---------- ② 門市：下單成功、還沒填門市的人 ----------
  function viewStore() {
    const rows = pick((o) => STAGE.store(o) && !o.storeCode && !codeWait(o)); // 要先輸入通關碼的，另外列在上面
    const bad = pick((o) => storeBad(o) && !inShip(o));
    const tel = pick((o) => !!phoneBad(o) && !inShip(o));
    const wait = SC.busy ? [] : pick((o) => STAGE.store(o) && noCheck(o));
    body.appendChild(h('p', { class: 'fine pad', id: 'scState' }));
    showStoreState();
    const locked = gateBox();
    if (tel.length) {
      body.appendChild(h('div', { class: 'card soft-o' },
        h('b', null, '⚠ ' + tel.length + ' 筆電話不對'),
        h('div', { class: 'fine' }, '改好之前不會排進出貨。消費者用 Gmail 登入查詢頁，可以自己改；問到正確號碼的話，也可以直接按「改電話」。'),
        h('button', { class: 'btn full', style: 'margin-top:8px', onclick: () => copyReminder(tel, 'phone') }, '📋 複製提醒文字（' + tel.length + ' 筆），請他們改')));
      tel.forEach((o) => body.appendChild(card(o, { key: 'name', actions: [fixPhone(o)],
        flags: [h('span', { class: 'pill red' }, '電話' + phoneBad(o)), ok(o) ? null : h('span', { class: 'pill gray' }, stageText(o)[0]), h('div', { class: 'sc-info' }, '他填：', h('b', { class: 'mono' }, o.phone || '（空白）'))].filter(Boolean) })));
    }
    if (wait.length) {
      body.appendChild(h('div', { class: 'card soft-o' },
        h('b', null, wait.length + ' 筆門市還沒檢查完'),
        h('div', { class: 'fine' }, '全家的門市地圖暫時查不到，先不能分批。等一下按上面的「再檢查一次」；急著出貨的話，自己跟門市地圖對過再放行。'),
        h('button', { class: 'btn full', style: 'margin-top:8px', onclick: () => okStores(wait) }, '我都對過了，放行 ' + wait.length + ' 筆')));
      more('看這 ' + wait.length + ' 筆', wait, (o) => ({ key: 'name', showStore: true, actions: [['沒問題', 'sm', () => okStore(o)]] }));
    }
    if (bad.length) {
      body.appendChild(h('div', { class: 'card soft-o' },
        h('b', null, '⚠ ' + bad.length + ' 筆店號和店名對不起來'),
        h('div', { class: 'fine' }, '改好之前不會排進出貨。消費者打開查詢頁也會看到，可以自己改；你知道是哪間的話，直接按下面的按鈕改。'),
        h('button', { class: 'btn full', style: 'margin-top:8px', onclick: () => copyReminder(bad, true) }, '📋 複製提醒文字（' + bad.length + ' 筆），請他們改')));
      bad.forEach((o) => { const x = badStoreCard(o); body.appendChild(card(o, { key: 'name', flags: x.flags, actions: x.actions })); });
    }
    // 合成一包之後，其中一筆的門市、手機改了：合不起來，整包先不能排
    const apart = pick((o) => STAGE.store(o) && !heldOne(o) && !!packBad(o));
    if (apart.length) {
      body.appendChild(h('div', { class: 'card soft-o' },
        h('b', null, '⚠ ' + apart.length + ' 筆要裝同一包，但現在不能一起寄'),
        h('div', { class: 'fine' }, '另一筆處理好會自動排得進去；要分開寄就按「拆開」。')));
      apart.forEach((o) => body.appendChild(card(o, { key: 'name', showStore: true, flags: [h('span', { class: 'pill red' }, packBad(o))], actions: [['拆開，分開寄', 'sm', () => setJoin([[o.orderId]], false)]] })));
    }
    // 手機還沒核對的：不能分批、不能匯出。已經排進批次的也列在這裡
    const call = pick((o) => ok(o) && telWait(o));
    if (call.length) {
      const inB = call.filter((o) => o.batch).length;
      body.appendChild(h('div', { class: 'card soft-o', id: 'phoneCheck' },
        h('b', null, '📱 ' + call.length + ' 筆手機還沒核對，先不能出貨'),
        h('div', { class: 'fine' }, '消費者到查詢頁再打一次手機就好，打錯的可以自己改。' + (inB ? '其中 ' + inB + ' 筆已經在批次裡，核對完才能匯出好賣+。' : '')),
        h('button', { class: 'btn full', style: 'margin-top:8px', onclick: () => copyPhoneCheck(call) }, '📋 複製提醒文字（' + call.length + ' 筆），貼到群組')));
      more('看這 ' + call.length + ' 筆', call, (o) => ({ key: 'name', showStore: true, flags: [h('span', { class: 'pill o' }, (o.batch ? seqLabel(o) + ' ' : '') + '手機沒核對')], actions: [['問過本人，放行', 'sm', () => okPhone(o)], fixPhone(o)] }));
    }
    if (rows.length) {
      body.appendChild(h('div', { class: 'card soft-o' },
        h('div', { class: 'fine' }, '消費者到查詢頁自己填全家門市（店號＋店名），填好會自動移到 ③ 分批。'),
        h('button', { class: 'btn full', style: 'margin-top:8px', onclick: () => copyReminder(rows) }, '📋 複製提醒文字（' + rows.length + ' 筆），貼到群組')));
    }
    if (rows.length || !(bad.length + tel.length + wait.length + locked)) list(rows, { key: 'name' }, S.q.store ? '找不到「' + S.q.store + '」' : '下單成功的人都填好門市了！');
    more('還沒對帳、但已經先填好門市', pick((o) => STAGE.pay(o) && !!o.storeCode && !storeBad(o)), { key: 'name', dim: true, showStore: true });
  }

  /** 社群通關碼：設定沒填好的提醒、誰還沒輸入。回傳還沒輸入的有幾筆 */
  function gateBox() {
    const g = S.gate;
    if (!g) return 0;
    if (g.bad.length || g.weak) {
      body.appendChild(h('div', { class: 'card soft-o', id: 'gateBad' },
        h('b', null, g.bad.length ? '⚠ 社群通關碼還沒設定好' : '⚠ 社群通關碼太好猜'),
        g.bad.length ? h('ul', { class: 'gt-ul' }, g.bad.map((x) => h('li', null, x))) : null,
        h('div', { class: 'fine' }, !g.bad.length ? '建議換長一點、有字有數字的，再把社群的歡迎訊息和公告一起改掉。已經輸入過的人不用再輸入。'
          : (g.on ? '買到的人會卡在這一步，填不了門市。' : '現在沒有開啟，買到的人不用進社群就能填門市。') + '請系統管理者打開「團購管理總表」的「設定」填好，2 分鐘後生效。不用這個功能，就把通關碼那 5 格都清空。')));
    }
    if (!g.on || !mine().some((o) => o.product === g.product)) return 0;
    const all = mine().filter((o) => o.product === g.product && !closed(o));
    const n = (k) => all.filter((o) => codeState(o) === k).length;
    const wait = pick(codeWait);
    const other = n('need') - all.filter(codeWait).length; // 面交、已經交給好賣+的：不用填門市，也就不用輸入
    if (all.length) body.appendChild(h('p', { class: 'fine pad', id: 'gateTally' }, '🔑 ' + gateName() + ' 共 ' + all.length + ' 筆：輸入過 ' + n('typed') + '・放行 ' + n('pass') + '・以前買過不用 ' + n('free') + '・還沒輸入 ' + all.filter(codeWait).length + (other ? '・不用填門市 ' + other : '')));
    if (wait.length) {
      const mails = Array.from(new Set(wait.map((o) => String(o.email || '').trim()).filter(Boolean)));
      const none = wait.filter((o) => !String(o.email || '').trim()).length;
      body.appendChild(h('div', { class: 'card soft-o', id: 'gateWait' },
        h('b', null, '🔑 ' + wait.length + ' 筆還沒輸入社群通關碼，不能填門市'),
        h('div', { class: 'fine' }, '他們可能還沒進社群，要寄信才看得到。Email 要貼在「密件副本」，不然大家會看到彼此的信箱。' + (none ? '有 ' + none + ' 筆沒有 Email，要另外聯絡。' : '')),
        h('div', { class: 'gt-two' },
          h('button', { class: 'btn', type: 'button', disabled: !mails.length, onclick: () => copyText(mails.join(', '), '複製好 ' + mails.length + ' 個 Email，貼到「密件副本」') }, '📋 複製 Email（' + mails.length + ' 個）'),
          h('button', { class: 'btn', type: 'button', onclick: () => copyText(codeMail(), '複製好了，貼到信裡') }, '📋 複製提醒文字'))));
      more('看這 ' + wait.length + ' 筆', wait, (o) => ({ key: 'name', showStore: !!o.storeCode, flags: [h('span', { class: 'pill o' }, (o.batch ? seqLabel(o) + ' ' : '') + '還沒輸入通關碼')], actions: [['他在社群了，放行', 'sm', () => okCode(o, true)]] }));
    }
    more('放行的', pick((o) => codeState(o) === 'pass'), (o) => ({ key: 'name', dim: true, showStore: true, actions: o.shipStatus === '未匯入' ? [['取消放行', 'sm', () => okCode(o, false)]] : [] }));
    return wait.length;
  }
  // 團名看訂單上的：這一團的「啟用」改成「否」時，pname 只會給代碼
  const gateName = () => (S.rows.find((o) => o.product === S.gate.product && o.productName) || {}).productName || pname(S.gate.product);
  /** 寄給還沒進社群的人：不放邀請連結和加入密碼，登入查詢頁才看得到 */
  function codeMail() {
    const name = gateName();
    return '【一滴成島】你買的「' + name + '」還不能寄出，要請你填取貨門市\n\n你好，你有買到「' + name + '」，謝謝你！\n請照下面做，做完才能寄出：\n\n1. 打開訂單查詢頁，用填表單的 Google 帳號登入：\n' + new URL(CONSUMER_URL, location.href).href
      + '\n2. 照畫面加入 LINE 社群。連結和加入密碼，登入後就看得到\n3. 通關碼在社群歡迎訊息，或最上面的公告。看到後回到查詢頁輸入\n4. 填你要取貨的全家門市\n\n之後的到貨、出貨通知都會發在社群，請不要退出。\n做到一半卡住了，在查詢頁按「填不了？問團主」留言給我們。';
  }

  // 群組裡只公布「名字第一個字＋手機末 3 碼」（例：陳 678），依末 3 碼排，好找又不露全名
  function whoList(rows) {
    const tag = (o) => { const d = String(o.phone || '').replace(/\D/g, ''); const f = Array.from(String(o.name || '').trim())[0] || ''; return (f + ' ' + (d.length >= 3 ? d.slice(-3) : '')).trim(); };
    return Array.from(new Set(rows.slice().sort((a, b) => String(a.phone || '').replace(/\D/g, '').slice(-3).localeCompare(String(b.phone || '').replace(/\D/g, '').slice(-3))).map(tag).filter(Boolean))).join('、');
  }
  async function copyPhoneCheck(rows) {
    const text = '📱 出貨前請核對手機，沒核對不能寄出！\n包裹到全家會傳簡訊，手機錯一碼就收不到，而且寄出後不能改。\n\n打開訂單查詢頁 → 再打一次手機，10 秒就好：\n' + new URL(CONSUMER_URL, location.href).href + '\n\n還沒核對的人（名字第一個字＋你填的末 3 碼，不對也請進來改）：\n' + whoList(rows);
    try { await navigator.clipboard.writeText(text); toast('已複製，貼到群組就好'); } catch (e) { GB.tell(text); }
  }

  async function copyReminder(rows, wrong) {
    const who = whoList(rows);
    const url = new URL(CONSUMER_URL, location.href).href;
    const text = wrong === 'phone'
      ? '⚠ 下面的朋友，你下單時填的手機號碼不對（少一碼，或不是 09 開頭的手機），請用 Gmail 登入訂單查詢頁改成正確的手機，不然沒辦法寄出喔！\n登入不了的話，請' + GB.askAdmin() + '\n' + url + '\n\n要改手機的人（名字第一個字＋你填的末 3 碼）：\n' + who
      : wrong
      ? '⚠ 下面的朋友，你填的全家店號和店名對不起來（不是同一間店），請到訂單查詢頁重新確認門市，不然沒辦法寄出喔！\n' + url + '\n\n要改門市的人（名字第一個字＋手機末 3 碼）：\n' + who
      : '📍 請還沒填取貨門市的朋友，到訂單查詢頁填全家門市（店號＋店名），團主才能幫你寄出喔！\n✍️ 地圖只能查店號，點了店不會自動填。查到後請回到查詢頁，自己把店號和店名打進去。\n⚠ 團主開始把訂單交給好賣+寄送後，就不能再改門市，請填你確定會去取貨的店。\n' + url + '\n\n還沒填的人（名字第一個字＋手機末 3 碼）：\n' + who;
    try { await navigator.clipboard.writeText(text); toast('已複製，貼到群組就好'); } catch (e) { GB.tell(text); }
  }

  // ---------- ③ 分批：門市填好的人，一批最多 50 筆，依下單順序給序號 ----------
  const BATCH_MAX = 50; // 一批最多幾包
  function nextBatch(code) {
    let n = 0;
    S.rows.forEach((o) => { const m = String(o.batch || '').match(/^([A-Z])(\d{1,3})$/); if (m && m[1] === code) n = Math.max(n, Number(m[2])); });
    Object.keys(S.info || {}).forEach((b) => { if (b.charAt(0) === code && S.info[b].gone) n = Math.max(n, Number(b.slice(1))); }); // 解散過的編號不再用
    return code + (n + 1);
  }
  function applyRows(arrs) {
    arrs.map(toObj).forEach((o) => { const i = S.byId.get(o.orderId); if (i !== undefined) S.rows[i] = o; });
  }
  /**
   * ③ 分批：一團一張卡，每張卡固定三步「選寄出日 → 大家確認 → 分批」，只給這一步的按鈕。
   * 整團都算進來：手機、門市還沒好的也可以先選日期、一起問，只是不會排進批次。
   * 要你動手的排前面，再來是等回覆的，還沒選日期的（商品還沒到）放最後；一次只展開一張（206 手風琴）
   */
  function viewBatch() {
    const rows = mine().filter(S.plans ? toShip : STAGE.batch).sort(byTime);
    const all = new Map();
    rows.slice().sort((a, b) => String(a.product).localeCompare(String(b.product))).forEach((o) => { if (!all.has(o.product)) all.set(o.product, []); all.get(o.product).push(o); });
    const jobs = Array.from(all, ([code, os]) => batchJob(code, os));
    const pick = jobs.filter((j) => !j.step && !j.p); // 從來沒選過日期：商品到了才要選
    const wait = jobs.filter((j) => j.step === 1 && !j.stuck).sort((a, b) => a.p.batchOn.localeCompare(b.p.batchOn));
    const now = jobs.filter((j) => !pick.includes(j) && !wait.includes(j)).sort((a, b) => a.step - b.step); // 照步驟排：要重選日期的先（選了大家才能開始回覆），再來是可以分批的
    const first = (now[0] || wait[0] || pick[0] || {}).code;
    const open = S.bopen === '' || all.has(S.bopen) ? S.bopen : first;
    const part = (title, js) => {
      if (!js.length) return;
      body.appendChild(h('h2', { class: 'bp-sec' }, title));
      js.forEach((j) => body.appendChild(jobCard(j, j.code === open)));
    };
    part(now.length > 1 ? '現在要做・' + now.length + ' 團' : '現在要做', now);
    part(now.length ? '等大家回覆・先不用做' : '現在不用做，等大家回覆', wait);
    part('還沒選寄出日・商品到了再選', pick);
    if (!jobs.length) body.appendChild(h('p', { class: 'card' }, '沒有等分批的訂單'));

    // 不能排的：一筆錯，好賣+會整個檔案退回，所以有問題的不會排進批次
    const why = new Map();
    mine().filter((o) => toShip(o) && held(o)).forEach((o) => {
      const k = onlyWish(o) ? WISH_WAIT : held(o).replace(/^電話.*/, '電話不對');
      why.set(k, (why.get(k) || 0) + 1);
    });
    if (why.size) {
      body.appendChild(h('details', { class: 'more bp-why' },
        h('summary', null, '資料還沒好的 ' + Array.from(why.values()).reduce((a, b) => a + b, 0) + ' 筆，不能分批'),
        h('p', null, Array.from(why, ([k, n]) => k + ' ' + n + ' 筆').join('、') + '。寄出日可以先選，他們會一起被問；資料弄好才排得進去。'),
        h('div', { class: 'acts' },
          why.has(WISH_WAIT) ? h('button', { class: 'btn sm', type: 'button', onclick: () => go('wish') }, '到「📌 要先看的」›') : null,
          Array.from(why.keys()).some((k) => k !== '好賣+退件' && k !== WISH_WAIT) ? h('button', { class: 'btn sm', type: 'button', onclick: () => go('store') }, '到 ② 門市處理 ›') : null,
          why.has('好賣+退件') ? h('button', { class: 'btn sm', type: 'button', onclick: () => go('todo') }, '到「要處理」›') : null)));
    }
  }

  // ---------- 寄出日：選日期 → 消費者確認 → 分批 → 寄出 ----------
  /** 時間軸：回覆截止 → 分批 → 寄出 → 到店 → 最晚取貨。下一個要到的日子會亮起來 */
  function planLine(d, today) {
    const pts = [['回覆截止', d.askBy], ['分批', d.batchOn], ['寄出', d.ship], ['到店', d.arrive], ['最晚取貨', GB.ship.pickBy(d.arrive)]];
    const at = pts.findIndex((p) => p[1] >= today);
    return h('ol', { class: 'pl-line' }, pts.map(([t, x], i) => h('li', { class: i < at || at < 0 ? 'past' : i === at ? 'on' : '' }, h('span', null, t), h('b', null, GB.ship.md(x)), h('small', null, x === today ? '今天' : '週' + GB.ship.week(x)))));
  }
  const calUrl = (title, d) => 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(title) + '&dates=' + d.replace(/-/g, '') + '/' + GB.ship.add(d, 1).replace(/-/g, '');
  const calBtn = (label, title, d) => h('a', { class: 'btn sm', href: calUrl(title, d), target: '_blank', rel: 'noopener noreferrer' }, label);

  const BSTEPS = ['選寄出日', '大家確認', '分批'];
  /** 這一團現在在第幾步：0 選寄出日、1 等大家確認、2 可以分批（後端還是舊版：沒有前兩步）。規則在 GB.ship.kind、GB.ship.step */
  function batchJob(code, os) {
    const T = GB.ship.today();
    const p = S.plans ? S.plans[code] : null;
    const by = { yes: [], wait: [], no: [], fix: [] };
    os.forEach((o) => by[GB.ship.kind(timeState(o), !!held(o))].push(o));
    const n = { yes: by.yes.length, wait: by.wait.length, no: by.no.length, fix: by.fix.length };
    const j = { code, os, p, by, T, step: S.plans ? GB.ship.step(n, p, T, S.early[code]) : 2 };
    j.made = p ? madeFor(code, p) : []; // 已經排過批次：剩下的是沒趕上的
    j.stuck = j.step === 1 && !j.made.length && (T >= p.batchOn || !n.wait); // 該分批了卻一筆都不能排：要團主處理
    return j;
  }
  /** 這一團、這個寄出日已經排好的批次 */
  const madeFor = (code, p) => Array.from(new Set(S.rows.filter((o) => o.product === code && o.batch && !closed(o) && GB.ship.mark(o).ship === p.ship).map((o) => o.batch))).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  /** 整團各幾筆：可以分批 1・還沒回覆 45・不方便 4 */
  const batchTally = (by) => h('p', { class: 'bp-n' }, [['可以分批', by.yes], ['還沒回覆', by.wait], ['不方便', by.no], ['資料還沒好', by.fix]].filter(([, os], i) => i < 2 || os.length).map(([t, os]) => h('span', null, t + ' ', h('b', null, os.length))));

  /** 三步進度（309 步驟進度條）：剛往前一步時，線會延伸過去、上一步打勾 */
  function batchTrack(j) {
    const was = S.bstep[j.code];
    S.bstep[j.code] = j.step;
    const moved = was !== undefined && was < j.step;
    const ol = h('ol', { class: 'bp-tr' + (moved ? ' play' : ''), style: '--p:' + (moved ? was : j.step) / 2 }, BSTEPS.map((t, i) => h('li', {
      class: i < j.step ? 'done' + (moved && i >= was ? ' pop' : '') : i === j.step ? 'now' : '', 'aria-current': i === j.step ? 'step' : null,
    }, i === 0 && j.step // 選好的日期寫在第 1 步下面，點了可以改
      ? h('button', { class: 'bp-go', type: 'button', 'aria-label': '寄出日 ' + GB.ship.text(j.p.ship) + '，點一下可以改', onclick: () => planSheet(j.code) }, h('i', { 'aria-hidden': 'true' }, '✓'), h('span', null, t), h('b', null, GB.ship.md(j.p.ship) + ' 寄'))
      : [h('i', { 'aria-hidden': 'true' }, i < j.step ? '✓' : i + 1), h('span', null, t)])));
    if (moved) setTimeout(() => ol.style.setProperty('--p', j.step / 2), 60);
    return ol;
  }

  function jobCard(j, open) {
    const { code, os, p, by, step } = j;
    const n = os.length;
    const brief = step === 2 ? (by.yes.length === n ? '都可以分批了' : by.yes.length + ' 筆可以分批') : step === 0 ? (!p ? '要選寄出日' : p.ship < j.T ? GB.ship.md(p.ship) + ' 已過，要重選寄出日' : '都不方便，要重選寄出日')
      : j.made.length ? '第 ' + j.made.join('、') + ' 批排好了，還有 ' + by.wait.length + ' 筆沒回'
      : !by.wait.length || (j.stuck && by.fix.length) ? by.fix.length + ' 筆說可以，但資料還沒好' : j.stuck ? '該分批了，還沒有人可以排' : '還有 ' + by.wait.length + ' 筆沒回・' + GB.ship.md(p.batchOn) + ' 分批';
    const inner = h('div', { class: 'bp-in' }, S.plans ? batchTrack(j) : null, [batchPick, batchWait, batchMake][step](j), step && p ? h('div', { class: 'bp-day' },
      h('span', { class: 'grow' }, h('b', null, GB.ship.text(p.ship) + '寄'), ' → ' + GB.ship.text(p.arrive) + '到'),
      h('button', { class: 'btn sm', type: 'button', onclick: () => planSheet(code) }, '改日期')) : null,
    step ? batchMore(j) : null);
    const fold = h('div', { class: 'bp-b' }, inner);
    fold.inert = !open;
    const head = h('button', { class: 'bp-h', type: 'button', 'aria-expanded': String(open), onclick: () => {
      const to = !box.classList.contains('open');
      S.bopen = to ? code : '';
      body.querySelectorAll('.bp').forEach((x) => { // 一次只開一張
        const on = to && x === box;
        x.classList.toggle('open', on);
        x.querySelector('.bp-h').setAttribute('aria-expanded', String(on));
        x.querySelector('.bp-b').inert = !on;
      });
    } }, h('span', { class: 'grow' }, h('b', null, pname(code)), h('small', null, n + ' 筆・' + brief)), h('span', { class: 'bp-x', 'aria-hidden': 'true' }));
    const box = h('section', { class: 'bp' + (open ? ' open' : '') }, head, fold);
    return box;
  }

  // 第 1 步
  function batchPick(j) {
    const again = !!j.p;
    return [h('h3', null, again ? '選下一次的寄出日' : '先選哪天寄出'),
      h('p', null, again ? '上次的日期不能用了，選好後請大家再確認一次。' : '商品到手了再選，不用等大家核對手機。選好後整團 ' + j.os.length + ' 筆一起問，回覆了才能分批。'),
      h('button', { class: 'btn go big full cue' + GB.once('cue-plan-' + j.code), type: 'button', onclick: () => planSheet(j.code) }, '📅 選寄出日')];
  }
  // 第 2 步
  function batchWait(j) {
    const { by, p, os } = j;
    const got = os.length - by.wait.length;
    const late = j.stuck;
    const ask = (go1) => h('button', { class: 'btn big full' + (go1 ? ' go' : ''), type: 'button', onclick: () => copyPlan(j.code, p, by.wait) }, '📋 提醒還沒回的 ' + by.wait.length + ' 筆');
    if (by.fix.length && (late || !by.wait.length)) { // 卡在資料：說可以的人，手機、門市還沒好
      const back = by.fix.every(hmBack);
      const wishes = by.fix.filter(onlyWish).length;
      return [h('h3', null, j.made.length ? '第 ' + j.made.join('、') + ' 批排好了' : by.wait.length ? '該分批了，但資料還沒好' : '都回覆了，但資料還沒好'),
        h('p', null, h('b', null, by.fix.length + ' 筆說可以取貨'), wishes === by.fix.length ? '，選好怎麼寄就能分批。' : '，但手機或門市還沒好' + (wishes ? '，其中 ' + wishes + ' 筆只差選怎麼寄' : '') + '，處理好就能分批。'), batchTally(by),
        wishes ? h('button', { class: 'btn go big full', type: 'button', onclick: () => go('wish') }, '到「📌 要先看的」選 ' + wishes + ' 筆 ›') : null,
        wishes === by.fix.length ? null : h('button', { class: 'btn big full' + (wishes ? '' : ' go'), style: wishes ? 'margin-top:12px' : null, type: 'button', onclick: () => go(back ? 'todo' : 'store') }, back ? '到「要處理」›' : '到 ② 門市處理 ›'),
        by.wait.length ? h('div', { style: 'margin-top:12px' }, ask(false)) : null];
    }
    return [h('h3', null, j.made.length ? '第 ' + j.made.join('、') + ' 批排好了' : late ? '該分批了，但還沒有人可以排' : '等大家確認能不能取貨'),
      h('div', { class: 'bp-bar', role: 'img', 'aria-label': os.length + ' 筆裡 ' + got + ' 筆回覆了' }, h('i', { style: 'width:' + got / os.length * 100 + '%' })),
      h('p', null, h('b', null, got + ' / ' + os.length + ' 筆回覆了'), j.made.length ? '。剩下的有人回覆，就能再排一批；沒趕上的等下一次寄出日。' : late ? '。提醒他們，或問過本人後在名單裡放行。' : '。' + GB.ship.text(p.batchOn) + '再來分批。'),
      batchTally(by),
      ask(late)];
  }
  // 第 3 步
  function batchMake(j) {
    const { code, by } = j;
    const t = batchTake(code, by.yes);
    const id = nextBatch(code);
    const left = [by.wait.length ? '還沒回 ' + by.wait.length + ' 筆' : '', by.no.length ? '不方便 ' + by.no.length + ' 筆' : '', by.fix.length ? '資料還沒好 ' + by.fix.length + ' 筆' : ''].filter(Boolean);
    const n = [].concat(...t.take.map(inPack)).length;
    const later = parcels(by.yes).filter(GB.pile.last).length - t.take.filter(GB.pile.last).length;
    return [h('h3', null, by.wait.length ? '可以先分批 ' + by.yes.length + ' 筆' : '可以分批了'),
      h('p', null, (S.plans ? '說可以取貨的 ' : '') + n + ' 筆' + (n > t.take.length ? '（' + t.take.length + ' 包）' : '') + '，排成第 ' + id + ' 批。' + (left.length ? left.join('、') + '，這次不排。' : '') + (n < by.yes.length ? '其他 ' + (by.yes.length - n) + ' 筆留到下一批。' : '')),
      joinBox(code, by.yes),
      refundBox(by.yes),
      pickBox(code, t),
      later > 0 && !t.pick.length ? h('p', { class: 'rf-later' }, '這批排不到 ' + later + ' 包最後包的，會留到後面的批次。') : null,
      h('button', { class: 'btn go big full cue' + GB.once('cue-batch-' + code), type: 'button', onclick: (e) => makeBatch(code, t.take, id, e.currentTarget) }, '建立第 ' + id + ' 批（' + t.take.length + ' 包）')];
  }

  // ---------- 同一團下了兩筆：勾起來的裝同一包，和放退款的一起最後包 ----------
  async function setJoin(groups, on) {
    body.querySelectorAll('.jn-box input, .jn-box button').forEach((x) => { x.disabled = true; });
    try {
      const os = [].concat(...groups.map((g) => (on ? g.map(get) : mates(get(g[0]))))).filter(Boolean);
      const res = await GB.api('joinOrders', { groups, on, noCut: idsOf(os.filter(isCut)), seen: seenOf(os) });
      applyRows(res.rows);
      render();
      toast(!on ? '拆開了，分開寄' : groups.length > 1 ? groups.length + ' 個人的都裝同一包了' : '裝同一包，會排在最後包');
      return true;
    } catch (e) { toast('沒有存到：' + e.message, true); render(); return false; }
  }
  /** 裝同一包的話取貨時一次付多少（GB.pile.due：商品金額；運費只算一次）。0＝還不知道 */
  const packPay = (os) => { const n = GB.pile.due(os.map((o) => Object.assign({}, o, { noCut: isCut(o) ? '是' : '' })), Number(S.settings.hmItem)); return n ? n + hmShip() : 0; };
  function joinBox(code, yes) {
    if (S.fields.indexOf('join') < 0) return null; // 後端還是舊版
    const m = new Map();
    S.rows.filter((o) => o.product === code && !closed(o) && !o.batch && o.shipStatus !== '已出貨').sort(byTime).forEach((o) => { const k = PID.get(o.orderId); if (!m.has(k)) m.set(k, []); m.get(k).push(o); });
    const people = Array.from(m.values()).filter((os) => os.length > 1 && os.some((o) => yes.includes(o))).map((os) => {
      const on = os.filter((o) => o.join);
      const go = os.filter((o) => yes.includes(o)); // 下三筆、其中兩筆好了：先合這兩筆
      if (!on.length && go.length > 1) os = go;
      const rest = os.filter((o) => !yes.includes(o));
      // 不能合的原因寫出來，團主才知道要先改什麼
      const why = on.length ? '' : cantJoin(os) || (rest.length ? '另一筆' + (heldOne(rest[0]) || '還沒說可以取貨') : os.length > 5 ? '一包最多合 5 筆' : '');
      return { os: on.length ? on : os, on: on.length > 0, why };
    });
    if (!people.length) return null;
    const can = people.filter((p) => !p.on && !p.why);
    const list = h('div', { class: 'rf-list' }, people.map((p) => {
      const a = p.os[0];
      return h('div', { class: 'rf-pick' + (p.on ? ' on' : p.why ? ' no' : '') }, h('label', null,
        h('input', { type: 'checkbox', checked: p.on, disabled: !!p.why, 'data-id': a.orderId, onchange: async (e) => {
          const top = list.scrollTop;
          await setJoin([p.os.map((o) => o.orderId)], e.target.checked);
          const l = body.querySelector('.jn-box .rf-list'); // 重畫後停在原本的地方
          if (l) { l.scrollTop = top; const c = l.querySelector('[data-id="' + a.orderId + '"]'); if (c) c.focus({ preventScroll: true }); }
        } }),
        h('span', null, h('b', null, a.name || a.orderId), h('small', null, p.os.map(GB.pile.one).join(' ＋ ')),
          p.why ? h('small', { class: 'no-why' }, p.why + '，不能裝同一包') : packPay(p.os) ? h('small', null, '取貨時一次付 ' + GB.money(packPay(p.os)) + (p.os.some(isCut) ? '（沒先扣的 ' + hmItem() + ' 不用再付）' : '')) : null)));
    }));
    return h('div', { class: 'rf-box jn-box' },
      h('h4', null, people.length + ' 個人下了兩筆以上，要裝同一包嗎？'),
      h('p', null, '勾起來的裝同一包、只寄一次，排在最後包。沒勾就分開寄。'),
      list,
      can.length > 1 ? h('div', { class: 'row' }, h('span', { class: 'grow' }), h('button', { class: 'btn sm', type: 'button', onclick: () => setJoin(can.map((p) => p.os.map((o) => o.orderId)), true) }, '全部勾')) : null);
  }

  // ---------- 多匯的錢放進包裹退給他：勾起來的自己一堆，最後包 ----------
  const refundOf = (o) => Number(o.refund) || 0;
  const sumRefund = (os) => GB.money(os.reduce((a, o) => a + refundOf(o), 0));
  async function setRefund(o, amount) {
    amount = Number(amount) || 0;
    if (amount === refundOf(o)) return true;
    if (o.packedAt && !(await GB.ask(seqLabel(o) + ' ' + (o.name || '') + ' 已經包好了\n改了要打開重包，這包會變回「還沒包」。', '改，要重包'))) { render(); return false; }
    // 整包（合成一包的）：錢記在第一筆，其他筆清掉
    await save(inPack(o).map((x, i) => ({ orderId: x.orderId, version: x.version, fields: { refund: amount && !i ? String(amount) : '' } })));
    mates(o).forEach((x) => { get(x.orderId).packedAt = ''; });
    render();
    return true;
  }
  /** 金額打錯回傳 -1 */
  const readMoney = (v) => { v = String(v).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/[,$\s元]/g, ''); return v === '' ? 0 : /^\d{1,5}$/.test(v) && Number(v) <= 20000 ? Number(v) : -1; };
  const badMoney = () => toast('退款金額要填 1～20000 的整數', true);

  function refundBox(rows) {
    if (S.fields.indexOf('refund') < 0) return null; // 後端還是舊版
    const noted = (o) => GB.pile.over(o);
    const os = rows.filter((o) => backOf(o) > 0 || refundOf(o) || noted(o)).sort(byTime);
    if (!os.length) return null;
    const on = os.filter(refundOf);
    const list = h('div', { class: 'rf-list' }, os.map((o) => {
      const inp = refundOf(o) || noted(o) ? h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, value: refundOf(o) || '', 'aria-label': (o.name || o.orderId) + ' 要退多少元', onchange: () => {
        const n = readMoney(inp.value);
        if (n < 1) { badMoney(); inp.value = refundOf(o) || ''; return; }
        setRefund(o, n);
      } }) : null;
      return h('div', { class: 'rf-pick' + (inp ? ' on' : '') },
        h('label', null, h('input', { type: 'checkbox', checked: !!refundOf(o), 'data-id': o.orderId, onchange: async (e) => {
          if (e.target.checked && !backOf(o)) { e.target.checked = false; inp.focus(); return; } // 金額只有團主知道，先填
          const top = list.scrollTop;
          await setRefund(o, e.target.checked ? backOf(o) : 0);
          const l = body.querySelector('.rf-list'); // 重畫後停在原本的地方
          if (l) { l.scrollTop = top; const c = l.querySelector('[data-id="' + o.orderId + '"]'); if (c) c.focus({ preventScroll: true }); }
        } }), h('span', null, h('b', null, o.name || o.orderId), h('small', null, (backOf(o) > 0 ? '多匯 ' + GB.money(backOf(o)) : noted(o) ? '你的備註有寫，一定排最後包' : '自己加的') + '・' + GB.pile.item(o)),
          noted(o) ? inPack(o).filter((x) => GB.pile.noteOver(x, inPack(o))).map((x) => h('small', null, '📝 ' + [x.noteInternal, x.noteCustomer].filter(Boolean).join('／'))) : null)),
        inp ? h('div', { class: 'rf-in' }, '放 $', inp) : null);
    }));
    const rest = os.filter((o) => !refundOf(o) && backOf(o) > 0);
    const blank = os.filter((o) => noted(o) && !mates(o).some(refundOf)).length;
    return h('div', { class: 'rf-box' },
      h('h4', null, os.length + ' 筆多匯，要把錢放進包裹嗎？'),
      h('p', null, '勾起來的會排在最後包，出貨幫手看得到每包放多少錢。' + (os.some(noted) ? '你備註有寫多匯的，沒勾也一定排最後包。' : '')),
      list,
      h('div', { class: 'row' }, h('b', { class: 'grow' }, on.length ? '勾了 ' + on.length + ' 筆，共 ' + sumRefund(on) : '還沒勾', blank ? h('small', { class: 'rf-miss' }, blank + ' 筆備註有寫多匯，還沒填金額') : null),
        rest.length > 1 ? h('button', { class: 'btn sm', type: 'button', onclick: async () => {
          await save(rest.map((o) => ({ orderId: o.orderId, version: o.version, fields: { refund: String(backOf(o)) } })));
          render();
        } }, '全部勾') : null));
  }

  /** 已經排進批次的：在那一筆按「退款」 */
  async function askRefund(o) {
    const was = refundOf(o);
    const inp = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, value: was || backOf(o) || '', 'aria-label': '放多少元' });
    if (!(await GB.ask(h('div', { class: 'rf-ask' }, h('p', null, h('b', null, seqLabel(o) + ' ' + (o.name || '')), ' 的包裹要放多少退款？'), h('label', null, '$', inp), h('p', { class: 'fine' }, '這包會排到最後包。填 0 就是不放。')), '存起來'))) return;
    const n = readMoney(inp.value);
    if (n < 0) { badMoney(); return; }
    if (n !== was && await setRefund(o, n)) toast(n ? seqLabel(o) + ' 放退款 ' + GB.money(n) + '，最後包' : seqLabel(o) + ' 不放退款了');
  }

  // 不是每次都要用的：名單、日期、行事曆，都收起來
  function batchMore(j) {
    const { code, by, p, step } = j;
    const name = pname(code);
    const let1 = (o) => [telWait(o) ? ['手機問過了', 'sm', () => okPhone(o)] : null, ['問過本人，可以取貨', 'sm', () => okTime(o)]].filter(Boolean);
    const lack = (o) => (held(o) ? [h('span', { class: 'pill o' }, held(o))] : []); // 手機、門市還缺什麼
    const keep = (k) => (e) => { if (e.target.open) S[k] = code; else if (S[k] === code && e.target.isConnected) S[k] = ''; }; // 重新整理後還是打開的
    const part = (title, rows, opt) => (rows.length ? [h('h4', null, title + '・' + rows.length + ' 筆'), rows.slice(0, S.bshow).map((o) => card(o, Object.assign({ key: 'name', showStore: true }, opt(o)))),
      rows.length > S.bshow ? h('button', { class: 'btn full', type: 'button', onclick: () => { S.bshow += 100; clear(roll); fill(); } }, '再看 ' + Math.min(100, rows.length - S.bshow) + ' 筆') : null] : null); // 一團可能好幾百筆，先列 100 筆
    const roll = h('div');
    const fill = () => { // 打開才畫，不然整團的卡片會拖慢畫面
      if (roll.firstChild) return;
      [part('還沒回', by.wait, (o) => ({ flags: lack(o), actions: let1(o) })),
        part('可以取貨，但資料還沒好', by.fix, (o) => ({ flags: lack(o), actions: telWait(o) ? [['手機問過了', 'sm', () => okPhone(o)]] : [] })),
        part('這次不方便，等下次寄', by.no, (o) => ({ flags: [h('span', { class: 'pill gray' }, timeOf(o).extra ? GB.ship.text(timeOf(o).extra) + '以後可以' : '沒說哪天可以')].concat(lack(o)), actions: let1(o) })),
        part('可以分批', by.yes, () => ({}))].flat(2).filter(Boolean).forEach((x) => roll.appendChild(x));
    };
    if (S.blist === code) fill();
    const people = h('details', { class: 'bp-d', open: S.blist === code, ontoggle: (e) => { if (e.target.open) fill(); keep('blist')(e); } }, h('summary', null, '看名單'), roll);
    const opts = [
      step === 2 && by.wait.length ? [h('h4', null, '還沒回的 ' + by.wait.length + ' 筆'),
        h('button', { class: 'btn', type: 'button', onclick: () => copyPlan(code, p, by.wait) }, '📋 再提醒一次')] : null,
      step === 1 && by.yes.length ? [h('h4', null, '不想等了'), h('p', null, '先排可以分批的 ' + by.yes.length + ' 筆，還沒回的 ' + by.wait.length + ' 筆這次不排。'),
        h('button', { class: 'btn', type: 'button', onclick: () => { S.early[code] = true; S.bopen = code; render(); } }, '現在就分批')] : null,
      p ? [h('h4', null, '全部日期'), planLine(p, j.T),
        h('div', { class: 'acts' }, calBtn('分批日加到行事曆', '分批：' + name, p.batchOn), calBtn('寄出日加到行事曆', '寄出：' + name, p.ship))] : null,
    ].filter(Boolean);
    return h('div', { class: 'bp-more' }, people, opts.length ? h('details', { class: 'bp-d', open: S.bmore === code, ontoggle: keep('bmore') }, h('summary', null, '其他'), opts) : null);
  }

  function planText(code, d, rows, moved) {
    return '📦【' + pname(code) + '】' + (moved ? '寄出時間改了，請再確認一次！' : '準備寄出，請確認能不能取貨！') + '\n\n'
      + GB.ship.text(d.ship) + '寄出\n' + GB.ship.text(d.arrive) + '左右到你的全家\n' + GB.ship.text(GB.ship.pickBy(d.arrive)) + '前要取貨，沒取會退回\n' + (codGroup(code) ? '💰 取貨時才付錢，要付多少，訂單查詢頁有寫\n' : '') + '\n'
      + '👉 請' + (d.askBy > GB.ship.today() ? '在 ' + GB.ship.text(d.askBy) + '前' : '今天') + '到訂單查詢頁，按「可以取貨」或「這次不方便」。\n想請親友代領，也可以在那裡改門市。\n還沒核對手機、填門市的，會先請你弄好，照畫面做就可以。\n沒確認的這次不會寄，等下一次。\n' + new URL(CONSUMER_URL, location.href).href
      + (rows && rows.length ? '\n\n還沒確認的人（名字第一個字＋手機末 3 碼）：\n' + whoList(rows) : '');
  }
  const copyPlan = (code, d, rows, moved) => copyText(planText(code, d, rows, moved));
  async function copyText(text, done) {
    try { await navigator.clipboard.writeText(text); toast(done || '已複製，貼到群組就好'); } catch (e) { GB.tell(text); }
  }

  // 提醒框：原因一樣的寫在一起，人太多只列前 5 個（下面的名單都看得到）
  const byReason = (os, why) => { const m = new Map(); os.forEach((o) => { if (!m.has(why(o))) m.set(why(o), []); m.get(why(o)).push(o); }); return Array.from(m); };
  const names = (os) => os.slice(0, 5).map((o) => seqLabel(o) + ' ' + (o.name || '')).join('、') + (os.length > 5 ? '…等 ' + os.length + ' 筆' : '');
  const batchDay = (os) => os.map((o) => GB.ship.mark(o)).find((m) => m.ship) || null; // 這一批預計哪天寄
  /** 日期的計算結果和提醒（選寄出日、晚幾天寄共用）。回傳要顯示的句子 */
  function dayNotes(d, auto) {
    const off = GB.ship.holidays(d.ship, d.arrive);
    const note = [];
    if (off.length && auto) note.push('中間有' + off.join('、') + '，不配送，已經往後算了 ' + (GB.ship.gap(d.ship, d.arrive) - 2) + ' 天。');
    if (off.includes('春節')) note.push('⚠ 春節期間全家會另外公告，請先看公告，或避開這段時間寄。');
    if (d.arrive > GB.ship.KNOWN_TO) note.push('⚠ 2028 年的國定假日還沒放進系統，請自己看一下日曆。');
    return note;
  }
  const noteP = (x) => h('p', { class: x.startsWith('⚠') ? 'pl-warn' : 'fine' }, x);

  /** 選這一團的寄出日（還沒分批的全部一起問；已經分批的要先解散） */
  function planSheet(code) {
    const T = GB.ship.today();
    const p = S.plans[code];
    const now = p && p.ship >= T ? p : null;
    const first = now && now.ship > T ? now.ship : GB.ship.add(T, 5);
    const day = h('input', { type: 'date', value: first, min: GB.ship.add(T, 1), max: GB.ship.add(T, 120), 'aria-label': '哪天寄出', oninput: () => draw() });
    const arr = h('input', { type: 'date', 'aria-label': '全家公告的到店日', oninput: () => draw() });
    if (now && now.ship === first && now.arrive !== GB.ship.arrive(first)) arr.value = now.arrive;
    const view = h('div', { 'aria-live': 'polite' });
    const btn = h('button', { class: 'btn go big full', type: 'button', onclick: () => done() }, '就選這天');
    let d = null;
    function draw() {
      clear(view);
      d = null;
      btn.disabled = true;
      const s = day.value;
      if (!s || s <= T || s > GB.ship.add(T, 120)) { view.appendChild(h('p', { class: 'pl-warn' }, s ? '要選明天到 120 天內的日子' : '請選日期')); return; }
      if (arr.value && (arr.value <= s || arr.value > GB.ship.add(s, 30))) { view.appendChild(h('p', { class: 'pl-warn' }, '到店日要在寄出後 1～30 天內')); return; }
      d = GB.ship.dates(s, arr.value || GB.ship.arrive(s), T);
      view.appendChild(planLine(d, T));
      const note = dayNotes(d, !arr.value);
      if (GB.ship.gap(T, d.askBy) < 2) note.push('⚠ 只剩 ' + (GB.ship.gap(T, d.askBy) + 1) + ' 天讓大家回覆，可能很多人來不及。');
      note.forEach((x) => view.appendChild(noteP(x)));
      btn.disabled = false;
    }
    async function done() {
      if (!d) return;
      const same = now && now.ship === d.ship && now.arrive === d.arrive;
      const old = !!now && !same && S.rows.some((o) => o.product === code && !o.batch && ok(o) && timeState(o) === 'yes');
      if (old && !(await GB.ask('之前回覆過的人要再確認一次，確定改成 ' + GB.ship.text(d.ship) + '寄出嗎？', '改成這天'))) return;
      btn.disabled = true;
      try {
        const res = await GB.api('setShipPlan', { product: code, ship: d.ship, arrive: d.arrive, rest: true });
        S.plans = res.plans;
        delete S.early[code];
        S.bopen = code;
        sheet.close();
        render();
        const text = planText(code, d, null, old);
        if (await GB.ask(h('div', null, h('p', null, h('b', null, GB.ship.text(d.ship) + '寄出，選好了')), h('p', { class: 'fine' }, '再來把這段貼到群組，請大家確認：'), h('pre', { class: 'pl-text' }, text)), '📋 複製', false, false, '先不要')) copyText(text);
      } catch (e) { toast(e.message, true); btn.disabled = false; }
    }
    const sheet = formSheet(pname(code) + ' 哪天寄出？', [
      h('label', { class: 'pl-day' }, '寄出日', day), view,
      h('details', { class: 'more', open: !!arr.value }, h('summary', null, '全家公告的到店日不一樣？'), h('label', { class: 'pl-day' }, '改成這天到店（空白＝自動算）', arr)),
    ], btn, () => false);
    draw();
  }

  // ---------- 已經分批的要改日期 ----------
  // 拿到寄件編號前：解散整批，和還沒分批的人一起重新問。拿到後：好賣+不能取消，只能晚幾天寄
  const infoOf = (b) => (S.info || {})[b] || {};
  const locked = (os) => os.some((o) => !!o.shipNo || o.shipStatus === '已出貨');
  const inHm = (o) => o.shipStatus === '已匯入好賣+';

  async function dissolve(b, live, os) {
    const code = b.charAt(0);
    const sent = os.filter(inHm); // 排進來後才取消的也要在好賣+取消
    if (sent.length && !(await GB.ask('第 ' + b + ' 批已經匯出，先到好賣+取消這 ' + sent.length + ' 筆\n\n好賣+「訂單管理」→ 勾這 ' + sent.length + ' 筆 → 取消訂單。\n沒取消的話，之後重新匯出會變成寄兩次。\n（檔案還沒上傳到好賣+的，直接按右邊）', '好賣+取消好了', false, false, '還沒，先不解散'))) return;
    const m = batchDay(live);
    const p = S.plans[code];
    const next = p && p.ship >= GB.ship.today() && !(m && p.ship === m.ship && p.arrive === m.arrive) ? p : null;
    const packed = live.filter((o) => !!o.packedAt).length;
    if (!(await GB.ask('解散第 ' + b + ' 批？\n\n' + [].concat(...live.map(inPack)).length + ' 筆回到 ③ 分批，' + (next ? '加入下一次（' + GB.ship.text(next.ship) + '寄），請他們確認日期。' : '選好新的寄出日後，和還沒分批的人一起重新問。')
      + (packed ? '\n包好的 ' + packed + ' 包，會請出貨幫手先收著。' : ''), '解散', true))) return;
    try {
      const res = await GB.api('dissolveBatch', { batch: b, cancelled: sent.length > 0 });
      S.plans = res.plans; S.info = res.batchInfo;
      delete S.early[code];
      S.bopen = code;
      if (S.product && S.product !== code) S.product = code;
      applyRows(res.rows);
      go('batch');
      const at = body.querySelector('.bp.open'); // 直接看到這一團的卡片
      if (at) at.scrollIntoView({ block: 'center' });
      toast('第 ' + b + ' 批解散了' + (next ? '' : '，再來選新的寄出日'));
    } catch (e) { toast(e.message, true); }
  }

  /** 拿到寄件編號後，當天寄不了：整批晚幾天寄 */
  function delaySheet(b, live) {
    const T = GB.ship.today();
    const end = GB.ship.noEnd(infoOf(b));
    const cur = batchDay(live);
    const min = GB.ship.add(T, 1);
    if (end < min) { GB.tell('第 ' + b + ' 批的寄件編號到期了（14 天）。\n\n請到好賣+取消這幾筆訂單，再到「這批的 ' + live.length + ' 包」按「移出這批」，重新分批。'); return; }
    const day = h('input', { type: 'date', value: cur && cur.ship >= min && cur.ship < end ? GB.ship.add(cur.ship, 1) : min, min, max: end, 'aria-label': '改哪天寄', oninput: () => draw() });
    const view = h('div', { 'aria-live': 'polite' });
    const btn = h('button', { class: 'btn go big full', type: 'button', onclick: () => done() }, '改成這天');
    let d = null;
    function draw() {
      clear(view);
      d = null;
      btn.disabled = true;
      const s = day.value;
      if (!s || s < min || s > end) { view.appendChild(h('p', { class: 'pl-warn' }, '要選 ' + GB.ship.text(min) + '到 ' + GB.ship.text(end) + '之間，寄件編號 14 天內要寄')); return; }
      if (cur && cur.ship === s) { view.appendChild(h('p', { class: 'pl-warn' }, '這是原本的日期')); return; }
      d = { ship: s, arrive: GB.ship.arrive(s) };
      view.appendChild(h('p', { class: 'b' }, GB.ship.text(s) + '寄出 → ' + GB.ship.text(d.arrive) + '到店'));
      dayNotes(d, true).forEach((x) => view.appendChild(noteP(x)));
      btn.disabled = false;
    }
    async function done() {
      if (!d) return;
      btn.disabled = true;
      try {
        const res = await GB.api('delayBatch', { batch: b, ship: d.ship, arrive: d.arrive });
        applyRows(res.rows);
        sheet.close();
        render();
        const os = res.rows.map(toObj).filter((o) => !closed(o));
        const ask = os.filter(timeHeld); // 原本說不方便的：新的日期要他說可以才寄
        const text = '📦【' + pname(b.charAt(0)) + '】晚幾天寄出\n\n改成 ' + GB.ship.text(d.ship) + '寄出\n' + GB.ship.text(d.arrive) + '左右到你的全家\n' + GB.ship.text(GB.ship.pickBy(d.arrive)) + '前要取貨\n\n👉 ' + (ask.length === os.length ? '要按「可以取貨」才會寄，不方便的也請回覆。\n請在' : '可以取貨的不用做任何事。\n不方便的，請在') + (d.ship === min ? '今天' : ' ' + GB.ship.text(GB.ship.add(d.ship, -1))) + '前到訂單查詢頁' + (ask.length === os.length ? '回覆' : '按「這天不方便」') + '。\n' + new URL(CONSUMER_URL, location.href).href
          + '\n\n這次改日期的人（名字第一個字＋手機末 3 碼）：\n' + whoList(os) + (ask.length && ask.length < os.length ? '\n\n⚠ 這幾位要按「可以取貨」才會寄：\n' + whoList(ask) : '');
        if (await GB.ask(h('div', null, h('p', null, h('b', null, '改成 ' + GB.ship.text(d.ship) + '寄出了')), h('p', { class: 'fine' }, '再來把這段貼到群組：'), h('pre', { class: 'pl-text' }, text)), '📋 複製', false, false, '先不要')) copyText(text);
      } catch (e) { toast(e.message, true); btn.disabled = false; }
    }
    const sheet = formSheet('第 ' + b + ' 批晚幾天寄', [
      h('p', { class: 'fine' }, '已經有寄件編號，不能重新分批。大家照新的日期寄，不方便的人可以在查詢頁說。'),
      h('label', { class: 'pl-day' }, '改成哪天寄', day), view,
    ], btn, () => false);
    draw();
  }

  /** 拿到寄件編號後，有一個人臨時不能取貨：這包拿出來，其他照常寄 */
  async function holdShip(o) {
    if (!(await GB.ask((o.name || o.orderId) + ' 這包先不寄？\n\n出貨幫手會看到要把 ' + seqLabel(o) + ' 拿出來，其他照常寄。', '這包先不寄'))) return;
    try {
      const res = await GB.api('holdShip', { orderId: o.orderId });
      applyRows(res.rows);
      render();
      toast(seqLabel(o) + ' ' + (o.name || '') + ' 先不寄');
    } catch (e) { toast(e.message, true); }
  }

  /** 移出一筆：他不能取貨（no），或缺貨、等下一批 */
  async function moveOut(o, b, no) {
    const name = (o.name || o.orderId) + (o.also ? '（' + (1 + o.also.length) + ' 筆一包）' : '');
    const sent = inHm(o);
    if ((sent || no) && !(await GB.ask((no ? name + ' 這次不能取貨，移出第 ' + b + ' 批？\n下次選寄出日時再問。' : name + ' 移出第 ' + b + ' 批？') + (sent ? '\n\n⚠ 先到好賣+取消那筆訂單，不然會寄兩次。' : ''), sent ? '好賣+取消好了，移出' : '移出', false, false, sent ? '還沒' : '不要'))) return;
    await unbatch([o.orderId], name + ' 移出第 ' + b + ' 批' + (no ? '，下次再寄' : '，回到 ③ 分批'), no || sent ? '' : b, { no: !!no, cancelled: sent });
  }

  /** 出貨提醒：該分批、該寄出、快來不及的。「今天」那一頁和步驟列的紅點用這個 */
  function dueItems() {
    if (!S.plans) return [];
    const T = GB.ship.today();
    const out = [];
    const to = (view, code) => () => { if (S.product && S.product !== code) S.product = code; go(view); };
    const byP = new Map();
    mine().filter(toShip).forEach((o) => { if (!byP.has(o.product)) byP.set(o.product, []); byP.get(o.product).push(o); });
    byP.forEach((os, code) => {
      const p = S.plans[code];
      if (!p) return;
      const kinds = os.map((o) => GB.ship.kind(timeState(o), !!held(o)));
      const n = (s) => kinds.filter((k) => k === s).length;
      const on = '・' + GB.ship.md(p.ship) + ' 寄';
      if (p.ship < T) out.push({ d: p.ship, batch: true, late: true, when: '過期了', text: pname(code) + ' 還有 ' + os.length + ' 筆沒寄，選下一次寄出日', verb: '選寄出日', go: () => planSheet(code) });
      else if (T >= p.batchOn && n('yes')) out.push({ d: p.batchOn, batch: true, late: T > p.batchOn, when: T > p.batchOn ? '該分批了' : '今天分批', text: pname(code) + ' ' + n('yes') + ' 筆' + on, verb: '去分批', go: to('batch', code) });
      else if (T >= p.askBy && n('wait') + n('fix') && !madeFor(code, p).length) out.push({ d: p.askBy, batch: true, when: n('wait') ? '回覆截止' : '還不能分批', text: pname(code) + ' ' + [n('wait') ? '還有 ' + n('wait') + ' 筆沒回' : '', n('fix') ? n('fix') + ' 筆資料還沒好' : ''].filter(Boolean).join('、') + on, verb: '看是哪些人', go: to('batch', code) }); // 排過批次的：剩下的等下一次，不用一直提醒
      else if (n('yes') && !n('wait') && !n('fix')) out.push({ d: p.batchOn, batch: true, soon: true, when: '都回覆了', text: pname(code) + ' 可以分批', go: to('batch', code) }); // 還沒到分批那天，想先做也可以
    });
    batches((x) => !isDone(x) && liveOf(x.os).length > 0).forEach((x) => {
      const i = batchInfo(x.b, x.os);
      const go2 = to('ship', x.b.charAt(0));
      const verb = '去第 ' + x.b + ' 批';
      const end = infoOf(x.b).noAt ? GB.ship.noEnd(infoOf(x.b)) : '';
      if (end && GB.ship.gap(T, end) <= 3) out.push({ d: end, late: end < T, when: end < T ? '編號過期了' : '編號快過期', text: '第 ' + x.b + ' 批還有 ' + (i.n - i.shipped + i.held.length) + ' 包沒寄・' + GB.ship.md(end) + ' 到期', verb, go: go2 });
      if (!i.n || i.shipped === i.n) return; // 剩下的都是先不寄的
      const lab = GB.ship.label(infoOf(x.b));
      if (lab) { out.push({ d: T, late: lab.over, soon: !lab.over && !lab.soon, when: lab.over ? '標籤過期了' : lab.rest, text: '第 ' + x.b + ' 批・' + (lab.over ? '要重印' : lab.until + ' 前要交寄'), verb, go: go2 }); return; }
      const m = batchDay(i.live);
      if (!m) return;
      const g = GB.ship.gap(T, m.ship);
      if (g > 1) return;
      const left = i.waitExport.length ? '還沒匯出' : i.packed < i.n ? '包好 ' + i.packed + ' / ' + i.n : i.withNo < i.n ? '還沒拿寄件編號' : needPrint(i) ? '還沒印標籤' : i.labeled < i.n ? '貼好 ' + i.labeled + ' / ' + i.n : '都好了，下午 5 點前交寄';
      out.push({ d: m.ship, late: g < 0, soon: g === 1, when: g < 0 ? '晚了 ' + -g + ' 天' : g ? '明天寄出' : '今天寄出', text: '第 ' + x.b + ' 批・' + left, verb, go: go2 });
    });
    return out.sort((a, b) => a.d.localeCompare(b.d));
  }

  // 這一批排哪些：全部（條數最多的先），或只排勾起來的那幾種
  function batchTake(code, os) {
    os = parcels(os); // 合成一包的算一包
    const piles = GB.pile.group(os);
    const pick = [].concat(S.bpick[code] || []).filter((k) => piles.some((p) => p.key === k)); // 排完的那種就不見了
    const from = pick.length ? os.filter((o) => pick.includes(GB.pile.key(o))) : os;
    const take = from.slice().sort((a, b) => GB.pile.cmp(a, b) || byTime(a, b)).slice(0, BATCH_MAX);
    return { piles, pick, take, over: from.length - take.length };
  }
  /** 選內容物：放在「建立批次」按鈕上面，可以勾好幾種 */
  function pickBox(code, t) {
    if (t.piles.length < 2) return null; // 內容物都一樣，不用選
    const chip = (key, label, n) => {
      const on = key ? t.pick.includes(key) : !t.pick.length;
      return h('button', { class: 'chip' + (on ? ' on' : ''), type: 'button', 'aria-pressed': String(on), 'data-k': key, onclick: () => {
        S.bpick[code] = !key ? [] : on ? t.pick.filter((k) => k !== key) : t.pick.concat(key);
        render();
        const b = Array.from(body.querySelectorAll('.pk-box .chip')).find((x) => x.getAttribute('data-k') === key); // 重畫後停在原本的地方
        if (b) b.focus({ preventScroll: true });
      } }, (on ? '✓ ' : '') + label, h('span', { class: 'n' }, n + ' 包'));
    };
    const all = t.piles.reduce((n, p) => n + p.items.length, 0);
    return h('div', { class: 'rf-box pk-box' },
      h('h4', null, '這批要排哪幾種？'),
      h('p', null, '一樣的排同一批，按一下選，可以選好幾種。沒選就全部排，數量多的先。'),
      h('div', { class: 'chips' }, chip('', '全部', all), t.piles.map((p) => chip(p.key, p.name, p.items.length))),
      t.over > 0 ? h('p', { class: 'rf-later' }, '一批最多 ' + BATCH_MAX + ' 包，還有 ' + t.over + ' 包' + (t.pick.length ? '選到的' : '') + '留到下一批。') : null);
  }

  async function makeBatch(code, rows, id, btn) {
    // 同一堆的序號排在一起，條數多的在前面
    rows = rows.slice().sort((a, b) => GB.pile.cmp(a, b) || byTime(a, b));
    const ps = GB.pile.group(rows);
    const rf = rows.filter(refundOf);
    const blank = rows.filter(GB.pile.noMoney);
    if (!(await GB.ask('把 ' + rows.length + ' 包排進第 ' + id + ' 批？\n分成 ' + ps.length + ' 堆：' + ps.map((p) => p.name + ' ' + p.items.length + ' 個').join('、') + '\n出貨幫手一堆一堆包。' + (rows.some(GB.pile.last) ? '\n「最後包的」最後再包' + (rf.length ? '，要準備退款 ' + sumRefund(rf) : '') + '。' : '') + (blank.length ? '\n⚠ ' + blank.map((o) => o.name || o.orderId).slice(0, 5).join('、') + (blank.length > 5 ? '…等 ' + blank.length + ' 包' : '') + ' 你備註有寫多匯，還沒填放多少錢。' : ''), '建立批次'))) return;
    btn.disabled = true;
    try {
      const res = await GB.api('makeBatch', { product: code, orderIds: rows.map((o) => o.orderId) });
      applyRows(res.rows);
      S.view = 'ship';
      render();
      const ids = res.rows.map((r) => toObj(r).orderId);
      const msg = '第 ' + res.batch + ' 批建立好了（' + parcels(res.rows.map(toObj)).length + ' 包）' + (res.skipped.length ? '；' + res.skipped.length + ' 包不能排：' + res.skipped[0].orderId + ' ' + res.skipped[0].reason : '');
      toast(msg, !!res.skipped.length, { label: '復原', fn: () => unbatch(ids, '已取消第 ' + res.batch + ' 批') });
    } catch (e) { toast(e.message, true); btn.disabled = false; }
  }

  async function unbatch(ids, msg, back, more) {
    const before = new Map(ids.map((id) => [id, (get(id) || {}).seq]));
    try {
      const res = await GB.api('unbatch', Object.assign({ orderIds: ids }, more));
      applyRows(res.rows);
      render();
      if (res.skipped.length) { toast(res.skipped.length + ' 筆不能移出：' + res.skipped[0].reason, true); return; }
      const seqs = {};
      ids.forEach((id) => { const o0 = before.get(id); if (o0) seqs[id] = o0; });
      const moved = res.rows.map((r) => toObj(r));
      toast(msg, false, back ? { label: '復原', fn: () => rebatch(back, moved, seqs) } : null);
    } catch (e) { toast(e.message, true); }
  }
  // 復原「移出批次」：加回原本那一批，用原本的序號（包裹上已經寫了）
  async function rebatch(batch, rows, seqs) {
    try {
      const res = await GB.api('makeBatch', { product: batch.charAt(0), orderIds: rows.map((o) => o.orderId), batch, seqs });
      applyRows(res.rows);
      render();
      toast('已加回第 ' + batch + ' 批');
    } catch (e) { toast(e.message, true); }
  }

  // ---------- ④ 出貨：一批一張卡，照順序做完 5 步 ----------
  function batches(fn) {
    const map = new Map();
    mine().filter((o) => o.batch).forEach((o) => { if (!map.has(o.batch)) map.set(o.batch, []); map.get(o.batch).push(o); });
    return Array.from(map.entries()).map(([b, os]) => ({ b, os: parcels(os).sort((x, y) => x.seq - y.seq) })).filter(fn)
      .sort((x, y) => x.b.charAt(0).localeCompare(y.b.charAt(0)) || Number(x.b.slice(1)) - Number(y.b.slice(1)));
  }
  const liveOf = (os) => os.filter((o) => !closed(o));
  const heldOut = (o) => inHm(o) && !!o.shipNo && !!timeHeld(o); // 有寄件編號了、但他不能取貨：這包先不寄
  const isDone = (x) => { const l = liveOf(x.os); return l.length > 0 && l.every((o) => o.shipStatus === '已出貨'); };

  function viewShip() {
    const q = S.q.ship;
    ensureInput();
    const open = batches((x) => !isDone(x) && liveOf(x.os).length > 0 && (!q || x.os.some((o) => matches(o, q))));
    // 先挑團主自己有事要做的那批（匯出、拿寄件編號、交寄），都沒有才顯示在等出貨幫手
    const left = open.filter((x) => { const i = batchInfo(x.b, x.os); return i.shipped < i.n; }); // 不算只剩「先不寄」的
    const early = (i) => { const m = batchDay(i.live); return !!m && m.ship > GB.ship.today(); };
    const dayKey = (x) => (batchDay(batchInfo(x.b, x.os).live) || { ship: '9999' }).ship; // 先寄的先做
    const mineToDo = (x) => { const i = batchInfo(x.b, x.os); return i.waitExport.length || (i.packed === i.n && i.withNo < i.n && !early(i)) || (i.withNo === i.n && (needPrint(i) ? !early(i) : i.labeled === i.n)); };
    if (left.length) body.appendChild(shipHero(left.filter(mineToDo).sort((p, q) => dayKey(p).localeCompare(dayKey(q)))[0] || left[0]));
    body.appendChild(h('div', { class: 'helper-row' },
      h('span', { class: 'lbl' }, '出貨幫手用自己的 Gmail 登入這個後台，會直接進出貨幫手頁（包貨、貼單）'),
      h('a', { class: 'btn sm', href: SHIP_PAGE }, '看出貨幫手的畫面 ›')));
    if (!open.length) {
      body.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, q ? '找不到「' + q + '」' : '沒有要出貨的批次'),
        q ? null : h('p', { class: 'fine' }, '到 ③ 分批 建立出貨批次')));
    }
    open.forEach((x) => body.appendChild(batchCard(x.b, x.os)));
    const done = batches((x) => isDone(x) && (!q || x.os.some((o) => matches(o, q)))).reverse();
    if (done.length) {
      const d = h('details', { class: 'more' }, h('summary', null, '已寄出的批次（' + done.length + '）'));
      done.forEach((x) => d.appendChild(batchCard(x.b, x.os)));
      body.appendChild(d);
    }
  }

  // 標籤是團主印的：還沒印、或印了超過 24 小時，出貨幫手都不能貼
  const needPrint = (i) => { const lab = GB.ship.label(infoOf(i.b)); return lab ? lab.over : i.labeled < i.n; };
  async function printLabel(b, on, again, btn) {
    const m = batchDay(liveOf(batches((x) => x.b === b)[0].os).filter((o) => o.shipStatus !== '已出貨'));
    if (on && m && m.ship > GB.ship.today() && !(await GB.ask('⚠ 這批 ' + GB.ship.text(m.ship) + '才要寄。\n現在印，標籤會在寄出前過期。\n\n已經印了嗎？', '已經印了', false, false, '還沒印'))) return;
    if (again && !(await GB.ask('第 ' + b + ' 批的標籤重印了嗎？\n舊標籤不能用了，「貼好」會清掉，出貨幫手要重新貼。', '重印了', false, false, '還沒'))) return;
    btn.disabled = true;
    try {
      const res = await GB.api('labelPrint', { batch: b, on, again: !!again });
      S.info = res.batchInfo || {};
      applyRows(res.rows);
      render();
      const lab = GB.ship.label(infoOf(b));
      toast(lab ? '出貨幫手可以貼單了，' + lab.until + ' 前要交寄' : '取消了，等印好再按一次');
    } catch (e) { btn.disabled = false; toast(e.message, true); }
  }

  function batchInfo(b, os) {
    const all = liveOf(os);
    const held = all.filter(heldOut); // 先不寄的：不算在這批要做的數量裡
    const live = all.filter((o) => !heldOut(o));
    const n = live.length;
    const cnt = (fn) => live.filter(fn).length;
    return { b, os, live, n, held, packed: cnt((o) => !!o.packedAt), waitExport: live.filter((o) => o.shipStatus === '未匯入'),
      withNo: cnt((o) => !!o.shipNo), labeled: cnt((o) => !!o.labeledAt), shipped: cnt((o) => o.shipStatus === '已出貨') };
  }

  // 現在要做：一進 ④ 就知道下一步（先看團主自己要做的，再看是不是在等出貨幫手）
  function shipHero(x) {
    const i = batchInfo(x.b, x.os);
    const name = '第 ' + i.b + ' 批（' + i.n + ' 筆）';
    let st, ic, title, sub, btn;
    if (i.waitExport.length) {
      st = 'st-hm'; ic = 'up'; title = '匯出' + name + '給好賣+';
      const tw = i.waitExport.filter((o) => held(o) === TEL_WAIT).length;
      sub = '下載檔案 → 到好賣+「大量匯單」上傳。出貨幫手可以同時包貨。' + (tw ? '⚠ ' + tw + ' 筆手機還沒核對，核對完才能匯出。' : '');
      btn = h('button', { class: 'btn big full st cue' + GB.once('cue-x-' + i.b), onclick: (e) => runExport(i.waitExport, e.currentTarget, i.b) }, '匯出好賣+匯單檔');
    } else if (i.packed === i.n && i.withNo < i.n && batchDay(i.live) && batchDay(i.live).ship > GB.ship.today()) {
      st = 'st-hm'; ic = 'down'; title = '等 ' + GB.ship.text(batchDay(i.live).ship) + '再拿寄件編號';
      sub = name + '包好了。寄出當天再到好賣+拿編號：拿了就不能取消，也不能改日期。';
    } else if (i.packed === i.n && i.withNo < i.n) {
      st = 'st-hm'; ic = 'down'; title = '拿' + name + '的寄件編號';
      sub = '包好了。到好賣+取得寄件編號 → 匯出訂單檔 → 回來選檔案（照下面卡片的 a、b、c）。';
      btn = h('button', { class: 'btn big full st cue' + GB.once('cue-i-' + i.b), onclick: pickImport }, '選好賣+訂單檔');
    } else if (i.packed < i.n) {
      st = 'st-pack'; ic = 'pack'; title = '等出貨幫手包貨';
      sub = name + '包好 ' + i.packed + ' / ' + i.n + '。全部包好，寄出當天你再去好賣+拿寄件編號。';
    } else if (needPrint(i)) {
      const again = !!GB.ship.label(infoOf(i.b));
      const m = batchDay(i.live);
      const wait = m && m.ship > GB.ship.today();
      st = 'st-label'; ic = 'label'; title = wait ? '等 ' + GB.ship.text(m.ship) + '再印標籤' : again ? '標籤過期了，要重印' : '印' + name + '的標籤';
      sub = wait ? name + '。標籤印了 24 小時內要交寄，寄出當天再印。' : '到全家機台印好，交給出貨幫手，再按下面的按鈕。按了他才能貼單。' + GB.ship.SEND_BY + '。';
      btn = wait ? null : h('button', { class: 'btn big full st cue' + GB.once('cue-p-' + i.b), type: 'button', onclick: (e) => printLabel(i.b, true, again, e.currentTarget) }, again ? '重印好了，重新倒數' : '標籤印好了');
    } else if (i.labeled < i.n) {
      st = 'st-label'; ic = 'label'; title = '等出貨幫手貼單';
      const lab = GB.ship.label(infoOf(i.b));
      sub = name + '貼好 ' + i.labeled + ' / ' + i.n + (lab ? '。標籤 ' + lab.until + ' 前要交寄' : '');
    } else {
      st = 'st-send'; ic = 'send'; title = name + '可以交寄了';
      sub = '包好、貼好都 ' + i.n + ' / ' + i.n + '。' + GB.ship.SEND_BY + '。寄完由出貨幫手或你按「這批已寄出」。';
      btn = h('button', { class: 'btn big full st cue' + GB.once('cue-s-' + i.b), onclick: () => shipBatch(i.b, liveOf(i.os)) }, '這批已寄出');
    }
    const wait = !btn;
    return h('div', { class: 'now-hero ' + st }, GB.icon(ic, GB.once('hero-' + i.b + ic).trim()),
      h('div', { class: 'now-k' }, wait ? '現在' : '現在要做'),
      h('div', { class: 'now-t' }, title),
      h('div', { class: 'now-s' }, sub),
      btn || h('a', { class: 'btn full', href: SHIP_PAGE + '?b=' + encodeURIComponent(i.b) }, '看出貨幫手的進度 ›'));
  }

  function batchCard(b, os) {
    const all = liveOf(os);
    const out = all.filter(heldOut); // 先不寄的
    const live = all.filter((o) => !heldOut(o));
    const gone = os.filter((o) => closed(o) && o.shipStatus !== '已出貨');
    const n = live.length;
    const lock = locked(all); // 拿到寄件編號了：不能解散、不能改日期
    const left = all.filter((o) => o.shipStatus !== '已出貨');
    const day = batchDay(left) || batchDay(all); // 部分寄出了：看還沒寄的那幾包的日期
    const lab = GB.ship.label(infoOf(b));
    const end = infoOf(b).noAt ? GB.ship.noEnd(infoOf(b)) : '';
    const cnt = (fn) => live.filter(fn).length;
    const packed = cnt((o) => !!o.packedAt);
    const waitExport = live.filter((o) => o.shipStatus === '未匯入');
    const stuck = SC.busy ? [] : waitExport.filter(held);
    const withNo = cnt((o) => !!o.shipNo);
    const labeled = cnt((o) => !!o.labeledAt);
    const shipped = cnt((o) => o.shipStatus === '已出貨');
    const bad = cnt(mismatch);
    const rfs = live.filter(refundOf); // 要把多匯的錢放進包裹的
    const lasts = live.filter(GB.pile.last); // 放退款的、合成一包的、備註寫了多匯的
    const helper = SHIP_PAGE + '?b=' + encodeURIComponent(b);
    // [做完了嗎, 顏色, 圖示, 誰做, 標題, 說明, 按鈕]
    const canImport = !waitExport.length && withNo < n;
    const exported = live.filter((o) => o.shipStatus === '已匯入好賣+' && !o.shipNo); // 匯出了、還沒拿到寄件編號：還能重下載、改回
    const steps = [
      [packed === n, 'st-pack', 'pack', '出貨幫手', '包貨', '包好 ' + packed + ' / ' + n + '・' + GB.pile.group(live).map((p) => p.name + ' ' + p.items.filter((o) => !!o.packedAt).length + '/' + p.items.length).join('、'),
        h('a', { class: 'btn sm st-line st-pack', href: helper }, '看包貨進度')],
      [!waitExport.length, 'st-hm', 'up', '你', '匯出好賣+匯單檔', waitExport.length ? waitExport.length + ' 筆還沒匯出・可以和包貨同時做'
        : '已匯出・消費者不能再改門市和手機' + (exported.length ? '。好賣+出現紅字，按下面的按鈕拿掉那一筆' : ''),
        waitExport.length ? h('button', { class: 'btn st sm', onclick: (e) => runExport(waitExport, e.currentTarget, b) }, '匯出')
          : exported.length ? h('div', { class: 'acts' },
            hmBtn(),
            h('button', { class: 'btn sm', onclick: () => rejectSheet(b) }, '好賣+出現紅字？'),
            sentFiles(b).map((f, i, all) => h('button', { class: 'btn sm', onclick: (e) => redownload(f.rows, b, e.currentTarget) }, '再下載一次' + (all.length > 1 ? '（' + f.rows.length + ' 筆・' + f.at.slice(5, 16) + '）' : ''))),
            h('button', { class: 'btn sm', onclick: () => unexport(exported, b) }, '改回未匯出')) : null],
      [withNo === n, 'st-hm', 'down', '你', '拿寄件編號，匯入系統', '有寄件編號 ' + withNo + ' / ' + n,
        canImport ? h('div', null,
          day && day.ship > GB.ship.today() ? h('p', { class: 'pl-warn' }, '⚠ 等 ' + GB.ship.text(day.ship) + '寄出當天再拿。拿了就不能取消，也不能改日期。') : null,
          h('ol', { class: 'sub-steps', type: 'a' },
            h('li', null, packed < n ? h('b', { style: 'color:var(--red)' }, '等包好 ' + n + ' 個再做（現在 ' + packed + '）') : '包好了 ✓'),
            h('li', null, '好賣+「訂單管理」勾這批 ' + n + ' 筆 → 按「取得寄件編號」（取得後 14 天內要寄）'),
            h('li', null, '同一頁按「匯出」，下載 Excel'),
            h('li', null, '回來按下面的按鈕，選剛剛下載的檔')),
          h('div', { class: 'acts' },
            hmBtn(),
            videoBtn(S.settings.hmVideoNo, '看教學影片'),
            h('button', { class: 'btn st sm', onclick: pickImport }, '選好賣+訂單檔'),
            GB.MOCK ? h('button', { class: 'btn sm', onclick: simulateHaomai }, '試用：假裝已下載') : null)) : null],
      [withNo === n && !needPrint({ b, n, labeled }), 'st-label', 'label', '你', '印標籤', lab ? (lab.over ? '過期了，到全家機台重印' : '印好了・' + lab.until + ' 前要交寄') : labeled === n ? '印好了' : '到全家機台印，印好出貨幫手才能貼單。24 小時內要交寄，寄出當天再印',
        !withNo ? null : lab ? h('div', { class: 'acts' },
          h('button', { class: 'btn sm' + (lab.over ? ' st' : ''), type: 'button', onclick: (e) => printLabel(b, true, true, e.currentTarget) }, lab.over ? '重印好了，重新倒數' : '重印了'),
          h('button', { class: 'btn sm', type: 'button', onclick: (e) => printLabel(b, false, false, e.currentTarget) }, '按錯了，還沒印'))
          : labeled < n ? h('button', { class: 'btn st sm', type: 'button', onclick: (e) => printLabel(b, true, false, e.currentTarget) }, '標籤印好了') : null],
      [labeled === n, 'st-label', 'label', '出貨幫手', '貼單', '貼好 ' + labeled + ' / ' + n, withNo ? h('a', { class: 'btn sm st-line st-label', href: helper + '&t=label' }, '看貼單進度') : null],
      [shipped === n, 'st-send', 'send', '出貨幫手', '交寄', shipped ? '已寄出 ' + shipped + ' / ' + n : GB.ship.SEND_BY + '。寄完按「這批已寄出」，消費者會看到「已出貨」',
        shipped < n && withNo ? h('button', { class: 'btn st sm', onclick: () => shipBatch(b, all) }, '這批已寄出')
          : shipped ? h('button', { class: 'btn sm', onclick: () => unship(b, live.filter((o) => o.shipStatus === '已出貨').map((o) => o.orderId)) }, '按錯了，改回未寄出') : null],
    ];
    if (n && shipped === n) steps.forEach((x) => { x[0] = true; }); // 都寄出了：沒勾到「貼好」也算做完，不再倒數
    const at = steps.findIndex((x) => !x[0]);
    const showBtn = (d, i) => !d || i === 1 || i === 5 || (i === 3 && shipped < n); // 做完的步驟收起按鈕；匯出、印標籤、交寄留著「改回」
    const nowSet = new Set([at]);
    if (at === 0 && !steps[1][0]) nowSet.add(1); // 包貨和匯出可以同時做
    const listBox = h('details', { class: 'more b-orders' }, h('summary', null, '這批的 ' + os.length + ' 包'));
    os.forEach((o) => listBox.appendChild(card(o, {
      key: 'seq', showStore: true, dim: closed(o),
      flags: [closed(o) ? h('span', { class: 'pill red' }, o.payStatus + '・不要寄') : null,
        stuck.includes(o) ? h('span', { class: 'pill red' }, held(o)) : null,
        refundOf(o) ? h('span', { class: 'pill o' }, '放退款 ' + GB.money(refundOf(o))) : GB.pile.noMoney(o) ? h('span', { class: 'pill red' }, '多匯，還沒填金額') : null,
        o.packedAt ? h('span', { class: 'pill st st-pack' }, '包好') : null,
        o.haomaiNo ? h('span', { class: 'pill gray mono' }, '好賣+訂單 ' + o.haomaiNo) : null,
        o.shipNo ? h('span', { class: 'pill b mono' }, '寄件編號 ' + o.shipNo) : null,
        o.labeledAt ? h('span', { class: 'pill st st-label' }, '貼好') : null,
        out.includes(o) ? h('span', { class: 'pill red' }, '先不寄') : null].filter(Boolean),
      actions: (S.fields.indexOf('refund') >= 0 && !closed(o) && !o.labeledAt && o.shipStatus !== '已出貨' && (refundOf(o) || backOf(o) > 0 || GB.pile.over(o)) ? [[refundOf(o) ? '改退款' : '放退款', 'sm', () => askRefund(o)]] : []).concat(o.shipStatus === '未匯入' || o.shipStatus === '缺貨'
        ? [phoneBad(o) ? fixPhone(o) : null, codeWait(o) ? ['他在社群了，放行', 'sm', () => okCode(o, true)] : held(o) === TEL_WAIT ? ['問過本人，放行', 'sm', () => okPhone(o)] : timeHeld(o) ? ['問過本人，可以取貨', 'sm', () => okTime(o)] : null, storeBad(o) || (noCheck(o) && !SC.busy) ? ['門市沒問題', 'sm', () => okStore(o)] : null,
          ['不能取貨，移出', 'sm', () => moveOut(o, b, true)], ['移出這批', 'sm', () => moveOut(o, b)]].filter(Boolean)
        : !inHm(o) || closed(o) ? []
          : !o.shipNo ? [['不能取貨，移出', 'sm', () => moveOut(o, b, true)], ['移出這批', 'sm', () => moveOut(o, b)]]
            : end && end < GB.ship.today() ? [['移出這批', 'sm', () => moveOut(o, b)]]
              : timeHeld(o) ? [['問過本人，可以取貨', 'sm', () => okTime(o)]] : [['這包先不寄', 'sm', () => holdShip(o)]]),
    })));
    const fin = at < 0 && !out.length; // 全部寄出了
    return h('div', { class: 'card batch-card' + (fin ? ' dim' : '') },
      h('div', { class: 'row' },
        h('div', { class: 'b-id' }, b),
        h('div', { class: 'grow' }, h('b', null, pname(b.charAt(0)) + '・第 ' + b.slice(1) + ' 批'), h('div', { class: 'fine' }, n + ' 個包裹' + (fin ? '・全部寄出了' : out.length ? (n && at < 0 ? '寄出了' : '') + '・另外 ' + out.length + ' 包先不寄' : ''))),
        fin ? h('span', { class: 'pill st st-send' }, '已寄出') : null),
      S.plans && left.length ? h('div', { class: 'row b-day' },
        h('div', { class: 'grow' }, h('b', null, day ? '📅 ' + GB.ship.text(day.ship) + '寄出' : '📅 沒有選寄出日'),
          h('div', { class: 'fine' }, !lock ? '要改日期就解散，重新問大家' : '🔒 不能解散了' + (end ? '，最晚 ' + GB.ship.md(end) + ' 寄' : ''))),
        h('button', { class: 'btn sm', type: 'button', onclick: () => (lock ? delaySheet(b, left) : dissolve(b, all, os)) }, lock ? '晚幾天寄' : '解散這批')) : null,
      lab && at >= 0 ? GB.labelBar(lab) : null,
      gone.length ? h('div', { class: 'warn-box' }, '⚠ ' + gone.length + ' 筆排進來後取消了：' + gone.map((o) => seqLabel(o) + ' ' + (o.name || '')).join('、') +
        '。包裹拿出來不要寄' + (gone.some((o) => o.shipStatus !== '未匯入') ? '，也要到好賣+取消那筆訂單' : '')) : null,
      out.length ? h('div', { class: 'warn-box' }, '⚠ ' + out.length + ' 包先不寄，請拿出來',
        byReason(out, (o) => (timeHeld(o) === TIME_NO ? '他不方便取貨' : '改了日期，他還沒回')).map(([why, xs]) => h('div', { class: 'wb-l' }, why + '：' + names(xs)))) : null,
      lasts.length && at >= 0 ? h('div', { class: 'rf-note' }, h('b', null, '最後包：' + lasts.length + ' 包' + (rfs.length ? '，要放退款共 ' + sumRefund(rfs) : '')),
        h('div', null, lasts.slice(0, 5).map((o) => [seqLabel(o), o.name || '', o.also ? (1 + o.also.length) + ' 筆裝一包' : '', refundOf(o) ? GB.money(refundOf(o)) : GB.pile.noMoney(o) ? '多匯，還沒填金額' : ''].filter(Boolean).join(' ')).join('、') + (lasts.length > 5 ? '…等 ' + lasts.length + ' 包' : ''))) : null,
      bad ? h('div', { class: 'warn-box' }, '⚠ ' + bad + ' 筆好賣+的門市和消費者填的不一樣，在「要處理」') : null,
      stuck.length ? h('div', { class: 'warn-box' }, '⚠ ' + stuck.length + ' 筆還不能匯出',
        byReason(stuck, held).map(([why, xs]) => h('div', { class: 'wb-l' }, why + '：' + names(xs))),
        h('div', { class: 'wb-l' }, '在下面「這批的 ' + os.length + ' 包」改好，或移出這批')) : null,
      n ? h('ol', { class: 'bsteps' }, steps.map(([d, st, ic, who, t, sub, btn], i) => h('li', { class: st + (d ? ' done' : nowSet.has(i) ? ' now' : '') },
        h('span', { class: 'bdot', 'aria-hidden': 'true' }, d ? '✓' : GB.icon(ic)),
        h('div', { class: 'grow' }, h('b', null, (i + 1) + ' ' + t), h('span', { class: 'who' }, who), h('div', { class: 'fine' }, sub),
          btn && showBtn(d, i) && btn.tagName === 'DIV' ? btn : null),
        btn && showBtn(d, i) && btn.tagName !== 'DIV' ? btn : null))) : null,
      listBox);
  }

  async function shipBatch(b, all) {
    const out = all.filter(heldOut);
    const live = all.filter((o) => !heldOut(o));
    const n = live.length;
    const c = (fn) => live.filter(fn).length;
    const lines = ['第 ' + b + ' 批交寄了嗎？', '包好 ' + c((o) => !!o.packedAt) + ' / ' + n + '・貼好 ' + c((o) => !!o.labeledAt) + ' / ' + n];
    const noNo = c((o) => !o.shipNo);
    const bd = batchDay(live);
    if (bd && bd.ship > GB.ship.today()) lines.push('⚠ 跟消費者說的是 ' + GB.ship.text(bd.ship) + '寄，今天還沒到');
    if (out.length) lines.push('⚠ ' + out.length + ' 包先不寄，不會改成已出貨：' + names(out));
    const lab = GB.ship.label(infoOf(b));
    if (lab && lab.over) lines.push('⚠ 標籤' + lab.until + ' 過期了，要重印才寄得出去');
    if (noNo) lines.push('⚠ ' + noNo + ' 筆還沒有寄件編號，不會改成已出貨');
    if (c((o) => !!o.shipNo && !o.labeledAt)) lines.push('⚠ 有包裹還沒勾「貼好」，確定都貼了再按');
    lines.push('按了之後，消費者會看到「已出貨，等全家簡訊取貨」。');
    const day = await GB.askSent(lines, batchDay(live.filter((o) => o.shipStatus !== '已出貨')));
    if (!day) return;
    try {
      const res = await GB.api('shipBatch', { batch: b, sentOn: day });
      applyRows(res.rows);
      render();
      const ids = res.rows.map((r) => toObj(r).orderId);
      toast('第 ' + b + ' 批 ' + res.count + ' 筆已出貨' + (res.skipped.length ? '；' + res.skipped.length + ' 筆沒改：' + res.skipped[0].reason : ''), !!res.skipped.length, res.count ? {
        label: '復原', fn: () => unship(b, ids),
      } : null);
    } catch (e) { toast(e.message, true); }
  }
  async function unship(b, ids) {
    if (!ids.length) return;
    try { const r2 = await GB.api('shipBatch', { batch: b, orderIds: ids, undo: true }); applyRows(r2.rows); render(); toast('第 ' + b + ' 批改回未寄出'); } catch (e) { toast(e.message, true); }
  }

  // 匯款的團，好賣+的金額規則：每一筆都用同樣的金額，錯了整檔都不收（和 Code.gs 的 hmMoneyProblem_ 一樣）。取貨付款的每包檢查，見 moneyBad
  function moneyProblem() {
    const a = Number(S.settings.hmItem), b = Number(S.settings.hmShip);
    if (GB.pile.fits(a, b)) return '';
    return '「設定」分頁的好賣+金額不對（商品 ' + a + '＋運費 ' + b + '）：商品要 10～20000、運費 0～200，加起來要 60～20000';
  }
  async function runExport(all, btn, batch) {
    if (SC.busy) { toast('正在檢查門市，等幾秒再按一次', true); return; }
    if (moneyProblem() && all.some((o) => !cod(o))) { toast(moneyProblem(), true); return; }
    const rows = all.filter((o) => !held(o));
    const bad = all.filter((o) => held(o));
    const badText = bad.slice(0, 5).map((o) => seqLabel(o) + ' ' + (o.name || '') + '（' + held(o) + '）').join('、') + (bad.length > 5 ? '…' : '');
    if (!rows.length) { toast('還不能匯出：' + badText, true); return; }
    if (!(await GB.ask('匯出第 ' + batch + ' 批 ' + rows.length + ' 筆的好賣+匯單檔？\n匯出後消費者就不能再改門市和手機。' + (bad.length ? '\n\n⚠ 另外 ' + bad.length + ' 筆先不匯出：' + badText : ''), '匯出'))) return;
    btn.disabled = true;
    try {
      const X = await loadXlsx();
      const res = await GB.api('exportHaomai', { orderIds: rows.map((o) => o.orderId), oneBox: true }); // oneBox：這一版會算「裝同一包，包材只收一次」
      const done = res.rows.map(toObj);
      done.forEach((o) => { const i = S.byId.get(o.orderId); if (i !== undefined) S.rows[i] = o; });
      const packs = parcels(done);
      const files = done.length ? downloadHaomai(X, packs, res.settings || S.settings, batch) : [];
      render();
      if (res.skipped.length) toast(res.skipped.length + ' 筆不能匯出：' + res.skipped.slice(0, 3).map((x) => x.orderId + ' ' + x.reason).join('、'), true);
      if (done.length) uploadGuide(files, packs, batch);
    } catch (e) {
      toast(e.message, true);
      btn.disabled = false;
    }
  }
  // 已經匯出過的：重新產生一次檔案（不改任何狀態）
  async function redownload(rows, batch, btn) {
    btn.disabled = true;
    try { uploadGuide(downloadHaomai(await loadXlsx(), rows, S.settings, batch), rows, batch); } catch (e) { toast(e.message, true); }
    btn.disabled = false;
  }
  /**
   * 同一次匯出的＝同一個匯單檔（exportedAt 一樣），照序號排；好賣+已經收的（有好賣+訂單編號）不算。
   * 第 1 筆資料在 Excel 第 20 列，好賣+說的「第 N 行」就是這個列號（2026-12-19 實測）。
   */
  const HM_FIRST = 20;
  const bySeq = (a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0);
  function sentFiles(batch) {
    const m = new Map();
    parcels(S.rows.filter((o) => o.batch === batch && o.shipStatus === '已匯入好賣+' && !o.haomaiNo && !o.shipNo)).forEach((o) => {
      const k = String(o.exportedAt);
      if (!m.has(k)) m.set(k, { at: k, rows: [], gone: [] });
      m.get(k)[closed(o) ? 'gone' : 'rows'].push(o);
    });
    return Array.from(m.values()).filter((f) => f.rows.length).map((f) => {
      f.rows.sort(bySeq);
      const had = lastFile(batch, f.at);
      f.stale = had ? had !== idList(f.rows) : f.gone.length > 0; // 下載之後名單變過：舊檔的第幾行對不到人
      return f;
    }).sort((a, b) => b.at.localeCompare(a.at));
  }
  // 記住這台裝置最後下載的匯單檔裡有誰（只存訂單編號）
  const FILE_KEY = 'gb_hmfile';
  const idList = (rows) => rows.map((o) => o.orderId).join(',');
  function fileMemo() { try { return JSON.parse(localStorage.getItem(FILE_KEY)) || {}; } catch (e) { return {}; } }
  const lastFile = (batch, at) => fileMemo()[batch + '|' + at];
  function rememberFile(batch, rows) {
    if (!batch || !rows.length) return;
    const k = batch + '|' + rows[0].exportedAt;
    const all = Object.entries(fileMemo()).filter((x) => x[0] !== k).slice(-29).concat([[k, idList(rows)]]);
    try { localStorage.setItem(FILE_KEY, JSON.stringify(Object.fromEntries(all))); } catch (e) { /* 存不了就當作沒下載過 */ }
  }
  /** 好賣+的紅字（或只打數字）→ 第幾行。例：「檔案內容有問題，第 20 行後無法處理! 常溫訂單價格錯誤，應於 $60 與 $20,000 之間」 */
  function hmLine(text) {
    const t = String(text).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    const m = t.match(/第\s*(\d{1,4})\s*[行列]/) || t.match(/^\s*(\d{1,4})\s*[行列]?\s*$/);
    if (!m) return { line: 0, why: '' };
    const rest = t.slice(m.index + m[0].length).replace(/^\s*後?\s*無法處理\s*[!！。，,]*/, '').replace(/\s+/g, ' ').trim();
    return { line: Number(m[1]), why: rest };
  }
  // 好賣+說匯單檔有錯：貼上紅字 → 看是誰 → 拿掉他，馬上下載新檔案
  function rejectSheet(batch) {
    const files = sentFiles(batch);
    if (!files.length) { toast('第 ' + batch + ' 批沒有等好賣+收的訂單', true); return; }
    let file = files[0];
    let hit = null;
    const close = () => bg.remove();
    const out = h('div', { 'aria-live': 'polite' });
    const input = h('textarea', { rows: 3, maxlength: 300, placeholder: '例：檔案內容有問題，第 23 行後無法處理! …', 'aria-label': '好賣+的錯誤訊息或第幾行', oninput: () => show() });
    const btn = h('button', { class: 'btn big full danger', type: 'button', onclick: () => send() }, '拿掉這筆，下載新檔案');
    const pickFile = files.length > 1 ? h('label', { class: 'fine' }, '哪一個檔案？ ', h('select', { onchange: (e) => { file = files[Number(e.target.value)]; show(); } },
      files.map((f, i) => h('option', { value: String(i) }, f.at.slice(5, 16) + ' 匯出的（' + f.rows.length + ' 筆）')))) : null;
    function show() {
      const { line, why } = hmLine(input.value);
      hit = null;
      btn.disabled = true;
      clear(out);
      if (!input.value.trim()) return;
      if (file.stale) {
        out.append(h('div', { class: 'edit-warn' }, '⚠ 下載檔案之後，這批的名單變過' + (file.gone.length ? '（' + file.gone.map((o) => seqLabel(o) + ' ' + (o.name || '')).join('、') + ' 取消了）' : '') + '，舊檔案的第幾行已經對不到人。先下載新檔案、重新上傳，還有紅字再回來。'),
          h('button', { class: 'btn st st-hm full', type: 'button', onclick: (e) => { const rows = file.rows; redownload(rows, batch, e.currentTarget); close(); } }, '下載新檔案（' + file.rows.length + ' 筆）'));
        return;
      }
      const last = HM_FIRST + file.rows.length - 1;
      if (!line) { out.append(h('p', { class: 'fine' }, '找不到第幾行，請把紅字整句貼上，或只打數字')); return; }
      const at = file.rows[line - HM_FIRST];
      if (/價格|金額|運費/.test(why) && !(at && cod(at))) { // 取貨付款的每筆金額不同：拿掉那一筆就好，往下走
        out.append(h('div', { class: 'edit-warn' }, '⚠ 這是金額不對。每一筆的金額都一樣，拿掉一筆沒有用：' + (moneyProblem() || '請檢查「設定」分頁的好賣+商品金額和運費，改好後按「再下載一次」。')));
        return;
      }
      if (line < HM_FIRST || line > last) { out.append(h('div', { class: 'edit-warn' }, '⚠ 這個檔案的訂單在第 ' + HM_FIRST + '～' + last + ' 行，沒有第 ' + line + ' 行。確認一下是不是上傳了別的檔案')); return; }
      const o = file.rows[line - HM_FIRST];
      hit = { o, why: why || '第 ' + line + ' 行有錯' };
      out.append(h('div', { class: 'card hm-hit' },
        h('div', { class: 'fine' }, '第 ' + line + ' 行是'),
        h('div', { class: 'key name' }, h('span', { class: 'seq mono' }, seqLabel(o)), ' ', o.name),
        h('div', { class: 'info' }, [o.phone, GB.pile.item(o)].join('・')),
        h('div', { class: 'fine' }, '📍 ' + storeLabel(o)),
        cod(o) ? h('div', { class: 'fine' }, '取貨付 ' + codTotal(o) + '（' + codParts(o) + '）') : null,
        h('div', { class: 'fine' }, '拿掉後放到「要處理」，其他 ' + (file.rows.length - 1) + ' 筆的序號不變。' + (o.packedAt ? '這個包裹已經包好了，要請出貨幫手拿出來。' : ''))));
      btn.disabled = false;
    }
    async function send() {
      const { o, why } = hit;
      const at = file.at;
      btn.disabled = true;
      btn.textContent = '處理中…';
      try {
        const X = await loadXlsx();
        const res = await GB.api('rejectHaomai', { batch, orderId: o.orderId, reason: why });
        res.rows.forEach(putRow);
        close();
        render();
        toast(res.was + ' ' + (o.name || '') + ' 拿掉了，在「要處理」');
        if (res.packed) await GB.tell('⚠ 包裹 ' + res.was + ' ' + (o.name || '') + ' 已經包好了，請出貨幫手拿出來，先不要寄。');
        const left = (sentFiles(batch).find((f) => f.at === at) || { rows: [] }).rows;
        if (left.length) uploadGuide(downloadHaomai(X, left, S.settings, batch), left, batch, true);
      } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = '拿掉這筆，下載新檔案'; }
    }
    const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) close(); } },
      h('div', { class: 'sheet', role: 'dialog', 'aria-label': '好賣+說檔案有錯' },
        h('div', { class: 'row' }, h('h2', { class: 'grow' }, '好賣+說檔案有錯'), h('button', { class: 'btn icon', type: 'button', 'aria-label': '關閉', onclick: close }, '✕')),
        h('p', { class: 'fine' }, '把好賣+的紅字貼上來，或只打第幾行。好賣+一次只說一筆，拿掉後再上傳一次；還有錯就再回來這裡。'),
        pickFile, h('div', { class: 'form' }, h('label', null, '紅字或第幾行', input)), out, btn));
    document.body.appendChild(bg);
    show();
    input.focus();
  }
  async function unexport(rows, batch) {
    if (!(await GB.ask('第 ' + batch + ' 批 ' + rows.length + ' 筆改回「未匯出」？\n只有好賣+上傳失敗、或好賣+那邊已經取消這批時才要按。\n改回後消費者又可以改門市。', '改回未匯出', true))) return;
    try {
      await save([].concat(...rows.map(inPack)).map((o) => change(get(o.orderId), { shipStatus: '未匯入' })));
      render();
      toast('第 ' + batch + ' 批改回未匯出');
    } catch (e) { toast(e.message, true); }
  }

  // 匯出後的下一步：檔案在哪、怎麼上傳到好賣+（一直留在畫面上，按「好」才關）
  function uploadGuide(files, rows, batch, again) {
    const close = () => bg.remove();
    const names = files.map((f) => f.name);
    const bg = h('div', { class: 'sheet-bg' },
      h('div', { class: 'sheet st-hm up-guide', role: 'dialog', 'aria-label': '上傳到好賣+' },
        h('div', { class: 'now-hero st-hm', style: 'margin-bottom:10px' }, GB.icon('up', 'play'),
          h('div', { class: 'now-k' }, '下一步'),
          h('div', { class: 'now-t' }, again ? '上傳這個新檔案' : '把檔案上傳到好賣+'),
          h('div', { class: 'now-s' }, again ? '剩下 ' + rows.length + ' 筆。舊檔案不要再用了。' : '第 ' + batch + ' 批 ' + rows.length + ' 筆已匯出，消費者不能再改門市。')),
        h('ol', { class: 'up-steps' },
          h('li', null, '檔案已下載：', names.map((n) => h('b', { class: 'mono', style: 'display:block;overflow-wrap:anywhere' }, n)),
            h('span', { class: 'fine' }, '手機在「檔案」App 的「下載項目」，電腦在「下載」資料夾')),
          h('li', null, '按下面「打開好賣+」，登入後到', h('b', null, '「賣家訂單」→「大量匯單」')),
          h('li', null, '選這個檔案上傳，看到訂單成立就好'),
          h('li', null, '這批都包好後，再回來做卡片第 3 步「拿寄件編號」')),
        h('div', { class: 'up-btns' },
          hmBtn('st big full'),
          videoBtn(S.settings.hmVideoUp, '看上傳教學影片'),
          h('button', { class: 'btn full', onclick: () => { close(); redownload(rows, batch, { disabled: false }); } }, '沒下載到？再下載一次')),
        GB.MOCK ? h('details', { class: 'more' }, h('summary', null, '試用版：看檔案內容（假資料）'), files.map((f) => hmTable(f.aoa))) : null,
        h('button', { class: 'btn full', style: 'margin-top:6px', onclick: () => { close(); rejectSheet(batch); } }, '好賣+出現紅字？'),
        h('button', { class: 'btn big full', style: 'margin-top:6px', onclick: close }, '好')));
    document.body.appendChild(bg);
  }

  // 好賣+訂單檔：在批次卡片第 3 步按「選好賣+訂單檔」
  let fileInput = null;
  const pickImport = () => fileInput && fileInput.click();
  function ensureInput() {
    if (fileInput && document.body.contains(fileInput)) return;
    fileInput = h('input', { type: 'file', accept: '.xlsx,.xls,.csv', class: 'hidden', 'aria-hidden': 'true', onchange: () => { if (fileInput.files[0]) runImport(fileInput.files[0]); fileInput.value = ''; } });
    document.body.appendChild(fileInput);
  }

  // 試用版：用「已匯出、還沒有寄件編號」的訂單，做一份跟好賣+一樣格式的訂單檔（022132 的店名用全家的正式名稱，示範門市對不上）
  function simulateHaomai() {
    const rows = parcels(S.rows.filter((o) => !closed(o) && o.shipStatus === '已匯入好賣+' && !o.shipNo));
    if (!rows.length) { toast('先在批次卡片按「匯出」，好賣+才會有這批訂單', true); return; }
    const STORE = { '022130': '六張黎店', '022131': '樹林新柑園店', '022132': '八德新市店' };
    const rnd = (n) => Array.from({ length: n }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'.charAt(Math.floor(Math.random() * 32))).join('');
    const csv = (v) => '"' + String(v).replace(/"/g, '""') + '"';
    const lines = [['訂單編號', '取件人姓名', '商品名稱', '寄件編號', '取件店號', '取件店名', '訂單狀態']].concat(rows.map((o) => [
      'L26C' + rnd(6), o.name, hmProduct(o), '8' + String(Math.floor(Math.random() * 1e10)).padStart(10, '0'), o.storeCode, STORE[o.storeCode] || o.storeName, '待寄件']));
    const text = '﻿' + lines.map((r) => r.map(csv).join(',')).join('\r\n');
    runImport(new File([text], '好賣+訂單檔（模擬）.csv', { type: 'text/csv' }));
  }

  async function runImport(file) {
    try {
      const X = await loadXlsx();
      const parsed = await parseHaomai(X, file);
      if (!parsed.items.length) { toast(parsed.total ? '檔案裡的訂單都不是這個系統匯出的（商品名稱開頭沒有訂單編號）' : '檔案裡沒有訂單', true); return; }
      const res = await GB.api('importHaomai', { items: parsed.items });
      if (res.batchInfo) S.info = res.batchInfo;
      res.rows.map(toObj).forEach((o) => { const i = S.byId.get(o.orderId); if (i !== undefined) S.rows[i] = o; });
      render();
      const lines = ['更新 ' + res.updated + ' 筆' + (res.shipped ? '（' + res.shipped + ' 筆已出貨）' : '') + (res.same ? '，' + res.same + ' 筆沒有變動' : '')];
      if (res.mismatch.length) lines.push('⚠ ' + res.mismatch.length + ' 筆好賣+的門市和消費者填的不一樣：' + res.mismatch.join('、') + '（在「要處理」）');
      if (res.cancelled.length) lines.push('⚠ ' + res.cancelled.length + ' 筆在好賣+已取消：' + res.cancelled.join('、'));
      if ((res.extra || []).length) lines.push('⚠ ' + res.extra.join('、') + ' 已經和別筆裝同一包，好賣+卻還有它自己的一張單。請到好賣+取消，不然會寄兩次');
      if ((res.meet || []).length) lines.push('⚠ ' + res.meet.join('、') + ' 是面交，好賣+卻有它的單。請到好賣+取消，不然會寄出去');
      if (res.unknown.length) lines.push(res.unknown.length + ' 筆系統裡找不到：' + res.unknown.slice(0, 5).join('、'));
      if (parsed.total > parsed.items.length) lines.push((parsed.total - parsed.items.length) + ' 筆不是這個系統匯出的，略過');
      const touched = new Set(res.rows.map((r) => toObj(r).batch).filter(Boolean));
      touched.forEach((b) => {
        const live = parcels(S.rows.filter((o) => o.batch === b && !closed(o)));
        lines.push('第 ' + b + ' 批：有寄件編號 ' + live.filter((o) => o.shipNo).length + ' / ' + live.length + (live.every((o) => o.shipNo) ? '，再來印標籤' : ''));
      });
      await GB.tell(lines.join('\n'));
    } catch (e) { toast(e.message, true); }
  }

  // ---------- 好賣+檔案（.xls 匯單檔、好賣+訂單檔）：用 SheetJS，要用時才載入 ----------
  let xlsxP = null;
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (!xlsxP) {
      xlsxP = new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = 'assets/vendor/xlsx.full.min.js';
        sc.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error('Excel 工具載入失敗')));
        sc.onerror = () => { xlsxP = null; reject(new Error('Excel 工具載入失敗，請檢查網路後再試')); };
        document.head.appendChild(sc);
      });
    }
    const at = outs;
    return xlsxP.then((X) => (at === outs ? X : new Promise(() => {}))); // 等的時候回到登入頁了：停在這裡
  }

  // 好賣+「大量匯單」範本的版面：第 1-18 列說明、第 19 列標題、第 20 列起資料，全部存成文字（店號開頭的 0 才不會不見）
  const HM_HELP = ['好賣+ 大量匯單', '匯入欄位說明', '1. 取件人姓名：(必填欄位) 取件時所看到名稱，請確實填寫', '2. 取件人手機：(必填欄位) 10 碼數字，勿使用「-」符號',
    '3. 取件門市：(必填欄位) 請填寫門市服務代號 6 碼數字', '4. 商品金額：(必填欄位) 請填數字，10 ≦ 商品金額≦ 20000', '5. 運費金額：(必填欄位) 請填寫數字，0 ≦ 運費金額 ≦ 200',
    '6. 訂購日期：(必填欄位) 請填寫買家下訂日期，並以西元年註記', '7. 商品：請賣家自行填入商品名稱。', '匯入檢核', '一次最多可以上傳 500 筆商品資料', '（本檔由團購對帳系統產生）', '注意事項：',
    '1. 必填欄位請務必帶值', '2. 每個欄位的儲存格格式皆為文字', '3. 訂單金額區間：60 ≦ (商品金額  + 運費金額) ≦ 20000', '', ''];
  const HM_HEAD = ['取件人姓名', '取件人手機', '取件門市', '商品金額', '運費金額', '訂購日期', '商品'];
  // 試算表公式注入：開頭是 = + - @ 的字前面加 '
  const safeText = (v) => { const t = String(v == null ? '' : v).replace(/[\u0000-\u001F]/g, ' ').trim(); return /^[=+\-@]/.test(t) ? "'" + t : t; };
  function hmProduct(o) {
    const item = [o.productName || pname(o.product), inPack(o).map((x) => [x.variant, x.qty !== '' && x.qty !== undefined ? '×' + x.qty : ''].filter(Boolean).join(' ')).join('＋')].filter(Boolean).join(' ');
    return (o.orderId + ' ' + item).slice(0, 60); // 開頭一定是訂單編號：匯入好賣+訂單檔時靠它對回來
  }
  function downloadHaomai(X, rows, settings, batch) {
    rows = rows.slice().sort(bySeq); // 一定照序號排：每次下載的列號才會一樣，好賣+說第幾行才找得到人
    const d = new Date();
    const day = d.getFullYear() + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + String(d.getDate()).padStart(2, '0');
    const stamp = day.replace(/\//g, '') + '_' + String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0');
    const item = Number((settings && settings.hmItem) || 21);
    const wrong = rows.find((o) => !GB.pile.due(inPack(o), item)); // 後端已經擋過；這裡再看一次，不要產生金額是 0 的檔案
    if (wrong) throw new Error(seqLabel(wrong) + ' ' + (wrong.name || '') + ' 的取貨金額看不懂，請先改單');
    const ship = String((settings && settings.hmShip) === 0 ? 0 : ((settings && settings.hmShip) || 39));
    const files = [];
    rememberFile(batch, rows);
    for (let k = 0; k * 500 < rows.length; k++) {
      const part = rows.slice(k * 500, k * 500 + 500);
      const aoa = HM_HELP.map((t) => [t]).concat([HM_HEAD],
        part.map((o) => [safeText(o.name), GB.normPhone(o.phone), String(o.storeCode), String(GB.pile.due(inPack(o), item)), ship, day, safeText(hmProduct(o))]));
      const ws = {};
      aoa.forEach((row, r) => row.forEach((v, c) => { if (v !== '') ws[X.utils.encode_cell({ r, c })] = { t: 's', v: String(v), z: '@' }; }));
      ws['!ref'] = X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: 6 } });
      ws['!cols'] = [12, 14, 10, 10, 10, 12, 44].map((w) => ({ wch: w }));
      const wb = X.utils.book_new();
      X.utils.book_append_sheet(wb, ws, '大量匯單');
      const n = rows.length > 500 ? '_' + (k + 1) : '';
      const fname = '好賣+匯單_' + (batch ? '第' + batch + '批_' : '') + rows.length + '筆_' + stamp + n + '.xls'; // 檔名帶批次和筆數：看得出是哪一批，拿掉一筆後的新檔也不會和舊檔同名
      try { X.writeFile(wb, fname, { bookType: 'biff8' }); } catch (e) { /* 試用版的網頁可能不讓下載，引導視窗裡看得到內容 */ }
      files.push({ name: fname, aoa: aoa.slice(HM_HELP.length) });
    }
    return files;
  }
  // 試用版：有些網頁不讓下載，把匯單檔內容直接秀出來
  function hmTable(aoa) {
    return h('div', null, h('div', { class: 'hm-prev' }, h('table', null,
      h('thead', null, h('tr', null, aoa[0].map((t) => h('th', null, t)))),
      h('tbody', null, aoa.slice(1, 51).map((r) => h('tr', null, r.map((v) => h('td', null, v))))))),
    aoa.length > 51 ? h('p', { class: 'fine' }, '…還有 ' + (aoa.length - 51) + ' 筆') : null);
  }
  async function parseHaomai(X, file) {
    if (file.size > 10 * 1024 * 1024) throw new Error('檔案太大了（超過 10MB），請確認是好賣+匯出的訂單檔');
    const wb = X.read(await file.arrayBuffer(), { type: 'array', raw: true }); // raw：CSV 的店號 022130 不要變成數字
    const ws = wb.Sheets[wb.SheetNames[0]];
    const aoa = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    const hi = aoa.findIndex((r) => r.indexOf('訂單編號') >= 0 && r.indexOf('商品名稱') >= 0);
    if (hi < 0) throw new Error('看不懂這個檔案：找不到「訂單編號」和「商品名稱」欄，請用好賣+「訂單管理」匯出的檔案');
    const col = {};
    aoa[hi].forEach((t, i) => { col[String(t).trim()] = i; });
    const v = (r, k) => (col[k] === undefined ? '' : String(r[col[k]] == null ? '' : r[col[k]]).trim());
    const rows = aoa.slice(hi + 1).filter((r) => v(r, '訂單編號'));
    const items = [];
    rows.forEach((r) => {
      const m = v(r, '商品名稱').match(/^([A-Za-z]-\d{1,6})(\s|$)/);
      if (!m) return;
      const st = v(r, '訂單狀態');
      items.push({
        orderId: m[1].toUpperCase(), haomaiNo: v(r, '訂單編號'), storeCode: v(r, '取件店號'), storeName: v(r, '取件店名'), shipNo: v(r, '寄件編號'),
        shipped: !!v(r, '寄件日期') || !!v(r, '取貨日期') || /已寄|配送|到店|取貨|完成/.test(st),
        cancelled: !!v(r, '取消日期') || /取消/.test(st),
      });
    });
    return { items, total: rows.length };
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
      h('div', { class: 'info' }, uniq(os.map((o) => (o.social ? socialTag(o.social) : ''))).concat(uniq(os.map((o) => o.phone)))
        .map((t, i) => [i ? '・' : '', hl(t, q.trim())])),
      h('div', { class: 'pc-login' }, h('span', { 'aria-hidden': 'true' }, '🔑'), h('span', { class: 'grow' }, uniq(os.map((o) => o.email)).map((t, i) => [i ? '、' : '', hl(t, q.trim())]), live.some((o) => !o.email) ? h('b', { class: 'warn' }, ' 有訂單沒有 Email') : live.some((o) => !isGmail(o.email)) ? h('b', { class: 'warn' }, ' 不是 Gmail') : null),
        h('button', { class: 'btn sm', type: 'button', 'aria-label': '改 ' + (names[0] || '') + ' 的登入帳號', onclick: () => openLogin(os) }, '改登入帳號')),
      p.store ? h('div', { class: 'fine' }, '🏪 ' + p.store) : null,
      h('div', { class: 'ol' }, os.map((o) => {
        const [t, c] = stageText(o);
        return h('button', { class: 'orow' + (closed(o) ? ' dim' : '') + (S.product && o.product !== S.product ? ' other' : ''), onclick: () => openDetail(o.orderId) },
          h('span', { class: 'pn' }, pname(o.product)),
          h('span', { class: 'pv' }, [o.variant, o.qty !== '' ? '×' + o.qty : ''].filter(Boolean).join(' '),
            o.payLast5 ? h('span', { class: 'mono' }, ' ・', hl(o.payLast5, q.trim())) : null),
          h('span', { class: 'pa' }, money(o.amount)),
          h('span', { class: 'pill ' + c }, t),
          o.buyerNote ? h('span', { class: 'on fine' }, '💬 他的備註：' + o.buyerNote) : null);
      })));
  }

  function viewAll() {
    const q = S.q.all;
    const every = people(q);
    const odd = every.filter((os) => os.some((o) => !closed(o) && !isGmail(o.email))); // 可能登入不了的人
    if (odd.length || S.odd) body.appendChild(h('div', { class: 'prod-tabs ctabs', role: 'tablist', 'aria-label': '看哪些人' }, [[false, '全部', every.length], [true, '🔑 不是 Gmail', odd.length]].map(([k, t, n]) => h('button', {
      class: !!S.odd === k ? 'on' : '', role: 'tab', 'aria-selected': String(!!S.odd === k), onclick: () => { S.odd = k; S.limit = PAGE; renderBody(); },
    }, t, h('span', { class: 'cnt' }, n)))));
    if (S.odd) body.appendChild(h('p', { class: 'fine pad' }, '這些人的信箱不是 Gmail，可能登入不了。問到他的 Google 帳號後，按「改登入帳號」。'));
    const list = S.odd ? odd : every;
    if (!list.length) {
      body.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, q ? '找不到「' + q + '」' : S.odd ? '大家都是 Gmail' : '還沒有訂單')));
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

  // ---------- 💬 訊息：消費者在「訂單問題聯絡」留的話，一筆訂單一個對話，標示處理到哪 ----------
  let MSG = new Map();
  let msgAt = 0; // 上次拿訊息的時間
  let ibTabs = null;
  function setMsgs(list) {
    MSG = new Map();
    list.forEach((m) => { if (!MSG.has(m.id)) MSG.set(m.id, []); MSG.get(m.id).push(m); });
    msgWait.forEach((x, id) => putMsgs(id, msgsOf(id)));
    msgAt = Date.now();
  }
  // 狀態按了畫面就先變，後端在背景存（Google 那邊要好幾秒）。msgWait＝還沒存完的：訂單編號 → [狀態…]
  const msgWait = new Map();
  const msgQueue = new Map(); // 同一筆訂單照按的順序存
  let msgRev = 0; // 有改過就加一：改之前就送出的「拿訊息」回來時不能蓋掉
  function putMsgs(id, list) { MSG.set(id, list.concat(msgWait.get(id) || [])); }
  async function sendState(id, status) {
    const tmp = { t: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' '), id, r: '狀態', w: S.user, x: status };
    const done = () => {
      const left = msgWait.get(id).filter((m) => m !== tmp);
      if (left.length) msgWait.set(id, left); else msgWait.delete(id);
      msgRev++;
    };
    msgWait.set(id, (msgWait.get(id) || []).concat(tmp));
    MSG.set(id, msgsOf(id).concat(tmp));
    msgRev++;
    const job = (msgQueue.get(id) || Promise.resolve()).catch(() => {}).then(() => GB.api('msgStatus', { orderId: id, status }));
    msgQueue.set(id, job);
    try {
      const res = await job;
      const n = msgsOf(id).length;
      done();
      putMsgs(id, res.messages);
      if (msgsOf(id).length !== n) quietRefresh(); // 剛好有新留言
    } catch (e) {
      done();
      MSG.set(id, msgsOf(id).filter((m) => m !== tmp));
      quietRefresh();
      throw e;
    }
  }
  // 背景存完才要更新畫面時用：不打斷正在打的字
  function quietRefresh() {
    if (S.view === 'msg') refreshInbox();
    else if (!document.querySelector('.sheet-bg') && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) render();
  }
  window.addEventListener('beforeunload', (e) => { if (msgWait.size) { e.preventDefault(); e.returnValue = ''; } });
  const msgsOf = (id) => MSG.get(id) || [];
  const stateOf = (o) => GB.msgState(msgsOf(o.orderId));
  const talk = (o) => msgsOf(o.orderId).filter((m) => m.r === '消費者' || m.r === '團主');
  const lastTalk = (o) => { const ms = talk(o); return ms[ms.length - 1] || null; };
  const MSG_TABS = [['待回覆', 'red'], ['處理中', 'o'], ['處理完', 'green'], ['封存', 'gray']];
  const msgPill = (s) => h('span', { class: 'pill ' + (MSG_TABS.find((t) => t[0] === s) || ['', 'gray'])[1] }, s);
  // 新的在上面；tab 空白＝全部（不含封存）
  const threads = (tab) => mine().filter((o) => lastTalk(o) && (tab ? stateOf(o) === tab : stateOf(o) !== '封存'))
    .sort((a, b) => String(lastTalk(b).t).localeCompare(String(lastTalk(a).t)));
  const narrow = () => window.matchMedia('(max-width: 759px)').matches;
  const loadImage = (id) => GB.api('getImage', { id });

  function openInbox(id) {
    S.thread = id || '';
    S.q.msg = '';
    S.msgTab = id ? stateOf(get(id)) : ['待回覆', '處理中'].find((t) => threads(t).length) || '';
    go('msg');
    loadMsgs();
  }

  // 打開訊息時、之後每分鐘自動拿新訊息；正在打字不會被打斷（只換清單和對話，不動輸入框）
  async function loadMsgs(byHand) {
    if (!byHand && Date.now() - msgAt < 15000) return;
    const snap = () => JSON.stringify(Array.from(MSG.values()));
    try {
      const before = snap();
      const rev = msgRev;
      const list = (await GB.api('messages')).messages;
      if (rev !== msgRev) { if (byHand) toast('已是最新訊息'); return; } // 等的時候改過狀態或回覆過，下次再拿
      setMsgs(list);
      if (S.view === 'msg' && before !== snap()) refreshInbox();
      if (byHand) toast('已是最新訊息');
    } catch (e) { if (byHand) toast(e.message, true); }
  }
  setInterval(() => { if (S.view === 'msg' && GB.getToken() && document.visibilityState === 'visible') loadMsgs(); }, 60000);

  function chat(o) {
    return h('div', { class: 'chat' }, msgsOf(o.orderId).map((m) => (m.r === '已處理' || m.r === '狀態'
      ? h('div', { class: 'fine done-t' }, (m.r === '狀態' ? '標成「' + m.x + '」' : '標成不用回覆') + '・' + [roleOf(m.w), String(m.t).slice(5, 16)].filter(Boolean).join('・'))
      : h('div', { class: 'bubble ' + (m.r === '團主' ? 'mine' : 'theirs') },
        h('div', { class: 'who-t' }, (m.r === '團主' ? roleOf(m.w) || '團主' : '消費者') + '・' + String(m.t).slice(5, 16)),
        m.img ? GB.chatImage(m.img, loadImage) : null,
        m.x ? h('div', { class: 'tx' }, m.x) : null))));
  }

  // 改狀態（可復原）：畫面馬上變，沒存到才改回來
  function setState(o, status, after) {
    const old = stateOf(o);
    if (old === status) return;
    const who = o.name || o.orderId;
    const put = (x) => sendState(o.orderId, x).catch((e) => toast(who + ' 沒有標成「' + x + '」，已改回來：' + e.message, true));
    put(status);
    if (after) after();
    render();
    toast(who + ' 標成「' + status + '」', false, { label: '復原', fn: () => { put(old); render(); toast('已改回「' + old + '」'); } });
  }
  function stateBtns(o, after) {
    const cur = stateOf(o);
    return h('div', { class: 'ib-state', role: 'group', 'aria-label': '處理狀態' }, ['處理中', '處理完', '封存'].map((x) => h('button', {
      class: cur === x ? 'on' : '', type: 'button', 'aria-pressed': String(cur === x), onclick: () => setState(o, x, () => { if (x !== '處理中') after(); }),
    }, x)));
  }

  // 打到一半的回覆留著，換對話再回來還在
  const replyDraft = new Map();
  const replying = () => Array.from(replyDraft.values()).some((d) => d.text || d.image);
  function replyBox(o, onDone) {
    const d = replyDraft.get(o.orderId) || { text: '', image: '' };
    const keep = () => replyDraft.set(o.orderId, { text: ta.value, image: pic.value });
    const ta = h('textarea', { rows: 2, maxlength: 500, placeholder: '回覆他…', 'aria-label': '回覆內容', value: d.text, oninput: () => keep() });
    const pic = GB.imagePicker(d.image, () => keep());
    const btns = [];
    const send = async (status) => {
      const text = ta.value.trim();
      const image = pic.value;
      if (pic.busy) { toast('圖片還在處理，請等一下再送出', true); return; }
      if (!text && !image) { toast('請寫下回覆內容，或附一張圖片', true); ta.focus(); return; }
      btns.forEach((b) => { b.disabled = true; });
      try {
        const res = await GB.api('reply', { orderId: o.orderId, text, image, status });
        msgRev++;
        putMsgs(o.orderId, res.messages);
        const sent = lastTalk(o);
        if (image && sent.img) GB.imgCache.set(sent.img, image);
        replyDraft.delete(o.orderId);
        onDone(status);
        render();
        toast(status ? '已回覆，標成「' + status + '」' : '已回覆，他查訂單時會看到');
      } catch (e) {
        toast(e.message, true);
        btns.forEach((b) => { b.disabled = false; });
      }
    };
    btns.push(h('button', { class: 'btn', type: 'button', onclick: () => send('處理完') }, '送出並處理完'),
      h('button', { class: 'btn go', type: 'button', onclick: () => send('') }, '送出'));
    return h('div', { class: 'reply' }, ta, h('div', { class: 'acts' }, pic, h('div', { class: 'grow' }), btns));
  }

  // 左邊：對話清單
  function inboxList() {
    const q = S.q.msg.trim();
    const rows = threads(S.msgTab).filter((o) => matches(o, q) || talk(o).some((m) => m.x.toLowerCase().includes(q.toLowerCase())));
    if (!rows.length) {
      return h('div', { class: 'ib-list' }, h('div', { class: 'ib-none' }, q ? '找不到「' + q + '」' : S.msgTab ? '沒有「' + S.msgTab + '」的訊息' : '還沒有人留言'));
    }
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    return h('div', { class: 'ib-list' }, rows.map((o) => {
      const m = lastTalk(o);
      const st = stateOf(o);
      return h('button', {
        class: 'ib-row' + (S.thread === o.orderId ? ' on' : '') + (st === '待回覆' ? ' new' : ''), type: 'button',
        onclick: () => { S.thread = o.orderId; renderBody(); },
      },
      h('span', { class: 'ib-face', 'aria-hidden': 'true' }, Array.from(String(o.name || '？').trim())[0] || '？'),
      h('span', { class: 'ib-name' }, hl(o.name || '（沒填姓名）', q)),
      h('span', { class: 'ib-time' }, m.t.slice(0, 10) === today ? m.t.slice(11, 16) : m.t.slice(5, 10)),
      h('span', { class: 'ib-last' }, (m.r === '團主' ? '你：' : '') + (m.img ? '［圖片］' : '') + m.x),
      h('span', { class: 'ib-tag' }, h('span', { class: 'fine' }, o.orderId + '・' + pname(o.product)), msgPill(st)));
    }));
  }

  // 右邊：打開的對話（手機是整個畫面）
  const leaveThread = () => { if (narrow()) S.thread = ''; };
  function threadTop(o) {
    const [t, c] = stageText(o);
    const what = [pname(o.product), o.variant, o.qty > 1 ? '×' + o.qty : ''].filter(Boolean).join(' ');
    const has = (v) => v !== '' && v !== undefined;
    return h('div', { class: 'ib-top' },
      h('div', { class: 'row' },
        h('button', { class: 'btn icon ib-back', type: 'button', 'aria-label': '回到清單', onclick: () => { S.thread = ''; renderBody(); } }, '‹'),
        h('b', { class: 'grow ib-who' }, o.name || '（沒填姓名）'), msgPill(stateOf(o)),
        h('button', { class: 'btn sm', type: 'button', onclick: () => openDetail(o.orderId) }, '訂單資料')),
      h('div', { class: 'ib-info' }, [o.orderId, what, o.social ? socialTag(o.social) : o.phone].filter(Boolean).join('・')),
      h('div', { class: 'ib-info' }, h('span', { class: 'pill ' + c }, t),
        cod(o) ? h('span', null, isMeet(o) ? '見面收 ' : '取貨付 ', h('b', null, codTotal(o))) : has(o.expected) ? h('span', null, '應匯 ', h('b', null, money(o.expected))) : null,
        has(o.payAmount) ? h('span', null, '他填 ', h('b', null, money(o.payAmount))) : null,
        cod(o) ? null : h('span', null, '後五碼 ', h('b', { class: 'mono' }, o.payLast5 || '沒填'))),
      stateBtns(o, leaveThread));
  }
  function threadScroll(o) {
    let stick = true; // 圖片載入後對話會變長：他還沒往上捲之前，都停在最新一則
    const el = h('div', { class: 'ib-scroll', onwheel: () => { stick = false; }, ontouchmove: () => { stick = false; } }, chat(o));
    el.addEventListener('load', () => { if (stick) el.scrollTop = el.scrollHeight; }, true);
    return el;
  }
  const toEnd = () => { IB.scroll.scrollTop = IB.scroll.scrollHeight; };

  let IB = null; // 畫面上的清單、對話，自動更新時只換這幾塊
  function viewMsg() {
    const o = S.thread ? get(S.thread) : null;
    const listTop = IB ? IB.list.scrollTop : 0;
    IB = { id: o ? o.orderId : '', list: inboxList(), top: o && threadTop(o), scroll: o && threadScroll(o) };
    body.appendChild(h('div', { class: 'inbox' + (o ? ' open' : '') }, IB.list,
      h('div', { class: 'ib-thread' }, o
        ? [IB.top, IB.scroll, replyBox(o, (status) => { if (status) leaveThread(); })]
        : h('div', { class: 'ib-none' }, '選一個對話開始回覆'))));
    IB.list.scrollTop = listTop;
    if (o) toEnd();
    msgTabs();
  }
  function msgTabs() {
    clear(ibTabs).append(...MSG_TABS.map((t) => t[0]).concat(['']).map((t) => h('button', {
      class: S.msgTab === t ? 'on' : '', role: 'tab', 'aria-selected': String(S.msgTab === t), onclick: () => { S.msgTab = t; S.thread = ''; renderBody(); },
    }, t || '全部', h('span', { class: 'cnt' }, threads(t).length))));
  }
  function refreshInbox() {
    const o = S.thread ? get(S.thread) : null;
    if (!o || !IB || IB.id !== o.orderId) { renderBody(); return; }
    const top = IB.list.scrollTop;
    [['list', inboxList()], ['top', threadTop(o)], ['scroll', threadScroll(o)]].forEach(([k, el]) => { IB[k].replaceWith(el); IB[k] = el; });
    IB.list.scrollTop = top;
    toEnd();
    msgTabs();
  }

  function viewTodo() {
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
        // 還在批次裡、也匯出過的才回到「出貨」；其他的回到 ③ 分批，不然哪一步都找不到他
        const back = !!o.batch && !!(o.exportedAt || o.haomaiNo);
        actions.push(['✓ 到貨了', 'go', () => act(o, { shipStatus: back ? '已匯入好賣+' : '未匯入' }, (o.name || o.orderId) + (isMeet(o) ? ' 回到「🤝 面交」' : back ? ' 回到出貨'
          : o.batch ? ' 回到第 ' + o.batch + ' 批，還沒匯出' : ' 可以再分批了' + (o.haomaiNo ? '。原本那筆好賣+訂單 ' + o.haomaiNo + ' 要先取消' : '')))]);
      }
      if (mismatch(o)) {
        flags.push(h('span', { class: 'pill red' }, '門市對不上'));
        flags.push(h('div', { class: 'fine', style: 'width:100%' }, '他填：' + (storeLabel(o) || '（沒填）') + '　好賣+：' + o.hmStore));
        const [hc, ...hn] = String(o.hmStore).split(' ');
        actions.push(['以好賣+為準', 'sm', () => act(o, { storeCode: hc, storeName: hn.join(' ') || o.storeName }, '已改成好賣+的門市')]);
      }
      if (ok(o) && o.shipStatus === '未匯入' && moneyBad(o)) {
        const fix = GB.pile.codBad([o], 0) || mates(o).length > 1; // 只有運費的設定不對時，改單沒有用
        flags.push(h('span', { class: 'pill red' }, moneyBad(o)), h('div', { class: 'fine', style: 'width:100%' }, fix ? [o.payRaw, '不能分批、匯出。按「改單」填好應收金額（取貨時收的錢，不含運費）'].filter(Boolean).join('。') : '請把「設定」分頁的「好賣+運費」改成 0～200'));
        if (fix && !hmBack(o)) actions.push(['改單', 'go', () => openEdit(o.orderId, 'expected')]);
      }
      if (hmBack(o)) {
        flags.push(h('span', { class: 'pill red' }, '好賣+退件'), h('div', { class: 'fine', style: 'width:100%' }, '好賣+說：' + hmBack(o)));
        actions.push(['✓ 改好了，可以再排', 'go', () => act(o, { noteInternal: String(o.noteInternal).replace(HM_BACK, '') }, (o.name || o.orderId) + ' 可以再分批了')]);
        actions.push(['改單', 'sm', () => openEdit(o.orderId)], ['改門市', 'sm', () => openDetail(o.orderId)]);
      } else if (phoneBad(o) && o.batch && o.shipStatus === '未匯入') {
        flags.push(h('span', { class: 'pill red' }, '電話' + phoneBad(o)));
        actions.push(fixPhone(o));
      }
      if (storeBad(o) && (inShip(o) || hmBack(o))) {
        const x = badStoreCard(o);
        flags.push(...x.flags);
        actions.push(...x.actions);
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
    if (!rows.length && !syncProblems().length) {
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
  /** 詳細資料的「取貨方式」：隨時可以改成面交，或改回寄送（已經分批的要先移出） */
  function wayRow(o, close) {
    const os = mates(o);
    const pay = (k) => { const b = billOf(k === 'meet' ? payMates(o) : os, idsOf(os.filter(isCut)), k); return (b.pay[0] === null ? '還不知道（' + NO_MONEY + '）' : money(b.pay[0])) + (b.back ? '、要退 ' + money(b.back) : ''); };
    const go1 = (label, fn) => h('button', { class: 'btn sm', type: 'button', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; if (await fn()) close(); else b.disabled = false; } }, label);
    if (isMeet(o)) return ['面交，見面收 ' + pay('meet') + '　', o.shipStatus === '已出貨' ? '（交貨了）' : go1('改回寄送', () => backToSend(os))];
    if (closed(o) || o.shipStatus === '已出貨' || o.shipStatus === '已匯入好賣+') return '寄全家';
    return ['寄全家' + (GB.wish.seen(o, wx()) ? '（你選過：' + GB.wish.seen(o, wx()) + '）' : '') + '　', o.batch ? '（要改面交，先移出這批）' : go1('改成面交', () => setMeet(os, idsOf(os.filter(isCut))))];
  }
  async function openDetail(id) {
    const o = get(id);
    if (!o) return;
    const close = () => bg.remove();
    const f = {
      payStatus: h('select', { 'aria-label': '對帳' }, S.pay.filter((v) => !cod(o) || v === o.payStatus || ['下單成功', '已取消', '已退款'].includes(v)).map((v) => h('option', { value: v, selected: v === o.payStatus }, v))),
      shipStatus: h('select', { 'aria-label': '出貨' }, S.ship.filter((v) => !(isMeet(o) && v === '已匯入好賣+')).map((v) => h('option', { value: v, selected: v === o.shipStatus }, v))),
      noteCustomer: h('textarea', { maxlength: 500, placeholder: '例：少匯 50 元，請補匯' }, o.noteCustomer),
      noteInternal: h('textarea', { maxlength: 500, placeholder: '只有後台看得到' }, o.noteInternal),
      haomaiNo: h('input', { type: 'text', value: o.haomaiNo || '', maxlength: 40, autocomplete: 'off', placeholder: '匯入好賣+訂單檔後自動填' }),
      storeCode: h('input', { type: 'text', inputmode: 'numeric', value: o.storeCode || '', maxlength: 6, autocomplete: 'off', placeholder: '6 碼' }),
      storeName: h('input', { type: 'text', value: o.storeName || '', maxlength: 20, autocomplete: 'off', placeholder: '例：六張黎店' }),
      shipNo: h('input', { type: 'text', value: o.shipNo || '', maxlength: 40, autocomplete: 'off', placeholder: '匯入好賣+訂單檔後自動填' }),
      refund: h('input', { type: 'text', inputmode: 'numeric', value: o.refund || '', maxlength: 6, autocomplete: 'off', placeholder: '沒有就空白', disabled: !!o.labeledAt || o.shipStatus === '已出貨' }),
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
      if (!cur) return; // 回到登入頁，視窗正在關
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
    ['noteCustomer', 'noteInternal', 'haomaiNo', 'storeCode', 'storeName', 'shipNo'].forEach((k) => {
      f[k].addEventListener('change', () => autoSave({ [k]: f[k].value.trim() }, '已儲存'));
    });
    f.refund.addEventListener('change', async () => {
      if (!get(id)) return;
      const n = readMoney(f.refund.value);
      if (n < 0) { badMoney(); f.refund.value = get(id).refund || ''; return; }
      if (n !== refundOf(get(id)) && await setRefund(get(id), n)) toast(n ? '包裹裡放退款 ' + GB.money(n) + '，會排在最後包' : '不放退款了');
      f.refund.value = (get(id) || {}).refund || '';
    });
    f.shipStatus.disabled = o.payStatus !== '下單成功';
    const kv = [['產品', pname(o.product)], ['款式', [o.variant, o.qty > 1 ? '×' + o.qty : ''].join(' ')], ['金額', money(o.amount)],
      cod(o) ? ['收款方式', '取貨付款（不用匯款、不用對帳）'] : null,
      cod(o) ? [isMeet(o) ? '見面時收' : '取貨時收', codTotal(o) + (codParts(o) ? '（' + codParts(o) + '）' : '')] : o.expected !== '' && o.expected !== undefined ? ['應匯', money(o.expected)] : null,
      cod(o) ? null : ['後五碼', o.payLast5 || '沒填'], o.haomaiNo ? ['好賣+訂單編號', o.haomaiNo] : null, o.hmStore ? ['好賣+取件門市', o.hmStore] : null, o.payAmount !== '' ? ['他填匯款', money(o.payAmount) + (String(o.amountCheck).indexOf('不符') === 0 ? '　' + o.amountCheck : '')] : null,
      o.payRaw ? ['原文', o.payRaw] : null, o.payTime ? ['匯款時間', o.payTime] : null,
      ['姓名', o.name], ['電話', (o.phone || '沒填') + (GB.phoneOk(o) ? (/｜團主$/.test(o.phoneCheck) ? '　✓ 團主放行' : '　✓ 本人核對過 ' + GB.phoneOk(o).slice(5, 16)) : telWait(o) && !closed(o) ? '　⚠ 還沒核對，不能出貨' : '')], o.social ? ['脆／LINE', o.social + (o.notify ? '（' + o.notify + ' 通知）' : '')] : null,
      codeState(o) ? ['社群通關碼', codeState(o) === 'typed' ? '✓ 本人輸入過 ' + GB.gate.at(o).slice(5, 16) : codeState(o) === 'free' ? '不用輸入（以前買過，或別筆輸入過）'
        : codeState(o) === 'pass' ? ['✓ 團主放行　', o.shipStatus === '未匯入' && !closed(o) ? h('button', { class: 'btn sm', type: 'button', onclick: async () => { if (await okCode(o, false)) close(); } }, '取消放行') : null]
          : codeWait(o) ? ['⚠ 還沒輸入，不能填門市　', h('button', { class: 'btn sm', type: 'button', onclick: async () => { if (await okCode(o, true)) close(); } }, '放行')] : '還沒輸入（這筆不用填門市）'] : null,
      ['取貨門市', (storeLabel(o) || '還沒填') + ({ ok: '　✓ 對過了', manual: '　✓ 你按過沒問題', bad: '　⚠ 店號和店名對不起來' }[GB.storeCheck(o).state] || '')],
      S.plans && ok(o) && timeOf(o) ? ['取貨時間', GB.ship.text(timeOf(o).ship) + '寄、' + GB.ship.text(timeOf(o).arrive) + '到店　' + ({ 可以: timeOf(o).extra === '團主' ? '✓ 團主放行' : timeOf(o).extra === '延後' ? '✓ 改晚幾天寄，他沒說不方便' : '✓ 他說可以', 不行: '✗ 他說不方便' + (timeOf(o).extra ? '，' + GB.ship.text(timeOf(o).extra) + '以後可以' : '') }[timeOf(o).ans] || '⚠ 還沒確認')] : null,
      GB.storeCheck(o).state === 'ok' && GB.storeCheck(o).official ? ['門市地址', GB.storeCheck(o).official.addr] : null, o.batch ? ['出貨批次', seqLabel(o) + (o.packedAt ? '・包好了' : '') + (o.labeledAt ? '・貼好了' : '')] : null, o.join ? ['合成一包', ['和 ' + otherIds(o) + ' 裝同一包　', o.batch ? '（要拆開，先移出這批）' : h('button', { class: 'btn sm', type: 'button', onclick: async (e) => { e.currentTarget.disabled = true; if (await setJoin([[o.orderId]], false)) close(); else e.target.disabled = false; } }, '拆開，分開寄')]] : null, hasWish() ? ['取貨方式', wayRow(o, () => close())] : null, o.store ? ['表單上寫的門市', o.store] : null, o.buyerNote ? ['他的備註', o.buyerNote] : null,
      ['表單 Email', o.origin === '補單' ? '（後台補單，沒有填表單）' : o.rawEmail], [o.origin === '補單' ? '補單時間' : '下單時間', o.formTime], ['編號', o.orderId]].filter(Boolean);
    const edits = editedList(o);
    const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) close(); } },
      h('div', { class: 'sheet', role: 'dialog', 'aria-label': '訂單詳細資料' },
        h('div', { class: 'row' }, h('h2', { class: 'grow' }, o.name || o.orderId), pill,
          h('button', { class: 'btn icon', 'aria-label': '關閉', onclick: close }, '✕')),
        h('dl', { class: 'kv' }, kv.map(([k, v]) => [h('dt', null, k), h('dd', null, v === '' ? '—' : v)])),
        edits.length ? h('div', { class: 'note internal' }, h('b', null, '✏️ 後台改過，表單上原本寫的是：'), edits.map((x) => h('div', null, x.label + '：' + (x.form || '空白')))) : null,
        h('button', { class: 'btn full edit-btn', type: 'button', onclick: () => { close(); openEdit(o.orderId); } }, '✏️ 改單（姓名、電話、款式、數量、金額…）'),
        msgsOf(o.orderId).length ? h('div', { class: 'qbox' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, '💬 訊息'), msgPill(stateOf(o))), chat(o),
          S.view === 'msg' ? null : h('button', { class: 'btn full', type: 'button', onclick: () => { close(); openInbox(o.orderId); } }, '到訊息回覆 ›')) : null,
        h('div', { class: 'form' },
          h('div', { class: 'two' }, h('label', null, '對帳', f.payStatus), h('label', null, '出貨', f.shipStatus)),
          h('div', { class: 'two' }, h('label', null, '全家店號', f.storeCode), h('label', null, '全家店名', f.storeName)),
          h('label', null, '給消費者看的話', f.noteCustomer),
          h('label', null, '自己的備註', f.noteInternal),
          h('div', { class: 'two' }, h('label', null, '好賣+訂單編號', f.haomaiNo), h('label', null, '寄件編號', f.shipNo)),
          S.fields.indexOf('refund') >= 0 ? h('label', null, '包裹裡要放多少退款（最後包）', f.refund) : null,
          h('div', { class: 'pc-login' }, h('span', { class: 'grow' }, '🔑 他登入用的帳號', h('br'), h('b', null, o.email || '（沒有，登入不了）')), h('button', { class: 'btn sm', type: 'button', onclick: () => { close(); openLogin(personOf(o), o); } }, '改登入帳號'))),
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
      const res = await GB.api('log', { orderId: id, limit: 2000 });
      clear(hist);
      if (!res.entries.length) hist.appendChild(h('div', { class: 'fine' }, '沒有紀錄'));
      logGroups(res.entries).forEach((g) => hist.appendChild(logCard(g, true)));
    } catch (e) { clear(hist).appendChild(h('div', { class: 'fine' }, e.message)); }
  }

  // ============ 登入帳號：幫客人改成他登入得了的 Google 帳號 ============
  const isGmail = (e) => /@(gmail|googlemail)\.com$/i.test(String(e || '').trim());
  const emailOk = (v) => v.length <= 120 && /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v); // 和 Code.gs 的 sanitizeField_ 一樣
  const personOf = (o) => S.rows.filter((x) => personKey(x) === personKey(o));
  /**
   * 這個人的訂單一起改；改好給一段話貼給他。os＝同一個人的訂單（Email 或手機一樣）；from＝從哪一筆打開的。
   * 手機是填表單的人自己打的：別人拿客人的手機下一單，也會排在同一張卡片。所以只先勾同一個帳號的，其他帳號的要團主自己確認過再勾
   */
  function openLogin(os, from) {
    const acc = (o) => GB.normEmail(o.email);
    const groups = new Map();
    (from ? [from] : []).concat(os.slice().sort((a, b) => closed(a) - closed(b))).forEach((o) => { if (!groups.has(acc(o))) groups.set(acc(o), []); if (!groups.get(acc(o)).includes(o)) groups.get(acc(o)).push(o); });
    os = [].concat(...groups.values());
    const many = groups.size > 1;
    const mine1 = !many ? os : from ? groups.get(acc(from)) : [];
    const on = new Set(mine1.filter((o) => !closed(o)).map((o) => o.orderId));
    if (!on.size) mine1.forEach((o) => on.add(o.orderId));
    const now = Array.from(new Set(os.map((o) => o.email).filter(Boolean)));
    const who = os[0].name || os[0].orderId;
    const input = h('input', { type: 'email', inputmode: 'email', autocomplete: 'off', maxlength: 120, placeholder: '例：abc123@gmail.com', oninput: () => { bad.textContent = ''; draw(); } });
    const say = h('p', { class: 'li-say', role: 'status' });
    const bad = h('p', { class: 'lg-err', role: 'alert' });
    const btn = h('button', { class: 'btn go big full', type: 'button', onclick: () => send() });
    const row = (o) => h('label', null,
      h('input', { type: 'checkbox', checked: on.has(o.orderId), onchange: (e) => { if (e.target.checked) on.add(o.orderId); else on.delete(o.orderId); draw(); } }),
      h('span', null, pname(o.product) + '　', h('small', null, o.orderId + '・' + (o.name || '沒有姓名') + '・' + stageText(o)[0])));
    const pick = h('fieldset', { class: 'li-os' }, h('legend', null, '要改哪幾筆'),
      many ? h('div', { class: 'warn-box' }, '這裡有 ' + groups.size + ' 個帳號下的訂單，只有手機一樣，可能不是同一個人。每一組都要和他信裡寫的資料對過，才能勾。') : null,
      Array.from(groups.values()).map((g) => [many ? h('p', { class: 'li-g' }, h('b', null, g[0].email || '（沒有 Email）'), h('br'), '脆／LINE：' + (Array.from(new Set(g.map((o) => o.social).filter(Boolean))).join('、') || '沒填')) : null, g.map(row)]));
    const moved = new Map(); // 真的改到的訂單 → 原本的帳號。分兩次才存好，也要能全部改回去
    let busy = false;
    const lock = (v) => { busy = v; input.disabled = v; pick.disabled = v; }; // 存的時候不能改，不然會送出兩個不同的帳號
    const val = () => String(input.value).replace(/\s+/g, '').toLowerCase();
    const draw = () => {
      const v = val();
      say.textContent = !emailOk(v) ? '' : isGmail(v) ? '✓ 是 Gmail，可以直接登入' : '⚠ 不是 Gmail。他要先用這個信箱申請 Google 帳號（免費、不用換信箱）才登入得了，下一步會給你教學貼給他';
      say.className = 'li-say' + (isGmail(v) ? ' ok' : '');
      bad.classList.toggle('hidden', !bad.textContent);
      btn.textContent = on.size ? '確認是本人，改這 ' + on.size + ' 筆' : '先勾要改哪幾筆';
      btn.disabled = !on.size;
    };
    const send = async () => {
      if (busy) return;
      const v = val();
      const fail = (t) => { lock(false); bad.textContent = t; draw(); input.focus(); };
      if (!emailOk(v)) return fail(v ? 'Email 格式不對，請再看一次' : '請填他的 Google 帳號');
      const list = os.filter((o) => on.has(o.orderId)).map((o) => get(o.orderId)).filter(Boolean);
      const before = new Map(list.map((o) => [o.orderId, o.email]));
      const ch = list.map((o) => change(o, { email: v })).filter((c) => Object.keys(c.fields).length);
      if (!ch.length) return fail('這幾筆本來就是這個帳號');
      // 等 Google 那邊真的存好才說「改好了」，因為接著就要貼給客人
      lock(true);
      btn.disabled = true;
      btn.textContent = '儲存中…';
      let res;
      try { res = await GB.api('update', { changes: ch }); } catch (e) { return fail('沒有存到：' + e.message); }
      applyRows(res.rows);
      res.results.forEach((r) => { if (r.ok && !moved.has(r.orderId)) moved.set(r.orderId, before.get(r.orderId)); });
      const miss = res.results.filter((r) => !r.ok).length;
      if (miss) { await loadAll(true); return fail('有 ' + miss + ' 筆剛剛被改過，還沒存到，請再按一次'); }
      sheet.close();
      render();
      const undo = async () => { await save(Array.from(moved).filter(([id, e]) => e && get(id)).map(([id, e]) => change(get(id), { email: e }))); render(); toast('已改回原本的帳號'); };
      const text = '你的訂單改好了，現在可以自己登入看：\n' + (isGmail(v) ? '' : '1. 先用 ' + v + ' 申請 Google 帳號（免費、不用換信箱）：\nhttps://accounts.google.com/SignUpWithoutGmail\n2. 再打開訂單查詢頁：\n')
        + new URL(CONSUMER_URL, location.href).href + '\n按「使用 Google 帳戶登入」，選 ' + v;
      const again = Array.from(moved.values()).every(Boolean) ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { done.remove(); undo(); } }, '改錯了，改回去') : null;
      const done = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === done) done.remove(); } }, h('div', { class: 'sheet li-done', role: 'dialog', 'aria-label': '改好了' },
        GB.doneMark(' play'), h('h2', null, who + ' 的 ' + Array.from(moved.keys()).filter((id) => get(id) && get(id).email === v).length + ' 筆改好了'), h('p', null, '把這段貼給他：'), h('div', { class: 'li-text' }, text),
        h('button', { class: 'btn go big full', type: 'button', onclick: async () => { await copyText(text); done.remove(); } }, '📋 複製'), again));
      document.body.appendChild(done);
    };
    const sheet = formSheet('幫 ' + who + ' 改登入帳號', [
      h('p', null, '現在用：', h('b', null, now.join('、') || '（沒有 Email，登入不了）')),
      h('div', { class: 'form' }, h('label', null, '改成他的 Google 帳號', input)), say, bad,
      h('div', { class: 'note' }, h('b', null, '先確認是本人'), h('br'), '他會寄信來。信裡的姓名、完整手機、脆或 LINE 帳號，三樣都要和訂單一樣才能改（末 3 碼群組裡看得到，不能只對末 3 碼）。有一樣不對，先用訂單上的脆或 LINE 問他本人。改錯人，別人就看得到他的訂單。'),
      pick], btn, () => !!val());
    draw();
    input.focus();
  }

  // ============ 改單、補單 ============
  // 後端會再檢查一次；這裡只是讓團主早點看到哪裡不對
  const OF = [['name', '姓名'], ['phone', '電話'], ['social', '脆／LINE'], ['notify', '通知方式'], ['variant', '款式'], ['qty', '數量'], ['amount', '訂購金額'], ['expected', '應匯金額'],
    ['payLast5', '匯款後五碼'], ['payAmount', '他匯的金額'], ['payTime', '匯款時間'], ['buyerNote', '他的備註']];
  const OF_LABEL = Object.fromEntries(OF);
  const COD_EXPECTED = '應收金額';
  /** 後台改過、和表單不一樣的欄位 */
  function editedList(o) {
    let e = {};
    try { e = JSON.parse(o.edited || '{}'); } catch (x) { /* 後端會擋下並說明 */ }
    return Object.keys(e).map((k) => ({ label: OF_LABEL[k] || k, form: e[k] }));
  }
  const num = (v) => (String(v === undefined ? '' : v).trim() === '' || !isFinite(Number(v)) ? null : Number(v));
  /** 一份多少錢：看同一團同款式的訂單，最多人的那個價格 */
  function unitPrice(code, variant) {
    const n = new Map();
    S.rows.forEach((o) => {
      if (o.product !== code || String(o.variant || '') !== variant || !(num(o.qty) > 0) || !(num(o.amount) > 0)) return;
      const u = o.amount / o.qty;
      n.set(u, (n.get(u) || 0) + 1);
    });
    const best = Array.from(n).sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : null;
  }

  /**
   * 改單和補單共用的表單。start＝一開始的值；adjust()＝應匯和訂購金額差多少；unit()＝一份多少錢
   * 改款式或數量會自動算金額，自己打過的金額就不再自動改
   */
  function orderFields(start, adjust, unit, onChange) {
    const listId = 'variants';
    const inp = (k, a) => h('input', Object.assign({ type: 'text', autocomplete: 'off', value: start[k] === undefined ? '' : start[k] }, a));
    const f = {
      name: inp('name', { maxlength: 40 }), phone: inp('phone', { inputmode: 'tel', maxlength: 20, placeholder: '09 開頭 10 碼' }),
      social: inp('social', { maxlength: 60 }), notify: inp('notify', { maxlength: 20, placeholder: '例：Threads' }),
      variant: inp('variant', { maxlength: 200, list: listId }), qty: inp('qty', { inputmode: 'numeric', maxlength: 3 }),
      amount: inp('amount', { inputmode: 'numeric', maxlength: 6 }), expected: inp('expected', { inputmode: 'numeric', maxlength: 6 }),
      payLast5: inp('payLast5', { inputmode: 'numeric', maxlength: 29, placeholder: '5 碼' }), payAmount: inp('payAmount', { inputmode: 'numeric', maxlength: 6 }),
      payTime: inp('payTime', { maxlength: 40 }), buyerNote: h('textarea', { maxlength: 500 }, start.buyerNote),
    };
    const hand = new Set();
    const auto = (k) => {
      if (k === 'amount' || k === 'expected') hand.add(k);
      if ((k === 'variant' || k === 'qty') && !hand.has('amount')) {
        const u = unit(f.variant.value.trim());
        if (u !== null && num(f.qty.value) > 0) f.amount.value = Math.round(u * num(f.qty.value));
      }
      if (['variant', 'qty', 'amount'].includes(k) && !hand.has('expected') && num(f.amount.value) !== null && adjust() !== null) f.expected.value = Math.max(0, num(f.amount.value) + adjust());
    };
    Object.keys(f).forEach((k) => f[k].addEventListener('input', () => { auto(k); onChange(); }));
    const lab = (k, must) => h('label', null, OF_LABEL[k] + (must ? ' *' : ''), f[k]);
    // 取貨付款的團：沒有匯款資料要填，「應匯金額」是取貨時要收的錢
    const payRows = [h('div', { class: 'two' }, lab('payLast5'), lab('payAmount')), lab('payTime')];
    const expText = h('span', null, OF_LABEL.expected);
    const setCod = (on) => { payRows.forEach((x) => { x.style.display = on ? 'none' : ''; }); expText.textContent = on ? COD_EXPECTED + '（不含運費）' : OF_LABEL.expected; };
    const opts = h('datalist', { id: listId });
    const setOpts = (code) => clear(opts).append(...Array.from(new Set(S.rows.filter((o) => o.product === code && o.variant).map((o) => String(o.variant)))).sort().slice(0, 40).map((v) => h('option', { value: v })));
    return { f, auto, setOpts, setCod, box: (must) => [opts,
      h('div', { class: 'two' }, lab('name', must), lab('phone', must)),
      h('div', { class: 'two' }, lab('social'), lab('notify')),
      h('div', { class: 'two wide-l' }, lab('variant'), lab('qty', must)),
      h('div', { class: 'two' }, lab('amount', must), h('label', null, h('span', null, expText, must ? ' *' : ''), f.expected)),
      payRows, lab('buyerNote')] };
  }
  const reasonBox = (ph, onChange, v) => h('textarea', { maxlength: 200, rows: 2, placeholder: ph, oninput: onChange, value: v || '' });
  let shutForm = null; // 開著改單、補單這種視窗時＝把它關掉（不問，內容留著）
  /**
   * 改單、補單的視窗。打了字還沒存就要離開（✕、點旁邊、Esc、手機返回鍵、重新整理、關分頁）都會先提醒。
   * foot：固定在視窗最下面（存檔按鈕、重要提醒），中間的內容自己捲
   * onDrop：選了「不存檔，離開」時呼叫；keep：登入過期、視窗被關掉時呼叫，把打的內容留下來
   */
  function formSheet(title, kids, foot, dirty, onDrop, keep) {
    let open = true;
    let asking = false;
    const close = () => {
      if (!open) return;
      open = false;
      shutForm = null;
      bg.remove();
      window.removeEventListener('beforeunload', unload);
      window.removeEventListener('popstate', back);
      document.removeEventListener('keydown', esc);
      if (history.state && history.state.form) history.back(); // 拿掉打開時加的那一筆
    };
    const leave = async () => {
      if (asking || !open) return;
      if (dirty()) {
        asking = true;
        const p = GB.ask('還沒存檔！\n現在離開，剛剛打的內容會不見。', '不存檔，離開', true, false, '回去存檔');
        document.querySelector('.sheet-bg.ask .ask-btns .btn').focus(); // 按 Enter 是「回去存檔」，不會不小心離開
        const go = await p;
        asking = false;
        if (!go) return;
      }
      if (onDrop) onDrop();
      close();
    };
    const unload = (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } };
    const back = () => { if (!open) return; history.pushState({ form: 1 }, ''); leave(); }; // 手機返回鍵：先留在這裡再問
    const esc = (e) => { if (e.key === 'Escape' && !e.isComposing) leave(); }; // 中文選字時按 Esc 是取消選字
    const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) leave(); } },
      h('div', { class: 'sheet pinned', role: 'dialog', 'aria-label': title },
        h('div', { class: 'row' }, h('h2', { class: 'grow' }, title), h('button', { class: 'btn icon', type: 'button', 'aria-label': '關閉', onclick: leave }, '✕')),
        h('div', { class: 'pin-body' }, kids), h('div', { class: 'pin-foot' }, foot)));
    document.body.appendChild(bg);
    history.pushState({ form: 1 }, '');
    window.addEventListener('beforeunload', unload);
    window.addEventListener('popstate', back);
    document.addEventListener('keydown', esc);
    shutForm = () => { if (keep && dirty()) keep(); close(); };
    return { close };
  }
  const goTo = (el) => { el.scrollIntoView({ block: 'center' }); el.focus(); };
  function putRow(arr) {
    const srv = toObj(arr);
    LOG.key = null; // 更動紀錄要重新拿
    const cur = get(srv.orderId);
    if (cur) Object.assign(cur, srv); else { S.rows.push(srv); reindex(); }
    return get(srv.orderId);
  }

  const editDraft = new Map(); // 改單時登入過期：打的內容留著，重新登入後再按改單還在
  function openEdit(id, focus, why) {
    if (pumping || queue.length) { toast('上一個修改還在儲存，請等一下再按', true); openDetail(id); return; }
    let o = get(id);
    let start = {};
    const snap = () => { start = {}; OF.forEach(([k]) => { start[k] = String(o[k] === undefined || o[k] === null ? '' : o[k]); }); };
    snap();
    const unit = (v) => (v === start.variant && num(start.qty) > 0 && num(start.amount) !== null ? num(start.amount) / num(start.qty) : unitPrice(o.product, v));
    const adjust = () => (num(start.expected) !== null && num(start.amount) !== null ? num(start.expected) - num(start.amount) : productAdjust(o.product));
    const F = orderFields(start, adjust, unit, () => show());
    F.setOpts(o.product);
    F.setCod(cod(o));
    const reason = reasonBox(cod(o) ? '例：客人私訊要改成 2 組' : '例：客人私訊要改成 2 組，已補匯 450', () => show());
    const label = (k) => (cod(o) && k === 'expected' ? COD_EXPECTED : OF_LABEL[k]);
    const diff = () => OF.map(([k]) => [k, start[k], F.f[k].value.trim()]).filter(([, a, b]) => a !== b);
    const sum = h('div', { class: 'edit-sum', 'aria-live': 'polite' });
    const warns = h('div', { class: 'pin-warn', 'aria-live': 'polite' });
    const btn = h('button', { class: 'btn go big full', type: 'button', onclick: () => (reason.value.trim().length < 2 ? goTo(reason) : send()) }, '存檔');
    function show() {
      const d = diff();
      const ch = (k) => d.some((x) => x[0] === k);
      const warn = [];
      const sent = o.shipStatus === '已出貨';
      if (sent) warn.push('這筆已經寄出，現在改的只有系統上的紀錄。');
      else {
        if ((ch('name') || ch('phone')) && o.shipStatus === '已匯入好賣+') warn.push('這筆已經匯入好賣+，姓名、電話也要到好賣+ 改，系統不會幫你改那邊。');
        if ((ch('variant') || ch('qty')) && (o.packedAt || o.labeledAt)) warn.push('這筆已經包好了，存檔後會改回「還沒包」，請通知出貨幫手重包 ' + seqLabel(o) + '。');
      }
      if (cod(o)) {
        const n = num(F.f.expected.value);
        if (ch('expected') && GB.pile.codLocked(o)) warn.push('取貨金額已經固定，不能改：' + (isMeet(o) ? '這筆已經面交了。' : sent ? '這筆已經寄出了。' : '這筆已經匯出好賣+。要改請先移出這一批，改好再重新分批、匯出。'));
        else if ((ch('expected') || ch('qty')) && n > 0) warn.push((ch('expected') ? '' : '數量改了，但應收金額沒有變。') + (isMeet(o) ? '見面時會收 ' + money(n) : '取貨時會收 ' + money(n + hmShip()) + '（應收 ' + money(n) + '＋運費 ' + money(hmShip()) + '）') + (mates(o).length > 1 ? '，另外加上同一包的其他筆（運費只收一次）' : '') + '，確認沒錯再存檔。');
        else if (ch('expected') || ch('qty')) warn.push('應收金額要填大於 0 的整數。');
      } else if (ch('expected') && ok(o)) warn.push('這筆已經對好帳，應匯從 ' + money(start.expected) + ' 變成 ' + money(F.f.expected.value) + '。需要補款的話，存檔後請把對帳改成「金額有誤」。');
      clear(sum).append(...(d.length ? [h('b', null, '會改這 ' + d.length + ' 項')].concat(d.map(([k, a, b]) => h('div', null, label(k) + '：', h('s', null, a || '空白'), ' → ', h('b', null, b || '空白')))) : [h('span', { class: 'fine' }, '還沒有改任何內容')]));
      clear(warns).append(...(d.length ? warn : []).map((w) => h('div', { class: 'edit-warn' }, '⚠ ' + w)));
      btn.disabled = !d.length;
      btn.textContent = d.length && reason.value.trim().length < 2 ? '請先寫原因' : '存檔' + (d.length ? '（改 ' + d.length + ' 項）' : '');
    }
    async function send() {
      const d = diff();
      // 取貨付款：改數量時，不管金額有沒有變都一起送，後端才知道團主看過要收多少
      if (cod(o) && d.some((x) => x[0] === 'qty') && !d.some((x) => x[0] === 'expected')) d.push(['expected', start.expected, F.f.expected.value.trim()]);
      btn.disabled = true;
      btn.textContent = '儲存中…';
      try {
        const res = await GB.api('editOrder', { orderId: id, version: o.version, fields: Object.fromEntries(d.map(([k, , b]) => [k, b])), reason: reason.value.trim() });
        const back = Object.fromEntries(d.map(([k, a]) => [k, a]));
        putRow(res.row);
        sheet.close();
        render();
        toast('已改好，也記在更動紀錄' + (res.repack ? '。記得請出貨幫手重包' : ''), false, { label: '復原', fn: () => undoEdit(id, back) });
      } catch (e) {
        if (e.code === 'CONFLICT') await rebase();
        else toast(e.message, true);
        show();
      }
    }
    // 別人剛改過：沒動到的欄位換成最新的，自己打的留著
    async function rebase() {
      const mine = new Set(diff().map((x) => x[0]));
      await loadAll(true);
      o = get(id);
      if (!o) { sheet.close(); return; }
      snap();
      OF.forEach(([k]) => { if (!mine.has(k)) F.f[k].value = start[k]; });
      toast('有人剛改過這筆，已換成最新內容，請確認後再存一次', true);
    }
    const sheet = formSheet('改單　' + (o.name || '') + '　' + id, [
      h('div', { class: 'fine' }, pname(o.product) + '。只會改這裡的訂單，不會動到表單；之後更新訂單也不會被蓋回去。'),
      h('div', { class: 'form' }, F.box(), h('label', { class: 'why' }, '為什麼改？ *（會記在更動紀錄）', reason)), sum], [warns, btn], () => diff().length > 0 || reason.value.trim() !== (why || ''),
      null, () => editDraft.set(id, { values: diff().map(([k, , b]) => [k, b]), reason: reason.value }));
    const kept = editDraft.get(id);
    if (kept) {
      kept.values.forEach(([k, v]) => { F.f[k].value = v; });
      reason.value = kept.reason;
      editDraft.delete(id);
    } else if (why) reason.value = why;
    show();
    if (focus) goTo(F.f[focus]);
  }
  async function undoEdit(id, back) {
    const o = get(id);
    // 有些舊資料本來就不合格式（例：沒填數量），沒辦法自動改回去，後端會說明
    try {
      putRow((await GB.api('editOrder', { orderId: id, version: o.version, fields: back, reason: '按「復原」改回上一次的內容' })).row);
      render();
      toast('已復原，也記在更動紀錄');
    } catch (e) { toast('沒有復原：' + e.message, true); }
  }

  const productAdjust = (code) => { const p = S.products.find((x) => x.code === code); return p && typeof p.adjust === 'number' ? p.adjust : null; };
  let addDraft = null; // 補單打到一半登入過期，重新登入後還在
  function openAdd() {
    const D = addDraft || { product: S.product || '', values: {}, reqId: newId() };
    addDraft = D;
    const product = h('select', { 'aria-label': '哪一團', onchange: () => { D.product = product.value; F.setOpts(D.product); F.auto('variant'); setWay(); show(); } },
      h('option', { value: '' }, '請選一團'), S.products.filter((p) => !p.bad).map((p) => h('option', { value: p.code, selected: p.code === D.product }, p.name)));
    const F = orderFields(Object.assign({ qty: 1 }, D.values), () => productAdjust(product.value), (v) => unitPrice(product.value, v), () => show());
    F.setOpts(D.product);
    const x = {
      email: h('input', { type: 'email', autocomplete: 'off', maxlength: 120, placeholder: '有填，他登入 Gmail 就查得到', value: D.values.email }),
      storeCode: h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, autocomplete: 'off', placeholder: '6 碼', value: D.values.storeCode }),
      storeName: h('input', { type: 'text', maxlength: 20, autocomplete: 'off', placeholder: '例：六張黎店', value: D.values.storeName }),
      payStatus: h('select', null, [['', '自動（有後五碼就是待對帳）'], ['下單成功', '下單成功（已經收到錢）']].map(([v, t]) => h('option', { value: v, selected: v === (D.values.payStatus || '') }, t))),
      noteInternal: h('textarea', { maxlength: 500, placeholder: '只有後台看得到' }, D.values.noteInternal),
    };
    Object.values(x).forEach((el) => el.addEventListener('input', () => show()));
    const reason = reasonBox('例：表單關了，客人私訊補單，已收到匯款', () => show(), D.reason);
    const payLab = h('label', null, '對帳', x.payStatus);
    const codTip = h('div', { class: 'fine' }, '這團是取貨付款：不用匯款、不用對帳，補好直接是「下單成功」。');
    const setWay = () => { const on = codGroup(product.value); F.setCod(on); payLab.style.display = on ? 'none' : ''; codTip.style.display = on ? '' : 'none'; reason.placeholder = '例：表單關了，客人私訊補單' + (on ? '' : '，已收到匯款'); };
    const all = Object.assign({}, F.f, x);
    const btn = h('button', { class: 'btn go big full', type: 'button', onclick: () => (miss.length ? goTo(miss[0][1]) : send()) }, '建立這筆訂單');
    let miss = [];
    const info = h('div', { class: 'pin-warn', 'aria-live': 'polite' });
    const twins = () => {
      const ph = F.f.phone.value.replace(/\D/g, '');
      const em = x.email.value.trim().toLowerCase();
      return S.rows.filter((o) => o.product === product.value && !closed(o) && ((ph.length === 10 && String(o.phone) === ph) || (em && String(o.email).toLowerCase() === em)));
    };
    const filled = () => reason.value.trim() !== '' || Object.keys(all).some((k) => all[k].value.trim() !== (k === 'qty' ? '1' : ''));
    function show() {
      Object.keys(all).forEach((k) => { D.values[k] = all[k].value; });
      D.reason = reason.value;
      miss = [];
      if (!product.value) miss.push(['哪一團', product]);
      ['name', 'phone', 'qty', 'amount', 'expected'].forEach((k) => { if (!F.f[k].value.trim()) miss.push([k === 'expected' && codGroup(product.value) ? COD_EXPECTED : OF_LABEL[k], F.f[k]]); });
      if (reason.value.trim().length < 2) miss.push(['原因', reason]);
      const tw = twins();
      clear(info).append(...(tw.length ? [h('div', { class: 'edit-warn' }, '⚠ 這個人在這一團已經有 ' + tw.length + ' 筆：' + tw.map((o) => o.orderId).join('、') + '，請確認不是重複補單。')] : []),
        ...(miss.length ? [h('div', { class: 'fine' }, '還沒填：' + miss.map((m) => m[0]).join('、'))] : []));
      btn.disabled = false;
      btn.classList.toggle('not-yet', miss.length > 0);
    }
    async function send() {
      btn.disabled = true;
      btn.textContent = '建立中…';
      try {
        const fields = {};
        const skip = codGroup(product.value) ? ['payLast5', 'payAmount', 'payTime', 'payStatus'] : []; // 取貨付款的看不到這幾格
        Object.keys(all).forEach((k) => { const v = all[k].value.trim(); if (v && !skip.includes(k)) fields[k] = v; });
        const res = await GB.api('addOrder', { product: product.value, fields, reason: reason.value.trim(), reqId: D.reqId });
        addDraft = null;
        const o = putRow(res.row);
        sheet.close();
        render();
        toast('已補單 ' + o.orderId + '・' + o.name, false, { label: '看訂單', fn: () => openDetail(o.orderId) });
        if (o.storeCode) verifyStores();
      } catch (e) {
        toast(e.message, true);
        btn.textContent = '建立這筆訂單';
        show();
      }
    }
    const sheet = formSheet('➕ 補單', [
      h('div', { class: 'fine' }, '客人沒填表單、或表單關了才用這裡。補的訂單編號從 9001 開始，之後對帳、分批、出貨都和一般訂單一樣。'),
      h('div', { class: 'form' }, h('label', null, '哪一團 *', product), codTip, F.box(true),
        h('label', null, '他的 Gmail', x.email),
        h('div', { class: 'two' }, h('label', null, '全家店號', x.storeCode), h('label', null, '全家店名', x.storeName)),
        h('div', { class: 'fine' }, '門市可以先不填，他在查詢頁自己填。'),
        payLab, h('label', null, '自己的備註', x.noteInternal),
        h('label', { class: 'why' }, '為什麼補單？ *（會記在更動紀錄）', reason))], [info, btn], filled, () => { addDraft = null; });
    setWay();
    show();
  }
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12))).map((b) => b.toString(16).padStart(2, '0')).join('');

  // ============ 📜 更動紀錄 ============
  // 一次操作改好幾個欄位時合成一張：同一秒、同一個人、同一筆、同一個動作
  function logGroups(entries) {
    const out = [];
    entries.forEach((e) => {
      const g = out[out.length - 1];
      if (g && [0, 1, 2, 3].every((i) => g[0][i] === e[i])) g.push(e); else out.push([e]);
    });
    return out;
  }
  // 試算表裡「日期｜日期｜可以…」這種格式，換成看得懂的話
  function markText(label, v) {
    const p = String(v || '').split('｜');
    if (p.length < 2) return v;
    if (label === '取貨時間確認') return GB.ship.md(p[0]) + ' 寄・' + GB.ship.md(p[1]) + ' 到店，' + (p[2] === '可以' ? '可以取貨' : p[2] === '不行' ? '不方便' : '等他確認') + (p[4] === '團主' ? '（團主放行）' : p[4] === '延後' ? '（團主改晚幾天寄）' : p[4] ? '，' + GB.ship.md(p[4]) + ' 以後可以' : '');
    if (label === '社群通關碼') return p[0];
    return label === '手機核對' ? (p[2] === '團主' ? '團主放行' : '本人核對過') : v;
  }
  function logCard(g, inOrder) {
    const e = g[0];
    const why = Array.from(new Set(g.map((x) => x[7]).filter(Boolean)));
    const o = inOrder ? null : get(e[3]);
    const manual = /^手動/.test(e[2]);
    return h('div', { class: 'lg' + (manual ? ' manual' : '') + (e[2] === '寫入失敗' ? ' bad' : '') },
      h('div', { class: 'lg-top' }, h('b', { class: 'mono' }, e[0].slice(0, 16)), h('span', { class: 'pill ' + (e[2] === '寫入失敗' ? 'red' : manual ? 'o' : 'gray') }, e[2]),
        e[3] && !inOrder ? (o ? h('button', { class: 'lg-id', type: 'button', onclick: () => openDetail(e[3]) }, e[3] + ' ' + (o.name || '') + ' ›') : h('span', null, e[3])) : null),
      g.slice().reverse().map((x0) => (/｜/.test(x0[5] + x0[6]) ? x0.map((v, i) => (i === 5 || i === 6 ? markText(x0[4], v) : v)) : x0)).map((x) => h('div', { class: 'lg-f' }, x[4]
        ? [(x[4] === '應付金額' ? '訂購金額' : x[4]) + '：', x[5] ? [h('s', null, x[5]), ' → '] : manual && e[2] === '手動補單' ? '' : '空白 → ', h('b', null, x[6] || '空白')] : x[6])),
      why.length ? h('div', { class: 'lg-why' }, '原因：' + why.join('；')) : null,
      h('div', { class: 'fine' }, whoText(e[1], e[8])));
  }
  const LOG = { key: null, entries: [], next: 0, busy: false, err: '', timer: 0, run: 0 };
  function viewLog() {
    const key = JSON.stringify([S.logKind, S.logWho, S.product, S.q.log.trim()]);
    if (LOG.key !== key) {
      const typing = LOG.key !== null && JSON.parse(LOG.key)[3] !== S.q.log.trim();
      Object.assign(LOG, { key, entries: [], next: 0, busy: true, err: '' });
      clearTimeout(LOG.timer);
      LOG.timer = setTimeout(() => moreLog(), typing ? 400 : 0);
    }
    const rows = LOG.entries.filter((e) => !S.product || !e[3] || e[3].indexOf(S.product + '-') === 0);
    logGroups(rows).forEach((g) => body.appendChild(h('div', { class: 'card lg-card' }, logCard(g))));
    if (LOG.err) body.appendChild(h('div', { class: 'card' }, h('p', null, LOG.err), h('button', { class: 'btn', onclick: () => moreLog() }, '再試一次')));
    else if (LOG.busy) body.appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '載入中'));
    else if (LOG.next) body.appendChild(h('button', { class: 'btn showmore', onclick: () => moreLog() }, '看更早的紀錄'));
    else body.appendChild(h('div', { class: 'fine log-end' }, rows.length ? '已經到最早的紀錄' : S.q.log.trim() || S.logWho ? '找不到符合的紀錄' : '還沒有紀錄'));
  }
  async function moreLog() {
    const run = ++LOG.run;
    const q = S.q.log.trim();
    LOG.busy = true; LOG.err = '';
    if (S.view === 'log') renderBody();
    try {
      // 紀錄裡只有訂單編號：打姓名、電話時，先找出是哪幾筆訂單
      const ids = q ? S.rows.filter((o) => matches(o, q)).map((o) => o.orderId).slice(0, 2000) : [];
      const res = await GB.api('log', { limit: 100, before: LOG.next, kind: S.logKind, who: S.logWho, q, ids });
      if (run !== LOG.run) return;
      LOG.entries = LOG.entries.concat(res.entries);
      LOG.next = res.next;
    } catch (e) {
      if (run !== LOG.run) return;
      LOG.err = e.message;
    }
    LOG.busy = false;
    if (S.view === 'log') renderBody();
  }

  // ============ 💾 備份：看狀態 → 和備份比 → 補回 ============
  // health 後台最上面的提醒；list 全部備份；cmp 正在看哪一份的比對
  const BK = { health: null, list: null, cmp: null, busy: false, err: '', open: false, run: 0 };
  const day = (t) => {
    const d = String(t).slice(0, 10);
    const at = (n) => new Date(Date.now() + (8 + 24 * n) * 3600000).toISOString().slice(0, 10); // 台灣日期
    return (d === at(0) ? '今天' : d === at(-1) ? '昨天' : d.slice(5).replace('-', '/')) + ' ' + String(t).slice(11, 16);
  };
  const bkNum = (n) => Number(n || 0).toLocaleString('en-US');
  const teams = (codes) => String(codes).split('、').map((c) => '「' + pname(c) + '」').join('、');
  function warnText(w) {
    return [w.b ? '「訂單」工作表壞了' : '', w.o ? w.o + ' 筆訂單不見或被改掉' : '', w.m ? '少了 ' + w.m + ' 則留言' : '', w.l ? '少了 ' + w.l + ' 筆修改紀錄' : '',
      w.i ? '少了 ' + w.i + ' 張圖片' : '', w.f ? teams(w.f) + '的表單回應變少' : '', w.r ? teams(w.r) + '的表單打不開' : ''].filter(Boolean).join('，');
  }
  /** 備份有沒有要團主看的事：[標題, 說明]；沒有＝null */
  function backupTrouble(b) {
    if (!b) return null;
    if (b.alert) return [warnText(b.alert.w), day(b.alert.t) + ' 備份時發現的。出事前的那份已經留住，不會被蓋掉。'];
    if (!b.last) return ['還沒有備份', '按下面的按鈕做第一份。每天自動備份要另外開啟，做法在 README。'];
    if (b.err) return ['備份沒有成功', b.err.m + '（' + day(b.err.t) + '）'];
    if (b.late) return [b.auto ? '自動備份停了' : '還沒開啟每天自動備份', (b.auto ? '上次自動備份是 ' + day(b.auto) + '。' : '') + '請在 Apps Script 執行一次 installAutoBackup。'];
    return null;
  }

  // 整份總表打不開：網頁救不了，要到 Apps Script 執行
  function showMasterGone() {
    topBtns(false);
    clear(root).appendChild(h('div', { class: 'card bk-gone' },
      h('h2', null, '「團購管理總表」打不開'),
      h('p', null, '可能被刪除了。訂單有備份，照下面做就能救回來。消費者現在看到的是「系統維護中」。'),
      h('ol', null,
        h('li', null, '先到 Google 雲端硬碟的', h('b', null, '垃圾桶'), '找「團購管理總表」。在裡面就按「還原」，這樣就好了。'),
        h('li', null, '找不到的話，打開 Apps Script，上方函式選 ', h('b', { class: 'mono' }, 'rebuildMaster'), '，按「執行」。系統會用最新的備份重建一份。'),
        h('li', null, '回來按「再試一次」。')),
      GB.MOCK ? h('button', { class: 'btn full', onclick: () => demoDo('mockRebuild', {}, '總表用備份重建好了') }, '（試用）假裝執行 rebuildMaster') : null,
      h('button', { class: 'btn go big full', style: 'margin-top:10px', onclick: () => loadAll() }, '再試一次')));
  }

  function openBackup(slot) {
    BK.cmp = null; BK.err = '';
    go('backup');
    loadBackups(slot);
  }
  async function bkCall(action, payload) {
    try { return await GB.api(action, payload || {}); } catch (e) {
      if (e.code === 'MASTER') { showMasterGone(); return null; }
      throw e;
    }
  }
  function setBackups(res) { BK.list = res.slots; BK.health = res.health; BK.mail = res.mail; }
  async function loadBackups(slot) {
    const run = ++BK.run;
    BK.busy = true; BK.err = '';
    renderBackup();
    try {
      const res = await bkCall('backupList');
      if (!res || run !== BK.run) return;
      setBackups(res);
      if (slot) {
        const cmp = await bkCall('backupCompare', { slot });
        if (!cmp || run !== BK.run) return;
        BK.cmp = cmp;
      }
    } catch (e) { if (run !== BK.run) return; BK.err = e.message; }
    BK.busy = false;
    renderBackup();
  }
  function renderBackup() { if (S.view === 'backup') render(); }

  /** 按下去要等一陣子的按鈕：換字、鎖住，失敗時說明並恢復 */
  async function slow(btn, text, fn) {
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = text;
    try { await fn(); } catch (e) { toast(e.message, true); }
    btn.disabled = false;
    btn.textContent = old;
  }

  function viewBackup() {
    if (BK.err) { body.appendChild(h('div', { class: 'card' }, h('p', null, BK.err), h('button', { class: 'btn', onclick: () => loadBackups(BK.cmp && BK.cmp.slot) }, '再試一次'))); return; }
    if (BK.busy || !BK.list) { body.appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '載入中')); return; }
    if (BK.cmp) { viewCompare(BK.cmp); return; }
    const b = BK.health;
    const bad = backupTrouble(b);
    const kept = BK.list.find((x) => x.slot === b.keep) || BK.list[0];
    const lostRows = b.alert && ['b', 'o', 'm', 'l', 'i'].some((k) => b.alert.w[k]); // 後台補得回來的
    const nowBtn = h('button', { class: 'btn big full' + (bad ? ' go' : ''), onclick: (e) => slow(e.currentTarget, '備份中，約 1 分鐘…', async () => {
      const res = await bkCall('backupNow');
      if (!res) return;
      setBackups(res);
      renderBackup();
      toast('備份好了：' + bkNum(res.made.o) + ' 筆訂單');
    }) }, '現在備份一次');
    body.appendChild(h('div', { class: 'card bk-main' + (bad ? ' bad' : '') },
      h('h2', null, bad ? '⚠ ' + bad[0] : '✓ 備份正常'),
      h('p', null, bad ? bad[1] : '上次是 ' + day(b.last.t) + '，存了 ' + bkNum(b.last.o) + ' 筆訂單。每天凌晨會自動備份，保留 14 份。'),
      b.alert ? [
        b.alert.w.f || b.alert.w.r ? formHelp(kept) : null,
        lostRows ? h('button', { class: 'btn go big full', onclick: () => loadBackups(b.keep || BK.list[0].slot) }, '看是哪些，補回來') : null,
        h('button', { class: 'btn ghost full', onclick: ackBackup }, '這是正常的，不用提醒')] : nowBtn));

    if (BK.list.length) {
      body.appendChild(h('div', { class: 'card' },
        h('h2', null, '每週下載一份到電腦'),
        h('p', null, 'Google 帳號出問題時，只剩這份救得回來。', b.dl ? '上次下載：' + day(b.dl) + '。' : '還沒有下載過。', b.dlLate && b.dl ? h('b', null, '超過一週了。') : ''),
        h('button', { class: 'btn full' + (!bad && b.dlLate ? ' go big' : ''), onclick: (e) => downloadBackup(BK.list[0], e.currentTarget) }, '⬇ 下載 Excel')));
      body.appendChild(h('details', { class: 'more', open: BK.open, ontoggle: (e) => { BK.open = e.currentTarget.open; } },
        h('summary', { class: 'btn' }, '全部備份（' + BK.list.length + ' 份）'),
        h('div', { class: 'card bk-list' }, BK.list.map((x) => h('div', { class: 'bk-row' },
          h('div', { class: 'grow' }, h('b', null, day(x.t)), ' ', x.keep ? h('span', { class: 'pill o' }, '留住') : null,
            h('div', { class: 'fine' }, x.kind + '・' + bkNum(x.o) + ' 筆' + (x.w ? '・' + warnText(x.w) : ''))),
          h('button', { class: 'btn sm', onclick: () => loadBackups(x.slot) }, '和現在比'))))));
    }
    if (BK.mail) body.appendChild(mailCard(BK.mail));
    if (GB.MOCK) body.appendChild(demoBox());
  }

  /** 出事時寄信給誰（只有系統管理者） */
  function mailCard(m) {
    const names = m.to.map((e) => { const p = staffOf(e); return (p && p.name ? p.name + '（' + e + '）' : e); }).join('、');
    return h('div', { class: 'card' },
      h('h2', null, '出事時寄信通知'),
      h('p', null, m.to.length ? '寄給系統管理者：' + names + '。平常每週也會寄一封「一切正常」。' : '還沒有人會收到。請到總表的「管理員」工作表，把角色改成「系統管理者」。'),
      m.err ? h('p', null, h('b', null, '⚠ 上次的信沒有寄出去。'), '請到 Apps Script 執行 testNotify，照畫面允許寄信。') : null,
      m.to.length ? h('button', { class: 'btn full', onclick: (e) => slow(e.currentTarget, '寄送中…', async () => {
        const res = await bkCall('testMail');
        if (res) { setBackups(res); renderBackup(); toast('寄出了，請看信箱'); }
      }) }, '寄一封測試信') : null);
  }

  /** 表單是 Google 表單自己的檔案，後台不能改，教他去哪裡救 */
  function formHelp(kept) {
    return h('div', null,
      h('p', null, '系統裡的訂單不受影響。要救表單回應：'),
      h('ol', { class: 'bk-steps' },
        h('li', null, '打開那團的回應試算表，按「檔案 → 版本記錄」還原。'),
        h('li', null, '整份被刪的話，到雲端硬碟的垃圾桶找。'),
        h('li', null, '都沒有，就打開出事前的備份檔，看「表單」那幾頁。', kept && kept.url ? [' ', h('a', { href: kept.url, target: '_blank', rel: 'noopener noreferrer' }, '打開備份檔 ↗')] : null)));
  }

  async function ackBackup() {
    if (!(await GB.ask('確定是正常的嗎？\n例如你自己清掉了結束的團。\n按下去後，出事前那份備份就不再特別留住，14 天後會被蓋掉。', '是正常的'))) return;
    try { const res = await bkCall('backupAck'); if (!res) return; setBackups(res); renderBackup(); toast('好，不再提醒這次'); } catch (e) { toast(e.message, true); }
  }

  async function downloadBackup(x, btn) {
    if (!(await GB.ask('下載 ' + day(x.t) + ' 的備份？\n裡面有全部客人的姓名和電話，請存在自己的電腦，不要傳到群組。', '下載'))) return;
    await slow(btn, '下載中…', async () => {
      const X = await loadXlsx();
      const first = await bkCall('backupRead', { slot: x.slot });
      if (!first) return;
      const wb = X.utils.book_new();
      for (const name of first.sheets) {
        const rows = [];
        for (let from = 1; from;) {
          const p = await bkCall('backupRead', { slot: x.slot, sheet: name, from });
          if (!p) return;
          p.rows.forEach((r) => rows.push(r.map((v) => (typeof v === 'string' ? v.slice(0, 32767) : v)))); // Excel 一格的上限
          from = p.next;
        }
        X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows), name);
      }
      X.writeFile(wb, '一滴成島_備份_' + String(x.t).slice(0, 10) + '.xlsx');
      const res = await bkCall('backupSaved');
      if (res) { setBackups(res); renderBackup(); toast('下載好了，請確認檔案有在電腦裡'); }
    });
  }

  // ---------- 和某一份備份比 ----------
  function viewCompare(c) {
    const t = day(c.t);
    body.appendChild(h('div', { class: 'count-line' }, '拿 ' + t + ' 的備份和現在比'));
    if (c.badBackup) { body.appendChild(h('div', { class: 'card' }, h('p', null, '這份備份當時「訂單」工作表就已經壞了，請回上一頁選更早的一份。'))); return; }
    if (c.broken) {
      body.appendChild(h('div', { class: 'card bk-main bad' },
        h('h2', null, '⚠ 「訂單」工作表壞了'),
        h('p', null, c.broken),
        h('p', null, '按下面的按鈕重建。還讀得到的最新內容會先救回來，讀不到的才用備份。壞掉的那張會改名留著。'),
        h('button', { class: 'btn go big full', onclick: (e) => fixSheet(c, e.currentTarget) }, '修好「訂單」工作表')));
    }
    diffCard(c, c.missing, c.missing.length + ' 筆訂單不見了', '備份裡有，現在沒有。', '補回');
    diffCard(c, c.reset, c.reset.length + ' 筆訂單被洗掉', '訂單被刪掉後又從表單重新匯入，對帳和門市都不見了。', '還原');
    diffCard(c, c.tampered, c.tampered.length + ' 筆被人直接改了試算表', '沒有從後台改，所以更動紀錄裡查不到是誰。', '還原');
    [['msgs', '則留言不見了'], ['imgs', '張圖片不見了'], ['logs', '筆修改紀錄不見了']].forEach(([k, name]) => {
      if (!c[k]) return;
      body.appendChild(h('div', { class: 'card' }, h('h2', null, c[k] + ' ' + name), h('p', null, '只會補回少掉的，現在有的不會動。'),
        h('button', { class: 'btn go full', onclick: (e) => restoreLines(c, k, e.currentTarget) }, '補回這 ' + c[k] + ' ' + name[0])));
    });
    if (c.taken.length) {
      body.appendChild(h('div', { class: 'card' }, h('h2', null, c.taken.length + ' 筆的編號被別人用了'),
        h('p', null, '原本的訂單不見後，編號給了另一位客人，所以不能自動蓋回去。請用「➕ 補單」重新加一筆。'),
        c.taken.map((x) => h('div', { class: 'bk-item' }, h('b', null, x.id + ' ' + x.name), h('div', { class: 'fine' }, '原本：' + x.was)))));
    }
    const lost = c.missing.length + c.reset.length + c.tampered.length + c.taken.length + c.msgs + c.imgs + c.logs;
    if (!lost && !c.broken) body.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, '資料都在，沒有少'), h('p', null, '和 ' + t + ' 的備份逐筆比過了。')));
    if (c.changed.length) body.appendChild(changedBox(c));
  }

  function diffLine(x) {
    return h('div', { class: 'fine' }, x.d.length
      ? x.d.slice(0, 6).map(([k, now, old], i) => [i ? '、' : '', k + ' ', h('s', null, now || '空白'), ' → ', h('b', null, old || '空白')]).concat(x.d.length > 6 ? ['…等 ' + x.d.length + ' 項'] : [])
      : x.was);
  }
  /** 一種狀況一張卡片：預設全選，可以取消不要的 */
  function diffCard(c, list, title, why, verb) {
    if (!list.length) return;
    const off = new Set();
    const btn = h('button', { class: 'btn go big full', onclick: (e) => restoreOrders(c, list.filter((x) => !off.has(x.id)), e.currentTarget) }, '');
    const count = () => { const n = list.length - off.size; btn.textContent = verb + '這 ' + n + ' 筆'; btn.disabled = !n; };
    const item = (x) => h('label', { class: 'bk-item pick' },
      h('input', { type: 'checkbox', checked: true, onchange: (e) => { off[e.target.checked ? 'delete' : 'add'](x.id); count(); } }),
      h('div', { class: 'grow' }, h('b', null, x.id + ' ' + x.name), diffLine(x)));
    const more = h('div');
    count();
    body.appendChild(h('div', { class: 'card' }, h('h2', null, title), h('p', null, why),
      list.slice(0, 5).map(item), more,
      list.length > 5 ? h('button', { class: 'btn ghost full', onclick: (e) => { list.slice(5).forEach((x) => more.appendChild(item(x))); e.currentTarget.remove(); } }, '看其他 ' + (list.length - 5) + ' 筆') : null,
      btn));
  }
  /** 備份之後正常改過的：同一次改的放一組，一次按錯一大批時可以整組退回 */
  function changedBox(c) {
    const groups = new Map();
    c.changed.forEach((x) => { const k = x.at + '|' + x.by; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); });
    const list = [...groups.values()].sort((a, b) => b.length - a.length || (a[0].at < b[0].at ? 1 : -1));
    const PER = 20;
    return h('details', { class: 'more' },
      h('summary', { class: 'btn' }, '備份之後改過的 ' + bkNum(c.changed.length) + ' 筆'),
      h('p', { class: 'fine pad' }, '這些是照正常方式改的，通常不用動。只有「一次按錯一大批」時才需要退回。'),
      list.slice(0, PER).map((g) => h('div', { class: 'card' },
        h('b', null, day(g[0].at) + ' 改了 ' + g.length + ' 筆'), h('div', { class: 'fine' }, whoText(g[0].by)),
        g.slice(0, 3).map((x) => h('div', { class: 'bk-item' }, h('b', null, x.id + ' ' + x.name), diffLine(x))),
        g.length > 3 ? h('div', { class: 'fine' }, '還有 ' + (g.length - 3) + ' 筆') : null,
        h('button', { class: 'btn full', onclick: (e) => restoreOrders(c, g, e.currentTarget, true) }, '按錯了，退回這 ' + g.length + ' 筆'))),
      list.length > PER ? h('p', { class: 'fine pad' }, '只列出筆數最多的 ' + PER + ' 組。單筆改錯請到「📜 更動紀錄」查原本的內容。') : null);
  }

  async function restoreOrders(c, list, btn, back) {
    if (!(await GB.ask((back ? '把這 ' + list.length + ' 筆退回 ' + day(c.t) + ' 的樣子？\n那之後對這幾筆做的修改都會不見。' : '用 ' + day(c.t) + ' 的備份處理這 ' + list.length + ' 筆？\n其他訂單不會動。') + '\n系統會先自動備份現在的狀態，按錯也救得回來。', back ? '退回' : '確定'))) return;
    await slow(btn, '處理中，約 1 分鐘…', async () => {
      const res = await bkCall('backupRestore', { slot: c.slot, what: 'orders', items: list.map((x) => ({ id: x.id, v: x.v })) });
      if (!res) return;
      const say = ['處理好了 ' + res.count + ' 筆。'];
      if (res.skipped.length) say.push('跳過 ' + res.skipped.length + ' 筆：' + res.skipped.slice(0, 5).map((x) => x.id + '（' + x.why + '）').join('、'));
      if (res.moved.length) say.push('這幾筆原本的包裹序號已經給別人，請重新分批：' + res.moved.map((x) => x.id + '（原本 ' + x.seat + '）').join('、'));
      await afterRestore(c.slot);
      if (say.length > 1) await GB.tell(say.join('\n\n')); else toast(say[0]);
    });
  }
  async function restoreLines(c, k, btn) {
    await slow(btn, '補回中…', async () => {
      let n = 0;
      for (let i = 0; i < 20; i++) { // 圖片很大，一次補不完會分幾次
        const res = await bkCall('backupRestore', { slot: c.slot, what: { msgs: 'msgs', logs: 'log', imgs: 'images' }[k] });
        if (!res) return;
        n += res.count;
        if (!res.left || !res.count) break;
      }
      await afterRestore(c.slot);
      toast('補回 ' + n + { msgs: ' 則留言', logs: ' 筆修改紀錄', imgs: ' 張圖片' }[k]);
    });
  }
  async function fixSheet(c, btn) {
    if (!(await GB.ask('重建「訂單」工作表？\n壞掉的那張會改名留在總表裡，不會刪掉。', '重建'))) return;
    await slow(btn, '重建中，約 1 分鐘…', async () => {
      const res = await bkCall('backupRestore', { slot: c.slot, what: 'sheet' });
      if (!res) return;
      await afterRestore(c.slot);
      if (res.after && res.after.length) {
        await GB.tell(h('div', null, h('p', null, '重建好了，' + bkNum(res.count) + ' 筆訂單回到 ' + day(c.t) + '。備份之後的這 ' + res.after.length + ' 項修改要重做：'),
          h('div', { class: 'bk-after' }, res.after.map((r) => h('div', { class: 'fine' }, day(r[0]) + '　' + r[2] + '　' + r[3] + ' → ' + (r[4] || '空白'))))));
      } else await GB.tell('重建好了，' + bkNum(res.count) + ' 筆訂單' + (res.saved ? '，其中 ' + bkNum(res.saved) + ' 筆是壞掉前的最新內容。' : '。') + '\n系統現在可以正常使用。');
    });
  }
  /** 還原後：訂單重新載入，再比一次讓他看到結果 */
  async function afterRestore(slot) {
    BK.cmp = null;
    S.view = 'backup';
    await loadAll(true);
    if (S.view === 'backup') await loadBackups(slot);
  }

  // ============ 🧹 清除測試團（只有系統管理者）============
  const CT = { list: null, err: '', run: 0 };
  function openClear() { go('clear'); loadClear(); }
  async function loadClear() {
    const run = ++CT.run;
    CT.list = null; CT.err = '';
    if (S.view === 'clear') render();
    try {
      const res = await bkCall('testGroups');
      if (!res || run !== CT.run) return;
      CT.list = res.groups;
    } catch (e) { if (run !== CT.run) return; CT.err = e.message; }
    if (S.view === 'clear') render();
  }
  function viewClear() {
    if (CT.err) { body.appendChild(h('div', { class: 'card' }, h('p', null, CT.err), h('button', { class: 'btn', onclick: () => loadClear() }, '再試一次'))); return; }
    if (!CT.list) { body.appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '載入中')); return; }
    if (!CT.list.length) {
      body.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, '沒有測試團'), h('p', null, '產品名稱開頭是「【測試】」的團才會列在這裡。')));
      return;
    }
    body.appendChild(h('p', { class: 'fine pad' }, '測試完的團，可以整團清掉。這裡只列產品名稱開頭是「【測試】」的團，真的團不會出現。'));
    CT.list.forEach((g) => body.appendChild(h('div', { class: 'card' },
      h('h2', { style: 'overflow-wrap:anywhere' }, g.name),
      h('p', null, '代碼 ' + g.code + '・' + clearWhat(g), g.n ? [h('br'), g.first + (g.n > 1 ? ' ～ ' + g.last : '')] : null),
      g.why ? h('p', null, h('b', null, '還不能清除：'), g.why + '。') : [
        g.hm ? h('p', null, h('b', null, '⚠ 有 ' + g.hm + ' 筆匯出過好賣+。'), '這裡清掉不會取消好賣+的訂單，請先到好賣+取消。') : null,
        h('button', { class: 'btn big full danger', onclick: (e) => clearGroup(g, e.currentTarget) }, '清除這一團')])));
  }
  const clearWhat = (g) => (g.n ? g.n + ' 筆訂單' : '沒有訂單') + (g.msgs ? '、' + g.msgs + ' 則留言' : '');
  async function clearGroup(g, btn) {
    if (!(await GB.ask('清除「' + g.name + '」（代碼 ' + g.code + '）？\n會刪掉' + (g.n ? '這一團的 ' + clearWhat(g) : '「產品來源」裡的這一列') + '，刪了就補不回來。\n其他團不會動。系統會先備份，備份沒成功就不會刪。', '清除', true))) return;
    await slow(btn, '備份後清除中，約 1 分鐘…', async () => {
      let res;
      try { res = await bkCall('clearTest', { code: g.code, count: g.n }); } catch (e) { toast(e.message, true); loadClear(); return; }
      if (!res) return;
      if (S.product === g.code) S.product = '';
      await loadAll(true); // 等的時候他可能已經離開這一頁，不要把他拉回來
      loadClear();
      if (res.lost) await GB.tell('「' + res.name + '」清掉了。\n\n另外，清除前的備份發現別的資料少了，和這次清除無關。請到「更多」→「備份」看是哪些。');
      else toast('清掉了：' + res.name + (res.count ? '，' + res.count + ' 筆訂單' : ''));
    });
  }

  // ---------- 試用版：假裝出事 ----------
  const DEMO_BREAK = [
    ['整份總表被刪掉', '後台打不開，會說明怎麼重建'],
    ['訂單被刪掉幾列', '隔天備份發現少了 3 筆，提醒並留住前一份'],
    ['刪掉後又被自動匯入', '筆數沒少，但對帳和門市被洗掉'],
    ['有人直接改試算表', '沒從後台改，更動紀錄查不到'],
    ['一次按錯一大批', '12 筆被按成「已取消」，會寄信確認，可以整組退回'],
    ['「訂單」工作表被插入欄位', '系統停住不寫入，按一下重建'],
    ['Google 表單的回應被刪', '訂單不受影響，表單備份沿用上一份'],
    ['留言和圖片被清掉', '只補回少掉的'],
    ['自動備份悄悄停了', '例如雲端硬碟滿了，後台會亮紅色'],
    ['Google 帳號不能用', '用電腦裡的 Excel，在新帳號重建'],
  ];
  async function demoDo(action, payload, msg) {
    let res;
    try { res = await GB.api(action, payload); } catch (e) { toast(e.message, true); return; }
    BK.cmp = null; BK.list = null;
    await loadAll();
    if (!res.mail) toast(msg); // 有信的話直接給他看信
    else {
      await GB.tell(h('div', { class: 'bk-mail' },
        h('div', { class: 'fine' }, res.mail[0] + '，系統管理者會收到這封信：'),
        h('b', null, '【一滴成島】' + res.mail[1]),
        res.mail.slice(2).map((x) => h('p', null, x))));
    }
  }
  function demoBox() {
    return h('div', { class: 'card soft-b' },
      h('h2', null, '試用：假裝出事'),
      h('p', null, '選一種狀況，看系統會怎麼提醒、怎麼救回來。全部是假資料。'),
      DEMO_BREAK.map(([t, d], i) => h('button', { class: 'bk-try', onclick: async () => {
        if (i === 9) { await GB.tell('網頁上看不到這種狀況，因為整個 Google 帳號都進不去。\n\n這時候系統也寄不出信。但每週都會有一封「一切正常」，哪週沒收到就是警訊。\n\n救法：用另一個 Google 帳號，把下載到電腦的 Excel 上傳到雲端硬碟，照 README「換新帳號重建」做。\n\n所以要先按上面的「⬇ 下載 Excel」，每週一次。'); return; }
        S.view = 'home'; // 從平常的首頁開始看，才知道會怎麼被提醒
        await demoDo('mockBreak', { n: i + 1 }, '已經假裝：' + t);
        if (i === 4) openBackup(BK.health.last.slot);
      } }, h('b', null, i + 1), h('span', { class: 'grow' }, t, h('span', { class: 'fine' }, d)), '›')),
      h('button', { class: 'btn full', style: 'margin-top:12px', onclick: () => demoDo('mockReset', {}, '恢復原狀了') }, '↺ 恢復原狀'));
  }

  // ============ 各團進度（客人不用登入就看得到的那一頁）============
  // 團主只選現在到哪、大概什麼時候寄；選好寄出日、分批、寄出之後，進度頁自己跟著變
  const BD = GB.board;
  const BOARD_URL = new URL('board.html', location.href).href.split(/[?#]/)[0];
  const BD_OLD = 14; // 幾天沒更新就提醒
  const bdOf = (code) => (S.board || {})[code] || {};
  const bdGroups = () => S.allProducts.filter((p) => !/^\s*【測試】/.test(p.name) && (p.enabled !== false || bdOf(p.code).on || S.rows.some((o) => o.product === p.code)));
  const bdMake = (p, set) => BD.make({ code: p.code, name: p.name, cod: p.payWay === GB.pile.COD }, S.rows.filter((o) => o.product === p.code), (S.plans || {})[p.code], set);
  const bdLive = (p) => BD.legs(bdMake(p, bdOf(p.code))).some((l) => l.at < 5); // 還有沒結束的，才有東西可以公告
  /** 放在進度頁、還沒有確定日期的團：預計時間過了，或太久沒更新 */
  function bdStale(p) {
    const set = bdOf(p.code);
    const T = GB.ship.today();
    if (!set.on) return '';
    const g = bdMake(p, set);
    if (!g.left || g.plan || (!g.eta && BD.legs(g, T).some((l) => l.ship && l.at < 5))) return ''; // 還有包裹在路上、可以取貨：先不催下一次的時間
    if (g.eta && BD.etaLate(g.eta, T)) return '預計的時間過了';
    const n = set.at ? daysFrom(set.at) : 0;
    return n >= BD_OLD ? n + ' 天沒更新了' : '';
  }

  /** 貼到群組的公告：很短，細節請他們看進度頁。貼出去的字不會變，所以只寫日期，不寫「今天」「明天」 */
  function boardText(p) {
    const g = bdMake(p, bdOf(p.code));
    const day = GB.ship.text;
    const line = (l) => (l.sent ? day(l.ship) + '寄出的：大約 ' + day(l.arrive) + '到店，最晚 ' + day(l.pickBy) + '取貨'
      : l.ship && !l.late ? day(l.ship) + '要寄的：大約 ' + day(l.arrive) + '到店' : BD.words(l).filter(Boolean).join('，').replace(/這裡/g, '進度頁')); // 貼到群組後，「這裡」會變成群組
    const say = BD.legs(g).filter((l) => l.at < 5).map((l, i, all) => (all.length > 1 ? '・' + (!l.ship || l.late ? BD.lotText(l) + '：' : '') : '') + line(l)); // 每一行都要看得出是在講哪一批的人
    return '📢【' + p.name + '】進度更新\n\n' + say.join('\n') + (g.note ? '\n團主：' + g.note : '') + '\n\n👉 每一團的進度，隨時看這裡（不用登入）：\n' + BOARD_URL;
  }

  function boardSheet(p) {
    const old = bdOf(p.code);
    const codP = p.payWay === GB.pile.COD;
    const T = GB.ship.today();
    const v = { on: old.stage ? !!old.on : true, stage: old.stage || 'order', ym: (old.eta || {}).ym || '', part: (old.eta || {}).part || '月底', note: old.note || '', paid: !!old.paid };
    if (v.ym && v.ym < T.slice(0, 7)) v.ym = ''; // 過去的月份不能再選
    const start = JSON.stringify(v);
    const set = () => ({ on: v.on, stage: v.stage, eta: v.ym ? { ym: v.ym, part: v.part } : null, note: v.note.replace(/\s+/g, ' ').trim(), paid: v.paid });
    const seg = (name, list, k) => h('div', { class: 'bs-seg' }, list.map(([val, t]) => h('label', null, h('input', { type: 'radio', name, checked: v[k] === val, onchange: () => { v[k] = val; show(); } }), t)));
    const parts = seg('bs-part', BD.PARTS.map((x) => [x, x]), 'part');
    const months = h('select', { 'aria-label': '預計哪個月寄出', onchange: (e) => { v.ym = e.target.value; show(); } },
      h('option', { value: '' }, '還不確定'), Array.from({ length: 9 }, (_, i) => BD.monthAdd(T.slice(0, 7), i)).map((ym) => h('option', { value: ym, selected: ym === v.ym }, ym.slice(0, 4) + ' 年 ' + Number(ym.slice(5)) + ' 月')));
    const note = h('input', { type: 'text', maxlength: BD.NOTE_MAX, value: v.note, placeholder: '例：工廠說會趕在過年前做好', 'aria-label': '想跟大家說的一句話', oninput: () => { v.note = note.value; show(); } });
    const sw = (k, t, s) => h('label', { class: 'bs-sw' }, h('input', { type: 'checkbox', checked: v[k], onchange: (e) => { v[k] = e.target.checked; show(); } }), h('span', null, h('b', null, t), h('small', null, s)));
    const wait = S.rows.filter((o) => o.product === p.code && o.payStatus === '待對帳' && !cod(o)).length;
    const view = h('div', { class: 'bs-pre' });
    const btn = h('button', { class: 'btn go big full', type: 'button', onclick: () => send() }, '存檔');
    const dirty = () => JSON.stringify(v) !== start;
    function show() {
      parts.classList.toggle('hidden', !v.ym);
      clear(view).append(h('p', { class: 'fine' }, v.on ? '客人會看到這樣：' : '還沒放上進度頁，放上去會是這樣：'), BD.card(bdMake(p, set())));
    }
    async function send() {
      btn.disabled = true;
      try {
        S.board = (await GB.api('setBoard', Object.assign({ product: p.code, seen: old.at || '' }, set()))).board;
        sheet.close();
        render();
        toast(v.on ? '存好了，進度頁更新了' : '存好了', false, v.on && bdLive(p) ? { label: '📋 複製公告', fn: () => copyText(boardText(p)) } : null);
      } catch (e) {
        btn.disabled = false;
        if (e.code === 'CONFLICT') { sheet.close(); await loadAll(true); } // 換成最新的，請他看過再改
        toast(e.message, true);
      }
    }
    const dated = !!bdMake(p, set()).plan;
    const sheet = formSheet(p.name, [
      h('fieldset', { class: 'bs-f' }, h('legend', null, '現在到哪一步？'), seg('bs-stage', [['order', '收單中'], ['make', '製作中'], ['ready', '貨到了']], 'stage')),
      h('p', { class: 'fine' }, '之後在 ③ 分批選好寄出日、④ 出貨按寄出，進度會自己往前走，不用再來改。'),
      dated ? h('p', { class: 'fine' }, '這一團選好寄出日了，會直接寫日期。') : h('div', { class: 'bs-f' }, h('span', { class: 'lb' }, '大概什麼時候寄出？'), months, parts),
      h('label', { class: 'bs-f' }, h('span', { class: 'lb' }, '想跟大家說的一句話（可以不填）'), note),
      codP ? null : sw('paid', '這一團對帳完畢', wait ? '打開後，還在「待對帳」的 ' + wait + ' 筆，會請他們補匯款截圖' : '現在沒有人在「待對帳」'),
      sw('on', '放上進度頁', '不用登入就看得到，只有團名、進度、日期和這句話'),
      view,
    ], btn, dirty);
    show();
  }

  function viewBoard() {
    body.appendChild(h('p', { class: 'fine pad' }, '客人不用登入就能看各團到哪了。把這一頁的連結放在 LINE 置頂，就不會被洗掉。'));
    body.appendChild(h('div', { class: 'bs-acts', style: 'margin:0 0 14px' }, h('button', { class: 'btn', type: 'button', onclick: () => copyText(BOARD_URL) }, '🔗 複製連結'), h('a', { class: 'btn', href: 'board.html', target: '_blank', rel: 'noopener' }, '看客人的畫面 ›')));
    const rows = bdGroups().filter((p) => !S.product || p.code === S.product).map((p) => { const set = bdOf(p.code); const g = bdMake(p, set); return { p, set, list: BD.legs(g), g, old: bdStale(p) }; });
    const rank = (x) => (x.old ? 0 : x.set.on ? 1 : 2) + (x.set.on && x.list.every((l) => l.at === 5) ? 2 : 0);
    rows.sort((a, b) => rank(a) - rank(b)).forEach(({ p, set, list, g, old }) => {
      const [big, small] = !list.length ? ['都結束了', ''] : BD.words(list[0]);
      body.appendChild(h('div', { class: 'card' },
        h('div', { class: 'row' }, GB.thumb(p.code, p.name), h('h2', { class: 'grow', style: 'margin:0;overflow-wrap:anywhere' }, p.name), h('span', { class: 'pill ' + (old ? 'red' : set.on ? 'green' : 'gray') }, old ? '要更新' : set.on ? '放上了' : '沒放')),
        old ? h('p', { class: 'pl-warn' }, '⚠ ' + old + '，看要不要改') : null,
        set.stage ? h('p', { style: 'margin:10px 0 0' }, h('b', null, big), small ? '・' + small : '', list.length > 1 ? h('span', { class: 'fine' }, '（分 ' + list.length + ' 次寄）') : null) : h('p', { class: 'fine', style: 'margin:10px 0 0' }, '還沒寫進度'),
        h('div', { class: 'bs-acts' },
          h('button', { class: 'btn' + (old || !set.stage ? ' go' : ''), type: 'button', onclick: () => boardSheet(p) }, set.stage ? '改進度' : '寫進度'),
          set.on && bdLive(p) ? h('button', { class: 'btn', type: 'button', onclick: () => copyText(boardText(p)) }, '📋 複製公告') : null),
        set.on && list.length ? h('details', { class: 'more' }, h('summary', null, '客人看到的樣子'), h('div', { class: 'bs-pre' }, BD.card(g, { list }))) : null));
    });
  }

  // ============ 更新訂單（同步表單）============
  function syncBtn(busy) {
    const btn = $('#syncBtn');
    btn.disabled = busy;
    btn.textContent = busy ? '更新中…' : '⟳ 更新訂單';
  }
  async function runSync(payload) {
    syncBtn(true);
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
      syncBtn(false);
    }
  }

  // ============ 匯出 ============
  function exportCsv(rows) {
    const cols = [['orderId', '編號'], ['productName', '產品'], ['name', '姓名'], ['phone', '電話'], ['email', 'Email'], ['variant', '款式'], ['qty', '數量'],
      ['amount', '金額'], ['expected', '應匯'], ['payAmount', '他填匯款'], ['amountCheck', '金額比對'], ['payLast5', '後五碼'], ['social', '脆／LINE'], ['notify', '通知方式'], ['store', '表單上寫的門市'], ['storeCode', '全家店號'], ['storeName', '全家店名'], ['buyerNote', '消費者備註'], ['payWay', '收款方式'], ['payStatus', '對帳'], ['shipStatus', '出貨'], ['haomaiNo', '好賣+訂單編號'], ['shipNo', '寄件編號'], ['noteCustomer', '給消費者的話'], ['noteInternal', '自己的備註'], ['origin', '訂單來源'], ['deliver', '取貨方式'], ['join', '合成一包'], ['noCut', '沒先扣21']];
    const cell = (v) => {
      let s = String(v === undefined || v === null ? '' : v);
      if (/^[=+\-@]/.test(s)) s = "'" + s; // 防止 Excel 公式注入
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const csv = '﻿' + [cols.map((c) => cell(c[1])).join(',')]
      .concat(rows.map((o) => cols.map(([k]) => cell(k === 'phone' || k === 'payLast5' || k === 'storeCode' ? (o[k] ? '\t' + o[k] : '') : o[k])).join(','))).join('\r\n');
    const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: '訂單_' + new Date().toISOString().slice(0, 10) + '.csv' });
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ============ 啟動 ============
  $('#syncBtn').addEventListener('click', () => runSync({}));
  $('#logoutBtn').addEventListener('click', () => GB.signOut());

  if (GB.getToken()) loadAll(); else { const note = GB.signInNote(); showSignIn(note, note && lost); }
})();
