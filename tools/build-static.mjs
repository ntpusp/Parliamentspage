// 議會服務：部署前產生「每案一頁」的靜態議案頁，給 Google 收錄與連結預覽用。
// 由 .github/workflows/pages.yml 在 GitHub 上自動執行，平常不用手動跑。
// 產生結果：_site/（整個網站）＋ _site/b/<議案編號>.html ＋ _site/b/index.html ＋ 更新後的 _site/sitemap.xml
// 議案資料來自議會服務的公開 Apps Script（和網頁的「議案查詢」同一個來源，不含個資欄位）。

import fs from 'node:fs';
import path from 'node:path';

const SITE = 'https://ntpusp.github.io/Parliamentspage/';
const API = 'https://script.google.com/macros/s/AKfycbwZE63WWksqAi3wLooESVdFFwMyEpqEZIn5ez6EA-OaHtRznH0bFEANbFFrJDreazoR/exec';
const ORG = '國立臺北大學三峽校區學生議會';
const ROOT = process.cwd();
const OUT = path.join(ROOT, '_site');
const CACHE = path.join(ROOT, '.cache', 'bills.json');
const SKIP = new Set(['.git', '.github', '.cache', '_site', 'tools', 'node_modules', 'README.md']);

/* ---------- 和 index.html 相同的欄位規則 ---------- */
const ALIASES = {
  id: ['編號', '議案編號', '案號', '提案編號', '議案號碼', 'ID', 'id'],
  title: ['標題', '議案名稱', '案名', '提案名稱', '名稱'],
  cat: ['分類', '類別', '議案類別', '案別'],
  name: ['提案人姓名', '姓名', '提案人', '提案者'],
  ptitle: ['提案人職稱', '職稱', '提案人單位'],
  unit: ['提案單位', '所屬單位', '單位', '提案機關'],
  date: ['提案日期', '日期', '提案時間'],
  committee: ['審查單位', '審查委員會', '委員會', '交付委員會'],
  summary: ['摘要', '內容', '說明', '提案說明'],
  stage: ['目前關卡', '目前進度', '審查進度', '進度', '目前審查階段', '審查階段'],
  status: ['狀態', '議案狀態', '審查結果', '結果'],
  note: ['最新說明', '備註', '最新進度說明']
};
const CATS = ['一般提案', '法律案', '財務案', '人事案', '報告案', '備查案'];
const STAGES = ['提案送出', '形式審查', '一讀', '委員會審查', '二讀', '送出本會', '公告'];
const STATUSES = ['審查中', '已通過', '已退回', '已撤案'];
const NA_STAGES = ['委員會審查', '二讀', '送出本會', '公告'];
const NA_CATS = ['報告案', '備查案', '一般提案', '人事案'];
const isNA = (b, label) => NA_CATS.includes(b.cat) && NA_STAGES.includes(label);

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 議案編號 → 檔名（index.html 和 404.html 用同一條規則）
export const fileId = (id) => String(id).normalize('NFKC').trim().replace(/[^A-Za-z0-9_-]+/g, '_');
const termOf = (b) => { const m = String(b.id).match(/(\d{1,3})-\d+\s*$/); return m ? String(+m[1]) : ''; };

