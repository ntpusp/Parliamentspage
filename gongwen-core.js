/**
 * 公文生成：前後端共用核心（純函式，不碰試算表、雲端硬碟或網頁）
 *
 * 同一份程式放在兩個地方，內容必須一致：
 *   1. GitHub 網站：gongwen-core.js（index.html 以 <script src> 載入）
 *   2. Apps Script：新增檔案「公文核心.gs」，整份貼上
 * 修改其中一份時，請把另一份也換成相同內容。
 *
 * 內容：民國日期、法規名稱引號、令文句型、說明／辦法項次、清單標題、必填檢查、版面模型（函、令）。
 * 版面模型以「點（pt）」為單位，由後端轉成 Google 文件後匯出 PDF；預覽與下載使用同一份 PDF。
 */
var GW = (function () {
  'use strict';

  // ===== 句型預設值（實際以試算表「令文句型」工作表為準；工作表空白時才用這裡） =====
  // 可用的代入欄位：{姓名} {職務} {生效日期} {法規} {條次}
  var DEFAULT_TEMPLATES = {
    '人事任命|無生效日期': '茲任命{姓名}為{職務}。',
    '人事任命|有生效日期': '茲任命{姓名}為{職務}，自{生效日期}生效。',
    '法規制定|預設': '茲制定{法規}，公布之。',
    '法規修正|部分條文（列舉條次）': '茲修正{法規}{條次}條文，公布之。',
    '法規修正|部分條文（未列舉條次）': '茲修正{法規}部分條文，公布之。',
    '法規修正|全文': '茲修正{法規}全文，公布之。',
    '法規廢止|預設': '茲廢止{法規}，公布之。'
  };
  var ORDER_TYPES = ['人事任命', '法規制定', '法規修正', '法規廢止'];
  var SPEEDS = ['普通件', '速件', '最速件'];
  var SECRETS = ['普通', '密', '機密', '極機密', '絕對機密'];
  var MAX_DEPTH = 4; // 一、 → (一) → １、 → (１)

  // ===== 小工具 =====
  function s(v) { return v == null ? '' : String(v); }
  function t(v) { return s(v).replace(/\s+$/, '').replace(/^\s+/, ''); }
  function fill(tpl, map) {
    return s(tpl).replace(/\{([^{}]+)\}/g, function (m, k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : m; });
  }

  /** 2026-12-01 → 中華民國115年12月1日；格式不對回傳空字串 */
  function rocDate(ymd) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t(ymd));
    if (!m) return '';
    var y = +m[1] - 1911, mo = +m[2], d = +m[3];
    if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    return '中華民國' + y + '年' + mo + '月' + d + '日';
  }

  /** 去掉使用者貼上的外層引號（「」『』“”"''），輸出時只保留一組「」 */
  function bareLawName(name) {
    var v = t(name), pairs = [['「', '」'], ['『', '』'], ['“', '”'], ['"', '"'], ['\'', '\''], ['《', '》'], ['〈', '〉']];
    for (var guard = 0; guard < 5; guard++) {
      var hit = false;
      for (var i = 0; i < pairs.length; i++) {
        var a = pairs[i][0], b = pairs[i][1];
        if (v.length >= 2 && v.charAt(0) === a && v.charAt(v.length - 1) === b) { v = t(v.slice(1, -1)); hit = true; }
      }
      if (!hit) break;
    }
    return v;
  }
  function quoteLaw(name) { var v = bareLawName(name); return v ? '「' + v + '」' : ''; }

  /** 條次保留原貌（第二十條之一），只去掉結尾多餘的「條文」，避免輸出「條文條文」 */
  function normArticles(a) { return t(a).replace(/\s*條文\s*$/, ''); }

  /** 令的欄位 → 句型代號與代入值；缺的欄位用〔〕占位 */
  function orderParts(f) {
    f = f || {};
    var type = f.orderType;
    var map = {
      '姓名': t(f.name) || '〔姓名〕',
      '職務': t(f.post) || '〔職務全銜〕',
      '生效日期': rocDate(f.effDate) || '〔生效日期〕',
      '法規': quoteLaw(f.law) || '〔法規名稱〕',
      '條次': normArticles(f.articles) || '〔條次〕'
    };
    var key = '';
    if (type === '人事任命') key = t(f.effDate) ? '人事任命|有生效日期' : '人事任命|無生效日期';
    else if (type === '法規制定') key = '法規制定|預設';
    else if (type === '法規廢止') key = '法規廢止|預設';
    else if (type === '法規修正') {
      if (f.amendMode === '全文') key = '法規修正|全文';
      else if (f.amendMode === '部分') key = normArticles(f.articles) ? '法規修正|部分條文（列舉條次）' : '法規修正|部分條文（未列舉條次）';
      else key = '法規修正|部分條文（未列舉條次）';
    }
    return { key: key, map: map };
  }

  /** 依目前欄位產生令文。templates：{ '類別|情形': 句型 }（可只給部分，其餘用預設） */
  function orderText(f, templates) {
    var p = orderParts(f);
    if (!p.key) return '';
    var tpl = (templates && templates[p.key]) || DEFAULT_TEMPLATES[p.key];
    return fill(tpl, p.map);
  }

  // ===== 項次 =====
  var ZH = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  function zhNum(n) {
    if (n < 10) return ZH[n];
    if (n < 20) return '十' + ZH[n - 10];
    if (n < 100) return ZH[Math.floor(n / 10)] + '十' + ZH[n % 10];
    return String(n);
  }
  function fwNum(n) { return String(n).replace(/[0-9]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 0xFEE0); }); }
  /** level 0：一、　1：(一)　2：１、　3：(１)（文書處理手冊：標號全形，括號半形） */
  function itemLabel(level, n) {
    if (level === 0) return zhNum(n) + '、';
    if (level === 1) return '(' + zhNum(n) + ')';
    if (level === 2) return fwNum(n) + '、';
    return '(' + fwNum(n) + ')';
  }
  /** 標號寬度（以字級的倍數計）：全形字＝1；半形括號用 Times New Roman 量測＝0.333 */
  function labelEm(label) {
    var w = 0;
    for (var i = 0; i < label.length; i++) w += label.charCodeAt(i) < 0x7F ? 0.333 : 1;
    return w;
  }

  /** 巢狀分項 → 平面清單（自動編號；空白項目略過，不留空號） */
  function flatten(items, level, out) {
    out = out || []; level = level || 0;
    var n = 0;
    (items || []).forEach(function (it) {
      var text = t(it && it.text), kids = (it && it.children) || [];
      var hasKids = kids.some(function hasText(k) { return t(k && k.text) || (k && k.children || []).some(hasText); });
      var tb = cleanTable(it && it.table);
      if (!text && !hasKids && !tb) return;
      n++;
      out.push({ level: level, label: itemLabel(level, n), text: text, table: tb });
      if (level + 1 < MAX_DEPTH) flatten(kids, level + 1, out);
    });
    return out;
  }
  function hasItems(items) { return flatten(items).length > 0; }
  /**
   * 表格：rows 為二維陣列，第一列是表頭；merges 為合併儲存格 [{ r, c, rs, cs }]（左上角列、欄與跨幾列、幾欄）。
   * 被合併蓋住的格子內容不印；全空的列、欄會略過（合併範圍跟著調整）。回傳 null 表示沒有內容。
   */
  function cleanMerges(merges, nr, nc) {
    var used = {}, out = [];
    (Array.isArray(merges) ? merges : []).slice(0, 200).forEach(function (m) {
      var r = Math.floor(+(m && m.r)), c = Math.floor(+(m && m.c)), rs = Math.floor(+(m && m.rs)) || 1, cs = Math.floor(+(m && m.cs)) || 1;
      if (!(r >= 0 && c >= 0 && r < nr && c < nc)) return;
      rs = Math.max(1, Math.min(rs, nr - r)); cs = Math.max(1, Math.min(cs, nc - c));
      if (rs === 1 && cs === 1) return;
      for (var i = r; i < r + rs; i++) for (var j = c; j < c + cs; j++) if (used[i + ',' + j]) return;
      for (i = r; i < r + rs; i++) for (j = c; j < c + cs; j++) used[i + ',' + j] = 1;
      out.push({ r: r, c: c, rs: rs, cs: cs });
    });
    return out;
  }
  function cleanTable(tb) {
    var rows = (tb && Array.isArray(tb.rows) ? tb.rows : []).map(function (r) { return (Array.isArray(r) ? r : []).map(function (x) { return t(x); }); });
    var cols = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
    rows.forEach(function (r) { while (r.length < cols) r.push(''); });
    var merges = cleanMerges(tb && tb.merges, rows.length, cols);
    merges.forEach(function (m) { // 被蓋住的格子清空
      for (var i = m.r; i < m.r + m.rs; i++) for (var j = m.c; j < m.c + m.cs; j++) if (i !== m.r || j !== m.c) rows[i][j] = '';
    });
    var keepR = [], keepC = [], i, j;
    for (i = 0; i < rows.length; i++) if (rows[i].some(Boolean)) keepR.push(i);
    for (j = 0; j < cols; j++) if (rows.some(function (r) { return r[j]; })) keepC.push(j);
    if (!keepR.length || !keepC.length) return null;
    var out = keepR.map(function (r) { return keepC.map(function (c) { return rows[r][c]; }); });
    var mOut = [];
    merges.forEach(function (m) {
      var r = keepR.indexOf(m.r), c = keepC.indexOf(m.c);
      var rs = keepR.filter(function (x) { return x >= m.r && x < m.r + m.rs; }).length, cs = keepC.filter(function (x) { return x >= m.c && x < m.c + m.cs; }).length;
      if (r > -1 && c > -1 && (rs > 1 || cs > 1)) mOut.push({ r: r, c: c, rs: rs, cs: cs });
    });
    var res = { rows: out };
    if (mOut.length) res.merges = mOut;
    return res;
  }
  /** 表格區塊：indent＝表格左緣（點），12 點字，第一列為表頭（換頁時重複） */
  function tableBlock(tb, indent) {
    return { type: 'table', rows: tb.rows, merges: tb.merges || [], size: SIZE.info, lineHeight: LINE[12], first: indent, indent: indent, before: 4, after: 8, tag: 'table', text: '' };
  }

  function list(a) { return (a || []).map(t).filter(Boolean); }

  // ===== 清單標題（只用在草稿清單，不印在公文上） =====
  function docTitle(doc) {
    doc = doc || {};
    if (doc.kind === '令') {
      var f = doc.order || {};
      var who = f.orderType === '人事任命' ? t(f.name) : bareLawName(f.law);
      return (f.orderType || '令') + '｜' + (who || '（未填）');
    }
    var subj = t(doc.kind === '開會通知單' ? doc.meetReason : doc.subject).replace(/\s+/g, ' ');
    return subj ? (subj.length > 40 ? subj.slice(0, 40) + '…' : subj) : doc.kind === '開會通知單' ? '（未填開會事由）' : '（未填主旨）';
  }

  // ===== 必填檢查（匯出、用印時） =====
  var PLACEHOLDER = /〔[^〔〕]*〕/;
  /** 回傳問題清單 [{ field, msg }]；空陣列代表可以匯出。forSeal＝用印前的較嚴格檢查 */
  function validate(doc, org, forSeal) {
    var e = [];
    function need(ok, field, msg) { if (!ok) e.push({ field: field, msg: msg }); }
    doc = doc || {}; org = org || {};
    need(t(org.fullName), 'org', '發文機關全銜尚未設定（請議會秘書處於試算表「公文機關設定」填寫）');
    if (t(doc.date)) need(!!rocDate(doc.date), 'date', '發文日期格式不正確');
    if (forSeal) need(!!rocDate(doc.date), 'date', '用印前請填寫發文日期');
    if (doc.kind === '函' || doc.kind === '書函') {
      need(t(doc.receiver), 'receiver', '請填寫受文者');
      need(t(doc.subject), 'subject', '請填寫主旨');
      need(list(doc.mainCopies).length > 0, 'mainCopies', '請至少填寫一個正本單位');
      if (doc.secret && doc.secret !== '普通') need(t(doc.secretCond), 'secretCond', '密件請填寫解密條件或保密期限');
      var all = [doc.receiver, doc.subject, doc.fileNo, doc.keepYears, doc.docNo, doc.secretCond]
        .concat(list(doc.attachments), list(doc.mainCopies), list(doc.ccCopies), flatten(doc.explain).map(function (x) { return x.text; }), flatten(doc.measures).map(function (x) { return x.text; }));
      need(!all.some(function (x) { return PLACEHOLDER.test(s(x)); }), 'body', '內容仍有〔　〕占位文字，請補填');
    } else if (doc.kind === '開會通知單') {
      need(t(doc.receiver), 'receiver', '請填寫受文者');
      need(t(doc.meetReason), 'meetReason', '請填寫開會事由');
      need(!!rocDate(doc.meetDate), 'meetDate', '請填寫開會日期');
      need(t(doc.meetPlace), 'meetPlace', '請填寫開會地點');
      need(list(doc.attendees).length > 0, 'attendees', '請至少填寫一位出席者');
      if (doc.secret && doc.secret !== '普通') need(t(doc.secretCond), 'secretCond', '密件請填寫解密條件或保密期限');
      var allM = [doc.receiver, doc.meetReason, doc.meetTime, doc.meetPlace, doc.chair, doc.meetContact, doc.docNo, doc.secretCond]
        .concat(list(doc.attachments), list(doc.attendees), list(doc.observers), list(doc.ccCopies), flatten(doc.meetNotes).map(function (x) { return x.text; }));
      need(!allM.some(function (x) { return PLACEHOLDER.test(s(x)); }), 'body', '內容仍有〔　〕占位文字，請補填');
    } else if (doc.kind === '公告') {
      need(t(doc.subject), 'subject', '請填寫主旨');
      var allG = [doc.subject, doc.basis, doc.fileNo, doc.keepYears, doc.docNo].concat(list(doc.attachments), flatten(doc.notices).map(function (x) { return x.text; }));
      need(!allG.some(function (x) { return PLACEHOLDER.test(s(x)); }), 'body', '內容仍有〔　〕占位文字，請補填');
    } else if (doc.kind === '令') {
      var f = doc.order || {};
      need(ORDER_TYPES.indexOf(f.orderType) !== -1, 'orderType', '請選擇令的類別');
      if (f.orderType === '人事任命') {
        need(t(f.name), 'name', '請填寫受任人姓名');
        need(t(f.post), 'post', '請填寫職務全銜');
        if (t(f.effDate)) need(!!rocDate(f.effDate), 'effDate', '生效日期格式不正確');
      } else if (f.orderType) {
        need(bareLawName(f.law), 'law', '請填寫法規全名');
        if (f.orderType === '法規修正') need(f.amendMode === '部分' || f.amendMode === '全文', 'amendMode', '請選擇部分條文修正或全文修正');
      }
      need(t(doc.body), 'body', '令文是空白的');
      need(!PLACEHOLDER.test(s(doc.body)), 'body', '令文仍有〔　〕占位文字，請補填欄位或直接修改令文');
    } else {
      e.push({ field: 'kind', msg: '請選擇文別' });
    }
    return e;
  }

  // ===== 版面模型 =====
  // A4 直式；邊界 2.5 公分（政府文書格式參考規範）。數值集中在這裡，要微調版面改這裡即可。
  var CM = 72 / 2.54;
  var PAGE = { width: 595.28, height: 841.89, margin: 2.5 * CM };
  PAGE.content = PAGE.width - 2 * PAGE.margin;
  var SIZE = { title: 20, main: 16, info: 12, ref: 10, sign: 20 };
  var LINE = { 20: 36, 16: 28, 12: 18, 10: 12 }; // 行距（點）：20 點字 36、16 點字 28（規範）；12 點字 18 為本系統設定
  var SEAL_MM = 65;    // 關防預設尺寸（毫米）；各機關可在「公文機關設定」改
  var SEAL_TOP_GAP = 0; // 關防上緣離機關全銜下緣（毫米）
  function mmPt(v) { return v / 25.4 * 72; }
  function sealBox(org) { return { w: Number(org.sealW) || SEAL_MM, h: Number(org.sealH) || SEAL_MM }; }
  var SIGN_BLANK = 60; // 署名留空時，預留給首長親蓋簽字章的空白（點，約 2 公分）
  var ITEM_FIRST_INDENT = 2; // 說明、辦法「另列縮格」：第一層標號從第 2 字起（以 16 點字為單位）

  function P(text, size, opt) {
    opt = opt || {};
    return { text: s(text), size: size, align: opt.align || 'left', indent: opt.indent || 0, first: opt.first != null ? opt.first : (opt.indent || 0),
      before: opt.before || 0, after: opt.after || 0, lineHeight: opt.lineHeight != null ? opt.lineHeight : LINE[size] || size * 1.5, keepNext: !!opt.keepNext, reserve: opt.reserve || 0, tag: opt.tag || '',
      squeeze: opt.squeeze || 1, color: opt.color || null, bold: !!opt.bold };
  }
  /** 「標題：內容」：續行與內容起點對齊（主旨、受文者、正本等） */
  function labeled(label, text, size, opt) {
    opt = opt || {};
    var base = opt.indent || 0;
    return P(label + text, size, { indent: base + labelEm(label) * size, first: base, before: opt.before, after: opt.after, tag: opt.tag, keepNext: opt.keepNext });
  }
  /** 說明／辦法段落：只有一項且沒有子項時，文字緊接段名；否則另列縮格 */
  function section(name, items, out, firstIndent) {
    var flat = flatten(items), size = SIZE.main;
    if (!flat.length) return;
    if (flat.length === 1 && !flat[0].level) {
      out.push(labeled(name + '：', flat[0].text, size, { tag: 'section' }));
      if (flat[0].table) out.push(tableBlock(flat[0].table, labelEm(name + '：') * size));
      return;
    }
    out.push(P(name + '：', size, { keepNext: true, tag: 'section' }));
    var starts = [(firstIndent != null ? firstIndent : ITEM_FIRST_INDENT) * size];
    flat.forEach(function (it) {
      var start = starts[it.level];
      if (start == null) start = starts[starts.length - 1];
      var textStart = start + labelEm(it.label) * size;
      starts[it.level + 1] = textStart; // 下一層標號對齊本層正文
      starts.length = it.level + 2;
      out.push(P(it.label + it.text, size, { first: start, indent: textStart, tag: 'item' }));
      if (it.table) out.push(tableBlock(it.table, textStart));
    });
  }

  /** 函的機關署名（正式版）：紅色粗楷體 36 點、字寬 80%，靠左；文字預設為機關全銜去掉「國立臺北大學」（例：三峽校區學生議會財務委員會） */
  var RED_SIGN = { size: 36, squeeze: 0.8, color: [0.753, 0, 0] };
  function redName(org) { return t(org && org.signName) || t(org && org.fullName).replace(/^國立臺北大學/, ''); }

  /** 函、書函（信封不開窗紙本函）。org：機關設定；opt.redName：正式版才印的紅色機關署名（只有函）。書函文末蓋紅色條戳 */
  function layoutHan(doc, org, opt) {
    opt = opt || {};
    var out = [], half = PAGE.content * 0.5;
    // 檔號、保存年限：首頁右上方，10 點字；一律留白（由承辦人列印後視需要手寫）
    out.push(P('檔　　號：', SIZE.ref, { indent: PAGE.content * 0.72, tag: 'fileNo' }));
    out.push(P('保存年限：', SIZE.ref, { indent: PAGE.content * 0.72, after: 6, tag: 'keepYears' }));
    // 機關全銜＋文別：20 點字置中
    var shu = doc.kind === '書函';
    out.push(P(t(org.fullName) + (shu ? '　書函' : '　函'), SIZE.title, { align: 'center', after: 6, tag: 'title' }));
    // 地址、聯絡方式：12 點字，從版面中線起
    [['地址：', org.address], ['聯絡人：', doc.contact], ['電話：', org.phone], ['傳真：', org.fax], ['電子郵件：', org.email]].forEach(function (r) {
      if (t(r[1])) out.push(labeled(r[0], t(r[1]), SIZE.info, { indent: half, tag: 'contact' }));
    });
    out.push(labeled('受文者：', t(doc.receiver), SIZE.main, { before: 12, after: 4, tag: 'receiver' }));
    out.push(labeled('發文日期：', rocDate(doc.date), SIZE.info, { tag: 'date' }));
    out.push(labeled('發文字號：', t(doc.docNo), SIZE.info, { tag: 'docNo' }));
    out.push(labeled('速別：', t(doc.speed) || '普通件', SIZE.info, { tag: 'speed' }));
    var sec = t(doc.secret) || '普通';
    out.push(labeled('密等及解密條件或保密期限：', sec + (sec !== '普通' && t(doc.secretCond) ? '（' + t(doc.secretCond) + '）' : ''), SIZE.info, { tag: 'secret' }));
    out.push(labeled('附件：', list(doc.attachments).join('、'), SIZE.info, { after: 10, tag: 'attachments' }));
    out.push(labeled('主旨：', t(doc.subject), SIZE.main, { tag: 'subject' }));
    section('說明', doc.explain, out);
    section('辦法', doc.measures, out);
    out.push(labeled('正本：', list(doc.mainCopies).join('、'), SIZE.info, { before: 14, tag: 'main' }));
    out.push(labeled('副本：', list(doc.ccCopies).join('、'), SIZE.info, { tag: 'cc' }));
    if (shu) {   // 書函：文末靠左蓋紅色條戳（正式版才蓋）；預留一個 40 點字的高度
      out.push(P('', SIZE.sign, { before: 30, lineHeight: STRIP.size * 1.4, reserve: 0, tag: 'sign signAnchor' }));
      authNote(org, out, doc);
      return out;
    }
    // 正式版：有首長簽名章就只蓋章；沒有才印紅色機關署名（稿不印）
    if (t(opt.redName)) out.push(P(t(opt.redName), RED_SIGN.size, { before: 30, lineHeight: RED_SIGN.size * 1.4, keepNext: true, squeeze: RED_SIGN.squeeze, color: RED_SIGN.color, bold: true, tag: 'redName' }));
    out.push(signPara(org, org.signHan, half, t(opt.redName) ? 4 : 30)); // 函不蓋印信；署名留空＝預留空白給首長簽名章
    authNote(org, out, doc);
    return out;
  }

  /** 2026-12-10 → 星期四 */
  function weekday(ymd) {
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t(ymd));
    return m ? '星期' + '日一二三四五六'.charAt(new Date(+m[1], +m[2] - 1, +m[3]).getDay()) : '';
  }
  /** 開會時間：中華民國115年12月10日（星期四）下午2時 */
  function meetTimeText(doc) {
    var d = rocDate(doc.meetDate);
    return d ? d + '（' + weekday(doc.meetDate) + '）' + t(doc.meetTime) : t(doc.meetTime);
  }
  /** 條戳：機關全銜，40 點楷體粗體、長度縮放 66%（比照章戳刻製範例的條戳）。開會通知單蓋藍色、書函蓋紅色 */
  var STRIP = { size: 40, squeeze: 0.66, color: [0.106, 0.227, 0.612], colors: { '開會通知單': [0.106, 0.227, 0.612], '書函': [0.753, 0, 0] } };
  function stripColor(kind) { return STRIP.colors[kind] || STRIP.color; }
  /** 條戳文字：機關全銜；學生議會所屬委員會太長，省略「國立臺北大學」（例：三峽校區學生議會財務委員會） */
  function stripName(org) {
    var f = t(org && org.fullName);
    return /^國立臺北大學三峽校區學生議會.+委員會$/.test(f) ? f.replace(/^國立臺北大學/, '') : f;
  }

  /** 開會通知單（格式比照文書處理手冊）：文末蓋機關條戳 */
  function layoutMeet(doc, org) {
    var out = [], half = PAGE.content * 0.5;
    out.push(P('檔　　號：', SIZE.ref, { indent: PAGE.content * 0.72, tag: 'fileNo' }));
    out.push(P('保存年限：', SIZE.ref, { indent: PAGE.content * 0.72, after: 6, tag: 'keepYears' }));
    out.push(P(t(org.fullName) + '　開會通知單', SIZE.title, { align: 'center', after: 6, tag: 'title' }));
    [['地址：', org.address], ['電話：', org.phone], ['傳真：', org.fax], ['電子信箱：', org.email]].forEach(function (r) {
      if (t(r[1])) out.push(labeled(r[0], t(r[1]), SIZE.info, { indent: half, tag: 'contact' }));
    });
    out.push(labeled('受文者：', t(doc.receiver), SIZE.main, { before: 12, after: 4, tag: 'receiver' }));
    out.push(labeled('發文日期：', rocDate(doc.date), SIZE.info, { tag: 'date' }));
    out.push(labeled('發文字號：', t(doc.docNo), SIZE.info, { tag: 'docNo' }));
    out.push(labeled('速別：', t(doc.speed) || '普通件', SIZE.info, { tag: 'speed' }));
    var sec = t(doc.secret) || '普通';
    out.push(labeled('密等及解密條件或保密期限：', sec === '普通' ? '' : sec + (t(doc.secretCond) ? '（' + t(doc.secretCond) + '）' : ''), SIZE.info, { tag: 'secret' }));
    out.push(labeled('附件：', list(doc.attachments).join('、'), SIZE.info, { after: 10, tag: 'attachments' }));
    out.push(labeled('開會事由：', t(doc.meetReason), SIZE.main, { tag: 'meetReason' }));
    out.push(labeled('開會時間：', meetTimeText(doc), SIZE.main, { tag: 'meetTime' }));
    out.push(labeled('開會地點：', t(doc.meetPlace), SIZE.main, { tag: 'meetPlace' }));
    out.push(labeled('主持人：', t(doc.chair), SIZE.main, { tag: 'chair' }));
    out.push(labeled('聯絡人及電話：', t(doc.meetContact), SIZE.main, { tag: 'meetContact' }));
    out.push(labeled('出席者：', list(doc.attendees).join('、'), SIZE.info, { before: 14, tag: 'attendees' }));
    out.push(labeled('列席者：', list(doc.observers).join('、'), SIZE.info, { tag: 'observers' }));
    out.push(labeled('副本：', list(doc.ccCopies).join('、'), SIZE.info, { tag: 'cc' }));
    section('備註', doc.meetNotes, out);
    // 條戳位置：文末靠左（正式版才蓋）；預留一個 40 點字的高度
    out.push(P('', SIZE.sign, { before: 30, lineHeight: STRIP.size * 1.4, reserve: 0, tag: 'sign signAnchor' }));
    authNote(org, out, doc);
    return out;
  }

  /** 令：機關全銜至令文之間保留約 7 公分，印信蓋在發文字號與令文之間的右方 */
  function layoutLing(doc, org) {
    var out = [];
    // 檔號、保存年限：與函相同，首頁右上方 10 點字
    out.push(P('檔　　號：', SIZE.ref, { indent: PAGE.content * 0.72, tag: 'fileNo' }));
    out.push(P('保存年限：', SIZE.ref, { indent: PAGE.content * 0.72, after: 6, tag: 'keepYears' }));
    out.push(P(t(org.fullName) + '　令', SIZE.title, { align: 'center', after: 6, tag: 'title' }));
    out.push(P('', SIZE.info, { lineHeight: 0, tag: 'sealAnchor' })); // 關防錨點：機關全銜正下方
    out.push(labeled('發文日期：', rocDate(doc.date), SIZE.info, { tag: 'date' }));
    out.push(labeled('發文字號：', t(doc.docNo), SIZE.info, { tag: 'docNo' }));
    // 機關全銜至令文至少 7 公分，且要容得下關防（關防在發文日期、字號右方）
    var needL = Math.max(7 * CM - LINE[20] - 6, mmPt(SEAL_TOP_GAP + sealBox(org).h + 4));
    out.push(P('', SIZE.info, { lineHeight: 0, after: Math.max(12, needL - LINE[12] * 2), tag: 'gap' }));
    s(doc.body).split(/\r?\n/).forEach(function (line) {
      out.push(P(t(line), SIZE.main, { tag: 'body' }));
    });
    out.push(signPara(org, org.signLing, PAGE.content * 0.4, 40));
    authNote(org, out, doc);
    return out;
  }

  /** 公告：主旨、依據、公告事項；印信蓋在發文資訊右方（留足印信高度再接主旨），文末署名 */
  function layoutGong(doc, org) {
    var out = [];
    out.push(P('檔　　號：', SIZE.ref, { indent: PAGE.content * 0.72, tag: 'fileNo' }));
    out.push(P('保存年限：', SIZE.ref, { indent: PAGE.content * 0.72, after: 6, tag: 'keepYears' }));
    out.push(P(t(org.fullName) + '　公告', SIZE.title, { align: 'center', after: 6, tag: 'title' }));
    out.push(P('', SIZE.info, { lineHeight: 0, tag: 'sealAnchor' })); // 關防錨點：機關全銜正下方
    out.push(labeled('發文日期：', rocDate(doc.date), SIZE.info, { tag: 'date' }));
    out.push(labeled('發文字號：', t(doc.docNo), SIZE.info, { tag: 'docNo' }));
    out.push(labeled('附件：', list(doc.attachments).join('、'), SIZE.info, { tag: 'attachments' }));
    // 關防蓋在發文日期、字號、附件右方；三行不夠高就補空白，避免壓到主旨
    out.push(P('', SIZE.info, { lineHeight: 0, after: Math.max(10, mmPt(SEAL_TOP_GAP + sealBox(org).h + 4) - LINE[12] * 3), tag: 'gap' }));
    out.push(labeled('主旨：', t(doc.subject), SIZE.main, { tag: 'subject' }));
    if (t(doc.basis)) out.push(labeled('依據：', t(doc.basis), SIZE.main, { tag: 'basis' }));
    section('公告事項', doc.notices, out, 0);
    out.push(signPara(org, org.signGong, PAGE.content * 0.4, 40));
    authNote(org, out, doc);
    return out;
  }

  /**
   * 署名段落（簽名章錨點）。
   * 首長簽名章比照「桃園市政府及所屬機關章戳刻製範例」：長 10 公分、寬 3 公分，章面已含職稱與簽名（例如「會長 ○○○」）。
   * 有設定簽名章（org.signStamp）時，署名文字不另外印，改由簽名章靠左（正文左緣）蓋上，並預留高度、與前文同頁。
   */
  var SIGN_MM = { w: 100, h: 30 };
  function signBox() { return { w: SIGN_MM.w, h: SIGN_MM.h }; }
  function signPara(org, text, indent, before) {
    if (org.signStamp) {
      var h = mmPt(SIGN_MM.h) + 6;
      return P('', SIZE.sign, { indent: 0, before: before, lineHeight: h, reserve: 0, tag: 'sign signAnchor' }); // 簽名章靠左（正文左緣）
    }
    return P(t(text), SIZE.sign, { indent: indent, before: before, after: t(text) ? 0 : SIGN_BLANK, tag: 'sign signAnchor' });
  }
  /** 決行註記（例如「依業務分層規定授權秘書處決行」）：公文勾選「印出決行註記」才印在署名下方，12 點字 */
  function authNote(org, out, doc) {
    if (t(org.authNote) && doc && doc.useAuthNote) out.push(P(t(org.authNote), SIZE.info, { indent: PAGE.content * 0.4, tag: 'authNote' }));
  }

  function layout(doc, org, opt) {
    doc = doc || {}; org = org || {};
    return doc.kind === '令' ? layoutLing(doc, org) : doc.kind === '公告' ? layoutGong(doc, org) : doc.kind === '開會通知單' ? layoutMeet(doc, org) : layoutHan(doc, org, opt);
  }

  /** 用印位置預設值（毫米，相對於錨點段落左上角；可在「公文機關設定」改） */
  function defaultSealPos(kind, wMm) {
    var contentMm = PAGE.content / CM * 10;
    // 比照實際公文：關防右緣對齊正文右緣，上緣緊接機關全銜下方
    return { x: contentMm - wMm, y: SEAL_TOP_GAP }; // 只有令、公告用印（函不用印）；關防右緣對齊正文右緣
  }

  return {
    DEFAULT_TEMPLATES: DEFAULT_TEMPLATES, ORDER_TYPES: ORDER_TYPES, SPEEDS: SPEEDS, SECRETS: SECRETS, MAX_DEPTH: MAX_DEPTH,
    PAGE: PAGE, SIZE: SIZE, CM: CM,
    rocDate: rocDate, bareLawName: bareLawName, quoteLaw: quoteLaw, normArticles: normArticles,
    orderParts: orderParts, orderText: orderText, itemLabel: itemLabel, labelEm: labelEm, zhNum: zhNum,
    flatten: flatten, hasItems: hasItems, list: list, docTitle: docTitle, validate: validate,
    layout: layout, signBox: signBox, STRIP: STRIP, stripName: stripName, stripColor: stripColor, RED_SIGN: RED_SIGN, redName: redName, weekday: weekday, meetTimeText: meetTimeText, cleanTable: cleanTable, cleanMerges: cleanMerges, defaultSealPos: defaultSealPos, SEAL_MM: SEAL_MM, PLACEHOLDER: PLACEHOLDER
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = GW;
