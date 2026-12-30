// 模擬 Google Apps Script 環境（SpreadsheetApp 等），讓 Code.gs 能在本機用 Node 測試。
// 刻意模擬試算表的「自動轉型」：沒加 ' 的數字字串會變成數字（電話開頭 0 會掉）、= 開頭會變公式，
// 這樣才能真正驗證程式有正確處理。
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function fmt(d, pattern) {
  const t = new Date(d.getTime() + 8 * 3600 * 1000); // Asia/Taipei
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return pattern
    .replace('yyyy', t.getUTCFullYear())
    .replace('MM', p(t.getUTCMonth() + 1))
    .replace('dd', p(t.getUTCDate()))
    .replace('HH', p(t.getUTCHours()))
    .replace('mm', p(t.getUTCMinutes()))
    .replace('ss', p(t.getUTCSeconds()));
}

function coerce(v) {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'string') return v;
  if (v.length > 50000) throw new Error('一格最多 50000 個字');
  if (v.startsWith("'")) return v.slice(1);
  if (v.startsWith('=')) return { __formula: v };
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(v)) {
    // 中文試算表會把「2026/12/13 上午 10:01:00」當成日期
    const m = v.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})\s*(上午|下午)?\s*(\d{1,2})?:?(\d{2})?:?(\d{2})?/);
    let h = Number(m[5] || 0);
    if (m[4] === '下午' && h < 12) h += 12;
    if (m[4] === '上午' && h === 12) h = 0;
    return new Date(Date.UTC(+m[1], m[2] - 1, +m[3], h - 8, +(m[6] || 0), +(m[7] || 0)));
  }
  return v;
}
function readCell(v) {
  if (v === undefined || v === null) return '';
  if (v && v.__formula) return '#FORMULA!';
  return v;
}
function displayCell(v) {
  v = readCell(v);
  if (v instanceof Date) {
    const t = new Date(v.getTime() + 8 * 3600 * 1000);
    return `${t.getUTCFullYear()}/${t.getUTCMonth() + 1}/${t.getUTCDate()} ${t.getUTCHours()}:${String(t.getUTCMinutes()).padStart(2, '0')}:${String(t.getUTCSeconds()).padStart(2, '0')}`;
  }
  return String(v);
}

class MockRange {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  _grid(fn) {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = this.sheet.data[this.r - 1 + i] || [];
      const o = [];
      for (let j = 0; j < this.nc; j++) o.push(fn(row[this.c - 1 + j]));
      out.push(o);
    }
    return out;
  }
  getValues() { return this._grid(readCell); }
  getDisplayValues() { return this._grid(displayCell); }
  setValues(vals) {
    if (vals.length !== this.nr || vals.some((r) => r.length !== this.nc)) throw new Error('setValues 尺寸不符');
    for (let i = 0; i < this.nr; i++) {
      const ri = this.r - 1 + i;
      while (this.sheet.data.length <= ri) this.sheet.data.push([]);
      for (let j = 0; j < this.nc; j++) this.sheet.data[ri][this.c - 1 + j] = coerce(vals[i][j]);
    }
    this.sheet.writes++;
    return this;
  }
  setValue(v) { return this.setValues([[v]]); }
  setNumberFormat() { return this; }
  clearContent() { return this.setValues(this._grid(() => '')); }
  setFontWeight() { return this; }
  setBackground() { return this; }
}

