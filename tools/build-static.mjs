// 議會服務：部署前產生靜態頁，給 Google 收錄與連結預覽用。
// 由 .github/workflows/pages.yml 在 GitHub 上自動執行，平常不用手動跑。
// 產生結果（都在 _site/ 裡，網站其他檔案照原樣複製）：
//   b/<議案編號>.html、b/index.html          每件議案（含第 23～25 屆歷史議案）
//   Law/<法規編號>.html                       每部法規全文
//   mp/<議員姓名>.html                        每位學生議員（同一人跨屆合併）
//   committees/<委員會名稱>.html              每個委員會
//   sitemap.xml、Law/sitemap.xml             自動補上以上網址
// 資料來源：議會服務與法規資料庫公開的 Apps Script（和網頁上看到的是同一份，不含信箱等個資）。
// 委員會的職權、監督部門直接讀 committees.html 裡的 COMMITTEES，只要改那裡就好。

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SITE = 'https://ntpusp.github.io/Parliamentspage/';
const API = 'https://script.google.com/macros/s/AKfycbwZE63WWksqAi3wLooESVdFFwMyEpqEZIn5ez6EA-OaHtRznH0bFEANbFFrJDreazoR/exec';
const LAW_API = 'https://script.google.com/macros/s/AKfycbwERts4CSlpOUcxT4I0fINYVNyhsKGZC4VaY54m0Q2W6SmaLj1c8Eo_C8WGuEnFkupB/exec';
const ORG = '國立臺北大學三峽校區學生議會';
const ROOT = process.cwd();
const OUT = path.join(ROOT, '_site');
const CACHE_DIR = path.join(ROOT, '.cache');
const SKIP = new Set(['.git', '.github', '.cache', '_site', 'tools', 'node_modules', 'README.md']);

/* ================= 共用小工具 ================= */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 議案編號 → 檔名（index.html 和 404.html 用同一條規則）
const fileId = (id) => String(id).normalize('NFKC').trim().replace(/[^A-Za-z0-9_-]+/g, '_');
// 中文名稱 → 檔名：只去掉檔名不能用的符號，網址裡用 encodeURIComponent
const fileName = (s) => String(s).normalize('NFKC').trim().replace(/[\\/:*?"<>|#%\s]+/g, '_');
const urlName = (s) => encodeURIComponent(fileName(s));
const termOf = (b) => { const m = String(b.id).match(/(\d{1,3})-\d+\s*$/); return m ? String(+m[1]) : ''; };
const shortDesc = (s, n = 110) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
const splitNames = (s) => String(s || '').split(/[、，,／/]/).map((x) => x.trim()).filter(Boolean);
const pName = (n) => String(n || '').replace(/\s+/g, '').replace(/(學生)?(議員|副議長|議長|副會長|會長|秘書長|部長|委員|並為|兼任?).*$/, '');
const isOrgBill = (b) => /^(學生會|學生法院|(學生)?議會秘書處)/.test(b.unit || '') || /會長/.test(b.unit || '');
const write = (rel, html) => { const p = path.join(OUT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, html); };
const sitemapUrls = [];   // { loc, lastmod }

/* ================= 議案欄位（和 index.html 相同） ================= */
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
const STATUSES = ['審查中', '已通過', '已否決', '已退回', '已撤案'];
const NA_STAGES = ['委員會審查', '二讀', '送出本會', '公告'];
const NA_CATS = ['報告案', '備查案', '一般提案', '人事案'];
const isNA = (b, label) => NA_CATS.includes(b.cat) && NA_STAGES.includes(label);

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
  if (b.status === '已否決') return '在「' + STAGES[b.stage] + '」被否決';
  if (b.status === '已退回') return '在「' + STAGES[b.stage] + '」被退回';
  if (b.status === '已撤案') return '在「' + STAGES[b.stage] + '」撤案';
  return STAGES[b.stage];
}
const histField = (b, k) => { const m = String(b.note || '').match(new RegExp('^' + k + '：(.*)$', 'm')); return m ? m[1].trim() : ''; };
const badgeCls = (b) => b.hist ? 'gray' : b.status === '已通過' ? 'ok' : b.status === '已退回' || b.status === '已否決' ? 'back' : b.status === '已撤案' ? 'gray' : '';
const billHref = (b, up = '../') => up + 'b/' + fileId(b.id) + '.html';

/* ================= 抓資料：每個來源各自快取，連不上時用上一次成功的資料 ================= */
async function fetchJSON(url, check) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      const out = await res.json();
      if (!out.ok || !check(out)) throw new Error(out.error || '回傳資料不完整');
      return out;
    } catch (e) { last = e; await new Promise((r) => setTimeout(r, 3000 * (i + 1))); }
  }
  throw last;
}
async function source(key, label, url, check) {
  const file = path.join(CACHE_DIR, key + '.json');
  try {
    const out = await fetchJSON(url, check);
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(out));
    console.log('已讀到最新的' + label);
    return out;
  } catch (e) {
    if (fs.existsSync(file)) { console.log('::warning::讀不到' + label + '（' + e.message + '），這次改用上一次的資料'); return JSON.parse(fs.readFileSync(file, 'utf8')); }
    console.log('::warning::讀不到' + label + '，也沒有舊資料，這次略過' + label + '的頁面');
    return null;
  }
}

