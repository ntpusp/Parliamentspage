/* 直播控制頁（秘書處）。按下去就會送到直播畫面頁；內容同時存在這台電腦的 OBS 裡，重開也還在。 */
const SHEET_API = 'https://script.google.com/macros/s/AKfycbwZE63WWksqAi3wLooESVdFFwMyEpqEZIn5ez6EA-OaHtRznH0bFEANbFFrJDreazoR/exec';   // 議會服務
const VOTE_API = 'https://script.google.com/macros/s/AKfycbyoa_fyerMNlSjxzfpj4qsl7i9b-hyx6C09VPBycKbeWFyClnAjUSvUvEzZ1kjxlliZ/exec';     // 表決系統
const $ = (id) => document.getElementById(id);
let S = loadState();
const U = { set: !S.agenda.length, edit: false, res: null, busy: false, arm: 0, sec: 0 };   // 只在控制頁用的狀態
const D = { bills: null, people: [], meets: null };

/* ---------- 送到直播畫面 ---------- */
const ch = 'BroadcastChannel' in window ? new BroadcastChannel(CH) : null;
let beat = 0;
if (ch) ch.onmessage = (e) => { if (e.data && e.data.t === 'beat') { if (Date.now() - beat > 5000) send(); beat = Date.now(); link(); } };
function send() { saveState(S); if (ch) ch.postMessage({ t: 'state', s: S }); }
function put(o) { Object.assign(S, o); send(); draw(); }
function link() { const ok = Date.now() - beat < 5000, el = $('link'); el.className = ok ? '' : 'off'; el.textContent = ok ? '直播畫面已連線' : '還沒連到直播畫面'; }
setInterval(link, 1000);

/* ---------- 資料 ---------- */
const COL = { id: ['編號', '議案編號', '案號', '提案編號', '議案號碼', 'ID', 'id'], title: ['標題', '議案名稱', '案名', '提案名稱', '名稱'], cat: ['分類', '類別', '議案類別', '案別'], name: ['提案人姓名', '姓名', '提案人', '提案者'], unit: ['提案單位', '所屬單位', '單位', '提案機關'] };
const getJSON = async (q) => { const r = await fetch(SHEET_API + q, { cache: 'no-store' }), o = await r.json(); if (!o || !o.ok) throw new Error((o && o.error) || '讀取失敗'); return o; };
async function loadBills() {
  const v = (await getJSON('')).values || [], head = (v[0] || []).map((h) => String(h).replace(/^\ufeff/, '').trim()), at = {};
  Object.keys(COL).forEach((k) => { at[k] = head.findIndex((h) => COL[k].indexOf(h) !== -1); });
  const get = (r, k) => (at[k] < 0 ? '' : String(r[at[k]] == null ? '' : r[at[k]]).trim());
  D.bills = {};
  v.slice(1).forEach((r) => { const id = normId(get(r, 'id')); if (!id) return; const unit = get(r, 'unit'), org = /^(學生會|學生法院|(學生)?議會秘書處)/.test(unit) || /會長|委員會$/.test(unit);
    D.bills[id] = { id: id, title: get(r, 'title'), cat: get(r, 'cat'), who: org ? unit : get(r, 'name') || unit }; });
}
function normId(s) { const m = String(s || '').normalize('NFKC').match(/(\d{2,3})\s*-\s*(\d{1,4})\s*$/); return m ? +m[1] + '-' + m[2].padStart(3, '0') : ''; }
const SEAT = ['法律學院', '商學院', '公共事務學院', '社會科學學院', '人文學院', '電機資訊學院', '永續創新國際學院', '國際學生'];
async function loadPeople() {
  const o = await getJSON('?type=people'), T = o.terms || {}, t = String(o.term || Object.keys(T).sort((a, b) => b - a)[0] || '');
  const seat = (p) => String(p.seat || '').replace(/選舉?區$/, '').trim(), pos = (p) => (p.role === '議長' ? 0 : p.role === '副議長' ? 1 : 2), rk = (p) => { const i = SEAT.indexOf(seat(p)); return i < 0 ? 99 : i; };
  D.people = (T[t] || []).filter((p) => p.name && p.on !== false).sort((a, b) => pos(a) - pos(b) || rk(a) - rk(b)).map((p) => ({ name: p.name, unit: pos(p) < 2 ? p.role : seat(p), role: String(p.role || '') }));
  if (S.meeting && !S.chair) { S.chair = chairOf(S.meeting); send(); }
}
/* 主席：委員會開會帶該委員會主席，其他帶議長 */
function chairOf(m) { const c = (String(m).match(/[^\d屆第次\s]{2,8}委員會/) || [''])[0], p = D.people.find((x) => c && x.role === c + '主席') || (c ? null : D.people.find((x) => x.role === '議長')); return p ? p.name + (c ? '主席' : '議長') : ''; }
async function loadMeets() {
  const now = tw(), key = now.getUTCFullYear() + '-' + p2(now.getUTCMonth() + 1) + '-' + p2(now.getUTCDate());
  D.meets = ((await getJSON('?type=meetings')).items || []).filter((x) => x.date >= key).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).slice(0, 12);
}
const bg = (p) => p.then(draw, draw);
bg(loadPeople()); loadMeets().catch(() => { D.meets = []; }).then(draw); bg(loadBills());

