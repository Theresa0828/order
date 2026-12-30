/**
 * 團購對帳出貨系統 — Google Apps Script 後端
 *
 * 放在「團購管理總表」試算表的 擴充功能 → Apps Script。
 *   1. 第一次使用：執行 setup()
 *   2. 想先用假資料測試：執行 createDemoData()
 *   3. 自動同步（每 10 分鐘）：執行 installAutoSync()
 *   4. 每日自動備份：執行 installAutoBackup()；總表整份不見時：執行 rebuildMaster()
 *   5. 出事時寄信給系統管理者：先執行 testNotify() 允許寄信
 *
 * 安全設計重點：
 *   - 每個請求都要附 Google 登入憑證（ID token），伺服器向 Google 驗證後才知道是誰。
 *   - 消費者只拿得到「查詢Email」等於自己 Google 帳號的訂單，姓名電話會遮蔽。
 *   - 後台只開放「管理員」工作表裡的 email。
 *   - 所有寫入都上鎖（LockService），並用「版本」欄位防止兩個人互相覆蓋。
 *   - 同步只會「新增」或「標記變動」，永遠不刪除訂單、不動對帳／出貨狀態。
 */

// ============================================================
// 常數
// ============================================================

var SHEETS = {
  SOURCES: '產品來源',
  ORDERS: '訂單',
  ADMINS: '管理員',
  LOG: '修改紀錄',
  SETTINGS: '設定',
  MSG: '訂單問題',
};
var MSG_HEAD = ['時間', '訂單編號', '角色', '誰', '內容', '圖片']; // 「圖片」是後來加的，舊的工作表寫入時自動補標題
// 一筆訂單的對話處理到哪：改狀態＝加一列（角色「狀態」），所以看得到誰、什麼時候改的。
// 消費者留言→自動「待回覆」；團主回覆→自動「處理中」（怎麼算在網頁 common.js 的 msgState）
var MSG_STATES = ['待回覆', '處理中', '處理完', '封存'];
var MSG_MAX_LEN = 300;      // 一則留言最多幾個字
var MSG_PER_HOUR = 5;       // 同一筆訂單，消費者每小時最多留幾則
var MSG_PER_ORDER = 30;     // 同一筆訂單，消費者最多留幾則
// 留言附的圖片（轉帳證明等）：網頁先縮小成 JPEG，存在另一份試算表，不會拖慢總表，也不用多要雲端硬碟權限
var IMG_SHEET = '圖片';
var IMG_CHUNK = 45000;      // 一格最多 5 萬字，圖片分段存
var IMG_CHUNKS = 6;
var IMG_MAX_B64 = 240000;   // 約 180 KB
var IMG_PER_ORDER = 10;     // 同一筆訂單，消費者最多傳幾張
var IMG_HEAD = ['圖片編號', '訂單編號', '時間', '誰', '內容1', '內容2', '內容3', '內容4', '內容5', '內容6'];

// 流程：填表單＋匯款＋回報後五碼 → 團主對帳（下單成功）→ 開好賣+ → 消費者到好賣+下單 → 出貨
var PAY_STATUS = ['未匯款', '待對帳', '下單成功', '金額有誤', '已取消', '已退款'];
// 取貨付款的團：填表單 → 直接「下單成功」（不用匯款、不用對帳），取貨時付全額
var PAY_COD = '取貨付款'; // 「產品來源」的「收款方式」、訂單的「收款方式」都寫這個；空白＝先匯款
var COD_PAY_STATUS = ['下單成功', '已取消', '已退款']; // 取貨付款的訂單只會有這三種
// 出貨流程：消費者在查詢頁填全家門市 → 團主匯出好賣+匯單檔上傳 → 好賣+寄出
// 「等填門市／待匯出」不是狀態，是看有沒有填門市算出來的（未匯入＋沒門市＝等填門市；未匯入＋有門市＝待匯出）
var SHIP_STATUS = ['未匯入', '已匯入好賣+', '已出貨', '缺貨'];
// 舊流程（消費者自己去好賣+下單）的狀態 → 新流程；migrateShipFlow() 一次換掉
var OLD_SHIP = { '等開好賣+': '未匯入', '請到好賣+下單': '未匯入', '已在好賣+下單': '已匯入好賣+' };

// 「訂單」工作表的欄位（順序固定，程式會檢查標題列，避免有人插入欄位造成錯位）
var ORDER_FIELDS = [
  ['orderId', '訂單編號'],
  ['product', '產品代碼'],
  ['productName', '產品名稱'],
  ['sourceRow', '來源列號'],
  ['formTime', '表單時間'],
  ['rawEmail', '表單Email'],
  ['email', '查詢Email'],
  ['name', '姓名'],
  ['phone', '電話'],
  ['variant', '款式'],
  ['qty', '數量'],
  ['amount', '應付金額'],
  ['payLast5', '匯款末五碼'],
  ['payAmount', '匯款金額'],
  ['payTime', '匯款時間'],
  ['expected', '應匯金額'],
  ['payRaw', '匯款填寫原文'],
  ['social', '社群帳號'],
  ['notify', '通知方式'],
  ['store', '全家門市'],
  ['buyerNote', '消費者備註'],
  ['payStatus', '對帳狀態'],
  ['shipStatus', '好賣+出貨狀態'],
  ['noteCustomer', '給消費者備註'],
  ['noteInternal', '內部備註'],
  ['amountCheck', '金額比對'],
  ['changed', '內容已變動'],
  ['sourceMissing', '來源已消失'],
  ['importedAt', '匯入時間'],
  ['updatedAt', '最後更新時間'],
  ['updatedBy', '最後更新者'],
  ['version', '版本'],
  // 以下是後來加的欄位：一律接在最後面，舊的總表第一次讀到時自動補上標題，原本的資料不會移動
  ['haomaiNo', '好賣+訂單編號'],
  ['haomaiAt', '好賣+回報時間'],
  ['storeCode', '全家店號'],       // 消費者在查詢頁填的 6 碼店號
  ['storeName', '全家店名'],       // 消費者填的店名，和店號一起確認
  ['storeAt', '門市填寫時間'],
  ['exportedAt', '匯出好賣+時間'], // 團主匯出匯單檔的時間
  ['hmStore', '好賣+取件門市'],    // 好賣+訂單檔帶回來的「店號 店名」，用來比對消費者填的
  ['shipNo', '寄件編號'],
  ['batch', '出貨批次'],          // 例：A1＝A 團第 1 批（一批最多 50 筆）
  ['seq', '批次序號'],            // 這一批的第幾個包裹：包裹上寫「A1-07 姓名 末3碼」
  ['packedAt', '包好時間'],       // 出貨幫手按「包好了」
  ['labeledAt', '貼單時間'],      // 出貨幫手按「貼好了」
  ['storeCheck', '門市檢查'],     // 店號和店名有沒有對上全家門市地圖（格式見 storeCheckOf_）；改了門市就自動失效、重新檢查
  ['origin', '訂單來源'],         // 空白＝表單；「補單」＝後台手動補的（沒有來源列號，同步不會碰）
  ['edited', '人工修改'],         // 後台改過的欄位，和表單上原本的值（JSON）。同步時靠它保留人工改的內容
  ['phoneCheck', '手機核對'],     // 本人再打一次、和訂單一樣（格式見 phoneOk_）；電話之後有改就自動失效、重新核對
  ['shipAsk', '取貨時間確認'],    // 本人說這次寄出能不能取貨（格式見 shipMark_）；寄出日改了就自動失效、重新確認
  ['refund', '隨包裹退款'],       // 多匯的錢要放進包裹退給他多少元；空白＝沒有。有寫的放在「最後包」那一堆
  ['join', '合成一包'],           // 同一團下兩筆、要裝同一包：每一筆都寫同一串編號（A-0005+A-0012），第一筆代表這一包（見 parcelOf_）
  ['deliver', '取貨方式'],        // 空白＝寄全家；「面交」＝不寄，離開門市、分批、出貨
  ['noCut', '沒先扣21'],          // 「是」＝匯款時沒先扣商品金額（21）。合成一包或面交時，這 21 就不用再收（見 payUnits_）
  ['wishSeen', '特別要求已看'],   // 團主看過備註後選的：決定｜時間｜當時相關留言幾則｜當時備註（見 wishSeen_）；之後改備註或又留言就失效
  ['payWay', '收款方式'],         // 空白＝先匯款；「取貨付款」＝不用匯款，取貨時付全額。訂單進來時就寫死，之後改「產品來源」不影響已經進來的
  ['joinOk', '社群通關碼'],       // 「本人輸入｜時間」或「團主放行｜時間」；空白＝還沒輸入，或不用輸入（見 codeNeed_）。通關碼本身不寫在這裡
];
var ADDED_FIELDS = { haomaiNo: 1, haomaiAt: 1, storeCode: 1, storeName: 1, storeAt: 1, exportedAt: 1, hmStore: 1, shipNo: 1,
  batch: 1, seq: 1, packedAt: 1, labeledAt: 1, storeCheck: 1, origin: 1, edited: 1, phoneCheck: 1, shipAsk: 1, refund: 1, join: 1,
  deliver: 1, noCut: 1, wishSeen: 1, payWay: 1, joinOk: 1 };
var BATCH_MAX = 50; // 一批最多幾包（好賣+一次取得寄件編號、出貨幫手一次包得完）
// 好賣+匯單：商品金額＋運費＝消費者取貨時付的錢（設定可改）
var HM_ITEM_DEFAULT = 21;
var HM_SHIP_DEFAULT = 39;
var HM_MAX_ROWS = 500; // 好賣+一個檔最多 500 筆
var HM_RULE = { itemMin: 10, itemMax: 20000, shipMax: 200, sumMin: 60, sumMax: 20000 }; // 好賣+收的金額範圍（一包）
var F = {};
var FIELD_LABEL = {};
ORDER_FIELDS.forEach(function (f, i) { F[f[0]] = i; FIELD_LABEL[f[0]] = f[1]; });
var NUM_FIELDS = { sourceRow: 1, qty: 1, amount: 1, payAmount: 1, expected: 1, version: 1, seq: 1 };

// 從表單回應讀進來的欄位（同步時比對是否變動）
var RAW_FIELDS = ['formTime', 'rawEmail', 'name', 'phone', 'variant', 'qty', 'amount', 'payLast5', 'payAmount', 'payTime',
  'social', 'notify', 'store', 'buyerNote', 'expected', 'payRaw'];

// 「產品來源」工作表：每個系統欄位對應到表單的哪個標題
// 預設值照「飄帶吊飾訂購表單」的題目。標題很長時只要填開頭幾個字（例如「匯款金額」），
// 多個欄位用 | 分隔。表單沒有這題就留空。
var MAP_COLS = [
  ['formTime', '欄:時間', '時間戳記'],
  ['rawEmail', '欄:Email', '電子郵件地址|電子郵件'], // 兩題都有時用第一個有填的（虎爺表單有兩個 Email 欄）
  ['name', '欄:姓名', '名字'],
  ['phone', '欄:電話', '電話'],
  ['variant', '欄:款式', '第 3 欄|訂購數量'],
  ['qty', '欄:數量', '訂購數量'],       // 「2組」→ 2；選項文字（例：一組10條 450）→ 選了幾個選項
  ['amount', '欄:總金額', '訂購數量'],  // 標題有單價（例：1組5張$150）→ 組數×單價；選項文字 → 最後的數字加總
  ['payLast5', '欄:匯款末五碼', '匯款末五碼'],
  ['payAmount', '欄:匯款金額', '匯款金額'], // 可以是「434」或「450+5-21=434」
  ['payTime', '欄:匯款時間', ''],
  ['social', '欄:社群帳號', '脆帳號/LINE'],
  ['notify', '欄:通知方式', '【出貨通知】'],
  ['store', '欄:取貨門市', '全家門市'],
  ['buyerNote', '欄:消費者備註', '備註或特殊需求'],
];
// 匯款加減：應匯金額 = 訂購金額 + 這一格（例：+5-21 = 包材 5 元、開賣場折 21 元）
var SOURCE_BASE_HEAD = ['產品代碼', '產品名稱', '回應試算表ID或網址', '工作表名稱', '啟用', '好賣+連結', '匯款加減'];
var DEFAULT_ADJUST = '+5-21';
// 選填的欄位（舊的「產品來源」沒有這一欄也能用）：取貨付款的團填「取貨付款」，匯款的團留空白
var SOURCE_PAY_HEAD = '收款方式';
// 全站上限（每 10 分鐘）：防止有人大量送假請求，把 Google 每天的驗證額度用光，或一直亂猜電話＋末五碼
// 60 次／10 分鐘 → 一天最多約 8,600 次失敗，Google 每天約 2 萬次的額度一定還有剩給真的消費者
var TOKEN_FAIL_CAP = 60;
var LOOKUP_FAIL_CAP = 60;
var WINDOW_MIN = 10;
// 這些題目不是每張表單都有：找不到就略過，不算錯誤
var OPTIONAL_MAP = { payTime: 1, social: 1, notify: 1, store: 1, buyerNote: 1 };

// 後台可以修改的欄位
var EDITABLE = {
  payStatus: 1, shipStatus: 1, noteCustomer: 1, noteInternal: 1, email: 1, changed: 1, haomaiNo: 1,
  storeCode: 1, storeName: 1, shipNo: 1, storeCheck: 1, phoneCheck: 1, shipAsk: 1, refund: 1, joinOk: 1,
};

// 「改單」可以改的欄位（訂單內容）。一定要寫原因，每個欄位的舊值、新值都記在「修改紀錄」
var ORDER_EDITABLE = {
  name: 1, phone: 1, social: 1, notify: 1, variant: 1, qty: 1, amount: 1, expected: 1,
  payLast5: 1, payAmount: 1, payTime: 1, buyerNote: 1,
};
var ADDED_ID_FROM = 9001; // 補單的編號從 A-9001 開始，和表單來的（A-0001…）分開
var LOG_HEAD = ['時間', '操作者', '動作', '訂單編號', '欄位', '舊值', '新值', '原因', '身分']; // 「原因」「身分」是後來加的，舊的工作表寫入時自動補標題
var ROLE_TEXT = { sysadmin: '系統管理者', admin: '團主', helper: '出貨幫手' };

var TZ = 'Asia/Taipei';

// ============================================================
// 網頁入口
// ============================================================

function doGet() {
  return ContentService.createTextOutput('團購對帳系統 API 運作中').setMimeType(ContentService.MimeType.TEXT);
}

function doPost(e) {
  var out;
  try {
    var body = e && e.postData && e.postData.contents;
    if (!body || body.length > 2000000) throw userErr_('BAD_REQUEST', '請求格式錯誤');
    var req = JSON.parse(body);
    var t0 = Date.now();
    out = route_(req);
    console.log(String(req.action || '').slice(0, 20) + ' ' + (Date.now() - t0) + 'ms');
  } catch (err) {
    if (err && err.userMessage) {
      out = { ok: false, error: err.code, message: err.userMessage };
    } else {
      console.error(err && err.stack ? err.stack : err);
      out = { ok: false, error: 'SERVER', message: '系統發生錯誤，請稍後再試' };
    }
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function route_(req) {
  PLANS_ = null;
  BATCHES_ = null;
  BOARD_ = null;
  GATE_ = null;
  var action = String(req.action || '');
  if (action === 'lookup') return apiLookup_(req.phone, req.last5); // 沒有 Gmail 的消費者
  if (action === 'contact') return { ok: true, contact: publicSettings_().contact }; // 還沒登入的人要知道問題寄給誰；只給這一格，不給別的設定
  if (action === 'board') return apiBoard_(); // 各團進度：不用登入，只有團名、步驟、日期、團主的一句話
  if (action === 'setStore' && !req.token) return apiSetStore_({ phone: req.phone, last5: req.last5 }, req);
  if (action === 'checkStore' && !req.token) return apiCheckStore_({ phone: req.phone, last5: req.last5 }, req);
  if (action === 'checkPhone' && !req.token) return apiCheckPhone_({ phone: req.phone, last5: req.last5 }, req);
  if (action === 'joinCode' && !req.token) return apiJoinCode_({ phone: req.phone, last5: req.last5 }, req);
  if (action === 'shipAnswer' && !req.token) return apiShipAnswer_({ phone: req.phone, last5: req.last5 }, req);
  if (action === 'ask' && !req.token) return apiAsk_({ phone: req.phone, last5: req.last5 }, req.orderId, req.text, req.image);
  if (action === 'getImage' && !req.token) return apiGetImage_({ phone: req.phone, last5: req.last5 }, req.id);
  var email = verifyIdToken_(req.token);

  if (action === 'myOrders') return apiMyOrders_(email);
  if (action === 'setStore') return apiSetStore_({ email: email }, req);
  if (action === 'checkStore') return apiCheckStore_({ email: email }, req);
  if (action === 'setPhone') return apiSetPhone_(email, req);
  if (action === 'checkPhone') return apiCheckPhone_({ email: email }, req);
  if (action === 'joinCode') return apiJoinCode_({ email: email }, req);
  if (action === 'shipAnswer') return apiShipAnswer_({ email: email }, req);
  if (action === 'ask') return apiAsk_({ email: email }, req.orderId, req.text, req.image);
  if (action === 'getImage') return apiGetImage_(isAdmin_(email) ? null : { email: email }, req.id); // 團主每張都能看，其他人只能看自己訂單的

  // 出貨幫手頁：團主和出貨幫手都能用（出貨幫手只看得到包貨、貼單需要的資料）
  if (action === 'shipList' || action === 'shipMark' || action === 'shipBatch') {
    if (!isStaff_(email)) throw userErr_('FORBIDDEN', '此帳號沒有出貨權限');
    if (action === 'shipList') return apiShipList_(email);
    if (action === 'shipMark' && req.items !== undefined) return apiShipPack_(email, req.items, req.what, req.on === true);
    if (action === 'shipMark') return apiShipMark_(email, req.orderId, req.what, req.on === true, req.refund);
    return apiShipBatch_(email, req.batch, req.orderIds, req.undo === true, req.sentOn);
  }

  // 出貨幫手也從後台網址登入：告訴前端改開出貨幫手頁（其他後台功能一樣不能用）
  if (!isAdmin_(email) && action === 'adminList' && isStaff_(email)) throw userErr_('HELPER', '出貨幫手帳號：請用出貨幫手頁');
  if (!isAdmin_(email)) throw userErr_('FORBIDDEN', '此帳號沒有後台權限');
  switch (action) {
    case 'adminList': return apiAdminList_(email);
    case 'sync': return apiSync_(email, req);
    case 'update': return apiUpdate_(email, req.changes);
    case 'editOrder': return apiEditOrder_(email, req);
    case 'addOrder': return apiAddOrder_(email, req);
    case 'log': return apiLog_(req);
    case 'exportHaomai': return apiExportHaomai_(email, req.orderIds, req.oneBox === true);
    case 'importHaomai': return apiImportHaomai_(email, req.items);
    case 'makeBatch': return apiMakeBatch_(email, req.product, req.orderIds, req.batch, req.seqs);
    case 'setShipPlan': return apiSetShipPlan_(email, req);
    case 'setBoard': return apiSetBoard_(email, req);
    case 'unbatch': return apiUnbatch_(email, req.orderIds, req);
    case 'dissolveBatch': return apiDissolveBatch_(email, req);
    case 'delayBatch': return apiDelayBatch_(email, req);
    case 'holdShip': return apiHoldShip_(email, req.orderId);
    case 'joinOrders': return apiJoinOrders_(email, req.groups, req.on === true, req);
    case 'setWish': return apiSetWish_(email, req);
    case 'labelPrint': return apiLabelPrint_(email, req);
    case 'rejectHaomai': return apiRejectHaomai_(email, req);
    case 'checkStores': return apiCheckStores_(email);
    case 'previewAs': return apiPreviewAs_(req.orderId);
    case 'reply': return apiReply_(email, req.orderId, req.text, req.done === true, req.image, req.status);
    case 'msgStatus': return apiMsgStatus_(email, req.orderId, req.status);
    case 'messages': return { ok: true, messages: readMessages_() };
    case 'backupList': return apiBackupList_();
    case 'backupNow': return apiBackupNow_(email);
    case 'backupAck': return apiBackupAck_(email);
    case 'backupCompare': return apiBackupCompare_(String(req.slot || ''));
    case 'backupRestore': return apiBackupRestore_(email, req);
    case 'backupRead': return apiBackupRead_(email, req);
    case 'backupSaved': return apiBackupSaved_();
    case 'testMail': return apiTestMail_();
    case 'testGroups': return apiTestGroups_(email);
    case 'clearTest': return apiClearTest_(email, req);
    default: throw userErr_('BAD_REQUEST', '未知的操作');
  }
}

// ============================================================
// 身分驗證
// ============================================================

function verifyIdToken_(token) {
  token = String(token || '');
  if (!token || token.length > 4096 || token.split('.').length !== 3) {
    throw userErr_('AUTH', '請重新登入');
  }
  var clientId = getSetting_('GOOGLE_CLIENT_ID');
  if (!clientId) throw userErr_('SETUP', '系統尚未設定 GOOGLE_CLIENT_ID');

  // 先在本機解開檢查 aud / exp，明顯無效的就不必向 Google 查詢
  var payload;
  try {
    var part = token.split('.')[1];
    payload = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(padB64_(part))).getDataAsString());
  } catch (e) {
    throw userErr_('AUTH', '請重新登入');
  }
  var nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== clientId || !payload.exp || Number(payload.exp) < nowSec) {
    throw userErr_('AUTH', '登入已過期，請重新登入');
  }
  var issLocal = payload.iss === 'accounts.google.com' || payload.iss === 'https://accounts.google.com';
  if (!issLocal || !payload.email) throw userErr_('AUTH', '請重新登入');

  var cache = CacheService.getScriptCache();
  var key = 'tok_' + sha256_(token);
  var hit = cache.get(key);
  if (hit === '-') throw userErr_('AUTH', '請重新登入');
  if (hit) return hit; // 已經驗證過的登入不受下面的上限影響

  // 最近 10 分鐘假憑證太多：先不再問 Google，保住每天的驗證額度
  var fk = windowKey_('tokfail');
  var fails = Number(cache.get(fk) || 0);
  if (fails >= TOKEN_FAIL_CAP) {
    throw userErr_('AUTH', '登入的人太多，請 10 分鐘後再試，或先用下方「電話＋末五碼」查詢');
  }
  var tokenFailed = function () { cache.put(fk, String(fails + 1), WINDOW_MIN * 60 + 60); cache.put(key, '-', 300); };

  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), {
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    tokenFailed();
    throw userErr_('AUTH', '請重新登入');
  }
  var info = JSON.parse(res.getContentText());
  var issOk = info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com';
  var verified = info.email_verified === true || info.email_verified === 'true';
  if (info.aud !== clientId || !issOk || !verified || !info.email || Number(info.exp) < nowSec) {
    tokenFailed();
    throw userErr_('AUTH', '請重新登入');
  }
  var email = String(info.email).toLowerCase();
  var ttl = Math.min(3500, Number(info.exp) - nowSec - 30);
  if (ttl > 60) cache.put(key, email, ttl);
  return email;
}

// 「管理員」工作表：D 欄「角色」寫「出貨幫手」的人只能用出貨幫手頁；「系統管理者」和團主一樣，另外多一個「清除測試團」；空白或其他＝團主
function isAdmin_(email) {
  var ne = normEmail_(email);
  return readAdmins_().some(function (a) { return a.enabled && a.role !== 'helper' && normEmail_(a.email) === ne; });
}

/** 名單上啟用中的「系統管理者」（團主不算） */
function isSysadmin_(email) {
  var ne = normEmail_(email);
  return readAdmins_().some(function (a) { return a.enabled && a.role === 'sysadmin' && normEmail_(a.email) === ne; });
}

function isStaff_(email) {
  var ne = normEmail_(email);
  return readAdmins_().some(function (a) { return a.enabled && normEmail_(a.email) === ne; });
}

function readAdmins_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('admins');
  if (hit) return JSON.parse(hit);
  var sh = sheet_(SHEETS.ADMINS);
  var v = sh.getDataRange().getValues().slice(1);
  var list = v.filter(function (r) { return String(r[0]).trim(); }).map(function (r) {
    return {
      email: String(r[0]).trim().toLowerCase(),
      name: String(r[1] || '').trim(),
      enabled: isOn_(r[2]),
      role: /幫手|helper/i.test(String(r[3] || '')) ? 'helper' : /系統管理/.test(String(r[3] || '')) ? 'sysadmin' : 'admin',
    };
  });
  cache.put('admins', JSON.stringify(list), 60);
  return list;
}

/** 這個人的身分（寫進修改紀錄）；不在名單裡（消費者、系統）＝空白 */
function roleText_(email) {
  var ne = normEmail_(email);
  var a = readAdmins_().filter(function (x) { return normEmail_(x.email) === ne; })[0];
  return a ? ROLE_TEXT[a.role] : '';
}

// ============================================================
// 消費者查詢
// ============================================================

function apiMyOrders_(email) {
  var got = myOrdersData_(email);
  return withCommunity_({
    ok: true,
    email: email,
    isAdmin: isAdmin_(email),
    settings: publicSettings_(),
    orders: attachMsgs_(got.orders),
    otherPhoneOrders: got.otherPhoneOrders,
    otherPhoneGmail: got.otherPhoneGmail,
    board: boardsSafe_(),
  }, got.orders);
}

/** 這個 Email 的訂單（不含留言）。快取 10 分鐘，訂單一有變動就換新的快取。 */
function myOrdersData_(email) {
  var ne = normEmail_(email);
  var cache = CacheService.getScriptCache();
  var key = 'q11_' + getDataVersion_() + '_' + gateSig_() + '_' + keyedHash_(ne).slice(0, 32);
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var t = readOrders_();
  var mine = t.rows.filter(function (r) { return r[F.orderId] && normEmail_(r[F.email]) === ne; });
  // 同一支手機、但用其他 Email 下的訂單：只回傳筆數，不回傳內容（要看內容得用電話＋末五碼查）
  var phones = {};
  mine.forEach(function (r) { var p = normPhone_(r[F.phone]); if (p) phones[p] = true; });
  var others = t.rows.filter(function (r) {
    return r[F.orderId] && phones[normPhone_(r[F.phone])] && normEmail_(r[F.email]) !== ne &&
      r[F.payStatus] !== '已取消' && r[F.payStatus] !== '已退款';
  });
  // 其中幾筆不能用末五碼查：那支手機的訂單全部是取貨付款，沒有末五碼，只能用另一個 Gmail 登入
  var hasPay = {};
  t.rows.forEach(function (r) { if (r[F.orderId] && !isCod_(r)) hasPay[normPhone_(r[F.phone])] = true; });
  var gmail = others.filter(function (r) { return !hasPay[normPhone_(r[F.phone])]; }).length;
  var got = { orders: mine.map(function (r) { return publicOrder_(r, t); }), otherPhoneOrders: others.length, otherPhoneGmail: gmail };
  boardsSafe_(t); // 訂單表已經在手上，順便算好各團進度，等一下就不用再讀一次
  var str = JSON.stringify(got);
  if (str.length < 90000) cache.put(key, str, 600);
  return got;
}

/**
 * 沒有 Gmail 的消費者：用下單電話＋匯款末五碼查詢。
 * 兩個都對才回傳；同一支電話錯 5 次鎖 1 小時，全站 10 分鐘內錯太多次也會暫停，避免有人亂猜。
 */
function apiLookup_(phone, last5) {
  var p = normPhone_(phone);
  var l = toHalf_(last5).replace(/\D/g, '');
  if (!/^09\d{8}$/.test(p) || !/^\d{5}$/.test(l)) throw userErr_('BAD_REQUEST', '請輸入 10 碼手機號碼和 5 碼匯款末五碼');
  var cache = CacheService.getScriptCache();
  var fk = 'lf_' + keyedHash_(p).slice(0, 24);
  var fails = Number(cache.get(fk) || 0);
  var gk = windowKey_('lfall');
  var gfails = Number(cache.get(gk) || 0);
  if (fails >= 5) throw userErr_('LIMIT', '這支電話試太多次了，請 1 小時後再試，或' + askAdmin_());
  if (gfails >= LOOKUP_FAIL_CAP) throw userErr_('LIMIT', '查詢的人太多，請 10 分鐘後再試，或改用 Gmail 登入');

  var key = 'p11_' + getDataVersion_() + '_' + gateSig_() + '_' + keyedHash_(p).slice(0, 32);
  var hit = cache.get(key);
  var orders;
  if (hit) {
    orders = JSON.parse(hit);
  } else {
    var t = readOrders_();
    orders = t.rows
      .filter(function (r) { return r[F.orderId] && normPhone_(r[F.phone]) === p; })
      .map(function (r) { return publicOrder_(r, t); });
    boardsSafe_(t);
    var s = JSON.stringify(orders);
    if (s.length < 90000) cache.put(key, s, 600);
  }
  var match = orders.some(function (o) { return String(o.payLast5).split('/').indexOf(l) >= 0; });
  if (!match) {
    cache.put(fk, String(fails + 1), 3600);
    cache.put(gk, String(gfails + 1), WINDOW_MIN * 60 + 60);
    throw userErr_('NOT_FOUND', '電話或末五碼對不上，請確認是下單時填的（這支電話還能試 ' + (4 - fails) + ' 次）');
  }
  return withCommunity_({ ok: true, phone: maskPhone_(p), settings: publicSettings_(), orders: attachMsgs_(orders), board: boardsSafe_() }, orders);
}

/**
 * 團主看「這位消費者查詢時看到的畫面」：
 * 一份是他用 Gmail 登入看到的（依表單 Email），一份是他用電話＋末五碼查看到的（依電話）。
 * 只有管理員能用；回傳的內容和消費者自己查詢時完全一樣（姓名電話一樣遮蔽）。
 */
function apiPreviewAs_(orderId) {
  var id = String(orderId || '');
  var t = readOrders_();
  var row = null;
  for (var i = 0; i < t.rows.length; i++) if (String(t.rows[i][F.orderId]) === id) { row = t.rows[i]; break; }
  if (!row) throw userErr_('NOT_FOUND', '找不到這筆訂單，請重新整理後台');
  var ne = normEmail_(row[F.email]);
  var p = normPhone_(row[F.phone]);
  var live = t.rows.filter(function (r) { return r[F.orderId]; });
  // 電話查詢要末五碼：全部都是取貨付款的人沒有末五碼，用不了，不要讓團主以為他可以
  var sameTel = /^09\d{8}$/.test(p) ? live.filter(function (r) { return normPhone_(r[F.phone]) === p; }) : [];
  if (sameTel.every(isCod_)) sameTel = [];
  var emailOrders = ne ? live.filter(function (r) { return normEmail_(r[F.email]) === ne; }).map(function (r) { return publicOrder_(r, t); }) : [];
  var phoneOrders = sameTel.map(function (r) { return publicOrder_(r, t); });
  return withCommunity_({
    ok: true,
    preview: true,
    name: maskName_(row[F.name]),
    email: String(row[F.email] || '').trim(),
    phone: sameTel.length ? maskPhone_(p) : '',
    settings: publicSettings_(),
    emailOrders: attachMsgs_(emailOrders),
    phoneOrders: attachMsgs_(phoneOrders),
    board: boardsSafe_(t),
  }, emailOrders.concat(phoneOrders));
}

/**
 * 消費者填取貨門市（全家 6 碼店號＋店名）。
 * 只能填自己的訂單；團主匯出給好賣+之後就鎖住（要改請留言給團主）。
 * 要輸入社群通關碼的（codeNeed_），沒輸入不能填；一起填的其他訂單也一樣，沒輸入的那筆會跳過。
 * applyAll：同一個人其他「還沒填門市、還沒匯出」的訂單也一起填（每筆還是分開寄）。
 * ship、arrive、ids：他在「這幾天能去取貨嗎？」按「可以取貨，但要改門市」。只改 ids（畫面上列的那幾筆），門市換好就算回答可以。
 * 只寫入店號、店名、填寫時間三格，其他欄位一律不動；每次都記在修改紀錄。
 */
function apiSetStore_(who, req) {
  var id = String(req.orderId || '');
  var code = cleanStoreCode_(req.storeCode);
  var name = cleanStoreName_(req.storeName);
  var phone = '';
  if (who.email === undefined) {
    var res = apiLookup_(who.phone, who.last5); // 電話＋末五碼要對，錯了一樣算失敗次數
    if (!res.orders.some(function (o) { return o.orderId === id; })) throw userErr_('FORBIDDEN', '這筆不是你的訂單');
    phone = normPhone_(who.phone);
  }
  var cache = CacheService.getScriptCache();
  var rk = 'str_' + id;
  var tries = Number(cache.get(rk) || 0);
  if (tries >= 10) throw userErr_('LIMIT', '這筆訂單修改太多次了，請 1 小時後再試，或留言給團主');
  // 店號和店名要對得上全家門市地圖才存；地圖暫時連不上就先收下，之後後台會補檢查
  var chk = checkStorePairs_([{ code: code, name: name }])[0];
  if (chk.state === 'bad') throw userErr_('STORE', storeBadText_(chk));
  if (chk.state === 'ok') name = chk.official.name;
  var mark = storeMark_(chk);
  var ask = req.ship || req.arrive ? { ship: req.ship, arrive: req.arrive, ids: Array.isArray(req.ids) ? req.ids.map(String) : [] } : null;

  return withLock_(function () {
    if (ask) PLANS_ = null; // 等鎖的時候，團主可能剛改過日期
    var t = readOrders_();
    var i = t.byId[id];
    if (i === undefined) throw userErr_('NOT_FOUND', '找不到這筆訂單');
    var row = t.rows[i];
    var isMine = function (r) {
      return phone ? normPhone_(r[F.phone]) === phone : normEmail_(r[F.email]) === normEmail_(who.email);
    };
    if (!isMine(row)) throw userErr_('FORBIDDEN', '這筆不是你的訂單');
    var why = storeLocked_(row);
    if (why) throw userErr_('STATE', why);
    if (codeNeed_(t, row)) throw userErr_('CODE', '請先輸入 LINE 社群的通關碼，才能填取貨門市。請重新整理這一頁');
    if (ask && !shipAsked_(row, ask)) throw userErr_('STATE', SHIP_OLD_TEXT);

    // 要一起填的：這筆＋（勾選時）自己其他還能改的：還沒填的、和這筆填錯成一樣的
    var targets = [i];
    var wrong = storeCheckOf_(row).state === 'bad' ? row[F.storeCode] + ' ' + row[F.storeName] : '';
    if (ask) {
      t.rows.forEach(function (r, k) {
        if (k !== i && ask.ids.indexOf(String(r[F.orderId])) >= 0 && isMine(r) && shipAsked_(r, ask) && !storeLocked_(r) && !codeNeed_(t, r)) targets.push(k);
      });
    } else if (req.applyAll === true) {
      t.rows.forEach(function (r, k) {
        if (k !== i && r[F.orderId] && isMine(r) && (!r[F.storeCode] || (wrong && r[F.storeCode] + ' ' + r[F.storeName] === wrong)) && !storeLocked_(r) && !codeNeed_(t, r)) targets.push(k);
      });
    }
    var now = nowStr_();
    var label = phone ? '消費者（電話 ' + maskPhone_(phone) + '）' : '消費者（' + normEmail_(who.email) + '）';
    var touched = {};
    var logs = [];
    targets.forEach(function (k) {
      var r = t.rows[k];
      var old = [r[F.storeCode], r[F.storeName]].filter(String).join(' ');
      if (ask) { logs.push(setAns_(r, ask, '可以', '', now, label)); touched[k] = 1; }
      if (String(r[F.storeCode]) === code && String(r[F.storeName]) === name) {
        if (mark && String(r[F.storeCheck]) !== mark) { r[F.storeCheck] = mark; touched[k] = 1; }
        return;
      }
      r[F.storeCode] = code;
      r[F.storeName] = name;
      r[F.storeCheck] = mark;
      r[F.storeAt] = now;
      r[F.version] = Number(r[F.version]) + 1;
      r[F.updatedAt] = now;
      r[F.updatedBy] = label;
      touched[k] = 1;
      logs.push([now, label, '消費者填門市', r[F.orderId], '取貨門市', old, code + ' ' + name]);
    });
    if (Object.keys(touched).length) {
      writeOrders_(t, touched);
      appendLog_(logs);
      bumpDataVersion_();
      cache.put(rk, String(tries + 1), 3600);
    }
    var orders = targets.map(function (k) { return publicOrder_(t.rows[k], t); });
    return { ok: true, orders: attachMsgs_(orders), count: ask ? targets.length : logs.length };
  });
}

/**
 * 消費者更正電話。兩種情況可以自己改，其他要換請留言給團主：
 *   1. 電話格式不對（少一碼、填市話…）
 *   2. 核對手機時發現和下單時填的不一樣，本人確認剛打的才對（req.confirmed），而且還沒開始包貨
 * 只給 Gmail 登入的人用：電話不對的訂單，本來就沒辦法用「電話＋末五碼」查到。
 * 同一個人填錯成一樣的其他訂單一起改；和後台改單一樣記住表單原本的值，同步時不會被蓋回去。
 */
function apiSetPhone_(email, req) {
  var id = String(req.orderId || '');
  var ne = normEmail_(email);
  var phone = normPhone_(req.phone);
  if (phoneBadText_(phone)) throw userErr_('BAD_REQUEST', '手機要 09 開頭、剛好 10 個數字');
  var cache = CacheService.getScriptCache();
  var rk = 'phn_' + keyedHash_(ne).slice(0, 24);
  var tries = Number(cache.get(rk) || 0);
  if (tries >= 10) throw userErr_('LIMIT', '修改太多次了，請 1 小時後再試，或在「訂單問題聯絡」留言給團主');
  cache.put(rk, String(tries + 1), 3600);
  return withLock_(function () {
    var t = readOrders_();
    var i = t.byId[id];
    if (i === undefined) throw userErr_('NOT_FOUND', '找不到這筆訂單');
    var isMine = function (r) { return normEmail_(r[F.email]) === ne; };
    if (!isMine(t.rows[i])) throw userErr_('FORBIDDEN', '這筆不是你的訂單');
    var canFix = function (r) { return !!phoneAskText_(r) || (req.confirmed === true && !phoneKeepText_(r)); };
    if (!canFix(t.rows[i])) throw userErr_('STATE', (req.confirmed === true && phoneKeepText_(t.rows[i])) || '這筆的電話現在不能在這裡改，要換電話請在「訂單問題聯絡」留言給團主');
    // 別人（其他 Email）已經在用的號碼不能直接改過去：改了就能用那支電話查到別人的訂單
    if (phoneTaken_(t, phone, isMine)) throw userErr_('STATE', PHONE_TAKEN_TEXT);
    var wrong = normPhone_(t.rows[i][F.phone]);
    var now = nowStr_();
    var label = '消費者（' + ne + '）';
    var touched = {};
    var logs = [];
    t.rows.forEach(function (r, k) {
      if (k !== i && !(r[F.orderId] && isMine(r) && normPhone_(r[F.phone]) === wrong && canFix(r))) return;
      var old = String(r[F.phone]);
      if (r[F.sourceRow] !== '') {
        var base = editedOf_(r);
        if (!has_(base, 'phone')) base.phone = old;
        if (String(base.phone) === phone) delete base.phone;
        r[F.edited] = Object.keys(base).length ? JSON.stringify(base) : '';
      }
      r[F.phone] = phone;
      r[F.phoneCheck] = phoneMark_(phone, now); // 剛剛本人打的，不用再核對一次
      bumpRow_(r, now, label);
      touched[k] = 1;
      logs.push([now, label, '消費者更正電話', r[F.orderId], FIELD_LABEL.phone, old, phone]);
    });
    writeLogged_(t, touched, logs);
    bumpDataVersion_();
    return { ok: true, orders: attachMsgs_(Object.keys(touched).map(function (k) { return publicOrder_(t.rows[Number(k)], t); })), count: logs.length };
  });
}

/**
 * 本人核對手機：不給他看下單時填的號碼，請他自己再打一次，系統比對。
 * 一樣 → 記在「手機核對」欄（同一個人、填同一支手機的其他訂單一起算）。
 * 不一樣 → 什麼都不改，只回傳第幾碼不同（不回傳下單時填的號碼），以及能不能自己改（why 空字串＝可以）。
 * 用「電話＋末五碼」查詢的人，查得到就代表他打的和訂單一樣，網頁會直接記下來，不用再打一次。
 */
function apiCheckPhone_(who, req) {
  var byPhone = who.email === undefined;
  var phone = normPhone_(byPhone ? who.phone : req.phone);
  if (phoneBadText_(phone)) throw userErr_('BAD_REQUEST', '手機要 09 開頭、剛好 10 個數字');
  if (byPhone) {
    apiLookup_(who.phone, who.last5); // 電話＋末五碼要對，錯了一樣算失敗次數
  } else {
    var cache = CacheService.getScriptCache();
    var rk = 'phc_' + keyedHash_(normEmail_(who.email)).slice(0, 24);
    var tries = Number(cache.get(rk) || 0);
    if (tries >= 10) throw userErr_('LIMIT', '核對太多次了，請 1 小時後再試，或在「訂單問題聯絡」留言給團主');
    cache.put(rk, String(tries + 1), 3600);
  }
  return withLock_(function () {
    var t = readOrders_();
    var isMine = function (r) {
      return byPhone ? normPhone_(r[F.phone]) === phone : normEmail_(r[F.email]) === normEmail_(who.email);
    };
    if (!byPhone) {
      var i = t.byId[String(req.orderId || '')];
      if (i === undefined) throw userErr_('NOT_FOUND', '找不到這筆訂單');
      var row = t.rows[i];
      if (!isMine(row)) throw userErr_('FORBIDDEN', '這筆不是你的訂單');
      if (storeLocked_(row)) throw userErr_('STATE', '這筆已經不用核對手機了，請重新整理');
      var was = normPhone_(row[F.phone]);
      if (was !== phone) {
        var diff = [];
        if (was.length === phone.length) for (var d = 0; d < phone.length; d++) if (was[d] !== phone[d]) diff.push(d);
        return { ok: true, same: false, diff: diff, why: phoneKeepText_(row) || (phoneTaken_(t, phone, isMine) ? PHONE_TAKEN_TEXT : '') };
      }
    }
    var now = nowStr_();
    var label = byPhone ? '消費者（電話 ' + maskPhone_(phone) + '）' : '消費者（' + normEmail_(who.email) + '）';
    var hits = [];
    t.rows.forEach(function (r, k) {
      if (r[F.orderId] && isMine(r) && normPhone_(r[F.phone]) === phone && !storeLocked_(r) && !phoneOk_(r)) hits.push(k);
    });
    if (hits.length) {
      appendLog_(hits.map(function (k) { return [now, label, '消費者核對手機', t.rows[k][F.orderId], FIELD_LABEL.phone, '', byPhone ? '用這支手機查詢，和訂單一樣' : '本人再打一次，和訂單一樣']; }));
      // 只寫「手機核對」這一格，不動版本：團主正在改同一筆時不會被打斷
      hits.forEach(function (k) {
        t.rows[k][F.phoneCheck] = phoneMark_(phone, now);
        t.sh.getRange(k + 2, F.phoneCheck + 1, 1, 1).setValues([[safeCell_(t.rows[k][F.phoneCheck])]]);
      });
      bumpDataVersion_();
    }
    return { ok: true, same: true, count: hits.length, orders: attachMsgs_(hits.map(function (k) { return publicOrder_(t.rows[k], t); })) };
  });
}

var PHONE_WAIT_TEXT = '手機還沒核對，請他到查詢頁再打一次手機';
/** 「手機核對」欄：「手機｜時間」，團主放行的是「手機｜時間｜團主」。記著核對時的號碼，電話之後有改就不算數 */
function phoneMark_(phone, now) { return phone + '｜' + now; }
function phoneOk_(r) {
  var p = String(r[F.phoneCheck] || '').split('｜')[0];
  return !!p && p === normPhone_(r[F.phone]);
}

/** 核對後發現電話不對，為什麼不能自己改（空字串＝可以改）。開始包貨後，包裹上已經寫了手機末 3 碼，要團主一起改 */
function phoneKeepText_(r) {
  if (isMeet_(r)) return '這筆是面交，要改手機請留言給團主';
  if (storeLocked_(r)) return '團主已經交給好賣+寄送，要改手機請留言給團主';
  return r[F.batch] ? '團主已經開始包貨，要改手機請留言給團主' : '';
}

// 別人（其他 Email）已經在用的號碼不能直接改過去：改了就能用那支電話查到別人的訂單
var PHONE_TAKEN_TEXT = '這支手機有用別的 Email 下過單，為了保護資料不能直接改，請在「訂單問題聯絡」留言給團主';
function phoneTaken_(t, phone, isMine) {
  return t.rows.some(function (r) { return r[F.orderId] && normPhone_(r[F.phone]) === phone && !isMine(r); });
}

/** 要請消費者更正電話的原因（空字串＝不用）：電話格式不對，而且還沒交給好賣+、沒有取消 */
function phoneAskText_(r) {
  return storeLocked_(r) ? '' : phoneBadText_(r[F.phone]);
}

/** 電話哪裡不對（空字串＝沒問題）。好賣+只收 09 開頭、剛好 10 碼的手機 */
function phoneBadText_(phone) {
  var p = normPhone_(phone);
  if (/^09\d{8}$/.test(p)) return '';
  if (!p) return '沒有填電話';
  if (p.indexOf('09') !== 0) return '不是 09 開頭的手機';
  return p.length < 10 ? '少 ' + (10 - p.length) + ' 碼' : '多 ' + (p.length - 10) + ' 碼';
}

// ============================================================
// 出貨時間：團主選寄出日 → 自動算到店日 → 消費者確認能不能取貨 → 才能分批
// ============================================================

// 國定假日（行政院人事行政總處 115、116 年辦公日曆表；只放紀念日、節日和補假，一般週末不算，週末照常配送）。
// 每年 5、6 月公布隔年的，要在這裡和網頁 common.js 的 HOLIDAYS 一起補上（tests 會檢查兩邊一樣）
var HOLIDAYS = {
  '2026-12-25': '行憲紀念日', '2027-01-01': '元旦',
  '2027-02-04': '春節', '2027-02-05': '春節', '2027-02-06': '春節', '2027-02-07': '春節', '2027-02-08': '春節', '2027-02-09': '春節', '2027-02-10': '春節',
  '2027-02-28': '和平紀念日', '2027-03-01': '和平紀念日', '2027-04-04': '兒童節', '2027-04-05': '清明節', '2027-04-06': '清明節',
  '2027-04-30': '勞動節', '2027-05-01': '勞動節', '2027-06-09': '端午節', '2027-09-15': '中秋節', '2027-09-28': '教師節',
  '2027-10-10': '國慶日', '2027-10-11': '國慶日', '2027-10-25': '光復節', '2027-12-24': '行憲紀念日', '2027-12-25': '行憲紀念日',
  '2027-12-31': '元旦', '2028-01-01': '元旦',
};
var SHIP_DAYS = 2; // 全家店到店：今天寄，後天到店（國定假日不配送，往後順延）
var PICK_DAYS = 7; // 到店後 7 天內要取貨（到店那天算第 1 天）
var PLAN_MAX_DAYS = 120;

function isDay_(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d)) && addDays_(d, 0) === d; }
function addDays_(d, n) {
  var t = Date.parse(d + 'T00:00:00Z');
  return isNaN(t) ? '' : new Date(t + n * 864e5).toISOString().slice(0, 10);
}
function today_() { return nowStr_().slice(0, 10); }
function dayText_(d) { return Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10)); }
/** 哪天會到店：寄出後第 2 個配送日 */
function arriveOf_(ship) {
  var d = ship;
  while (HOLIDAYS[d]) d = addDays_(d, 1); // 假日交寄，等上班才收走
  for (var n = 0; n < SHIP_DAYS;) { d = addDays_(d, 1); if (!HOLIDAYS[d]) n++; }
  return d;
}
/** 從寄出日往回推：分批日＝寄出前 2 天，回覆截止＝分批前 1 天（來不及就用今天） */
function planDates_(ship, arrive, today) {
  var batchOn = addDays_(ship, -2);
  if (batchOn < today) batchOn = today;
  var askBy = addDays_(batchOn, -1);
  if (askBy < today) askBy = today;
  return { ship: ship, arrive: arrive, askBy: askBy, batchOn: batchOn };
}

/** 每一團目前選的寄出日：{ A: { ship, arrive, askBy, batchOn, at, by } }。之前選過的在「修改紀錄」 */
var PLANS_ = null; // 同一次請求只讀一次
function plans_() {
  if (!PLANS_) PLANS_ = JSON.parse(PropertiesService.getScriptProperties().getProperty('SHIP_PLANS') || '{}');
  return PLANS_;
}

/**
 * 每一批的期限：{ A1: { noAt: 拿到寄件編號的時間, printedAt: 標籤印好的時間, gone: { at, n, packed } } }。
 * gone＝這批解散了（出貨幫手頁要提醒「包好的先收著」，編號也不再重複使用）
 */
var BATCHES_ = null; // 同一次請求只讀一次
function batchInfo_() {
  if (!BATCHES_) BATCHES_ = JSON.parse(PropertiesService.getScriptProperties().getProperty('BATCH_INFO') || '{}');
  return BATCHES_;
}
/** 改一批的期限資料（值是空字串＝拿掉）。要在 withLock_ 裡、讀過 BATCHES_ = null 之後用 */
function setBatchInfo_(t, id, fields) {
  var all = batchInfo_();
  var one = all[id] = all[id] || {};
  Object.keys(fields).forEach(function (k) { if (fields[k]) one[k] = fields[k]; else delete one[k]; });
  if (!Object.keys(one).length) delete all[id];
  if (JSON.stringify(all).length > 6000) { // 指令碼屬性一格最多 9KB：都寄完的、解散很久的不用留
    var open = {};
    t.rows.forEach(function (r) { if (String(r[F.batch]) && r[F.shipStatus] !== '已出貨') open[r[F.batch]] = 1; });
    var old = addDays_(today_(), -30);
    Object.keys(all).forEach(function (b) { if (b !== id && !open[b] && !(all[b].gone && all[b].gone.at.slice(0, 10) >= old)) delete all[b]; });
  }
  PropertiesService.getScriptProperties().setProperty('BATCH_INFO', JSON.stringify(all));
}
var SHIP_NO_DAYS = 14; // 好賣+：寄件編號 14 天內要寄，過期才能在好賣+取消
/** 這一批最晚哪天要寄（拿到編號那天算第 1 天；不知道哪天拿的＝從今天算） */
function shipNoEnd_(id) {
  var at = (batchInfo_()[id] || {}).noAt;
  return addDays_(at ? at.slice(0, 10) : today_(), SHIP_NO_DAYS - 1);
}
function batchId_(v) {
  var b = String(v || '').trim().toUpperCase();
  if (!/^[A-Z]\d{1,3}$/.test(b)) throw userErr_('BAD_REQUEST', '批次編號不正確');
  return b;
}

/** 「取貨時間確認」欄：「寄出日｜到店日｜可以或不行｜時間｜補充」。補充＝團主放行、延後（團主晚幾天寄，他還可以說不方便），或他說幾號以後可以 */
function shipMark_(ship, arrive, ans, at, extra) { return [ship, arrive, ans || '', at || '', extra || ''].join('｜'); }
function readMark_(r) {
  var p = String(r[F.shipAsk] || '').split('｜');
  return { ship: p[0] || '', arrive: p[1] || '', ans: p[2] || '', at: p[3] || '', extra: p[4] || '', wasShip: p[5] || '', wasArrive: p[6] || '' };
}
/** 現在交寄算哪一天寄：晚上 8 點以後，全家隔天才收走 */
var SEND_CUT = 20;
function sentDay_() {
  var now = nowStr_();
  return Number(now.slice(11, 13)) >= SEND_CUT ? addDays_(now.slice(0, 10), 1) : now.slice(0, 10);
}
/** 順延過的 → 還原成原本說的那天 */
function wasMark_(m) {
  return m.wasShip ? { ship: m.wasShip, arrive: m.wasArrive, ans: m.ans, at: m.at, extra: m.extra } : m;
}
/**
 * 真正交寄的日子和原本說的不一樣：重算到店日，原本說的記在最後兩格，按錯改回時還原。
 * 團主照全家公告填過比較晚的到店日就留著，只會往後、不會提早（和 common.js 的 ship.arriveIf 一樣）
 */
function sentMark_(m, day) {
  var arrive = arriveOf_(day);
  if (m.arrive !== arriveOf_(m.ship) && (day < m.ship || m.arrive > arrive)) arrive = m.arrive;
  return shipMark_(day, arrive, m.ans, m.at, m.extra) + '｜' + m.ship + '｜' + m.arrive;
}
/**
 * 這筆預計哪天寄、他回答了沒。null＝還沒選寄出日（或選的那天已經過了）。
 * 已經分批的看它自己記的日期；還沒分批的看這一團目前選的日期，日期不一樣的舊回答不算數。
 */
function shipTime_(r) {
  var m = readMark_(r);
  if (String(r[F.batch])) return m.ship ? m : null;
  var p = plans_()[r[F.product]];
  if (!p || p.ship < today_()) return null;
  if (m.ship !== p.ship || m.arrive !== p.arrive) m = { ship: p.ship, arrive: p.arrive, ans: '', at: '', extra: '' };
  m.askBy = p.askBy;
  return m;
}
/** 現在能不能回答（下單成功、還沒寄出；分批後就固定了，除非團主晚幾天寄） */
function shipOpen_(r, t) {
  if (!t || r[F.payStatus] !== '下單成功' || isMeet_(r)) return false;
  if (r[F.shipStatus] !== '未匯入' && r[F.shipStatus] !== '已匯入好賣+') return false;
  return String(r[F.batch]) ? (t.ans === '' || t.extra === '延後') && t.ship >= today_() : r[F.shipStatus] === '未匯入';
}
/** 已經分批、後來說不方便（或晚幾天寄、他還沒回）：這一包先不能寄（空字串＝可以寄；功能上線前排的批次沒有日期，不擋） */
function shipHold_(r) {
  var m = readMark_(r);
  if (!String(r[F.batch]) || !m.ship || m.ans === '可以' || r[F.shipStatus] === '已出貨') return '';
  return m.ans === '不行' ? '他說這天不方便取貨' : '寄出日改過，他還沒確認';
}
/** 取貨時間為什麼還不能分批（空字串＝可以） */
function timeProblem_(r) {
  var t = shipTime_(r);
  if (!t) return '還沒選寄出日，要先選好日期讓消費者確認';
  if (t.ans === '不行') return '他說這次不方便取貨，等下一次寄出';
  return t.ans === '可以' ? '' : '還沒確認取貨時間（' + dayText_(t.arrive) + ' 到店）';
}

/**
 * 團主選這一團的寄出日（只管還沒分批的；已經分批的要先解散，見 apiDissolveBatch_）。
 * 日期一改，之前的回答就不算數，消費者要重新確認。clear＝取消這次的寄出日。
 */
function apiSetShipPlan_(user, req) {
  var product = String(req.product || '').trim().toUpperCase();
  if (!product) throw userErr_('BAD_REQUEST', '請先選一團');
  if (req.clear !== true && codeBad_(product)) throw userErr_('BAD_REQUEST', codeBad_(product));
  var today = today_();
  var ship = String(req.ship || '');
  var arrive = String(req.arrive || '');
  if (req.clear !== true) {
    if (!isDay_(ship)) throw userErr_('BAD_REQUEST', '請選寄出日');
    if (ship <= today) throw userErr_('BAD_REQUEST', '寄出日最快選明天，要留時間讓消費者確認');
    if (ship > addDays_(today, PLAN_MAX_DAYS)) throw userErr_('BAD_REQUEST', '寄出日太遠了，最多選 ' + PLAN_MAX_DAYS + ' 天內');
    if (!arrive) arrive = arriveOf_(ship);
    if (!isDay_(arrive) || arrive <= ship || arrive > addDays_(ship, 30)) throw userErr_('BAD_REQUEST', '到店日要在寄出後 1～30 天內');
  }
  return withLock_(function () {
    var t = readOrders_();
    if (!t.rows.some(function (r) { return r[F.product] === product; })) throw userErr_('NOT_FOUND', '找不到這一團的訂單');
    PLANS_ = null;
    var plans = plans_();
    var now = nowStr_();
    var old = plans[product] ? plans[product].ship + ' 寄・' + plans[product].arrive + ' 到店' : '';
    var logs = [];
    if (req.clear === true) {
      delete plans[product];
      logs.push([now, user, '取消寄出日', '', product + ' 寄出日', old, '']);
    } else {
      var d = planDates_(ship, arrive, today);
      d.at = now;
      d.by = user;
      plans[product] = d;
      logs.push([now, user, '選寄出日', '', product + ' 寄出日', old, ship + ' 寄・' + arrive + ' 到店']);
    }
    appendLog_(logs);
    PropertiesService.getScriptProperties().setProperty('SHIP_PLANS', JSON.stringify(plans));
    bumpDataVersion_();
    boardsSafe_(t); // 進度頁先算好放著，很多人同時打開也不用各自重讀
    return { ok: true, plans: plans, rows: [] };
  });
}

var SHIP_OLD_TEXT = '團主改了寄出時間，或已經開始包貨，請重新整理看最新的';
/** 這筆現在是不是正在問這個日期（d＝畫面上看到的 { ship, arrive }） */
function shipAsked_(r, d) {
  var s = shipTime_(r);
  return shipOpen_(r, s) && s.ship === d.ship && s.arrive === d.arrive;
}
/** 記下他的回答（只改手上這一列，要自己寫進試算表），回傳「修改紀錄」的那一行 */
function setAns_(r, d, ans, after, now, label) {
  var log = [now, label, '消費者確認取貨時間', r[F.orderId], FIELD_LABEL.shipAsk, readMark_(r).ans, ans + '（' + d.ship + ' 寄・' + d.arrive + ' 到店）' + (after ? '，' + after + ' 以後可以' : '')];
  r[F.shipAsk] = shipMark_(d.ship, d.arrive, ans, now, after);
  return log;
}

/**
 * 消費者回答這段時間能不能取貨。同一天寄的、他自己的訂單一起回答。
 * ok=true 可以；ok=false 這次不方便（after＝幾號以後可以，可不填），等團主選下一個寄出日再問。
 */
function apiShipAnswer_(who, req) {
  var phone = '';
  if (who.email === undefined) {
    apiLookup_(who.phone, who.last5); // 電話＋末五碼要對，錯了一樣算失敗次數
    phone = normPhone_(who.phone);
  }
  if (req.ok !== true && req.ok !== false) throw userErr_('BAD_REQUEST', '請選可以或不方便');
  var after = req.ok ? '' : String(req.after || '');
  if (after && (!isDay_(after) || after < today_() || after > addDays_(today_(), 365))) throw userErr_('BAD_REQUEST', '日期不正確，請重新選');
  var cache = CacheService.getScriptCache();
  var rk = 'sha_' + keyedHash_(phone || normEmail_(who.email)).slice(0, 24);
  var tries = Number(cache.get(rk) || 0);
  if (tries >= 20) throw userErr_('LIMIT', '改太多次了，請 1 小時後再試，或在「訂單問題聯絡」留言給團主');
  cache.put(rk, String(tries + 1), 3600);
  return withLock_(function () {
    PLANS_ = null; // 等鎖的時候，團主可能剛改過日期
    var t = readOrders_();
    var now = nowStr_();
    var label = phone ? '消費者（電話 ' + maskPhone_(phone) + '）' : '消費者（' + normEmail_(who.email) + '）';
    var ans = req.ok ? '可以' : '不行';
    var hits = [];
    t.rows.forEach(function (r, k) {
      if (!r[F.orderId] || !(phone ? normPhone_(r[F.phone]) === phone : normEmail_(r[F.email]) === normEmail_(who.email))) return;
      if (shipAsked_(r, req)) hits.push(k);
    });
    if (!hits.length) throw userErr_('STATE', SHIP_OLD_TEXT);
    appendLog_(hits.map(function (k) { return setAns_(t.rows[k], req, ans, after, now, label); }));
    // 只寫這一格，不動版本：團主正在改同一筆時不會被打斷
    hits.forEach(function (k) {
      t.sh.getRange(k + 2, F.shipAsk + 1, 1, 1).setValues([[safeCell_(t.rows[k][F.shipAsk])]]);
    });
    bumpDataVersion_();
    return { ok: true, count: hits.length, orders: attachMsgs_(hits.map(function (k) { return publicOrder_(t.rows[k], t); })) };
  });
}

/** 為什麼這筆不能改門市（空字串＝可以改） */
function storeLocked_(r) {
  var p = r[F.payStatus];
  if (p === '已取消' || p === '已退款') return '這筆訂單' + p + '，不用填門市';
  if (isMeet_(r)) return '這筆是面交，不用填門市';
  var s = r[F.shipStatus];
  if (s === '已匯入好賣+' || s === '已出貨' || s === '已在好賣+下單') return '團主已經交給好賣+寄送，要改門市請在「訂單問題聯絡」留言給團主';
  return '';
}

/** 全家店號：全形轉半形、去掉空白和「店號」字樣，一定要剛好 6 個數字 */
function cleanStoreCode_(v) {
  var c = toHalf_(v).replace(/\s+/g, '').replace(/^店號[:：]?/, '');
  if (!/^\d{6}$/.test(c)) throw userErr_('BAD_REQUEST', '全家店號是 6 個數字，請照門市地圖上的「店鋪代號」填');
  return c;
}

/** 全家店名：去掉控制字元和頭尾空白；2～20 字 */
function cleanStoreName_(v) {
  var n = toHalf_(String(v == null ? '' : v)).replace(/[\u0000-\u001F\u007F<>]/g, '').replace(/\s+/g, ' ').trim();
  if (n.length < 2 || n.length > 20) throw userErr_('BAD_REQUEST', '請填全家的店名，例如「六張黎店」');
  return n;
}

/** 店名比對用：去掉「全家」「便利商店」「門市」「店」、空白，臺→台 */
function storeKey_(n) {
  return toHalf_(String(n || '')).replace(/\s+/g, '').replace(/臺/g, '台')
    .replace(/^(全家便利商店|全家)/, '').replace(/(門市|店)$/, '');
}

// ------------------------------------------------------------
// 門市檢查：店號和店名互相對（資料來自全家物流的門市地圖，就是消費者填門市時打開的那個網頁）
// ------------------------------------------------------------
var STORE_MAP_URL = 'https://mfme.map.com.tw/storeList.aspx';
var STORE_PAIRS_MAX = 60; // 後台一次最多檢查幾間（沒檢查完的，網頁會接著再叫一次）
var STORE_TRY_CAP = 40;   // 同一個消費者每小時最多查幾次

/**
 * 「門市檢查」欄：結果｜店號｜店名｜這個店號的官方店名｜地址｜店名查到的店號｜店名｜地址
 * 結果：✓ 對得上、✓人工 團主按「沒問題」、✗ 對不上。
 * 裡面記著當時檢查的店號和店名，之後門市被改過就不算數（state 空白＝還沒檢查）。
 */
function storeCheckOf_(r) {
  var p = String(r[F.storeCheck] || '').split('｜');
  if (!r[F.storeCode] || p[1] !== String(r[F.storeCode]) || p[2] !== String(r[F.storeName])) return { state: '' };
  return {
    state: { '✓': 'ok', '✓人工': 'manual', '✗': 'bad' }[p[0]] || '',
    code: p[1], name: p[2],
    official: p[3] ? { code: p[1], name: p[3], addr: p[4] || '' } : null,
    byName: p[5] ? { code: p[5], name: p[6] || '', addr: p[7] || '' } : null,
  };
}

function storeMark_(c) {
  if (c.state !== 'ok' && c.state !== 'bad') return '';
  var o = c.official || {}, n = c.byName || {};
  return [c.state === 'ok' ? '✓' : '✗', c.code, c.state === 'ok' && c.keep !== true ? o.name : c.name, o.name || '', o.addr || '', n.code || '', n.name || '', n.addr || ''].join('｜');
}

function storeBadText_(c) {
  if (c.official) return '店號 ' + c.code + ' 是「全家' + c.official.name + '」，和你填的「' + c.name + '」不一樣，請再確認';
  return '全家沒有店號 ' + c.code + '，請照門市地圖上的「店鋪代號」再填一次';
}

/**
 * 到門市地圖查：queries＝[{ by: 'code' 或 'name', w: 要查的字 }]，回傳 { 'code:022130': [{ code, name, addr }] }。
 * 查不到是空陣列；地圖連不上、或網頁改版看不懂是 null（當成「沒辦法檢查」，不可以說人家填錯）。
 */
function fetchStores_(queries) {
  var cache = CacheService.getScriptCache();
  var out = {};
  var todo = [];
  queries.forEach(function (q) {
    var id = q.by + ':' + q.w;
    if (out[id] !== undefined) return;
    out[id] = null;
    var hit = cache.get('st_' + sha256_(id));
    if (hit) out[id] = JSON.parse(hit);
    else todo.push({ id: id, by: q.by, w: q.w });
  });
  for (var i = 0; i < todo.length; i += 20) {
    var part = todo.slice(i, i + 20);
    var res;
    try {
      res = UrlFetchApp.fetchAll(part.map(function (q) {
        return { url: STORE_MAP_URL + '?searchType=' + (q.by === 'code' ? 2 : 1) + '&searchWord=' + encodeURIComponent(q.w), muteHttpExceptions: true };
      }));
    } catch (e) {
      console.error('門市地圖連不上：' + e);
      break;
    }
    res.forEach(function (x, k) {
      var list = null;
      try { if (x.getResponseCode() === 200) list = parseStores_(x.getContentText('UTF-8'), part[k]); } catch (e) { list = null; }
      out[part[k].id] = list;
      if (list) cache.put('st_' + sha256_(part[k].id), JSON.stringify(list.slice(0, 100)), list.length ? 21600 : 1800);
    });
  }
  return out;
}

function parseStores_(html, q) {
  // 一定要是「這個字的搜尋結果」那一頁，不然不能當成「沒有這間店」
  if (html.indexOf(q.by === 'code' ? '店鋪代號(' + q.w + ')搜尋' : '店鋪名稱(') < 0) return null;
  var un = function (s) {
    return String(s).replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;|&gt;|[<>]/g, '').replace(/&amp;/g, '&').replace(/[｜\s]+/g, ' ').trim();
  };
  var re = /goNext\((?:&quot;|")(\d{6})(?:&quot;|"),(?:&quot;|")(.*?)(?:&quot;|")\)[\s\S]*?class="StoreAddr">([\s\S]*?)<\/span>/g;
  var list = [];
  var m;
  while ((m = re.exec(html))) list.push({ code: m[1], name: un(m[2]).replace(/^全家(便利商店)?/, ''), addr: un(m[3]) });
  if (!list.length && html.indexOf('goNext(&quot;') >= 0) return null; // 有結果但看不懂：網頁改版了
  return list;
}

/**
 * 店號和店名互對。pairs＝[{ code, name }]，回傳同順序的 { state, code, name, official, byName }
 * state：ok 對得上、bad 對不上、unknown 沒辦法檢查。
 * 店名少寫或多寫幾個字（例：「台北六張黎」）、或只差一個字（例：「六張犁」）也算對，但如果真的有另一間店叫那個名字就不算。
 * 店號和店名都打錯一點：用「店名只差一個字」「店號只差一碼」去猜，剛好只有一間符合才建議。
 */
function checkStorePairs_(pairs) {
  var codes = fetchStores_(pairs.map(function (p) { return { by: 'code', w: p.code }; }));
  var res = pairs.map(function (p) {
    var hits = codes['code:' + p.code];
    var off = hits && hits.filter(function (s) { return s.code === p.code; })[0];
    var c = { state: hits ? 'bad' : 'unknown', code: p.code, name: p.name, official: off || null, byName: null };
    if (off && storeKey_(off.name) === storeKey_(p.name)) c.state = 'ok';
    return c;
  });
  var need = res.filter(function (c) { return c.state === 'bad' && storeKey_(c.name); });
  var guess = [];
  var names = fetchStores_(need.map(function (c) { return { by: 'name', w: storeKey_(c.name) }; }));
  need.forEach(function (c) {
    var key = storeKey_(c.name);
    var hits = names['name:' + key];
    if (!hits) { if (c.official) c.state = 'unknown'; return; }
    var same = hits.filter(function (s) { return storeKey_(s.name) === key; });
    if (same.length) { c.byName = same[0]; return; }
    var ok = c.official ? storeKey_(c.official.name) : '';
    if (ok && key.length >= 2 && (ok.indexOf(key) >= 0 || key.indexOf(ok) >= 0 || (!hits.length && nearName_(ok, key)))) { c.state = 'ok'; return; }
    c.byName = onlyStore_(hits, c.code);
    if (!hits.length && key.length >= 3) guess.push(c);
  });
  // 用整個店名查不到：拆成前後兩段各查一次（只錯一個字的話，至少有一段是對的）
  var halves = function (c) {
    var key = storeKey_(c.name);
    var n = Math.floor(key.length / 2);
    return key.length === 3 ? [key.slice(0, 2), key.slice(1)] : [key.slice(0, n), key.slice(n)];
  };
  var parts = fetchStores_([].concat.apply([], guess.map(halves)).map(function (w) { return { by: 'name', w: w }; }));
  guess.forEach(function (c) {
    var key = storeKey_(c.name);
    var seen = {};
    var near = [];
    halves(c).forEach(function (w) {
      (parts['name:' + w] || []).forEach(function (s) {
        if (!seen[s.code] && nearName_(storeKey_(s.name), key)) near.push(s);
        seen[s.code] = 1;
      });
    });
    c.byName = onlyStore_(near, c.code);
  });
  return res;
}

/** 只有一間就是它；好幾間時，店號和填的只差一碼（或相鄰兩碼寫反）的剛好一間才算 */
function onlyStore_(list, code) {
  if (list.length > 1) list = list.filter(function (s) { return nearCode_(s.code, code); });
  return list.length === 1 ? list[0] : null;
}

function nearCode_(a, b) {
  var d = [];
  for (var i = 0; i < 6; i++) if (a.charAt(i) !== b.charAt(i)) d.push(i);
  return d.length === 1 || (d.length === 2 && d[1] === d[0] + 1 && a.charAt(d[0]) === b.charAt(d[1]) && a.charAt(d[1]) === b.charAt(d[0]));
}

/** 店名只差一個字：少一個、多一個或寫錯一個（至少要有 3 個字，太短的不猜） */
function nearName_(a, b) {
  if (a.length < b.length) { var t = a; a = b; b = t; }
  if (a.length < 3 || a.length - b.length > 1) return false;
  var i = 0;
  while (i < b.length && a.charAt(i) === b.charAt(i)) i++;
  return a.slice(i + 1) === (a.length === b.length ? b.slice(i + 1) : b.slice(i));
}

/** 消費者按「確認門市」時先檢查：回傳官方店名和地址，讓他看清楚是不是那間 */
function apiCheckStore_(who, req) {
  var code = cleanStoreCode_(req.storeCode);
  var name = cleanStoreName_(req.storeName);
  if (who.email === undefined) apiLookup_(who.phone, who.last5); // 電話＋末五碼要對
  var cache = CacheService.getScriptCache();
  var k = 'stq_' + sha256_(who.email === undefined ? normPhone_(who.phone) : normEmail_(who.email));
  var n = Number(cache.get(k) || 0);
  if (n >= STORE_TRY_CAP) throw userErr_('LIMIT', '查太多次了，請 1 小時後再試，或留言給團主');
  cache.put(k, String(n + 1), 3600);
  return { ok: true, check: checkStorePairs_([{ code: code, name: name }])[0] };
}

/**
 * 後台：把已經填好、還沒檢查過的門市都檢查一遍，結果寫進「門市檢查」欄。
 * 只寫這一欄，不動店號、店名，也不改版本和更新時間。left＝還剩幾間沒檢查；unknown＝地圖查不到的間數。
 */
function apiCheckStores_(user) {
  var key = function (r) { return r[F.storeCode] + ' ' + r[F.storeName]; };
  var waiting = function (r) {
    return r[F.orderId] && /^\d{6}$/.test(String(r[F.storeCode])) && r[F.shipStatus] !== '已出貨' &&
      r[F.payStatus] !== '已取消' && r[F.payStatus] !== '已退款' && !storeCheckOf_(r).state;
  };
  var pairs = {};
  readOrders_().rows.forEach(function (r) { if (waiting(r)) pairs[key(r)] = { code: String(r[F.storeCode]), name: String(r[F.storeName]) }; });
  var keys = Object.keys(pairs);
  var now = keys.slice(0, STORE_PAIRS_MAX);
  if (!now.length) return { ok: true, rows: [], left: 0, unknown: 0 };
  var done = {};
  var unknown = 0;
  checkStorePairs_(now.map(function (k) { return pairs[k]; })).forEach(function (c, i) {
    if (c.state === 'unknown') { unknown++; return; }
    c.keep = true; // 記的是消費者填的店名，不幫他改
    done[now[i]] = c;
  });
  if (!Object.keys(done).length) return { ok: true, rows: [], left: keys.length - now.length, unknown: unknown };
  return withLock_(function () {
    var t = readOrders_();
    var rows = [];
    var logs = [];
    var lo = -1, hi = -1;
    t.rows.forEach(function (r, i) {
      var c = waiting(r) ? done[key(r)] : null; // 檢查的時候剛好被改掉的就跳過，下次再檢查
      if (!c) return;
      r[F.storeCheck] = storeMark_(c);
      if (lo < 0) lo = i;
      hi = i;
      rows.push(r);
      if (c.state === 'bad') logs.push([nowStr_(), '系統', '門市檢查', r[F.orderId], FIELD_LABEL.storeCheck, key(r), storeBadText_(c).replace('你填的', '填的').replace('，請再確認', '')]);
    });
    if (rows.length) {
      t.sh.getRange(lo + 2, F.storeCheck + 1, hi - lo + 1, 1).setValues(t.rows.slice(lo, hi + 1).map(function (r) { return [safeCell_(r[F.storeCheck])]; }));
      appendLog_(logs);
      bumpDataVersion_();
    }
    return { ok: true, rows: rows, left: keys.length - now.length, unknown: unknown };
  });
}

/** 表單上消費者自己寫的門市文字（例：全家中山店 012345）→ 猜店號和店名，讓他按「是」就好 */
function storeHint_(raw) {
  var s = toHalf_(String(raw || ''));
  var m = s.match(/(^|\D)(\d{6})(\D|$)/);
  var name = s.replace(/\d{5,}/g, ' ').replace(/店號|門市|[()（）:：,，、\/]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(全家便利商店|全家)\s*/, '');
  if (name && !/店$/.test(name)) name += '店';
  return { code: m ? m[2] : '', name: name.length >= 2 && name.length <= 20 ? name : '' };
}

/** 好賣+訂單編號：全形轉半形、去掉空白；只收英文、數字、- 和 _ */
function cleanHaomaiNo_(v) {
  var no = toHalf_(v).replace(/\s+/g, '').replace(/^#/, '');
  if (!/^[A-Za-z0-9_-]{4,40}$/.test(no)) throw userErr_('BAD_REQUEST', '好賣+訂單編號要 4～40 個英文或數字，請照好賣+上的編號填');
  return no;
}

// ============================================================
// 各團進度：不用登入就看得到的那一頁。團主只選到哪一步、大概什麼時候寄，之後照訂單的批次自己往前走
// ============================================================

// 這三個和 progress.js 的 STAGE_TEXT、PARTS、NOTE_MAX 一樣（tests/board.test.js 會比對兩邊）
var BOARD_STAGE = { order: '收單中', make: '製作中', ready: '貨到了，準備包貨' };
var BOARD_PARTS = ['月初', '月中', '月底'];
var BOARD_NOTE_MAX = 40;
var BOARD_MS = 60 * 1000; // 分批、寄出之後，進度頁最慢多久跟上（團主改進度、改寄出日是馬上）

/** 團主寫的進度：{ A: { on 放上進度頁, stage, eta: { ym, part } 或 null, note, paid 對帳完畢, paidAt 什麼時候按的, at } }。誰改的在「修改紀錄」 */
var BOARD_ = null; // 同一次請求只讀一次
function boardSet_() {
  if (!BOARD_) BOARD_ = JSON.parse(PropertiesService.getScriptProperties().getProperty('BOARD') || '{}');
  return BOARD_;
}

/**
 * 一團公開的資料。不用登入就看得到，所以只有這些欄位：不放筆數、批號、訂單、姓名。
 * 算法和 progress.js 的 make 一樣，改一邊要改另一邊。
 */
function boardOf_(p, rows, plan, set, today) {
  var live = rows.filter(function (r) {
    if (set.paid === true && r[F.payStatus] === '待對帳') return false; // 對帳完畢還查不到匯款：不算，不然這一團永遠不會結束
    return ['已取消', '已退款', '未匯款'].indexOf(r[F.payStatus]) < 0 && r[F.shipStatus] !== '缺貨' && !isMeet_(r);
  });
  var trips = {};
  var left = !live.length; // 還有人沒排到寄出；還沒有人下單也算（收單中）
  live.forEach(function (r) {
    var m = readMark_(r);
    var sent = r[F.shipStatus] === '已出貨';
    if (!sent && (!String(r[F.batch]) || (m.ship && m.ans !== '可以'))) { left = true; return; }
    if (!isDay_(m.ship) || !isDay_(m.arrive)) { if (!sent) left = true; return; } // 很久以前的批次沒有記日期
    trips[m.ship + m.arrive + sent] = { ship: m.ship, arrive: m.arrive, sent: sent };
  });
  return {
    code: p.code, name: p.name, cod: p.cod,
    stage: has_(BOARD_STAGE, set.stage) ? set.stage : 'order', eta: set.eta || null, note: set.note || '',
    trips: Object.keys(trips).sort().map(function (k) { return trips[k]; }),
    plan: left && plan && plan.ship >= today ? { ship: plan.ship, arrive: plan.arrive, askBy: plan.askBy || '' } : null,
    left: left, at: String(set.at || '').slice(0, 10),
  };
}

/**
 * 團主放上進度頁的每一團。「啟用」填「否」的也照放：停止收單後，出貨進度還是要看得到。
 * 很多人會同時打開，所以算好的留著用；過了 1 分鐘只讓一個人重算，其他人先看剛剛那份。
 * 團主改了進度或寄出日，快取的名字就跟著變，馬上看到新的。t＝手上已經讀好的訂單表（沒有就自己讀）
 */
function boards_(t) {
  var today = today_();
  var set = boardSet_();
  var plans = plans_();
  var cache = CacheService.getScriptCache();
  var key = 'bd1_' + today + '_' + sha256_(JSON.stringify([set, plans])).slice(0, 24);
  var hit = JSON.parse(cache.get(key) || 'null');
  if (hit && (Date.now() - hit.t < BOARD_MS || cache.get(key + '_go'))) return hit.g;
  if (hit) cache.put(key + '_go', '1', 30);
  var seen = {};
  var list = sourceLines_().filter(function (x) {
    if (seen[x.code] || !has_(set, x.code) || !set[x.code].on || isTestName_(x.name)) return false;
    return (seen[x.code] = true);
  });
  var rows = {};
  if (list.length) (t || readOrders_()).rows.forEach(function (r) { if (r[F.orderId] && seen[r[F.product]]) (rows[r[F.product]] = rows[r[F.product]] || []).push(r); });
  var out = list.map(function (x) { return boardOf_({ code: x.code, name: x.name || x.code, cod: x.cod }, rows[x.code] || [], plans[x.code], set[x.code], today); });
  var str = JSON.stringify({ t: Date.now(), g: out });
  if (str.length < 90000) cache.put(key, str, 600);
  return out;
}
/** 進度頁。誰都看得到，所以試算表出問題時不說細節（可能有訂單編號），細節寫在執行紀錄 */
function apiBoard_() {
  try {
    return { ok: true, groups: boards_() };
  } catch (e) {
    console.error(e && e.stack ? e.stack : e);
    throw userErr_('BOARD', '暫時看不到各團進度，請等一下再試');
  }
}
/** 查訂單時順便帶回去。進度算不出來也不可以擋住查訂單 */
function boardsSafe_(t) {
  try { return boards_(t); } catch (e) { console.error(e && e.stack ? e.stack : e); return []; }
}

/** 團主說這一團對帳完畢了，他還在「待對帳」：請他補匯款截圖。回傳按「對帳完畢」的時間（那之前處理過的圖片不算），空的＝不用 */
function payAsk_(r) {
  if (r[F.payStatus] !== '待對帳' || isCod_(r) || !has_(boardSet_(), r[F.product])) return '';
  var s = boardSet_()[r[F.product]];
  return s.paid === true ? s.paidAt || s.at : '';
}

/** 團主改一團的進度。req：{ product, on, stage, eta: { ym, part } 或 null, note, paid, seen 打開畫面時看到的更新時間（空字串＝還沒寫過） } */
function apiSetBoard_(user, req) {
  var code = String(req.product || '').trim().toUpperCase();
  var stage = String(req.stage || '');
  var eta = req.eta ? { ym: String(req.eta.ym), part: String(req.eta.part) } : null;
  var note = String(req.note || '').replace(/\s+/g, ' ').trim();
  var month = today_().slice(0, 7);
  if (!has_(BOARD_STAGE, stage)) throw userErr_('BAD_REQUEST', '請選現在到哪一步');
  if (eta && (!/^\d{4}-(0[1-9]|1[0-2])$/.test(eta.ym) || eta.ym < month || eta.ym > (Number(month.slice(0, 4)) + 1) + month.slice(4) || BOARD_PARTS.indexOf(eta.part) < 0)) {
    throw userErr_('BAD_REQUEST', '請選這個月以後的時間');
  }
  if (Array.from(note).length > BOARD_NOTE_MAX) throw userErr_('BAD_REQUEST', '一句話最多 ' + BOARD_NOTE_MAX + ' 個字');
  var out = withLock_(function () {
    BOARD_ = null; // 等鎖的時候，別人可能剛改過另一團
    var p = sourceLines_().filter(function (x) { return x.code === code; })[0];
    if (!p || codeBad_(code) || isTestName_(p.name)) throw userErr_('BAD_REQUEST', '請先選一團');
    var all = boardSet_();
    var old = has_(all, code) ? all[code] : null;
    if (req.seen !== undefined && String(req.seen) !== (old ? String(old.at) : '')) throw userErr_('CONFLICT', '有人剛改過這一團的進度，這次沒有存。請看過最新的再改');
    var now = nowStr_();
    var paid = !p.cod && req.paid === true;
    var next = { on: req.on === true, stage: stage, eta: eta, note: note, paid: paid, paidAt: !paid ? '' : (old && old.paid && old.paidAt) || now, at: now };
    appendLog_([[now, user, '改各團進度', '', code + ' 進度', old ? boardText_(old) : '', boardText_(next)]]); // 先寫紀錄：紀錄沒寫成，進度也不會變
    all[code] = next;
    PropertiesService.getScriptProperties().setProperty('BOARD', JSON.stringify(all));
    bumpDataVersion_(); // 「請補匯款截圖」要馬上出現在查詢頁
    return { ok: true, board: all };
  });
  boardsSafe_(); // 先算好放著：等一下公告貼到群組，很多人同時點開也不用各自重讀訂單表
  return out;
}
function boardText_(s) {
  return [s.on ? '放在進度頁' : '沒放', BOARD_STAGE[s.stage], s.eta ? '預計 ' + Number(s.eta.ym.slice(5)) + ' ' + s.eta.part : '', s.paid ? '對帳完畢' : '', s.note].filter(String).join('・');
}

// ============================================================
// 社群通關碼：某一團、某個時間以後下單的人，要先輸入只放在 LINE 社群（歡迎訊息、公告）的通關碼，才能填取貨門市。
// 之後的通知都發在社群，用這個確認買到的人都進來了。系統查不到誰在社群裡，所以只能靠他輸入。
//   - 五格都在「設定」工作表（總表，不在 GitHub），由系統管理者自己填；沒填＝沒有這個功能
//   - 通關碼只在這裡比對：不回傳給任何網頁（團主也一樣），輸入的內容不寫進紀錄
// ============================================================

var GATE_ROWS = [
  ['通關碼：哪一團', '', '填產品代碼（1 個英文字母）。這 5 格都空白＝不用通關碼'],
  ['通關碼：什麼時候開始', '', '這個時間以後下單的人才要輸入，要有日期和時間，例如 2027-01-05 20:30。之前就買過這一團的人，再買也不用輸入'],
  ['通關碼', '', '只貼在社群的歡迎訊息和最上面的公告，不要放在別的地方。至少 4 個字；只用數字很容易被猜到，至少要 6 個'],
  ['社群邀請網址', '', 'https://line.me/ 開頭。要輸入通關碼的人登入後才看得到'],
  ['社群加入密碼', '', '加入社群時要打的密碼。要輸入通關碼的人登入後才看得到'],
];
var CODE_KEY = GATE_ROWS[2][0];
var CODE_TRY_CAP = 10;           // 同一個人最多輸錯幾次
var CODE_LOCK_SEC = 6 * 3600;    // 最後一次輸錯後多久才能再試（快取最長就是 6 小時）
var CODE_WAIT_TEXT = '還沒輸入社群通關碼';
var NO_STORE_TEXT = '還沒填全家門市';

/** 通關碼比對用：全形、大小寫、空白、引號不同都算一樣；連「通關碼：」一起貼上也可以 */
function codeKey_(v) {
  return toHalf_(String(v === null || v === undefined ? '' : v).slice(0, 200)).toLowerCase()
    .replace(/[\s\u200B-\u200D\u2060\uFEFF\uFE0F"'“”‘’「」『』]/g, '').replace(/^通關碼(是|:)?/, '');
}

function isTime_(t) { return /^\d{4}-\d\d-\d\d ([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(String(t)) && isDay_(String(t).slice(0, 10)); }

/** 設定表的這五格：照試算表上看到的字（通關碼不會被當成日期）；時間統一成 2027-01-05 20:30:00 */
function gateCell_(k, raw, shown) {
  shown = String(shown).trim();
  if (k !== GATE_ROWS[1][0]) return shown;
  var t = parseFormTime_(toHalf_(shown));
  if (isTime_(t)) return t;
  t = raw instanceof Date ? fmtTime_(raw) : ''; // 試算表自己改成日期、只顯示日期的：裡面有時間就用；剛好 0 點＝他沒填時間，要提醒
  return isTime_(t) && t.slice(11) !== '00:00:00' ? t : shown;
}

/**
 * 現在的通關碼設定。on＝有在擋人（哪一團、什麼時候開始都看得懂）；bad＝還沒填好的（給團主看，不含通關碼）；weak＝通關碼太好猜。
 * 只填一半、看不出是哪一團或什麼時候：不擋人（不然會擋到之前買過的人），但後台和通知信會提醒
 */
var GATE_ = null; // 同一次請求只讀一次
function gate_() {
  if (GATE_) return GATE_;
  var s = readSettings_();
  var v = GATE_ROWS.map(function (r) { return s[r[0]] || ''; });
  var product = toHalf_(v[0]).trim().toUpperCase();
  var g = { on: false, product: product, since: v[1], code: codeKey_(v[2]), url: /^https:\/\/line\.me\//.test(v[3]) ? safeUrl_(v[3]) : '', pw: v[4], bad: [], weak: false };
  if (v.some(String)) {
    var miss = function (i, why) { g.bad.push('「' + GATE_ROWS[i][0] + '」' + (v[i] ? why : '還沒填')); };
    if (!CODE_RE.test(product)) miss(0, '要剛好是 1 個英文字母');
    if (!isTime_(g.since)) miss(1, '看不懂，要像 2027-01-05 20:30 這樣，有日期也有時間');
    g.on = !g.bad.length;
    if (!g.code) miss(2, '看不懂，請換一個');
    if (!g.url) miss(3, '要是 https://line.me/ 開頭的網址');
    if (!g.pw) miss(4, '');
    g.weak = !!g.code && (g.code.length < 4 || (/^\d+$/.test(g.code) && g.code.length < 6));
  }
  return (GATE_ = g);
}
/** 設定一改，客人的查詢快取就換新的 */
function gateSig_() { var g = gate_(); return g.on ? g.product + g.since.replace(/\D/g, '') : '0'; }

/** 開始時間以前就下單的。也看匯入時間：之後他改表單，表單時間會變晚，不能因此變成要輸入。時間看不懂的不算 */
function codeEarly_(r, g) {
  return [r[F.formTime], r[F.importedAt]].some(function (t) { return isTime_(t) && String(t) < g.since; });
}

/**
 * 這筆還要不要輸入通關碼。規則和 common.js 的 GB.gate 一樣（tests/joincode.test.js 會比對）。
 * 不用的：沒開的團、開始以前下單的、輸入過或團主放行的，還有同一個人（Email 或手機一樣）在這一團以前買過、或別筆輸入過的
 */
function codeNeed_(t, r) {
  var g = gate_();
  if (!g.on || r[F.product] !== g.product || String(r[F.joinOk]) || codeEarly_(r, g)) return false;
  var ne = normEmail_(r[F.email]), p = normPhone_(r[F.phone]);
  return !t.rows.some(function (x) {
    return x[F.orderId] && x[F.product] === g.product && (/^本人輸入/.test(String(x[F.joinOk])) || codeEarly_(x, g)) &&
      ((ne && normEmail_(x[F.email]) === ne) || (p && normPhone_(x[F.phone]) === p));
  });
}

/** 邀請網址和加入密碼：只給還要輸入通關碼的人，其他人連這一格都沒有。ready＝通關碼填好了，可以輸入 */
function withCommunity_(res, orders) {
  if (orders.some(function (o) { return o.codeNeed; })) res.community = { url: gate_().url, pw: gate_().pw, ready: !!gate_().code };
  return res;
}

/**
 * 消費者輸入通關碼。對了就記在他這一團還沒輸入的每一筆，之後不用再輸入。
 * 次數在鎖裡面算：同時送很多次也一樣算，不能靠搶快多猜幾次。
 */
function apiJoinCode_(who, req) {
  var phone = '';
  if (who.email === undefined) {
    apiLookup_(who.phone, who.last5); // 電話＋末五碼要對，錯了一樣算失敗次數
    phone = normPhone_(who.phone);
  }
  var said = codeKey_(req.code);
  if (!said) throw userErr_('BAD_REQUEST', '請輸入通關碼');
  return withLock_(function () {
    var g = gate_();
    var t = readOrders_();
    var mine = [], hits = [];
    t.rows.forEach(function (r, k) {
      if (!g.on || !r[F.orderId] || r[F.product] !== g.product) return;
      if (phone ? normPhone_(r[F.phone]) !== phone : normEmail_(r[F.email]) !== normEmail_(who.email)) return;
      mine.push(r);
      if (!storeLocked_(r) && codeNeed_(t, r)) hits.push(k);
    });
    if (hits.length) {
      if (!g.code) throw userErr_('STATE', '通關碼還在準備中，請晚一點再回來');
      var cache = CacheService.getScriptCache();
      var rk = 'jcd_' + keyedHash_(phone || normEmail_(who.email)).slice(0, 24);
      var fails = Number(cache.get(rk) || 0);
      if (fails >= CODE_TRY_CAP) throw userErr_('LIMIT', '輸錯太多次了，請 6 小時後再試，或留言給團主');
      if (said !== g.code) {
        cache.put(rk, String(fails + 1), CODE_LOCK_SEC);
        throw userErr_('CODE', '通關碼不對，請照社群歡迎訊息或最上面的公告，再打一次' + (fails + 1 < CODE_TRY_CAP ? '（還能試 ' + (CODE_TRY_CAP - fails - 1) + ' 次）' : '。輸錯太多次了，請 6 小時後再試，或留言給團主'));
      }
      var now = nowStr_();
      var label = phone ? '消費者（電話 ' + maskPhone_(phone) + '）' : '消費者（' + normEmail_(who.email) + '）';
      appendLog_(hits.map(function (k) { return [now, label, '消費者輸入通關碼', t.rows[k][F.orderId], FIELD_LABEL.joinOk, '', '本人輸入｜' + now]; }));
      // 只寫這一格，不動版本：團主正在改同一筆時不會被打斷
      hits.forEach(function (k) {
        t.rows[k][F.joinOk] = '本人輸入｜' + now;
        t.sh.getRange(k + 2, F.joinOk + 1, 1, 1).setValues([[safeCell_(t.rows[k][F.joinOk])]]);
      });
      bumpDataVersion_();
    }
    return { ok: true, count: hits.length, orders: attachMsgs_(mine.map(function (r) { return publicOrder_(r, t); })) };
  });
}

/** 給後台的設定狀態：不含通關碼、邀請網址、加入密碼。代碼填錯（沒有這一團，也沒有這一團的訂單）＝一個人都沒擋到，算沒有開啟 */
function gateInfo_(products, orderRows) {
  var g = gate_();
  var bad = g.bad.slice();
  var ghost = g.on && products.length > 0 && !products.some(function (p) { return p.code === g.product; }) &&
    !orderRows().some(function (r) { return r[F.orderId] && r[F.product] === g.product; });
  if (ghost) bad.unshift('「' + GATE_ROWS[0][0] + '」填的 ' + g.product + '，在「產品來源」找不到');
  return { on: g.on && !ghost, product: g.product, since: g.since, bad: bad, weak: g.weak };
}

/** 舊的「設定」工作表沒有這五列：補上空白的在最下面，由系統管理者自己填 */
function addGateRows_() {
  var s = readSettings_();
  if (!GATE_ROWS.some(function (r) { return s[r[0]] === undefined; })) return;
  withLock_(function () {
    var sh = sheet_(SHEETS.SETTINGS);
    var have = {};
    sh.getDataRange().getValues().forEach(function (r) { have[String(r[0]).trim()] = 1; });
    var add = GATE_ROWS.filter(function (r) { return !have[r[0]]; });
    if (add.length) {
      var at = sh.getLastRow() + 1;
      ensureRows_(sh, at + add.length - 1);
      sh.getRange(at, 2, add.length, 1).setNumberFormat('@'); // 純文字：填 0123 不會變成 123，填 12-25 不會變成日期
      sh.getRange(at, 1, add.length, 3).setValues(add.map(safeRow_));
    }
    CacheService.getScriptCache().remove('settings');
  });
}

// ============================================================
// 訂單問題：消費者在自己的訂單上留言，團主在後台回覆
// ============================================================

/** 「訂單問題」工作表；舊的總表沒有就自動建立 */
function msgSheet_() {
  var sh = ensureSheet_(ss_(), SHEETS.MSG, MSG_HEAD, []);
  var last = sh.getRange(1, MSG_HEAD.length);
  if (!String(last.getValues()[0][0])) last.setValue(MSG_HEAD[MSG_HEAD.length - 1]); // 舊的工作表沒有「圖片」標題
  return sh;
}

/** 全部留言：[{ t 時間, id 訂單編號, r 角色（消費者／團主／狀態／已處理＝舊的「不用回覆」）, w 誰, x 內容, img 圖片編號（有才有） }]，依時間先後 */
function readMessages_() {
  // 留言有自己的快取版本：新增留言不會讓訂單的快取失效
  var cache = CacheService.getScriptCache();
  var key = 'msgs_' + (PropertiesService.getScriptProperties().getProperty('MSG_VERSION') || '0');
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var sh = ss_().getSheetByName(SHEETS.MSG);
  var list = (!sh || sh.getLastRow() < 2) ? [] : sh.getRange(2, 1, sh.getLastRow() - 1, MSG_HEAD.length).getValues()
    .filter(function (r) { return r[1]; })
    .map(function (r) {
      var t = r[0] instanceof Date ? fmtTime_(r[0]) : String(r[0]);
      var m = { t: t, id: String(r[1]), r: String(r[2]), w: String(r[3]), x: String(r[4]) };
      if (r[5]) m.img = String(r[5]);
      return m;
    });
  // 從備份補回的留言接在最後面，所以照時間排（同一秒的維持原本順序）
  list = list.map(function (m, i) { return { m: m, i: i }; }).sort(function (a, b) { return a.m.t < b.m.t ? -1 : a.m.t > b.m.t ? 1 : a.i - b.i; }).map(function (x) { return x.m; });
  var str = JSON.stringify(list);
  if (str.length < 90000) cache.put(key, str, 21600);
  return list;
}

/**
 * 這筆訂單是不是這個 Email 的。
 * 先看剛查詢過的「我的訂單」快取；沒有快取（例如團主剛對完帳）就只讀「訂單編號」和「Email」兩欄，不讀整張表。
 */
function ownsOrder_(email, id) {
  var ne = normEmail_(email);
  var hit = CacheService.getScriptCache().get('q5_' + getDataVersion_() + '_' + keyedHash_(ne).slice(0, 32));
  if (hit) return JSON.parse(hit).orders.some(function (o) { return o.orderId === id; });
  var sh = sheet_(SHEETS.ORDERS);
  var last = sh.getLastRow();
  if (last < 2) return false;
  var cols = sh.getRange(2, 1, last - 1, F.email + 1).getValues();
  return cols.some(function (r) { return String(r[F.orderId]) === id && normEmail_(r[F.email]) === ne; });
}

/** 新增一則留言。appendRow 一次加一整列，不會互相蓋掉，所以不用等同步的鎖。 */
function addMessage_(row) {
  msgSheet_().appendRow(safeRow_(row));
  SpreadsheetApp.flush();
  PropertiesService.getScriptProperties().setProperty('MSG_VERSION', Date.now() + '_' + Math.floor(Math.random() * 1e6));
}

/** 給消費者看的留言：只有對話（不含處理狀態和團主的 Email） */
function publicMsgs_(all, orderId) {
  return all.filter(function (m) { return m.id === orderId && (m.r === '消費者' || m.r === '團主'); })
    .map(function (m) {
      var o = { t: m.t, me: m.r === '消費者', x: m.x };
      if (m.img) o.img = m.img;
      return o;
    });
}

function attachMsgs_(orders) {
  var all = readMessages_();
  orders.forEach(function (o) { o.msgs = publicMsgs_(all, o.orderId); });
  return orders;
}

/** 留言內容：去掉控制字元、前後空白；不能空白、不能太長 */
function cleanMsg_(v, max) {
  var x = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n').trim();
  if (!x) throw userErr_('BAD_REQUEST', '請寫下想問的內容');
  if (x.length > max) throw userErr_('BAD_REQUEST', '最多 ' + max + ' 個字，請精簡一下');
  return x;
}

/** 確認這筆訂單是他的，回傳紀錄用的稱呼。who：{ email } 或 { phone, last5 } */
function checkOwner_(who, id) {
  if (who.email === undefined) {
    var res = apiLookup_(who.phone, who.last5); // 電話＋末五碼要對，錯了一樣算失敗次數
    if (!res.orders.some(function (o) { return o.orderId === id; })) throw userErr_('FORBIDDEN', '這筆不是你的訂單');
    return '消費者（電話 ' + maskPhone_(normPhone_(who.phone)) + '）';
  }
  if (!ownsOrder_(who.email, id)) throw userErr_('FORBIDDEN', '這筆不是你的訂單');
  return '消費者（' + normEmail_(who.email) + '）';
}

/** 圖片：只收網頁縮小過的 JPEG（data:image/jpeg;base64,…），回傳 base64；沒有圖片回傳空字串 */
function cleanImg_(v) {
  if (v === undefined || v === null || v === '') return '';
  var m = String(v).match(/^data:image\/jpeg;base64,(\/9j\/[A-Za-z0-9+\/]+={0,2})$/); // /9j/ ＝ JPEG 檔頭
  if (!m || m[1].length % 4) throw userErr_('BAD_REQUEST', '圖片格式不正確，請重新選一張');
  if (m[1].length > IMG_MAX_B64) throw userErr_('BAD_REQUEST', '圖片太大了，請改用截圖');
  return m[1];
}

/** 放圖片的試算表（和總表分開）；第一次有人傳圖片時自動建立 */
function imgSheet_(create) {
  var props = PropertiesService.getScriptProperties();
  var open = function (id) { return ensureSheet_(SpreadsheetApp.openById(id), IMG_SHEET, IMG_HEAD, []); };
  var id = props.getProperty('IMG_SS_ID');
  if (id) return open(id);
  if (!create) return null;
  return withLock_(function () { // 兩個人同時傳第一張圖，也只會建立一份
    id = props.getProperty('IMG_SS_ID');
    if (!id) {
      id = SpreadsheetApp.create('一滴成島 訂單圖片（系統用，請勿刪除或分享）').getId();
      props.setProperty('IMG_SS_ID', id);
    }
    return open(id);
  });
}

function saveImage_(orderId, who, b64, now) {
  var id = Utilities.getUuid();
  var row = [id, orderId, now, who];
  for (var i = 0; i < IMG_CHUNKS; i++) row.push(b64.slice(i * IMG_CHUNK, (i + 1) * IMG_CHUNK));
  imgSheet_(true).appendRow(safeRow_(row));
  return id;
}

/** 看圖片；who＝null 是團主，其他人只能看自己訂單的 */
function apiGetImage_(who, id) {
  id = String(id || '');
  var sh = /^[0-9a-f-]{36}$/i.test(id) ? imgSheet_(false) : null;
  var last = sh ? sh.getLastRow() : 0;
  var ids = last < 2 ? [] : sh.getRange(2, 1, last - 1, 2).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) !== id) continue;
    if (who) checkOwner_(who, String(ids[i][1]));
    return { ok: true, id: id, image: 'data:image/jpeg;base64,' + sh.getRange(i + 2, 5, 1, IMG_CHUNKS).getValues()[0].join('') };
  }
  throw userErr_('NOT_FOUND', '找不到這張圖片');
}

function apiAsk_(who, orderId, text, image) {
  var id = String(orderId || '');
  var b64 = cleanImg_(image);
  var x = b64 && !String(text || '').trim() ? '' : cleanMsg_(text, MSG_MAX_LEN); // 有圖片可以不寫字
  var label = checkOwner_(who, id);
  var cache = CacheService.getScriptCache();
  var rk = 'askr_' + id;
  var tries = Number(cache.get(rk) || 0);
  if (tries >= MSG_PER_HOUR) throw userErr_('LIMIT', '這筆訂單留言太多次了，請等團主回覆，或 1 小時後再試');
  var all = readMessages_();
  var mine = all.filter(function (m) { return m.id === id && m.r === '消費者'; });
  if (mine.length >= MSG_PER_ORDER) throw userErr_('LIMIT', '這筆訂單的留言已經很多了，請直接' + askAdmin_());
  if (b64 && mine.filter(function (m) { return m.img; }).length >= IMG_PER_ORDER) throw userErr_('LIMIT', '這筆訂單最多傳 ' + IMG_PER_ORDER + ' 張圖片，請直接' + askAdmin_());
  cache.put(rk, String(tries + 1), 3600);
  var now = nowStr_();
  var img = b64 ? saveImage_(id, label, b64, now) : '';
  postMsg_(all, now, id, '消費者', label, x, img);
  return { ok: true, orderId: id, msgs: publicMsgs_(all, id) };
}

/** 寫進工作表，也加進剛讀到的 all，不用重讀一次 */
function postMsg_(all, now, id, role, who, x, img) {
  addMessage_([now, id, role, who, x, img || '']);
  var m = { t: now, id: id, r: role, w: who, x: x };
  if (img) m.img = img;
  all.push(m);
}

function msgState_(v) {
  if (MSG_STATES.indexOf(v) < 0) throw userErr_('BAD_REQUEST', '處理狀態不正確');
  return v;
}

/** 團主回覆。status＝送出後順便改狀態（例：處理完）；done＝舊版網頁的「不用回覆」 */
function apiReply_(user, orderId, text, done, image, status) {
  var id = String(orderId || '');
  var b64 = done ? '' : cleanImg_(image);
  var x = done || (b64 && !String(text || '').trim()) ? '' : cleanMsg_(text, 500);
  if (status) msgState_(status);
  if (!/^[A-Za-z]-\d{1,6}$/.test(id)) throw userErr_('NOT_FOUND', '找不到這筆訂單');
  var all = readMessages_();
  var now = nowStr_();
  var img = b64 ? saveImage_(id, user, b64, now) : '';
  postMsg_(all, now, id, done ? '已處理' : '團主', user, x, img);
  if (status) postMsg_(all, now, id, '狀態', user, status);
  return { ok: true, orderId: id, messages: all.filter(function (m) { return m.id === id; }) };
}

/** 團主標示這筆對話處理到哪（消費者看不到） */
function apiMsgStatus_(user, orderId, status) {
  var id = String(orderId || '');
  msgState_(status);
  var all = readMessages_();
  if (!all.some(function (m) { return m.id === id; })) throw userErr_('NOT_FOUND', '這筆訂單沒有訊息');
  postMsg_(all, nowStr_(), id, '狀態', user, status);
  return { ok: true, orderId: id, messages: all.filter(function (m) { return m.id === id; }) };
}

function publicShip_(r) {
  var t = r[F.payStatus] === '下單成功' && !isMeet_(r) && r[F.shipStatus] !== '缺貨' ? shipTime_(r) : null;
  if (!t) return null;
  return { date: t.ship, arrive: t.arrive, pickBy: addDays_(t.arrive, PICK_DAYS - 1), askBy: t.askBy || '', ans: t.ans === '可以' ? 'yes' : t.ans === '不行' ? 'no' : '', after: t.ans === '不行' ? t.extra : '', open: shipOpen_(r, t), late: !!String(r[F.batch]) && t.extra === '延後' };
}

/** 消費者看得到的一筆訂單。t＝整張訂單表（合成一包的要看另一筆，才知道取貨收多少） */
function publicOrder_(r, t) {
  var sc = storeCheckOf_(r);
  var hint = r[F.storeCode] ? null : storeHint_(r[F.store]);
  return {
    orderId: r[F.orderId],
    productName: r[F.productName],
    formTime: String(r[F.formTime]).slice(0, 10),
    variant: r[F.variant],
    qty: r[F.qty],
    amount: r[F.amount],
    expected: r[F.expected], // 應匯金額（含包材、賣場折抵），讓消費者核對
    payLast5: String(r[F.payLast5]), // 消費者自己的後五碼，讓他確認有沒有填錯
    payStatus: r[F.payStatus],
    payAsk: payAsk_(r), // 團主對帳完畢還查不到他的匯款：請他補截圖
    shipStatus: r[F.shipStatus],
    // 取貨門市：消費者自己填的；還沒填時給表單上猜到的，讓他確認
    storeCode: String(r[F.storeCode] || ''),
    storeName: String(r[F.storeName] || ''),
    storeHint: hint && (hint.code || hint.name) ? hint : null,
    storeLocked: !!storeLocked_(r),
    codeNeed: !storeLocked_(r) && codeNeed_(t, r), // 要先輸入社群通關碼，才能填門市
    storeBad: sc.state === 'bad' && !storeLocked_(r) ? { official: sc.official, byName: sc.byName } : null, // 店號和店名對不起來，請他改
    phoneBad: phoneAskText_(r), // 電話哪裡不對（例：少 1 碼），請他更正；空字串＝沒問題
    phoneOk: phoneOk_(r), // 本人核對過手機了
    shipAgain: r[F.payStatus] === '下單成功' && !isMeet_(r) && r[F.shipStatus] === '未匯入' && !!readMark_(r).ship && !shipTime_(r), // 問過、但那個日期不算了：等團主重選
    ship: publicShip_(r), // 預計哪天寄、哪天到店、他回答了沒；null＝團主還沒選寄出日
    hmStore: String(r[F.hmStore] || ''), // 好賣+上的取件門市（匯入好賣+訂單檔後才有）
    shipNo: String(r[F.shipNo] || ''),
    packing: !!String(r[F.batch] || ''), // 排進出貨批次＝包貨理貨中（不給消費者看批次和序號）
    together: payRows_(t, r).length, // 幾筆合成一包（或一起面交）：取貨時付的錢、收到幾封簡訊都不一樣
    meet: !isMeet_(r) ? '' : r[F.shipStatus] === '已出貨' ? 'done' : 'wait', // 面交：不用填門市、不用確認取貨時間
    payUnits: payUnits_(packRows_(t, r)), // 取貨（或見面）時要付幾份商品金額（21）：匯款時沒先扣的不用再付
    codItem: isCod_(r) ? itemDue_(payRows_(t, r)) : null, // 取貨付款：這一包（或一起面交的）商品金額（不含運費），0＝金額還沒確定；null＝匯款的團
    noteCustomer: r[F.noteCustomer],
    haomaiNo: String(r[F.haomaiNo] || ''), // 好賣+訂單編號（匯入好賣+訂單檔後才有）
    name: maskName_(r[F.name]),
    phone: maskPhone_(r[F.phone]),
    updatedAt: r[F.updatedAt],
  };
}

function maskName_(name) {
  var s = String(name || '').trim();
  var chars = Array.from(s);
  if (chars.length <= 1) return s;
  if (chars.length === 2) return chars[0] + '○';
  return chars[0] + chars.slice(1, -1).map(function () { return '○'; }).join('') + chars[chars.length - 1];
}

function maskPhone_(phone) {
  var d = String(phone || '').replace(/\D/g, '');
  if (d.length < 7) return d ? '***' : '';
  return d.slice(0, 4) + '-***-' + d.slice(-3);
}

// ============================================================
// 後台：列表、更新、紀錄
// ============================================================

function apiAdminList_(email) {
  var t = readOrders_();
  var products = [];
  try {
    products = readSources_().map(function (s) { return { code: s.code, name: s.name, enabled: s.enabled, haomaiUrl: s.haomaiUrl, adjust: s.adjust, payWay: s.payWay, bad: !!s.codeBad }; });
  } catch (e) {
    products = [];
  }
  var last = PropertiesService.getScriptProperties().getProperty('LAST_SYNC');
  return {
    ok: true,
    user: email,
    staff: readAdmins_().map(function (a) { return { email: a.email, name: a.name, role: ROLE_TEXT[a.role] }; }),
    fields: ORDER_FIELDS.map(function (f) { return f[0]; }),
    labels: FIELD_LABEL,
    rows: t.rows.filter(function (r) { return r[F.orderId]; }),
    products: products,
    payStatus: PAY_STATUS,
    shipStatus: SHIP_STATUS,
    lastSync: last ? JSON.parse(last) : null,
    settings: publicSettings_(),
    messages: readMessages_(),
    plans: plans_(),
    board: boardSet_(),
    batchInfo: batchInfo_(),
    backup: backupHealth_(),
    gate: gateInfo_(products, function () { return t.rows; }),
  };
}

function apiUpdate_(user, changes) {
  if (!Array.isArray(changes) || !changes.length) throw userErr_('BAD_REQUEST', '沒有要更新的資料');
  if (changes.length > 5000) throw userErr_('BAD_REQUEST', '一次最多更新 5000 筆');

  // 先檢查所有輸入，有任何一筆不合法就整批不寫
  var clean = changes.map(function (c) {
    if (!c || typeof c.orderId !== 'string' || !c.fields || typeof c.fields !== 'object') {
      throw userErr_('BAD_REQUEST', '更新資料格式錯誤');
    }
    var fields = {};
    Object.keys(c.fields).forEach(function (k) {
      if (!EDITABLE[k]) throw userErr_('BAD_REQUEST', '欄位「' + k + '」不能修改');
      fields[k] = sanitizeField_(k, c.fields[k]);
    });
    return { orderId: c.orderId, version: Number(c.version), fields: fields };
  });

  return withLock_(function () {
    // 改 20 筆以內：只讀那幾列，按鈕回應快；更多筆（批次）才讀整張表
    // 要往出貨改、又有開社群通關碼的：要看他別筆有沒有買過，也讀整張表
    var toHm = gate_().on && clean.some(function (c) { return c.fields.shipStatus === '已匯入好賣+' || c.fields.shipStatus === '已出貨'; });
    var t = clean.length <= 20 && !toHm ? readOrdersFor_(clean.map(function (c) { return c.orderId; }), true) : readOrders_();
    // 合成一包、已經分批的：狀態和編號要整包一起改，只改其中一筆就擋下來（不然一筆寄了、一筆沒寄）
    var ask = {};
    var split = {};
    clean.forEach(function (c) { ask[c.orderId] = c; });
    clean.forEach(function (c) {
      var r = t.byId[c.orderId] === undefined ? null : t.rows[t.byId[c.orderId]];
      if (!r || !r[F.join] || !(String(r[F.batch]) || isMeet_(r))) return;
      (isMeet_(r) ? ['shipStatus'] : ['payStatus', 'shipStatus', 'shipNo', 'haomaiNo']).forEach(function (k) {
        if (c.fields[k] === undefined || c.fields[k] === String(r[F[k]])) return;
        // 面交：只有「交貨了」要整包一起；其中一筆缺貨、到貨可以自己改
        if (isMeet_(r) && c.fields[k] !== '已出貨' && r[F.shipStatus] !== '已出貨') return;
        if (parcelOf_(t, r).some(function (j) { var q = ask[t.rows[j][F.orderId]]; return !q || q.fields[k] !== c.fields[k] || q.version !== Number(t.rows[j][F.version]); })) split[c.orderId] = 1;
      });
    });
    var now = nowStr_();
    var touched = {};
    var logs = [];
    var results = [];
    clean.forEach(function (c) {
      var i = t.byId[c.orderId];
      if (i === undefined) { results.push({ orderId: c.orderId, ok: false, reason: 'NOT_FOUND' }); return; }
      var row = t.rows[i];
      if (Number(row[F.version]) !== c.version) {
        results.push({ orderId: c.orderId, ok: false, reason: 'CONFLICT' });
        return;
      }
      if (split[c.orderId]) { results.push({ orderId: c.orderId, ok: false, reason: 'JOINED' }); return; }
      // 取貨付款的沒有匯款，不會有「未匯款、待對帳、金額有誤」；金額看不懂的不能寄（客人頁和包裹上要收的錢會不一樣）
      var badPay = c.fields.payStatus !== undefined && c.fields.payStatus !== row[F.payStatus] && COD_PAY_STATUS.indexOf(c.fields.payStatus) < 0;
      var toShip = (c.fields.shipStatus === '已匯入好賣+' || c.fields.shipStatus === '已出貨') && c.fields.shipStatus !== row[F.shipStatus];
      if (isCod_(row) && (badPay || (toShip && codBad_(packRows_(t, row))))) {
        results.push({ orderId: c.orderId, ok: false, reason: badPay ? 'COD' : 'MONEY' });
        return;
      }
      // 匯入好賣+／出貨要等對帳成功才能往前（改回「未匯入」隨時可以）
      var payAfter = c.fields.payStatus !== undefined ? c.fields.payStatus : row[F.payStatus];
      if (c.fields.shipStatus !== undefined && c.fields.shipStatus !== '未匯入' && payAfter !== '下單成功' &&
          c.fields.shipStatus !== row[F.shipStatus]) {
        results.push({ orderId: c.orderId, ok: false, reason: 'NOT_PAID' });
        return;
      }
      // 面交的不進好賣+；「已出貨」＝已經交貨，不用核對手機和取貨時間
      var meet = isMeet_(row);
      if (meet && c.fields.shipStatus === '已匯入好賣+') { results.push({ orderId: c.orderId, ok: false, reason: 'MEET' }); return; }
      // 手機沒核對就不能出貨：在詳細資料直接改出貨狀態也一樣擋（已經交給好賣+過的不擋，例：缺貨後到貨）
      if (!meet && (c.fields.shipStatus === '已匯入好賣+' || c.fields.shipStatus === '已出貨') && !phoneOk_(row) &&
          (row[F.shipStatus] === '未匯入' || (row[F.shipStatus] === '缺貨' && !String(row[F.exportedAt])))) {
        results.push({ orderId: c.orderId, ok: false, reason: 'PHONE_WAIT' });
        return;
      }
      // 社群通關碼也一樣：沒輸入、也沒放行的不能直接改
      if (!meet && (c.fields.shipStatus === '已匯入好賣+' || c.fields.shipStatus === '已出貨') &&
          (row[F.shipStatus] === '未匯入' || (row[F.shipStatus] === '缺貨' && !String(row[F.exportedAt]))) && codeNeed_(t, row)) {
        results.push({ orderId: c.orderId, ok: false, reason: 'CODE_WAIT' });
        return;
      }
      // 取貨時間也一樣：沒說可以的不能直接改（這個功能上線前就排好的批次沒有日期，不擋）
      var mk = readMark_(row);
      if (!meet && (c.fields.shipStatus === '已匯入好賣+' || c.fields.shipStatus === '已出貨') && mk.ans !== '可以' && !(String(row[F.batch]) && !mk.ship) &&
          (row[F.shipStatus] === '未匯入' || (row[F.shipStatus] === '缺貨' && !String(row[F.exportedAt])) || (c.fields.shipStatus === '已出貨' && shipHold_(row)))) {
        results.push({ orderId: c.orderId, ok: false, reason: 'TIME_WAIT' });
        return;
      }
      // 退款金額：貼好單、寄出後包裹已經封起來了，不能再改
      var rf = c.fields.refund !== undefined && c.fields.refund !== String(row[F.refund]);
      if (rf && (String(row[F.labeledAt]) || row[F.shipStatus] === '已出貨')) { results.push({ orderId: c.orderId, ok: false, reason: 'SEALED' }); return; }
      var st = c.fields.shipAsk !== undefined ? shipTime_(row) : null;
      if (c.fields.shipAsk && !st) { results.push({ orderId: c.orderId, ok: false, reason: 'NO_PLAN' }); return; }
      var any = false;
      Object.keys(c.fields).forEach(function (k) {
        var nv = c.fields[k];
        if (k === 'storeCheck' && nv) nv = ['✓人工', row[F.storeCode], row[F.storeName]].join('｜');
        if (k === 'phoneCheck' && nv) nv = phoneOk_(row) ? String(row[F[k]]) : phoneMark_(normPhone_(row[F.phone]), now) + '｜團主';
        if (k === 'joinOk') nv = /^本人輸入/.test(String(row[F.joinOk])) ? String(row[F.joinOk]) : !nv ? '' : String(row[F.joinOk]) || '團主放行｜' + now; // 只能放行、取消放行；本人輸入過的不動
        if (k === 'shipAsk') nv = !st ? '' : nv ? shipMark_(st.ship, st.arrive, '可以', now, '團主') : shipMark_(st.ship, st.arrive);
        var old = String(row[F[k]]);
        if (old !== nv) {
          row[F[k]] = nv;
          logs.push([now, user, '後台修改', c.orderId, FIELD_LABEL[k], old, nv]);
          any = true;
        }
      });
      if (mk.wasShip && c.fields.shipStatus !== undefined && c.fields.shipStatus !== '已出貨') { // 在「詳細資料」把已出貨改回去：順延過的日期也要還原
        var w = wasMark_(mk);
        row[F.shipAsk] = shipMark_(w.ship, w.arrive, w.ans, w.at, w.extra);
      }
      if (rf && String(row[F.packedAt])) { // 已經包好才改：要打開重包，不然錢會漏放
        logs.push([now, user, '退款改了，要重包', c.orderId, FIELD_LABEL.packedAt, String(row[F.packedAt]), '']);
        row[F.packedAt] = '';
      }
      if (any) {
        row[F.version] = Number(row[F.version]) + 1;
        row[F.updatedAt] = now;
        row[F.updatedBy] = user;
        touched[i] = 1;
      }
      results.push({ orderId: c.orderId, ok: true });
    });
    if (logs.length) { writeLogged_(t, touched, logs); bumpDataVersion_(); }
    var rows = Object.keys(touched).map(function (i) { return t.rows[Number(i)]; });
    return { ok: true, results: results, rows: rows };
  });
}

/**
 * 一次性（換成「消費者填門市＋團主匯出好賣+匯單檔」流程時，在編輯器執行一次）：
 * - 舊的出貨狀態換成新的：等開好賣+／請到好賣+下單 → 未匯入；已在好賣+下單 → 已匯入好賣+
 * - 門市不會自動帶入：表單上寫的店號只當成提示，一定要消費者自己在查詢頁確認過
 * 再執行一次不會再改。
 */
function migrateShipFlow() {
  return withLock_(function () {
    var t = readOrders_();
    var now = nowStr_();
    var touched = {};
    var logs = [];
    t.rows.forEach(function (row, i) {
      if (!row[F.orderId]) return;
      var s0 = String(row[F.shipStatus]);
      var s1 = OLD_SHIP[s0];
      if (!s1) return;
      row[F.shipStatus] = s1;
      row[F.version] = Number(row[F.version]) + 1;
      row[F.updatedAt] = now;
      row[F.updatedBy] = '系統';
      touched[i] = 1;
      logs.push([now, '系統', '換成填門市流程', row[F.orderId], FIELD_LABEL.shipStatus, s0, s1]);
    });
    writeOrders_(t, touched);
    appendLog_(logs);
    if (logs.length) bumpDataVersion_();
    console.log('換成新的出貨狀態：' + logs.length + ' 筆');
    return logs.length;
  });
}

function sanitizeField_(k, v) {
  v = v === null || v === undefined ? '' : String(v);
  v = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  switch (k) {
    case 'payStatus':
      if (PAY_STATUS.indexOf(v) < 0) throw userErr_('BAD_REQUEST', '對帳狀態不正確：' + v);
      return v;
    case 'shipStatus':
      if (SHIP_STATUS.indexOf(v) < 0) throw userErr_('BAD_REQUEST', '出貨狀態不正確：' + v);
      return v;
    case 'email':
      v = toHalf_(v).replace(/\s+/g, '').toLowerCase();
      if (v.length > 120 || !/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v)) throw userErr_('BAD_REQUEST', 'Email 格式不正確，只能有英文、數字和 . _ - +：' + v.slice(0, 60));
      return v;
    case 'changed':
      if (v !== '') throw userErr_('BAD_REQUEST', '「內容已變動」只能清除');
      return '';
    case 'haomaiNo':
      return v === '' ? '' : cleanHaomaiNo_(v);
    case 'storeCode':
      return v === '' ? '' : cleanStoreCode_(v);
    case 'storeName':
      return v === '' ? '' : cleanStoreName_(v);
    case 'storeCheck': // 只能由團主按「沒問題」，或清掉重新檢查
      if (v !== '' && v !== '人工') throw userErr_('BAD_REQUEST', '門市檢查只能按「沒問題」');
      return v;
    case 'phoneCheck': // 只能由團主按「放行」，或按復原清掉
      if (v !== '' && v !== '人工') throw userErr_('BAD_REQUEST', '手機核對只能按「放行」');
      return v;
    case 'shipAsk': // 一樣：團主問過本人按「放行」，或按復原清掉
      if (v !== '' && v !== '人工') throw userErr_('BAD_REQUEST', '取貨時間只能按「放行」');
      return v;
    case 'joinOk': // 社群通關碼：團主按「放行」，或取消放行
      if (v !== '' && v !== '人工') throw userErr_('BAD_REQUEST', '社群通關碼只能按「放行」');
      return v;
    case 'refund':
      v = toHalf_(v).replace(/[,$\s元]/g, '');
      if (v !== '' && (!/^\d{1,5}$/.test(v) || Number(v) > 20000)) throw userErr_('BAD_REQUEST', '退款金額要填 1～20000 的整數');
      return Number(v) ? String(Number(v)) : '';
    case 'shipNo':
      if (v !== '' && !/^[A-Za-z0-9_-]{4,40}$/.test(v)) throw userErr_('BAD_REQUEST', '寄件編號只能有英文和數字');
      return v;
    default:
      if (v.length > 500) throw userErr_('BAD_REQUEST', '備註最多 500 字');
      return v;
  }
}

// ------------------------------------------------------------
// 手動改單、補單：一定要寫原因；先寫紀錄再寫訂單，不會有「改了卻沒有紀錄」的情況
// ------------------------------------------------------------

function cleanReason_(v) {
  v = String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (v.length < 2) throw userErr_('BAD_REQUEST', '請寫下原因，之後才查得到為什麼改');
  if (v.length > 200) throw userErr_('BAD_REQUEST', '原因最多 200 字');
  return v;
}

/** 檢查並整理訂單內容的一個欄位；不合格式就整筆不寫 */
function cleanOrderField_(k, v) {
  var label = FIELD_LABEL[k];
  v = String(v === null || v === undefined ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  var text = function (max) {
    if (v.length > max) throw userErr_('BAD_REQUEST', '「' + label + '」最多 ' + max + ' 字');
    return v;
  };
  var num = function (min, max) {
    var t = toHalf_(v).replace(/[,$\s元]/g, '');
    if (!/^\d{1,6}$/.test(t) || Number(t) < min || Number(t) > max) throw userErr_('BAD_REQUEST', '「' + label + '」要填 ' + min + '～' + max + ' 的整數');
    return Number(t);
  };
  switch (k) {
    case 'name':
      if (!v) throw userErr_('BAD_REQUEST', '姓名不能空白');
      return text(40);
    case 'phone':
      v = normPhone_(v);
      if (!/^09\d{8}$/.test(v)) throw userErr_('BAD_REQUEST', '電話要是 09 開頭的 10 碼手機');
      return v;
    case 'qty': return num(1, 999);
    case 'amount':
    case 'expected': return num(0, 999999);
    case 'payAmount': return v === '' ? '' : num(0, 999999);
    case 'payLast5':
      v = toHalf_(v).replace(/[\s、,，/]+/g, '/').replace(/^\/|\/$/g, '');
      if (v !== '' && !/^\d{5}(\/\d{5}){0,4}$/.test(v)) throw userErr_('BAD_REQUEST', '匯款末五碼要是 5 個數字（兩筆以上用 / 分開）');
      return v;
    case 'social': v = v.replace(/^@+/, ''); return text(60);
    case 'notify': return text(20);
    case 'payTime': return text(40);
    case 'variant': return text(200);
    case 'buyerNote': return text(500);
    default: throw userErr_('BAD_REQUEST', '欄位「' + k + '」不能修改');
  }
}

/** 「人工修改」欄：{ 欄位: 表單上原本的值 }。看不懂就停下來，不要讓同步把人工改的內容蓋掉 */
function editedOf_(r) {
  var v = String(r[F.edited] || '');
  if (!v) return {};
  try {
    var o = JSON.parse(v);
    if (o && typeof o === 'object' && !Array.isArray(o)) return o;
  } catch (e) { /* 下面一起處理 */ }
  throw userErr_('SCHEMA', '訂單 ' + r[F.orderId] + ' 的「人工修改」欄被改壞了，請從試算表的版本記錄還原');
}
function has_(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

/** 先寫紀錄再寫訂單；訂單沒寫成功就補一筆「寫入失敗」，紀錄不會騙人 */
function writeLogged_(t, touched, logs) {
  appendLog_(logs);
  try {
    if (t.partial) writeOrderRows_(t, touched); else writeOrders_(t, touched);
  } catch (e) {
    appendLog_([[nowStr_(), logs[0][1], '寫入失敗', logs[0][3], '', '', '上面這次' + logs[0][2] + '沒有寫進訂單', '系統錯誤']]);
    throw e;
  }
}

/** 改單：req = { orderId, version, fields, reason } */
function apiEditOrder_(user, req) {
  var reason = cleanReason_(req.reason);
  var id = String(req.orderId || '');
  var raw = req.fields && typeof req.fields === 'object' ? req.fields : {};
  var next = {};
  Object.keys(raw).forEach(function (k) {
    if (!has_(ORDER_EDITABLE, k)) throw userErr_('BAD_REQUEST', '欄位「' + k + '」不能修改');
    next[k] = cleanOrderField_(k, raw[k]);
  });
  return withLock_(function () {
    var t = readOrdersFor_([id]);
    var i = t.byId[id];
    if (i === undefined) throw userErr_('NOT_FOUND', '找不到這筆訂單，請重新整理');
    var r = t.rows[i];
    if (Number(r[F.version]) !== Number(req.version)) throw userErr_('CONFLICT', '有人剛改過這筆');
    var now = nowStr_();
    var logs = [];
    var base = editedOf_(r);
    var fromForm = r[F.sourceRow] !== '';
    if (isCod_(r)) codEditOk_(r, next);
    var put = function (k, v, why) {
      logs.push([now, user, '手動改單', id, FIELD_LABEL[k], String(r[F[k]]), String(v), why || reason]);
      r[F[k]] = v;
    };
    Object.keys(next).forEach(function (k) {
      var old = String(r[F[k]]);
      if (old === String(next[k])) return;
      if (fromForm) { // 記住表單上原本的值：同步時才知道是人工改的，還是消費者改了表單
        if (!has_(base, k)) base[k] = old;
        if (String(base[k]) === String(next[k])) delete base[k]; // 改回和表單一樣，就不算人工修改了
      }
      put(k, next[k]);
      next[k] = { changed: true };
    });
    if (!logs.length) throw userErr_('BAD_REQUEST', '內容都和原本一樣，沒有改到');
    var did = function (k) { return !!(next[k] && next[k].changed); };
    if (r[F.payStatus] === '未匯款' && (did('payLast5') || did('payAmount')) && initialPayStatus_({ payLast5: r[F.payLast5], payAmount: r[F.payAmount] }) === '待對帳') {
      put('payStatus', '待對帳', '補上匯款資料，自動改成待對帳');
    }
    // 包好之後內容才改：包裹裡的東西不對了，要重包
    var repack = (did('variant') || did('qty')) && r[F.shipStatus] !== '已出貨' && !!(String(r[F.packedAt]) || String(r[F.labeledAt]));
    if (repack) {
      ['packedAt', 'labeledAt'].forEach(function (k) { if (String(r[F[k]])) put(k, '', '內容改了，要重新包貨'); });
    }
    r[F.amountCheck] = checkOf_({ expected: r[F.expected], amount: r[F.amount], payAmount: r[F.payAmount] }, r[F.payWay]);
    r[F.edited] = Object.keys(base).length ? JSON.stringify(base) : '';
    bumpRow_(r, now, user);
    var touched = {};
    touched[i] = 1;
    writeLogged_(t, touched, logs);
    bumpDataVersion_();
    return { ok: true, row: r, repack: repack };
  });
}

/**
 * 取貨付款的訂單能不能這樣改（不行就丟出原因）。取貨時真的會照「應收金額」收錢，所以：
 * 改數量一定要一起說清楚收多少；已經匯出好賣+、交貨了的，金額在那邊已經固定，不能只改這裡
 */
function codEditOk_(r, next) {
  if (['payLast5', 'payAmount', 'payTime'].some(function (k) { return has_(next, k) && String(next[k]) !== '' && String(next[k]) !== String(r[F[k]]); })) throw userErr_('BAD_REQUEST', '這筆是取貨付款，不用填匯款資料');
  if (has_(next, 'qty') && String(next.qty) !== String(r[F.qty]) && !has_(next, 'expected')) throw userErr_('BAD_REQUEST', '改了數量，請一起確認「應收金額」');
  var set = function (k) { return has_(next, k) && String(next[k]) !== String(r[F[k]]); };
  if (has_(next, 'expected') && !(next.expected > 0)) throw userErr_('BAD_REQUEST', '「應收金額」要大於 0，這是取貨時要收的錢');
  if ((set('expected') || (r[F.join] && set('amount'))) && codLocked_(r)) { // 幾筆一包：包材只收一份，是用「訂購金額」算的，所以也不能改
    throw userErr_('STATE', isMeet_(r) ? '這筆已經面交了，要改金額請先按「改回還沒交」' : r[F.shipStatus] === '已出貨' ? '這筆已經寄出，取貨金額不能改了' : '這筆已經匯出好賣+，取貨金額在那邊已經固定。要改請先移出這一批，改好再重新分批、匯出');
  }
}

/**
 * 補單：req = { product, fields, reason, reqId }。reqId 由網頁產生，網路不穩重按時不會補成兩筆。
 * 補的單編號從 9001 開始、沒有來源列號，同步和筆數核對都不會碰到它。
 */
function apiAddOrder_(user, req) {
  var reason = cleanReason_(req.reason);
  var reqId = String(req.reqId || '');
  if (!/^[A-Za-z0-9-]{8,60}$/.test(reqId)) throw userErr_('BAD_REQUEST', '請重新整理後再試一次');
  var code = String(req.product || '').trim().toUpperCase();
  var src = readSources_().filter(function (x) { return x.code === code; })[0];
  if (!src) throw userErr_('BAD_REQUEST', '請先選一團');
  if (src.codeBad) throw userErr_('CONFIG', src.codeBad);
  if (src.payWayBad) throw userErr_('CONFIG', src.payWayBad);
  var raw = req.fields && typeof req.fields === 'object' ? req.fields : {};
  Object.keys(raw).forEach(function (k) {
    if (!has_(ORDER_EDITABLE, k) && ['email', 'storeCode', 'storeName', 'payStatus', 'noteInternal'].indexOf(k) < 0) throw userErr_('BAD_REQUEST', '欄位「' + k + '」不能填');
  });
  var d = {};
  Object.keys(ORDER_EDITABLE).forEach(function (k) { d[k] = cleanOrderField_(k, raw[k]); }); // 姓名、電話、數量、金額沒填會被擋下
  d.email = String(raw.email || '').trim() ? sanitizeField_('email', raw.email) : '';
  d.noteInternal = sanitizeField_('noteInternal', raw.noteInternal);
  if (String(raw.storeCode || '').trim() || String(raw.storeName || '').trim()) { // 門市要嘛都填，要嘛都不填（讓他自己填）
    d.storeCode = cleanStoreCode_(raw.storeCode);
    d.storeName = cleanStoreName_(raw.storeName);
  }
  d.payWay = src.payWay;
  d.payStatus = String(raw.payStatus || '') || initialPayStatus_(d, src.payWay);
  if (src.payWay === PAY_COD) {
    if (d.payLast5 !== '' || d.payAmount !== '' || d.payTime !== '') throw userErr_('BAD_REQUEST', '這一團是取貨付款，不用填匯款資料');
    if (d.payStatus !== '下單成功') throw userErr_('BAD_REQUEST', '取貨付款的訂單不用對帳，補單後直接是「下單成功」');
    if (!(d.expected > 0)) throw userErr_('BAD_REQUEST', '「應收金額」要大於 0，這是取貨時要收的錢');
  }
  if (['未匯款', '待對帳', '下單成功'].indexOf(d.payStatus) < 0) throw userErr_('BAD_REQUEST', '補單的對帳狀態不正確');

  return withLock_(function () {
    var cache = CacheService.getScriptCache();
    var t = readOrders_();
    var made = cache.get('add_' + reqId);
    if (made && t.byId[made] !== undefined) return { ok: true, row: t.rows[t.byId[made]], again: true };
    var n = ADDED_ID_FROM - 1;
    t.rows.forEach(function (x) {
      var m = x[F.product] === code && String(x[F.orderId]).match(/-(\d+)$/);
      if (m) n = Math.max(n, Number(m[1]));
    });
    var id = code + '-' + pad_(n + 1, 4);
    var now = nowStr_();
    var r = ORDER_FIELDS.map(function () { return ''; });
    r[F.orderId] = id;
    r[F.product] = code;
    r[F.productName] = src.name;
    r[F.formTime] = now;
    Object.keys(d).forEach(function (k) { r[F[k]] = d[k]; });
    if (d.storeCode) r[F.storeAt] = now;
    r[F.shipStatus] = SHIP_STATUS[0];
    r[F.amountCheck] = checkOf_(d, d.payWay);
    r[F.origin] = '補單';
    r[F.importedAt] = now;
    r[F.updatedAt] = now;
    r[F.updatedBy] = user;
    r[F.version] = 1;
    t.rows.push(r);
    var touched = {};
    touched[t.rows.length - 1] = 1;
    var logs = [[now, user, '手動補單', id, '', '', src.name + ' 補一筆：' + d.name, reason]];
    Object.keys(d).forEach(function (k) {
      if (String(d[k] === undefined ? '' : d[k]) !== '') logs.push([now, user, '手動補單', id, FIELD_LABEL[k], '', String(d[k]), reason]);
    });
    writeLogged_(t, touched, logs);
    cache.put('add_' + reqId, id, 21600);
    bumpDataVersion_();
    return { ok: true, row: r };
  });
}

/**
 * 查修改紀錄（新的在前）。
 * req.orderId：只看這筆訂單（全部找過，不會漏）。
 * 沒有 orderId＝整個後台的紀錄：kind 'manual' 只看改單、補單；who 操作者；q 文字；ids 這些訂單；
 * next＝還有更早的，下次帶回來當 before 繼續找。
 */
function apiLog_(req) {
  var limit = Math.min(Math.max(Number(req.limit) || 300, 1), 2000);
  var orderId = String(req.orderId || '');
  var who = normEmail_(req.who || '');
  var q = String(req.q || '').trim().toLowerCase().slice(0, 60);
  var ids = {};
  (Array.isArray(req.ids) ? req.ids : []).slice(0, 2000).forEach(function (x) { ids[String(x)] = 1; });
  var sh = sheet_(SHEETS.LOG);
  var n = Math.min(LOG_HEAD.length, sh.getMaxColumns());
  var end = sh.getLastRow();
  if (Number(req.before) > 1) end = Math.min(end, Number(req.before) - 1);
  var gone = orderId ? cleared_() : []; // 清除過的測試團：編號再用時，不要看到上一團的紀錄
  var out = [];
  for (var scanned = 0; end >= 2 && out.length < limit && (orderId || scanned < 40000);) {
    var start = Math.max(2, end - 3999);
    var vals = sh.getRange(start, 1, end - start + 1, n).getValues();
    scanned += vals.length;
    for (var i = vals.length - 1; i >= 0 && out.length < limit; i--) {
      end = start + i - 1;
      var r = vals[i].map(function (x) { return x instanceof Date ? fmtTime_(x) : String(x); });
      while (r.length < LOG_HEAD.length) r.push('');
      if (orderId && (r[3] !== orderId || clearedLine_(gone, r[3], r[0]))) continue;
      if (req.kind === 'manual' && !/^手動|^寫入失敗|^備份|^清除/.test(r[2])) continue;
      if (who && normEmail_(r[1]) !== who) continue;
      if (q && !has_(ids, r[3]) && r.join(' ').toLowerCase().indexOf(q) < 0) continue;
      out.push(r);
    }
  }
  return { ok: true, entries: out, next: end >= 2 ? end + 1 : 0 };
}

/**
 * 團主匯出好賣+匯單檔：檢查每一筆能不能匯出，可以的改成「已匯入好賣+」並記下匯出時間。
 * 檔案在網頁上產生（用回傳的列），這裡只負責檢查和改狀態；按「復原」會把狀態改回「未匯入」。
 * 不能匯出的（沒對帳、沒填門市、電話不對、已經匯出過…）不動，連同原因一起回傳。
 */
var OLD_PAGE_TEXT = '裝同一包的包材現在只收一次，但這個網頁還是舊版，匯單檔會多收錢。請重新整理網頁再匯出（剛更新的話，等 10 分鐘再試）';
/** oneBox＝網頁知道「裝同一包，包材只收一次」。匯單檔的金額是網頁算的：舊分頁不會送這個，會多收，要擋下來 */
function apiExportHaomai_(user, orderIds, oneBox) {
  if (!Array.isArray(orderIds) || !orderIds.length) throw userErr_('BAD_REQUEST', '請選要匯出的訂單');
  if (orderIds.length > 5000) throw userErr_('BAD_REQUEST', '一次最多匯出 5000 筆');
  var money = hmMoneyProblem_(publicSettings_());
  return withLock_(function () {
    var t = readOrders_();
    // 匯款的團每一包都用「設定」的金額，錯了整檔都不收；取貨付款的每包金額不同，由 parcelProblem_ 一包一包檢查
    if (money && orderIds.some(function (id) { var i = t.byId[String(id)]; return i !== undefined && !isCod_(t.rows[i]); })) throw userErr_('STATE', money);
    if (!oneBox && orderIds.some(function (id) { var i = t.byId[String(id)]; return i !== undefined && isCod_(t.rows[i]) && codBoxCut_(packRows_(t, t.rows[i])) > 0; })) throw userErr_('STATE', OLD_PAGE_TEXT);
    var now = nowStr_();
    var touched = {};
    var logs = [];
    var skipped = [];
    var seen = {};
    orderIds.forEach(function (raw) {
      var id = String(raw);
      if (seen[id]) return;
      seen[id] = 1;
      var i = t.byId[id];
      if (i === undefined) { skipped.push({ orderId: id, reason: '找不到這筆訂單' }); return; }
      var group = parcelOf_(t, t.rows[i]);
      var why = parcelProblem_(t, t.rows[i], exportProblem_);
      group.forEach(function (j) { seen[t.rows[j][F.orderId]] = 1; });
      if (why) { skipped.push({ orderId: id, reason: why }); return; }
      group.forEach(function (j) {
        var r = t.rows[j];
        var oid = String(r[F.orderId]);
        r[F.shipStatus] = '已匯入好賣+';
        r[F.exportedAt] = now;
        bumpRow_(r, now, user);
        touched[j] = 1;
        logs.push([now, user, '匯出好賣+匯單檔', oid, FIELD_LABEL.shipStatus, '未匯入', '已匯入好賣+']);
        // 重新匯出＝好賣+會給新的編號：舊編號、舊標籤要清掉，不然會照舊編號貼單，行數也會對錯人
        if (String(r[F.shipNo])) r[F.labeledAt] = '';
        ['haomaiNo', 'shipNo', 'hmStore'].forEach(function (k) {
          if (!String(r[F[k]])) return;
          logs.push([now, user, '匯出好賣+匯單檔', oid, FIELD_LABEL[k], String(r[F[k]]), '']);
          r[F[k]] = '';
        });
      });
    });
    writeOrders_(t, touched);
    appendLog_(logs);
    if (logs.length) bumpDataVersion_();
    var rows = Object.keys(touched).map(function (i) { return t.rows[Number(i)]; });
    return { ok: true, rows: rows, skipped: skipped, settings: publicSettings_() };
  });
}

/** 這筆為什麼不能匯出到好賣+（空字串＝可以） */
function exportProblem_(r) {
  if (r[F.payStatus] !== '下單成功') return '還沒對帳成功';
  if (isMeet_(r)) return MEET_TEXT;
  if (r[F.shipStatus] !== '未匯入') return '已經匯出過了（' + r[F.shipStatus] + '）';
  var why = dataProblem_(r);
  if (why) return why;
  if (!String(r[F.batch])) return '還沒排進出貨批次';
  var m = readMark_(r);
  if (m.ship && m.ans !== '可以') return m.ans === '不行' ? '他說這天不方便取貨，請移出這批' : '寄出日改過，他還沒確認新的時間';
  return '';
}

/** 一包的商品金額 a、運費 b，好賣+收不收 */
function hmFits_(a, b) {
  return a >= HM_RULE.itemMin && a <= HM_RULE.itemMax && b >= 0 && b <= HM_RULE.shipMax && a + b >= HM_RULE.sumMin && a + b <= HM_RULE.sumMax;
}
/** 匯款的團：好賣+匯單檔的金額規則（每一包都用「設定」的金額，錯了就整檔都不收）。空字串＝沒問題 */
function hmMoneyProblem_(s) {
  var a = Number(s.hmItem), b = Number(s.hmShip);
  if (hmFits_(a, b)) return '';
  return '「設定」分頁的好賣+金額不對（商品 ' + a + '＋運費 ' + b + '）：商品要 10～20000、運費 0～200，加起來要 60～20000';
}

// ---------- 取貨付款：取貨時收的錢每筆不同（匯款的團固定 21×筆數）。規則和 docs/assets/common.js 的 GB.pile.due、codBox、codBad 一樣（tests/cod.test.js 會比對） ----------
function isCod_(r) { return String(r[F.payWay]) === PAY_COD; }
/** 這筆取貨時要收多少（應收金額，不含運費）；看不懂、0 或負的都回傳 0＝還不知道 */
function codMoney_(r) {
  var v = r[F.expected];
  var n = v === '' || v === null || v === undefined ? 0 : Number(v);
  return n > 0 && Math.floor(n) === n ? n : 0;
}
/** 這筆的應收金額裡有多少包材費（應收－訂購金額）。0＝沒有，或看不出來（例：團主自己改過金額，差太多就不是包材） */
var COD_BOX_MAX = 50;
function codBox_(r) {
  var n = codMoney_(r), a = Number(r[F.amount]), box = n - a;
  return n && a > 0 && Math.floor(a) === a && box > 0 && box <= COD_BOX_MAX ? box : 0;
}
/** 幾筆裝同一包，只用一份包材：每多一筆就少收一份（用最少的那份算，不會少收到商品的錢）。例：195＋5 兩筆 → 少收 5 */
function codBoxCut_(rows) {
  var b = rows.map(codBox_).filter(function (x) { return x > 0; });
  return b.length > 1 ? (b.length - 1) * Math.min.apply(null, b) : 0;
}
/** 這一包（同一包的每一筆 rows）取貨時的商品金額，含一份包材、不含運費。取貨付款有一筆看不懂就回傳 0 */
function itemDue_(rows) {
  if (!isCod_(rows[0])) return Number(publicSettings_().hmItem) * payUnits_(rows);
  if (rows.some(function (r) { return !codMoney_(r); })) return 0;
  return rows.reduce(function (n, r) { return n + codMoney_(r); }, 0) - codBoxCut_(rows);
}
/** 取貨付款的這一包，金額為什麼不能寄（空字串＝可以，匯款的團一律可以）。面交不經過好賣+，只要看得懂 */
function codBad_(rows) {
  if (!isCod_(rows[0])) return '';
  var a = itemDue_(rows), b = Number(publicSettings_().hmShip);
  if (!a) return '取貨金額看不懂';
  if (isMeet_(rows[0]) || hmFits_(a, b)) return '';
  if (!(b >= 0 && b <= HM_RULE.shipMax)) return '好賣+運費的設定不對';
  return a + b > HM_RULE.sumMax ? '取貨金額超過 ' + HM_RULE.sumMax : '取貨金額太少，好賣+不收';
}
/** 金額已經交給好賣+（或已經交貨），不能只改系統這邊 */
function codLocked_(r) {
  var s = r[F.shipStatus];
  return isCod_(r) && (s === '已匯入好賣+' || s === '已出貨' || (s === '缺貨' && !!String(r[F.batch]) && !!(String(r[F.exportedAt]) || String(r[F.haomaiNo]))));
}

/** 好賣+退過的：自己的備註裡有「【好賣+退件：原因】」。改好、按「改好了」拿掉這段，才能再排進批次 */
var HM_BACK_RE = /【好賣\+退件[^】]*】\s*/g;

/**
 * 好賣+說匯單檔第幾行有錯（整個檔案都不收）：把那一筆拿出批次，改回未匯入，備註寫上原因，放到「要處理」。
 * 其他筆維持已匯出、序號不變；網頁會重新產生不含這筆的檔案。
 */
function apiRejectHaomai_(user, req) {
  var id = String(req.orderId || '');
  var why = String(req.reason || '').replace(/[\u0000-\u001F\u007F【】]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || '沒寫原因';
  return withLock_(function () {
    var t = readOrdersFor_([id], true);
    var i = t.byId[id];
    if (i === undefined) throw userErr_('NOT_FOUND', '找不到這筆訂單，請重新整理');
    var r = t.rows[i];
    var group = parcelOf_(t, r); // 合成一包的一起拿掉
    if (!String(r[F.batch]) || String(r[F.batch]) !== String(req.batch || '')) throw userErr_('STATE', '這筆已經不在這一批裡了，請重新整理');
    if (r[F.shipStatus] !== '已匯入好賣+') throw userErr_('STATE', '這筆的出貨狀態是「' + r[F.shipStatus] + '」，不用拿掉');
    if (String(r[F.haomaiNo]) || String(r[F.shipNo])) throw userErr_('STATE', '好賣+已經收了這筆（有好賣+訂單編號），要取消請到好賣+');
    var now = nowStr_();
    var was = r[F.batch] + '-' + pad2_(r[F.seq]);
    var packed = !!String(r[F.packedAt]);
    var note = '【好賣+退件：' + why + '】' + String(r[F.noteInternal] || '').replace(HM_BACK_RE, ''); // 不截短：原本的備註一個字都不能少
    var logs = [];
    var touched = {};
    r[F.noteInternal] = note;
    group.forEach(function (j) {
      var x = t.rows[j];
      logs.push([now, user, '好賣+退件', x[F.orderId], FIELD_LABEL.batch, was, '', why], [now, user, '好賣+退件', x[F.orderId], FIELD_LABEL.shipStatus, '已匯入好賣+', '未匯入', why]);
      x[F.shipStatus] = '未匯入';
      ['exportedAt', 'batch', 'seq', 'packedAt', 'labeledAt'].forEach(function (k) { x[F[k]] = ''; });
      bumpRow_(x, now, user);
      touched[j] = 1;
    });
    writeLogged_(t, touched, logs);
    bumpDataVersion_();
    return { ok: true, row: r, rows: group.map(function (j) { return t.rows[j]; }), was: was, packed: packed };
  });
}

/**
 * 資料有沒有問題（空字串＝可以交給好賣+）。分批和匯出都用這個檢查。
 * 好賣+匯單檔只要有一筆不對，整個檔案都會被退回，所以寧可先擋下來。
 */
function dataProblem_(r) {
  if (String(r[F.noteInternal] || '').search(HM_BACK_RE) >= 0) return '好賣+退過這筆，改好後要先按「改好了」';
  if (!/^\d{6}$/.test(String(r[F.storeCode]))) return NO_STORE_TEXT;
  var state = storeCheckOf_(r).state;
  if (state === 'bad') return '店號和店名對不起來，要先改好門市';
  if (!state) return '門市還沒檢查完';
  var bad = phoneBadText_(r[F.phone]);
  if (bad) return '電話' + bad + '，好賣+只收 09 開頭的 10 碼手機';
  if (!phoneOk_(r)) return PHONE_WAIT_TEXT; // 交給好賣+後就不能改收件手機，所以一定要先核對
  if (!String(r[F.name]).trim()) return '沒有姓名';
  return '';
}

/**
 * 團主把好賣+匯出的訂單檔丟進後台：網頁讀檔後，用「商品名稱」開頭的系統訂單編號（例：A-0012）對回來。
 * items：[{ orderId, haomaiNo 好賣+訂單編號, storeCode, storeName 好賣+的取件門市, shipNo 寄件編號, shipped 已寄出, cancelled 好賣+已取消 }]
 * - 填上好賣+訂單編號、取件門市、寄件編號
 * - 還是「未匯入」的改成「已匯入好賣+」；好賣+已寄出的改成「已出貨」
 * - 好賣+的門市和消費者填的不一樣、或好賣+已取消的，回傳給團主處理（不自動改）
 */
function apiImportHaomai_(user, items) {
  if (!Array.isArray(items) || !items.length) throw userErr_('BAD_REQUEST', '檔案裡沒有訂單');
  if (items.length > 5000) throw userErr_('BAD_REQUEST', '一次最多 5000 筆');
  var clean = items.map(function (x) {
    x = x || {};
    var no = toHalf_(String(x.haomaiNo || '')).replace(/\s+/g, '');
    var ship = toHalf_(String(x.shipNo || '')).replace(/\s+/g, '');
    var code = toHalf_(String(x.storeCode || '')).replace(/\s+/g, '');
    return {
      orderId: String(x.orderId || '').trim().toUpperCase(),
      haomaiNo: /^[A-Za-z0-9_-]{4,40}$/.test(no) ? no : '',
      shipNo: /^[A-Za-z0-9_-]{4,40}$/.test(ship) ? ship : '',
      storeCode: /^\d{6}$/.test(code) ? code : '',
      storeName: String(x.storeName || '').replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, 30),
      shipped: x.shipped === true,
      cancelled: x.cancelled === true,
    };
  });
  return withLock_(function () {
    var t = readOrders_();
    var now = nowStr_();
    var touched = {};
    var logs = [];
    var out = { updated: 0, same: 0, shipped: 0, unknown: [], mismatch: [], cancelled: [], extra: [], meet: [] };
    // 合成一包的：好賣+只有一張單（用第一筆的編號），資料要填到每一筆
    var each = [];
    clean.forEach(function (x) {
      var r = t.byId[x.orderId] === undefined ? null : t.rows[t.byId[x.orderId]];
      if (!r || !r[F.join]) { each.push(x); return; }
      if (joinIds_(r)[0] !== x.orderId) { if (x.cancelled) out.same++; else out.extra.push(x.orderId); return; } // 合包前自己寄的那張舊單
      parcelOf_(t, r).forEach(function (j) {
        each.push({ orderId: String(t.rows[j][F.orderId]), haomaiNo: x.haomaiNo, shipNo: x.shipNo, storeCode: x.storeCode, storeName: x.storeName, shipped: x.shipped, cancelled: x.cancelled, mate: t.rows[j] !== r });
      });
    });
    var got = {}; // 這次拿到寄件編號的批次：從今天算 14 天內要寄
    BATCHES_ = null;
    var alive = {}; // 同一筆在好賣+取消後重匯，檔案裡會同時有舊的（已取消）和新的
    each.forEach(function (x) { if (!x.cancelled && x.haomaiNo) alive[x.orderId] = 1; });
    each.forEach(function (x) {
      var i = /^[A-Z]-\d{1,6}$/.test(x.orderId) ? t.byId[x.orderId] : undefined;
      if (x.mate && (!x.haomaiNo || x.cancelled)) return; // 第一筆說過了
      if (i === undefined || !x.haomaiNo) { out.unknown.push(x.orderId || '（沒有編號）'); return; }
      if (x.cancelled) { // 已取消的編號不能用，只提醒、不寫進訂單
        // 解散後等重新匯出的（未匯入），本來就要在好賣+取消，不用提醒
        if (alive[x.orderId] || (t.rows[i][F.shipStatus] === '未匯入')) out.same++; else out.cancelled.push(x.orderId);
        return;
      }
      var r = t.rows[i];
      if (isMeet_(r)) { if (!x.mate) out.meet.push(x.orderId); return; } // 改成面交了，好賣+卻還有單：只提醒，不改訂單
      var hm = [x.storeCode, x.storeName].filter(String).join(' ');
      var next = {};
      if (String(r[F.haomaiNo]) !== x.haomaiNo) next.haomaiNo = x.haomaiNo;
      if (hm && String(r[F.hmStore]) !== hm) next.hmStore = hm;
      if (x.shipNo && String(r[F.shipNo]) !== x.shipNo) next.shipNo = x.shipNo;
      var s0 = String(r[F.shipStatus]);
      if (x.shipped && (s0 === '未匯入' || s0 === '已匯入好賣+')) next.shipStatus = '已出貨';
      else if (s0 === '未匯入' && r[F.payStatus] === '下單成功') next.shipStatus = '已匯入好賣+';
      if (x.storeCode && (x.storeCode !== String(r[F.storeCode]) ||
          (x.storeName && r[F.storeName] && !/^(ok|manual)$/.test(storeCheckOf_(r).state) && storeKey_(x.storeName) !== storeKey_(r[F.storeName])))) {
        if (!x.mate) out.mismatch.push(x.orderId);
      }
      var keys = Object.keys(next);
      if (!keys.length) { if (!x.mate) out.same++; return; }
      keys.forEach(function (k) {
        logs.push([now, user, '匯入好賣+訂單檔', x.orderId, FIELD_LABEL[k], String(r[F[k]]), next[k]]);
        r[F[k]] = next[k];
      });
      if (next.shipStatus === '已出貨' && !x.mate) out.shipped++;
      if (next.shipNo && String(r[F.batch])) got[r[F.batch]] = 1;
      bumpRow_(r, now, user);
      touched[i] = 1;
      if (!x.mate) out.updated++;
    });
    writeOrders_(t, touched);
    appendLog_(logs);
    if (logs.length) bumpDataVersion_();
    Object.keys(got).forEach(function (b) { if (!(batchInfo_()[b] || {}).noAt) setBatchInfo_(t, b, { noAt: now }); });
    out.ok = true;
    out.batchInfo = batchInfo_();
    out.rows = Object.keys(touched).map(function (i) { return t.rows[Number(i)]; });
    return out;
  });
}

// ============================================================
// 出貨批次：一批最多 50 筆，給序號（A1-07），出貨幫手照序號包貨、貼單
// ============================================================

// ---------- 合成一包：同一團下兩筆的人，裝同一包寄 ----------
// 合了之後是同一個包裹：同一個序號、一張匯單、一個寄件編號；包貨、貼單、交寄、移出都整包一起
var JOIN_MAX = 5;
function joinIds_(r) { return r[F.join] ? String(r[F.join]).split('+') : [String(r[F.orderId])]; }
/** 同一包的每一筆在 t.rows 的位置（沒有合的＝只有自己） */
function parcelOf_(t, r) {
  if (!r[F.join]) return [t.byId[r[F.orderId]]];
  return joinIds_(r).map(function (id) { return t.byId[id]; }).filter(function (i) {
    return i !== undefined && String(t.rows[i][F.join]) === String(r[F.join]) && String(t.rows[i][F.batch]) === String(r[F.batch]);
  });
}
/** 這幾列是幾包（合成一包的序號一樣） */
function parcels_(rows) {
  var n = {};
  rows.forEach(function (r) { n[r[F.batch] + '-' + r[F.seq]] = 1; });
  return Object.keys(n).length;
}
/** 為什麼不能裝同一包（空字串＝可以）。early＝分批前先說好要合，門市還沒填也可以（分批時會再檢查一次） */
function samePack_(rows, early) {
  var a = rows[0];
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    var id = String(r[F.orderId]);
    if (r[F.product] !== a[F.product]) return '不是同一團的訂單';
    if (isCod_(r) !== isCod_(a)) return id + ' 的收款方式不一樣（一筆匯款、一筆取貨付款）';
    if (r[F.payStatus] !== '下單成功') return id + ' 還沒對帳成功，或取消了';
    if (isMeet_(r)) return id + ' 是面交';
    if (r[F.shipStatus] === '缺貨') return id + ' 缺貨';
    if (r[F.shipStatus] !== a[F.shipStatus]) return id + ' 的出貨狀態不一樣';
    if (!normPhone_(r[F.phone]) || normPhone_(r[F.phone]) !== normPhone_(a[F.phone])) return id + ' 的手機不一樣';
    if (!early && !String(r[F.storeCode])) return id + ' 還沒填門市';
    if (rows.some(function (x) { return String(x[F.storeCode]) && String(r[F.storeCode]) && String(x[F.storeCode]) !== String(r[F.storeCode]); })) return id + ' 的門市不一樣';
  }
  return isCod_(a) && rows.length > 1 && itemDue_(rows) + Number(publicSettings_().hmShip) > HM_RULE.sumMax ? '加起來' + codBad_(rows) : '';
}
/** 整包檢查：合包的資料要一樣，每一筆都要過 fn，要輸入通關碼的都輸入了（空字串＝可以） */
function parcelProblem_(t, r, fn) {
  var rows = parcelOf_(t, r).map(function (i) { return t.rows[i]; });
  if (r[F.join]) {
    var bad = rows.length !== joinIds_(r).length ? '另一筆不在一起了' : samePack_(rows);
    if (bad) return '合成一包，但 ' + bad + '，改好或先拆開';
  }
  for (var i = 0; i < rows.length; i++) {
    var why = fn(rows[i]);
    if ((!why || why === NO_STORE_TEXT) && codeNeed_(t, rows[i])) why = CODE_WAIT_TEXT;
    if (why) return rows[i] === r ? why : '合成一包的 ' + rows[i][F.orderId] + ' ' + why;
  }
  return codBad_(rows);
}
/**
 * 團主勾選「合成一包」（on），或拆開（on=false，給其中一筆就好）。groups：[[A-0005, A-0012], …]，有一組不行就全部不改。
 * 只能在分批前做；已經分批的包裹寫了序號，要先移出這一批。
 * opt.noCut＝[匯款時沒先扣 21 的訂單編號]；opt.seen＝{ 訂單編號: 畫面上看到的 { note 備註, msgs 相關留言幾則 } }，有給才算看過備註了。
 */
function apiJoinOrders_(user, groups, on, opt) {
  var noCut = opt && Array.isArray(opt.noCut) ? opt.noCut.map(String) : null;
  var seen = cleanSeen_(opt && opt.seen);
  groups = (Array.isArray(groups) ? groups : []).map(function (g) {
    return (Array.isArray(g) ? g : []).map(String).filter(function (x, i, a) { return a.indexOf(x) === i; });
  });
  if (!groups.length || groups.length > 500 || groups.some(function (g) { return g.length < (on ? 2 : 1); })) throw userErr_('BAD_REQUEST', '請選要合成一包的訂單');
  if (groups.some(function (g) { return g.length > JOIN_MAX; })) throw userErr_('BAD_REQUEST', '一包最多合 ' + JOIN_MAX + ' 筆');
  return withLock_(function () {
    var t = readOrders_();
    var now = nowStr_();
    var logs = [];
    var touched = {};
    groups.forEach(function (ids) { joinOne_(t, ids, on, now, user, logs, touched, noCut, seen); });
    if (logs.length) { writeLogged_(t, touched, logs); bumpDataVersion_(); }
    return { ok: true, rows: Object.keys(touched).map(function (i) { return t.rows[Number(i)]; }) };
  });
}
function joinOne_(t, ids, on, now, user, logs, touched, noCut, seen) {
  ids.forEach(function (id) { if (t.byId[id] === undefined) throw userErr_('NOT_FOUND', '找不到訂單 ' + id + '，請重新整理'); });
  var rows = ids.map(function (id) { return t.rows[t.byId[id]]; });
  var keys = {};
  rows.forEach(function (r) { if (r[F.join]) keys[r[F.join]] = 1; });
  // 原本就合在一起的，每一筆都要動到。拆開時不管已經在批次裡的（例：另一筆早就寄了），不然會永遠拆不開
  var old = t.rows.filter(function (r) { return r[F.join] && keys[r[F.join]] && (on || !String(r[F.batch])); });
  var all = on ? rows : old;
  rows.concat(old).forEach(function (r) {
    if (String(r[F.batch])) throw userErr_('STATE', r[F.orderId] + ' 已經在第 ' + r[F.batch] + ' 批，要先移出這一批');
    if (r[F.shipStatus] !== '未匯入' && (on || r[F.shipStatus] !== '缺貨')) throw userErr_('STATE', r[F.orderId] + ' 的出貨狀態是「' + r[F.shipStatus] + '」');
  });
  var value = '';
  if (on) {
    if (old.some(function (r) { return ids.indexOf(String(r[F.orderId])) < 0; })) throw userErr_('STATE', '其中一筆已經和別筆合成一包，要先拆開');
    var bad = samePack_(rows, true);
    if (bad) throw userErr_('STATE', bad + '，不能合成一包');
    value = ids.slice().sort().join('+');
  }
  var what = on ? '合成一包' : '拆開，分開寄';
  var nexts = all.map(function (r) { // 先算好每一筆，備註剛被改過的話一筆都不寫
    var id = String(r[F.orderId]);
    var meet = isMeet_(r);
    return {
      join: value,
      noCut: isCod_(r) ? '' : on ? (noCut ? (noCut.indexOf(id) >= 0 ? '是' : '') : String(r[F.noCut])) : meet ? String(r[F.noCut]) : '',
      wishSeen: wishMark_(r, on ? '同一包' : meet ? '面交' : '照常寄', now, seen),
    };
  });
  putWish_(t, all, nexts, what, now, user, logs, touched);
}

// ---------- 特別要求：併單、面交、沒先扣 21。分批前一定要團主看過、選好怎麼寄 ----------
// 判斷規則和 docs/assets/common.js 的 GB.wish 一樣（tests/wish.test.js 會比對）
var MEET_TEXT = '這筆是面交，不用寄';
var WISH_TEXT = '還沒選怎麼寄，請先到「📌 要先看的」選';
var WISH_RE = /面交|自取|自領|當面|見面|親自|親取|親領|不用寄|不寄|[併并]|[並拼湊]單|合[並單寄包]|一起|一同|同一?[包箱]|同一?[個次]?(包裹|寄|出)|追加|加[購買訂點]|多[買訂]|再[買訂加]|另[外]?一?[筆單張]|[兩二2]\s*[筆單張]|[前上]一?[筆單張]/;
function wishWord_(v) { return WISH_RE.test(toHalf_(v).replace(/\s+/g, '')); }
/** 團主自己的備註有提到併單、面交的話，回傳備註（好賣+退件那段是系統寫的，不算）；沒提到＝空字串 */
function wishOwn_(r) {
  var v = String(r[F.noteInternal] || '').replace(HM_BACK_RE, '').trim();
  return wishWord_(v) ? v : '';
}
var WISH_OWN = '｜🔒'; // 「特別要求已看」裡，客人備註和團主自己備註的分隔
function isMeet_(r) { return String(r[F.deliver]) === '面交'; }
function wishGone_(r) { return r[F.payStatus] === '已取消' || r[F.payStatus] === '已退款'; }

/** 他多匯多少（後台「金額比對」欄；負的、相符都算 0） */
function overOf_(r) {
  var m = String(r[F.amountCheck] || '').match(/不符（多\s*(\d+)）/);
  return m ? Number(m[1]) : 0;
}
/** 剛好多匯 21（沒先扣）或 16（連 5 元包材也沒加）：可能沒先扣 21 */
function overCut_(r, item) { var n = overOf_(r); return n > 0 && (n === item || n === item - 5); }

/** 整張表先看一遍：每一團的同一個人（Email、手機、姓名、社群帳號）有哪些訂單，每一筆有幾則提到併單、面交的留言 */
function wishIndex_(rows, messages) {
  var ix = { by: {}, msgs: {}, item: Number(publicSettings_().hmItem) };
  rows.forEach(function (r) {
    if (!r[F.orderId] || wishGone_(r) || r[F.shipStatus] === '已出貨') return;
    wishKeys_(r).forEach(function (k) { (ix.by[k] = ix.by[k] || []).push(String(r[F.orderId])); });
  });
  messages.forEach(function (m) { if (m.r === '消費者' && wishWord_(m.x)) ix.msgs[m.id] = (ix.msgs[m.id] || 0) + 1; });
  return ix;
}
function wishKeys_(r) {
  var p = r[F.product] + '|';
  var tel = normPhone_(r[F.phone]);
  var name = toHalf_(r[F.name]).replace(/\s+/g, '');
  var social = toHalf_(r[F.social]).replace(/[\s@]+/g, '').toLowerCase();
  return [normEmail_(r[F.email]) ? p + 'em:' + normEmail_(r[F.email]) : '', tel.length >= 8 ? p + 'tel:' + tel : '',
    name.length >= 2 ? p + 'nm:' + name : '', social.length >= 3 ? p + 'so:' + social : ''].filter(String);
}
/** 為什麼要先看：note 客人備註、own 團主自己的備註、msg 留言、over 剛好多匯 21 或 16、same 同一個人下兩筆、maybe 可能是同一人 */
function wishOf_(r, ix) {
  if (wishGone_(r) || r[F.shipStatus] === '已出貨') return [];
  var me = String(r[F.orderId]);
  var twin = function (re) { return wishKeys_(r).some(function (k) { return re.test(k) && (ix.by[k] || []).some(function (id) { return id !== me; }); }); };
  var same = twin(/^[^|]*\|(em|tel):/);
  return [wishWord_(r[F.buyerNote]) ? 'note' : '', wishOwn_(r) ? 'own' : '', ix.msgs[me] ? 'msg' : '', overCut_(r, ix.item) ? 'over' : '',
    same ? 'same' : '', !same && twin(/^[^|]*\|(nm|so):/) ? 'maybe' : ''].filter(String);
}
/**
 * 團主選過的（空字串＝還沒選，或選了之後他又改備註、又留言提到，要重看一次）。
 * 選了照常寄，團主後來自己備註寫到併單、面交，也要重選；選了面交、同一包的，自己補寫「約週六面交」不用再選一次
 */
function wishSeen_(r, ix) {
  var p = String(r[F.wishSeen] || '').split('｜');
  var was = p.slice(3).join('｜'), note = String(r[F.buyerNote]).trim(), own = wishOwn_(r);
  if (!p[0] || (was !== note && was.indexOf(note + WISH_OWN) !== 0) || Number(p[2]) < (ix.msgs[r[F.orderId]] || 0)) return '';
  return p[0] !== '照常寄' || !own || was === note + WISH_OWN + own ? p[0] : '';
}
/** 這筆還沒看過、不能分批 */
function wishOpen_(r, ix) { return !wishSeen_(r, ix) && wishOf_(r, ix).length > 0; }

/** 網頁送來「看到的備註和留言」：{ 訂單編號: { note 客人備註, own 自己的備註, msgs } } */
function cleanSeen_(v) {
  if (!v || typeof v !== 'object') return null;
  var out = {};
  Object.keys(v).slice(0, 5000).forEach(function (id) { var x = v[id] || {}; out[id] = { note: String(x.note === undefined || x.note === null ? '' : x.note).trim(), own: String(x.own || '').trim(), msgs: Math.max(0, Math.floor(Number(x.msgs)) || 0) }; });
  return out;
}
/** 記下「看過了」。用畫面上看到的留言則數：按下去之前他剛好又留言，才不會被當成看過 */
function wishMark_(r, what, now, seen) {
  var x = seen && has_(seen, String(r[F.orderId])) ? seen[String(r[F.orderId])] : null;
  if (!x) return ''; // 沒有說看過（舊版網頁、按復原）：留在「要先看的」
  if (x.note !== String(r[F.buyerNote]).trim()) throw userErr_('CONFLICT', r[F.orderId] + ' 的備註剛剛改過，請重新整理再看一次');
  var own = wishOwn_(r);
  return [what, now, x.msgs, x.note + (own && own === x.own ? WISH_OWN + own : '')].join('｜');
}
/** 把算好的欄位寫進每一筆（沒變的不動、不加版本），並記更動紀錄 */
function putWish_(t, rows, nexts, what, now, user, logs, touched) {
  var before = refundPacks_(t, rows);
  var bumped = {};
  rows.forEach(function (r, i) {
    var next = nexts[i];
    var show = Object.keys(next).filter(function (k) {
      if (k !== 'wishSeen') return String(r[F[k]]) !== next[k];
      var cut = function (v) { var p = String(v).split('｜'); return [p[0]].concat(p.slice(2)).join('｜'); }; // 只差時間＝同一個決定按兩次
      return cut(r[F[k]]) !== cut(next[k]);
    });
    if (!show.length) return;
    show.forEach(function (k) {
      var text = function (v) { return k === 'wishSeen' ? String(v).split('｜')[0] : String(v); };
      logs.push([now, user, what, r[F.orderId], FIELD_LABEL[k], text(r[F[k]]), text(next[k])]);
      r[F[k]] = next[k];
    });
    bumpRow_(r, now, user);
    bumped[r[F.orderId]] = 1;
    touched[t.byId[r[F.orderId]]] = 1;
  });
  // 本來要把多匯的 21 放進包裹退他，現在直接抵掉了：不能又抵又退。只有「要退的變少了」才改；團主自己填的金額不動
  before.forEach(function (p) {
    var left = p.rows.map(function (r) { return overLeft_(packRows_(t, r), r); });
    if (left.reduce(function (a, b) { return a + b; }, 0) >= p.refund) return;
    if (p.rows.some(function (r) { return String(r[F.labeledAt]) || r[F.shipStatus] === '已出貨'; })) return; // 包裹封起來了，錢已經在裡面
    p.rows.forEach(function (r, i) {
      var nv = left[i] ? String(left[i]) : '';
      if (String(r[F.refund]) !== nv) {
        logs.push([now, user, what, r[F.orderId], FIELD_LABEL.refund, String(r[F.refund]), nv, '多匯的已經抵掉，不用再退']);
        r[F.refund] = nv;
      }
      if (String(r[F.packedAt])) { // 已經包好：錢變了要打開重包
        logs.push([now, user, '退款改了，要重包', r[F.orderId], FIELD_LABEL.packedAt, String(r[F.packedAt]), '']);
        r[F.packedAt] = '';
      }
      if (!bumped[r[F.orderId]]) bumpRow_(r, now, user);
      touched[t.byId[r[F.orderId]]] = 1;
    });
  });
}
/** 改之前先記下：退款剛好等於「多匯還要退的」的那幾包（整包的錢可能都記在第一筆，所以整包一起看） */
function refundPacks_(t, rows) {
  var seen = {};
  return rows.map(function (r) {
    if (seen[r[F.orderId]]) return null;
    var pack = packRows_(t, r);
    var p = { rows: pack, refund: 0 };
    var left = 0;
    pack.forEach(function (x) { seen[x[F.orderId]] = 1; p.refund += Number(x[F.refund]) || 0; left += overLeft_(pack, x); });
    return p.refund && p.refund === left ? p : null;
  }).filter(Boolean);
}

/** 和它同一包的每一筆（取消的不算） */
function packRows_(t, r) {
  if (!r[F.join] || !t || !t.byId) return [r];
  var rows = parcelOf_(t, r).map(function (i) { return t.rows[i]; }).filter(function (x) { return x === r || !wishGone_(x); });
  return rows.length ? rows : [r];
}
/**
 * 和它一起付錢的每一筆。寄的＝同一包；取貨付款的面交＝同一團、同一個人（Email 或手機一樣）、都還沒交（或都交了）的，
 * 沒有先按「裝同一包」也是見面一次付，包材只收一份。和 common.js 的 GB.pile.meetWith 一樣
 */
function payRows_(t, r) {
  if (!isCod_(r) || !isMeet_(r) || wishGone_(r) || !t || !Array.isArray(t.rows)) return packRows_(t, r);
  var who = function (x) { return wishKeys_(x).filter(function (k) { return /^[^|]*\|(em|tel):/.test(k); }); };
  var rest = t.rows.filter(function (x) { return x !== r && x[F.orderId] && x[F.product] === r[F.product] && isCod_(x) && isMeet_(x) && !wishGone_(x) && x[F.shipStatus] === r[F.shipStatus]; });
  var out = [r], keys = who(r);
  for (var i = 0; i < rest.length; i++) {
    var mine = who(rest[i]);
    if (!mine.some(function (k) { return keys.indexOf(k) >= 0; })) continue;
    out.push(rest[i]);
    keys = keys.concat(mine);
    rest.splice(i, 1);
    i = -1; // 他的另一個 Email、手機可能又連到前面看過的，從頭再找
  }
  return out;
}
/**
 * 取貨時商品金額（21）要收幾份：匯款時先扣了的，每筆收一份；沒先扣的不用再收。
 * 寄好賣+最少要收一份（好賣+一張單最低 60），多的才退；面交沒有最低。和 common.js 的 GB.pile.units 一樣。
 */
function payUnits_(rows) {
  var n = rows.filter(function (r) { return String(r[F.noCut]) !== '是'; }).length;
  return isMeet_(rows[0]) ? n : Math.max(1, n);
}
/** 這筆沒先扣的 21，有沒有真的抵掉一份（最少要收一份，所以不一定每筆都抵得掉）。取貨付款的沒有這回事。和 common.js 的 GB.pile.cutUsed 一樣 */
function cutUsed_(rows, r) {
  if (isCod_(r)) return false;
  var mine = rows.filter(function (x) { return String(x[F.noCut]) === '是'; }).map(function (x) { return String(x[F.orderId]); }).sort().indexOf(String(r[F.orderId]));
  return mine >= 0 && mine < rows.length - payUnits_(rows);
}
/** 這筆多匯的錢，抵掉不用再收的 21 之後，還要退多少。和 common.js 的 GB.pile.extra 一樣 */
function overLeft_(rows, r) {
  return Math.max(0, overOf_(r) - (cutUsed_(rows, r) ? Number(publicSettings_().hmItem) : 0));
}

/**
 * 團主看過備註後選怎麼寄。req = { act, orderIds, noCut, seen }，合成一包的整包一起。
 * act：meet 面交、send 照常寄（面交的改回寄送也是這個）、done 面交交貨了、undone 還沒交（按錯）、clear 重選。
 * 有一筆不行就全部不改。裝同一包走 apiJoinOrders_。
 */
var WISH_ACTS = { meet: '標成面交', send: '照常寄', done: '面交交貨了', undone: '改回還沒面交', clear: '重選怎麼寄' };
function apiSetWish_(user, req) {
  var act = String(req.act || '');
  if (!has_(WISH_ACTS, act)) throw userErr_('BAD_REQUEST', '未知的操作');
  var ids = (Array.isArray(req.orderIds) ? req.orderIds : []).map(String);
  if (!ids.length || ids.length > 500) throw userErr_('BAD_REQUEST', '請選訂單');
  var noCut = Array.isArray(req.noCut) ? req.noCut.map(String) : null;
  var seen = cleanSeen_(req.seen);
  if ((act === 'meet' || act === 'send') && !seen) throw userErr_('BAD_REQUEST', '請重新整理後再選一次');
  return withLock_(function () {
    var t = ids.length <= 20 ? readOrdersFor_(ids, true) : readOrders_();
    var now = nowStr_();
    var at = {};
    ids.forEach(function (id) {
      if (t.byId[id] === undefined) throw userErr_('NOT_FOUND', '找不到訂單 ' + id + '，請重新整理');
      packRows_(t, t.rows[t.byId[id]]).forEach(function (r) { at[r[F.orderId]] = r; });
    });
    var rows = Object.keys(at).map(function (id) { return at[id]; });
    var nexts = rows.map(function (r) {
      var why = wishStop_(r, act);
      if (why) throw userErr_('STATE', r[F.orderId] + ' ' + why);
      var id = String(r[F.orderId]);
      if (act === 'meet') return { deliver: '面交', noCut: isCod_(r) ? '' : noCut ? (noCut.indexOf(id) >= 0 ? '是' : '') : String(r[F.noCut]), wishSeen: wishMark_(r, '面交', now, seen) };
      if (act === 'send') return { deliver: '', noCut: r[F.join] ? String(r[F.noCut]) : '', wishSeen: wishMark_(r, r[F.join] ? '同一包' : '照常寄', now, seen) };
      if (act === 'done') return { shipStatus: '已出貨' };
      if (act === 'undone') return { shipStatus: '未匯入' };
      return String(r[F.batch]) ? { wishSeen: '' } : { deliver: '', noCut: r[F.join] ? String(r[F.noCut]) : '', wishSeen: '' };
    });
    var logs = [];
    var touched = {};
    putWish_(t, rows, nexts, WISH_ACTS[act], now, user, logs, touched);
    if (logs.length) { writeLogged_(t, touched, logs); bumpDataVersion_(); }
    return { ok: true, rows: rows };
  });
}
/** 為什麼不能這樣選（空字串＝可以） */
function wishStop_(r, act) {
  var s = r[F.shipStatus];
  var meet = isMeet_(r);
  if (wishGone_(r)) return '已經取消了';
  if (act === 'done' || act === 'undone') {
    if (!meet) return '不是面交';
    if (r[F.payStatus] !== '下單成功') return '還沒對帳成功';
    if (act === 'done' && s !== '已出貨' && codBad_([r])) return codBad_([r]) + '，要先改單填「應收金額」';
    return s === '未匯入' || s === '已出貨' ? '' : '的出貨狀態是「' + s + '」';
  }
  if (s === '已出貨') return meet ? '已經面交了，要先改回還沒交' : '已經寄出了';
  if (act === 'meet' && String(r[F.batch])) return '已經在第 ' + r[F.batch] + ' 批，要先移出這一批';
  return act === 'meet' && s !== '未匯入' && s !== '缺貨' ? '的出貨狀態是「' + s + '」' : '';
}

/** 這筆為什麼不能排進出貨批次（空字串＝可以）。wish＝wishIndex_() 的結果；加回原本那一批（into）時不看，之前已經排過了 */
function batchProblem_(r, into, wish) {
  if (r[F.payStatus] !== '下單成功') return '還沒對帳成功';
  if (isMeet_(r)) return MEET_TEXT;
  if (String(r[F.batch])) return '已經在第 ' + r[F.batch] + ' 批';
  if (r[F.shipStatus] !== '未匯入') return '出貨狀態是「' + r[F.shipStatus] + '」';
  var why = dataProblem_(r) || (wish && !into && wishOpen_(r, wish) ? WISH_TEXT : '');
  if (why || !into) return why || timeProblem_(r);
  // 加回原本那一批：要確認過那一批的時間（這個功能上線前排的批次沒有日期，不用比）
  var b = into.map(readMark_).filter(function (m) { return m.ship; }).map(wasMark_)[0]; // 太晚交寄順延過的，看原本說的那天
  var mine = readMark_(r);
  return !b || (mine.ship === b.ship && mine.arrive === b.arrive && mine.ans === '可以') ? '' : '還沒確認這一批的取貨時間（' + dayText_(b.ship) + ' 寄）';
}

/**
 * 團主建立出貨批次（batch 有填＝加回原本那一批）。
 * 依 orderIds 的順序給序號；同一批只能是同一團。
 * seqs：{ 訂單編號: 原本的序號 }，「移出批次」按復原時用，包裹上已經寫了原本的序號（那個序號沒人用才給回去）
 */
function apiMakeBatch_(user, product, orderIds, batch, seqs) {
  product = String(product || '').trim().toUpperCase();
  if (codeBad_(product)) throw userErr_('BAD_REQUEST', product ? codeBad_(product) : '請先選一團');
  if (!Array.isArray(orderIds) || !orderIds.length) throw userErr_('BAD_REQUEST', '請選要排進這一批的訂單');
  if (orderIds.length > BATCH_MAX) throw userErr_('BAD_REQUEST', '一批最多 ' + BATCH_MAX + ' 包');
  batch = String(batch || '').trim().toUpperCase();
  if (batch && !new RegExp('^' + product + '\\d{1,3}$').test(batch)) throw userErr_('BAD_REQUEST', '批次編號不正確');
  return withLock_(function () {
    var t = readOrders_();
    var now = nowStr_();
    var maxN = 0;
    var inBatch = [];
    t.rows.forEach(function (r) {
      var b = String(r[F.batch] || '');
      var m = b.match(/^([A-Z])(\d{1,3})$/);
      if (m && m[1] === product) maxN = Math.max(maxN, Number(m[2]));
      if (batch && b === batch) inBatch.push(r);
    });
    BATCHES_ = null;
    Object.keys(batchInfo_()).forEach(function (b) { // 解散過的編號不再用，出貨幫手才不會搞混
      if (b.charAt(0) === product && batchInfo_()[b].gone) maxN = Math.max(maxN, Number(b.slice(1)));
    });
    if (batch && inBatch.some(function (r) { return r[F.shipStatus] === '已出貨'; })) throw userErr_('STATE', '第 ' + batch + ' 批已經寄出，不能再加');
    var id = batch || (product + (maxN + 1));
    var seq = inBatch.reduce(function (m, r) { return Math.max(m, Number(r[F.seq]) || 0); }, 0);
    var used = {};
    inBatch.forEach(function (r) { used[Number(r[F.seq])] = 1; });
    var room = BATCH_MAX - parcels_(inBatch);
    var wish = wishIndex_(t.rows, readMessages_());
    var touched = {};
    var logs = [];
    var skipped = [];
    var seen = {};
    orderIds.forEach(function (raw) {
      var oid = String(raw);
      if (seen[oid]) return;
      seen[oid] = 1;
      var i = t.byId[oid];
      if (i === undefined) { skipped.push({ orderId: oid, reason: '找不到這筆訂單' }); return; }
      var group = parcelOf_(t, t.rows[i]).map(function (j) { return t.rows[j]; }); // 合成一包的一起排，序號一樣
      group.forEach(function (r) { seen[r[F.orderId]] = 1; });
      var why = parcelProblem_(t, t.rows[i], function (r) { return r[F.product] !== product ? '不是這一團的訂單' : batchProblem_(r, batch ? inBatch : null, wish); });
      if (!why && room <= 0) why = '這一批已經滿 ' + BATCH_MAX + ' 包';
      if (why) { skipped.push({ orderId: oid, reason: why }); return; }
      room--;
      var back = batch && seqs && typeof seqs === 'object' ? Number(group.map(function (r) { return seqs[r[F.orderId]]; }).filter(Boolean)[0]) : 0;
      var mySeq;
      if (back >= 1 && back <= 999 && Math.floor(back) === back && !used[back]) mySeq = back;
      else { do { seq++; } while (used[seq]); mySeq = seq; }
      used[mySeq] = 1;
      group.forEach(function (r) {
        r[F.batch] = id;
        r[F.seq] = mySeq;
        r[F.packedAt] = '';
        r[F.labeledAt] = '';
        bumpRow_(r, now, user);
        touched[t.byId[r[F.orderId]]] = 1;
        logs.push([now, user, '排進出貨批次', r[F.orderId], FIELD_LABEL.batch, '', id + '-' + pad2_(mySeq)]);
      });
    });
    if (!logs.length) throw userErr_('STATE', skipped.length ? '沒有可以排進來的訂單：' + skipped[0].orderId + ' ' + skipped[0].reason : '沒有可以排進來的訂單');
    writeOrders_(t, touched);
    appendLog_(logs);
    bumpDataVersion_();
    return { ok: true, batch: id, rows: Object.keys(touched).map(function (i) { return t.rows[Number(i)]; }), skipped: skipped };
  });
}

/** 把一筆拿出批次，包好、貼好、好賣+的資料都清掉（好賣+那邊已經取消） */
function leaveBatch_(r) {
  ['batch', 'seq', 'packedAt', 'labeledAt'].forEach(function (k) { r[F[k]] = ''; });
  if (r[F.shipStatus] !== '已匯入好賣+') return;
  r[F.shipStatus] = '未匯入';
  ['exportedAt', 'haomaiNo', 'hmStore', 'shipNo'].forEach(function (k) { r[F[k]] = ''; });
}

/**
 * 移出批次（缺貨、要等下一批）。req.cancelled＝團主說好賣+那筆取消了；req.no＝他這次不能取貨（下次再問）。
 * 已經拿到寄件編號的：好賣+要等編號過期才能取消，過期後才能移出。
 */
function apiUnbatch_(user, orderIds, req) {
  req = req || {};
  if (!Array.isArray(orderIds) || !orderIds.length) throw userErr_('BAD_REQUEST', '請選要移出的訂單');
  if (orderIds.length > 5000) throw userErr_('BAD_REQUEST', '一次最多 5000 筆');
  return withLock_(function () {
    BATCHES_ = null;
    var t = readOrders_();
    var now = nowStr_();
    var touched = {};
    var logs = [];
    var skipped = [];
    var ids = [];
    orderIds.map(String).forEach(function (oid) { // 合成一包的整包一起移出
      (t.byId[oid] === undefined ? [oid] : parcelOf_(t, t.rows[t.byId[oid]]).map(function (j) { return String(t.rows[j][F.orderId]); }))
        .forEach(function (x) { if (ids.indexOf(x) < 0) ids.push(x); });
    });
    ids.forEach(function (oid) {
      var i = t.byId[oid];
      if (i === undefined) { skipped.push({ orderId: oid, reason: '找不到這筆訂單' }); return; }
      var r = t.rows[i];
      var b = String(r[F.batch]);
      if (!b) return;
      if (r[F.shipStatus] !== '未匯入' && r[F.shipStatus] !== '缺貨') {
        var why = r[F.shipStatus] !== '已匯入好賣+' ? '出貨狀態是「' + r[F.shipStatus] + '」'
          : String(r[F.shipNo]) && shipNoEnd_(b) >= today_() && (batchInfo_()[b] || {}).noAt ? '已經拿到寄件編號，好賣+要等 ' + dayText_(shipNoEnd_(b)) + ' 過期後才能取消'
            : req.cancelled !== true ? '已經匯出到好賣+，要先在好賣+取消那筆訂單' : '';
        if (why) { skipped.push({ orderId: oid, reason: why }); return; }
      }
      logs.push([now, user, '移出出貨批次', oid, FIELD_LABEL.batch, b + '-' + pad2_(r[F.seq]), '', req.no === true ? '他這次不能取貨' : '']);
      var m = readMark_(r);
      if (req.no === true && m.ship) r[F.shipAsk] = shipMark_(m.ship, m.arrive, '不行', now);
      leaveBatch_(r);
      bumpRow_(r, now, user);
      touched[i] = 1;
    });
    writeOrders_(t, touched);
    appendLog_(logs);
    if (logs.length) bumpDataVersion_();
    return { ok: true, rows: Object.keys(touched).map(function (i) { return t.rows[Number(i)]; }), skipped: skipped };
  });
}

/**
 * 解散整批、重選寄出日：全部回到 ③ 分批，和還沒分批的人一起問新的日期。
 * 拿到寄件編號後就鎖住（好賣+不能取消）；已經匯出的，團主要先在好賣+取消（req.cancelled）。
 * 這一團已經選好下一次日期的話，直接加入那一次；不然清掉日期，回到第 1 步。
 */
function apiDissolveBatch_(user, req) {
  var id = batchId_(req.batch);
  return withLock_(function () {
    PLANS_ = null;
    BATCHES_ = null;
    var t = readOrders_();
    var mine = [];
    t.rows.forEach(function (r, i) { if (String(r[F.batch]) === id) mine.push(i); });
    if (!mine.length) throw userErr_('NOT_FOUND', '找不到第 ' + id + ' 批，請重新整理');
    if (mine.some(function (i) { return String(t.rows[i][F.shipNo]) || t.rows[i][F.shipStatus] === '已出貨'; })) {
      throw userErr_('STATE', '第 ' + id + ' 批已經拿到寄件編號，不能解散。寄不了的話，請按「晚幾天寄」');
    }
    if (req.cancelled !== true && mine.some(function (i) { return t.rows[i][F.shipStatus] === '已匯入好賣+'; })) {
      throw userErr_('HM_CANCEL', '第 ' + id + ' 批已經匯出，請先到好賣+取消這幾筆訂單');
    }
    var now = nowStr_();
    var product = id.charAt(0);
    var m = mine.map(function (i) { return readMark_(t.rows[i]); }).filter(function (x) { return x.ship; })[0];
    var count = parcels_(mine.map(function (i) { return t.rows[i]; }));
    var packed = parcels_(mine.map(function (i) { return t.rows[i]; }).filter(function (r) { return String(r[F.packedAt]); }));
    var touched = {};
    var logs = [];
    mine.forEach(function (i) {
      var r = t.rows[i];
      logs.push([now, user, '解散批次', r[F.orderId], FIELD_LABEL.batch, id + '-' + pad2_(r[F.seq]), '']);
      leaveBatch_(r);
      bumpRow_(r, now, user);
      touched[i] = 1;
    });
    var plans = plans_();
    var p = plans[product];
    if (p && m && p.ship === m.ship && p.arrive === m.arrive) {
      logs.push([now, user, '取消寄出日', '', product + ' 寄出日', p.ship + ' 寄・' + p.arrive + ' 到店', '', '解散第 ' + id + ' 批']);
      delete plans[product];
      PropertiesService.getScriptProperties().setProperty('SHIP_PLANS', JSON.stringify(plans));
    }
    writeLogged_(t, touched, logs);
    setBatchInfo_(t, id, { noAt: '', printedAt: '', gone: { at: now, n: count, packed: packed } });
    bumpDataVersion_();
    boardsSafe_(t); // 寄出日取消了：進度頁先算好放著
    return { ok: true, plans: plans, batchInfo: batchInfo_(), rows: mine.map(function (i) { return t.rows[i]; }) };
  });
}

/**
 * 拿到寄件編號後，當天寄不了：整批晚幾天寄（編號 14 天內）。原本說可以的照樣寄，但可以改說「這天不方便」；
 * 原本說不方便的，用新的日期再問一次。
 */
function apiDelayBatch_(user, req) {
  var id = batchId_(req.batch);
  var ship = String(req.ship || '');
  if (!isDay_(ship)) throw userErr_('BAD_REQUEST', '請選寄出日');
  if (ship <= today_()) throw userErr_('BAD_REQUEST', '請選明天以後的日子');
  var arrive = String(req.arrive || '') || arriveOf_(ship);
  if (!isDay_(arrive) || arrive <= ship || arrive > addDays_(ship, 30)) throw userErr_('BAD_REQUEST', '到店日要在寄出後 1～30 天內');
  return withLock_(function () {
    BATCHES_ = null;
    var t = readOrders_();
    var now = nowStr_();
    var mine = [];
    t.rows.forEach(function (r, i) { if (String(r[F.batch]) === id && r[F.shipStatus] !== '已出貨') mine.push(i); });
    if (!mine.length) throw userErr_('NOT_FOUND', '第 ' + id + ' 批沒有還沒寄出的包裹，請重新整理');
    if (!mine.some(function (i) { return String(t.rows[i][F.shipNo]); })) throw userErr_('STATE', '還沒拿到寄件編號：要改日期請按「解散這批」，重新問大家');
    if (ship > shipNoEnd_(id)) throw userErr_('BAD_REQUEST', '寄件編號 14 天內要寄，最晚 ' + dayText_(shipNoEnd_(id)));
    var touched = {};
    var logs = [];
    mine.forEach(function (i) {
      var r = t.rows[i];
      var m = readMark_(r);
      if (m.ship === ship && m.arrive === arrive) return;
      var was = String(r[F.shipAsk]);
      r[F.shipAsk] = !m.ship || m.ans === '可以' ? shipMark_(ship, arrive, '可以', now, '延後') : shipMark_(ship, arrive);
      bumpRow_(r, now, user);
      touched[i] = 1;
      logs.push([now, user, '晚幾天寄', r[F.orderId], FIELD_LABEL.shipAsk, was, r[F.shipAsk]]);
    });
    if (!logs.length) throw userErr_('BAD_REQUEST', '和原本是同一天');
    writeLogged_(t, touched, logs);
    bumpDataVersion_();
    return { ok: true, rows: Object.keys(touched).map(function (i) { return t.rows[Number(i)]; }) };
  });
}

/** 拿到寄件編號後，有一個人臨時不能取貨：這包先不寄，其他照常（問過本人可以了，再按「放行」） */
function apiHoldShip_(user, orderId) {
  orderId = String(orderId || '');
  return withLock_(function () {
    var t = readOrders_();
    var i = t.byId[orderId];
    if (i === undefined) throw userErr_('NOT_FOUND', '找不到這筆訂單，請重新整理');
    var r = t.rows[i];
    if (!String(r[F.batch])) throw userErr_('STATE', '這筆已經不在出貨批次裡了，請重新整理');
    if (r[F.shipStatus] === '已出貨') throw userErr_('STATE', '這筆已經寄出了');
    if (!String(r[F.shipNo])) throw userErr_('STATE', '還沒有寄件編號的，請直接移出這批');
    var now = nowStr_();
    var logs = [];
    var touched = {};
    var group = parcelOf_(t, r);
    group.forEach(function (j) {
      var x = t.rows[j];
      var m = readMark_(x);
      var was = String(x[F.shipAsk]);
      x[F.shipAsk] = shipMark_(m.ship || today_(), m.arrive || arriveOf_(today_()), '不行', now);
      bumpRow_(x, now, user);
      touched[j] = 1;
      logs.push([now, user, '這包先不寄', x[F.orderId], FIELD_LABEL.shipAsk, was, x[F.shipAsk]]);
    });
    writeLogged_(t, touched, logs);
    bumpDataVersion_();
    return { ok: true, rows: group.map(function (j) { return t.rows[j]; }) };
  });
}

/**
 * 標籤印好了：開始倒數（全家機台印的常溫標籤，24 小時內要到櫃檯繳費，過期要重印）。
 * on=false：按錯了，取消倒數。again=true：過期重印，舊標籤作廢，還沒寄的要重新貼。
 */
function apiLabelPrint_(user, req) {
  var id = batchId_(req.batch);
  var on = req.on === true;
  return withLock_(function () {
    BATCHES_ = null;
    var t = readOrders_();
    var now = nowStr_();
    var mine = [];
    t.rows.forEach(function (r, i) { if (String(r[F.batch]) === id && r[F.shipStatus] !== '已出貨') mine.push(i); });
    if (!mine.length) throw userErr_('STATE', '第 ' + id + ' 批沒有還沒寄出的包裹，請重新整理');
    if (on && !mine.some(function (i) { return String(t.rows[i][F.shipNo]); })) throw userErr_('STATE', '還沒有寄件編號，不能印標籤');
    var touched = {};
    var logs = [[now, user, on ? (req.again === true ? '重印標籤' : '標籤印好了') : '取消標籤倒數', '', '第 ' + id + ' 批', (batchInfo_()[id] || {}).printedAt || '', on ? now : '']];
    if (on && req.again === true) {
      mine.forEach(function (i) {
        var r = t.rows[i];
        if (!String(r[F.labeledAt])) return;
        logs.push([now, user, '重印標籤', r[F.orderId], FIELD_LABEL.labeledAt, String(r[F.labeledAt]), '']);
        r[F.labeledAt] = '';
        bumpRow_(r, now, user);
        touched[i] = 1;
      });
    }
    writeLogged_(t, touched, logs);
    setBatchInfo_(t, id, { printedAt: on ? now : '' });
    bumpDataVersion_();
    return { ok: true, batchInfo: batchInfo_(), rows: mine.map(function (i) { return t.rows[i]; }) };
  });
}

/** 團主自己寫的備註（內部、給消費者）提到多匯、要退錢：一定排最後包。沒先扣的 21 已經抵掉的不算。和 common.js 的 GB.pile.over 一樣 */
var OVER_RE = /多[匯付繳轉]|溢[匯繳付收]|[匯轉付繳]款?多(?![久少次])|退款|要退|退[還回]?給?[他她]?(錢|差額)|(退[還回]?給?[他她]?|還給?[他她])(nt)?\$?\d+(?![\d組個條件筆張份包次\/月號日-])|多[給收]?了?(nt)?\$?\d+[元塊]/i;
var NOT_OVER_RE = /差不多|[請要需][他她您你]?再?多[匯付繳轉收](?![了的到])/g; // 「差不多 50 元」「還要多付 21」「請他多匯 21」不是多匯
/** pack＝同一包的每一筆（沒給＝只有自己）：這筆多匯的錢都拿去抵 21 了，就不用再退 */
function noteOver_(r, pack) {
  if (isCod_(r)) return false; // 取貨付款沒有先匯款，不會多匯
  var says = [r[F.noteInternal], r[F.noteCustomer]].some(function (v) { return OVER_RE.test(toHalf_(String(v || '').replace(HM_BACK_RE, '')).replace(/\s+/g, '').replace(NOT_OVER_RE, '、')); });
  return says && !(cutUsed_(pack || [r], r) && overOf_(r) <= Number(publicSettings_().hmItem));
}
/** 出貨幫手看到的一筆：只有包貨、貼單需要的資料（不給 Email、完整電話、金額、匯款資料） */
function shipItem_(r, pack) {
  var d = normPhone_(r[F.phone]);
  return {
    orderId: r[F.orderId],
    product: r[F.product],
    productName: r[F.productName],
    variant: r[F.variant],
    qty: r[F.qty],
    name: String(r[F.name] || ''),
    last3: d.length >= 3 ? d.slice(-3) : '',
    storeCode: String(r[F.storeCode] || ''),
    storeName: String(r[F.storeName] || ''),
    hmStore: String(r[F.hmStore] || ''),
    haomaiNo: String(r[F.haomaiNo] || ''),
    shipNo: String(r[F.shipNo] || ''),
    batch: String(r[F.batch] || ''),
    seq: Number(r[F.seq]) || 0,
    packed: !!String(r[F.packedAt] || ''),
    labeled: !!String(r[F.labeledAt] || ''),
    shipStatus: r[F.shipStatus],
    shipOn: readMark_(r).ship, // 預計哪天寄
    arrive: readMark_(r).arrive,
    refund: Number(r[F.refund]) || 0, // 要放進包裹退給他多少錢
    over: noteOver_(r, pack), // 團主備註寫了多匯：排最後包。只給有沒有，不給備註內容
    hold: r[F.payStatus] === '下單成功' ? shipHold_(r) : '', // 改過寄出日、他還沒說可以：包裹先放旁邊
    cancelled: r[F.payStatus] !== '下單成功', // 排進批次後才取消的：要拿出來，不要寄
    also: [], // 合成一包的其他筆（見 shipItems_）
    updatedAt: r[F.updatedAt],
  };
}
/** 一包一個：合成一包的併成一個，用第一筆代表，其他筆的款式放在 also */
function shipParcel_(t, r) {
  var all = parcelOf_(t, r).map(function (i) { return shipItem_(t.rows[i], packRows_(t, t.rows[i])); });
  var x = all[0];
  if (all.length < 2) return x;
  x.also = all.slice(1).map(function (y) { return { orderId: y.orderId, product: y.product, variant: y.variant, qty: y.qty }; });
  x.refund = all.reduce(function (n, y) { return n + y.refund; }, 0);
  x.over = all.some(function (y) { return y.over; });
  x.packed = all.every(function (y) { return y.packed; });
  x.labeled = all.every(function (y) { return y.labeled; });
  x.cancelled = all.some(function (y) { return y.cancelled; });
  x.hold = all.map(function (y) { return y.hold; }).filter(String)[0] || '';
  return x;
}
function shipItems_(t, rows) {
  var seen = {};
  return rows.map(function (r) { return shipParcel_(t, r); }).filter(function (x) { return seen[x.orderId] ? false : (seen[x.orderId] = 1); });
}

var SHIP_LIST_DAYS = 14; // 已寄出的批次留在出貨幫手頁幾天
/** 出貨幫手看得到的訂單：已分批，而且還沒寄出或最近才寄出。其他的不能回傳給他（訂單編號照順序，猜得到） */
function shipSeen_() {
  var since = fmtTime_(new Date(Date.now() - SHIP_LIST_DAYS * 864e5));
  return function (r) {
    if (!r[F.orderId] || !String(r[F.batch] || '')) return false;
    return r[F.shipStatus] !== '已出貨' || String(r[F.updatedAt]) >= since;
  };
}
function apiShipList_(email) {
  var t = readOrders_();
  var items = shipItems_(t, t.rows.filter(shipSeen_()));
  // 整團（不只已分批的）有哪些款式、各幾筆：分堆時用來判斷哪些字只是產品名稱
  var styles = {};
  t.rows.forEach(function (r) {
    if (!r[F.orderId]) return;
    var m = styles[r[F.product]] = styles[r[F.product]] || {};
    var v = String(r[F.variant] || '').trim();
    m[v] = (m[v] || 0) + 1;
  });
  var products = readSourcesSafe_().map(function (p) {
    var m = styles[p.code] || {};
    p.variants = Object.keys(m).map(function (v) { return [v, m[v]]; });
    return p;
  });
  return { ok: true, user: email, isAdmin: isAdmin_(email), items: items, products: products, batchInfo: batchInfo_() };
}

function readSourcesSafe_() {
  try {
    return readSources_().map(function (s) { return { code: s.code, name: s.name }; });
  } catch (e) {
    return [];
  }
}

/** 出貨幫手按「包好了」「貼好了」（on=false 是取消勾選） */
function apiShipMark_(user, orderId, what, on, refund) {
  if (what !== 'packed' && what !== 'labeled') throw userErr_('BAD_REQUEST', '未知的操作');
  orderId = String(orderId || '');
  return withLock_(function () {
    var t = readOrdersFor_([orderId], true);
    var i = t.byId[orderId];
    if (i === undefined) throw userErr_('NOT_FOUND', '找不到這筆訂單，請重新整理');
    var r = t.rows[i];
    var group = parcelOf_(t, r).map(function (j) { return t.rows[j]; });
    var money = group.reduce(function (n, x) { return n + (Number(x[F.refund]) || 0); }, 0);
    if (!String(r[F.batch])) throw userErr_('STATE', '這筆已經不在出貨批次裡了，請重新整理');
    if (r[F.shipStatus] === '已出貨') throw userErr_('STATE', '這筆已經寄出了');
    if (on && group.some(function (x) { return x[F.payStatus] !== '下單成功'; })) throw userErr_('STATE', '這筆訂單已經取消，不要寄，請把包裹拿出來');
    if (what === 'packed' && on && (Number(refund) || 0) !== money) throw userErr_('STATE', '團主改了這包要放的退款，看一下新的金額再包');
    if (what === 'labeled' && on && !String(r[F.shipNo])) throw userErr_('STATE', '這筆還沒有寄件編號，請團主先匯入好賣+訂單檔');
    BATCHES_ = null;
    if (what === 'labeled' && on && !(batchInfo_()[String(r[F.batch])] || {}).printedAt) throw userErr_('STATE', '標籤還沒印，等團主按「標籤印好了」再貼');
    var f = what === 'packed' ? 'packedAt' : 'labeledAt';
    var todo = group.filter(function (x) { return !!String(x[F[f]]) !== on; });
    if (todo.length) {
      var now = nowStr_();
      var nv = on ? now : '';
      var touched = {};
      appendLog_(todo.map(function (x) { return [now, user, '出貨幫手', x[F.orderId], FIELD_LABEL[f], String(x[F[f]]), nv]; }));
      todo.forEach(function (x) {
        x[F[f]] = nv;
        bumpRow_(x, now, user);
        touched[t.byId[x[F.orderId]]] = 1;
      });
      writeOrderRows_(t, touched);
      bumpDataVersion_();
    }
    return { ok: true, item: shipParcel_(t, r) };
  });
}

/**
 * 一堆一次記好幾個「包好了」（on=false 是改回還沒包）。items＝[{ orderId, batch, variant, qty }]，後三個是出貨幫手畫面上看到的。
 * 有問題的那幾包跳過、說原因，其他的照樣記。already＝早就是這樣的有幾包（可能有別人同時在記，畫面要換成最新的）
 */
var PACK_MAX = 200;
function apiShipPack_(user, items, what, on) {
  if (what !== 'packed' || !Array.isArray(items) || !items.length || items.length > PACK_MAX) throw userErr_('BAD_REQUEST', '未知的操作');
  var seen = {};
  items = items.map(function (x) { return x && typeof x === 'object' ? x : {}; }).filter(function (x) {
    var id = String(x.orderId || '');
    return id && !has_(seen, id) && (seen[id] = true);
  });
  return withLock_(function () {
    var ids = items.map(function (x) { return String(x.orderId); });
    var t = ids.length > 3 ? readOrders_() : readOrdersFor_(ids, true); // 好幾筆的時候，整張一次讀比一列一列讀快
    var now = nowStr_();
    var nv = on ? now : '';
    var touched = {}, logs = [], found = [], skipped = [], already = 0;
    items.forEach(function (x) {
      var id = String(x.orderId);
      var i = has_(t.byId, id) ? t.byId[id] : undefined;
      if (i === undefined) { skipped.push({ orderId: id, reason: '找不到這筆訂單' }); return; }
      var r = t.rows[i];
      found.push(r);
      var why = packStop_(t, r, x, on);
      if (why) { skipped.push({ orderId: id, reason: why }); return; }
      if (!!String(r[F.packedAt]) === on) { already++; return; }
      logs.push([now, user, '出貨幫手', id, FIELD_LABEL.packedAt, String(r[F.packedAt]), nv]);
      r[F.packedAt] = nv;
      bumpRow_(r, now, user);
      touched[i] = 1;
    });
    if (logs.length) {
      appendLog_(logs);
      writeOrderRows_(t, touched); // 只寫有改的那幾列
      bumpDataVersion_();
    }
    return { ok: true, items: shipItems_(t, found.filter(shipSeen_())), skipped: skipped, already: already };
  });
}
/** 比對用的數量：看不懂的數字（NaN）傳到網頁再傳回來會變成 null，和空白當成一樣 */
function packQty_(v) { return v === null || v === undefined || v !== v ? '' : String(v); }
/** 這一包為什麼不能跟著整堆一起記（空字串＝可以）。每包都不同的（放退款、兩筆一包、備註寫多匯）要一包一包按 */
function packStop_(t, r, x, on) {
  if (!String(r[F.batch]) || String(r[F.batch]) !== String(x.batch || '')) return '已經不在這一批裡了';
  if (r[F.shipStatus] === '已出貨') return '已經寄出了';
  if (!on) return r[F.join] ? '改成最後包的了' : '';
  if (r[F.payStatus] !== '下單成功') return '訂單取消了，不要寄，把包裹拿出來';
  if (r[F.join] || Number(r[F.refund]) || noteOver_(r, [r])) return '改成最後包的了，要單獨包';
  if (String(r[F.variant]) !== String(x.variant) || packQty_(r[F.qty]) !== packQty_(x.qty)) return '內容改過了，看新的數量再包';
  return '';
}

/**
 * 這一批寄出了：有寄件編號的都改成「已出貨」（消費者看到「已出貨，等簡訊取貨」）。
 * undo=true：按錯了，把 orderIds 改回「已匯入好賣+」。
 */
function apiShipBatch_(user, batch, orderIds, undo, sentOn) {
  batch = String(batch || '').trim().toUpperCase();
  if (!/^[A-Z]\d{1,3}$/.test(batch)) throw userErr_('BAD_REQUEST', '批次編號不正確');
  var only = Array.isArray(orderIds) ? orderIds.map(String) : null;
  if (undo && !only) throw userErr_('BAD_REQUEST', '請選要改回的訂單');
  sentOn = String(sentOn || '');
  if (sentOn && !undo && (!/^\d{4}-\d{2}-\d{2}$/.test(sentOn) || sentOn > sentDay_() || sentOn < addDays_(today_(), -14))) throw userErr_('BAD_REQUEST', '交寄的日期不正確，請重新整理再按一次');
  return withLock_(function () {
    var t = readOrders_();
    var now = nowStr_();
    var day = sentOn || sentDay_();
    var touched = {};
    var logs = [];
    var skipped = [];
    var stop = function (r) { // 這筆為什麼還不能寄
      return r[F.shipStatus] === '已出貨' ? '' : r[F.payStatus] !== '下單成功' ? '訂單已取消' : r[F.shipStatus] !== '已匯入好賣+' || !String(r[F.shipNo]) ? '還沒有寄件編號' : shipHold_(r);
    };
    var why = {}; // 合成一包的：有一筆不能寄，整包都不寄（先看完再改，不然會一筆改了、一筆沒改）
    if (!undo) t.rows.forEach(function (r) {
      if (String(r[F.batch]) === batch && r[F.shipStatus] !== '已出貨') why[r[F.orderId]] = parcelOf_(t, r).map(function (j) { return stop(t.rows[j]); }).filter(String)[0] || '';
    });
    t.rows.forEach(function (r, i) {
      if (String(r[F.batch]) !== batch) return;
      var oid = String(r[F.orderId]);
      if (only && !joinIds_(r).concat(oid).some(function (x) { return only.indexOf(x) >= 0; })) return;
      var s0 = r[F.shipStatus];
      var m = readMark_(r);
      if (undo) {
        if (s0 !== '已出貨') return;
        r[F.shipStatus] = '已匯入好賣+';
        logs.push([now, user, '這批改回未寄出', oid, FIELD_LABEL.shipStatus, s0, '已匯入好賣+']);
        if (m.wasShip) { m = wasMark_(m); r[F.shipAsk] = shipMark_(m.ship, m.arrive, m.ans, m.at, m.extra); }
      } else {
        if (s0 === '已出貨') return;
        if (why[oid]) { if (joinIds_(r)[0] === oid) skipped.push({ orderId: oid, reason: why[oid] }); return; }
        r[F.shipStatus] = '已出貨';
        logs.push([now, user, '這批已寄出', oid, FIELD_LABEL.shipStatus, s0, '已出貨']);
        if (m.ship && m.ship !== day) {
          var next = sentMark_(m, day);
          logs.push([now, user, '照交寄時間重算到店日', oid, FIELD_LABEL.shipAsk, m.arrive + ' 到店', next.split('｜')[1] + ' 到店（算 ' + day + ' 交寄）']);
          r[F.shipAsk] = next;
        }
      }
      bumpRow_(r, now, user);
      touched[i] = 1;
    });
    writeOrders_(t, touched);
    appendLog_(logs);
    if (logs.length) bumpDataVersion_();
    var rows = Object.keys(touched).map(function (i) { return t.rows[Number(i)]; });
    var items = shipItems_(t, rows);
    var out = { ok: true, count: items.length, items: items, skipped: skipped };
    if (isAdmin_(user)) out.rows = rows; // 整列有 Email、完整電話、金額：只給團主，出貨幫手只拿 items
    return out;
  });
}

function pad2_(n) { return ('0' + n).slice(-2); }

// ============================================================
// 同步：把表單回應匯入「訂單」
// ============================================================

function apiSync_(user, req) {
  var accept = Array.isArray(req.accept) ? req.accept.map(String) : [];
  var report = syncAll_(user, { force: !!req.force, accept: accept });
  return { ok: true, report: report };
}

/**
 * 自動同步（由觸發器每 10 分鐘呼叫）——輕量版：
 * 先只看每張回應表有幾列（每次約 1～3 秒），有新回覆才完整同步；
 * 距離上次完整同步超過 1 小時也會完整同步一次，把消費者修改過的回覆抓進來。
 * 免費帳號每天的自動執行時間有上限（90 分鐘），這樣訂單多時也不會用完。
 */
var FULL_SYNC_EVERY_MS = 60 * 60 * 1000;
function autoSync() {
  watch_(); // 順便看總表和備份有沒有出事，有就寄信給系統管理者
  try {
    var props = PropertiesService.getScriptProperties();
    var lastFull = Number(props.getProperty('LAST_FULL_SYNC_MS') || 0);
    if (Date.now() - lastFull < FULL_SYNC_EVERY_MS && !sourcesGrew_()) return;
    ntForms_(syncAll_('自動同步', { force: false, accept: [] }));
    ntClear_('sync');
  } catch (e) {
    if (e.code !== 'MASTER' && e.code !== 'BUSY' && !has_(ntState_(), 'sheet')) {
      ntProblem_('sync', 2, '自動更新訂單停了', ['從表單更新訂單時發生錯誤：' + (e.userMessage || '系統錯誤'), '新訂單暫時進不來。', '', '怎麼處理：打開後台，按「更新訂單」看說明。']);
    }
    PropertiesService.getScriptProperties().setProperty('LAST_SYNC', JSON.stringify({
      time: nowStr_(), by: '自動同步', error: e.userMessage || String(e), report: [],
    }));
  }
}

/** 有沒有哪一張回應表的列數和上次同步時不同（新回覆、或有人刪了列）。看不出來就當作有，交給完整同步處理。 */
function sourcesGrew_() {
  var seen = {};
  try { seen = JSON.parse(PropertiesService.getScriptProperties().getProperty('SRC_ROWS') || '{}'); } catch (e) { return true; }
  var sources = readSources_().filter(function (s) { return s.enabled && !s.codeBad; }); // 代碼不能用的本來就不會更新，不用一直重試
  for (var i = 0; i < sources.length; i++) {
    var src = sources[i];
    if (seen[src.code] === undefined) return true;
    try {
      var ss = SpreadsheetApp.openById(extractId_(src.ref));
      var sh = src.sheetName ? ss.getSheetByName(src.sheetName) : ss.getSheets()[0];
      if (!sh || sh.getLastRow() !== seen[src.code]) return true;
    } catch (e) {
      return true;
    }
  }
  return false;
}

function syncAll_(user, opts) {
  // 讀表單回應最花時間，先在鎖外面讀完；鎖只包住比對和寫入，團主對帳、留言不用等太久
  var sources = readSources_().filter(function (s) { return s.enabled; });
  var pre = sources.map(function (src) {
    try {
      if (src.codeBad) throw userErr_('CONFIG', src.codeBad + '。這一團先不更新，其他團照常；已經匯入的訂單都還在');
      return { data: readSource_(src) };
    } catch (e) { return { err: e }; }
  });
  return withLock_(function () {
    // 讀表單要一陣子，這中間可能有人停用某一團、或清除了測試團：以現在的為準，不然剛清掉的又會匯進來
    var live = {};
    readSources_().forEach(function (s) { if (s.enabled) live[s.code + '|' + s.ref] = 1; });
    pre = pre.filter(function (p, i) { return live[sources[i].code + '|' + sources[i].ref]; });
    sources = sources.filter(function (s) { return live[s.code + '|' + s.ref]; });
    var t = readOrders_();
    var ctx = { user: user, force: !!opts.force, accept: opts.accept || [], touched: {}, logs: [], now: nowStr_() };
    var report = sources.map(function (src, si) {
      try {
        if (pre[si].err) throw pre[si].err;
        return syncProduct_(src, t, ctx, pre[si].data);
      } catch (e) {
        if (!e.userMessage) console.error(e && e.stack ? e.stack : e);
        return { product: src.code, productName: src.name, ok: false, message: e.userMessage || ('發生錯誤：' + e) };
      }
    });

    var wrote = Object.keys(ctx.touched).length > 0;
    if (wrote) {
      writeOrders_(t, ctx.touched);
      appendLog_(ctx.logs);
      bumpDataVersion_();
      SpreadsheetApp.flush();
    }

    // 寫完後重新從試算表讀一次，逐一核對筆數
    var t2 = wrote ? readOrders_() : t;
    var counts = {};
    t2.rows.forEach(function (r) {
      if (!r[F.orderId] || r[F.sourceMissing] === '是' || r[F.sourceRow] === '') return; // 補單不在表單裡，不算進核對
      counts[r[F.product]] = (counts[r[F.product]] || 0) + 1;
    });
    report.forEach(function (rep) {
      rep.systemCount = counts[rep.product] || 0;
      rep.verified = rep.ok && rep.systemCount === rep.sourceCount;
    });

    var srcRows = {};
    report.forEach(function (r) { if (r.lastRow !== undefined) srcRows[r.product] = r.lastRow; });
    PropertiesService.getScriptProperties().setProperty('SRC_ROWS', JSON.stringify(srcRows));
    PropertiesService.getScriptProperties().setProperty('LAST_FULL_SYNC_MS', String(Date.now()));
    PropertiesService.getScriptProperties().setProperty('LAST_SYNC', JSON.stringify({
      time: ctx.now, by: user, report: report.map(function (r) {
        var c = {}; Object.keys(r).forEach(function (k) { if (k !== 'identity') c[k] = r[k]; }); return c;
      }),
    }));
    return report;
  });
}

/** 讀一張回應表：標題、值、顯示文字、最後一列 */
function readSource_(src) {
  var ssId = extractId_(src.ref);
  if (!ssId) throw userErr_('CONFIG', '「' + src.name + '」還沒有填回應試算表 ID');
  var ss;
  try {
    ss = SpreadsheetApp.openById(ssId);
  } catch (e) {
    throw userErr_('CONFIG', '打不開「' + src.name + '」的回應試算表，請確認 ID 正確，而且已共用給系統的 Google 帳號');
  }
  var sh = src.sheetName ? ss.getSheetByName(src.sheetName) : ss.getSheets()[0];
  if (!sh) throw userErr_('CONFIG', '「' + src.name + '」找不到工作表「' + src.sheetName + '」');

  var range = sh.getDataRange();
  var vals = range.getValues();
  var disp = range.getDisplayValues();
  if (!vals.length) throw userErr_('CONFIG', '「' + src.name + '」的回應表是空的（連標題列都沒有）');
  return { vals: vals, disp: disp, lastRow: sh.getLastRow() };
}

function syncProduct_(src, t, ctx, data0) {
  var rep = {
    product: src.code, productName: src.name, ok: false, blocked: false,
    sourceCount: 0, systemCount: 0, added: 0, changed: 0, missing: 0, restored: 0,
    message: '', identity: [],
  };
  var vals = data0.vals;
  var disp = data0.disp;
  var header = disp[0].map(function (h) { return String(h).trim(); });
  var srcBad = codSourceProblem_(src, header);
  if (srcBad) throw userErr_('CONFIG', srcBad);

  // 找出每個系統欄位對應的表單欄
  var cols = {};
  Object.keys(src.map).forEach(function (k) {
    var names = String(src.map[k] || '').split('|').map(function (s) { return s.trim(); }).filter(String);
    if (!names.length) return;
    try {
      cols[k] = names.map(function (n) { return findCol_(header, n, src.name); });
    } catch (e) {
      // 選填題目：這張表單本來就沒有才略過；以前讀到過資料、現在找不到，代表題目被改名，要停下來
      // （只看表單來的值：補單、後台自己填的不算）
      var hadData = t.rows.some(function (r) {
        if (r[F.product] !== src.code || r[F.sourceRow] === '') return false;
        var ed = editedOf_(r);
        return String(has_(ed, k) ? ed[k] : r[F[k]]) !== '';
      });
      if (!OPTIONAL_MAP[k] || hadData) throw e;
    }
  });
  if (!cols.rawEmail) throw userErr_('CONFIG', '「' + src.name + '」必須設定「欄:Email」');

  // 這個產品已經匯入的訂單（以來源列號對應）
  var existing = {};
  var knownCount = 0;
  t.rows.forEach(function (r, i) {
    if (r[F.product] === src.code && r[F.orderId] && r[F.sourceRow] !== '') { existing[r[F.sourceRow]] = i; knownCount++; }
  });

  var plan = { adds: [], changes: [], missing: [], restored: [], identity: [] };
  var lastSourceRow = vals.length; // 試算表列號（含標題）
  rep.lastRow = data0.lastRow; // 自動同步用來判斷有沒有新回覆
  for (var ri = 1; ri < vals.length; ri++) {
    var rowNo = ri + 1;
    var empty = disp[ri].every(function (x) { return String(x).trim() === ''; });
    var idx = existing[rowNo];
    if (empty) {
      if (idx !== undefined && t.rows[idx][F.sourceMissing] !== '是') plan.missing.push(idx);
      continue;
    }
    rep.sourceCount++;
    // 已經進來的訂單照它自己的收款方式、原本的加減算：之後把「產品來源」改成另一種收款方式，不會把舊訂單的金額重算
    var data = idx === undefined ? extractRaw_(cols, header, vals[ri], disp[ri], src.adjust, src.payWay)
      : extractRaw_(cols, header, vals[ri], disp[ri], rowAdjust_(src, t.rows[idx]), String(t.rows[idx][F.payWay]));
    if (data.variant === src.name) data.variant = ''; // 款式題只填了團名（例：虎爺紅色春聯），不重複顯示
    if (idx === undefined) { plan.adds.push({ row: rowNo, data: data }); continue; }

    var r = t.rows[idx];
    if (r[F.sourceMissing] === '是') plan.restored.push(idx);
    var diffs = [];
    var ed = editedOf_(r);
    RAW_FIELDS.forEach(function (k) {
      if (!cols[k] && k !== 'expected' && k !== 'payRaw') return; // 應匯金額、匯款原文是算出來的，一起比對
      if (has_(ed, k)) { // 後台改過的欄位：和表單上原本的值比，表單沒變就保留人工改的
        if (String(ed[k]) !== String(data[k])) diffs.push([k, ed[k], data[k], true]);
        return;
      }
      if (String(r[F[k]]) !== String(data[k])) diffs.push([k, r[F[k]], data[k]]);
    });
    if (!diffs.length) continue;
    plan.changes.push({ idx: idx, diffs: diffs, data: data });

    // 身分檢查：Email 變了，或時間往回跑（表單修改只會讓時間變晚）→ 很可能是有人排序或刪除了列
    var oldE = normEmail_(r[F.rawEmail]);
    var newE = normEmail_(data.rawEmail);
    var timeBack = cols.formTime && r[F.formTime] && data.formTime && String(data.formTime) < String(r[F.formTime]);
    if (oldE !== newE || timeBack) {
      plan.identity.push({
        orderId: r[F.orderId], row: rowNo,
        oldEmail: r[F.rawEmail], newEmail: data.rawEmail,
        oldTime: r[F.formTime], newTime: data.formTime,
        oldName: r[F.name], newName: data.name,
      });
    }
  }
  Object.keys(existing).forEach(function (rowNo) {
    if (Number(rowNo) > lastSourceRow) {
      var i = existing[rowNo];
      if (t.rows[i][F.sourceMissing] !== '是') plan.missing.push(i);
    }
  });

  // ---- 安全檢查：有疑慮就整個產品都不寫入 ----
  var problems = [];
  var unaccepted = plan.identity.filter(function (x) { return ctx.accept.indexOf(x.orderId) < 0; });
  if (unaccepted.length) {
    rep.identity = unaccepted;
    problems.push(unaccepted.length + ' 筆訂單的 Email 或時間和原本不同，可能有人排序、刪除或插入了回應表的列（' +
      unaccepted.slice(0, 5).map(function (x) { return x.orderId; }).join('、') + (unaccepted.length > 5 ? '…' : '') + '）');
  }
  var changeLimit = Math.max(10, Math.ceil(knownCount * 0.05));
  if (plan.changes.length > changeLimit && !ctx.force) {
    problems.push('一次有 ' + plan.changes.length + ' 筆內容變動，超過安全上限 ' + changeLimit + ' 筆');
  }
  if (plan.missing.length && !ctx.force) {
    problems.push(plan.missing.length + ' 筆已匯入的訂單在回應表中消失了');
  }
  if (problems.length) {
    rep.blocked = true;
    rep.canForce = !unaccepted.length;
    rep.message = '已暫停同步這個產品，沒有寫入任何資料。' + problems.join('；') + '。';
    rep.changed = plan.changes.length;
    rep.missing = plan.missing.length;
    rep.added = plan.adds.length;
    return rep;
  }

  // ---- 套用 ----
  var now = ctx.now;
  var user = ctx.user;
  var n = ORDER_FIELDS.length;

  plan.adds.sort(function (a, b) { return a.row - b.row; });
  var addedIds = [];
  plan.adds.forEach(function (a) {
    var id = src.code + '-' + pad_(a.row - 1, 4);
    if (t.byId[id] !== undefined) throw userErr_('SCHEMA', '訂單編號 ' + id + ' 已存在但對應不到來源列，請聯絡維護者');
    var row = [];
    for (var c = 0; c < n; c++) row.push('');
    row[F.orderId] = id;
    row[F.product] = src.code;
    row[F.productName] = src.name;
    row[F.sourceRow] = a.row;
    RAW_FIELDS.forEach(function (k) { row[F[k]] = a.data[k]; });
    row[F.email] = a.data.rawEmail;
    row[F.payWay] = src.payWay;
    row[F.payStatus] = initialPayStatus_(a.data, src.payWay);
    row[F.shipStatus] = SHIP_STATUS[0];
    row[F.amountCheck] = checkOf_(a.data, src.payWay);
    row[F.importedAt] = now;
    row[F.updatedAt] = now;
    row[F.updatedBy] = user;
    row[F.version] = 1;
    t.rows.push(row);
    var i = t.rows.length - 1;
    t.byId[id] = i;
    ctx.touched[i] = 1;
    addedIds.push(id);
  });
  if (addedIds.length) {
    ctx.logs.push([now, user, '同步新增', '', '', '',
      src.name + ' 新增 ' + addedIds.length + ' 筆（' + addedIds[0] + (addedIds.length > 1 ? ' ～ ' + addedIds[addedIds.length - 1] : '') + '）']);
  }

  plan.changes.forEach(function (ch) {
    var r = t.rows[ch.idx];
    var oldRawNorm = normEmail_(r[F.rawEmail]);
    var ed = editedOf_(r);
    if (codLocked_(r)) { // 取貨金額已經交給好賣+：表單再怎麼改，系統也要和包裹上收的一樣。當成「保留人工修改」，並提醒團主
      ch.diffs.forEach(function (d) { if (['variant', 'qty', 'amount', 'expected'].indexOf(d[0]) >= 0) d[3] = true; });
    }
    ch.diffs.forEach(function (d) {
      if (d[3]) { // 後台改過、消費者又改了表單：不蓋掉人工改的，只更新「表單上的值」並提醒團主
        ctx.logs.push([now, user, '同步：表單有改，保留人工修改', r[F.orderId], FIELD_LABEL[d[0]], '表單：' + d[1], '表單：' + d[2]]);
        if (String(r[F[d[0]]]) === String(d[2])) delete ed[d[0]]; else ed[d[0]] = String(d[2]);
        return;
      }
      ctx.logs.push([now, user, '同步：表單內容變動', r[F.orderId], FIELD_LABEL[d[0]], String(d[1]), String(d[2])]);
      r[F[d[0]]] = d[2];
    });
    r[F.edited] = Object.keys(ed).length ? JSON.stringify(ed) : '';
    // 查詢Email 若沒被後台改過，就跟著表單更新
    if (normEmail_(r[F.email]) === oldRawNorm && normEmail_(r[F.rawEmail]) !== oldRawNorm) {
      ctx.logs.push([now, user, '同步：表單內容變動', r[F.orderId], FIELD_LABEL.email, r[F.email], r[F.rawEmail]]);
      r[F.email] = r[F.rawEmail];
    }
    r[F.amountCheck] = checkOf_({ expected: r[F.expected], amount: r[F.amount], payAmount: r[F.payAmount] }, r[F.payWay]);
    r[F.changed] = '是';
    bumpRow_(r, now, user);
    ctx.touched[ch.idx] = 1;
  });

  plan.missing.forEach(function (i) {
    var r = t.rows[i];
    r[F.sourceMissing] = '是';
    r[F.changed] = '是';
    ctx.logs.push([now, user, '同步：來源已消失', r[F.orderId], FIELD_LABEL.sourceMissing, '', '是']);
    bumpRow_(r, now, user);
    ctx.touched[i] = 1;
  });

  plan.restored.forEach(function (i) {
    var r = t.rows[i];
    r[F.sourceMissing] = '';
    ctx.logs.push([now, user, '同步：來源恢復', r[F.orderId], FIELD_LABEL.sourceMissing, '是', '']);
    bumpRow_(r, now, user);
    ctx.touched[i] = 1;
  });

  rep.ok = true;
  rep.added = plan.adds.length;
  rep.changed = plan.changes.length;
  rep.missing = plan.missing.length;
  rep.restored = plan.restored.length;
  rep.identity = [];
  return rep;
}

/**
 * 已經進來的訂單要用哪個「匯款加減」。收款方式和「產品來源」現在的一樣就用現在的；
 * 不一樣（中途換了收款方式）代表現在的加減是給另一種訂單用的，要用這筆原本的（應收 − 訂購金額，看表單上的值）。
 * null＝這筆原本就算不出金額，不要猜
 */
function rowAdjust_(src, r) {
  if (String(r[F.payWay]) === src.payWay) return src.adjust;
  var ed = editedOf_(r);
  var v = ['expected', 'amount'].map(function (k) { return String(has_(ed, k) ? ed[k] : r[F[k]]); });
  return v[0] === '' || v[1] === '' ? null : Number(v[0]) - Number(v[1]);
}

/** 找表單欄位：先找完全一樣的標題，找不到再找「開頭一樣」且只有一個的標題 */
function findCol_(header, n, srcName) {
  var idx = header.indexOf(n);
  if (idx >= 0) return idx;
  var squash = function (x) { return String(x).replace(/\s+/g, ''); };
  var want = squash(n);
  var hits = [];
  header.forEach(function (h, i) { if (want && squash(h).indexOf(want) === 0) hits.push(i); });
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) throw userErr_('CONFIG', '「' + srcName + '」有 ' + hits.length + ' 個欄位都是「' + n + '」開頭，請在「產品來源」多打幾個字');
  throw userErr_('CONFIG', '「' + srcName + '」的回應表找不到欄位「' + n + '」，請到「產品來源」更新欄位標題');
}

function bumpRow_(r, now, user) {
  r[F.version] = Number(r[F.version] || 0) + 1;
  r[F.updatedAt] = now;
  r[F.updatedBy] = user;
}

function extractRaw_(cols, header, vals, disp, adjust, payWay) {
  var d = {};
  var raw = {};
  RAW_FIELDS.forEach(function (k) {
    var idxs = cols[k];
    if (!idxs) { d[k] = ''; return; }
    if (k === 'formTime') {
      var v = vals[idxs[0]];
      d[k] = v instanceof Date && !isNaN(v.getTime()) ? fmtTime_(v) : parseFormTime_(disp[idxs[0]]);
      return;
    }
    var parts = idxs.map(function (c) {
      return { h: header[c], v: toHalf_(String(disp[c])).trim(), n: typeof vals[c] === 'number', priced: (cols.amount || []).indexOf(c) >= 0 };
    }).filter(function (p) { return p.v !== ''; });
    raw[k] = parts.map(function (p) { return p.v; }).join(' ');
    switch (k) {
      case 'qty':
        d[k] = parts.length ? parts.reduce(function (t, p) { return t + qtyOf_(p.v, unitPrice_(p.h)); }, 0) : '';
        break;
      case 'amount':
        d[k] = parts.length ? parts.reduce(function (t, p) {
          var unit = unitPrice_(p.h);
          if (unit) return t + qtyOf_(p.v, unit) * unit; // 例：標題「訂購數量（1組5張$150）」、填「2組」→ 300
          return t + (isPlainNum_(p.v) ? parseNum_(p.v) : splitOpts_(p.v).reduce(function (s2, o) { return s2 + lastNum_(o); }, 0));
        }, 0) : '';
        break;
      case 'payAmount':
        d[k] = parts.length ? parsePay_(raw[k]) : '';
        break;
      case 'variant':
        d[k] = parts.map(function (p) {
          if (unitPrice_(p.h)) return ''; // 「填組數」的題目是數量，不是款式
          if (isPlainNum_(p.v)) return p.v === '0' ? '' : p.h + '：' + p.v; // 每個款式一題填數量
          return p.priced ? splitOpts_(p.v).map(stripPrice_).join('、') : p.v; // 有價格的選項才拿掉價格
        }).filter(String).join('・');
        break;
      case 'rawEmail':
        d[k] = parts.length ? parts[0].v.replace(/\s+/g, '').toLowerCase() : '';
        break;
      case 'phone':
        d[k] = normPhone_(parts.map(function (p) { return p.v; }).join(''));
        break;
      case 'payLast5':
        d[k] = parts.length ? parseLast5_(parts[0].v, parts[0].n) : '';
        break;
      case 'buyerNote':
        d[k] = raw[k].slice(0, 500);
        break;
      default:
        d[k] = raw[k];
    }
  });
  // 數量看不懂（例：填「看照片」）→ 數量和金額留空，提醒團主，不要算出 0 元或負的應匯金額
  var notes = [];
  if (raw.qty && !d.qty) {
    d.qty = '';
    if (cols.amount && String(cols.amount) === String(cols.qty)) d.amount = '';
    notes.push('數量填「' + raw.qty.slice(0, 40) + '」');
  }
  if (payWay === PAY_COD) {
    var c = codAmount_(cols, header, disp, d.qty);
    d.amount = c.amount;
    if (c.why && !notes.length) notes.push(c.why);
  }
  // 應匯金額 = 訂購金額 + 匯款加減
  d.expected = d.amount === '' || adjust === null ? '' : d.amount + (adjust || 0);
  // 消費者填得不標準時，保留原文給團主看
  if (raw.payAmount && !/^\d+$/.test(raw.payAmount)) notes.push('匯款金額填「' + raw.payAmount + '」');
  if (raw.payLast5 && !/^\d{1,5}$/.test(raw.payLast5)) notes.push('末五碼填「' + raw.payLast5 + '」');
  d.payRaw = notes.join('；').slice(0, 300);
  return d;
}

/**
 * 取貨付款的訂購金額：沒有人會再對帳，系統算多少取貨時就收多少。所以算得很確定才給數字，不確定就留空白，請團主改單。
 * 「款式：藍色 $450」和「數量：2」分成兩題 → 900（匯款的團照舊，因為客人自己會算、團主會對帳）。
 */
function codAmount_(cols, header, disp, qty) {
  var read = function (list) { return (list || []).map(function (i) { return { h: header[i], v: zhNum_(toHalf_(String(disp[i])).trim()), raw: String(disp[i]).trim().slice(0, 40) }; }).filter(function (p) { return p.v !== ''; }); };
  var clear = function (v) { return /^\d+\s*(組|個|張|條|份|套|盒|包|件)?(\s*\d+\s*(個|張|條))?$/.test(v); }; // 「2」「2 個」「1組5張」；「2個藍1個橘」不算
  var sum = 0, picked = 0, why = '';
  read(cols.amount).forEach(function (p) {
    var unit = unitPrice_(p.h);
    if (unit) {
      if (!codPrice_(p.h)) why = '題目「' + p.h.slice(0, 40) + '」不只一個價錢';
      else if (clear(p.v)) sum += qtyOf_(p.v, unit) * unit; else why = '數量填「' + p.raw + '」';
    } else if (isPlainNum_(p.v)) {
      why = '金額題填「' + p.raw + '」，看不出單價'; // 客人自己打的數字，或題目對錯了
    } else {
      splitOpts_(p.v).forEach(function (o) { var n = codPrice_(o); if (!n) why = '「' + p.raw + '」看不出價錢'; sum += n; picked++; });
    }
  });
  if (!why && picked && cols.qty && String(cols.qty) !== String(cols.amount)) {
    var qs = read(cols.qty);
    // 看到的數字加起來要和系統算的數量一樣（例：「2件」「2組5張」系統會算成 1）
    var said = qs.reduce(function (n, p) { return n + (parseInt(p.v, 10) || 0); }, 0);
    if (!(qty > 0) || said !== qty || !qs.every(function (p) { return clear(p.v); })) why = '數量' + (qs.length ? '填「' + qs.map(function (p) { return p.raw; }).join(' ') + '」' : '沒填');
    else if (qty > 1 && picked > 1) why = '選了 ' + picked + ' 款、數量填 ' + qty + '，看不出每款幾個';
    else sum *= qty;
  }
  return why || !sum ? { amount: '', why: why } : { amount: sum, why: '' };
}
/** 文字裡的價錢：「藍色 $450（限量 30）」「藍色 450元」→ 450。一定要有 $ 或「元」：「尺寸 30」的 30 不是價錢。沒有、或有兩個不一樣的（原價、特價）→ 0，不要猜 */
function codPrice_(o) {
  var s = toHalf_(String(o)).replace(/,/g, '').trim();
  var m = (s.match(/\$\s*\d+/g) || s.match(/\d+\s*元/g) || []).map(function (x) { return Number(x.replace(/\D/g, '')); });
  return m.length && m.every(function (n) { return n === m[0]; }) ? m[0] : 0;
}

/** 題目標題裡寫的單價，例：「訂購數量（1組5張$150）請填組數」→ 150 */
function unitPrice_(h) { var m = toHalf_(h).replace(/,/g, '').match(/\$\s*(\d+)/); return m ? Number(m[1]) : 0; }
/** 「2」「2組」「1組5張」（標題有單價時取第一個數字）→ 組數；選項文字 → 選了幾個 */
function qtyOf_(v, unit) {
  v = zhNum_(String(v));
  if (isPlainNum_(v)) return parseNum_(v);
  if (unit || /^\d+\s*(組|個|張|條|份|套|盒|包)\s*$/.test(v)) { var m = v.match(/\d+/); return m ? Number(m[0]) : 0; }
  return splitOpts_(v).length;
}
/** 「兩組」「十二組」→「2組」「12組」 */
function zhNum_(v) {
  var D = { 零: 0, 〇: 0, 一: 1, 壹: 1, 二: 2, 兩: 2, 貳: 2, 三: 3, 參: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  return v.replace(/[零〇一壹二兩貳三參四五六七八九十]+/g, function (w) {
    if (w.indexOf('十') < 0) return w.split('').map(function (c) { return D[c]; }).join('');
    var p = w.split('十');
    return String((p[0] ? D[p[0]] || 0 : 1) * 10 + (p[1] ? D[p[1]] || 0 : 0));
  });
}

function isPlainNum_(v) { return /^\$?\s*\d+(\.\d+)?\s*元?$/.test(String(v).replace(/,/g, '')); }
/** Google 表單核取方塊的多個答案用「, 」分隔 */
function splitOpts_(v) { return String(v).split(/,\s+/).map(function (x) { return x.trim(); }).filter(String); }
function lastNum_(o) { var m = String(o).replace(/,/g, '').match(/(\d+)(?!.*\d)/); return m ? Number(m[1]) : 0; }
function stripPrice_(o) { var x = String(o).replace(/\s*\$?\s*\d+\s*元?\s*$/, '').trim(); return x || String(o); }

/** 「450+5-21=434」→ 434；「434+900,共匯款兩次」→ 1334；「$450」→ 450 */
function parsePay_(s) {
  s = toHalf_(s).replace(/[,，]/g, '');
  if (s.indexOf('=') >= 0) s = s.slice(s.lastIndexOf('=') + 1);
  s = s.replace(/[（(][^）)]*[）)]/g, ' '); // 括號裡是說明文字，例：305(忘記扣21元)
  s = s.replace(/[x×X＊]/g, '*').replace(/[^\d+\-*]/g, ' ');
  // 先乘後加：「150*2+5-21」→ 300+5-21
  var terms = s.match(/[+\-]?\s*\d+(\s*\*\s*\d+)*/g);
  if (!terms) return '';
  return terms.reduce(function (t, x) {
    var sign = /^\s*-/.test(x) ? -1 : 1;
    return t + sign * x.replace(/[+\-\s]/g, '').split('*').reduce(function (a, b) { return a * Number(b); }, 1);
  }, 0);
}

/** 末五碼：抓出 5 位數字（多筆用 / 分開）；試算表把 01234 變成數字 1234 時補回 0 */
function parseLast5_(v, isNum) {
  var s = toHalf_(v).replace(/\s+/g, '');
  if (isNum && /^\d{1,5}$/.test(s)) return pad_(s, 5);
  var runs = s.match(/\d+/g) || [];
  var five = runs.filter(function (x) { return x.length === 5; });
  if (five.length) return five.filter(function (x, i) { return five.indexOf(x) === i; }).join('/');
  if (/^\d{1,4}$/.test(s)) return pad_(s, 5);
  return s.slice(0, 40);
}

/** 試算表顯示的「2026/12/13 上午 10:01:00」→ 2026-12-13 10:01:00（用來比對時間先後） */
function parseFormTime_(s) {
  s = String(s || '').trim();
  var m = s.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})\s*(上午|下午)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return s;
  var h = Number(m[5]);
  if (m[4] === '下午' && h < 12) h += 12;
  if (m[4] === '上午' && h === 12) h = 0;
  return m[1] + '-' + pad_(m[2], 2) + '-' + pad_(m[3], 2) + ' ' + pad_(h, 2) + ':' + m[6] + ':' + (m[7] || '00');
}

function initialPayStatus_(d, payWay) {
  if (payWay === PAY_COD) return '下單成功'; // 取貨時才付錢，不用對帳
  var hasPay = String(d.payLast5 || '') !== '' || (d.payAmount !== '' && d.payAmount !== undefined);
  // 金額對不上也先是「待對帳」：消費者自己算的數字常有誤，團主看過銀行入帳再決定（後台會標出對不上的）
  return hasPay ? '待對帳' : '未匯款';
}

function checkOf_(d, payWay) {
  if (payWay === PAY_COD) return PAY_COD; // 沒有先匯款，沒有金額可以比
  return amountCheck_(d.expected !== '' && d.expected !== undefined ? d.expected : d.amount, d.payAmount);
}

function amountCheck_(amount, payAmount) {
  if (payAmount === '' || payAmount === null || payAmount === undefined) return '未填';
  if (amount === '' || amount === null || amount === undefined) return '無應付金額';
  var diff = Number(payAmount) - Number(amount);
  if (diff === 0) return '相符';
  return '不符（' + (diff > 0 ? '多 ' : '少 ') + Math.abs(diff) + '）';
}

// ============================================================
// 讀寫「訂單」工作表
// ============================================================

function checkOrderHeader_(sh) {
  var n = ORDER_FIELDS.length;
  if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  var header = sh.getRange(1, 1, 1, n).getValues()[0];
  ORDER_FIELDS.forEach(function (f, i) {
    if (ADDED_FIELDS[f[0]] && String(header[i]).trim() === '') {
      sh.getRange(1, i + 1).setValue(f[1]);
      header[i] = f[1];
    }
    if (String(header[i]).trim() !== f[1]) {
      throw userErr_('SCHEMA', '「訂單」工作表的欄位被改動了（第 ' + (i + 1) + ' 欄應該是「' + f[1] + '」），為避免資料錯亂已停止。');
    }
  });
}

function normOrderRow_(r) {
  for (var c = 0; c < ORDER_FIELDS.length; c++) {
    var k = ORDER_FIELDS[c][0];
    var v = r[c];
    if (NUM_FIELDS[k]) r[c] = (v === '' || v === null) ? '' : Number(v);
    else r[c] = v instanceof Date ? fmtTime_(v) : String(v === null ? '' : v);
  }
  return r;
}

function readOrders_() {
  var sh = sheet_(SHEETS.ORDERS);
  var n = ORDER_FIELDS.length;
  checkOrderHeader_(sh);
  var last = sh.getLastRow();
  var rows = last > 1 ? sh.getRange(2, 1, last - 1, n).getValues() : [];
  var byId = {};
  rows.forEach(function (r, i) {
    normOrderRow_(r);
    var id = r[F.orderId];
    if (id) {
      if (byId[id] !== undefined) throw userErr_('SCHEMA', '「訂單」工作表中訂單編號重複：' + id);
      byId[id] = i;
    }
  });
  return { sh: sh, rows: rows, byId: byId };
}

/**
 * 只讀這幾筆訂單（團主改一兩筆狀態時用，不用讀整張表）。
 * 先讀「訂單編號」一欄找到列，再只讀那幾列。rows 是稀疏的，寫回要用 writeOrderRows_。
 */
function readOrdersFor_(ids, mates) { // mates：和它合成一包的也一起讀
  var sh = sheet_(SHEETS.ORDERS);
  var n = ORDER_FIELDS.length;
  checkOrderHeader_(sh);
  var last = sh.getLastRow();
  var col = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues() : [];
  var want = {};
  ids.forEach(function (id) { want[id] = true; });
  var rows = {};
  var byId = {};
  col.forEach(function (r, i) {
    var id = String(r[0] === null ? '' : r[0]);
    if (!want[id]) return;
    if (byId[id] !== undefined) throw userErr_('SCHEMA', '「訂單」工作表中訂單編號重複：' + id);
    byId[id] = i;
  });
  var read = function (i) { rows[i] = normOrderRow_(sh.getRange(i + 2, 1, 1, n).getValues()[0]); };
  Object.keys(byId).forEach(function (id) { read(byId[id]); });
  if (mates) {
    var more = {};
    Object.keys(rows).forEach(function (i) { joinIds_(rows[i]).forEach(function (id) { if (byId[id] === undefined) more[id] = 1; }); });
    if (Object.keys(more).length) col.forEach(function (r, i) { if (more[String(r[0])]) { byId[String(r[0])] = i; read(i); } });
  }
  return { sh: sh, rows: rows, byId: byId, partial: true };
}

/** 一列一列寫回（只寫有改的那幾列） */
function writeOrderRows_(t, touched) {
  Object.keys(touched).forEach(function (k) {
    var i = Number(k);
    t.sh.getRange(i + 2, 1, 1, ORDER_FIELDS.length).setValues([safeRow_(t.rows[i])]);
  });
}

function writeOrders_(t, touched) {
  var idx = Object.keys(touched).map(Number).sort(function (a, b) { return a - b; });
  if (!idx.length) return;
  var lo = idx[0], hi = idx[idx.length - 1];
  var block = t.rows.slice(lo, hi + 1).map(safeRow_);
  ensureRows_(t.sh, hi + 2);
  t.sh.getRange(lo + 2, 1, block.length, ORDER_FIELDS.length).setValues(block);
}

function appendLog_(entries) {
  if (!entries.length) return;
  var sh = sheet_(SHEETS.LOG);
  var start = sh.getLastRow() + 1;
  ensureRows_(sh, start + entries.length - 1);
  var n = LOG_HEAD.length;
  if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  var head = sh.getRange(1, 1, 1, n).getValues()[0];
  if (String(head[n - 1]) === '') sh.getRange(1, 8, 1, n - 7).setValues([LOG_HEAD.slice(7)]);
  var roles = {}; // 當時的身分一起記下來，之後名單改了也查得到
  sh.getRange(start, 1, entries.length, n).setValues(entries.map(function (e) {
    var r = e.slice(0, 8);
    while (r.length < 8) r.push('');
    if (!has_(roles, r[1])) roles[r[1]] = roleText_(r[1]);
    return safeRow_(r.concat(roles[r[1]]));
  }));
}

function ensureRows_(sh, lastNeeded) {
  var max = sh.getMaxRows();
  if (lastNeeded > max) sh.insertRowsAfter(max, lastNeeded - max + 100);
}

// 所有文字前面加 '，試算表就一定當成純文字（保留電話開頭的 0，也防止公式注入）
function safeRow_(r) { return r.map(safeCell_); }
function safeCell_(v) {
  if (typeof v === 'number') return v;
  if (v === null || v === undefined) return '';
  v = String(v);
  return v === '' ? '' : "'" + v;
}

// ============================================================
// 設定、產品來源
// ============================================================

/** 只接受 https:// 開頭的網址（試算表裡直接打的也一樣），其他一律當成沒填 */
function safeUrl_(v) {
  var u = String(v || '').trim();
  return /^https:\/\/[^\s<>"']+$/.test(u) && u.length <= 500 ? u : '';
}

// 產品代碼只能是 1 個英文字母：訂單編號（A-0001）、批次編號（A1）、好賣+檔案都靠它對。所有地方都看這一個規則
var CODE_RE = /^[A-Z]$/;
/** 代碼為什麼不能用（空字串＝可以） */
function codeBad_(code) {
  return CODE_RE.test(code) ? '' : '產品代碼「' + code + '」不能用，要剛好是 1 個英文字母（A～Z，半形）。請到「產品來源」換一個還沒用過的字母';
}
/** 「啟用」欄：填「否」「停用」才是停用，空白＝啟用 */
function isOn_(v) { return !/^(否|n|no|false|0|停用)$/i.test(String(v).trim()); }

function readSources_() {
  var sh = sheet_(SHEETS.SOURCES);
  var v = sh.getDataRange().getValues();
  if (!v.length) throw userErr_('SETUP', '「產品來源」工作表是空的');
  var head = v[0].map(function (h) { return String(h).trim(); });
  var col = {};
  head.forEach(function (h, i) { col[h] = i; });
  SOURCE_BASE_HEAD.forEach(function (h) {
    if (col[h] === undefined) throw userErr_('SETUP', '「產品來源」缺少欄位「' + h + '」');
  });
  var seen = {};
  return v.slice(1).filter(function (r) { return String(r[col['產品代碼']]).trim(); }).map(function (r) {
    var code = String(r[col['產品代碼']]).trim().toUpperCase();
    var bad = codeBad_(code); // 只停這一團，不影響別團；訂單已經進來的仍然看得到、可以取消
    if (seen[code] && !bad) throw userErr_('SETUP', '產品代碼重複：' + code);
    seen[code] = 1;
    var map = {};
    MAP_COLS.forEach(function (m) {
      map[m[0]] = col[m[1]] === undefined ? '' : String(r[col[m[1]]] || '').trim();
    });
    return {
      code: code,
      codeBad: bad,
      name: String(r[col['產品名稱']]).trim() || code,
      ref: String(r[col['回應試算表ID或網址']]).trim(),
      sheetName: String(r[col['工作表名稱']]).trim(),
      enabled: isOn_(r[col['啟用']]),
      haomaiUrl: safeUrl_(r[col['好賣+連結']]),
      adjust: bad ? 0 : parseAdjust_(r[col['匯款加減']]), // 代碼不能用的不會同步，加減填錯也不要擋到別團
      payWay: payWayOf_(col[SOURCE_PAY_HEAD] === undefined ? '' : r[col[SOURCE_PAY_HEAD]]) || '',
      payWayNone: col[SOURCE_PAY_HEAD] === undefined ? '找不到「收款方式」這一欄（標題要剛好是這四個字）' : String(r[col[SOURCE_PAY_HEAD]]).trim() ? '' : '的「收款方式」是空白',
      payWayBad: payWayOf_(col[SOURCE_PAY_HEAD] === undefined ? '' : r[col[SOURCE_PAY_HEAD]]) === null ? '「產品來源」' + code + ' 的「收款方式」只能填「取貨付款」，或留空白（先匯款）' : '',
      map: map,
    };
  });
}

/** 「收款方式」：空白、匯款 → ''（先匯款）；取貨付款 → 取貨付款；其他字看不懂 → null（這一團先不同步，不可以默默當成匯款） */
function payWayOf_(v) {
  var s = toHalf_(String(v === null || v === undefined ? '' : v)).replace(/\s+/g, '');
  return s === '' || s === '匯款' ? '' : s === PAY_COD ? PAY_COD : null;
}
/** 取貨付款的團設定有沒有問題（空字串＝沒有）。有問題就整團不同步，免得少收錢 */
function codSourceProblem_(src, header) {
  if (src.payWayBad) return src.payWayBad;
  var set = MAP_COLS.filter(function (m) { return ['payLast5', 'payAmount', 'payTime'].indexOf(m[0]) >= 0 && src.map[m[0]]; });
  if (src.payWay !== PAY_COD) { // 表單完全沒有匯款題目，又沒寫收款方式：多半是取貨付款忘了填。先停下來，不然會叫客人去匯款，而且訂單進來後就改不回來
    return !set.length && src.payWayNone && !header.some(function (h) { return /五碼|5\s*碼|匯款|轉帳/.test(toHalf_(h)); })
      ? '「' + src.name + '」的表單沒有匯款題目，但「產品來源」' + src.payWayNone + '。取貨付款的團請填「取貨付款」；真的要先匯款請填「匯款」' : '';
  }
  var name = '「' + src.name + '」是取貨付款，';
  if (set.length) return name + '「產品來源」的「' + set[0][1] + '」要留空白';
  if (header.some(function (h) { return /五碼|5\s*碼/.test(toHalf_(h)); })) return name + '表單不能有「末五碼」題目，請把那一題刪掉（回應試算表的那一欄也要刪）';
  if (src.adjust < 0) return name + '「匯款加減」不能是負的（現在是 ' + src.adjust + '），會少收錢。包材 5 元請填 +5';
  return '';
}

/** 「+5-21」→ -16；空白 → 0 */
function parseAdjust_(v) {
  var s = toHalf_(String(v === null || v === undefined ? '' : v)).replace(/\s+/g, '');
  if (!s) return 0;
  if (!/^[+\-]?\d+([+\-]\d+)*$/.test(s)) throw userErr_('SETUP', '「產品來源」的匯款加減要像 +5-21 這樣填：' + s);
  return (s.match(/[+\-]?\d+/g) || []).reduce(function (t, x) { return t + Number(x); }, 0);
}

function readSettings_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('settings');
  if (hit) return JSON.parse(hit);
  var range = sheet_(SHEETS.SETTINGS).getDataRange();
  var v = range.getValues(), shown = range.getDisplayValues();
  var gate = {};
  GATE_ROWS.forEach(function (r) { gate[r[0]] = 1; });
  var s = {};
  for (var i = 1; i < v.length; i++) {
    var k = String(v[i][0]).trim();
    if (k) s[k] = has_(gate, k) ? gateCell_(k, v[i][1], shown[i][1]) : String(v[i][1] === null ? '' : v[i][1]).trim();
  }
  cache.put('settings', JSON.stringify(s), 120);
  return s;
}

function getSetting_(k) { return readSettings_()[k] || ''; }

/** 客人有問題找誰：「設定」的「聯絡方式」填信箱就寄信，填別的就照寫。和 common.js 的 askAdmin 一樣 */
function askAdmin_() {
  var c = String(getSetting_('聯絡方式')).trim();
  var m = c.match(/[^\s@：:（(]+@[^\s@]+\.[A-Za-z]{2,}/);
  return m ? '寄信給系統管理者 ' + m[0] : '聯絡系統管理者' + (c ? '（' + c + '）' : '');
}
function publicSettings_() {
  var s = readSettings_();
  return {
    title: s['系統名稱'] || '團購訂單查詢', notice: s['公告'] || '', contact: s['聯絡方式'] || '',
    hmItem: hmAmount_(s['好賣+商品金額'], HM_ITEM_DEFAULT), hmShip: hmAmount_(s['好賣+運費'], HM_SHIP_DEFAULT),
    // 團主自己錄的教學影片（YouTube／Google 雲端硬碟連結），沒填就不顯示按鈕
    hmVideoUp: safeUrl_(s['好賣+上傳教學影片']), hmVideoNo: safeUrl_(s['好賣+寄件編號教學影片']),
  };
}

/** 設定表裡的金額：沒有這一列、空白或不是數字就用預設值 */
function hmAmount_(v, dflt) {
  var t = toHalf_(String(v == null ? '' : v)).replace(/[^\d.]/g, '');
  var n = Number(t);
  return t !== '' && isFinite(n) ? n : dflt; // 先看 t：Number('') 是 0，會把「沒填」當成 0 元
}

function getDataVersion_() {
  return PropertiesService.getScriptProperties().getProperty('DATA_VERSION') || '0';
}
function bumpDataVersion_() {
  PropertiesService.getScriptProperties().setProperty('DATA_VERSION', String(Date.now()));
}

// ============================================================
// 工具
// ============================================================

function ss_() {
  var id = PropertiesService.getScriptProperties().getProperty('SS_ID');
  if (!id) return SpreadsheetApp.getActiveSpreadsheet();
  try {
    return SpreadsheetApp.openById(id);
  } catch (e) {
    console.error('打不開總表：' + e);
    throw userErr_('MASTER', '系統維護中，請稍後再試'); // 消費者也會看到這句；後台另外寫怎麼處理
  }
}

function sheet_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw userErr_('SETUP', '找不到工作表「' + name + '」，請先執行 setup()');
  return sh;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) throw userErr_('BUSY', '系統正在處理其他操作，請稍後再試');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function userErr_(code, msg) {
  var e = new Error(msg);
  e.code = code;
  e.userMessage = msg;
  return e;
}

/** 全形英數轉半形 */
function toHalf_(s) {
  return String(s || '')
    .replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
    .replace(/　/g, ' ');
}

/** Email 比對用：小寫、Gmail 忽略點和 + 後綴 */
function normEmail_(e) {
  e = toHalf_(e).replace(/\s+/g, '').toLowerCase();
  var m = e.match(/^([^@]+)@(gmail\.com|googlemail\.com)$/);
  if (m) return m[1].split('+')[0].replace(/\./g, '') + '@gmail.com';
  return e;
}

function normPhone_(p) {
  var d = toHalf_(p).replace(/\D/g, '');
  if (d.indexOf('886') === 0 && d.length === 12) d = '0' + d.slice(3);
  if (d.length === 9 && d.charAt(0) === '9') d = '0' + d;
  return d;
}

function parseNum_(s) {
  s = toHalf_(s).replace(/[,，\s]/g, '');
  var m = s.match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : '';
}

function extractId_(ref) {
  ref = String(ref || '').trim();
  if (!ref) return '';
  var m = ref.match(/\/d\/([a-zA-Z0-9_-]{20,})/);
  if (m) return m[1];
  return /^[a-zA-Z0-9_-]{20,}$/.test(ref) ? ref : '';
}

function pad_(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
function padB64_(s) { while (s.length % 4) s += '='; return s; }
function fmtTime_(d) { return Utilities.formatDate(d, TZ, 'yyyy-MM-dd HH:mm:ss'); }
function nowStr_() { return fmtTime_(new Date()); }

/** 固定的 10 分鐘區段，例：tokfail_2995670（時間一到自動換新的區段，不會一直鎖住） */
function windowKey_(name) { return name + '_' + Math.floor(Date.now() / (WINDOW_MIN * 60000)); }

/** 加了祕密鹽的雜湊：電話只有 1 億種可能，單純 SHA-256 可以被暴力還原 */
function keyedHash_(s) {
  var props = PropertiesService.getScriptProperties();
  var salt = props.getProperty('HASH_SALT');
  if (!salt) { salt = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('HASH_SALT', salt); }
  return sha256_(salt + '|' + s);
}

function sha256_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { var v = (b + 256) % 256; return (v < 16 ? '0' : '') + v.toString(16); }).join('');
}

// ============================================================
// 清除測試團：整團從系統消失（訂單、留言、圖片、寄出日、批次、「產品來源」那一列）
// 只清產品名稱開頭是「【測試】」、而且已經停用的團；真的團不管怎樣都刪不到
// ============================================================

var TEST_RE = /^\s*【測試】/;
function isTestName_(n) { return TEST_RE.test(String(n)); }

/**
 * 清除過的測試團：[{ c 代碼, f 最早那筆的匯入時間, t 清除時間 }]，存在指令碼屬性。
 * 舊的備份裡還有這些單：比對時不算少、還原時不補回來，都靠這份名單。
 * 看名稱、代碼和時間，不只看編號：代碼之後給真的團用，真的單少了一樣會提醒。
 */
function cleared_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('TEST_CLEARED') || '[]'); } catch (e) { return []; }
}
function clearedOrder_(list, r) {
  return list.length > 0 && isTestName_(r[F.productName]) && list.some(function (x) { return x.c === String(r[F.product]) && String(r[F.importedAt]) <= x.t; });
}
/** 留言、圖片、紀錄只有訂單編號和時間：代碼一樣，而且在那一團開始到清除之間 */
function clearedLine_(list, id, time) {
  if (!list.length) return false;
  var c = String(id).replace(/-\d+$/, '');
  var t = time instanceof Date ? fmtTime_(time) : String(time);
  return list.some(function (x) { return x.c === c && t >= x.f && t <= x.t; });
}
/** 備份裡的訂單，去掉清除過的測試單 */
function bkAlive_(rows, list) {
  list = list || cleared_();
  return rows.filter(function (r) { return !clearedOrder_(list, r); });
}
/** 備份裡的留言（含標題列），去掉清除過的測試單的 */
function bkAliveMsgs_(data, list) {
  list = list || cleared_();
  return data.filter(function (r, i) { return i === 0 || !clearedLine_(list, r[1], r[0]); });
}

/** 「產品來源」每一列的代碼、名稱、有沒有啟用、是不是取貨付款。別列填錯也讀得到，所以不用 readSources_ */
function sourceLines_() {
  var v = sheet_(SHEETS.SOURCES).getDataRange().getValues();
  var head = v[0].map(function (h) { return String(h).trim(); });
  var c = head.indexOf('產品代碼'), n = head.indexOf('產品名稱'), on = head.indexOf('啟用'), pay = head.indexOf(SOURCE_PAY_HEAD);
  if (c < 0 || n < 0 || on < 0) throw userErr_('SETUP', '「產品來源」的標題列不完整');
  return v.slice(1).map(function (r, i) {
    return { row: i + 2, code: String(r[c]).trim().toUpperCase(), name: String(r[n]).trim(), on: isOn_(r[on]), cod: pay >= 0 && payWayOf_(r[pay]) === PAY_COD };
  }).filter(function (x) { return x.code; });
}

/** 名稱有「【測試】」的團。why＝為什麼還不能清（空字串＝可以清） */
function testGroups_(rows, lines) {
  var by = Object.create(null);
  var of = function (code) { return by[code] || (by[code] = { code: code, name: '', ids: [], real: 0, hm: 0, lines: [], from: '9' }); }; // from＝最早的匯入時間，'9'＝還沒有訂單
  rows.forEach(function (r) {
    if (!r[F.orderId]) return;
    var g = of(String(r[F.product]));
    if (!isTestName_(r[F.productName])) { g.real++; return; }
    g.ids.push(String(r[F.orderId]));
    g.name = String(r[F.productName]).trim();
    if (String(r[F.importedAt]) < g.from) g.from = String(r[F.importedAt]);
    if (r[F.shipStatus] === '已匯入好賣+' && r[F.payStatus] !== '已取消' && r[F.payStatus] !== '已退款') g.hm++;
  });
  lines.forEach(function (x) { of(x.code).lines.push(x); });
  return Object.keys(by).map(function (k) { return by[k]; }).filter(function (g) {
    return g.ids.length || g.lines.some(function (x) { return isTestName_(x.name); });
  }).map(function (g) {
    var named = g.lines.filter(function (x) { return !isTestName_(x.name); })[0];
    if (!g.name) g.name = g.lines[0].name;
    g.why = !g.code ? '訂單沒有產品代碼，不能清除'
      : g.real ? '代碼 ' + g.code + ' 裡有 ' + g.real + ' 筆的產品名稱開頭不是「【測試】」，可能是真的訂單，不能清除'
        : named ? '「產品來源」的代碼 ' + g.code + ' 現在是「' + (named.name || '沒有名稱') + '」，開頭不是「【測試】」，不能清除'
          : g.lines.some(function (x) { return x.on; }) ? '還在啟用中。先到「產品來源」把代碼 ' + g.code + ' 的「啟用」改成「否」，再回來清除' : '';
    return g;
  });
}

/** 只有系統管理者能用（團主也不行）：刪了就補不回來 */
function needSysadmin_(user) {
  if (!isSysadmin_(user)) throw userErr_('FORBIDDEN', '只有系統管理者可以清除測試團');
}

/** 這一團的留言在第幾列 */
function testLines_(sh, col, ids, list) {
  var last = sh ? sh.getLastRow() : 0;
  var want = {};
  ids.forEach(function (id) { want[id] = 1; });
  var out = [];
  if (last > 1) sh.getRange(2, 1, last - 1, 3).getValues().forEach(function (r, i) {
    var id = String(r[col.id]);
    if (has_(want, id) && clearedLine_(list, id, r[col.t])) out.push(i + 2);
  });
  return out;
}
var MSG_COL = { t: 0, id: 1 };
var IMG_COL = { t: 2, id: 1 };

function apiTestGroups_(user) {
  needSysadmin_(user);
  var msgs = ss_().getSheetByName(SHEETS.MSG);
  var now = nowStr_();
  return {
    ok: true,
    groups: testGroups_(readOrders_().rows, sourceLines_()).map(function (g) {
      return { code: g.code, name: g.name, n: g.ids.length, first: g.ids[0] || '', last: g.ids[g.ids.length - 1] || '', hm: g.hm,
        msgs: testLines_(msgs, MSG_COL, g.ids, [{ c: g.code, f: g.from, t: now }]).length, source: g.lines.length, why: g.why };
    }),
  };
}

/**
 * 刪掉這幾列（由小到大）；從下面刪上來，上面的列號才不會跑掉。
 * ok(那一列的內容)：刪之前再看一次是不是要刪的。有人剛好直接在試算表排序、插入列，就停下來，不會刪到別人的。
 */
function deleteRows_(sh, rows, ok) {
  if (!rows.length) return;
  if (sh.getMaxRows() - rows.length < 2) sh.insertRowsAfter(sh.getMaxRows(), 10); // Google 不准把標題以外的列刪光
  for (var end = rows.length - 1; end >= 0;) {
    var k = end;
    while (k > 0 && rows[k - 1] === rows[k] - 1) k--;
    if (!sh.getRange(rows[k], 1, end - k + 1, sh.getLastColumn()).getValues().every(ok)) throw userErr_('STATE', '有人正在動試算表，先停下來，沒有刪到別的資料。請等他弄完，再按一次清除');
    sh.deleteRows(rows[k], end - k + 1);
    end = k - 1;
  }
}

/**
 * 清除一個測試團。req：{ code, count 畫面上看到的筆數 }。先備份，備份沒成功就不刪。
 * 刪的順序：先記名單、清周邊，訂單最後刪。中途斷掉的話訂單還在，再按一次就會清完。
 */
function apiClearTest_(user, req) {
  needSysadmin_(user);
  var code = String(req.code || '').trim().toUpperCase();
  var pick = function (t) {
    var g = testGroups_(t.rows, sourceLines_()).filter(function (x) { return x.code === code; })[0];
    if (!g) throw userErr_('NOT_FOUND', '找不到這個測試團，可能剛剛已經清掉了');
    if (g.why) throw userErr_('STATE', g.why);
    if (g.ids.length !== req.count) throw userErr_('STATE', '這一團的筆數變了，現在是 ' + g.ids.length + ' 筆。請看過新的內容再按');
    return g;
  };
  var first = pick(readOrders_()); // 不能清的先擋下，不用白等備份
  var seen = first.ids.join();
  var made;
  try {
    made = makeBackup_(user, 'clear', '', { c: code, f: first.from, t: nowStr_() });
  } catch (e) {
    if (!e.userMessage) console.error(e && e.stack ? e.stack : e);
    throw userErr_(e.code === 'BUSY' ? 'BUSY' : 'BACKUP', '備份沒有成功，所以什麼都沒有刪。' + (e.userMessage || '請稍後再試一次'));
  }
  return withLock_(function () {
    needSysadmin_(user);
    PLANS_ = null;
    BATCHES_ = null;
    BOARD_ = null;
    var props = PropertiesService.getScriptProperties();
    var t = readOrders_();
    var g = pick(t); // 備份的時候可能有人改過，全部重新檢查一次
    if (g.ids.join() !== seen) throw userErr_('STATE', '備份的時候這一團又有變動，請再按一次');
    var now = nowStr_();
    var mark = { c: code, f: g.from, t: now };
    // 指令碼屬性一格最多 9KB：留最近 100 團，更早的那時備份早就輪掉了
    props.setProperty('TEST_CLEARED', JSON.stringify(cleared_().filter(function (x) { return x.c !== mark.c || x.f !== mark.f; }).concat(mark).slice(-100)));

    var msgs = ss_().getSheetByName(SHEETS.MSG);
    var hit = testLines_(msgs, MSG_COL, g.ids, [mark]);
    deleteRows_(msgs, hit, function (r) { return clearedLine_([mark], r[MSG_COL.id], r[MSG_COL.t]); });
    SpreadsheetApp.flush(); // 真的刪完才換版本，不然別人會把舊的留言又存進快取
    props.setProperty('MSG_VERSION', Date.now() + '_clear');
    var imgs = null;
    try { imgs = imgSheet_(false); } catch (e) { imgs = null; } // 圖片試算表打不開：不影響清除，備份頁另外會提醒
    var pics = testLines_(imgs, IMG_COL, g.ids, [mark]);
    deleteRows_(imgs, pics, function (r) { return clearedLine_([mark], r[IMG_COL.id], r[IMG_COL.t]); });

    var plans = plans_();
    if (has_(plans, code)) { delete plans[code]; props.setProperty('SHIP_PLANS', JSON.stringify(plans)); }
    var board = boardSet_();
    if (has_(board, code)) { delete board[code]; props.setProperty('BOARD', JSON.stringify(board)); }
    var info = batchInfo_();
    var mine = Object.keys(info).filter(function (b) { return b.replace(/\d+$/, '') === code; });
    mine.forEach(function (b) { delete info[b]; });
    if (mine.length) props.setProperty('BATCH_INFO', JSON.stringify(info));
    var rowsSeen = JSON.parse(props.getProperty('SRC_ROWS') || '{}');
    delete rowsSeen[code];
    props.setProperty('SRC_ROWS', JSON.stringify(rowsSeen));
    var last = JSON.parse(props.getProperty('LAST_SYNC') || 'null'); // 「要處理」照上次更新的結果顯示
    if (last && last.report) {
      last.report = last.report.filter(function (r) { return r.product !== code; });
      props.setProperty('LAST_SYNC', JSON.stringify(last));
    }

    deleteRows_(sheet_(SHEETS.SOURCES), g.lines.map(function (x) { return x.row; }), function (r) { // 欄位順序可能不一樣：看整列有沒有這個代碼和「【測試】」
      return r.some(function (v) { return String(v).trim().toUpperCase() === code; }) && r.some(isTestName_);
    });
    appendLog_([[now, user, '清除測試團', '', '產品代碼', code + ' ' + g.name, g.ids.length + ' 筆訂單、' + hit.length + ' 則留言、' + pics.length + ' 張圖片', '清除前先備份了一份（' + made.t.slice(0, 16) + '）']]);
    var at = [];
    t.rows.forEach(function (r, i) { if (r[F.orderId] && String(r[F.product]) === code && isTestName_(r[F.productName])) at.push(i + 2); });
    deleteRows_(t.sh, at, function (r) { return String(r[F.product]).trim() === code && isTestName_(r[F.productName]); });
    SpreadsheetApp.flush(); // 刪列會讓下面的列號往上移：真的刪完才放開鎖，下一個人才不會寫到別筆
    bumpDataVersion_();
    return { ok: true, code: code, name: g.name, count: g.ids.length, msgs: hit.length, lost: !!made.w }; // lost＝備份時發現別的資料少了，後台會亮紅色
  });
}

// ============================================================
// 備份與還原
//
// 每天凌晨把總表（訂單、修改紀錄、留言、設定、管理員、產品來源）和各團的表單回應，
// 存進另一份試算表。14 份輪流用，所以不必多要「雲端硬碟」權限，舊的內容 14 天後也會被蓋掉。
// 圖片很大而且不會改，只補存新的，放在單獨一份「圖片備份」。
// 每份存完都會重讀一次核對，並和上一份逐筆比：有訂單不見就提醒，而且把上一份留住不蓋掉。
// ============================================================

var BK_DAYS = 14;        // 每日備份輪流用幾份
var BK_HANDS = 4;        // 手動備份、還原前的保險備份，另外輪流用幾份（才不會把每日的擠掉）
var BK_LATE_MS = 36 * 3600 * 1000;      // 超過這麼久沒有新備份＝自動備份停了
var BK_DL_MS = 7 * 24 * 3600 * 1000;    // 多久要下載一份到電腦
var BK_BUSY_MS = 10 * 60 * 1000;        // 備份中途當掉，最多擋這麼久
var BK_IMG_MS = 120 * 1000;             // 每次最多花多久補存圖片（一次執行上限 6 分鐘）
var BK_ROWS = 1500;      // 一次寫入／下載幾列
var BK_INFO = '備份資訊';
var BK_FORM = '表單 ';   // 各團表單回應：「表單 A」
var BK_KIND = { auto: '每日自動', hand: '手動', before: '還原前', clear: '清除測試團前' };
// 比對時不算的欄位：門市檢查是系統自己補的（不會加版本），其他是流水資訊
var BK_SKIP = { storeCheck: 1, importedAt: 1, updatedAt: 1, updatedBy: 1, version: 1,
  phoneCheck: 1, shipAsk: 1, joinOk: 1 }; // 消費者自己確認的：寫入時不動版本，不然會被當成有人直接改試算表
var BK_HIDE = { edited: 1, amountCheck: 1, sourceRow: 1 }; // 會還原，但不列給人看

function bkSheets_() { return [SHEETS.ORDERS, SHEETS.LOG, SHEETS.MSG, SHEETS.SETTINGS, SHEETS.ADMINS, SHEETS.SOURCES]; }

/**
 * 備份目錄（存在指令碼屬性）：
 * slots.d01＝{ id 檔案, s 'ok'＝存好也核對過, t 時間, ms, k 種類, by, o 訂單數, m 留言數, l 紀錄數, i 不見的圖片數, r 讀不到的表單, w 異常 }
 * keep＝留住不蓋掉的那份；alert＝等團主看的異常；dl＝上次下載到電腦的時間
 */
function bkIndex_() {
  var ix = {};
  try { ix = JSON.parse(PropertiesService.getScriptProperties().getProperty('BK_INDEX') || '{}'); } catch (e) { ix = {}; }
  if (!ix.slots) ix.slots = {};
  return ix;
}
function bkSaveIndex_(ix) { PropertiesService.getScriptProperties().setProperty('BK_INDEX', JSON.stringify(ix)); }

/** 可以用的備份，新的在前 */
function bkGood_(ix) {
  return Object.keys(ix.slots).filter(function (k) { return ix.slots[k].s === 'ok'; })
    .sort(function (a, b) { return ix.slots[b].ms - ix.slots[a].ms; });
}

/** 這次要存進哪一份：沒用過的先用，再來是最舊的；留住的和正在拿來還原的不動 */
function bkPickSlot_(ix, kind, avoid) {
  var names = [];
  for (var i = 1; i <= (kind === 'auto' ? BK_DAYS : BK_HANDS); i++) names.push((kind === 'auto' ? 'd' : 'h') + pad2_(i));
  var ageOf = function (k) { var x = ix.slots[k]; return x && x.s === 'ok' ? x.ms : 0; };
  return names.filter(function (k) { return k !== ix.keep && k !== avoid; })
    .sort(function (a, b) { return ageOf(a) - ageOf(b) || (a < b ? -1 : 1); })[0];
}

/** 去掉最後面整列、整欄的空白（公式留下的空白也算），重讀核對時大小才會一樣 */
function bkTrim_(rows) {
  var h = 0, w = 0;
  rows.forEach(function (r, i) {
    for (var j = r.length - 1; j >= 0; j--) if (r[j] !== '') { h = i + 1; w = Math.max(w, j + 1); break; }
  });
  return rows.slice(0, h).map(function (r) { return r.slice(0, w); });
}

/** 整張工作表的內容（含標題）；時間轉成文字，數字保留 */
function bkRead_(sh) {
  var rows = sh.getLastRow(), cols = sh.getLastColumn();
  if (rows < 1 || cols < 1) return [];
  return bkTrim_(sh.getRange(1, 1, rows, cols).getValues().map(function (r) {
    return r.map(function (v) { return v instanceof Date ? fmtTime_(v) : v === null || v === undefined ? '' : typeof v === 'number' ? v : String(v); });
  }));
}

/** 寫一整張工作表，再重讀一次核對；對不上就停止，不會留下「看起來有備份」的壞檔 */
function bkWrite_(ss, name, data) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() > 0) sh.getDataRange().clearContent();
  if (data.length) {
    var n = data[0].length;
    if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
    ensureRows_(sh, data.length);
    for (var i = 0; i < data.length; i += BK_ROWS) {
      var part = data.slice(i, i + BK_ROWS);
      sh.getRange(i + 1, 1, part.length, n).setValues(part.map(safeRow_));
    }
  }
  SpreadsheetApp.flush();
  var sum = function (d) { return sha256_(JSON.stringify(d).replace(/\\r/g, '')); };
  if (sum(bkRead_(sh)) !== sum(bkTrim_(data))) throw userErr_('BACKUP', '「' + name + '」存好後核對不一致，已停止');
  return sh;
}

/**
 * 做一份備份。kind：auto 每日自動／hand 手動／before 還原前的保險備份／clear 清除測試團前（一樣會檢查真的團有沒有少）；
 * avoid：正在拿來還原的那份，不能蓋掉。skip：馬上要清除的測試團，照存，但不檢查它有沒有少。
 * 只有讀總表的時候上鎖（幾秒），寫備份的時候大家可以照常用。
 */
function makeBackup_(by, kind, avoid, skip) {
  var props = PropertiesService.getScriptProperties();
  var data = {};
  withLock_(function () {
    if (Date.now() - Number(props.getProperty('BK_BUSY') || 0) < BK_BUSY_MS) throw userErr_('BUSY', '正在備份，請等 1～2 分鐘再試');
    var ss = ss_();
    bkSheets_().forEach(function (name) { var sh = ss.getSheetByName(name); data[name] = sh ? bkRead_(sh) : []; });
    props.setProperty('BK_BUSY', String(Date.now()));
  });
  try {
    var ix = bkIndex_();
    var prevKey = bkGood_(ix)[0];
    var prev = prevKey ? ix.slots[prevKey] : null;
    var prevSs = null;
    if (prev) { try { prevSs = SpreadsheetApp.openById(prev.id); } catch (e) { prev = null; } }

    var rec = { t: nowStr_(), ms: Date.now(), k: kind, by: by };
    var w = {}; // 異常：和上一份比，少了什麼（在後台清除的測試團不算少）
    var gone = cleared_().concat(skip || []);
    var cur = null;
    try { cur = bkRowsOf_(data[SHEETS.ORDERS], true); } catch (e) { w.b = 1; } // 「訂單」工作表壞了：內容照存，但標出來
    rec.o = cur ? cur.length : 0;
    rec.m = Math.max(data[SHEETS.MSG].length - 1, 0);
    rec.l = Math.max(data[SHEETS.LOG].length - 1, 0);
    if (prevSs) {
      if (cur && !(prev.w && prev.w.b)) {
        var d = bkDiff_(bkAlive_(bkRowsOf_(bkRead_(prevSs.getSheetByName(SHEETS.ORDERS))), gone), cur);
        var lost = d.missing.length + d.reset.length + d.tampered.length + d.taken.length;
        if (lost) w.o = lost;
      }
      var lostM = prev.m - rec.m;
      if (gone.length) lostM = bkAliveMsgs_(bkRead_(prevSs.getSheetByName(SHEETS.MSG)), gone).length - bkAliveMsgs_(data[SHEETS.MSG], gone).length;
      if (lostM > 0) w.m = lostM;
      if (rec.l < prev.l) w.l = prev.l - rec.l;
    }

    // 各團的表單回應：讀不到（被刪、權限被拿掉）就沿用上一份，才不會 14 天後全部輪掉
    var unread = [], fewer = [];
    bkFormRefs_(data[SHEETS.SOURCES]).forEach(function (src) {
      var name = BK_FORM + src.code;
      var old = prevSs && prevSs.getSheetByName(name);
      if (old && gone.some(function (x) { return x.c === src.code && x.t >= prev.t; })) old = null; // 上一份的是清掉的測試團，現在是別團用同一個代碼
      try {
        data[name] = bkReadForm_(src);
        if (old && data[name].length < old.getLastRow()) fewer.push(src.code);
      } catch (e) {
        if (!skip || skip.c !== src.code) unread.push(src.code);
        data[name] = old ? bkRead_(old) : [];
      }
    });
    if (fewer.length) w.f = fewer.join('、');
    if (unread.length) rec.r = unread.join('、');
    var unreadBefore = String((prev && prev.r) || '').split('、');
    if (unread.some(function (c) { return unreadBefore.indexOf(c) < 0; })) w.r = rec.r; // 有新的打不開才提醒

    var lostBefore = prev ? prev.i || 0 : 0;
    var img = kind === 'before' || kind === 'clear' ? { lost: lostBefore, left: 0 } : bkImages_();
    if (img.lost) rec.i = img.lost;
    if (img.lost > lostBefore) w.i = img.lost - lostBefore;
    if (Object.keys(w).length) rec.w = w;

    // 先把這一格標成「寫入中」：寫到一半當掉，就不會被當成可以用的備份
    var key = bkPickSlot_(ix, kind, avoid);
    var file = null;
    if (ix.slots[key]) { try { file = SpreadsheetApp.openById(ix.slots[key].id); } catch (e) { file = null; } } // 備份檔被刪掉了就重建
    if (!file) file = SpreadsheetApp.create('一滴成島 備份 ' + key);
    rec.id = file.getId();
    ix.slots[key] = { id: rec.id, s: 'busy' };
    bkSaveIndex_(ix);
    Object.keys(data).forEach(function (name) { bkWrite_(file, name, data[name]); });
    bkWrite_(file, BK_INFO, [['項目', '內容'], ['備份時間', rec.t], ['種類', BK_KIND[kind]], ['誰', by], ['訂單筆數', String(rec.o)],
      ['沿用上一份的表單', rec.r || '無'], ['說明', '系統用的備份，裡面有客人個資，請不要分享。還原請從後台「備份」按，不要直接改這裡。']]);
    file.getSheets().forEach(function (sh) { if (!has_(data, sh.getName()) && sh.getName() !== BK_INFO) file.deleteSheet(sh); });
    file.rename('一滴成島 備份 ' + key + '｜' + rec.t.slice(0, 16) + '（系統用，請勿分享）');

    rec.s = 'ok';
    ix = bkIndex_(); // 寫的時候可能有人按過「這是正常的」，重新拿一次目錄
    ix.slots[key] = rec;
    if (rec.w && kind !== 'before') {
      if (!ix.keep && prevKey && prevKey !== key) ix.keep = prevKey; // 出事前最後一份：留住，等團主看過
      ix.alert = { t: rec.t, w: w };
    }
    bkSaveIndex_(ix);
    props.deleteProperty('BK_ERR');
    if (rec.w && kind !== 'before') ntLost_(rec.t, w);
    return { slot: key, t: rec.t, o: rec.o, w: rec.w || null, imgLeft: img.left };
  } finally {
    props.deleteProperty('BK_BUSY');
  }
}

/** 每日觸發器呼叫。失敗會寄信給系統管理者，後台也會亮紅色；信寄不出去才丟出錯誤，讓 Google 寄「執行失敗」通知給安裝的人 */
function autoBackup() {
  try {
    var made = makeBackup_('自動備份', 'auto');
    ntClear_('bkfail');
    ntClear_('late');
    ntWeekly_(made);
  } catch (e) {
    PropertiesService.getScriptProperties().setProperty('BK_ERR', JSON.stringify({ t: nowStr_(), m: String(e.userMessage || e).slice(0, 200) }));
    var told = e.code === 'MASTER' ? ntMaster_(1)
      : ntProblem_('bkfail', 1, '今天的自動備份沒有成功', ['原因：' + String(e.userMessage || e).slice(0, 200), '之前的備份都還在。', '', '怎麼處理：排除原因（例如清出雲端硬碟空間）後，打開後台「備份」，按「現在備份一次」。']);
    if (!told) throw e;
  }
}

/** 產品來源裡有填回應試算表的每一團（停用的也備份） */
function bkFormRefs_(v) {
  if (!v.length) return [];
  var head = v[0].map(function (h) { return String(h).trim(); });
  var c = head.indexOf('產品代碼'), ref = head.indexOf('回應試算表ID或網址'), sn = head.indexOf('工作表名稱');
  if (c < 0 || ref < 0) return [];
  return v.slice(1).filter(function (r) { return String(r[c]).trim() && String(r[ref] || '').trim(); })
    .map(function (r) { return { code: String(r[c]).trim().toUpperCase(), ref: r[ref], sheetName: sn < 0 ? '' : String(r[sn] || '').trim() }; });
}
function bkReadForm_(src) {
  var ss = SpreadsheetApp.openById(extractId_(src.ref));
  var sh = src.sheetName ? ss.getSheetByName(src.sheetName) : ss.getSheets()[0];
  if (!sh) throw userErr_('CONFIG', '找不到工作表');
  var rows = sh.getLastRow(), cols = sh.getLastColumn();
  return rows && cols ? bkTrim_(sh.getRange(1, 1, rows, cols).getDisplayValues()) : [];
}

// ---------- 圖片 ----------

function bkImgSheet_(create) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('BK_IMG_ID');
  if (id) { try { return ensureSheet_(SpreadsheetApp.openById(id), IMG_SHEET, IMG_HEAD, []); } catch (e) { id = null; } }
  if (!create) return null;
  var ss = SpreadsheetApp.create('一滴成島 圖片備份（系統用，請勿分享）');
  props.setProperty('BK_IMG_ID', ss.getId());
  return ensureSheet_(ss, IMG_SHEET, IMG_HEAD, []);
}
function bkImgIds_(sh) { // 清除過的測試單的圖片不算
  var last = sh ? sh.getLastRow() : 0;
  var gone = cleared_();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, 3).getValues().filter(function (r) { return !clearedLine_(gone, r[1], r[2]); }).map(function (r) { return String(r[0]); }).filter(String);
}

/** 把 from 有、to 沒有的圖片補過去；圖片大，一次 5 張，時間到就停（下次接著補） */
function bkCopyImgs_(from, to) {
  var t0 = Date.now();
  var have = {};
  bkImgIds_(to).forEach(function (id) { have[id] = 1; });
  var last = from.getLastRow();
  var ids = last < 2 ? [] : from.getRange(2, 1, last - 1, 3).getValues();
  var gone = cleared_();
  var todo = [];
  ids.forEach(function (r, i) { if (r[0] && !have[String(r[0])] && !clearedLine_(gone, r[1], r[2])) todo.push(i + 2); });
  var done = 0;
  while (done < todo.length && Date.now() - t0 < BK_IMG_MS) {
    var rows = todo.slice(done, done + 5).map(function (r) {
      return from.getRange(r, 1, 1, IMG_HEAD.length).getValues()[0].map(function (v) { return v instanceof Date ? fmtTime_(v) : v; });
    });
    var at = to.getLastRow() + 1;
    ensureRows_(to, at + rows.length - 1);
    to.getRange(at, 1, rows.length, IMG_HEAD.length).setValues(rows.map(safeRow_));
    done += rows.length;
  }
  return { copied: done, left: todo.length - done };
}

/** 補存新的圖片，並數一下備份裡有、正在用的卻沒有的 */
function bkImages_() {
  var main = null;
  try { main = imgSheet_(false); } catch (e) { return { lost: bkImgIds_(bkImgSheet_(false)).length, left: 0 }; } // 圖片試算表被刪了
  if (!main) return { lost: 0, left: 0 }; // 還沒有人傳過圖片
  var bk = bkImgSheet_(true);
  var res = bkCopyImgs_(main, bk);
  return { lost: bkLostImgs_(main, bk), left: res.left };
}
function bkLostImgs_(main, bk) {
  var have = {};
  bkImgIds_(main).forEach(function (id) { have[id] = 1; });
  return bkImgIds_(bk).filter(function (id) { return !have[id]; }).length;
}

// ---------- 比對 ----------

/**
 * 工作表內容 → 訂單列（照現在的欄位順序，用標題名稱對，所以欄位多了、少了、換位置都讀得到）。
 * strict＝標題要和現在一樣、編號不能重複，不然丟錯（用來判斷總表是不是壞了）。
 */
function bkRowsOf_(data, strict) {
  var head = (data[0] || []).map(function (h) { return String(h).trim(); });
  if (strict) {
    ORDER_FIELDS.forEach(function (f, i) { if (head[i] !== f[1] && !(ADDED_FIELDS[f[0]] && !head[i])) throw userErr_('SCHEMA', '「訂單」工作表的欄位被改動了'); });
    var seen = {};
    data.slice(1).forEach(function (r) { var id = String(r[0]); if (id && seen[id]) throw userErr_('SCHEMA', '訂單編號重複：' + id); seen[id] = 1; });
  }
  var at = ORDER_FIELDS.map(function (f) { return head.indexOf(f[1]); });
  if (at[F.orderId] < 0) throw userErr_('SCHEMA', '備份裡找不到「訂單編號」欄，請換一份');
  return data.slice(1).filter(function (r) { return String(r[at[F.orderId]]).trim(); }).map(function (r) {
    return normOrderRow_(at.map(function (c) { return c < 0 || r[c] === undefined ? '' : r[c]; }));
  });
}

/**
 * 備份和現在逐筆比，分成：
 *   missing  備份有、現在沒有
 *   reset    列被刪掉後又從表單重新匯入，對帳／門市／出貨變回最初
 *   tampered 版本沒變、內容卻不同＝有人直接改試算表，沒走後台
 *   taken    編號已經是另一個人的訂單，不能自動蓋回去
 *   changed  備份之後照正常方式改過的（後台、消費者、同步）
 */
function bkDiff_(old, cur) {
  var now = {};
  cur.forEach(function (r) { if (r[F.orderId]) now[r[F.orderId]] = r; });
  var out = { missing: [], reset: [], tampered: [], taken: [], changed: [] };
  old.forEach(function (b) {
    var c = now[b[F.orderId]];
    if (!c) { out.missing.push({ b: b, c: null, d: [] }); return; }
    var diff = ORDER_FIELDS.map(function (f) { return f[0]; }).filter(function (k) { return !BK_SKIP[k] && String(b[F[k]]) !== String(c[F[k]]); });
    if (!diff.length) return;
    var again = String(c[F.importedAt]) > String(b[F.importedAt]); // 匯入時間變晚＝不是原本那一列了
    var kind = again && (b[F.origin] || c[F.origin] || normEmail_(b[F.rawEmail]) !== normEmail_(c[F.rawEmail])) ? 'taken'
      : again || Number(c[F.version]) < Number(b[F.version]) ? 'reset'
        : Number(c[F.version]) === Number(b[F.version]) ? 'tampered' : 'changed';
    out[kind].push({ b: b, c: c, d: diff });
  });
  return out;
}

/** old 有、cur 沒有的列（一樣的列有兩筆就算兩筆） */
function bkMissingRows_(old, cur, n) {
  var key = function (r) { var x = r.slice(0, n).map(String); while (x.length < n) x.push(''); return x.join('\u0001'); };
  var have = {};
  cur.slice(1).forEach(function (r) { var k = key(r); have[k] = (have[k] || 0) + 1; });
  return old.slice(1).filter(function (r) { var k = key(r); if (have[k]) { have[k]--; return false; } return true; });
}

/** 「產品來源」去掉清除過的測試團；at＝備份時間，清除之後才新加的不動 */
function bkAliveSources_(data, list, at) {
  var head = (data[0] || []).map(function (h) { return String(h).trim(); });
  var c = head.indexOf('產品代碼'), n = head.indexOf('產品名稱');
  return data.filter(function (r, i) {
    return i === 0 || !isTestName_(r[n]) || !list.some(function (x) { return x.c === String(r[c]).trim().toUpperCase() && at <= x.t; });
  });
}

function bkOpen_(slot) {
  var ix = bkIndex_();
  var rec = has_(ix.slots, String(slot || '')) ? ix.slots[String(slot)] : null;
  if (!rec || rec.s !== 'ok') throw userErr_('NOT_FOUND', '找不到這份備份，請重新整理');
  try { return { rec: rec, ss: SpreadsheetApp.openById(rec.id) }; } catch (e) { throw userErr_('NOT_FOUND', '這份備份的檔案打不開（可能被刪了），請選別份'); }
}

// ---------- 後台用的功能（只有團主／系統管理者）----------

/** 後台最上面要不要提醒 */
function backupHealth_() {
  var ix = bkIndex_();
  var good = bkGood_(ix);
  var last = good.length ? ix.slots[good[0]] : null;
  var auto = good.filter(function (k) { return ix.slots[k].k === 'auto'; })[0]; // 手動備份不算，才看得出自動的停了
  var err = null;
  try { err = JSON.parse(PropertiesService.getScriptProperties().getProperty('BK_ERR') || 'null'); } catch (e) { err = null; }
  return {
    last: last ? { slot: good[0], t: last.t, o: last.o } : null, count: good.length,
    auto: auto ? ix.slots[auto].t : '', late: !auto || Date.now() - ix.slots[auto].ms > BK_LATE_MS, err: err, alert: ix.alert || null, keep: ix.keep || '',
    dl: ix.dl ? fmtTime_(new Date(ix.dl)) : '', dlLate: !!last && Date.now() - Number(ix.dl || 0) > BK_DL_MS,
  };
}

function apiBackupList_() {
  var ix = bkIndex_();
  return {
    ok: true, health: backupHealth_(), mail: { to: ntTo_(), err: PropertiesService.getScriptProperties().getProperty('NT_ERR') ? 1 : 0 }, slots: bkGood_(ix).map(function (k) {
      var x = ix.slots[k];
      return { slot: k, t: x.t, kind: BK_KIND[x.k] || '', by: x.by, o: x.o, m: x.m, w: x.w || null, r: x.r || '', keep: ix.keep === k, url: 'https://docs.google.com/spreadsheets/d/' + x.id + '/edit' }; // 只有那個 Google 帳號打得開
    }),
  };
}

function apiBackupNow_(user) {
  var ix = bkIndex_();
  var recent = bkGood_(ix).some(function (k) { return ix.slots[k].k === 'hand' && Date.now() - ix.slots[k].ms < 2 * 60 * 1000; });
  if (recent) throw userErr_('LIMIT', '剛剛才備份過，不用再按');
  var made = makeBackup_(user, 'hand');
  var res = apiBackupList_();
  res.made = made;
  return res;
}

/** 團主看過了：「這是正常的」 */
function apiBackupAck_(user) {
  return withLock_(function () {
    var ix = bkIndex_();
    if (ix.alert) appendLog_([[nowStr_(), user, '備份：確認異常沒問題', '', '', '', bkWarnText_(ix.alert.w)]]);
    delete ix.alert;
    delete ix.keep;
    bkSaveIndex_(ix);
    return apiBackupList_();
  });
}
function bkWarnText_(w) {
  return [w.b ? '「訂單」工作表壞了' : '', w.o ? w.o + ' 筆訂單不見或被洗掉' : '', w.m ? '少 ' + w.m + ' 則留言' : '', w.l ? '少 ' + w.l + ' 筆修改紀錄' : '',
    w.i ? '少 ' + w.i + ' 張圖片' : '', w.f ? w.f + ' 團的表單回應變少' : '', w.r ? w.r + ' 團的表單讀不到' : ''].filter(String).join('、');
}

function apiBackupCompare_(slot) {
  var bk = bkOpen_(slot);
  var out = { ok: true, slot: slot, t: bk.rec.t, broken: '', badBackup: !!(bk.rec.w && bk.rec.w.b), missing: [], reset: [], tampered: [], taken: [], changed: [] };
  var ss = ss_();
  var t = null;
  try { sheet_(SHEETS.LOG); t = readOrders_(); } catch (e) { if (!e.userMessage) throw e; out.broken = e.userMessage; }
  if (t && !out.badBackup) {
    var d = bkDiff_(bkAlive_(bkRowsOf_(bkRead_(bk.ss.getSheetByName(SHEETS.ORDERS)))), t.rows);
    Object.keys(d).forEach(function (kind) {
      out[kind] = d[kind].map(function (x) {
        return {
          id: x.b[F.orderId], p: x.b[F.product], name: x.b[F.name], was: x.b[F.payStatus] + '・' + x.b[F.shipStatus],
          v: x.c ? x.c[F.version] : '', at: x.c ? x.c[F.updatedAt] : '', by: x.c ? x.c[F.updatedBy] : '',
          // [欄位, 現在, 備份]
          d: x.d.filter(function (k) { return !BK_HIDE[k]; }).map(function (k) { return [FIELD_LABEL[k], String(x.c[F[k]]).slice(0, 80), String(x.b[F[k]]).slice(0, 80)]; }),
        };
      });
    });
  }
  var lines = function (name, n) {
    var now = ss.getSheetByName(name), old = bk.ss.getSheetByName(name);
    if (!old) return 0;
    var was = bkRead_(old);
    return bkMissingRows_(name === SHEETS.MSG ? bkAliveMsgs_(was) : was, now ? bkRead_(now) : [], n).length;
  };
  out.msgs = lines(SHEETS.MSG, MSG_HEAD.length);
  out.logs = out.broken ? 0 : lines(SHEETS.LOG, LOG_HEAD.length);
  var bi = bkImgSheet_(false);
  try { var main = imgSheet_(false); out.imgs = main ? bkLostImgs_(main, bi) : 0; } catch (e) { out.imgs = bkImgIds_(bi).length; }
  return out;
}

/** 還原。what：orders 選的訂單／msgs 留言／log 修改紀錄／images 圖片／sheet 整張壞掉的「訂單」工作表 */
function apiBackupRestore_(user, req) {
  var bk = bkOpen_(req.slot);
  var why = '從 ' + bk.rec.t.slice(0, 16) + ' 的備份還原';
  var res;
  if (req.what === 'orders') res = bkRestoreOrders_(user, bk, String(req.slot), req.items, why);
  else if (req.what === 'sheet') res = bkRestoreSheet_(user, bk, why);
  else if (req.what === 'images') res = bkRestoreImgs_(user, why);
  else if (req.what === 'msgs' || req.what === 'log') res = bkRestoreLines_(user, bk, req.what === 'msgs', why);
  else throw userErr_('BAD_REQUEST', '未知的操作');
  bkSettle_(String(req.slot));
  return res;
}

/** 和出事前那份比，少的都補齊了：自動收起提醒。表單的問題這裡看不出來，要團主自己按「這是正常的」 */
function bkSettle_(slot) {
  var ix = bkIndex_();
  if (!ix.alert || ix.keep !== slot || ix.alert.w.f || ix.alert.w.r) return;
  var c = apiBackupCompare_(slot);
  if (c.broken || c.badBackup || c.missing.length + c.reset.length + c.tampered.length + c.taken.length + c.msgs + c.logs + c.imgs) return;
  delete ix.alert;
  delete ix.keep;
  bkSaveIndex_(ix);
}

/** 補回不見的留言或修改紀錄；現在有的一列都不會動到 */
function bkRestoreLines_(user, bk, isMsg, why) {
  var old = bkRead_(bk.ss.getSheetByName(isMsg ? SHEETS.MSG : SHEETS.LOG));
  if (isMsg) old = bkAliveMsgs_(old);
  return withLock_(function () {
    var sh = isMsg ? msgSheet_() : sheet_(SHEETS.LOG);
    var n = isMsg ? MSG_HEAD.length : LOG_HEAD.length;
    var fit = function (r) { var x = r.slice(0, n); while (x.length < n) x.push(''); return x; };
    var cur = bkRead_(sh);
    var add = bkMissingRows_(old, cur, n).map(fit);
    if (!add.length) return { ok: true, count: 0 };
    // 留言接在最後面（讀的時候會照時間排，也不怕剛好有人在留言）；修改紀錄是從下面往上看的，所以照時間重排
    var rows = add;
    if (!isMsg) {
      rows = cur.slice(1).map(fit).concat(add).map(function (r, i) { return { r: r, t: String(r[0]), i: i }; })
        .sort(function (a, b) { return a.t < b.t ? -1 : a.t > b.t ? 1 : a.i - b.i; }).map(function (x) { return x.r; });
    }
    var at = isMsg ? sh.getLastRow() + 1 : 2;
    ensureRows_(sh, at + rows.length - 1);
    if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
    sh.getRange(at, 1, rows.length, n).setValues(rows.map(safeRow_));
    if (isMsg) PropertiesService.getScriptProperties().setProperty('MSG_VERSION', Date.now() + '_bk');
    appendLog_([[nowStr_(), user, '備份還原', '', isMsg ? '留言' : '修改紀錄', '', '補回 ' + add.length + (isMsg ? ' 則' : ' 筆'), why]]);
    return { ok: true, count: add.length };
  });
}

/** 還原時，消費者後來確認過的（手機、通關碼、取貨時間）以現在的為準，不用他再確認一次 */
function bkKeepConfirm_(row, cur) {
  if (String(cur[F.joinOk])) row[F.joinOk] = cur[F.joinOk];
  if (!phoneOk_(row)) row[F.phoneCheck] = cur[F.phoneCheck];
  if (String(cur[F.shipAsk]) && String(cur[F.batch]) === String(row[F.batch])) row[F.shipAsk] = cur[F.shipAsk];
}
/** 備份之後那一批已經解散（好賣+也取消了）：不能放回去，要重新分批。回傳原本的位置，沒事回空字串 */
function bkLeaveGone_(row) {
  var b = String(row[F.batch]);
  if (!b || !(batchInfo_()[b] || {}).gone) return '';
  var seat = b + '-' + row[F.seq];
  leaveBatch_(row);
  return seat;
}

/** 補回選的訂單。items：[{ id, v 畫面上看到的版本（不見的＝空白）}]；比對之後又被改過的跳過，不蓋掉 */
function bkRestoreOrders_(user, bk, slot, items, why) {
  if (!Array.isArray(items) || !items.length || items.length > 5000) throw userErr_('BAD_REQUEST', '請先選要還原的訂單');
  var old = bkRowsOf_(bkRead_(bk.ss.getSheetByName(SHEETS.ORDERS)));
  var gone = {};
  old.forEach(function (r) { gone[r[F.orderId]] = 1; });
  old = bkAlive_(old);
  old.forEach(function (r) { delete gone[r[F.orderId]]; }); // 剩下的＝在後台清除過的測試單，不補回來
  var want = {};
  items.forEach(function (x) { want[String(x && x.id)] = String(x && x.v); });
  makeBackup_(user, 'before', slot); // 還原前先存一份現在的，按錯也回得去
  return withLock_(function () {
    BATCHES_ = null;
    var t = readOrders_();
    var d = bkDiff_(old, t.rows);
    var now = nowStr_();
    var touched = {}, logs = [], skipped = [], moved = [], count = 0;
    var seats = {};
    var who = function (r) { return String(r[F.join] || r[F.orderId]); }; // 合成一包的本來就同一個序號
    t.rows.forEach(function (r) { if (r[F.batch]) seats[r[F.batch] + '-' + r[F.seq]] = who(r); });
    ['missing', 'reset', 'tampered', 'taken', 'changed'].forEach(function (kind) {
      d[kind].forEach(function (x) {
        var id = x.b[F.orderId];
        if (!has_(want, id)) return;
        var seen = want[id];
        delete want[id];
        if (kind === 'taken') { skipped.push({ id: id, why: '這個編號已經是別人的訂單' }); return; }
        if (String(x.c ? x.c[F.version] : '') !== seen) { skipped.push({ id: id, why: '剛剛又有人改過' }); return; }
        if (kind === 'changed' && x.c[F.shipNo] && !x.b[F.shipNo]) { skipped.push({ id: id, why: '已經有寄件編號，不能退回' }); return; }
        var row = x.b.slice();
        if (x.c) bkKeepConfirm_(row, x.c);
        var was = bkLeaveGone_(row);
        if (was) moved.push({ id: id, seat: was });
        var seat = row[F.batch] ? row[F.batch] + '-' + row[F.seq] : '';
        if (seat && seats[seat] && seats[seat] !== who(row)) { // 批次的位置已經排給別人：不能兩包同一個序號
          moved.push({ id: id, seat: seat });
          ['batch', 'seq', 'packedAt', 'labeledAt'].forEach(function (k) { row[F[k]] = ''; });
        } else if (seat) seats[seat] = who(row);
        if (x.c) {
          var shown = x.d.filter(function (k) { return !BK_HIDE[k]; });
          shown.forEach(function (k) { logs.push([now, user, '備份還原', id, FIELD_LABEL[k], String(x.c[F[k]]), String(row[F[k]]), why]); });
          if (!shown.length) logs.push([now, user, '備份還原', id, '系統欄位', '', '', why]);
        } else logs.push([now, user, '備份還原', id, '', '（不見了）', '整筆補回', why]);
        row[F.version] = Math.max(Number(x.b[F.version]) || 0, x.c ? Number(x.c[F.version]) || 0 : 0) + 1;
        row[F.updatedAt] = now;
        row[F.updatedBy] = user;
        var i = x.c ? t.byId[id] : t.rows.length;
        t.rows[i] = row;
        t.byId[id] = i;
        touched[i] = 1;
        count++;
      });
    });
    Object.keys(want).forEach(function (id) { skipped.push({ id: id, why: has_(gone, id) ? '這是清除過的測試單，不會補回來' : '現在和備份一樣，不用還原' }); });
    if (logs.length) { writeLogged_(t, touched, logs); bumpDataVersion_(); }
    return { ok: true, count: count, skipped: skipped, moved: moved };
  });
}

/**
 * 「訂單」工作表整張壞掉（欄位被插入／刪除、工作表被刪、編號重複）時重建。
 * 先從壞的那張用標題名稱救回還讀得到的內容（比備份新），救不到的才用備份的；壞的那張改名留著，不刪。
 */
function bkRestoreSheet_(user, bk, why) {
  var old = bkAlive_(bkRowsOf_(bkRead_(bk.ss.getSheetByName(SHEETS.ORDERS))));
  var oldLog = bkRead_(bk.ss.getSheetByName(SHEETS.LOG));
  return withLock_(function () {
    BATCHES_ = null;
    var ss = ss_();
    if (!ss.getSheetByName(SHEETS.LOG)) protect_(bkWrite_(ss, SHEETS.LOG, oldLog.length ? oldLog : [LOG_HEAD]));
    var good = false;
    try { readOrders_(); good = true; } catch (e) { if (!e.userMessage) throw e; }
    if (good) return { ok: true, count: 0, saved: 0, kept: '', after: [] }; // 只有修改紀錄不見：上面已經補好
    var bad = ss.getSheetByName(SHEETS.ORDERS);
    var data = bad ? bkRead_(bad) : [];
    var got = [];
    try { got = bkRowsOf_(data); } catch (e) { got = []; }
    var head = (data[0] || []).map(function (h) { return String(h).trim(); });
    var lostCol = ORDER_FIELDS.filter(function (f) { return head.indexOf(f[1]) < 0; }).map(function (f) { return f[0]; });
    var rows = old.map(function (r) { return r.slice(); });
    var at = {}, saved = {};
    rows.forEach(function (r, i) { at[r[F.orderId]] = i; });
    got.forEach(function (r) {
      var id = r[F.orderId];
      if (at[id] === undefined) { at[id] = rows.length; rows.push(r); saved[id] = 1; return; }
      var b = rows[at[id]];
      lostCol.forEach(function (k) { r[F[k]] = b[F[k]]; }); // 整欄被刪掉的，用備份的補
      if (Number(r[F.version]) < Number(b[F.version])) return;
      rows[at[id]] = r;
      saved[id] = 1;
    });
    rows.forEach(bkLeaveGone_);
    var n = Object.keys(saved).length;
    if (bad) bad.setName(SHEETS.ORDERS + '（壞掉的 ' + nowStr_().slice(5).replace(/:/g, '') + '）');
    protect_(bkWrite_(ss, SHEETS.ORDERS, [ORDER_FIELDS.map(function (f) { return f[1]; })].concat(rows)));
    readOrders_();
    var after = n ? [] : bkLogAfter_(bk.rec.t);
    appendLog_([[nowStr_(), user, '備份還原', '', '整張「訂單」工作表', '', rows.length + ' 筆（其中 ' + n + ' 筆從壞掉的工作表救回最新內容）', why]]);
    bumpDataVersion_();
    return { ok: true, count: rows.length, saved: n, kept: bad ? bad.getName() : '', after: after };
  });
}

/** 備份之後的後台修改（救不回最新內容時，列出來讓團主照著重做） */
function bkLogAfter_(t) {
  return bkRead_(sheet_(SHEETS.LOG)).slice(1).filter(function (r) { return String(r[0]) > t && r[3] && !/^備份/.test(r[2]); })
    .slice(-300).map(function (r) { return [r[0], r[1], r[3], r[4], r[6]].map(String); });
}

function bkRestoreImgs_(user, why) {
  var from = bkImgSheet_(false);
  if (!from) throw userErr_('NOT_FOUND', '沒有圖片備份');
  var main = null;
  try { main = imgSheet_(false); } catch (e) { PropertiesService.getScriptProperties().deleteProperty('IMG_SS_ID'); } // 原本的被刪了：開一份新的
  if (!main) main = imgSheet_(true);
  var res = bkCopyImgs_(from, main);
  if (res.copied) withLock_(function () { appendLog_([[nowStr_(), user, '備份還原', '', '圖片', '', '補回 ' + res.copied + ' 張', why]]); });
  return { ok: true, count: res.copied, left: res.left };
}

/** 下載到電腦：一次給一張工作表的一段。第一次呼叫會記一筆「誰下載了」，因為裡面是全部客人的個資 */
function apiBackupRead_(user, req) {
  var bk = bkOpen_(req.slot);
  var names = bk.ss.getSheets().map(function (s) { return s.getName(); }).filter(function (n) { return n !== BK_INFO; });
  var name = String(req.sheet || names[0]);
  if (names.indexOf(name) < 0) throw userErr_('NOT_FOUND', '備份裡沒有「' + name + '」');
  var from = Math.max(Math.floor(Number(req.from) || 1), 1);
  if (!req.sheet) withLock_(function () { appendLog_([[nowStr_(), user, '備份：下載到電腦', '', '', '', bk.rec.t + ' 的備份（' + bk.rec.o + ' 筆訂單）']]); });
  var sh = bk.ss.getSheetByName(name);
  var last = sh.getLastRow(), cols = sh.getLastColumn();
  var n = Math.min(BK_ROWS, last - from + 1);
  var rows = n > 0 && cols > 0 ? sh.getRange(from, 1, n, cols).getValues().map(function (r) { return r.map(function (v) { return v instanceof Date ? fmtTime_(v) : v; }); }) : [];
  if (name === SHEETS.SETTINGS) rows.forEach(function (r) { if (String(r[0]).trim() === CODE_KEY) r[1] = ''; }); // 通關碼不傳到網頁：用電腦裡的備份重建時，要自己再填一次
  return { ok: true, t: bk.rec.t, sheets: names, sheet: name, rows: rows, next: from + n <= last ? from + n : 0 };
}
function apiBackupSaved_() {
  return withLock_(function () { var ix = bkIndex_(); ix.dl = Date.now(); bkSaveIndex_(ix); return apiBackupList_(); });
}

// ---------- 在 Apps Script 編輯器裡執行 ----------

/** 開啟每日自動備份（凌晨 3～4 點），並馬上做第一份 */
function installAutoBackup() {
  removeAutoBackup();
  ScriptApp.newTrigger('autoBackup').timeBased().everyDays(1).atHour(3).create();
  var r = makeBackup_(Session.getEffectiveUser().getEmail(), 'auto');
  ntWeekly_(r); // 第一封每週報告，順便確認信寄得到
  Logger.log('已開啟每日自動備份。第一份已存好：' + r.o + ' 筆訂單。通知寄給 ' + ntTo_().length + ' 位系統管理者');
}

function removeAutoBackup() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === 'autoBackup') ScriptApp.deleteTrigger(tr);
  });
}

/**
 * 整份「團購管理總表」不見了：用備份重建一份新的，系統自動改用新的。
 * 預設用最新而且沒有異常的那份。要用電腦裡的備份檔：先把 Excel 上傳雲端硬碟、另存成 Google 試算表，
 * 再到「專案設定 → 指令碼屬性」新增 REBUILD_FROM＝那份的網址。
 */
function rebuildMaster() {
  var props = PropertiesService.getScriptProperties();
  var alive = false;
  try { readOrders_(); alive = true; } catch (e) { alive = false; }
  if (alive && props.getProperty('REBUILD_FORCE') !== '是') {
    throw new Error('現在的總表還打得開，不用重建。如果它在垃圾桶裡，請先還原；少了訂單請用後台的「備份」補回。');
  }
  var from = props.getProperty('REBUILD_FROM');
  var src = null, label = '';
  if (from) {
    src = SpreadsheetApp.openById(extractId_(from));
    label = '指定的檔案';
  } else {
    var ix = bkIndex_();
    var good = bkGood_(ix);
    good = good.filter(function (k) { return !ix.slots[k].w; }).concat(good.filter(function (k) { return ix.slots[k].w; })); // 有異常的排後面
    for (var i = 0; i < good.length && !src; i++) {
      try { src = SpreadsheetApp.openById(ix.slots[good[i]].id); label = ix.slots[good[i]].t + ' 的備份'; } catch (e) { src = null; }
    }
    if (!src) throw new Error('找不到打得開的備份。有下載到電腦的備份檔，請照說明設定 REBUILD_FROM。');
  }
  [SHEETS.ORDERS, SHEETS.SETTINGS, SHEETS.ADMINS, SHEETS.SOURCES].forEach(function (n) { if (!src.getSheetByName(n)) throw new Error('這份備份缺少「' + n + '」，請換一份'); });
  var gone = cleared_(); // 清除過的測試團不要跟著回來
  var orders = bkAlive_(bkRowsOf_(bkRead_(src.getSheetByName(SHEETS.ORDERS))), gone);
  var info = src.getSheetByName(BK_INFO);
  var madeAt = info ? String((bkRead_(info).filter(function (r) { return r[0] === '備份時間'; })[0] || [])[1] || '') : '';
  return withLock_(function () {
    BATCHES_ = null;
    orders.forEach(bkLeaveGone_);
    var ss = SpreadsheetApp.create('一滴成島 團購管理總表（' + nowStr_().slice(0, 10) + ' 重建）');
    var blank = ss.getSheets()[0];
    bkSheets_().forEach(function (name) {
      var sh = src.getSheetByName(name);
      var data = name === SHEETS.ORDERS ? [ORDER_FIELDS.map(function (f) { return f[1]; })].concat(orders) : sh ? bkRead_(sh) : [];
      if (name === SHEETS.MSG) data = bkAliveMsgs_(data, gone);
      if (name === SHEETS.SOURCES) data = bkAliveSources_(data, gone, madeAt);
      if (!data.length) data = [name === SHEETS.LOG ? LOG_HEAD : MSG_HEAD];
      var made = bkWrite_(ss, name, data);
      if (name === SHEETS.ORDERS || name === SHEETS.LOG || name === SHEETS.MSG) protect_(made);
    });
    ss.deleteSheet(blank);
    props.setProperty('OLD_SS_ID', props.getProperty('SS_ID') || '');
    props.setProperty('SS_ID', ss.getId()); // 全部寫好、核對過才換過去
    ['REBUILD_FROM', 'REBUILD_FORCE', 'SRC_ROWS', 'LAST_FULL_SYNC_MS'].forEach(function (k) { props.deleteProperty(k); }); // 下次自動同步會完整比對一次
    var cache = CacheService.getScriptCache();
    cache.remove('settings');
    cache.remove('admins');
    props.setProperty('MSG_VERSION', Date.now() + '_bk');
    bumpDataVersion_();
    var n = readOrders_().rows.length;
    appendLog_([[nowStr_(), Session.getEffectiveUser().getEmail(), '備份還原', '', '整份總表', '', n + ' 筆訂單', '用' + label + '重建']]);
    Logger.log('重建完成：' + n + ' 筆訂單，來源：' + label + '。新的總表：' + ss.getUrl());
    return n;
  });
}

/** 一團結束、刪完總表的個資之後執行：清空所有舊備份和圖片備份，再做一份新的。清掉就救不回來。 */
function purgeBackups() {
  var props = PropertiesService.getScriptProperties();
  var ix = bkIndex_();
  var ids = Object.keys(ix.slots).map(function (k) { return ix.slots[k].id; });
  if (props.getProperty('BK_IMG_ID')) ids.push(props.getProperty('BK_IMG_ID'));
  ids.forEach(function (id) {
    var ss;
    try { ss = SpreadsheetApp.openById(id); } catch (e) { return; } // 已經被刪了
    ss.getSheets().forEach(function (sh) {
      var from = sh.getName() === IMG_SHEET ? 2 : 1; // 圖片備份留著標題列
      var last = sh.getLastRow();
      if (last >= from) sh.getRange(from, 1, last - from + 1, sh.getLastColumn()).clearContent();
    });
  });
  Object.keys(ix.slots).forEach(function (k) { ix.slots[k] = { id: ix.slots[k].id, s: 'empty' }; });
  delete ix.keep;
  delete ix.alert;
  bkSaveIndex_(ix);
  var r = makeBackup_(Session.getEffectiveUser().getEmail(), 'auto');
  Logger.log('舊備份已清空，重新存了一份：' + r.o + ' 筆訂單。備份檔的「版本記錄」裡可能還有舊內容，要完全刪除請把備份檔丟進垃圾桶並清空，系統下次會自己建新的。');
}

// ============================================================
// 寄信通知：只寄給「管理員」名單裡啟用的「系統管理者」
//
// 自動同步每 10 分鐘順便檢查一次；每天備份完再比對一次。
// 信裡只寫發生什麼事、幾筆、怎麼處理，不放客人的姓名、電話、Email。
// 寄信失敗不能影響同步和備份，所以這裡的函式都不會丟出錯誤。
// ============================================================

var NT_AGAIN_MS = 3 * 24 * 3600 * 1000;    // 同一件事還沒處理好：3 天後再提醒一次
var NT_WEEK_MS = 6.5 * 24 * 3600 * 1000;   // 每週一封「一切正常」：哪週沒收到，就代表系統或帳號可能出事了
var NT_BULK = 10;                          // 同一個人 1 小時內取消、退款或退回對帳這麼多筆，就寄信確認

/** 收件人。順便記一份在指令碼屬性：總表打不開時，名單也讀不到 */
function ntTo_() {
  var props = PropertiesService.getScriptProperties();
  var saved = props.getProperty('NT_TO') || '[]';
  try {
    var all = readAdmins_();
    if (!all.length) return JSON.parse(saved); // 名單整張被清空
    var to = all.filter(function (a) { return a.enabled && a.role === 'sysadmin' && /^[^\s@,;]+@[^\s@,;]+$/.test(a.email); }).map(function (a) { return a.email; });
    if (JSON.stringify(to) !== saved) props.setProperty('NT_TO', JSON.stringify(to));
    return to;
  } catch (e) {
    try { return JSON.parse(saved); } catch (e2) { return []; }
  }
}

/** 寄信；一人一封，互相看不到 Email。回傳有沒有寄出去 */
function ntSend_(subject, lines) {
  var props = PropertiesService.getScriptProperties();
  try {
    var to = ntTo_();
    if (!to.length) return false;
    var body = lines.concat(['', '這封信由團購對帳系統自動寄出，只寄給系統管理者。']).join('\n');
    to.forEach(function (x) { MailApp.sendEmail({ to: x, subject: '【一滴成島】' + subject, body: body, name: '一滴成島 系統通知' }); });
    props.deleteProperty('NT_ERR');
    return true;
  } catch (e) {
    console.error('通知信寄不出去：' + e);
    try { props.setProperty('NT_ERR', JSON.stringify({ t: nowStr_(), m: String(e).slice(0, 150) })); } catch (e2) { /* 屬性也寫不進去就算了 */ }
    return false;
  }
}

function ntState_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('NT_STATE') || '{}'); } catch (e) { return {}; }
}
function ntSave_(st) { PropertiesService.getScriptProperties().setProperty('NT_STATE', JSON.stringify(st)); }

/**
 * 持續中的問題：連續 need 次都看到才寄（Google 偶爾會打不開一下），寄過 3 天內不再寄。
 * 回傳「系統管理者已經知道了」。
 */
function ntProblem_(key, need, subject, lines) {
  var st = ntState_();
  var x = st[key] || { n: 0, at: 0 };
  x.n = Math.min(x.n + 1, need);
  x.last = Date.now(); // 最後一次發生的時間
  if (x.n >= need && Date.now() - x.at > NT_AGAIN_MS && ntSend_(subject, lines)) x.at = Date.now();
  st[key] = x;
  ntSave_(st);
  return Date.now() - x.at <= NT_AGAIN_MS;
}
/** 問題好了：下次再發生會重新寄 */
function ntClear_(key) {
  var st = ntState_();
  if (!has_(st, key)) return;
  delete st[key];
  ntSave_(st);
}

function ntMaster_(need) {
  return ntProblem_('master', need, '團購管理總表打不開', ['系統打不開「團購管理總表」，可能被刪除了。消費者現在看到的是「系統維護中」。', '',
    '怎麼處理：', '1. 到 Google 雲端硬碟的垃圾桶找「團購管理總表」，在裡面就按「還原」。', '2. 找不到的話，打開 Apps Script，執行 rebuildMaster，會用最新的備份重建。']);
}

/** 自動同步每 10 分鐘呼叫：總表打得開嗎、工作表有沒有壞、自動備份有沒有停、有沒有人一次改很多筆 */
function watch_() {
  try {
    try { ss_(); ntClear_('master'); } catch (e) { if (e.code === 'MASTER') ntMaster_(2); return; }
    ntTo_();
    try {
      sheet_(SHEETS.LOG);
      checkOrderHeader_(sheet_(SHEETS.ORDERS));
      ntClear_('sheet');
    } catch (e) {
      if (!e.userMessage) throw e;
      ntProblem_('sheet', 2, '工作表被改壞了，系統已停止寫入', [e.userMessage, '', '怎麼處理：打開後台，按「用備份修好」。還讀得到的最新內容會先救回來。']);
      return;
    }
    var h = backupHealth_();
    var fail = ntState_().bkfail;
    if (!h.auto || !h.late) ntClear_('late'); // 還沒開啟自動備份的不寄
    else if (!fail || Date.now() - fail.last > BK_LATE_MS) ntProblem_( // 這兩天失敗過＝排程還在，另外寄過了
      'late', 1, '自動備份停了', ['上次自動備份是 ' + h.auto + '，已經超過 36 小時。', '', '怎麼處理：到 Apps Script 執行 installAutoBackup，會重新開啟並馬上備份一次。']);
    if (h.alert) ntLostMail_(h.alert); // 上次沒寄成功就補寄；一直沒處理，3 天後再提醒
    else ntClear_('lost');
    ntBulk_();
    ntGate_();
  } catch (e) { console.error('檢查時發生錯誤：' + e); }
}

/** 社群通關碼填了一半：客人會卡住，或是根本沒擋到人，都要有人知道 */
function ntGate_() {
  addGateRows_();
  GATE_ = null;
  var sources = [];
  if (gate_().on) try { sources = readSources_(); } catch (e) { /* 「產品來源」有問題，另外會通知 */ }
  var g = gateInfo_(sources, function () { return readOrders_().rows; });
  if (!g.bad.length) { ntClear_('gate'); return; }
  var t = g.on ? readOrders_() : null;
  var n = t ? t.rows.filter(function (r) { return r[F.orderId] && !storeLocked_(r) && codeNeed_(t, r); }).length : 0;
  ntProblem_('gate', 2, '社群通關碼還沒設定好', g.bad.concat(['',
    !g.on ? '現在沒有開啟：買到的人不用進社群，就能填取貨門市。' : gate_().code ? n + ' 筆訂單還沒輸入通關碼，他們可能進不了社群。' : n + ' 筆訂單現在不能輸入通關碼，也填不了取貨門市。', '',
    '怎麼處理：打開「團購管理總表」的「設定」，把上面寫的填好。不用這個功能的話，通關碼那 5 格都清空。']));
}

/** 同一個人 1 小時內把很多筆改成取消、退款，或把已對好帳的退回去：可能是按錯。馬上復原的不算 */
function ntBulk_() {
  var props = PropertiesService.getScriptProperties();
  var sh = sheet_(SHEETS.LOG);
  var last = sh.getLastRow();
  if (last < 2 || props.getProperty('NT_LOG') === String(last)) return; // 沒有新的紀錄
  var told = true;
  var from = Math.max(2, last - 2999);
  var since = fmtTime_(new Date(Date.now() - 3600 * 1000));
  var who = {};
  sh.getRange(from, 1, last - from + 1, 7).getValues().forEach(function (r) {
    var t = r[0] instanceof Date ? fmtTime_(r[0]) : String(r[0]);
    if (t < since || r[2] !== '後台修改' || r[4] !== FIELD_LABEL.payStatus) return;
    var u = String(r[1]);
    if (!has_(who, u)) who[u] = {};
    if (r[6] === '已取消' || r[6] === '已退款' || r[5] === '下單成功') who[u][r[3]] = r[6];
    else delete who[u][r[3]];
  });
  Object.keys(who).forEach(function (u) {
    var ids = Object.keys(who[u]);
    var key = 'bulk|' + u;
    var x = ntState_()[key];
    if (x && Date.now() - x.at > 3600 * 1000) ntClear_(key); // 上一批寄過超過 1 小時：現在這些是新的一批
    if (ids.length < NT_BULK) return;
    var kinds = {};
    ids.forEach(function (id) { kinds[who[u][id]] = (kinds[who[u][id]] || 0) + 1; });
    var a = readAdmins_().filter(function (x) { return x.email === u.toLowerCase(); })[0];
    var sent = ntProblem_(key, 1, '有人一次改了 ' + ids.length + ' 筆訂單，請確認', [
      (a ? ROLE_TEXT[a.role] + (a.name ? ' ' + a.name : '') : u) + ' 在 1 小時內改了 ' + ids.length + ' 筆：' + Object.keys(kinds).map(function (k) { return '改成「' + k + '」' + kinds[k] + ' 筆'; }).join('、') + '。', '',
      '是正常處理的話，不用理會。', '按錯的話：後台「備份」→「全部備份」→「和現在比」→「備份之後改過的」，可以整組退回。']);
    if (!sent) told = false;
  });
  if (told) props.setProperty('NT_LOG', String(last)); // 信沒寄出去：下次再看一次
}

/** 自動同步跑完：哪幾團的表單讀不到，或因為列被刪、被排序而暫停 */
function ntForms_(report) {
  var bad = report.filter(function (r) { return !r.ok; });
  if (!bad.length) { ntClear_('form'); return; }
  ntProblem_('form', bad.some(function (r) { return r.blocked; }) ? 1 : 2, bad.length + ' 團的表單有問題，已暫停更新', [
    '這幾團的 Google 表單回應讀不到、有人刪除或排序了裡面的列，或「產品來源」填錯了：' + bad.map(function (r) { return r.productName; }).join('、'),
    '已經匯入的訂單不受影響，但新訂單暫時進不來。', '', '怎麼處理：打開後台的「要處理」看原因。通常到那份回應試算表按「檔案 → 版本記錄」還原就好。']);
}

/** 備份比對發現少了東西：每次新發現都馬上寄 */
function ntLost_(t, w) {
  ntClear_('lost');
  ntLostMail_({ t: t, w: w });
}
function ntLostMail_(al) {
  ntProblem_('lost', 1, '備份發現資料少了', [al.t.slice(0, 16) + ' 的備份和上一份比：' + bkWarnText_(al.w) + '。', '出事前那份備份已經留住，不會被蓋掉。', '',
    '怎麼處理：打開後台「備份」，按「看是哪些，補回來」。', '是你自己清掉的話，按「這是正常的，不用提醒」。']);
}

/** 每週一封。沒收到＝排程停了、授權失效，或 Google 帳號出事 */
function ntWeekly_(made) {
  var props = PropertiesService.getScriptProperties();
  if (Date.now() - Number(props.getProperty('NT_WEEK') || 0) < NT_WEEK_MS) return;
  var h = backupHealth_();
  var ok = ntSend_(h.alert ? '每週報告：有事情還沒處理' : '每週報告：一切正常', [
    h.alert ? '還沒處理：' + bkWarnText_(h.alert.w) + '。請打開後台「備份」。' : '備份正常，資料都在。',
    '今天存了 ' + made.o + ' 筆訂單，現在有 ' + h.count + ' 份備份。',
    h.dlLate ? '這週還沒下載備份到電腦：後台「備份」→「下載 Excel」。' : '上次下載到電腦：' + h.dl.slice(0, 10) + '。', '',
    '這封信每週寄一次。哪一週沒收到，請打開後台看看，可能是系統停了，或 Google 帳號出問題。']);
  if (ok) props.setProperty('NT_WEEK', String(Date.now()));
}

/** 後台「寄一封測試信」 */
function apiTestMail_() {
  var cache = CacheService.getScriptCache();
  if (cache.get('nt_test')) throw userErr_('LIMIT', '剛剛才寄過，請先看信箱（也看一下垃圾信）');
  if (!ntTo_().length) throw userErr_('BAD_REQUEST', '名單裡還沒有啟用的系統管理者');
  if (!ntSend_('測試信', ['收到這封，代表通知設定好了。'])) throw userErr_('MAIL', '信寄不出去，請到 Apps Script 執行 testNotify，照畫面允許寄信');
  cache.put('nt_test', '1', 300);
  return apiBackupList_();
}

/** 在 Apps Script 編輯器執行：第一次會要求允許「以你的名義寄信」，然後寄一封測試信給系統管理者 */
function testNotify() {
  var left = MailApp.getRemainingDailyQuota(); // 沒有授權時在這裡就會停下來，跳出授權畫面
  var to = ntTo_();
  if (!to.length) throw new Error('「管理員」工作表裡沒有啟用的「系統管理者」，不知道要寄給誰');
  if (!ntSend_('測試信', ['收到這封，代表通知設定好了。'])) throw new Error('信寄不出去：' + PropertiesService.getScriptProperties().getProperty('NT_ERR'));
  Logger.log('已寄給 ' + to.length + ' 位系統管理者。今天還能寄 ' + (left - to.length) + ' 封');
}

// ============================================================
// 安裝與維護（在 Apps Script 編輯器中手動執行）
// ============================================================

var DEFAULT_PRODUCTS = [
  ['A', '刺青吊飾'],
  ['B', '最短的捷徑就是繞遠路吊飾'],
  ['C', '最短的捷徑就是繞遠路手環'],
  ['D', '虎爺紅色春聯'],
  ['E', '機甲手環'],
];

/** 第一次使用：建立所有工作表（已存在的工作表不會被覆蓋） */
function setup() {
  // 獨立的 Apps Script 專案：第一次執行時自動建立「團購管理總表」，之後都用同一份
  var props = PropertiesService.getScriptProperties();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss && props.getProperty('SS_ID')) ss = SpreadsheetApp.openById(props.getProperty('SS_ID'));
  if (!ss) ss = SpreadsheetApp.create('一滴成島 團購管理總表');
  props.setProperty('SS_ID', ss.getId());
  var owner = Session.getEffectiveUser().getEmail();

  ensureSheet_(ss, SHEETS.SETTINGS, ['項目', '內容', '說明'], [
    ['GOOGLE_CLIENT_ID', '', '在 Google Cloud 建立的 OAuth 用戶端 ID（見部署教學）'],
    ['系統名稱', '一滴成島', '顯示在網頁標題'],
    ['公告', '', '顯示在消費者查詢頁最上方，例如出貨時間'],
    ['聯絡方式', '', '客人有問題時要寄到哪裡，填系統管理者的信箱（客人看得到）'],
    ['好賣+商品金額', String(HM_ITEM_DEFAULT), '匯出好賣+匯單檔的「商品金額」（消費者取貨時付的一部分）'],
    ['好賣+運費', String(HM_SHIP_DEFAULT), '匯出好賣+匯單檔的「運費金額」'],
  ]);
  ensureSheet_(ss, SHEETS.ADMINS, ['Email', '名稱', '啟用', '角色'], [[owner, '團購主', '是', '團主']]);
  ensureSheet_(ss, SHEETS.SOURCES, SOURCE_BASE_HEAD.concat(MAP_COLS.map(function (m) { return m[1]; }), [SOURCE_PAY_HEAD]),
    // 真實的回應試算表放在 Sources.local.gs（不會上傳 GitHub），之後執行 applyLocalSources 填入
    DEFAULT_PRODUCTS.map(function (p) {
      return [p[0], p[1], '', '', '是', '', DEFAULT_ADJUST].concat(MAP_COLS.map(function (m) { return m[2]; }), ['']);
    }));
  var orders = ensureSheet_(ss, SHEETS.ORDERS, ORDER_FIELDS.map(function (f) { return f[1]; }), []);
  var log = ensureSheet_(ss, SHEETS.LOG, LOG_HEAD, []);
  var msg = ensureSheet_(ss, SHEETS.MSG, MSG_HEAD, []);

  [orders, log, msg].forEach(function (sh) { protect_(sh); });

  ['工作表1', 'Sheet1'].forEach(function (n) {
    var s = ss.getSheetByName(n);
    if (s && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s);
  });

  addGateRows_();
  readOrders_(); // 檢查「訂單」欄位正確
  Logger.log('setup 完成。總表：' + ss.getUrl() + '　管理員：' + owner);
}

/** 直接改這張工作表時，試算表會跳出提醒 */
function protect_(sh) {
  if (!sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) {
    sh.protect().setDescription('請從後台網頁修改，不要直接編輯').setWarningOnly(true);
  }
}

function ensureSheet_(ss, name, header, rows) {
  var sh = ss.getSheetByName(name);
  if (sh) return sh;
  sh = ss.insertSheet(name);
  var data = [header].concat(rows);
  sh.getRange(1, 1, data.length, header.length).setValues(data.map(safeRow_));
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, header.length).setFontWeight('bold').setBackground('#eef2f7');
  return sh;
}

/**
 * 把 Sources.local.gs 的「回應試算表」和「啟用」寫進「產品來源」。
 * 只改這兩格（產品名稱有填才改）；好賣+連結、匯款加減、欄位對應都不會動。
 * 之後新增或更換回應試算表：改 Sources.local.gs → 上傳 → 在編輯器執行這個函式。
 * Sources.local.gs 的格式：var LOCAL_SOURCES = [['B', '產品名稱', '回應試算表網址', '是'], ...];
 */
function applyLocalSources() {
  if (typeof LOCAL_SOURCES === 'undefined' || !LOCAL_SOURCES.length) throw new Error('找不到 Sources.local.gs 的 LOCAL_SOURCES');
  return withLock_(function () {
    var sh = sheet_(SHEETS.SOURCES);
    var v = sh.getDataRange().getValues();
    var head = v[0].map(function (h) { return String(h).trim(); });
    var cName = head.indexOf('產品名稱'), cRef = head.indexOf('回應試算表ID或網址'), cOn = head.indexOf('啟用');
    if (cName < 0 || cRef < 0 || cOn < 0) throw new Error('「產品來源」的標題列不完整');
    var rowOf = {};
    v.slice(1).forEach(function (r, i) { rowOf[String(r[0]).trim().toUpperCase()] = i + 2; });
    var done = [];
    LOCAL_SOURCES.forEach(function (p) {
      var code = String(p[0]).trim().toUpperCase();
      var row = rowOf[code];
      if (!row) { done.push(code + '：產品來源沒有這個代碼，略過'); return; }
      if (p[1]) sh.getRange(row, cName + 1).setValue(safeCell_(String(p[1])));
      sh.getRange(row, cRef + 1).setValue(safeCell_(String(p[2] || '')));
      var on = p[3] ? String(p[3]) : (p[2] ? '是' : '否');
      sh.getRange(row, cOn + 1).setValue(on);
      done.push(code + '：' + (p[2] ? '已設定回應試算表' : '沒有回應試算表') + '，啟用＝' + on);
    });
    bumpDataVersion_();
    done.forEach(function (d) { Logger.log(d); });
    return done;
  });
}

/**
 * 回應試算表對錯團時使用：把 fromCode 的訂單整批改到 toCode（訂單編號 B-0012 → A-0012）。
 * 目標團必須還沒有任何訂單；對帳、出貨狀態和備註都保留。改完要再把「產品來源」設定正確再同步。
 */
function moveProductOrders_(fromCode, toCode, toName) {
  fromCode = String(fromCode).toUpperCase(); toCode = String(toCode).toUpperCase();
  if (!/^[A-Z0-9]+$/.test(fromCode) || !CODE_RE.test(toCode) || fromCode === toCode) throw new Error('產品代碼不正確（新的代碼只能是 1 個英文字母 A～Z）');
  return withLock_(function () {
    var t = readOrders_();
    var from = [], hasTo = 0;
    t.rows.forEach(function (r, i) {
      if (r[F.product] === fromCode) from.push(i);
      if (r[F.product] === toCode) hasTo++;
    });
    if (hasTo) throw new Error(toCode + ' 已經有 ' + hasTo + ' 筆訂單，不能合併，已停止（沒有改任何資料）');
    if (!from.length) return 0;
    var touched = {}, now = nowStr_(), user = Session.getEffectiveUser().getEmail();
    from.forEach(function (i) {
      var r = t.rows[i];
      var newId = toCode + String(r[F.orderId]).slice(fromCode.length);
      if (t.byId[newId] !== undefined) throw new Error('訂單編號 ' + newId + ' 已存在，已停止（沒有改任何資料）');
    });
    from.forEach(function (i) {
      var r = t.rows[i];
      r[F.orderId] = toCode + String(r[F.orderId]).slice(fromCode.length);
      r[F.product] = toCode;
      if (r[F.join]) r[F.join] = joinIds_(r).map(function (id) { return toCode + id.slice(fromCode.length); }).join('+');
      if (toName) r[F.productName] = toName;
      r[F.version] = Number(r[F.version]) + 1;
      r[F.updatedAt] = now;
      r[F.updatedBy] = user;
      touched[i] = 1;
    });
    writeOrders_(t, touched);
    appendLog_([[now, user, '改到別團', fromCode + '-* → ' + toCode + '-*', '產品代碼', fromCode, toCode + '（' + from.length + ' 筆）']]);
    bumpDataVersion_();
    Logger.log(fromCode + ' 的 ' + from.length + ' 筆訂單已改到 ' + toCode);
    return from.length;
  });
}

/** 開啟自動同步（每 10 分鐘） */
function installAutoSync() {
  removeAutoSync();
  ScriptApp.newTrigger('autoSync').timeBased().everyMinutes(10).create();
  Logger.log('已開啟每 10 分鐘自動同步');
}

function removeAutoSync() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === 'autoSync') ScriptApp.deleteTrigger(tr);
  });
}

/** 手動同步一次（在編輯器中執行，結果看「執行記錄」） */
function syncNow() {
  var report = syncAll_(Session.getEffectiveUser().getEmail(), { force: false, accept: [] });
  report.forEach(function (r) {
    Logger.log(r.productName + '：' + (r.ok ? '完成' : '未完成') + '｜表單 ' + r.sourceCount + ' 筆，系統 ' + r.systemCount +
      ' 筆，新增 ' + r.added + '，變動 ' + r.changed + (r.verified ? '｜筆數一致' : '｜筆數不一致或未同步') + (r.message ? '｜' + r.message : ''));
  });
}

// ============================================================
// 測試資料
// ============================================================

// 測試回應表的標題，和真實的「飄帶吊飾訂購表單」一樣（含長標題、空白的「分數」欄）
var DEMO_HEAD = [
  '時間戳記', '電子郵件地址', '分數', '第 3 欄', '訂購數量', '名字', '脆帳號/LINE', '電話',
  '匯款金額：\n**訂購金額+5(包材費)-21(開賣場)=實際轉帳金額**',
  '匯款末五碼： (匯款後請再次通知小編~以便確認收件資訊)*',
  '【出貨通知】\n**請務必幫小編填寫正確~~以便訂單確認及出貨通知**',
  '全家門市及門市店號', '備註或特殊需求',
];
// 「虎爺紅色春聯」表單：兩個 Email 欄、組數用填的、單價寫在標題、沒有門市和備註
var DEMO_HEAD_TIGER = [
  '時間戳記', '電子郵件地址', '電子郵件', '第 3 欄', '訂購數量（1組5張$150）\n請填組數', '名字', '脆帳號/LINE', '電話',
  '匯款金額\n**訂購金額+5(包材費)-21(開賣場)=實際轉帳金額**',
  '匯款末五碼： (匯款後請再次通知小編~以便確認收件資訊)**',
  '【出貨通知】\n**請務必幫小編填寫正確~~以便訂單確認及出貨通知**',
];
var DEMO = {
  A: { item: '刺青吊飾', opts: [['一組10條', 450], ['一組20條', 900], ['一組30條', 1350]] },
  B: { item: '繞遠路吊飾', opts: [['單個', 220], ['三個', 600]] },
  C: { item: '繞遠路手環', opts: [['S', 350], ['M', 350], ['L', 380]] },
  D: { item: '虎爺紅色春聯', unit: 150 },
  E: { item: '機甲吊飾', opts: [['銀色', 250], ['黑色', 250], ['金色', 280]] },
};

/**
 * 產生 5 張假的表單回應試算表（每張 500 筆，格式和真實表單一樣），並填入「產品來源」。
 * 只會填「回應試算表ID」還是空白的產品，不會動到已設定好的真實來源。
 * 你自己的 email 會出現在幾筆訂單裡，方便測試消費者查詢頁。
 */
function createDemoData() {
  var perProduct = 500;
  var owner = Session.getEffectiveUser().getEmail();
  var sh = sheet_(SHEETS.SOURCES);
  var v = sh.getDataRange().getValues();
  var head = v[0].map(function (h) { return String(h).trim(); });
  var refCol = head.indexOf('回應試算表ID或網址');
  var props = PropertiesService.getScriptProperties();
  var demoIds = JSON.parse(props.getProperty('DEMO_IDS') || '[]');
  var sources = readSources_();
  var made = 0;

  sources.forEach(function (src, si) {
    if (src.ref || src.codeBad) return;
    var conf = DEMO[src.code] || { item: src.name, opts: [['標準款', 200]] };
    var file = SpreadsheetApp.create('【測試】' + src.name + ' 表單回應');
    var rs = file.getSheets()[0];
    var rows = [];
    var base = new Date();
    base.setDate(base.getDate() - 14);
    var head = conf.unit ? DEMO_HEAD_TIGER : DEMO_HEAD;
    for (var i = 0; i < perProduct; i++) {
      var d = conf.unit ? fakeTigerOrder_(conf, i, src.code, src.adjust) : fakeOrder_(conf, i, src.code, src.adjust);
      if ((src.code === 'A' && i === 2) || (src.code === 'B' && i === 9) || (src.code === 'C' && i === 19)) d[conf.unit ? 2 : 1] = owner;
      d[0] = new Date(base.getTime() + i * 37 * 60000 + si * 1000);
      rows.push(d.map(function (x) { return x instanceof Date || typeof x === 'number' ? x : safeCell_(x); }));
    }
    rs.getRange(1, 1, 1, head.length).setValues([head]);
    rs.getRange(2, 1, rows.length, head.length).setValues(rows);
    sh.getRange(si + 2, refCol + 1).setValue(file.getId());
    demoIds.push(file.getId());
    made++;
  });
  props.setProperty('DEMO_IDS', JSON.stringify(demoIds));
  Logger.log('已建立 ' + made + ' 張測試回應表。接著在後台按「更新訂單」，或執行 syncNow()');
}

/** 一列假的表單回應（照 DEMO_HEAD 的順序），包含消費者常見的各種填法 */
function fakeOrder_(conf, i, code, adjust) {
  var sur = '陳林黃張李王吳劉蔡楊許鄭謝洪郭邱曾廖賴徐周葉蘇莊呂江何蕭羅高';
  var giv = '怡君雅婷家豪志明淑芬冠宇宜蓁承恩佳穎俊傑詩涵柏翰欣怡宗翰雅雯彥廷思妤';
  var r = function (n) { return Math.floor(Math.random() * n); };
  var name = sur.charAt(r(sur.length)) + giv.charAt(r(giv.length)) + giv.charAt(r(giv.length));
  var domains = ['gmail.com', 'gmail.com', 'gmail.com', 'yahoo.com.tw', 'hotmail.com', 'icloud.com'];
  var email = 'test' + code.toLowerCase() + pad_(i + 1, 4) + '@' + domains[r(domains.length)];
  var picks = [conf.opts[r(conf.opts.length)]];
  if (Math.random() < 0.04 && conf.opts.length > 1) picks = conf.opts.slice(0, 2); // 複選
  var amount = picks.reduce(function (t, o) { return t + o[1]; }, 0);
  var expected = amount + (adjust || 0);
  var opt = picks.map(function (o, k) { return o[0] + ' ' + (k % 2 ? '$' : '') + o[1]; }).join(', ');
  var paid = Math.random() < 0.95;
  var x = Math.random();
  var pay = !paid ? '' : x < 0.7 ? String(expected) : x < 0.85 ? amount + '+5-21=' + expected : x < 0.93 ? String(amount + 5) : '$' + expected;
  var l5 = pad_(r(100000), 5);
  var last5 = !paid ? '' : Math.random() < 0.95 ? l5 : '末五碼：' + l5;
  return [
    '', email, '', conf.item, opt, name, 'user_' + code.toLowerCase() + (i + 1), '09' + pad_(r(100000000), 8),
    pay, last5, Math.random() < 0.75 ? 'Threads' : 'LINE',
    '全家' + ['中山', '信義', '板橋文化', '台中公益', '高雄民族'][r(5)] + '店 ' + pad_(r(1000000), 6),
    Math.random() < 0.15 ? '想跟朋友一起寄' : '',
  ];
}

/** 一列假的「虎爺」格式回應：組數用填的（1、2組、1組5張） */
function fakeTigerOrder_(conf, i, code, adjust) {
  var base = fakeOrder_({ item: conf.item, opts: [['x', 0]] }, i, code, adjust);
  var r = function (n) { return Math.floor(Math.random() * n); };
  var n = 1 + r(3);
  var expected = n * conf.unit + (adjust || 0);
  var x = Math.random();
  var paid = base[9] !== '';
  var pay = !paid ? '' : x < 0.75 ? String(expected) : x < 0.88 ? conf.unit + '*' + n + '+5-21=' + expected : x < 0.94 ? String(expected + 5) : expected + 21 + '(忘記扣21元)';
  return [
    '', Math.random() < 0.2 ? base[1] : '', base[1], conf.item, ['' + n, n + '組', n + '組5張'][r(3)], base[5], base[6], base[7],
    pay, base[9], base[10],
  ];
}

/**
 * （已經有真的團時，請改用後台「更多」→「清除測試團」，可以只清一團。）
 * 測試完要換成真實資料時執行：清空「訂單」與「修改紀錄」，並清掉「產品來源」裡的測試 ID。
 * 只有在所有產品來源都是 createDemoData 建立的測試表時才會執行，避免誤刪真實訂單。
 */
function clearTestData() {
  var props = PropertiesService.getScriptProperties();
  var demoIds = JSON.parse(props.getProperty('DEMO_IDS') || '[]');
  var sources = readSources_();
  var real = sources.filter(function (s) { return s.ref && demoIds.indexOf(extractId_(s.ref)) < 0; });
  if (real.length) {
    throw new Error('「產品來源」中有非測試的回應表（' + real.map(function (s) { return s.name; }).join('、') + '），為避免刪除真實訂單，已停止。');
  }
  withLock_(function () {
    var o = sheet_(SHEETS.ORDERS);
    if (o.getLastRow() > 1) o.getRange(2, 1, o.getLastRow() - 1, o.getLastColumn()).clearContent();
    var l = sheet_(SHEETS.LOG);
    if (l.getLastRow() > 1) l.getRange(2, 1, l.getLastRow() - 1, l.getLastColumn()).clearContent();
    var sh = sheet_(SHEETS.SOURCES);
    var v = sh.getDataRange().getValues();
    var refCol = v[0].map(function (h) { return String(h).trim(); }).indexOf('回應試算表ID或網址');
    for (var i = 1; i < v.length; i++) {
      if (demoIds.indexOf(extractId_(v[i][refCol])) >= 0) sh.getRange(i + 1, refCol + 1).setValue('');
    }
    props.deleteProperty('LAST_SYNC');
    bumpDataVersion_();
  });
  Logger.log('測試資料已清除。雲端硬碟中的【測試】回應表可以手動刪除。');
}
