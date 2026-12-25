/**
 * 建立「取貨付款」的下單表單（團主自己執行，一次建一張）。
 *
 * 怎麼用（用管理系統的那個 Google 帳號）：
 *   1. 打開 https://script.google.com/ → 新專案，把這個檔案全部貼進去。不要貼進團購系統本來的那個專案。
 *   2. 改下面「這一團的資料」，存檔。
 *   3. 上面選「建立表單」→ 執行 → 自己看過、按同意授權。
 *   4. 下面「執行記錄」會印出表單網址、回應試算表網址，還有「產品來源」要填什麼。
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
  截止: '',                // 例：1/10（日）晚上 10 點。留空＝寫「額滿就關單」
  包材: 5,                 // 每筆收一次，要和「產品來源」的「匯款加減」一樣
  運費: 39,                // 要和「設定」的「好賣+運費」一樣
  查詢網址: 'https://theresa0828.github.io/order/',
};

// ===== 下面不用改 =====

/** 選「建立表單」按執行 */
function 建立表單() {
  var g = 這一團;
  var bad = checkGroup_(g);
  if (bad) throw new Error(bad);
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
  form.setCustomClosedFormMessage(CLOSED_TEXT);
  if (g.測試) form.setPublished(true);

  var out = report_(g, form, sheet);
  console.log(out);
  return out;
}

var CLOSED_TEXT = '現在沒有開放填寫：還沒開始，或是已經額滿。有問題請私訊團主。';

/** 每個 Google 帳號只能填一次（測試表單不限，才能多填幾次試） */
function once_(g) { return g.每人上限 === 1 && !g.測試; }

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
  if (g.總數 && g.每人上限 !== 1) return '有填總數時，每人上限要是 1。Google 只會數表單份數，不會數總共幾' + g.單位;
  if (g.VIP驗證碼 && !/^[A-Za-z0-9\u4e00-\u9fff]{4,20}$/.test(g.VIP驗證碼)) return 'VIP 驗證碼要 4～20 個字，只能用英文、數字或中文，不要有空格和符號';
  if (/請改|請填/.test(g.VIP驗證碼 || '')) return '還沒填 VIP 驗證碼';
  if (!int(g.包材, 0, 200) || !int(g.運費, 0, 200)) return '包材、運費要是 0～200 的整數';
  var top = Math.max.apply(null, g.款式.map(function (x) { return x[1]; })) * g.每人上限 + g.包材 + g.運費;
  if (top > 20000) return '買到上限要付 $' + top + '，超過好賣+一包最多收的 20000。請降低每人上限';
  return '';
}

