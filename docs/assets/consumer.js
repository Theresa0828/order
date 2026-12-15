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

  // 每筆訂單目前停在哪一步（at 之前都已完成）：0 對帳、1 下單成功、2 好賣+下單、3 出貨、4 全部完成
  // pill = 卡片右上角的狀態；tab = 屬於哪個分頁；todo = 需要消費者自己動手
  function progress(o) {
    const p = o.payStatus, s = o.shipStatus;
    if (p === '已取消' || p === '已退款') return { closed: true, pill: [p, 'gray'], tab: 'all', msg: ['gray', '這筆訂單' + p] };
    if (p === '金額有誤') return { at: 0, bad: true, todo: true, pill: ['金額不對', 'red'], tab: 'pay', msg: ['bad', '匯款金額不對', '請看下方團主的話，或私訊團主'] };
    if (p === '未匯款') return { at: 0, todo: true, pill: ['還沒回報', 'gray'], tab: 'pay', msg: ['act', '還沒收到你的回報', '匯款後到記事本找這團的回報貼文，留言：脆名、此群組 LINE 暱稱、匯款金額、匯款末五碼'] };
    if (p === '待對帳') return { at: 0, pill: ['對帳中', 'b'], tab: 'pay', msg: ['wait', '⏳ 團主對帳中', '對帳需要時間，謝謝耐心等待'] };
    if (s === '等開好賣+') return { at: 2, pill: ['下單成功', 'green'], tab: 'ok', msg: ['ok', '✓ 下單成功！', '好賣+開好會通知，再到好賣+下單'] };
    if (s === '請到好賣+下單' && o.haomaiNo) return { at: 2, pill: ['已回報', 'green'], tab: 'ok', msg: ['ok', '✓ 已回報好賣+訂單', '團主確認後會更新'], hmForm: true };
    if (s === '請到好賣+下單') return { at: 2, todo: true, pill: ['去好賣+下單', 'o'], tab: 'ok', msg: ['act', '👉 請到好賣+下單', o.haomaiUrl ? '下單後回報好賣+訂單編號' : '好賣+連結請看群組公告，下單後回報好賣+訂單編號'], link: o.haomaiUrl, hmForm: true };
    if (s === '已在好賣+下單') return { at: 3, pill: ['等出貨', 'green'], tab: 'ok', msg: ['ok', '✓ 已收到你的好賣+訂單', '出貨會通知'] };
    if (s === '缺貨') return { at: 3, bad: true, pill: ['缺貨', 'red'], tab: 'ok', msg: ['bad', '部分商品缺貨', '請看下方團主的話'] };
    if (s === '已出貨') return { at: 4, pill: ['已出貨', 'green'], tab: 'shipped', msg: ['ok', '📦 已出貨', '請留意好賣+的取貨通知'] };
    return { at: 1, pill: [p, 'gray'], tab: 'ok', msg: ['ok', p] };
  }

  const STEPS = ['對帳', '下單成功', '好賣+', '出貨'];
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

  // 第 3 步：回報好賣+訂單編號
  const hmEditing = new Set();
  function haomaiForm(o) {
    if (o.haomaiNo && !hmEditing.has(o.orderId)) {
      return h('div', { class: 'hm-no' },
        h('span', { class: 'grow' }, '好賣+訂單編號 ', h('b', { class: 'mono' }, o.haomaiNo)),
        h('button', { class: 'btn sm', type: 'button', onclick: () => { hmEditing.add(o.orderId); render(); } }, '修改'));
    }
    const input = h('input', { type: 'text', value: o.haomaiNo || '', placeholder: '好賣+訂單編號', 'aria-label': '好賣+訂單編號', maxlength: 40, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' });
    const btn = h('button', { class: 'btn go', type: 'submit' }, '回報');
    const submit = async (e) => {
      e.preventDefault();
      const no = input.value.trim();
      if (!no) { GB.toast('請填好賣+的訂單編號', true); input.focus(); return; }
      if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者回報', true); return; }
      btn.disabled = true;
      try {
        const res = byPhone
          ? await GB.api('reportHaomai', { phone: byPhone.phone, last5: byPhone.last5, orderId: o.orderId, haomaiNo: no }, true)
          : await GB.api('reportHaomai', { orderId: o.orderId, haomaiNo: no });
        const i = last.orders.findIndex((x) => x.orderId === o.orderId);
        if (i >= 0) last.orders[i] = res.order;
        hmEditing.delete(o.orderId);
        render();
        GB.toast('已回報，謝謝！');
      } catch (err) {
        btn.disabled = false;
        GB.toast(err.message, true);
      }
    };
    return h('form', { class: 'hm-form', onsubmit: submit }, input, btn);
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
  const askOpen = new Set();
  const drafts = new Map();
  const lastMsg = (o) => (o.msgs && o.msgs.length ? o.msgs[o.msgs.length - 1] : null);
  const shortTime = (t) => String(t || '').slice(5, 16); // MM-DD HH:mm

  function askBox(o) {
    const msgs = o.msgs || [];
    const lm = lastMsg(o);
    const c = String((last && last.settings && last.settings.contact) || '').trim();
    const link = c ? contactLink(c) : '';
    const box = h('div', { class: 'ask' });
    if (msgs.length) {
      box.appendChild(h('div', { class: 'chat' }, msgs.map((m) => h('div', { class: 'bubble ' + (m.me ? 'mine' : 'theirs') + (m.pending ? ' sending' : '') },
        h('div', { class: 'who-t' }, (m.me ? '你' : '團主') + '・' + (m.pending ? '送出中…' : shortTime(m.t))),
        h('div', { class: 'tx' }, m.x)))));
      if (lm && lm.me && !lm.pending) box.appendChild(h('div', { class: 'fine wait-t' }, '⏳ 等團主回覆，回覆會顯示在這裡'));
    }
    if (askOpen.has(o.orderId)) {
      const ta = h('textarea', { rows: 3, maxlength: 300, placeholder: '想問團主什麼？例如：款式想更改、資料填錯了', 'aria-label': '想問團主的問題' });
      ta.value = drafts.get(o.orderId) || '';
      ta.addEventListener('input', () => drafts.set(o.orderId, ta.value));
      const send = h('button', { class: 'btn go', type: 'submit' }, '送出');
      const submit = async (e) => {
        e.preventDefault();
        const text = ta.value.trim();
        if (!text) { GB.toast('請寫下想問的內容', true); ta.focus(); return; }
        if (GB.PREVIEW_AS) { GB.toast('這是預覽畫面，不能代替消費者留言', true); return; }
        // 先把留言放上畫面（送出中），不用盯著按鈕等；失敗再拿回來讓他重送
        const target = last.orders.find((x) => x.orderId === o.orderId) || o;
        const pending = { me: true, x: text, t: '', pending: true };
        target.msgs = (target.msgs || []).concat([pending]);
        askOpen.delete(o.orderId);
        render();
        try {
          const res = byPhone
            ? await GB.api('ask', { phone: byPhone.phone, last5: byPhone.last5, orderId: o.orderId, text }, true)
            : await GB.api('ask', { orderId: o.orderId, text });
          target.msgs = res.msgs;
          drafts.delete(o.orderId);
          render();
          GB.toast('已送出，團主回覆會顯示在這筆訂單');
        } catch (err) {
          target.msgs = (target.msgs || []).filter((m) => m !== pending);
          drafts.set(o.orderId, text);
          askOpen.add(o.orderId);
          render();
          GB.toast('沒有送出：' + err.message, true);
        }
      };
      box.appendChild(h('form', { class: 'ask-form', onsubmit: submit }, ta,
        h('div', { class: 'row' },
          h('button', { class: 'btn ghost', type: 'button', onclick: () => { askOpen.delete(o.orderId); render(); } }, '取消'),
          send)));
      setTimeout(() => ta.focus(), 0);
    } else {
      box.appendChild(h('button', { class: 'btn full', type: 'button', onclick: () => { askOpen.add(o.orderId); render(); } },
        msgs.length ? '💬 再問團主' : '💬 訂單問題聯絡'));
    }
    if (c) {
      box.appendChild(h('div', { class: 'fine alt' }, '急事或一直沒回覆：',
        link ? h('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, c) : c));
    }
    return box;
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
    const d = h('details', { class: 'card co' + (pr.closed ? ' dim' : '') + (pr.todo ? ' todo' : ''), open: opened.has(o.orderId),
      ontoggle: () => { if (d.open) opened.add(o.orderId); else opened.delete(o.orderId); } },
      h('summary', null,
        thumb(o),
        h('div', { class: 'grow' },
          h('div', { class: 'pn' }, o.productName),
          h('div', { class: 'sub' }, [o.orderId, itemText(o)].filter(Boolean).join(' ・ ')),
          lastMsg(o) ? h('div', { class: 'msg-flag' + (lastMsg(o).me ? '' : ' new') }, lastMsg(o).me ? '💬 等團主回覆' : '💬 團主回覆了') : null),
        h('div', { class: 'side' }, h('span', { class: 'pill ' + pr.pill[1] }, pr.pill[0]), h('div', { class: 'amt' }, money(o.amount))),
        h('span', { class: 'chev', 'aria-hidden': 'true' })),
      h('div', { class: 'co-body' },
        pr.closed ? null : track(pr),
        h('div', { class: 'msg ' + mc }, title, sub ? h('small', null, sub) : null,
          pr.link ? h('a', { class: 'btn go big full', href: pr.link, target: '_blank', rel: 'noopener noreferrer' }, '前往好賣+下單 ›') : null,
          pr.hmForm ? haomaiForm(o) : null),
        o.noteCustomer ? h('div', { class: 'note' }, '團主：' + o.noteCustomer) : null,
        h('div', { class: 'line' }, h('span', null, itemText(o) || o.productName), h('b', null, money(o.amount))),
        h('div', { class: 'chips' },
          h('span', { class: 'chip' }, '匯款末五碼 ', h('b', { class: 'mono' }, o.payLast5 || '還沒填')),
          o.expected !== '' && o.expected !== undefined && o.expected !== o.amount ? h('span', { class: 'chip' }, '應匯 ', h('b', null, money(o.expected))) : null,
          o.formTime ? h('span', { class: 'chip' }, '下單 ', h('b', null, String(o.formTime).slice(0, 10))) : null,
          o.haomaiNo && !pr.hmForm ? h('span', { class: 'chip' }, '好賣+ ', h('b', { class: 'mono' }, o.haomaiNo)) : null),
        h('div', { class: 'who' }, [o.name, o.phone].filter(Boolean).join('・')),
        pr.closed ? null : askBox(o)));
    return d;
  }

  function render(res) {
    if (res) last = res; else res = last;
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

    const all = res.orders.map((o) => ({ o, pr: progress(o) }));
    if (!last.seen) { // 第一次打開：要自己動手的、或只有一筆時，直接展開
      last.seen = true;
      all.forEach(({ o, pr }) => { if (pr.todo || all.length === 1 || (lastMsg(o) && !lastMsg(o).me)) opened.add(o.orderId); });
    }

    const live = all.filter((x) => !x.pr.closed);
    view.appendChild(h('div', { class: 'sum' },
      h('div', null, h('b', null, live.length), ' 筆訂單'),
      h('div', null, '合計 ', h('b', null, money(live.reduce((t, x) => t + (Number(x.o.amount) || 0), 0))))));

    const todo = all.filter((x) => x.pr.todo);
    if (todo.length) {
      view.appendChild(h('button', { class: 'todo-bar', onclick: () => {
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
