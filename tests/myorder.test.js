// 查詢頁「你現在要做 N 件事」和「我的訂單」：匯款有問題、去取貨、我取好了：node tests/myorder.test.js
const assert = require('assert');
const { open, consumerPage: page, goodOrder: good } = require('./fake-dom.js');

(async () => {
  const S = open({ now: Date.now() }).GB.ship, T = S.today();
  const at = (n) => S.add(T, n) + ' 10:00:00';
  const NONE = '現在不用做任何事';
  const says = (p, re, why) => assert.ok(re.test(p.root.textContent), why + '：' + p.root.textContent.slice(0, 600));
  const sent = (from, more) => good(Object.assign({ shipStatus: '已出貨', storeLocked: true, shipNo: 'S1', ship: { date: S.add(T, from), arrive: S.add(T, from + 2), pickBy: S.pickBy(S.add(T, from + 2)), open: false, ans: 'yes' } }, more));

  // 1 團主標了「金額有誤」「未匯款」：以前問過別的事、還沒人回的人，也要看得到
  for (const [pay, title] of [['金額有誤', '匯款金額不對'], ['未匯款', '還沒收到你的匯款']]) {
    const o = { payStatus: pay, noteCustomer: '少匯 50 元，請補匯', updatedAt: at(-2) };
    const before = await page([good(Object.assign({}, o, { msgs: [{ me: true, x: '什麼時候寄出？', t: at(-9) }] }))]);
    says(before, new RegExp('你現在要做 1 件事.*' + title), pay + '：要請他處理');
    // 看到之後他回覆了：不再催，但還是寫得出是什麼事
    const after = await page([good(Object.assign({}, o, { msgs: [{ me: true, x: '補匯好了', t: at(-1) }] }))]);
    says(after, new RegExp(NONE + '.*等團主回覆.*' + title), pay + '：等團主回覆');
    // 他接著去填門市：訂單的更新時間變新了，也不能又催他一次。換了別的問題才要再處理
    {
      const x = good(Object.assign({}, o, { msgs: [{ me: true, x: '補匯好了', t: at(-1) }] }));
      const p = await page([x]);
      x.updatedAt = at(0);
      await p.press('⟳');
      says(p, new RegExp(NONE), pay + '：填完門市不會又催');
      x.payStatus = pay === '未匯款' ? '金額有誤' : '未匯款';
      await p.press('⟳');
      says(p, /你現在要做 1 件事/, pay + '：換了別的問題');
    }
    // 團主又回了：再請他看
    const again = await page([good(Object.assign({}, o, { msgs: [{ me: true, x: '補匯好了', t: at(-1) }, { me: false, x: '還是沒有', t: at(0) }] }))]);
    says(again, /你現在要做 1 件事/, pay + '：團主回了');
  }

  // 2 日期是預計的：配送中、可以取貨、時間過了，都要請他看簡訊
  for (const [n, re] of [[-1, /日期以簡訊為準/], [-3, /最晚 [^，]*，以簡訊為準.*最後一天以全家簡訊為準/], [-14, /還沒取的話，看全家簡訊寫到哪一天/]]) says(await page([sent(n)]), re, n + ' 天');

  // 3 兩筆裝同一包：在其中一筆按「我取好了」，兩筆都取好了；另外一包不受影響；按錯了一起復原
  {
    const p = await page([sent(-3, { together: 2 }), sent(-3, { orderId: 'A-0002', together: 2 }), sent(-3, { orderId: 'B-0001', shipNo: 'S2' })]);
    await p.press('我取好了', p.card('A-0001'));
    assert.ok(/結束的訂單（2 筆）/.test(p.root.textContent));
    assert.ok(!/裝同一包，取貨時一次付/.test(p.root.textContent), '不會再叫他付一次');
    says(p, /你現在要做 1 件事.*收到簡訊/, '另外一包還是要去取');
    await p.press('按錯了');
    assert.ok(!/結束的訂單/.test(p.root.textContent));
  }

  // 4 很早寄出、沒有記日期的：看得到要付多少；按「我取好了」就收到最下面
  {
    const p = await page([sent(0, { ship: null }), good({ orderId: 'A-0002' })]);
    assert.ok(/取貨時要付 \$60/.test(p.card('A-0001').textContent), p.card('A-0001').textContent);
    await p.press('我取好了', p.card('A-0001'));
    says(p, /結束的訂單（1 筆）.*取好了/, '收到最下面');
  }

  // 5 取好了的，過了最晚取貨日還是寫「取好了」，不會變成「時間過了」
  {
    const o = sent(-3);
    const p = await page([o]);
    await p.press('我取好了', p.card('A-0001'));
    o.ship = sent(-14).ship;
    await p.press('⟳');
    assert.ok(/取好了/.test(p.root.textContent) && !/取貨時間過了/.test(p.root.textContent));
  }

  console.log('myorder.test.js：要做的事、我的訂單 全部通過');
})().catch((e) => { console.error(e); process.exit(1); });
