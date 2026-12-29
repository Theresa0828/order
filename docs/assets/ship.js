// 出貨幫手頁：選一批 → ① 照序號包貨 → ② 照標籤貼單 → ③ 交寄
// 全部在手機上做，不用印表機。每按一下就存到後端；網頁關掉、跳掉，再打開會回到上次那一批、那一步。
// 出貨幫手只拿得到包貨、貼單要用的資料（姓名、手機末 3 碼、品項、門市、好賣+訂單編號、寄件編號），看不到 Email、完整電話和金額
(function () {
  'use strict';
  const { h, clear, icon } = window.GB;
  const toast = (...a) => { if (!first) GB.toast(...a); }; // 停在登入頁：不放提示
  const $ = (s) => document.querySelector(s);

  if (GB.handleInAppBrowser()) return;
  GB.mockBanner();
  $('#brand').prepend(GB.drop());

  const LAST_KEY = 'gb_ship_last';
  const TODO_KEY = 'gb_ship_todo';
  const TABS = ['pack', 'label', 'send'];
  // 顏色＝步驟：包貨棕、貼單紫、交寄綠（style.css 最下面）
  const ST = { pack: 'st-pack', label: 'st-label', send: 'st-send' };
  const ICON = { pack: 'pack', label: 'label', send: 'send' };
  const NAME = { pack: '包貨', label: '貼單', send: '交寄' };

  const GONE_KEY = 'gb_ship_gone'; // 「這批解散了」按過「知道了」的
  const S = { info: {}, items: [], products: [], isAdmin: false, batch: '', tab: 'pack', q: '', todoOnly: GB.ls.get(TODO_KEY) !== '0' };
  const root = $('#root');
  const ADMIN_URL = 'admin.html#ship';
  const topBtns = (show) => ['#reloadBtn', '#logoutBtn'].forEach((s) => $(s).classList.toggle('hidden', !show));

  const seqLabel = (x) => x.batch + '-' + String(x.seq).padStart(2, '0');
  const pname = (code) => { const p = S.products.find((x) => x.code === code); return p ? p.name : code; };
  const inPack = GB.pile.all; // 合成一包的：這一包裡的每一筆
  const itemText = (x) => [x.variant, x.qty !== '' && x.qty !== undefined ? '×' + x.qty : ''].filter(Boolean).join(' ') || '—';
  // 包裹外面寫的字：序號＋姓名（中間遮起來）＋手機末 3 碼
  const writeText = (x) => GB.maskName(x.name) + ' ' + (x.last3 || '');
  // 好賣+帶回來的門市（「店號 店名」）比消費者自己打的準，有就用它
  const storeName = (x) => (x.hmStore ? x.hmStore.split(' ').slice(1).join(' ') : '') || x.storeName || '';

  // ============ 網址＝現在在哪一批、哪一步（手機的「上一頁」也能用）============
  function readUrl() {
    const p = new URLSearchParams(location.search);
    S.batch = (p.get('b') || '').toUpperCase();
    S.tab = TABS.includes(p.get('t')) ? p.get('t') : 'pack';
  }
  function writeUrl(push) {
    const u = new URL(location.href);
    if (S.batch) { u.searchParams.set('b', S.batch); u.searchParams.set('t', S.tab); } else { u.searchParams.delete('b'); u.searchParams.delete('t'); }
    history[push ? 'pushState' : 'replaceState'](null, '', u.toString());
    if (S.batch) GB.ls.set(LAST_KEY, JSON.stringify({ b: S.batch, t: S.tab }));
  }
  function go(b, tab, push) {
    const changed = b !== S.batch;
    S.batch = b;
    stay.clear();
    S.tab = tab || 'pack';
    S.q = '';
    writeUrl(push);
    render();
    if (changed || push) window.scrollTo(0, 0);
  }
  window.addEventListener('popstate', () => { if (first) return; if (!GB.getToken()) { showSignIn('登入過期了，請重新登入'); return; } readUrl(); S.q = ''; render(); window.scrollTo(0, 0); });

  // ============ 登入與載入 ============
  let first = true; // 還沒拿到清單（沒登入、剛登出）：按上一頁不能把登入畫面換成清單
  let loads = 0; // 第幾次拿清單：換人之後，前一個人的才回來就不要了
  let lost = GB.lostBefore(); // 沒存到的提醒：Google 自動登入時，登入頁一閃就過去，登入後再說一次
  GB.page.lost = () => lost;
  /** 登入過期、沒有權限：前一個人的清單不能留著，不然換人登入後按上一頁又會出現；開著的視窗也關掉 */
  function forget() {
    GB.forget();
    dropMarks();
    loads++;
    first = true;
    S.items = []; S.products = []; S.info = {}; S.isAdmin = false; S.q = '';
  }

  /** miss＝沒存到的是哪一個 */
  function showSignIn(msg, miss) {
    if (GB.saving() || dirty()) miss = miss ? miss + '。其他剛剛按的也請再看一次' : '剛剛按的可能沒有存到，請再看一次'; // 還有別的在存
    if (miss) { lost = miss; msg += '。' + miss; }
    forget();
    topBtns(false);
    clear(root);
    const box = h('div');
    const opts = { mockSuggestions: [{ label: '出貨幫手', email: 'helper@demo.tw' }, { label: '團主', email: 'admin@demo.tw' }] };
    root.appendChild(h('div', { class: 'card signin lg' },
      GB.loginScene(),
      h('h1', null, '出貨幫手'),
      msg ? h('p', { class: 'lg-err', role: 'alert' }, msg) : null,
      h('p', { class: 'lg-same' }, '用團主幫你加進名單的 Google 帳號'),
      h('div', { class: 'lg-go cue' + GB.once('login-cue') }, box),
      h('div', { class: 'lg-help' }, GB.signInHelp(() => load(), opts))));
    GB.renderSignIn(box, () => load(), opts);
  }

  // 不管按哪一個按鈕，要重新登入時都到這裡（GB.api）。後端先看登入才做事，所以剛剛按的一定還沒做
  GB.page.expired = (e, { saving, payload: p }) => {
    const x = S.items.find((i) => i.orderId === p.orderId);
    let miss = '';
    if (saving && p.items) { // 一堆一堆記的：正在存的和排在後面的，都沒有存到
      const ids = new Set([...flying.keys(), ...want.keys()]);
      const bs = Array.from(new Set(S.items.filter((i) => ids.has(i.orderId)).map((i) => i.batch)));
      miss = (bs.length ? '第 ' + bs.join('、') + ' 批' : '') + '剛剛記的 ' + (ids.size || p.items.length) + ' 包沒有存到，請看一下數量，再記一次';
      dropMarks(); // 已經說了，不用再說「其他剛剛按的」
    } else if (saving && p.batch) miss = '第 ' + p.batch + ' 批' + (p.undo ? '沒有改回來' : '還沒記成「都交寄了」') + '，請再按一次';
    else if (saving) miss = (p.on ? '剛剛按的 ' : '剛剛取消的 ') + (x ? seqLabel(x) : '') + ' 沒有存到，請再按一次';
    showSignIn(e.message, miss);
  };

  function showNoAccess() {
    forget();
    topBtns(false);
    clear(root).appendChild(h('div', { class: 'card signin' },
      GB.drop('drop-big'),
      h('h2', null, '這個帳號沒有出貨權限'),
      h('p', { class: 'fine' }, '請團主把你的 Gmail 加進總表「管理員」工作表，D 欄「角色」寫「出貨幫手」。'),
      h('button', { class: 'btn ghost', style: 'margin-top:12px', onclick: () => GB.signOut() }, '換帳號登入')));
  }

  async function load(keep) {
    const run = ++loads;
    const had = saves;
    if (!keep) clear(root).appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '載入中'));
    try {
      const res = await GB.api('shipList');
      if (run !== loads) return;
      if (had !== saves) return load(keep); // 拿的途中又存好了幾個：這份是舊的，重拿
      S.items = res.items;
      S.products = res.products || [];
      S.info = res.batchInfo || {};
      // 這裡只看得到已分批的訂單，整團有哪些款式由後端給（舊版後端沒有就照原字分堆）
      S.products.forEach((p) => { if (p.variants) GB.pile.learn(p.code, p.variants); });
      S.isAdmin = !!res.isAdmin;
      overlay();
    } catch (e) {
      if (run !== loads) return;
      if (e.code === 'FORBIDDEN') return showNoAccess();
      clear(root).appendChild(h('div', { class: 'card done-state' }, h('div', { class: 'big' }, '載入失敗'), h('p', null, e.message),
        h('button', { class: 'btn go', onclick: () => load() }, '再試一次')));
      return;
    }
    topBtns(true);
    if (first) {
      first = false;
      readUrl();
      // 網頁被關掉、跳掉再打開：回到上次那一批、那一步（那批還沒寄完才回去）
      if (!S.batch) {
        let last = null;
        try { last = JSON.parse(GB.ls.get(LAST_KEY) || 'null'); } catch (e) { /* ignore */ }
        const g = last && groups().find((x) => x.b === last.b);
        if (g && !g.done) {
          writeUrl(false);
          S.batch = g.b; S.tab = TABS.includes(last.t) ? last.t : 'pack';
          writeUrl(true);
          toast('回到上次的地方：第 ' + g.b + ' 批 ' + NAME[S.tab]);
        }
      }
    }
    render();
    if (lost) { toast(lost, true); lost = ''; }
  }

  function setItem(it) {
    const i = S.items.findIndex((x) => x.orderId === it.orderId);
    if (i >= 0) S.items[i] = it; else S.items.push(it);
  }

  // ============ 批次 ============
  function groups() {
    const map = new Map();
    S.items.forEach((x) => { if (!map.has(x.batch)) map.set(x.batch, []); map.get(x.batch).push(x); });
    return Array.from(map.entries()).map(([b, xs]) => summary(b, xs.sort((p, q) => p.seq - q.seq)))
      .sort((p, q) => p.b.charAt(0).localeCompare(q.b.charAt(0)) || Number(p.b.slice(1)) - Number(q.b.slice(1)));
  }
  const stuckOn = (x) => x.labeled || x.shipStatus === '已出貨'; // 已經寄出的不用再貼
  const dayOf = (g) => (g.live.find((x) => x.shipOn && x.shipStatus !== '已出貨') || g.live.find((x) => x.shipOn) || {}).shipOn; // 部分寄出了：看還沒寄的日期
  function summary(b, xs) {
    const all = xs.filter((x) => !x.cancelled);
    const live = all.filter((x) => !x.hold); // 先不寄的放旁邊，不算在要包、要貼、要寄的數量裡
    const c = (fn) => live.filter(fn).length;
    const g = {
      b, xs, live, n: live.length, gone: xs.filter((x) => x.cancelled && x.shipStatus !== '已出貨'), hold: all.filter((x) => x.hold), lab: GB.ship.label(S.info[b]), // hold＝不方便取貨，或晚幾天寄、他還沒回
      packed: c((x) => x.packed), withNo: c((x) => !!x.shipNo), labeled: c(stuckOn), shipped: c((x) => x.shipStatus === '已出貨'),
    };
    g.done = g.n > 0 && g.shipped === g.n;
    // 下一步：pack／wait（等團主拿寄件編號、印標籤）／label／send／done
    g.print = g.lab ? g.lab.over : g.labeled < g.n; // 標籤是團主印的：還沒印、或過期了，都要等他
    g.next = g.done ? 'done' : g.packed < g.n ? 'pack' : g.withNo < g.n || g.print ? 'wait' : g.labeled < g.n ? 'label' : 'send';
    return g;
  }
  // 同一批裡「姓名＋末 3 碼」一樣、卻在不同堆的：標籤上分不出來，要看店名和訂單編號（同一堆的包裹本來就一樣，拿哪個都可以）
  function twins(g) {
    const k = (x) => x.name + '|' + x.last3;
    const n = new Map();
    g.live.forEach((x) => { if (!n.has(k(x))) n.set(k(x), new Set()); n.get(k(x)).add(GB.pile.last(x) ? x.orderId : GB.pile.key(x)); }); // 最後包的每包都不同
    return (x) => n.get(k(x)).size > 1;
  }

  // 在等團主做什麼：[短標題, 標題, 說明]
  const waitFor = (g) => (g.withNo < g.n ? ['等寄件編號', '等團主拿寄件編號', '團主在好賣+拿到寄件編號、印好標籤後，就可以貼單。']
    : g.lab ? ['標籤過期了', '標籤過期了，等團主重印', '先不要寄。拿到新標籤後，把舊的換掉。']
      : ['等標籤', '等團主印標籤', '團主印好標籤交給你，並按「標籤印好了」，就可以貼單。']);
  const waitCard = (g, k, pre) => h('div', { class: 'now-hero wait' }, icon(g.withNo < g.n ? 'down' : 'label'),
    h('div', { class: 'now-k' }, k), h('div', { class: 'now-t' }, waitFor(g)[1]), h('div', { class: 'now-s' }, (pre || '') + waitFor(g)[2]),
    h('button', { class: 'btn full', type: 'button', onclick: () => load(true) }, '⟳ 重新整理看看'),
    S.isAdmin ? h('a', { class: 'btn full', href: ADMIN_URL }, '你是團主：回後台 ④ 出貨處理 ›') : null);

  function render() {
    if (first) return; // 停在登入頁：剛剛按的才存好，也不能把清單畫出來
    const gs = groups();
    const g = S.batch ? gs.find((x) => x.b === S.batch) : null;
    view = { sig: signAll(), draws: [] };
    clear(root);
    if (S.batch && !g) {
      root.appendChild(h('div', { class: 'card done-state' }, h('div', { class: 'big' }, '找不到第 ' + S.batch + ' 批'),
        h('p', { class: 'fine' }, (S.info[S.batch] || {}).gone ? '團主解散了這一批，要重新和大家約日期。包好的先收著，不要寄。' : '可能已經寄出超過 14 天，或團主解散了這一批'),
        h('button', { class: 'btn go', onclick: () => go('', '', false) }, '看所有批次')));
      return;
    }
    if (!g) return renderList(gs);
    renderBatch(g);
  }

  function bar(n, d, label, st) {
    return h('div', { class: 'sp-bar ' + st },
      h('div', { class: 'sp-bar-t' }, h('span', null, label), h('b', null, (d === n && n ? '✓ ' : '') + d + ' / ' + n)),
      h('div', { class: 'sp-track' }, h('div', { class: 'sp-fill', style: 'background:var(--st);width:' + (n ? Math.round((d / n) * 100) : 0) + '%' })));
  }

  const nextTab = (g) => (g.next === 'label' || (g.next === 'wait' && g.withNo === g.n) ? 'label' : g.next === 'send' || g.done ? 'send' : 'pack');

  function renderList(gs) {
    const open = gs.filter((g) => !g.done && g.n);
    const done = gs.filter((g) => g.done);
    if (S.isAdmin) root.appendChild(h('a', { class: 'btn big full sp-back', href: ADMIN_URL }, '‹ 回團主後台（④ 出貨）'));
    goneCards();
    root.appendChild(hero(open));
    if (open.length) root.appendChild(h('h2', { class: 'sp-h1', style: 'font-size:19px' }, '所有要出貨的批次'));
    open.forEach((g) => root.appendChild(batchButton(g)));
    if (done.length) {
      const d = h('details', { class: 'more' }, h('summary', null, '已寄出（14 天內）' + done.length + ' 批'));
      done.forEach((g) => d.appendChild(batchButton(g)));
      root.appendChild(d);
    }
  }

  // 團主解散了哪一批（7 天內）：包好的先收著，不要寄
  function goneCards() {
    let seen = [];
    try { seen = JSON.parse(GB.ls.get(GONE_KEY) || '[]'); } catch (e) { /* ignore */ }
    const since = GB.ship.add(GB.ship.today(), -7);
    Object.keys(S.info).filter((b) => S.info[b].gone && S.info[b].gone.at.slice(0, 10) >= since && !seen.includes(b)).sort().forEach((b) => {
      const g = S.info[b].gone;
      root.appendChild(h('div', { class: 'warn-box big sp-gone' },
        h('b', null, '第 ' + b + ' 批解散了，先不要寄'),
        h('p', null, pname(b.charAt(0)) + '要改寄出日。' + (g.packed ? '包好的 ' + g.packed + ' 包先收著，重新分批後再從頭數一次。' : '還沒包的不用包。')),
        h('button', { class: 'btn', type: 'button', onclick: () => { GB.ls.set(GONE_KEY, JSON.stringify(seen.concat(b).slice(-50))); render(); } }, '知道了')));
    });
  }

  // 現在要做：一打開就知道下一步（優先接上次那一批）
  function hero(open) {
    let last = null;
    try { last = JSON.parse(GB.ls.get(LAST_KEY) || 'null'); } catch (e) { /* ignore */ }
    const can = open.filter((g) => g.next !== 'wait');
    const g = (last && can.find((x) => x.b === last.b)) || can[0];
    if (!g) {
      const w = open[0];
      if (w) return waitCard(w, '現在', '第 ' + w.b + ' 批都包好了。');
      return h('div', { class: 'now-hero wait' }, icon('pack'),
        h('div', { class: 'now-k' }, '現在'),
        h('div', { class: 'now-t' }, '現在沒有要包的貨'),
        h('div', { class: 'now-s' }, '團主建立出貨批次後會出現在這裡'));
    }
    const t = nextTab(g);
    const left = t === 'pack' ? g.n - g.packed : t === 'label' ? g.n - g.labeled : g.n;
    return h('div', { class: 'now-hero ' + ST[t] }, icon(ICON[t], GB.once('hero-' + g.b + t).trim()),
      h('div', { class: 'now-k' }, '現在要做'),
      h('div', { class: 'now-t' }, NAME[t] + '：第 ' + g.b + ' 批'),
      h('div', { class: 'now-s' }, pname(g.b.charAt(0)) + '・' + (t === 'send' ? g.n + ' 個包裹都貼好了，拿去全家寄' : '還有 ' + left + ' 個沒' + (t === 'pack' ? '包' : '貼'))),
      h('button', { class: 'btn big full st cue' + GB.once('cue-hero-' + g.b + t), onclick: () => go(g.b, t, true) }, (t === 'send' ? '去交寄' : '繼續' + NAME[t]) + ' ›'));
  }

  // 預計哪天寄（團主選的）：今天要寄、過期的寫清楚
  function shipOn(g) {
    const d = dayOf(g);
    if (!d || g.done) return '';
    const n = GB.ship.gap(GB.ship.today(), d);
    return '📅 ' + GB.ship.text(d) + (n === 0 ? '今天要寄出' : n === 1 ? '明天要寄出' : n < 0 ? '要寄，晚了 ' + -n + ' 天' : '寄出');
  }

  function batchButton(g) {
    const t = nextTab(g);
    const pill = g.done ? h('span', { class: 'pill st st-send' }, '✓ 已寄出')
      : g.next === 'wait' ? h('span', { class: 'pill ' + (g.lab ? 'red' : 'gray') }, waitFor(g)[0])
        : h('span', { class: 'pill st ' + ST[t] }, '下一步：' + NAME[t]);
    return h('button', { class: 'card sp-batch' + (g.done ? ' dim' : ''), type: 'button', onclick: () => go(g.b, t, true) },
      h('div', { class: 'row' },
        h('div', { class: 'b-id' }, g.b),
        h('div', { class: 'grow' }, h('b', null, pname(g.b.charAt(0))), h('div', { class: 'fine' }, '第 ' + g.b.slice(1) + ' 批・' + g.n + ' 個包裹'), shipOn(g) ? h('div', { class: 'b' }, shipOn(g)) : null),
        pill),
      g.gone.length ? h('div', { class: 'warn-box' }, '⚠ ' + g.gone.length + ' 筆取消了，不要寄') : null,
      g.hold.length ? h('div', { class: 'warn-box' }, '⚠ ' + g.hold.length + ' 筆先不要寄') : null,
      g.lab && !g.done ? GB.labelBar(g.lab, true) : null,
      bar(g.n, g.packed, '包好', 'st-pack'),
      bar(g.n, g.labeled, '貼好', 'st-label'));
  }

  // ============ 一批：包貨／貼單／交寄 ============
  function renderBatch(g) {
    root.appendChild(h('div', { class: 'row', style: 'margin-bottom:4px' },
      h('button', { class: 'btn ghost sm', onclick: () => go('', '', true) }, '‹ 所有批次'),
      h('span', { class: 'grow' }),
      S.isAdmin ? h('a', { class: 'btn sm', href: ADMIN_URL }, '回團主後台') : null));
    root.appendChild(h('div', { class: 'sp-head' },
      h('div', { class: 'b-id big' }, g.b),
      h('div', { class: 'grow' }, h('h1', { class: 'sp-h1' }, pname(g.b.charAt(0))), h('div', { class: 'fine' }, '第 ' + g.b.slice(1) + ' 批・' + g.n + ' 個包裹'), shipOn(g) ? h('div', { class: 'b' }, shipOn(g)) : null)));
    if (g.gone.length) {
      root.appendChild(h('div', { class: 'warn-box big' }, '⚠ 這幾筆取消了，包裹拿出來，不要寄：',
        h('div', null, g.gone.map((x) => h('b', { class: 'mono' }, seqLabel(x) + ' ' + writeText(x) + '　')))));
    }
    if (g.hold.length) {
      root.appendChild(h('div', { class: 'warn-box big' }, '⚠ 這 ' + g.hold.length + ' 包先不寄，拿出來放旁邊：',
        Array.from(new Set(g.hold.map((x) => x.hold))).map((why) => h('div', { class: 'wb-l' }, why + '：',
          g.hold.filter((x) => x.hold === why).map((x) => h('b', { class: 'mono' }, seqLabel(x) + ' ' + writeText(x) + '　'))))));
    }
    if (g.lab && !g.done) root.appendChild(GB.labelBar(g.lab, true));
    if (!g.n) return; // 整批都先不寄
    // 309 步驟進度條：完成的打勾，現在這步放大，連接線填到做完的地方
    const ok = { pack: g.packed === g.n, label: g.labeled === g.n, send: g.done };
    const p = ok.label || ok.send ? 1 : ok.pack ? 0.5 : 0;
    const cnt = { pack: g.packed + '/' + g.n, label: g.labeled + '/' + g.n, send: g.done ? '✓' : g.shipped + '/' + g.n };
    const step = root.appendChild(h('div', { class: 'stepper', role: 'tablist', style: '--p:' + p },
      TABS.map((k) => h('button', {
        class: ST[k] + (S.tab === k ? ' on' : '') + (ok[k] ? ' ok' : ''), role: 'tab', 'aria-selected': String(S.tab === k), type: 'button',
        onclick: () => { if (S.tab !== k) go(g.b, k, false); },
      }, h('span', { class: 'dot' }, icon(ICON[k])), h('span', { class: 't' }, (TABS.indexOf(k) + 1) + ' ' + NAME[k]), h('span', { class: 'c' }, cnt[k])))));
    view = { sig: S.tab === 'pack' ? signOf(g) : signAll(), draws: [(x) => { const c = step.querySelector('.st-pack .c'); if (c) c.textContent = x.packed + '/' + x.n; }] };
    ({ pack: viewPack, label: viewLabel, send: viewSend })[S.tab](g);
  }

  function tip(k, key, title, sub) {
    return h('div', { class: 'sp-tip ' + ST[k] }, icon(ICON[k], GB.once(key).trim()), h('div', null, h('b', null, title), h('span', null, sub)));
  }

  /** count＝數字變了要重算的（包貨畫面只改數字，不整頁重畫） */
  function todoToggle(left, label, count) {
    const cb = h('input', { type: 'checkbox', checked: S.todoOnly, onchange: () => { S.todoOnly = cb.checked; stay.clear(); GB.ls.set(TODO_KEY, cb.checked ? '1' : '0'); render(); } });
    const say = h('span', null, label + '（還有 ' + left + ' 個）');
    const el = h('label', { class: 'sp-toggle' }, cb, say);
    if (count) el.redraw = (g) => { say.textContent = label + '（還有 ' + count(g) + ' 個）'; };
    return el;
  }

  function allDone(k, g, text, nextK) {
    return h('div', { class: 'card sp-done ' + ST[nextK || k] },
      GB.doneMark(GB.once('dm-' + g.b + k)),
      h('div', { class: 'big' }, text),
      h('p', { class: 'fine' }, k === 'pack' ? '按錯了？打開下面的「按錯了，要改數量」' : '按錯了？把上面「只看還沒…」的勾拿掉，再按一次那個人的 ✓ 就能取消'),
      nextK ? h('button', { class: 'btn big full st cue' + GB.once('cue-' + g.b + nextK), onclick: () => go(g.b, nextK, false) }, '下一步：' + NAME[nextK] + ' ›') : null);
  }

  // ---------- ① 包貨 ----------
  function viewPack(g) {
    const piles = GB.pile.group(g.live);
    // 只剩最後包的：那一堆每包都不同、要寫序號，這段說明就不對了
    if (piles.some((p) => p.key !== GB.pile.LAST && p.items.some((x) => !x.packed))) root.appendChild(tip('pack', 'tip-pack-' + g.b, '一堆一堆包：同一堆的包裹都一樣', '不用寫名字，同一堆放在一起，旁邊放張紙寫堆名（例：' + (piles[0] ? piles[0].name : '一組20條 ×1') + '）。整堆包完按「全部包好」；只包一部分，就改「一共包好幾個」'));
    if (g.n && g.packed === g.n) {
      const box = allDone('pack', g, g.n + ' 個都包好了！', g.next === 'wait' ? null : 'label');
      const note = box.appendChild(h('div', { class: 'pile-save', role: 'status' }));
      const say = () => { note.textContent = !dirty() ? '' : fails ? '⚠ 還沒存到，會自己再存，先不要關掉網頁' : '儲存中…'; note.classList.toggle('bad', fails > 0); };
      say();
      view.draws.push(say);
      root.appendChild(box);
      if (g.next === 'wait') root.appendChild(waitCard(g, '現在'));
      const fix = h('details', { class: 'more' }, h('summary', null, '按錯了，要改數量'));
      piles.forEach((p) => { if (p.key === GB.pile.LAST) lastPile(g, p, false, fix); else { stay.add(p.key); fix.appendChild(pileCard(g.b, p, '')); } });
      root.appendChild(fix);
      return;
    }
    const togg = root.appendChild(todoToggle(leftPiles(g), '只看還沒包好的堆', leftPiles));
    let cued = false;
    piles.forEach((p) => {
      if (p.key === GB.pile.LAST) return lastPile(g, p, !cued);
      const left = p.items.some((x) => !x.packed);
      if (left) stay.add(p.key);
      if (S.todoOnly && !left && !stay.has(p.key)) return;
      const cue = left && !cued ? ' cue' + GB.once('cue-pile-' + g.b) : '';
      if (left) cued = true;
      root.appendChild(pileCard(g.b, p, cue));
    });
    view.draws.push((x) => togg.redraw(x));
  }
  const leftPiles = (g) => GB.pile.group(g.live).filter((p) => p.items.some((x) => !x.packed)).length;

  // ---------- 一堆一堆記：按了畫面馬上變，背景再一次存好幾個（後端存一次要好幾秒，不能一個等一個）----------
  const want = new Map(); // 還沒送出去的：訂單 → { on: 要改成, from: 原本 }
  let flying = new Map(); // 正在存的：訂單 → 要改成
  let flight = null; // 正在存的那一次
  let timer = 0;
  let since = 0; // 最早一個還沒送的是什麼時候按的
  let fails = 0; // 連續幾次沒存到（網路不穩、後端在忙）：不用重按，會自己再存
  let saves = 0; // 存好幾次了：拿清單的途中有存好的，那份清單就是舊的
  const stay = new Set(); // 打開這一頁之後才包好的堆：先留在原地，不然下一堆會跳上來，連按兩下就按到別堆
  let view = { sig: '', draws: [] }; // 包貨畫面：只有數字變的時候，只改數字，不整頁重畫（重畫的那一下會按不到）

  const dirty = () => want.size > 0 || flying.size > 0;
  GB.page.unsaved = () => (dirty() ? '剛剛記的數量還沒存好。' : '');
  function dropMarks() { want.clear(); flying = new Map(); flight = null; clearTimeout(timer); since = 0; fails = 0; stay.clear(); }

  function put(id, on) {
    const x = S.items.find((y) => y.orderId === id);
    if (!x || x.packed === on) return false;
    const from = want.has(id) ? want.get(id).from : x.packed;
    x.packed = on;
    if (on === from) want.delete(id); else want.set(id, { on, from });
    return true;
  }
  /** 把這幾包改成包好（或還沒包）。now＝馬上存；不然等他停手一下，連按好幾下只存一次 */
  function putAll(ids, on, now) {
    const done = ids.filter((id) => put(id, on));
    if (!since) since = Date.now();
    clearTimeout(timer);
    if (now || Date.now() - since > 3000) flush(); else timer = setTimeout(flush, 700);
    paint();
    return done;
  }
  function flush() {
    clearTimeout(timer);
    if (flight) return flight; // 存完會接著存下一次
    if (!want.size) { since = 0; return Promise.resolve(); }
    return (flight = save().finally(() => { flight = null; if (want.size && !fails) flush(); }));
  }
  async function save() {
    const on = want.values().next().value.on;
    const xs = S.items.filter((x) => want.has(x.orderId) && want.get(x.orderId).on === on).slice(0, 200);
    if (!xs.length) { want.clear(); return; }
    const mine = flying = new Map(xs.map((x) => [x.orderId, on]));
    xs.forEach((x) => want.delete(x.orderId));
    since = want.size ? Date.now() : 0;
    const again = fails > 0;
    paint();
    let res;
    try {
      res = await GB.api('shipMark', { what: 'packed', on, items: xs.map((x) => ({ orderId: x.orderId, batch: x.batch, variant: x.variant, qty: x.qty })) });
    } catch (e) {
      if (mine !== flying) return; // 回到登入頁了（登入過期時 GB.api 不會回答，由 GB.page.expired 處理）
      flying = new Map();
      if (!e.code || e.code === 'BUSY' || e.code === 'SERVER') { // 還是照他按的顯示，等一下自己再存
        xs.forEach((x) => { want.set(x.orderId, { on: want.has(x.orderId) ? want.get(x.orderId).on : on, from: null }); }); // from 空的＝不知道後端存了沒，一定要再送一次
        since = Date.now();
        if (!fails++) toast('還沒存到：' + e.message + '。不用重按，會自己再存', true);
        clearTimeout(timer);
        timer = setTimeout(flush, Math.min(30, 5 * fails) * 1000);
        paint();
        return;
      }
      want.forEach((w, id) => { const x = S.items.find((y) => y.orderId === id); if (x && w.from !== null) x.packed = w.from; });
      xs.forEach((x) => { const y = S.items.find((z) => z.orderId === x.orderId); if (y) y.packed = !on; });
      want.clear(); since = 0; fails = 0;
      if (e.code === 'FORBIDDEN') { showNoAccess(); return; }
      render();
      toast(e.message + '（沒存到，再按一次）', true);
      load(true); // 上面是用猜的改回去，換成後端真正的數字
      return;
    }
    if (mine !== flying) return;
    flying = new Map(); fails = 0; saves++;
    const got = new Set(res.items.map((x) => x.orderId));
    const names = new Map(xs.map((x) => [x.orderId, seqLabel(x) + ' ' + writeText(x)]));
    S.items = S.items.filter((x) => !names.has(x.orderId) || got.has(x.orderId)); // 找不到的、被合進別包的
    res.items.forEach((x) => { if (x.batch) setItem(x); else S.items = S.items.filter((y) => y.orderId !== x.orderId); });
    overlay();
    paint();
    if (res.skipped.length) toast(res.skipped.slice(0, 3).map((x) => (names.get(x.orderId) || x.orderId) + '：' + x.reason).join('；') + (res.skipped.length > 3 ? '…等 ' + res.skipped.length + ' 包' : '') + '（沒有記）', true);
    else if (on && res.already && !again) toast('有人也在記這一批，數字換成最新的了，數一下對不對', true);
    if (res.skipped.length || (on && res.already && !again)) load(true);
  }
  /** 拿到新的清單後：還沒存好的，照他按的顯示 */
  function overlay() {
    want.forEach((w, id) => {
      const x = S.items.find((y) => y.orderId === id);
      if (!x) { want.delete(id); return; }
      w.from = flying.has(id) ? flying.get(id) : x.packed;
      if (w.on === w.from) want.delete(id); else x.packed = w.on;
    });
    flying.forEach((on, id) => { if (want.has(id)) return; const x = S.items.find((y) => y.orderId === id); if (x) x.packed = on; });
  }
  /** 等都存好（交寄前）。false＝現在存不到 */
  async function settled() {
    while (dirty()) { await flush(); if (fails) return false; }
    return true;
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); }); // 切去別的地方：馬上存
  window.addEventListener('beforeunload', (e) => { if (dirty()) { flush(); e.preventDefault(); e.returnValue = ''; } });

  const signOf = (g) => JSON.stringify([g.b, S.tab, S.todoOnly, g.packed === g.n, g.next, g.gone.length, g.hold.length,
    GB.pile.group(g.live).map((p) => [p.key, p.items.map((x) => x.orderId + (p.key === GB.pile.LAST ? x.packed : ''))])]);
  // 「所有批次」和交寄頁：看得到的數字都沒變，就不重畫
  const signAll = () => JSON.stringify([S.batch, S.tab, groups().map((g) => [g.b, g.n, g.packed, g.labeled, g.shipped, g.withNo, g.next, g.hold.length, g.gone.length])]);
  function paint() {
    const g = !first && S.batch ? groups().find((x) => x.b === S.batch) : null;
    if (g && S.tab === 'label') { view.draws.forEach((f) => f(g)); return; } // 正在打末 3 碼，重畫會打斷
    if (g && S.tab === 'pack' ? view.sig !== signOf(g) : view.sig !== signAll()) { render(); return; }
    if (g) view.draws.forEach((f) => f(g));
  }

  /** 一堆的卡片：全部包好，或記一共包好幾個 */
  function pileCard(b, p0, cue) {
    const key = p0.key, name = p0.name, n = p0.items.length;
    const cur = () => { const g = groups().find((x) => x.b === b); return ((g && GB.pile.group(g.live).find((p) => p.key === key)) || { items: [] }).items; };
    const count = (xs) => xs.filter((x) => x.packed).length;
    /** 改成一共包好 k 個 */
    const setTo = (k, now) => {
      const xs = cur();
      const d = k - count(xs);
      const ids = (d > 0 ? xs.filter((x) => !x.packed).slice(0, d) : d < 0 ? xs.filter((x) => x.packed).slice(d) : []).map((x) => x.orderId);
      return putAll(ids, d > 0, now);
    };
    const tell = (ids) => toast(name + ' 包好 ' + count(cur()) + ' / ' + n, false, ids.length ? { label: '復原', fn: () => putAll(ids, false, true) } : null);
    const all = h('button', { class: 'btn big st' + cue, type: 'button', onclick: () => { const ids = setTo(n, true); if (ids.length) tell(ids); } });
    const less = h('button', { class: 'btn', type: 'button', 'aria-label': name + ' 少算一個', onclick: () => setTo(Math.max(0, count(cur()) - 1)) }, '−');
    const more = h('button', { class: 'btn', type: 'button', 'aria-label': name + ' 多包好一個', onclick: () => setTo(Math.min(n, count(cur()) + 1)) }, '＋');
    let typing = false;
    const input = h('input', {
      type: 'number', inputmode: 'numeric', min: '0', max: String(n), step: '1', autocomplete: 'off', enterkeyhint: 'done', 'aria-label': name + ' 一共包好幾個',
      onfocus: () => input.select(), oninput: () => { typing = true; }, onblur: () => { typing = false; draw(); }, onkeydown: (e) => { if (e.key === 'Enter') input.blur(); },
      onchange: async () => {
        const v = String(input.value).trim();
        const k = count(cur());
        typing = false;
        if (!/^\d+$/.test(v) || Number(v) > n) { draw(); toast(/^\d+$/.test(v) ? '這堆只有 ' + n + ' 個' : '請填 0 到 ' + n + ' 的數字', true); return; }
        if (Number(v) < k && !(await GB.ask(name + ' 現在記了 ' + k + ' 個，要改成一共 ' + Number(v) + ' 個嗎？\n這裡填的是一共包好幾個，不是這次包了幾個。', '改成 ' + Number(v) + ' 個', false, false, '不用'))) { draw(); return; }
        const up = Number(v) > k;
        const ids = setTo(Number(v), true);
        if (ids.length) tell(up ? ids : []);
      },
    });
    const small = h('small'), cnt = h('span'), fill = h('div', { class: 'sp-fill' }), who = h('div', { class: 'pile-who' });
    const cntBox = h('div', { class: 'pile-cnt' }, cnt, h('small', null, ' / ' + n));
    const note = h('div', { class: 'pile-save', role: 'status' });
    let saw = false; // 這張卡片有存過東西
    const num = h('div', { class: 'pile-num' }, h('span', null, '一共包好'), less, input, more, h('span', null, '個'));
    const card = h('div', { class: 'card pile-card st-pack' },
      h('div', { class: 'pile-name' }, small, name), cntBox, h('div', { class: 'sp-track' }, fill),
      h('div', { class: 'pile-btns' }, all),
      num,
      note, h('details', null, h('summary', null, '這堆是誰的（' + n + '）'), who));
    function draw() {
      const xs = cur();
      const k = count(xs);
      card.classList.toggle('done', k === n);
      small.textContent = k === n ? '✓ 這堆包好了' : n === 1 ? '這堆只有 1 個' : '這堆 ' + n + ' 個都一樣';
      cnt.textContent = String(k);
      cntBox.setAttribute('aria-label', '包好 ' + k + ' 個，共 ' + n + ' 個');
      fill.style.cssText = 'background:var(--st);width:' + Math.round((k / n) * 100) + '%';
      all.disabled = k === n;
      all.textContent = k === n ? '✓ 全部包好了' : n === 1 ? '✓ 包好了' : '✓ 全部包好（' + (k ? '還有 ' : '') + (n - k) + ' 個）';
      num.style.display = n === 1 && !k ? 'none' : ''; // 只有 1 個的：包好了才需要能改回來
      less.disabled = k === 0;
      more.disabled = k === n;
      if (!typing) input.value = String(k);
      const busy = xs.some((x) => want.has(x.orderId) || flying.has(x.orderId));
      saw = saw || busy;
      note.textContent = busy ? (fails ? '⚠ 還沒存到，會自己再存，先不要關掉網頁' : '儲存中…') : saw ? '✓ 存好了' : '';
      note.classList.toggle('bad', busy && fails > 0);
      clear(who);
      xs.forEach((x) => who.appendChild(h('span', { class: x.packed ? 'done' : '' }, seqLabel(x) + ' ' + GB.maskName(x.name))));
    }
    draw();
    view.draws.push(draw);
    return card;
  }

  // 最後包：多匯的錢要放進包裹，或同一個人兩筆裝一包。每包都不同，一包一包勾，外面要寫序號，貼單時才認得出來
  function lastPile(g, p, now, box) { // box＝放在哪裡（沒給＝畫面上）
    const money = p.items.reduce((a, x) => a + x.refund, 0);
    const two = p.items.some((x) => inPack(x).length > 1);
    const ask = p.items.filter((x) => GB.pile.noMoney(x) && !x.packed).length; // 團主備註寫了多匯，還沒填放多少
    const doIt = (x) => (GB.pile.noMoney(x) ? '問過團主，包好了' : x.refund && inPack(x).length > 1 ? '東西和錢放好，包好了' : x.refund ? '錢放好，包好了' : inPack(x).length + ' 樣都放好，包好了');
    const left = p.items.filter((x) => !x.packed);
    (box || root).appendChild(h('div', { class: 'card rf-card st-pack' },
      h('div', { class: 'pile-name' }, h('small', null, left.length ? (now ? '最後包這一堆' : '上面的先包，最後再包這一堆') : '✓ 這堆包好了'), '最後包的 ' + p.items.length + ' 包'),
      h('p', { class: 'rf-sum' }, money ? ['要準備退款 ', h('b', null, GB.money(money)), '。'] : null, two ? '寫「裝一包」的，全部放進同一包。' : null, ask ? h('b', null, '有 ' + ask + ' 包多匯，團主還沒填放多少錢，先問他再封。') : null, '放好再封，外面寫序號。'),
      p.items.filter((x) => box || !S.todoOnly || !x.packed).map((x) => h('div', { class: 'rf-row' + (x.packed ? ' done' : '') },
        h('div', { class: 'grow' }, h('b', { class: 'mono' }, seqLabel(x)), ' ' + writeText(x), inPack(x).length > 1 ? h('div', { class: 'rf-two' }, h('small', null, inPack(x).length + ' 筆裝一包'), inPack(x).map((y) => h('div', null, GB.pile.one(y)))) : h('div', { class: 'fine' }, GB.pile.item(x))),
        x.refund ? h('div', { class: 'rf-amt' }, h('small', null, '放'), GB.money(x.refund)) : GB.pile.noMoney(x) ? h('div', { class: 'rf-amt' }, h('small', null, '多匯'), '問團主') : null,
        x.packed ? h('button', { class: 'btn', type: 'button', 'aria-label': seqLabel(x) + ' 包好了，按一下取消', onclick: (e) => mark(x, 'packed', false, e.currentTarget) }, '✓ 包好了')
          : h('button', { class: 'btn st' + (now && x === left[0] ? ' cue' + GB.once('cue-pile-' + g.b) : ''), type: 'button', onclick: (e) => mark(x, 'packed', true, e.currentTarget, { msg: () => seqLabel(x) + ' 包好了' + (x.refund ? '，放了 ' + GB.money(x.refund) : '') }) }, doIt(x))))));
  }

  function chk(x, what, on) {
    const blocked = what === 'labeled' && !x.shipNo;
    return h('button', {
      class: 'chk' + (on ? ' on' : ''), type: 'button', disabled: blocked,
      'aria-label': seqLabel(x) + (on ? ' 已' : ' ') + (what === 'packed' ? '包好' : '貼好') + (on ? '，按一下取消' : ''),
      onclick: (e) => mark(x, what, !on, e.currentTarget),
    }, on ? '✓' : h('span', { class: 'lbl' }, what === 'packed' ? '包好' : '貼好'));
  }

  async function mark(x, what, on, btn, o = {}) {
    if (!on && !o.noAsk && !(await GB.ask(seqLabel(x) + ' ' + writeText(x) + '\n取消「' + (what === 'packed' ? '包好了' : '貼好了') + '」？', '取消勾選', false, false, '不用'))) return;
    const li = btn.closest('.sp-li');
    btn.disabled = true;
    btn.classList.remove('jelly'); void btn.offsetWidth; btn.classList.add('jelly');
    if (on && li) li.classList.add('filling');
    const t0 = Date.now();
    try {
      const res = await GB.api('shipMark', { orderId: x.orderId, what, on, refund: x.refund });
      setItem(res.item);
      await new Promise((r) => setTimeout(r, Math.max(0, 480 - (Date.now() - t0)))); // 讓底色刷完再換畫面
      if (on && what === 'labeled') S.q = '';
      render();
      if (on && what === 'labeled') { const s = root.querySelector('.sp-search input'); if (s) s.focus({ preventScroll: true }); }
      toast(o.msg ? o.msg(on) : seqLabel(x) + (on ? (what === 'packed' ? ' 包好了' : ' 貼好了') : ' 已取消勾選'), false, on ? {
        label: '復原', fn: async () => { try { setItem((await GB.api('shipMark', { orderId: x.orderId, what, on: false })).item); render(); } catch (e) { toast(e.message, true); } },
      } : null);
    } catch (e) {
      btn.disabled = false;
      if (li) li.classList.remove('filling');
      toast(e.message + '（沒存到，再按一次）', true);
      if (e.code === 'STATE') load(true); // 團主剛改過：換成最新的
    }
  }

  // ---------- ② 貼單 ----------
  function viewLabel(g) {
    if (!g.done && (!g.withNo || g.print)) { root.appendChild(waitCard(g, '還不能貼單')); return; }
    const twin = twins(g);
    root.appendChild(tip('label', 'tip-label-' + g.b, '拿一張標籤，打上面的手機末 3 碼', '看要去哪一堆拿 → 從那堆拿一個貼上 → 按 ✓。找不到或有兩個的，先放旁邊，不要猜。'));
    root.appendChild(h('div', { class: 'pile-left st-label', 'aria-label': '每一堆還剩幾個沒貼' }, GB.pile.group(g.live).map((p) => {
      const r = p.items.filter((x) => !stuckOn(x)).length;
      return h('span', { class: r ? '' : 'ok' }, p.name + (r ? ' 剩 ' + r : ' ✓'));
    })));
    if (g.withNo < g.n) root.appendChild(h('div', { class: 'warn-box' }, '還有 ' + (g.n - g.withNo) + ' 筆沒有寄件編號：請團主再匯入一次好賣+訂單檔'));
    const out = h('div');
    const input = h('input', {
      type: 'search', inputmode: 'numeric', placeholder: '標籤上的手機末 3 碼', value: S.q, 'aria-label': '找標籤', autocomplete: 'off', enterkeyhint: 'search',
      oninput: (e) => { S.q = e.target.value; drawLabel(g, twin, out); },
    });
    root.appendChild(h('label', { class: 'search sp-search' }, '🔍', input,
      h('button', { class: 'x', 'aria-label': '清除', onclick: (e) => { e.preventDefault(); S.q = ''; input.value = ''; drawLabel(g, twin, out); input.focus(); } }, '✕')));
    root.appendChild(todoToggle(g.n - g.labeled, '只看還沒貼的'));
    root.appendChild(out);
    drawLabel(g, twin, out);
  }

  function drawLabel(g, twin, out) {
    clear(out);
    const q = S.q.trim().toLowerCase();
    let rows = g.live.filter((x) => !S.todoOnly || !stuckOn(x));
    if (q) {
      rows = g.live.filter((x) => (/^\d{3}$/.test(q) ? x.last3 === q : [x.name, x.last3, x.haomaiNo, x.shipNo, storeName(x), seqLabel(x), GB.pile.name(x)].join(' ').toLowerCase().includes(q)));
      const off = /^\d{3}$/.test(q) ? g.hold.filter((x) => x.last3 === q) : [];
      if (off.length) out.appendChild(h('div', { class: 'warn-box' }, '⚠ ' + off.map((x) => seqLabel(x) + ' ' + (x.name || '') + (x.haomaiNo ? '（訂單 ' + x.haomaiNo + '）' : '')).join('、') + ' 先不寄，標籤和包裹都放旁邊'));
      if (!rows.length && off.length) return;
      if (!rows.length) { out.appendChild(h('div', { class: 'card done-state' }, h('div', { class: 'big' }, '這批找不到「' + S.q + '」'), h('p', { class: 'fine' }, '可能是別批的標籤，先放旁邊，問團主'))); return; }
      if (rows.length > 1) out.appendChild(h('div', { class: 'warn-box' }, '有 ' + rows.length + ' 個符合：對一下標籤上的姓名、店名或訂單編號'));
    } else if (!rows.length && g.labeled === g.n) {
      out.appendChild(allDone('label', g, g.n + ' 張都貼好了！', 'send'));
      return;
    }
    // 沒打字的時候＝貼單對照表：依手機末 3 碼排，跟手上的標籤一樣好找
    if (!q) rows = rows.slice().sort((a, b) => String(a.last3).localeCompare(String(b.last3)) || a.seq - b.seq);
    const list = h('div', { class: 'sp-list st-label' });
    rows.forEach((x) => list.appendChild(h('div', { class: 'sp-li' + (x.labeled ? ' done' : '') },
      h('div', { class: 'l3' }, h('small', null, '末3碼'), x.last3 || '—'),
      h('div', { class: 'main' },
        h('div', null, h('b', { style: 'font-size:18px' }, x.name || '（沒填姓名）')),
        h('div', { class: 'pile-go' }, '去 ', h('b', null, GB.pile.name(x)), GB.pile.last(x) ? [' 那堆拿寫 ', h('b', { class: 'mono' }, seqLabel(x)), ' 的'] : ' 那堆拿一個'),
        h('div', { class: 'sub' }, h('span', null, '📍 ' + (storeName(x) || '—')), x.haomaiNo ? h('span', { class: 'mono' }, '訂單 ' + x.haomaiNo) : null)),
      chk(x, 'labeled', x.labeled),
      twin(x) ? h('div', { class: 'twin' }, '⚠ 同名又同末 3 碼、但在不同堆：看標籤上的店名和訂單編號') : null)));
    out.appendChild(list);
  }

  // ---------- ③ 交寄 ----------
  function viewSend(g) {
    const ok = g.packed === g.n && g.labeled === g.n;
    if (g.done) {
      root.appendChild(h('div', { class: 'card sp-done st-send' }, GB.doneMark(GB.once('dm-' + g.b + 'sent')),
        h('div', { class: 'big' }, '這批寄出了'), h('p', { class: 'fine' }, '消費者會看到「已出貨」，等全家簡訊取貨'),
        h('button', { class: 'btn ghost sm', onclick: () => unship(g) }, '按錯了，改回還沒寄')));
      return;
    }
    root.appendChild(tip('send', 'tip-send-' + g.b, '三個數字一樣，才拿去全家寄', '滿 50 件可以申請全家「收貨通」免費到府收'));
    root.appendChild(h('div', { class: 'card sp-count' + (ok ? ' ok' : ' bad') },
      h('div', { class: 'sp-nums' },
        h('div', null, h('b', null, g.n), h('span', null, '應寄包裹')),
        h('div', null, h('b', null, g.packed), h('span', null, '包好')),
        h('div', null, h('b', null, g.labeled), h('span', null, '貼好'))),
      h('p', { class: 'sp-rule' }, ok ? '✓ 一樣，可以寄了' : '✋ 不一樣，先不要寄。看下面是哪一堆不對'),
      h('table', { class: 'pile-table' },
        h('tr', null, h('td', null, '每一堆'), h('td', { class: 'num' }, '應寄'), h('td', { class: 'num' }, '包好'), h('td', { class: 'num' }, '貼好')),
        GB.pile.group(g.live).map((p) => {
          const n = p.items.length, pk = p.items.filter((x) => x.packed).length, lb = p.items.filter(stuckOn).length;
          return h('tr', { class: pk === n && lb === n ? '' : 'bad' }, h('td', null, p.name), h('td', { class: 'num' }, n), h('td', { class: 'num' }, pk), h('td', { class: 'num' }, lb));
        }))));
    root.appendChild(h('div', { class: 'card st-send' },
      h('ol', { class: 'sp-steps' },
        h('li', null, '再數一次包裹：', h('b', null, g.n), ' 個，手上不能剩標籤'),
        h('li', null, h('b', null, '下午 5 點前'), '拿到全家櫃檯交寄，太晚會晚一天到'),
        h('li', null, '寄完按下面的按鈕')),
      h('button', { class: 'btn big full ' + (ok ? 'st cue' + GB.once('cue-send-' + g.b) : 'ghost'), disabled: !g.withNo, onclick: () => send(g) }, ok ? '✓ 這批都交寄了' : '數字還不一樣（確定都寄了才按）'),
      !g.withNo ? h('p', { class: 'fine' }, '還沒有寄件編號，不能寄') : null));
  }

  async function send(g) {
    if (dirty()) {
      if (!(await settled())) { GB.tell('包好的數量還沒存到。等網路好了、自動存好，再按「都交寄了」。'); return; }
      g = groups().find((x) => x.b === g.b);
      if (!g || S.tab !== 'send') return;
    }
    const lines = ['第 ' + g.b + ' 批 ' + g.n + ' 個包裹都交寄了？', '包好 ' + g.packed + ' / ' + g.n + '・貼好 ' + g.labeled + ' / ' + g.n];
    if (g.labeled < g.n) lines.push('⚠ 還有 ' + (g.n - g.labeled) + ' 個沒勾「貼好」');
    if (g.hold.length) lines.push('⚠ ' + g.hold.length + ' 包先不寄，不要一起拿去：' + g.hold.map((x) => seqLabel(x) + ' ' + writeText(x)).join('、'));
    if (g.lab && g.lab.over) lines.push('⚠ 標籤' + g.lab.until + ' 過期了，要重印才寄得出去');
    lines.push('按了之後，消費者會看到「已出貨」。');
    const x0 = g.live.find((x) => x.shipOn && x.shipStatus !== '已出貨');
    const day = await GB.askSent(lines, x0 ? { ship: x0.shipOn, arrive: x0.arrive } : null);
    if (!day) return;
    try {
      const res = await GB.api('shipBatch', { batch: g.b, sentOn: day });
      res.items.forEach(setItem);
      render();
      const ids = res.items.map((x) => x.orderId);
      toast('第 ' + g.b + ' 批 ' + res.count + ' 個已出貨' + (res.skipped.length ? '；' + res.skipped.length + ' 個沒改：' + res.skipped[0].reason : ''), !!res.skipped.length, res.count ? {
        label: '復原', fn: () => unship(g, ids),
      } : null);
    } catch (e) { toast(e.message, true); }
  }

  async function unship(g, ids) {
    ids = ids || g.live.filter((x) => x.shipStatus === '已出貨').map((x) => x.orderId);
    if (!ids.length) return;
    try {
      const res = await GB.api('shipBatch', { batch: g.b, orderIds: ids, undo: true });
      res.items.forEach(setItem);
      render();
      toast('已改回還沒寄');
    } catch (e) { toast(e.message, true); }
  }

  // ============ 啟動 ============
  $('#reloadBtn').addEventListener('click', () => { stay.clear(); if (fails) flush(); load(true); });
  $('#logoutBtn').addEventListener('click', () => { flush(); GB.signOut(); }); // 還沒送的先送，GB.signOut 會問要不要等
  if (GB.getToken()) load(); else { const note = GB.signInNote(); showSignIn(note, note && lost); }
})();
