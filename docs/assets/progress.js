// 各團進度：進度條、撕頁日曆、月曆。進度頁、查詢頁、後台預覽都用這一份，三個地方才會長得一樣
(function () {
  'use strict';
  const { h, clear, icon, ship } = window.GB;

  // 每一團都是這 5 步。前 2 步和「貨到了」由團主選；選好寄出日之後，照訂單的批次自動往前走
  const STEPS = [['form', '收單'], ['make', '製作'], ['pack', '包貨'], ['send', '配送中'], ['shop', '到店取貨']];
  const STAGES = { order: 0, make: 1, ready: 2 };
  const STAGE_TEXT = { order: '收單中', make: '製作中', ready: '貨到了，準備包貨' };
  const PARTS = { 月初: 10, 月中: 20, 月底: 31 }; // 到幾號算過了
  const KEEP = 14; // 取貨時間過了，幾天後就不再列
  const NOTE_MAX = 40;

  // ---------- 預計時間（還沒有確定日期時用）----------
  const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d + 'T00:00:00Z')) && ship.add(d, 0) === d;
  const etaText = (e) => Number(e.ym.slice(5)) + ' ' + e.part;
  const etaLate = (e, T) => T.slice(0, 7) > e.ym || (T.slice(0, 7) === e.ym && Number(T.slice(8)) > PARTS[e.part]);
  /** 今天、明天、還有幾天；過了就是空的 */
  const inDays = (d, T) => { const n = ship.gap(T, d); return n < 0 ? '' : n === 0 ? '今天' : n === 1 ? '明天' : '還有 ' + n + ' 天'; };

  // ---------- 一團公開的資料 ----------
  /**
   * 不用登入就看得到的，只有這些欄位：不放筆數、批號、訂單、姓名。後端 Code.gs 的 boardOf_ 算法一樣，改一邊要改另一邊。
   * p＝{ code, name, cod }，os＝這一團的訂單，plan＝團主選的寄出日，set＝團主在後台選的進度
   * left＝還有人沒排到寄出（沒對帳的、說這次不方便的也算；一直沒匯款的、對帳完畢後還查不到匯款的不算，不然這一團永遠不會結束）
   */
  function make(p, os, plan, set, today) {
    const T = today || ship.today();
    const s = set || {};
    const live = os.filter((o) => !['已取消', '已退款', '未匯款'].concat(s.paid === true ? '待對帳' : []).includes(o.payStatus) && o.shipStatus !== '缺貨' && o.deliver !== '面交');
    const trips = new Map();
    let left = !live.length; // 還沒有人下單：收單中
    live.forEach((o) => {
      const m = ship.mark(o);
      const sent = o.shipStatus === '已出貨';
      if (!sent && (!o.batch || (m.ship && m.ans !== '可以'))) { left = true; return; }
      if (!isDay(m.ship) || !isDay(m.arrive)) { if (!sent) left = true; return; } // 很久以前的批次沒有記日期：還沒寄的，照團主選的進度寫
      trips.set([m.ship, m.arrive, sent].join(), { ship: m.ship, arrive: m.arrive, sent });
    });
    return {
      code: p.code, name: p.name, cod: !!p.cod,
      stage: STAGES[s.stage] === undefined ? 'order' : s.stage, eta: s.eta || null, note: s.note || '',
      trips: Array.from(trips.keys()).sort().map((k) => trips.get(k)),
      plan: left && plan && plan.ship >= T ? { ship: plan.ship, arrive: plan.arrive, askBy: plan.askBy || '' } : null,
      left, at: String(s.at || '').slice(0, 10),
    };
  }

  // ---------- 走到哪一步 ----------
  /** 同一天寄的一趟。at＝0～4 是第幾步，5＝取貨時間過了；next＝接下來要注意的日子 */
  function tripLeg(t, today) {
    const T = today || ship.today();
    const l = { ship: t.ship, arrive: t.arrive, pickBy: ship.pickBy(t.arrive), sent: !!t.sent, askBy: t.askBy || '' };
    if (!t.sent) return Object.assign(l, t.ship < T ? { at: 2, late: true, next: '' } : { at: 2, next: 'ship' });
    if (T < t.arrive) return Object.assign(l, { at: 3, next: 'arrive' });
    if (T <= l.pickBy) return Object.assign(l, { at: 4, next: 'pickBy' });
    return Object.assign(l, { at: 5, next: '', over: ship.gap(l.pickBy, T) });
  }

  /** 還沒寄的那些人：選好寄出日就有日期，沒有就看團主寫的進度 */
  function leftLeg(g, today) {
    const T = today || ship.today();
    if (g.plan) return Object.assign(tripLeg(g.plan, T), { plan: true });
    const late = !!g.eta && etaLate(g.eta, T);
    if (g.trips.length && (!g.eta || late)) return { at: 2, later: true }; // 寄過一些了，剩下的還沒有時間
    return { at: STAGES[g.stage], stage: g.stage, eta: g.eta, late };
  }

  // 先列要去取貨的，再來是路上的、要寄的、還沒有日期的、結束的；同一種先到的在前
  const RANK = (l) => (l.at === 4 ? 0 : l.at === 3 ? 1 : l.at === 5 ? 4 : l.ship ? 2 : 3);
  const byUrgent = (a, b) => RANK(a) - RANK(b) || String(a[a.next] || a.ship || '9').localeCompare(String(b[b.next] || b.ship || '9'));

  /** 這一團分成幾趟寄（同一天寄的好幾批算一趟） */
  function legs(g, today) {
    const T = today || ship.today();
    const out = g.trips.map((t) => tripLeg(t, T)).filter((l) => l.at < 5 || l.over <= KEEP);
    if (g.left) {
      const l = leftLeg(g, T);
      const same = l.plan && out.find((x) => !x.sent && x.ship === l.ship && x.arrive === l.arrive); // 同一天寄，分了一部分的批
      if (same) same.askBy = l.askBy; else out.push(l);
    }
    return out.sort(byUrgent);
  }

  /** 一趟的大字和小字 */
  function words(l, today) {
    const T = today || ship.today();
    if (l.say) return l.say; // 查詢頁：這個人自己的狀況（例：這次說不方便）
    if (l.at === 5) return ['取貨時間過了', '最晚取貨是 ' + ship.text(l.pickBy)];
    if (l.at === 4) return ['收到簡訊，就去取貨', '最晚 ' + ship.text(l.pickBy) + '要取'];
    if (l.at === 3) return ['寄出了，配送中', l.arrive ? '大約 ' + ship.text(l.arrive) + '到店' : '到店時全家會傳簡訊'];
    if (l.ship) {
      const n = ship.gap(T, l.ship);
      return l.late ? ['比預計晚一點寄', '寄出後，這裡會換成新的日期'] : [(n === 0 ? '今天' : n === 1 ? '明天' : ship.text(l.ship)) + '寄出', l.plan ? '準備包貨' : '正在包貨'];
    }
    if (l.later) return ['寄出日再公告', '決定好日期，會寫在這裡'];
    return [STAGE_TEXT[l.stage], l.late ? '比預計晚一點，等團主更新' : l.eta ? '預計 ' + etaText(l.eta) + '寄出，可能會延後' : '寄出日決定後，會寫在這裡'];
  }
  /** 同一團有好幾趟時，用寄出的日子區分（批號客人看不懂） */
  const lotText = (l) => (l.ship ? ship.md(l.ship) + (l.sent ? ' 寄出的' : ' 要寄的') : '還沒寄的');
  const shortText = (l) => (l.at === 5 ? '結束了' : l.at === 4 ? '可以到店取貨了' : l.at === 3 ? '配送中' : l.ship ? (l.late ? '會晚一點' : l.plan ? '準備包貨' : '正在包貨') : words(l)[0]);

  // ---------- 畫面 ----------
  const INK = ' stroke="#2F2C2A" stroke-width="2.2" stroke-linejoin="round"/>';
  const TOWER = (x, y) => '<g transform="translate(' + x + ' ' + y + ') scale(1.28)"><path d="M0 18.5 1.4 5.5h5.2L8 18.5z" fill="#fff"' + INK + '<path d="M.9 12h6.2" stroke="#E5763A" stroke-width="3.4"/><path d="M0 5.5 4 0l4 5.5z" fill="#E5763A"' + INK + '</g>';
  // 終點的小島和燈塔。水滴到了就換成大一點的島：水滴站左邊、燈塔在右邊，不會疊在一起
  const ISLE = '<svg viewBox="0 0 44 40"><path d="M3 37c3-7 10-10 19-10s16 3 19 10z" fill="#FBE3D3"' + INK + TOWER(17, 5) + '</svg>';
  const HOME = '<svg viewBox="0 0 72 46"><path d="M3 43c4-9 16-13 33-13s29 4 33 13z" fill="#FBE3D3"' + INK + TOWER(45, 9) + '</svg>';
  const BOAT = '<svg viewBox="0 0 36 14"><path d="M2 2h32l-6 10H8z" fill="#fff"' + INK + '<path d="M5.5 7.2h25" stroke="#E5763A" stroke-width="2.6"/></svg>'; // 寄出了：坐船去小島
  const pic = (cls, svg) => { const e = h('span', { class: cls, 'aria-hidden': 'true' }); e.innerHTML = svg; return e; }; // 固定的圖，沒有放任何使用者的字

  /** 捲到看得見才開始動，只動一次。沒開始之前就是正確的最後畫面，所以就算沒動也不會看錯日期 */
  const eye = window.IntersectionObserver && new IntersectionObserver((list) => list.forEach((e) => {
    if (!e.isIntersecting) return;
    eye.unobserve(e.target);
    e.target.classList.add('play');
    if (e.target.onseen) e.target.onseen();
  }), { rootMargin: '0px 0px -12% 0px' });
  const still = () => !eye || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  function whenSeen(el, fn) { if (still()) return el; el.onseen = fn; eye.observe(el); return el; }

  /** 進度條：水滴沿著水路，一步一步跳到現在這一步（90 路徑飛行、138 波浪、309 步驟進度條） */
  function route(at) {
    const k = Math.min(at, 4);
    const over = at > 4;
    const home = k === 4 && !over;
    return h('div', { class: 'rt' + (over ? ' over' : ''), role: 'img', 'aria-label': over ? '5 步都完成了' : '進度：第 ' + (k + 1) + ' 步，共 5 步，現在是' + STEPS[k][1] },
      h('div', { class: 'rt-sky', 'aria-hidden': 'true' }, pic('rt-isle' + (home ? ' home' : ''), home ? HOME : ISLE),
        over ? null : h('span', { class: 'rt-drop' + (home ? ' end' : k === 3 ? ' sail' : '') }, h('span', { class: 'rt-hop' }, GB.drop(), k === 3 ? pic('rt-boat', BOAT) : null))),
      h('div', { class: 'rt-sea', 'aria-hidden': 'true' }, h('i')),
      h('div', { class: 'rt-row', 'aria-hidden': 'true' }, STEPS.map(([ic, name], i) => {
        const done = over || i < k;
        return h('div', { class: 'rt-st' + (done ? ' done' : i === k ? ' now' : ''), style: '--n:' + i }, h('span', { class: 'rt-dot' }, done ? '✓' : icon(ic)), h('b', null, name));
      })));
  }

  /** 撕頁日曆的一頁 */
  function page(k, label, d, state, tag, n) {
    return h('div', { class: 'tp' + (state ? ' ' + state : ''), style: '--c:' + n, 'data-d': d },
      h('span', { class: 'tp-l' }, icon(KINDS[k][0]), label),
      h('div', { class: 'tp-c' }, h('span', { class: 'tp-m' }, Number(d.slice(5, 7)) + ' 月'), leaf(d)),
      h('span', { class: 'tp-t' }, tag || '\u00A0'));
  }
  const leaf = (d, cls) => h('div', { class: 'tp-p' + (cls || ''), 'aria-hidden': cls ? 'true' : null }, h('b', null, Number(d.slice(8))), h('small', null, '週' + ship.week(d)));
  /** 62 翻牌：前兩天的日曆紙一張一張往上翻走，停在正確的那天。翻得很快（1 秒多），翻完就拿掉，免得有人看成舊的日期 */
  function flip(box) {
    box.querySelectorAll('.tp[data-d]:not(.past)').forEach((p) => [1, 2].forEach((n) => {
      const old = leaf(ship.add(p.getAttribute('data-d'), -n), ' tp-f');
      old.style.setProperty('--f', 2 - n);
      old.addEventListener('animationend', () => old.remove());
      setTimeout(() => old.remove(), 2500);
      p.querySelector('.tp-c').appendChild(old);
    }));
  }
  /** 三張撕頁日曆：寄出 → 到店 → 最晚取貨。日期還沒確定就放一張「1 月 月底」；都沒有就不放 */
  function pages(l, today) {
    const T = today || ship.today();
    if (!l.ship) {
      if (!l.eta || l.late) return null;
      return h('div', { class: 'tps one' }, h('div', { class: 'tp' }, h('span', { class: 'tp-l' }, icon('send'), '預計寄出'),
        h('div', { class: 'tp-c' }, h('span', { class: 'tp-m' }, Number(l.eta.ym.slice(5)) + ' 月'), h('div', { class: 'tp-p' }, h('b', { class: 'tx' }, l.eta.part)))));
    }
    if (l.late) return null; // 日期不準了，不要再給人看
    const gone = { ship: '✓ 寄出了', arrive: '應該到了', pickBy: '過了' };
    const one = (k, label, n) => page(k, label, l[k], l.next === k ? 'next' : l[k] < T ? 'past' : '', l.next === k || l[k] === T ? inDays(l[k], T) : l[k] < T ? gone[k] : '', n);
    const dots = () => h('i', { class: 'tp-a', 'aria-hidden': 'true' });
    return h('div', { class: 'tps' }, one('ship', '寄出', 0), dots(), one('arrive', '大約到店', 1), dots(), one('pickBy', '最晚取貨', 2));
  }

  /** 一趟：大字說現在怎樣 → 進度條 → 日曆 */
  function legView(l, o) {
    const [big, small] = words(l, o.today);
    const box = h('div', { class: 'leg', style: '--k:' + Math.min(l.at, 4) },
      o.lot ? h('span', { class: 'leg-lot' }, lotText(l)) : null,
      h('p', { class: 'leg-big' }, big), small ? h('p', { class: 'leg-say' }, small) : null,
      o.pay ? h('p', { class: 'leg-pay' }, o.pay) : null,
      route(l.at), pages(l, o.today),
      l.askBy && !o.mine ? h('p', { class: 'leg-ask' }, '📣 有買的人，' + (l.askBy > (o.today || ship.today()) ? ship.text(l.askBy) + '前' : '今天') + '要回答能不能取貨') : null);
    return o.play ? whenSeen(box, () => flip(box)) : box;
  }

  /**
   * 一團一張卡。最急的那一趟打開，其他收成一行。
   * o：{ list 這張卡要列的（預設全部）, sub 團名下面的小字, tag 右上角的字, pay 要付的錢, mine 是不是自己的訂單, once 動畫只播一次用的名字, today }
   */
  function card(g, o) {
    o = o || {};
    const list = o.list || legs(g, o.today);
    const play = o.once ? GB.once(o.once) : '';
    const many = list.length > 1;
    const rest = list.slice(1);
    return h('article', { class: 'card bd' + (list[0] && list[0].at === 4 ? ' hot' : ''), id: o.id || null, tabindex: o.id ? '-1' : null },
      h('header', null, GB.thumb(g.code, g.name), h('div', { class: 'grow' }, h('h2', null, g.name), o.sub ? h('div', { class: 'bd-sub' }, o.sub) : null), o.tag ? h('span', { class: 'pill ' + (o.tag[1] || 'b') }, o.tag[0]) : null),
      list[0] ? legView(list[0], { today: o.today, lot: many, play, mine: o.mine, pay: o.pay }) : null,
      rest.length ? h('div', { class: 'bd-rest' }, rest.map((l) => {
        const row = [h('b', null, lotText(l)), h('span', { class: 'grow' }, shortText(l))];
        return l.later ? h('div', { class: 'bd-line' }, row) : h('details', null, h('summary', { class: 'bd-line' }, row), legView(l, { today: o.today, play, mine: o.mine }));
      })) : null,
      g.note ? h('p', { class: 'bd-note' }, h('b', null, '團主：'), g.note) : null);
  }

  /** 進度頁的順序：最急的團在前面；全部結束的另外放。回傳 { live, over } */
  function sort(groups, today) {
    const all = groups.map((g) => ({ g, list: legs(g, today) })).filter((x) => x.list.length);
    const over = (x) => x.list.every((l) => l.at === 5);
    return { live: all.filter((x) => !over(x)).sort((a, b) => byUrgent(a.list[0], b.list[0])), over: all.filter(over) };
  }

  // ---------- 時間表和月曆 ----------
  const KINDS = { ship: ['send', '寄出'], arrive: ['shop', '大約到店'], pickBy: ['clock', '最晚取貨'] };
  /** 月曆上要標的日子。items＝[{ name, l }] */
  const events = (items) => [].concat(...items.map(({ name, l }) => (l.ship && !l.late && l.at < 5 ? Object.keys(KINDS).map((k) => ({ d: l[k], k, name })) : [])))
    .filter((e, i, all) => all.findIndex((x) => x.d === e.d && x.k === e.k && x.name === e.name) === i)
    .sort((a, b) => a.d.localeCompare(b.d) || Object.keys(KINDS).indexOf(a.k) - Object.keys(KINDS).indexOf(b.k));
  const monthAdd = (ym, n) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };

  /**
   * 整個月：格子放小圖示，下面照日期寫清楚是哪一團。按某一天只看那天。
   * shade＝自己可以取貨的那幾天 [[從, 到]]，塗淺橘色
   */
  function month(items, o) {
    o = o || {};
    const T = o.today || ship.today();
    const ev = events(items);
    if (!ev.length) return null;
    const first = [T, ev[0].d].sort()[0].slice(0, 7);
    const last = [T, ev[ev.length - 1].d].sort()[1].slice(0, 7);
    let ym = T.slice(0, 7);
    let day = '';
    const box = h('div', { class: 'mo' });
    const move = (n) => { ym = monthAdd(ym, n); day = ''; draw(n < 0 ? 0 : 1); };
    const shaded = (d) => (o.shade || []).some(([a, b]) => d >= a && d <= b);
    function draw(focus) {
      const start = ym + '-01';
      const pad = new Date(start + 'T00:00:00Z').getUTCDay();
      const len = ship.gap(start, monthAdd(ym, 1) + '-01');
      const nav = (n, text, off) => h('button', { class: 'btn icon', type: 'button', 'aria-label': text, disabled: off, onclick: () => move(n) }, n < 0 ? '‹' : '›');
      const cell = (d) => {
        const mine = ev.filter((e) => e.d === d);
        const kinds = Object.keys(KINDS).filter((k) => mine.some((e) => e.k === k));
        const cls = 'mo-d' + (d === T ? ' today' : '') + (shaded(d) ? ' shade' : '') + (d === day ? ' on' : '');
        const inner = [h('span', { class: 'mo-n' }, Number(d.slice(8))), h('span', { class: 'mo-i' }, kinds.map((k) => icon(KINDS[k][0], 'k-' + k)))];
        return mine.length ? h('button', { class: cls, type: 'button', 'aria-pressed': String(d === day), 'aria-label': ship.text(d) + '，' + kinds.map((k) => KINDS[k][1]).join('、'), onclick: () => { day = day === d ? '' : d; draw(); box.querySelector('[aria-label^="' + ship.text(d) + '"]').focus(); } }, inner)
          : h('div', { class: cls }, inner);
      };
      const list = ev.filter((e) => (day ? e.d === day : e.d.slice(0, 7) === ym && e.d >= T));
      clear(box).append(
        h('div', { class: 'mo-h' }, nav(-1, '上個月', ym <= first), h('b', { 'aria-live': 'polite' }, ym.slice(0, 4) + ' 年 ' + Number(ym.slice(5)) + ' 月'), nav(1, '下個月', ym >= last)),
        h('div', { class: 'mo-g' }, ['日', '一', '二', '三', '四', '五', '六'].map((w) => h('span', { class: 'mo-w' }, w)), Array.from({ length: pad }, () => h('span')), Array.from({ length: len }, (_, i) => cell(ship.add(start, i)))),
        h('div', { class: 'mo-k' }, Object.keys(KINDS).map((k) => h('span', null, icon(KINDS[k][0], 'k-' + k), KINDS[k][1])), (o.shade || []).length ? h('span', null, h('i', { class: 'mo-sw' }), '可以取貨') : null),
        h('ul', { class: 'mo-l' }, list.length ? list.map((e) => h('li', null, h('b', null, ship.text(e.d)), icon(KINDS[e.k][0], 'k-' + e.k), h('span', { class: 'grow' }, e.name, h('small', null, KINDS[e.k][1])))) : h('li', null, '這個月沒有別的日子了')));
      if (day) box.appendChild(h('button', { class: 'btn full', type: 'button', onclick: () => { day = ''; draw(); } }, '看整個月'));
      if (focus !== undefined) { const b = box.querySelectorAll('.mo-h .btn'); (b[focus].disabled ? b[1 - focus] : b[focus]).focus(); } // 畫面重畫了，焦點放回來
    }
    draw();
    return box;
  }

  const DAYS = 14;
  const BAR = { pack: ['pack', '包貨'], road: ['send', '配送中'], pick: ['shop', '到店取貨'] };
  /** 一趟在時間表上的長條：[從第幾天, 到第幾天（不含）, 樣子, 補一句]。最左邊是今天 */
  function bars(l, T) {
    const at = (d) => Math.max(0, ship.gap(T, d));
    const s = l.sent ? 0 : at(l.ship);
    const a = at(l.arrive);
    return [[0, s, 'pack', ship.md(l.ship) + ' 寄出'], [s, a, 'road', ''], [a, ship.gap(T, l.pickBy) + 1, 'pick', '最晚 ' + ship.md(l.pickBy)]].filter((b) => b[1] > b[0] && b[0] < DAYS);
  }
  /** 一條長條：圖示、字、補一句。放不下的字會自動收起來（css 換到第二行、看不見），圖示一定看得到 */
  function bar([a, end, cls, more]) {
    const b = Math.min(end, DAYS);
    const out = cls === 'pick' && b - a < 7 && DAYS - b >= 3; // 快到期、長條很短：最晚哪天寫在右邊的空位
    return [h('span', { class: 'tl-s ' + cls + (end > DAYS ? ' cut' : ''), style: 'grid-column:' + (a + 1) + '/' + (b + 1) }, icon(BAR[cls][0]), h('b', null, BAR[cls][1]), more && !out ? h('em', null, more) : null),
      out ? h('span', { class: 'tl-x', style: 'grid-column:' + (b + 1) + '/-1' }, more) : null];
  }

  const opened = new Set(); // 時間表上打開了哪幾團：重畫後還是開著
  let knows = false; // 打開過了：「＋」不用再跳幾下提醒
  /** 一趟縮成一句：[現在怎樣, 最近的日子]。時間表收合時、訂單清單上用 */
  function brief(l) {
    if (l.say) return [l.say[0], ''];
    if (l.at === 5) return ['取貨時間過了', ''];
    if (l.at === 4) return ['可以取貨', '最晚 ' + ship.md(l.pickBy)];
    if (l.at === 3) return ['配送中', l.arrive ? '大約 ' + ship.md(l.arrive) + ' 到店' : ''];
    if (l.ship) return l.late ? ['會晚一點寄', ''] : [l.plan ? '準備包貨' : '正在包貨', ship.md(l.ship) + ' 寄出'];
    if (l.later) return ['還沒寄', '寄出日再公告'];
    return [l.stage === 'ready' ? '準備包貨' : STAGE_TEXT[l.stage], l.late ? '會晚一點寄' : l.eta ? '預計 ' + etaText(l.eta) + '寄' : '寄出日還沒定'];
  }
  /** 時間表收合時，品名下面那一句 */
  function briefs(ls) {
    if (ls.length === 1) return brief(ls[0]).filter(Boolean).join('・');
    const hot = ls.some((l) => l.at === 4) ? '有的可取貨' : ls.some((l) => l.at === 3) ? '有的配送中' : ''; // 急的事收合時也要看得到
    return ['分 ' + ls.length + ' 次寄', hot ? '，' + hot : h('span', { class: 'tl-more' }, '，點開看日期')];
  }

  /**
   * 時間表（像甘特圖）：一團一列，由左到右是今天起兩週，長條寫現在到之後要做什麼。日期那一排往下滑時會固定在最上面。
   * items＝[{ name, code, l }]；go(code)＝去看那一團的卡片。有 go 時每一團先收合，點品名才打開長條
   */
  function plan(items, o) {
    const T = o.today || ship.today();
    const days = Array.from({ length: DAYS }, (_, i) => ship.add(T, i));
    const groups = new Map();
    items.filter((x) => x.l.at < 5).forEach((x) => { const k = x.code || x.name; if (!groups.has(k)) groups.set(k, { name: x.name, code: x.code, ls: [] }); groups.get(k).ls.push(x.l); });
    if (!groups.size) return null;
    const week = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
    const off = (d) => week(d) % 6 === 0;
    const tba = (l) => !l.ship || l.late; // 還沒有準的日子：畫不出長條，寫一句話
    const tbaText = (l) => words(l, T)[0] + (l.late || l.later ? '' : l.eta ? '・預計 ' + etaText(l.eta) + '寄' : '・寄出日還沒定');
    let n = 0;
    const row = (g) => {
      const none = g.ls.every(tba); // 整團都還沒有日子：一句話放在團名下面就好，省一行
      const say = g.ls.map((l) => (g.ls.length > 1 ? lotText(l) + '：' : '') + words(l, T).filter(Boolean).join('，')).join('；');
      const lines = () => g.ls.map((l) => (tba(l) ? h('span', { class: 'tl-w', 'aria-hidden': 'true' }, (l.ship ? lotText(l) : '還沒寄的') + '：' + tbaText(l)) : h('span', { class: 'tl-b', style: '--r:' + n++, 'aria-hidden': 'true' }, bars(l, T).map(bar))));
      if (!o.go) {
        return h('div', { class: 'tl-g', role: 'group', 'aria-label': g.name + '。' + say },
          h('span', { class: 'tl-n' }, GB.thumb(g.code, g.name), h('b', null, g.name, none ? h('small', null, g.ls.map(tbaText).join('、')) : null)), none ? null : lines());
      }
      n = 0; // 一團一團打開：長條從第一條開始長
      const el = h('details', { class: 'tl-g', open: opened.has(g.code) },
        h('summary', { class: 'tl-n' }, GB.thumb(g.code, g.name), h('b', null, g.name, h('small', null, briefs(g.ls)))),
        none ? null : key(),
        h('div', { role: 'group', 'aria-label': say }, none && g.ls.length === 1 ? h('span', { class: 'tl-w', 'aria-hidden': 'true' }, words(g.ls[0], T)[1]) : lines()),
        h('button', { class: 'tl-go', type: 'button', onclick: () => o.go(g.code) }, '看這一團的詳細進度 ↓'));
      el.addEventListener('toggle', () => { if (el.open) { opened.add(g.code); knows = true; } else opened.delete(g.code); tell(); });
      return el;
    };
    const key = () => h('div', { class: 'tl-k', 'aria-hidden': 'true' }, Object.keys(BAR).map((k, i) => [i ? h('i', null, '→') : null, h('span', { class: 'tl-s ' + k }, icon(BAR[k][0]), h('b', null, BAR[k][1]))]));
    const rows = Array.from(groups.values()).map(row);
    const every = h('button', { class: 'btn', type: 'button', onclick: () => { const on = !rows.every((r) => r.open); rows.forEach((r) => { r.open = on; }); } });
    const tell = () => { every.textContent = rows.every((r) => r.open) ? '全部收合 －' : '全部打開 ＋'; };
    tell();
    return whenSeen(h('div', { class: 'tl' + (o.go && !knows ? ' nudge' : '') },
      o.go ? h('div', { class: 'tl-tip' }, h('b', null, '點品名，看時間'), every) : key(),
      h('div', { class: 'tl-a' },
        h('div', { class: 'tl-bg', 'aria-hidden': 'true' }, days.map((d, i) => h('i', { class: i === 0 ? 'now' : off(d) ? 'off' : '' }))),
        h('div', { class: 'tl-h', 'aria-hidden': 'true' }, days.map((d, i) => h('span', { class: i === 0 ? 'now' : off(d) ? 'off' : '' },
          h('em', null, i === 0 ? '今天' : i === 1 || d.slice(8) === '01' ? Number(d.slice(5, 7)) + '月' : ''), h('small', null, '日一二三四五六'[week(d)]), h('b', null, Number(d.slice(8)))))),
        rows)));
  }

  let mode = 'plan'; // 重畫時停在他剛剛看的那一種
  /** 全部排在一起看：時間表和月曆，按上面的按鈕切換。都沒有日子可看就回傳 null */
  function overview(items, o) {
    const make = { plan: () => plan(items, o), month: () => month(items, o) };
    if (!items.some((x) => x.l.at < 5)) return null;
    const cal = events(items).length > 0; // 都還沒有日期：月曆會是空的，不給按
    const body = h('div');
    const tabs = [['plan', '時間表'], ['month', '月曆']].map(([k, t]) => h('button', { type: 'button', onclick: () => { mode = k; show(); } }, t));
    function show() {
      const k = cal ? mode : 'plan';
      tabs.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0) === (k === 'plan'))));
      clear(body).appendChild(make[k]());
    }
    show();
    return h('div', { class: 'ov' }, h('div', { class: 'ov-h' }, o.title ? h('h2', null, o.title) : null, cal ? h('div', { class: 'ov-t', role: 'group', 'aria-label': '換一種看法' }, tabs) : null), body);
  }

  window.GB.board = { STEPS, STAGE_TEXT, PARTS: Object.keys(PARTS), NOTE_MAX, etaText, etaLate, monthAdd, make, legs, leftLeg, tripLeg, words, lotText, brief, legView, card, sort, overview };
})();