/* ================= 頁面樣板（配色、字體和議會服務相同） ================= */
const CSS = `:root{--ink:#1D2230;--muted:#5A6070;--line:#D9D3C4;--paper:#F7F4EC;--accent:#1F4E9A;--bg:#fff;--text2:#3A4050;--infobg:#E3ECF9;--infofg:#17407F;--warnbg:#FBE6D0;--warn:#7A3200;--grbg:#E7E5DE;--grfg:#4A4F5C;--head:#1D2230;--headfg:#fff;--headsub:#C9CEDA;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--ink:#E6E8EE;--muted:#A0A7B4;--line:#363C4A;--paper:#1F2430;--accent:#8AB4F8;--bg:#13161D;--text2:#C5CAD3;--infobg:#1D2B45;--infofg:#AFCBF7;--warnbg:#3A2619;--warn:#F4A774;--grbg:#2A2F3A;--grfg:#C3C8D1;--head:#0C0E13;--headsub:#A0A7B4;color-scheme:dark}}
*{box-sizing:border-box}html{background:var(--bg)}body{margin:0;background:var(--bg);color:var(--ink);font-family:'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif;line-height:1.6}
a{color:var(--accent)}.in{max-width:1040px;margin:0 auto;padding:0 clamp(16px,4vw,48px)}
.hd{background:var(--head);color:var(--headfg);padding:22px 0 26px}.crumb{font-size:15px;color:var(--headsub)}.crumb a{color:var(--headsub)}
h1{margin:22px 0 10px;font-family:'Noto Serif TC','Songti TC','PMingLiU',serif;font-weight:700;font-size:clamp(26px,5vw,42px);line-height:1.3}
.en{font-size:17px;color:var(--headsub);margin:-4px 0 8px;font-style:italic}
.sub{display:flex;flex-wrap:wrap;gap:4px 20px;font-size:16px;color:var(--headsub)}
.bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding:18px 0;border-bottom:1px solid var(--line)}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 18px;font-size:15px;color:var(--muted)}
.badge{font-size:14px;font-weight:700;padding:3px 12px;border-radius:4px;background:var(--infobg);color:var(--infofg);white-space:nowrap}
.badge.ok{background:var(--ink);color:var(--bg)}.badge.back{background:var(--warnbg);color:var(--warn)}.badge.gray{background:var(--grbg);color:var(--grfg)}
.btn{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:4px;background:var(--accent);color:var(--bg);font-weight:700;text-decoration:none}
.grid{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:40px}@media (max-width:800px){.grid{grid-template-columns:1fr}}
h2{font-size:24px;margin:32px 0 12px}h3{font-size:18px;margin:22px 0 6px}.text{font-size:17px;line-height:1.9;white-space:pre-line;margin:0}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 16px;margin:0;font-size:16px}dt{color:var(--muted)}dd{margin:0}
ol.steps{list-style:none;margin:0;padding:0}ol.steps li{display:flex;justify-content:space-between;gap:12px;padding:10px 0 10px 14px;border-left:4px solid var(--line);font-size:16px}
ol.steps li.done{border-color:var(--ink)}ol.steps li.cur{border-color:var(--accent);font-weight:700}ol.steps li.na{color:var(--muted)}ol.steps li span{color:var(--muted);font-size:14px}
.note{margin-top:14px;padding:12px 14px;background:var(--paper);border-radius:6px;font-size:15px}
ul.plain{margin:0;padding-left:20px;font-size:16px}ul.plain li{margin:4px 0}
.list{list-style:none;margin:0;padding:0}.list li{padding:12px 0;border-bottom:1px solid var(--line)}.list .id{font-size:14px;color:var(--muted);margin-right:10px}
.person{display:flex;gap:20px;align-items:center}.person img{width:112px;height:140px;object-fit:cover;border-radius:6px;background:var(--paper)}
.law p{margin:0 0 6px;font-size:17px;line-height:1.9}.law .l2{padding-left:2em}.law .l3{padding-left:3em}.law .l4{padding-left:4em}
.law h2{font-size:21px;margin:28px 0 8px}.law h3{font-size:17px;margin:18px 0 4px}
.fei{background:var(--warnbg);color:var(--warn)}
footer{margin-top:56px;padding:24px 0 48px;border-top:1px solid var(--line);font-size:14px;color:var(--muted)}footer a{margin-left:14px}`;