const fileCol = (h) => { const m = String(h).normalize('NFKC').replace(/[\s()（）]/g, '').match(/^附件([1-9一二三四五])$/); return m ? ('一二三四五'.indexOf(m[1]) + 1 || +m[1]) : 0; };
function parseFiles(head, r) {
  const out = [];
  head.map((h, i) => [fileCol(h), i]).filter((x) => x[0] >= 1 && x[0] <= 5).sort((a, b) => a[0] - b[0]).forEach(([n, i]) => {
    const raw = String(r[i] || '').trim(); if (!raw) return;
    const m = raw.match(/https?:\/\/[^\s|｜]+/i);
    const name = (m ? raw.slice(0, m.index) : raw).replace(/[|｜:：\s]+$/, '').trim();
    out.push({ name: name || '附件' + n, url: m ? m[0] : '' });
  });
  return out;
}
function toBills(rows) {
  const head = rows[0].map((h) => String(h).replace(/^﻿/, '').trim());
  const col = {};
  for (const k of Object.keys(ALIASES)) col[k] = head.findIndex((h) => ALIASES[k].includes(h));
  if (col.title === -1 || col.id === -1) throw new Error('找不到「編號」或「標題」欄，表頭：' + head.join('、'));
  const get = (r, k) => (col[k] === -1 ? '' : String(r[col[k]] == null ? '' : r[col[k]]).trim());
  return rows.slice(1).filter((r) => r.some((c) => String(c).trim()) && get(r, 'id') && get(r, 'title')).map((r) => {
    let stage = STAGES.indexOf(get(r, 'stage')); if (stage === -1) stage = 0;
    return {
      id: get(r, 'id'), title: get(r, 'title'), cat: CATS.includes(get(r, 'cat')) ? get(r, 'cat') : '一般提案',
      proposer: get(r, 'name'), ptitle: get(r, 'ptitle'), unit: get(r, 'unit'), date: get(r, 'date'),
      committee: get(r, 'committee'), summary: get(r, 'summary'), note: get(r, 'note'),
      files: parseFiles(head, r), stage, status: STATUSES.includes(get(r, 'status')) ? get(r, 'status') : '審查中'
    };
  });
}
function statusText(b) {
  if (b.hist) return b.status === '已撤案' ? '已撤案' : '舊制議案';
  if (b.status === '已通過' && b.cat === '報告案') return '已洽悉';
  if (b.status === '已通過' && b.cat === '備查案') return '准予備查';
  return b.status;
}
function currentLabel(b) {
  if (b.status === '已通過') return b.cat === '報告案' ? '已洽悉' : b.cat === '備查案' ? '准予備查' : isNA(b, '公告') ? '已通過' : '已通過，並已公告';
  if (b.status === '已退回') return '在「' + STAGES[b.stage] + '」被退回';
  if (b.status === '已撤案') return '在「' + STAGES[b.stage] + '」撤案';
  return STAGES[b.stage];
}
const histField = (b, k) => { const m = String(b.note || '').match(new RegExp('^' + k + '：(.*)$', 'm')); return m ? m[1].trim() : ''; };

/* ---------- 抓資料（失敗時用上一次成功的資料，網站照樣部署） ---------- */
async function getJSON(url) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      const out = await res.json();
      if (!out.ok || !out.values) throw new Error(out.error || 'API 沒有回傳資料');
      return out.values;
    } catch (e) { last = e; await new Promise((r) => setTimeout(r, 3000 * (i + 1))); }
  }
  throw last;
}
async function loadData() {
  try {
    const data = { bills: await getJSON(API), history: await getJSON(API + '?type=history') };
    fs.mkdirSync(path.dirname(CACHE), { recursive: true });
    fs.writeFileSync(CACHE, JSON.stringify(data));
    console.log('已從議會服務讀到最新議案資料');
    return data;
  } catch (e) {
    if (fs.existsSync(CACHE)) {
      console.log('::warning::讀不到議會服務的議案資料（' + e.message + '），這次改用上一次的資料');
      return JSON.parse(fs.readFileSync(CACHE, 'utf8'));
    }
    console.log('::warning::讀不到議案資料，也沒有舊資料可用，這次只部署網站本身、不產生議案頁');
    return null;
  }
}