class MockSheet {
  constructor(name) { this.name = name; this.data = []; this.maxRows = 1000; this.protections = []; this.writes = 0; }
  getName() { return this.name; }
  setName(n) { this.name = n; return this; }
  appendRow(row) {
    const r = this.getLastRow() + 1;
    this.getRange(r, 1, 1, row.length).setValues([row]);
    return this;
  }
  getLastRow() {
    for (let i = this.data.length - 1; i >= 0; i--) if ((this.data[i] || []).some((v) => v !== '' && v != null)) return i + 1;
    return 0;
  }
  getLastColumn() {
    let m = 0;
    this.data.forEach((r) => { for (let j = (r || []).length - 1; j >= 0; j--) if (r[j] !== '' && r[j] != null) { m = Math.max(m, j + 1); break; } });
    return m;
  }
  getMaxRows() { return Math.max(this.maxRows, this.data.length); }
  deleteRows(at, n) { // 和 Google 一樣：不能把標題以外的列刪光
    if (at < 2 || n < 1 || at + n - 1 > this.getMaxRows()) throw new Error('範圍錯誤');
    if (this.getMaxRows() - n < 2) throw new Error('您無法刪除所有未凍結的列');
    const max = this.getMaxRows() - n;
    this.data.splice(at - 1, n);
    this.maxRows = max;
    this.writes++;
  }
  insertRowsAfter(_after, n) { this.maxRows = this.getMaxRows() + n; }
  getMaxColumns() { return Math.max(this.maxCols || 26, this.getLastColumn()); }
  insertColumnsAfter(_after, n) { this.maxCols = this.getMaxColumns() + n; }
  getRange(r, c, nr = 1, nc = 1) {
    if (r < 1 || c < 1 || nr < 1 || nc < 1) throw new Error(`範圍錯誤 ${r},${c},${nr},${nc}`);
    if (r + nr - 1 > this.getMaxRows()) throw new Error('超出試算表列數範圍');
    return new MockRange(this, r, c, nr, nc);
  }
  getDataRange() { return new MockRange(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  setFrozenRows() {}
  setColumnWidth() { return this; }
  clearContents() { this.data = []; return this; }
  protect() { const p = { setDescription: () => p, setWarningOnly: () => p }; this.protections.push(p); return p; }
  getProtections() { return this.protections; }
}

class MockSpreadsheet {
  constructor(id, name) { this.id = id; this.name = name; this.sheets = []; }
  getId() { return this.id; }
  rename(n) { this.name = n; }
  getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id + '/edit'; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  getSheets() { return this.sheets.slice(); }
  insertSheet(n) { const s = new MockSheet(n); this.sheets.push(s); return s; }
  deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); }
}

function b64url(obj) { return Buffer.from(JSON.stringify(obj)).toString('base64url'); }

