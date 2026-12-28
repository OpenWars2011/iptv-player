// Erweiterungen des IPTV Players: Ersatz-Streams, schnelles Umschalten, Zurückspulen, Aufnahmen, TV-Guide,
// Suche + Mediatheken, Multiview, Sport-Alarm, Startseite, Weltkarte, Zapping, eigener Sender,
// Aktienkompass Radio, Handy-Fernbedienung und Live-Untertitel.
// Baut auf index.html auf (list, channels, play, epgFor, store, esc, hm …).
window.Plus = (() => {
  const $ = id => document.getElementById(id);
  const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const post = (u, b) => fetch(API + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || d.message || 'Fehler ' + r.status); return d; });
  const get = u => fetch(API + u).then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Fehler ' + r.status); return d; });
  const isExt = ch => /(srf|rts|rsi)\.ch\/play|youtube\.com|youtu\.be|twitch\.tv|dailymotion\.com/i.test(ch.url);
  const isRadio = ch => ch.cat.has('radio');
  const dur = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s % 60).padStart(2, '0'); };
  const byUrl = u => { const c = channels.get(u); return c && c.main || c; };
  const img = (src) => src ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(src)}" alt="" onerror="this.remove()">` : '';

  // ---------- Hinweise ----------
  document.body.appendChild(el('<div id="toasts" aria-live="polite"></div>'));
  function toast(html, buttons = [], ms = 8000){
    const t = el(`<div class="toast"><div>${html}</div></div>`);
    if (buttons.length) {
      const r = el('<div class="row"></div>');
      for (const [label, fn] of buttons) { const b = el('<button class="btn"></button>'); b.textContent = label; b.onclick = () => { t.remove(); fn && fn(); }; r.appendChild(b); }
      t.appendChild(r);
    }
    $('toasts').appendChild(t);
    if (ms) setTimeout(() => t.remove(), ms);
    return t;
  }
  function askNotify(){ try { if (window.Notification && Notification.permission === 'default') Notification.requestPermission(); } catch {} }
  function notify(title, body, buttons){
    toast(`<b>${esc(title)}</b><br>${esc(body)}`, buttons, 45000);
    try { if (window.Notification && Notification.permission === 'granted') { const n = new Notification(title, { body }); n.onclick = () => { window.focus(); if (buttons && buttons[0]) buttons[0][1](); n.close(); }; } } catch {}
  }

  // ---------- Doppelte Sender zusammenfassen + Ersatz-Streams ----------
  const nameKey = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\b(uhd|fhd|hd|sd|4k|hevc|\d{3,4}p)\b/g, ' ').replace(/[^\p{L}\p{N}+]/gu, '');
  // Adressen im Muster server:port/benutzer/passwort/nummer sind fremde Zugänge: nie automatisch als Ersatz nehmen
  const foreign = c => /^https?:\/\/[^/]+(\/live)?\/[^/]+\/[^/]+\/\d+(\.(ts|m3u8))?$/i.test(c.url);
  let good = store.get('goodSrc', {}); // Sender -> zuletzt funktionierende Quelle
  const score = c => (foreign(c) ? -60 : 0) + (favs.has(c.url) ? 100 : 0) + (c.url.startsWith('tv:') ? (store.get('empfang', 'antenne') === 'internet' ? -300 : 300) : isResolved(c) ? 50 : 0) + (checkMap[c.url] === true ? 20 : checkMap[c.url] === false ? -20 : Extra.tag(c) === true ? 10 : Extra.tag(c) === false ? -20 : 0) + (c.logo ? 5 : 0) + (/^https?:\/\/\d+\.\d+\.|\/test_|\/live\/test/.test(c.url) ? -12 : /akamai|mcdn|\.zdf|\.arte|\.orf|\.br\.|cloudfront|amagi|wurl/.test(c.url) ? 6 : 0) + (c.geo ? 0 : 4) + (c.not247 ? -3 : 0) + (c.src.has('Free-TV') ? 3 : 0) + (/1080/.test(c.quality) ? 2 : /720/.test(c.quality) ? 1 : 0);
  function mergeDoubles(all){
    const groups = new Map(), out = [], netz = new Map(), eig = c => c.url.startsWith('tv:'); // Antenne und Internet: „WDR HD Köln“ und „WDR“ sind derselbe Sender
    if (all.some(eig)) for (const c of all) if (!eig(c) && !isRadio(c) && !isExt(c)) for (const cc of ['DE', 'AT', 'CH']) if (c.country.has(cc)) { const u = cc + Umzug.key(c.name), n = nameKey(c.name), o = netz.get(u); if (!o || n.length < o.length) netz.set(u, n); }
    for (const c of all) {
      c.alts = []; c.main = null;
      const k = eig(c) && !isRadio(c) && netz.get([...c.country][0] + Umzug.key(c.name)) || nameKey(c.name);
      if (k.length < 2 || isExt(c) || c.url === 'akr:live') { out.push(c); continue; }
      const kk = k + (isRadio(c) ? '|r' : '') + (c.cat.has('xxx') ? '|x' : '');
      let bucket = groups.get(kk); if (!bucket) groups.set(kk, bucket = []);
      const hit = bucket.filter(g => [...c.country].some(x => g.cc.has(x))), g = hit[0]; // nur zusammenfassen, wenn auch das Land passt
      if (!g) { bucket.push({ items: [c], cc: new Set(c.country) }); continue; }
      g.items.push(c); c.country.forEach(x => g.cc.add(x));
      for (const o of hit.slice(1)) { g.items.push(...o.items); o.cc.forEach(x => g.cc.add(x)); bucket.splice(bucket.indexOf(o), 1); } // dieser Eintrag verbindet zwei Gruppen
    }
    for (const bucket of groups.values()) for (const g of bucket) {
      const items = g.items.sort((a, b) => score(b) - score(a)), m = items[0];
      if (/\S\s+(HD|FHD|UHD|4K)$/.test(m.name)) m.name = m.name.replace(/\s+(HD|FHD|UHD|4K)$/, '');
      m.alts = items.slice(1);
      for (const a of m.alts) {
        a.main = m; a.frem = foreign(a); a.src.forEach(x => m.src.add(x));
        for (const d of ['cat', 'lang', 'country']) { a[d].forEach(x => { if (!/^undefined$/i.test(x)) m[d].add(x); }); if (m[d].size > 1) { m[d].delete('undefined'); m[d].delete('Undefined'); } }
        if (!m.logo) m.logo = a.logo; if (!m.id) m.id = a.id;
        if (favs.has(a.url) && !favs.has(m.url)) favs.add(m.url);
      }
      out.push(m);
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }));
  }
  function sourcesOf(ch){
    const all = [ch, ...(ch.alts || []).filter(a => !foreign(a))]; if (all.length === 1) return all;
    const g = good[ch.url], val = c => (g && g.u === c.url && Date.now() - g.t < 2 * 864e5 ? 200 : 0) + score(c); // was zuletzt lief, 2 Tage lang bevorzugen
    return all.sort((a, b) => val(b) - val(a)).slice(0, 6);
  }
  function badSource(ch){ if (navigator.onLine !== false) for (const s of sourcesOf(ch)) Mehr.lived(s, false, 0); if (good[ch.url]) { delete good[ch.url]; store.set('goodSrc', good); } }

  // ---------- Schnelles Umschalten: nächster und voriger Sender laufen schon warm ----------
  const pre = new Map(); // Adresse -> Hls
  const hlsConfig = () => ({ maxBufferLength: 30, backBufferLength: 90, startFragPrefetch: true, manifestLoadingMaxRetry: 1, manifestLoadingTimeOut: 12000, levelLoadingMaxRetry: 2, fragLoadingMaxRetry: 3 });
  function takePreload(src){ const h = pre.get(src); if (!h) return null; pre.delete(src); h.off(Hls.Events.ERROR, h._e); return h; }
  function preloadNeighbours(){
    if (!current || !window.Hls || !Hls.isSupported() || store.get('preload', true) === false) return;
    const i = filtered.indexOf(current); if (i < 0 || filtered.length < 2) return clearPreload();
    const want = new Set(sb.src ? [sb.src] : []);
    for (const d of [1, -1]) {
      const c = filtered[(i + d + filtered.length) % filtered.length];
      if (!c || c === current || isRadio(c) || isExt(c) || c.url.startsWith('akr:')) continue;
      const w = waysFor(sourcesOf(c)[0], 0, 1)[0]; if (w && !w.native) want.add(w.src);
    }
    for (const [s, h] of pre) if (!want.has(s)) { h.destroy(); pre.delete(s); }
    for (const s of want) if (!pre.has(s)) {
      const h = new Hls(hlsConfig()); h._e = (e, d) => { if (d.fatal) { h.destroy(); if (pre.get(s) === h) pre.delete(s); } };
      h.on(Hls.Events.ERROR, h._e); h.loadSource(s); pre.set(s, h);
    }
  }
  function clearPreload(){ for (const h of pre.values()) h.destroy(); pre.clear(); sb = { src: '', t: 0, ok: false }; }

  // ---------- Kein schwarzes Bild: eine zweite Quelle steht immer bereit ----------
  let sb = { src: '', t: 0, ok: false }; const sbBad = new Map(); // Adresse -> Zeitpunkt des Fehlers
  function dropStandby(){ const h = pre.get(sb.src); if (h) { h.destroy(); pre.delete(sb.src); } sb = { src: '', t: 0, ok: false }; }
  function keepStandby(){
    if (!current || !playing || !hls || ts.on || current.vod || isRadio(current) || video.paused || document.hidden && !document.pictureInPictureElement || store.get('standby', true) === false || !window.Hls || !Hls.isSupported()) return sb.src && dropStandby();
    if (sb.src && pre.has(sb.src) && Date.now() - sb.t < 50000 && sb.ch === current && sb.of === playing) return;
    const L = sourcesOf(current), c = L.filter(s => s !== playing && s.url !== playing.url && checkMap[s.url] !== false && Extra.tag(s) !== false && !isExt(s)).map(s => waysFor(s, 1, L.length)[0]).find(w => w && !w.native && Date.now() - (sbBad.get(w.src) || 0) > 10 * 60000);
    dropStandby(); if (!c) return;
    const s = c.src, h = new Hls({ ...hlsConfig(), startLevel: 0 }), me = sb = { src: s, t: Date.now(), ok: false, ch: current, of: playing };
    h._e = (e, d) => { if (d.fatal) { h.destroy(); if (pre.get(s) === h) pre.delete(s); sbBad.set(s, Date.now()); if (sb === me) sb = { src: '', t: 0, ok: false }; } };
    h.on(Hls.Events.ERROR, h._e); h.on(Hls.Events.LEVEL_LOADED, () => { me.ok = true; }); h.loadSource(s); pre.set(s, h);
  }
  setInterval(keepStandby, 5000);
  const takeStandby = ways => sb.ok && sb.ch === current && pre.has(sb.src) ? ways.findIndex(w => w.src === sb.src) : -1;
  let frame = null;
  function dropFrame(){ if (frame) { frame.remove(); frame = null; } }
  function holdFrame(){ // letztes Bild stehen lassen, bis die neue Quelle läuft
    dropFrame(); if (!video.videoWidth) return; const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
    try { c.getContext('2d').drawImage(video, 0, 0); } catch { return; }
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000;pointer-events:none'; frame = c; document.querySelector('.vwrap').appendChild(c); setTimeout(() => { if (frame === c) dropFrame(); }, 12000);
  }

  // ---------- Zurückspulen (Zwischenspeicher auf der Festplatte) ----------
  const client = Math.random().toString(36).slice(2);
  const ts = { id: null, on: false, secs: 0, src: null, timer: null, pausedAt: 0 };
  const tsBar = el(`<div class="ts" hidden>
    <button class="btn" data-a="b30" title="30 Sekunden zurück">−30 s</button>
    <input type="range" id="tsr" min="0" max="100" value="100" step="1" aria-label="Zurückspulen">
    <button class="btn" data-a="f30" title="30 Sekunden vor">+30 s</button>
    <span class="tt" id="tst"></span><button class="btn lv" data-a="live" title="Zurück zur Live-Sendung">● LIVE</button></div>`);
  document.querySelector('.pinfo h2').after(tsBar);
  const edge = () => { if (hls && hls.levels) { const l = hls.levels[hls.currentLevel >= 0 ? hls.currentLevel : hls.loadLevel]; if (l && l.details) return l.details.edge; } return video.seekable.length ? video.seekable.end(video.seekable.length - 1) : video.currentTime; };
  const behind = () => Math.max(0, edge() - video.currentTime);
  function tsStop(){ clearTimeout(ts.timer); clearInterval(ts.poll); if (ts.id) post(`/ts/${ts.id}/stop`).catch(() => {}); Object.assign(ts, { id: null, on: false, secs: 0, pausedAt: 0 }); tsBar.hidden = true; }
  async function tsStart(src){
    if (ts.id || store.get('timeshift', true) === false || !src || src.vod || isRadio(src) || !/^\/(p|mk|srg|tuner)\?/.test(proxied(src))) return;
    const token = playToken;
    try {
      const d = await post('/ts/start', { path: proxied(src), client });
      if (token !== playToken) return post(`/ts/${d.id}/stop`).catch(() => {});
      ts.id = d.id; ts.src = src; tsBar.hidden = false;
      ts.poll = setInterval(async () => {
        try { const s = await get(`/ts/${ts.id}/state`); ts.secs = s.secs; if (s.ended && !s.secs) { clearInterval(ts.poll); tsBar.hidden = true; } } catch { clearInterval(ts.poll); ts.id = null; if (!ts.on) tsBar.hidden = true; }
        tsPaint();
      }, 4000);
    } catch (e) { console.warn('Zurückspulen:', e.message); }
  }
  let dragging = false;
  function tsPaint(){
    if (tsBar.hidden || dragging) return;
    const b = behind(), max = Math.max(ts.secs, ts.on ? b : 0, 30);
    $('tsr').max = Math.round(max); $('tsr').value = Math.round(max - Math.min(b, max));
    const late = ts.on || b > 25;
    $('tst').textContent = late ? '−' + dur(b) : 'bis ' + dur(max);
    tsBar.querySelector('.lv').classList.toggle('off', late);
  }
  setInterval(tsPaint, 1000);
  function backTo(secs){ // so viele Sekunden hinter live springen
    if (!current) return;
    if (secs < 12) return ts.on ? goLive() : (video.currentTime = Math.max(0, edge() - 8), video.play().catch(() => {}));
    const goal = edge() - secs;
    for (let i = 0; i < video.buffered.length; i++) if (goal >= video.buffered.start(i) && goal <= video.buffered.end(i)) { video.currentTime = goal; return void video.play().catch(() => {}); }
    if (ts.on) { video.currentTime = Math.max(0.1, goal); return void video.play().catch(() => {}); }
    if (!ts.id || ts.secs < 8) return toast('Der Zwischenspeicher füllt sich noch. In ein paar Sekunden geht Zurückspulen.', [], 4000);
    // auf den Zwischenspeicher umschalten
    playToken++; const token = playToken, target = Math.min(secs, Math.max(6, ts.secs - 4));
    if (hls) hls.destroy(); video.onerror = null; ts.on = true;
    hls = new Hls({ maxBufferLength: 40, backBufferLength: 120, liveSyncDuration: target, liveMaxLatencyDuration: 1e6, liveDurationInfinity: true });
    hls.loadSource(API + `/ts/${ts.id}/index.m3u8`); hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
    let tries = 0;
    hls.on(Hls.Events.ERROR, (e, d) => { if (!d.fatal || token !== playToken) return; if (tries++ < 3) { d.type === Hls.ErrorTypes.MEDIA_ERROR ? hls.recoverMediaError() : setTimeout(() => token === playToken && hls && hls.startLoad(), 1500); } else goLive(); });
    video.onplaying = () => { showMsg(''); };
  }
  function goLive(){ const c = current; if (!c) return; if (ts.on) { ts.keep = c; ts.on = false; play(c); } else { video.currentTime = Math.max(0, edge() - 8); video.play().catch(() => {}); } }
  tsBar.onclick = e => { const a = e.target.dataset && e.target.dataset.a; if (a === 'b30') backTo(behind() + 30); if (a === 'f30') backTo(behind() - 30); if (a === 'live') goLive(); };
  $('tsr').oninput = () => { dragging = true; $('tst').textContent = '−' + dur($('tsr').max - $('tsr').value); };
  $('tsr').onchange = () => { dragging = false; backTo($('tsr').max - $('tsr').value); };
  video.addEventListener('pause', () => { ts.pausedAt = Date.now(); ts.pausedBehind = behind(); });
  video.addEventListener('play', () => { // nach einer Pause genau dort weiterschauen
    const p = ts.pausedAt; ts.pausedAt = 0; if (!p || !ts.id || ts.on) return;
    const gone = (Date.now() - p) / 1000; if (gone > 20) backTo(ts.pausedBehind + gone);
  });

  // ---------- Aufnahmen ----------
  let recItems = [], recInfo = {};
  const recBtn = el('<button class="btn" id="prec" title="Diese Sendung aufnehmen"><span class="recdot">●</span> Aufnehmen</button>');
  $('pfav').after(recBtn);
  async function loadRecs(){ try { const d = await get('/rec'); recItems = d.items; recInfo = d; paintRec(); if (view === 'aufnahmen') vAufnahmen(); } catch {} }
  const runningRec = ch => ch && recItems.find(r => r.status === 'laeuft' && r.name === ch.name);
  function paintRec(){ const r = runningRec(current); recBtn.innerHTML = r ? '<span class="recdot">■</span> Aufnahme stoppen' : '<span class="recdot">●</span> Aufnehmen'; recBtn.classList.toggle('on', !!r); recBtn.hidden = !current || current.vod || isRadio(current) || isExt(current) || current.url.startsWith('/'); }
  async function record(ch, e){ // e = Sendung [start, stop, titel …] oder leer = jetzt
    if (!ch || isExt(ch) || isRadio(ch) || ch.vod) return toast('Dieser Sender lässt sich nicht aufnehmen.');
    const now = Date.now(), src = ch === current && playing ? playing : sourcesOf(ch)[0];
    const start = e ? Math.max(now, e[0] - 60000) : now, stop = e ? e[1] + 5 * 60000 : now + 2 * 3600e3;
    try {
      await post('/rec', { path: proxied(src), alt: sourcesOf(ch).filter(s => s !== src && !isExt(s) && s.url !== src.url).sort((a, b) => (checkMap[a.url] === false) - (checkMap[b.url] === false)).slice(0, 4).map(proxied), name: ch.name, logo: ch.logo, title: e ? e[2] : ch.name, sub: e ? e[3] : '', desc: e ? e[4] : '', start, stop });
      toast(start > now + 1000 ? `<b>Aufnahme geplant</b><br>${esc(e[2])}, ${hm(e[0])} auf ${esc(ch.name)}. Der PC muss dann an sein und der Player laufen.` : `<b>Aufnahme läuft</b><br>${esc(e ? e[2] : ch.name)} bis ${hm(stop)}.`, [['Aufnahmen', () => show('aufnahmen')]]);
      loadRecs();
    } catch (x) { toast('Aufnahme nicht möglich: ' + esc(x.message)); }
  }
  recBtn.onclick = () => { const r = runningRec(current); if (r) return post(`/rec/${r.id}/stop`).then(loadRecs).catch(x => toast(esc(x.message))); const p = epgFor(current), now = Date.now(); record(current, p && p.find(e => e[0] <= now && e[1] > now)); };
  setInterval(() => { if (recItems.some(r => r.status === 'laeuft' || r.status === 'geplant') || view === 'aufnahmen') loadRecs(); }, 10000);
  const recOpen = new Set();
  function recList(item){ // mehrere Folgen derselben Sendung kommen in einen Ordner
    const G = new Map(); for (const r of recItems) { const k = r.reihe || r.title; (G.get(k) || G.set(k, []).get(k)).push(r); }
    return [...G].map(([k, L]) => L.length < 2 ? item(L[0]) : `<details class="reihe" data-k="${esc(k)}" ${recOpen.has(k) ? 'open' : ''}><summary>📁 ${esc(k)} <small class="meta">${L.length} Aufnahmen · ${dur(L.reduce((n, r) => n + r.secs, 0))}</small></summary>${L.map(item).join('')}</details>`).join('');
  }
  function vAufnahmen(){
    const S = { geplant: '⏰ geplant', laeuft: '<span class="live">● läuft</span>', fertig: 'fertig', fehler: '⚠ fehlgeschlagen' };
    V.innerHTML = `<h2>Aufnahmen<button class="btn" data-ord>📁 Speicherort</button></h2><p class="hint">Nur für dich privat. Sie bleiben, bis du sie löschst. Neue liegen in <code>${esc(recInfo.dir || '')}</code>. Verschlüsselte und kopiergeschützte Sender werden nicht aufgenommen.</p>
      ${recList(r => `<div class="li" data-id="${r.id}">${r.bild ? `<img class="shot" loading="lazy" src="${API}/rec/${r.id}/bild" alt="">` : img(r.logo)}<div class="x"><b>${esc(r.title)}</b><small>${r.sub && !r.title.includes(r.sub) ? esc(r.sub) + ' · ' : ''}${esc(r.name)} · ${new Date(r.start).toLocaleDateString('de', { weekday: 'short', day: 'numeric', month: 'short' })} ${hm(r.start)}–${hm(r.stop)} · ${S[r.status]}${r.secs ? ' · ' + dur(r.secs) + ' · ' + (r.bytes / 1e9).toFixed(2) + ' GB' : ''}${r.error ? ' · ' + esc(r.error) : ''}${r.hinweis ? ' · ' + esc(r.hinweis) : ''}${r.sucht ? ' · sucht Werbung …' : (r.werbung || []).length ? ` · ✂ ${r.werbung.length === 1 ? '1 Werbeblock wird' : r.werbung.length + ' Werbeblöcke werden'} übersprungen` : ''}</small></div>
        ${r.secs ? '<button class="btn" data-a="play">▶ Ansehen</button>' : ''}${r.status === 'laeuft' ? '<button class="btn" data-a="stop">■ Stopp</button>' : ''}${r.file ? '<button class="btn" data-a="file" title="Als Videodatei speichern, z.B. für VLC">⤓ Datei</button>' : ''}<button class="btn" data-a="delete">🗑</button></div>`) || '<p class="hint">Noch keine Aufnahmen. Klicke im TV-Guide auf eine Sendung oder im Player auf „Aufnehmen“.</p>'}`;
    V.querySelectorAll('details.reihe').forEach(x => { x.ontoggle = () => x.open ? recOpen.add(x.dataset.k) : recOpen.delete(x.dataset.k); });
    Komfort.bilder(recItems, loadRecs);
    V.onclick = e => {
      if (e.target.closest('[data-ord]')) return Komfort.openOrdner();
      const a = e.target.dataset.a, r = a && recItems.find(x => x.id === e.target.closest('.li').dataset.id); if (!r) return;
      if (a === 'play') playVod({ url: `/rec/${r.id}/index.m3u8`, name: r.title, logo: r.logo, from: 'Aufnahme · ' + r.name });
      if (a === 'file') location.href = API + `/rec/${r.id}/datei`;
      if (a === 'stop') post(`/rec/${r.id}/stop`).then(loadRecs);
      if (a === 'delete' && confirm(`„${r.title}“ wirklich löschen? Das lässt sich nicht rückgängig machen.`)) post(`/rec/${r.id}/delete`).then(loadRecs);
    };
  }
  function playVod(v, at){
    const ch = { url: v.url, name: v.name, logo: v.logo || '', id: '', geo: false, not247: false, quality: '', ua: '', ref: '', vod: true, ep: v.text ? [[Date.now(), Date.now() + (v.dur || 0) * 1000, v.name, '', v.text]] : [], country: new Set(), lang: new Set(), cat: new Set(['undefined']), src: new Set([v.from || 'Mediathek']), alts: [] };
    const auto = at === undefined; if (auto) at = Mehr.posOf(v.url);
    play(ch); if (at > 5) video.addEventListener('loadedmetadata', () => { if (current === ch) { video.currentTime = at; if (auto) toast('Weiter bei ' + dur(at) + '.', [['Von Anfang an', () => { if (current === ch) video.currentTime = 0; }]], 7000); } }, { once: true });
  }

  // ---------- Erinnerungen ----------
  let reminders = store.get('reminders', []);
  function remind(ch, e){
    const has = reminders.findIndex(r => r.url === ch.url && r.start === e[0]);
    if (has >= 0) reminders.splice(has, 1); else { reminders.push({ url: ch.url, name: ch.name, title: e[2], start: e[0], stop: e[1] }); askNotify(); }
    store.set('reminders', reminders); toast(has >= 0 ? 'Erinnerung gelöscht.' : `Ich erinnere dich um ${hm(e[0])} an <b>${esc(e[2])}</b>. Der Player muss dafür offen sein.`, [], 5000);
  }
  setInterval(() => {
    const now = Date.now(), due = reminders.filter(r => r.start - 60000 <= now); if (!due.length) return;
    reminders = reminders.filter(r => r.start - 60000 > now); store.set('reminders', reminders);
    for (const r of due) if (r.stop > now) notify(r.title, `Läuft ${r.start > now ? 'gleich' : 'jetzt'} auf ${r.name}`, [['▶ Umschalten', () => { const c = byUrl(r.url); if (c) play(c); }], ['Schließen']]);
  }, 10000);

  // ---------- Fenster zu einer Sendung ----------
  const pd = el('<dialog id="progDlg"></dialog>'); document.body.appendChild(pd);
  pd.onclick = e => { if (e.target === pd) pd.close(); };
  function prog(ch, start){
    const p = ch && epgFor(ch), e = p && p.find(x => x[0] === start); if (!e) return;
    const now = Date.now(), live = e[0] <= now && e[1] > now, past = e[1] <= now, rem = reminders.some(r => r.url === ch.url && r.start === e[0]);
    pd.innerHTML = `${e[5] ? `<img class="pdb" referrerpolicy="no-referrer" src="${esc(e[5])}" alt="" onerror="this.remove()">` : ''}<h3 style="margin:0 0 2px">${esc(e[2])}</h3><p class="meta" style="margin:0 0 10px">${esc(ch.name)} · ${new Date(e[0]).toLocaleDateString('de', { weekday: 'long' })}, ${hm(e[0])} – ${hm(e[1])}${live ? ' · <span class="live">läuft jetzt</span>' : ''}</p>
      ${e[3] ? `<p><b>${esc(e[3])}</b></p>` : ''}<p style="max-height:220px;overflow:auto">${esc(e[4] || '')}</p>
      <div class="row">${past ? '' : `<button class="btn" data-a="play">${live ? '▶ Jetzt ansehen' : '▶ Zum Sender'}</button>${isRadio(ch) || isExt(ch) ? '' : '<button class="btn" data-a="rec"><span class="recdot">●</span> Aufnehmen</button>'}${live ? '' : `<button class="btn" data-a="rem">${rem ? '🔕 Erinnerung löschen' : '⏰ Erinnern'}</button>`}<button class="btn" data-a="mine">＋ Mein Sender</button>`}
      <button class="btn" data-a="serie" title="Jede neue Folge automatisch">📚 Serie</button><button class="btn" data-a="vod">🔎 Mediathek</button><button class="btn" data-a="x">Schließen</button></div><div data-film></div><div data-vod></div><div data-wo></div>`;
    pd.querySelector('.row').onclick = x => { const a = x.target.closest('button') && x.target.closest('button').dataset.a; if (!a) return; pd.close();
      if (a === 'play') play(ch); if (a === 'rec') record(ch, e); if (a === 'rem') remind(ch, e); if (a === 'mine') addMine(ch, e); if (a === 'serie') Mehr.serie(ch, e); if (a === 'vod') { sq = e[2]; show('suche'); } };
    pd.showModal(); if (!isRadio(ch)) Komfort.filmInto(pd.querySelector('[data-film]'), e); if (e[0] <= now) Mehr.vodInto(pd.querySelector('[data-vod]'), ch, e, past); if (e[1] - e[0] > 18 * 60000 && !isRadio(ch)) Extra.woInto(pd.querySelector('[data-wo]'), e[2]);
  }

  // ---------- Ansichten ----------
  const V = el('<section class="view" id="view"></section>'); document.querySelector('.status').before(V);
  const VIEWS = { start: ['🏠 Start', () => vStart()], sender: ['📺 Sender', () => {}], guide: ['🗓 TV-Guide', () => vGuide()], suche: ['🔎 Suche & Mediathek', () => vSuche()], serien: ['📚 Serien', () => Mehr.vSerien()], kino: ['🎞 Gratis-Mediathek', () => Kino.start()], wechsel: ['', () => Kino.vWechsel()], umzug: ['', () => UmzugUI.mal()], filme: ['🍿 Meine Filme', () => Haus.vFilme()], heimat: ['🏡 Heimat', () => Mehr.vHeimat()], welt: ['🌍 Weltkarte', () => vWelt()], mein: ['🎬 Mein Sender', () => vMein()], alarm: ['🏆 Mein Sport', () => vAlarm()], aufnahmen: ['⏺ Aufnahmen', () => { vAufnahmen(); loadRecs(); }] };
  const nav = el(`<nav class="nav">${Object.entries(VIEWS).filter(([, v]) => v[0]).map(([k, v]) => `<button data-v="${k}">${v[0]}</button>`).join('')}<button data-f="zap">🎲 Zapping</button><button data-f="multi">▦ Multiview</button><span class="sp"></span><button data-f="fb">📱 Geräte</button><button data-f="opt">⚙ Optionen</button></nav>`);
  document.querySelector('header').after(nav);
  let view = 'sender', cleanup = null;
  function show(v){
    if (!VIEWS[v]) return;
    if (cleanup) { cleanup(); cleanup = null; }
    if ($('filmTipp')) $('filmTipp').remove(); view = v; document.body.dataset.view = v; V.onclick = null; V.innerHTML = '';
    nav.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    VIEWS[v][1]();
  }
  nav.onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.v) show(b.dataset.v); else ({ zap: openZap, multi: openMulti, fb: () => Haus.open(), opt: openOpts })[b.dataset.f](); };
  $('q').placeholder = 'Sender, Sendungen, Mediathek suchen…';
  $('q').addEventListener('input', () => { if (view !== 'sender' && view !== 'suche') { sq = $('q').value; show('suche'); $('q').focus(); } else if (view === 'suche') { sq = $('q').value; if ($('sq')) $('sq').value = sq; runSearch(); } else filmTipp(); });
  // In der Senderliste filtert das Feld nur Sender: Weg zur Film-Suche anbieten
  function filmTipp(){ let b = $('filmTipp'); const t = $('q').value.trim(); if (t.length < 3) return b && b.remove(); if (!b) { b = el('<button id="filmTipp" class="btn"></button>'); b.onclick = () => { sq = $('q').value.trim(); b.remove(); state.q = ''; show('suche'); }; document.querySelector('.status').before(b); } b.textContent = `🎬 Filme, Serien und Sendungen zu „${t}“ suchen`; }
  $('q').addEventListener('keydown', e => { if (e.key === 'Enter') { sq = $('q').value.trim(); state.q = ''; show('suche'); } });
  nav.querySelector('[data-v=sender]').addEventListener('click', () => { if (state.q !== $('q').value.trim()) { state.q = $('q').value.trim(); refresh(); } });

  // Länder, deren Programm standardmäßig geladen wird
  function homeCountries(){
    const n = {}; for (const u of favs) { const c = byUrl(u); if (c) c.country.forEach(x => { if (/^[A-Z]{2}$/.test(x)) n[x] = (n[x] || 0) + 1; }); }
    const top = Object.keys(n).sort((a, b) => n[b] - n[a]).slice(0, 3);
    return [...new Set([...state.country.filter(c => /^[A-Z]{2}$/.test(c)), ...top, 'DE', 'CH', 'AT', 'HU'])].slice(0, 5);
  }
  const RANK = ['das erste', 'zdf', '3sat', 'arte', 'orf 1', 'orf 2', 'orf iii', 'srf 1', 'srf zwei', 'srf info', 'm1', 'm2', 'm4 sport', 'm5', 'duna', 'duna world', 'zdfneo', 'zdfinfo', 'one', 'wdr', 'ndr', 'swr', 'br', 'mdr', 'rbb', 'hr', 'phoenix', 'tagesschau24', 'kika', 'aktienkompass tv', 'servustv', 'welt', 'n-tv', 'ard alpha', 'dw', 'euronews', 'red bull tv', 'sport1'];
  const rankOf = c => { if (favs.has(c.url)) return -1; if (foreign(c)) return 900; if (light(c) === 'r') return 800; const n = c.name.toLowerCase().replace(/\(.*?\)/g, '').replace(/\bhd\b/g, '').trim(); let i = RANK.indexOf(n); if (i < 0) i = RANK.findIndex(r => r.length > 2 && n.startsWith(r + ' ')); return i < 0 ? (checkMap[c.url] === false ? 999 : 500) : n.length > RANK[i].length ? 200 + i : i; };
  const nowOf = ch => { const p = epgFor(ch), n = Date.now(); return p && p.find(e => e[0] <= n && e[1] > n); };
  const allowed = c => !(state.hideXXX && c.cat.has('xxx')) && !(state.hideGeo && c.geo);

  // Bezahlsender, die in den öffentlichen Listen auftauchen: nicht von selbst vorschlagen
  const PAYTV = /eurosport|dazn|\bsky\b(?! news)|canal ?\+|movistar|\bhbo\b|\bbein\b|digi sport|arena ?[45]|match ?4|spíler|sport ?[12] hungary|nova sport|\baxn\b|cinemax|tnt sports|viaplay|zee one|animal planet|discovery|national geographic|nat geo/i;

  // ---------- Startseite ----------
  let history_ = store.get('history', []), sportNow = [];
  const tile = (ch, sub) => Mehr.tile(ch, sub);
  let heroStop = null;
  function vStart(){ if (!list.length || !window.Mehr) { V.innerHTML = '<div class="loading">Lade Sender…</div>'; return; } Mehr.start(); }
  const ymd = d => d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  const PRIO = ['uefa.champions', 'uefa.europa', 'ger.1', 'eng.1', 'esp.1', 'ita.1', 'fra.1', 'sui.1', 'hun.1', 'aut.1', 'uefa.', 'fifa.', 'ger.2', 'ger.', 'sui.'];
  const teamOf = t => (t.team && (t.team.shortDisplayName || t.team.displayName)) || (t.athlete && t.athlete.displayName) || '?';
  const scoreOf = t => t.score && typeof t.score === 'object' ? t.score.displayValue : (t.score ?? '');
  const evState = e => { const s = e.status || (e.competitions && e.competitions[0] && e.competitions[0].status); return s && s.type ? s.type.state : 'pre'; };
  function sportHtml(){
    return sportNow.map(({ e, L }) => { const c = e.competitions[0], s = evState(e), t = [...c.competitors].sort((a, b) => a.homeAway === 'home' ? -1 : 1), st = e.status || c.status;
      return `<div class="game" data-href="/sport"><small>${esc(L.name)}</small>${t.map(x => `<div class="l"><span>${esc(teamOf(x))}</span><b>${s === 'pre' ? '' : esc(scoreOf(x))}</b></div>`).join('')}<small class="${s === 'in' ? 'live' : ''}">${s === 'in' ? '● ' + esc(st.displayClock || 'live') : s === 'post' ? 'Ende' : hm(e.date)}</small></div>`; }).join('') || '<small class="meta">Lade Spiele…</small>';
  }
  async function loadSportRow(){
    try {
      const d = await get('/sport-all?s=soccer&d=' + ymd(new Date())), pr = L => { const i = PRIO.findIndex(p => L.slug.startsWith(p)); return i < 0 ? 99 : i; };
      const o = { in: 0, pre: 1, post: 2 };
      sportNow = d.leagues.flatMap(L => (L.events || []).filter(e => e.competitions && e.competitions[0] && (e.competitions[0].competitors || []).length === 2).map(e => ({ e, L }))).sort((a, b) => (pr(a.L) - pr(b.L)) || o[evState(a.e)] - o[evState(b.e)]).slice(0, 24);
      const r = $('spRow'); if (r) r.innerHTML = sportNow.length ? sportHtml() : '<small class="meta">Heute keine Spiele gefunden.</small>';
    } catch { const r = $('spRow'); if (r) r.innerHTML = '<small class="meta">Sportdaten gerade nicht erreichbar.</small>'; }
  }

  // ---------- TV-Guide ----------
  const PX = 4; let gq = '', gqT, gOb = null, gCountry = store.get('guideCountry', ''), gAt = null;
  function vGuide(){
    const cc = [...new Set(list.flatMap(c => [...c.country]))].filter(c => /^[A-Z]{2}$/.test(c)).sort((a, b) => countryLabel(a).localeCompare(countryLabel(b), 'de'));
    if (!gCountry) gCountry = favs.size > 3 ? 'FAV' : homeCountries()[0];
    V.innerHTML = `<div class="gbar"><input class="search" id="gs" type="search" placeholder="Sender suchen, z.B. ZDF" autocomplete="off" aria-label="Sender im TV-Guide suchen"><select id="gc" aria-label="Land"><option value="FAV">★ Meine Favoriten</option>${cc.map(c => `<option value="${c}">${flag(c)} ${esc(countryLabel(c))}</option>`).join('')}</select>
      <button class="btn" data-t="alt" title="Vergangene Sendungen anklicken: der Player sucht sie in der Mediathek">⟲ Verpasst</button><button class="btn" data-t="now">Jetzt</button><button class="btn" data-t="20:15">Heute 20:15</button><button class="btn" data-t="22:00">22:00</button><button class="btn" data-t="m">Morgen früh</button><span class="meta" id="gi"></span></div><div class="gwrap" id="gw"></div>`;
    $('gs').value = gq; $('gs').oninput = () => { clearTimeout(gqT); gqT = setTimeout(() => { gq = $('gs') ? $('gs').value.trim() : ''; const w = $('gw'); if (w) w.scrollTop = 0; paintGuide(); }, 200); }; $('gs').onkeydown = e => { if (e.key === 'Enter') { const r = document.querySelector('#gw .grow'), c = r && byUrl(r.dataset.u); if (c && $('gs').value.trim()) play(c); } };
    $('gc').value = gCountry; $('gc').onchange = () => { gCountry = $('gc').value; store.set('guideCountry', gCountry); gAt = null; paintGuide(); };
    V.querySelector('.gbar').onclick = e => { const t = e.target.dataset.t; if (!t) return; const d = new Date(); if (t === 'alt') d.setHours(d.getHours() - 4); else if (t === 'm') { d.setDate(d.getDate() + 1); d.setHours(6, 0, 0, 0); } else if (t !== 'now') { const [h, m] = t.split(':'); d.setHours(h, m, 0, 0); } gAt = t === 'now' ? null : +d; scrollGuide(); };
    paintGuide();
  }
  // Sender im Guide suchen: genaue Namen zuerst, dann Sender aus dem gewählten Land, dann der Rest
  function guideSuche(q){ const k = norm(q).trim(); if (!k) return null; const hier = gCountry === 'FAV' ? homeCountries() : [gCountry];
    return list.filter(c => allowed(c) && !isRadio(c) && !isExt(c) && norm(c.name).includes(k)).map(c => { const n = norm(c.name).trim(); return [(n === k ? -4000 : n.startsWith(k) ? -1500 : 0) - (hier.some(h => c.country.has(h)) ? 1200 : 0) - ((epgFor(c) || []).length ? 900 : 0) + rankOf(c), c]; }).sort((a, b) => a[0] - b[0]).slice(0, 80).map(x => x[1]); }
  const gStart = () => { const d = new Date(Date.now() - 12 * 3600e3); d.setMinutes(0, 0, 0); return +d; }; // 12 Stunden zurück für verpasste Sendungen
  function scrollGuide(){ const w = $('gw'); if (w) w.scrollLeft = Math.max(0, ((gAt || Date.now() - 20 * 60000) - gStart()) / 60000 * PX - 10); }
  function paintGuide(){
    const w = $('gw'); if (!w) return;
    const such = gq && guideSuche(gq); if (gOb) { gOb.disconnect(); gOb = null; }
    loadEpgFor(such ? [...new Set(such.slice(0, 12).map(c => [...c.country].find(x => /^[A-Z]{2}$/.test(x))).filter(Boolean))].slice(0, 4) : gCountry === 'FAV' ? homeCountries() : ['International', gCountry]);
    const chs = such || (gCountry === 'FAV' ? [...favs].map(byUrl).filter(Boolean).filter((c, i, a) => a.indexOf(c) === i) : list.filter(c => c.country.has(gCountry) && allowed(c))).filter(c => (epgFor(c) || []).length).map(c => [rankOf(c), c]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    const code = gCountry === 'FAV' ? homeCountries()[0] : gCountry, busy = epg[code] instanceof Promise;
    $('gi').textContent = such ? (chs.length ? `${chs.length} Sender gefunden, aus allen Ländern` : '') : chs.length ? `${chs.length} Sender mit Programm${busy ? ' · lädt noch…' : ''}` : '';
    if (!chs.length) { w.innerHTML = `<div class="loading">${such ? `Kein Sender heisst „${esc(gq)}“. Sendungen und Filme findest du unter „Suche & Mediathek“.` : busy || !list.length ? 'Lade TV-Programm… (beim ersten Mal bis zu einer Minute)' : gCountry === 'FAV' ? 'Für deine Favoriten gibt es kein Programm. Wähle oben ein Land.' : 'Für dieses Land gibt es kein TV-Programm.'}</div>`; return; }
    const t0 = gStart(), t1 = t0 + 38 * 3600e3, now = Date.now(), left = w.scrollLeft;
    let head = ''; for (let t = t0; t < t1; t += 1800e3) head += `<span style="left:${150 + (t - t0) / 60000 * PX}px">${hm(t)}</span>`;
    const W = 150 + (t1 - t0) / 60000 * PX;
    const rows = chs.slice(0, 200).map(ch => `<div class="grow" data-u="${esc(ch.url)}"></div>`).join('');
    w.innerHTML = `<div class="gtab" style="width:${W}px"><div class="ghead">${head}</div>${rows}<div class="gnow" style="left:${150 + (now - t0) / 60000 * PX}px"></div></div>`;
    // Zeilen erst füllen, wenn sie sichtbar werden
    const ob = new IntersectionObserver(es => { for (const x of es) if (x.isIntersecting) { ob.unobserve(x.target); fill(x.target); } }, { root: w, rootMargin: '300px' });
    const leer = ch => `<button class="gp now leer" data-play><b>▶ ${esc(ch.name)} ansehen</b><small>${[...ch.country].some(c => epg[c] instanceof Promise) ? 'Programm lädt …' : 'Für diesen Sender gibt es kein Programm'}</small></button>`;
    const fill = r => { const ch = byUrl(r.dataset.u); r.innerHTML = `<div class="gch">${Mehr.lamp(ch)}${img(ch.logo)}<span>${esc(ch.name)}</span></div>` + (epgFor(ch) || []).filter(e => e[1] > t0 && e[0] < t1).map(e => { const a = Math.max(e[0], t0), b = Math.min(e[1], t1); return `<button class="gp${e[0] <= now && e[1] > now ? ' now' : e[1] <= now ? ' past' : ''}" data-s="${e[0]}" title="${esc(e[2])}" style="left:${150 + (a - t0) / 60000 * PX}px;width:${Math.max(6, (b - a) / 60000 * PX - 2)}px"><b>${esc(e[2])}</b><small>${hm(e[0])}</small></button>`; }).join('') + ((epgFor(ch) || []).length ? '' : leer(ch)); r.classList.toggle('ohne', !(epgFor(ch) || []).length); };
    w.querySelectorAll('.grow').forEach((r, i) => i < 14 ? fill(r) : ob.observe(r)); // die ersten sofort, damit nichts leer aufblitzt
    w.onclick = e => { const r = e.target.closest('.grow'); if (!r) return; const ch = byUrl(r.dataset.u), p = e.target.closest('.gp'); if (p && p.dataset.s) prog(ch, +p.dataset.s); else if (p || e.target.closest('.gch')) play(ch); };
    if (left) w.scrollLeft = left; else scrollGuide();
    gOb = ob; cleanup = () => ob.disconnect();
  }

  // ---------- Suche über alles + Mediatheken ----------
  let sq = '', sT, tiT, sN = 0, mItems = [];
  const mCh = ['', 'ARD', 'ZDF', 'ARTE.DE', '3Sat', 'SRF', 'ORF', 'KiKA', 'PHOENIX', 'WDR', 'NDR', 'BR', 'SWR', 'MDR', 'DW']; let mc = '';
  function vSuche(){
    V.innerHTML = `<div class="gbar"><input class="search" id="sq" placeholder="Film, Serie, Sendung oder Sender, z.B. Titanic" autocomplete="off"><select id="mc" title="Mediathek">${mCh.map(c => `<option value="${c}">${c || 'Alle Mediatheken'}</option>`).join('')}</select></div><div id="sr"></div>`;
    $('sq').value = sq; $('mc').value = mc; $('sq').oninput = () => { sq = $('sq').value; clearTimeout(sT); sT = setTimeout(runSearch, 350); }; $('mc').onchange = () => { mc = $('mc').value; runSearch(); };
    if (innerWidth > 820) $('sq').focus();
    loadEpgFor(homeCountries()); runSearch();
  }
  function findProg(q, max = 60){
    q = q.toLowerCase(); const now = Date.now(), out = [], seen = new Set(); if (q.length < 2) return out;
    for (const ch of list) { if (!allowed(ch)) continue; const p = epgFor(ch); if (!p || !p.length) continue;
      for (const e of p) if (e[1] > now && (e[2] + ' ' + (e[3] || '')).toLowerCase().includes(q)) { const k = e[0] + e[2]; if (seen.has(k + nameKey(ch.name))) continue; seen.add(k + nameKey(ch.name)); out.push({ ch, e, r: rankOf(ch) }); } }
    return out.sort((a, b) => (a.r >= 500) - (b.r >= 500) || a.e[0] - b.e[0]).slice(0, max).sort((a, b) => a.e[0] - b.e[0]);
  }
  const findCh = (q, max = 30) => { q = q.toLowerCase(); return q ? list.filter(c => allowed(c) && c.name.toLowerCase().includes(q)).sort((a, b) => (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || rankOf(a) - rankOf(b)).slice(0, max) : []; };
  async function runSearch(){
    const box = $('sr'); if (!box) return; const q = sq.trim(), n = ++sN;
    const chs = findCh(q, 18), pr = findProg(q), rc = q ? recItems.filter(r => r.secs && (r.title + r.name).toLowerCase().includes(q.toLowerCase())) : [];
    const loading = homeCountries().some(c => epg[c] instanceof Promise);
    const alt = $('tiR'); if (alt) alt.remove(); // Film-Karte stehen lassen, bis die neue da ist
    box.innerHTML = (chs.length ? `<h2>Sender</h2><div class="rowx">${chs.map(c => tile(c)).join('')}</div>` : '')
      + (q ? `<h2>Im TV-Programm${loading ? ' <small class="meta">lädt noch…</small>' : ''}</h2>` + (pr.map(({ ch, e }) => `<div class="li" data-u="${esc(ch.url)}" data-s="${e[0]}" style="cursor:pointer">${img(ch.logo)}<div class="x"><b>${esc(e[2])}</b><small>${e[0] <= Date.now() ? '<span class="live">läuft jetzt</span>' : new Date(e[0]).toLocaleDateString('de', { weekday: 'short' }) + ' ' + hm(e[0])} · ${esc(ch.name)}${e[3] ? ' · ' + esc(e[3]) : ''}</small></div><button class="btn">Mehr</button></div>`).join('') || '<p class="hint">Keine passende Sendung bis morgen gefunden.</p>') : '')
      + (rc.length ? '<h2>Aufnahmen</h2>' + rc.map(r => `<div class="li"><div class="x"><b>${esc(r.title)}</b><small>${esc(r.name)}</small></div><button class="btn" data-rec="${r.id}">▶</button></div>`).join('') : '')
      + `<h2>Mediathek${q ? `<a class="btn" style="text-decoration:none" target="_blank" rel="noopener" href="https://mediaklikk.hu/talalati-lista/?search=${encodeURIComponent(q)}">Auch auf MediaKlikk suchen ↗</a>` : ' <small class="meta">neueste Sendungen</small>'}</h2><div id="mr"><p class="hint">Suche…</p></div><div id="woR"></div>`;
    const ti = alt || el('<div id="tiR"></div>'); box.prepend(ti); clearTimeout(tiT); if (q.length < 3 || (ti.dataset.q && !q.startsWith(ti.dataset.q) && !ti.dataset.q.startsWith(q))) { ti.innerHTML = ''; ti.dataset.q = ''; } if (q.length > 2 && ti.dataset.q !== q) tiT = setTimeout(async () => { ti.dataset.q = q; if (!await Komfort.titelInto(ti, q) && n === sN) Extra.woInto($('woR'), q, true); }, 800);
    box.onclick = e => { if (e.target.closest('#tiR')) return; const m = e.target.closest('[data-m]'), r = e.target.closest('[data-rec]'), l = e.target.closest('.li[data-u]'), t = e.target.closest('.tile[data-u]');
      if (m) { if (e.target.closest('[data-mine]')) return addMineVod(mItems[+m.dataset.m]); if (!e.target.closest('a')) playMedia(mItems[+m.dataset.m]); }
      else if (r) { const x = recItems.find(y => y.id === r.dataset.rec); playVod({ url: `/rec/${x.id}/index.m3u8`, name: x.title, from: 'Aufnahme' }); }
      else if (l) prog(byUrl(l.dataset.u), +l.dataset.s); else if (t) play(byUrl(t.dataset.u)); };
    try {
      const d = await get('/mediathek?q=' + encodeURIComponent(q) + '&ch=' + encodeURIComponent(mc)); if (n !== sN || !$('mr')) return; mItems = d.items;
      $('mr').innerHTML = mItems.map((x, i) => `<div class="li" data-m="${i}" style="cursor:pointer"><div class="x"><b>${esc(x.title)}</b><small>${esc(x.ch)} · ${esc(x.topic)} · ${new Date(x.t).toLocaleDateString('de')} · ${Math.round(x.dur / 60)} Min.</small><small style="display:block">${esc(x.text.slice(0, 140))}</small></div><button class="btn">▶</button><button class="btn" data-mine title="In meinen eigenen Sender">＋</button>${Haus.merkKnopf(x)}</div>`).join('') || '<p class="hint">Nichts gefunden.</p>';
    } catch (e) { if (n === sN && $('mr')) $('mr').innerHTML = `<p class="hint">Mediathek: ${esc(e.message)}</p>`; }
  }
  function playMedia(x){ playVod({ url: x.url, name: x.title, text: x.text, dur: x.dur, from: `Mediathek ${x.ch} · ${x.topic}` }); }

  // ---------- Kleiner Zusatz-Player (Vorschau, Multiview, Zapping, Weltkarte) ----------
  function mini(v, ch, { onPlay, onFail, sound = false, timeout = 9000 } = {}){
    let h = null, dead = false, k = 0, tm; const srcs = sourcesOf(ch).filter(c => !isExt(c) && !c.url.startsWith('akr:')).slice(0, 4);
    v.muted = !sound; v.playsInline = true;
    const kill = () => { clearTimeout(tm); if (h) { h.destroy(); h = null; } v.onplaying = v.onerror = null; v.removeAttribute('src'); v.load(); };
    const next = () => {
      if (dead) return; kill(); const s = srcs[k++]; if (!s) return onFail && onFail();
      tm = setTimeout(next, timeout);
      v.onplaying = () => { clearTimeout(tm); onPlay && onPlay(s); };
      const native = () => { v.onerror = next; v.src = API + proxied(s); v.play().catch(() => {}); };
      if (isRadio(s) || !window.Hls || !Hls.isSupported()) return native();
      h = new Hls({ capLevelToPlayerSize: true, maxBufferLength: 12, startFragPrefetch: true, manifestLoadingTimeOut: Math.max(8000, timeout - 4000), manifestLoadingMaxRetry: timeout > 15000 ? 1 : 0 });
      h.on(Hls.Events.MANIFEST_PARSED, () => v.play().catch(() => {}));
      let rec = 0; h.on(Hls.Events.ERROR, (e, d) => { if (!d.fatal || dead) return; if (d.type === Hls.ErrorTypes.MEDIA_ERROR && rec++ < 2) return h.recoverMediaError(); next(); });
      h.loadSource(API + proxied(s)); h.attachMedia(v);
    };
    next();
    return { destroy(){ dead = true; kill(); } };
  }
  // Sender auswählen (für Multiview und Mein Sender)
  function pick(cb, title = 'Sender wählen'){
    const d = el(`<dialog><h3 style="margin-top:0">${title}</h3><input placeholder="Sender suchen…" autocomplete="off"><div style="max-height:50vh;overflow:auto"></div><div class="row" style="justify-content:flex-end;margin-top:8px"><button class="btn">Abbrechen</button></div></dialog>`);
    document.body.appendChild(d); const inp = d.querySelector('input'), box = d.querySelector('div');
    const paint = () => { const q = inp.value.trim(), L = (q ? findCh(q, 40) : [...[...favs].map(byUrl).filter(Boolean), ...list.filter(c => rankOf(c) < 60 && rankOf(c) >= 0).sort((a, b) => rankOf(a) - rankOf(b))]).filter((c, i, a) => a.indexOf(c) === i && !isExt(c) && !c.url.startsWith('akr:')).slice(0, 40);
      box.innerHTML = L.map(c => `<div class="g" data-u="${esc(c.url)}"><span>${[...c.country].slice(0, 1).map(flag).join('')} ${esc(c.name)}</span><span class="c">${esc((nowOf(c) || [])[2] || '')}</span></div>`).join('') || '<p class="meta">Nichts gefunden.</p>'; };
    inp.oninput = paint; paint(); d.onclose = () => d.remove(); d.querySelector('button').onclick = () => d.close();
    box.onclick = e => { const g = e.target.closest('[data-u]'); if (g) { d.close(); cb(byUrl(g.dataset.u)); } };
    d.showModal();
  }
  let resume = null;
  function parkMain(){ resume = current && !current.vod && !current.url.startsWith('/') ? current : null; if (current) $('pclose').click(); if (heroStop) { cleanup && cleanup(); cleanup = null; } clearPreload(); }

  // ---------- Multiview ----------
  function openMulti(){
    const first = current; parkMain();
    let n = store.get('multiN', 4), urls = store.get('multi', []); if (first && !urls.includes(first.url) && !isRadio(first) && !isExt(first)) urls[0] = first.url;
    const F = el('<div class="full" id="multi"><div class="top"><b>▦ Multiview</b><button class="btn" data-n="2">2</button><button class="btn" data-n="3">3</button><button class="btn" data-n="4">4</button><span class="meta">Klick auf ein Bild = Ton. Doppelklick = Vollbild.</span><span style="flex:1"></span><button class="btn" data-x>✕ Schließen</button></div><div class="mv"></div></div>');
    document.body.appendChild(F); const G = F.querySelector('.mv'), cells = []; let snd = 0;
    const setSnd = i => { snd = i; cells.forEach((c, k) => { c.v.muted = k !== i; c.d.classList.toggle('snd', k === i); }); };
    const start = i => {
      const c = cells[i], ch = urls[i] && byUrl(urls[i]); if (c.m) c.m.destroy(); c.m = null;
      c.d.querySelector('.ms').innerHTML = ch ? 'Lade ' + esc(ch.name) + '…' : '<button class="btn" data-pick>＋ Sender wählen</button>'; c.d.querySelector('.ms').hidden = false; c.d.querySelector('.cap').hidden = !ch;
      if (!ch) return; c.d.querySelector('.cap span').textContent = ch.name;
      c.m = mini(c.v, ch, { sound: i === snd, timeout: 20000, onPlay: () => { c.d.querySelector('.ms').hidden = true; }, onFail: () => { c.d.querySelector('.ms').innerHTML = esc(ch.name) + ' läuft gerade nicht.<br><button class="btn" data-pick>Anderer Sender</button>'; } });
    };
    const build = () => {
      cells.forEach(c => c.m && c.m.destroy()); cells.length = 0; G.innerHTML = ''; G.classList.toggle('two', n === 2); if (snd >= n) snd = 0;
      F.querySelectorAll('[data-n]').forEach(b => b.classList.toggle('on', +b.dataset.n === n));
      for (let i = 0; i < n; i++) {
        const d = el('<div class="mt"><video playsinline></video><div class="cap"><span></span><button class="btn" data-pick>Wechseln</button><button class="btn" data-del>✕</button></div><div class="ms"></div></div>'); if (n === 3 && i === 0) d.style.gridColumn = '1/-1';
        G.appendChild(d); cells.push({ d, v: d.querySelector('video'), m: null });
        d.onclick = e => { if (e.target.closest('[data-pick]')) pick(c => { urls[i] = c.url; store.set('multi', urls); start(i); }); else if (e.target.closest('[data-del]')) { urls[i] = null; store.set('multi', urls); start(i); } else setSnd(i); };
        d.ondblclick = () => document.fullscreenElement ? document.exitFullscreen() : d.requestFullscreen && d.requestFullscreen();
        start(i);
      }
      setSnd(snd);
    };
    const close = () => { cells.forEach(c => c.m && c.m.destroy()); F.remove(); if (resume) play(resume); };
    F.querySelector('.top').onclick = e => { if (e.target.dataset.n) { n = +e.target.dataset.n; store.set('multiN', n); build(); } if ('x' in e.target.dataset) close(); };
    F._close = close; store.set('multi', urls); build();
  }

  // ---------- Zapping-Modus: wischen = nächster Sender, lernt deinen Geschmack ----------
  const taste = store.get('taste', {}); // "cat:sports" -> Punkte
  const tagsOf = ch => [...[...ch.cat].filter(c => c !== 'undefined').map(c => 'cat:' + c), ...[...ch.country].slice(0, 3).map(c => 'cc:' + c), ...[...ch.lang].slice(0, 2).map(l => 'lang:' + l)];
  function learn(ch, pts){ if (!ch || !ch.cat) return; for (const t of tagsOf(ch)) taste[t] = Math.max(-12, Math.min(40, (taste[t] || 0) * .985 + pts)); store.set('taste', taste); }
  const like = ch => { const t = tagsOf(ch); return t.length ? t.reduce((n, x) => n + (taste[x] || 0), 0) / t.length : 0; };
  function openZap(){
    parkMain();
    const F = el(`<div class="full" id="zapv"><div class="zap"><video playsinline></video><video playsinline></video><div class="zload">Lade…</div><div class="zinfo"><h3></h3><p></p></div>
      <div class="zbtn"><button data-a="up" title="Zurück" aria-label="Voriger Sender">▲</button><button data-a="fav" title="Favorit" aria-label="Favorit">★</button><button data-a="no" title="Weniger davon" aria-label="Weniger davon">👎</button><button data-a="open" title="Im Player öffnen" aria-label="Im Player öffnen">⤢</button><button data-a="down" title="Nächster" aria-label="Nächster Sender">▼</button><button data-a="x" title="Schließen" aria-label="Schließen">✕</button></div></div></div>`);
    document.body.appendChild(F); const Z = F.querySelector('.zap'), vs = [...F.querySelectorAll('video')], seen = new Set(), past = []; let slot = 0, cur = null, nx = null, since = 0, closed = false;
    const langs = new Set(homeCountries()), pool = list.filter(c => !isRadio(c) && !isExt(c) && allowed(c) && !c.geo && checkMap[c.url] !== false && !c.cat.has('xxx') && !c.url.startsWith('akr:') && !PAYTV.test(c.name));
    const choose = () => { // meistens nach Geschmack, manchmal etwas Neues
      let best = null, bs = -1e9; const wild = Math.random() < .2;
      for (let i = 0; i < 60; i++) { const c = pool[Math.floor(Math.random() * pool.length)]; if (!c || seen.has(c.url)) continue; const s = (wild ? 0 : like(c)) + ([...c.country].some(x => langs.has(x)) ? 5 : 0) + (checkMap[c.url] ? 5 : 0) + (c.not247 ? -4 : 0) + (rankOf(c) < 100 ? 4 : 0) + Math.random() * 8; if (s > bs) { bs = s; best = c; } }
      if (best) seen.add(best.url); return best;
    };
    const prepare = () => { if (closed) return; const c = choose(); if (!c) return; const v = vs[1 - slot], me = { ch: c, ok: false, v }; nx = me; v.style.transform = 'translateY(100%)'; me.m = mini(v, c, { timeout: 7000, onPlay: () => { me.ok = true; if (nx === me) v.pause(); if (cur === me) paint(); }, onFail: () => { me.m.destroy(); if (nx === me) prepare(); else if (cur === me) go(1, true); } }); };
    const paint = () => { const e = nowOf(cur.ch); Z.querySelector('h3').textContent = cur.ch.name; Z.querySelector('.zinfo p').textContent = [e && e[2], [...cur.ch.country].map(c => flag(c) + ' ' + countryLabel(c)).slice(0, 2).join(', '), [...cur.ch.cat].filter(c => c !== 'undefined').map(catLabel).join(', ')].filter(Boolean).join(' · '); Z.querySelector('.zload').hidden = Z.querySelector('.zload').style.display = cur.ok ? 'none' : ''; Z.querySelector('.zload').textContent = cur.ok ? '' : 'Lade…'; Z.querySelector('[data-a=fav]').classList.toggle('on', favs.has(cur.ch.url)); };
    const rate = () => { if (!cur || !since) return; const s = (Date.now() - since) / 1000; learn(cur.ch, s < 4 ? -1 : s < 12 ? 0 : Math.min(4, s / 25)); };
    const go = (d, failed) => {
      if (closed) return; if (!failed) rate(); let target = nx;
      if (d < 0) { const c = past.pop(); if (!c) return; if (nx) nx.m && nx.m.destroy(); const me = { ch: c, ok: false, v: vs[1 - slot] }; me.v.style.transform = 'translateY(-100%)'; me.m = mini(me.v, c, { onPlay: () => { me.ok = true; if (cur === me) paint(); }, onFail: () => { if (cur === me) go(1, true); } }); target = me; }
      else if (cur && !failed) past.push(cur.ch);
      if (!target) return prepare();
      const old = cur; slot = 1 - slot; cur = target; nx = null; since = Date.now();
      requestAnimationFrame(() => { target.v.style.transform = 'translateY(0)'; if (old) old.v.style.transform = `translateY(${d < 0 ? 100 : -100}%)`; });
      target.v.muted = false; target.v.play().catch(() => { target.v.muted = true; target.v.play().catch(() => {}); });
      paint(); setTimeout(() => { if (old && old.m) old.m.destroy(); if (!nx && !closed) prepare(); }, 320);
    };
    const close = open => { closed = true; rate(); const c = cur && cur.ch; [cur, nx].forEach(x => x && x.m && x.m.destroy()); F.remove(); document.removeEventListener('keydown', key, true); if (open && c) play(c); else if (resume) play(resume); };
    const key = e => { const m = { ArrowDown: 1, PageDown: 1, ' ': 1, ArrowUp: -1, PageUp: -1 }[e.key]; if (m) { e.preventDefault(); e.stopPropagation(); go(m); } else if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', key, true);
    let y0 = null, wl = 0; Z.addEventListener('pointerdown', e => { if (!e.target.closest('button')) y0 = e.clientY; }); Z.addEventListener('pointerup', e => { if (y0 === null) return; const dy = e.clientY - y0; y0 = null; if (Math.abs(dy) > 50) go(dy < 0 ? 1 : -1); });
    Z.addEventListener('wheel', e => { if (Date.now() - wl < 700 || Math.abs(e.deltaY) < 15) return; wl = Date.now(); go(e.deltaY > 0 ? 1 : -1); }, { passive: true });
    Z.querySelector('.zbtn').onclick = e => { const a = e.target.dataset.a; if (a === 'up') go(-1); if (a === 'down') go(1); if (a === 'x') close(); if (a === 'open') close(true); if (a === 'fav' && cur) { toggleFavQuiet(cur.ch); learn(cur.ch, favs.has(cur.ch.url) ? 6 : -2); paint(); } if (a === 'no' && cur) { learn(cur.ch, -5); since = 0; go(1); } };
    F._close = () => close(); F._go = go;
    if (!pool.length) { close(); return toast('Die Senderliste lädt noch.'); }
    const c = choose(); cur = { ch: c, ok: false, v: vs[slot] }; const me = cur; since = Date.now(); vs[1 - slot].style.transform = 'translateY(100%)';
    me.m = mini(me.v, c, { sound: true, timeout: 7000, onPlay: () => { me.ok = true; if (cur === me) paint(); }, onFail: () => { if (cur === me) go(1, true); } }); paint(); prepare();
  }
  function toggleFavQuiet(ch){ if (favs.has(ch.url)) [ch, ...(ch.alts || [])].forEach(c => favs.delete(c.url)); else favs.add(ch.url); store.set('favs', [...favs]); }

  // ---------- Weltkarte ----------
  let geoLib = null;
  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Karte konnte nicht geladen werden')); document.head.appendChild(s); });
  const CDN = 'https://cdn.jsdelivr.net/npm/';
  const GEO_FIX = { 'dem. rep. congo': 'CD', 'central african rep.': 'CF', 'bosnia and herz.': 'BA', 'dominican rep.': 'DO', 'eq. guinea': 'GQ', 's. sudan': 'SS', 'solomon is.': 'SB', 'falkland is.': 'FK', 'w. sahara': 'EH', "côte d'ivoire": 'CI', 'czechia': 'CZ', 'eswatini': 'SZ', 'united states of america': 'US', 'n. cyprus': 'CY', 'somaliland': 'SO', 'kosovo': 'XK', 'macedonia': 'MK', 'timor-leste': 'TL', 'st. kitts and nevis': 'KN', 'antigua and barb.': 'AG', 'st. vin. and gren.': 'VC', 'cabo verde': 'CV', 'faeroe is.': 'FO', 'cayman is.': 'KY', 'cook is.': 'CK', 'marshall is.': 'MH', 'são tomé and principe': 'ST', 'vatican': 'VA', 'fr. polynesia': 'PF', 'british virgin is.': 'VG', 'u.s. virgin is.': 'VI', 'turks and caicos is.': 'TC', 'n. mariana is.': 'MP' };
  function loadGeo(){
    return geoLib || (geoLib = (async () => {
      await script(CDN + 'd3-array@3'); await Promise.all([script(CDN + 'd3-geo@3'), script(CDN + 'topojson-client@3')]);
      const conv = async f => { const t = await (await fetch(CDN + 'world-atlas@2/' + f)).json(); return topojson.feature(t, t.objects.countries).features.map(x => { const n = x.properties.name, k = GEO_FIX[n.toLowerCase()] || countryKey(n); return { f: x, cc: k, n }; }); };
      return { low: await conv('countries-110m.json'), high: conv('countries-50m.json') };
    })().catch(e => { geoLib = null; throw e; }));
  }
  async function vWelt(){
    V.innerHTML = '<div class="globe"><canvas id="gl" aria-label="Weltkugel"></canvas><div class="gside" id="gs"><h2>Weltkarte</h2><p class="hint">Dreh die Kugel und tippe auf ein Land. Je heller ein Land, desto mehr Sender. Mausrad = Zoom.</p></div></div>';
    let G; try { G = await loadGeo(); } catch (e) { $('gs').innerHTML = `<p class="hint">${esc(e.message)}. Dafür braucht es Internet.</p>`; return; }
    const cv = $('gl'); if (!cv) return; const cx = cv.getContext('2d'), proj = d3.geoOrthographic().clipAngle(90).precision(.4), path = d3.geoPath(proj, cx), grat = d3.geoGraticule10();
    let high = null, sel = null, zoom = 1, rot = [-12, -42], moving = 0, run = true, spin = 0, vel = 0, last = null, moved = 0, pv = null;
    G.high.then(h => { high = h; draw(); }).catch(() => {});
    const n = {}; for (const c of list) if (allowed(c)) c.country.forEach(x => { n[x] = (n[x] || 0) + 1; });
    const size = () => { const r = cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); cv.width = r.width * d; cv.height = r.height * d; draw(); };
    const draw = () => {
      if (!run || !cv.width) return; const w = cv.width, h = cv.height, R = Math.min(w, h) * .46 * zoom; proj.scale(R).translate([w / 2, h / 2]).rotate([rot[0], rot[1]]);
      cx.clearRect(0, 0, w, h); cx.beginPath(); path({ type: 'Sphere' }); cx.fillStyle = '#10203f'; cx.fill();
      cx.beginPath(); path(grat); cx.strokeStyle = 'rgba(255,255,255,.05)'; cx.lineWidth = 1; cx.stroke();
      for (const c of (moving || !high ? G.low : high)) { cx.beginPath(); path(c.f); const k = n[c.cc] || 0; cx.fillStyle = c.cc === sel ? '#ffb84d' : k ? `hsl(217 ${45 + Math.min(40, k / 6)}% ${30 + Math.min(32, Math.log2(k + 1) * 4)}%)` : '#26303f'; cx.fill(); cx.strokeStyle = 'rgba(8,12,20,.8)'; cx.stroke(); }
    };
    const step_ = () => { if (!run) return; if (Math.abs(vel) > .05) { rot[0] += vel; vel *= .94; moving = 1; draw(); requestAnimationFrame(step_); } else { moving = 0; vel = 0; draw(); } };
    cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); last = [e.clientX, e.clientY]; moved = 0; vel = 0; };
    cv.onpointermove = e => { if (!last) return; const dx = e.clientX - last[0], dy = e.clientY - last[1]; last = [e.clientX, e.clientY]; moved += Math.abs(dx) + Math.abs(dy); const k = .28 / zoom; rot[0] += dx * k; rot[1] = Math.max(-85, Math.min(85, rot[1] - dy * k)); vel = dx * k; moving = 1; cancelAnimationFrame(spin); spin = requestAnimationFrame(draw); };
    cv.onpointerup = e => { last = null; if (moved < 6) { vel = 0; moving = 0; const r = cv.getBoundingClientRect(), s = cv.width / r.width, p = proj.invert([(e.clientX - r.left) * s, (e.clientY - r.top) * s]); const hit = p && !p.some(isNaN) && (high || G.low).find(c => d3.geoContains(c.f, p)); if (hit) choose(hit); else draw(); } else step_(); };
    cv.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.max(.8, Math.min(6, zoom * (e.deltaY > 0 ? .88 : 1.14))); draw(); }, { passive: false });
    const choose = c => {
      sel = c.cc; draw(); if (pv) { pv.destroy(); pv = null; }
      const chs = list.filter(x => x.country.has(c.cc) && allowed(x)).map(x => [rankOf(x) + (checkMap[x.url] ? -50 : 0) + (isRadio(x) ? 300 : 0) + (x.geo ? 100 : 0), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
      const nm = /^[A-Z]{2}$/.test(c.cc) ? countryLabel(c.cc) : c.n; loadEpgFor([c.cc]);
      $('gs').innerHTML = `<h2>${flag(c.cc)} ${esc(nm)}</h2>${chs.length ? '<div class="pv"><video muted playsinline></video></div>' : '<p class="hint">Keine freien Sender gefunden.</p>'}<p class="hint">${chs.length} Sender</p>${chs.slice(0, 80).map(x => `<div class="g" data-u="${esc(x.url)}"><span>${isRadio(x) ? '📻 ' : ''}${esc(x.name)}</span><span class="c">▶</span></div>`).join('')}`;
      const live = chs.filter(x => !isRadio(x) && !isExt(x)).slice(0, 5); const tryPv = i => { const v = $('gs') && $('gs').querySelector('video'); if (!v || sel !== c.cc || !live[i]) return; pv = mini(v, live[i], { timeout: 6000, onFail: () => tryPv(i + 1) }); }; if (!current) tryPv(0);
    };
    $('gs').onclick = e => { const g = e.target.closest('[data-u]'); if (!g) return; if (pv) { pv.destroy(); pv = null; } play(byUrl(g.dataset.u)); };
    const ro = new ResizeObserver(size); ro.observe(cv); size();
    cleanup = () => { run = false; ro.disconnect(); if (pv) pv.destroy(); };
    vWelt.pick = cc => { const c = G.low.find(x => x.cc === cc); if (c) choose(c); };
  }

  // ---------- Mein Sender ----------
  let mine = store.get('mein', { on: false, items: [], filler: '' }), mineKey = '';
  const saveMine = () => { store.set('mein', mine); if (view === 'mein') vMein(); };
  function addMine(ch, e){ mine.items.push({ id: Math.random().toString(36).slice(2), url: ch.url, name: ch.name, title: e[2], start: e[0], stop: e[1] }); saveMine(); toast(`<b>${esc(e[2])}</b> ist in deinem Sender.`, [['Mein Sender', () => show('mein')]]); }
  function addMineVod(x){ // Mediathek-Sendung direkt an die letzte Sendung anhängen
    const now = Date.now(), end = Math.max(now, ...mine.items.filter(i => i.stop > now).map(i => i.stop));
    mine.items.push({ id: Math.random().toString(36).slice(2), vod: { url: x.url, name: x.title, text: x.text, dur: x.dur, from: 'Mediathek ' + x.ch }, name: 'Mediathek ' + x.ch, title: x.title, start: end, stop: end + x.dur * 1000 }); saveMine();
    toast(`<b>${esc(x.title)}</b> läuft in deinem Sender um ${hm(end)}.`, [['Mein Sender', () => show('mein')]]);
  }
  const span = i => { if (!i.daily) return [i.start, i.stop]; const d = new Date(), [h, m] = i.daily.split(':'); d.setHours(h, m, 0, 0); let s = +d; if (s + i.min * 60000 <= Date.now()) s += 864e5; else if (s > Date.now() && s - 864e5 + i.min * 60000 > Date.now()) s -= 864e5; return [s, s + i.min * 60000]; };
  function mineNow(){ const n = Date.now(); return mine.items.map(i => ({ i, s: span(i) })).filter(x => x.s[0] <= n && x.s[1] > n).sort((a, b) => b.s[0] - a.s[0])[0] || null; }
  setInterval(() => {
    if (!mine.on || !list.length) return; const x = mineNow(), key = x ? x.i.id + x.s[0] : 'filler:' + mine.filler; if (key === mineKey) return; mineKey = key;
    if (x) { toast(`<b>Mein Sender</b><br>Jetzt: ${esc(x.i.title)}`, [], 6000); if (x.i.vod) playVod(x.i.vod, (Date.now() - x.s[0]) / 1000); else { const c = byUrl(x.i.url); if (c && c !== current) play(c); } }
    else if (mine.filler) { const c = byUrl(mine.filler); if (c && c !== current) play(c); }
  }, 3000);
  const GENRE = { film: ['Filme', /film|komödie|thriller|drama|spielfilm|movie|western|krimi/i, 'movies'], doku: ['Doku & Wissen', /doku|reportage|terra|natur|wissen|geschichte|universum/i, 'documentary'], sport: ['Sport', /sport|fussball|fußball|bundesliga|liga|ski|formel|tennis|darts|handball/i, 'sports'], news: ['Nachrichten', /nachrichten|journal|news|tagesschau|heute|híradó|zib/i, 'news'], alles: ['Bunt gemischt', /./, ''] };
  function autoMine(g){
    const from = new Date(); from.setHours(18, 0, 0, 0); let t = Math.max(+from, Date.now()); const end = +from + 6 * 3600e3, [, re, cat] = GENRE[g], all = [];
    const near = new Set(['DE', 'AT', 'CH']); for (const u of favs) { const c = byUrl(u); if (c) c.country.forEach(x => near.add(x)); }
    const film = (ch, e) => g === 'film' && rankOf(ch) < 60 && e[1] - e[0] >= 75 * 60000 && e[1] - e[0] < 200 * 60000 && !/sport|liga|live|show|gala|konzert|talk|nachrichten/i.test(e[2]);
    for (const ch of list) { if (isRadio(ch) || isExt(ch) || !allowed(ch) || rankOf(ch) >= 500 || PAYTV.test(ch.name) || ![...ch.country].some(x => near.has(x))) continue; for (const e of epgFor(ch) || []) if (e[1] > t && e[0] < end && e[1] - e[0] >= 14 * 60000 && e[1] - e[0] < 4 * 3600e3 && (cat && ch.cat.has(cat) || film(ch, e) || re.test(e[2] + ' ' + e[3] + ' ' + (e[4] || '').slice(0, 80)))) all.push({ ch, e, p: like(ch) + (favs.has(ch.url) ? 6 : 0) + (re.test(e[2]) ? 4 : 0) - rankOf(ch) / 10 + Math.random() * 4 }); }
    const plan = [], used = new Set(); while (t < end) { const c = all.filter(x => x.e[0] >= t - 5 * 60000 && x.e[0] <= t + 45 * 60000 && !used.has(x.e[2])).sort((a, b) => b.p - Math.abs(b.e[0] - t) / 3e5 - (a.p - Math.abs(a.e[0] - t) / 3e5))[0]; if (!c) { t += 15 * 60000; continue; } plan.push(c); used.add(c.e[2]); t = c.e[1]; }
    if (!plan.length) return toast('Dafür habe ich im heutigen Programm nichts Passendes gefunden. Lädt das TV-Programm noch?');
    mine.items = mine.items.filter(i => i.daily || i.stop < +from || i.start > end); for (const { ch, e } of plan) mine.items.push({ id: Math.random().toString(36).slice(2), url: ch.url, name: ch.name, title: e[2], start: e[0], stop: e[1] }); saveMine(); toast(`Dein Abend steht: ${plan.length} Sendungen.`);
  }
  function vMein(){
    const now = Date.now(), items = mine.items.map(i => ({ i, s: span(i) })).filter(x => x.s[1] > now).sort((a, b) => a.s[0] - b.s[0]), cur = mineNow(), fc = mine.filler && byUrl(mine.filler);
    loadEpgFor(homeCountries());
    V.innerHTML = `<h2>🎬 Mein Sender <button class="btn ${mine.on ? 'on' : ''}" data-a="on">${mine.on ? '■ Sender läuft, stoppen' : '▶ Sender starten'}</button></h2>
      <p class="hint">Stell dir dein eigenes Programm zusammen. Läuft der Sender, schaltet der Player zur richtigen Zeit selbst um. Sendungen fügst du im TV-Guide oder in der Mediathek mit „＋“ hinzu.</p>
      <div class="gbar"><span class="meta">Heute Abend automatisch füllen:</span>${Object.entries(GENRE).map(([k, g]) => `<button class="btn" data-g="${k}">${g[0]}</button>`).join('')}</div>
      <div class="gbar"><button class="btn" data-a="daily">＋ Jeden Tag zur festen Zeit</button><button class="btn" data-a="filler">Dazwischen: ${esc(fc ? fc.name : 'Sender wählen')}</button></div>
      ${items.map(({ i, s }) => `<div class="li" data-id="${i.id}"><div style="min-width:96px"><b>${hm(s[0])}–${hm(s[1])}</b><small>${i.daily ? 'täglich' : new Date(s[0]).toLocaleDateString('de', { weekday: 'long' })}</small></div><div class="x"><b>${esc(i.title)}</b><small>${esc(i.name)}${cur && cur.i === i ? ' · <span class="live">läuft jetzt</span>' : ''}</small></div><button class="btn" data-a="del" aria-label="Entfernen">✕</button></div>`).join('') || '<p class="hint">Noch leer.</p>'}`;
    V.onclick = e => {
      const b = e.target.closest('button'); if (!b) return; if (b.dataset.g) return autoMine(b.dataset.g); const a = b.dataset.a;
      if (a === 'on') { mine.on = !mine.on; mineKey = ''; saveMine(); }
      if (a === 'del') { mine.items = mine.items.filter(i => i.id !== b.closest('.li').dataset.id); saveMine(); }
      if (a === 'filler') pick(c => { mine.filler = c.url; mineKey = ''; saveMine(); }, 'Was soll dazwischen laufen?');
      if (a === 'daily') pick(c => {
        const d = el(`<dialog><h3 style="margin-top:0">${esc(c.name)} jeden Tag</h3><label>Uhrzeit <input type="time" value="20:00"></label><label>Dauer in Minuten <input type="number" min="5" max="600" value="15"></label><label>Name <input type="text" value="${esc(c.name)}"></label><div class="row" style="justify-content:flex-end"><button class="btn" data-x>Abbrechen</button><button class="btn on" data-ok>Hinzufügen</button></div></dialog>`);
        document.body.appendChild(d); d.onclose = () => d.remove(); d.querySelector('[data-x]').onclick = () => d.close(); const [t, m, n] = d.querySelectorAll('input');
        d.querySelector('[data-ok]').onclick = () => { if (!/^\d\d:\d\d$/.test(t.value)) return; mine.items.push({ id: Math.random().toString(36).slice(2), url: c.url, name: c.name, title: n.value || c.name, daily: t.value, min: Math.max(5, Math.min(600, +m.value || 15)) }); d.close(); saveMine(); }; d.showModal();
      }, 'Welcher Sender?');
    };
  }

  // ---------- Sport-Alarm ----------
  let teams = store.get('teams', []), games = store.get('games', {});
  const FREE = [[/^(fifa\.|uefa\.(euro|nations|weuro))/, ['Das Erste', 'ZDF', 'M4 Sport', 'SRF zwei (Play)']], [/^uefa\.champions$/, ['SRF zwei (Play)', 'ServusTV', 'M4 Sport']], [/^ger\./, ['Das Erste', 'ZDF']], [/^sui\./, ['SRF zwei (Play)']], [/^hun\./, ['M4 Sport', 'M4 Sport+']]];
  function sportChannel(names, slug){ // zuerst im laufenden Programm suchen, sonst typische Free-TV-Sender
    const now = Date.now(), words = names.map(n => n.toLowerCase()).filter(n => n.length > 3);
    for (const ch of list) { if (isRadio(ch) || !allowed(ch)) continue; const e = nowOf(ch); if (e) { const t = (e[2] + ' ' + e[3] + ' ' + (e[4] || '')).toLowerCase(); if (words.length && words.every(w => t.includes(w))) return { ch, sure: true }; } }
    const f = FREE.find(x => x[0].test(slug || '')); if (f) for (const n of f[1]) { const ch = list.find(c => c.name.toLowerCase() === n.toLowerCase()); if (ch) return { ch, sure: false }; }
    return null;
  }
  async function pollSport(){
    clearTimeout(pollSport.t); let active = false;
    if (teams.length && !demo()) for (const sport of new Set(teams.map(t => t.sport).filter(s => s !== 'racing'))) {
      try {
        const d = await get(`/sport-all?s=${encodeURIComponent(sport)}&d=${ymd(new Date())}`);
        for (const L of d.leagues) for (const e of L.events || []) {
          const c = e.competitions && e.competitions[0]; if (!c || (c.competitors || []).length !== 2) continue; const mineT = teams.find(t => t.sport === sport && c.competitors.some(x => x.team && String(x.team.id) === t.id)); if (!mineT) continue;
          active = handleGame(e, c, L) || active;
        }
      } catch {}
    }
    const keep = Object.entries(games).filter(([, g]) => Date.now() - g.t < 2 * 864e5); games = Object.fromEntries(keep); store.set('games', games); if (view === 'alarm') vAlarm(true);
    pollSport.t = setTimeout(pollSport, active ? 30000 : 4 * 60000);
  }
  const demo = () => false;
  function handleGame(e, c, L){ // true = läuft oder beginnt bald
    const s = evState(e), t = [...c.competitors].sort((a, b) => a.homeAway === 'home' ? -1 : 1), names = t.map(teamOf), sc = t.map(x => +scoreOf(x) || 0), old = games[e.id], line = `${names[0]} ${sc[0]}:${sc[1]} ${names[1]}`;
    games[e.id] = { s, sc, names, slug: L.slug, league: L.name, date: +new Date(e.date), t: Date.now() };
    const btn = () => { const f = sportChannel(names, L.slug); return [f ? [`▶ ${f.ch.name}${f.sure ? '' : ' (evtl.)'}`, () => play(f.ch)] : ['Zu den Ergebnissen', () => { location.href = '/sport'; }], ['Schließen']]; };
    if (old) {
      if (old.s === 'pre' && s === 'in') notify('Anpfiff!', `${names[0]} – ${names[1]} (${L.name})`, btn());
      else if (s === 'in' && (sc[0] !== old.sc[0] || sc[1] !== old.sc[1])) notify(L.slug && c.competitors[0].score !== undefined && sc[0] + sc[1] > old.sc[0] + old.sc[1] ? 'Tor!' : 'Neuer Spielstand', line, btn());
      if (old.s === 'in' && s === 'post') notify('Schluss', line, [['Ergebnisse', () => { location.href = '/sport'; }], ['Schließen']]);
    } else if (s === 'in') notify('Läuft schon', line, btn());
    return s === 'in' || (s === 'pre' && +new Date(e.date) - Date.now() < 10 * 60000);
  }
  function vAlarm(keep){
    const mineG = Object.values(games).filter(g => Date.now() - g.date < 864e5).sort((a, b) => a.date - b.date);
    const listHtml = `<h2>Deine Teams und Fahrer${teams.some(t => t.sport === 'racing' && t.league === 'f1') ? '' : '<button class="btn" data-f1>＋ Formel 1</button>'}</h2>${teams.map((t, i) => `<div class="li">${img(t.logo)}<div class="x"><b>${esc(t.name)}</b><small>${esc(t.liga || t.league)}</small></div><button class="btn" data-del="${i}">Entfernen</button></div>`).join('') || '<p class="hint">Noch kein Team ausgewählt.</p>'}
      ${mineG.length ? '<h2>Heute</h2>' + mineG.map(g => `<div class="li"><div class="x"><b>${esc(g.names[0])} ${g.s === 'pre' ? '–' : g.sc.join(':')} ${esc(g.names[1])}</b><small>${esc(g.league)} · ${g.s === 'in' ? '<span class="live">läuft</span>' : g.s === 'post' ? 'Ende' : hm(g.date)}</small></div></div>`).join('') : teams.length ? '<p class="hint">Heute kein Spiel deiner Teams.</p>' : ''}`;
    if (keep && $('al')) { $('al').innerHTML = listHtml; if (keep === 2) Haus.paintKal(); return; }
    V.innerHTML = `<h2>🏆 Mein Sport</h2><p class="hint">Wähl deine Lieblingsteams und Fahrer. Unten stehen alle Termine und wo sie frei laufen. Bei Anpfiff, Toren und Schlusspfiff meldet sich der Player, mit Knopf zum passenden Free-TV-Sender. Der Player muss dafür offen sein (gern im Hintergrund).</p>
      <div class="gbar"><input class="search" id="tq" placeholder="Team oder Fahrer suchen, z.B. Ferencvaros, Bayern, Verstappen…" autocomplete="off"></div><div id="tr"></div><div id="al">${listHtml}</div><div id="kal"></div>`; Haus.paintKal();
    let tT, found = []; $('tq').oninput = () => { clearTimeout(tT); tT = setTimeout(async () => { const q = $('tq').value.trim(); if (q.length < 2) return void ($('tr').innerHTML = ''); try { const [T, F] = await Promise.all([get('/sport-team?q=' + encodeURIComponent(q)), get('/sportkal/fahrer?q=' + encodeURIComponent(q)).catch(() => ({ items: [] }))]); found = [...F.items, ...T.items]; if ($('tq').value.trim() !== q) return; $('tr').innerHTML = found.map((t, i) => `<div class="li">${img(t.logo)}<div class="x"><b>${esc(t.name)}</b><small>${esc(t.sport === 'racing' ? 'Rennfahrer' : t.sport)} · ${esc(t.liga || t.league)}</small></div><button class="btn" data-add="${i}">＋ Merken</button></div>`).join('') || '<p class="hint">Nichts gefunden.</p>'; } catch (e) { $('tr').innerHTML = `<p class="hint">${esc(e.message)}</p>`; } }, 350); };
    V.onclick = e => { if (Haus.kalClick(e)) return; if (e.target.closest('[data-f1]')) { teams.push({ id: 'f1', name: 'Formel 1', sport: 'racing', league: 'f1', liga: 'Alle Rennen', logo: '' }); store.set('teams', teams); return vAlarm(2); } const a = e.target.dataset.add, d = e.target.dataset.del; if (a !== undefined) { const t = found[+a]; if (!teams.some(x => x.id === t.id && x.sport === t.sport)) teams.push(t); store.set('teams', teams); askNotify(); $('tq').value = ''; $('tr').innerHTML = ''; vAlarm(2); pollSport(); } if (d !== undefined) { teams.splice(+d, 1); store.set('teams', teams); games = {}; store.set('games', games); vAlarm(2); pollSport(); } };
  }

  // ---------- Aktienkompass Radio ----------
  // Das Radio ist kein durchgehender Stream, sondern ein Sendeplan: Musik und Spots als MP3, Sendungen als Text,
  // den der PC vorliest – genau wie auf aktienkompass.app/radio.
  const radio = (() => {
    const BASE = 'https://www.aktienkompass.app'; let P = [], off = 0, got = 0, tok = 0, A = null, paused = false, vol = store.get('akrVol', 1);
    const now = () => Date.now() / 1000 + off, px = u => API + '/p?u=' + encodeURIComponent(BASE + u);
    const words = s => s[1].split(/\s+/).length / 2.4 + .7 + (s[2] || 0);
    async function load(){
      for (let i = 0; i < 4; i++) { try { const r = await fetch(API + '/p?raw=1&u=' + encodeURIComponent(BASE + '/api/public/radio')); if (r.ok) { const j = await r.json(); off = j.server - Date.now() / 1000; P = j.programm; got = Date.now(); epgOf(); return; } } catch {} await new Promise(r => setTimeout(r, 1500 * (i + 1))); }
      throw new Error('Aktienkompass Radio antwortet gerade nicht');
    }
    function epgOf(){ const c = channels.get('akr:live'); if (c) c.ep = P.map(p => [Math.round((p.start - off) * 1000), Math.round((p.start + p.dur - off) * 1000), p.name + (p.title && p.type !== 'werbung' ? ': ' + p.title : ''), '', '']); if (current === c) renderEpg(); }
    const cur = () => P.find(p => p.start <= now() && p.start + p.dur > now());
    const voices = () => { const v = speechSynthesis.getVoices().filter(x => /^de/i.test(x.lang)); return v.sort((a, b) => /natural|online|google/i.test(b.name) - /natural|online|google/i.test(a.name)); };
    function paint(p, line){
      const i = P.indexOf(p), nx = P.slice(i + 1).find(x => x.type !== 'werbung' && x.type !== 'musik');
      showMsg(`<div class="akr"><div class="ic">${esc(p.icon || '📻')}</div><b>Aktienkompass Radio</b><div>${esc(p.name)}${p.title ? ' · ' + esc(p.title) : ''}</div><div class="ln">${esc(line || '')}</div><div class="row" style="justify-content:center"><button class="btn" onclick="Plus.radio.toggle()">${paused ? '▶ Weiter' : '⏸ Pause'}</button><label class="tg">🔊 <input type="range" min="0" max="1" step=".05" value="${vol}" oninput="Plus.radio.volume(this.value)"></label></div>${nx ? `<div class="nx">Danach: ${esc(nx.name)} um ${hm((nx.start - off) * 1000)}</div>` : ''}</div>`);
    }
    function halt(){ tok++; if (A) { A.onended = A.onerror = null; A.pause(); A = null; } try { speechSynthesis.cancel(); } catch {} }
    const ok = (t, pt) => t === tok && pt === playToken;
    const audio = (src, at, t, pt) => new Promise(done => { if (!ok(t, pt)) return done(); A = new Audio(px(src)); const a = A; a.volume = vol; a.onended = a.onerror = done; if (at > 1) a.onloadedmetadata = () => { try { a.currentTime = at; } catch {} }; a.play().catch(done); });
    const say = (s, t, pt, rate) => new Promise(done => { if (!ok(t, pt)) return done(); const u = new SpeechSynthesisUtterance(s[1]), v = voices(); u.lang = 'de-DE'; if (v.length) u.voice = v[s[0] === 'B' && v.length > 1 ? 1 : 0]; u.volume = vol; u.rate = rate; const tm = setTimeout(done, words(s) * 1700 + 2500); u.onerror = e => { if (e.error === 'not-allowed' && ok(t, pt)) { clearTimeout(tm); halt(); paused = true; const p = cur(); if (p) paint(p, 'Zum Einschalten auf „Weiter“ klicken.'); return done(); } u.onend(); }; u.onend = () => { clearTimeout(tm); setTimeout(done, 120 + (s[2] || 0) * 1000); }; speechSynthesis.speak(u); });
    async function run(pt){
      halt(); const t = tok; paused = false; showMsg('Verbinde (Aktienkompass Radio)…');
      try { if (Date.now() - got > 60000) await load(); } catch (e) { if (ok(t, pt)) showErr(e.message); return; }
      while (ok(t, pt)) {
        if (Date.now() - got > 120000) await load().catch(() => {});
        let p = cur();
        if (p && !p.src && !p.segs) { await load().catch(() => {}); p = cur(); if (p && !p.src && !p.segs) { paint(p, 'Die Sendung kommt gleich …'); await new Promise(r => setTimeout(r, 6000)); continue; } }
        if (!p) { const nx = P.find(x => x.start > now()); if (!nx) { await load().catch(() => {}); if (!P.some(x => x.start + x.dur > now())) return ok(t, pt) && showErr('Aktienkompass Radio sendet gerade nichts'); } await new Promise(r => setTimeout(r, 1500)); continue; }
        if (!ok(t, pt)) return; paint(p, p.type === 'musik' ? '♪ Musik' : ''); let at = now() - p.start; const end = p.start + p.dur;
        if (p.klang) { if (at < 3) { await audio(p.klang[0], 0, t, pt); at = 0; } else at = Math.max(0, at - p.klang[1]); }
        if (!ok(t, pt)) return;
        if (p.src) { // MP3; Musik läuft bis zur nächsten Sendung, notfalls von vorn
          do { await audio(p.src, at, t, pt).then(() => {}); at = 0; } while (ok(t, pt) && p.type === 'musik' && end - now() > 4);
        } else { let i = 0, sum = 0; while (i < p.segs.length - 1 && sum + words(p.segs[i]) <= at) sum += words(p.segs[i++]);
          for (; i < p.segs.length && ok(t, pt); i++) { const fx = P.find(x => x.fix && x.start > p.start + 1); if (fx && now() >= fx.start) break; paint(p, p.segs[i][1]); const late = now() - end; await say(p.segs[i], t, pt, late > 0 ? 1.16 : 1.04); } }
        if (!ok(t, pt)) return; // Sendung zu Ende: war die Stimme schneller, kurz auf die nächste warten
        const nx = P[P.indexOf(p) + 1]; while (ok(t, pt) && nx && now() < nx.start - .5 && cur() === p) await new Promise(r => setTimeout(r, 500));
      }
    }
    return { start: pt => { run(pt); }, stop: halt, volume: v => { vol = +v; store.set('akrVol', vol); if (A) A.volume = vol; }, get vol(){ return vol; }, get paused(){ return paused; },
      toggle(){ if (paused) return run(playToken); halt(); paused = true; const p = cur(); if (p) paint(p, 'Pause. „Weiter“ springt zur laufenden Sendung.'); }, load };
  })();
  function addRadio(){
    const url = 'akr:live', tv = [...channels.values()].find(c => /^aktienkompass tv$/i.test(c.name));
    channels.set(url, { url, name: 'Aktienkompass Radio', logo: tv ? tv.logo : 'https://www.aktienkompass.app/icons/icon-512.png', id: '', ep: [], geo: false, not247: false, quality: '', ua: '', ref: '', country: new Set(['DE']), lang: new Set(['de']), cat: new Set(['radio', 'business']), src: new Set(['Aktienkompass TV']) });
    radio.load().catch(() => {});
  }

  // ---------- Handy als Fernbedienung ----------
  let rc = null, rcRes = { q: '', items: [] };
  async function startRemote(){
    const d = await get('/rc/new?token=' + (store.get('rc', '') || '')); store.set('rc', d.token); if (rc && rc.token === d.token) return d;
    if (rc) rc.es.close(); const es = new EventSource(API + `/rc/${d.token}/events`); rc = { token: d.token, es };
    es.onopen = report; es.onerror = () => { if (es.readyState === 2) { rc = null; setTimeout(() => store.get('rc', '') && startRemote().catch(() => {}), 5000); } };
    es.onmessage = m => { try { const { c, v } = JSON.parse(m.data); command(c, v); setTimeout(report, 250); } catch {} };
    return d;
  }
  let repT = 0;
  function report(){
    if (!rc) return; clearTimeout(repT); repT = setTimeout(report, 15000);
    const small = c => ({ u: c.url, n: c.name, l: /^https/.test(c.logo) ? c.logo : '', p: (nowOf(c) || [])[2] || '' }), e = current && nowOf(current), ak = current && current.url === 'akr:live';
    const favL = [...new Set([...favs].map(byUrl).filter(Boolean))].slice(0, 60), h = [...new Set(history_.map(byUrl).filter(Boolean))].slice(0, 12);
    post(`/rc/${rc.token}/report`, { cur: current ? { ...small(current), p: e ? e[2] : '' } : null, mit: !current || ak ? null : current.vod ? { vod: true, url: current.url, name: current.name, from: [...current.src][0] || '', pos: video.currentTime || 0 } : isExt(current) ? null : { url: current.url, name: current.name, radio: isRadio(current), path: proxied(playing || current), ts: ts.id || '', behind: behind() || 0 }, paused: ak ? radio.paused : video.paused, muted: video.muted, vol: ak ? radio.vol : video.volume, kino: document.body.classList.contains('kino'), favs: favL.map(small), hist: h.map(small), res: rcRes }).catch(() => {});
  }
  function command(c, v){
    const ak = current && current.url === 'akr:live', z = $('zapv');
    if (c === 'play') { const ch = byUrl(v); if (z) z._close(); if (ch) play(ch); }
    if (c === 'next') z ? z._go(1) : current ? step(1) : filtered[0] && play(filtered[0]);
    if (c === 'prev') z ? z._go(-1) : step(-1);
    if (c === 'pause') ak ? radio.toggle() : video.paused ? video.play().catch(() => {}) : video.pause();
    if (c === 'still') ak ? radio.paused || radio.toggle() : video.pause();
    if (c === 'vod') { try { const x = JSON.parse(v); if (/^\/rec\/[a-f0-9]{16}\/index\.m3u8$|^https?:\/\//.test(x.url)) { if (z) z._close(); playVod({ url: x.url, name: String(x.name || 'Video'), from: String(x.from || '') }, +x.pos || 0); } } catch {} }
    if (c === 'mute') video.muted = !video.muted;
    if (c === 'vol') { const n = Math.max(0, Math.min(1, +v || 0)); video.muted = false; video.volume = n; if (ak) radio.volume(n); }
    if (c === 'full') document.body.classList.toggle('kino'); // echtes Vollbild erlaubt der Browser nur bei einem Klick am PC
    if (c === 'back') backTo(behind() + 30); if (c === 'fwd') backTo(behind() - 30); if (c === 'live') goLive();
    if (c === 'rec') recBtn.click(); if (c === 'close' && current) $('pclose').click();
    if (c === 'view') { if (v === 'zap') { if (!z) openZap(); } else show(v); }
    if (c === 'search') { const seen = new Set(), items = [...findCh(v, 15).map(x => ({ u: x.url, n: x.name, l: /^https/.test(x.logo) ? x.logo : '', p: (nowOf(x) || [])[2] || '' })), ...findProg(v, 25).filter(x => !seen.has(x.ch.url + x.e[0]) && seen.add(x.ch.url + x.e[0])).map(x => ({ u: x.ch.url, n: x.e[2], l: '', p: (x.e[0] <= Date.now() ? 'jetzt' : hm(x.e[0])) + ' · ' + x.ch.name }))]; rcRes = { q: v, items }; }
  }
  for (const ev of ['pause', 'playing', 'seeked']) video.addEventListener(ev, () => { if (rc) { clearTimeout(repT); repT = setTimeout(report, 400); } });
  async function openRemote(){
    const d = el('<dialog><h3 style="margin-top:0">📱 Mit dem Handy verbinden</h3><div class="b meta">Verbinde…</div><div class="f"></div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-new hidden>Handy trennen</button><button class="btn" data-x>Schließen</button></div></dialog>');
    document.body.appendChild(d); d.onclose = () => d.remove(); d.querySelector('[data-x]').onclick = () => d.close(); d.showModal(); const B = d.querySelector('.b');
    const fill = async () => {
      if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) Extra.fernInto(d.querySelector('.f'), fill);
      let r; try { r = await startRemote(); } catch (e) { B.textContent = e.message; return; }
      if (!r.lan && !r.fern) { B.innerHTML = '<p>Dein Handy muss den PC im WLAN erreichen. Dafür schaltest du den WLAN-Zugriff ein. Andere Geräte im WLAN sehen dann die Anmeldeseite, brauchen aber dein Passwort.</p><button class="btn on">WLAN-Zugriff einschalten</button>'; B.querySelector('button').onclick = async () => { try { await post('/api/lan', { lan: true }); B.textContent = 'Einen Moment…'; setTimeout(fill, 1500); } catch (e) { B.textContent = e.message; } }; return; }
      if (!r.url && !r.fern) { B.textContent = 'Der PC ist gerade mit keinem Netzwerk verbunden.'; return; }
      B.innerHTML = `<div class="tvlink"><div class="qrbox"></div><div><p style="margin-top:0">Scanne den Code mit der Handy-Kamera. ${r.lan && r.url ? 'PC und Handy müssen im selben WLAN sein.' : 'Tailscale muss auf dem Handy eingeschaltet sein.'}</p><code class="tvurl">${esc(r.lan && r.url || r.fern)}</code><p>Danach kannst du am Handy <b>weiterschauen</b>, wo du am PC bist, <b>Aufnahmen mitnehmen</b> und den Player steuern. Wer den Link hat, kann das auch, kommt aber nicht in dein Konto. Mit „Handy trennen“ wird der Link ungültig.</p></div></div>`; d.querySelector('[data-new]').hidden = false;
      try { await loadQr(); new QRCode(B.querySelector('.qrbox'), { text: r.lan && r.url || r.fern, width: 150, height: 150, correctLevel: QRCode.CorrectLevel.M }); } catch {}
    };
    d.querySelector('[data-new]').onclick = () => { store.set('rc', ''); if (rc) { rc.es.close(); rc = null; } B.textContent = 'Getrennt. Neuer Code…'; setTimeout(fill, 600); };
    fill();
  }

  // ---------- Live-Untertitel (Spracherkennung auf diesem PC) ----------
  const subBtn = el('<button class="btn" id="psub" title="Untertitel live erzeugen und auf Deutsch übersetzen">💬 Untertitel</button>'); $('ptv').after(subBtn);
  const subBox = el('<div id="sub"></div>'); document.querySelector('.vwrap').appendChild(subBox);
  const SUB = { w: null, on: false, ac: null, node: null, src: null, buf: [], n: 0, busy: false, clear: 0 };
  const W_LANG = { de: 'german', en: 'english', fr: 'french', it: 'italian', es: 'spanish', hu: 'hungarian', pt: 'portuguese', nl: 'dutch', pl: 'polish', tr: 'turkish', ru: 'russian', uk: 'ukrainian', cs: 'czech', sk: 'slovak', ro: 'romanian', sr: 'serbian', hr: 'croatian', bg: 'bulgarian', el: 'greek', ar: 'arabic', fa: 'persian', he: 'hebrew', hi: 'hindi', ja: 'japanese', ko: 'korean', zh: 'chinese', sv: 'swedish', da: 'danish', fi: 'finnish', nb: 'norwegian', no: 'norwegian', vi: 'vietnamese', th: 'thai', id: 'indonesian', sq: 'albanian' };
  const CC_LANG = { DE: 'de', AT: 'de', CH: 'de', HU: 'hu', FR: 'fr', IT: 'it', ES: 'es', US: 'en', GB: 'en', PT: 'pt', BR: 'pt', NL: 'nl', PL: 'pl', TR: 'tr', RU: 'ru', UA: 'uk', CZ: 'cs', SK: 'sk', RO: 'ro', GR: 'el', JP: 'ja', KR: 'ko', CN: 'zh', MX: 'es', AR: 'es', IE: 'en', CA: 'en', AU: 'en' };
  const langOf = ch => [...ch.lang].find(l => W_LANG[l]) || CC_LANG[[...ch.country][0]] || 'en';
  const subText = t => { subBox.innerHTML = t ? `<span>${esc(t)}</span>` : ''; clearTimeout(SUB.clear); if (t) SUB.clear = setTimeout(() => { subBox.innerHTML = ''; }, Math.max(8000, t.length * 90)); };
  function subOff(){ SUB.on = false; subBtn.classList.remove('on'); subText(''); unhook(); if (SUB.w) { SUB.w.terminate(); SUB.w = null; } SUB.busy = SUB.skip = false; }
  function unhook(){ if (SUB.src) { try { SUB.src.disconnect(); } catch {} SUB.src = null; } SUB.buf = []; SUB.n = 0; }
  function hook(){ // Ton des Videos mitlesen (16 kHz, mono)
    if (!SUB.on) return; unhook(); const cap = video.captureStream || video.mozCaptureStream; if (!cap) { toast('Dieser Browser kann den Ton nicht mitlesen. Nimm Chrome oder Edge.'); return subOff(); }
    if (/^https?:/.test(video.currentSrc) && new URL(video.currentSrc).origin !== location.origin) { // fremde Adresse: der Browser gibt nur Stille weiter, also über den eigenen Server holen
      if (!playing) return; video.addEventListener('playing', () => hook(), { once: true }); video.src = API + proxied(playing); video.play().catch(() => {}); return;
    }
    let st; try { st = cap.call(video); } catch { toast('Bei diesem Sender geht das nicht, er läuft direkt von einer fremden Adresse.'); return; }
    const tr = st.getAudioTracks(); if (!tr.length) { st.onaddtrack = () => hook(); return; }
    if (!SUB.ac) { SUB.ac = new AudioContext({ sampleRate: 16000 }); SUB.node = SUB.ac.createScriptProcessor(4096, 1, 1); SUB.node.onaudioprocess = e => { if (!SUB.on || video.paused) return; SUB.buf.push(new Float32Array(e.inputBuffer.getChannelData(0))); SUB.n += 4096; cut(); }; const g = SUB.ac.createGain(); g.gain.value = 0; SUB.node.connect(g); g.connect(SUB.ac.destination); }
    SUB.ac.resume(); SUB.src = SUB.ac.createMediaStreamSource(new MediaStream(tr)); SUB.src.connect(SUB.node);
  }
  const rms = a => { let s = 0; for (let i = 0; i < a.length; i += 4) s += a[i] * a[i]; return Math.sqrt(s / (a.length / 4)); };
  function cut(){ // in Stücke von 4–8 s teilen, möglichst in einer Sprechpause
    if (SUB.busy) { while (SUB.n > 20 * 16000) SUB.n -= SUB.buf.shift().length; return; } // PC rechnet noch: weiter sammeln statt weglassen
    const s = SUB.n / 16000; if (s < 4 || (s < 8 && rms(SUB.buf[SUB.buf.length - 1]) > .012)) return;
    const all = new Float32Array(SUB.n); let o = 0; for (const b of SUB.buf) { all.set(b, o); o += b.length; } SUB.buf = []; SUB.n = 0;
    if (rms(all) < .004 || !SUB.w) return; // Stille
    SUB.busy = true; SUB.w.postMessage({ audio: all, lang: W_LANG[subFrom()], toDe: subDe() }, [all.buffer]);
  }
  const subFrom = () => { const l = store.get('subLang', 'auto'); return l === 'auto' ? langOf(current) : l; };
  const subDe = () => store.get('subDe', true) !== false && subFrom() !== 'de';
  // Mehrere Prozessorkerne gibt der Browser erst nach einem Neuladen frei (4–5× schneller)
  function subStart(){
    if (crossOriginIsolated || !isSecureContext || current.vod || !byUrl(current.url)) return subOn();
    sessionStorage.setItem('ut', current.url); document.cookie = 'ut=1; path=/; max-age=20; samesite=lax'; location.href = '/';
  }
  document.cookie = 'ut=; path=/; max-age=0';
  function subResume(){ const u = sessionStorage.getItem('ut'), ch = u && byUrl(u); if (!ch) return; sessionStorage.removeItem('ut'); play(ch); subOn(); }
  addEventListener('pointerdown', () => { if (SUB.on && SUB.ac && SUB.ac.state === 'suspended') SUB.ac.resume(); });
  $('tvCast').addEventListener('click', e => { if (!crossOriginIsolated) return; e.stopImmediatePropagation(); const n = current && current.name; toast('Für Chromecast lade ich die Seite kurz neu, danach bitte nochmal auf „Auf TV“ klicken. Die Untertitel gehen dabei aus.', [], 4000); setTimeout(() => { location.href = n ? '/?play=' + encodeURIComponent(n) : '/'; }, 3000); }, true);
  function subOn(){
    SUB.on = true; subBtn.classList.add('on'); subText('Lade Spracherkennung…');
    SUB.w = new Worker('untertitel.js', { type: 'module' });
    SUB.w.onmessage = ({ data: d }) => { if (d.load) subText(d.load); if (d.ready) { store.set('subOk', true); subText('Untertitel bereit'); hook(); } if ('text' in d) { SUB.busy = false; if (d.text && !SUB.skip) subText(d.text); SUB.skip = false; } if (d.error) { toast('Untertitel: ' + esc(d.error)); subOff(); } };
    SUB.w.onerror = () => { toast('Die Spracherkennung konnte nicht starten.'); subOff(); };
    SUB.w.postMessage({ init: true, toDe: subDe() });
  }
  subBtn.onclick = () => {
    if (SUB.on) return subOff(); if (!current) return;
    const d = el(`<dialog><h3 style="margin-top:0">💬 Live-Untertitel</h3><p class="meta">Dein PC hört mit und schreibt den Text mit ein paar Sekunden Verzögerung. Es wird nichts ins Internet geschickt. Die Erkennung macht Fehler, vor allem bei Musik und wenn mehrere sprechen.</p>
      ${store.get('subOk', false) ? '' : '<p class="meta"><b>Beim ersten Mal</b> werden Sprachmodelle von huggingface.co geladen: Spracherkennung ca. 80 MB, Übersetzung ca. 110 MB. Danach bleiben sie auf dem PC.</p>'}
      <label>Gesprochene Sprache <select><option value="auto">Automatisch vom Sender (${esc(langLabel(langOf(current)))})</option>${Object.keys(W_LANG).filter(l => l !== 'no').map(l => `<option value="${l}">${esc(langLabel(l))}</option>`).join('')}</select></label>
      <p class="meta" data-weak hidden>⚠ Diese Sprache versteht das kleine Modell schlecht. Viele Untertitel werden falsch oder frei erfunden sein. Am besten klappen Englisch und Deutsch.</p>
      <label class="tg" style="margin:12px 0"><input type="checkbox" style="width:auto"> Auf Deutsch übersetzen</label><div class="row" style="justify-content:flex-end"><button class="btn" data-x>Abbrechen</button><button class="btn on" data-ok>Starten</button></div></dialog>`);
    document.body.appendChild(d); const s = d.querySelector('select'), c = d.querySelector('input'); s.value = store.get('subLang', 'auto'); c.checked = store.get('subDe', true) !== false;
    const weak = () => { d.querySelector('[data-weak]').hidden = ['de', 'en', 'fr', 'es', 'it', 'pt', 'nl'].includes(s.value === 'auto' ? langOf(current) : s.value); }; s.onchange = weak; weak();
    d.onclose = () => d.remove(); d.querySelector('[data-x]').onclick = () => d.close(); d.querySelector('[data-ok]').onclick = () => { store.set('subLang', s.value); store.set('subDe', c.checked); d.close(); subStart(); }; d.showModal();
  };

  // ---------- Optionen ----------
  function openOpts(){
    const d = el(`<dialog><h3 style="margin-top:0">⚙ Optionen</h3>
      <label class="tg" style="white-space:normal;margin:10px 0"><input type="checkbox" style="width:auto" data-k="timeshift"> Zurückspulen: speichert den laufenden Sender mit (braucht doppelt so viel Internet und bis zu etwa 2 GB Platz)</label>
      <label class="tg" style="white-space:normal;margin:10px 0"><input type="checkbox" style="width:auto" data-k="preload"> Schnelles Umschalten: lädt den nächsten Sender schon vor</label>
      <label class="tg" style="white-space:normal;margin:10px 0"><input type="checkbox" style="width:auto" data-k="wechsel"> Fliegender Wechsel: das neue Bild gleitet beim Umschalten herein</label>
      <label class="tg" style="white-space:normal;margin:10px 0"><input type="checkbox" style="width:auto" data-k="startpage"> Beim Öffnen die Startseite zeigen</label>
      <label class="tg" style="white-space:normal;margin:10px 0"><input type="checkbox" style="width:auto" data-k="ampel"> Sender-Ampel: prüft die Sender, die gerade zu sehen sind, im Hintergrund</label>
      <label class="tg" style="white-space:normal;margin:10px 0"><input type="checkbox" style="width:auto" data-k="standby"> Ersatzquelle bereithalten: hakt ein Sender, übernimmt sofort die zweite Quelle</label>
      <label class="tg" style="white-space:normal;margin:10px 0"><input type="checkbox" style="width:auto" data-k="adskip"> Werbung in Aufnahmen überspringen</label>
      <p class="row"><button class="btn" data-tv>📡 Eigener TV-Empfang</button><button class="btn" data-nums>🔢 Meine Senderliste</button><button class="btn" data-dienste>🎬 Meine Dienste</button><button class="btn" data-umzug>🚚 Umsteigen</button><button class="btn" data-wechsel>🔁 Wechsel-Woche</button><button class="btn" data-ord>📁 Speicherort der Aufnahmen</button><button class="btn" data-wiz>👋 Schnellstart</button></p>
      <p class="meta"><span id="verInfo"></span> <button class="btn" data-up>Nach Updates suchen</button></p>
      <div class="row" style="justify-content:space-between;margin-top:14px"><button class="btn" data-r>Zapping-Geschmack zurücksetzen</button><button class="btn" data-x>Fertig</button></div></dialog>`);
    document.body.appendChild(d); d.onclose = () => d.remove(); d.querySelector('[data-x]').onclick = () => d.close(); d.querySelector('[data-dienste]').onclick = () => { d.close(); Komfort.dienste(); }; d.querySelector('[data-wechsel]').onclick = () => { d.close(); show('wechsel'); };
    if (Mehr.up) $('verInfo').textContent = 'Version ' + Mehr.up.version; d.querySelector('[data-up]').onclick = async e => { e.target.textContent = 'Suche …'; const u = await Mehr.checkUpdate(true); if (u && u.available) { d.close(); Mehr.openUpdate(); } else e.target.textContent = u && !u.error ? 'Du hast die neueste Version ✓' : 'Gerade nicht erreichbar'; };
    d.querySelector('[data-ord]').onclick = () => { d.close(); Komfort.openOrdner(); };
    d.querySelector('[data-tv]').onclick = () => { d.close(); Extra.openTuner(); }; d.querySelector('[data-wiz]').onclick = () => { d.close(); Extra.wizard(); };
    d.querySelector('[data-r]').onclick = e => { for (const k in taste) delete taste[k]; store.set('taste', taste); e.target.textContent = 'Zurückgesetzt ✓'; };
    d.querySelectorAll('[data-k]').forEach(c => { c.checked = store.get(c.dataset.k, true) !== false; c.onchange = () => { store.set(c.dataset.k, c.checked); if (!c.checked && c.dataset.k === 'timeshift' && !ts.on) tsStop(); if (!c.checked && c.dataset.k === 'preload') clearPreload(); }; });
    d.showModal();
  }

  // ---------- Verbindung zum Player ----------
  let playing = null, startedAt = 0;
  function onPlay(ch){
    Komfort.last = ch;
    Mehr.hovOff();
    if (ts.keep && ts.keep !== ch) { ts.keep = null; tsStop(); }
    if (heroStop) { cleanup && cleanup(); cleanup = null; } startedAt = Date.now(); playing = null; paintRec(); subBtn.hidden = isRadio(ch) && ch.url === 'akr:live';
    video.style.visibility = ch.url === 'akr:live' ? 'hidden' : '';
    if (!ch.vod && !ch.url.startsWith('/')) { history_ = [ch.url, ...history_.filter(u => u !== ch.url)].slice(0, 20); store.set('history', history_); }
    setTimeout(report, 100);
  }
  function onStop(){ if (!ts.keep) tsStop(); radio.stop(); SUB.buf = []; SUB.n = 0; }
  function onPlaying(ch, src, w){
    if (ts.keep) { ts.keep = null; if (ts.src !== src) tsStop(); }
    const first = playing !== src; playing = src; if (!first) return; Mehr.lived(src, true, Date.now() - startedAt);
    if (w.alt) toast(`„${esc(ch.name)}“ läuft über einen Ersatz-Stream.`, [], 4000);
    if (w.alt) { good[ch.url] = { u: src.url, t: Date.now() }; store.set('goodSrc', good); }
    if (SUB.on) { if (SUB.busy) { SUB.skip = true; subText(''); } hook(); } report();
    const token = playToken; setTimeout(() => { if (token === playToken) preloadNeighbours(); }, 2500);
    ts.timer = setTimeout(() => { if (token === playToken && !w.native) tsStart(src); }, 12000); // erst wenn man wirklich dranbleibt
  }
  function onClose(){ dropFrame(); Haus.wxWeg(); ts.keep = null; tsStop(); clearPreload(); playing = null; showMsg(''); document.body.classList.remove('kino'); if (SUB.on) subOff(); paintRec(); setTimeout(report, 100); Mehr.onClose(); }
  setInterval(() => { if (current && !video.paused && !current.vod && Date.now() - startedAt > 60000) learn(current, .15); }, 60000);
  let first = true;
  function onList(){ Mehr.onList(); Haus.onList(); if (view !== 'sender') show(view); subResume(); if (first) { first = false; loadRecs(); loadEpgFor(homeCountries()); pollSport(); if (store.get('rc', '')) startRemote().catch(() => {}); } }
  let epT; function onEpg(){ Haus.onEpg(); clearTimeout(epT); epT = setTimeout(() => { if (view === 'guide') paintGuide(); if (view === 'suche' && sq.trim()) runSearch(); if (view === 'start') Mehr.onEpg(); }, 300); }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { document.body.classList.remove('kino'); const m = $('multi'); if (m && !document.querySelector('dialog[open]') && !document.fullscreenElement) { m._close(); e.stopPropagation(); } } }, true);
  addEventListener('pagehide', () => { if (ts.id) navigator.sendBeacon && navigator.sendBeacon(API + `/ts/${ts.id}/stop`); });
  show(/[?&](q|play)=/.test(location.search) || store.get('startpage', true) === false ? 'sender' : 'start');

  const neuLesen = () => { teams = store.get('teams', []); mine = store.get('mein', { on: false, items: [], filler: '' }); mineKey = ''; pollSport(); };
  const x = { neuLesen, findProg, findCh, openRemote, askNotify, sportChannel, get teams(){ return teams; }, $, el, post, get, toast, notify, img, dur, byUrl, isRadio, isExt, rankOf, nowOf, allowed, PAYTV, homeCountries, mini, playVod, playMedia, show, prog, loadRecs, sportHtml, loadSportRow,
    hold(fn){ heroStop = 1; cleanup = () => { heroStop = null; fn(); }; }, get view(){ return view; }, get history(){ return history_; }, get reminders(){ return reminders; }, get recItems(){ return recItems; } };
  return { takeStandby, holdFrame, dropFrame, x, mergeDoubles, sourcesOf, badSource, hlsConfig, takePreload, onPlay, onPlaying, onStop, onClose, onList, onEpg, addRadio, radio, prog, show, record, _t: { ts, backTo, goLive, pre, SUB, behind, handleGame, get games(){ return games; }, vWelt, autoMine, mine: () => mine, rc: () => rc, taste, command } };
})();
