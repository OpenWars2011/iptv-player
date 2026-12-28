// Zweite Erweiterung der Oberfläche: Sender-Ampel, Updates, neue Startseite, verpasste Sendungen,
// Serien-Autopilot, Weiterschauen auf allen Geräten und Heimat-Paket. Baut auf index.html und plus.js auf.
window.Mehr = (() => {
  const { $, el, post, get, toast, img, dur, byUrl, isRadio, isExt, rankOf, nowOf, allowed, PAYTV, homeCountries, mini, playVod, playMedia, show, prog, notify } = Plus.x;
  const V = $('view'), mins = ms => Math.max(1, Math.round(ms / 60000));
  const day = t => { const d = new Date(t), n = new Date(); return d.toDateString() === n.toDateString() ? 'heute' : d.toDateString() === new Date(+n + 864e5).toDateString() ? 'morgen' : d.toDateString() === new Date(n - 864e5).toDateString() ? 'gestern' : d.toLocaleDateString('de', { weekday: 'short', day: 'numeric', month: 'numeric' }); };
  const hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  const good = c => allowed(c) && !isExt(c) && !PAYTV.test(c.name) && light(c) !== 'r';

  // ---------- Sender-Ampel ----------
  // Prüft im Hintergrund nur die Sender, die gerade zu sehen sind. Grün = läuft, Gelb = wackelig, Rot = aus.
  const LAMP = { g: 'Läuft', y: 'Wackelig: klappt nicht immer', r: 'Antwortet gerade nicht', '': 'Noch nicht geprüft' };
  const lamp = ch => { const l = light(ch); return `<i class="lamp ${l}" title="${LAMP[l]}"></i>`; };
  const asked = new Map(); // url -> Anzahl Nachfragen
  function lamps(){ document.querySelectorAll('[data-u] .lamp').forEach(i => { const ch = byUrl(i.closest('[data-u]').dataset.u); if (!ch) return; const l = light(ch); if (i.className !== 'lamp ' + l) { i.className = 'lamp ' + l; i.title = LAMP[l]; } }); }
  async function watch(){
    if (document.hidden || !list.length || store.get('ampel', true) === false || serverOk === false) return;
    const need = [];
    for (const n of document.querySelectorAll('.card[data-url],.tile[data-u],.grow[data-u]')) {
      const r = n.getBoundingClientRect(); if (!r.width || r.bottom < -100 || r.right < -200 || r.left > innerWidth + 200) continue; if (r.top > innerHeight + 200) { if (n.classList.contains('card')) break; continue; }
      const ch = byUrl(n.dataset.url || n.dataset.u); if (!ch || isResolved(ch) || (light(ch) === 'g' && checkMap[ch.url] !== undefined)) continue;
      for (const c of [ch, ...(checkMap[ch.url] === false ? (ch.alts || []).filter(a => !a.frem).slice(0, 3) : [])]) if (checkMap[c.url] === undefined && (asked.get(c.url) || 0) < 10) need.push(c);
      if (need.length >= 40) break;
    }
    const items = checkItems([...new Set(need)]); if (!items.length) return;
    items.forEach(i => asked.set(i.url, (asked.get(i.url) || 0) + 1)); await askCheck(items, false);
  }
  setInterval(() => watch().catch(() => {}), 3000);
  // Was beim Ansehen wirklich passiert, zählt mehr als jede Prüfung
  const lived = (src, ok, ms) => { if (!src || !/^https?:/.test(src.url) || src.vod) return; checkMap[src.url] = ok; if (ok && ms < 6000) delete weakMap[src.url]; post('/check', { items: [], erlebt: [{ url: src.url, ok, ms }] }).catch(() => {}); updateCardBadges(); };

  // ---------- Updates ----------
  let up = null;
  async function checkUpdate(force){
    try { up = await get('/update' + (force ? '?neu=1' : '')); } catch { return null; }
    const v = $('verInfo'); if (v) v.textContent = 'Version ' + up.version;
    if (up.available && !force && store.get('upSeen', '') !== up.latest) { store.set('upSeen', up.latest); toast(`<b>Version ${esc(up.latest)} ist da</b><br>Ein Klick genügt, deine Favoriten und Aufnahmen bleiben.`, [['Ansehen', openUpdate], ['Später']], 30000); }
    if (Plus.x.view === 'start') paintRows();
    return up;
  }
  function openUpdate(){
    const d = el(`<dialog><h3 style="margin-top:0">✨ Version ${esc(up.latest)}</h3><p class="meta">Du hast Version ${esc(up.version)}. Der Download ist ${Math.round(up.size / 1e6 * 10) / 10} MB gross.</p><div class="notes">${notes(up.notes)}</div><div class="bar" hidden style="height:8px;margin:12px 0"><i style="width:0"></i></div><p class="st meta"></p><div class="row" style="justify-content:flex-end"><button class="btn" data-x>Später</button>${up.local ? '<button class="btn on" data-go>Jetzt aktualisieren</button>' : ''}</div></dialog>`);
    document.body.appendChild(d); const st = d.querySelector('.st'), bar = d.querySelector('.bar'); d.onclose = () => d.remove(); d.querySelector('[data-x]').onclick = () => d.close();
    if (!up.local) st.textContent = 'Aktualisieren geht nur direkt am PC.';
    const go = d.querySelector('[data-go]'); if (go) go.onclick = async () => {
      if (Plus.x.recItems.some(r => r.status === 'laeuft') && !confirm('Gerade läuft eine Aufnahme. Sie wird durch das Update beendet. Trotzdem aktualisieren?')) return;
      go.disabled = true; bar.hidden = false; const old = up.version;
      try { await post('/update/install'); } catch (e) { st.textContent = e.message; go.disabled = false; return; }
      for (let i = 0; i < 400; i++) {
        await new Promise(r => setTimeout(r, 1500)); let x; try { x = await get('/update'); } catch { st.textContent = 'Der Player startet neu …'; continue; }
        if (x.version !== old) { st.textContent = 'Fertig! Die Seite lädt neu.'; return setTimeout(() => location.reload(), 800); }
        const p = x.progress; bar.firstElementChild.style.width = p.pct + '%'; st.textContent = p.state === 'fehler' ? 'Das hat nicht geklappt: ' + p.error : p.state === 'laden' ? `Lade herunter … ${p.pct} %` : 'Wird eingebaut …';
        if (p.state === 'fehler') { go.disabled = false; return; }
      }
      st.textContent = 'Das dauert ungewöhnlich lange. Starte den Player bitte einmal neu.';
    };
    d.showModal();
  }
  const notes = t => esc(t || '').split('\n').map(l => l.replace(/^#+\s*(.*)$/, '<b>$1</b>').replace(/^[-*]\s+/, '• ').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')).filter(l => !/`|SHA/i.test(l)).join('<br>');

  // ---------- Weiterschauen (Aufnahmen und Mediathek, von allen Geräten) ----------
  let weiter = [];
  const loadWeiter = async () => { try { weiter = (await get('/weiter')).items; } catch {} };
  const posOf = url => { const w = weiter.find(x => x.url === url); return w && w.pos > 20 ? w.pos : 0; };
  function savePos(){
    const c = current; if (!c || !c.vod || !(video.duration > 60) || !isFinite(video.duration)) return;
    const b = { url: c.url, name: c.name, from: [...c.src][0] || '', logo: c.logo, pos: video.currentTime, dur: video.duration, dev: 'PC' };
    if (b.pos < 20) return; const i = weiter.findIndex(x => x.url === b.url); if (i >= 0) weiter.splice(i, 1); if (b.pos < b.dur * .95) weiter.unshift({ ...b, t: Date.now() }); post('/weiter', b).catch(() => {});
  }
  setInterval(() => { if (!video.paused) savePos(); }, 10000); video.addEventListener('pause', savePos);
  const playOn = (w, at) => playVod({ url: w.url, name: w.name, logo: w.logo, from: w.from }, at);

  // ---------- Verpasst: passende Sendung in der Mediathek ----------
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  async function findVod(ch, e){
    const t = norm(e[2]), sub = norm(e[3]), len = (e[1] - e[0]) / 1000, q = e[2].replace(/\s*[:–(|].*$/, '').trim() || e[2];
    const items = (await get('/mediathek?q=' + encodeURIComponent(q))).items;
    const sc = x => { const T = norm(x.title), P = norm(x.topic), diff = Math.abs(x.t - e[0]) / 3600e3; let s = 0;
      if (T === t || P === t) s += 40; else if (T.includes(t) || (t.length > 5 && t.includes(T) && T.length > 5)) s += 28; else if (P && P.length > 3 && t.startsWith(P)) s += 20; else return -1;
      if (sub.length > 3 && T.includes(sub)) s += 45; if (diff < 1.5) s += 40; else if (diff < 20) s += 14; if (x.dur > len * .55 && x.dur < len * 1.35) s += 20; else if (x.dur < len * .35) s -= 45; return s; };
    return items.map(x => ({ x, s: sc(x), exact: norm(x.title) === t || Math.abs(x.t - e[0]) < 1.5 * 3600e3 || (sub.length > 3 && norm(x.title).includes(sub)) })).filter(y => y.s >= 30).sort((a, b) => b.s - a.s).slice(0, 4);
  }
  async function vodInto(box, ch, e, past){
    box.innerHTML = past ? '<p class="meta">Suche in der Mediathek …</p>' : '';
    try {
      const hit = await findVod(ch, e); if (!box.isConnected) return;
      if (!hit.length) { box.innerHTML = past ? `<p class="meta">In der Mediathek ist diese Sendung nicht zu finden.${/^(HU)$/.test([...ch.country][0]) ? ` Ungarische Sendungen gibt es oft auf <a target="_blank" rel="noopener" href="https://mediaklikk.hu/talalati-lista/?search=${encodeURIComponent(e[2])}">MediaKlikk ↗</a>.` : ''}</p>` : ''; return; }
      box.innerHTML = `<p style="margin:10px 0 6px"><b>${past ? (hit[0].exact ? '⟲ Hier ist sie, von Anfang an:' : 'Diese Ausgabe ist nicht da, aber:') : 'Schon in der Mediathek:'}</b></p>` + hit.map((h, i) => `<div class="li" data-i="${i}" style="cursor:pointer"><div class="x"><b>${esc(h.x.title)}</b><small>${esc(h.x.ch)} · ${day(h.x.t)} · ${Math.round(h.x.dur / 60)} Min.</small></div><button class="btn${i ? '' : ' on'}">▶ Ansehen</button></div>`).join('');
      box.onclick = x => { const l = x.target.closest('[data-i]'); if (l) { box.closest('dialog').close(); playMedia(hit[+l.dataset.i].x); } };
    } catch { if (box.isConnected) box.innerHTML = past ? '<p class="meta">Die Mediathek ist gerade nicht erreichbar.</p>' : ''; }
  }

  // ---------- Serien-Autopilot ----------
  let serien = [];
  const news = () => serien.reduce((n, s) => n + s.items.filter(x => x.neu).length, 0);
  async function loadSerien(){ try { serien = (await get('/serien')).items; } catch { return; } const b = document.querySelector('.nav [data-v=serien]'), n = news(); if (b) b.innerHTML = '📚 Serien' + (n ? ` <span class="cnt">${n}</span>` : ''); if (Plus.x.view === 'serien') paintSerien(); }
  const plainTitle = e => e[2].replace(/\s*\((\d+(\/\d+)?|Folge[^)]*|Teil[^)]*|WH|Wdh\.?)\)\s*$/i, '').replace(/\s*[-–,:]?\s*(Folge|Episode|Staffel)\s+\d+.*$/i, '').trim();
  function serie(ch, e){
    const can = !isRadio(ch) && !isExt(ch) && !!epgFor(ch) && ch._ek && ch._ek[0] !== 'MINE';
    const d = el(`<dialog><h3 style="margin-top:0">📚 Serien-Autopilot</h3><p class="meta">Der Player achtet ab jetzt auf jede neue Folge.</p><label>Titel <input data-t value="${esc(plainTitle(e))}" style="width:100%"></label>
      <label class="tg" style="white-space:normal;margin:12px 0"><input type="checkbox" style="width:auto" data-r ${can ? 'checked' : 'disabled'}> Jede neue Folge auf ${esc(ch.name)} aufnehmen${can ? '' : ' (bei diesem Sender nicht möglich)'}</label>
      <label class="tg" style="white-space:normal;margin:12px 0"><input type="checkbox" style="width:auto" data-m checked> Neue Folgen aus der Mediathek zeigen</label><p class="meta">Zum Aufnehmen muss der PC an sein und der Player laufen, gern im Hintergrund. Ist das nicht der Fall, bleibt dir oft die Mediathek.</p>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-x>Abbrechen</button><button class="btn on" data-ok>Einschalten</button></div></dialog>`);
    document.body.appendChild(d); d.onclose = () => d.remove(); d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('[data-ok]').onclick = async x => {
      const rec = d.querySelector('[data-r]').checked, vod = d.querySelector('[data-m]').checked; if (!rec && !vod) return toast('Wähl mindestens eine der beiden Möglichkeiten.');
      x.target.disabled = true; x.target.textContent = 'Einen Moment …';
      try { const s = await post('/serien', { title: d.querySelector('[data-t]').value, name: ch.name, logo: ch.logo, path: can ? proxied(Plus.sourcesOf(ch)[0]) : '', cc: can ? ch._ek[0] : '', key: can ? ch._ek[1] : '', rec, vod }); d.close(); await loadSerien(); Plus.x.loadRecs();
        toast(`<b>${esc(s.title)}</b> läuft jetzt auf Autopilot.${s.next ? `<br>Nächste Folge ${day(s.next[0])} um ${hm(s.next[0])}.` : ''}`, [['Meine Serien', () => show('serien')]]); }
      catch (y) { toast(esc(y.message)); x.target.disabled = false; x.target.textContent = 'Einschalten'; }
    };
    d.showModal();
  }
  function vSerien(){ paintSerien(); loadSerien(); Plus.x.loadRecs(); }
  function paintSerien(){
    const recs = Plus.x.recItems;
    V.innerHTML = `<h2>📚 Meine Serien</h2><p class="hint">Der Autopilot nimmt jede neue Folge auf und sammelt neue Folgen aus der Mediathek. Eine Serie fügst du im TV-Guide hinzu: Sendung anklicken, dann „Serie“.</p>`
      + (serien.map(s => `<section class="ser" data-id="${s.id}"><div class="li">${img(s.logo)}<div class="x"><b>${esc(s.title)}</b><small>${esc(s.name)} · ${[s.rec ? (s.next ? `nächste Aufnahme ${day(s.next[0])} ${hm(s.next[0])}` : 'keine Folge in den nächsten 24 Stunden') : '', s.recorded ? s.recorded + ' geplant oder aufgenommen' : ''].filter(Boolean).join(' · ')}${s.err ? ' · ⚠ ' + esc(s.err) : ''}</small></div><button class="btn" data-del>Beenden</button></div>
        ${s.items.length ? `<div class="rowx">${s.items.map((x, i) => `<button class="tile" data-i="${i}"><div class="tx">${x.neu ? '<span class="cnt">neu</span> ' : ''}<b>${esc(x.title)}</b><small>${esc(x.ch)} · ${day(x.t)} · ${Math.round(x.dur / 60)} Min.</small></div></button>`).join('')}</div>` : s.vod ? '<p class="hint">In der Mediathek ist gerade keine Folge.</p>' : ''}</section>`).join('') || '<div class="empty"><b>Noch keine Serie</b><p>Zum Beispiel Tatort, die Sendung mit der Maus oder deine Lieblings-Doku.</p><button class="btn on" data-g>Zum TV-Guide</button></div>')
      + (recs.some(r => r.serie) ? '<h2>Aufgenommene und geplante Folgen<button class="btn" data-a>Alle Aufnahmen</button></h2>' + recs.filter(r => r.serie).slice(0, 12).map(r => `<div class="li"><div class="x"><b>${esc(r.title)}</b><small>${esc(r.name)} · ${day(r.start)} ${hm(r.start)} · ${{ geplant: '⏰ geplant', laeuft: '● läuft', fertig: 'fertig', fehler: '⚠ fehlgeschlagen' }[r.status]}</small></div>${r.secs ? `<button class="btn" data-rec="${r.id}">▶ Ansehen</button>` : ''}</div>`).join('') : '');
    V.onclick = e => {
      if (e.target.closest('[data-g]')) return show('guide'); if (e.target.closest('[data-a]')) return show('aufnahmen');
      const rr = e.target.closest('[data-rec]'); if (rr) { const r = recs.find(x => x.id === rr.dataset.rec); return playVod({ url: `/rec/${r.id}/index.m3u8`, name: r.title, logo: r.logo, from: 'Aufnahme · ' + r.name }); }
      const b = e.target.closest('.ser'), s = b && serien.find(x => x.id === b.dataset.id); if (!s) return;
      if (e.target.closest('[data-del]')) { if (confirm(`Autopilot für „${s.title}“ beenden? Schon gemachte Aufnahmen bleiben.`)) post(`/serien/${s.id}/delete`).then(loadSerien); return; }
      const i = e.target.closest('[data-i]'); if (i) { post(`/serien/${s.id}/gesehen`).then(loadSerien).catch(() => {}); playMedia({ ...s.items[+i.dataset.i], topic: s.title, text: '' }); }
    };
  }

  // ---------- Heimat-Paket ----------
  const HCC = 'HU DE AT CH IT ES PT TR HR BA RS XK AL MK RO BG UA PL CZ SK SI GR FR NL GB US BR'.split(' '); let heimat = {};
  const wIcon = (c, day) => c === 0 ? (day ? '☀️' : '🌙') : c < 3 ? '🌤' : c === 3 ? '☁️' : c < 50 ? '🌫' : c < 68 ? '🌧' : c < 80 ? '🌨' : c < 83 ? '🌦' : c < 87 ? '🌨' : '⛈';
  const loadHeimat = async cc => { if (!heimat[cc] || Date.now() - heimat[cc].at > 10 * 60000) try { heimat[cc] = { ...await get('/heimat?c=' + cc), at: Date.now() }; } catch {} return heimat[cc]; };
  const ofCountry = (cc, radio) => list.filter(c => c.country.has(cc) && isRadio(c) === radio && good(c) && c.url !== 'akr:live').map(c => [(isResolved(c) ? 0 : 40) + (nowOf(c) ? 0 : 60) + (c.logo ? 0 : 30) + (c.geo ? 40 : 0) + (light(c) === 'g' ? -15 : 0) + Math.min(rankOf(c), 400) / 4 + (c.cat.has('general') || c.cat.has('news') ? -8 : 0) + c.name.length / 10, c]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const newsLi = (n, src) => `<a class="nw" target="_blank" rel="noopener" href="${esc(n.link)}">${n.img ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(n.img)}" alt="" onerror="this.remove()">` : ''}<b>${esc(n.title)}</b><small>${esc(src)}${n.date ? ' · ' + (Date.now() - n.date < 864e5 ? hm(n.date) : day(n.date)) : ''}</small></a>`;
  const setHeimat = cc => { store.set('heimat', cc); if (cc) loadEpgFor([cc]); };
  function vHeimat(){
    const cc = store.get('heimat', '');
    if (!cc) { V.innerHTML = `<div class="empty"><b>🏡 Wo bist du zu Hause?</b><p>Wähl dein Heimatland. Dann hast du Sender, Radio, Nachrichten und Wetter von dort an einem Ort.</p><div class="flags">${HCC.map(c => `<button class="btn" data-c="${c}">${flag(c)} ${esc(countryLabel(c))}</button>`).join('')}</div></div>`; V.onclick = e => { const b = e.target.closest('[data-c]'); if (b) { setHeimat(b.dataset.c); show('heimat'); } }; return; }
    loadEpgFor([cc]); const tv = ofCountry(cc, false).slice(0, 40), ra = ofCountry(cc, true).slice(0, 30);
    V.innerHTML = `<div class="hhead"><div><h2>${flag(cc)} ${esc(countryLabel(cc))}</h2><p id="hw" class="meta">Lade …</p></div><select id="hc" aria-label="Heimatland">${HCC.map(c => `<option value="${c}">${flag(c)} ${esc(countryLabel(c))}</option>`).join('')}</select></div>
      <h2>Fernsehen<button class="btn" data-all>Alle Sender</button></h2><div class="rowx">${tv.map(c => tile(c)).join('') || '<p class="hint">Keine freien Sender gefunden.</p>'}</div>${ra.length ? `<h2>Radio</h2><div class="rowx">${ra.map(c => tile(c)).join('')}</div>` : ''}<div id="hn"></div>`;
    $('hc').value = cc; $('hc').onchange = () => { setHeimat($('hc').value); show('heimat'); };
    V.onclick = e => { const t = e.target.closest('[data-u]'); if (t) return play(byUrl(t.dataset.u)); if (e.target.closest('[data-all]')) { state.country = [cc]; state.lang = []; state.cat = []; state.q = ''; refresh(); show('sender'); } };
    loadHeimat(cc).then(h => { if (!h || !$('hw') || $('hc').value !== cc) return; const w = h.weather;
      $('hw').textContent = w ? `${wIcon(w.code, w.day)} ${h.city}: ${w.temp}°, heute ${w.min}° bis ${w.max}° · dort ist es ${new Date().toLocaleTimeString('de', { hour: '2-digit', minute: '2-digit', timeZone: w.tz })} Uhr` : '';
      $('hn').innerHTML = h.news.length ? `<h2>Nachrichten von zu Hause <small class="meta">${esc(h.source)}</small></h2><div class="nws">${h.news.map(n => newsLi(n, h.source)).join('')}</div>` : ''; });
  }

  // ---------- Startseite ----------
  // Szenenbild aus dem TV-Programm; fehlt es oder lädt es nicht, bleibt die Kachel mit dem Senderlogo
  const klein = u => /files\.fairu\.app\/[^?]+$/.test(u) ? u + '?width=640' : u, szene = e => e && e[5] ? `<img class="sz" loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${esc(klein(e[5]))}" alt="" onerror="this.parentNode.classList.remove('mitsz');this.remove()">` : '';
  function tile(ch, sub){
    const e = nowOf(ch), pct = e ? Math.min(100, (Date.now() - e[0]) / (e[1] - e[0]) * 100) : 0, f = [...ch.country].find(c => /^[A-Z]{2}$/.test(c));
    return `<button class="tile" data-u="${esc(ch.url)}"><div class="pic${e && e[5] ? ' mitsz' : ''}" style="--h:${hue(ch.name)}">${szene(e)}${img(ch.logo) || `<span>${esc(ch.name.slice(0, 3))}</span>`}${lamp(ch)}${e ? `<em>noch ${mins(e[1] - Date.now())} Min.</em>` : ''}</div>${e ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}<div class="tx"><b>${esc(e ? e[2] : ch.name)}</b><small>${esc(sub || (e ? ch.name : [...ch.cat].filter(c => c !== 'undefined').map(catLabel).join(', ')) || ch.name)}${f && !e ? ' ' + flag(f) : ''}</small></div></button>`;
  }
  const ptile = (ch, e, tag) => `<button class="tile" data-u="${esc(ch.url)}" data-s="${e[0]}"><div class="pic${e[5] ? ' mitsz' : ''}" style="--h:${hue(ch.name)}">${szene(e)}${img(ch.logo) || `<span>${esc(ch.name.slice(0, 3))}</span>`}<em>${esc(tag)}</em></div><div class="tx"><b>${esc(e[2])}</b><small>${esc(ch.name)}${e[3] ? ' · ' + esc(e[3]) : ''}</small></div></button>`;
  const CH = { '': 'Alles', news: 'Nachrichten', sports: 'Sport', film: 'Filme & Serien', kids: 'Kinder', documentary: 'Doku & Wissen', music: 'Musik' }; let chip = '';
  const RX = { news: /nachrichten|tagesschau|heute|journal|zib|hírad|news|aktuell/i, sports: /sport|fu(ss|ß)ball|bundesliga|ski|tennis|biathlon|formel|foci|handball|hockey/i, film: /film|krimi|thriller|drama|komödie|spielfilm|serie|tatort/i, kids: /kinder|maus|zeichentrick|trickfilm|mese/i, documentary: /doku|reportage|wissen|natur|geschichte|expedition|terra/i, music: /musik|konzert|charts|live in/i };
  // Filme erkennt man oft nur an der Länge: 75 bis 200 Minuten mit Handlung, aber keine Show, kein Sport
  const isFilm = e => { const l = (e[1] - e[0]) / 60000; return l >= 75 && l <= 200 && !!e[4] && !/sport|\bcup\b|fu(ss|ß)ball|shopping|panorama|magazin|show\b|gala|kon[zc]ert|musi[kg]|talk|nachricht|doku|report|\blive|rückblick|gottesdienst|moder|gäste|gast\b|wetter|telenovela|folgen/i.test(e[2] + ' ' + (e[3] || '') + ' ' + e[4]); };
  const inChip = (c, chip) => { if (!chip) return true; const k = { news: ['news', 'business', 'weather'], sports: ['sports'], film: ['movies', 'series', 'crime', 'comedy'], kids: ['kids', 'animation'], documentary: ['documentary', 'science', 'education', 'travel', 'culture'], music: ['music'] }[chip]; if (k.some(x => c.cat.has(x))) return true; const e = nowOf(c); return !!e && (RX[chip].test(e[2] + ' ' + (e[3] || '')) || (chip === 'film' && isFilm(e) && c.country.size === 1 && ['DE', 'AT', 'CH'].some(x => c.country.has(x)))); };
  const VODCH = /^(das erste|ard|zdf|zdfneo|zdfinfo|arte|3sat|orf|kika|phoenix|wdr|ndr|swr|br|mdr|hr|rbb|one|srf|tagesschau24)\b/i;
  const ROWS = {
    update: ['Update', 1], haus: ['Andere Geräte'], weiter: ['Weiterschauen'], lust: ['Worauf hast du Lust?'], serien: ['Neue Folgen deiner Serien'], wunsch: ['Wunschfilme'], bald: ['Gemerkt aus der Mediathek'], kino: ['Gratis-Serien'], wechsel: ['Wechsel-Woche'], live: ['Jetzt live'], abend: ['Heute Abend'], filme: ['Gute Filme heute Abend'], nummern: ['Meine Senderliste'], favs: ['Meine Favoriten'], themen: ['Sendungen nach Thema'], verpasst: ['Verpasst? Von Anfang an'], sport: ['Sport heute'], heimat: ['Heimat'], media: ['Neu in der Mediathek'], ak: ['Aktienkompass'], merk: ['Erinnerungen und Aufnahmen'],
  };
  const order = () => { const o = store.get('startRows', []).filter(k => ROWS[k]); if (!o.length) return Object.keys(ROWS); const K = Object.keys(ROWS); K.forEach((k, i) => { if (!o.includes(k)) o.splice(i ? o.indexOf(K[i - 1]) + 1 : 0, 0, k); }); return ['update', ...o.filter(k => k !== 'update')]; }; // neue Reihen kommen an ihren Platz, die eigene Reihenfolge bleibt
  const uniq = a => a.filter((c, i) => c && a.indexOf(c) === i);
  const liveAll = () => list.filter(c => !isRadio(c) && good(c) && nowOf(c)).map(c => [rankOf(c), c]).filter(x => x[0] < 500).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const histL = () => uniq(Plus.x.history.map(byUrl)).filter(c => !isExt(c)).slice(0, 12);
  const row = (t, h, btn = '') => h ? `<h2>${t}${btn}</h2><div class="rowx">${h}</div>` : '';
  let liveCache = [], homeMedia = [], heroI = 0, heroL = [], heroT = 0, heroM = null;
  const LUST = { film: ['🎬', 'Filme & Serien', 265], sports: ['⚽', 'Sport', 145], documentary: ['🌍', 'Doku & Wissen', 195], kids: ['🧸', 'Kinder', 35], news: ['📰', 'Nachrichten', 215], music: ['🎵', 'Musik', 325] };
  const BUILD = {
    lust: () => { if (liveCache.length < 8) return ''; const da = new Set(); return `<h2>Worauf hast du Lust?</h2><div class="lust">${Object.entries(LUST).map(([k, [i, n, h]]) => { const L = liveCache.filter(c => inChip(c, k)), c = L.find(c => nowOf(c)[5] && !da.has(nowOf(c)[5])), e = c && nowOf(c); if (e) da.add(e[5]); return L.length ? `<button data-lust="${k}" style="--h:${h}">${szene(e)}<b><span>${i}</span> ${n}</b><small>${L.length === 1 ? '1 Sendung läuft' : L.length + ' Sendungen laufen'}</small></button>` : ''; }).join('')}</div>`; },
    update: () => up && up.available ? `<div class="upd"><div><b>✨ Version ${esc(up.latest)} ist da</b><small>Ein Klick genügt. Favoriten, Konto und Aufnahmen bleiben.</small></div><button class="btn on" data-up>Aktualisieren</button></div>` : '',
    weiter: () => row('Weiterschauen', weiter.slice(0, 10).map((w, i) => `<button class="tile" data-w="${i}"><div class="pic" style="--h:${hue(w.name)}">${img(w.logo) || '<span>▶</span>'}<em>${w.dur ? `noch ${mins((w.dur - w.pos) * 1000)} Min.` : dur(w.pos)}${w.dev === 'Handy' ? ' · 📱' : ''}</em></div><div class="bar"><i style="width:${w.dur ? w.pos / w.dur * 100 : 5}%"></i></div><div class="tx"><b>${esc(w.name)}</b><small>${esc(w.from)}</small></div></button>`).join('') + histL().map(c => tile(c)).join('')),
    serien: () => { const n = serien.flatMap(s => s.items.filter(x => x.neu).map(x => ({ s, x }))).slice(0, 12); return row('Neue Folgen deiner Serien', n.map(({ s, x }) => `<button class="tile" data-ns="${s.id}|${s.items.indexOf(x)}"><div class="pic" style="--h:${hue(s.title)}">${img(s.logo) || '<span>📚</span>'}<em>neu</em></div><div class="tx"><b>${esc(x.title)}</b><small>${esc(s.title)} · ${Math.round(x.dur / 60)} Min.</small></div></button>`).join(''), '<button class="btn" data-go="serien">Alle Serien</button>'); },
    live: () => { const L = liveCache.filter(c => inChip(c, chip)).slice(0, 30); return liveCache.length ? `<h2>Jetzt live<button class="btn" data-go="guide">Ganzer TV-Guide</button></h2><div class="chipsx">${Object.entries(CH).map(([k, n]) => `<button data-chip="${k}" class="${k === chip ? 'on' : ''}">${n}</button>`).join('')}</div><div class="rowx">${L.map(c => tile(c)).join('') || '<p class="hint">Dazu läuft gerade nichts auf den grossen Sendern.</p>'}</div>` : homeCountries().some(c => epg[c] instanceof Promise) ? `<h2>Jetzt live</h2><div class="rowx">${'<div class="tile skel"><div class="pic"></div><div class="tx"><b>&nbsp;</b><small>&nbsp;</small></div></div>'.repeat(6)}</div>` : ''; },
    haus: () => window.Haus ? Haus.rowG() : '',
    wunsch: () => window.Haus ? Haus.rowW() : '',
    bald: () => window.Haus ? Haus.rowM() : '',
    kino: () => window.Kino ? Kino.row() : '',
    wechsel: () => window.Kino ? Kino.rowW() : '',
    nummern: () => window.Komfort ? Komfort.rowNums(tile) : '',
    filme: () => window.Komfort ? Komfort.rowFilme(liveCache, ptile) : '',
    themen: () => { // nach Sendungen statt nach Sendern: was läuft, und was in der nächsten Stunde anfängt
      const n = Date.now(), seen = new Set(), once = e => { const k = norm(e[2]); return !seen.has(k) && seen.add(k); }, NAME = { film: '🎬 Filme & Serien', documentary: '🌍 Doku & Wissen', sports: '⚽ Sport', kids: '🧸 Kinder', news: '📰 Nachrichten' };
      return Object.entries(NAME).map(([k, t]) => {
        const now = liveCache.filter(c => { const e = nowOf(c); return inChip(c, k) && !/shopping|sendeschluss|sendepause/i.test(e[2]) && (e[1] - n > 10 * 60000 || k === 'news') && once(e); }).slice(0, 12);
        const next = k === 'news' ? [] : liveCache.map(c => [c, (epgFor(c) || []).find(e => e[0] > n && e[0] < n + 3600e3 && e[1] - e[0] > 15 * 60000)]).filter(([c, e]) => e && (RX[k].test(e[2] + ' ' + (e[3] || '')) || (k === 'film' && isFilm(e))) && once(e)).slice(0, 8);
        return row(t, now.map(c => tile(c)).join('') + next.map(([c, e]) => ptile(c, e, 'ab ' + hm(e[0]))).join(''));
      }).join(''); },
    favs: () => row('Meine Favoriten', uniq([...favs].map(byUrl)).slice(0, 30).map(c => tile(c)).join('')),
    abend: () => {
      const n = new Date(), T = [[20, 15], [22, 15]].map(([h, m]) => new Date(n.getFullYear(), n.getMonth(), n.getDate(), h, m).getTime()).find(t => t > n - 20 * 60000); if (!T || !liveCache.length) return '';
      const L = liveCache.map(c => [c, (epgFor(c) || []).find(e => e[0] <= T + 60000 && e[1] > T + 60000)]).filter(([, e]) => e && e[0] > T - 40 * 60000 && e[1] - e[0] > 20 * 60000).slice(0, 24);
      return row(new Date(T).getHours() === 20 ? 'Heute Abend um 20:15' : 'Heute spät ab 22:15', L.sort((a, b) => !!b[1][5] - !!a[1][5]).map(([c, e]) => ptile(c, e, hm(e[0]) + ' · ' + mins(e[1] - e[0]) + ' Min.')).join('')).replace('class="rowx"', 'class="rowx gross"');
    },
    verpasst: () => { const n = Date.now(), L = liveCache.filter(c => VODCH.test(c.name)).slice(0, 14).flatMap(c => (epgFor(c) || []).filter(e => e[1] < n && e[1] > n - 14 * 3600e3 && e[1] - e[0] >= 40 * 60000).map(e => [c, e, (new Date(e[0]).getHours() >= 19 ? 60 : 0) + (RX.film.test(e[2] + e[3]) || RX.documentary.test(e[2] + e[3]) ? 15 : 0) - rankOf(c)])), seen = new Set(); return row('Verpasst? Von Anfang an', L.sort((a, b) => b[2] - a[2]).filter(([, e]) => !seen.has(norm(e[2])) && seen.add(norm(e[2]))).slice(0, 16).map(([c, e]) => ptile(c, e, day(e[0]) + ' ' + hm(e[0]))).join('')); },
    sport: () => `<h2>Sport heute<button class="btn" data-go="alarm">🔔 Alarm einstellen</button><button class="btn" data-href="/sport">Alle Ergebnisse</button></h2><div class="rowx" id="spRow">${Plus.x.sportHtml()}</div>`,
    heimat: () => {
      const cc = store.get('heimat', ''); if (!cc) return store.get('heimatNein', false) ? '' : `<h2>🏡 Heimat</h2><div class="flags">${HCC.slice(0, 16).map(c => `<button class="btn" data-hc="${c}">${flag(c)} ${esc(countryLabel(c))}</button>`).join('')}<button class="btn" data-hn>Brauche ich nicht</button></div>`;
      const h = heimat[cc]; return `<h2>${flag(cc)} Heimat: ${esc(countryLabel(cc))}<button class="btn" data-go="heimat">Mehr</button>${h && h.weather ? `<small class="meta">${wIcon(h.weather.code, h.weather.day)} ${esc(h.city)} ${h.weather.temp}°</small>` : ''}</h2><div class="rowx">${ofCountry(cc, false).slice(0, 14).map(c => tile(c)).join('')}</div>${h && h.news.length ? `<div class="rowx">${h.news.slice(0, 8).map(n => newsLi(n, h.source)).join('')}</div>` : ''}`; },
    media: () => row('Neu in der Mediathek', homeMedia.map((x, i) => `<button class="tile" data-m="${i}"><div class="pic" style="--h:${hue(x.ch)}"><span>${esc(x.ch.replace('ARTE.DE', 'ARTE'))}</span><em>${Math.round(x.dur / 60)} Min.</em></div><div class="tx"><b>${esc(x.title)}</b><small>${esc(x.topic)}</small></div></button>`).join(''), '<button class="btn" data-go="suche">Mehr</button>'),
    ak: () => row('Aktienkompass', list.filter(c => /^aktienkompass/i.test(c.name)).map(c => tile(c, c.url === 'akr:live' ? 'Radio · ' + ((nowOf(c) || [])[2] || 'Börsenradio') : '')).join('')),
    merk: () => { const L = [...Plus.x.reminders.map(r => ({ i: '⏰', t: r.title, n: r.name, s: r.start })), ...Plus.x.recItems.filter(r => r.status === 'geplant').map(r => ({ i: '⏺', t: r.title, n: r.name, s: r.start }))].sort((a, b) => a.s - b.s).slice(0, 10); return L.length ? '<h2>Erinnerungen und Aufnahmen</h2>' + L.map(r => `<div class="li"><span>${r.i}</span><div class="x"><b>${esc(r.t)}</b><small>${esc(r.n)} · ${day(r.s)} ${hm(r.s)}</small></div></div>`).join('') : ''; },
  };
  function start(){
    if (!list.length) return void (V.innerHTML = '<div class="loading">Lade Sender…</div>');
    const h = new Date().getHours(), name = account && (account.name || ''), cc = store.get('heimat', '');
    V.innerHTML = `<div class="greet"><div><b>${h < 5 ? 'Gute Nacht' : h < 11 ? 'Guten Morgen' : h < 18 ? 'Hallo' : 'Guten Abend'}${name ? ', ' + esc(name) : ''}</b><small>${new Date().toLocaleDateString('de', { weekday: 'long', day: 'numeric', month: 'long' })}</small></div><button class="btn" data-lucky>🎲 Überrasch mich</button><button class="btn" data-edit>✎ Anpassen</button></div><div id="hero"></div><div id="rows">${order().map(k => `<div data-row="${k}"></div>`).join('')}</div>`;
    V.onclick = click; heroI = 0; paintRows(); paintHero(true);
    Plus.x.loadSportRow(); if (!homeMedia.length) get('/mediathek?q=').then(d => { homeMedia = d.items.filter(x => x.dur > 1200).slice(0, 20); paintRow('media'); }).catch(() => {});
    loadWeiter().then(() => paintRow('weiter')); if (cc) { loadEpgFor([cc]); loadHeimat(cc).then(() => paintRow('heimat')); }
  }
  function paintRow(k){
    const b = V.querySelector(`[data-row="${k}"]`); if (!b) return; if (store.get('startHide', []).includes(k)) { b.innerHTML = ''; b._h = ''; return; }
    const html = BUILD[k](); if (html === b._h) return; b._h = html; // nur anfassen, was sich geändert hat, und Scrollpositionen behalten
    const pos = [...b.querySelectorAll('.rowx')].map(r => r.scrollLeft); b.innerHTML = html; [...b.querySelectorAll('.rowx')].forEach((r, i) => { if (pos[i]) r.scrollLeft = pos[i]; });
  }
  function paintRows(){ if (Plus.x.view !== 'start' || !$('rows')) return; liveCache = liveAll(); order().forEach(paintRow); if (heroL.length < 4 && liveCache.length > 4 && heroI < 2) { heroI = 0; paintHero(true); } }
  setInterval(() => { if (!document.hidden && !V.querySelector('.tile:hover')) paintRows(); }, 60000);
  function click(e){
    const q = s => e.target.closest(s); let t;
    if ((t = q('[data-go]'))) return show(t.dataset.go); if ((t = q('[data-href]'))) return void (location.href = t.dataset.href); if (q('[data-up]')) return openUpdate(); if (q('[data-edit]')) return edit();
    if (q('[data-lucky]')) { const L = liveCache.filter(c => c !== current).slice(0, 25); if (L.length) play(L[Math.floor(Math.random() * L.length)]); return; }
    if ((t = q('[data-lust]'))) { chip = t.dataset.lust; paintRow('live'); const r = V.querySelector('[data-row="live"]'); if (r) r.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start' }); return; }
    if ((t = q('[data-chip]'))) { chip = t.dataset.chip; return paintRow('live'); }
    if ((t = q('[data-hc]'))) { setHeimat(t.dataset.hc); paintRow('heimat'); return void loadHeimat(t.dataset.hc).then(() => paintRow('heimat')); } if (q('[data-hn]')) { store.set('heimatNein', true); return paintRow('heimat'); }
    if ((t = q('[data-w]'))) return playOn(weiter[+t.dataset.w]);
    if ((t = q('[data-ns]'))) { const [id, i] = t.dataset.ns.split('|'), s = serien.find(x => x.id === id); post(`/serien/${id}/gesehen`).then(loadSerien).catch(() => {}); return playMedia({ ...s.items[+i], topic: s.title, text: '' }); }
    if ((t = q('[data-m]'))) return playMedia(homeMedia[+t.dataset.m]); if ((t = q('[data-dot]'))) { heroI = +t.dataset.dot; return paintHero(); }
    if ((t = q('[data-info]'))) { const c = byUrl(t.dataset.info), n = nowOf(c); if (n) prog(c, n[0]); return; }
    if ((t = q('[data-u]'))) { const c = byUrl(t.dataset.u); if (c) t.dataset.s ? prog(c, +t.dataset.s) : play(c); }
  }
  // Grosses Bild oben: fünf Vorschläge im Wechsel, mit laufender Vorschau
  function heroOff(){ clearTimeout(heroT); if (heroM) { heroM.destroy(); heroM = null; } }
  function paintHero(fresh){
    const b = $('hero'); if (!b) return; heroOff();
    if (fresh) { const hist = histL().filter(c => !isRadio(c) && good(c)), prime = liveCache.filter(c => { const e = nowOf(c); return e && e[1] - Date.now() > 8 * 60000; }); heroL = uniq([hist[0], ...prime.filter(c => nowOf(c)[5] && !/nachrichten|teleshopping|dauerwerbe/i.test(nowOf(c)[2])).slice(0, 5), ...prime.slice(0, 5), ...(prime.length ? [] : list.filter(c => /^aktienkompass tv/i.test(c.name)))]).slice(0, 5); }
    const ch = heroL[heroI %= heroL.length || 1]; if (!ch) { b.innerHTML = ''; return; }
    const e = nowOf(ch), p = epgFor(ch), nx = e && p.find(x => x[0] >= e[1]);
    b.innerHTML = `<div class="hero" data-u="${esc(ch.url)}" style="--h:${hue(ch.name)}">${e && e[5] ? `<div class="hsz"><img referrerpolicy="no-referrer" src="${esc(e[5])}" alt="" onerror="this.parentNode.remove()"></div>` : ''}<div class="hl">${img(ch.logo)}</div><video muted playsinline></video><div class="ov"><small>${heroI === 0 && histL()[0] === ch ? 'Zuletzt gesehen' : 'Jetzt live'} · ${esc(ch.name)} ${lamp(ch)}</small><h3>${esc(e ? e[2] : ch.name)}</h3><p>${esc(e ? (e[3] || e[4] || '').slice(0, 170) : '')}</p>${e ? `<div class="hb"><div class="bar"><i style="width:${(Date.now() - e[0]) / (e[1] - e[0]) * 100}%"></i></div><small>${hm(e[0])} – ${hm(e[1])}${nx ? ` · danach ${esc(nx[2])}` : ''}</small></div>` : ''}<div class="row"><button class="btn on big">▶ Ansehen</button>${e ? `<button class="btn big" data-info="${esc(ch.url)}">Mehr</button>` : ''}<span style="flex:1"></span>${heroL.length > 1 ? `<div class="hth">${heroL.map((x, i) => { const y = nowOf(x); return `<button class="${i === heroI ? 'on' : ''}" data-dot="${i}" aria-label="Vorschlag ${i + 1}: ${esc(y ? y[2] : x.name)}" title="${esc(y ? y[2] : x.name)}"><span class="pic${y && y[5] ? ' mitsz' : ''}" style="--h:${hue(x.name)}">${szene(y)}${y && y[5] ? '' : img(x.logo)}</span><i></i></button>`; }).join('')}</div>` : ''}</div></div></div>`;
    if (current || document.hidden) return;
    const v = b.querySelector('video'); heroM = mini(v, ch, { onPlay: () => v.classList.add('an') }); Plus.x.hold(heroOff);
    if (heroL.length > 1) heroT = setTimeout(function next(){ if (document.hidden || V.querySelector('.hero:hover') || V.scrollTop > 300) return void (heroT = setTimeout(next, 4000)); heroI++; paintHero(); }, 15000);
  }
  // Maus kurz auf einem Sender halten: kleine Live-Vorschau
  let hov = null, hovT = 0;
  const hovOff = () => { clearTimeout(hovT); if (hov) { hov.m.destroy(); hov.v.remove(); hov = null; } };
  V.addEventListener('mouseover', e => {
    const t = e.target.closest('.tile[data-u]:not([data-s])'); if (hov && hov.t === t) return; hovOff(); if (!t || current || store.get('preload', true) === false || !matchMedia('(hover:hover)').matches) return;
    hovT = setTimeout(() => { const ch = byUrl(t.dataset.u); if (!ch || isRadio(ch) || !t.isConnected || current) return; const v = el('<video muted playsinline></video>'); t.querySelector('.pic').appendChild(v); hov = { t, v, m: mini(v, ch, { onPlay: () => v.classList.add('an'), onFail: hovOff }) }; }, 700);
  });
  V.addEventListener('mouseleave', hovOff); V.addEventListener('click', hovOff, true);
  function edit(){
    let o = order().slice(1), hide = new Set(store.get('startHide', []));
    const d = el('<dialog><h3 style="margin-top:0">✎ Startseite anpassen</h3><p class="meta">Haken weg = ausgeblendet. Mit den Pfeilen änderst du die Reihenfolge.</p><div data-l></div><div class="row" style="justify-content:space-between;margin-top:12px"><button class="btn" data-r>Zurücksetzen</button><button class="btn on" data-x>Fertig</button></div></dialog>'), L = d.querySelector('[data-l]');
    const draw = () => { L.innerHTML = o.map((k, i) => `<div class="li" style="padding:5px 10px"><label class="x tg" style="cursor:pointer"><input type="checkbox" style="width:auto" data-k="${k}" ${hide.has(k) ? '' : 'checked'}> ${ROWS[k][0]}</label><button class="btn" data-m="${i}|-1" ${i ? '' : 'disabled'} aria-label="nach oben">↑</button><button class="btn" data-m="${i}|1" ${i < o.length - 1 ? '' : 'disabled'} aria-label="nach unten">↓</button></div>`).join(''); };
    draw(); document.body.appendChild(d); d.onclose = () => { d.remove(); store.set('startRows', o); store.set('startHide', [...hide]); if (Plus.x.view === 'start') { heroOff(); start(); } };
    L.onchange = e => { const k = e.target.dataset.k; e.target.checked ? hide.delete(k) : hide.add(k); if (k === 'heimat' && e.target.checked) store.set('heimatNein', false); };
    L.onclick = e => { if (!e.target.dataset.m) return; const [i, x] = e.target.dataset.m.split('|').map(Number); [o[i], o[i + x]] = [o[i + x], o[i]]; draw(); };
    d.querySelector('[data-r]').onclick = () => { store.set('startRows', []); o = order().slice(1); hide = new Set(); draw(); }; d.querySelector('[data-x]').onclick = () => d.close(); d.showModal();
  }

  let begun = false;
  function onList(){ if (begun) return; begun = true; loadWeiter(); loadSerien().then(() => paintRow('serien')); setInterval(loadSerien, 10 * 60000); setTimeout(checkUpdate, 4000); setInterval(checkUpdate, 6 * 3600e3); }
  return { start, vSerien, vHeimat, serie, vodInto, lamp, lamps, lived, posOf, savePos, tile, onList, checkUpdate, openUpdate, get up(){ return up; }, onEpg: paintRows, onClose(){ if (Plus.x.view === 'start') { loadWeiter().then(() => { paintRows(); paintHero(true); }); } }, hovOff, _t: { findVod, liveAll, watch } };
})();