function seededRandom(seed) {
  let x = seed >>> 0;
  return () => { x = (x + 0x6D2B79F5) >>> 0; let t = x; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function createEnv(opts = {}) {
  const owner = opts.owner || 'owner.test@gmail.com';
  const files = {};
  let n = 0;
  const newId = () => 'MOCKID' + String(++n).padStart(30, '0');
  const master = new MockSpreadsheet(newId(), '團購管理總表');
  master.insertSheet('工作表1');
  files[master.id] = master;
  const cache = new Map();
  const props = new Map();
  const logs = [];
  const triggers = [];
  const mails = []; // 寄出去的信；mails.down＝寄不出去（沒授權、超過額度）
  let fetchCount = 0;
  const map = { count: 0, down: '', html: '', stores: [
    ['022130', '六張黎店', '台北市信義區和平東路三段387號'], ['022131', '樹林新柑園店', '新北市樹林區柑園街一段302號1樓'],
    ['022132', '八德新市店', '桃園市八德區興豐路485號'], ['011111', '別間店', '台北市測試路1號'],
    ['019399', '台北１０１店', '台北市信義區市府路45號B1'], ['026048', '竹崎中山店', '嘉義縣竹崎鄉中山路282號'], ['018152', '宜蘭中山店', '宜蘭市中山路三段210號'],
    ['015555', '新市店', '台南市新市區中正路1號'],
  ] };

  const env = {
    SpreadsheetApp: {
      getActiveSpreadsheet: () => (opts.standalone ? null : master), // standalone：獨立的 Apps Script 專案
      openById: (id) => { if (!files[id]) throw new Error('找不到檔案'); return files[id]; },
      create: (name) => { const s = new MockSpreadsheet(newId(), name); s.insertSheet('表單回應 1'); files[s.id] = s; return s; },
      flush: () => {},
      ProtectionType: { SHEET: 'SHEET' },
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      getUuid: () => crypto.randomUUID(),
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, s) => Array.from(crypto.createHash(alg).update(String(s), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
      formatDate: (d, _tz, p) => fmt(d, p),
      base64DecodeWebSafe: (s) => Array.from(Buffer.from(s, 'base64url')),
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes.map((b) => (b + 256) % 256)).toString('utf8') }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) ? cache.get(k) : null),
        put: (k, v) => { if (String(v).length > 100000) throw new Error('快取值太大'); cache.set(k, String(v)); },
        remove: (k) => cache.delete(k),
      }),
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (props.has(k) ? props.get(k) : null),
        setProperty: (k, v) => { if (String(v).length > 9000) throw new Error('屬性值超過 9KB'); props.set(k, String(v)); },
        deleteProperty: (k) => props.delete(k),
      }),
    },
    MailApp: {
      getRemainingDailyQuota: () => 100 - mails.length,
      sendEmail: (m) => { if (mails.down) throw new Error('沒有寄信權限'); mails.push(m); },
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => owner }) },
    UrlFetchApp: {
      // 全家門市地圖（storeList.aspx）：網頁格式和真的一樣
      fetchAll: (reqs) => reqs.map((q) => {
        map.count++;
        if (map.down === 'throw') throw new Error('DNS error');
        const u = new URL(q.url);
        const type = u.searchParams.get('searchType');
        const w = u.searchParams.get('searchWord');
        const hits = map.stores.filter((s) => (type === '2' ? s[0] === w : s[1].includes(w)));
        const html = '<ul><li><a href=\'#\'>' + (type === '2' ? '店鋪代號(' : '店鋪名稱(') + w + ')搜尋</a></li></ul>' + hits.map((s) => `<tr style="cursor:pointer" onclick='goNext(&quot;${s[0]}&quot;,&quot;全家${s[1]}&quot;)'>
                <td class="StoreListM "><span class="StoreName">全家${s[1]}</span><br />
                  <span class="StoreAddr">${s[2]}</span></td></tr>`).join('');
        return { getResponseCode: () => (map.down ? 503 : 200), getContentText: () => (map.down ? 'busy' : map.html || html) };
      }),
      fetch: (url) => {
        fetchCount++;
        const tok = decodeURIComponent(url.split('id_token=')[1]);
        const [, payload, sig] = tok.split('.');
        if (sig !== 'validsig') return { getResponseCode: () => 400, getContentText: () => '{}' };
        const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(Object.assign({}, p, { exp: String(p.exp), email_verified: 'true' })) };
      },
    },
    ContentService: {
      MimeType: { JSON: 'json', TEXT: 'text' },
      createTextOutput: (s) => ({ setMimeType() { return this; }, getContent: () => s }),
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      newTrigger: (fn) => {
        const tr = { getHandlerFunction: () => fn, when: '' };
        const create = () => { triggers.push(tr); return tr; };
        return { timeBased: () => ({
          everyMinutes: (m) => { tr.when = 'every ' + m + ' min'; return { create }; },
          everyDays: (d) => ({ atHour: (h) => { tr.when = 'every ' + d + ' day at ' + h; return { create }; } }),
        }) };
      },
      deleteTrigger: (tr) => { const i = triggers.indexOf(tr); if (i >= 0) triggers.splice(i, 1); },
    },
    // 測試資料用固定的亂數種子：每次跑出一樣的資料，測試結果才不會時好時壞
    Math: Object.assign(Object.create(Math), { random: seededRandom(opts.seed || 20261215) }),
    Logger: { log: (s) => logs.push(s) },
    LOCAL_SOURCES: opts.localSources,
    console: { error: (...a) => logs.push('ERR ' + a.join(' ')), log: (...a) => logs.push('LOG ' + a.join(' ')) },
  };

  const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
  const names = Object.keys(env);
  const exportsList = ['doPost', 'migrateShipFlow', 'storeHint_', 'storeKey_', 'doGet', 'setup', 'createDemoData', 'syncAll_', 'syncNow', 'clearTestData', 'readOrders_',
    'normEmail_', 'packStop_', 'askAdmin_', 'initialPayStatus_', 'amountCheck_', 'parsePay_', 'parseLast5_', 'qtyOf_', 'unitPrice_', 'keyedHash_', 'sha256_', 'zhNum_', 'parseFormTime_', 'parseAdjust_', 'maskName_', 'maskPhone_', 'F', 'ORDER_FIELDS', 'SHEETS', 'autoSync', 'installAutoSync', 'applyLocalSources', 'moveProductOrders_', 'cleanHaomaiNo_', 'writeOrders_', 'bumpDataVersion_', 'readSources_', 'safeUrl_', 'normPhone_', 'publicSettings_', 'storeCheckOf_', 'checkStorePairs_', 'phoneMark_', 'phoneOk_', 'shipMark_', 'readMark_', 'sentMark_', 'sentDay_', 'publicShip_', 'publicOrder_', 'phoneBadText_', 'dataProblem_', 'exportProblem_', 'batchProblem_', 'shipHold_', 'setBatchInfo_', 'shipTime_', 'plans_', 'wishIndex_', 'wishOf_', 'wishSeen_', 'wishOpen_', 'wishKeys_', 'wishWord_, noteOver_', 'overOf_', 'overCut_', 'payUnits_', 'payRows_', 'overLeft_', 'itemDue_', 'codBad_', 'codLocked_', 'payWayOf_', 'packRows_', 'samePack_', 'readMessages_', 'addDays_', 'today_', 'arriveOf_', 'planDates_', 'HOLIDAYS',
    'boards_', 'boardOf_', 'boardSet_', 'boardText_', 'payAsk_', 'BOARD_STAGE', 'BOARD_PARTS', 'BOARD_NOTE_MAX', 'BOARD_MS', 'PLAN_MAX_DAYS',
    'testNotify', 'autoBackup', 'installAutoBackup', 'rebuildMaster', 'purgeBackups', 'bkIndex_', 'bkSaveIndex_', 'bkGood_', 'cleared_', 'testGroups_', 'codeBad_', 'bkAliveSources_', 'watch_', 'codeKey_', 'gateCell_', 'isTime_', 'bkKeepConfirm_'];
  // eslint-disable-next-line no-new-func
  const factory = new Function(...names, code + '\nreturn {' + exportsList.join(',') + '};');
  const gas = factory(...names.map((k) => env[k]));

  const CLIENT_ID = 'test-client.apps.googleusercontent.com';
  function token(email, o = {}) {
    const payload = {
      aud: o.aud || CLIENT_ID,
      iss: 'https://accounts.google.com',
      email,
      exp: Math.floor(Date.now() / 1000) + (o.expIn === undefined ? 3600 : o.expIn),
    };
    return b64url({ alg: 'RS256' }) + '.' + b64url(payload) + '.' + (o.badSig ? 'forged' : 'validsig');
  }
  function call(email, action, payload = {}, tokOpts) {
    const body = Object.assign({ action, token: email ? token(email, tokOpts) : '' }, payload);
    const out = gas.doPost({ postData: { contents: JSON.stringify(body) } });
    return JSON.parse(out.getContent());
  }
  function setSetting(key, value) {
    const sh = master.getSheetByName('設定');
    const v = sh.getDataRange().getValues();
    const i = v.findIndex((r) => r[0] === key);
    sh.getRange(i + 1, 2).setValue(value);
    cache.clear();
  }

  return { map, triggers, mails, gas, env, master, files, cache, props, logs, owner, CLIENT_ID, token, call, setSetting, fetchCount: () => fetchCount };
}

module.exports = { createEnv, MockSheet, MockSpreadsheet };
