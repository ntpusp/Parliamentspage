/* 直播畫面頁：只負責顯示，內容全部聽控制頁的 */
if (!window.obsstudio) document.body.classList.add('test');
const stage = new Stage(document.getElementById('host'), {
  vote(box, ready) {
    const f = document.createElement('iframe'), t0 = Date.now();
    f.title = '表決系統投影幕'; f.src = '../vote.html#screen'; box.appendChild(f);
    // 等投影幕真的有內容才換過去；最多等 8 秒
    const look = () => {
      if (!f.isConnected) return;
      let ok = false;
      try { const t = f.contentDocument.querySelector('#title'); ok = !!(t && t.textContent.trim()); } catch (e) {}
      if (ok || Date.now() - t0 > 8000) ready(); else setTimeout(look, 150);
    };
    look();
  }
});
const size = () => stage.scale(window.innerWidth);   // 用視窗寬度換算，就算控制頁被縮放，直播畫面也不會跟著變
addEventListener('resize', size); size();
const ch = 'BroadcastChannel' in window ? new BroadcastChannel(CH) : null;
const show = (s) => stage.render(mergeState(s));
show(loadState());
addEventListener('storage', (e) => { if (e.key === KEY) show(loadState()); });
if (ch) {
  ch.onmessage = (e) => { if (!e.data) return; if (e.data.t === 'state') show(e.data.s); if (e.data.t === 'hello') beat(); };
  function beat() { ch.postMessage({ t: 'beat' }); }
  setInterval(beat, 2000); beat();
}