/* ---------- 建立議程 ---------- */
const OPTS = [['chair', '主席致詞'], ['report', '報告事項'], ['qa', '答問時段'], ['disc', '討論事項'], ['query', '會務質詢'], ['motion', '臨時動議']];
const MO = '臨時動議';
const NUM = '一二三四五六七八九十';
const cn = (n) => (n <= 10 ? NUM[n - 1] : n < 20 ? '十' + NUM[n - 11] : NUM[Math.floor(n / 10) - 1] + '十' + (n % 10 ? NUM[n % 10 - 1] : ''));
async function make() {
  const past = S.scene !== 'waiting' && S.cur > 0;
  if (past && Date.now() - U.arm > 6000) { U.arm = Date.now(); $('make').textContent = '會重排現在的議程，再按一次確定'; setTimeout(draw, 6100); return; }
  U.arm = 0; const q = S.setup, ids = (s) => String(s || '').split(/[、，,;；\s]+/).filter(Boolean);
  $('make').disabled = true; setMsg('讀取議案中…');
  let fail = ''; try { await loadBills(); } catch (e) { if (!D.bills) { D.bills = null; fail = '目前讀不到議案資料，案名請在「修改議程」手動填。'; } }
  const miss = [], bad = [];
  const bills = (sec, raw) => ids(raw).map((x) => normId(x) || (bad.push(x), '')).filter(Boolean).map((id, i) => { const b = (D.bills || {})[id]; if (!b && D.bills) miss.push(id); return { sec: sec, no: '第' + cn(i + 1) + '案', id: id, title: b ? b.title : '（請填案名）', who: b ? b.who : '', cat: b ? b.cat : '' }; });
  const out = [];
  OPTS.forEach(([k, t]) => { if (!q.opt[k]) return; const b = k === 'report' ? bills(t, q.rp) : k === 'disc' ? bills(t, q.ds) : [];
    if (k !== 'disc' || !b.length) out.push({ sec: t, no: '', id: '', title: t, who: '', cat: '' }); out.push(...b); });
  $('make').disabled = false;
  const w = [fail, bad.length ? '看不懂的編號：' + bad.join('、') : '', miss.length ? '找不到這些議案：' + miss.join('、') + '，請檢查編號，或在「修改議程」填案名。' : ''].filter(Boolean).join(' ');
  U.set = !!w; U.edit = false;
  put({ votes: {}, agenda: out, cur: out.length ? 0 : -1, speaker: null, scene: past ? S.scene : 'waiting' });
  setMsg(w || '', !!w);
}
function setMsg(t, warn) { $('setMsg').textContent = t; $('setMsg').classList.toggle('warn', !!warn); }

