// 消費者查詢頁
(function () {
  'use strict';
  const { h, clear, money } = window.GB;
  const $ = (s) => document.querySelector(s);

  if (GB.handleInAppBrowser()) return;
  GB.mockBanner();
  $('#brand').prepend(GB.drop());

  const view = $('#view');

  // 沒有 Gmail 的人用電話＋末五碼查（只存在這個分頁的記憶體，關掉就忘記）
  let byPhone = null;

  function showSignIn(message) {
    const prev = byPhone; // 查詢失敗時保留剛剛打的號碼，不用重打
    byPhone = null;
    clear(view);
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
    view.appendChild(h('div', { class: 'card signin' },
      h('h2', null, '用下單時填的 Gmail 登入'),
      message ? h('p', { class: 'fine err' }, message) : null,
      btnBox,
      h('div', { class: 'or' }, h('span', null, '沒有 Gmail')),
      h('form', { class: 'phone-form', onsubmit: go },
        phone, last5,
        h('button', { class: 'btn big full', type: 'submit' }, '用電話＋末五碼查'),
        GB.MOCK ? h('button', { class: 'btn sm', type: 'button', onclick: () => { phone.value = '0912345678'; last5.value = '11223'; } }, '試試：0912345678＋11223') : null),
      h('p', { class: 'fine', style: 'margin-top:16px' }, '🔒 只看得到自己的訂單・', h('a', { href: 'privacy.html' }, '隱私權政策'))));
    GB.renderSignIn(btnBox, load, {
      mockSuggestions: [
        { label: '試試：有 4 筆訂單的人', email: 'demo.buyer@gmail.com' },
        { label: '試試：查不到訂單的人', email: 'nobody@gmail.com' },
      ],
    });
  }

  // 團主預覽（consumer.html?as=訂單編號）：看這位消費者用 Gmail 登入／用電話查時看到的畫面
  let pv = null;
  let pvMode = '';
  function previewRes() {
    const orders = pvMode === 'phone' ? pv.phoneOrders : pv.emailOrders;
    return { preview: true, email: pvMode === 'phone' ? '' : pv.email, phone: pvMode === 'phone' ? pv.phone : '', settings: pv.settings, orders };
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
    render(previewRes());
  }

  async function load(quiet) {
    if (GB.PREVIEW_AS) return loadPreview(quiet);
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
    render(res);
  }

  // 每筆訂單目前停在哪一步（at 之前都已完成）：0 對帳、1 下單成功、2 填門市、3 包貨、4 出貨、5 全部完成
  // pill = 卡片右上角的狀態；tab = 屬於哪個分頁；todo = 需要消費者自己動手；store = 顯示填門市的地方
  function progress(o) {
    const p = o.payStatus, s = o.shipStatus;
    const hasStore = !!o.storeCode;
    const store = !o.storeLocked; // 還沒交給好賣+之前，隨時可以先填／修改門市
    if (p === '已取消' || p === '已退款') return { closed: true, pill: [p, 'gray'], tab: 'all', msg: ['gray', '這筆訂單' + p] };
    if (p === '金額有誤') return { at: 0, bad: true, todo: true, store, pill: ['金額不對', 'red'], tab: 'pay', msg: ['bad', '匯款金額不對', '請看下方團主的話，或私訊團主'] };
    if (p === '未匯款') return { at: 0, todo: true, store, pill: ['未匯款', 'gray'], tab: 'pay', msg: ['act', '未收到款項', '請匯好後，在下方「訂單問題聯絡」內，回覆您的匯款末五碼'] };
    if (o.phoneBad) {
      const wait = p === '待對帳';
      return { at: wait ? 0 : o.packing ? 3 : 2, bad: !wait, todo: true, store, pill: ['電話要改', 'red'], tab: wait ? 'pay' : 'ok', msg: ['bad', '⚠ 電話' + o.phoneBad, '請在下面改成正確的手機，不然團主沒辦法寄出'] };
    }
    if (o.storeBad && s !== '缺貨' && s !== '已出貨') {
      const wait = p === '待對帳';
      return { at: wait ? 0 : o.packing ? 3 : 2, bad: !wait, todo: true, store, pill: ['門市要改', 'red'], tab: wait ? 'pay' : 'ok', msg: ['bad', '⚠ 店號和店名對不起來', '請在下面選出正確的門市，不然團主沒辦法寄出'] };
    }
    if (p === '待對帳') return { at: 0, store, pill: ['對帳中', 'b'], tab: 'pay', msg: ['wait', '⏳ 團主對帳中', hasStore ? '取貨門市已填好，對帳需要時間，謝謝耐心等待' : '對帳需要時間，可以先在下方填好取貨門市'] };
    if (s === '缺貨') return { at: 3, bad: true, pill: ['缺貨', 'red'], tab: 'ok', msg: ['bad', '部分商品缺貨', '請看下方團主的話'] };
    if (s === '已出貨') return { at: 5, pill: ['已出貨', 'green'], tab: 'shipped', msg: ['ok', '📦 已出貨', '包裹到店時全家會傳簡訊，收到後 7 天內到店取貨' + pickupPay()] };
    if (o.packing || s === '已匯入好賣+' || s === '已在好賣+下單') {
      return { at: 3, store, pill: ['包貨理貨中', 'green'], tab: 'ok', msg: ['ok', '📦 包貨理貨中', '團主正在包貨，寄出後這裡會更新' + pickupPay()] };
    }
    if (!hasStore) return { at: 2, todo: true, store, pill: ['請填門市', 'o'], tab: 'ok', msg: ['act', '👉 請填取貨門市', '團主會照你填的全家門市寄出'] };
    return { at: 3, store, pill: ['等包貨', 'green'], tab: 'ok', msg: ['ok', '✓ 下單成功，門市已填好', '團主開始包貨時，這裡會更新'] };
  }
  // 取貨時要付的錢（好賣+取貨付款：商品金額＋運費）
  function pickupPay() {
    const s = (last && last.settings) || {};
    const n = Number(s.hmItem) + Number(s.hmShip);
    return n > 0 ? '・取貨時要付 ' + money(n) : '';
  }

  const STEPS = ['對帳', '下單成功', '填門市', '包貨', '出貨'];
  function track(pr) {
    return h('div', { class: 'track', 'aria-label': '進度' }, STEPS.map((label, i) => {
      let cls = 'st';
      if (i < pr.at) cls += ' done';
      else if (i === pr.at) cls += pr.bad ? ' bad' : ' now';
      const mark = i < pr.at ? '✓' : (i === pr.at && pr.bad ? '!' : String(i + 1));
      return h('div', { class: cls }, h('div', { class: 'dot' }, mark), label);
    }));
  }

  const TABS = [['all', '全部'], ['pay', '對帳中'], ['ok', '下單成功'], ['shipped', '已出貨']];
  const THUMB = ['#E5763A', '#7FB6D3', '#2F2C2A', '#D84A2B', '#1E86D6'];
  let tab = 'all';
  const opened = new Set();
  let last = null;

  function thumb(o) {
    const code = String(o.orderId).split('-')[0] || '?';
    const i = Math.abs(code.charCodeAt(0) - 65) % THUMB.length;
    return h('div', { class: 'thumb', style: 'background:' + THUMB[i], 'aria-hidden': 'true' }, String(o.productName || code).slice(0, 1));
  }

  // 款式＋數量；沒有款式（例：虎爺只填組數）就寫「數量 2」，不要只剩「×2」
  function itemText(o) {
    if (!o.variant) return o.qty !== '' && o.qty !== undefined ? '數量 ' + o.qty : '';
    return o.variant + (o.qty !== '' && o.qty !== undefined ? ' ×' + o.qty : '');
  }

  // 第 3 步：填取貨門市（全家店號＋店名）。照全家門市地圖填，兩個都要填，比較好確認
  const MAP_URL = 'https://mfme.map.com.tw/default.aspx';
  const storeEditing = new Set();
  const storeDraft = { code: '', name: '' }; // 門市打到一半去看訊息，回來字還在
  let storeTopOpen = false; // 還沒對帳完的：最上面的填門市先收成一顆按鈕
  const toHalf = (v) => String(v || '').replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
  const storeLabel = (code, name) => '全家' + String(name || '').replace(/^全家(便利商店)?/, '') + '（' + code + '）';

  // 還沒填門市、還能填的訂單（最上面的填門市區塊一次填這些）
  const needStore = (orders) => (orders || []).filter((x) => !x.storeCode && !x.storeLocked && x.payStatus !== '已取消' && x.payStatus !== '已退款');
  const toTop = () => {
    if (!storeTopOpen) { storeTopOpen = true; render(); } // 收起來的（還在對帳）先打開
    const el = document.getElementById('store-top');
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); const i = el.querySelector('input'); if (i) i.focus({ preventScroll: true }); }
  };

  const onlyStore = (o, pr) => pr.at === 2 && !o.storeCode && !o.phoneBad; // 下單成功、只差填門市

  function storeBox(o, pr) {
    // 還沒填的：統一在最上面填，這裡只放一顆跳上去的按鈕
    if (!o.storeCode && !storeEditing.has(o.orderId)) {
      return h('button', { class: 'btn full store-pre', type: 'button', onclick: toTop }, '📍 到最上面填取貨門市');
    }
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
        res.orders.forEach((no) => { const i = last.orders.findIndex((x) => x.orderId === no.orderId); if (i >= 0) last.orders[i] = no; });
        render();
        GB.toast(res.orders.length > 1 ? res.orders.length + ' 筆的電話都改好了，謝謝！' : '電話改好了，謝謝！');
      } catch (err) { GB.toast(err.message, true); btn.disabled = false; }
    };
    return h('form', { class: 'store-form', onsubmit: submit },
      h('div', { class: 'st-t' }, '📱 更正電話'),
      h('div', { class: 'fine' }, '你下單時填的是：', h('b', null, o.phone || '（沒填）'), '，' + o.phoneBad),
      h('label', null, h('span', null, '正確的手機'), input),
      btn);
  }

  // 和這筆填錯成一樣的其他訂單：改一次，一起改
  const sameWrong = (o) => (o.storeBad ? last.orders.filter((x) => x.orderId !== o.orderId && x.storeBad && !x.storeLocked && x.storeCode === o.storeCode && x.storeName === o.storeName) : []);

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
  async function confirmStore(o, s, others) {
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
      const res = await storeApi('setStore', { orderId: o.orderId, storeCode: s.code, storeName: s.name, applyAll: others.length > 0 });
      res.orders.forEach((no) => { const i = last.orders.findIndex((x) => x.orderId === no.orderId); if (i >= 0) last.orders[i] = no; });
      storeEditing.delete(o.orderId);
      storeDraft.code = storeDraft.name = '';
      render();
      GB.toast(res.orders.length > 1 ? res.orders.length + ' 筆都寄到這間了' : '門市填好了，謝謝！');
      return true;
    } catch (err) {
      GB.toast(err.message, true);
      return false;
    }
  }

  // 填門市表單。top＝最上面那一塊：一次填完所有還沒填的（每筆還是分開寄）；否則是卡片裡「修改」單筆
  function storeForm(o, pr, top) {
    const code = h('input', { type: 'text', inputmode: 'numeric', maxlength: 6, autocomplete: 'off', placeholder: '6 個數字', 'aria-label': '全家店號（6 碼）', value: o.storeCode || '' });
    const name = h('input', { type: 'text', maxlength: 20, autocomplete: 'off', placeholder: '例：中山店', 'aria-label': '全家店名', value: o.storeName || '' });
    if (top) {
      code.value = storeDraft.code; name.value = storeDraft.name;
      const keep = () => { storeDraft.code = code.value; storeDraft.name = name.value; };
      code.addEventListener('input', keep); name.addEventListener('input', keep);
    }
    const others = needStore(last.orders).filter((x) => x.orderId !== o.orderId).concat(top ? [] : sameWrong(o));
    const all = !top && others.length ? h('input', { type: 'checkbox', checked: true }) : null;
    const btn = h('button', { class: 'btn go big full', type: 'submit' }, top && others.length ? (others.length + 1) + ' 筆都寄到這間' : '確認門市');
    const hint = top ? (needStore(last.orders).map((x) => x.storeHint).find((x) => x && (x.code || x.name)) || null) : o.storeHint;
    const useHint = () => { if (hint.code) code.value = hint.code; if (hint.name) name.value = hint.name; if (top) { storeDraft.code = code.value; storeDraft.name = name.value; } (hint.code ? name : code).focus(); };
    const submit = async (e) => {
      e.preventDefault();
      const c = toHalf(code.value).replace(/\D/g, '');
      const n = toHalf(name.value).trim();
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
      await confirmStore(o, s, top || (all && all.checked) ? others : []);
      btn.disabled = false;
    };
    return h('form', { class: 'store-form' + (top ? ' top' : ''), onsubmit: submit },
      !top && pr.at < 2 ? h('div', { class: 'st-t' }, '📍 填取貨門市（全家）') : null,
      h('ol', { class: 'st-steps' },
        h('li', null, '打開全家門市地圖，選縣市 → 區 → 街道，點你要取貨的店'),
        h('li', null, '照畫面上的「店鋪代號」和店名，填到下面兩格')),
      h('a', { class: 'btn full', href: MAP_URL, target: '_blank', rel: 'noopener noreferrer' }, '🗺️ 打開全家門市地圖'),
      hint && (hint.code || hint.name) && !o.storeCode ? h('div', { class: 'st-hint' },
        h('span', { class: 'grow' }, '下單時你寫的是：', h('b', null, [hint.name, hint.code].filter(Boolean).join(' '))),
        h('button', { class: 'btn', type: 'button', onclick: useHint }, '用這間')) : null,
      h('div', { class: 'st-two' },
        h('label', null, h('span', null, '店號（6 碼）'), code),
        h('label', null, h('span', null, '店名'), name)),
      all ? h('label', { class: 'st-all' }, all, h('span', null, '我另外 ' + others.length + ' 筆還沒填好門市的訂單也寄到這間（每筆還是分開寄）')) : null,
      h('p', { class: 'st-lock' }, GB.icon('lock'), ' ', h('span', { class: 'hl' + GB.once('hl-' + o.orderId) }, '交給好賣+後就不能改門市'), '，請填確定會去取貨的店'),
      btn,
      o.storeCode ? h('button', { class: 'btn ghost', type: 'button', onclick: () => { storeEditing.delete(o.orderId); render(); } }, '先不改') : null);
  }

  // 「訂單問題聯絡」：打開團主的聯絡方式，並把訂單編號複製好，貼上就能問
  function contactLink(c) {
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
      h('span', { class: 'grow' }, h('b', null, '團主傳了 ' + n + ' 則新訊息'), h('span', { class: 'nb-x' }, o.productName + '：' + oneLine(lastMsg(o)))),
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
  function openChat(id, typing) {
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
  }
  function closeChat() { if (cv) history.back(); }
  window.addEventListener('popstate', () => {
    if (!cv) return;
    const pic = document.querySelector('.img-view');
    if (pic) { pic.querySelector('.btn').click(); history.pushState({ chat: cv.id }, ''); return; } // 先關大圖
    const id = cv.id;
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
      h('div', { class: 'grow' }, h('div', { class: 'pn' }, o.productName), h('div', { class: 'sub' }, [o.orderId, itemText(o)].filter(Boolean).join(' ・ '))),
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

  function orderCard(o) {
    const pr = progress(o);
    const [mc, title, sub] = pr.msg;
    const d = h('details', { class: 'card co' + (pr.closed ? ' dim' : '') + (pr.todo ? ' todo' : ''), 'data-id': o.orderId, open: opened.has(o.orderId),
      ontoggle: () => {
        if (d.open) { opened.add(o.orderId); return; }
        opened.delete(o.orderId);
        if (d.getBoundingClientRect().top < 0) d.scrollIntoView({ block: 'start' }); // 從很下面收起來時，停在這筆，不會跳到別筆
      } },
      h('summary', null,
        thumb(o),
        h('div', { class: 'grow' },
          h('div', { class: 'pn' }, o.productName),
          h('div', { class: 'sub' }, [o.orderId, itemText(o)].filter(Boolean).join(' ・ ')),
          lastMsg(o) ? h('button', { class: 'msg-flag' + (unread(o) ? ' new' : ''), type: 'button', onclick: (e) => { e.preventDefault(); openChat(o.orderId); } },
            unread(o) ? '團主有新訊息 ' + unread(o) + ' ›' : lastMsg(o).me ? '💬 等團主回覆 ›' : '💬 看對話 ›') : null),
        h('div', { class: 'side' }, h('span', { class: 'pill ' + pr.pill[1] }, pr.pill[0]), h('div', { class: 'amt' }, money(o.amount))),
        h('span', { class: 'chev', 'aria-hidden': 'true' })),
      h('div', { class: 'co-body' },
        pr.closed ? null : track(pr),
        h('div', { class: 'msg ' + mc }, title, sub ? h('small', null, sub) : null),
        o.phoneBad && !pr.closed ? phoneBox(o) : null,
        pr.store ? storeBox(o, pr) : (o.storeCode ? h('div', { class: 'store-now' },
          h('div', { class: 'grow' }, h('div', { class: 'fine' }, '📍 取貨門市'), h('b', null, storeLabel(o.storeCode, o.storeName)),
            o.storeLocked && !pr.closed ? h('div', { class: 'fine' }, '🔒 已交給好賣+寄送，不能再改。有問題請在下方「訂單問題聯絡」留言') : null)) : null),
        o.noteCustomer ? h('div', { class: 'note' }, '團主：' + o.noteCustomer) : null,
        h('div', { class: 'line' }, h('span', null, itemText(o) || o.productName), h('b', null, money(o.amount))),
        h('div', { class: 'chips' },
          h('span', { class: 'chip' }, '匯款末五碼 ', h('b', { class: 'mono' }, o.payLast5 || '還沒填')),
          o.expected !== '' && o.expected !== undefined && o.expected !== o.amount ? h('span', { class: 'chip' }, '應匯 ', h('b', null, money(o.expected))) : null,
          o.formTime ? h('span', { class: 'chip' }, '下單 ', h('b', null, String(o.formTime).slice(0, 10))) : null,
          o.haomaiNo ? h('span', { class: 'chip' }, '好賣+訂單編號 ', h('b', { class: 'mono' }, o.haomaiNo)) : null,
          o.shipNo ? h('span', { class: 'chip' }, '寄件編號 ', h('b', { class: 'mono' }, o.shipNo)) : null),
        h('div', { class: 'who' }, [o.name, o.phone].filter(Boolean).join('・')),
        pr.closed ? null : askBox(o)));
    return d;
  }

  function render(res) {
    if (res) last = res; else res = last;
    drawChat();
    const s = res.settings || {};
    clear(view);
    if (s.notice) view.appendChild(h('div', { class: 'notice' }, s.notice));

    if (res.preview) {
      const modeBtn = (m, label, n) => h('button', {
        class: pvMode === m ? 'on' : '', role: 'tab', 'aria-selected': pvMode === m ? 'true' : 'false',
        onclick: () => { pvMode = m; tab = 'all'; opened.clear(); last = null; render(previewRes()); },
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
        h('button', { class: 'btn ghost', onclick: () => { GB.signOut(); showSignIn(); } }, '登出')));
    }

    if (!res.orders.length) {
      view.appendChild(h('div', { class: 'card empty-c' },
        h('h2', null, '找不到這個帳號的訂單'),
        h('ol', null,
          h('li', null, '換成下單時填的 Gmail 登入'),
          h('li', null, '下單時填的不是 Gmail → 私訊團主幫你綁定'),
          h('li', null, '剛填完表單 → 過幾分鐘再查')),
        s.contact ? h('p', null, '團主：', h('strong', null, s.contact)) : null,
        res.preview ? null : h('button', { class: 'btn', onclick: () => { GB.signOut(); showSignIn(); } }, '換帳號登入')));
      view.appendChild(h('p', { class: 'fine', style: 'text-align:center' }, h('a', { href: 'privacy.html' }, '隱私權政策')));
      return;
    }

    const nb = newBar(res.orders);
    if (nb) view.appendChild(nb);
    const all = res.orders.map((o) => ({ o, pr: progress(o) }));
    if (!last.seen) { // 第一次打開：要自己動手的、或只有一筆時，直接展開
      last.seen = true;
      all.forEach(({ o, pr }) => { if ((pr.todo && !onlyStore(o, pr)) || all.length === 1) opened.add(o.orderId); });
    }

    const live = all.filter((x) => !x.pr.closed);
    view.appendChild(h('div', { class: 'sum' },
      h('div', null, h('b', null, live.length), ' 筆訂單'),
      h('div', null, '合計 ', h('b', null, money(live.reduce((t, x) => t + (Number(x.o.amount) || 0), 0))))));

    // 還沒填門市的：放在最上面，不用點進訂單才看得到
    const need = needStore(res.orders);
    if (need.length) {
      const urgent = need.some((x) => progress(x).at >= 2); // 已經下單成功、就等門市
      const open = urgent || storeTopOpen;
      view.appendChild(h('section', { class: 'card store-top' + (urgent ? ' urgent' : ''), id: 'store-top', 'aria-label': '填取貨門市' },
        h('div', { class: 'st-head' },
          h('div', { class: 'st-big' }, urgent ? '👉 請填取貨門市' : '📍 可以先填取貨門市'),
          h('div', { class: 'fine' }, urgent ? '填好團主才能寄出' : '對帳完成就能直接排進出貨，不用再回來填')),
        h('ul', { class: 'st-list' }, need.map((x) => h('li', null, h('b', null, x.productName), ' ', h('span', { class: 'fine' }, [itemText(x), x.orderId].filter(Boolean).join('・'))))),
        open ? storeForm(need[0], progress(need[0]), true)
          : h('button', { class: 'btn full', type: 'button', onclick: () => { storeTopOpen = true; render(); } }, '📍 現在就填'),
        need.length > 1 && open ? h('p', { class: 'fine' }, '想寄到不同門市？先填一間，之後在各筆訂單裡按「修改」') : null));
    }

    const todo = all.filter((x) => x.pr.todo && !onlyStore(x.o, x.pr));
    if (todo.length) {
      view.appendChild(h('button', { class: 'todo-bar' + (nb ? ' quiet' : ''), onclick: () => {
        tab = 'all'; todo.forEach((x) => opened.add(x.o.orderId)); render();
        const el = view.querySelector('.co.todo'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } }, '👉 有 ' + todo.length + ' 筆要你處理', h('span', null, '›')));
    } else if (all.some((x) => x.o.payStatus === '待對帳')) {
      view.appendChild(h('div', { class: 'waitbar' }, '⏳ 接著交給團主對帳', h('small', null, '對帳需要時間，謝謝大家耐心等待')));
    }

    if (res.otherPhoneOrders > 0 && !byPhone && !res.preview) view.appendChild(phoneHint(res.otherPhoneOrders));

    const n = (k) => (k === 'all' ? all.length : all.filter((x) => x.pr.tab === k).length);
    view.appendChild(h('div', { class: 'prod-tabs ctabs', role: 'tablist' }, TABS.map(([k, label]) => h('button', {
      class: tab === k ? 'on' : '', role: 'tab', 'aria-selected': tab === k ? 'true' : 'false',
      onclick: () => { tab = k; render(); },
    }, label, h('span', { class: 'cnt' }, n(k))))));

    const shown = all.filter((x) => tab === 'all' || x.pr.tab === tab);
    if (!shown.length) view.appendChild(h('div', { class: 'card empty-c' }, h('p', null, '這裡沒有訂單')));
    shown.forEach(({ o }) => view.appendChild(orderCard(o)));
    view.appendChild(h('p', { class: 'fine', style: 'text-align:center' },
      s.contact ? '有問題找團主：' + s.contact + '・' : '', h('a', { href: 'privacy.html' }, '隱私權政策')));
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

  if (GB.PREVIEW_AS && !GB.getToken()) {
    clear(view).appendChild(h('div', { class: 'card empty-c' }, h('h2', null, '請先登入後台'), h('a', { class: 'btn go', href: 'admin.html' }, '‹ 回後台')));
  } else if (GB.getToken()) load(); else showSignIn();
})();
