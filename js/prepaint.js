// Runs before the stylesheet paints: applies the saved theme so the first frame already has the right colours.
try{var p=JSON.parse(localStorage.getItem('logi-prefs')||'{}'),d=document.documentElement;d.dataset.palette=p.palette||'brass';d.dataset.scheme=p.scheme==='light'||p.scheme==='dark'?p.scheme:(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');}catch(e){}
// A page whose scripts did not all come (the browser can let go of the offline copy's worker while it is handing them
// over) would stay empty: it is loaded once more, at the same address. Not again within a minute, so it never goes round.
// → whether it is on its way.
function vdexAgain() {
  try { var k = 'vdex-again', was = +sessionStorage.getItem(k) || 0, now = Date.now(); if (now - was < 60000 && now >= was) return false; sessionStorage.setItem(k, String(now)); } catch (x) { return false; }
  location.reload(); return true;
}
addEventListener('error', function (e) { var t = e.target; if (t && t.tagName === 'SCRIPT' && t.type === 'module') vdexAgain(); }, true);
// A file a team needs (get imports it) did not come: it is asked for once more. A browser may keep the first answer for as
// long as the page lives (Chrome 153 does), so a page that has just started is then loaded again, with the team's link.
function vdexTwice(get, link) {
  return get().catch(function () { return new Promise(function (r) { setTimeout(r, 1000); }).then(get); }).catch(function (e) {
    var was = location.href; if (performance.now() > 60000 || navigator.onLine === false) throw e;
    if (link) history.replaceState(null, '', '#team=' + link.replace(/^.*#team=/, ''));
    if (vdexAgain()) return new Promise(function () {});
    if (link) history.replaceState(null, '', was);
    throw e;
  });
}