/* ---------- 表決 ---------- */
const cur = () => S.agenda[S.cur] || { sec: '', no: '', id: '', title: '', cat: '' };
async function getVote() {
  const r = await fetch(VOTE_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'screen' }) }), o = await r.json();
  if (!o.ok) throw new Error(o.error || '讀取失敗'); return o.vote;
}
const voteKey = (v) => [v.billId, v.title, v.endsAt].join('|');
/* 走到沒有編號的案子時，先記下表決系統裡現在是哪一筆已結束的表決 */
function noteBase() { const at = S.cur; U.base = ''; if (!cur().id) getVote().then((v) => { if (at === S.cur && v && v.status !== 'voting') U.base = voteKey(v); }).catch(() => {}); }
const blank = () => ({ title: cur().title, kind: cur().cat === '人事案' ? '人事案' : '', rule: '', named: true, yes: '', no: '', abs: '', text: '', tone: '' });
/* 帶入結果；資料完整而且就是這一案才直接播出，不確定的一律先讓人看過 */
async function openRes(auto) {
  U.res = U.res || blank(); U.set = false; U.busy = true; U.msg = '從表決系統帶入中…'; U.warn = false; draw();
  try {
    const v = await getVote(), c = cur();
    if (!v) { U.msg = '表決系統目前沒有表決，請手動填。'; U.warn = true; }
    else if (v.status === 'voting' || !v.result) { U.msg = '表決還沒結束，請先在表決系統結束表決，再按「重新帶入」。'; U.warn = true; }
    else {
      const t = v.tallies || {}, vid = normId(v.billId), key = voteKey(v), used = S.votes[key],
        // 沒有編號的（臨時動議）不比對案由；只擋舊結果：已在別案播過、掛著別案的編號，或走到這一案時就已經在那裡的
        old = (used && used !== c.title) || (!c.id && (!!vid || key === U.base)), same = c.id && vid ? vid === c.id : !old;
      U.res = { key: key, title: c.no && (same || !c.id) ? c.title : v.title || c.title, kind: v.kind || '', rule: v.rule || '', named: !!v.named, yes: +t.yes || 0, no: +t.no || 0, abs: +t.abs || 0, text: v.result.text || '', tone: v.result.tone || 'pass' };
      U.msg = same ? '票數已從表決系統帶入，也可以手動改。' : old ? '這是前一案的表決結果，這一案還沒有新的表決。' : '表決系統裡是 ' + vid + '，不是現在的 ' + c.id + '。確認後再播出。'; U.warn = !same;
      if (auto && same) { U.busy = false; return airRes(); }
    }
  } catch (e) { U.msg = '讀不到表決系統，請手動填票數。'; U.warn = true; }
  U.busy = false; draw();
}
function airRes() { const r = U.res; if (r.key) S.votes[r.key] = cur().title; put({ result: Object.assign({}, r, { yes: +r.yes || 0, no: +r.no || 0, abs: +r.abs || 0 }), scene: 'result', speaker: null }); }
const same = () => { const r = U.res, a = S.result; return r && ['yes', 'no', 'abs'].every((k) => (+r[k] || 0) === +a[k]) && r.text === a.text && r.title === a.title; };

/* ---------- 換場景 ---------- */
const go = (i) => { U.res = null; put({ scene: 'live', cur: Math.max(0, Math.min(S.agenda.length - 1, i)), speaker: null }); noteBase(); };
const rest = (m) => put({ scene: 'break', until: Math.round((Date.now() + m * 6e4) / 6e4) * 6e4, mins: m, speaker: null });
const SC = [['waiting', '即將開始'], ['live', '會議中'], ['break', '休息中'], ['secret', '秘密會議'], ['end', '會議結束']];