function page({ title, desc, url, body, jsonld, type = 'article', image }) {
  return `<!DOCTYPE html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:type" content="${type}">
<meta property="og:site_name" content="${ORG}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(image || SITE + 'icon-512.png')}">
<meta name="theme-color" content="#1D2230">
<link rel="icon" type="image/png" href="../favicon.png">
<link rel="apple-touch-icon" href="../apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;700&family=Noto+Serif+TC:wght@700&display=swap" rel="stylesheet">
${jsonld ? '<script type="application/ld+json">' + JSON.stringify(jsonld).replace(/</g, '\\u003c') + '</script>\n' : ''}<style>${CSS}</style>
</head>
<body>
${body}
<footer><div class="in">${ORG}・議會服務<a href="../">議會服務首頁</a><a href="../b/">全部議案</a><a href="../mp.html">學生議員</a><a href="../committees.html">委員會</a><a href="../Law/">法規資料庫</a></div></footer>
</body>
</html>
`;
}
const header = (crumbs, h1, sub, en) => `<header class="hd"><div class="in">
<nav class="crumb">${crumbs.map((c) => c[1] ? '<a href="' + esc(c[1]) + '">' + esc(c[0]) + '</a>' : esc(c[0])).join(' › ')}</nav>
<h1>${esc(h1)}</h1>${en ? '<div class="en">' + esc(en) + '</div>' : ''}
<div class="sub">${sub.filter(Boolean).map((s) => '<span>' + esc(s) + '</span>').join('')}</div>
</div></header>`;
const billRow = (b, up = '../') => '<li><span class="id">' + esc(b.id) + '</span><a href="' + billHref(b, up) + '">' + esc(b.title) + '</a>　<span class="badge ' + badgeCls(b) + '">' + esc(statusText(b)) + '</span></li>';
const note = '<p style="margin-top:40px;font-size:14px;color:var(--muted)">本頁由議會服務自動產生，內容可能比即時資料晚一些更新；最新資料請以議會服務為準。</p>';