/* ---------- 頁面樣板（配色、字體和議會服務相同） ---------- */
const CSS = `:root{--ink:#1D2230;--muted:#5A6070;--line:#D9D3C4;--paper:#F7F4EC;--accent:#1F4E9A;--bg:#fff;--text2:#3A4050;--infobg:#E3ECF9;--infofg:#17407F;--warnbg:#FBE6D0;--warn:#7A3200;--grbg:#E7E5DE;--grfg:#4A4F5C;--head:#1D2230;--headfg:#fff;--headsub:#C9CEDA;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--ink:#E6E8EE;--muted:#A0A7B4;--line:#363C4A;--paper:#1F2430;--accent:#8AB4F8;--bg:#13161D;--text2:#C5CAD3;--infobg:#1D2B45;--infofg:#AFCBF7;--warnbg:#3A2619;--warn:#F4A774;--grbg:#2A2F3A;--grfg:#C3C8D1;--head:#0C0E13;--headsub:#A0A7B4;color-scheme:dark}}
*{box-sizing:border-box}html{background:var(--bg)}body{margin:0;background:var(--bg);color:var(--ink);font-family:'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif;line-height:1.6}
a{color:var(--accent)}.in{max-width:1040px;margin:0 auto;padding:0 clamp(16px,4vw,48px)}
.hd{background:var(--head);color:var(--headfg);padding:22px 0 26px}.crumb{font-size:15px;color:var(--headsub)}.crumb a{color:var(--headsub)}
h1{margin:22px 0 10px;font-family:'Noto Serif TC','Songti TC','PMingLiU',serif;font-weight:700;font-size:clamp(26px,5vw,42px);line-height:1.3}
.sub{display:flex;flex-wrap:wrap;gap:4px 20px;font-size:16px;color:var(--headsub)}
.bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding:18px 0;border-bottom:1px solid var(--line)}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 18px;font-size:15px;color:var(--muted)}
.badge{font-size:14px;font-weight:700;padding:3px 12px;border-radius:4px;background:var(--infobg);color:var(--infofg)}
.badge.ok{background:var(--ink);color:var(--bg)}.badge.back{background:var(--warnbg);color:var(--warn)}.badge.gray{background:var(--grbg);color:var(--grfg)}
.btn{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:4px;background:var(--accent);color:var(--bg);font-weight:700;text-decoration:none}
.grid{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:40px}@media (max-width:800px){.grid{grid-template-columns:1fr}}
h2{font-size:24px;margin:32px 0 12px}.text{font-size:17px;line-height:1.9;white-space:pre-line;margin:0}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0;font-size:16px}dt{color:var(--muted)}dd{margin:0}
ol.steps{list-style:none;margin:0;padding:0}ol.steps li{display:flex;justify-content:space-between;gap:12px;padding:10px 0 10px 14px;border-left:4px solid var(--line);font-size:16px}
ol.steps li.done{border-color:var(--ink)}ol.steps li.cur{border-color:var(--accent);font-weight:700}ol.steps li.na{color:var(--muted)}ol.steps li span{color:var(--muted);font-size:14px}
.note{margin-top:14px;padding:12px 14px;background:var(--paper);border-radius:6px;font-size:15px}
ul.files{margin:0;padding-left:20px;font-size:16px}
.list{list-style:none;margin:0;padding:0}.list li{padding:12px 0;border-bottom:1px solid var(--line)}.list .id{font-size:14px;color:var(--muted);margin-right:10px}
footer{margin-top:56px;padding:24px 0 48px;border-top:1px solid var(--line);font-size:14px;color:var(--muted)}`;

function page({ title, desc, url, body, jsonld }) {
  return `<!DOCTYPE html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="${ORG}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${SITE}icon-512.png">
<meta name="theme-color" content="#1D2230">
<link rel="icon" type="image/png" href="../favicon.png">
<link rel="apple-touch-icon" href="../apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;700&family=Noto+Serif+TC:wght@700&display=swap" rel="stylesheet">
${jsonld ? '<script type="application/ld+json">' + JSON.stringify(jsonld).replace(/</g, '\\u003c') + '</script>\n' : ''}<style>${CSS}</style>
</head>
<body>
${body}
<footer><div class="in">${ORG}・議會服務　<a href="../">回到議會服務首頁</a>　<a href="./">全部議案清單</a></div></footer>
</body>
</html>
`;
}
const shortDesc = (s, n = 110) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
const badgeCls = (b) => b.hist ? 'gray' : b.status === '已通過' ? 'ok' : b.status === '已退回' ? 'back' : b.status === '已撤案' ? 'gray' : '';
const who = (b) => esc(b.proposer) + (b.ptitle ? '（' + esc(b.ptitle) + '）' : '') + (b.unit && !/^(學生議員|議長)$/.test(b.unit) ? '（' + esc(b.unit) + '）' : '');

