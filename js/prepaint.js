// Runs before the stylesheet paints: applies the saved theme so the first frame already has the right colours.
try{var p=JSON.parse(localStorage.getItem('logi-prefs')||'{}'),d=document.documentElement;d.dataset.palette=p.palette||'brass';d.dataset.scheme=p.scheme==='light'||p.scheme==='dark'?p.scheme:(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');}catch(e){}
// A page whose scripts did not all come (the browser can let go of the offline copy's worker while it is handing them
// over) would stay empty: it is loaded once more, at the same address. Not again within a minute, so it never goes round.
addEventListener('error', function (e) {
  var t = e.target; if (!t || t.tagName !== 'SCRIPT' || t.type !== 'module') return;
  try { var k = 'vdex-again', was = +sessionStorage.getItem(k) || 0, now = Date.now(); if (now - was < 60000 && now >= was) return; sessionStorage.setItem(k, String(now)); } catch (x) { return; }
  location.reload();
}, true);
