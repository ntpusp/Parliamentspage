// 內容安全政策（CSP）：部署時替 _site 裡每一個 .html 加上 <meta http-equiv="Content-Security-Policy">。
//
// - GitHub Pages 不能設定 HTTP 標頭，所以用 <meta>（frame-ancestors、report-uri 在 <meta> 裡無效，不寫）。
// - 頁內 <script> 不用 'unsafe-inline'：部署時逐段算 SHA-256 指紋，只放行這些程式。
//   以後改了網頁，下次部署會自動重算，不用手動維護。
// - 指紋只從「可信的原始碼」算：repo 裡有同名原始檔的頁面用原始檔，自動產生的頁面用空白樣板。
//   絕不從塞好資料的成品算，不然資料裡混進的程式也會被一起放行。
// - onclick="…" 這類寫在屬性裡的小程式（包括 JS 字串裡產生的）也逐一算指紋，配合 'unsafe-hashes'。
// - 每一頁另外需要的外部服務寫在 EXTRA；沒寫到的外部網站一律被瀏覽器擋下。
//
// 新增外部服務（例如新的 CDN、嵌入的影片網站）時，要在下面的 BASE 或 EXTRA 加上網址，否則會被擋。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const BASE = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
  'img-src': ["'self'", 'data:', 'blob:', 'https://ntpusp.github.io'],
  // 後端（Apps Script 回應會轉址到 *.googleusercontent.com）、公開試算表 CSV
  'connect-src': ["'self'", 'https://script.google.com', 'https://*.googleusercontent.com', 'https://docs.google.com'],
  'frame-src': ["'none'"],
  'media-src': ["'self'"],
  'worker-src': ["'self'"],
  'manifest-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"]
};

// 依檔案路徑（_site 底下）加上的來源
const EXTRA = {
  'index.html': { 'frame-src': ['https://www.youtube-nocookie.com'] },
  'gongwen.html': {
    'script-src': ['https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js', 'https://cdn.jsdelivr.net/npm/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js'],
    'frame-src': ['blob:'],
    'font-src': ['blob:']
  },
  // Google 登入（Google Identity Services）建議的設定
  'petition/index.html': {
    'script-src': ['https://accounts.google.com/gsi/client'],
    'style-src': ['https://accounts.google.com/gsi/style'],
    'frame-src': ['https://accounts.google.com/gsi/'],
    'connect-src': ['https://accounts.google.com/gsi/'],
    'img-src': ['https://*.googleusercontent.com']
  }
};

const sha = (s) => "'sha256-" + crypto.createHash('sha256').update(s, 'utf8').digest('base64') + "'";
const JS_TYPES = /^(|text\/javascript|application\/javascript|module|text\/ecmascript)$/i;

/** 頁內 <script>：依瀏覽器的切法（遇到第一個 </script 就結束）取出內容 */
function inlineScripts(html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    if (/\ssrc\s*=/i.test(attrs)) continue;
    const t = (attrs.match(/\stype\s*=\s*["']?([^"'\s>]+)/i) || [])[1] || '';
    if (!JS_TYPES.test(t)) continue; // application/ld+json 等資料區塊不會執行，不用放行
    out.push(m[2]);
  }
  return out;
}

/** 事件屬性：HTML 裡的 onclick="…"，以及 JS 字串裡的 onclick="…"、onclick=\"…\"、onclick='…' */
function handlers(html) {
  const out = new Set();
  const re = /\son[a-z]+=(\\?["'])([\s\S]*?)\1/g;
  let m;
  while ((m = re.exec(html))) {
    let v = m[2];
    if (v.length > 300 || /[\n<>]/.test(v)) continue;
    if (m[1].length === 2) v = v.replace(/\\(["'\\])/g, '$1'); // JS 字串裡的跳脫字元
    out.add(v);
    // 在單引號 JS 字串裡寫成 onclick="a(\'x\')" 時，瀏覽器實際看到的是 a('x')
    if (/\\'/.test(v)) out.add(v.replace(/\\'/g, "'"));
  }
  return [...out];
}

/** trusted：這一頁可信的原始碼（原始檔或空白樣板），裡面的程式才會放行 */
export function policyFor(rel, trusted) {
  const p = {};
  for (const [k, v] of Object.entries(BASE)) p[k] = v.slice();
  for (const [k, v] of Object.entries(EXTRA[rel] || {})) {
    p[k] = (p[k] || []).filter((x) => x !== "'none'").concat(v);
  }
  const hs = inlineScripts(trusted).map(sha);
  const ev = handlers(trusted).map(sha);
  if (hs.length || ev.length) p['script-src'] = p['script-src'].concat([...new Set(hs)], ev.length ? ["'unsafe-hashes'", ...new Set(ev)] : []);
  return Object.entries(p).map(([k, v]) => k + ' ' + [...new Set(v)].join(' ')).join('; ');
}

/** 放在 <head> 最前面（<meta charset> 之後），讓後面所有資源都受管 */
export function injectCsp(rel, html, trusted) {
  // 只看 <head>：內文剛好寫到這串字時，不能當成已經有 CSP
  if (/http-equiv=["']Content-Security-Policy["']/i.test(html.split(/<\/head>/i)[0])) return html;
  if (!/<head[^>]*>/i.test(html)) return html;
  const meta = '<meta http-equiv="Content-Security-Policy" content="' + policyFor(rel, trusted).replace(/"/g, '&quot;') + '">';
  if (/<meta charset[^>]*>/i.test(html)) return html.replace(/<meta charset[^>]*>/i, (x) => x + '\n' + meta);
  return html.replace(/<head[^>]*>/i, (x) => x + '\n' + meta);
}

/** srcDir：repo 原始檔的資料夾；template：自動產生的頁面共用的空白樣板 */
export function applyCsp(outDir, srcDir, template = '') {
  let n = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.isFile() && e.name.endsWith('.html')) {
        const rel = path.relative(outDir, f).split(path.sep).join('/');
        if (rel.startsWith('google') && rel.length < 40) continue; // Search Console 驗證檔
        const html = fs.readFileSync(f, 'utf8');
        const src = path.join(srcDir, rel);
        const out = injectCsp(rel, html, fs.existsSync(src) ? fs.readFileSync(src, 'utf8') : template);
        if (out !== html) { fs.writeFileSync(f, out); n++; }
      }
    }
  };
  walk(outDir);
  return n;
}

// 直接執行：在 repo 根目錄執行 node tools/csp.mjs <資料夾>（測試用；沒有原始檔的頁面不放行任何頁內程式）
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const dir = process.argv[2] || '_site';
  console.log('CSP：' + applyCsp(dir, process.cwd()) + ' 個網頁');
}
