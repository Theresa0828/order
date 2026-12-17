// 出貨幫手頁：選一批 → ① 照序號包貨 → ② 照標籤貼單 → ③ 交寄
// 出貨幫手只拿得到包貨、貼單要用的資料（姓名、手機末 3 碼、品項、門市、好賣+訂單編號、寄件編號），看不到 Email、完整電話和金額
(function () {
  'use strict';
  const { h, clear, toast } = window.GB;
  const $ = (s) => document.querySelector(s);

  if (GB.handleInAppBrowser()) return;
  GB.mockBanner();
  $('#brand').prepend(GB.drop());

  const params = new URLSearchParams(location.search);
  const S = {
    items: [], products: [], isAdmin: false,
    batch: (params.get('b') || '').toUpperCase(),
    tab: ({ label: 'label', send: 'send' })[params.get('t')] || 'pack',
    q: '', todoOnly: true,
  };
  const root = $('#root');
  const ADMIN_URL = 'admin.html';
  const topBtns = (show) => ['#reloadBtn', '#logoutBtn'].forEach((s) => $(s).classList.toggle('hidden', !show));

  const seqLabel = (x) => x.batch + '-' + String(x.seq).padStart(2, '0');
  const pname = (code) => { const p = S.products.find((x) => x.code === code); return p ? p.name : code; };
  const itemText = (x) => [x.variant, x.qty !== '' && x.qty !== undefined ? '×' + x.qty : ''].filter(Boolean).join(' ') || '—';
  // 好賣+帶回來的門市（「店號 店名」）比消費者自己打的準，有就用它
  const storeName = (x) => (x.hmStore ? x.hmStore.split(' ').slice(1).join(' ') : '') || x.storeName || '';

  // ============ 登入與載入 ============
  function showSignIn(msg) {
    topBtns(false);
    clear(root);
    const box = h('div');
    root.appendChild(h('div', { class: 'card signin' },
      GB.drop('drop-big'),
      h('h2', null, '出貨幫手登入'),
      msg ? h('p', { class: 'fine' }, msg) : null,
      box,
      h('p', { class: 'fine', style: 'margin-top:16px' }, '要用團主加進「管理員」名單的 Google 帳號登入')));
    GB.renderSignIn(box, load, {
      mockDefault: 'helper@demo.tw',
      mockSuggestions: [{ label: '出貨幫手 helper@demo.tw', email: 'helper@demo.tw' }, { label: '團主 admin@demo.tw', email: 'admin@demo.tw' }],
    });
  }

  function showNoAccess() {
    topBtns(false);
    clear(root).appendChild(h('div', { class: 'card signin' },
      GB.drop('drop-big'),
      h('h2', null, '這個帳號沒有出貨權限'),
      h('p', { class: 'fine' }, '請團主把你的 Gmail 加進總表「管理員」工作表，D 欄「角色」寫「出貨幫手」。'),
      h('button', { class: 'btn ghost', style: 'margin-top:12px', onclick: () => { GB.signOut(); showSignIn(); } }, '換帳號登入')));
  }

  async function load(keep) {
    if (!keep) clear(root).appendChild(h('div', { class: 'loading' }, h('span', { class: 'spinner' }), '載入中'));
    try {
      const res = await GB.api('shipList');
      S.items = res.items;
      S.products = res.products || [];
      S.isAdmin = !!res.isAdmin;
    } catch (e) {
      if (e.code === 'FORBIDDEN') return showNoAccess();
      if (e.code === 'AUTH') return showSignIn(e.message);
      clear(root).appendChild(h('div', { class: 'card done-state' }, h('div', { class: 'big' }, '載入失敗'), h('p', null, e.message),
        h('button', { class: 'btn go', onclick: () => load() }, '再試一次')));
      return;
    }
    topBtns(true);
    render();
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
  function summary(b, xs) {
    const live = xs.filter((x) => !x.cancelled);
    const c = (fn) => live.filter(fn).length;
    const g = {
      b, xs, live, n: live.length, gone: xs.filter((x) => x.cancelled && x.shipStatus !== '已出貨'),
      packed: c((x) => x.packed), withNo: c((x) => !!x.shipNo), labeled: c((x) => x.labeled), shipped: c((x) => x.shipStatus === '已出貨'),
    };
    g.done = g.n > 0 && g.shipped === g.n;
    g.next = g.done ? '已寄出' : g.packed < g.n ? '包貨' : g.withNo < g.n ? '等團主匯入寄件編號' : g.labeled < g.n ? '貼單' : '交寄';
    return g;
  }
  // 同一批裡「姓名＋末 3 碼」一樣的：標籤上分不出來，一定要看序號和店名
  function twins(g) {
    const k = (x) => x.name + '|' + x.last3;
    const n = new Map();
    g.live.forEach((x) => n.set(k(x), (n.get(k(x)) || 0) + 1));
    return (x) => n.get(k(x)) > 1;
  }

  function render() {
    const gs = groups();
    const g = S.batch ? gs.find((x) => x.b === S.batch) : null;
    clear(root);
    if (S.batch && !g) {
      root.appendChild(h('div', { class: 'card done-state' }, h('div', { class: 'big' }, '找不到第 ' + S.batch + ' 批'),
        h('p', { class: 'fine' }, '可能已經寄出超過 14 天，或團主解散了這一批'),
        h('button', { class: 'btn go', onclick: () => openBatch('') }, '看所有批次')));
      return;
    }
    if (!g) return renderList(gs);
    renderBatch(g);
  }

  function openBatch(b, tab) {
    S.batch = b;
    S.tab = tab || 'pack';
    S.q = '';
    const u = new URL(location.href);
    if (b) u.searchParams.set('b', b); else u.searchParams.delete('b');
    u.searchParams.delete('t');
    history.replaceState(null, '', u.toString());
    render();
    window.scrollTo(0, 0);
  }

  function bar(n, d, label) {
    return h('div', { class: 'sp-bar' },
      h('div', { class: 'sp-bar-t' }, h('span', null, label), h('b', null, d + ' / ' + n)),
      h('div', { class: 'sp-track' }, h('div', { class: 'sp-fill' + (d === n && n ? ' full' : ''), style: 'width:' + (n ? Math.round((d / n) * 100) : 0) + '%' })));
  }

  function renderList(gs) {
    const open = gs.filter((g) => !g.done && g.n);
    const done = gs.filter((g) => g.done);
    root.appendChild(h('h1', { class: 'sp-h1' }, '要出貨的批次'));
    if (S.isAdmin) root.appendChild(h('p', { class: 'fine' }, '你是團主：建立批次、匯出匯入好賣+要回 ', h('a', { href: ADMIN_URL }, '團主後台 ④ 出貨'), '。'));
    if (!open.length) root.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, '現在沒有要包的貨'), h('p', { class: 'fine' }, '團主建立出貨批次後會出現在這裡')));
    open.forEach((g) => root.appendChild(batchButton(g)));
    if (done.length) {
      const d = h('details', { class: 'more' }, h('summary', null, '已寄出（14 天內）' + done.length + ' 批'));
      done.forEach((g) => d.appendChild(batchButton(g)));
      root.appendChild(d);
    }
  }

  function batchButton(g) {
    return h('button', { class: 'card sp-batch' + (g.done ? ' dim' : ''), type: 'button', onclick: () => openBatch(g.b, g.next === '貼單' ? 'label' : g.next === '交寄' || g.done ? 'send' : 'pack') },
      h('div', { class: 'row' },
        h('div', { class: 'b-id' }, g.b),
        h('div', { class: 'grow' }, h('b', null, pname(g.b.charAt(0))), h('div', { class: 'fine' }, '第 ' + g.b.slice(1) + ' 批・' + g.n + ' 個包裹')),
        h('span', { class: 'pill ' + (g.done ? 'green' : g.next === '等團主匯入寄件編號' ? 'gray' : 'o') }, g.done ? '✓ 已寄出' : '下一步：' + g.next)),
      g.gone.length ? h('div', { class: 'warn-box' }, '⚠ ' + g.gone.length + ' 筆取消了，不要寄') : null,
      bar(g.n, g.packed, '包好'),
      bar(g.n, g.labeled, '貼好'));
  }

  // ============ 一批：包貨／貼單／交寄 ============
  function renderBatch(g) {
    root.appendChild(h('button', { class: 'btn ghost sm', onclick: () => openBatch('') }, '‹ 所有批次'));
    root.appendChild(h('div', { class: 'sp-head' },
      h('div', { class: 'b-id big' }, g.b),
      h('div', { class: 'grow' }, h('h1', { class: 'sp-h1' }, pname(g.b.charAt(0))), h('div', { class: 'fine' }, '第 ' + g.b.slice(1) + ' 批・' + g.n + ' 個包裹'))));
    if (g.gone.length) {
      root.appendChild(h('div', { class: 'warn-box big' }, '⚠ 這幾筆取消了，包裹拿出來，不要寄：',
        h('div', null, g.gone.map((x) => h('b', { class: 'mono' }, seqLabel(x) + ' ' + x.name + '　')))));
    }
    const tab = (k, n, t, c) => h('button', { class: 'step' + (S.tab === k ? ' on' : ''), role: 'tab', 'aria-selected': String(S.tab === k), onclick: () => { S.tab = k; S.q = ''; render(); } },
      h('div', { class: 'n' }, n), h('div', { class: 't' }, t), h('div', { class: 'c' }, c));
    root.appendChild(h('div', { class: 'steps three', role: 'tablist' },
      tab('pack', '1', '包貨', g.packed + '/' + g.n),
      tab('label', '2', '貼單', g.labeled + '/' + g.n),
      tab('send', '3', '交寄', g.done ? '✓' : g.shipped + '/' + g.n)));
    ({ pack: viewPack, label: viewLabel, send: viewSend })[S.tab](g);
  }

  // ---------- ① 包貨 ----------
  function viewPack(g) {
    const twin = twins(g);
    root.appendChild(h('div', { class: 'card soft-o sp-how' },
      h('ol', null,
        h('li', null, '照序號一個一個包，', h('b', null, '一筆一個包裹'), '（同一個人兩筆＝兩個包裹）'),
        h('li', null, '包裹上用粗筆寫：', h('b', { class: 'mono' }, '序號＋姓名＋末 3 碼'), '，例：', h('b', { class: 'mono' }, g.live[0] ? seqLabel(g.live[0]) + ' ' + g.live[0].name + ' ' + g.live[0].last3 : g.b + '-01 王小明 678')),
        h('li', null, '包好按「包好了」')),
      h('button', { class: 'btn full', onclick: () => printSheet(g, 'pack') }, '🖨 印撿貨單（' + g.n + ' 筆）')));
    const rows = g.live.filter((x) => !S.todoOnly || !x.packed);
    root.appendChild(todoToggle(g.n - g.packed, '只看還沒包的'));
    if (!rows.length) root.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, g.packed === g.n ? g.n + ' 個都包好了！' : '沒有'), g.packed === g.n ? h('button', { class: 'btn go big', onclick: () => { S.tab = 'label'; render(); } }, '下一步：貼單 ›') : null));
    rows.forEach((x) => root.appendChild(itemCard(x, g, {
      twin: twin(x),
      done: x.packed, doneText: '✓ 包好了', btn: '包好了', what: 'packed',
      sub: [h('span', { class: 'sp-item' }, itemText(x))],
    })));
  }

  function todoToggle(left, label) {
    const cb = h('input', { type: 'checkbox', checked: S.todoOnly, onchange: () => { S.todoOnly = cb.checked; render(); } });
    return h('label', { class: 'sp-toggle' }, cb, h('span', null, label + '（還有 ' + left + ' 個）'));
  }

  function itemCard(x, g, o) {
    const blocked = o.what === 'labeled' && !x.shipNo;
    return h('div', { class: 'card sp-row' + (o.done ? ' done' : '') },
      h('div', { class: 'sp-seq mono' }, seqLabel(x)),
      h('div', { class: 'grow' },
        h('div', { class: 'sp-name' }, x.name || '（沒填姓名）', h('span', { class: 'sp-l3 mono' }, '末3碼 ' + (x.last3 || '—'))),
        h('div', { class: 'sp-sub' }, o.sub),
        o.twin ? h('div', { class: 'sp-twin' }, '⚠ 這批還有一個同名、同末 3 碼的，認序號' + (o.what === 'labeled' ? '和店名' : '')) : null),
      h('button', {
        class: 'btn ' + (o.done ? 'sp-on' : 'go') + ' sp-btn', disabled: blocked, type: 'button',
        onclick: (e) => mark(x, o.what, !o.done, e.currentTarget),
      }, o.done ? o.doneText : blocked ? '還沒有寄件編號' : o.btn));
  }

  async function mark(x, what, on, btn) {
    if (!on && !(await GB.ask(seqLabel(x) + ' ' + x.name + '\n取消「' + (what === 'packed' ? '包好了' : '貼好了') + '」？', '取消勾選'))) return;
    btn.disabled = true;
    try {
      const res = await GB.api('shipMark', { orderId: x.orderId, what, on });
      setItem(res.item);
      if (on && what === 'labeled') S.q = '';
      render();
      if (on && what === 'labeled') { const s = root.querySelector('.sp-search input'); if (s) s.focus(); }
      toast(seqLabel(x) + (on ? (what === 'packed' ? ' 包好了' : ' 貼好了') : ' 已取消勾選'), false, on ? {
        label: '復原', fn: async () => { try { setItem((await GB.api('shipMark', { orderId: x.orderId, what, on: false })).item); render(); } catch (e) { toast(e.message, true); } },
      } : null);
    } catch (e) {
      btn.disabled = false;
      toast(e.message, true);
      if (e.code === 'AUTH') showSignIn(e.message);
    }
  }

  // ---------- ② 貼單 ----------
  function viewLabel(g) {
    if (!g.withNo) {
      root.appendChild(h('div', { class: 'card done-state' }, h('div', { class: 'big' }, '還不能貼單'),
        h('p', null, '團主要先在好賣+「取得寄件編號」，再把好賣+訂單檔匯入系統。好了這裡會出現寄件編號。'),
        h('button', { class: 'btn', onclick: () => load(true) }, '⟳ 重新整理')));
      return;
    }
    const twin = twins(g);
    root.appendChild(h('div', { class: 'card soft-b sp-how' },
      h('ol', null,
        h('li', null, '拿一張標籤，看上面的', h('b', null, '手機末 3 碼'), '和', h('b', null, '收件人姓名')),
        h('li', null, '在下面打末 3 碼（或姓名、訂單編號），找到', h('b', null, '序號')),
        h('li', null, '貼在寫著同一個序號的包裹上，按「貼好了」')),
      h('p', { class: 'fine' }, '一張標籤只貼一個包裹。找不到、或有兩個一樣的，先放旁邊，不要猜。'),
      h('button', { class: 'btn full', onclick: () => printSheet(g, 'label') }, '🖨 印貼單對照表（依末 3 碼排）')));
    if (g.withNo < g.n) root.appendChild(h('div', { class: 'warn-box' }, '還有 ' + (g.n - g.withNo) + ' 筆沒有寄件編號：請團主再匯入一次好賣+訂單檔'));
    const input = h('input', {
      type: 'search', placeholder: '標籤上的末 3 碼、姓名或訂單編號', value: S.q, 'aria-label': '找標籤', autocomplete: 'off', enterkeyhint: 'search',
      oninput: (e) => { S.q = e.target.value; drawLabel(g, twin, out); },
    });
    root.appendChild(h('label', { class: 'search sp-search' }, '🔍', input,
      h('button', { class: 'x', 'aria-label': '清除', onclick: (e) => { e.preventDefault(); S.q = ''; input.value = ''; drawLabel(g, twin, out); input.focus(); } }, '✕')));
    root.appendChild(todoToggle(g.n - g.labeled, '只看還沒貼的'));
    const out = h('div');
    root.appendChild(out);
    drawLabel(g, twin, out);
  }

  function drawLabel(g, twin, out) {
    clear(out);
    const q = S.q.trim().toLowerCase();
    let rows = g.live.filter((x) => !S.todoOnly || !x.labeled);
    if (q) {
      rows = g.live.filter((x) => (/^\d{3}$/.test(q) ? x.last3 === q : [x.name, x.last3, x.haomaiNo, x.shipNo, storeName(x), seqLabel(x)].join(' ').toLowerCase().includes(q)));
      if (!rows.length) { out.appendChild(h('div', { class: 'card done-state' }, h('div', { class: 'big' }, '這批找不到「' + S.q + '」'), h('p', { class: 'fine' }, '可能是別批的標籤，先放旁邊'))); return; }
      if (rows.length > 1) out.appendChild(h('div', { class: 'warn-box' }, '有 ' + rows.length + ' 個符合：對一下標籤上的姓名、店名或訂單編號'));
    } else if (!rows.length) {
      out.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, g.labeled === g.n ? g.n + ' 張都貼好了！' : '沒有'),
        g.labeled === g.n ? h('button', { class: 'btn go big', onclick: () => { S.tab = 'send'; render(); } }, '下一步：交寄 ›') : null));
      return;
    }
    rows.forEach((x) => out.appendChild(itemCard(x, g, {
      twin: twin(x),
      done: x.labeled, doneText: '✓ 貼好了', btn: '貼好了', what: 'labeled',
      sub: [h('span', null, '📍 ' + (storeName(x) || '—')), x.haomaiNo ? h('span', { class: 'mono' }, '訂單編號 ' + x.haomaiNo) : null, x.shipNo ? h('span', { class: 'mono' }, '寄件編號 ' + x.shipNo) : null],
    })));
  }

  // ---------- ③ 交寄 ----------
  function viewSend(g) {
    const ok = g.packed === g.n && g.labeled === g.n;
    root.appendChild(h('div', { class: 'card sp-count' + (ok ? ' ok' : g.done ? '' : ' bad') },
      h('div', { class: 'sp-nums' },
        h('div', null, h('b', null, g.n), h('span', null, '應寄包裹')),
        h('div', null, h('b', null, g.packed), h('span', null, '包好')),
        h('div', null, h('b', null, g.labeled), h('span', null, '貼好'))),
      h('p', { class: 'sp-rule' }, ok ? '✓ 三個數字一樣，可以寄了' : '✋ 數字不一樣，先不要寄。回 ① ② 找出是哪一個')));
    if (g.done) {
      root.appendChild(h('div', { class: 'card done-state' }, GB.drop('drop-big'), h('div', { class: 'big' }, '這批寄出了 ✓'), h('p', { class: 'fine' }, '消費者會看到「已出貨」，等全家簡訊取貨'),
        h('button', { class: 'btn ghost sm', onclick: () => unship(g) }, '按錯了，改回還沒寄')));
      return;
    }
    root.appendChild(h('div', { class: 'card' },
      h('ol', { class: 'sp-steps' },
        h('li', null, '再數一次包裹：應該是 ', h('b', null, g.n), ' 個，手上不能剩標籤'),
        h('li', null, '拿到全家櫃檯交寄（滿 50 件可以申請全家「收貨通」免費到府收）'),
        h('li', null, '寄出後按下面的按鈕')),
      h('button', { class: 'btn big full ' + (ok ? 'go' : 'ghost'), disabled: !g.withNo, onclick: () => send(g) }, ok ? '✓ 這批都交寄了' : '數字還不一樣（確定都寄了才按）'),
      !g.withNo ? h('p', { class: 'fine' }, '還沒有寄件編號，不能寄') : null));
  }

  async function send(g) {
    const lines = ['第 ' + g.b + ' 批 ' + g.n + ' 個包裹都交寄了？', '包好 ' + g.packed + ' / ' + g.n + '・貼好 ' + g.labeled + ' / ' + g.n];
    if (g.labeled < g.n) lines.push('⚠ 還有 ' + (g.n - g.labeled) + ' 個沒勾「貼好」');
    lines.push('按了之後，消費者會看到「已出貨，等全家簡訊取貨」。');
    if (!(await GB.ask(lines.join('\n'), '都寄出了'))) return;
    try {
      const res = await GB.api('shipBatch', { batch: g.b });
      res.items.forEach(setItem);
      render();
      const ids = res.items.map((x) => x.orderId);
      toast('第 ' + g.b + ' 批 ' + res.count + ' 個已出貨' + (res.skipped.length ? '；' + res.skipped.length + ' 個沒改：' + res.skipped[0].reason : ''), !!res.skipped.length, {
        label: '復原', fn: () => unship(g, ids),
      });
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

  // ---------- 列印：撿貨單、貼單對照表 ----------
  function printSheet(g, kind) {
    const pack = kind === 'pack';
    const rows = g.live.slice().sort(pack ? (a, b) => a.seq - b.seq : (a, b) => a.last3.localeCompare(b.last3) || a.seq - b.seq);
    const twin = twins(g);
    const head = pack ? ['序號', '姓名', '末3碼', '品項', '包好'] : ['末3碼', '姓名', '序號', '取件門市', '好賣+訂單編號', '貼好'];
    const close = () => { bg.remove(); document.body.classList.remove('printing'); };
    const bg = h('div', { class: 'sheet-bg print-bg', onclick: (e) => { if (e.target === bg) close(); } },
      h('div', { class: 'sheet print-area', role: 'dialog', 'aria-label': pack ? '撿貨單' : '貼單對照表' },
        h('div', { class: 'row no-print' }, h('h2', { class: 'grow' }, pack ? '撿貨單' : '貼單對照表'),
          h('button', { class: 'btn go', onclick: () => { try { window.print(); } catch (e) { toast('這個畫面不能列印，請截圖', true); } } }, '🖨 列印'),
          h('button', { class: 'btn icon', 'aria-label': '關閉', onclick: close }, '✕')),
        h('h3', { class: 'print-title' }, pname(g.b.charAt(0)) + '・第 ' + g.b + ' 批・' + g.n + ' 個包裹' + (pack ? '' : '（依手機末 3 碼排）')),
        h('p', { class: 'fine' }, pack ? '包裹上寫：序號＋姓名＋末 3 碼。包好打勾。' : '拿一張標籤 → 找末 3 碼 → 看序號 → 貼到同序號的包裹 → 打勾。★＝同名同末碼，看門市和訂單編號。'),
        h('table', { class: 'print-tbl' },
          h('thead', null, h('tr', null, head.map((t) => h('th', null, t)))),
          h('tbody', null, rows.map((x) => h('tr', null, pack
            ? [h('td', { class: 'mono b' }, seqLabel(x)), h('td', null, x.name), h('td', { class: 'mono' }, x.last3), h('td', null, itemText(x)), h('td', { class: 'box' }, '☐')]
            : [h('td', { class: 'mono b' }, x.last3 + (twin(x) ? ' ★' : '')), h('td', null, x.name), h('td', { class: 'mono b' }, seqLabel(x)), h('td', null, storeName(x)), h('td', { class: 'mono' }, x.haomaiNo || '—'), h('td', { class: 'box' }, '☐')])))),
        h('p', { class: 'fine' }, '合計 ' + g.n + ' 個。' + (g.gone.length ? '不要寄（已取消）：' + g.gone.map((x) => seqLabel(x) + ' ' + x.name).join('、') : ''))));
    document.body.classList.add('printing');
    document.body.appendChild(bg);
  }

  // ============ 啟動 ============
  $('#reloadBtn').addEventListener('click', () => load(true));
  $('#logoutBtn').addEventListener('click', () => { GB.signOut(); showSignIn(); });
  if (GB.getToken()) load(); else showSignIn();
})();