function billPage(b) {
  const url = SITE + 'b/' + fileId(b.id) + '.html';
  const live = '../#bills/' + encodeURIComponent(b.id);
  const term = termOf(b);
  const title = b.title + '｜議案 ' + b.id + '｜' + ORG;
  const desc = shortDesc((b.summary ? b.summary : b.title) + '（' + b.cat + '，' + statusText(b) + (b.proposer ? '，提案人：' + b.proposer : '') + '）');
  const files = b.files.length ? '<h2>附件（' + b.files.length + '）</h2><ul class="files">' + b.files.map((f) => f.url
    ? '<li><a href="' + esc(f.url) + '" rel="noopener">' + esc(f.name) + '</a></li>' : '<li>' + esc(f.name) + '</li>').join('') + '</ul>' : '';
  let side;
  if (b.hist) {
    const info = [['原案號', histField(b, '原案號')], ['原提案類型', histField(b, '原提案類型')], ['排入會議', histField(b, '排入會議')], ['原提案機關', histField(b, '原提案機關')]].filter((x) => x[1]);
    side = '<h2>舊系統資料</h2><p style="font-size:15px;color:var(--muted);margin:0 0 12px">本案於民國 114 年 10 月 23 日議事制度改革前提出，屬舊制度下的議案，沒有記錄審查歷程。</p>' +
      (info.length ? '<dl>' + info.map((x) => '<dt>' + esc(x[0]) + '</dt><dd>' + esc(x[1]) + '</dd>').join('') + '</dl>' : '');
  } else {
    const li = STAGES.map((label, i) => {
      if (isNA(b, label)) return '<li class="na">' + esc(label) + '<span>不適用</span></li>';
      if (b.status === '已通過' || i < b.stage) return '<li class="done">' + esc(label) + '<span>已完成</span></li>';
      if (i === b.stage) return '<li class="cur">' + esc(label) + '<span>' + (b.status === '審查中' ? '進行中' : b.status === '已退回' ? '退回' : '撤案') + '</span></li>';
      return '<li>' + esc(label) + '<span>尚未進行</span></li>';
    }).join('');
    side = '<h2>審查歷程</h2><p style="margin:0 0 10px;font-size:16px">目前進度：<b>' + esc(currentLabel(b)) + '</b>' +
      (b.committee ? '<br>審查單位：' + esc(b.committee) : '') + '</p><ol class="steps">' + li + '</ol>' +
      (b.note ? '<div class="note"><strong>最新說明：</strong>' + esc(b.note) + '</div>' : '');
  }
  const body = `<header class="hd"><div class="in">
<nav class="crumb"><a href="../">議會服務</a> › <a href="./">議案</a> › ${esc(b.id)}</nav>
<h1>${esc(b.title)}</h1>
<div class="sub"><span>${esc(b.cat)}</span>${term ? '<span>第 ' + esc(term) + ' 屆</span>' : ''}${b.hist ? '<span>歷史議案</span>' : ''}</div>
</div></header>
<main class="in">
<div class="bar"><span class="meta"><span class="badge ${badgeCls(b)}">${esc(statusText(b))}</span><span>議案 ${esc(b.id)}</span>${b.date ? '<span>' + esc(b.date) + ' 提案</span>' : ''}</span>
<a class="btn" href="${esc(live)}">在議會服務查看最新進度</a></div>
<div class="grid"><div>
${b.summary ? '<h2>說明</h2><p class="text">' + esc(b.summary) + '</p>' : ''}
<h2>提案人</h2><p style="font-size:17px;margin:0">${who(b) || '—'}</p>
${files}
</div><aside>${side}</aside></div>
<p style="margin-top:40px;font-size:14px;color:var(--muted)">本頁由議會服務自動產生，內容可能比即時資料晚一些更新；最新進度請以議會服務為準。</p>
</main>`;
  const jsonld = { '@context': 'https://schema.org', '@type': 'Legislation', name: b.title, legislationIdentifier: b.id,
    legislationType: b.cat, url, inLanguage: 'zh-Hant-TW', legislationPassedBy: { '@type': 'Organization', name: ORG } };
  return page({ title, desc, url, body, jsonld });
}