/* ================= 議案 ================= */
function billPage(b) {
  const url = SITE + 'b/' + fileId(b.id) + '.html';
  const term = termOf(b);
  const title = b.title + '｜議案 ' + b.id + '｜' + ORG;
  const desc = shortDesc((b.summary ? b.summary : b.title) + '（' + b.cat + '，' + statusText(b) + (b.proposer ? '，提案人：' + b.proposer : '') + '）');
  const names = isOrgBill(b) ? [] : splitNames(b.proposer);
  const who = names.length && PEOPLE_INDEX
    ? names.map((n) => PEOPLE_INDEX.has(pName(n)) ? '<a href="../mp/' + urlName(pName(n)) + '.html">' + esc(n) + '</a>' : esc(n)).join('、')
    : esc(b.proposer);
  const whoFull = who + (b.ptitle ? '（' + esc(b.ptitle) + '）' : '') + (b.unit && !/^(學生議員|議長)$/.test(b.unit) ? '（' + esc(b.unit) + '）' : '');
  const coms = String(b.committee || '').split(/[、，,]/).map((x) => x.trim()).filter(Boolean)
    .map((x) => COM_INDEX && COM_INDEX.has(x) ? '<a href="../committees/' + urlName(x) + '.html">' + esc(x) + '</a>' : esc(x)).join('、');
  const files = b.files.length ? '<h2>附件（' + b.files.length + '）</h2><ul class="plain">' + b.files.map((f) => f.url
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
      if (i === b.stage) return '<li class="cur">' + esc(label) + '<span>' + (b.status === '審查中' ? '進行中' : b.status === '已否決' ? '否決' : b.status === '已退回' ? '退回' : '撤案') + '</span></li>';
      return '<li>' + esc(label) + '<span>尚未進行</span></li>';
    }).join('');
    side = '<h2>審查歷程</h2><p style="margin:0 0 10px;font-size:16px">目前進度：<b>' + esc(currentLabel(b)) + '</b>' +
      (coms ? '<br>審查單位：' + coms : '') + '</p><ol class="steps">' + li + '</ol>' +
      (b.note ? '<div class="note"><strong>最新說明：</strong>' + esc(b.note) + '</div>' : '');
  }
  const body = header([['議會服務', '../'], ['議案', './'], [b.id]], b.title, [b.cat, term && '第 ' + term + ' 屆', b.hist && '歷史議案']) + `
<main class="in">
<div class="bar"><span class="meta"><span class="badge ${badgeCls(b)}">${esc(statusText(b))}</span><span>議案 ${esc(b.id)}</span>${b.date ? '<span>' + esc(b.date) + ' 提案</span>' : ''}</span>
<a class="btn" href="../#bills/${esc(encodeURIComponent(b.id))}">在議會服務查看最新進度</a></div>
<div class="grid"><div>
${b.summary ? '<h2>說明</h2><p class="text">' + esc(b.summary) + '</p>' : ''}
<h2>提案人</h2><p style="font-size:17px;margin:0">${whoFull || '—'}</p>
${files}
</div><aside>${side}</aside></div>${note}
</main>`;
  const jsonld = { '@context': 'https://schema.org', '@type': 'Legislation', name: b.title, legislationIdentifier: b.id,
    legislationType: b.cat, url, inLanguage: 'zh-Hant-TW', legislationPassedBy: { '@type': 'Organization', name: ORG } };
  return page({ title, desc, url, body, jsonld });
}
function billIndex(bills) {
  const groups = new Map();
  for (const b of bills) { const t = termOf(b) || '其他'; if (!groups.has(t)) groups.set(t, []); groups.get(t).push(b); }
  const terms = [...groups.keys()].sort((a, b) => (+b || 0) - (+a || 0));
  const body = header([['議會服務', '../'], ['議案']], '全部議案清單', ['共 ' + bills.length + ' 件', '第 23 屆起']) + `
<main class="in">
<p style="margin:24px 0 0;font-size:16px">想依分類、狀態篩選或搜尋，請到 <a href="../#bills">議會服務・議案查詢</a>。</p>
${terms.map((t) => '<h2>' + (t === '其他' ? '其他' : '第 ' + esc(t) + ' 屆') + '（' + groups.get(t).length + ' 件）</h2><ul class="list">' + groups.get(t).map((b) => billRow(b)).join('') + '</ul>').join('\n')}
</main>`;
  return page({ title: '全部議案清單｜' + ORG, desc: ORG + '歷屆議案清單：議案名稱、編號、分類與審查狀態，點選可查看每件議案的說明、提案人與審查歷程。', url: SITE + 'b/', body, type: 'website' });
}

