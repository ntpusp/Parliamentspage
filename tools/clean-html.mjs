// 清理秘書處貼上的 HTML（建議報告的委員會說明欄），給 build-static.mjs 產生靜態頁用。
//
// 做法：從頭到尾讀一次，輸出「重新組出來」的內容，不是把危險的部分刪掉：
//   - 只有白名單裡的標籤會輸出，屬性也由這裡重寫（只有圖片網址、表格的 colspan／rowspan）。
//   - 其餘一律當成文字，< 和 > 會跳脫，所以拆開或沒寫完的標籤（<<x>img …>、<img …）不會變成真的標籤。
// 測試：在 repo 根目錄執行 node --test

const OK = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'ol', 'ul', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img']);
const VOID = new Set(['br', 'img']);
// 這些標籤連同裡面的內容一起拿掉（沒有結尾標籤時，拿掉後面全部，和瀏覽器的判斷一致）
const DROP = new Set(['script', 'style', 'iframe', 'object', 'svg', 'math', 'template', 'noscript', 'noembed', 'noframes', 'title', 'textarea', 'xmp', 'plaintext']);

const escAttr = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 文字：保留原本就寫好的 &amp;、&nbsp;、&#8203; 等，其他的 & 和 < > 跳脫
const escText = (s) => s.replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#[xX][0-9a-fA-F]+);)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unescAttr = (s) => s.replace(/&(amp|quot|lt|gt|#39);/g, (_, k) => ({ amp: '&', quot: '"', lt: '<', gt: '>', '#39': "'" }[k]));

/** 從 s[at]（'<'）讀一個標籤；引號裡的 > 不算結尾。沒寫完就回傳 null */
function readTag(s, at) {
  const m = /^<(\/?)([a-zA-Z][^\s/>]*)/.exec(s.slice(at, at + 80));
  if (!m) return null;
  const attrs = {};
  const re = /[\s/]*(?:([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?|(>)|(.))/gys;
  re.lastIndex = at + m[0].length;
  let a;
  while ((a = re.exec(s))) {
    if (a[5]) return { name: m[2].toLowerCase(), close: !!m[1], attrs, end: re.lastIndex };
    if (a[1]) { const k = a[1].toLowerCase(); if (!Object.hasOwn(attrs, k)) attrs[k] = unescAttr(a[2] ?? a[3] ?? a[4] ?? ''); }
  }
  return null;
}

function openTag(name, attrs) {
  if (name === 'img') {
    const src = Object.hasOwn(attrs, 'src') ? attrs.src : '';
    if (/^photos\/reports\/[\w.-]+$/.test(src)) return '<img src="../' + escAttr(src) + '" alt="" loading="lazy">';
    if (/^https:\/\/[^\s"'<>]+$/.test(src)) return '<img src="' + escAttr(src) + '" alt="" loading="lazy">';
    return '';
  }
  let out = '<' + name;
  if (name === 'td' || name === 'th') for (const k of ['colspan', 'rowspan']) if (Object.hasOwn(attrs, k) && /^\d{1,2}$/.test(attrs[k])) out += ' ' + k + '="' + attrs[k] + '"';
  return out + '>';
}

export function cleanHtml(html) {
  const s = String(html || ''), open = [];
  let out = '', i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt === -1) { out += escText(s.slice(i)); break; }
    out += escText(s.slice(i, lt));
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); if (e === -1) break; i = e + 3; continue; }
    if (/^<(?:[!?]|\/[^a-zA-Z])/.test(s.slice(lt, lt + 3))) { const e = s.indexOf('>', lt); if (e === -1) break; i = e + 1; continue; }
    if (!/^<\/?[a-zA-Z]/.test(s.slice(lt, lt + 3))) { out += '&lt;'; i = lt + 1; continue; }   // 只是文字裡的小於符號
    const t = readTag(s, lt);
    if (!t) break;   // 標籤沒寫完：後面都不要（瀏覽器也是這樣處理）
    i = t.end;
    if (DROP.has(t.name)) {
      if (t.close) continue;
      const e = new RegExp('</' + t.name + '(?=[\\s/>])[^>]*>', 'i').exec(s.slice(i));
      if (!e) break;
      i += e.index + e[0].length; continue;
    }
    if (!OK.has(t.name)) continue;
    const name = t.name === 'b' ? 'strong' : t.name;
    if (VOID.has(name)) { if (!t.close) out += openTag(name, t.attrs); continue; }
    if (!t.close) { out += openTag(name, t.attrs); open.push(name); continue; }
    // 結尾標籤：只關閉真的開過的，中間沒關的順便關好，版面才不會跑掉
    const k = open.lastIndexOf(name);
    if (k !== -1) while (open.length > k) out += '</' + open.pop() + '>';
  }
  while (open.length) out += '</' + open.pop() + '>';
  return out;
}
