// 議會服務：部署前產生靜態頁，給 Google 收錄與連結預覽用。
// 注意：mp/、committees/、reports/ 和 mp.html 等同名，GitHub Pages 會把「mp/」當成 mp.html，所以清單頁一律寫成 mp/index.html。
// 由 .github/workflows/pages.yml 在 GitHub 上自動執行，平常不用手動跑。
// 產生結果（都在 _site/ 裡，網站其他檔案照原樣複製）：
//   b/<議案編號>.html、b/index.html          每件議案（含第 23～25 屆歷史議案）
//   Law/<法規編號>.html                       每部法規全文
//   mp/<議員姓名>.html                        每位學生議員（同一人跨屆合併）
//   committees/<委員會名稱>.html              每個委員會（committees/ 是清單）
//   mp/index.html                            學生議員清單
//   meetings/<會議>.html、meetings/index.html 每場會議（出缺席、表決）
//   votes/<表決編號>.html                     每次表決（記名明細）
//   reports/<報告編號>.html、reports/index.html 委員會建議報告與學生會回覆
//   about/speaker.html、about/secretariat.html 議長、秘書處
//   sitemap.xml、Law/sitemap.xml             自動補上以上網址
// 資料來源：議會服務與法規資料庫公開的 Apps Script（和網頁上看到的是同一份，不含信箱等個資）。
// 委員會的職權、監督部門直接讀 committees.html 裡的 COMMITTEES，只要改那裡就好。

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { applyCsp } from './csp.mjs';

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
/* 日期只留年月日：試算表裡有「2026/12/15 下午 4:09:59」「6/20/2023 15:50:00」和日期序號（45939.4）三種寫法 */
const dayOf = (v) => {
  const s = String(v == null ? '' : v).trim(), p2 = (n) => String(n).padStart(2, '0');
  let m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?!\d)/);
  if (m) return m[1] + '/' + p2(m[2]) + '/' + p2(m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/);
  if (m) return m[3] + '/' + p2(m[1]) + '/' + p2(m[2]);
  if (/^\d{5}(\.\d+)?$/.test(s)) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 864e5); return d.getUTCFullYear() + '/' + p2(d.getUTCMonth() + 1) + '/' + p2(d.getUTCDate()); }
  return s;
};
const madeOn = (b) => /^\d/.test(dayOf(b.date)) ? dayOf(b.date) + ' 提案' : '提案日期未登記';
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
const DIRECT2 = '逕付二讀';   // 秘書處勾選逕付二讀後，審查單位欄存成「逕付二讀」
const isDirect = (b) => String(b.committee || '').includes(DIRECT2);
const isNA = (b, label) => (NA_CATS.includes(b.cat) && NA_STAGES.includes(label)) || (label === '委員會審查' && isDirect(b));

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

/* ================= 頁面樣板 =================
   CSS：議會服務的靜態頁（配色和 site.css 相同）；LAW_CSS：法規全文頁，維持法規資料庫原本的樣子 */
const CSS = `:root{--ink:#1A2232;--muted:#566072;--line:#D8DDE6;--rule:#1A2232;--pale:#F3F5F9;--accent:#2B3C5A;--bg:#fff;--text2:#3A4458;--review-bg:#FFF2CA;--review-fg:#804A00;--veto-bg:#FCE6EA;--veto-fg:#99233A;--grbg:#E7E5DE;--grfg:#4A4F5C;--passbg:#2B3C5A;--passfg:#fff;--btn:#2B3C5A;--onbtn:#fff;--band:#2B3C5A;--band2:#C6D0E2;--band3:#E3E8F1;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--ink:#E8EBF1;--muted:#A7B0BF;--line:#2F3746;--rule:#8A95A8;--pale:#1A212D;--accent:#B3C6EA;--bg:#11151D;--text2:#CBD1DC;--review-bg:#3D2F10;--review-fg:#F2C879;--veto-bg:#43202A;--veto-fg:#F5A6B5;--grbg:#2D3341;--grfg:#C6CBD4;--passbg:#3C5587;--btn:#C9D5EC;--onbtn:#14203A;--band:#1C2740;--band2:#B9C5DB;--band3:#D7DEEB;color-scheme:dark}}
*{box-sizing:border-box}html{background:var(--bg);-webkit-text-size-adjust:100%}body{margin:0;background:var(--bg);color:var(--ink);font-family:'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif;line-height:1.6}
a{color:var(--accent);text-underline-offset:3px}:focus-visible{outline:3px solid #6E93D6;outline-offset:2px}
.in{padding:0 max(clamp(20px,6.25vw,80px),calc((100vw - 1280px)/2))}
.hd{background:var(--band);color:#fff;padding:14px 0 40px}.hd a{color:#fff}
.brand{display:inline-flex;align-items:center;gap:12px;min-height:44px;margin-bottom:22px;font-weight:500;text-decoration:none}
.crumb{font-size:15px;color:var(--band2)}
h1,h2,h3{font-weight:500;line-height:1.4}
h1{margin:8px 0;font-size:clamp(23px,3vw,36px);text-wrap:pretty}
.en{margin:-4px 0 8px;font-size:16px;color:var(--band2)}
.sub{display:flex;flex-wrap:wrap;gap:4px 28px;font-size:16px;color:var(--band3)}
.bar{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:14px;padding:22px 0;border-bottom:1px solid var(--line)}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px 18px;font-size:15px;color:var(--muted)}
.badge{padding:2px 10px;font-size:13px;font-weight:700;line-height:1.55;background:var(--review-bg);color:var(--review-fg);white-space:nowrap}
.badge.ok{background:var(--passbg);color:var(--passfg)}.badge.back{background:var(--veto-bg);color:var(--veto-fg)}.badge.gray{background:var(--grbg);color:var(--grfg)}
.btn{display:inline-flex;align-items:center;min-height:48px;padding:10px 24px;background:var(--btn);color:var(--onbtn);font-weight:500;text-decoration:none}.btn:hover{text-decoration:underline}
.grid{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:0 72px}@media (max-width:900px){.grid{grid-template-columns:minmax(0,1fr)}}
h2{margin:44px 0 14px;font-size:22px}h3{margin:26px 0 6px;font-size:18px}.text{margin:0;font-size:17px;line-height:1.9;white-space:pre-line}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 18px;margin:0;font-size:16px}dt{color:var(--muted)}dd{margin:0}
ol.steps{margin:0;padding:0;list-style:none}ol.steps li{display:flex;justify-content:space-between;gap:12px;padding:12px 0;border-bottom:1px solid var(--line);font-size:16px}
ol.steps li.cur{font-weight:700}ol.steps li.na{color:var(--muted)}ol.steps li span{font-size:14px;color:var(--muted)}
.note{margin-top:18px;padding:14px 18px;background:var(--pale);font-size:15px;line-height:1.8}
ul.plain{margin:0;padding-left:20px;font-size:16px}ul.plain li{margin:6px 0}
.list{margin:0;padding:0;list-style:none;border-top:1px solid var(--rule)}.list li{padding:16px 0;border-bottom:1px solid var(--line);font-size:17px}.list .id{display:inline;margin-right:12px;font-size:14px;color:var(--muted)}
.person{display:flex;gap:24px;align-items:center}.person img{width:112px;height:140px;object-fit:cover;object-position:50% 15%;background:var(--pale)}
.rec{margin:14px 0 6px;font-size:17px;line-height:1.8}
.ans{margin:0 0 16px;padding:14px 18px;background:var(--pale);font-size:16px;line-height:1.8}.ans.wait{background:none;border:1px solid var(--line);color:var(--muted)}
.doc{font-size:17px;line-height:1.9}.doc img{max-width:100%;height:auto}.doc table{margin:10px 0;border-collapse:collapse}.doc td,.doc th{padding:8px 14px 8px 0;text-align:left;border-bottom:1px solid var(--line)}
footer{margin-top:72px;padding:28px 0 48px;border-top:1px solid var(--line);font-size:14px;color:var(--muted)}footer a{display:inline-block;margin-left:16px;padding:6px 0}`;
const BRAND = '<a class="brand" href="../"><svg width="24" height="31" viewBox="170 45 760 995" aria-hidden="true"><polygon points="182,295 494,313 494,918 182,1010" fill="#7F8DAD"/><polygon points="437,104 808,56 808,800 437,786" fill="#C6D0E2"/><polygon points="615,414 907,395 907,1020 615,921" fill="none" stroke="#fff" stroke-width="16"/></svg>' + ORG + '</a>';
const LAW_CSS = `:root{--ink:#1D2230;--muted:#5A6070;--line:#D9D3C4;--paper:#F7F4EC;--accent:#1F4E9A;--bg:#fff;--text2:#3A4050;--infobg:#E3ECF9;--infofg:#17407F;--warnbg:#FBE6D0;--warn:#7A3200;--grbg:#E7E5DE;--grfg:#4A4F5C;--head:#1D2230;--headfg:#fff;--headsub:#C9CEDA;color-scheme:light}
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
.rec{margin:12px 0 6px;padding:10px 14px;border-left:4px solid var(--accent);background:var(--paper);font-size:17px;line-height:1.8}
.ans{margin:0 0 14px 18px;padding:10px 14px;border-left:4px solid var(--line);font-size:16px}.ans.wait{color:var(--muted)}
.doc{font-size:17px;line-height:1.9}.doc img{max-width:100%;height:auto}.doc table{border-collapse:collapse;margin:10px 0}.doc td,.doc th{border:1px solid var(--line);padding:6px 10px}
.list .id{display:inline}footer{margin-top:56px;padding:24px 0 48px;border-top:1px solid var(--line);font-size:14px;color:var(--muted)}footer a{margin-left:14px}`;

