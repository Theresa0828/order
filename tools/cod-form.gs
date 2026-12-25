/**
 * 建立「取貨付款」的下單表單（團主自己執行，一次建一張）。
 *
 * 怎麼用（用管理系統的那個 Google 帳號）：
 *   1. 打開 https://script.google.com/ → 新專案，把這個檔案全部貼進去。不要貼進團購系統本來的那個專案。
 *   2. 改下面「這一團的資料」，存檔。
 *   3. 上面選「建立表單」→ 執行 → 自己看過、按同意授權。
 *   4. 下面「執行記錄」會印出表單網址、回應試算表網址，還有「產品來源」要填什麼。
 *   5. 有限量（總數）的團：額滿後選「公告名單」→ 執行。會排出前幾名，名單上的人才會進系統。
 *   6. VIP 買完，要拿掉驗證碼、開放給大家：先填「第二波數量」，再選「開放給大家」→ 執行。
 *
 * 這個檔案是公開的：不要把試算表網址、Email、VIP 驗證碼、客人資料寫進來再存回 GitHub。
 */

// ===== 這一團的資料（每次開團改這裡）=====
var 這一團 = {
  測試: true,              // true＝測試表單，建好馬上能填；false＝正式表單，建好先不開放
  團名: '小魚燈籠吊飾',
  款式: [['藍色', 450], ['橘色', 450]], // [款式, 單價]。只有一款也要寫，例：[['一組', 450]]
  款式說明: '',            // 寫在「款式」那題下面。例：一組 3 個，一個 65 元，只能整組買
  單位: '個',
  每人上限: 3,             // 1＝不問數量，而且每個 Google 帳號只能填一次
  總數: 0,                 // 收到幾份就額滿（每人上限要是 1，因為 Google 數的是份數）。0＝不限
  VIP驗證碼: '',           // 要輸入對才能往下填。4～20 個字，英文、數字或中文，不分大小寫。留空＝大家都能填
  第二波數量: 0,           // VIP 買完、要開放給大家時才填：這次再賣幾份
  同支手機只收一份: true,  // 有總數的團才有用：同一支手機填兩次，只算最早那一份
  截止: '',                // 例：1/10（日）晚上 10 點。留空＝寫「額滿就關單」
  包材: 5,                 // 每筆收一次，要和「產品來源」的「匯款加減」一樣
  運費: 39,                // 要和「設定」的「好賣+運費」一樣
  查詢網址: 'https://theresa0828.github.io/order/',
  聯絡信箱: '',             // 客人有問題寄到這裡，會寫在表單上。不要存回 GitHub
};

// ===== 下面不用改 =====

/** 選「建立表單」按執行 */
function 建立表單() {
  var g = 這一團;
  var bad = checkGroup_(g);
  if (bad) throw new Error(bad);
  var old = g.測試 ? '' : filled_(g); // 執行前忘了切換，還停在「建立表單」：不可以再建一張，不然會找不到原本那張
  if (old) throw new Error('這一團的正式表單建過了，而且有人填了：' + old + '。你要按的是不是「公告名單」？上面的選單切換過去再執行。（真的要重新建一張，先改「團名」）');
  var text = formText_(g);

  var form = FormApp.create(text.title, false); // 先不開放：全部設定好、檢查過才開
  form.setTitle(text.title).setDescription(text.description).setConfirmationMessage(text.done);
  form.setCollectEmail(true).setAllowResponseEdits(false).setIsQuiz(false).setLimitOneResponsePerUser(once_(g)).setShowLinkToRespondAgain(!once_(g)).setPublishingSummary(false);
  if (照片.trim()) form.addImageItem().setTitle(g.團名).setImage(Utilities.newBlob(Utilities.base64Decode(照片.replace(/\s/g, '')), 'image/jpeg', '商品照片.jpg')).setAlignment(FormApp.Alignment.CENTER);
  text.items.forEach(function (it) { addItem_(form, it); });

  var sheet = SpreadsheetApp.create(text.title + '（回應）');
  form.setDestination(FormApp.DestinationType.SPREADSHEET, sheet.getId());
  SpreadsheetApp.flush();

  var problems = checkForm_(form);
  if (problems.length) throw new Error('表單建好了但檢查沒過，先不要開放：' + problems.join('；') + '。' + form.getEditUrl());
  closeText_(form, closedText_(g));
  save_(g, { form: form.getId(), sheet: sheet.getId() }); // 「公告名單」「開放給大家」要找得到這一張
  if (g.測試) form.setPublished(true);

  var out = report_(g, form, sheet);
  console.log(out);
  return out;
}

