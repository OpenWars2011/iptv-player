// Vierte Erweiterung der Oberfläche (Version 2.3): eigene Senderliste mit Nummern, Film-Infos, Themen auf der Startseite,
// „Von Anfang“, Räume, Speicherort der Aufnahmen und Selbsthilfe.
window.Komfort = (() => {
  const { $, el, post, get, toast, byUrl, isRadio, isExt, rankOf, nowOf, playVod, prog } = Plus.x;
  const hm = t => new Date(t).toLocaleTimeString('de', { hour: '2-digit', minute: '2-digit' }), kl = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const dlg = html => { const d = el(`<dialog>${html}</dialog>`); document.body.appendChild(d); d.onclose = () => d.remove(); d.addEventListener('click', e => { if (e.target.closest('[data-x]')) d.close(); }); d.showModal(); return d; };
  const pic = c => `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(c.logo || '')}" alt="" onerror="this.style.visibility='hidden'">`;

  // ---------- Meine Senderliste: Nummern wie auf der Fernbedienung ----------
  let nums = store.get('nummern', []); // [{ u: Adresse, n: Name }], Platz 1 = Taste 1
  const saveNums = () => { store.set('nummern', nums); };
  const numCh = i => { const x = nums[i]; if (x && x.leer) return x.n ? list.find(c => (c.url.startsWith('tv:') || (c.alts || []).some(a => a.url.startsWith('tv:'))) && Umzug.key(c.name) === Umzug.key(x.n)) : undefined; return x && (byUrl(x.u) || list.find(c => c.name === x.n)); }; // Adresse kann sich ändern, der Name bleibt meist
  const numOf = c => c ? nums.findIndex(x => !x.leer && (x.u === c.url || x.n === c.name)) + 1 || nums.findIndex((x, i) => x.leer && x.n && numCh(i) === c) + 1 : 0;
  const osd = el('<div class="nrosd" hidden></div>'); document.body.appendChild(osd); let typed = '', tT;
  const say = (t, ms) => { osd.innerHTML = t; osd.hidden = false; (document.fullscreenElement && document.fullscreenElement !== video ? document.fullscreenElement : document.body).appendChild(osd); clearTimeout(tT); if (ms) tT = setTimeout(() => { osd.hidden = true; }, ms); };
  function go(){ const i = +typed - 1, c = numCh(i); typed = ''; if (!c) return say(nums.length ? nums[i] && nums[i].n ? `${i + 1} <small>${esc(nums[i].n)} gibt es hier nicht</small>` : `Platz ${i + 1} ist leer` : 'Leg zuerst deine Senderliste an', 1800); say(`${i + 1} <small>${esc(c.name)}</small>`, 1800); play(c); }
  document.addEventListener('keydown', e => {
    if (!/^\d$/.test(e.key) || e.ctrlKey || e.altKey || e.metaKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || document.querySelector('dialog[open]') || !list.length) return;
    if (!typed && e.key === '0') return; e.preventDefault(); e.stopPropagation(); typed = (typed + e.key).slice(0, 3); const c = numCh(+typed - 1);
    say(`${typed} <small>${esc(c ? c.name : '…')}</small>`); clearTimeout(tT); tT = setTimeout(go, +typed * 10 > nums.length ? 350 : 1300); // gibt es keine längere Nummer, sofort umschalten
  }, true);
  // Vor und Zurück gehen durch die eigene Liste, solange ein Sender daraus läuft
  function step(d){ const i = numOf(current) - 1; if (i < 0 || nums.length < 2 || !current || current.vod) return null; for (let k = 1; k <= nums.length; k++) { const j = (i + d * k + nums.length * k) % nums.length, c = numCh(j); if (c && c !== current) { say(`${j + 1} <small>${esc(c.name)}</small>`, 1800); return c; } } return null; }
  function openNums(){
    const d = dlg('<h3 style="margin-top:0">🔢 Meine Senderliste</h3><p class="meta">Tipp beim Fernsehen einfach die Nummer auf der Tastatur.</p><input data-q placeholder="Sender hinzufügen …" autocomplete="off"><div data-f></div><div data-l style="max-height:46vh;overflow:auto"></div><div class="row" style="justify-content:space-between;margin-top:12px"><span class="row"><button class="btn" data-fav>★ Favoriten übernehmen</button><button class="btn" data-umzug>📷 Von altem Anbieter</button></span><button class="btn on" data-x>Fertig</button></div>'), q = d.querySelector('[data-q]'), F = d.querySelector('[data-f]'), L = d.querySelector('[data-l]');
    const draw = () => { L.innerHTML = nums.map((x, i) => { const c = numCh(i); return `<div class="li" style="padding:5px 10px" draggable="true" data-i="${i}"><input data-nr type="number" min="1" max="${nums.length}" value="${i + 1}" aria-label="Nummer" style="width:62px;margin:0">${c ? pic(c) : ''}<div class="x"><b>${esc(x.n || 'Freier Platz')}</b>${x.leer && c ? '<small>📡 über deine Antenne</small>' : x.leer ? x.n ? '<small>hier nicht dabei</small>' : '' : c ? '' : '<small>gerade nicht in den Listen</small>'}</div><button class="btn" data-up aria-label="nach oben">↑</button><button class="btn" data-dn aria-label="nach unten">↓</button><button class="btn" data-del aria-label="entfernen">✕</button></div>`; }).join('') || '<p class="hint">Noch leer. Such oben einen Sender oder übernimm deine Favoriten.</p>'; };
    const move = (a, b) => { b = Math.max(0, Math.min(nums.length - 1, b)); if (a === b || !(a >= 0)) return draw(); nums.splice(b, 0, nums.splice(a, 1)[0]); saveNums(); draw(); };
    const add = c => { if (!numOf(c)) { nums.push({ u: c.url, n: c.name }); saveNums(); } };
    q.oninput = () => { const t = kl(q.value.trim()); if (t.length < 2) return void (F.innerHTML = ''); const L = list.filter(c => !isExt(c) && kl(c.name).includes(t) && !numOf(c)).map(c => [(kl(c.name) === t ? -900 : kl(c.name).startsWith(t) ? -400 : 0) + rankOf(c) + (light(c) === 'r' ? 500 : 0), c]).sort((a, b) => a[0] - b[0]).slice(0, 6).map(x => x[1]); F.innerHTML = L.map(c => `<div class="li" data-u="${esc(c.url)}" style="padding:5px 10px;cursor:pointer">${pic(c)}<div class="x"><b>${esc(c.name)}</b><small>${esc([...c.country].slice(0, 2).map(countryLabel).join(', '))}</small></div><button class="btn">＋</button></div>`).join('') || '<p class="hint">Kein Sender gefunden.</p>'; };
    F.onclick = e => { const r = e.target.closest('[data-u]'), c = r && byUrl(r.dataset.u); if (c) { add(c); q.value = ''; F.innerHTML = ''; draw(); L.scrollTop = L.scrollHeight; q.focus(); } };
    L.onclick = e => { const r = e.target.closest('[data-i]'), i = r && +r.dataset.i; if (!r) return; if (e.target.matches('[data-up]')) move(i, i - 1); if (e.target.matches('[data-dn]')) move(i, i + 1); if (e.target.matches('[data-del]')) { nums.splice(i, 1); saveNums(); draw(); } };
    L.onchange = e => { if (e.target.matches('[data-nr]')) move(+e.target.closest('[data-i]').dataset.i, e.target.value - 1); };
    let from = -1; L.ondragstart = e => { const r = e.target.closest && e.target.closest('[data-i]'); from = r ? +r.dataset.i : -1; }; L.ondragover = e => e.preventDefault(); L.ondrop = e => { e.preventDefault(); const r = e.target.closest('[data-i]'); if (r && from >= 0) move(from, +r.dataset.i); from = -1; };
    d.querySelector('[data-fav]').onclick = () => { [...favs].map(byUrl).filter(Boolean).forEach(add); draw(); }; d.addEventListener('close', () => Mehr.onEpg()); draw(); q.focus();
  }

  // ---------- Film-Infos ----------
  const YEAR = /\b(19[2-9]\d|20[0-4]\d)\b/g, title = t => String(t).replace(/\s*\((\d{4}|WH|Wdh\.?|HD|OmU)\)\s*$/i, '').replace(/^(Spielfilm|Film|Fernsehfilm|TV-Film):\s*/i, '').trim();
  const years = e => [...new Set(((e[2] + ' ' + (e[3] || '') + ' ' + (e[4] || '')).match(YEAR) || []))].slice(0, 4);
  const filmGet = e => get('/film?q=' + encodeURIComponent(title(e[2])) + '&y=' + years(e).join()).then(r => r.film);
  const stars = f => f.punkte ? `★ ${f.punkte.toLocaleString('de', { minimumFractionDigits: 1 })}` : '';
  async function filmInto(box, e){
    if (!box) return; const len = (e[1] - e[0]) / 60000; if (len < 20) return; let f; try { f = await filmGet(e); } catch { return; } if (f && [...f.cast, ...f.regie].some(n => (e[4] || '').includes(n))) f.sicher = true; // Name steht im Programmtext
    if (!f || !box.isConnected || (!f.sicher && len < 70) || (f.film && len < 60)) return;
    const y = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(`${f.titel} ${f.jahr || ''} Trailer deutsch`), a = (t, u) => `<a class="btn" style="text-decoration:none" target="_blank" rel="noopener" href="${esc(u)}">${t} ↗</a>`;
    box.innerHTML = `<div class="film">${f.punkte ? `<div class="pkt" title="${esc(Object.entries(f.alle).map(([k, v]) => `${k}: ${v}`).join(', '))}"><b>${f.punkte.toLocaleString('de', { minimumFractionDigits: 1 })}</b><small>${esc(f.quelle)}</small></div>` : ''}<div class="x">${f.sicher ? '' : '<small class="meta">Vermutlich dieser Titel:</small>'}<b>${esc(f.titel)}${f.jahr ? ` (${f.jahr})` : ''}</b><small>${esc(f.info)}</small>${f.cast.length ? `<small>Mit ${esc(f.cast.join(', '))}</small>` : ''}${f.regie.length ? `<small>Regie: ${esc(f.regie.join(', '))}</small>` : ''}</div></div><div class="row">${a('🎞 Trailer suchen', y)}${f.imdb ? a('IMDb', 'https://www.imdb.com/title/' + f.imdb + '/') : ''}${f.film ? `<button class="btn" data-wunsch="${esc(JSON.stringify({ titel: f.titel, jahr: f.jahr }))}">🍿 Auf die Wunschliste</button>` : ''}</div>`;
  }
  // Suche nach einem Film oder einer Serie: Karte mit Bild, Infos und allen Wegen zum Anschauen
  // Meine Dienste: [Name, Suche beim Dienst oder null, Startseite]. Ohne Suchadresse öffnet der Knopf nur den Dienst.
  const ANB = [['Netflix', q => 'https://www.netflix.com/search?q=' + q, ''], ['Disney+', null, 'https://www.disneyplus.com/'], ['Prime Video', q => 'https://www.primevideo.com/search?phrase=' + q, ''], ['Apple TV', q => 'https://tv.apple.com/de/search?term=' + q, ''], ['RTL+', q => 'https://plus.rtl.de/suche?term=' + q, ''], ['Joyn', q => 'https://www.joyn.de/suche?q=' + q, ''], ['WOW', null, 'https://www.wowtv.de/'], ['HBO Max', null, 'https://www.hbomax.com/de/de'], ['Paramount+', null, 'https://www.paramountplus.com/']];
  // Partner-Links: Name des Dienstes -> Adresse des Partnerprogramms, {u} ist die Zielseite. Leer = normale Links.
  // Ein Partner-Link trägt immer „Anzeige“ und ändert nie die Reihenfolge.
  const PARTNER = {};
  const plink = (n, t, u, on) => { const p = PARTNER[n]; return `<a class="btn${on ? ' on' : ''}" target="_blank" rel="noopener${p ? ' sponsored' : ''}" href="${esc(p ? p.replace('{u}', encodeURIComponent(u)) : u)}">${esc(t)} ↗${p ? ' <small>Anzeige</small>' : ''}</a>`; };
  const meineD = () => { const L = store.get('dienste', null); return Array.isArray(L) ? L.filter(n => ANB.some(a => a[0] === n)) : null; };
  function dienste(fertig){
    const hat = new Set(meineD() || []), d = dlg(`<h3 style="margin-top:0">Meine Dienste</h3><p class="meta">Hak an, was du schon hast. Die Film-Suche zeigt das dann zuerst. Der Player braucht dafür kein Passwort.</p><div class="dien">${ANB.map(([n]) => `<label class="tg"><input type="checkbox" value="${n}" ${hat.has(n) ? 'checked' : ''}> ${n}</label>`).join('')}</div><div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-x>Abbrechen</button><button class="btn on" data-ok>Speichern</button></div>`);
    d.querySelector('[data-ok]').onclick = () => { store.set('dienste', [...d.querySelectorAll('input:checked')].map(i => i.value)); d.close(); if (fertig) fertig(); };
  }
  function wege(f, gratis){ // gratis zuerst, dann eigene Dienste, dann andere Abos, zuletzt leihen
    const q = encodeURIComponent(f.titel), mein = meineD(), hat = n => (mein || []).includes(n), kauf = l => l.name === 'Apple TV' && !f.serie, da = f.links.filter(l => !kauf(l)), eigen = da.filter(l => hat(l.name)), rest = da.filter(l => !hat(l.name)), such = (mein || []).filter(n => !da.some(l => l.name === n) && !(n === 'Apple TV' && !f.serie)).map(n => ANB.find(a => a[0] === n)), teil = (t, h) => h ? `<h5>${t}</h5><div class="row">${h}</div>` : '';
    const apple = f.links.find(kauf), jw = `<a class="btn" target="_blank" rel="noopener" href="https://www.justwatch.com/${land()}/Suche?q=${q}">${f.serie ? 'Alle Anbieter' : 'Preise vergleichen'} ↗</a>`;
    return teil('Gratis', gratis) + teil('In deinen Diensten', eigen.map(l => plink(l.name, l.name, l.url, 1)).join('')) + teil(eigen.length ? 'Auch nachsehen bei' : 'In deinen Diensten nachsehen', such.map(([n, s, h]) => plink(n, s ? n + ' durchsuchen' : n + ' öffnen', s ? s(q) : h)).join('')) + teil(mein && mein.length ? 'Mit einem anderen Abo' : 'Im Abo', rest.map(l => plink(l.name, l.name, l.url, !mein)).join(''))
      + (f.serie ? teil('Mehr Anbieter', jw) : teil('Leihen oder kaufen', plink('Apple TV', apple ? 'Apple TV' : 'Apple TV durchsuchen', apple ? apple.url : 'https://tv.apple.com/de/search?term=' + q) + (f.links.some(l => l.name === 'Prime Video') || hat('Prime Video') ? '' : plink('Prime Video', 'Prime Video durchsuchen', 'https://www.primevideo.com/search?phrase=' + q)) + jw))
      + `<p class="meta">Ob der Titel in deinem Land dabei ist und was er kostet, siehst du beim Dienst.${Object.keys(PARTNER).length ? ' Bei Links mit „Anzeige“ bekommt der Player eine Provision, für dich bleibt der Preis gleich.' : ''} <button class="alink" data-dien>${mein ? 'Meine Dienste ändern' : 'Meine Dienste auswählen'}</button></p>`;
  }
  let tN = 0; const land = () => { const c = Plus.x.homeCountries()[0]; return ['DE', 'AT', 'CH'].includes(c) ? c.toLowerCase() : 'de'; };
  async function titelInto(box, q, id){
    if (!box) return false; const n = ++tN; let d; box.classList.add('laedt'); if (!box.firstChild) box.innerHTML = '<p class="hint">🎬 Suche nach Film oder Serie…</p>';
    try { d = await get('/titel?q=' + encodeURIComponent(q) + (id ? '&id=' + id : '')); } catch { d = null; }
    if (n !== tN || !box.isConnected) return true; box.classList.remove('laedt'); if (d && d.titel && /^tt/.test(d.titel.id) && (kl(d.titel.titel) !== kl(q) || !d.titel.punkte) && Plus.x.findCh(q, 3).some(c => kl(c.name) === kl(q))) d.titel = null; /* gemeint ist ein Sender */ const f = d && d.titel; if (!f) { box.innerHTML = ''; return false; }
    const a = (t, u, on) => `<a class="btn${on ? ' on' : ''}" target="_blank" rel="noopener" href="${esc(u)}">${t} ↗</a>`, gl = kl(f.titel), punkte = Object.entries(f.alle || {}).map(([k, v]) => `<span class="wert"><b>${v.toLocaleString('de', { minimumFractionDigits: 1 })}</b> ${esc(k)}</span>`).join('');
    const tv = Plus.x.findProg(f.titel, 40).filter(({ e }) => kl(title(e[2])) === gl && (f.serie || e[1] - e[0] > 60 * 60000)).filter(({ e }, i, L) => L.findIndex(y => Math.abs(y.e[0] - e[0]) < 12e4) === i).slice(0, 3);
    const wo = v => `${tv.map((x, i) => `<button class="btn on" data-tv="${i}">📺 ${x.e[0] <= Date.now() ? 'Läuft jetzt' : new Date(x.e[0]).toLocaleDateString('de', { weekday: 'short' }) + ' ' + hm(x.e[0])} auf ${esc(x.ch.name)}</button>`).join('')}${v ? `<button class="btn on" data-vod>▶ Mediathek ${esc(v.ch)}${v.bis ? ' · ' + Haus.frist(v) : ''}</button>${Haus.merkKnopf(v)}` : ''}`, malWo = () => { const b = box.querySelector('[data-wo]'); if (b) b.innerHTML = wege(f, wo(vod)); }; let vod = null;
    box.innerHTML = `<div class="ti ${f.bild ? f.art : 'ohne'}">${f.bild ? `<div class="tib"><img referrerpolicy="no-referrer" src="${esc(f.bild)}" alt="Titelbild von ${esc(f.titel)}" onerror="this.closest('.ti').className='ti ohne'"></div>` : ''}<div class="tit"><small>${[f.serie ? 'Serie' : 'Film', f.jahr, f.min ? f.min + ' Min.' : '', ...f.genre].filter(Boolean).map(esc).join(' · ')}</small><h3>${esc(f.titel)}</h3>${punkte ? `<div class="werte">${punkte}</div>` : ''}<p>${esc(f.text || f.info)}${f.englisch ? ' <small class="meta">(Beschreibung nur auf Englisch)</small>' : ''}${f.text && f.wiki ? ` <a target="_blank" rel="noopener" href="${esc(f.wiki)}">Wikipedia</a>` : ''}</p>${f.cast.length ? `<p class="meta">Mit ${esc(f.cast.join(', '))}${f.regie.length ? '. Regie: ' + esc(f.regie.join(', ')) : ''}</p>` : ''}
      <h4>Hier kannst du es sehen</h4><div class="wege" data-wo>${wege(f, wo())}</div>
      <div class="row">${a('🎞 Trailer suchen', 'https://www.youtube.com/results?search_query=' + encodeURIComponent(`${f.titel} ${f.jahr || ''} Trailer deutsch`))}${f.imdb ? a('IMDb', 'https://www.imdb.com/title/' + f.imdb + '/') : ''}${f.serie ? '' : `<button class="btn" data-wunsch="${esc(JSON.stringify({ titel: f.titel, jahr: f.jahr }))}">🍿 Aufnehmen, sobald es gratis läuft</button>`}</div></div></div>${d.andere.length > 1 ? `<div class="chipsx tia"><span class="meta">Meintest du</span>${d.andere.filter(x => x.id !== f.id).slice(0, 6).map(x => `<button data-ti="${x.id}" title="${esc(x.info)}">${esc(x.titel)}${x.jahr ? ` (${x.jahr})` : ''}</button>`).join('')}</div>` : ''}`;
    box.onclick = e => { if (e.target.closest('[data-dien]')) { e.stopPropagation(); return dienste(malWo); } const t = e.target.closest('[data-tv]'), o = e.target.closest('[data-ti]'); if (t) { e.stopPropagation(); const x = tv[+t.dataset.tv]; x.e[0] <= Date.now() ? play(x.ch) : Plus.x.prog(x.ch, x.e[0]); } else if (o) { e.stopPropagation(); titelInto(box, q, o.dataset.ti); } else if (e.target.closest('[data-vod]')) { e.stopPropagation(); Plus.x.playMedia(vod); } };
    if (f.spaeter) setTimeout(async () => { if (n !== tN || !box.isConnected) return; const s = await get('/titel?q=' + encodeURIComponent(q)).catch(() => null); if (n !== tN || !box.isConnected || !s || !s.titel || s.titel.imdb !== f.imdb || !s.titel.links.length) return; f.links = s.titel.links; malWo(); }, 45000);
    get('/mediathek?q=' + encodeURIComponent(f.titel) + '&ch=').then(r => { if (n !== tN || !box.isConnected) return; vod = r.items.find(x => (kl(title(x.title)) === gl || (f.serie && kl(x.topic) === gl)) && x.dur > (f.serie ? 900 : (f.min || 80) * 60 * .8) && (f.serie || !f.min || x.dur < f.min * 60 * 1.15) /* sonst ist es eine andere Verfilmung */ && !/audiodeskription|gebärdensprache|trailer/i.test(x.title)); if (!vod) return; malWo(); if (vod.web) get('/ablauf?web=' + encodeURIComponent(vod.web)).then(x => { if (n === tN && box.isConnected && x.bis) { vod.bis = x.bis; malWo(); } }).catch(() => {}); }).catch(() => {});
    return true;
  }
  // Gute Filme heute Abend: alle Titel gebündelt nachschlagen, das Ergebnis merkt sich der Server
  let good = [], run = 0, seenKey = '', running = false; const min = () => +store.get('filmMin', 6);
  async function findFilms(chs){
    const n = new Date(), a = Math.max(+n, +new Date(n.getFullYear(), n.getMonth(), n.getDate(), 17, 30)), z = +new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 2), key = n.toDateString() + chs.length;
    if (running || key === seenKey || !chs.length || n - run < 60000) return; running = true; run = +n;
    const S = new Set(), L = chs.slice(0, 70).flatMap(c => (epgFor(c) || []).filter(e => (e[0] >= a || (e[0] < a && e[1] > a + 45 * 60000 && e[1] > +n + 45 * 60000)) && e[0] < z && e[1] - e[0] >= 75 * 60000 && e[1] - e[0] <= 230 * 60000 && !/fu(ss|ß)ball|live|gala|show|konzert|gottesdienst|dokumentation|nachrichten|magazin|wiederholung/i.test(e[2] + ' ' + (e[3] || ''))).map(e => ({ c, e }))).filter(x => { const k = kl(x.e[2]); return !S.has(k) && S.add(k); }).slice(0, 60);
    try { const F = (await post('/filme', { L: L.map(x => ({ q: title(x.e[2]), y: years(x.e) })) })).L; good = L.map((x, i) => ({ ...x, f: F[i] })).filter(x => x.f && x.f.film && x.f.punkte); seenKey = key; } catch {}
    running = false; if (Plus.x.view === 'start') Mehr.onEpg();
  }
  function rowFilme(chs, tileP){
    findFilms(chs); const L = good.filter(x => x.e[1] > Date.now() && x.f.punkte >= min()).sort((a, b) => b.f.punkte - a.f.punkte); if (!good.length) return '';
    return `<h2>Gute Filme heute Abend<select class="btn" data-fmin aria-label="Mindestpunkte">${[5, 6, 7, 8].map(n => `<option value="${n}" ${n === min() ? 'selected' : ''}>ab ${n} Punkten</option>`).join('')}</select></h2><div class="rowx">${L.map(x => tileP(x.c, x.e, `${stars(x.f)} · ${hm(x.e[0])}`)).join('') || '<p class="hint">Keiner mit so vielen Punkten. Stell den Filter niedriger.</p>'}</div>`;
  }
  document.addEventListener('change', e => { if (e.target.matches('[data-fmin]')) { store.set('filmMin', +e.target.value); Mehr.onEpg(); } });

  // ---------- Von Anfang ----------
  const bAnf = el('<button class="btn" id="panf" hidden title="Diese Sendung von vorn ansehen">⟲ Von Anfang</button>'); $('pfav').before(bAnf); let anf = { k: '', x: null };
  // Steht der Folgentitel aus der Mediathek in der Beschreibung im Programm? (z.B. „GEO Reportage - Rooibos …“)
  function sameEp(t, e){ const d = kl(e[4]), w = (kl(t).replace(kl(e[2]), '').replace(/\(.*?\)/g, '').match(/[\p{L}\d]{5,}/gu) || []); return w.length > 0 && w.filter(x => d.includes(x.slice(0, 8))).length >= Math.max(1, w.length / 2); }
  function wayBack(){ // woher der Anfang kommen kann: Sender selbst, Zwischenspeicher, Mediathek
    const c = current, e = c && !c.vod && !isRadio(c) && !isExt(c) && nowOf(c); if (!e || video.readyState < 1) return null; const off = (Date.now() - e[0]) / 1000; if (off < 90) return null;
    const t = Plus._t.ts, s = video.seekable, n = s.length; if (!t.on && n && isFinite(s.end(n - 1)) && s.end(n - 1) - s.start(n - 1) > off + 20) return { e, go: () => { video.currentTime = Math.max(s.start(n - 1) + 5, video.seekable.end(video.seekable.length - 1) - (Date.now() - e[0]) / 1000 - 30); video.play().catch(() => {}); } };
    if (t.id && t.secs > off) return { e, go: () => Plus._t.backTo((Date.now() - e[0]) / 1000 + 20) };
    const k = c.url + e[0]; if (anf.k !== k) { anf = { k, x: null }; if (/^(das erste|ard|zdf|arte|3sat|orf|kika|phoenix|wdr|ndr|swr|br|mdr|hr|rbb|one|srf|tagesschau24|radio bremen|sr )/i.test(c.name)) Mehr._t.findVod(c, e).then(L => { if (anf.k !== k) return; const len = (e[1] - e[0]) / 1000, sub = kl(e[3]); const h = L.find(h => h.x.dur > len * .55 && h.x.dur < len * 1.4 && (Math.abs(h.x.t - e[0]) < 5400e3 || (sub.length > 3 && kl(h.x.title).includes(sub)) || sameEp(h.x.title, e) || (len > 4500 && kl(h.x.title) === kl(e[2])))); anf.x = h ? h.x : null; paintAnf(); }).catch(() => {}); }
    return anf.x ? { e, go: () => { const x = anf.x; toast('Ich starte die Fassung aus der Mediathek.', [['Zurück zu Live', () => play(c)]], 8000); Plus.x.playMedia(x); } } : null;
  }
  function paintAnf(){ const w = wayBack(); bAnf.hidden = !w; }
  setInterval(paintAnf, 3000); bAnf.onclick = () => { const w = wayBack(); if (w) w.go(); };

  // ---------- Räume: die Sendung zieht mit um ----------
  let raum = store.get('raeume', {}), tvs = [], auf = null; const rk = d => d.host + '|' + d.name, rn = d => raum[rk(d)] || d.name;
  const tv = (a, b) => post('/api/tv/' + a, b);
  const bar = el('<div class="raumbar" hidden></div>'); document.body.appendChild(bar);
  function paintBar(){ bar.hidden = !auf; if (auf) bar.innerHTML = `<span>📺 <b>${esc(auf.c.name)}</b> läuft: ${esc(rn(auf.d))}</span><button class="btn on" data-h>Hierher holen</button><button class="btn" data-r>Anderer Raum</button><button class="btn" data-s>Stopp</button>`; }
  const posOf = async () => { if (!auf || !auf.c.vod) return 0; try { return (await tv('pos', { id: auf.d.id })).pos || 0; } catch { return 0; } };
  bar.onclick = async e => { if (!auf) return; const { d, c } = auf; if (e.target.matches('[data-r]')) return openRaum(); const h = e.target.matches('[data-h]'); if (!h && !e.target.matches('[data-s]')) return; const at = h ? await posOf() : 0; await tv('stop', { id: d.id }).catch(() => {}); auf = null; paintBar(); if (h) c.vod ? playVod({ url: c.url, name: c.name, logo: c.logo, from: [...c.src][0] }, at) : play(c); };
  async function send(d, say){
    const c = auf && (!current || video.paused) ? auf.c : current; if (!c) return say('Starte zuerst eine Sendung.'); if (isExt(c) || c.url === 'akr:live') return say('Dieser Sender lässt sich nicht senden.');
    say(`Sende an ${rn(d)} …`); const at = c === current ? (c.vod ? video.currentTime : 0) : await posOf(), base = await tvBase(); if (base === 'lan') return say('Schalte zuerst unter „📺 Auf TV“ den WLAN-Zugriff ein.');
    const old = auf && auf.d.id !== d.id ? auf.d : null, url = c.url.startsWith('/rec/') ? base + c.url.slice(1) : tvUrl(base, c);
    await tv('play', { id: d.id, url, title: c.name }); if (old) tv('stop', { id: old.id }).catch(() => {});
    if (at > 15) for (let i = 0; i < 4; i++) { await new Promise(r => setTimeout(r, 2000)); try { await tv('seek', { id: d.id, pos: at }); break; } catch {} } // manche Fernseher springen erst, wenn das Bild da ist
    video.pause(); auf = { d, c }; paintBar(); say(`Läuft jetzt: ${rn(d)} ✓`);
  }
  function openRaum(){
    const d = dlg('<h3 style="margin-top:0">🏠 Raum wechseln</h3><p class="meta">Schick die Sendung auf einen Fernseher im Haus. Gib jedem Gerät den Namen seines Raums.</p><div data-l class="meta">Suche Fernseher im WLAN …</div><p data-m style="min-height:1.4em"></p><p class="meta">Das geht mit Fernsehern, die DLNA können. Chromecast findest du unter „📺 Auf TV“.</p><div class="row" style="justify-content:space-between"><button class="btn" data-n>Neu suchen</button><button class="btn" data-x>Schließen</button></div>'), L = d.querySelector('[data-l]'), M = t => { d.querySelector('[data-m]').textContent = t; };
    const draw = () => { L.innerHTML = tvs.map((x, i) => `<div class="li" data-i="${i}"><div class="x"><input data-nm value="${esc(rn(x))}" maxlength="40" aria-label="Raum" style="margin:0"><small>${esc(x.name)}</small></div><button class="btn on" data-go>▶ Hierhin</button></div>`).join('') || '<p>Kein Fernseher gefunden. Ist er eingeschaltet und im selben WLAN?</p>'; };
    const scan = async f => { M(''); try { if (await tvBase() === 'lan') { L.innerHTML = '<p>Der Fernseher muss deinen PC erreichen. Dafür schaltest du den WLAN-Zugriff ein.</p><button class="btn on" data-lan>WLAN-Zugriff einschalten</button>'; return; } tvs = (await tv('devices' + (f ? '?refresh=1' : ''))).devices; draw(); } catch (e) { L.textContent = e.message; } };
    L.onclick = async e => { if (e.target.matches('[data-lan]')) { try { await post('/api/lan', { lan: true }); L.textContent = 'Einen Moment …'; setTimeout(scan, 1800); } catch (x) { M(x.message); } return; } const r = e.target.closest('[data-i]'); if (!r || !e.target.matches('[data-go]')) return; e.target.disabled = true; try { await send(tvs[+r.dataset.i], M); } catch (x) { M(x.message); } e.target.disabled = false; };
    L.onchange = e => { if (e.target.matches('[data-nm]')) { const x = tvs[+e.target.closest('[data-i]').dataset.i], v = e.target.value.trim(); if (v && v !== x.name) raum[rk(x)] = v; else delete raum[rk(x)]; store.set('raeume', raum); paintBar(); } };
    d.querySelector('[data-n]').onclick = () => { L.textContent = 'Suche Fernseher im WLAN …'; scan(true); }; scan();
  }
  const bRaum = el('<button class="btn" id="praum" title="Sendung in einen anderen Raum mitnehmen">🏠 Raum</button>'); $('ptv').after(bRaum); bRaum.onclick = openRaum;

  // ---------- Selbsthilfe ----------
  let last = null; // zuletzt gewählter Sender, auch wenn er nicht gestartet ist
  async function help(ch = current || last){
    if (!ch) return; const d = dlg('<h3 style="margin-top:0">🩺 Woran liegt es?</h3><p data-t>Ich prüfe Internet und Sender …</p><div class="row" data-b></div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-x>Schließen</button></div>'), show = (t, b = []) => { if (!d.isConnected) return; d.querySelector('[data-t]').innerHTML = t; const B = d.querySelector('[data-b]'); B.innerHTML = ''; for (const [n, f] of b) { const x = el(`<button class="btn on">${n}</button>`); x.onclick = () => { d.close(); f(); }; B.appendChild(x); } };
    const again = ['Nochmal starten', () => play(ch)], next = ['Nächster Sender', () => window.step(1)], runs = ch === current && !video.paused && video.readyState >= 3;
    if (isExt(ch)) return show('Dieser Sender ist kopiergeschützt oder läuft auf einer anderen Seite. Er geht nur im Player des Anbieters.');
    if (runs && (video.muted || !video.volume)) return show('Das Bild läuft, aber der <b>Ton ist aus</b>.', [['Ton einschalten', () => { video.muted = false; if (!video.volume) video.volume = .7; }]]);
    if (ch.vod) return show('Das ist eine Aufnahme oder ein Mediathek-Video. Startet es nicht, ist die Datei weg oder der Anbieter gerade nicht erreichbar.', [again]);
    let r; try { r = await post('/diagnose', { wege: Plus.sourcesOf(ch).filter(c => !isExt(c)).map(proxied) }); } catch { return show('Der Hilfsserver des Players antwortet nicht. Beende den Player und starte ihn neu.'); }
    const w = r.wege, all = k => w.length && w.every(x => k.includes(x)), lief = Extra.tag(ch) === true;
    if (!r.netz && !w.includes('ok')) return show('Dein PC ist gerade <b>nicht im Internet</b>. Prüf WLAN oder Kabel und starte notfalls den Router neu.', [again]);
    if (runs && !video.videoWidth && !isRadio(ch)) return show('Der Ton läuft, aber dein Browser kann das <b>Bildformat</b> dieses Senders nicht zeigen. Ein anderer Sender hilft.', [next]);
    if (w.includes('ok') || (runs && !w.includes('langsam'))) return show(runs ? 'Alles in Ordnung: Der Sender sendet, und deine Leitung ist schnell genug.' : 'Der <b>Sender läuft</b>. Der Start ist nur hängen geblieben.', [again]);
    if (w.includes('langsam')) return show('Der Sender läuft, aber die Daten kommen <b>zu langsam</b> an. Stopp andere Downloads oder geh näher an den Router. Es kann auch am Server des Senders liegen.', [again, next]);
    if (w.includes('drm')) return show('Dieser Sender ist <b>kopiergeschützt</b> und läuft nur beim Anbieter selbst.', [next]);
    if (w.includes('zu')) return show(`Der Sender <b>weist uns ab</b>. ${ch.geo || lief ? 'Sehr wahrscheinlich ist er in deinem Land gesperrt.' : 'Meist ist das eine Ländersperre oder er verlangt eine Anmeldung.'} Das liegt nicht an deinem PC.`, [next]);
    if (all(['weg'])) return show('Die Adresse dieses Senders gibt es <b>nicht mehr</b>. Das liegt nicht an deinem PC.', [next]);
    show('Der Server des Senders <b>antwortet gerade nicht</b> richtig. Dein Internet geht. Versuch es später noch einmal.', [again, next]);
  }
  const bHelp = el('<button class="btn" id="phelp" title="Prüft, warum etwas nicht läuft">🩺 Hilfe</button>'); $('pclose').before(bHelp); bHelp.onclick = () => help();

  // ---------- Speicherort der Aufnahmen ----------
  function openOrdner(){
    const d = dlg('<h3 style="margin-top:0">📁 Speicherort der Aufnahmen</h3><div data-b class="meta">Einen Moment …</div>'), B = d.querySelector('[data-b]'); let o, T; d.addEventListener('close', () => { clearInterval(T); Plus.x.loadRecs(); });
    const draw = (msg = '') => { B.innerHTML = `<p style="margin-top:0">Neue Aufnahmen landen in <code>${esc(o.dir)}</code>${o.platz ? `, noch ${o.platz.frei} GB frei` : ''}.${o.da ? '' : ' <b>Dieser Ordner ist gerade nicht erreichbar.</b> Bis er wieder da ist, nehme ich auf dem PC auf.'}</p>
      ${o.laufwerke.map(l => `<div class="li"><div class="x"><b>Laufwerk ${esc(l.p)}</b><small>${l.frei} von ${l.gesamt} GB frei</small></div><button class="btn" data-p="${esc(l.p)}">Wählen</button></div>`).join('')}
      <label>Oder ein Ordner, auch im Netzwerk<input data-d placeholder="E:\\Aufnahmen oder \\\\NAS\\Video" value="${o.eigener ? esc(o.dir) : ''}"></label><div class="row"><button class="btn on" data-ok>Übernehmen</button>${o.eigener ? '<button class="btn" data-std>Standard</button>' : ''}</div>
      <label class="tg" style="white-space:normal;margin:14px 0 4px"><input type="checkbox" style="width:auto" data-lib ${o.dateien ? 'checked' : ''}> Fertige Aufnahmen zusätzlich als normale Videodatei ablegen, sortiert nach Sendung und Datum (für Kodi, Plex oder VLC, braucht doppelt so viel Platz)</label>
      <p data-m style="min-height:1.4em">${esc(msg || (o.zug.laeuft ? `Verschiebe ${o.zug.n + 1} von ${o.zug.von} …` : o.zug.fehler))}</p>${o.andere && !o.zug.laeuft ? `<button class="btn" data-zug>${o.andere} ältere Aufnahme${o.andere > 1 ? 'n' : ''} hierher verschieben</button>` : ''}<div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-x>Schließen</button></div>`; };
    const set = async b => { try { o = await post('/rec/ordner', b); draw('Gespeichert ✓'); } catch (e) { B.querySelector('[data-m]').textContent = e.message; } };
    const watch = () => { clearInterval(T); T = setInterval(async () => { try { o = await get('/rec/ordner'); } catch { return; } if (!o.zug.laeuft) clearInterval(T); draw(!o.zug.laeuft && !o.zug.fehler ? 'Alles verschoben ✓' : ''); }, 2000); };
    B.onclick = async e => { const t = e.target; if (t.dataset.p) return set({ dir: t.dataset.p }); if (t.matches('[data-ok]')) return set({ dir: B.querySelector('[data-d]').value }); if (t.matches('[data-std]')) return set({ dir: '' }); if (t.matches('[data-zug]')) { await post('/rec/umzug').catch(() => {}); t.disabled = true; watch(); } };
    B.onchange = e => { if (e.target.matches('[data-lib]')) set({ dateien: e.target.checked }); };
    get('/rec/ordner').then(x => { o = x; draw(); if (o.zug.laeuft) watch(); }).catch(e => { B.textContent = e.message; });
  }

  // ---------- Titelbilder: ein Bild aus der Aufnahme selbst ----------
  let shot = false; const tried = new Set();
  async function bilder(L, done){
    if (shot || current || !window.Hls || !Hls.isSupported()) return; const r = L.find(r => r.status === 'fertig' && !r.bild && r.secs > 20 && !tried.has(r.id)); if (!r) return; shot = true; tried.add(r.id);
    const v = document.createElement('video'), h = new Hls({ maxBufferLength: 4, startPosition: Math.min(r.secs * .3, 900) }); v.muted = true;
    try {
      await new Promise((ok, no) => { setTimeout(no, 15000); h.on(Hls.Events.ERROR, (e, d) => d.fatal && no()); v.onloadeddata = ok; h.loadSource(API + `/rec/${r.id}/index.m3u8`); h.attachMedia(v); });
      const c = document.createElement('canvas'); c.width = 480; c.height = Math.round(480 * v.videoHeight / v.videoWidth) || 270; c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); await post(`/rec/${r.id}/bild`, { d: c.toDataURL('image/jpeg', .8).split(',')[1] }); done();
    } catch {} h.destroy(); shot = false; setTimeout(() => bilder(L, done), 500);
  }

  const rowNums = tile => { const L = nums.map((x, i) => [i, numCh(i)]).filter(x => x[1]).slice(0, 40); return `<h2>Meine Senderliste<button class="btn" data-nums>${L.length ? 'Bearbeiten' : '＋ Anlegen'}</button></h2>${L.length ? `<div class="rowx">${L.map(([i, c]) => tile(c).replace('<div class="pic"', `<span class="nr">${i + 1}</span><div class="pic"`)).join('')}</div>` : '<p class="hint">Gib deinen Sendern Nummern und schalte mit den Zifferntasten um.</p>'}`; };
  document.addEventListener('click', e => { if (e.target.closest('[data-nums]')) { e.stopPropagation(); openNums(); } }, true);
  const neuLesen = () => { nums = store.get('nummern', []); raum = store.get('raeume', {}); };
  return { neuLesen, step, openNums, numOf, rowNums, rowFilme, filmInto, titelInto, openRaum, dienste, openOrdner, bilder, help, set last(c){ last = c; }, _t: { wayBack, get good(){ return good; }, findFilms, nums: () => nums, setNums: L => { nums = L; saveNums(); }, set auf(x){ auf = x; paintBar(); }, get auf(){ return auf; } } };
})();
