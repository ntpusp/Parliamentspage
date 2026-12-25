/* ===== 共用：狀態、頻道、畫面產生 ===== */
const KEY = 'ntpusp-live-v1', CH = 'ntpusp-live';
const LIVE_DEFAULT = {
  scene: 'waiting', frame: false, onair: true, sec: false,
  meeting: '', startAt: '', place: '', chair: '', until: '',
  agenda: [], cur: -1, speaker: null,
  setup: { rp: '', ds: '', opt: { chair: true, report: true, qa: true, disc: true, query: true, motion: true } }
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mergeState = (o) => { const s = Object.assign({}, LIVE_DEFAULT, o || {}); if (s.scene === 'result') s.scene = 'live'; s.setup = Object.assign({}, LIVE_DEFAULT.setup, (o || {}).setup); s.setup.opt = Object.assign({}, LIVE_DEFAULT.setup.opt, s.setup.opt); if (!Array.isArray(s.agenda)) s.agenda = []; return s; };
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
/* 白色會徽（結束畫面用）：左邊板子實心白，中間板子用黑色細邊和它分開，門是白色外框 */
const LOGO_WHITE = (w) => '<svg width="' + w + '" height="' + Math.round(w * 995 / 760) + '" viewBox="170 45 760 995" aria-hidden="true" style="flex:none"><path d="M182 295 494 313V918L182 1010z" fill="#fff"/><path d="M437 104 808 56V800L437 786z" fill="#fff" stroke="#000" stroke-width="12" stroke-linejoin="round"/><path d="M615 414 907 395V1020L615 921z" fill="none" stroke="#fff" stroke-width="12" stroke-linejoin="round"/></svg>';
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
/* 全螢幕字卡：開場與結束是半透明藍底（後面透出會場），休息與秘密會議是不透明暖灰底加插圖 */
const PIC = 'meeting.png?v=4';
const dtText = () => { const d = tw(); return d.getUTCFullYear() + '/' + p2(d.getUTCMonth() + 1) + '/' + p2(d.getUTCDate()) + ' ' + clockText(true); };
const at = (x, y, st, h) => '<div style="position:absolute;left:' + x + 'px;top:' + y + 'px;' + st + '">' + h + '</div>';
const SERIF = "font-family:'Noto Serif TC','PMingLiU',serif;";
/* 試用新版空警（會前等待、會議結束）：改成 false 就回到原本的藍底字卡 */
const EMPTY_NEW = true;
function emptyHTML(s) {
  /* 會議結束：全黑底，正中間只寫「會議結束」 */
  if (s.scene === 'end') return '<div class="layer" style="background:#000;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center">' +
    '<div style="display:flex;align-items:center;gap:40px">' + LOGO_WHITE(118) + '<h1 style="margin:0;' + SERIF + 'font-weight:700;font-size:150px;line-height:1.2;white-space:nowrap">會議結束</h1></div>' +
    '<div class="num" data-clk style="margin-top:44px;font-size:56px;font-weight:700">' + clockText(s.sec) + '</div></div>';
  const end = false, d = twMs(s.startAt), t = isNaN(d) ? null : tw(d);
  const meeting = String(s.meeting || '').trim() || '學生議會會議';
  const n = s.agenda.filter((x) => x.no).length;
  const big = end ? '會議已結束' : meeting;
  const line1 = end ? '感謝各位議員與列席同學' : (t ? (t.getUTCMonth() + 1) + '/' + t.getUTCDate() + '（' + WD[t.getUTCDay()] + '）' + hm(d) + ' 開始' : '');
  const line2 = end ? esc(meeting) + (n ? '　本次議程共 ' + n + ' 案' : '') : (s.place ? '地點：' + esc(s.place) : '');
  /* 等待開始時半透明，後面的會場畫面會透出來；結束時不透明 */
  const bg = end ? '#E4E2E0' : 'rgba(228,226,224,.72)';
  return '<div class="layer" style="background:' + bg + ';color:#3D536F">' +
    at(70, 54, 'display:flex;align-items:center;gap:26px', LOGO(78, '#94A1B8', '#5B6E8B', '#4F6283', 16) + '<span style="' + SERIF + 'font-weight:700;font-size:48px;line-height:1.16">三峽校區<br>學生議會</span>') +
    at(70, 330, 'width:1780px', '<h1 data-one="170" style="margin:0;' + SERIF + 'font-weight:700;font-size:170px;line-height:1.25;white-space:nowrap">' + esc(big) + '</h1>') +
    at(74, 560, 'width:1780px;font-weight:700;font-size:58px;line-height:1.4', '<div>' + esc(line1) + '</div>' + (line2 ? '<div style="margin-top:10px;font-weight:500;font-size:46px">' + line2 + '</div>' : '')) +
    (end ? '' : at(74, 880, 'display:flex;align-items:center;gap:28px', '<div class="em-dots"><i></i><i></i><i></i></div><span style="font-size:44px;font-weight:700">等待會議開始</span>')) +
    '<div class="num" data-dt style="position:absolute;right:70px;bottom:64px;font-size:48px;font-weight:700"></div></div>';
}
function fullHTML(s) {
  if (EMPTY_NEW && (s.scene === 'waiting' || s.scene === 'end')) return emptyHTML(s);
  const d = twMs(s.startAt), t = isNaN(d) ? null : tw(d);
  if (s.scene === 'waiting' || s.scene === 'end') {
    const end = s.scene === 'end', name = String(s.meeting || '').replace(/^第\s*\d+\s*屆/, '') || '學生議會會議', big = end ? '會議結束' : name;
    const row = (k, v) => v ? '<div style="display:flex"><span style="flex:none">' + k + '：</span><span>' + esc(v) + '</span></div>' : '';
    const info = end ? '<div>' + esc(s.meeting) + '</div><div>感謝收看</div>'
      : row('會議時間', t ? t.getUTCFullYear() + ' 年 ' + (t.getUTCMonth() + 1) + ' 月 ' + t.getUTCDate() + ' 日（' + WD[t.getUTCDay()] + '）' + hm(d) : '') + row('會議地點', s.place) + row('會議主席', s.chair);
    return '<div class="layer"><div style="position:absolute;left:58px;top:60px;width:1804px;height:960px;background:rgba(15,46,74,.79);color:#fff">' +
      at(70, 50, 'display:flex;align-items:center;gap:20px', LOGO(84, '#fff', '#fff', '#9FB0C6', 16) + '<span style="' + SERIF + 'font-weight:700;font-size:48px;line-height:1.16">三峽校區<br>學生議會</span>') +
      at(52, 372, 'width:1690px', '<h1 data-one="150" style="margin:0;' + SERIF + 'font-weight:700;font-size:150px;line-height:1.3;white-space:nowrap">' + esc(big) + '</h1>') +
      '<div style="position:absolute;left:52px;bottom:82px;width:1300px;' + SERIF + 'font-weight:400;font-size:40px;line-height:1.4">' + info + '</div>' +
      '<div style="position:absolute;right:64px;bottom:82px;display:flex;flex-direction:column;align-items:flex-end;gap:16px;text-align:right">' +
      (!end && t ? '<span class="num" style="font-size:44px;font-weight:700" data-cd="' + d + '" data-pre="距離開會 " data-max="5400"></span>' : '') +
      '<svg role="img" aria-label="議會服務網站 QR code" width="180" height="180" viewBox="-3 -3 35 35" shape-rendering="crispEdges" style="background:#fff"><path d="M0 0h1v1h-1zM1 0h1v1h-1zM2 0h1v1h-1zM3 0h1v1h-1zM4 0h1v1h-1zM5 0h1v1h-1zM6 0h1v1h-1zM9 0h1v1h-1zM10 0h1v1h-1zM12 0h1v1h-1zM15 0h1v1h-1zM17 0h1v1h-1zM18 0h1v1h-1zM19 0h1v1h-1zM22 0h1v1h-1zM23 0h1v1h-1zM24 0h1v1h-1zM25 0h1v1h-1zM26 0h1v1h-1zM27 0h1v1h-1zM28 0h1v1h-1zM0 1h1v1h-1zM6 1h1v1h-1zM8 1h1v1h-1zM11 1h1v1h-1zM12 1h1v1h-1zM13 1h1v1h-1zM15 1h1v1h-1zM16 1h1v1h-1zM17 1h1v1h-1zM19 1h1v1h-1zM22 1h1v1h-1zM28 1h1v1h-1zM0 2h1v1h-1zM2 2h1v1h-1zM3 2h1v1h-1zM4 2h1v1h-1zM6 2h1v1h-1zM9 2h1v1h-1zM12 2h1v1h-1zM14 2h1v1h-1zM15 2h1v1h-1zM16 2h1v1h-1zM19 2h1v1h-1zM22 2h1v1h-1zM24 2h1v1h-1zM25 2h1v1h-1zM26 2h1v1h-1zM28 2h1v1h-1zM0 3h1v1h-1zM2 3h1v1h-1zM3 3h1v1h-1zM4 3h1v1h-1zM6 3h1v1h-1zM10 3h1v1h-1zM14 3h1v1h-1zM15 3h1v1h-1zM16 3h1v1h-1zM18 3h1v1h-1zM22 3h1v1h-1zM24 3h1v1h-1zM25 3h1v1h-1zM26 3h1v1h-1zM28 3h1v1h-1zM0 4h1v1h-1zM2 4h1v1h-1zM3 4h1v1h-1zM4 4h1v1h-1zM6 4h1v1h-1zM8 4h1v1h-1zM11 4h1v1h-1zM12 4h1v1h-1zM14 4h1v1h-1zM15 4h1v1h-1zM17 4h1v1h-1zM18 4h1v1h-1zM19 4h1v1h-1zM20 4h1v1h-1zM22 4h1v1h-1zM24 4h1v1h-1zM25 4h1v1h-1zM26 4h1v1h-1zM28 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM9 5h1v1h-1zM10 5h1v1h-1zM11 5h1v1h-1zM13 5h1v1h-1zM15 5h1v1h-1zM18 5h1v1h-1zM19 5h1v1h-1zM22 5h1v1h-1zM28 5h1v1h-1zM0 6h1v1h-1zM1 6h1v1h-1zM2 6h1v1h-1zM3 6h1v1h-1zM4 6h1v1h-1zM5 6h1v1h-1zM6 6h1v1h-1zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h1v1h-1zM20 6h1v1h-1zM22 6h1v1h-1zM23 6h1v1h-1zM24 6h1v1h-1zM25 6h1v1h-1zM26 6h1v1h-1zM27 6h1v1h-1zM28 6h1v1h-1zM10 7h1v1h-1zM13 7h1v1h-1zM14 7h1v1h-1zM15 7h1v1h-1zM16 7h1v1h-1zM17 7h1v1h-1zM18 7h1v1h-1zM0 8h1v1h-1zM2 8h1v1h-1zM4 8h1v1h-1zM6 8h1v1h-1zM11 8h1v1h-1zM12 8h1v1h-1zM13 8h1v1h-1zM17 8h1v1h-1zM18 8h1v1h-1zM20 8h1v1h-1zM24 8h1v1h-1zM27 8h1v1h-1zM5 9h1v1h-1zM8 9h1v1h-1zM9 9h1v1h-1zM10 9h1v1h-1zM11 9h1v1h-1zM12 9h1v1h-1zM13 9h1v1h-1zM16 9h1v1h-1zM20 9h1v1h-1zM22 9h1v1h-1zM25 9h1v1h-1zM28 9h1v1h-1zM1 10h1v1h-1zM2 10h1v1h-1zM3 10h1v1h-1zM5 10h1v1h-1zM6 10h1v1h-1zM8 10h1v1h-1zM9 10h1v1h-1zM10 10h1v1h-1zM11 10h1v1h-1zM13 10h1v1h-1zM16 10h1v1h-1zM17 10h1v1h-1zM22 10h1v1h-1zM23 10h1v1h-1zM24 10h1v1h-1zM26 10h1v1h-1zM27 10h1v1h-1zM28 10h1v1h-1zM0 11h1v1h-1zM1 11h1v1h-1zM2 11h1v1h-1zM4 11h1v1h-1zM8 11h1v1h-1zM11 11h1v1h-1zM13 11h1v1h-1zM14 11h1v1h-1zM16 11h1v1h-1zM17 11h1v1h-1zM18 11h1v1h-1zM19 11h1v1h-1zM20 11h1v1h-1zM22 11h1v1h-1zM27 11h1v1h-1zM1 12h1v1h-1zM4 12h1v1h-1zM6 12h1v1h-1zM7 12h1v1h-1zM8 12h1v1h-1zM9 12h1v1h-1zM13 12h1v1h-1zM15 12h1v1h-1zM16 12h1v1h-1zM21 12h1v1h-1zM22 12h1v1h-1zM23 12h1v1h-1zM25 12h1v1h-1zM27 12h1v1h-1zM28 12h1v1h-1zM4 13h1v1h-1zM5 13h1v1h-1zM10 13h1v1h-1zM11 13h1v1h-1zM12 13h1v1h-1zM13 13h1v1h-1zM16 13h1v1h-1zM17 13h1v1h-1zM18 13h1v1h-1zM20 13h1v1h-1zM22 13h1v1h-1zM25 13h1v1h-1zM28 13h1v1h-1zM0 14h1v1h-1zM2 14h1v1h-1zM3 14h1v1h-1zM4 14h1v1h-1zM6 14h1v1h-1zM7 14h1v1h-1zM8 14h1v1h-1zM9 14h1v1h-1zM11 14h1v1h-1zM18 14h1v1h-1zM20 14h1v1h-1zM22 14h1v1h-1zM24 14h1v1h-1zM25 14h1v1h-1zM27 14h1v1h-1zM28 14h1v1h-1zM0 15h1v1h-1zM1 15h1v1h-1zM2 15h1v1h-1zM3 15h1v1h-1zM7 15h1v1h-1zM9 15h1v1h-1zM10 15h1v1h-1zM11 15h1v1h-1zM13 15h1v1h-1zM14 15h1v1h-1zM15 15h1v1h-1zM16 15h1v1h-1zM17 15h1v1h-1zM19 15h1v1h-1zM21 15h1v1h-1zM23 15h1v1h-1zM25 15h1v1h-1zM27 15h1v1h-1zM0 16h1v1h-1zM1 16h1v1h-1zM5 16h1v1h-1zM6 16h1v1h-1zM13 16h1v1h-1zM14 16h1v1h-1zM16 16h1v1h-1zM17 16h1v1h-1zM19 16h1v1h-1zM20 16h1v1h-1zM22 16h1v1h-1zM23 16h1v1h-1zM25 16h1v1h-1zM27 16h1v1h-1zM28 16h1v1h-1zM11 17h1v1h-1zM12 17h1v1h-1zM16 17h1v1h-1zM17 17h1v1h-1zM20 17h1v1h-1zM21 17h1v1h-1zM22 17h1v1h-1zM25 17h1v1h-1zM26 17h1v1h-1zM28 17h1v1h-1zM0 18h1v1h-1zM4 18h1v1h-1zM5 18h1v1h-1zM6 18h1v1h-1zM7 18h1v1h-1zM9 18h1v1h-1zM13 18h1v1h-1zM18 18h1v1h-1zM20 18h1v1h-1zM21 18h1v1h-1zM24 18h1v1h-1zM27 18h1v1h-1zM28 18h1v1h-1zM1 19h1v1h-1zM2 19h1v1h-1zM5 19h1v1h-1zM13 19h1v1h-1zM14 19h1v1h-1zM15 19h1v1h-1zM16 19h1v1h-1zM17 19h1v1h-1zM18 19h1v1h-1zM19 19h1v1h-1zM20 19h1v1h-1zM21 19h1v1h-1zM22 19h1v1h-1zM25 19h1v1h-1zM27 19h1v1h-1zM0 20h1v1h-1zM3 20h1v1h-1zM4 20h1v1h-1zM6 20h1v1h-1zM8 20h1v1h-1zM9 20h1v1h-1zM14 20h1v1h-1zM15 20h1v1h-1zM16 20h1v1h-1zM17 20h1v1h-1zM20 20h1v1h-1zM21 20h1v1h-1zM22 20h1v1h-1zM23 20h1v1h-1zM24 20h1v1h-1zM8 21h1v1h-1zM11 21h1v1h-1zM16 21h1v1h-1zM17 21h1v1h-1zM18 21h1v1h-1zM20 21h1v1h-1zM24 21h1v1h-1zM26 21h1v1h-1zM27 21h1v1h-1zM28 21h1v1h-1zM0 22h1v1h-1zM1 22h1v1h-1zM2 22h1v1h-1zM3 22h1v1h-1zM4 22h1v1h-1zM5 22h1v1h-1zM6 22h1v1h-1zM10 22h1v1h-1zM13 22h1v1h-1zM17 22h1v1h-1zM18 22h1v1h-1zM19 22h1v1h-1zM20 22h1v1h-1zM22 22h1v1h-1zM24 22h1v1h-1zM25 22h1v1h-1zM27 22h1v1h-1zM28 22h1v1h-1zM0 23h1v1h-1zM6 23h1v1h-1zM10 23h1v1h-1zM11 23h1v1h-1zM12 23h1v1h-1zM15 23h1v1h-1zM17 23h1v1h-1zM20 23h1v1h-1zM24 23h1v1h-1zM25 23h1v1h-1zM0 24h1v1h-1zM2 24h1v1h-1zM3 24h1v1h-1zM4 24h1v1h-1zM6 24h1v1h-1zM8 24h1v1h-1zM10 24h1v1h-1zM11 24h1v1h-1zM12 24h1v1h-1zM16 24h1v1h-1zM17 24h1v1h-1zM20 24h1v1h-1zM21 24h1v1h-1zM22 24h1v1h-1zM23 24h1v1h-1zM24 24h1v1h-1zM0 25h1v1h-1zM2 25h1v1h-1zM3 25h1v1h-1zM4 25h1v1h-1zM6 25h1v1h-1zM9 25h1v1h-1zM11 25h1v1h-1zM12 25h1v1h-1zM13 25h1v1h-1zM16 25h1v1h-1zM24 25h1v1h-1zM26 25h1v1h-1zM27 25h1v1h-1zM28 25h1v1h-1zM0 26h1v1h-1zM2 26h1v1h-1zM3 26h1v1h-1zM4 26h1v1h-1zM6 26h1v1h-1zM8 26h1v1h-1zM12 26h1v1h-1zM14 26h1v1h-1zM23 26h1v1h-1zM24 26h1v1h-1zM25 26h1v1h-1zM28 26h1v1h-1zM0 27h1v1h-1zM6 27h1v1h-1zM9 27h1v1h-1zM12 27h1v1h-1zM13 27h1v1h-1zM15 27h1v1h-1zM17 27h1v1h-1zM19 27h1v1h-1zM20 27h1v1h-1zM23 27h1v1h-1zM24 27h1v1h-1zM27 27h1v1h-1zM0 28h1v1h-1zM1 28h1v1h-1zM2 28h1v1h-1zM3 28h1v1h-1zM4 28h1v1h-1zM5 28h1v1h-1zM6 28h1v1h-1zM8 28h1v1h-1zM9 28h1v1h-1zM11 28h1v1h-1zM13 28h1v1h-1zM14 28h1v1h-1zM15 28h1v1h-1zM16 28h1v1h-1zM17 28h1v1h-1zM19 28h1v1h-1zM20 28h1v1h-1zM21 28h1v1h-1zM23 28h1v1h-1zM27 28h1v1h-1zM28 28h1v1h-1z" fill="#0F2E4A"/></svg><span style="font-size:30px">' + (end ? '到議會服務查詢議案進度' : '到議會服務查看議案') + '</span></div></div></div>';
  }
  const sec = s.scene === 'secret', u = +s.until;
  const T = sec ? ['秘密會議', 'Confidential Meeting in Progress'] : ['會議休息中', 'The meeting is currently suspended'];
  const mid = sec ? '<div style="' + SERIF + 'font-weight:700;font-size:47px;line-height:1.15">依議事規則舉行秘密會議<br>請靜候機密事項審議完畢</div><div style="margin-top:12px;font-weight:700;font-size:43px">This session is restricted to members only</div>'
    : u ? '<div style="' + SERIF + 'font-weight:700;font-size:47px;line-height:1.3">預計 ' + hm(u) + ' 繼續</div><div class="num" style="font-weight:700;font-size:43px" data-cd="' + u + '" data-pre="剩餘 " data-max="5400" data-end="即將繼續"></div>' : '';
  return '<div class="layer" style="background:#E4E2E0;color:#3D536F"><img src="' + PIC + '" alt="" style="position:absolute;left:1210px;top:90px;width:710px;height:900px">' +
    at(70, 54, 'display:flex;align-items:center;gap:26px', LOGO(78, '#94A1B8', '#5B6E8B', '#4F6283', 16) + '<span style="' + SERIF + 'font-weight:700;font-size:48px;line-height:1.16">三峽校區<br>學生議會</span>') +
    at(58, 278, 'width:1150px', '<h1 style="margin:0;' + SERIF + 'font-weight:700;font-size:102px;line-height:1.3">' + T[0] + '</h1><div style="margin:4px 0 0 7px;font-weight:700;font-size:48px">' + T[1] + '</div>') +
    '<div style="position:absolute;left:65px;bottom:178px;width:1130px">' + mid + '</div>' +
    '<div class="num" style="position:absolute;left:65px;bottom:70px;font-weight:700;font-size:48px" data-dt></div></div>';
}
function mainHTML(s) {
  if (s.scene === 'clear' || s.scene === 'vote') return '';
  if (['waiting', 'break', 'secret', 'end'].indexOf(s.scene) !== -1) return fullHTML(s);
  const side = s.frame ? sideHTML(s) : '';
  if (s.scene === 'mini') return side + '<div class="band">' + footHTML(s) + '</div>';
  const x = s.agenda[s.cur];
  if (!x) return side + '<div class="band">' + footHTML(s) + '</div>';
  const spk = s.speaker ? '<span class="spk"><small>發言</small><b class="srf">' + esc(s.speaker.name) + '</b>' + (s.speaker.unit ? '<small class="u">' + esc(s.speaker.unit) + '</small>' : '') + '</span>' : '';
  const who = x.who ? '提案人　' + shortNames(x.who) : esc(x.cat || '');
  const meta = x.no && (x.id || who) ? '<div class="meta">' + (x.id ? '<b class="num">' + esc(x.id) + '</b>' : '') + '<span>' + who + '</span></div>' : '';
  return side + '<div class="band"><div class="tabs"><span class="tab">' + (x.no ? esc(x.sec + '　' + x.no) : '議程') + '</span>' + spk + '</div>' +
    '<div class="main"><h1 class="ttl srf" data-fit>' + titleHTML(x.title) + '</h1>' + meta + '</div>' + footHTML(s) + '</div>';
}

/* 建立一個舞台。opt.prep(el, s)：先在背景把表決投影幕開在 el；opt.vote(el, ready)：投影幕有內容了就呼叫 ready */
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
    this.el.classList.toggle('framed', !!s.frame);
    const sig = JSON.stringify(Object.assign({}, s, { setup: 0 })); if (sig === this.sig) return; this.sig = sig;
    if (this.opt.prep) this.opt.prep(this.v.querySelector('[data-vb]'), s);
    if (s.scene === 'vote') return this.showVote(s);   // 投影幕載入好才換，避免中間空白
    this.voteOff();
    const h = mainHTML(s).replace(/data-clk>[^<]*/g, 'data-clk>');
    if (h !== this.html) {
      const kind = s.scene + '|' + s.frame + '|' + (s.scene === 'live' ? s.cur : '');
      this.m.innerHTML = h; this.html = h;
      this.m.classList.remove('fade');
      // 進出秘密會議一律瞬間切換，不淡入，免得會場露出來
      if (kind !== this.kind && s.scene !== 'secret' && this.was !== 'secret') { void this.m.offsetWidth; this.m.classList.add('fade'); }
      this.was = s.scene;
      this.kind = kind; this.fit();
    }
    this.tick();
  }
  showVote(s) {
    const b = this.v.querySelector('[data-vb]');
    this.v.querySelector('[data-vf]').innerHTML = footHTML(s);
    this.opt.vote(b, () => { if (this.s.scene === 'vote') { this.v.classList.add('on'); this.was = 'vote'; } });
    this.tick();
  }
  voteOff() { this.v.classList.remove('on'); }
  fit() {
    this.m.querySelectorAll('[data-one]').forEach((h) => { for (let px = +h.dataset.one; px >= 60; px -= 6) { h.style.fontSize = px + 'px'; if (h.scrollWidth <= h.clientWidth + 1) break; } });
    // 發言人名字太長：先縮字到 30px，再不夠先省略單位，最後才省略名字
    const b = this.m.querySelector('.spk b'), u = this.m.querySelector('.spk .u');
    if (b) { if (u) u.style.display = ''; const cut = (x) => x && x.scrollWidth > x.clientWidth + 1;
      for (const px of [42, 38, 34, 30]) { b.style.fontSize = px + 'px'; if (!cut(b) && !cut(u)) break; }
      if (u && (cut(b) || cut(u))) { u.style.display = 'none'; for (const px of [42, 38, 34, 30]) { b.style.fontSize = px + 'px'; if (!cut(b)) break; } } }
    // 案名太長時：先縮成兩行，再縮字
    this.m.querySelectorAll('[data-fit]').forEach((t) => {
      const steps = [[66, 1], [58, 1], [50, 2], [44, 2], [40, 3]];
      t.classList.remove('cut');
      let ok = false;
      for (const [px, n] of steps) { t.style.fontSize = px + 'px'; if (t.scrollHeight <= px * 1.3 * n + 4 && t.scrollWidth <= t.clientWidth + 2) { ok = true; break; } }
      if (!ok) { t.style.webkitLineClamp = steps[steps.length - 1][1]; t.classList.add('cut'); }   // 再長就以「…」結尾，不再縮到看不清楚
    });
  }
  tick() {
    if (!this.s) return; const c = clockText(this.s.sec);
    this.el.querySelectorAll('[data-clk]').forEach((e) => { if (e.textContent !== c) e.textContent = c; });
    const dt = dtText(); this.el.querySelectorAll('[data-dt]').forEach((e) => { if (e.textContent !== dt) e.textContent = dt; });
    this.el.querySelectorAll('[data-cd]').forEach((e) => { const ms = +e.dataset.cd, r = ms - Date.now(), t = r <= 0 ? (e.dataset.end || '') : r > e.dataset.max * 1000 ? '' : e.dataset.pre + left(ms); if (e.textContent !== t) e.textContent = t; });
  }
}
