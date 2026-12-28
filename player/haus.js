// Fünfte Erweiterung der Oberfläche (Version 2.4): fliegender Senderwechsel, eigenes Vollbild, Sportkalender,
// Wunschfilme und ein PC für die ganze Wohnung (Geräte koppeln, gleicher Stand, Sendung umziehen).
window.Haus = (() => {
  const { $, el, post, get, toast, notify, img, byUrl, isRadio, isExt, rankOf, nowOf, allowed, PAYTV, playVod, playMedia, prog, show, dur } = Plus.x;
  const V = $('view'), kl = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss');
  const isPc = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname), wrap = document.querySelector('.vwrap');
  const dlg = html => { const d = el(`<dialog>${html}</dialog>`); document.body.appendChild(d); d.onclose = () => d.remove(); d.addEventListener('click', e => { if (e.target.closest('[data-x]')) d.close(); }); d.showModal(); return d; };
  const tag = t => { const d = new Date(t), n = new Date(), m = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(n).setHours(0, 0, 0, 0)) / 864e5); return m === 0 ? 'heute' : m === 1 ? 'morgen' : d.toLocaleDateString('de', { weekday: 'short', day: 'numeric', month: 'short' }); };

  const rang = c => rankOf(c) + (/\b(jump|sputnik|klassik|kultur|aktuell|schlager|event|radio|\d ?live)\b/i.test(c.name) ? 300 : 0) - (/fernsehen/i.test(c.name) ? 50 : 0); // Radio-Ableger teilen sich oft das Programm mit dem Fernsehen

  // ---------- Fliegender Wechsel: altes Bild gleitet hinaus, das neue herein ----------
  let wx = null, richtung = 0, wxT;
  const ruhig = matchMedia('(prefers-reduced-motion:reduce)');
  function wxWeg(){ clearTimeout(wxT); if (wx) { wx.remove(); wx = null; } video.classList.remove('rein'); }
  function wechsel(ch){ // vor dem Umschalten, solange das alte Bild noch da ist
    const d = richtung; richtung = 0; wxWeg(); if (store.get('wechsel', true) === false || isExt(ch) || ch.url === 'akr:live') return;
    const e = !ch.vod && nowOf(ch), p = e ? Math.min(100, (Date.now() - e[0]) / (e[1] - e[0]) * 100) : 0;
    wx = el(`<div class="wx" data-d="${d}" aria-hidden="true"><div class="wxk">${img(ch.logo)}<div><b>${esc(ch.name)}</b>${e ? `<span>${esc(e[2])}</span><i><u style="width:${p}%"></u></i>` : ''}<small></small></div></div></div>`);
    if (video.videoWidth && video.readyState >= 2) { const c = document.createElement('canvas'); c.width = Math.min(1280, video.videoWidth); c.height = Math.round(c.width * video.videoHeight / video.videoWidth); try { c.getContext('2d').drawImage(video, 0, 0, c.width, c.height); wx.prepend(c); } catch {} }
    wrap.appendChild(wx); wxT = setTimeout(wxWeg, 60000);
  }
  function wxText(t){ if (!wx || wx.classList.contains('fertig')) return false; clearTimeout(wx._t); wx._t = setTimeout(() => { const s = wx && wx.querySelector('small'); if (s) s.textContent = t; }, 1200); return true; } // erst wenn es länger dauert
  function wxDa(){ // das neue Bild läuft
    if (!wx || wx.classList.contains('fertig')) return; clearTimeout(wx._t); clearTimeout(wxT); wx.classList.add('fertig'); const d = +wx.dataset.d; if (!ruhig.matches) { video.style.setProperty('--von', d ? d * 100 + '%' : '0'); video.classList.remove('rein'); void video.offsetWidth; video.classList.add('rein'); }
    wx.querySelector('small').textContent = ''; wxT = setTimeout(wxWeg, 3200);
  }
  video.addEventListener('animationend', () => video.classList.remove('rein'));

  // ---------- Vollbild mit allem: Nummern, Untertitel und Wechsel bleiben auch gross zu sehen ----------
  if (document.fullscreenEnabled) {
    const fs = el('<button class="fsb" title="Vollbild (F)" aria-label="Vollbild">⛶</button>'); video.setAttribute('controlslist', 'nofullscreen'); wrap.appendChild(fs);
    fs.onclick = () => gross(); video.addEventListener('dblclick', e => { e.preventDefault(); gross(); });
  }
  function gross(){ const B = document.body.classList; if (document.fullscreenElement) return document.exitFullscreen(); if (B.contains("kino")) return B.remove("kino"); setTimeout(() => { if (!document.fullscreenElement && !video.webkitDisplayingFullscreen && current) B.add("kino"); }, 900); (document.fullscreenEnabled ? wrap.requestFullscreen() : video.requestFullscreen ? video.requestFullscreen() : Promise.resolve(video.webkitEnterFullscreen && video.webkitEnterFullscreen())).catch(() => {}); }

  document.addEventListener("fullscreenchange", () => { if (document.fullscreenElement) document.body.classList.remove("kino"); });

  // ---------- Sportkalender ----------
  let kal = { t: 0, k: '', items: [], fehlt: [] }, kalVer = -1; const TV = new Map(), kOpt = () => store.get('kalender', {});
  const RENN = { f1: /formel[\s-]*(1|eins)\b|formula[\s-]*(1|one|uno)\b|forma[\s-]*1\b|\bf1\b/, irl: /indycar/, 'nascar-premier': /nascar/, 'nascar-secondary': /nascar/, 'nascar-truck': /nascar/ };
  const ALIAS = { munich: ['munchen'], cologne: ['koln'], england: ['anglia'], wales: [], prague: ['prag', 'praga'], vienna: ['wien', 'becs'], milan: ['mailand'], internazionale: ['inter'], turkiye: ['turkei', 'torokorszag'], 'united states': ['usa'] }, LEER = /^(club|sport|sporting|united|city|real|football|calcio|athletic|atletico|union|racing|women|sc|fc|1899)$/;
  const nHu = new Intl.DisplayNames(['hu'], { type: 'region', fallback: 'none' });
  function woerter(name){ // unter welchen Namen das Team im Programm stehen kann
    const n = kl(name), W = n.split(/[^\p{L}\p{N}]+/u), S = new Set(W.filter(w => w.length > 3 && !LEER.test(w))); if (!S.size) S.add(n);
    for (const [k, v] of Object.entries(ALIAS)) if (n.includes(k)) v.forEach(x => S.add(x)); const cc = regionByEn[norm(name)]; if (cc) for (const D of [dnRegionDe, nHu]) { try { const x = D.of(cc); if (x) S.add(kl(x)); } catch {} } return [...S];
  }
  const horizont = () => { let h = 0; for (const c of list) { if (rankOf(c) >= 500) continue; const p = epgFor(c); if (p && p.length) h = Math.max(h, p[p.length - 1][1]); } return h; };
  const ALT = /highlights|zusammenfassung|wiederholung|\bwdh|\bwh\b|classic|klassiker|retro|vorschau|ruckblick|osszefoglalo|ismetles|magazin/;
  function imTv(x){ // freie Sender, die den Termin im Programm haben: [{ ch, e, sicher }]
    if (kalVer !== epgVer) { TV.clear(); kalVer = epgVer; } if (TV.has(x.id)) return TV.get(x.id); const out = [], seen = new Set();
    const N = x.namen.map(woerter), rx = RENN[x.slug];
    if (x.end > Date.now()) for (const ch of list) {
      if (isRadio(ch) || !allowed(ch) || PAYTV.test(ch.name)) continue; const p = epgFor(ch); if (!p) continue;
      for (const e of p) { if (e[0] > x.start + 12 * 60000 || e[1] < x.start + 25 * 60000 || e[0] < x.start - 5 * 3600e3) continue; const t = kl(e[2] + ' ' + (e[3] || '') + ' ' + (e[4] || '')); if (ALT.test(kl(e[2] + ' ' + (e[3] || '')))) continue;
        let s = 0; if (x.sport === 'racing') { if (rx && rx.test(t)) s = 2; } else if (N.length === 2) { const a = N.map(L => L.some(w => t.includes(w))); s = a[0] && a[1] ? 2 : (a[0] || a[1]) && /fussball|bundesliga|liga|cup|pokal|labdarugas|hockey|basketball|football/.test(t) && /\blive\b|elo\b/.test(t) ? 1 : 0; }
        if (s && !seen.has(ch.name)) { seen.add(ch.name); out.push({ ch, e, sicher: s === 2 }); } }
    }
    out.sort((a, b) => b.sicher - a.sicher || rang(a.ch) - rang(b.ch)); TV.set(x.id, out); return out;
  }
  const deutsch = n => { const c = regionByEn[norm(n)]; if (c) try { return dnRegionDe.of(c) || n; } catch {} return n.replace(/\bMunich\b/, "München").replace(/\bCologne\b/, "Köln"); };
  async function ladeKal(neu){
    const T = Plus.x.teams, k = T.map(t => t.id + t.sport).join(); if (!T.length) { kal = { t: Date.now(), k, items: [], fehlt: [] }; return kal; } if (!neu && kal.k === k && Date.now() - kal.t < 30 * 60000) return kal;
    const d = await post('/sportkal', { teams: T }); for (const x of d.items) { x.titel = x.namen.length === 2 ? x.namen.map(deutsch).join(" – ") : x.titel; x.liga = x.liga.replace(/^(German|Austrian|Swiss|Spanish|Italian|French|English|Turkish|Hungarian) (?=\S)/, "").replace("Club Friendly", "Testspiel").replace(/^Formula 1$/, "Formel 1"); }
    return kal = { t: Date.now(), k, ...d };
  }
  const oft = x => { const f = x.sport === 'soccer' && !/^ger\.[12]$/.test(x.slug) && Plus.x.sportChannel([], x.slug); return f ? f.ch.name.replace(' (Play)', '') : ''; };
  const langE = (x, f) => [f.e[0], Math.max(f.e[1], x.end) + 25 * 60000, x.titel + (x.teil ? ' – ' + x.teil : ''), x.liga, f.e[4] || '']; // Verlängerung mit aufnehmen
  function kalHtml(){
    const o = kOpt(), H = horizont(), L = kal.items.filter(x => x.end > Date.now() && (x.haupt || o.training)).slice(0, o.alle ? 400 : 25), mehr = kal.items.filter(x => x.end > Date.now() && (x.haupt || o.training)).length - L.length; let tagV = '';
    return `<h2>📅 Sportkalender${L.length ? '<button class="btn" data-ics>⤓ In meinen Kalender</button>' : ''}</h2>
      <div class="gbar">${[['erinnern', '10 Minuten vorher erinnern'], ['rec', 'Automatisch aufnehmen, wenn es frei läuft'], ['training', 'Trainings zeigen']].filter(([k]) => k !== 'training' || kal.items.some(x => x.sport === 'racing')).map(([k, t]) => `<label class="tg"><input type="checkbox" style="width:auto" data-ko="${k}" ${o[k] ? 'checked' : ''}> ${t}</label>`).join('')}</div>
      ${kal.fehlt.length ? `<p class="hint">Gerade nicht erreichbar: ${esc(kal.fehlt.join(', '))}</p>` : ''}${L.map(x => { const T = imTv(x), f = T[0], d = new Date(x.start).toLocaleDateString('de', { weekday: 'long', day: 'numeric', month: 'long' }), kopf = d === tagV ? '' : `<h3 class="ktag">${tag(x.start).length < 7 ? tag(x.start) + ', ' : ''}${d}</h3>`; tagV = d; const o2 = !f && x.start > H ? oft(x) : '', live = x.start <= Date.now();
        return `${kopf}<div class="li kt" data-e="${esc(x.id)}"><time>${x.fest ? hm(x.start) : 'offen'}</time><span class="kl">${x.logos.map(img).join('') || (x.sport === 'racing' ? '🏁' : '🏆')}</span><div class="x"><b>${esc(x.titel)}${x.teil ? ' · ' + esc(x.teil) : ''}</b><small>${live ? '<span class="live">läuft</span> · ' : ''}${esc(x.liga)}</small><small class="${f ? 'frei' : ''}">${f ? `📺 ${f.sicher ? 'Frei auf' : 'Vermutlich auf'} ${T.slice(0, 3).map(y => esc(y.ch.name)).join(', ')}` : x.start <= H ? 'Laut Programm auf keinem freien Sender' : (o2 ? `Manchmal frei auf ${esc(o2)}. ` : '') + 'Sicher ist es etwa einen Tag vorher.'}</small></div>${f ? `<button class="btn on" data-k="play">▶${live ? ' Ansehen' : ''}</button>${isExt(f.ch) ? '' : '<button class="btn" data-k="rec" title="Aufnehmen, mit Reserve für die Verlängerung"><span class="recdot">●</span></button>'}<button class="btn" data-k="info">Mehr</button>` : ''}</div>`; }).join('') || `<p class="hint">${Plus.x.teams.length ? 'Für die nächsten Wochen stehen keine Termine fest.' : 'Wähl oben Teams, Fahrer oder die Formel 1. Dann stehen hier alle Termine und wo sie frei laufen.'}</p>`}${mehr > 0 ? `<button class="btn" data-alle>${mehr} weitere Termine zeigen</button>` : ''}`;
  }
  async function paintKal(){ const b = $('kal'); if (!b) return; if (!b.innerHTML) b.innerHTML = '<h2>📅 Sportkalender</h2><p class="hint">Lade Termine …</p>'; loadEpgFor(Plus.x.homeCountries()); try { await ladeKal(); } catch (e) { if ($('kal')) $('kal').innerHTML = `<h2>📅 Sportkalender</h2><p class="hint">Termine gerade nicht erreichbar: ${esc(e.message)}</p>`; return; } if ($('kal')) $('kal').innerHTML = kalHtml(); }
  function kalClick(e){
    const o = kOpt(), k = e.target.closest('[data-k]'), li = e.target.closest('[data-e]');
    if (e.target.dataset.ko) { store.set('kalender', { ...o, [e.target.dataset.ko]: e.target.checked }); if (e.target.dataset.ko === 'training') paintKal(); else if (e.target.checked) { if (e.target.dataset.ko === 'erinnern') Plus.x.askNotify(); tick(); } return true; }
    if (e.target.closest('[data-alle]')) { store.set('kalender', { ...o, alle: true }); paintKal(); return true; } if (e.target.closest('[data-ics]')) { ics(); return true; } if (!k || !li) return false;
    const x = kal.items.find(y => y.id === li.dataset.e), f = x && imTv(x)[0]; if (!f) return true; if (k.dataset.k === 'play') play(f.ch); if (k.dataset.k === 'rec') Plus.record(f.ch, langE(x, f)); if (k.dataset.k === 'info') prog(f.ch, f.e[0]); return true;
  }
  function icsText(L){
    const z = t => new Date(t).toISOString().replace(/[-:]|\.\d+/g, ''), q = s => String(s).replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n'), falz = l => { const out = []; let c = '', n = 0; for (const ch of l) { const b = new TextEncoder().encode(ch).length; if (n + b > 73) { out.push(c); c = ' '; n = 1; } c += ch; n += b; } out.push(c); return out.join('\r\n'); };
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//IPTV Player//Sportkalender//DE', 'CALSCALE:GREGORIAN', ...L.flatMap(x => { const f = imTv(x)[0]; return ['BEGIN:VEVENT', `UID:${x.id}@iptv-player`, `DTSTAMP:${z(Date.now())}`, ...(x.fest ? [`DTSTART:${z(x.start)}`, `DTEND:${z(x.end)}`] : [`DTSTART;VALUE=DATE:${z(x.start).slice(0, 8)}`]), `SUMMARY:${q(x.titel + (x.teil ? ' – ' + x.teil : ''))}`, `DESCRIPTION:${q(x.liga + (f ? '\nFrei auf ' + f.ch.name : ''))}`, ...(x.fest ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${q(x.titel)}`, 'TRIGGER:-PT15M', 'END:VALARM'] : []), 'END:VEVENT']; }), 'END:VCALENDAR', ''].map(falz).join('\r\n');
  }
  function ics(){ const o = kOpt(), L = kal.items.filter(x => x.end > Date.now() && (x.haupt || o.training)), a = el('<a download="Sportkalender.ics"></a>'); a.href = URL.createObjectURL(new Blob([icsText(L)], { type: 'text/calendar;charset=utf-8' })); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast(`<b>${L.length} Termine gespeichert</b><br>Öffne die Datei „Sportkalender.ics“, dann übernimmt sie dein Kalender (Google, Outlook oder Apple).`); }
  async function tick(){ // erinnern und aufnehmen
    const o = kOpt(); if ((!o.erinnern && !o.rec) || !Plus.x.teams.length || !list.length) return; try { await ladeKal(); } catch { return; }
    const now = Date.now(), done = Object.fromEntries(Object.entries(store.get('kalDone', {})).filter(([, t]) => now - t < 3 * 864e5));
    for (const x of kal.items) { if (!x.haupt || !x.fest || x.end < now || x.start > now + 30 * 3600e3) continue; const f = imTv(x)[0], titel = x.titel + (x.teil ? ' · ' + x.teil : '');
      if (o.erinnern && x.start - now < 11 * 60000 && x.start > now - 5 * 60000 && !done['e' + x.id]) { done['e' + x.id] = now; notify(titel, `Beginnt um ${hm(x.start)}${f ? ', frei auf ' + f.ch.name : ''}`, f ? [['▶ ' + f.ch.name, () => play(f.ch)], ['Schließen']] : [['Schließen']]); }
      if (o.rec && isPc && f && f.sicher && !isExt(f.ch) && !done['r' + x.id]) { done['r' + x.id] = now; Plus.record(f.ch, langE(x, f)); } }
    store.set('kalDone', done);
  }
  setInterval(() => tick().catch(() => {}), 60000);

  // ---------- Wunschfilme ----------
  let W = [], nSender = 0, senT = 0, senK = '';
  const treffer = () => W.filter(w => w.vod || w.status === 'da' || w.status === 'gefunden' || w.status === 'geplant');
  async function ladeW(){
    try { const d = await get('/wunsch'); W = d.items; nSender = d.sender; } catch { return; }
    const seen = store.get('wunschT', 0), neu = W.filter(w => w.t > seen && (w.vod || w.lauf)); if (neu.length) { store.set('wunschT', Math.max(...neu.map(w => w.t))); for (const w of neu.slice(0, 3)) notify('🍿 ' + w.titel, w.status === 'geplant' ? `Läuft ${tag(w.lauf[0])} um ${hm(w.lauf[0])} auf ${w.lauf[2]}. Die Aufnahme ist geplant.` : w.status === 'gefunden' ? `Läuft ${tag(w.lauf[0])} um ${hm(w.lauf[0])} auf ${w.lauf[2]}.` : 'Gibt es gerade gratis in der Mediathek.', [['Wunschfilme', () => show('filme')], ['Schließen']]); }
    if (Plus.x.view === 'filme') paintW(); if (Plus.x.view === 'start') Mehr.onEpg(); sendeSender();
  }
  async function sendeSender(){ // der Server sucht auch ohne offenes Fenster, dafür braucht er die Liste der freien Sender
    if (!W.length || !list.length || (!isPc && nSender) || Date.now() - senT < 60000 || Plus.x.homeCountries().some(c => epg[c] instanceof Promise)) return;
    const L = list.filter(c => !isRadio(c) && allowed(c) && !isExt(c) && !PAYTV.test(c.name) && light(c) !== 'r' && (epgFor(c) || []).length && c._ek && c._ek[0] !== 'MINE').map(c => [rang(c), c]).filter(x => x[0] < 800).sort((a, b) => a[0] - b[0]).slice(0, 250).map(([, c]) => { const S = Plus.sourcesOf(c).filter(s => !isExt(s)).slice(0, 4).map(proxied); return { name: c.name, logo: c.logo, path: S[0], alt: S.slice(1), cc: c._ek[0], key: c._ek[1] }; }), k = L.map(x => x.name + x.path).join();
    if (!L.length || k === senK) return; senT = Date.now(); senK = k; try { nSender = (await post('/wunsch/sender', { L })).n; setTimeout(ladeW, 8000); } catch { senK = ''; }
  }
  async function wunsch(b, still){
    try { const w = await post('/wunsch', { auto: store.get('wunschAuto', true), ...b }); if (!still) { toast(w.schon ? `<b>${esc(w.titel)}</b> steht schon auf deiner Liste.` : `<b>${esc(w.titel)}</b> ist auf deiner Wunschliste.${w.lauf ? `<br>Läuft ${tag(w.lauf[0])} um ${hm(w.lauf[0])} auf ${esc(w.lauf[2])}.` : w.vod ? '<br>Gibt es gerade gratis in der Mediathek.' : ''}`, [['Wunschfilme', () => show('filme')]]); if (w.t) store.set('wunschT', Math.max(store.get('wunschT', 0), w.t)); } await ladeW(); return true; }
    catch (e) { toast(esc(e.message)); return false; }
  }
  // ---------- Merkliste aus den Mediatheken: Der Player warnt, bevor etwas verschwindet ----------
  let M = []; const TAG = 864e5, tagNr = t => { const d = new Date(t); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / TAG); };
  const frist = x => { if (x.weg || (x.bis && x.bis < Date.now())) return 'Nicht mehr da'; if (!x.bis) return ''; const n = tagNr(x.bis) - tagNr(Date.now()); return n < 1 ? 'Nur noch heute' : n < 2 ? 'Nur noch bis morgen' : n < 15 ? `Noch ${n} Tage` : 'Bis ' + new Date(x.bis).toLocaleDateString('de'); };
  const knapp = x => x.weg || (x.bis && x.bis < Date.now() + 7 * TAG), nachEnde = L => [...L].sort((a, b) => (a.bis || 9e15) - (b.bis || 9e15));
  const merkKnopf = x => { const da = M.some(m => m.url === x.url); return `<button class="btn${da ? ' on' : ''}" data-merk="${esc(JSON.stringify({ url: x.url, title: x.title, ch: x.ch, topic: x.topic, dur: x.dur, web: x.web }))}" title="${da ? 'Von der Merkliste nehmen' : 'Merken. Der Player warnt dich, bevor es verschwindet'}" aria-label="Merken" aria-pressed="${da}">🔖</button>`; };
  async function ladeM(){ try { M = (await get('/merk')).items; } catch { return; } warne(); if (Plus.x.view === 'filme') paintM(); if (Plus.x.view === 'start') Mehr.onEpg(); }
  function warne(){ // einmal drei Tage vorher, einmal am letzten Tag
    const S = store.get('merkWarn', {}), n = Date.now(), alle = [...M, ...W.filter(w => w.vod && w.status !== 'da').map(w => ({ ...w.vod, title: w.titel }))], neu = nachEnde(alle.filter(x => !x.weg && x.bis > n && x.bis < n + 3 * TAG)).filter(x => { const st = x.bis < n + TAG ? 1 : 3; if (S[x.url] && S[x.url] <= st) return false; S[x.url] = st; return true; });
    for (const k in S) if (!alle.some(x => x.url === k)) delete S[k]; store.set('merkWarn', S);
    if (neu.length > 2) notify('⏳ Bald nicht mehr da', `${neu.length} gemerkte Sendungen verschwinden in den nächsten Tagen, als Erstes „${neu[0].title}“.`, [['Ansehen', () => show('filme')], ['Schließen']]); else for (const x of neu) notify('⏳ ' + x.title, `${frist(x)} in der Mediathek (${x.ch}).`, [['▶ Ansehen', () => playMedia({ ...x, text: '' })], ['Schließen']]);
  }
  async function merke(x){
    const da = M.some(m => m.url === x.url); try { const r = await post('/merk', { ...x, weg: da }); if (da) toast('Von der Merkliste genommen.'); else toast(`<b>${esc(x.title)}</b> ist gemerkt.<br>${r.bis ? `Verfügbar bis ${new Date(r.bis).toLocaleDateString('de')}. Ich warne dich vorher.` : 'Der Sender nennt kein Enddatum, eine Warnung ist darum nicht möglich.'}`, [['Merkliste', () => show('filme')]]); } catch (e) { return toast(esc(e.message)); }
    await ladeM(); document.querySelectorAll('[data-merk]').forEach(b => { const on = M.some(m => m.url === JSON.parse(b.dataset.merk).url); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.title = on ? 'Von der Merkliste nehmen' : 'Merken. Der Player warnt dich, bevor es verschwindet'; });
  }
  document.addEventListener('click', e => { const b = e.target.closest('[data-merk]'); if (!b) return; e.stopPropagation(); e.preventDefault(); b.disabled = true; merke(JSON.parse(b.dataset.merk)).finally(() => { b.disabled = false; }); }, true);
  function paintM(){ const b = $('ml'); if (!b) return; b.innerHTML = nachEnde(M).map(x => `<div class="li"><div class="x"><b>${esc(x.title)}</b><small>${esc(x.ch)}${x.topic && x.topic !== x.title ? ' · ' + esc(x.topic) : ''}${x.dur ? ` · ${Math.round(x.dur / 60)} Min.` : ''}</small><small class="${knapp(x) ? 'bald' : ''}">${frist(x) || 'Kein Enddatum angegeben'}</small></div>${frist(x) === 'Nicht mehr da' ? '' : `<button class="btn on" data-mp="${esc(x.url)}">▶ Ansehen</button>`}<button class="btn" data-merk="${esc(JSON.stringify({ url: x.url }))}" aria-label="Von der Merkliste nehmen">✕</button></div>`).join('') || '<p class="hint">Noch leer. Tippe unter „Suche & Mediathek“ bei einer Sendung auf 🔖.</p>'; }
  const rowM = () => { const L = nachEnde(M.filter(x => frist(x) !== 'Nicht mehr da')), b = L.some(knapp); return L.length ? `<h2>${b ? '⏳ Nur noch kurz da' : '🔖 Gemerkt'}<button class="btn" data-go="filme">Alle</button></h2><div class="rowx">${L.slice(0, 14).map(x => `<button class="tile" data-mp="${esc(x.url)}"><div class="pic" style="--h:${[...x.ch].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)}"><span>${esc(x.ch.replace('ARTE.DE', 'ARTE'))}</span>${frist(x) ? `<em class="${knapp(x) ? 'bald' : ''}">${frist(x)}</em>` : ''}</div><div class="tx"><b>${esc(x.title)}</b><small>${esc(x.topic)}</small></div></button>`).join('')}</div>` : ''; };
  document.addEventListener('click', e => { const b = e.target.closest('[data-mp]'), x = b && M.find(m => m.url === b.dataset.mp); if (x) playMedia({ ...x, text: '' }); });

  const stat = w => w.status === 'da' ? '✅ Aufgenommen' : w.status === 'geplant' ? `<span class="frei">⏺ Aufnahme ${tag(w.lauf[0])} ${hm(w.lauf[0])} auf ${esc(w.lauf[2])}</span>` : w.status === 'gefunden' ? `<span class="frei">📺 Läuft ${tag(w.lauf[0])} ${hm(w.lauf[0])} auf ${esc(w.lauf[2])}</span>` : '🔎 Der Player sucht weiter';
  function vFilme(){
    V.innerHTML = `<h2>🍿 Wunschfilme</h2><p class="hint">Trag ein, was du sehen willst. Läuft der Film auf einem freien Sender, nimmt der PC ihn auf. Dafür muss der PC an sein und der Player laufen, gern im Hintergrund. Das Programm reicht etwa einen Tag voraus.</p>
      <div class="gbar"><input class="search" id="wq" placeholder="Film suchen, z.B. Der Pate" autocomplete="off"><button class="btn" data-viele>Mehrere auf einmal</button><label class="tg"><input type="checkbox" style="width:auto" id="wa" ${store.get('wunschAuto', true) ? 'checked' : ''}> Neue Filme automatisch aufnehmen</label></div><div id="wr"></div><div id="wl"></div><h2 style="margin-top:26px">🔖 Gemerkt aus der Mediathek</h2><p class="hint">Der Player warnt dich drei Tage vorher und am letzten Tag, solange er offen ist.</p><div id="ml"></div>`;
    let t, n = 0, F = []; const q = $('wq'), R = $('wr'); $('wa').onchange = e => store.set('wunschAuto', e.target.checked);
    q.oninput = () => { clearTimeout(t); const s = q.value.trim(), m = ++n; if (s.length < 2) return void (R.innerHTML = ''); t = setTimeout(async () => { try { F = (await get('/wunsch/suche?q=' + encodeURIComponent(s))).items; } catch { F = []; } if (m !== n || !R.isConnected) return; R.innerHTML = F.map((f, i) => `<div class="li" data-f="${i}" style="cursor:pointer"><div class="x"><b>${esc(f.titel)}${f.jahr ? ` (${f.jahr})` : ''}</b><small>${esc(f.info)}</small></div><button class="btn">＋ Wunschliste</button></div>`).join('') + `<div class="li" data-f="-1" style="cursor:pointer"><div class="x"><b>„${esc(s)}“ so übernehmen</b><small>${F.length ? 'Falls der richtige Film nicht dabei ist' : 'Kein Film mit diesem Titel gefunden'}</small></div><button class="btn">＋</button></div>`; }, 450); };
    q.onkeydown = e => { if (e.key === 'Enter' && q.value.trim().length > 1) { const s = q.value; q.value = ''; q.oninput(); wunsch({ titel: s }); } };
    V.onclick = async e => {
      const f = e.target.closest('[data-f]'); if (f) { const x = F[+f.dataset.f], s = q.value.trim(); q.value = ''; q.oninput(); return void wunsch(x ? { titel: x.titel, jahr: x.jahr, id: x.id } : { titel: s }); }
      if (e.target.closest('[data-viele]')) return viele(); const b = e.target.closest('[data-w]'), w = b && W.find(x => x.id === b.closest('[data-id]').dataset.id); if (!w) return; const a = b.dataset.w;
      if (a === 'del') { if (w.status === 'geplant') toast('Die geplante Aufnahme bleibt bestehen. Du findest sie unter „Aufnahmen“.'); await post(`/wunsch/${w.id}/delete`); return ladeW(); }
      if (a === 'auto') { b.disabled = true; await post(`/wunsch/${w.id}/auto`, { auto: !w.auto }); Plus.x.loadRecs(); return ladeW(); } if (a === 'nochmal') { b.disabled = true; await post(`/wunsch/${w.id}/nochmal`); return ladeW(); }
      if (a === 'vod') return playMedia({ ...w.vod, text: '' }); if (a === 'rec') { const r = Plus.x.recItems.find(x => x.id === w.rec); return r ? playVod({ url: `/rec/${r.id}/index.m3u8`, name: r.title, logo: r.logo, from: 'Aufnahme · ' + r.name }) : toast('Diese Aufnahme gibt es nicht mehr.'); }
    };
    paintW(); paintM(); ladeW(); ladeM(); Plus.x.loadRecs(); loadEpgFor(Plus.x.homeCountries()); if (innerWidth > 820) q.focus();
  }
  function paintW(){ const b = $('wl'); if (!b) return; const R = { geplant: 0, gefunden: 0, da: 2 }; b.innerHTML = [...W].sort((a, b) => (R[a.status] ?? (a.vod ? 0 : 1)) - (R[b.status] ?? (b.vod ? 0 : 1))).map(w => `<div class="li" data-id="${w.id}" style="flex-wrap:wrap"><div class="x" style="min-width:210px"><b>${esc(w.titel)}${w.jahr ? ` (${w.jahr})` : ''}</b><small>${stat(w)}${w.auto ? '' : ' · nur melden'}</small>${w.vod && w.status !== 'da' ? `<small class="frei">🎁 Gratis in der Mediathek (${esc(w.vod.ch)})${w.vod.bis ? ' · ' + frist(w.vod) : ''}</small>` : ''}${w.err ? `<small>⚠ ${esc(w.err)}</small>` : ''}</div>${w.status === 'da' ? '<button class="btn on" data-w="rec">▶ Ansehen</button><button class="btn" data-w="nochmal">Nochmal suchen</button>' : ''}${w.vod && w.status !== 'da' ? '<button class="btn on" data-w="vod">▶ Mediathek</button>' : ''}${w.status === 'da' || w.status === 'geplant' ? '' : `<button class="btn" data-w="auto">${w.auto ? 'Nur melden' : '⏺ Aufnehmen'}</button>`}<button class="btn" data-w="del" aria-label="Von der Liste nehmen">✕</button></div>`).join('') || '<p class="hint">Noch leer. Such oben deinen ersten Film.</p>'; }
  function viele(){
    const d = dlg('<h3 style="margin-top:0">Mehrere Filme auf einmal</h3><p class="meta">Ein Film pro Zeile. Mit Jahr findet der Player sicher den richtigen, zum Beispiel „Titanic (1997)“.</p><textarea rows="9" style="width:100%;padding:8px;border-radius:8px;border:1px solid var(--line);background:var(--panel2);color:var(--text);font:inherit"></textarea><p class="meta" data-s></p><div class="row" style="justify-content:flex-end"><button class="btn" data-x>Schließen</button><button class="btn on" data-ok>Hinzufügen</button></div>');
    d.querySelector('[data-ok]').onclick = async e => { const L = d.querySelector('textarea').value.split('\n').map(x => x.replace(/^[\s\-•*]+/, '').trim()).filter(x => x.length > 1).slice(0, 60); if (!L.length) return; e.target.disabled = true; let ok = 0; for (const z of L) { if (!d.open) break; d.querySelector('[data-s]').textContent = `${ok + 1} von ${L.length}: ${z}`; const m = z.match(/^(.*?)\s*[,(]?\s*((?:19|20)\d\d)\)?$/); if (!await wunsch(m && m[1] ? { titel: m[1], jahr: +m[2] } : { titel: z }, true)) break; ok++; } toast(`${ok} von ${L.length} Filmen übernommen.`); d.close(); };
  }
  const rowW = () => { const L = treffer().filter(w => w.status !== 'da' || Date.now() - w.t < 14 * 864e5); return L.length ? `<h2>🍿 Deine Wunschfilme<button class="btn" data-go="filme">Alle</button></h2><div class="rowx">${L.slice(0, 12).map(w => `<button class="tile" data-go="filme"><div class="pic" style="--h:${[...w.titel].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)}"><span>🍿</span><em>${w.status === 'da' ? 'aufgenommen' : w.lauf ? tag(w.lauf[0]) + ' ' + hm(w.lauf[0]) : 'Mediathek'}</em></div><div class="tx"><b>${esc(w.titel)}</b><small>${esc(w.lauf ? w.lauf[2] : w.vod ? w.vod.ch : '')}</small></div></button>`).join('')}</div>` : ''; };
  document.addEventListener('click', e => { const b = e.target.closest('[data-wunsch]'); if (b) { b.disabled = true; b.textContent = '✓ Auf der Wunschliste'; wunsch(JSON.parse(b.dataset.wunsch)); } });

  // ---------- Ein PC für die ganze Wohnung ----------
  const SYNC = ['teams', 'nummern', 'raeume', 'mein', 'heimat', 'heimatNein', 'startRows', 'startHide', 'filmMin', 'kalender', 'dienste', 'kinoStand'], roh = store.set, offen = new Map(); let ver = 0, dirty = 0, G = [], inArb = false, letzter = 0;
  store.set = (k, v) => { roh(k, v); if (k === 'favs' || k === 'custom') dirty = Date.now(); if (SYNC.includes(k) && account) schick(k, v); };
  function schick(k, v){ dirty = Date.now(); clearTimeout(offen.get(k)); offen.set(k, setTimeout(() => { offen.delete(k); post('/api/haus/sync', { k, v }).catch(() => {}); }, 500)); }
  function uebernimm(d, erst){
    const wer = account.email || 'gast', fremd = store.get('syncWer', wer) !== wer; _set('syncWer', wer); let neu = false;
    for (const k of SYNC) { const da = k in d.sync, hier = store.get(k); if (!da) { if (erst && hier !== undefined && hier !== null) { if (fremd) { localStorage.removeItem('iptv.' + k); neu = true; } else schick(k, hier); } continue; } if (JSON.stringify(hier) !== JSON.stringify(d.sync[k])) { _set(k, d.sync[k]); neu = true; } }
    const F = new Set(d.favs); for (const u of d.favs) { const c = byUrl(u); if (c) F.add(c.url); } if (F.size !== favs.size || [...F].some(u => !favs.has(u))) { favs = F; _set('favs', [...F]); neu = true; if (current) updateFavBtn(); }
    if (JSON.stringify(d.custom) !== JSON.stringify(custom)) { custom = d.custom; _set('custom', custom); customChanged = JSON.stringify(custom); }
    if (neu) { Plus.x.neuLesen(); Komfort.neuLesen(); refresh(); if (Plus.x.view === 'start') Mehr.onEpg(); else if (Plus.x.view !== 'sender' && !erst && !document.querySelector('dialog[open]') && !/^(INPUT|TEXTAREA)$/.test((document.activeElement || {}).tagName)) show(Plus.x.view); }
  }
  const jetzt = () => { const c = current; if (!c || c.url === 'akr:live') return null; const e = !c.vod && nowOf(c); return { url: c.url, name: c.name, text: e ? e[2] : '', from: c.vod ? [...c.src][0] || '' : '', vod: !!c.vod, pos: c.vod ? video.currentTime || 0 : 0, an: !video.paused }; };
  async function takt(){
    if (inArb || !account || !list.length || location.protocol === 'file:') return; const still = document.hidden && !current; if (still && Date.now() - letzter < 60000) return; inArb = true; letzter = Date.now();
    try { const d = await post('/api/haus/takt', { v: ver, cur: jetzt(), nimm: !still, nur: still }); const alt = JSON.stringify(G.map(g => [g.id, g.on, g.name, g.cur && g.cur.url, g.cur && g.cur.an])); G = d.g;
      if (d.v !== ver && 'favs' in d && Date.now() - dirty > 3000 && !offen.size) { const erst = !ver; ver = d.v; uebernimm(d, erst); }
      if (d.cmd) ausfuehren(d.cmd); if (alt !== JSON.stringify(G.map(g => [g.id, g.on, g.name, g.cur && g.cur.url, g.cur && g.cur.an]))) { if (hd && hd.open) malG(); if (Plus.x.view === 'start') Mehr.onEpg(); } } catch {}
    inArb = false;
  }
  setInterval(takt, 4000); document.addEventListener('visibilitychange', () => { if (!document.hidden) takt(); }); // nach einer Pause sofort abgleichen, bevor hier etwas geändert wird
  function ausfuehren(x, von){ if (x.stopp) { if (current) { $('pclose').click(); toast('Die Sendung läuft jetzt auf einem anderen Gerät weiter.', [], 5000); } return; } if (x.vod) { if (!/^\/rec\/[a-f0-9]{16}\/index\.m3u8$|^https?:\/\//.test(x.url)) return; playVod({ url: x.url, name: x.name || 'Video', from: x.from }, x.pos); } else { const c = byUrl(x.url) || list.find(y => y.name === x.name); if (!c) return toast(`„${esc(x.name)}“ gibt es in der Senderliste auf diesem Gerät nicht.`); play(c); } toast(von ? `Von „${esc(von)}“ hergeholt.` : 'Hier geht es weiter.', [], 4000); }
  const andere = () => G.filter(g => !g.ich && g.on && g.cur), holen = g => { ausfuehren(g.cur, g.name); post('/api/haus/geraet', { id: g.id, stopp: true }).catch(() => {}); };
  let hd = null; const icon = n => /fernseh|tv/i.test(n) ? '📺' : /handy|iphone/i.test(n) ? '📱' : /tablet|ipad/i.test(n) ? '📲' : '💻';
  function malG(){ const b = hd && hd.querySelector('[data-g]'); if (!b || b.contains(document.activeElement) && document.activeElement.tagName === 'INPUT') return; const da = current && current.url !== 'akr:live'; b.innerHTML = [...G].sort((a, b) => b.ich - a.ich || b.on - a.on || b.t - a.t).map(g => `<div class="li" data-id="${g.id}" style="flex-wrap:wrap"><span style="font-size:22px">${icon(g.name)}</span><div class="x" style="min-width:150px"><b>${esc(g.name)}${g.ich ? ' (dieses Gerät)' : ''}</b><small>${g.on ? g.cur ? (g.cur.an ? '▶ ' : '⏸ ') + esc(g.cur.text ? g.cur.text + ' · ' + g.cur.name : g.cur.name) : 'offen' : g.t ? 'zuletzt ' + tag(g.t) + ' ' + hm(g.t) : 'gerade nicht offen'}</small></div>${!g.ich && g.on && g.cur ? '<button class="btn on" data-h="holen">⇠ Hierher holen</button>' : ''}${!g.ich && g.on && da ? '<button class="btn" data-h="hin">Dort weiterschauen ⇢</button>' : ''}<button class="btn" data-h="name" aria-label="Umbenennen">✎</button>${g.ich ? '' : '<button class="btn" data-h="weg">Abmelden</button>'}</div>`).join(''); }
  async function open(){
    hd = dlg('<h3 style="margin-top:0">📱 Geräte in deiner Wohnung</h3><p class="meta">Der PC nimmt auf und speichert. Alle verbundenen Geräte haben dieselben Aufnahmen, Favoriten, Teams, Wunschfilme und Stellen zum Weiterschauen. Der PC muss dafür an sein.</p><div data-g></div><h4 style="margin:16px 0 6px">Gerät verbinden</h4><div data-c class="meta">Einen Moment …</div><div class="row" style="justify-content:space-between;margin-top:14px"><button class="btn" data-fb>🎛 Handy als Fernbedienung</button><button class="btn on" data-x>Fertig</button></div>'); const d = hd, C = d.querySelector('[data-c]'); takt().then(malG); malG();
    d.querySelector('[data-fb]').onclick = () => { d.close(); Plus.x.openRemote(); };
    d.querySelector('[data-g]').onclick = async e => { const b = e.target.closest('[data-h]'), g = b && G.find(x => x.id === b.closest('[data-id]').dataset.id); if (!g) return; const a = b.dataset.h;
      if (a === 'holen') { d.close(); return holen(g); }
      if (a === 'hin') { try { await post('/api/haus/geraet', { id: g.id, spiel: jetzt() }); $('pclose').click(); toast(`Läuft gleich auf „${esc(g.name)}“ weiter.`); d.close(); } catch (x) { toast(esc(x.message)); } }
      if (a === 'name') { const li = b.closest('.li').querySelector('.x'); li.innerHTML = `<input value="${esc(g.name)}" maxlength="40" aria-label="Name" style="margin:0">`; const i = li.querySelector('input'); i.focus(); i.select(); let fertig = false; const ok = async () => { if (fertig) return; fertig = true; const v = i.value.trim(); i.blur(); if (v) { g.name = v; await post('/api/haus/geraet', { id: g.id, name: v }).catch(() => {}); } malG(); }; i.onkeydown = x => { if (x.key === 'Enter') { x.preventDefault(); ok(); } }; i.onblur = ok; }
      if (a === 'weg' && confirm(`„${g.name}“ abmelden? Das Gerät braucht danach einen neuen Code.`)) { await post('/api/haus/geraet', { id: g.id, weg: true }).catch(() => {}); await takt(); malG(); } };
    const code = async () => {
      let r; try { r = await post('/api/haus/code'); } catch (e) { C.textContent = e.message; return; } if (!d.open) return;
      if (!r.lan) { if (!r.local) return void (C.textContent = 'Der WLAN-Zugriff ist am PC ausgeschaltet.'); C.innerHTML = '<p>Andere Geräte müssen den PC im WLAN erreichen. Dafür schaltest du den WLAN-Zugriff ein. Wer im selben WLAN ist, sieht dann die Anmeldeseite, kommt ohne Code oder Passwort aber nicht hinein.</p><button class="btn on">WLAN-Zugriff einschalten</button>'; C.querySelector('button').onclick = async () => { try { await post('/api/lan', { lan: true }); C.textContent = 'Einen Moment …'; setTimeout(code, 1500); } catch (e) { C.textContent = e.message; } }; return; }
      C.innerHTML = `<div class="tvlink"><div class="qrbox"></div><div style="min-width:0"><p style="margin-top:0"><b>Handy oder Tablet:</b> Code mit der Kamera scannen.</p><p><b>Fernseher oder Laptop:</b> im Browser <code class="tvurl">${esc(r.url)}</code> öffnen und diesen Code eintippen. <b>Android-App am Fernseher:</b> unter „Mehr“, „PC verbinden“ dieselbe Adresse und den Code eingeben:</p><p class="kcode">${r.code.slice(0, 3)} ${r.code.slice(3)}</p><p>Gilt 10 Minuten und nur für ein Gerät. <button class="btn" data-neu>Neuer Code</button></p><p>Das Gerät bekommt vollen Zugang zu deinem Konto. Gib den Code nur Leuten aus deinem Haushalt.</p></div></div>`; C.querySelector('[data-neu]').onclick = code;
      try { await loadQr(); new QRCode(C.querySelector('.qrbox'), { text: r.link, width: 150, height: 150, correctLevel: QRCode.CorrectLevel.M }); } catch {}
    }; code();
  }
  const rowG = () => { const L = andere(); return L.length ? '<h2>Läuft auf deinen anderen Geräten</h2>' + L.map(g => `<div class="li"><span style="font-size:22px">${icon(g.name)}</span><div class="x"><b>${esc(g.cur.text || g.cur.name)}</b><small>${esc(g.name)} · ${esc(g.cur.name)}</small></div><button class="btn on" data-holen="${g.id}">▶ Hier weiterschauen</button></div>`).join('') : ''; };
  document.addEventListener('click', e => { const b = e.target.closest('[data-holen]'), g = b && G.find(x => x.id === b.dataset.holen); if (g && g.cur) { e.stopPropagation(); holen(g); } }, true);

  let begun = false; function onList(){ setTimeout(takt, 300); if (begun) return; begun = true; setTimeout(ladeW, 3000); setInterval(ladeW, 5 * 60000); setTimeout(ladeM, 5000); setInterval(ladeM, 30 * 60000); setTimeout(() => tick().catch(() => {}), 20000); }
  let epT; function onEpg(){ clearTimeout(epT); epT = setTimeout(() => { if ($('kal') && kal.items.length) paintKal(); sendeSender(); }, 1500); }
  return { wechsel, wxText, wxDa, wxWeg, set richtung(d){ richtung = d; }, gross, paintKal, kalClick, vFilme, rowW, rowM, merkKnopf, frist, rowG, open, onList, onEpg, _t: { warne, ladeM, get M(){ return M; }, set M(x){ M = x; }, imTv, icsText, woerter, takt, tick, sendeSender, ladeW, ausfuehren, get kal(){ return kal; }, set kal(x){ kal = x; }, get W(){ return W; }, get G(){ return G; }, get wx(){ return wx; } } };
})();