function money_(n) { return '$' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

/** 表單上所有的字（先給團主看過再建） */
function formText_(g) {
  var prices = g.款式.map(function (x) { return x[1]; }).filter(function (p, i, a) { return a.indexOf(p) === i; }).sort(function (a, b) { return a - b; });
  var pay = [];
  if (g.每人上限 === 1) pay = prices.map(function (p) { return '・' + (prices.length > 1 ? '單價 ' + money_(p) + ' 的：' : '一' + g.單位 + ' ' + money_(p) + '，') + '取貨時付 ' + money_(p + g.包材 + g.運費); });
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
      '📌 ' + (g.每人上限 === 1 ? '每人限購 1 ' : '每人最多 ' + g.每人上限 + ' ') + g.單位 + '。' + (g.總數 ? '共 ' + g.總數 + ' ' + g.單位 + '，' : '') + (g.截止 ? g.截止 + '截止，額滿會提早關單。' : '額滿就關單。'),
    ], g.總數 ? ['📌 照送出時間排，前 ' + g.總數 + ' 份成立。最後一刻很多人同時送出，可能會多收幾份，多的不會出貨，團主會通知你。'] : [], list.length > 1 && g.每人上限 > 1 ? ['📌 一張表單選一款。想要兩款請填兩次，備註寫「併單」，可以裝同一包，運費只收一次。'] : [], [
      '📌 要登入 Google 帳號才能填。之後查訂單、填取貨門市，要用同一個帳號登入。',
      '📌 送出後不能自己修改，要改請私訊團主。',
    ]).join('\n'),
    done: ['收到了，不用匯款！', '', '請等 10 分鐘，再用填這張表單的 Google 帳號登入這裡，核對手機、填取貨門市：', g.查詢網址, '', '沒填門市，團主不能寄出。'].join('\n'),
    items: (g.VIP驗證碼 ? [
      { type: 'text', title: 'VIP 驗證碼', help: '這次先開放給 VIP。輸入團主給你的驗證碼，才能繼續往下填', required: true, rule: codeRule_(g.VIP驗證碼), wrong: '驗證碼不對，請再看一次團主給你的訊息' },
      { type: 'page', title: '下單資料', help: '' },
    ] : []).concat([
      { type: 'text', title: '姓名', help: '寄件會用這個名字，請填真實姓名', required: true },
      { type: 'text', title: '電話', help: '09 開頭，共 10 個數字。包裹到店會傳簡訊到這支手機', required: true, rule: '^09[0-9]{8}$', wrong: '手機要 09 開頭，共 10 個數字，中間不要加 - 或空格' },
      { type: 'choice', title: '款式', help: g.款式說明 || '', required: true, options: g.款式.map(function (x) { return x[0] + ' $' + x[1]; }) }, // 系統只認有 $ 的單價，不要拿掉
    ], g.每人上限 === 1 ? [] : [
      { type: 'choice', title: '數量', help: '每人最多 ' + g.每人上限 + ' ' + g.單位, required: true, options: Array.apply(null, Array(g.每人上限)).map(function (_, i) { return String(i + 1); }) },
    ], [
      { type: 'text', title: '脆 ID', help: '脆（Threads）個人頁上的英文帳號，例：abc_123。沒有用脆就填「無」', required: true, rule: '^\\s*(@?[A-Za-z0-9._]{2,30}|無)\\s*$', wrong: '只要填英文帳號，不用貼網址。沒有用脆就填「無」' },
      { type: 'text', title: 'LINE 社群暱稱', help: '你在我們 LINE 社群裡顯示的名字。沒有加入就填「無」', required: true },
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
    var tab = SpreadsheetApp.openById(sheet.getId()).getSheets().filter(function (s) { return s.getLastColumn() > 2; })[0];
    if (tab) return tab;
  }
  return null;
}

/** 「產品來源」要填的內容。標題照回應試算表實際的寫，不用自己打 */
function sourceRow_(g, sheet, tab) {
  var head = tab ? tab.getRange(1, 1, 1, tab.getLastColumn()).getValues()[0].map(String) : ['時間戳記', '電子郵件地址'];
  return [
    ['產品名稱', g.團名], ['回應試算表ID或網址', sheet.getUrl()], ['工作表名稱', tab ? tab.getName() : '表單回應 1'], ['啟用', '否'], ['匯款加減', '+' + g.包材], ['收款方式', '取貨付款'],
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
    '　（建議）同一頁把「回覆副本」設成每次都寄給填的人。他會收到一封信，以後忘記用哪個帳號填，找那封信就知道',
  ].concat(g.總數 ? ['　回覆 → 設定結束日期或回覆上限 → 打開「達到指定回覆數之後」→ 填 ' + (g.測試 ? '2（測試填 2 份就好，看第 3 份是不是進不去）' : g.總數)] : [], last, [
    '',
    '⚠ 回應試算表不要開「知道連結的人都能看」，裡面有客人的電話',
    '',
    '「產品來源」這樣填' + (g.測試 ? '（測試表單不要接到真的試算表）' : '（產品代碼用還沒用過的英文字母；「啟用」先填「否」，都確認好再改「是」。留空白會直接開始同步）') + '：',
  ], tab ? [] : ['⚠ 回應試算表還沒準備好。請打開它，看「工作表名稱」「欄:時間」「欄:Email」和第一列的標題是不是一樣'], sourceRow_(g, sheet, tab).map(function (x) { return '　' + x[0] + '：' + (x[1] || '（留空白）'); })).join('\n');
}

// 商品照片（轉成文字的 JPG，放在表單最上面）。空白＝沒有照片
var 照片 = ``;
