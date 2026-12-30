// 消費者查詢頁
(function () {
  'use strict';
  const { h, clear, money } = window.GB;
  const $ = (s) => document.querySelector(s);

  if (GB.leaving || GB.handleInAppBrowser(true)) return; // leaving＝剛從 Google 登入回來，正要轉回後台或幫手頁
  GB.mockBanner();
  $('#brand').prepend(GB.drop());

  const view = $('#view');

  // 沒有 Gmail 的人用電話＋末五碼查（只存在這個分頁的記憶體，關掉就忘記）
  let byPhone = null;

  // 上次在這支手機是怎麼查到訂單的（Email 遮住中間）：下次打開就知道要按哪個帳號
  const LAST = 'gb_last_login';
  const maskEmail = (e) => { const [a, d] = String(e).split('@'); return a.slice(0, a.length > 4 ? 3 : 1) + '●●●@' + (d || ''); };
  const lastLogin = () => { try { return JSON.parse(GB.ls.get(LAST)) || {}; } catch (e) { return {}; } };
  const keepLogin = (res) => { if (!res.preview && res.orders.length) GB.ls.set(LAST, JSON.stringify(byPhone ? { by: 'phone' } : { by: 'google', as: maskEmail(res.email) })); };

  /** 請系統管理者幫忙找訂單的信。資料寫齊，他才確認得了是本人 */
  const ASK_LOST = (who) => '您好，我在訂單查詢頁看不到訂單。\n' + (who ? '我登入的帳號：' + who : '我想用來登入的 Google 帳號：') + '\n下單時填的姓名：\n下單時填的手機（10 個數字都要寫）：\n下單時填的脆或 LINE 帳號：\n麻煩幫我把訂單改到這個帳號，謝謝！';
  const copy = async (text, done) => { try { await navigator.clipboard.writeText(text); GB.toast(done); } catch (e) { GB.tell(text); } };
  const atLogin = (on) => document.body.classList.toggle('at-login', on); // 登入頁自己有大標題，把最上面那塊收起來

  // 試用按鈕填的號碼：這筆假訂單的手機
  const tryPhones = (o) => {
    const ok = (window.MockAPI.tryPhone && window.MockAPI.tryPhone(o.orderId)) || '0900000000';
    return [['試試：打對', ok], ['試試：打錯一碼', ok.slice(0, 9) + (Number(ok[9]) + 1) % 10]];
  };

  const SIGN_IN = {
    forBuyer: true,
    mockSuggestions: [
      { label: '有好幾筆訂單的人', email: 'demo.buyer@gmail.com' },
      { label: '都弄好、可以取貨的人', email: 'ready.buyer@gmail.com' },
      { label: '要輸入社群通關碼的人', email: 'pack31@example.com' },
      { label: '查不到訂單的人', email: 'nobody@gmail.com' },
    ],
  };

  /** 登入頁：只有一顆主要按鈕。電話查詢、忘記帳號收在下面，要用才打開（206 手風琴） */
  function showSignIn(message) {
    const prev = byPhone; // 查詢失敗時保留剛剛打的號碼，不用重打
    byPhone = null;
    tab = 'all'; // 換一個人看，回到第一個分頁
    see = 'home';
    noSee();
    clear(view);
    atLogin(true);
    const mem = lastLogin();
    const app = GB.inApp(); // 在 IG、FB、脆裡面打開：Google 登入會被擋，先教他換瀏覽器
    const btnBox = h('div');
    const phone = h('input', { type: 'tel', inputmode: 'numeric', autocomplete: 'tel', placeholder: '下單時的手機', maxlength: 13, 'aria-label': '下單時的手機' });
    const last5 = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: '匯款末五碼', maxlength: 5, 'aria-label': '匯款末五碼' });
    if (prev) { phone.value = prev.phone; last5.value = prev.last5; }
    const go = (e) => {
      e.preventDefault();
      const p = phone.value.replace(/\D/g, '');
      const l = last5.value.replace(/\D/g, '');
      if (!/^09\d{8}$/.test(p)) { GB.toast('手機要 09 開頭、10 碼', true); phone.focus(); return; }
      if (!/^\d{5}$/.test(l)) { GB.toast('末五碼要 5 個數字', true); last5.focus(); return; }
      byPhone = { phone: p, last5: l };
      load();
    };
    const url = location.origin + location.pathname;
    const fold = (title, open, kids) => h('details', { class: 'lg-more', open }, h('summary', null, title), h('div', null, kids));
    // 還沒登入，網頁還不知道信箱：打開這一格時才去拿
    const lost = h('p');
    const drawLost = () => clear(lost).append('都找不到，就', GB.adminMail() ? h('a', { href: GB.mailTo('查不到訂單', ASK_LOST('')) }, GB.askAdmin()) : GB.askAdmin(), '，寫下單時填的姓名、手機、脆或 LINE 帳號。');
    drawLost();
    const err = message ? h('p', { class: 'lg-err', role: 'alert' }, message) : null;
    view.appendChild(h('div', { class: 'card signin lg' },
      GB.loginScene(),
      h('p', { class: 'lg-brand' }, '一滴成島'),
      h('h1', null, '看我的訂單'),
      prev ? null : err,
      app ? h('div', { class: 'lg-app' },
        h('b', null, '這裡不能用 Google 登入'),
        h('ol', null, h('li', null, '點右上角「⋯」'), h('li', null, '選「在瀏覽器中開啟」')),
        h('button', { class: 'btn full', type: 'button', onclick: () => copy(url, '複製好了，貼到手機瀏覽器的網址列') }, '📋 沒有這個選項，複製網址'))
        : [h('p', { class: 'lg-same' }, '填表單用哪個 Google 帳號，', h('br'), '這裡就選', h('span', { class: 'hl' + GB.once('login-hl') }, '同一個')),
          h('div', { class: 'lg-go cue' + GB.once('login-cue') }, btnBox),
          mem.by === 'google' ? h('p', { class: 'lg-last' }, '上次看到訂單的帳號', h('br'), h('b', null, mem.as)) : null],
      B ? h('p', { class: 'lg-peek' }, h('a', { href: 'board.html' }, '先看各團進度（不用登入）›')) : null,
      h('div', { class: 'lg-help' },
        app ? null : fold('忘記是哪個帳號？', false, [h('ol', null,
          h('li', null, '按上面的按鈕，選一個帳號'),
          h('li', null, '不是那個帳號，會馬上告訴你'),
          h('li', null, '換下一個再試，不會弄壞訂單')), lost]),
        app ? null : GB.signInHelp(load, SIGN_IN),
        fold('之前匯款的訂單，用電話查', !!prev || mem.by === 'phone', [
          prev ? err : null,
          h('form', { class: 'phone-form', onsubmit: go },
            phone, last5,
            h('button', { class: 'btn big full', type: 'submit' }, '查訂單'),
            GB.MOCK ? h('button', { class: 'btn sm', type: 'button', onclick: () => { phone.value = '0912345678'; last5.value = '11223'; } }, '試用：填入 0912345678＋11223') : null),
          h('p', { class: 'fine' }, '取貨付款的訂單沒有末五碼，要用 Google 帳號登入。')])),
      h('p', { class: 'fine lg-foot' }, '🔒 只看得到自己的訂單・', h('a', { href: 'privacy.html' }, '隱私權政策'))));
    const forgot = lost.closest('details');
    if (forgot) forgot.addEventListener('toggle', () => { if (forgot.open && !GB.adminMail()) GB.api('contact', {}, true).then(drawLost).catch(() => {}); });
    if (!app) GB.renderSignIn(btnBox, load, SIGN_IN);
  }

  // 有新版本時（common.js 的 checkNew）：用電話查的、填到一半的，不要自動更新
  GB.page.unsaved = () => (byPhone ? '要再打一次手機和末五碼。' : pc.val || storeDraft.code || storeDraft.name || jc.val || draftImg.size || Array.from(drafts.values()).some(Boolean) ? '打到一半的內容會不見。' : '');
  // iPhone 整頁登入：打到一半的門市、通關碼、訊息先記在這個分頁，回來再放回去。手機不記，請他再打一次；圖片記不住
  GB.page.safe = () => !byPhone && !draftImg.size;
  GB.page.keep = () => {
    const msgs = Array.from(drafts).filter((d) => d[1]);
    return !GB.PREVIEW_AS && (storeDraft.code || storeDraft.name || jc.val || msgs.length) ? { store: storeDraft, jc: jc.val, msgs } : null;
  };
  function putBack() {
    if (GB.PREVIEW_AS) return;
    const k = GB.kept();
    Object.assign(storeDraft, k.store);
    jc.val = k.jc || '';
    (k.msgs || []).forEach(([id, t]) => drafts.set(id, t));
  }
  GB.page.hold = () => mapOpened || storeEditing.size > 0 || tc.no || !!tc.store || !!tc.again;

  // 團主預覽（consumer.html?as=訂單編號）：看這位消費者用 Gmail 登入／用電話查時看到的畫面
  let pv = null;
  let pvMode = '';
  let pvSkip = false; // 團主預覽時，跳過「先填手機和門市」直接看訂單
  function previewRes() {
    const orders = pvMode === 'phone' ? pv.phoneOrders : pv.emailOrders;
    return { preview: true, email: pvMode === 'phone' ? '' : pv.email, phone: pvMode === 'phone' ? pv.phone : '', settings: pv.settings, community: pv.community, orders, board: pv.board };
  }
  async function loadPreview(quiet) {
    if (quiet !== true) clear(view).appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '讀取中'));
    try {
      pv = await GB.api('previewAs', { orderId: GB.PREVIEW_AS });
    } catch (e) {
      clear(view).appendChild(h('div', { class: 'card empty-c' },
        h('h2', null, '看不到這個人的畫面'), h('p', null, e.message),
        h('a', { class: 'btn go', href: 'admin.html' }, '‹ 回後台')));
      return;
    }
    if (!pvMode) pvMode = /@gmail\.com$/.test(pv.email) && pv.emailOrders.length ? 'email' : (pv.phoneOrders.length ? 'phone' : 'email');
    last = null;
    pvSkip = false;
    render(previewRes());
  }

  async function load(quiet) {
    if (GB.PREVIEW_AS) return loadPreview(quiet);
    atLogin(false);
    if (quiet !== true) clear(view).appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '查詢中'));
    let res;
    try {
      res = byPhone ? await GB.api('lookup', byPhone, true) : await GB.api('myOrders');
    } catch (e) {
      if (e.code === 'AUTH' || (byPhone && e.code !== 'SERVER')) return showSignIn(e.message);
      clear(view).appendChild(h('div', { class: 'card empty-c' },
        h('h2', null, '暫時查不到'), h('p', null, e.message),
        h('button', { class: 'btn go', onclick: load }, '再試一次')));
      return;
    }
    keepLogin(res);
    render(res);
  }

  // 取貨付款的訂單（後端只有這種會給 codItem）：不用匯款、不用對帳
  const isCod = (o) => o.codItem !== null && o.codItem !== undefined;
  const hmShip = () => Number(((last && last.settings) || {}).hmShip) || 0;

  // 每筆訂單目前停在哪一步（at 之前都已完成）：0 對帳、1 下單成功、2 填門市、3 包貨、4 出貨、5 全部完成
  // pill = 卡片右上角的狀態；tab = 屬於哪個分頁；todo = 需要消費者自己動手；store = 顯示填門市的地方
  // btn＝提醒框裡的按鈕 [字, 按了做什麼]；gate＝這顆按鈕會去做手機、門市、時間，下面就不用再寫一次
  function progress(o) {
    const p = o.payStatus, s = o.shipStatus;
    const hasStore = !!o.storeCode;
    const store = !o.storeLocked; // 還沒交給好賣+之前，隨時可以先填／修改門市
    if (p === '已取消' || p === '已退款') return { closed: true, pill: [p, 'gray'], tab: 'all', msg: ['gray', '這筆訂單' + p] };
    // 取貨付款的一進來就是下單成功；試算表被手動改成別的狀態時，不要叫他匯款
    if (isCod(o) && p !== '下單成功') return { at: 1, store: store && !o.meet, pill: ['確認中', 'b'], tab: 'ok', msg: ['wait', '⏳ 團主確認中', '這筆是取貨付款，不用匯款'] };
    const ps = payState(o);
    if (ps === 'wait') return { at: 0, store: store && !o.meet, pill: ['等團主回覆', 'b'], tab: 'pay', msg: ['wait', '⏳ 等團主回覆', (p === '金額有誤' ? '匯款金額不對，' : p === '未匯款' ? '還沒收到你的匯款，' : '') + '你傳的團主收得到，回覆後會寫在這裡'] };
    if (p === '金額有誤') return { at: 0, bad: true, todo: true, store, pill: ['金額不對', 'red'], tab: 'pay', msg: ['bad', '匯款金額不對', '請看下方團主的話，或' + GB.askAdmin()], btn: payBtn(o) };
    if (p === '未匯款') return { at: 0, todo: true, store, pill: ['未匯款', 'gray'], tab: 'pay', msg: ['act', '未收到款項', '匯好後，把匯款末五碼告訴團主'], btn: payBtn(o) };
    if (o.meet === 'done') return { at: 3, pill: ['已面交', 'green'], tab: 'shipped', msg: ['ok', '🤝 已面交', '商品已經交給你了'] };
    if (ps === 'reply') return { at: 0, todo: true, store: store && !o.meet, pill: ['看團主回覆', 'o'], tab: 'pay', msg: ['act', '👉 團主回你匯款的事了'], btn: payBtn(o) };
    if (ps === 'seen') return { at: 0, store: store && !o.meet, pill: ['匯款還在查', 'b'], tab: 'pay', msg: ['wait', '⏳ 匯款還在查', '團主回過你了，查到後這裡會更新'] };
    if (p === '待對帳' && ps === 'todo') return { at: 0, todo: true, store: store && !o.meet, pill: ['請補截圖', 'o'], tab: 'pay', msg: ['act', '👉 請補匯款截圖', '團主查不到你的匯款'], btn: payBtn(o) };
    if (o.meet && p === '待對帳') return { at: 0, pill: ['對帳中', 'b'], tab: 'pay', msg: ['wait', '⏳ 團主對帳中', '這筆改成面交，對好帳後，團主會跟你約時間地點'] };
    if (o.meet && s !== '缺貨') return { at: 2, pill: ['等面交', 'b'], tab: 'ok', msg: ['ok', '🤝 團主會跟你約面交', '不用填取貨門市。' + meetPay(o)] };
    const asking = { asked: true, store, pill: ['等團主改手機', 'b'], msg: ['wait', '⏳ 等團主改手機', '改好後，請再核對一次才能寄出'] };
    if (o.phoneBad && askedLeader(o)) return Object.assign({ at: p === '待對帳' ? 0 : o.packing ? 3 : 2, tab: p === '待對帳' ? 'pay' : 'ok' }, asking);
    if (o.phoneBad) {
      const wait = p === '待對帳';
      return { at: wait ? 0 : o.packing ? 3 : 2, bad: !wait, todo: true, store, pill: ['電話要改', 'red'], tab: wait ? 'pay' : 'ok', msg: ['bad', '⚠ 電話' + o.phoneBad, '請在下面改成正確的手機，不然團主沒辦法寄出'] };
    }
    if (o.codeNeed) return { at: p === '待對帳' ? 0 : o.packing ? 3 : 2, todo: true, store, pill: ['請輸入通關碼', 'o'], tab: p === '待對帳' ? 'pay' : 'ok', msg: ['act', '👉 請輸入社群通關碼', hasStore ? '沒輸入，團主不能寄出' : '輸入後，才能填取貨門市'], gate: true, btn: ['去輸入', toCode] };
    if (o.storeBad && s !== '缺貨' && s !== '已出貨') {
      const wait = p === '待對帳';
      return { at: wait ? 0 : o.packing ? 3 : 2, bad: !wait, todo: true, store, pill: ['門市要改', 'red'], tab: wait ? 'pay' : 'ok', msg: ['bad', '⚠ 店號和店名對不起來', '請在下面選出正確的門市，不然團主沒辦法寄出'] };
    }
    if (p === '待對帳') return { at: 0, store, pill: ['對帳中', 'b'], tab: 'pay', msg: ['wait', '⏳ 團主對帳中', hasStore ? '取貨門市已填好，對帳需要時間，謝謝耐心等待' : '對帳需要時間，可以先在下方填好取貨門市'] };
    if (s === '缺貨') return { at: o.meet ? 2 : 3, bad: true, pill: ['缺貨', 'red'], tab: 'ok', msg: ['bad', '部分商品缺貨', '請看下方團主的話'] };
    if (s === '已出貨') return { at: 5, pill: ['已出貨', 'green'], tab: 'shipped', msg: ['ok', '📦 已出貨', (o.ship ? '預計 ' + GB.ship.text(o.ship.arrive) + '到店，' + GB.ship.text(o.ship.pickBy) + '前取貨。' : '') + '包裹到店時全家會傳簡訊，' + (o.ship ? '日期以簡訊為準' : '收到後 7 天內到店取貨') + pickupPay(o)] };
    if (needPhone([o]).length) { // 沒核對手機，團主不能寄出（交給好賣+後就不能改）
      return { at: o.packing ? 3 : 2, todo: true, store, pill: ['請核對手機', 'o'], tab: 'ok', msg: ['act', '👉 請核對手機' + (hasStore ? '' : '、填取貨門市'), '沒核對，團主不能寄出'], gate: true, btn: ['去核對', toGate] };
    }
    if (noCheck(o)) return Object.assign({ at: o.packing ? 3 : 2, tab: 'ok' }, asking);
    if (hasStore && askTime(o)) return { at: 3, todo: true, store, pill: ['請確認時間', 'o'], tab: 'ok', msg: ['act', '👉 請回答能不能去取貨', '沒回答，團主不能寄出'], gate: true, btn: ['去回答', () => againTime(o)] };
    if (o.packing && o.ship && o.ship.late && o.ship.ans === 'yes') {
      return { at: 3, store, pill: ['晚幾天寄', 'o'], tab: 'ok', msg: ['wait', '📦 改成 ' + GB.ship.text(o.ship.date) + '寄出', '預計 ' + GB.ship.text(o.ship.arrive) + '到店。可以取貨的不用做任何事' + pickupPay(o)] };
    }
    if (o.packing && o.ship && o.ship.ans === 'no') return { at: 3, store, pill: ['等團主處理', 'b'], tab: 'ok', msg: ['wait', '⏳ 你說這次不方便取貨', '團主會先不寄。要改成可以，請在下面留言給團主'] };
    if (o.packing || s === '已匯入好賣+' || s === '已在好賣+下單') {
      return { at: 3, store, pill: ['包貨理貨中', 'green'], tab: 'ok', msg: ['ok', '📦 包貨理貨中', (o.ship ? '預計 ' + GB.ship.text(o.ship.date) + '寄出' : '團主正在包貨，寄出後這裡會更新') + pickupPay(o)] };
    }
    if (!hasStore) return { at: 2, todo: true, store, pill: ['請填門市', 'o'], tab: 'ok', msg: ['act', '👉 請填取貨門市', '團主會照你填的全家門市寄出'], gate: true, btn: ['去填', toGate] };
    if (o.shipAgain) return { at: 3, store, pill: ['等新日期', 'b'], tab: 'ok', msg: ['wait', '⏳ 寄出日要改', '團主選好新的日期，會再問你能不能取貨'] };
    if (o.ship && o.ship.ans === 'no') return { at: 3, store, pill: ['等下次寄出', 'b'], tab: 'ok', msg: ['wait', '⏳ 這次先不寄', '下次要寄之前，會再請你確認時間'] };
    if (o.ship) return { at: 3, store, pill: ['等包貨', 'green'], tab: 'ok', msg: ['ok', '✓ 都確認好了', '預計 ' + GB.ship.text(o.ship.date) + '寄出' + pickupPay(o)] };
    const eta = (groupOf(o) || {}).eta;
    return { at: 3, store, pill: ['等包貨', 'green'], tab: 'ok', msg: ['ok', '✓ 下單成功，門市已填好', eta && B && !B.etaLate(eta, GB.ship.today()) ? '預計 ' + B.etaText(eta) + '寄出，可能會延後' : '團主開始包貨時，這裡會更新'] };
  }
  // 取貨時要付的錢（好賣+取貨付款：商品金額＋運費）
  // 幾筆合成一包（together）：運費只算一次；payUnits＝商品金額收幾份（匯款時沒先扣的不用再付）
  function packPay(o) { // 這一包要付多少；0＝不知道，或不用付
    const s = (last && last.settings) || {};
    if (isCod(o) && !(o.codItem > 0)) return 0; // 金額還沒確定：不要寫錯的數字
    return (isCod(o) ? o.codItem + hmShip() : Number(s.hmItem) * (o.payUnits === undefined ? o.together || 1 : o.payUnits) + Number(s.hmShip)) || 0;
  }
  function pickupPay(o) {
    const k = o.together || 1;
    const n = packPay(o);
    return n > 0 ? (k > 1 ? '。和你的另外 ' + (k - 1) + ' 筆裝同一包，取貨時一次付 ' : '・取貨時要付 ') + money(n) : '';
  }

  // 面交時要付的錢：只有商品金額，沒有運費
  function meetPay(o) {
    if (isCod(o) && !(o.codItem > 0)) return '';
    const n = isCod(o) ? o.codItem : Number(((last && last.settings) || {}).hmItem) * (o.payUnits === undefined ? 1 : o.payUnits);
    const k = o.together || 1; // 幾筆一起面交：金額是全部加起來的，要講清楚，不然他會以為每筆都要付
    if (k > 1) return n > 0 ? '和你的另外 ' + (k - 1) + ' 筆一起，見面時一次付 ' + money(n) : n === 0 ? '和你的另外 ' + (k - 1) + ' 筆一起，錢都付清了，見面不用再付' : '';
    return n > 0 ? '見面時這筆要付 ' + money(n) : n === 0 ? '這筆的錢都付清了，見面不用再付' : '';
  }

  const STEPS = ['對帳', '下單成功', '填門市', '包貨', '出貨'];
  const MEET_STEPS = ['對帳', '下單成功', '面交'];
  function track(pr, meet, cod) {
    const skip = cod ? 1 : 0; // 取貨付款沒有「對帳」這一步
    const at = pr.at - skip;
    return h('div', { class: 'track', 'aria-label': '進度' }, (meet ? MEET_STEPS : STEPS).slice(skip).map((label, i) => {
      let cls = 'st';
      if (i < at) cls += ' done';
      else if (i === at) cls += pr.bad ? ' bad' : ' now';
      const mark = i < at ? '✓' : (i === at && pr.bad ? '!' : String(i + 1));
      return h('div', { class: cls }, h('div', { class: 'dot' }, mark), label);
    }));
  }

  // 取貨付款：到時候要付多少、怎麼算的
  function codLine(o) {
    const k = o.together || 1;
    const when = o.meet ? '見面時' : '取貨時';
    if (!(o.codItem > 0)) return h('div', { class: 'note' }, '💰 ' + when + '付款，金額由團主確認中');
    const ship = o.meet ? 0 : hmShip();
    return h('div', { class: 'note' }, '💰 ' + when + (k > 1 ? '一次付 ' : '付 '), h('b', null, money(o.codItem + ship)),
      h('div', { class: 'fine' }, (k > 1 ? '和你的另外 ' + (k - 1) + ' 筆' + (o.meet ? '一起：' : '裝同一包：') : '') + GB.pile.codParts(o, o.codItem, k, ship)),
      o.meet ? null : h('div', { class: 'cod-warn' }, '沒有取貨付款會列入黑名單，以後不能再買'));
  }

  const TABS = [['all', '全部'], ['pay', '對帳中'], ['ok', '下單成功'], ['shipped', '已出貨']];
  let tab = 'all';
  const opened = new Set();
  let last = null;

  const codeOf = (o) => String(o.orderId).split('-')[0];
  const thumb = (o) => GB.thumb(codeOf(o), o.productName);

  // 款式＋數量；沒有款式（例：虎爺只填組數）就寫「數量 2」，不要只剩「×2」
  function itemText(o) {
    if (!o.variant) return o.qty !== '' && o.qty !== undefined ? '數量 ' + o.qty : '';
    return o.variant + (o.qty !== '' && o.qty !== undefined ? ' ×' + o.qty : '');
  }

  /** 寫「是哪幾筆」的那一行。每一頁都放在標題下面、字一樣大。label＝前面的說明 */
  const itemLine = (label, os) => h('p', { class: 'it-n' }, GB.icon('pack'), h('span', null, label ? h('small', null, label) : null, Array.from(new Set(os.map((o) => o.productName))).map((n) => h('b', null, n))));

  // 第 3 步：填取貨門市（全家店號＋店名）。照全家門市地圖填，兩個都要填，比較好確認
  const MAP_URL = 'https://mfme.map.com.tw/default.aspx';
  // 很多人以為在地圖上點了店就填好了：打開過地圖再回來，就請他把查到的打進去
  let mapOpened = false;
  const storeDraft = { code: '', name: '' };
  const backFromMap = () => {
    if (!mapOpened || document.hidden) return;
    document.querySelectorAll('.store-form.wait-type').forEach((f) => {
      if (f.classList.contains('back') || f.storeFilled()) return;
      f.classList.add('back');
      f.querySelector('.st-type').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };
  document.addEventListener('visibilitychange', backFromMap);
  window.addEventListener('pageshow', backFromMap);
  const storeEditing = new Set();
  const toHalf = (v) => String(v || '').replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
  const storeLabel = (code, name) => '全家' + String(name || '').replace(/^全家(便利商店)?/, '') + '（' + code + '）';

  // 還沒填門市、還能填的訂單（最上面的填門市區塊一次填這些）
  const noStore = (orders) => (orders || []).filter((x) => !x.storeCode && !x.storeLocked && x.payStatus !== '已取消' && x.payStatus !== '已退款');
  const needStore = (orders) => noStore(orders).filter((x) => !x.codeNeed); // 要通關碼的，輸入後才能填
  /** 訂單裡缺的東西。客人沒弄好就看不到訂單（見 locked），所以只有團主預覽按「跳過」時會看到 */
  const needRow = (text, btn, quiet, go) => h('div', { class: 'store-now' }, h('b', { class: 'grow' }, text), h('button', { class: 'btn sm' + (quiet ? '' : ' go'), type: 'button', onclick: go || toGate }, btn + ' ›'));
  function storeBox(o, pr) {
    if (!o.storeCode && !storeEditing.has(o.orderId)) return pr.gate ? null : needRow('📍 還沒填取貨門市', '去填', !!pr.btn || needPhone([o]).length > 0);
    if (o.storeBad && !storeEditing.has(o.orderId)) {
      const same = sameWrong(o);
      return h('div', { class: 'store-form' },
        h('div', { class: 'fine' }, '你填的是：', h('b', null, o.storeCode + ' ' + o.storeName)),
        storeOptions(o.storeBad, o.storeCode, o.storeName, (s) => confirmStore(o, s, same)),
        h('button', { class: 'btn full', type: 'button', onclick: () => { storeEditing.add(o.orderId); render(); } }, '都不是，重新填'));
    }
    if (o.storeCode && !storeEditing.has(o.orderId)) {
      return h('div', { class: 'store-now' },
        h('div', { class: 'grow' },
          h('div', { class: 'fine' }, '📍 取貨門市'),
          h('b', null, storeLabel(o.storeCode, o.storeName))),
        pr.store ? h('button', { class: 'btn sm', type: 'button', onclick: () => { storeEditing.add(o.orderId); render(); } }, '修改') : null);
    }
    return storeForm(o, pr, false);
  }

  // 電話格式不對（少一碼、填市話）：自己改。填錯成一樣的其他訂單，後端會一起改
  function phoneBox(o) {
    const input = h('input', { type: 'tel', inputmode: 'numeric', autocomplete: 'tel', maxlength: 13, placeholder: '09 開頭，共 10 碼', 'aria-label': '正確的手機號碼' });
    const btn = h('button', { class: 'btn go big full', type: 'submit' }, '改成這支手機');
    const submit = async (e) => {
      e.preventDefault();
      const p = GB.normPhone(input.value);
      const why = GB.phoneBad(p);
      if (why) { GB.toast(p ? '這支號碼' + why + '，手機要 09 開頭、10 碼' : '請填手機號碼', true); input.focus(); return; }
      if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者改電話', true); return; }
      if (!(await GB.ask(h('div', null, h('p', null, '取貨簡訊會傳到這支手機，對嗎？'), h('p', { class: 'ph-big mono' }, p.slice(0, 4) + ' ' + p.slice(4, 7) + ' ' + p.slice(7))), '對，改成這支', false, false, '再改一下'))) return;
      btn.disabled = true;
      try {
        const res = await GB.api('setPhone', { orderId: o.orderId, phone: p });
        putOrders(res.orders);
        // 他剛剛已經打過一次手機：其他訂單直接拿來核對，一樣就不用再打一次
        const rest = needPhone(last.orders)[0];
        if (rest) try { const r = await GB.api('checkPhone', { orderId: rest.orderId, phone: p }); if (r.same) putOrders(r.orders); } catch (e) { /* 沒核對到就照常請他再打一次 */ }
        pc.again = false;
        render();
        window.scrollTo(0, 0);
        GB.toast('手機改好了，謝謝！');
      } catch (err) {
        GB.toast(err.message, true);
        btn.disabled = false;
        if (err.code === 'STATE' || err.code === 'LIMIT') clear(viaLeader).appendChild(h('button', { class: 'btn full', type: 'button', onclick: () => askChange(o, p) }, '請團主改 ›')); // 自己改不了：不要卡在這裡
      }
    };
    const viaLeader = h('div');
    return h('form', { class: 'store-form', onsubmit: submit },
      h('div', { class: 'st-t' }, '📱 更正電話'),
      h('div', { class: 'fine' }, '你下單時填的是：', h('b', null, o.phone || '（沒填）'), '，' + o.phoneBad),
      h('label', null, h('span', null, '正確的手機'), input),
      btn, viaLeader);
  }

  // ---------- 核對手機 ----------
  // 手機少一碼系統看得出來，打錯一個數字看不出來。所以不給他看下單時填的，請他再打一次，系統比對。
  // 用電話＋末五碼查的人，查得到就代表手機一樣，直接記下來，不用再打
  const pc = { val: '', res: null, busy: false, again: false };
  const alive = (o) => !o.storeLocked && o.payStatus !== '已取消' && o.payStatus !== '已退款';
  const viaPhone = () => !!byPhone || !!(last && last.preview && pvMode === 'phone');
  const noCheck = (o) => !viaPhone() && o.phoneOk === false && !o.phoneBad && alive(o);
  // 自己改不了、已經留言請團主改：先讓他看訂單（還是不會寄出）。團主回覆後，再請他核對一次
  const ASK_PHONE = '手機要改成';
  const askedLeader = (o) => last.orders.some((x) => {
    if (x.phone !== o.phone) return false;
    for (let i = (x.msgs || []).length - 1; i >= 0 && x.msgs[i].me; i--) if (String(x.msgs[i].x).includes(ASK_PHONE)) return true;
    return false;
  });
  const askChange = (o, phone) => { drafts.set(o.orderId, '我收取貨簡訊的' + ASK_PHONE + ' ' + phone + '，麻煩幫我改，謝謝！'); openChat(o.orderId, true); };
  const needPhone = (orders) => (orders || []).filter((o) => noCheck(o) && (pc.again || !askedLeader(o)));
  const showPhone = (p) => p.slice(0, 4) + ' ' + p.slice(4, 7) + ' ' + p.slice(7);
  const putOrders = (list) => list.forEach((no) => { const i = last.orders.findIndex((x) => x.orderId === no.orderId); if (i >= 0) last.orders[i] = no; });
  async function notePhone() {
    if (!byPhone || GB.PREVIEW_AS || !last.orders.some((o) => o.phoneOk === false && !o.storeLocked)) return;
    try { putOrders((await GB.api('checkPhone', { phone: byPhone.phone, last5: byPhone.last5 }, true)).orders); } catch (e) { /* 沒記到也沒關係，下次查詢再記 */ }
  }

  function phoneDone(o, text) {
    pc.val = ''; pc.res = null; pc.again = false;
    render();
    window.scrollTo(0, 0);
    GB.toast(text + '，取貨簡訊會傳到 ' + o.phone);
  }

  function phoneCard(list) {
    const groups = new Map(); // 同一支手機一次核對
    list.forEach((o) => { if (!groups.has(o.phone)) groups.set(o.phone, []); groups.get(o.phone).push(o); });
    const mine = groups.values().next().value;
    const o = mine[0];

    const slots = Array.from({ length: 10 }, (_, i) => h('span', { class: 'pc-s' + (i === 4 || i === 7 ? ' gap' : '') }));
    const input = h('input', { class: 'pc-in', type: 'tel', inputmode: 'numeric', autocomplete: 'off', maxlength: 16, 'aria-label': '再打一次收簡訊的手機，10 個數字', 'aria-describedby': 'pc-say', value: pc.val });
    const row = h('div', { class: 'pc-row' }, h('div', { class: 'pc-slots', 'aria-hidden': 'true' }, slots), input);
    const say = h('div', { class: 'pc-say', id: 'pc-say', role: 'status' });
    const btn = h('button', { class: 'btn go big full', type: 'submit' });

    const draw = () => {
      const v = pc.val;
      const diff = pc.res ? pc.res.diff : [];
      const far = diff.length > 3 || (pc.res && !diff.length); // 差很多＝換了一支，不用一個一個標
      slots.forEach((el, i) => {
        el.textContent = v[i] || (i < 2 ? '09'[i] : '');
        el.classList.toggle('ghost', !v[i]);
        el.classList.toggle('cur', i === v.length);
        el.classList.toggle('diff', !!pc.res && !far && diff.includes(i));
      });
      clear(say);
      btn.classList.toggle('hidden', !!pc.res);
      const left = 10 - v.length;
      const bad = (v.length > 0 && v[0] !== '0') || (v.length > 1 && v[1] !== '9');
      btn.textContent = pc.busy ? '比對中…' : left > 0 && v.length ? '還差 ' + left + ' 碼' : '核對手機';
      btn.disabled = pc.busy || left > 0 || bad;
      if (bad) say.appendChild(h('p', { class: 'pc-err' }, '手機要 09 開頭'));
      if (!pc.res) return;
      say.append(h('p', { class: 'pc-no' }, far ? '和下單時填的是不同支手機' : '有 ' + diff.length + ' 個數字，和下單時填的不一樣'),
        h('p', { class: 'fine' }, far ? '看一下，你剛打的這支對嗎？' : '看一下框起來的數字，你剛剛打對了嗎？'));
      if (pc.res.why) {
        say.append(h('p', { class: 'pc-why' }, '打錯的話重打就好。如果你剛剛打對了：', pc.res.why.replace(/，?請?在「訂單問題聯絡」留言給團主$/, '').replace(/，要改手機請留言給團主$/, ''), '，要請團主幫你改。'));
      }
      say.append(h('div', { class: 'pc-two' },
        h('button', { class: 'btn big', type: 'button', onclick: () => { pc.val = input.value = ''; pc.res = null; draw(); input.focus(); } }, '打錯了，重打'),
        pc.res.why
          ? h('button', { class: 'btn big go', type: 'button', onclick: () => askChange(o, pc.val) }, '請團主改')
          : h('button', { class: 'btn big go', type: 'button', onclick: change }, '對，改成這支')));
    };
    const shake = () => { row.classList.remove('shake'); void row.offsetWidth; row.classList.add('shake'); };
    const lock = (on) => { pc.busy = on; input.disabled = on; say.querySelectorAll('button').forEach((b) => { b.disabled = on; }); };
    const change = async () => {
      if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者改電話', true); return; }
      lock(true);
      try {
        const res = await GB.api('setPhone', { orderId: o.orderId, phone: pc.val, confirmed: true });
        pc.busy = false;
        putOrders(res.orders);
        phoneDone(res.orders.find((x) => x.orderId === o.orderId) || o, '手機改好了');
      } catch (e) { lock(false); GB.toast(e.message, true); }
    };
    input.addEventListener('input', () => {
      pc.val = GB.normPhone(input.value).slice(0, 10);
      pc.res = null;
      if (input.value !== pc.val) input.value = pc.val;
      draw();
    });
    // 只從最後面接著打，和格子上的游標一致
    const toEnd = () => { const n = input.value.length; if (input.selectionStart !== n || input.selectionEnd !== n) try { input.setSelectionRange(n, n); } catch (e) { /* ignore */ } };
    ['focus', 'click', 'keyup'].forEach((k) => input.addEventListener(k, toEnd));
    const submit = async (e) => {
      e.preventDefault();
      if (pc.busy || pc.res || GB.phoneBad(pc.val)) return;
      if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者核對', true); return; }
      lock(true); draw();
      try {
        const res = await GB.api('checkPhone', { orderId: o.orderId, phone: pc.val });
        lock(false);
        if (res.same) {
          input.disabled = true;
          btn.disabled = true;
          row.classList.add('ok');
          slots.forEach((el, i) => { el.style.animationDelay = i * 45 + 'ms'; });
          putOrders(res.orders);
          setTimeout(() => phoneDone(o, '手機核對好了'), 800);
          return;
        }
        pc.res = res;
        draw();
        shake();
      } catch (err) {
        lock(false); draw(); GB.toast(err.message, true);
        if (err.code === 'LIMIT') say.appendChild(h('button', { class: 'btn full', type: 'button', onclick: () => askChange(o, pc.val) }, '請團主確認我的手機 ›'));
      }
    };
    draw();
    return h('section', { class: 'card pc', 'aria-label': '核對手機' },
      h('div', { class: 'pc-head' },
        h('div', { class: 'pc-art', 'aria-hidden': 'true' }, h('div', { class: 'pc-ph' }), h('div', { class: 'pc-sms' + GB.once('pc-sms') }, '包裹到店了')),
        h('div', { class: 'grow' },
          h('h2', null, '再打一次手機號碼'),
          h('p', null, '包裹到店會傳簡訊，錯一碼就收不到，寄出後不能改。'))),
      itemLine(groups.size > 1 ? '你的訂單填了 ' + groups.size + ' 支手機，先核對這支' : '核對的訂單', mine),
      h('form', { onsubmit: submit }, row, say, btn),
      GB.MOCK && !GB.PREVIEW_AS ? h('div', { class: 'row pc-try' }, tryPhones(o).map(([t, v]) => h('button', { class: 'btn sm', type: 'button', onclick: () => { pc.val = v; pc.res = null; input.value = v; draw(); } }, t))) : null);
  }
  // ---------- 社群通關碼 ----------
  // 有些團的人要先加入 LINE 社群：社群的歡迎訊息和公告上有通關碼，輸入對了才能填門市（後端也會擋）。通關碼不會傳到這裡
  const jc = { val: '', skip: false, done: false, busy: false, asked: false }; // skip＝先處理其他訂單；done＝這次輸入對了（上面的進度留著這一格）
  const needCode = (orders) => (orders || []).filter((o) => o.codeNeed && alive(o));
  /**
   * 按「點此進入社群」先跳這個提示：社群暱稱要用 Threads ID。加入密碼也在這裡，先複製再打開。按「確認」才會打開 LINE（每次按都會跳）。
   * 動畫素材 54 封鎖膠帶（攔下來）→ 44 衝擊放大（砸出 Threads ID）→ 88 手繪圈重點 → 64 打字機（示範怎麼填）→ 130 行動按鈕提示
   */
  function askNick(url, pw) {
    const from = document.activeElement;
    const t0 = Date.now();
    const early = () => Date.now() - t0 < 600; // 連按兩下的第二下不算，不然還沒看到就跳走了
    const off = () => { window.removeEventListener('popstate', off); bg.remove(); if (from && from.isConnected) from.focus(); };
    const close = () => { off(); history.back(); }; // 先收掉再倒退：按得再快也只會倒退一次
    const tape = (c, t) => h('div', { class: 'nk-tape ' + c, 'aria-hidden': 'true' }, h('span', null, (t + '　⚠　').repeat(12)));
    const ring = h('span', { class: 'nk-ring', 'aria-hidden': 'true' });
    ring.innerHTML = '<svg viewBox="0 0 300 100" preserveAspectRatio="none"><path pathLength="1" d="M42 24C96 4 214 2 266 22c34 14 32 46-8 60C200 100 84 100 34 80 2 66 4 36 48 20c30-10 70-14 112-13"/></svg>';
    const back = h('button', { class: 'btn ghost full', type: 'button', onclick: close }, '先不要');
    const copied = h('button', { class: 'btn', type: 'button', onclick: async () => { // 238 複製成功回饋：直接寫在按鈕上，不跳訊息蓋住下面的「確認」
      try { await navigator.clipboard.writeText(pw); copied.textContent = '✓ 複製好了'; copied.className = 'btn ok jelly'; } catch (e) { await GB.tell(pw); copied.focus(); }
    } }, '複製密碼');
    // 用真的連結，不用程式開視窗：手機才會直接打開 LINE，也不會被瀏覽器擋
    const go = h('a', { class: 'btn go big full cue play', href: url, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => { if (early()) e.preventDefault(); else setTimeout(off, 0); } }, '確認，打開 LINE 社群'); // 這裡不倒退，不然會打斷打開 LINE
    const bg = h('div', { class: 'sheet-bg nk',
      onclick: (e) => { if (e.target === bg && !early()) close(); },
      onkeydown: (e) => {
        if (e.key === 'Escape') close();
        if (e.key !== 'Tab') return;
        e.preventDefault(); // 只在提示框的按鈕之間換，不要跑到後面的畫面
        const all = pw ? [copied, go, back] : [go, back];
        const at = all.indexOf(document.activeElement);
        all[(at < 0 ? (e.shiftKey ? all.length - 1 : 0) : at + (e.shiftKey ? all.length - 1 : 1)) % all.length].focus();
      } },
      tape('a', '先看這裡'), tape('b', '加入社群前注意'),
      h('div', { class: 'nk-card', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': '請用 Threads ID 當社群暱稱', 'aria-describedby': 'nk-how', tabindex: '-1' },
        h('p', { class: 'nk-say' }, h('span', null, '請用'),
          h('b', { class: 'nk-id' }, h('span', { class: 'nk-word', 'data-t': 'Threads ID' }, 'Threads ID'), ring),
          h('span', null, '當社群暱稱')),
        h('div', { class: 'nk-demo', 'aria-hidden': 'true' }, h('small', null, '社群暱稱'), h('span', { class: 'nk-type' }, 'abc_123')),
        h('div', { class: 'nk-how', id: 'nk-how' },
          [['Threads ID 就是', '你脆個人頁上的英文帳號'], ['沒有脆的人，', '用姓氏＋手機末 3 碼，', '例：沈123']].map((p) => h('p', null, p.map((t) => h('span', null, t))))), // 一段一段換行，不要拆開詞
        h('div', { class: 'nk-btns' },
          pw ? h('div', { class: 'jc-pw', 'aria-live': 'polite' }, h('span', { class: 'grow' }, '加入密碼 ', h('b', null, pw)), copied) : null,
          go, back)));
    document.body.appendChild(bg);
    bg.querySelector('.nk-card').focus();
    if (!(history.state && history.state.nick)) history.pushState({ nick: 1, see: see === 'do' ? see : undefined }, ''); // 手機的「上一頁」＝收掉提示，不會離開網站。see＝去 LINE 拿通關碼回來，手機把網頁重新載入時，還停在輸入通關碼。按過「確認」會留著這一筆，下次就用它
    window.addEventListener('popstate', off);
  }
  function codeCard(list) {
    // 頁面開著時才變成要輸入的（例：他改了手機）：手上沒有邀請網址，重新拿一次，不要說成「準備中」
    if (last.community) jc.asked = false;
    else if (!last.preview && !jc.asked) {
      jc.asked = true;
      setTimeout(() => load(true), 0);
      return h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '讀取中');
    }
    const c = last.community || {};
    const input = h('input', { class: 'jc-in', id: 'jc-in', type: 'text', maxlength: 60, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: '打通關碼', 'aria-describedby': 'jc-say', value: jc.val });
    const say = h('p', { class: 'jc-say', id: 'jc-say', role: 'alert' });
    const btn = h('button', { class: 'btn go big full', type: 'submit' }, '送出通關碼');
    input.addEventListener('input', () => { jc.val = input.value; say.textContent = ''; });
    const submit = async (e) => {
      e.preventDefault();
      if (jc.busy) return;
      if (!input.value.trim()) { say.textContent = '請打通關碼'; input.focus(); return; }
      if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者輸入', true); return; }
      jc.busy = btn.disabled = input.disabled = true;
      btn.textContent = '比對中…';
      try {
        const res = await storeApi('joinCode', { code: input.value });
        putOrders(res.orders);
        jc.val = ''; jc.done = true; jc.busy = false;
        render();
        window.scrollTo(0, 0);
        GB.toast(needStore(last.orders).length ? '通關碼正確，接著填取貨門市' : '通關碼正確，謝謝！');
      } catch (err) {
        jc.busy = btn.disabled = input.disabled = false;
        btn.textContent = '送出通關碼';
        say.textContent = err.message;
        input.focus();
      }
    };
    return h('div', { class: 'jc' },
      h('div', { class: 'jc-step' },
        h('h3', null, h('span', { class: 'jc-n' }, '1'), '加入 LINE 社群'),
        c.url ? h('button', { class: 'btn full jc-line', type: 'button', onclick: () => askNick(c.url, c.pw) }, '點此進入💧一滴成島💧社群') : h('p', { class: 'fine' }, '社群連結還在準備中，請晚一點再回來'),
        h('p', { class: 'fine' }, '已經在社群裡的人，直接做第 2 步', c.url && c.pw ? [h('br'), '加入密碼，按上面的按鈕就看得到'] : null)),
      h('form', { class: 'jc-step', onsubmit: submit },
        h('h3', null, h('span', { class: 'jc-n' }, '2'), h('label', { for: 'jc-in' }, '輸入通關碼')),
        h('p', { class: 'jc-where' }, '通關碼在社群歡迎訊息，或最上面的公告'),
        c.ready ? [input, say, btn] : h('p', { class: 'jc-wait' }, '⏳ 通關碼還在準備中。加入社群後，請晚一點再回來輸入')),
      GB.MOCK && !GB.PREVIEW_AS && c.ready ? h('div', { class: 'row pc-try' }, [['試試：打對', '示範通關碼'], ['試試：打錯', '不是這個']].map(([t, v]) => h('button', { class: 'btn sm', type: 'button', onclick: () => { jc.val = input.value = v; } }, t))) : null);
  }

  // ---------- 確認取貨時間 ----------
  // 團主選好寄出日，就問他那幾天能不能去取。同一天寄的一起問；團主改日期會再問一次
  const tc = { again: '', no: false, store: '', after: '' }; // again＝他自己按「改」的那個日期；no＝正在填「這次不方便」；store＝哪個日期按了「可以取貨，但要改門市」
  const endTime = () => { tc.again = ''; tc.no = false; tc.store = ''; };
  const shipKey = (o) => (o.ship ? o.ship.date + '|' + o.ship.arrive : '');
  const askTime = (o) => !!o.ship && o.ship.open && !o.ship.ans;
  const needTime = (orders) => { // 一次問一個日期，早寄的先問
    const list = (orders || []).filter((o) => !(o.codeNeed && jc.skip)).filter((o) => askTime(o) || (tc.again && o.ship && o.ship.open && shipKey(o) === tc.again)).sort((a, b) => shipKey(a).localeCompare(shipKey(b)));
    const k = list.some((o) => shipKey(o) === tc.again) ? tc.again : list[0] && shipKey(list[0]); // 他要改的那個日期已經不在了：照樣問還沒回答的，不能當成都好了
    return list.filter((o) => shipKey(o) === k);
  };
  const againTime = (o, no) => { endTime(); tc.again = shipKey(o); tc.no = no === true; tc.after = ''; toGate(o.orderId); };

  async function answerTime(o, ok, btn) {
    if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者確認', true); return; }
    btn.disabled = true;
    try {
      const res = await storeApi('shipAnswer', { ship: o.ship.date, arrive: o.ship.arrive, ok, after: ok ? '' : tc.after });
      putOrders(res.orders);
      endTime(); tc.after = '';
      storeDraft.code = storeDraft.name = ''; // 本來要改門市、後來沒改：下一個日期不要先填著那間
      render();
      window.scrollTo(0, 0);
      GB.toast(ok ? '收到！' + GB.ship.text(o.ship.date) + '寄出，到店會傳簡訊' : o.packing ? '知道了，會請團主先不要寄' : '知道了，這次先不寄，下次寄出前再問你');
    } catch (e) {
      btn.disabled = false;
      GB.toast(e.message, true);
      if (e.code === 'STATE') { endTime(); load(true); } // 團主剛改日期：換成最新的，從頭再問
    }
  }

  const canMove = (list) => list.every((o) => !o.storeLocked); // 交給好賣+後就不能改門市
  /** 改門市要一起換的：這次問的，加上裝同一包、已經回答過的（只換一筆的話，門市不一樣就不能裝同一包） */
  const moveList = (list) => list.concat(last.orders.filter((x) => !list.includes(x) && x.ship && x.ship.open && !x.storeLocked && !x.codeNeed && list.some((o) => packOf(o).includes(x))));
  function timeCard(list) {
    const o = list[0];
    const p = o.ship;
    const days = Array.from({ length: 7 }, (_, i) => GB.ship.add(p.arrive, i));
    // 這次問的剛好是同一包取貨付款，才寫要付多少；混了別的包裹就不寫（每一筆的詳情裡都看得到）
    const onePack = list.every((x) => isCod(x) && (x.together || 1) === list.length && x.codItem === o.codItem && x.productName === o.productName);
    const box = h('div', { class: 'tc' });
    const main = () => [
      h('div', { class: 'tc-big' }, h('div', null, h('span', null, '大約到店'), h('b', null, GB.ship.text(p.arrive))), h('i', { 'aria-hidden': 'true' }, '→'), h('div', null, h('span', null, '最晚取貨'), h('b', null, GB.ship.text(p.pickBy)))),
      h('div', { class: 'tc-week' + GB.once('tc-week'), 'aria-hidden': 'true' }, days.map((d, i) => h('span', { style: '--i:' + i }, h('small', null, GB.ship.week(d)), Number(d.slice(8))))),
      h('p', { class: 'tc-say' }, '這 7 天找一天去取就可以，沒取會退回。'),
      onePack && o.codItem > 0 ? h('p', { class: 'tc-say b' }, '💰 取貨時要付 ' + money(o.codItem + hmShip())) : null,
      h('button', { class: 'btn go big full', type: 'button', onclick: (e) => answerTime(o, true, e.currentTarget) }, '✓ 可以取貨'),
      canMove(list) ? h('button', { class: 'btn big full tc-mv', type: 'button', onclick: () => { tc.store = shipKey(o); render(); window.scrollTo(0, 0); } }, h('span', null, '可以取貨，但要改門市'), h('small', null, '例如請親友代領')) : null,
      h('button', { class: 'btn big full', type: 'button', onclick: () => { tc.no = true; render(); } }, '這次不方便'),
      h('p', { class: 'fine' }, GB.ship.text(p.date) + '寄出，' + (GB.ship.holidays(p.date, p.arrive).length ? '遇到假日可能差一兩天，' : '') + '實際到店以簡訊為準。' + (p.askBy ? (p.askBy > GB.ship.today() ? '請在 ' + GB.ship.text(p.askBy) + '前回覆。' : '請今天回覆。') : '')),
    ];
    const no = () => {
      const min = GB.ship.add(GB.ship.today(), 1);
      const input = h('input', { type: 'date', min, max: GB.ship.add(min, 180), value: tc.after, 'aria-label': '幾號以後可以取貨', oninput: () => { tc.after = input.value; } });
      return [
        h('p', { class: 'tc-say b' }, '沒關係，這次先不寄，等下一次。'),
        h('label', { class: 'tc-after' }, '幾號以後可以取貨？（不確定可以不填）', input),
        h('button', { class: 'btn go big full', type: 'button', onclick: (e) => { if (tc.after && tc.after < min) { GB.toast('請選明天以後的日子', true); return; } answerTime(o, false, e.currentTarget); } }, '等下一次寄'),
        h('button', { class: 'btn big full', type: 'button', onclick: () => { tc.no = false; render(); } }, '‹ 回上一步'),
        canMove(list) ? h('p', { class: 'fine' }, '只是人在外地，或想請親友代領？按「回上一步」，選「可以取貨，但要改門市」。') : null,
      ];
    };
    box.append(...(tc.no ? no() : main()).filter(Boolean));
    return box;
  }

  // 訂單裡：寄出、到店的日子，和他回答過什麼
  function timeRow(o, brief) { // brief＝上面的進度已經有日期了：只留他的回答和「修改」
    const p = o.ship;
    if (!p || o.shipStatus === '已出貨' || (brief && !p.open && p.ans !== 'no')) return null;
    const yes = p.ans === 'yes';
    return h('div', { class: 'store-now' },
      h('div', { class: 'grow' }, h('div', { class: 'fine' }, brief ? '📅 這幾天能不能去取貨' : '📅 ' + GB.ship.text(p.date) + '寄出'),
        p.ans === 'no' ? h('b', null, '這次不方便' + (p.after ? '，' + GB.ship.text(p.after) + '以後可以' : '')) : h('b', null, brief ? (yes ? '你說可以' : '還沒回答') : GB.ship.text(p.arrive) + '到店，' + GB.ship.md(p.pickBy) + ' 前取貨')),
      p.open ? h('button', { class: 'btn sm', type: 'button', onclick: () => againTime(o, p.late && yes) }, p.late && yes ? '這天不方便' : p.ans ? '修改' : '去回答 ›') : null);
  }

  // 和這筆填錯成一樣的其他訂單：改一次，一起改
  const sameWrong = (o) => (o.storeBad ? last.orders.filter((x) => x.orderId !== o.orderId && x.storeBad && !x.storeLocked && !x.codeNeed && x.storeCode === o.storeCode && x.storeName === o.storeName) : []);

  const bare = (n) => toHalf(n).replace(/\s+/g, '').replace(/臺/g, '台').replace(/^(全家便利商店|全家)/, '').replace(/(門市|店)$/, '');
  const nameIs = (a, b) => bare(a) === bare(b);

  // 店號、店名對不起來：把兩邊各是哪一間（店名＋地址）列出來，讓他點正確的那間
  function storeOptions(bad, code, name, onPick) {
    const nm = String(name || '').replace(/^全家(便利商店)?/, '');
    const opt = (why, s) => h('button', { class: 'st-opt', type: 'button', onclick: () => onPick(s) },
      h('span', { class: 'fine' }, why), h('b', null, '全家' + s.name + '（' + s.code + '）'), h('span', { class: 'ad' }, '📍 ' + s.addr), h('span', { class: 'go-t' }, '是這間 ›'));
    const a = bad.official;
    const b = bad.byName && !(a && bad.byName.code === a.code) ? bad.byName : null;
    return h('div', { class: 'st-opts' },
      a ? opt('店號 ' + code + ' 是這間', a) : h('p', { class: 'fine' }, '全家沒有店號 ' + code),
      b ? opt(nameIs(b.name, nm) ? '店名「' + nm + '」是這間' : '你填「' + nm + '」，是不是這間？', b) : h('p', { class: 'fine' }, '沒有一間叫「' + nm + '」'));
  }
  function chooseStore(bad, code, name) {
    return new Promise((resolve) => {
      const done = (v) => { bg.remove(); resolve(v); };
      const any = bad.official || bad.byName;
      const bg = h('div', { class: 'sheet-bg ask', onclick: (e) => { if (e.target === bg) done(null); } },
        h('div', { class: 'sheet', role: 'alertdialog', 'aria-label': '店號和店名對不起來' },
          h('h2', null, '⚠ 店號和店名對不起來'),
          any ? h('p', { class: 'fine' }, '看地址，點你要取貨的那間') : null,
          storeOptions(bad, code, name, done),
          h('button', { class: 'btn full', type: 'button', onclick: () => done(null) }, any ? '都不是，回去改' : '回去改')));
      document.body.appendChild(bg);
      bg.querySelector('button').focus();
    });
  }

  const storeApi = (action, body) => (byPhone ? GB.api(action, Object.assign({ phone: byPhone.phone, last5: byPhone.last5 }, body), true) : GB.api(action, body));

  // 最後確認：43 印章（蓋上「寄到這間」）＋74 螢光筆（劃出不能改的那句）。s.addr 有值＝已經和全家門市資料對過
  async function confirmStore(o, s, others, move) {
    if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者填門市', true); return false; }
    const ok = await GB.ask(h('div', { class: 'st-confirm' },
      h('p', { class: 'st-ask' }, s.addr ? '看一下地址，是這間嗎？' : '現在沒辦法自動檢查，請跟門市地圖對一下'),
      h('div', { class: 'st-card' },
        h('span', { class: 'stamp play', 'aria-hidden': 'true' }, '寄到這間'),
        h('div', { class: 'nm' }, '全家' + s.name.replace(/^全家(便利商店)?/, '')),
        h('div', { class: 'cd' }, s.code),
        s.addr ? h('div', { class: 'ad' }, '📍 ' + s.addr) : null),
      others.length ? h('div', { class: 'st-also' }, '另外 ' + others.length + ' 筆也寄這間') : null,
      h('div', { class: 'st-lock2' }, GB.icon('lock', 'play'), h('span', { class: 'hl play' }, '交給好賣+後就不能改'))), '對，寄到這間', false, false, '再改一下');
    if (!ok) return false;
    try {
      const more = move ? { ship: o.ship.date, arrive: o.ship.arrive, ids: move.map((x) => x.orderId) } : { applyAll: others.length > 0 };
      const res = await storeApi('setStore', Object.assign({ orderId: o.orderId, storeCode: s.code, storeName: s.name }, more));
      res.orders.forEach((no) => { const i = last.orders.findIndex((x) => x.orderId === no.orderId); if (i >= 0) last.orders[i] = no; });
      storeEditing.delete(o.orderId);
      storeDraft.code = storeDraft.name = '';
      if (move) endTime();
      render();
      window.scrollTo(0, 0);
      GB.toast(move ? '收到！改寄到全家' + s.name.replace(/^全家(便利商店)?/, '') + '，' + GB.ship.text(o.ship.date) + '寄出' : res.orders.length > 1 ? res.orders.length + ' 筆都寄到這間了' : '門市填好了，謝謝！');
      return true;
    } catch (err) {
      GB.toast(err.message, true);
      if (move && err.code === 'STATE') { endTime(); load(true); } // 團主剛改日期：換成最新的，從頭再問
      return false;
    }
  }

  // move＝在「這幾天能去取貨嗎？」選了「可以取貨，但要改門市」的那幾筆：換好門市就算回答可以
  // 填門市表單。top＝最上面那一塊：一次填完所有還沒填的（每筆還是分開寄）；否則是卡片裡「修改」單筆
  function storeForm(o, pr, top, move) {
    const code = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, autocomplete: 'off', placeholder: '打店號', 'aria-label': '全家店號（6 碼），請自己打', value: o.storeCode || '' });
    const name = h('input', { type: 'text', maxlength: 20, autocomplete: 'off', placeholder: '打店名', 'aria-label': '全家店名，請自己打', value: o.storeName || '' });
    if (top) { // 去看訊息、重新整理畫面時，打到一半的字還在
      code.value = storeDraft.code; name.value = storeDraft.name;
      const keep = () => { storeDraft.code = code.value; storeDraft.name = name.value; };
      code.addEventListener('input', keep); name.addEventListener('input', keep);
    }
    const others = move ? move.slice(1) : needStore(last.orders).filter((x) => x.orderId !== o.orderId).concat(top ? [] : sameWrong(o));
    const all = !top && others.length ? h('input', { type: 'checkbox', checked: true }) : null;
    const btn = h('button', { class: 'btn go big full', type: 'submit' }, top && others.length ? (others.length + 1) + ' 筆都寄到這間' : move ? '改寄到這間' : '確認門市');
    const hint = move ? null : top ? (needStore(last.orders).map((x) => x.storeHint).find((x) => x && (x.code || x.name)) || null) : o.storeHint;
    const useHint = () => { if (hint.code) code.value = hint.code; if (hint.name) name.value = hint.name; if (top) { storeDraft.code = code.value; storeDraft.name = name.value; } (hint.code ? name : code).focus(); };
    const submit = async (e) => {
      e.preventDefault();
      const c = toHalf(code.value).replace(/\D/g, '');
      const n = toHalf(name.value).trim();
      if (!c && !n) { GB.toast('地圖不會自動填，請自己打店號和店名', true); code.focus(); return; }
      if (!/^\d{6}$/.test(c)) { GB.toast('店號是 6 個數字，請照門市地圖上的「店鋪代號」填', true); code.focus(); return; }
      if (n.length < 2) { GB.toast('請填店名，例如「六張黎店」', true); name.focus(); return; }
      if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者填門市', true); return; }
      // 先用全家門市資料檢查店號和店名；查不了（地圖連不上）就照舊請他自己對
      const label = btn.textContent;
      btn.disabled = true;
      btn.textContent = '檢查店號和店名…';
      let s = { code: c, name: n, addr: '' };
      try {
        const chk = (await storeApi('checkStore', { storeCode: c, storeName: n })).check;
        if (chk.state === 'ok') s = chk.official;
        else if (chk.state === 'bad') s = await chooseStore(chk, c, n);
      } catch (err) {
        if (err.code === 'LIMIT' || err.code === 'AUTH' || err.code === 'NOT_FOUND') { s = null; GB.toast(err.message, true); }
      }
      btn.textContent = label;
      btn.disabled = false;
      if (!s) { code.focus(); return; }
      code.value = s.code;
      name.value = s.name;
      btn.disabled = true;
      await confirmStore(o, s, top || (all && all.checked) ? others : [], move);
      btn.disabled = false;
    };
    const form = h('form', { class: 'store-form wait-type' + (top ? ' top' : ''), onsubmit: submit },
      !top && pr.at < 2 ? h('div', { class: 'st-t' }, '📍 填取貨門市（全家）') : null,
      h('div', { class: 'st-step' }, 
        h('div', null, h('b', null, '先用地圖查店號'), h('div', { class: 'fine' }, '點你要取貨的店，記下「店鋪代號」和店名'))),
      h('a', { class: 'btn full', href: MAP_URL, target: '_blank', rel: 'noopener noreferrer', onclick: () => { mapOpened = true; } }, '🗺️ 打開全家地圖查店號'),
      h('p', { class: 'st-noauto' }, '✋ ', h('span', { class: 'hl' + GB.once('hl-map') }, '在地圖上點了店，不會自動填好')),
      h('div', { class: 'st-step st-type' }, 
        h('div', null, h('b', null, '再回到這裡，自己打進去'), h('div', { class: 'fine st-back', role: 'status' }, '👇 查到了嗎？把店號和店名打在這兩格'))),
      hint && (hint.code || hint.name) && !o.storeCode ? h('div', { class: 'st-hint' },
        h('span', { class: 'grow' }, '下單時你寫的是：', h('b', null, [hint.name, hint.code].filter(Boolean).join(' '))),
        h('button', { class: 'btn', type: 'button', onclick: useHint }, '用這間')) : null,
      h('div', { class: 'st-two' },
        h('label', null, h('span', null, '店號（6 碼）'), code),
        h('label', null, h('span', null, '店名'), name)),
      all ? h('label', { class: 'st-all' }, all, h('span', null, '我另外 ' + others.length + ' 筆還沒填好門市的訂單也寄到這間（每筆還是分開寄）')) : null,
      move ? h('p', { class: 'st-tell' }, '📱 到店簡訊會傳到你的手機，', h('br'), '請別人代領，記得轉告他') : null,
      top ? null : h('p', { class: 'st-lock' }, GB.icon('lock'), ' ', h('span', { class: 'hl' + GB.once('hl-' + o.orderId) }, '交給好賣+後就不能改門市'), '，請填確定會去取貨的店'),
      btn,
      move ? h('button', { class: 'btn big full', type: 'button', onclick: () => { tc.store = ''; storeDraft.code = storeDraft.name = ''; render(); window.scrollTo(0, 0); } }, '‹ 回上一步')
        : o.storeCode ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { storeEditing.delete(o.orderId); render(); } }, '先不改') : null);
    form.storeFilled = () => (!!move || !o.storeCode) && !!(code.value.trim() && name.value.trim());
    return form;
  }

  // 「訂單問題聯絡」：打開團主的聯絡方式，並把訂單編號複製好，貼上就能問
  function contactLink(c) {
    if (GB.adminMail()) return GB.mailTo('訂單問題');
    const url = c.match(/https?:\/\/\S+/);
    if (url) return url[0];
    const at = c.match(/@([A-Za-z0-9._]+)/);
    if (!at) return '';
    if (/threads/i.test(c)) return 'https://www.threads.com/@' + at[1];
    if (/line/i.test(c)) return 'https://line.me/R/ti/p/@' + at[1];
    if (/(^|\W)(ig|instagram)(\W|$)/i.test(c)) return 'https://www.instagram.com/' + at[1];
    return '';
  }
  // 「訂單問題聯絡」：在系統內留言給團主，團主回覆會顯示在這筆訂單；聯絡不上才用 Threads
  const drafts = new Map();
  const draftImg = new Map(); // 選好、還沒送出的圖片
  const ASK_PIC = '這是我的匯款截圖，麻煩幫我查，謝謝！'; // 請他補截圖時，先幫他寫好的字
  const loadImage = (id) => (byPhone ? GB.api('getImage', { phone: byPhone.phone, last5: byPhone.last5, id }, true) : GB.api('getImage', { id }));
  const lastMsg = (o) => (o.msgs && o.msgs.length ? o.msgs[o.msgs.length - 1] : null);
  // 新訊息＝團主說的、這支手機還沒打開看過的（看到第幾則記在瀏覽器裡）
  const SEEN_KEY = 'gb_seen_msgs';
  const seenAll = () => { try { return JSON.parse(GB.ls.get(SEEN_KEY)) || {}; } catch (e) { return {}; } };
  const newMsgs = (o, since) => { const out = []; for (let i = (o.msgs || []).length - 1; i >= 0 && !o.msgs[i].me && String(o.msgs[i].t) > since; i--) out.unshift(o.msgs[i]); return out; };
  const unread = (o) => newMsgs(o, seenAll()[o.orderId] || '').length;
  const markSeen = (o) => { const n = newMsgs(o, seenAll()[o.orderId] || ''); if (n.length && !GB.PREVIEW_AS) { const all = seenAll(); all[o.orderId] = String(n[n.length - 1].t); GB.ls.set(SEEN_KEY, JSON.stringify(all)); } };
  // 最上面的紅色長條：一進來就看到，點了直接打開那筆的對話；看完自動消失（還有別筆就換下一筆）
  function newBar(orders) {
    const list = orders.filter(unread);
    if (!list.length) return null;
    const o = list[0];
    const n = list.reduce((t, x) => t + unread(x), 0);
    return h('button', { class: 'new-bar' + GB.once('new-bar'), type: 'button', onclick: () => openChat(o.orderId) },
      h('span', { class: 'nb-n', 'aria-hidden': 'true' }, n),
      h('span', { class: 'grow' }, h('b', null, '團主傳了 ' + n + ' 則新訊息'), h('span', { class: 'nb-p' }, o.productName), h('span', { class: 'nb-x' }, oneLine(lastMsg(o)))),
      h('span', { class: 'nb-go' }, '看 ›'));
  }
  const shortTime = (t) => String(t || '').slice(5, 16); // MM-DD HH:mm

  // 訂單卡裡只放最後一句，按了才打開完整對話（訊息再多，訂單頁都不會變長）
  const oneLine = (m) => (m.x ? m.x.replace(/\s+/g, ' ').trim() : '（圖片）');
  function askBox(o) {
    const lm = lastMsg(o);
    const c = String((last && last.settings && last.settings.contact) || '').trim();
    const link = c ? contactLink(c) : '';
    return h('div', { class: 'ask' },
      lm ? h('button', { class: 'msg-prev' + (unread(o) ? ' new' : ''), type: 'button', onclick: () => openChat(o.orderId) },
        h('span', { class: 'mp-h' }, unread(o) ? h('span', { class: 'mp-new' }, '團主有新訊息 ' + unread(o)) : h('b', null, '💬 訂單問題聯絡'), h('span', { class: 'mp-n' }, '看全部 ' + o.msgs.length + ' 則 ›')),
        h('span', { class: 'mp-x' }, (lm.me ? '你：' : '團主：') + oneLine(lm)),
        h('span', { class: 'fine' }, lm.pending ? '送出中…' : shortTime(lm.t) + (lm.me ? '・等團主回覆' : '')))
        : h('button', { class: 'btn full', type: 'button', onclick: () => openChat(o.orderId, true) }, '💬 訂單問題聯絡・可附圖片'),
      c ? h('div', { class: 'fine alt' }, '急事或一直沒回覆：',
        link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, c) : c) : null);
  }

  // 對話畫面：上面固定是哪一筆訂單，中間捲動，下面打字。手機上是整頁，電腦上是中間一塊
  let cv = null; // 正在看的對話 { id, el, body, head, fit }
  // wantPic＝請他附圖的：附圖按鈕亮一下
  function openChat(id, typing, wantPic) {
    if (cv) return;
    const main = document.querySelector('main');
    const head = h('header', { class: 'cv-head' });
    const bodyEl = h('div', { class: 'cv-body', tabindex: '0', role: 'log', 'aria-label': '對話內容' });
    const form = chatForm(id);
    const el = h('div', { class: 'cv-bg', onclick: (e) => { if (e.target === el) closeChat(); } },
      h('div', { class: 'cv', role: 'dialog', 'aria-modal': 'true', 'aria-label': '和團主的對話', tabindex: '-1' }, head, bodyEl, form));
    // 手機鍵盤打開時，把畫面縮到鍵盤上方，訂單名稱才不會被推出去
    const vv = window.visualViewport;
    const fit = () => { if (vv) { el.style.height = vv.height + 'px'; el.style.top = vv.offsetTop + 'px'; } };
    if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); }
    const key = (e) => { if (e.key === 'Escape' && !document.querySelector('.img-view, .sheet-bg')) closeChat(); };
    document.addEventListener('keydown', key);
    cv = { id, body: bodyEl, head, since: seenAll()[id] || '', off: () => {
      if (vv) { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); }
      document.removeEventListener('keydown', key);
      el.remove(); main.inert = false; document.body.classList.remove('cv-on');
    } };
    document.body.appendChild(el);
    document.body.classList.add('cv-on');
    main.inert = true;
    fit();
    form.fitText(); // 先把打字框撐好，再捲到最後一則
    drawChat(true);
    history.pushState({ chat: id }, ''); // 手機的「上一頁」＝關掉對話，不會離開網站
    const ta = el.querySelector('textarea');
    if (typing) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } else el.querySelector('.cv').focus();
    const pick = el.querySelector('.img-btn');
    if (wantPic && pick) { pick.classList.add('want'); pick.lastChild.textContent = '選匯款截圖'; }
  }
  function closeChat() { if (cv) history.back(); }
  window.addEventListener('popstate', (e) => {
    if (!cv) { // 填手機、門市的時候按「上一頁」：回到第一頁
      if (document.body.classList.contains('at-login')) { noSee(); return; } // 停在登入頁：不能把前一個人的訂單叫回來
      const to = seeOf(e.state);
      if (last && to !== see) { see = to; render(); if (see !== 'home' || !toOrder(from)) window.scrollTo(0, 0); }
      return;
    }
    const pic = document.querySelector('.img-view');
    if (pic) { pic.querySelector('.btn').click(); history.pushState({ chat: cv.id }, ''); return; } // 先關大圖
    const id = cv.id;
    if (drafts.get(id) === ASK_PIC && !draftImg.has(id)) drafts.delete(id); // 只有幫他寫好的字、他沒動過：不算打到一半
    cv.off();
    cv = null;
    render();
    const card = view.querySelector('.co[data-id="' + id + '"]'); // 回到剛剛那筆
    if (card) (card.open && card.querySelector('.msg-prev') || card.querySelector('summary')).focus({ preventScroll: true });
  });

  function drawChat(toEnd) {
    if (!cv) return;
    const o = last.orders.find((x) => x.orderId === cv.id);
    if (!o) { closeChat(); return; }
    const pr = progress(o);
    const b = cv.body;
    const atEnd = toEnd || b.scrollHeight - b.scrollTop - b.clientHeight < 60;
    clear(cv.head).append(
      h('button', { class: 'btn icon', type: 'button', 'aria-label': '關掉對話，回到訂單', onclick: closeChat }, '‹'),
      thumb(o),
      h('div', { class: 'grow' }, h('div', { class: 'pn' }, o.productName), h('div', { class: 'sub' }, [itemText(o), o.orderId].filter(Boolean).join(' ・ '))),
      h('span', { class: 'pill ' + pr.pill[1] }, pr.pill[0]));
    const msgs = o.msgs || [];
    const lm = lastMsg(o);
    clear(b);
    if (!msgs.length) b.appendChild(h('p', { class: 'cv-empty' }, '想換款式、資料填錯，都寫在這裡。', h('br'), '轉帳證明可以附圖片。'));
    let day = '';
    const chat = h('div', { class: 'chat' });
    const fresh = newMsgs(o, cv.since)[0];
    let line = null;
    msgs.forEach((m) => {
      if (m === fresh) { line = h('div', { class: 'cv-new' }, '新訊息'); chat.appendChild(line); }
      const d = m.pending ? day : String(m.t || '').slice(5, 10);
      if (d && d !== day) { day = d; chat.appendChild(h('div', { class: 'cv-day' }, d.replace(/^0?(\d+)-0?(\d+)$/, '$1 月 $2 日'))); }
      chat.appendChild(h('div', { class: 'bubble ' + (m.me ? 'mine' : 'theirs') + (m.pending ? ' sending' : '') },
        h('div', { class: 'who-t' }, (m.me ? '你' : '團主') + '・' + (m.pending ? '送出中…' : String(m.t || '').slice(11, 16))),
        m.pending && m.local ? h('div', { class: 'chat-img' }, h('img', { src: m.local, alt: '附上的圖片' })) : null,
        m.img ? GB.chatImage(m.img, loadImage) : null,
        m.x ? h('div', { class: 'tx' }, m.x) : null));
    });
    b.appendChild(chat);
    if (lm && lm.me && !lm.pending) b.appendChild(h('div', { class: 'fine wait-t' }, '⏳ 等團主回覆，回覆會顯示在這裡'));
    if (atEnd) b.scrollTop = b.scrollHeight;
    if (line && toEnd && line.offsetTop - b.offsetTop < b.scrollTop) b.scrollTop = line.offsetTop - b.offsetTop - 12; // 新訊息很長：從第一則新的開始看
    markSeen(o);
  }

  function chatForm(id) {
    const ta = h('textarea', { rows: 1, maxlength: 300, placeholder: '輸入想問的內容', 'aria-label': '想問團主的問題' });
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 5, 132) + 'px'; };
    ta.value = drafts.get(id) || '';
    ta.addEventListener('input', () => { drafts.set(id, ta.value); grow(); });
    const picSlot = h('div', { class: 'cv-pic' });
    let pic;
    const newPic = () => { pic = GB.imagePicker(draftImg.get(id), (v) => { if (v) draftImg.set(id, v); else draftImg.delete(id); picSlot.classList.toggle('has', !!v); }); picSlot.classList.toggle('has', !!pic.value); clear(picSlot).appendChild(pic); };
    newPic();
    const submit = async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      const image = pic.value;
      if (pic.busy) { GB.toast('圖片還在處理，請等一下再送出', true); return; }
      if (!text && !image) { GB.toast('請寫下想問的內容，或附一張圖片', true); ta.focus(); return; }
      if (text === ASK_PIC && !image) { GB.toast('還沒選截圖，請先按左邊的圖片按鈕', true); return; }
      if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者留言', true); return; }
      // 先把留言放上畫面（送出中），不用盯著按鈕等；失敗再拿回來讓他重送
      const target = last.orders.find((x) => x.orderId === id);
      const pending = { me: true, x: text, t: '', pending: true, local: image };
      target.msgs = (target.msgs || []).concat([pending]);
      ta.value = ''; drafts.delete(id); draftImg.delete(id); newPic(); grow();
      drawChat(true);
      try {
        const res = byPhone
          ? await GB.api('ask', { phone: byPhone.phone, last5: byPhone.last5, orderId: id, text, image }, true)
          : await GB.api('ask', { orderId: id, text, image });
        target.msgs = res.msgs.concat((target.msgs || []).filter((m) => m.pending && m !== pending)); // 連續送兩則時，另一則還在送
        const sent = res.msgs[res.msgs.length - 1];
        if (image && sent && sent.img) GB.imgCache.set(sent.img, image); // 自己剛傳的不用再下載一次
        if (cv) drawChat(true); else { render(); GB.toast('已送出，團主回覆會顯示在這筆訂單'); }
      } catch (err) {
        target.msgs = (target.msgs || []).filter((m) => m !== pending);
        drafts.set(id, [text, drafts.get(id)].filter(Boolean).join('\n').slice(0, 300)); // 等的時候又打了字，也一起留著
        if (image && !draftImg.has(id)) draftImg.set(id, image);
        if (ta.isConnected) { ta.value = drafts.get(id); newPic(); grow(); }
        if (cv) drawChat(true); else render();
        GB.toast('沒有送出：' + err.message, true);
      }
    };
    const f = h('form', { class: 'cv-foot', onsubmit: submit }, picSlot, ta, h('button', { class: 'btn go', type: 'submit' }, '送出'));
    f.fitText = grow;
    return f;
  }

  // 那幾筆是取貨付款，沒有末五碼：只能用下單時的 Gmail 登入
  const gmailHint = (n) => h('div', { class: 'card phone-hint' },
    h('div', { class: 'ph-t' }, '📱 這支手機還有 ' + n + ' 筆用其他 Email 下的訂單'),
    h('p', { class: 'fine' }, '要看那 ' + n + ' 筆，請按上面的「登出」，改用下單時填的 Gmail 登入。找不到就' + GB.askAdmin()));

  /** 這支手機還有別的 Email 下的訂單：要提醒，不然那幾筆沒人填 */
  function otherOrders(res) {
    if (byPhone || res.preview) return [];
    const gmail = Number(res.otherPhoneGmail) || 0;
    return [res.otherPhoneOrders - gmail > 0 ? phoneHint(res.otherPhoneOrders - gmail) : null, gmail > 0 ? gmailHint(gmail) : null].filter(Boolean);
  }

  // 同一支手機還有用其他 Email 下的訂單：只告訴他有幾筆，輸入末五碼才看得到（避免有人拿別人的手機號碼填表單偷看）
  function phoneHint(n) {
    const box = h('div', { class: 'card phone-hint' });
    const intro = () => {
      clear(box);
      box.append(
        h('div', { class: 'ph-t' }, '📱 這支手機還有 ' + n + ' 筆用其他 Email 下的訂單'),
        h('button', { class: 'btn full', type: 'button', onclick: askForm }, '輸入手機＋末五碼，看全部訂單 ›'));
    };
    const askForm = () => {
      clear(box);
      const phone = h('input', { type: 'tel', inputmode: 'numeric', autocomplete: 'tel', placeholder: '下單時的手機', maxlength: 13, 'aria-label': '下單時的手機' });
      const last5 = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: '任一筆的匯款末五碼', maxlength: 5, 'aria-label': '匯款末五碼' });
      const btn = h('button', { class: 'btn go big full', type: 'submit' }, '看全部訂單');
      const go = async (e) => {
        e.preventDefault();
        const p = phone.value.replace(/\D/g, '');
        const l = last5.value.replace(/\D/g, '');
        if (!/^09\d{8}$/.test(p)) { GB.toast('手機要 09 開頭、10 碼', true); phone.focus(); return; }
        if (!/^\d{5}$/.test(l)) { GB.toast('末五碼要 5 個數字', true); last5.focus(); return; }
        btn.disabled = true;
        try {
          const res = await GB.api('lookup', { phone: p, last5: l }, true);
          byPhone = { phone: p, last5: l };
          tab = 'all';
          render(res);
          window.scrollTo(0, 0);
        } catch (err) {
          btn.disabled = false;
          GB.toast(err.message, true);
        }
      };
      box.append(
        h('div', { class: 'ph-t' }, '📱 輸入下單時的手機和末五碼'),
        h('form', { class: 'phone-form', onsubmit: go }, phone, last5, btn,
          h('button', { class: 'btn ghost sm', type: 'button', onclick: intro }, '先不要')));
      phone.focus();
    };
    intro();
    return box;
  }

  // ---------- 進來先做：手機 →（有些團）社群通關碼 → 門市 →（團主選好寄出日的話）取貨時間 ----------
  // 一頁只放一件事；都好了才看得到訂單。回傳現在要做的那一件（null＝都好了）
  function gateOf(orders) {
    const bad = viaPhone() ? [] : orders.filter((o) => o.phoneBad && alive(o) && (pc.again || !askedLeader(o)));
    if (bad.length) return { at: 'tel', orders: bad, title: '改一下手機號碼', sub: '包裹到店會傳簡訊，錯一碼就收不到', body: () => phoneBox(bad[0]) };
    const tel = needPhone(orders);
    if (tel.length) return { at: 'tel', orders: tel, body: () => phoneCard(tel) };
    const code = jc.skip ? [] : needCode(orders);
    if (code.length) return { at: 'code', orders: code, title: '先加入 LINE 社群', sub: '到貨、出貨的通知都在社群裡。輸入社群的通關碼，就能填取貨門市', body: () => codeCard(code) };
    const wrong = orders.filter((o) => o.storeBad && alive(o) && !o.codeNeed && o.shipStatus !== '缺貨');
    if (wrong.length) return { at: 'store', orders: [wrong[0]], title: '門市要再確認一次', sub: '店號和店名不是同一間', body: () => storeBox(wrong[0], progress(wrong[0])) };
    const need = needStore(orders);
    if (need.length) return { at: 'store', orders: need, title: '填取貨門市', body: () => storeForm(need[0], progress(need[0]), true) };
    const time = needTime(orders);
    const at = Array.from(new Set(time.map((o) => storeLabel(o.storeCode, o.storeName).replace(/（.*$/, '')))).join('、');
    if (time.length && tc.store === shipKey(time[0]) && canMove(time)) {
      const os = moveList(time);
      return { at: 'time', orders: os, title: '改成哪一間全家？', sub: '現在寄到 ' + at, many: os.some((o) => !packOf(os[0]).includes(o)), body: () => storeForm(os[0], progress(os[0]), true, os) };
    }
    if (time.length) return { at: 'time', orders: time, title: tc.no ? '這次不方便取貨' : '這幾天能去取貨嗎？', sub: '包裹會寄到 ' + at, body: () => timeCard(time) };
    return null;
  }

  /** 還差的那一件（null＝都好了）。沒弄好就不列出訂單，這條規則不能放寬；只有團主預覽可以按「跳過」 */
  const locked = (orders) => (pvSkip && last.preview ? null : gateOf(orders));

  function gateView(g) {
    const steps = [['tel', '手機'], (jc.done || needCode(last.orders).length) && !jc.skip ? ['code', '通關碼'] : null, ['store', '門市'], needTime(last.orders).length ? ['time', '取貨時間'] : null, ['see', B && see === 'do' ? '完成' : '看訂單']].filter(Boolean);
    const at = steps.findIndex((s) => s[0] === g.at);
    const step = ([, label], i) => h('div', { class: 'st' + (i < at ? ' done' : i === at ? ' now' : ''), 'aria-current': i === at ? 'step' : null },
      h('div', { class: 'dot' }, i < at ? '✓' : String(i + 1)), label);
    const body = g.body();
    const isCard = body.classList.contains('card'); // 核對手機自己就是一張卡
    return h('div', { class: 'gate' },
      h('div', { class: 'track', role: 'group', 'aria-label': B && see === 'do' ? '照順序做完' : '都完成就能看訂單' }, steps.map(step)),
      isCard ? body : h('section', { class: 'card' },
        h('h2', null, g.title),
        itemLine('要寄的訂單', g.orders),
        g.sub ? h('p', { class: 'gate-sub' }, g.sub) : null,
        body,
        (g.at === 'store' || g.many) && g.orders.length > 1 ? h('p', { class: 'fine' }, '想寄到不同門市？先填一間，進去後可以分開改') : null),
      h('div', { class: 'gate-foot' },
        last.preview ? h('button', { class: 'btn', type: 'button', onclick: () => { pvSkip = true; goHome(); } }, '跳過，看他的訂單 ›')
          : g.at === 'code' && last.orders.some((o) => !o.codeNeed) ? h('button', { class: 'btn', type: 'button', onclick: () => { jc.skip = true; render(); window.scrollTo(0, 0); } }, '先看其他訂單')
          : pc.again || tc.again ? h('button', { class: 'btn', type: 'button', onclick: () => { pc.again = false; endTime(); goHome(); } }, '先看訂單') : null,
        last.preview ? null : h('button', { class: 'btn ghost', type: 'button', onclick: () => openChat(g.orders[0].orderId, true) }, '填不了？問團主')));
  }

  // ---------- 登入後第一頁：現在要做什麼，再來是我的訂單（點開一筆，看那筆的進度和明細）----------
  // see＝正在看哪一頁：home 第一頁、do 照順序把手機門市弄好。沒弄好之前，第一頁不列出訂單（見 lockRow）
  const B = GB.board; // 沒有載入 progress.js 時（剛上線、網頁還是舊的），和以前一樣先填好再看訂單
  const seeOf = (s) => (B && s && s.see === 'do' ? 'do' : 'home');
  let see = seeOf(history.state); // 重新整理後，停在原來那一頁（瀏覽紀錄裡有記）
  const noSee = () => { if (history.state && history.state.see) history.replaceState(null, ''); };
  const goSee = (v) => { see = v; history.pushState({ see: v }, ''); render(); window.scrollTo(0, 0); };
  const backHome = () => { if (history.state.nick) history.go(-2); else history.back(); }; // 打開過社群的提示：瀏覽紀錄多一筆，要多退一筆才是第一頁
  const goHome = () => { if (history.state && history.state.see) { backHome(); return; } see = 'home'; render(); window.scrollTo(0, 0); };
  let from = ''; // 從哪一筆訂單進去的：沒做完按「上一頁」，回到那一筆
  const toOrder = (id) => { const el = id && view.querySelector('.co[data-id="' + id + '"]'); if (el) el.scrollIntoView({ block: 'start' }); return !!el; };
  /** 去做手機、門市、取貨時間。x＝訂單編號，或按下去的那個動作（看是在哪一筆裡面按的） */
  const toGate = (x) => {
    const co = x && x.target && x.target.closest('.co');
    from = co ? co.dataset.id : typeof x === 'string' ? x : '';
    pvSkip = false;
    if (B && see !== 'do') { goSee('do'); return; }
    render();
    window.scrollTo(0, 0);
  };
  const toCode = (x) => { jc.skip = false; toGate(x); }; // 他按過「先看其他訂單」：回去輸入
  const openOrder = (o) => { tab = 'all'; opened.add(o.orderId); render(); toOrder(o.orderId); };
  const names = (os) => { const n = Array.from(new Set(os.map((o) => o.productName))); return n[0] + (n.length > 1 ? ' 等 ' + n.length + ' 團' : ''); };
  const groupOf = (o) => ((last && last.board) || []).find((g) => g.code === codeOf(o));

  // 「我取好了」只記在這支手機：系統不知道他去取了沒，不能一直叫他去
  const GOT = 'gb_got';
  const gotAll = () => { try { return JSON.parse(GB.ls.get(GOT)) || {}; } catch (e) { return {}; } };
  const setGot = (os, on) => { const all = gotAll(); os.forEach((o) => { if (on) all[o.orderId] = 1; else delete all[o.orderId]; }); GB.ls.set(GOT, JSON.stringify(all)); render(); };
  /** 和這筆裝同一包的（寄件編號一樣）：取一次就全部取好了 */
  const packOf = (o) => (o.together > 1 ? last.orders.filter((x) => x === o || (x.together === o.together && codeOf(x) === codeOf(o) && x.shipStatus === o.shipStatus && x.shipNo === o.shipNo && x.storeCode === o.storeCode && shipKey(x) === shipKey(o))) : [o]);
  const pickedUp = (os) => {
    if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者按', true); return; }
    setGot(os, true);
    window.scrollTo(0, 0);
    GB.toast('知道了，不再提醒你去取', false, { label: '按錯了', fn: () => setGot(os, false) });
  };

  /** 同一間店、同一天要取的這幾筆，一共要付多少。裝同一包的只算一次，分開寄的加起來 */
  function payAll(os) {
    const one = pickupPay(os[0]).replace(/^[。・]/, '');
    if (os.length === 1) return one;
    if (!os.every(packPay)) return ''; // 有一筆還不知道多少錢：不要寫錯的數字
    const packs = os.reduce((t, o) => t + 1 / (o.together || 1), 0);
    const n = Math.round(packs);
    if (Math.abs(packs - n) > 0.01) return '';
    return n === 1 ? one : '共 ' + n + ' 包，取貨時一共要付 ' + money(Math.round(os.reduce((t, o) => t + packPay(o) / (o.together || 1), 0)));
  }

  /** 手機、門市還沒弄好、看不到訂單時：已經到店的，直接給他看取貨要用的 */
  const pickInfo = (os) => GB.tell(h('div', { class: 'do-pick' }, h('h3', null, storeLabel(os[0].storeCode, os[0].storeName)),
    h('p', null, '最晚 ' + GB.ship.text(os[0].ship.pickBy) + '要取，以全家簡訊為準'), payAll(os) ? h('p', null, '💰 ' + payAll(os)) : null,
    os.map((o) => [itemLine('', [o]), h('p', null, [itemText(o), o.shipNo ? '寄件編號 ' + o.shipNo : ''].filter(Boolean).join('・'))])));

  /**
   * 未匯款、金額有誤：他回覆過這件事了嗎。團主改了這筆（updatedAt）之後他說的才算；以前問別的事、還沒人回，不算。
   * 回覆過的記在手機裡：他之後填門市、核對手機，updatedAt 也會變新，不能又催他一次
   */
  const SAID = 'gb_pay_said';
  function saidPay(o, mine) {
    let all = {};
    try { all = JSON.parse(GB.ls.get(SAID)) || {}; } catch (e) { /* 看不懂就當作沒記過 */ }
    const key = (m) => o.payStatus + '|' + m.t;
    const hit = mine.filter((m) => m.pending || String(m.t) >= String(o.updatedAt || '')).pop();
    if (!hit) return mine.some((m) => key(m) === all[o.orderId]);
    if (!hit.pending && all[o.orderId] !== key(hit)) { all[o.orderId] = key(hit); GB.ls.set(SAID, JSON.stringify(all)); }
    return true;
  }

  /**
   * 匯款的問題。空的＝沒有；todo＝要他處理；reply＝團主回了、他還沒看；wait＝等團主；seen＝團主回過、他也看過了，還在查
   */
  function payState(o) {
    if (isCod(o) || !(o.payAsk || o.payStatus === '未匯款' || o.payStatus === '金額有誤')) return '';
    const ms = o.msgs || [];
    let i = ms.length;
    while (i > 0 && ms[i - 1].me) i--;
    const mine = ms.slice(i); // 團主最後一次說話之後，他留的
    if (!o.payAsk) return saidPay(o, mine) ? 'wait' : 'todo';
    // 還沒傳過截圖。對帳完畢（payAsk＝那個時間）之前團主就回過的圖片不算：那時已經處理過，還是查不到
    const old = (k) => ms.some((x, j) => j > k && !x.me && String(x.t) <= String(o.payAsk));
    if (!ms.some((m, k) => m.me && (m.img || m.local) && !old(k))) return 'todo';
    return mine.length ? 'wait' : unread(o) ? 'reply' : 'seen';
  }

  /** 匯款的問題要按的按鈕：[字, 按了做什麼] */
  function payBtn(o) {
    if (!o.payAsk) return [o.payStatus === '未匯款' ? '告訴團主' : '回覆團主', () => openChat(o.orderId, true)];
    if (payState(o) !== 'todo') return ['看團主的回覆', () => openChat(o.orderId)];
    return ['傳截圖給團主', () => { if (!drafts.get(o.orderId)) drafts.set(o.orderId, ASK_PIC); openChat(o.orderId, false, true); }];
  }

  /** 現在要做的事，照順序。[{ icon, t 大字, n 哪幾筆, s 小字, btn 按鈕上的字, go, got 可以按「我取好了」, gate 沒弄好就看不到訂單的（寫弄好什麼） }] */
  function todos(orders) {
    const T = GB.ship.today();
    const out = [];
    const got = gotAll();
    const picks = new Map(); // 同一間店、同一天到的，一起去取
    orders.forEach((o) => {
      if (o.shipStatus !== '已出貨' || o.meet || !o.ship || got[o.orderId] || T < o.ship.arrive || T > o.ship.pickBy) return;
      const k = o.storeCode + '|' + o.ship.pickBy;
      picks.set(k, (picks.get(k) || []).concat(o));
    });
    Array.from(picks.values()).sort((a, b) => a[0].ship.pickBy.localeCompare(b[0].ship.pickBy)).forEach((os) => {
      const o = os[0];
      out.push({ icon: 'shop', t: '收到簡訊，就去全家取貨', s: [storeLabel(o.storeCode, o.storeName).replace(/（.*$/, '') + '，最晚 ' + GB.ship.text(o.ship.pickBy) + '，以簡訊為準', payAll(os)], n: names(os), btn: '看取貨資料', go: () => (locked(orders) ? pickInfo(os) : openOrder(o)), got: os });
    });
    const bad = viaPhone() ? [] : orders.filter((o) => o.phoneBad && alive(o) && !askedLeader(o));
    const tel = needPhone(orders);
    if (bad.length) out.push({ icon: 'phone', t: '改手機號碼', s: ['手機' + bad[0].phoneBad + '，會收不到取貨簡訊'], gate: '手機', go: toGate });
    if (tel.length) out.push({ icon: 'phone', t: '核對手機號碼', s: ['再打一次就好，沒核對不能寄出'], gate: '手機', go: toGate });
    const code = needCode(orders);
    if (code.length) out.push({ icon: 'chat', t: '輸入社群通關碼', n: names(code), s: ['先加入 LINE 社群，就看得到通關碼'], gate: jc.skip ? '' : '通關碼', go: toCode });
    const later = (o) => o.codeNeed && jc.skip; // 他先看其他訂單：要通關碼的那幾筆，輸入後再做
    const wrong = orders.filter((o) => o.storeBad && alive(o) && o.shipStatus !== '缺貨' && !later(o));
    if (wrong.length) out.push({ icon: 'shop', t: '改取貨門市', n: names(wrong), s: ['店號和店名不是同一間'], gate: '門市', go: toGate });
    const need = noStore(orders).filter((o) => !later(o));
    if (need.length) out.push({ icon: 'shop', t: '填取貨門市', n: names(need), s: ['選一間你方便去的全家'], gate: '門市', go: toGate });
    const days = new Map();
    orders.filter((o) => askTime(o) && !later(o)).forEach((o) => days.set(shipKey(o), (days.get(shipKey(o)) || []).concat(o)));
    Array.from(days.keys()).sort().forEach((k) => {
      const os = days.get(k);
      const p = os[0].ship;
      out.push({ icon: 'clock', t: '回答能不能去取貨', n: names(os), s: [GB.ship.text(p.arrive) + '到店', p.askBy ? '請' + (p.askBy > T ? '在 ' + GB.ship.text(p.askBy) + '前' : '今天') + '回答' : ''], gate: '取貨時間', go: toGate });
    });
    orders.forEach((o) => {
      const st = payState(o);
      if (st !== 'todo' && st !== 'reply') return;
      const [btn, go] = payBtn(o);
      if (o.payAsk && st === 'todo') out.push({ icon: 'image', t: '補匯款截圖', n: o.productName, s: ['團主查不到你的匯款'], btn, go });
      else if (o.payAsk) out.push({ icon: 'chat', t: '看團主的回覆', n: o.productName, s: ['團主回你匯款的事了'], btn, go });
      else if (o.payStatus === '未匯款') out.push({ icon: 'chat', t: '還沒收到你的匯款', n: o.productName, s: ['匯好後，把末五碼告訴團主'], btn, go });
      else out.push({ icon: 'chat', t: '匯款金額不對', n: o.productName, s: [o.noteCustomer ? '團主：' + o.noteCustomer : '看一下差多少'], btn, go });
    });
    return out;
  }

  /** 自己這筆走到哪一步（只看自己那一批）。null＝還沒有可以畫的進度 */
  function legOf(o) {
    const s = o.ship;
    const g = groupOf(o);
    if (o.shipStatus === '已出貨') {
      const l = s ? B.tripLeg({ ship: s.date, arrive: s.arrive, sent: true })
        : { at: 3, old: true, say: ['已經寄出了', '到店時全家會傳簡訊，收到後 7 天內去取'] }; // 很早寄的沒有記日期
      return gotAll()[o.orderId] && (l.old || l.at >= 4) ? { at: 5, say: ['取好了', '謝謝你！'] } : l;
    }
    if (s && s.ans !== 'no') return Object.assign(B.tripLeg({ ship: s.date, arrive: s.arrive }), { plan: !o.packing }); // plan＝選好日期了，還沒開始包
    if (s) return { at: 2, say: ['這次先不寄', '下次要寄之前，會再問你'] };
    if (!g) return null;
    if (o.payStatus !== '下單成功' && (g.plan || g.trips.length)) return { at: 2, say: ['還沒排寄出', '錢對好了，才會排進寄出日'] };
    return B.leftLeg(g);
  }

  /** 這筆的進度。面交、缺貨、取消的不走寄送的路，用原本的步驟 */
  const legIn = (o, pr) => (B && !pr.closed && !o.meet && o.shipStatus !== '缺貨' ? legOf(o) : null);

  /** 現在要做的事。lock＝手機、門市還沒弄好：同一張清單的最後一格寫「我的訂單」，鎖著，不列出訂單 */
  function todoView(orders, lock) {
    const list = todos(orders);
    const play = GB.once('my-home');
    const at = (i, cls) => ({ class: cls + play, style: '--i:' + i });
    if (!list.length && !lock) return [h('section', { class: 'card do-ok' }, GB.doneMark(play), h('h2', null, '現在不用做任何事'), h('p', null, '有事要你做的時候，會寫在這裡'))];
    const f = list[0];
    const rows = list.slice(1).map((x, i) => h('button', { class: 'do-row', type: 'button', onclick: x.go },
      h('span', { class: 'do-n', 'aria-hidden': 'true' }, i + 2), h('span', { class: 'do-i' }, GB.icon(x.icon)),
      h('span', { class: 'grow' }, h('b', null, x.t), x.n ? h('span', { class: 'do-p' }, x.n) : null, x.s.filter(Boolean).map((t) => h('small', null, t))), h('span', { 'aria-hidden': 'true' }, '›')));
    if (lock) rows.push(lockRow(orders, list));
    return [f ? h('div', { class: 'do-top' }, h('h2', { class: 'do-t' }, '你現在要做 ', h('span', { class: 'hl' + play }, list.length + ' 件事')),
      list.length > 2 && !lock ? h('button', { class: 'btn sm', type: 'button', onclick: () => { const m = view.querySelector('.my-h'); if (m) m.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, '我的訂單 ↓') : null) : null,
      f ? h('section', Object.assign({ 'aria-label': '先做這件' }, at(0, 'card tb do-first')),
        h('div', { class: 'row' }, h('span', { class: 'do-i' }, GB.icon(f.icon)), h('div', { class: 'grow' }, h('h3', null, f.t), f.n ? h('p', { class: 'do-p' }, f.n) : null, f.s.filter(Boolean).map((x) => h('p', null, x)))),
        h('button', { class: 'btn go big full cue' + play, type: 'button', onclick: f.go }, (f.btn || '開始做') + ' ›'),
        f.got ? h('button', { class: 'btn full', type: 'button', onclick: () => pickedUp(f.got) }, '✓ 我取好了') : null) : null,
      rows.length ? h('div', at(1, 'card tb do-more'), rows) : null,
      lock && last.preview ? h('button', { class: 'btn ghost full', type: 'button', onclick: () => { pvSkip = true; render(); } }, '跳過，看他的訂單 ›') : null].filter(Boolean);
  }

  /** 清單的最後一格：訂單鎖著，寫幾筆、弄好什麼才看得到。不寫件數（一種事可能要做兩次，寫了會不準） */
  function lockRow(orders, list) {
    const n = orders.filter((o) => o.payStatus !== '已取消' && o.payStatus !== '已退款').length;
    const need = Array.from(new Set(list.map((x) => x.gate).filter(Boolean)));
    return h('button', { class: 'do-row my-lock', type: 'button', onclick: toGate },
      h('span', { class: 'do-n' }), h('span', { class: 'do-i' }, GB.icon('lock')),
      h('span', { class: 'grow' }, h('b', null, '我的訂單' + (n ? ' ' + n + ' 筆' : '')), h('small', null, '先弄好' + need.join('、') + '，就看得到')));
  }
  const allLink = () => (B && last.board && !last.preview ? h('a', { class: 'btn full my-all', href: 'board.html' }, '看所有團的進度 ›') : null);

  /** 我的訂單：急的在前面，結束的收在最下面 */
  function listView(orders) {
    const all = orders.map((o) => { const pr = progress(o); return { o, pr, l: legIn(o, pr) }; });
    const over = ({ o, pr, l }) => !!B && (!!pr.closed || o.meet === 'done' || (!!l && l.at === 5)); // 取消、面交完、取好了、取貨時間過了
    const rank = ({ pr, l }) => (l && l.at === 4 ? 0 : pr.todo ? 1 : l && l.at === 3 && !l.old ? 2 : l && l.old ? 5 : l && l.ship ? 3 : 4);
    const day = ({ l }) => String((l && l.ship) || '9');
    const live = all.filter((x) => !over(x));
    if (B) live.sort((a, b) => rank(a) - rank(b) || day(a).localeCompare(day(b)));
    const ended = all.filter(over);
    if (!last.seen) { // 第一次打開：只有一筆才直接展開；好幾筆先看清單，才知道自己買了什麼
      last.seen = true;
      if (all.length === 1) opened.add(all[0].o.orderId);
    }
    const out = [];
    const money0 = all.filter((x) => !x.pr.closed);
    out.push(h('div', { class: 'my-h' }, h('h2', null, '我的訂單', h('small', null, money0.length + ' 筆')),
      h('span', null, money0.some((x) => isCod(x.o)) ? '商品合計 ' : '合計 ', h('b', null, money(money0.reduce((t, x) => t + (Number(x.o.amount) || 0), 0))))));
    if (live.length > 5) { // 訂單很多才需要分類
      const n = (k) => (k === 'all' ? live.length : live.filter((x) => x.pr.tab === k).length);
      const tabs = TABS.filter(([k]) => k === 'all' || n(k));
      if (!tabs.some(([k]) => k === tab)) tab = 'all';
      out.push(h('div', { class: 'prod-tabs ctabs', role: 'tablist' }, tabs.map(([k, label]) => h('button', {
        class: tab === k ? 'on' : '', role: 'tab', 'aria-selected': tab === k ? 'true' : 'false',
        onclick: () => { tab = k; render(); },
      }, k === 'all' && ended.length ? '進行中' : label, h('span', { class: 'cnt' }, n(k))))));
    } else tab = 'all';
    if (all.length > 1) out.push(h('p', { class: 'my-tip' }, '點一筆，看進度和明細'));
    live.filter((x) => tab === 'all' || x.pr.tab === tab).forEach((x) => out.push(orderCard(x)));
    if (ended.length) {
      out.push(live.length ? h('details', { class: 'my-over', open: ended.some((x) => opened.has(x.o.orderId)) }, h('summary', null, '結束的訂單（' + ended.length + ' 筆）'), ended.map(orderCard)) : ended.map(orderCard));
    }
    // 買了好幾團：日期排在一起看
    const seen = new Set();
    const rows = live.filter((x) => x.l && !x.l.say).map((x) => ({ name: x.o.productName, code: codeOf(x.o), l: x.l }))
      .filter((x) => { const k = [x.code, x.l.at, x.l.ship, x.l.arrive].join(); return !seen.has(k) && !!seen.add(k); });
    const both = B && rows.length > 1 ? B.overview(rows, { today: GB.ship.today(), shade: rows.filter((x) => x.l.arrive && !x.l.late).map((x) => [x.l.arrive, x.l.pickBy]) }) : null;
    if (both) out.push(h('details', { class: 'card mo-fold' }, h('summary', null, '📅 我買的，日期排在一起看'), both));
    out.push(allLink());
    return out.flat().filter(Boolean);
  }

  // 日期都是算出來的，早到、晚到一兩天都有可能：每一步都要請他看簡訊
  const SMS = { 3: '到店時全家會傳簡訊，日期以簡訊為準', 4: '日期是預計的，最後一天以全家簡訊為準', 5: '日期是預計的。還沒取的話，看全家簡訊寫到哪一天' };
  const legSeen = new Set(); // 動畫：第一次打開那筆才播，之後不再播
  const legKey = (o, l) => o.orderId + l.at + (l.ship || '');
  /** 訂單裡的進度：現在怎樣 → 進度條 → 日曆。plain＝上面已經有一句他自己的狀況了，加個小標題分開 */
  function whereView(o, l, plain) {
    const g = groupOf(o) || {};
    const due = !isCod(o) && l.at >= 2 && l.at < 5 && (o.ship || o.packing || o.shipStatus === '已出貨') ? payAll([o]) : ''; // 取貨付款的，下面會寫怎麼算
    const got = gotAll()[o.orderId];
    return h('section', { class: 'my-leg', 'aria-label': '商品進度' }, plain ? h('h3', null, '商品到哪了') : null,
      B.legView(l, { today: GB.ship.today(), mine: true, play: !legSeen.has(legKey(o, l)), pay: due ? '💰 ' + due : '' }),
      o.shipStatus === '已出貨' && !l.old && !got ? h('p', { class: 'fine' }, SMS[l.at]) : null,
      g.note && l.at < 3 ? h('p', { class: 'bd-note' }, h('b', null, '團主公告：'), g.note) : null,
      o.shipStatus === '已出貨' && !got && (l.at === 4 || l.old) ? h('button', { class: 'btn full do-got', type: 'button', onclick: () => pickedUp(packOf(o)) }, '✓ 我取好了') : null);
  }

  const PILL = { 5: 'gray', 4: 'o', 3: 'b' };
  function orderCard({ o, pr, l }) {
    const [mc, title, sub] = pr.msg;
    const fine = l && mc === 'ok'; // 沒有要他做的事：直接寫東西到哪了
    const now = l ? B.brief(l) : null;
    const pill = fine ? [now[0], l.say ? 'green' : PILL[l.at] || 'green'] : pr.pill;
    const line = !now ? '' : fine ? now[1] : now.filter(Boolean).join('・');
    const show = l && !(o.ship && o.ship.ans === 'no'); // 說這次不方便的：上面那句就寫完了
    const d = h('details', { class: 'card co' + (pr.closed ? ' dim' : '') + (pr.todo ? ' todo' : ''), 'data-id': o.orderId, open: opened.has(o.orderId),
      ontoggle: () => {
        if (d.open) { opened.add(o.orderId); if (l) legSeen.add(legKey(o, l)); return; }
        opened.delete(o.orderId);
        if (d.getBoundingClientRect().top < 0) d.scrollIntoView({ block: 'start' }); // 從很下面收起來時，停在這筆，不會跳到別筆
      } },
      h('summary', null,
        thumb(o),
        h('div', { class: 'grow' },
          h('div', { class: 'pn' }, o.productName),
          h('div', { class: 'my-it' }, [itemText(o), money(o.amount)].filter(Boolean).join('・')),
          h('div', { class: 'my-st' }, h('span', { class: 'pill ' + pill[1] }, pill[0]), line ? h('span', null, line) : null),
          lastMsg(o) ? h('button', { class: 'msg-flag' + (unread(o) ? ' new' : ''), type: 'button', onclick: (e) => { e.preventDefault(); openChat(o.orderId); } },
            unread(o) ? '團主有新訊息 ' + unread(o) + ' ›' : lastMsg(o).me ? '💬 等團主回覆 ›' : '💬 看對話 ›') : null)),
      h('div', { class: 'co-body' },
        l || pr.closed ? null : track(pr, o.meet, isCod(o)),
        fine ? null : h('div', { class: 'msg ' + mc }, title, sub ? h('small', null, sub) : null,
          pr.btn ? h('button', { class: 'btn go full', type: 'button', onclick: pr.btn[1] }, pr.btn[0] + ' ›') : null),
        o.phoneBad && !pr.closed && !pr.asked ? phoneBox(o) : null,
        !pr.closed && !pr.gate && needPhone([o]).length ? needRow('📱 還沒核對手機', '去核對', !!pr.btn) : null,
        pr.asked ? h('button', { class: 'btn full store-pre', type: 'button', onclick: () => { pc.again = true; toGate(o.orderId); } }, '📱 團主改好了，再核對一次') : null,
        show ? whereView(o, l, !fine) : null,
        o.codeNeed && !pr.closed ? (pr.gate ? null : needRow('💬 還沒輸入社群通關碼', '去輸入', !!pr.btn, toCode))
          : o.meet ? null : pr.store ? storeBox(o, pr) : (o.storeCode ? h('div', { class: 'store-now' },
          h('div', { class: 'grow' }, h('div', { class: 'fine' }, '📍 取貨門市'), h('b', null, storeLabel(o.storeCode, o.storeName)),
            o.storeLocked && !pr.closed ? h('div', { class: 'fine' }, '🔒 已交給好賣+寄送，不能再改。有問題請在下方「訂單問題聯絡」留言') : null)) : null),
        pr.closed || o.codeNeed || (pr.gate && !(o.ship && o.ship.ans)) ? null : timeRow(o, show),
        o.noteCustomer ? h('div', { class: 'note' }, '團主：' + o.noteCustomer) : null,
        h('div', { class: 'line' }, h('span', null, itemText(o) || o.productName), h('b', null, money(o.amount))),
        isCod(o) && !pr.closed && o.meet !== 'done' ? codLine(o) : null,
        h('div', { class: 'chips' },
          h('span', { class: 'chip' }, '訂單編號 ', h('b', { class: 'mono' }, o.orderId)),
          isCod(o) ? h('span', { class: 'chip' }, '付款 ', h('b', null, o.meet ? '見面付款' : '取貨付款')) : h('span', { class: 'chip' }, '匯款末五碼 ', h('b', { class: 'mono' }, o.payLast5 || '還沒填')),
          !isCod(o) && o.expected !== '' && o.expected !== undefined && o.expected !== o.amount ? h('span', { class: 'chip' }, '應匯 ', h('b', null, money(o.expected))) : null,
          o.formTime ? h('span', { class: 'chip' }, '下單 ', h('b', null, String(o.formTime).slice(0, 10))) : null,
          o.haomaiNo ? h('span', { class: 'chip' }, '好賣+訂單編號 ', h('b', { class: 'mono' }, o.haomaiNo)) : null,
          o.shipNo ? h('span', { class: 'chip' }, '寄件編號 ', h('b', { class: 'mono' }, o.shipNo)) : null),
        h('div', { class: 'who' }, [o.name, noCheck(o) ? '' : o.phone].filter(Boolean).join('・') + (o.phoneOk && !o.phoneBad ? ' ✓ 手機核對過' : '')),
        pr.closed ? null : askBox(o)));
    return d;
  }

  function render(res) {
    if (res) {
      last = res;
      notePhone();
    } else res = last;
    drawChat();
    const s = res.settings || {};
    clear(view);
    if (res.preview) {
      const modeBtn = (m, label, n) => h('button', {
        class: pvMode === m ? 'on' : '', role: 'tab', 'aria-selected': pvMode === m ? 'true' : 'false',
        onclick: () => { pvMode = m; tab = 'all'; opened.clear(); last = null; pvSkip = false; render(previewRes()); },
      }, label, h('span', { class: 'cnt' }, n));
      view.appendChild(h('div', { class: 'pv-bar' },
        h('div', { class: 'row' },
          h('a', { class: 'btn sm', href: 'admin.html' }, '‹ 回後台'),
          h('span', { class: 'grow pv-who' }, '👀 ', h('b', null, pv.name || '這位消費者'), ' 看到的畫面'),
          h('button', { class: 'btn sm', 'aria-label': '重新整理', onclick: () => load() }, '⟳')),
        h('div', { class: 'prod-tabs ctabs', role: 'tablist' },
          pv.email ? modeBtn('email', '用 Gmail 登入', pv.emailOrders.length) : null,
          pv.phone ? modeBtn('phone', '用電話查', pv.phoneOrders.length) : null),
        h('div', { class: 'fine' }, pvMode === 'phone' ? pv.phone : pv.email,
          pvMode === 'email' && pv.email && !/@gmail\.com$/.test(pv.email) ? '（不是 Gmail，可能登不進來）' : '')));
    } else {
      view.appendChild(h('div', { class: 'me' },
        h('span', { class: 'grow' }, h('strong', null, res.email || res.phone)),
        res.isAdmin ? h('a', { class: 'btn sm', href: 'admin.html' }, '後台') : null,
        h('button', { class: 'btn sm', 'aria-label': '重新整理', onclick: () => load() }, '⟳'),
        h('button', { class: 'btn ghost', onclick: () => GB.signOut() }, '登出')));
    }

    if (!res.orders.length) {
      const who = res.email || res.phone;
      const ask = ASK_LOST(who);
      view.appendChild(h('div', { class: 'card empty-c' },
        h('h2', null, '這個帳號沒有訂單'),
        h('p', { class: 'ec-who' }, '你現在用 ', h('b', null, who), ' 登入'),
        res.preview ? null : h('button', { class: 'btn go big full cue' + GB.once('empty-cue'), type: 'button', onclick: () => GB.signOut() }, '換一個帳號試試'),
        h('ul', { class: 'ec-ul' },
          h('li', null, h('b', null, '剛填完表單'), '：有限量的團，要等團主公告名單，名單上有你才看得到。其他團等 10 分鐘，再按上面的 ⟳'),
          h('li', null, h('b', null, '之前匯款的訂單'), '：換帳號那一頁的下面，可以用電話查'),
          h('li', null, h('b', null, '都找不到'), '：' + GB.askAdmin() + '，請他把訂單改到這個帳號')),
        res.preview ? null : [
          GB.adminMail() ? h('a', { class: 'btn full', href: GB.mailTo('查不到訂單', ask) }, '✉️ 寫信給系統管理者') : null,
          h('button', { class: 'btn ghost full', type: 'button', onclick: () => copy(ask, '複製好了，貼到信裡再寄出，不要貼在群組') }, '📋 沒跳出信箱？複製信的內容')]));
      view.appendChild(h('p', { class: 'fine', style: 'text-align:center' }, h('a', { href: 'privacy.html' }, '隱私權政策'), h('br'), GB.credit()));
      return;
    }

    const nb = newBar(res.orders);
    if (nb) view.appendChild(nb);

    if (B && see !== 'do') { pc.again = false; endTime(); } // 沒做完就回來：下次照順序重新開始
    const g = locked(res.orders);
    if (see === 'do' && !g) { // 都做完了：回第一頁
      see = 'home';
      if (history.state && history.state.see) backHome();
    }
    if (see === 'do') view.appendChild(h('button', { class: 'btn do-back', type: 'button', onclick: goHome }, '‹ 回第一頁'));
    if (g && (see === 'do' || !B)) { view.appendChild(gateView(g)); return; } // 一次只做一件：手機、門市、取貨時間

    if (s.notice) view.appendChild(h('div', { class: 'notice' }, s.notice));
    if (B) view.append(...todoView(res.orders, !!g));
    view.append(...(g ? [allLink()].filter(Boolean) : listView(res.orders)), ...otherOrders(res));
    view.appendChild(h('p', { class: 'fine', style: 'text-align:center' },
      s.contact ? '有問題請' + GB.askAdmin() + '・' : '', h('a', { href: 'privacy.html' }, '隱私權政策'), h('br'), GB.credit()));
  }

  // 試用版：旁邊的團主後台改了資料，這裡馬上跟著更新
  if (GB.DEMO_USER) {
    let t;
    window.addEventListener('storage', (e) => {
      if (e.key && e.key.indexOf('gb_mock') !== 0) return;
      clearTimeout(t);
      t = setTimeout(() => { if (last) load(true); }, 150);
    });
  }

  putBack();
  if (GB.PREVIEW_AS && !GB.getToken()) {
    clear(view).appendChild(h('div', { class: 'card empty-c' }, h('h2', null, '請先登入後台'), h('a', { class: 'btn go', href: 'admin.html' }, '‹ 回後台')));
  } else if (GB.getToken()) load(); else showSignIn(GB.signInNote());
})();