function page({ title, desc, url, body, jsonld, type = 'article', image }) {
  const law = url.includes('/Law/');   // 法規全文頁維持原本的樣子
  if (!law) body = body.replace('<header class="hd"><div class="in">', (m) => m + '\n' + BRAND);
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
<meta property="og:image" content="${esc(image || SITE + (url.includes('/Law/') ? 'Law/' : '') + 'og-image.png')}">
${image ? '' : '<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n<meta name="twitter:card" content="summary_large_image">\n'}
<meta name="theme-color" content="${law ? '#1D2230' : '#2B3C5A'}">
<link rel="icon" type="image/png" href="../favicon.png">
<link rel="apple-touch-icon" href="../apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@${law ? '400;700&family=Noto+Serif+TC:wght@700' : '400;500;700'}&display=swap" rel="stylesheet">
${jsonld ? '<script type="application/ld+json">' + JSON.stringify(jsonld).replace(/</g, '\\u003c') + '</script>\n' : ''}<style>${law ? LAW_CSS : CSS}</style>
</head>
<body>
${body}
<footer><div class="in">${ORG}・議會服務<a href="../">議會服務首頁</a><a href="../b/">全部議案</a><a href="../mp/index.html">學生議員</a><a href="../committees/index.html">委員會</a><a href="../meetings/">會議與表決</a><a href="../reports/index.html">建議報告</a><a href="../Law/">法規資料庫</a><a href="../about/speaker.html">議長</a><a href="../about/secretariat.html">秘書處</a></div></footer>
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
  const coms = String(b.committee || '').split(/[、，,]/).map((x) => x.trim()).filter((x) => x && x !== DIRECT2)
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
      if (isNA(b, label)) return '<li class="na">' + esc(label) + '<span>' + (label === '委員會審查' && isDirect(b) ? DIRECT2 : '不適用') + '</span></li>';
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
<div class="bar"><span class="meta"><span class="badge ${badgeCls(b)}">${esc(statusText(b))}</span><span>議案 ${esc(b.id)}</span>${b.date ? '<span>' + esc(madeOn(b)) + '</span>' : ''}</span>
<a class="btn" href="../#bills/${esc(encodeURIComponent(b.id))}">在議會服務查看最新進度</a></div>
<div class="grid"><div>
${b.summary ? '<h2>說明</h2><p class="text">' + esc(b.summary) + '</p>' : ''}
<h2>提案人</h2><p style="font-size:17px;margin:0">${whoFull || '—'}</p>
${files}
${(() => { const vs = VOTES.filter((v) => v.billId && fileId(v.billId) === fileId(b.id)); return vs.length ? '<h2>表決紀錄（' + vs.length + ' 次）</h2><ul class="list">' + vs.map((v) => voteRow(v)).join('') + '</ul>' : ''; })()}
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
${(() => { const vs = VOTES.filter((v) => v.named && Object.keys(v.names).some((o) => v.names[o].some((n) => pName(n) === person.name)))
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (!vs.length) return '';
  const pick = (v) => Object.keys(v.names).find((o) => v.names[o].some((n) => pName(n) === person.name));
  return '<h2>記名表決（' + vs.length + ' 次）</h2><ul class="list">' + vs.slice(0, 60).map((v) => voteRow(v, '・<b>投' + esc(pick(v)) + '</b>')).join('') + '</ul>' +
    (vs.length > 60 ? '<p>只列出最近 60 次，完整紀錄請到議會服務。</p>' : ''); })()}
</div><aside>
${(() => { const ms = MEETINGS.map((m) => { const r = m.att.find((x) => pName(x[0]) === person.name); return r ? [m, r[1]] : null; }).filter(Boolean);
  if (!ms.length) return '';
  const c = {}; ms.forEach((x) => { c[x[1]] = (c[x[1]] || 0) + 1; });
  return '<h2>會議出缺席</h2><p style="font-size:16px;margin:0 0 10px">' + Object.keys(c).map((k) => esc(k) + ' ' + c[k] + ' 次').join('・') + '</p><ul class="plain">' +
    ms.slice(0, 15).map((x) => '<li><a href="../' + meetFile(x[0]) + '">' + esc(x[0].name) + '</a>（' + esc(slashD(x[0].date)) + '）・' + esc(x[1]) + '</li>').join('') + '</ul>'; })()}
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
${(() => { const rs = REPORTS.filter((r) => r.com === c.name); return rs.length ? '<h2>建議報告（' + rs.length + ' 份）</h2><ul class="list">' + rs.map(reportRow).join('') + '</ul>' : ''; })()}
${(() => { const ms = MEETINGS.filter((m) => (m.type === '委員會' || m.type === '其他') && String(m.name || '').includes(c.name)); return ms.length ? '<h2>委員會會議（' + ms.length + ' 場）</h2><ul class="list">' + ms.slice(0, 30).map(meetRow).join('') + '</ul>' : ''; })()}
</div><aside>
${c.former ? '' : c.exOfficio ? '<h2>組成</h2><p style="font-size:16px;margin:0">依職位組成：議長為主席，副議長與各常設委員會主席為委員。</p>'
  : '<h2>第 ' + esc(curTerm) + ' 屆委員（' + members.length + ' 位）</h2>' + (members.length ? '<ul class="plain">' + members.map((p) => '<li>' + link(p) + (p === chair ? '（主席）' : '') + (p.seat ? '<span style="color:var(--muted)">・' + esc(p.seat) + '</span>' : '') + '</li>').join('') + '</ul>' : '<p>尚未公布。</p>')}
</aside></div>${note}
</main>`;
  const jsonld = { '@context': 'https://schema.org', '@type': 'GovernmentOrganization', name: c.name, alternateName: c.en || undefined, url,
    parentOrganization: { '@type': 'GovernmentOrganization', name: ORG } };
  return page({ title, desc, url, body, jsonld, type: 'website' });
}

/* ================= 會議、表決、出缺席 ================= */
let BILL_INDEX = new Map();   // fileId(議案編號) → 議案
let VOTES = [];               // 每次表決（names：選項 → 投這個選項的議員）
let MEETINGS = [];            // 每場會議（att：[姓名, 出缺席]、votes：這場的表決）
let REPORTS = [];             // 建議報告
const TODAY = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);   // 臺灣時間
const slashD = (iso) => String(iso || '').replace(/-/g, '/');
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const dateW = (iso) => { const p = String(iso || '').split('-').map(Number); if (p.length < 3 || !p[0]) return slashD(iso); const d = new Date(p[0], p[1] - 1, p[2]); return p[0] + '/' + p[1] + '/' + p[2] + '（' + WD[d.getDay()] + '）'; };
const cnNum = (n) => { n = +n; const d = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九']; if (!(n > 0 && n < 100)) return String(n); return (n >= 20 ? d[Math.floor(n / 10)] + '十' : n >= 10 ? '十' : '') + d[n % 10]; };
const num = (x) => { const n = parseInt(x, 10); return isNaN(n) ? 0 : n; };
const VOTE_OPTS = (v) => v.kind === '人事案' ? [['同意', 'yes'], ['不同意', 'no']] : [['贊成', 'yes'], ['反對', 'no'], ['棄權', 'abs']];
const tally = (v) => VOTE_OPTS(v).map((o) => o[0] + ' ' + num(v[o[1]])).join('・');
const resCls = (v) => /不通過|否決|未通過|不同意/.test(v.result || '') ? 'back' : v.result ? 'ok' : 'gray';
const voteFile = (v) => 'votes/' + fileId(v.id) + '.html';
const meetFile = (m) => 'meetings/' + m.key + '.html';
const reportFile = (r) => 'reports/' + fileId(r.id) + '.html';
const mpLink = (nm) => PEOPLE_INDEX && PEOPLE_INDEX.has(pName(nm)) ? '<a href="../mp/' + urlName(pName(nm)) + '.html">' + esc(nm) + '</a>' : esc(nm);
const comLink = (c) => COM_INDEX && COM_INDEX.has(c) ? '<a href="../committees/' + urlName(c) + '.html">' + esc(c) + '</a>' : esc(c);
const voteRow = (v, extra = '') => '<li><a href="../' + voteFile(v) + '">' + esc(v.title) + '</a>　<span class="badge ' + resCls(v) + '">' + esc(v.result || '—') + '</span>' +
  '<br><span class="id">' + esc([v.date && slashD(v.date), v.meeting, tally(v)].filter(Boolean).join('・')) + extra + '</span></li>';
const meetRow = (m) => '<li><span class="id">' + esc(dateW(m.date)) + '</span><a href="../' + meetFile(m) + '">' + esc(m.name) + '</a>' +
  (m.votes.length ? '<span class="id" style="margin-left:10px">表決 ' + m.votes.length + ' 次</span>' : '') + '</li>';

// 表決系統的日期可能是 2026/11/26 或 2026/11/26 19:30，統一成 2026-11-26，才能和會議期程對上
const normDate = (d) => { const m = String(d || '').match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/); return m ? m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') : String(d || ''); };
function buildVotes(vd) {
  const list = (vd.votes || []).map((v, idx) => { const x = Object.assign({}, v, { idx, names: {}, date: normDate(v.date || v.start) }); VOTE_OPTS(x).forEach((o) => { x.names[o[0]] = []; }); return x; });
  Object.keys(vd.detail || {}).forEach((nm) => (vd.detail[nm] || []).forEach((r) => { const v = list[r[0]]; if (v && v.named && v.names[r[1]]) v.names[r[1]].push(nm); }));
  return list.filter((v) => v.id && v.title);
}
function buildMeetings(items, att, votes) {
  const out = [], byKey = new Map();
  // 會議檔名：有編號用編號，沒有就用「日期-名稱雜湊」，網址只含英數字
  const keyOf = (m) => m.id ? fileId(m.id) : fileId(m.date || 'x') + '-' + crypto.createHash('sha1').update(String(m.name || '')).digest('hex').slice(0, 6);
  const add = (m) => { const k = keyOf(m); if (byKey.has(k)) return byKey.get(k); const x = Object.assign({}, m, { key: k, att: [], votes: [] }); byKey.set(k, x); out.push(x); return x; };
  (items || []).filter((m) => m && m.date && m.name).map((m) => Object.assign({}, m, { date: normDate(m.date) })).forEach(add);
  const find = (m) => (m.id && byKey.get(fileId(m.id))) || out.find((x) => x.date === m.date && x.name === m.name);
  if (att) {
    const am = (att.meetings || []).map((m) => (m && m.date && m.name ? (m = Object.assign({}, m, { date: normDate(m.date) }), find(m) || add(m)) : null));
    Object.keys(att.records || {}).forEach((nm) => (att.records[nm] || []).forEach((r) => { const m = am[r[0]]; if (m) m.att.push([nm, r[1]]); }));
  }
  for (const v of votes) {
    const same = out.filter((m) => m.date === v.date);
    const m = same.find((x) => x.name === v.meeting) || same.find((x) => v.meeting && (x.name.includes(v.meeting) || v.meeting.includes(x.name))) || (same.length === 1 ? same[0] : null);
    if (m) { m.votes.push(v); v.mtg = m; }
  }
  out.sort((a, b) => ((b.date || '') + (b.start || '')).localeCompare((a.date || '') + (a.start || '')));
  return out;
}

function votePage(v) {
  const url = SITE + voteFile(v);
  const opts = VOTE_OPTS(v), cnt = opts.map((o) => num(v[o[1]]));
  const bill = v.billId && BILL_INDEX.get(fileId(v.billId));
  const title = v.title + '｜表決結果｜' + ORG;
  const desc = shortDesc(ORG + (v.meeting || '') + (v.date ? '（' + slashD(v.date) + '）' : '') + '表決「' + v.title + '」：' + (v.result || '') + '，' + tally(v) + '。' +
    (v.named ? '記名表決，公開每位議員的投票。' : '不記名表決。'), 140);
  const groups = v.named
    ? opts.map((o) => { const ns = v.names[o[0]].slice().sort((a, b) => a.localeCompare(b, 'zh-Hant'));
      return '<h3>' + o[0] + '（' + ns.length + ' 人）</h3>' + (ns.length ? '<p style="font-size:17px;margin:0">' + ns.map(mpLink).join('、') + '</p>' : '<p style="margin:0;color:var(--muted)">沒有議員投' + o[0] + '。</p>'); }).join('')
    : '<p style="font-size:17px">這是不記名表決，只公開總票數與結果，不公開個人投票。</p>';
  const crumbs = [['議會服務', '../'], ['會議', '../meetings/']].concat(v.mtg ? [[v.mtg.name, '../' + meetFile(v.mtg)]] : []).concat([['表決']]);
  const body = header(crumbs, v.title, [v.meeting, v.date && dateW(v.date), v.named ? '記名表決' : '不記名表決', v.kind]) + `
<main class="in">
<div class="bar"><span class="meta"><span class="badge ${resCls(v)}">${esc(v.result || '—')}</span>${opts.map((o, n) => '<span>' + o[0] + ' <b>' + cnt[n] + '</b> 票</span>').join('')}${v.rule ? '<span>表決方式：' + esc(v.rule) + '</span>' : ''}</span>
<a class="btn" href="../mp.html#vote/${esc(encodeURIComponent(v.id))}">在議會服務查看</a></div>
<div class="grid"><div>
<h2>${v.named ? '記名明細' : '投票方式'}</h2>${groups}
</div><aside>
${bill ? '<h2>相關議案</h2><ul class="list">' + billRow(bill) + '</ul>' : v.billId ? '<h2>相關議案</h2><p>' + esc(v.billId) + '</p>' : ''}
${v.mtg ? '<h2>會議</h2><p style="font-size:16px;margin:0"><a href="../' + meetFile(v.mtg) + '">' + esc(v.mtg.name) + '</a><br>' + esc(dateW(v.mtg.date)) + '</p>' : ''}
</aside></div>${note}
</main>`;
  return page({ title, desc, url, body });
}

const ATT_ORDER = ['出席', '請假', '缺席'];
function meetPage(m) {
  const url = SITE + meetFile(m);
  const when = dateW(m.date) + (m.start ? ' ' + m.start + (m.end ? '–' + m.end : '') : '');
  const g = {}; m.att.forEach(([n, s]) => { (g[s] = g[s] || []).push(n); });
  const sts = ATT_ORDER.filter((s) => g[s]).concat(Object.keys(g).filter((s) => !ATT_ORDER.includes(s)));
  const mbills = [...new Set(m.votes.map((v) => v.billId).filter(Boolean))].map((id) => BILL_INDEX.get(fileId(id))).filter(Boolean);
  const past = (m.date || '') < TODAY;
  const title = m.name + '（' + slashD(m.date) + '）｜會議｜' + ORG;
  const desc = shortDesc(ORG + m.name + '，' + when + (m.place ? '，地點：' + m.place : '') + '。' + (g['出席'] ? '出席 ' + g['出席'].length + ' 人。' : '') +
    (m.votes.length ? '共 ' + m.votes.length + ' 次表決：' + m.votes.map((v) => v.title + '（' + (v.result || '') + '）').join('、') : ''), 140);
  const body = header([['議會服務', '../'], ['會議', './'], [m.name]], m.name, [m.type, when, m.place]) + `
<main class="in">
<div class="bar"><span class="meta"><span class="badge ${past ? 'gray' : ''}">${past ? '已召開' : '即將召開'}</span>${m.link ? '<a href="' + esc(m.link) + '" rel="noopener">會議直播／錄影</a>' : ''}</span>
<a class="btn" href="../">在議會服務查看會議期程</a></div>
<div class="grid"><div>
${m.note ? '<div class="note" style="margin-top:20px">' + esc(m.note) + '</div>' : ''}
<h2>表決（${m.votes.length} 次）</h2>
${m.votes.length ? '<ul class="list">' + m.votes.map((v) => voteRow(v)).join('') + '</ul>' : '<p>' + (past ? '這場會議沒有表決紀錄。' : '會議還沒召開。') + '</p>'}
${mbills.length ? '<h2>表決的議案</h2><ul class="list">' + mbills.map((b) => billRow(b)).join('') + '</ul>' : ''}
</div><aside>
<h2>出缺席</h2>
${sts.length ? sts.map((s) => '<h3>' + esc(s) + '（' + g[s].length + ' 人）</h3><p style="font-size:16px;margin:0">' + g[s].slice().sort((a, b) => a.localeCompare(b, 'zh-Hant')).map(mpLink).join('、') + '</p>').join('') : '<p>' + (past ? '秘書處還沒有登記這場會議的出缺席。' : '會議還沒召開。') + '</p>'}
</aside></div>${note}
</main>`;
  const jsonld = { '@context': 'https://schema.org', '@type': 'Event', name: m.name, startDate: m.date + (m.start ? 'T' + m.start + ':00+08:00' : ''),
    location: m.place ? { '@type': 'Place', name: m.place } : undefined, organizer: { '@type': 'GovernmentOrganization', name: ORG }, url };
  return page({ title, desc, url, body, jsonld });
}
function meetIndex() {
  const years = new Map();
  for (const m of MEETINGS) { const y = String(m.date || '').slice(0, 4) || '其他'; if (!years.has(y)) years.set(y, []); years.get(y).push(m); }
  const body = header([['議會服務', '../'], ['會議']], '會議', ['共 ' + MEETINGS.length + ' 場', '常會、臨時會與委員會會議']) + `
<main class="in">
<p style="margin:24px 0 0;font-size:16px">每場會議的時間地點、出缺席與表決結果。會議月曆與直播請到 <a href="../">議會服務首頁</a>。</p>
${[...years.keys()].map((y) => '<h2>' + esc(y) + ' 年（' + years.get(y).length + ' 場）</h2><ul class="list">' + years.get(y).map(meetRow).join('') + '</ul>').join('\n')}
</main>`;
  return page({ title: '會議與表決紀錄｜' + ORG, desc: ORG + '歷次會議清單：常會、臨時會與委員會會議的時間、地點、出缺席與表決結果。', url: SITE + 'meetings/', body, type: 'website' });
}

/* ================= 建議報告 ================= */
// 委員會說明欄是秘書處貼上的 HTML：只留段落、粗體、斜體、清單、表格、圖片，其他標籤和屬性全部拿掉
function cleanHtml(html) {
  const OK = new Set(['p', 'br', 'b', 'strong', 'i', 'em', 'ol', 'ul', 'li', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'img']);
  let s = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object|embed|svg|math|template)\b[\s\S]*?<\/\1\s*>/gi, '');
  return s.replace(/<\/?([a-zA-Z0-9]+)([^>]*)>/g, (all, tag, attrs) => {
    const t = tag.toLowerCase(), close = all[1] === '/';
    if (!OK.has(t)) return '';
    if (t === 'b' || t === 'strong') return close ? '</strong>' : '<strong>';
    if (close) return t === 'img' || t === 'br' ? '' : '</' + t + '>';
    if (t === 'img') {
      const m = attrs.match(/\ssrc\s*=\s*("([^"]*)"|'([^']*)')/i), src = m ? (m[2] || m[3] || '') : '';
      if (/^photos\/reports\/[\w.-]+$/.test(src)) return '<img src="../' + esc(src) + '" alt="" loading="lazy">';
      if (/^https:\/\/[^\s"'<>]+$/.test(src)) return '<img src="' + esc(src) + '" alt="" loading="lazy">';
      return '';
    }
    if (t === 'td' || t === 'th') {
      const keep = ['colspan', 'rowspan'].map((a) => { const m = attrs.match(new RegExp('\\s' + a + '\\s*=\\s*["\']?(\\d{1,2})', 'i')); return m ? ' ' + a + '="' + m[1] + '"' : ''; }).join('');
      return '<' + t + keep + '>';
    }
    return '<' + t + '>';
  });
}
const htmlText = (html) => cleanHtml(html).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const ptsOf = (ch) => [].concat(...(ch.items || []).map((it) => it.points || []));
const deptOf = (ch) => ch.deptName || ch.dept || '';
function chState(r, ch) {
  const ps = ptsOf(ch), done = ps.filter((p) => p.r).length;
  if (ps.length && done >= ps.length) return '已回覆';
  if (done) return '待補回覆';
  if (ch.noDuty) return '無回覆義務';
  return r.due && r.due < TODAY ? '逾期未回覆' : '待回覆';
}
const stCls = (st) => st === '已回覆' || st === '採納' ? 'ok' : st === '逾期未回覆' || st === '不採納' ? 'back' : st === '無回覆義務' || st === '研議中' ? 'gray' : '';
const reportRow = (r) => { const sts = r.chapters.map((ch) => chState(r, ch)), all = sts.every((s) => s === '已回覆' || s === '無回覆義務'), late = sts.includes('逾期未回覆');
  return '<li><span class="id">' + esc(r.id) + '</span><a href="../' + reportFile(r) + '">' + esc(r.title) + '</a>　<span class="badge ' + (late ? 'back' : all ? 'ok' : '') + '">' + (late ? '有部門逾期' : all ? '已全部回覆' : '待回覆') + '</span>' +
    '<br><span class="id">' + esc([r.com, r.date && slashD(r.date)].filter(Boolean).join('・')) + '</span></li>'; };
function reportPage(r) {
  const url = SITE + reportFile(r);
  const npts = r.chapters.reduce((n, ch) => n + ptsOf(ch).length, 0);
  const NUM = (i) => cnNum(i + 1);
  const title = r.title + '｜' + r.com + '建議報告｜' + ORG;
  const desc = shortDesc(r.com + '建議報告（' + r.id + '）：' + (r.intro ? r.intro + ' ' : '') + '受建議部門：' + r.chapters.map(deptOf).join('、') + '，共 ' + npts + ' 點建議與學生會回覆。', 140);
  const chs = r.chapters.map((ch, ci) => {
    const st = chState(r, ch), ov = r.overall && r.overall[ch.dept];
    return '<h2 id="s' + ci + '">' + NUM(ci) + '、' + esc(ch.name) + '</h2><p class="id" style="margin:-4px 0 12px">由 ' + esc(deptOf(ch)) + ' 回覆　<span class="badge ' + stCls(st) + '">' + esc(st) + '</span></p>' +
      (ov ? '<div class="note"><strong>' + esc(deptOf(ch)) + '整體回應（' + esc(slashD(ov.date)) + '）：</strong>' + esc(ov.text) + '</div>' : '') +
      (ch.items || []).map((it, ii) => {
        const multi = (it.points || []).length > 1;
        return '<h3>（' + NUM(ii) + '）' + esc(it.title) + '</h3>' + (htmlText(it.why) || /<img/i.test(it.why || '') ? '<div class="doc">' + cleanHtml(it.why) + '</div>' : '') +
          (it.points || []).map((p, pi) => '<div class="rec"><strong>' + esc(multi ? (it.label || '建議') + '・第 ' + (pi + 1) + ' 點' : it.label || '建議') + '：</strong>' + esc(p.text) + '</div>' +
            (p.r ? '<div class="ans"><strong>' + esc(deptOf(ch)) + ' 回覆</strong>　<span class="badge ' + stCls(p.r.adopt) + '">' + esc(p.r.adopt || '已回覆') + '</span>' +
              (p.r.progress ? '　<span class="badge gray">辦理情形：' + esc(p.r.progress) + '</span>' : '') + '<span class="id" style="margin-left:10px">' + esc(slashD(p.r.date)) + '</span>' +
              '<p class="text" style="margin-top:6px">' + esc(p.r.text) + '</p>' + (p.r.when ? '<p class="id" style="margin:4px 0 0">預計完成：' + esc(String(p.r.when).replace('-', ' 年 ').replace(/ 0?(\d+)$/, ' $1')) + ' 月</p>' : '') + '</div>'
              : '<div class="ans wait">' + esc(deptOf(ch)) + (ch.noDuty ? '　無回覆義務，目前沒有回覆' : r.due && r.due < TODAY ? '　已超過回覆期限（' + esc(slashD(r.due)) + '），尚未回覆' : '　尚未回覆・期限 ' + esc(slashD(r.due))) + '</div>')).join('');
      }).join('');
  }).join('');
  const body = header([['議會服務', '../'], ['建議報告', 'index.html'], [r.id]], r.title, ['第' + cnNum(r.term || '') + '屆', r.com, r.date && slashD(r.date) + ' ' + (r.meeting || '') + '通過']) + `
<main class="in">
<div class="bar"><span class="meta"><span>報告 ${esc(r.id)}</span>${r.due ? '<span>回覆期限 ' + esc(slashD(r.due)) + '</span>' : ''}<span>建議 ${npts} 點</span></span>
<a class="btn" href="../reports.html#${esc(encodeURIComponent(r.id))}">在議會服務查看</a></div>
<div class="grid"><div class="report">
${r.intro ? String(r.intro).split(/\n+/).map((x) => '<p class="text" style="margin:20px 0 0">' + esc(x) + '</p>').join('') : ''}
${chs}
</div><aside>
<h2>受建議部門</h2><ul class="plain">${r.chapters.map((ch, i) => '<li><a href="#s' + i + '">' + NUM(i) + '、' + esc(ch.name) + '</a>　<span class="badge ' + stCls(chState(r, ch)) + '">' + esc(chState(r, ch)) + '</span></li>').join('')}</ul>
<h2>提出的委員會</h2><p style="font-size:16px;margin:0">${comLink(r.com)}</p>
</aside></div>${note}
</main>`;
  const jsonld = { '@context': 'https://schema.org', '@type': 'Report', name: r.title, identifier: r.id, datePublished: r.date || undefined, url, inLanguage: 'zh-Hant-TW',
    author: { '@type': 'GovernmentOrganization', name: ORG + r.com } };
  return page({ title, desc, url, body, jsonld });
}
function reportIndex() {
  const terms = new Map();
  for (const r of REPORTS) { const t = String(r.term || '其他'); if (!terms.has(t)) terms.set(t, []); terms.get(t).push(r); }
  const body = header([['議會服務', '../'], ['建議報告']], '委員會建議報告', ['共 ' + REPORTS.length + ' 份', '附學生會各部門回覆']) + `
<main class="in">
<p style="margin:24px 0 0;font-size:16px">學生議會各委員會對學生會提出的建議報告，以及各部門的回覆。想依委員會、部門或回覆狀態篩選，請到 <a href="../reports.html">議會服務・建議報告</a>。</p>
${[...terms.keys()].sort((a, b) => (+b || 0) - (+a || 0)).map((t) => '<h2>' + (t === '其他' ? '其他' : '第 ' + esc(t) + ' 屆') + '（' + terms.get(t).length + ' 份）</h2><ul class="list">' + terms.get(t).map(reportRow).join('') + '</ul>').join('\n')}
</main>`;
  return page({ title: '委員會建議報告｜' + ORG, desc: ORG + '各委員會對學生會的建議報告，以及學生會各部門逐點的回覆與辦理情形。', url: SITE + 'reports/index.html', body, type: 'website' });
}

/* ================= 清單頁：學生議員、委員會 ================= */
function mpIndex(curTerm) {
  const people = [...PEOPLE_INDEX.values()];
  const now = people.filter((p) => p.entries[0].term === curTerm && p.entries[0].on !== false);
  const past = people.filter((p) => !now.includes(p)).sort((a, b) => b.entries[0].term - a.entries[0].term || a.name.localeCompare(b.name, 'zh-Hant'));
  const seats = new Map();
  for (const p of now) { const s = p.entries[0].seat || '其他'; if (!seats.has(s)) seats.set(s, []); seats.get(s).push(p); }
  const rank = (s) => { const i = SEAT_ORDER.indexOf(String(s).replace(/選舉?區$/, '')); return i === -1 ? 99 : i; };
  const row = (p) => '<li><a href="' + urlName(p.name) + '.html">' + esc(p.name) + '</a>' + (p.entries[0].role ? '<span class="id" style="margin-left:10px">' + esc(p.entries[0].role) + '</span>' : '') + '</li>';
  const body = header([['議會服務', '../'], ['學生議員']], '學生議員', ['第 ' + curTerm + ' 屆在任 ' + now.length + ' 位', '歷屆共 ' + people.length + ' 位']) + `
<main class="in">
<p style="margin:24px 0 0;font-size:16px">學生議會議員依學院選區選出。照片、表決與出席紀錄請到 <a href="../mp.html">議會服務・學生議員</a>。</p>
${[...seats.keys()].sort((a, b) => rank(a) - rank(b)).map((s) => '<h2>' + esc(s) + '</h2><ul class="list">' + seats.get(s).map(row).join('') + '</ul>').join('\n')}
${past.length ? '<h2>歷屆學生議員</h2><ul class="list">' + past.map((p) => '<li><a href="' + urlName(p.name) + '.html">' + esc(p.name) + '</a><span class="id" style="margin-left:10px">第 ' + esc(p.entries.map((e) => e.term).reverse().join('、')) + ' 屆</span></li>').join('') + '</ul>' : ''}
</main>`;
  return page({ title: '學生議員名單｜' + ORG, desc: ORG + '第 ' + curTerm + ' 屆學生議員名單（依學院選區），以及歷屆學生議員；點選可看每位議員的提案、表決與出席紀錄。', url: SITE + 'mp/index.html', body, type: 'website' });
}
function comIndex(committees) {
  const kinds = new Map();
  for (const c of committees) { const k = c.former ? '已解散的委員會' : c.kind || '委員會'; if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push(c); }
  const body = header([['議會服務', '../'], ['委員會']], '委員會', ['共 ' + committees.length + ' 個']) + `
<main class="in">
<p style="margin:24px 0 0;font-size:16px">常設委員會審查議案並監督學生會各部門；特種委員會處理議會內部事務。</p>
${[...kinds.keys()].map((k) => '<h2>' + esc(k) + '</h2><ul class="list">' + kinds.get(k).map((c) => '<li><a href="' + urlName(c.name) + '.html">' + esc(c.name) + '</a>' + (c.en ? '<span class="id" style="margin-left:10px">' + esc(c.en) + '</span>' : '') +
  ((c.duties || [])[0] ? '<br><span class="id">' + esc(shortDesc(c.duties[0], 70)) + '</span>' : '') + '</li>').join('') + '</ul>').join('\n')}
</main>`;
  return page({ title: '委員會｜' + ORG, desc: ORG + '各委員會的職權、監督部門、委員名單、審查議案與建議報告。', url: SITE + 'committees/index.html', body, type: 'website' });
}

/* ================= 議長、秘書處 ================= */
function speakerPage(sp, meets) {
  const url = SITE + 'about/speaker.html';
  const hist = (sp.history || []).slice().sort((a, b) => (+b.term || 0) - (+a.term || 0));
  const cur = hist.find((h) => h.cur) || hist.find((h) => String(h.term) === String(sp.term)) || null;
  const s = sp.speaker || {};
  const name = (cur && cur.name) || s.name || '';
  const photo = (cur && cur.photo) || s.photo || '';
  const past = hist.filter((h) => h !== cur);
  const up = (meets || []).filter((m) => ['常會', '臨時會'].includes(m.type) && (m.date || '') >= TODAY).sort((a, b) => (a.date + (a.start || '')).localeCompare(b.date + (b.start || ''))).slice(0, 5);
  const sched = (sp.schedule || []).filter((x) => (x.date || '') >= TODAY).slice(0, 8);
  const title = (name ? name + '｜' : '') + '學生議會議長｜' + ORG;
  const desc = shortDesc(ORG + '議長' + (name ? '：第 ' + (sp.term || '') + ' 屆議長' + name + '。' : '。') + (cur && cur.bio ? cur.bio : '議長主持常會與臨時會，對外代表學生議會。') + (past.length ? '歷任議長：' + past.map((h) => h.name).join('、') : ''), 140);
  const body = header([['議會服務', '../'], ['議長']], '學生議會議長', [sp.term && '第 ' + sp.term + ' 屆', name], 'The Speaker') + `
<main class="in">
<div class="bar"><div class="person">${photo ? '<img src="' + esc(photoUrl(photo)) + '" alt="' + esc(name) + '的照片" loading="lazy">' : ''}<p style="margin:0;font-size:17px">${name ? '第 ' + esc(sp.term || '') + ' 屆議長 <b>' + mpLink(name) + '</b>' + (cur && cur.seat ? '（' + esc(cur.seat) + '）' : '') + (cur && cur.period ? '<br>任期：' + esc(cur.period) : '') : '議長資料尚未公布。'}</p></div>
<a class="btn" href="../speaker.html">在議會服務查看</a></div>
<div class="grid"><div>
${cur && cur.bio ? '<h2>議長簡介</h2><p class="text">' + esc(cur.bio) + '</p>' : ''}
${(sp.traditions || []).length ? '<h2>議會傳統</h2>' + sp.traditions.map((t) => '<h3>' + esc(t.title) + '</h3><p class="text">' + esc(t.desc) + '</p>').join('') : ''}
<h2>歷任議長</h2>
${past.length ? '<ul class="list">' + past.map((h) => '<li><span class="id">第 ' + esc(h.term) + ' 屆' + (h.period ? '・' + esc(h.period) : '') + '</span>' + mpLink(h.name) + (h.seat ? '<span class="id" style="margin-left:10px">' + esc(h.seat) + '</span>' : '') +
  (h.bio ? '<br><span class="id">' + esc(shortDesc(h.bio, 120)) + '</span>' : '') + '</li>').join('') + '</ul>' : '<p>尚未登錄。</p>'}
</div><aside>
<h2>議長主持的會議</h2>
${up.length ? '<ul class="plain">' + up.map((m) => { const mm = MEETINGS.find((x) => x.date === m.date && x.name === m.name); return '<li>' + esc(dateW(m.date)) + (m.start ? ' ' + esc(m.start) : '') + '<br>' + (mm ? '<a href="../' + meetFile(mm) + '">' + esc(m.name) + '</a>' : esc(m.name)) + '</li>'; }).join('') + '</ul>' : '<p>目前沒有排定的常會或臨時會。</p>'}
${sched.length ? '<h2>公開行程</h2><ul class="plain">' + sched.map((x) => '<li>' + esc(dateW(x.date)) + (x.time ? ' ' + esc(x.time) : '') + '<br>' + esc(x.title) + (x.place ? '・' + esc(x.place) : '') + '</li>').join('') + '</ul>' : ''}
</aside></div>${note}
</main>`;
  const jsonld = name ? { '@context': 'https://schema.org', '@type': 'Person', name, jobTitle: '學生議會議長', url, memberOf: { '@type': 'GovernmentOrganization', name: ORG } } : null;
  return page({ title, desc, url, body, jsonld, type: 'profile', image: photo ? new URL(photoUrl(photo), url).href : undefined });
}
function secretariatDuties() {
  try {
    const src = fs.readFileSync(path.join(ROOT, 'secretariat.html'), 'utf8');
    const m = src.match(/<ul id="dutList"[^>]*>([\s\S]*?)<\/ul>/);
    if (!m) return [];
    return [...m[1].matchAll(/<li>\s*<b>([\s\S]*?)<\/b>\s*<span>([\s\S]*?)<\/span>\s*<\/li>/g)].map((x) => [x[1].replace(/<[^>]+>/g, '').trim(), x[2].replace(/<[^>]+>/g, '').trim()]);
  } catch (e) { return []; }
}
function secretariatPage(sd) {
  const url = SITE + 'about/secretariat.html';
  const terms = Object.keys(sd.terms || {}).sort((a, b) => b - a);
  const cur = String(sd.term || terms[0] || '');
  const duties = secretariatDuties();
  const now = (sd.terms || {})[cur] || [];
  const title = '學生議會秘書處｜' + ORG;
  const desc = shortDesc(ORG + '秘書處：' + duties.map((d) => d[0]).join('、') + '。' + (now.length ? '第 ' + cur + ' 屆成員：' + now.map((m) => m.name + (m.pos ? '（' + m.pos + '）' : '')).join('、') : ''), 140);
  const body = header([['議會服務', '../'], ['秘書處']], '學生議會秘書處', [cur && '第 ' + cur + ' 屆', now.length && now.length + ' 位成員']) + `
<main class="in">
<div class="bar"><span class="meta"><span>聯絡信箱：<a href="mailto:ntpuscs@gmail.com">ntpuscs@gmail.com</a></span></span>
<a class="btn" href="../secretariat.html">在議會服務查看</a></div>
<div class="grid"><div>
${duties.length ? '<h2>秘書處的工作</h2><dl>' + duties.map((d) => '<dt>' + esc(d[0]) + '</dt><dd>' + esc(d[1]) + '</dd>').join('') + '</dl>' : ''}
</div><aside>
${terms.map((t) => '<h2>第 ' + esc(t) + ' 屆' + (t === cur ? '（本屆）' : '') + '</h2>' + ((sd.terms[t] || []).length ? '<ul class="plain">' + sd.terms[t].map((m) => '<li>' + esc(m.name) + (m.pos ? '<span style="color:var(--muted)">・' + esc(m.pos) + '</span>' : '') + '</li>').join('') + '</ul>' : '<p>尚未登錄。</p>')).join('')}
</aside></div>${note}
</main>`;
  return page({ title, desc, url, body, type: 'website' });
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
const [voteData, attData, meetData, sugData, spkData, secData] = await Promise.all([
  source('votes', '表決紀錄', API + '?type=votes', (o) => o.votes),
  source('attendance', '出缺席', API + '?type=attendance', (o) => o.records || o.meetings),
  source('meetings', '會議期程', API + '?type=meetings', (o) => o.items),
  source('suggestions', '建議報告', API + '?type=suggestions', (o) => o.reports),
  source('speaker', '議長資料', API + '?type=speaker', (o) => o.history || o.speaker),
  source('secretariat', '秘書處成員', API + '?type=secretariat', (o) => o.terms)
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
// 某一類資料格式不對時只略過那一類，不影響其他頁面部署
const safe = (label, fn) => { try { return fn(); } catch (e) { console.log('::warning::' + label + '產生失敗，這次略過（' + e.message + '）'); } };

// 直播控制頁（live/）的備份資料：OBS 連不上議會服務時改讀這裡。只放控制頁用得到的公開欄位
safe('直播控制頁備份', () => {
  const at = (key) => { try { return fs.statSync(path.join(CACHE_DIR, key + '.json')).mtimeMs; } catch (e) { return 0; } };
  const save = (key, o) => write('live/data/' + key + '.json', JSON.stringify(Object.assign({ ok: true, savedAt: at(key) }, o)));
  if (meetData) save('meetings', { items: meetData.items.map((m) => ({ date: m.date, start: m.start, name: m.name, place: m.place })) });
  if (peopleData) save('people', { term: peopleData.term, terms: Object.fromEntries(Object.entries(peopleData.terms).map(([t, a]) => [t, (a || []).map((p) => ({ name: p.name, seat: p.seat, role: p.role, on: p.on }))])) });
  if (billData) {
    const want = ['編號', '議案編號', '案號', '提案編號', '議案號碼', 'ID', 'id', '標題', '議案名稱', '案名', '提案名稱', '名稱', '分類', '類別', '議案類別', '案別', '提案人姓名', '姓名', '提案人', '提案者', '提案單位', '所屬單位', '單位', '提案機關'];
    const keep = (billData.values[0] || []).map((h, i) => (want.includes(String(h).replace(/^\ufeff/, '').trim()) ? i : -1)).filter((i) => i >= 0);
    save('bills', { values: billData.values.map((r) => keep.map((i) => r[i])) });
  }
});
BILL_INDEX = new Map(bills.map((b) => [fileId(b.id), b]));
if (voteData) VOTES = safe('表決紀錄', () => buildVotes(voteData)) || [];
MEETINGS = safe('會議', () => buildMeetings(meetData && meetData.items, attData, VOTES)) || [];
if (sugData) REPORTS = safe('建議報告', () => (sugData.reports || []).filter((r) => r.id && r.title && Array.isArray(r.chapters))
  .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))) || [];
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
write('committees/index.html', comIndex(committees));
sitemapUrls.push({ loc: SITE + 'committees/index.html' });
console.log('委員會頁：' + committees.length + ' 個');
if (PEOPLE_INDEX) safe('議員清單', () => { write('mp/index.html', mpIndex(curTerm)); sitemapUrls.push({ loc: SITE + 'mp/index.html' }); });
for (const v of VOTES) safe('表決頁 ' + v.id, () => { write(voteFile(v), votePage(v)); sitemapUrls.push({ loc: SITE + voteFile(v) }); });
console.log('表決頁：' + VOTES.length + ' 次');
if (MEETINGS.length) {
  for (const m of MEETINGS) safe('會議頁 ' + m.name, () => { write(meetFile(m), meetPage(m)); sitemapUrls.push({ loc: SITE + meetFile(m) }); });
  safe('會議清單', () => { write('meetings/index.html', meetIndex()); sitemapUrls.push({ loc: SITE + 'meetings/' }); });
}
console.log('會議頁：' + MEETINGS.length + ' 場');
if (sugData) {
  for (const r of REPORTS) safe('建議報告 ' + r.id, () => { write(reportFile(r), reportPage(r)); sitemapUrls.push({ loc: SITE + reportFile(r) }); });
  safe('建議報告清單', () => { write('reports/index.html', reportIndex()); sitemapUrls.push({ loc: SITE + 'reports/index.html' }); });
  console.log('建議報告頁：' + REPORTS.length + ' 份');
}
if (spkData) safe('議長頁', () => { write('about/speaker.html', speakerPage(spkData, meetData && meetData.items)); sitemapUrls.push({ loc: SITE + 'about/speaker.html' }); });
if (secData) safe('秘書處頁', () => { write('about/secretariat.html', secretariatPage(secData)); sitemapUrls.push({ loc: SITE + 'about/secretariat.html' }); });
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

// 最後一步：每個網頁加上內容安全政策（CSP，見 tools/csp.mjs）。失敗時照常部署，只是沒有 CSP。
try { console.log('CSP：' + applyCsp(OUT) + ' 個網頁'); }
catch (e) { console.log('::warning::CSP 產生失敗，這次略過：' + (e && e.message || e)); }
