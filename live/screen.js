/* 直播畫面頁：只負責顯示，內容全部聽控制頁的 */
if (!window.obsstudio) document.body.classList.add('test');
/* 表決投影幕：會議一開始就在背景開好，按下去才能馬上切過去。
   討論事項、臨時動議時照投影幕原本的速度更新；其他時候放慢（vote.html 本來就有「背景時 10 秒一次」） */
const Proj = {
  f: null, box: null, hot: false, st: 'off', at: 0, cb: null,
  want(box, s) {
    const on = !/^(waiting|end|clear)$/.test(s.scene), a = s.agenda[s.cur] || {}, was = this.hot;
    this.box = box; this.hot = s.scene === 'vote' || (s.scene === 'live' && /討論事項|臨時動議/.test(a.sec));
    if (s.scene !== 'vote') this.cb = null;
    if (!on) { if (this.f) setTimeout(() => { if (this.f && /^(waiting|end|clear)$/.test(stage.s.scene)) { this.f.remove(); this.f = null; this.st = 'off'; } }, 500); }
    else if (!this.f) this.open();
    else if (this.hot && !was) this.kick();
  },
  open() {
    if (this.f) this.f.remove();
    const f = this.f = document.createElement('iframe'); this.st = 'load'; this.at = Date.now();
    f.title = '表決系統投影幕'; f.src = '../vote.html#screen';
    f.addEventListener('load', () => { try { Object.defineProperty(f.contentDocument, 'hidden', { configurable: true, get: () => !Proj.hot }); this.kick(); } catch (e) { /* 設不了就照原本速度更新 */ } });
    this.box.appendChild(f);
  },
  kick() { try { this.f.contentDocument.dispatchEvent(new Event('visibilitychange')); } catch (e) { /* 還沒載入好 */ } },
  look() {
    if (!this.f || this.st === 'ok') return;
    let ok = false; try { const t = this.f.contentDocument.querySelector('#title'); ok = !!(t && t.textContent.trim()); } catch (e) { /* 還沒載入好 */ }
    if (ok) { this.st = 'ok'; if (this.cb) { this.cb(); this.cb = null; } beat(); return; }
    const w = Date.now() - this.at; if (w > 8000 && this.st === 'load') { this.st = 'bad'; beat(); } if (w > 30000) this.open();
  }
};
setInterval(() => Proj.look(), 150);
const stage = new Stage(document.getElementById('host'), {
  prep: (box, s) => Proj.want(box, s),
  vote(box, ready) { if (Proj.st === 'ok') ready(); else Proj.cb = ready; }   // 有內容才換過去；還沒好就先停在原本的畫面
});
const size = () => stage.scale(window.innerWidth);   // 用視窗寬度換算，就算控制頁被縮放，直播畫面也不會跟著變
addEventListener('resize', size); size();
const ch = 'BroadcastChannel' in window ? new BroadcastChannel(CH) : null;
function beat() { if (ch) ch.postMessage({ t: 'beat', v: Proj.st }); }
const show = (s) => stage.render(mergeState(s));
show(loadState());
addEventListener('storage', (e) => { if (e.key === KEY) show(loadState()); });
if (ch) {
  ch.onmessage = (e) => { if (!e.data) return; if (e.data.t === 'state') { show(e.data.s); beat(); } if (e.data.t === 'hello') beat(); };
  setInterval(beat, 2000); beat();
}