function closedText_(g, second) { return '現在沒有開放填寫：還沒開始，或是已經額滿。' + (listed_(g) ? '填過的人請看' + where_(g, second) + '公告的名單，名單上有您才算買到。' : '') + ask_(g) + '。'; }
/** 客人有問題找誰 */
function ask_(g) { return '有問題請寄 Email 至 ' + String(g.聯絡信箱).trim() + '（表單管理員）'; }

/** 設定「關單後顯示的字」。Google 只在表單開著時讓人設：還沒發布、或額滿關著的，先打開、設好馬上關回去 */
function closeText_(form, text) {
  var on = form.isPublished();
  if (!on) form.setPublished(true);
  var open = form.isAcceptingResponses();
  try {
    if (!open) form.setAcceptingResponses(true);
    form.setCustomClosedFormMessage(text);
  } finally {
    if (!open) form.setAcceptingResponses(false);
    if (!on) form.setPublished(false);
  }
}

/** 有限量的團：額滿後先公告前幾名，名單上的人才進系統 */
function listed_(g) { return g.總數 > 0; }
/** 名單公告在哪裡：VIP 都在 LINE 社群；開放給大家以後，有人沒加社群，脆也要貼 */
function where_(g, second) { return g.VIP驗證碼 && !second ? ' LINE 社群' : '脆和 LINE 社群'; }
var LIST_TAB = '匯入名單'; // 系統讀這一頁
var POST_TAB = '公告名單', POST_TAB_2 = '公告名單（第二波）'; // 貼到社群的字。兩波各一頁，才不會蓋掉第一波的

/** 每個 Google 帳號只能填一次。有限量的團，測試表單也一樣，才試得到「買過的不能再填」 */
function once_(g) { return g.每人上限 === 1 && (!g.測試 || listed_(g)); }

/** 資料有沒有填錯（空字串＝沒有） */
function checkGroup_(g) {
  var int = function (n, min, max) { return typeof n === 'number' && Math.floor(n) === n && n >= min && n <= max; };
  if (!String(g.團名 || '').trim()) return '要填團名';
  if (!g.款式 || !g.款式.length) return '至少要有一個款式';
  var names = {};
  for (var i = 0; i < g.款式.length; i++) {
    var name = String(g.款式[i][0] || '').trim();
    if (!name) return '第 ' + (i + 1) + ' 款沒有名稱';
    if (/[,$＄，]/.test(name)) return '款式名稱不要有逗號或 $：' + name;
    if (/\d\s*元?$/.test(name)) return '款式名稱最後不要是數字，會和價錢混在一起：' + name;
    if (names[name]) return '款式重複了：' + name;
    names[name] = true;
    if (!int(g.款式[i][1], 1, 20000)) return name + ' 的單價要是整數';
  }
  if (!int(g.每人上限, 1, 20)) return '每人上限要是 1～20';
  if (g.總數 && !int(g.總數, 1, 5000)) return '總數要是整數，不限就填 0';
  if (g.第二波數量 && !int(g.第二波數量, 1, 5000)) return '第二波數量要是整數，還沒要開放就填 0';
  if (g.總數 && g.每人上限 !== 1) return '有填總數時，每人上限要是 1。Google 只會數表單份數，不會數總共幾' + g.單位;
  if (g.VIP驗證碼 && !/^[A-Za-z0-9\u4e00-\u9fff]{4,20}$/.test(g.VIP驗證碼)) return 'VIP 驗證碼要 4～20 個字，只能用英文、數字或中文，不要有空格和符號';
  if (/請改|請填/.test(g.VIP驗證碼 || '')) return '還沒填 VIP 驗證碼';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(g.聯絡信箱 || '').trim())) return '要填聯絡信箱，客人有問題才知道寄到哪裡';
  if (!int(g.包材, 0, 200) || !int(g.運費, 0, 200)) return '包材、運費要是 0～200 的整數';
  var top = Math.max.apply(null, g.款式.map(function (x) { return x[1]; })) * g.每人上限 + g.包材 + g.運費;
  if (top > 20000) return '買到上限要付 $' + top + '，超過好賣+一包最多收的 20000。請降低每人上限';
  return '';
}