function indexPage(bills) {
  const groups = new Map();
  for (const b of bills) { const t = termOf(b) || '其他'; if (!groups.has(t)) groups.set(t, []); groups.get(t).push(b); }
  const terms = [...groups.keys()].sort((a, b) => (+b || 0) - (+a || 0));
  const body = `<header class="hd"><div class="in"><nav class="crumb"><a href="../">議會服務</a> › 議案</nav>
<h1>全部議案清單</h1><div class="sub"><span>共 ${bills.length} 件</span><span>第 23 屆起</span></div></div></header>
<main class="in">
<p style="margin:24px 0 0;font-size:16px">想依分類、狀態篩選或搜尋，請到 <a href="../#bills">議會服務・議案查詢</a>。</p>
${terms.map((t) => '<h2>' + (t === '其他' ? '其他' : '第 ' + esc(t) + ' 屆') + '（' + groups.get(t).length + ' 件）</h2><ul class="list">' +
  groups.get(t).map((b) => '<li><span class="id">' + esc(b.id) + '</span><a href="' + fileId(b.id) + '.html">' + esc(b.title) + '</a>　<span class="badge ' + badgeCls(b) + '">' + esc(statusText(b)) + '</span></li>').join('') + '</ul>').join('\n')}
</main>`;
  return page({ title: '全部議案清單｜' + ORG, desc: ORG + '歷屆議案清單：議案名稱、編號、分類與審查狀態，點選可查看每件議案的說明、提案人與審查歷程。', url: SITE + 'b/', body });
}

/* ---------- 主程式 ---------- */
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (src === ROOT && SKIP.has(e.name)) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
copyDir(ROOT, OUT);

const data = await loadData();
let bills = [];
if (data) {
  const cur = toBills(data.bills);
  const hist = toBills(data.history).map((b) => Object.assign(b, { hist: true, status: b.status === '已撤案' ? '已撤案' : '舊制' }));
  const seen = new Set();
  bills = cur.concat(hist).filter((b) => { const k = fileId(b.id); if (seen.has(k)) return false; seen.add(k); return true; });
  bills.sort((a, b) => (+termOf(b) || 0) - (+termOf(a) || 0) || String(b.id).localeCompare(String(a.id), 'en', { numeric: true }));
  fs.mkdirSync(path.join(OUT, 'b'), { recursive: true });
  for (const b of bills) fs.writeFileSync(path.join(OUT, 'b', fileId(b.id) + '.html'), billPage(b));
  fs.writeFileSync(path.join(OUT, 'b', 'index.html'), indexPage(bills));
  console.log('已產生 ' + bills.length + ' 個議案頁');
}

// sitemap：保留 repo 裡原本手寫的網址，再補上首頁、議案清單和每件議案
const smPath = path.join(OUT, 'sitemap.xml');
let sm = fs.existsSync(smPath) ? fs.readFileSync(smPath, 'utf8') : '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n';
const has = (u) => sm.includes('<loc>' + u + '</loc>');
const add = [SITE, ...(bills.length ? [SITE + 'b/'] : []), ...bills.map((b) => SITE + 'b/' + fileId(b.id) + '.html')].filter((u) => !has(u));
sm = sm.replace(/<\/urlset>\s*$/, add.map((u) => '<url><loc>' + esc(u) + '</loc></url>').join('\n') + (add.length ? '\n' : '') + '</urlset>\n');
fs.writeFileSync(smPath, sm);
console.log('sitemap.xml 共 ' + (sm.match(/<loc>/g) || []).length + ' 個網址');
