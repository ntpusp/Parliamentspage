import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanHtml } from './clean-html.mjs';
import { applyCsp } from './csp.mjs';

const sha = (s) => "'sha256-" + crypto.createHash('sha256').update(s, 'utf8').digest('base64') + "'";

test('保留段落、粗體、清單、表格與圖片', () => {
  assert.equal(cleanHtml('<p style="color:red">甲<b>乙</b><i>丙</i><br>丁&nbsp;戊 &amp; 己</p>'), '<p>甲<strong>乙</strong><i>丙</i><br>丁&nbsp;戊 &amp; 己</p>');
  assert.equal(cleanHtml('<ol><li>一</li><li>二</li></ol>'), '<ol><li>一</li><li>二</li></ol>');
  assert.equal(cleanHtml('<table><tbody><tr><td colspan="2" onclick="x()">a</td><td rowspan=3>b</td></tr></tbody></table>'), '<table><tbody><tr><td colspan="2">a</td><td rowspan="3">b</td></tr></tbody></table>');
  assert.equal(cleanHtml('<img alt="a>b" src="photos/reports/R27-1.jpg" onerror="x()">'), '<img src="../photos/reports/R27-1.jpg" alt="" loading="lazy">');
  assert.equal(cleanHtml('<img src="https://ntpusp.github.io/a.png?x=1&amp;y=2">'), '<img src="https://ntpusp.github.io/a.png?x=1&amp;y=2" alt="" loading="lazy">');
});
test('不在白名單的標籤只留文字，程式連內容一起拿掉', () => {
  assert.equal(cleanHtml('<div><span>文字</span></div><a href="javascript:x()">連結</a>'), '文字連結');
  assert.equal(cleanHtml('前<script>alert(1)</script><svg><p>x</p></svg><!-- <p>註解</p> -->後'), '前後');
  assert.equal(cleanHtml('<img src="javascript:x()"><img src="data:text/html,x"><img src>'), '');
});
test('文字裡的 < > & 會跳脫', () => {
  assert.equal(cleanHtml('3 < 5 & 7 > 2 <3'), '3 &lt; 5 &amp; 7 &gt; 2 &lt;3');
});
test('沒關的標籤補上，多的結尾標籤忽略', () => {
  assert.equal(cleanHtml('</p><p>甲<b>乙</p>丙</div>'), '<p>甲<strong>乙</strong></p>丙');
});
test('拆開、巢狀、沒寫完的標籤都不會變成真的標籤', () => {
  const evil = ['<<x>img src="x" onerror="alert(1)">', '<<x>script>alert(1)<<x>/script>', '<p>a</p><img src="x" onerror="alert(1)" ', '<scr<script>ipt>alert(1)</script>',
    '<img src="https://a/" onerror=alert(1)//', '<img src="https://a/&quot; onerror=&quot;alert(1)">', '<img/src="x"/onerror=alert(1)>', '<!--><img src=x onerror=alert(1)>-->',
    '<p title="><img src=x onerror=alert(1)>">', "<svg><style><img src='</style><img src=x onerror=alert(1)>'>", '<textarea></p><img src=x onerror=alert(1)></textarea>', '<<<img src=x onerror=alert(1)>>>', '<img src="x', '<', '</', '<!'];
  // 清理後只能剩下這幾種寫法的標籤，其他地方不能有 < 或 >
  const allowed = /<\/?(?:p|strong|i|em|ol|ul|li|table|thead|tbody|tr)>|<br>|<\/t[dh]>|<t[dh](?: (?:col|row)span="\d{1,2}")*>|<img src="[^"<>\s]*" alt="" loading="lazy">/g;
  for (const h of evil) assert.doesNotMatch(cleanHtml(h).replace(allowed, ''), /[<>]/, h);
});
test('CSP 只放行原始檔和樣板裡的程式，不放行資料帶進來的程式', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csp-')), src = path.join(dir, 'src'), out = path.join(dir, 'out');
  const template = '<html><head><meta charset="utf-8"><link onload="this.media=\'all\'"></head><body></body></html>';
  const evil = 'http-equiv="Content-Security-Policy"<script>alert(1)</script><img src="x" onerror="alert(2)">';
  fs.mkdirSync(src); fs.mkdirSync(out);
  fs.writeFileSync(path.join(src, 'index.html'), '<head></head><script>ok()</script>');
  fs.writeFileSync(path.join(out, 'index.html'), '<head></head><script>ok()</script>' + evil);
  fs.writeFileSync(path.join(out, 'report.html'), template.replace('<body>', '<body>' + evil));
  try {
    assert.equal(applyCsp(out, src, template), 2);
    const csp = (f) => fs.readFileSync(path.join(out, f), 'utf8').match(/Content-Security-Policy" content="([^"]*)"/)[1].match(/script-src[^;]*/)[0];
    assert.equal(csp('index.html'), "script-src 'self' " + sha('ok()'));
    assert.equal(csp('report.html'), "script-src 'self' 'unsafe-hashes' " + sha("this.media='all'"));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
