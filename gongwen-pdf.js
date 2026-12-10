/**
 * 公文生成：在瀏覽器產生 A4 PDF（標楷體）
 *
 * - 字型：讀取這台電腦內建的「標楷體」（Windows：kaiu.ttf），只在本機使用並暫存在瀏覽器（IndexedDB），不會上傳。
 *   英文與阿拉伯數字用 Times New Roman（政府文書格式參考規範）。PDF 內嵌字型子集，文字可選取、可搜尋。
 * - 版面：依 gongwen-core.js 的版面模型（GW.layout）排版、換行、分頁，頁尾加「第N頁　共M頁」。
 * - 用印：關防印圖由後端核對權限後才提供，疊在版面模型標記的位置（跨頁也只印一次）。
 * - 元件：pdf-lib、fontkit 由 jsDelivr 載入，固定版本並核對 SRI 雜湊值。
 */
var GWPDF = (function () {
  'use strict';
  var LIBS = [
    { src: 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js', sri: 'sha384-weMABwrltA6jWR8DDe9Jp5blk+tZQh7ugpCsF3JwSA53WZM9/14PjS5LAJNHNjAI', global: 'PDFLib' },
    { src: 'https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js', sri: 'sha384-2p6U+1mmqF10USehFeRiyG2ESG9FwIqN+jxULn5w9jjQIihSn9Pt13dVCn/Hawjn', global: 'fontkit' }
  ];
  var KAI_RE = /DFKaiShu|DFKai-SB|標楷體|BiauKai/i;

  function err(msg, code) { var e = new Error(msg); e.code = code; return e; }

  // ---------- 載入元件 ----------
  var libsP = null;
  function loadLibs() {
    if (libsP) return libsP;
    libsP = Promise.all(LIBS.map(function (l) {
      if (window[l.global]) return Promise.resolve();
      return new Promise(function (res, rej) {
        var s = document.createElement('script');
        s.src = l.src; s.integrity = l.sri; s.crossOrigin = 'anonymous'; s.async = true;
        s.onload = function () { res(); };
        s.onerror = function () { rej(err('無法載入 PDF 元件，請確認網路後重新整理再試。', 'lib')); };
        document.head.appendChild(s);
      });
    })).catch(function (e) { libsP = null; throw e; });
    return libsP;
  }

  // ---------- 標楷體（本機讀取，暫存在 IndexedDB） ----------
  var DB = 'gongwen', STORE = 'fonts', KEY = 'kai', kai = null;
  function idb() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
      r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); };
    });
  }
  function cacheGet() {
    return idb().then(function (db) {
      return new Promise(function (res) {
        var q = db.transaction(STORE).objectStore(STORE).get(KEY);
        q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); };
      });
    }).catch(function () { return null; });
  }
  function cachePut(v) {
    return idb().then(function (db) {
      return new Promise(function (res) {
        var t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(v, KEY);
        t.oncomplete = function () { res(); }; t.onerror = function () { res(); };
      });
    }).catch(function () {});
  }
  function isTtc(bytes) { return bytes[0] === 0x74 && bytes[1] === 0x74 && bytes[2] === 0x63 && bytes[3] === 0x66; } // 'ttcf'
  var MAC_KAI = /Estd/i;   // Mac 內建的「標楷體」（BiauKai，DFKaiShu-SB-Estd-BF）與 Windows 的 kaiu.ttf 是不同字型，字寬也不同
  var MAC_MSG = 'Mac 內建的「標楷體」（BiauKai）和 Windows 的標楷體不是同一套字型，系統無法使用。請從 Windows 電腦的 C:\\Windows\\Fonts 複製 kaiu.ttf，再按「選擇字型檔」讀取。';
  /** 檢查字型能不能用：要能解析、是 TrueType（不是 CFF／OTF）、有中文字、不是 Mac 版標楷體 */
  function check(name, bytes) {
    if (isTtc(bytes)) throw err('這個字型檔是字型集合（.ttc），無法直接使用。請選擇 Windows 的 kaiu.ttf。', 'ttc');
    if (bytes[0] === 0x4F && bytes[1] === 0x54 && bytes[2] === 0x54 && bytes[3] === 0x4F) throw err('這個字型檔是 OpenType（CFF）格式，系統無法使用。請選擇 Windows 的 kaiu.ttf。', 'cff');
    return loadLibs().then(function () {
      var f;
      try { f = window.fontkit.create(bytes); } catch (e) { throw err('這個字型檔無法讀取（' + e.message + '）。請選擇 Windows 的 kaiu.ttf。', 'bad'); }
      if (MAC_KAI.test(f.postscriptName || '') || MAC_KAI.test(name || '')) throw err(MAC_MSG, 'mac');
      if (f.directory && f.directory.tables && (f.directory.tables['CFF '] || f.directory.tables.CFF2)) throw err('這個字型檔是 OpenType（CFF）格式，系統無法使用。請選擇 Windows 的 kaiu.ttf。', 'cff');
      var g = f.glyphForCodePoint(0x6A19);   // 「標」
      if (!g || !g.id) throw err('這個字型檔沒有中文字，請選擇 Windows 的 kaiu.ttf。', 'bad');
    });
  }
  function accept(name, bytes) {
    return check(name, bytes).then(function () {
      kai = { name: name, bytes: bytes };
      return cachePut(kai).then(function () { return kai; });
    });
  }
  /** 清掉存在這台電腦的字型（換字型、或存的字型壞掉時） */
  function forget() {
    kai = null; FK.bytes = null; FK.font = null;
    return idb().then(function (db) {
      return new Promise(function (res) { var t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).delete(KEY); t.oncomplete = function () { res(); }; t.onerror = function () { res(); }; });
    }).catch(function () {});
  }
  /** 已讀取過標楷體？（不跳出任何提示） */
  function fontReady() {
    if (kai) return Promise.resolve(kai);
    return cacheGet().then(function (c) { if (c && c.bytes) kai = c; return kai; });
  }
  function isMac() { return /Mac/i.test(navigator.platform || '') && !(navigator.maxTouchPoints > 1); }
  // Mac 內建的標楷體不能用，所以 Mac 不提供「讀取電腦的標楷體」，只能手動選 kaiu.ttf
  function canQuerySystem() { return typeof window.queryLocalFonts === 'function' && !isMac(); }
  /** 讀取電腦內建的標楷體（要在按鈕的點擊事件中直接呼叫，瀏覽器會詢問是否允許存取字型） */
  function loadSystemFont() {
    if (!canQuerySystem()) return Promise.reject(err('這個瀏覽器不能直接讀取電腦字型，請改用 Chrome 或 Edge，或手動選擇字型檔。', 'api'));
    return window.queryLocalFonts().then(function (list) {
      var all = list.filter(function (x) { return KAI_RE.test(x.postscriptName) || KAI_RE.test(x.fullName) || KAI_RE.test(x.family); });
      var f = all.find(function (x) { return !MAC_KAI.test(x.postscriptName); });
      if (!f && all.length) throw err(MAC_MSG, 'mac');
      if (!f) throw err('在這台電腦找不到標楷體。Windows 一般都有內建，請改用 Windows 電腦，或手動選擇字型檔（kaiu.ttf）。', 'missing');
      return f.blob().then(function (b) { return b.arrayBuffer(); }).then(function (buf) { return accept(f.fullName, new Uint8Array(buf)); });
    }, function () { throw err('沒有取得讀取字型的權限。請在瀏覽器網址列左側的設定允許「字型」，再按一次。', 'denied'); });
  }
  /** 手動選擇字型檔（kaiu.ttf） */
  function loadFontFile(file) {
    if (!file) return Promise.reject(err('沒有選擇檔案', 'file'));
    if (file.size < 1e6) return Promise.reject(err('這個檔案不像標楷體字型檔，請選擇 kaiu.ttf。', 'file'));
    return file.arrayBuffer().then(function (buf) { return accept(file.name, new Uint8Array(buf)); });
  }

  // ---------- 換行（純函式，可測試） ----------
  var HEAD_FORBID = /^[，。、；：？！）」』〉》】〕｝,.;:?!)\]}％%…—]/;  // 不可在行首
  var TAIL_FORBID = /[（「『〈《【〔｛(\[{]$/;                       // 不可在行尾
  function tokens(text) { return String(text).match(/[\x21-\x7E]+|\s|[\s\S]/g) || []; }
  /**
   * 依寬度斷行。widthOf(s) 回傳字串寬度（點）；w1＝首行可用寬度，w2＝續行可用寬度。
   * 規則：中文逐字斷行；英數字串整段不拆（太長才拆）；標點避頭尾（行首標點把前一字一起帶下行）。
   */
  function wrap(text, widthOf, w1, w2) {
    var out = [], cur = '', curW = 0, avail = w1, toks = tokens(text);
    if (!toks.length) return [''];
    function push() { out.push(cur.replace(/\s+$/, '')); avail = w2; }
    for (var i = 0; i < toks.length; i++) {
      var tok = toks[i], tw = widthOf(tok);
      if (!cur || curW + tw <= avail + 0.01) {
        if (!cur && /^\s$/.test(tok) && out.length) continue; // 行首空白略過
        if (!cur && tw > avail && tok.length > 1) { toks.splice.apply(toks, [i, 1].concat(tok.split(''))); i--; continue; } // 過長英數字串拆字
        cur += tok; curW += tw; continue;
      }
      if (tw > avail && tok.length > 1) { toks.splice.apply(toks, [i, 1].concat(tok.split(''))); i--; continue; }
      var carry = '';
      if (HEAD_FORBID.test(tok) && cur.length > 1) { carry = cur.slice(-1); cur = cur.slice(0, -1); }
      while (cur.length > 1 && TAIL_FORBID.test(cur)) { carry = cur.slice(-1) + carry; cur = cur.slice(0, -1); }
      push();
      cur = /^\s$/.test(tok) && !carry ? '' : carry + tok;
      curW = widthOf(cur);
    }
    out.push(cur);
    return out;
  }

  /**
   * 版面模型 → 每頁的行（座標以頁面左上角為原點，單位：點）。measure(text, size) 回傳寬度。
   * 回傳 { pages: [[{x, top, lh, size, text}]], anchor: {page, x, top} | null }
   */
  function paginate(blocks, measure) {
    var P = GW.PAGE, top = P.margin, bottom = P.height - P.margin, cw = P.content;
    var pages = [[]], y = top, anchor = null, signAnchor = null, hy = P.margin * 0.3;
    function newPage() { pages.push([]); y = top; }
    blocks.forEach(function (b, bi) {
      // 檔號、保存年限：放在首頁上方留白處，不佔正文版面
      if (b.tag === 'fileNo' || b.tag === 'keepYears') {
        pages[0].push({ x: P.margin + b.first, top: hy, lh: b.lineHeight, size: b.size, text: b.text, block: bi });
        hy += b.lineHeight; return;
      }
      if (b.type === 'table') { table(b, bi); return; }
      var lh = b.lineHeight, sq = b.squeeze || 1, wOf = function (s) { return measure(s, b.size) * sq; };
      var lines = b.text ? wrap(b.text, wOf, cw - b.first, cw - b.indent) : [''];
      if (y > top) y += b.before;
      // 段名（說明：、辦法：）不單獨留在頁尾：至少要放得下下一段的第一行
      var need = lh * (b.keepNext ? lines.length + 1 : 1) + (b.reserve || 0);
      if (y + need > bottom && y > top) newPage();
      lines.forEach(function (t, li) {
        if (y + lh > bottom) newPage();
        var x = P.margin + (li === 0 ? b.first : b.indent);
        if (b.align === 'center') x = P.margin + (cw - measure(t, b.size) * sq) / 2;
        else if (b.align === 'right') x = P.margin + cw - measure(t, b.size) * sq;
        pages[pages.length - 1].push({ x: x, top: y, lh: lh, size: b.size, text: t, block: bi, squeeze: sq, color: b.color, bold: b.bold });
        if (li === 0 && !anchor && / sealAnchor|^sealAnchor/.test(b.tag)) anchor = { page: pages.length - 1, x: P.margin, top: y };
        if (li === 0 && !signAnchor && /signAnchor/.test(b.tag)) signAnchor = { page: pages.length - 1, x: x + (t ? measure(t, b.size) : 0), top: y, lh: lh, hasText: !!t };
        y += lh;
      });
      y += b.after;
    });
    if (pages.length > 1 && !pages[pages.length - 1].length) pages.pop();
    return { pages: pages, anchor: anchor, signAnchor: signAnchor };

    // 表格：欄寬依內容比例分配、填滿可用寬度；儲存格自動換行；合併儲存格；跨頁時重複表頭（有跨列合併的列不會被拆開）
    function table(b, bi) {
      var lh = b.lineHeight, padX = 4, padY = 3, x0 = P.margin + b.indent, W = cw - b.indent;
      var nr = b.rows.length, nc = b.rows[0].length, minW = b.size * 2 + padX * 2;
      var span = {}, hidden = {};
      (b.merges || []).forEach(function (m) {
        span[m.r + ',' + m.c] = m;
        for (var i = m.r; i < m.r + m.rs; i++) for (var j = m.c; j < m.c + m.cs; j++) if (i !== m.r || j !== m.c) hidden[i + ',' + j] = 1;
      });
      var cells = []; // 每個要畫的格子：{ r, c, rs, cs, text }
      b.rows.forEach(function (row, r) { row.forEach(function (txt, c) {
        if (hidden[r + ',' + c]) return;
        var m = span[r + ',' + c] || { rs: 1, cs: 1 };
        cells.push({ r: r, c: c, rs: m.rs, cs: m.cs, text: txt });
      }); });
      var nat = [];
      for (var j = 0; j < nc; j++) nat.push(minW);
      cells.forEach(function (k) { if (k.cs === 1) nat[k.c] = Math.max(nat[k.c], Math.min(W * 0.6, measure(k.text, b.size) + padX * 2 + 1)); });
      var sum = nat.reduce(function (a, v) { return a + v; }, 0), ws = nat.map(function (v) { return v * W / sum; });
      var xs = [0]; ws.forEach(function (w, i) { xs[i + 1] = xs[i] + w; });
      var hs = []; for (var r = 0; r < nr; r++) hs.push(lh + padY * 2);
      cells.forEach(function (k) {
        var w = xs[k.c + k.cs] - xs[k.c] - padX * 2;
        k.lines = k.text ? wrap(k.text, function (s) { return measure(s, b.size); }, w, w) : [''];
        k.need = k.lines.length * lh + padY * 2;
        if (k.rs === 1) hs[k.r] = Math.max(hs[k.r], k.need);
      });
      cells.forEach(function (k) { // 跨列的格子不夠高：補在最後一列
        if (k.rs === 1) return;
        var have = 0; for (var i = k.r; i < k.r + k.rs; i++) have += hs[i];
        if (have < k.need) hs[k.r + k.rs - 1] += k.need - have;
      });
      // 分組：被跨列合併綁在一起的列是一組，換頁時不拆開
      var groups = [], end = -1, g = null;
      for (r = 0; r < nr; r++) {
        if (r > end) { g = { from: r, to: r }; groups.push(g); }
        cells.forEach(function (k) { if (k.r === r) end = Math.max(end, r + k.rs - 1); });
        end = Math.max(end, r); g.to = end;
      }
      groups.forEach(function (gr) { gr.h = 0; for (var i = gr.from; i <= gr.to; i++) gr.h += hs[i]; });
      var head = groups[0];
      function put(gr) {
        var pg = pages[pages.length - 1], ys = {}, acc = 0;
        for (var i = gr.from; i <= gr.to; i++) { ys[i] = y + acc; acc += hs[i]; }
        cells.forEach(function (k) {
          if (k.r < gr.from || k.r > gr.to) return;
          var x = x0 + xs[k.c], w = xs[k.c + k.cs] - xs[k.c], h = 0, isHead = gr === head;
          for (var i = k.r; i < k.r + k.rs; i++) h += hs[i];
          pg.push({ rect: true, x: x, top: ys[k.r], w: w, h: h, head: isHead });
          var top0 = ys[k.r] + (h - k.lines.length * lh) / 2; // 垂直置中
          k.lines.forEach(function (t, n) {
            var tx = isHead || k.cs > 1 ? x + (w - measure(t, b.size)) / 2 : x + padX;
            pg.push({ x: tx, top: top0 + n * lh, lh: lh, size: b.size, text: t, block: bi });
          });
        });
        y += gr.h;
      }
      if (y > top) y += b.before;
      // 表頭至少要跟第一組資料在同一頁
      if (y + head.h + (groups[1] ? groups[1].h : 0) > bottom && y > top) newPage();
      groups.forEach(function (gr, gi) {
        if (y + gr.h > bottom && y > top) { newPage(); if (gi > 0) put(head); }
        put(gr);
      });
      y += b.after;
    }
  }
  function runs(text) { return String(text).match(/[\x20-\x7E]+|[^\x20-\x7E]+/g) || []; }

  // ---------- 產生 PDF ----------
  /**
   * doc：公文內容；org：機關設定（公開欄位）；seal：null 或 { png: Uint8Array, w, h, x, y }（毫米）；sign：null 或首長簽名章 { png, w, h, x?, y? }（毫米）
   * 回傳 Promise<{ bytes: Uint8Array, pages: number }>
   */
  // 標楷體約 14MB，每次產生 PDF 都重新解析很慢：同一份字型只解析一次，之後重複使用
  var FK = { bytes: null, font: null };
  var cachedFontkit = {
    create: function (buf, name) {
      if (FK.bytes !== buf || !FK.font) { FK.font = window.fontkit.create(buf, name); FK.bytes = buf; }
      return FK.font;
    }
  };
  /** 預先載入元件與字型（打開公文時先做，按預覽就不用等） */
  function warm() {
    // 只先下載元件、讀出字型檔；字型解析留到第一次產生 PDF（解析會讓畫面停住幾秒，不在開公文時做）
    return Promise.all([loadLibs(), fontReady()]).catch(function () {});
  }
  function render(doc, org, seal, sign) {
    return Promise.all([loadLibs(), fontReady()]).then(function (r) {
      var font = r[1];
      if (!font) throw err('尚未讀取標楷體。請先按「讀取電腦的標楷體」。', 'nofont');
      var L = window.PDFLib, P = GW.PAGE;
      return L.PDFDocument.create().then(function (pdf) {
        pdf.registerFontkit(cachedFontkit);
        var embed = Promise.resolve().then(function () { return pdf.embedFont(font.bytes, { subset: true }); }).catch(function (e) {
          // 存在這台電腦的字型不能用（例如之前讀到 Mac 版或 OTF 字型）：清掉，請使用者重新讀取
          return forget().then(function () { throw err('這台電腦存的標楷體無法使用（' + e.message + '），已清除。請重新讀取 Windows 的標楷體（kaiu.ttf）。', 'nofont'); });
        });
        return Promise.all([embed, pdf.embedFont(L.StandardFonts.TimesRoman)]).then(function (fs) {
          var kaiF = fs[0], tnr = fs[1], cache = {};
          function cw(ch, size) { var k = ch + '|' + size; if (!(k in cache)) cache[k] = kaiF.widthOfTextAtSize(ch, size); return cache[k]; }
          function measure(text, size) {
            var w = 0;
            runs(text).forEach(function (r) {
              if (/^[\x20-\x7E]/.test(r)) w += tnr.widthOfTextAtSize(r, size);
              else for (var i = 0; i < r.length; i++) w += cw(r[i], size);
            });
            return w;
          }
          function draw(page, text, x, baseline, size) {
            runs(text).forEach(function (r) {
              var ascii = /^[\x20-\x7E]/.test(r), f = ascii ? tnr : kaiF;
              if (r.trim()) page.drawText(r, { x: x, y: P.height - baseline, size: size, font: f, color: L.rgb(0, 0, 0) });
              x += ascii ? tnr.widthOfTextAtSize(r, size) : measure(r, size);
            });
          }
          // 裝訂線：每頁左側留白，灰色虛線，中段直排「裝　訂　線」（10 點字）
          function gutter(page) {
            var gx = P.margin * 0.45, gray = L.rgb(0.45, 0.45, 0.45), s = 10, step = s * 4, pad = s * 0.6;
            var base = [P.height / 2 + step, P.height / 2, P.height / 2 - step];   // 三個字的基線
            var cuts = [P.height - P.margin];                                     // 由上往下的虛線端點
            ['裝', '訂', '線'].forEach(function (w, i) {
              page.drawText(w, { x: gx - cw(w, s) / 2, y: base[i], size: s, font: kaiF, color: gray });
              cuts.push(base[i] + s * 0.86 + pad, base[i] - s * 0.14 - pad);
            });
            cuts.push(P.margin);
            for (var k = 0; k < cuts.length; k += 2) {
              page.drawLine({ start: { x: gx, y: cuts[k] }, end: { x: gx, y: cuts[k + 1] }, thickness: 0.5, color: gray, dashArray: [3, 3] });
            }
          }
          var lay = paginate(GW.layout(doc, org, { redName: sign && sign.redName }), measure), n = lay.pages.length;
          var pages = lay.pages.map(function (lines, pi) {
            var page = pdf.addPage([P.width, P.height]);
            lines.forEach(function (ln) {
              if (ln.rect) {
                if (ln.head) page.drawRectangle({ x: ln.x, y: P.height - ln.top - ln.h, width: ln.w, height: ln.h, color: L.rgb(0.93, 0.93, 0.93) });
                page.drawRectangle({ x: ln.x, y: P.height - ln.top - ln.h, width: ln.w, height: ln.h, borderColor: L.rgb(0, 0, 0), borderWidth: 0.6 });
                return;
              }
              if (ln.squeeze !== 1 || ln.color || ln.bold) { // 紅色機關署名等：字寬縮放、顏色、描邊加粗
                var c = ln.color || [0, 0, 0], col = L.rgb(c[0], c[1], c[2]);
                page.pushOperators(L.pushGraphicsState(), L.setCharacterSqueeze((ln.squeeze || 1) * 100));
                if (ln.bold) page.pushOperators(L.setTextRenderingMode(L.TextRenderingMode.FillAndOutline), L.setLineWidth(0.9), L.setStrokingRgbColor(c[0], c[1], c[2]));
                page.drawText(ln.text, { x: ln.x, y: P.height - (ln.top + (ln.lh - ln.size) / 2 + ln.size * 0.86), size: ln.size, font: kaiF, color: col });
                page.pushOperators(L.popGraphicsState());
                return;
              }
              draw(page, ln.text, ln.x, ln.top + (ln.lh - ln.size) / 2 + ln.size * 0.86, ln.size);
            });
            gutter(page);
            var foot = '第' + (pi + 1) + '頁　共' + n + '頁';
            draw(page, foot, (P.width - measure(foot, 10)) / 2, P.height - P.margin / 2, 10);
            return page;
          });
          pdf.setTitle(GW.docTitle(doc)); pdf.setSubject((org.fullName || '') + ' ' + (doc.kind || ''));
          pdf.setCreator('議會服務 公文生成'); pdf.setProducer('pdf-lib'); pdf.setLanguage('zh-TW');
          var sealP = Promise.resolve();
          if (seal) {
            if (!lay.anchor) throw err('找不到用印位置。', 'anchor');
            var mm = function (v) { return v / 25.4 * 72; };
            sealP = pdf.embedPng(seal.png).then(function (img) {
              var a = lay.anchor, w = mm(seal.w), h = mm(seal.h);
              pages[a.page].drawImage(img, { x: a.x + mm(seal.x), y: P.height - (a.top + mm(seal.y)) - h, width: w, height: h });
            });
          }
          // 首長簽名章：從署名位置起、上緣對齊；太寬時往左移，右緣對齊正文右緣
          // 條戳（開會通知單藍色、書函紅色）：機關全銜，40 點楷體、描邊加粗、長度縮放 66%，文末靠左（正文左緣）
          if (sign && sign.strip) {
            if (!lay.signAnchor) throw err('找不到條戳位置。', 'anchor');
            var st = GW.STRIP, txt = String(sign.strip), a0 = lay.signAnchor;
            var wTxt = 0; for (var q = 0; q < txt.length; q++) wTxt += cw(txt.charAt(q), st.size);
            wTxt *= st.squeeze;
            var stSize = wTxt > P.content ? st.size * P.content / wTxt : st.size;   // 還是超出正文寬度時縮小字級，不讓條戳超出版面
            var pg0 = pages[a0.page], bx = P.margin, by = P.height - (a0.top + (a0.lh - stSize) / 2 + stSize * 0.86);
            var sc = sign.color || st.color || [0, 0, 0];
            pg0.pushOperators(L.pushGraphicsState(), L.setCharacterSqueeze(st.squeeze * 100), L.setTextRenderingMode(L.TextRenderingMode.FillAndOutline), L.setLineWidth(0.9), L.setStrokingRgbColor(sc[0], sc[1], sc[2]));
            pg0.drawText(txt, { x: bx, y: by, size: stSize, font: kaiF, color: L.rgb(sc[0], sc[1], sc[2]) });
            pg0.pushOperators(L.popGraphicsState());
            sign = null;
          }
          if (sign && sign.png) {
            if (!lay.signAnchor) throw err('找不到簽名章位置。', 'anchor');
            var mm2 = function (v) { return v / 25.4 * 72; };
            sealP = sealP.then(function () { return pdf.embedPng(sign.png); }).then(function (img) {
              var a = lay.signAnchor, w = mm2(sign.w), h = mm2(sign.h);
              var dx = sign.x != null && sign.x !== '' ? mm2(sign.x) : 0;
              var dy = sign.y != null && sign.y !== '' ? mm2(sign.y) : (a.hasText ? (a.lh - h) / 2 : 0);
              var x = Math.min(a.x + dx, P.margin + P.content - w); // 右緣不超出正文右緣
              pages[a.page].drawImage(img, { x: Math.max(P.margin, x), y: P.height - (a.top + dy) - h, width: w, height: h });
            });
          }
          return sealP.then(function () { return pdf.save(); }).then(function (bytes) { return { bytes: bytes, pages: n }; });
        });
      });
    });
  }

  function toBase64(bytes) {
    var s = '', CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }

  return { loadLibs: loadLibs, fontReady: fontReady, forget: forget, isMac: isMac, canQuerySystem: canQuerySystem, loadSystemFont: loadSystemFont, loadFontFile: loadFontFile,
    wrap: wrap, paginate: paginate, render: render, warm: warm, toBase64: toBase64 };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = GWPDF;