function money_(n) { return '$' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

var NO_SHOW = '⚠ 這團是貨到付款。沒有取貨付款的人會列入黑名單，以後不能再買。';

/** 表單上所有的字（先給團主看過再建）。second＝拿掉驗證碼、開放給大家的第二波 */
function formText_(g, second) {
  var total = second ? g.第二波數量 : g.總數;
  var vip = g.VIP驗證碼 && !second;
  var prices = g.款式.map(function (x) { return x[1]; }).filter(function (p, i, a) { return a.indexOf(p) === i; }).sort(function (a, b) { return a - b; });
  var pay = [];
  var sum = function (p, ship) { return '一' + g.單位 + ' ' + money_(p) + (g.包材 ? '＋包材 ' + g.包材 + ' 元' : '') + (g.運費 ? '＋' + ship + ' ' + g.運費 + ' 元' : '') + '，取貨時付 ' + money_(p + g.包材 + g.運費); };
  if (g.每人上限 === 1) pay = prices.map(function (p) { return '・' + (prices.length > 1 ? '單價 ' + money_(p) + ' 的：取貨時付 ' + money_(p + g.包材 + g.運費) : sum(p, '運費')); });
  else prices.forEach(function (p) {
    if (prices.length > 1) pay.push('單價 ' + money_(p) + ' 的：');
    for (var n = 1; n <= g.每人上限; n++) pay.push('・' + n + ' ' + g.單位 + '：取貨時付 ' + money_(p * n + g.包材 + g.運費));
  });
  var list = g.款式.map(function (x) { return x[0]; });
  return {
    title: (g.測試 ? '【測試】' : '') + g.團名 + '｜取貨付款',
    description: [
      '💧 這團不用匯款，到全家取貨時再付錢。',
      '',
      '💰 取貨時付多少（商品＋包材 ' + g.包材 + ' 元＋運費 ' + g.運費 + ' 元）',
    ].concat(pay, [
      '',
    ], g.款式說明 ? ['📌 ' + g.款式說明 + '。'] : [], [
      '📌 ' + (g.每人上限 === 1 ? '每人限購 1 ' : '每人最多 ' + g.每人上限 + ' ') + g.單位 + '。' + (total ? (second ? '這次開放 ' : '共 ') + total + ' ' + g.單位 + '，' : '') + (g.截止 ? g.截止 + '截止，額滿會提早關單。' : '額滿就關單。'),
    ], second ? ['📌 第一波買到的人不能再買。第一波沒買到的人可以再填一次，和大家一起照送出時間排。'] : [], listed_(g) ? ['📌 照送出時間排，前 ' + total + ' 份成立。' + (g.同支手機只收一份 ? '同一支手機只算最早送出的那一份。' : ''), '📌 額滿後會在' + where_(g, second) + '公告名單（只寫送出時間、姓、手機末 3 碼）。名單上有您，才算買到。'] : [], list.length > 1 && g.每人上限 > 1 ? ['📌 一張表單選一款。想要兩款請填兩次，備註寫「併單」，可以裝同一包，運費只收一次。'] : [], [
      '📌 要登入 Google 帳號才能填。之後查訂單、填取貨門市，要用同一個帳號登入。',
      '📌 送出後不能自己修改。要修改或' + ask_(g) + '。',
      '',
      NO_SHOW,
    ]).join('\n'),
    done: (listed_(g) ? [
      '收到了，謝謝！還不代表買到，請等名單。' + (second ? '\n第一波名單上已經有您的，就是買到了，不用再填。' : ''), '', // 填過的帳號再打開，Google 顯示的也是這段
      '1. 額滿後，團主會在' + where_(g, second) + '公告前 ' + total + ' 名（送出時間、姓、手機末 3 碼）。',
      '2. 名單上有您，再照公告的網址登入，核對手機、填取貨門市。',
      '3. 名單上沒有您，就是這次沒買到，不用付錢。', '',
      '📩 您填的內容會寄到您的信箱。沒看到，請找垃圾信件。',
    ] : [
      '收到了，不用匯款！', '', '請等 10 分鐘，再用填這張表單的 Google 帳號登入這裡，核對手機、填取貨門市：', g.查詢網址, '', '沒填門市，團主不能寄出。',
    ]).concat(['', '❓ ' + ask_(g) + '。', '', NO_SHOW]).join('\n'),
    items: (vip ? [
      { type: 'text', title: CODE_TITLE, help: '這次先開放給群內。輸入團主給您的驗證碼，才能繼續往下填', required: true, rule: codeRule_(g.VIP驗證碼), wrong: '驗證碼不對，請再看一次團主給您的訊息' },
      { type: 'page', title: CODE_NEXT, help: '' },
    ] : []).concat([
      { type: 'text', title: '姓名', help: '寄件會用這個名字，請填真實姓名', required: true },
      { type: 'text', title: '電話', help: '09 開頭，共 10 個數字。包裹到店會傳簡訊到這支手機', required: true, rule: '^09[0-9]{8}$', wrong: '手機要 09 開頭，共 10 個數字，中間不要加 - 或空格' },
      { type: 'choice', title: '款式', help: [g.款式說明, g.每人上限 === 1 && prices.length === 1 ? sum(prices[0], '好賣+運費') : ''].filter(String).join('。'), required: true, options: g.款式.map(function (x) { return x[0] + ' $' + x[1]; }) }, // 系統只認有 $ 的單價，不要拿掉
    ], g.每人上限 === 1 ? [] : [
      { type: 'choice', title: '數量', help: '每人最多 ' + g.每人上限 + ' ' + g.單位, required: true, options: Array.apply(null, Array(g.每人上限)).map(function (_, i) { return String(i + 1); }) },
    ], [
      { type: 'text', title: '脆 ID', help: '脆（Threads）個人頁上的英文帳號，例：abc_123。沒有用脆就填「無」', required: true, rule: '^\\s*(@?[A-Za-z0-9._]{2,30}|無)\\s*$', wrong: '只要填英文帳號，不用貼網址。沒有用脆就填「無」' },
      { type: 'text', title: NICK, help: vip ? '您在我們 LINE 社群裡顯示的名字，團主會核對' : '您在我們 LINE 社群裡顯示的名字。沒有加入就填「無」', required: true },
      { type: 'long', title: '備註', help: '可以不填。請不要寫銀行帳號、身分證等資料', required: false },
    ]),
  };
}

/** 驗證碼的比對規則：不分大小寫，前後多打空格也可以 */
function codeRule_(code) {
  return '^\\s*' + code.split('').map(function (c) { return /[a-z]/i.test(c) ? '[' + c.toUpperCase() + c.toLowerCase() + ']' : c; }).join('') + '\\s*$';
}

function addItem_(form, it) {
  var item;
  if (it.type === 'page') { form.addPageBreakItem().setTitle(it.title).setHelpText(it.help); return; } // 下一頁：前一頁沒填對就過不來
  if (it.type === 'choice') {
    item = form.addMultipleChoiceItem();
    item.setChoiceValues(it.options).showOtherOption(false); // 不能有「其他」：客人自己打的字，系統算不出金額
  } else if (it.type === 'long') {
    item = form.addParagraphTextItem();
  } else {
    item = form.addTextItem();
    if (it.rule) item.setValidation(FormApp.createTextValidation().setHelpText(it.wrong).requireTextMatchesPattern(it.rule).build()); // 填錯就不能往下、不能送出
  }
  item.setTitle(it.title).setHelpText(it.help).setRequired(it.required);
}

/** 不能開放的原因。取貨付款不收匯款資料；也不能讓客人送出後自己改數量 */
function checkForm_(form) {
  var out = [];
  form.getItems().forEach(function (x) {
    if (/[五5５]\s*碼|匯款|轉帳|銀行/.test(x.getTitle())) out.push('不能有「' + x.getTitle() + '」這一題');
  });
  if (form.canEditResponse()) out.push('要關掉「可以修改回覆」');
  if (!form.collectsEmail()) out.push('要打開「收集電子郵件地址」');
  return out;
}

/** 表單回應的那個分頁。Google 有時要過幾秒才建好，所以重新打開、多看幾次；真的等不到回傳 null */
function responseTab_(sheet) {
  for (var i = 0; i < 6; i++) {
    if (i) Utilities.sleep(2500);
    SpreadsheetApp.flush();
    var tab = SpreadsheetApp.openById(sheet.getId()).getSheets().filter(function (s) { return s.getLastColumn() > 2 && [LIST_TAB, POST_TAB, POST_TAB_2].indexOf(s.getName()) < 0; })[0];
    if (tab) return tab;
  }
  return null;
}

/** 「產品來源」要填的內容。標題照回應試算表實際的寫，不用自己打 */
function sourceRow_(g, sheet, tab) {
  var head = listed_(g) ? head_(g) : tab ? tab.getRange(1, 1, 1, tab.getLastColumn()).getValues()[0].map(String) : ['時間戳記', '電子郵件地址'];
  return [
    ['產品名稱', (g.測試 ? '【測試】' : '') + g.團名], ['回應試算表ID或網址', sheet.getUrl()], ['工作表名稱', listed_(g) ? LIST_TAB : tab ? tab.getName() : '表單回應 1'], ['啟用', '否'], ['匯款加減', '+' + g.包材], ['收款方式', '取貨付款'],
    ['欄:時間', head[0]], ['欄:Email', head[1]], ['欄:姓名', '姓名'], ['欄:電話', '電話'], ['欄:款式', '款式'], ['欄:數量', g.每人上限 === 1 ? '款式' : '數量'], ['欄:總金額', '款式'],
    ['欄:匯款末五碼', ''], ['欄:匯款金額', ''], ['欄:匯款時間', ''], ['欄:社群帳號', '脆 ID|LINE 社群暱稱'], ['欄:通知方式', ''], ['欄:取貨門市', ''], ['欄:消費者備註', '備註'],
  ];
}

function report_(g, form, sheet) {
  var tab = responseTab_(sheet);
  var last = g.測試 ? ['　測完要換正式的：把「測試」改成 false，再執行一次「建立表單」'] : ['　最後按右上角「發布」，把上面「給客人的網址」貼出去'];
  return [
    g.測試 ? '✅ 測試表單建好了，可以填了（只填假資料）' : '✅ 正式表單建好了，還沒開放填寫',
    '',
    '給客人的網址：' + form.getPublishedUrl(),
    '編輯頁：' + form.getEditUrl(),
    '回應試算表：' + sheet.getUrl(),
    '',
    '⚠ 到編輯頁設定（Google 不讓小程式代設）：',
    '　設定 → 回覆 →「收集電子郵件地址」選「已驗證」。這樣客人填的一定是他登入得了的帳號，不會打錯',
    '　同一頁 →「把回覆副本寄給填的人」選「一律」（Google 的字可能有點不同）。客人填完就會自動收到一封信，裡面有表單說明和他填的內容',
    '　上面的調色盤（自訂主題）→ 頁首「選擇圖片」→ 上傳橫幅；放好圖片，再設顏色 #E5763A',
  ].concat(listed_(g) ? ['　右上角「' + (g.測試 ? '已發布' : '發布') + '」→「設定截止日或回覆限制」→ 選「達到指定回覆數之後」→ 填 ' + (g.測試 ? 2 : g.總數) + ' → 儲存 → 再按一次儲存'] : [], last, listed_(g) ? [
    '',
    '額滿以後：',
    '　1. 回來這裡，上面選「公告名單」→ 執行',
    '　2. 照它印出來的步驟：先匯入系統，再把名單貼到社群',
  ] : [], listed_(g) && g.測試 ? [
    '',
    '測試怎麼試（要 2 個 Google 帳號，手機填不一樣的）：',
    '　1. 甲先填、乙再填 → 執行「公告名單」：名單上只有甲',
    '　2. 「第二波數量」填 1，執行「開放給大家」→ 照它說的改上限',
    '　3. 甲再打開表單：不能填。乙再打開：可以填，而且不用驗證碼',
    '　4. 乙填完，再執行「公告名單」：第二波名單上是乙',
  ] : [], [
    '',
    '⚠ 回應試算表不要開「知道連結的人都能看」，裡面有客人的電話',
    '',
    '「產品來源」這樣填' + (g.測試 ? '（產品代碼用還沒用過的 1 個英文字母 A～Z；名稱開頭的「【測試】」要留著，試完才能在後台「更多」→「清除測試團」清掉。只填假資料）' : '（產品代碼用還沒用過的 1 個英文字母 A～Z；「啟用」先填「否」，都確認好再改「是」。留空白會直接開始同步）') + '：',
  ], tab || listed_(g) ? [] : ['⚠ 回應試算表還沒準備好。請打開它，看「工作表名稱」「欄:時間」「欄:Email」和第一列的標題是不是一樣'], sourceRow_(g, sheet, tab).map(function (x) { return '　' + x[0] + '：' + (x[1] || '（留空白）'); })).join('\n');
}

// ===== 額滿以後：公告名單、開放給大家 =====
// 人是直接從表單讀的（不是回應試算表）：試算表被排序、少一列都不影響。

/**
 * 額滿後選「公告名單」按執行。照送出時間排出這一波的前幾名，做兩頁：
 *   「匯入名單」：系統只讀這一頁，名單外的人不會進系統
 *   「公告名單」：貼到社群的字，只有送出時間、姓、手機末 3 碼
 * 可以重複執行：已經在名單上的順序不會變，新的接在後面。
 */
function 公告名單() {
  var g = 這一團;
  if (!listed_(g)) throw new Error('這一團沒有填「總數」，不用排名單，訂單會自動進系統');
  var f = saved_(g);
  if (!(quota_(g, f) > 0)) throw new Error('已經開放第二波了，但上面的「第二波數量」是 0。請改回當時開放的數量，存檔再執行');
  var form = FormApp.openById(f.form);
  checkTitles_(g, form);
  var sheet = SpreadsheetApp.openById(f.sheet);
  var p = pick_(g, f, form, sheet);
  if (!p.listed.length && !p.add.length) throw new Error('這張表單還沒有人填：' + form.getEditUrl());

  var head = head_(g);
  var list = sheet.getSheetByName(LIST_TAB);
  if (!list) {
    list = sheet.insertSheet(LIST_TAB);
    list.protect().setDescription('系統讀這一頁，不要排序、刪除或插入列').setWarningOnly(true);
    list.getRange(1, 1, 1, head.length).setValues([head]);
  }
  if (p.add.length) {
    var at = p.listed.length + 2;
    if (at + p.add.length - 1 > list.getMaxRows()) list.insertRowsAfter(list.getMaxRows(), p.add.length);
    list.getRange(at, 1, p.add.length, 1).setNumberFormat('yyyy/m/d hh:mm:ss');
    // 前面加 ' ＝當成文字：電話開頭的 0 不會掉，客人打 = 開頭的字也不會變成公式
    list.getRange(at, 1, p.add.length, head.length).setValues(p.add.map(function (x) {
      return [new Date(x.sec * 1000)].concat([x.email].concat(head.slice(2).map(function (t) { return x.a[t] || ''; })).map(function (v) { return v === '' ? '' : "'" + v; }));
    }));
  }
  SpreadsheetApp.flush();
  var want = p.listed.concat(p.add);
  if (keys_(onList_(g, list)) !== keys_(want)) throw new Error('「匯入名單」和算出來的不一樣，先不要公告。請把這一段貼給幫你維護的人');

  var wave = want.slice(base_(f));
  var tab = f.第二波 ? POST_TAB_2 : POST_TAB;
  var post = sheet.getSheetByName(tab) || sheet.insertSheet(tab);
  var lines = postText_(g, wave, f.第二波).split('\n').map(function (t) { return [t]; });
  post.clearContents();
  if (lines.length > post.getMaxRows()) post.insertRowsAfter(post.getMaxRows(), lines.length);
  post.getRange(1, 1, lines.length, 1).setNumberFormat('@').setValues(lines);
  post.setColumnWidth(1, 640);

  var short = quota_(g, f) - wave.length;
  var out = [
    '✅ ' + (f.第二波 ? '第二波的' : '') + '名單排好了，共 ' + wave.length + ' 名（這次新增 ' + p.add.length + ' 名）',
  ].concat(p.dup.length ? ['', '⚠ 這幾份不算，沒有放進名單（手機或帳號已經買過，或同一支手機填了兩次）：'].concat(p.dup.map(who_)) : [],
    p.more.length ? ['', '⚠ 多收了 ' + p.more.length + ' 份，沒有放進名單：'].concat(p.more.map(who_), f.第二波 ? [] : ['　執行「開放給大家」以後，他們可以再填一次，和大家一起照時間排']) : [],
    short > 0 ? ['', '⚠ 還差 ' + short + ' 名才滿 ' + quota_(g, f) + '。要繼續收：表單右上角「已發布」→ 回覆限制改成 ' + (p.total + short) + '，打開「接受回應」→ 儲存'] : [], [
      '',
      '接下來（照順序，先匯入再公告，客人才不會登入後看不到）：',
      '　1. 「產品來源」這一團的「啟用」改成「是」（第一次才要）→ 到後台按「更新訂單」→ 看這一團是不是共 ' + want.length + ' 筆',
      '　2. 打開 ' + sheet.getUrl() + ' →「' + tab + '」那一頁 → 點最上面的 A 選整欄 → 複製 → 貼到' + where_(g, f.第二波),
      '⚠ 「匯入名單」那一頁不要排序、刪除或插入列',
    ]).join('\n');
  console.log(out);
  return out;
}

/**
 * VIP 買完，用同一張表單開放給大家：先填「第二波數量」，再選「開放給大家」按執行。
 *   買過的人：Google 不讓同一個帳號再填；換帳號但手機一樣，也不會排進名單
 *   沒買到的人：把他在表單裡的舊回覆刪掉，同一個帳號就可以再填。舊的那份不算，沒有優先
 *   （回應試算表還留著他原本填的，不會不見）
 */
function 開放給大家() {
  var g = 這一團;
  var bad = checkGroup_(g);
  if (bad) throw new Error(bad);
  if (!listed_(g)) throw new Error('這一團沒有填「總數」');
  if (!(g.第二波數量 > 0)) throw new Error('先在上面「第二波數量」填這次要再賣幾' + g.單位 + '，存檔再執行');
  var f = saved_(g);
  checkTitles_(g, FormApp.openById(f.form));
  if (f.開好了) throw new Error('已經開放過了，不用再執行。額滿後請選「公告名單」');
  var form = FormApp.openById(f.form);
  var sheet = SpreadsheetApp.openById(f.sheet);
  if (!f.第二波) {
    var p = pick_(g, f, form, sheet);
    if (!p.listed.length) throw new Error('先執行「公告名單」，把第一波買到的人排好，再開放給大家');
    if (p.add.length) throw new Error('還有 ' + p.add.length + ' 位應該在名單上、還沒排進去。先再執行一次「公告名單」');
    f.第二波 = { base: p.listed.length, at: Date.now() };
    save_(g, f); // 先記下來：做到一半斷線，再執行一次會接著做，不會把第二波的人當成第一波
  }
  var now = pick_(g, f, form, sheet);
  now.lost.forEach(function (x) { form.deleteResponse(x.id); });

  var gone = codePage_(g, form).map(function (x) { var t = x.getTitle(); form.deleteItem(x); return t; });
  var text = formText_(g, true);
  form.setDescription(text.description).setConfirmationMessage(text.done);
  closeText_(form, closedText_(g, true));
  var nick = text.items.filter(function (x) { return x.title === NICK; })[0];
  form.getItems().filter(function (x) { return x.getTitle() === NICK; }).forEach(function (x) { x.setHelpText(nick.help); });
  f.開好了 = true;
  save_(g, f);

  var left = form.getResponses().length;
  var out = [
    '✅ 可以開放給大家了：驗證碼拿掉了，說明也改成第二波 ' + quota_(g, f) + ' ' + g.單位,
    '　拿掉的題目：' + (gone.join('、') || '（沒有）') + '。最上面的說明換成小程式裡的版本，您在表單上改過的字要再改一次',
    '　第一波買到的 ' + f.第二波.base + ' 位：不能再填',
    '　第一波沒買到的 ' + now.lost.length + ' 份：舊的不算，他們可以再填一次，和大家一起照時間排',
    '',
    '接下來：打開 ' + form.getEditUrl() + ' → 右上角「已發布」→ 把回覆限制改成 ' + (left + quota_(g, f)) + ' → 打開「接受回應」→ 儲存',
    '（表單裡還有第一波的 ' + left + ' 份，再收 ' + quota_(g, f) + ' 份就滿）',
    '額滿後，一樣執行「公告名單」。',
  ].join('\n');
  console.log(out);
  return out;
}

var CODE_TITLE = '一滴成島 💧 群內優先 驗證碼';
var CODE_NEXT = '下單資料';
var NICK = 'LINE 社群暱稱';

/** 題目的標題改過，系統就讀不到那一題：先停下來 */
function checkTitles_(g, form) { var has = form.getItems().map(function (x) { return x.getTitle(); }); var miss = head_(g).slice(2).filter(function (t) { return has.indexOf(t) < 0; }); if (miss.length) throw new Error('表單上找不到這幾題：' + miss.join('、') + '。標題被改過或刪掉了，請改回來再執行一次（題目下面的說明可以改）'); }
/** 驗證碼那一頁：第一個換頁，和它前面的填空題（照片留著）。照位置找，標題改過也找得到 */
function codePage_(g, form) { var all = form.getItems(); var at = all.map(function (x) { return x.getType(); }).indexOf(FormApp.ItemType.PAGE_BREAK); return all.slice(0, at + 1).filter(function (x, i) { return i === at || (x.getType() === FormApp.ItemType.TEXT && head_(g).indexOf(x.getTitle()) < 0); }); }

function key_(g) { return (g.測試 ? '測試｜' : '正式｜') + g.團名; }
function save_(g, f) { PropertiesService.getScriptProperties().setProperty(key_(g), JSON.stringify(f)); }
function saved_(g) {
  var v = PropertiesService.getScriptProperties().getProperty(key_(g));
  if (!v) throw new Error('找不到' + (g.測試 ? '測試' : '正式') + '表單「' + g.團名 + '」。「測試」和「團名」要和建表單時一樣，而且要在同一個專案裡執行');
  return JSON.parse(v);
}
/** 正式表單建過、而且有人填：回傳表單的網址；沒有就是空字串 */
function filled_(g) {
  var v = PropertiesService.getScriptProperties().getProperty(key_(g));
  if (!v) return '';
  try {
    var form = FormApp.openById(JSON.parse(v).form);
    return form.getResponses().length ? form.getEditUrl() : '';
  } catch (e) { return ''; } // 那張已經刪掉了
}

/** 這一波要賣幾份。測試表單一波 1 份，才不用填 180 份來試 */
function quota_(g, f) { return g.測試 ? 1 : f.第二波 ? g.第二波數量 : g.總數; }
/** 第一波有幾個人（第二波從後面接著排） */
function base_(f) { return f.第二波 ? f.第二波.base : 0; }

/** 「匯入名單」的標題：不放驗證碼那一題 */
function head_(g) {
  return ['時間戳記', '電子郵件地址'].concat(formText_(g, true).items.filter(function (x) { return x.type !== 'page'; }).map(function (x) { return x.title; }));
}
function tel_(v) { var t = String(v || '').replace(/\D/g, ''); return t.length === 9 ? '0' + t : t; }
/** 同一個人的記號：送出時間（到秒）＋帳號 */
function person_(sec, email, name, tel) {
  email = String(email).trim().toLowerCase();
  return { sec: sec, email: email, name: String(name || ''), tel: tel_(tel), key: sec + ' ' + email };
}
function keys_(list) { return list.map(function (x) { return x.key; }).join(); }

/** 表單裡的每一份回覆，照送出時間排 */
function answers_(form) {
  return form.getResponses().map(function (r) {
    var a = {};
    r.getItemResponses().forEach(function (x) { a[x.getItem().getTitle()] = String(x.getResponse()); });
    var ms = r.getTimestamp().getTime();
    var x = person_(Math.floor(ms / 1000), r.getRespondentEmail(), a.姓名, a.電話);
    x.ms = ms; x.id = r.getId(); x.a = a;
    return x;
  }).sort(function (a, b) { return a.ms - b.ms; });
}
/** 已經在「匯入名單」上的人 */
function onList_(g, list) {
  if (!list) return [];
  var head = head_(g);
  var v = list.getRange(1, 1, Math.max(list.getLastRow(), 1), head.length).getValues();
  if (v[0].join('|') !== head.join('|')) throw new Error('「匯入名單」的標題被改過，先不要公告。請用「檔案 → 版本記錄」還原');
  return v.slice(1).map(function (r, i) {
    if (!r[0] || !r[0].getTime) throw new Error('「匯入名單」第 ' + (i + 2) + ' 列的時間看不懂，是不是有人改過？請用「檔案 → 版本記錄」還原');
    return person_(Math.round(r[0].getTime() / 1000), r[1], r[head.indexOf('姓名')], r[head.indexOf('電話')]);
  });
}

/**
 * listed 已經在名單上、add 這次要加、more 這一波多收的、dup 不算的（買過，或同一支手機又填一次）、
 * lost 第一波沒買到的舊回覆（第二波不算，要刪掉他們才能再填）、total 表單裡有幾份
 */
function pick_(g, f, form, sheet) {
  var rows = answers_(form);
  var listed = onList_(g, sheet.getSheetByName(LIST_TAB));
  var on = {}, mails = {}, tels = {};
  listed.forEach(function (x) { on[x.key] = mails[x.email] = tels[x.tel] = true; });
  var bought = function (x) { return mails[x.email] || (g.同支手機只收一份 && tels[x.tel]); };
  var rest = rows.filter(function (x) { return !on[x.key]; });
  var lost = f.第二波 ? rest.filter(function (x) { return x.ms <= f.第二波.at && !bought(x); }) : [];
  if (f.第二波) rest = rest.filter(function (x) { return x.ms > f.第二波.at; });
  var dup = [];
  var ok = rest.filter(function (x) {
    if (bought(x)) { dup.push(x); return false; }
    mails[x.email] = tels[x.tel] = true;
    return true;
  });
  var room = Math.max(0, base_(f) + quota_(g, f) - listed.length);
  return { total: rows.length, listed: listed, add: ok.slice(0, room), more: ok.slice(room), dup: dup, lost: lost };
}

var TWO_CHAR = ['歐陽', '司馬', '上官', '諸葛', '司徒', '夏侯', '皇甫', '尉遲', '公孫', '慕容', '令狐', '宇文', '長孫', '東方', '獨孤', '南宮', '張簡', '范姜', '張廖'];
/** 只留姓：林小明 → 林○○；Amy → A○○ */
function surname_(name) {
  var s = Array.from(String(name).replace(/\s+/g, ''));
  if (!s.length) return '（沒寫）';
  var two = s.slice(0, 2).join('');
  return (s.length > 2 && TWO_CHAR.indexOf(two) >= 0 ? two : s[0].toUpperCase()) + '○○';
}
/** 台灣時間，例：12/27 20:00:03 */
function when_(sec) {
  var d = new Date((sec + 8 * 3600) * 1000);
  var p = function (n) { return (n < 10 ? '0' : '') + n; };
  return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
}
function who_(x) { return when_(x.sec) + '｜' + surname_(x.name) + '｜' + x.tel.slice(-3); }

/** 貼到社群的字：不可以有全名、完整手機、Email */
function postText_(g, list, second) {
  var one = g.款式.every(function (x) { return x[1] === g.款式[0][1]; });
  return [
    '【' + g.團名 + '】' + (second ? '第二波' : '') + '前 ' + list.length + ' 名名單',
    '',
    '順序｜送出時間｜姓｜手機末 3 碼',
  ].concat(list.map(function (x, i) { return (i + 1) + '｜' + who_(x); }), [
    '',
    '✅ 名單上有您：',
    '1. 用填表單的 Google 帳號登入 ' + g.查詢網址,
    '2. 核對手機、填取貨門市。沒填門市，團主不能寄出。',
    '',
    '💰 這團是貨到付款，' + (one ? '取貨時付 ' + money_(g.款式[0][1] + g.包材 + g.運費) + '。' : '取貨時付多少，登入就看得到。'),
    '⚠ 沒有取貨付款的人會列入黑名單，以後不能再買。',
    '',
    '名單上沒有您：這次沒有買到，不用付錢。' + (g.VIP驗證碼 && !second ? '之後如果開放給大家，您可以再填一次，和大家一起照時間排。' : ''),
  ]).join('\n');
}

// 商品照片（轉成文字的 JPG，放在表單最上面）。空白＝沒有照片
var 照片 = ``;