/* ================= 法規 ================= */
const NUM = '[0-9０-９零〇一二兩三四五六七八九十百千]+';
const RE_CH = new RegExp('^第\\s*(' + NUM + ')\\s*([編章節款])(?:\\s*之\\s*(' + NUM + '))?[\\s\\u3000]*(.*)$');
const RE_ART = new RegExp('^第\\s*(' + NUM + ')\\s*條(?:\\s*之\\s*(' + NUM + '))?[\\s\\u3000:：]*(.*)$');
function lawBody(text) {
  let html = '', n = 0;
  String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach((raw) => {
    const line = raw.replace(/^[\s　]+|[\s　]+$/g, ''); if (!line) return;
    const ch = line.match(RE_CH);
    if (ch && ch[4].length <= 20 && !/[，。；：,;]/.test(ch[4])) { html += '<h2>' + esc(line) + '</h2>'; return; }
    const a = line.match(RE_ART);
    if (a) { n++; html += '<h3 id="a' + n + '">第 ' + esc(a[1]) + ' 條' + (a[2] ? '之 ' + esc(a[2]) : '') + '</h3>' + (a[3] ? '<p>' + esc(a[3]) + '</p>' : ''); return; }
    const lv = /^[一二三四五六七八九十百]+、/.test(line) ? 2 : /^[（(][一二三四五六七八九十百]+[）)]/.test(line) ? 3 : /^[0-9０-９]+[.．、]/.test(line) ? 4 : 1;
    html += '<p' + (lv > 1 ? ' class="l' + lv + '"' : '') + '>' + esc(line) + '</p>';
  });
  return { html, count: n };
}
const lawFile = (id) => 'Law/' + fileId(id) + '.html';
function lawPage(l, hist) {
  const url = SITE + lawFile(l.id);
  const { html, count } = lawBody(l.text);
  const scope = [l.region, l.agency && l.agency + '主管'].filter(Boolean).join('・');
  const title = l.name + '｜三峽校區法規資料庫｜國立臺北大學學生自治會';
  const plain = String(l.text || '').replace(/\s+/g, ' ');
  const desc = shortDesc(l.name + (l.level ? '（' + l.level + '）' : '') + '全文' + (count ? count + ' 條' : '') + '。' + plain.replace(/^.*?第\s*[一1]\s*條\s*/, ''), 120);
  const h = hist.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  const body = header([['議會服務', '../'], ['法規資料庫', './'], [l.short || l.name]], l.name, [l.level, scope, count && count + ' 條', l.status === '已廢止' && '已廢止']) + `
<main class="in">
<div class="bar"><span class="meta">${l.status === '已廢止' ? '<span class="badge fei">已廢止</span>' : ''}${l.date ? '<span>最後異動：' + esc(l.date) + '</span>' : ''}</span>
<a class="btn" href="./?law=${esc(encodeURIComponent(l.id))}">在法規資料庫查看（沿革、比較、下載）</a></div>
<div class="grid"><div class="law">
<h2 style="margin-top:28px">條文</h2>
${html || '<p>（尚無條文）</p>'}
${l.note ? '<div class="note">' + esc(l.note) + '</div>' : ''}
</div><aside>
${h.length ? '<h2>沿革</h2><ul class="plain">' + h.slice(0, 30).map((x) => '<li>' + esc(x.date || '') + '　' + esc(x.type || '') + (x.text ? '：' + esc(shortDesc(x.text, 80)) : '') + '</li>').join('') + '</ul>' : ''}
</aside></div>
<p style="margin-top:40px;font-size:14px;color:var(--muted)">條文以正式公布版本為準。本頁由法規資料庫自動產生，可能比即時資料晚一些更新。</p>
</main>`;
  const jsonld = { '@context': 'https://schema.org', '@type': 'Legislation', name: l.name, alternateName: l.short || undefined,
    legislationIdentifier: l.id, legislationType: l.level || undefined, url, inLanguage: 'zh-Hant-TW',
    legislationLegalForce: l.status === '已廢止' ? 'NotInForce' : 'InForce' };
  return page({ title, desc, url, body, jsonld });
}

