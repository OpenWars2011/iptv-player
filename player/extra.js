// Dritte Erweiterung der Oberfläche (Version 2.2): täglicher Sender-Test, Schnellstart, eigener TV-Empfang,
// Werbung in Aufnahmen überspringen, Streaming-Hinweise und Zugriff von unterwegs.
window.Extra = (() => {
  const { $, el, post, get, toast, isRadio, isExt, rankOf, allowed, PAYTV, prog } = Plus.x;
  const dlg = html => { const d = el(`<dialog>${html}</dialog>`); document.body.appendChild(d); d.onclose = () => d.remove(); d.addEventListener('click', e => { if (e.target.closest('[data-x]')) d.close(); }); d.showModal(); return d; };

  // ---------- Täglicher Sender-Test (Ergebnis kommt fertig von GitHub) ----------
  // Muss zu tools/sender-test.js passen: aus der Adresse wird eine kurze Kennung.
  function hash(s){ let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36); }
  let okS = new Set(), totS = new Set(), statT = 0;
  const loadStatus = () => Promise.race([get('/sender-status').then(d => { okS = new Set(d.ok); totS = new Set(d.tot); statT = d.t; }).catch(() => {}), new Promise(r => setTimeout(r, 4000))]);
  const tag = c => { if (!okS.size || !/^https?:/.test(c.url)) return undefined; const h = c._h || (c._h = hash(c.url)); return okS.has(h) ? true : totS.has(h) ? false : undefined; };

  // ---------- Eigener TV-Empfang ----------
  const tunerLand = () => store.get('tunerLand', '') || (['DE', 'AT', 'CH'].includes(store.get('heimat', '')) ? store.get('heimat', '') : 'DE');
  let tuner = null;
  async function addTuner(){
    try { tuner = await get('/tuner/liste'); } catch { return; }
    if (!tuner.ffmpeg) return;
    const cc = tunerLand();
    for (const x of tuner.sender) channels.set('tv:' + x.k, { url: 'tv:' + x.k, name: x.name, logo: x.logo || '', id: '', geo: false, not247: false, quality: '', ua: '', ref: '', country: new Set([cc]), lang: new Set(['de']), cat: new Set(x.radio ? ['radio'] : []), src: new Set(['Eigener Empfang (' + x.src + ')']) });
  }
  function openTuner(){
    const d = dlg('<h3 style="margin-top:0">📡 Eigener TV-Empfang</h3><div data-b class="meta">Einen Moment …</div>'), B = d.querySelector('[data-b]'); let poll;
    d.addEventListener('close', () => clearInterval(poll));
    const paint = (msg = '') => {
      const n = tuner.sender.length;
      B.innerHTML = `<p style="margin-top:0">Hast du ein Empfangsgerät für Satellit, Kabel oder Antenne im Heimnetz, laufen dessen Sender hier im Player. So kommen auch Sender wie RTL oder ProSieben dazu, wenn du sie unverschlüsselt empfängst.</p>
        ${tuner.quellen.map(q => `<div class="li"><div class="x"><b>${esc(q.name)}</b><small>${q.n ? q.n + ' Sender' : 'Gerät gefunden, aber ohne Senderliste. Trag unten die Adresse deiner Liste ein.'}</small></div></div>`).join('')}
        ${tuner.ffmpeg ? '' : `<div class="li" style="flex-wrap:wrap"><div class="x"><b>Es fehlt noch: FFmpeg</b><small>Das freie Programm wandelt den Empfang für den Browser um. Der Player installiert es über den Paketdienst von Windows (rund 100 MB, Paket „Gyan.FFmpeg.Essentials“, Lizenz GPL).</small></div><button class="btn on" data-ff ${tuner.inst.state === 'laeuft' ? 'disabled' : ''}>${tuner.inst.state === 'laeuft' ? 'Wird installiert …' : 'Installieren'}</button>${tuner.inst.error ? `<small style="color:#ff9a9a">${esc(tuner.inst.error)}</small>` : ''}</div>`}
        <p data-m style="min-height:1.4em">${esc(msg)}</p>
        <div class="row"><button class="btn on" data-s>${n ? 'Neu suchen' : 'Geräte suchen'}</button>${n ? '<button class="btn" data-w>Entfernen</button>' : ''}<label>Land <select data-l>${['DE', 'AT', 'CH'].map(c => `<option ${c === tunerLand() ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div>
        ${n && tuner.ffmpeg ? `<h4 style="margin:16px 0 6px">Antenne und Internet in einer Liste</h4>${zahl()}<div class="row"><label>Bei doppelten zuerst <select data-emp><option value="antenne">Antenne</option><option value="internet" ${store.get('empfang', 'antenne') === 'internet' ? 'selected' : ''}>Internet</option></select></label><button class="btn" data-gem>🔢 Gemeinsame Senderliste erstellen</button></div>` : ''}
        <details style="margin-top:12px"><summary>Gerät wird nicht gefunden?</summary><p>Unterstützt werden HDHomeRun, SAT>IP-Geräte und FRITZ!Box mit TV-Streaming (Kabel). Sonst hier die Adresse der Senderliste (M3U) deines Geräts eintragen:</p><div class="row"><input data-u type="url" placeholder="http://192.168.…/liste.m3u" style="flex:1"><button class="btn" data-a>Übernehmen</button></div></details>
        <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-x>Schließen</button></div>`;
    };
    const zahl = () => { const E = list.filter(c => !isRadio(c) && (c.url.startsWith('tv:') || (c.alts || []).some(a => a.url.startsWith('tv:')))), b = E.filter(c => [c, ...(c.alts || [])].some(a => !a.url.startsWith('tv:'))).length; return E.length ? `<p><b>${E.length - b}</b> Sender kommen nur über dein Gerät, <b>${b}</b> gibt es doppelt. Fällt ein Weg aus, übernimmt der andere.</p>` : ''; };
    const search = async url => { B.querySelector('[data-m]').textContent = 'Suche im Heimnetz …'; const old = tuner.sender.length; try { tuner = await post('/tuner/suchen', url ? { url } : {}); const n = tuner.sender.length; paint(n ? `${n} Sender gefunden.` : 'Kein Empfangsgerät gefunden.'); if ((n || old) && tuner.ffmpeg) { await loadAll(); if (B.isConnected) paint(n ? `${n} Sender gefunden.` : ''); } } catch (e) { paint(e.message); } };
    B.onclick = async e => {
      const q = s => e.target.closest(s); if (q('[data-s]')) return search(); if (q('[data-a]')) return search(B.querySelector('[data-u]').value.trim());
      if (q('[data-gem]')) return UmzugUI.gemeinsam(); if (q('[data-w]')) { tuner = await post('/tuner/weg'); paint('Entfernt.'); loadAll(); }
      if (q('[data-ff]')) { try { await post('/ffmpeg/install'); } catch (x) { return paint(x.message); } tuner.inst = { state: 'laeuft' }; paint(); poll = setInterval(async () => { const f = await get('/ffmpeg').catch(() => null); if (!f || f.state === 'laeuft') return; clearInterval(poll); tuner.ffmpeg = f.da; tuner.inst = f; paint(f.da ? 'FFmpeg ist installiert.' : ''); if (f.da && tuner.sender.length) loadAll(); }, 2500); }
    };
    B.onchange = async e => { if (e.target.matches('[data-emp]')) { store.set('empfang', e.target.value); await loadAll(); if (B.isConnected) paint(); return; } if (e.target.matches('[data-l]')) { store.set('tunerLand', e.target.value); if (tuner.sender.length) loadAll(); } };
    get('/tuner/liste').then(x => { tuner = x; paint(); }).catch(e => { B.textContent = e.message; });
  }

  // ---------- Werbung in Aufnahmen überspringen ----------
  let ads = { id: '', L: [], off: new Set() };
  async function loadAds(){
    const m = current && current.url.match(/^\/rec\/([a-f0-9]{16})\//); if (!m) { ads.id = ''; return; } if (ads.id === m[1]) return;
    const id = m[1]; ads = { id, L: [], off: new Set() };
    for (let i = 0; i < 40 && ads.id === id; i++) { let r; try { r = await get(`/rec/${id}/werbung`); } catch { return; } if (ads.id !== id) return; ads.L = r.werbung; if (!r.sucht) return; await new Promise(x => setTimeout(x, 15000)); }
  }
  video.addEventListener('loadedmetadata', loadAds);
  video.addEventListener('timeupdate', () => {
    if (!ads.L.length || !current || !current.url.includes(ads.id) || video.seeking || store.get('adskip', true) === false) return;
    const t = video.currentTime, b = ads.L.find(x => t > x[0] + .3 && t < x[1] - 3 && !ads.off.has(x[0])); if (!b) return;
    ads.off.add(b[0]); const from = t; video.currentTime = b[1] - .3; // je Block nur einmal: wer zurückspult, darf ihn sehen
    toast(`Werbung übersprungen (${Math.floor((b[1] - from) / 60)}:${String(Math.round(b[1] - from) % 60).padStart(2, '0')} Min.)`, [['Zurück', () => { video.currentTime = from; }]], 7000);
  });

  // ---------- Läuft das auch bei einem Streaming-Dienst? ----------
  const SUCHE = [['Joyn', q => 'https://www.joyn.de/suche?q=' + q], ['RTL+', q => 'https://plus.rtl.de/suche?term=' + q], ['JustWatch', q => 'https://www.justwatch.com/de/Suche?q=' + q]];
  const cleanT = t => String(t).replace(/\s*\((\d{4}|\d+\/\d+|WH|Wdh\.?|Folge[^)]*|Teil[^)]*)\)\s*$/i, '').trim();
  async function woInto(box, title, more){
    if (!box) return; const q = cleanT(title); if (q.length < 2) { box.innerHTML = ''; return; }
    box.dataset.q = q; let L = []; try { L = (await get('/wo?q=' + encodeURIComponent(q))).items; } catch {} if (box.dataset.q !== q) return;
    const a = (n, u) => `<a class="btn" style="text-decoration:none" target="_blank" rel="noopener" href="${esc(u)}">${esc(n)} ↗</a>`;
    box.innerHTML = L.map(x => `<div class="li" style="flex-wrap:wrap"><div class="x"><b>${esc(x.title)}</b><small>${esc(x.info)}</small></div>${x.links.map(l => a(l.name, l.url)).join('')}</div>`).join('') + (more ? `<div class="row" style="margin:6px 0 4px"><span class="meta">Dort suchen:</span>${SUCHE.map(([n, u]) => a(n, u(encodeURIComponent(q)))).join('')}</div>` : '');
    if (L.length || more) box.insertAdjacentHTML('afterbegin', `<h2 style="margin-top:14px">Bei Streaming-Diensten</h2>${L.length ? '<p class="hint">Diese Dienste führen den Titel. Ob er in deinem Land dabei ist und was er kostet, siehst du dort.</p>' : ''}`);
  }

  // ---------- Schnellstart: Land und Vorlieben, dann geht es los ----------
  const LIKES = { news: ['📰 Nachrichten', ['news', 'business']], sports: ['⚽ Sport', ['sports']], film: ['🎬 Filme & Serien', ['movies', 'series']], kids: ['🧸 Kinder', ['kids', 'animation']], doku: ['🌍 Doku & Wissen', ['documentary', 'science', 'education', 'travel']], music: ['🎵 Musik', ['music']], radio: ['📻 Radio', ['radio']] };
  function wizard(){
    const all = 'DE AT CH HU FR IT ES PT GB US TR PL HR RS BA RO BG GR UA NL CZ SK SI AL XK MK BR'.split(' '), guess = (navigator.languages || []).map(l => (l.split('-')[1] || '').toUpperCase()).find(c => all.includes(c)); let cc = guess || '', on = new Set();
    const d = dlg('<div data-b></div>'), B = d.querySelector('[data-b]'); d.style.maxWidth = '620px'; d.addEventListener('close', () => store.set('begruesst', 1));
    const one = () => { B.innerHTML = `<h3 style="margin-top:0">Willkommen! Aus welchem Land schaust du am liebsten?</h3><div class="flags">${all.map(c => `<button class="btn ${c === cc ? 'on' : ''}" data-c="${c}">${flag(c)} ${esc(countryLabel(c))}</button>`).join('')}</div><div class="row" style="justify-content:space-between;margin-top:16px"><button class="btn" data-x>Überspringen</button><button class="btn on" data-n ${cc ? '' : 'disabled'}>Weiter</button></div>`; };
    const two = () => { B.innerHTML = `<h3 style="margin-top:0">Was magst du?</h3><div class="flags">${Object.entries(LIKES).map(([k, v]) => `<button class="btn ${on.has(k) ? 'on' : ''}" data-l="${k}">${v[0]}</button>`).join('')}</div><div class="row" style="justify-content:space-between;margin-top:16px"><button class="btn" data-back>Zurück</button><button class="btn on" data-go>Fernsehen</button></div>`; };
    B.onclick = e => { const q = s => e.target.closest(s); let t;
      if ((t = q('[data-c]'))) { cc = t.dataset.c; two(); } else if (q('[data-n]')) two(); else if (q('[data-back]')) one();
      else if ((t = q('[data-l]'))) { on.has(t.dataset.l) ? on.delete(t.dataset.l) : on.add(t.dataset.l); two(); }
      else if (q('[data-go]')) { d.close(); apply(cc, on); } };
    one();
  }
  function pick(cc, on){
    const ok = c => c.country.has(cc) && allowed(c) && !isExt(c) && !c.geo && !PAYTV.test(c.name) && !/cartoon ?(network|ito)|\bAMC\b|film ?(cafe|\+)|nick(elodeon| ?jr)|paramount|boomerang|\bTNT\b|\bHBO\b/i.test(c.name) && light(c) !== 'r' && c.url !== 'akr:live' && rankOf(c) < 800, val = c => rankOf(c) + (isResolved(c) ? 0 : tag(c) === true ? 0 : 60) + (c.logo ? 0 : 20);
    const best = (f, n) => list.filter(c => ok(c) && f(c)).map(c => [val(c), c]).sort((a, b) => a[0] - b[0]).slice(0, n).map(x => x[1]);
    return [...new Set([...best(c => !isRadio(c), 5), ...[...on].flatMap(k => best(c => (k === 'radio') === isRadio(c) && LIKES[k][1].some(x => c.cat.has(x)), 3))])];
  }
  async function apply(cc, on){
    if (!begun) { toast('Deine Sender werden gerade geladen …', [], 6000); await new Promise(r => { ready = r; }); }
    const L = pick(cc, on); L.forEach(c => favs.add(c.url)); store.set('favs', [...favs]); store.set('heimat', cc); store.set('guideCountry', cc); loadEpgFor([cc]);
    Plus.show('start'); toast(`Fertig! ${L.length} Sender liegen schon in deinen Favoriten. Den Stern kannst du jederzeit wegklicken.`, [], 7000);
  }

  // ---------- Von unterwegs ----------
  async function fernInto(box, again){
    let f; try { f = await get('/fern'); } catch { return; }
    box.innerHTML = `<h3 style="margin:16px 0 4px">🌍 Auch von unterwegs</h3>` + (f.ip ? `<label class="tg" style="white-space:normal"><input type="checkbox" style="width:auto" data-f ${f.an ? 'checked' : ''}> Zugriff über mein Tailscale-Netz erlauben</label><p class="meta">Verschlüsselt und nur für Geräte, die in deinem Tailscale-Konto angemeldet sind. Der PC muss an sein.</p>`
      : `<p class="meta">Dafür brauchst du das kostenlose Programm <a href="https://tailscale.com/download" target="_blank" rel="noopener">Tailscale ↗</a> auf PC und Handy, beide mit demselben Konto. Es verbindet deine Geräte verschlüsselt, ohne den PC ins offene Internet zu stellen.${f.da ? ' Auf diesem PC ist es installiert, aber gerade nicht verbunden.' : ''}</p><button class="btn" data-r>Erneut prüfen</button>`);
    const c = box.querySelector('[data-f]'), r = box.querySelector('[data-r]'); if (r) r.onclick = () => fernInto(box, again);
    if (c) c.onchange = async () => { try { await post('/fern', { an: c.checked }); setTimeout(again, 1200); } catch (e) { toast(esc(e.message)); c.checked = !c.checked; } };
  }

  let begun = false, ready = null;
  function onList(){ begun = true; if (ready) { ready(); ready = null; } }
  function onAccount(){ if (account && !favs.size && !store.get('begruesst', 0) && !/[?&](q|play)=/.test(location.search)) wizard(); }
  return { hash, loadStatus, tag, addTuner, openTuner, woInto, wizard, pick, fernInto, onList, onAccount, get statT(){ return statT; }, get tuner(){ return tuner; }, _ads: () => ads };
})();