/* ---------- 畫面 ---------- */
const btn = (t, cls, data) => '<button type="button" class="' + cls + '" ' + data + ' aria-pressed="' + /\b(on|sel)\b/.test(cls) + '">' + esc(t) + '</button>';
/* 名字長的按鈕佔兩格或整列，名字不截斷 */
const wide = (n) => { const w = [...String(n)].reduce((a, c) => a + (c.charCodeAt(0) > 0x2e7f ? 1 : .55), 0); return w > 18 ? ' xl' : w > 4 ? ' l' : ''; };
const html = (id, h) => { if ($(id)._h !== h) { $(id).innerHTML = h; $(id)._h = h; } };
function draw() {
  link();
  const mode = S.scene === 'secret' ? 'sec' : U.set ? 'set' : U.res ? 'res' : S.scene === 'vote' ? 'vote' : 'run';
  ['run', 'vote', 'res', 'set', 'sec'].forEach((k) => { $(k).hidden = k !== mode; });
  $('flip').hidden = mode === 'sec'; $('secEnd').textContent = Date.now() - U.sec < 5000 ? '再按一次，直播就會看到會場' : '秘密會議結束，恢復直播';
  $('flip').textContent = U.set ? '回到控制' : '會前設定';
  const c = cur(), nx = S.agenda[S.cur + 1], nt = nx ? nx.no || nx.title : '';
  document.querySelectorAll('[data-cno]').forEach((e) => { e.textContent = [c.sec === c.title ? '' : c.sec, c.no, c.id].filter(Boolean).join('　'); });
  document.querySelectorAll('[data-ct]').forEach((e) => { e.textContent = c.title; });
  html('scenes', SC.map(([k, t]) => btn(t, S.scene === k ? 'on' : '', 'data-sc="' + k + '"')).join(''));
  $('brk').hidden = S.scene !== 'break'; if (S.scene === 'break') { $('untilT').textContent = '休息到 ' + hm(+S.until); $('brk').querySelectorAll('button').forEach((b) => b.classList.toggle('sel', +b.dataset.min === S.mins)); }
  $('edit').textContent = U.edit ? '改好了' : '修改議程'; $('nav').hidden = U.edit;
  if (U.edit) html('list', S.agenda.map((x, i) => '<div class="ed"><input data-f="title" data-i="' + i + '" value="' + esc(x.title) + '" aria-label="名稱">' + (x.no ? '<input class="who" data-f="who" data-i="' + i + '" value="' + esc(x.who) + '" placeholder="提案人" aria-label="提案人">' : '<span class="grow"></span>') +
    '<button type="button" data-mv="' + i + '" data-d="-1" aria-label="往前移"' + (i ? '' : ' disabled') + '>↑</button><button type="button" data-mv="' + i + '" data-d="1" aria-label="往後移"' + (i < S.agenda.length - 1 ? '' : ' disabled') + '>↓</button><button type="button" data-del="' + i + '">刪除</button></div>').join('') + '<div class="ed"><button type="button" class="grow" id="addItem">＋ 加一項議程</button></div>');
  else html('list', S.agenda.length ? S.agenda.map((x, i) => '<button type="button" data-go="' + i + '" class="' + (i === S.cur ? (S.scene === 'live' ? 'on' : 'at') : i < S.cur ? 'past' : '') + '" aria-pressed="' + (i === S.cur) + '">' + (x.no ? '<span class="n' + '">' + x.no + '</span>' : '') + '<span class="t">' + esc(x.title) + '</span><span class="r">' + esc(x.id) + '</span></button>').join('') : '<p class="none">還沒有議程。按右上角「會前設定」建立。</p>');
  $('prev').disabled = S.cur <= 0; $('next').disabled = !nx && S.scene === 'live';
  $('next').textContent = S.scene !== 'live' && c.title ? '播出：' + (c.no || c.title) : nx ? '下一項：' + nt : '議程結束';
  $('moBox').hidden = U.edit || c.sec !== MO; html('names', D.people.map((p) => '<option value="' + esc(p.name) + '">').join(''));
  const known = S.speaker && D.people.some((p) => p.name === S.speaker.name);
  html('people', (S.speaker && !known ? btn(S.speaker.name, 'on' + wide(S.speaker.name), 'data-sp="-1"') : '') + D.people.map((p, i) => btn(p.name, (S.speaker && S.speaker.name === p.name ? 'on' : '') + wide(p.name), 'data-sp="' + i + '" title="' + esc(p.unit) + '"')).join(''));
  if (mode === 'res') {
    const r = U.res, air = S.scene === 'result', two = r.kind === '人事案';
    $('resAir').className = 'air' + (air ? '' : ' idle'); $('resAir').textContent = air ? '播出中：表決結果' : '表決結果還沒播出';
    $('resT').textContent = r.title; $('ly').textContent = two ? '同意' : '贊成'; $('ln').textContent = two ? '不同意' : '反對'; $('ba').hidden = two;
    [['fy', 'yes'], ['fn', 'no'], ['fa', 'abs']].forEach(([i, k]) => { if (document.activeElement !== $(i)) $(i).value = r[k]; });
    const V = [['通過', 'pass'], ['否決', 'fail']]; if (r.text && !V.some((x) => x[0] === r.text)) V.unshift([r.text, r.tone]);
    html('verd', V.map(([t, n]) => btn(t, r.text === t ? 'sel' : '', 'data-vt="' + esc(t) + '" data-tone="' + n + '"')).join(''));
    $('resMsg').textContent = U.msg || ''; $('resMsg').classList.toggle('warn', !!U.warn); $('reget').disabled = U.busy;
    $('resShow').hidden = air && same(); $('resShow').textContent = air ? '更新直播上的結果' : '播出結果'; $('resShow').disabled = U.busy || !r.text || r.yes === '' && r.no === '';
    $('resNext').hidden = !air; $('resNext').textContent = nx ? '下一項：' + nt : '議程結束'; $('resNext').disabled = !nx; $('resNext').classList.toggle('pri', air && same());
  }
  if (mode === 'set') {
    const q = S.setup, M = D.meets || [], sel = M.findIndex((x) => x.name === S.meeting && x.date + 'T' + (x.start || '') === S.startAt);
    html('mt', '<option value="">' + (!D.meets ? '載入會議期程中…' : M.length ? '請選擇' : '沒有接下來的會議，或暫時讀不到，請手動填') + '</option>' + M.map((x, i) => { const d = x.date.split('-').map(Number); return '<option value="' + i + '">' + d[1] + '/' + d[2] + '（' + WD[new Date(Date.UTC(d[0], d[1] - 1, d[2])).getUTCDay()] + '）' + esc(x.start || '') + '　' + esc(x.name) + '</option>'; }).join(''));
    $('mt').value = sel < 0 ? '' : sel;
    [['mName', S.meeting], ['mAt', S.startAt], ['mPl', S.place], ['mCh', S.chair], ['rp', q.rp], ['ds', q.ds]].forEach(([i, v]) => { if (document.activeElement !== $(i)) $(i).value = v; });
    html('opts', OPTS.map(([k, t]) => '<label class="ck"><input type="checkbox" data-opt="' + k + '"> ' + t + '</label>').join(''));
    $('opts').querySelectorAll('input').forEach((e) => { e.checked = !!q.opt[e.dataset.opt]; });
    $('rp').disabled = !q.opt.report; $('ds').disabled = !q.opt.disc;
    if (!U.arm || Date.now() - U.arm > 6000) $('make').textContent = '建立議程';
    html('themes', [['light', '淺版'], ['dark', '深版']].map(([k, t]) => btn(t, S.theme === k ? 'sel' : '', 'data-th="' + k + '"')).join(''));
    $('oFrame').checked = S.frame; $('oSec').checked = S.sec; $('oAir').checked = S.onair;
  }
}