/* ================= 學生議員 ================= */
let PEOPLE_INDEX = null;   // pName → { name, entries:[{term, seat, role, committees, photo, ig, on}] }
const SEAT_ORDER = ['法律學院', '商學院', '公共事務學院', '社會科學學院', '人文學院', '電機資訊學院', '永續創新國際學院', '國際學生'];
const photoUrl = (src) => !src ? '' : /^https?:/i.test(src) ? src : '../' + String(src).replace(/^\.?\//, '');
function buildPeople(people) {
  const idx = new Map();
  const terms = Object.keys(people.terms || {}).sort((a, b) => b - a);
  for (const t of terms) for (const p of people.terms[t] || []) {
    const k = pName(p.name); if (!k) continue;
    if (!idx.has(k)) idx.set(k, { name: k, entries: [] });
    idx.get(k).entries.push(Object.assign({ term: t }, p));
  }
  return idx;
}
function mpPage(person, bills, curTerm) {
  const es = person.entries, p = es[0];
  const isNow = p.term === curTerm && p.on !== false;
  const tl = es.map((x) => x.term).slice().reverse();
  const photo = (es.find((x) => x.photo) || {}).photo || '';
  const url = SITE + 'mp/' + urlName(person.name) + '.html';
  const coms = (p.committees || []).filter(Boolean);
  const sum = isNow
    ? (p.seat ? p.seat + '的' : '') + '學生議員' + (tl.length > 1 ? '，第 ' + tl.join('、') + ' 屆連任' : '') + (p.role ? '，現任' + p.role : '') + '。'
    : '第 ' + tl.join('、') + ' 屆' + (p.seat ? p.seat + '的' : '') + '學生議員' + (p.role ? '，曾任' + p.role : '') + '。';
  const mine = bills.filter((b) => !isOrgBill(b) && splitNames(b.proposer).some((n) => pName(n) === person.name));
  const title = person.name + '｜學生議員｜' + ORG;
  const desc = shortDesc(person.name + '：' + ORG + sum + (coms.length ? '委員會：' + coms.join('、') + '。' : '') + (mine.length ? '提案 ' + mine.length + ' 件。' : ''));
  const ig = (es.find((x) => x.ig) || {}).ig || '';
  const igUrl = ig ? (/^https?:/i.test(ig) ? ig : 'https://www.instagram.com/' + String(ig).replace(/^@/, '') + '/') : '';
  const body = header([['議會服務', '../'], ['學生議員', '../mp.html'], [person.name]], person.name, [p.seat, p.role, isNow ? '第 ' + curTerm + ' 屆（現任）' : '已離任']) + `
<main class="in">
<div class="bar"><div class="person">${photo ? '<img src="' + esc(photoUrl(photo)) + '" alt="' + esc(person.name) + '的照片" loading="lazy">' : ''}<p style="margin:0;font-size:17px">${esc(sum)}</p></div>
<a class="btn" href="../mp.html#${esc(encodeURIComponent(person.name))}">在議會服務查看（表決、出席、聯絡方式）</a></div>
<div class="grid"><div>
<h2>提案紀錄（${mine.length} 件）</h2>
${mine.length ? '<ul class="list">' + mine.map((b) => billRow(b)).join('') + '</ul>' : '<p>目前沒有提案紀錄。</p>'}
</div><aside>
<h2>委員會與經歷</h2>
<dl>${es.map((x) => '<dt>第 ' + esc(x.term) + ' 屆</dt><dd>' + esc([x.seat, x.role, (x.committees || []).filter(Boolean).map((c) => c).join('、')].filter(Boolean).join('・') || '學生議員') + '</dd>').join('')}</dl>
${coms.length ? '<h3>所屬委員會</h3><ul class="plain">' + coms.map((c) => '<li><a href="../committees/' + urlName(c) + '.html">' + esc(c) + '</a></li>').join('') + '</ul>' : ''}
${igUrl ? '<h3>Instagram</h3><p><a href="' + esc(igUrl) + '" rel="noopener">' + esc(ig) + '</a></p>' : ''}
</aside></div>${note}
</main>`;
  const jsonld = { '@context': 'https://schema.org', '@type': 'Person', name: person.name, url, image: photo ? new URL(photoUrl(photo), url).href : undefined,
    jobTitle: p.role || '學生議員', memberOf: { '@type': 'Organization', name: ORG } };
  return page({ title, desc, url, body, jsonld, type: 'profile', image: photo ? new URL(photoUrl(photo), url).href : undefined });
}

/* ================= 委員會 ================= */
let COM_INDEX = null;   // 名稱 → 基本資料
function readCommittees() {
  try {
    const src = fs.readFileSync(path.join(ROOT, 'committees.html'), 'utf8');
    const m = src.match(/const COMMITTEES = (\[[\s\S]*?\n\]);/);
    return m ? vm.runInNewContext('(' + m[1] + ')', {}, { timeout: 1000 }) : [];
  } catch (e) { console.log('::warning::讀不到 committees.html 的 COMMITTEES（' + e.message + '）'); return []; }
}
function comPage(c, people, bills, curTerm) {
  const url = SITE + 'committees/' + urlName(c.name) + '.html';
  const cur = (people && people.terms && people.terms[curTerm]) || [];
  const members = cur.filter((p) => p.on !== false && (p.committees || []).includes(c.name));
  const chair = cur.find((p) => p.on !== false && p.role === c.name + '主席');
  const rank = (s) => { const i = SEAT_ORDER.indexOf(String(s || '').replace(/選舉?區$/, '')); return i === -1 ? 99 : i; };
  members.sort((a, b) => (a === chair ? -1 : b === chair ? 1 : 0) || rank(a.seat) - rank(b.seat));
  const mine = bills.filter((b) => !b.hist && String(b.committee || '').split(/[、，,]/).map((x) => x.trim()).includes(c.name));
  const open = mine.filter((b) => b.status === '審查中'), done = mine.filter((b) => b.status !== '審查中');
  const title = c.name + '｜委員會｜' + ORG;
  const desc = shortDesc(ORG + c.name + (c.en ? '（' + c.en + '）' : '') + '：' + (c.duties || []).join(''), 130);
  const link = (p) => '<a href="../mp/' + urlName(pName(p.name)) + '.html">' + esc(p.name) + '</a>';
  const body = header([['議會服務', '../'], ['委員會', '../committees.html'], [c.name]], c.name, [c.kind, c.former && '已解散'], c.en) + `
<main class="in">
<div class="bar"><span class="meta">${c.period ? '<span>' + esc(c.period) + '</span>' : ''}</span>
<a class="btn" href="../committees.html#${esc(encodeURIComponent(c.name))}">在議會服務查看（會議、出席、建議報告）</a></div>
<div class="grid"><div>
${(c.duties || []).length ? '<h2>職權</h2><ul class="plain">' + c.duties.map((d) => '<li>' + esc(d) + '</li>').join('') + '</ul>' : ''}
${c.note ? '<div class="note">' + esc(c.note) + '</div>' : ''}
${(c.depts || []).length ? '<h2>監督部門</h2><p style="font-size:17px;margin:0">' + c.depts.map(esc).join('、') + '</p>' : ''}
${mine.length ? '<h2>審查中的議案（' + open.length + ' 件）</h2>' + (open.length ? '<ul class="list">' + open.map((b) => billRow(b)).join('') + '</ul>' : '<p>目前沒有審查中的議案。</p>') +
  (done.length ? '<h2>曾審查的議案（' + done.length + ' 件）</h2><ul class="list">' + done.map((b) => billRow(b)).join('') + '</ul>' : '') : ''}
</div><aside>
${c.former ? '' : c.exOfficio ? '<h2>組成</h2><p style="font-size:16px;margin:0">依職位組成：議長為主席，副議長與各常設委員會主席為委員。</p>'
  : '<h2>第 ' + esc(curTerm) + ' 屆委員（' + members.length + ' 位）</h2>' + (members.length ? '<ul class="plain">' + members.map((p) => '<li>' + link(p) + (p === chair ? '（主席）' : '') + (p.seat ? '<span style="color:var(--muted)">・' + esc(p.seat) + '</span>' : '') + '</li>').join('') + '</ul>' : '<p>尚未公布。</p>')}
</aside></div>${note}
</main>`;
  const jsonld = { '@context': 'https://schema.org', '@type': 'GovernmentOrganization', name: c.name, alternateName: c.en || undefined, url,
    parentOrganization: { '@type': 'GovernmentOrganization', name: ORG } };
  return page({ title, desc, url, body, jsonld, type: 'website' });
}

/* ================= 主程式 ================= */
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

const [billData, histData, peopleData, lawData] = await Promise.all([
  source('bills', '議案資料', API, (o) => o.values),
  source('history', '歷史議案', API + '?type=history', (o) => o.values),
  source('people', '議員名單', API + '?type=people', (o) => o.terms),
  source('laws', '法規資料', LAW_API + '?action=data', (o) => o.laws)
]);

// 議案
let bills = [];
if (billData) {
  const cur = toBills(billData.values);
  const hist = histData ? toBills(histData.values).map((b) => Object.assign(b, { hist: true, status: b.status === '已撤案' ? '已撤案' : '舊制' })) : [];
  const seen = new Set();
  bills = cur.concat(hist).filter((b) => { const k = fileId(b.id); if (seen.has(k)) return false; seen.add(k); return true; });
  bills.sort((a, b) => (+termOf(b) || 0) - (+termOf(a) || 0) || String(b.id).localeCompare(String(a.id), 'en', { numeric: true }));
}
// 議員、委員會（先建索引，議案頁才能連過去）
const curTerm = String((peopleData && peopleData.term) || Object.keys((peopleData && peopleData.terms) || {}).sort((a, b) => b - a)[0] || '');
if (peopleData) PEOPLE_INDEX = buildPeople(peopleData);
const committees = readCommittees();
const usedComs = new Set(peopleData ? [].concat(...Object.values(peopleData.terms).flat().map((p) => p.committees || [])).filter(Boolean) : []);
for (const n of usedComs) if (!committees.some((c) => c.name === n)) committees.push({ name: n, kind: '委員會', duties: [], depts: [] });
COM_INDEX = new Map(committees.map((c) => [c.name, c]));

if (bills.length) {
  for (const b of bills) write('b/' + fileId(b.id) + '.html', billPage(b));
  write('b/index.html', billIndex(bills));
  sitemapUrls.push({ loc: SITE + 'b/' }, ...bills.map((b) => ({ loc: SITE + 'b/' + fileId(b.id) + '.html' })));
  console.log('議案頁：' + bills.length + ' 件');
}
if (PEOPLE_INDEX) {
  for (const person of PEOPLE_INDEX.values()) {
    write('mp/' + fileName(person.name) + '.html', mpPage(person, bills, curTerm));
    sitemapUrls.push({ loc: SITE + 'mp/' + urlName(person.name) + '.html' });
  }
  console.log('議員頁：' + PEOPLE_INDEX.size + ' 位');
}
for (const c of committees) {
  write('committees/' + fileName(c.name) + '.html', comPage(c, peopleData, bills, curTerm));
  sitemapUrls.push({ loc: SITE + 'committees/' + urlName(c.name) + '.html' });
}
console.log('委員會頁：' + committees.length + ' 個');
const lawUrls = [];
if (lawData) {
  const hist = lawData.history || [];
  for (const l of lawData.laws || []) {
    if (!l.id || !l.name) continue;
    write(lawFile(l.id), lawPage(l, hist.filter((h) => h.id === l.id)));
    const d = hist.filter((h) => h.id === l.id && /^\d{4}-\d{2}-\d{2}$/.test(h.date || '')).map((h) => h.date).sort().pop();
    lawUrls.push({ loc: SITE + lawFile(l.id), lastmod: d });
  }
  sitemapUrls.push(...lawUrls);
  console.log('法規頁：' + lawUrls.length + ' 部');
}

// sitemap：保留原本手寫的網址；法規改用靜態頁網址（拿掉 ?law= 的舊網址）
function updateSitemap(rel, urls, keepLawQuery) {
  const p = path.join(OUT, rel);
  let sm = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n';
  if (!keepLawQuery) sm = sm.replace(/<url>\s*<loc>[^<]*\?law=[^<]*<\/loc>[\s\S]*?<\/url>\n?/g, '');
  const add = urls.filter((u) => !sm.includes('<loc>' + esc(u.loc) + '</loc>'));
  sm = sm.replace(/<\/urlset>\s*$/, add.map((u) => '<url><loc>' + esc(u.loc) + '</loc>' + (u.lastmod ? '<lastmod>' + u.lastmod + '</lastmod>' : '') + '</url>').join('\n') + (add.length ? '\n' : '') + '</urlset>\n');
  fs.writeFileSync(p, sm);
  console.log(rel + '：共 ' + (sm.match(/<loc>/g) || []).length + ' 個網址');
}
updateSitemap('sitemap.xml', [{ loc: SITE }, ...sitemapUrls], !lawData);
if (lawData) updateSitemap('Law/sitemap.xml', lawUrls, false);
