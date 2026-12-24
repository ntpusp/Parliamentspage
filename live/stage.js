/* ===== 共用：狀態、頻道、畫面產生 ===== */
const KEY = 'ntpusp-live-v1', CH = 'ntpusp-live';
const LIVE_DEFAULT = {
  scene: 'waiting', theme: 'light', frame: false, onair: true, sec: false,
  meeting: '', startAt: '', until: '',
  agenda: [], cur: -1, speaker: null,
  setup: { rp: '', ds: '', opt: { chair: true, report: true, qa: true, disc: true, query: true, motion: true } },
  result: { title: '', kind: '', rule: '', named: true, yes: 0, no: 0, abs: 0, text: '通過', tone: 'pass' }
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mergeState = (o) => { const s = Object.assign({}, LIVE_DEFAULT, o || {}); s.result = Object.assign({}, LIVE_DEFAULT.result, (o || {}).result); s.votes = Object.assign({}, (o || {}).votes); s.setup = Object.assign({}, LIVE_DEFAULT.setup, (o || {}).setup); s.setup.opt = Object.assign({}, LIVE_DEFAULT.setup.opt, s.setup.opt); if (!Array.isArray(s.agenda)) s.agenda = []; return s; };
const loadState = () => { try { return mergeState(JSON.parse(localStorage.getItem(KEY))); } catch (e) { return mergeState(null); } };
const saveState = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} };
const p2 = (n) => String(n).padStart(2, '0');
/* 一律用台灣時間 */
const tw = (ms) => new Date((ms == null ? Date.now() : ms) + 8 * 36e5);
const hm = (ms) => { const d = tw(ms); return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()); };
const clockText = (sec) => { const d = tw(); return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + (sec ? ':' + p2(d.getUTCSeconds()) : ''); };
const twMs = (local) => { const m = String(local || '').match(/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] - 8, +m[5]) : NaN; };
const left = (ms) => { const s = Math.max(0, Math.ceil((ms - Date.now()) / 1000)); return (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + p2(Math.floor(s / 60) % 60) + ':' + p2(s % 60); };
const WD = '日一二三四五六';
const LOGO = (w, a, b, c, sw) => '<svg width="' + w + '" height="' + Math.round(w * 995 / 760) + '" viewBox="170 45 760 995" aria-hidden="true" style="flex:none"><path d="M182 295 494 313V918L182 1010z" fill="' + a + '"/><path d="M437 104 808 56V800L437 786z" fill="' + b + '"/><path d="M615 414 907 395V1020L615 921z" fill="none" stroke="' + c + '" stroke-width="' + (sw || 22) + '"/></svg>';
const LOGO_W = (w) => LOGO(w, '#B9C5DA', '#fff', '#fff');
/* 機關全銜不在中間斷行 */
const titleHTML = (t) => esc(t).replace(/國立臺北大學(?:學生自治會)?(?:三峽校區|臺北校區)?學生(?:議會|會|法院)|(?:三峽|臺北)校區(?:學生(?:議會|會))?/g, '<span>$&</span>');
const shortNames = (p) => { const a = String(p || '').split(/[、，,／/]/).map((x) => x.trim()).filter(Boolean); return a.length > 2 ? '<em>' + esc(a[0]) + '</em>等 ' + a.length + ' 人' : '<em>' + esc(a.join('、')) + '</em>'; };

function footHTML(s) {
  return '<div class="foot">' + LOGO_W(32) + '<span class="srf">三峽校區學生議會</span><span class="mt">' + esc(s.meeting) + '</span>' +
    (s.onair ? '<span class="on"><i></i>直播中</span>' : '') + '<span class="clk num' + (s.onair ? '' : ' solo') + '" data-clk>' + clockText(s.sec) + '</span></div>';
}
function sideHTML(s) {
  const cur = s.agenda[s.cur], sec = cur ? cur.sec : '', li = (t, r, c) => '<li class="' + c + '"><span>' + esc(t) + '</span><span class="num">' + esc(r || '') + '</span></li>';
  let h = '', seen = [], curAt = s.cur;
  const near = s.agenda.filter((x) => x.no && x.sec === sec).length + new Set(s.agenda.map((x) => x.sec)).size > 9 ? 1 : 3;   // 議案多時只列前後一案
  s.agenda.forEach((x, i) => {
    if (seen.indexOf(x.sec) === -1) { seen.push(x.sec); const last = s.agenda.map((y) => y.sec).lastIndexOf(x.sec); h += li(x.sec, '', !x.no && i === curAt ? 'cur' : last < curAt ? 'done' : ''); }
    if (x.no && x.sec === sec && Math.abs(i - curAt) <= near) h += li(x.no, x.id, 'sub ' + (i === curAt ? 'cur' : i < curAt ? 'done' : ''));
  });
  return '<div class="under"></div><div class="side">' + LOGO_W(76) + '<span class="srf nm">三峽校區<br>學生議會</span><span class="mt">' + esc(s.meeting) + '</span><ol>' + h + '</ol></div>';
}
function resultHTML(s) {
  const r = s.result, two = r.kind === '人事案', n = [+r.yes || 0, +r.no || 0, two ? 0 : +r.abs || 0], tot = n[0] + n[1] + n[2], dk = s.theme === 'dark';
  const col = dk ? ['#4FA07A', '#DE6A5A', '#A9B3C3'] : ['#2E6B4F', '#B23A2B', '#A9B3C3'];
  const seats = tot > 60 ? n.map((v, i) => v ? '<i style="flex-grow:' + v + ';background:' + col[i] + '"></i>' : '').join('') : n.map((v, i) => ('<i style="background:' + col[i] + '"></i>').repeat(v)).join('');
  const cnt = (m, l, v, st) => '<div class="cnt"><span style="' + st + '"><i style="font-style:normal">' + m + '</i>' + l + '</span><b class="num">' + v + '</b></div>';
  const text = r.text || '';
  return '<span class="res srf' + (text.length > 2 ? ' long' : '') + '">' + esc(text) + '</span><div class="rbox"><h1 class="ttl srf" data-fit="46">' + titleHTML(r.title) + '</h1><div class="seats">' + seats + '</div><div class="cnts">' +
    cnt('✓', two ? '同意' : '贊成', n[0], 'background:#2E6B4F') + cnt('✕', two ? '不同意' : '反對', n[1], 'background:#B23A2B') + (two ? '' : cnt('－', '棄權', n[2], 'background:#DAD8D0;color:#3D4350')) +
    '<em>' + esc([r.named ? '記名表決' : '不記名表決', r.rule].filter(Boolean).join('　')) + '</em></div></div>';
}
function fullHTML(s) {
  const lite = s.scene === 'break', d = twMs(s.startAt), t = isNaN(d) ? null : tw(d);
  const p = lite ? ['#C3CCDA', '#5B6E8B', '#4F6283', '#18202F'] : ['#3B4F73', '#5B6E8B', '#4F6283', '#fff'];
  const T = { waiting: '即將開始', break: '休息中', end: '會議結束' }[s.scene];
  let sub = '', cd = '';
  if (s.scene === 'waiting' && t) { sub = (t.getUTCMonth() + 1) + ' 月 ' + t.getUTCDate() + ' 日（' + WD[t.getUTCDay()] + '）' + hm(d); cd = '<span class="cd num" data-cd="' + d + '" data-pre="距離開會 " data-max="5400"></span>'; }
  if (s.scene === 'break') { const u = +s.until; if (u) { sub = '會議將於 ' + hm(u) + ' 繼續'; cd = '<span class="cd num" data-cd="' + u + '" data-pre="剩餘 " data-max="5400" data-end="即將繼續"></span>'; } }
  if (s.scene === 'end') sub = '感謝收看';
  return '<div class="layer full' + (lite ? ' lite' : '') + '"><svg aria-hidden="true" width="900" height="1080" viewBox="150 24 760 912" preserveAspectRatio="xMidYMid slice" style="position:absolute;right:72px;top:0"><path d="M182 295 494 313V918L182 1010z" fill="' + p[0] + '"/><path d="M437 104 808 56V800L437 786z" fill="' + p[1] + '"/><path d="M437 312 494 313V787L437 786z" fill="' + p[2] + '"/><path d="M615 414 907 395V1020L615 921z" fill="none" stroke="' + p[3] + '" stroke-width="3"/></svg>' +
    '<div class="brand">' + (lite ? LOGO(56, '#94A1B8', '#5B6E8B', '#4F6283') : LOGO_W(56)) + '<div><span class="m" style="font-size:28px">國立臺北大學</span><span class="srf" style="font-size:40px;line-height:1.3">三峽校區學生議會</span></div></div>' +
    '<div class="mid"><span class="srf mt m">' + esc(s.meeting) + '</span><h1 class="srf">' + T + '</h1><span class="sub">' + esc(sub) + '</span>' + cd + '</div>' +
    '<div class="qr"><svg role="img" aria-label="議會服務網站 QR code" width="190" height="190" viewBox="-3 -3 35 35" shape-rendering="crispEdges" style="background:#fff"><path d="M0 0h1v1h-1zM1 0h1v1h-1zM2 0h1v1h-1zM3 0h1v1h-1zM4 0h1v1h-1zM5 0h1v1h-1zM6 0h1v1h-1zM9 0h1v1h-1zM10 0h1v1h-1zM12 0h1v1h-1zM15 0h1v1h-1zM17 0h1v1h-1zM18 0h1v1h-1zM19 0h1v1h-1zM22 0h1v1h-1zM23 0h1v1h-1zM24 0h1v1h-1zM25 0h1v1h-1zM26 0h1v1h-1zM27 0h1v1h-1zM28 0h1v1h-1zM0 1h1v1h-1zM6 1h1v1h-1zM8 1h1v1h-1zM11 1h1v1h-1zM12 1h1v1h-1zM13 1h1v1h-1zM15 1h1v1h-1zM16 1h1v1h-1zM17 1h1v1h-1zM19 1h1v1h-1zM22 1h1v1h-1zM28 1h1v1h-1zM0 2h1v1h-1zM2 2h1v1h-1zM3 2h1v1h-1zM4 2h1v1h-1zM6 2h1v1h-1zM9 2h1v1h-1zM12 2h1v1h-1zM14 2h1v1h-1zM15 2h1v1h-1zM16 2h1v1h-1zM19 2h1v1h-1zM22 2h1v1h-1zM24 2h1v1h-1zM25 2h1v1h-1zM26 2h1v1h-1zM28 2h1v1h-1zM0 3h1v1h-1zM2 3h1v1h-1zM3 3h1v1h-1zM4 3h1v1h-1zM6 3h1v1h-1zM10 3h1v1h-1zM14 3h1v1h-1zM15 3h1v1h-1zM16 3h1v1h-1zM18 3h1v1h-1zM22 3h1v1h-1zM24 3h1v1h-1zM25 3h1v1h-1zM26 3h1v1h-1zM28 3h1v1h-1zM0 4h1v1h-1zM2 4h1v1h-1zM3 4h1v1h-1zM4 4h1v1h-1zM6 4h1v1h-1zM8 4h1v1h-1zM11 4h1v1h-1zM12 4h1v1h-1zM14 4h1v1h-1zM15 4h1v1h-1zM17 4h1v1h-1zM18 4h1v1h-1zM19 4h1v1h-1zM20 4h1v1h-1zM22 4h1v1h-1zM24 4h1v1h-1zM25 4h1v1h-1zM26 4h1v1h-1zM28 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM9 5h1v1h-1zM10 5h1v1h-1zM11 5h1v1h-1zM13 5h1v1h-1zM15 5h1v1h-1zM18 5h1v1h-1zM19 5h1v1h-1zM22 5h1v1h-1zM28 5h1v1h-1zM0 6h1v1h-1zM1 6h1v1h-1zM2 6h1v1h-1zM3 6h1v1h-1zM4 6h1v1h-1zM5 6h1v1h-1zM6 6h1v1h-1zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h1v1h-1zM20 6h1v1h-1zM22 6h1v1h-1zM23 6h1v1h-1zM24 6h1v1h-1zM25 6h1v1h-1zM26 6h1v1h-1zM27 6h1v1h-1zM28 6h1v1h-1zM10 7h1v1h-1zM13 7h1v1h-1zM14 7h1v1h-1zM15 7h1v1h-1zM16 7h1v1h-1zM17 7h1v1h-1zM18 7h1v1h-1zM0 8h1v1h-1zM2 8h1v1h-1zM4 8h1v1h-1zM6 8h1v1h-1zM11 8h1v1h-1zM12 8h1v1h-1zM13 8h1v1h-1zM17 8h1v1h-1zM18 8h1v1h-1zM20 8h1v1h-1zM24 8h1v1h-1zM27 8h1v1h-1zM5 9h1v1h-1zM8 9h1v1h-1zM9 9h1v1h-1zM10 9h1v1h-1zM11 9h1v1h-1zM12 9h1v1h-1zM13 9h1v1h-1zM16 9h1v1h-1zM20 9h1v1h-1zM22 9h1v1h-1zM25 9h1v1h-1zM28 9h1v1h-1zM1 10h1v1h-1zM2 10h1v1h-1zM3 10h1v1h-1zM5 10h1v1h-1zM6 10h1v1h-1zM8 10h1v1h-1zM9 10h1v1h-1zM10 10h1v1h-1zM11 10h1v1h-1zM13 10h1v1h-1zM16 10h1v1h-1zM17 10h1v1h-1zM22 10h1v1h-1zM23 10h1v1h-1zM24 10h1v1h-1zM26 10h1v1h-1zM27 10h1v1h-1zM28 10h1v1h-1zM0 11h1v1h-1zM1 11h1v1h-1zM2 11h1v1h-1zM4 11h1v1h-1zM8 11h1v1h-1zM11 11h1v1h-1zM13 11h1v1h-1zM14 11h1v1h-1zM16 11h1v1h-1zM17 11h1v1h-1zM18 11h1v1h-1zM19 11h1v1h-1zM20 11h1v1h-1zM22 11h1v1h-1zM27 11h1v1h-1zM1 12h1v1h-1zM4 12h1v1h-1zM6 12h1v1h-1zM7 12h1v1h-1zM8 12h1v1h-1zM9 12h1v1h-1zM13 12h1v1h-1zM15 12h1v1h-1zM16 12h1v1h-1zM21 12h1v1h-1zM22 12h1v1h-1zM23 12h1v1h-1zM25 12h1v1h-1zM27 12h1v1h-1zM28 12h1v1h-1zM4 13h1v1h-1zM5 13h1v1h-1zM10 13h1v1h-1zM11 13h1v1h-1zM12 13h1v1h-1zM13 13h1v1h-1zM16 13h1v1h-1zM17 13h1v1h-1zM18 13h1v1h-1zM20 13h1v1h-1zM22 13h1v1h-1zM25 13h1v1h-1zM28 13h1v1h-1zM0 14h1v1h-1zM2 14h1v1h-1zM3 14h1v1h-1zM4 14h1v1h-1zM6 14h1v1h-1zM7 14h1v1h-1zM8 14h1v1h-1zM9 14h1v1h-1zM11 14h1v1h-1zM18 14h1v1h-1zM20 14h1v1h-1zM22 14h1v1h-1zM24 14h1v1h-1zM25 14h1v1h-1zM27 14h1v1h-1zM28 14h1v1h-1zM0 15h1v1h-1zM1 15h1v1h-1zM2 15h1v1h-1zM3 15h1v1h-1zM7 15h1v1h-1zM9 15h1v1h-1zM10 15h1v1h-1zM11 15h1v1h-1zM13 15h1v1h-1zM14 15h1v1h-1zM15 15h1v1h-1zM16 15h1v1h-1zM17 15h1v1h-1zM19 15h1v1h-1zM21 15h1v1h-1zM23 15h1v1h-1zM25 15h1v1h-1zM27 15h1v1h-1zM0 16h1v1h-1zM1 16h1v1h-1zM5 16h1v1h-1zM6 16h1v1h-1zM13 16h1v1h-1zM14 16h1v1h-1zM16 16h1v1h-1zM17 16h1v1h-1zM19 16h1v1h-1zM20 16h1v1h-1zM22 16h1v1h-1zM23 16h1v1h-1zM25 16h1v1h-1zM27 16h1v1h-1zM28 16h1v1h-1zM11 17h1v1h-1zM12 17h1v1h-1zM16 17h1v1h-1zM17 17h1v1h-1zM20 17h1v1h-1zM21 17h1v1h-1zM22 17h1v1h-1zM25 17h1v1h-1zM26 17h1v1h-1zM28 17h1v1h-1zM0 18h1v1h-1zM4 18h1v1h-1zM5 18h1v1h-1zM6 18h1v1h-1zM7 18h1v1h-1zM9 18h1v1h-1zM13 18h1v1h-1zM18 18h1v1h-1zM20 18h1v1h-1zM21 18h1v1h-1zM24 18h1v1h-1zM27 18h1v1h-1zM28 18h1v1h-1zM1 19h1v1h-1zM2 19h1v1h-1zM5 19h1v1h-1zM13 19h1v1h-1zM14 19h1v1h-1zM15 19h1v1h-1zM16 19h1v1h-1zM17 19h1v1h-1zM18 19h1v1h-1zM19 19h1v1h-1zM20 19h1v1h-1zM21 19h1v1h-1zM22 19h1v1h-1zM25 19h1v1h-1zM27 19h1v1h-1zM0 20h1v1h-1zM3 20h1v1h-1zM4 20h1v1h-1zM6 20h1v1h-1zM8 20h1v1h-1zM9 20h1v1h-1zM14 20h1v1h-1zM15 20h1v1h-1zM16 20h1v1h-1zM17 20h1v1h-1zM20 20h1v1h-1zM21 20h1v1h-1zM22 20h1v1h-1zM23 20h1v1h-1zM24 20h1v1h-1zM8 21h1v1h-1zM11 21h1v1h-1zM16 21h1v1h-1zM17 21h1v1h-1zM18 21h1v1h-1zM20 21h1v1h-1zM24 21h1v1h-1zM26 21h1v1h-1zM27 21h1v1h-1zM28 21h1v1h-1zM0 22h1v1h-1zM1 22h1v1h-1zM2 22h1v1h-1zM3 22h1v1h-1zM4 22h1v1h-1zM5 22h1v1h-1zM6 22h1v1h-1zM10 22h1v1h-1zM13 22h1v1h-1zM17 22h1v1h-1zM18 22h1v1h-1zM19 22h1v1h-1zM20 22h1v1h-1zM22 22h1v1h-1zM24 22h1v1h-1zM25 22h1v1h-1zM27 22h1v1h-1zM28 22h1v1h-1zM0 23h1v1h-1zM6 23h1v1h-1zM10 23h1v1h-1zM11 23h1v1h-1zM12 23h1v1h-1zM15 23h1v1h-1zM17 23h1v1h-1zM20 23h1v1h-1zM24 23h1v1h-1zM25 23h1v1h-1zM0 24h1v1h-1zM2 24h1v1h-1zM3 24h1v1h-1zM4 24h1v1h-1zM6 24h1v1h-1zM8 24h1v1h-1zM10 24h1v1h-1zM11 24h1v1h-1zM12 24h1v1h-1zM16 24h1v1h-1zM17 24h1v1h-1zM20 24h1v1h-1zM21 24h1v1h-1zM22 24h1v1h-1zM23 24h1v1h-1zM24 24h1v1h-1zM0 25h1v1h-1zM2 25h1v1h-1zM3 25h1v1h-1zM4 25h1v1h-1zM6 25h1v1h-1zM9 25h1v1h-1zM11 25h1v1h-1zM12 25h1v1h-1zM13 25h1v1h-1zM16 25h1v1h-1zM24 25h1v1h-1zM26 25h1v1h-1zM27 25h1v1h-1zM28 25h1v1h-1zM0 26h1v1h-1zM2 26h1v1h-1zM3 26h1v1h-1zM4 26h1v1h-1zM6 26h1v1h-1zM8 26h1v1h-1zM12 26h1v1h-1zM14 26h1v1h-1zM23 26h1v1h-1zM24 26h1v1h-1zM25 26h1v1h-1zM28 26h1v1h-1zM0 27h1v1h-1zM6 27h1v1h-1zM9 27h1v1h-1zM12 27h1v1h-1zM13 27h1v1h-1zM15 27h1v1h-1zM17 27h1v1h-1zM19 27h1v1h-1zM20 27h1v1h-1zM23 27h1v1h-1zM24 27h1v1h-1zM27 27h1v1h-1zM0 28h1v1h-1zM1 28h1v1h-1zM2 28h1v1h-1zM3 28h1v1h-1zM4 28h1v1h-1zM5 28h1v1h-1zM6 28h1v1h-1zM8 28h1v1h-1zM9 28h1v1h-1zM11 28h1v1h-1zM13 28h1v1h-1zM14 28h1v1h-1zM15 28h1v1h-1zM16 28h1v1h-1zM17 28h1v1h-1zM19 28h1v1h-1zM20 28h1v1h-1zM21 28h1v1h-1zM23 28h1v1h-1zM27 28h1v1h-1zM28 28h1v1h-1z" fill="#1A2232"/></svg><div><b>議會服務</b><span class="m">' + (s.scene === 'end' ? '查詢議案後續進度' : '查看本次會議議案') + '</span></div></div></div>';
}
function mainHTML(s) {
  if (s.scene === 'clear' || s.scene === 'vote') return '';
  if (s.scene === 'waiting' || s.scene === 'break' || s.scene === 'end') return fullHTML(s);
  const side = s.frame ? sideHTML(s) : '', dk = s.theme === 'dark';
  if (s.scene === 'mini') return side + (dk ? '<div class="scrim" style="height:220px"></div>' : '') + '<div class="band">' + footHTML(s) + '</div>';
  if (s.scene === 'result') return side + (dk ? '<div class="scrim lg"></div>' : '') + '<div class="band"><div class="tabs"><span class="tab ' + (s.result.tone || 'pass') + '">表決結果</span></div><div class="main">' + resultHTML(s) + '</div>' + footHTML(s) + '</div>';
  const x = s.agenda[s.cur];
  if (!x) return side + '<div class="band">' + footHTML(s) + '</div>';
  const spk = s.speaker ? '<span class="spk"><small>發言</small><b class="srf">' + esc(s.speaker.name) + '</b>' + (s.speaker.unit ? '<small class="u">' + esc(s.speaker.unit) + '</small>' : '') + '</span>' : '';
  const who = x.who ? '提案人　' + shortNames(x.who) : esc(x.cat || '');
  const meta = x.no && (x.id || who) ? '<div class="meta">' + (x.id ? '<b class="num">' + esc(x.id) + '</b>' : '') + '<span>' + who + '</span></div>' : '';
  return side + (dk ? '<div class="scrim"></div>' : '') + '<div class="band"><div class="tabs"><span class="tab">' + (x.no ? esc(x.sec + '　' + x.no) : '議程') + '</span>' + spk + '</div>' +
    '<div class="main"><h1 class="ttl srf" data-fit>' + titleHTML(x.title) + '</h1>' + meta + '</div>' + footHTML(s) + '</div>';
}

/* 建立一個舞台。opt.vote(el, ready)：把表決投影幕放進 el，載入好呼叫 ready */
class Stage {
  constructor(host, opt) {
    this.opt = opt || {}; this.sig = ''; this.s = null;
    this.el = document.createElement('div'); this.el.className = 'stage';
    this.el.innerHTML = '<div class="layer" data-m></div><div class="vote" data-v><div data-vb></div><div data-vf></div></div>';
    host.appendChild(this.el);
    this.m = this.el.querySelector('[data-m]'); this.v = this.el.querySelector('[data-v]');
    this.tick = this.tick.bind(this); setInterval(this.tick, 250);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => this.fit());
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', () => this.fit());
  }
  scale(w) { this.el.style.transform = 'scale(' + w / 1920 + ')'; }
  render(s) {
    this.s = s;
    this.el.classList.toggle('dark', s.theme === 'dark'); this.el.classList.toggle('framed', !!s.frame);
    const sig = JSON.stringify(Object.assign({}, s, { setup: 0, votes: 0 })); if (sig === this.sig) return; this.sig = sig;
    if (s.scene === 'vote') return this.showVote(s);   // 投影幕載入好才換，避免中間空白
    this.voteOff();
    const h = mainHTML(s).replace(/data-clk>[^<]*/g, 'data-clk>');
    if (h !== this.html) {
      const kind = s.scene + '|' + s.theme + '|' + s.frame + '|' + (s.scene === 'live' ? s.cur : '');
      this.m.innerHTML = h; this.html = h;
      if (kind !== this.kind) { this.m.classList.remove('fade'); void this.m.offsetWidth; this.m.classList.add('fade'); }
      this.kind = kind; this.fit();
    }
    this.tick();
  }
  showVote(s) {
    const b = this.v.querySelector('[data-vb]');
    this.v.querySelector('[data-vf]').innerHTML = footHTML(s);
    if (!b.firstChild) this.opt.vote(b, () => { if (this.s.scene === 'vote') this.v.classList.add('on'); });
    this.tick();
  }
  voteOff() { if (!this.v.classList.contains('on') && !this.v.querySelector('[data-vb]').firstChild) return; this.v.classList.remove('on'); const b = this.v.querySelector('[data-vb]'); setTimeout(() => { if (this.s.scene !== 'vote') b.innerHTML = ''; }, 500); }
  fit() {
    // 發言人名字太長：先縮字到 30px，再不夠先省略單位，最後才省略名字
    const b = this.m.querySelector('.spk b'), u = this.m.querySelector('.spk .u');
    if (b) { if (u) u.style.display = ''; const cut = (x) => x && x.scrollWidth > x.clientWidth + 1;
      for (const px of [42, 38, 34, 30]) { b.style.fontSize = px + 'px'; if (!cut(b) && !cut(u)) break; }
      if (u && (cut(b) || cut(u))) { u.style.display = 'none'; for (const px of [42, 38, 34, 30]) { b.style.fontSize = px + 'px'; if (!cut(b)) break; } } }
    // 案名太長時：先縮成兩行，再縮字
    this.m.querySelectorAll('[data-fit]').forEach((t) => {
      const one = +t.dataset.fit || (this.s.theme === 'dark' ? 72 : 66), steps = t.dataset.fit ? [[one, 1], [40, 1], [36, 2]] : [[one, 1], [58, 1], [50, 2], [44, 2], [40, 3]];
      t.classList.remove('cut');
      let ok = false;
      for (const [px, n] of steps) { t.style.fontSize = px + 'px'; if (t.scrollHeight <= px * 1.3 * n + 4 && t.scrollWidth <= t.clientWidth + 2) { ok = true; break; } }
      if (!ok) { t.style.webkitLineClamp = steps[steps.length - 1][1]; t.classList.add('cut'); }   // 再長就以「…」結尾，不再縮到看不清楚
    });
  }
  tick() {
    if (!this.s) return; const c = clockText(this.s.sec);
    this.el.querySelectorAll('[data-clk]').forEach((e) => { if (e.textContent !== c) e.textContent = c; });
    this.el.querySelectorAll('[data-cd]').forEach((e) => { const ms = +e.dataset.cd, r = ms - Date.now(), t = r <= 0 ? (e.dataset.end || '') : r > e.dataset.max * 1000 ? '' : e.dataset.pre + left(ms); if (e.textContent !== t) e.textContent = t; });
  }
}