/* ---------- 操作 ---------- */
document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.disabled) return; const d = b.dataset, r = U.res;
  if (d.sc) { if (d.sc === 'break') rest(10); else if (d.sc === 'live' && S.cur < 0) { U.set = true; draw(); } else if (d.sc === 'secret') { U.res = null; U.set = U.edit = false; U.sec = 0; put({ scene: 'secret', speaker: null }); } else put({ scene: d.sc }); }
  else if (d.min) rest(+d.min);
  else if (d.go) go(+d.go);
  else if (d.sp) { const p = D.people[+d.sp], off = +d.sp < 0 || (S.speaker && S.speaker.name === p.name && S.scene === 'live'); put(off ? { speaker: null } : { speaker: p, scene: 'live' }); }
  else if (d.vt) { r.text = d.vt; r.tone = d.tone; draw(); }
  else if (d.th) put({ theme: d.th });
  else if (d.del) { const i = +d.del, a = S.agenda.filter((_, j) => j !== i); renum(a); put({ agenda: a, cur: Math.min(i < S.cur ? S.cur - 1 : S.cur, a.length - 1) }); }
  else if (d.mv) { const i = +d.mv, j = i + +d.d, a = S.agenda.slice(), c = a[S.cur]; [a[i], a[j]] = [a[j], a[i]]; renum(a); put({ agenda: a, cur: a.indexOf(c) }); }
  else if (d.copy) { const i = $(d.copy); i.select(); try { navigator.clipboard.writeText(i.value).catch(() => document.execCommand('copy')); } catch (x) { document.execCommand('copy'); } b.textContent = '已複製'; setTimeout(() => { b.textContent = '複製'; }, 1500); }
  else ({
    flip() { U.set = !U.set; setMsg(''); draw(); }, edit() { U.edit = !U.edit; draw(); },
    addItem() { put({ agenda: S.agenda.concat({ sec: '新議程', no: '', id: '', title: '新議程', who: '', cat: '' }) }); },
    prev() { go(S.cur - 1); }, next() { go(S.scene === 'live' ? S.cur + 1 : S.cur); },
    goVote() { put({ scene: 'vote', speaker: null }); }, voteBack() { put({ scene: 'live' }); },
    goRes() { U.res = null; openRes(true); }, voteEnd() { U.res = null; openRes(true); }, reget() { openRes(false); },
    secEnd() { if (Date.now() - U.sec < 5000) { U.sec = 0; put({ scene: S.cur < 0 ? 'waiting' : 'live' }); } else { U.sec = Date.now(); draw(); setTimeout(draw, 5100); } }, secBreak() { rest(10); },
    resShow: airRes, resNext() { go(S.cur + 1); }, resBack() { U.res = null; put({ scene: 'live' }); }, make
  }[b.id] || (() => {}))();
});
/* 案次照順序重編，刪除或調換後不會跳號 */
function renum(a) { const n = {}; a.forEach((x) => { if (x.no) { n[x.sec] = (n[x.sec] || 0) + 1; x.no = '第' + cn(n[x.sec]) + '案'; } }); }
$('otherF').addEventListener('submit', (e) => { e.preventDefault(); const n = $('oN').value.trim(); if (!n) { $('oN').focus(); return; } put({ speaker: { name: n, unit: $('oU').value.trim() }, scene: 'live' }); $('oN').value = $('oU').value = ''; });
/* 臨時動議：接在臨時動議的最後面，案次自動往下排；打議案編號就帶出案名 */
$('moF').addEventListener('submit', (e) => {
  e.preventDefault(); const v = $('moT').value.trim(); if (!v) { $('moT').focus(); return; }
  const id = /^[\d\s-]+$/.test(v.normalize('NFKC').replace(/^NTPUSP-/i, '')) ? normId(v) : '', b = id && (D.bills || {})[id], a = S.agenda.slice(), at = a.map((x) => x.sec).lastIndexOf(MO) + 1;
  a.splice(at, 0, { sec: MO, no: '第一案', id: b ? id : '', title: b ? b.title : v, who: $('moW').value.trim() || (b ? b.who : ''), cat: b ? b.cat : '' });
  renum(a); U.res = null; put({ agenda: a, cur: at, scene: 'live', speaker: null }); noteBase(); $('moT').value = $('moW').value = '';
});
document.addEventListener('input', (e) => {
  const t = e.target, r = U.res;
  if (t.dataset.f) { const x = S.agenda[+t.dataset.i]; if (t.dataset.f === 'title' && !x.no) x.sec = t.value; x[t.dataset.f] = t.value; $('list')._h = ''; send(); }
  else if (r && ({ fy: 'yes', fn: 'no', fa: 'abs' })[t.id]) { r[{ fy: 'yes', fn: 'no', fa: 'abs' }[t.id]] = t.value === '' ? '' : Math.max(0, Math.floor(+t.value || 0)); draw(); }
  else if (t.id === 'mName') { S.meeting = t.value.trim(); send(); } else if (t.id === 'mAt') { S.startAt = t.value; send(); }
  else if (t.id === 'mPl') { S.place = t.value.trim(); send(); } else if (t.id === 'mCh') { S.chair = t.value.trim(); send(); }
  else if (t.id === 'rp' || t.id === 'ds') { S.setup[t.id] = t.value; saveState(S); }
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'mt' && t.value !== '') { const x = D.meets[+t.value]; put({ meeting: x.name, startAt: x.date + 'T' + (x.start || ''), place: x.place || '', chair: chairOf(x.name) }); }
  else if (t.dataset.opt) { S.setup.opt[t.dataset.opt] = t.checked; saveState(S); draw(); }
  else if (t.id === 'oFrame') put({ frame: t.checked }); else if (t.id === 'oSec') put({ sec: t.checked }); else if (t.id === 'oAir') put({ onair: t.checked });
});
$('u1').value = new URL('./', location.href).href.split(/[?#]/)[0]; $('u2').value = location.href.split(/[?#]/)[0];
if (S.scene === 'result') { U.res = Object.assign({}, S.result); U.set = false; }
draw(); send(); if (ch) ch.postMessage({ t: 'hello' }); noteBase();
