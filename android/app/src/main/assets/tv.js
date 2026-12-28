// Version 2.6: Oberfläche für Fernseher und TV-Sticks, eigene Senderliste mit Nummern und Antenne zusammen mit Internet.
window.Liste = (() => {
  const HOME = ['DE', 'AT', 'CH', 'HU'], priv = h => /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$/.test(h);
  let N = S.get('nums', []), ant = S.get('antenne', { u: '', L: [] }), pcTv = S.get('pcTv', []), ver = null, idx = null, plan = null; // N = [{ id, n, leer }], Platz 1 = Taste 1
  const save = () => { S.set('nums', N); idx = plan = null; }, land1 = () => ['DE', 'AT', 'CH'].includes(cc) ? cc : 'DE';
  const stand = () => { if (ver !== list) { ver = list; idx = plan = null; } }; // list wird nach jedem Laden neu angelegt
  function finder(){ stand(); if (idx) return idx; const H = [...new Set([cc, ...HOME])], K = []; for (const g of list) { if (g.cat.has('radio')) continue; const i = H.findIndex(c => g.cc.has(c)); if (i >= 0) K.push({ n: g.name, r: (g.ant ? 0 : 100) + i * 10 + Math.min(g.r, 999) / 200, ref: g }); } return idx = Umzug.verzeichnis(K); }
  function karte(){ stand(); if (plan) return plan; const P = [], M = new Map(); if (list.length) { const f = finder(); N.forEach((x, i) => { if (!x.n) return; let g = !x.leer && byId.get(x.id); if (!g) { const m = f(x.n); g = m && m.sicher && (!x.leer || m.ref.ant) ? m.ref : null; } if (g && !M.has(g.id)) { P[i] = g; M.set(g.id, i + 1); } }); } return plan = { P, M }; }
  const nr = g => karte().M.get(g.id) || 0, reihe = id => { const { P, M } = karte(); return M.has(id) && M.size > 1 ? P.filter(Boolean) : null; };
  const echt = u => u.startsWith('pctv:') ? (pcUrl ? pcUrl + '/tuner?k=' + u.slice(5) + '&x=.m3u8' : '') : u, src = g => { const L = g.src.map(([u, ...r]) => [echt(u), ...r]).filter(x => x[0]); return L.length ? L : g.src; };

  // Sender der Antenne vor dem Zusammenfassen dazulegen: gleicher Sender = ein Eintrag mit zwei Wegen
  function rein(map){
    const A = [...ant.L.map(x => ({ n: x.n, u: x.u })), ...pcTv.map(x => ({ n: x.name, u: 'pctv:' + x.k, logo: x.logo, radio: x.radio }))]; if (!A.length) return; const c = land1(), da = new Map();
    for (const e of map.values()) if (e.cc.has(c) && !e.cat.has('radio')) { const k = Umzug.key(e.name), o = da.get(k); if (!o || e.name.length < o.length) da.set(k, e.name); }
    for (const x of A) map.set(x.u, { u: x.u, ua: '', ref: '', name: !x.radio && da.get(Umzug.key(x.n)) || x.n, logo: x.logo || '', tvg: '', cc: new Set([c]), cat: new Set(x.radio ? ['radio'] : []), geo: false, ant: 1 });
  }
  const punkte = e => e.ant ? S.get('empfang', 'antenne') === 'internet' ? -200 : 200 : 0;
  function neuLaden(){ ready = 0; failed = 0; load(); }

  async function antSuche(host){
    host = host.trim().replace(/^https?:\/\//, '').replace(/\/$/, ''); const m = host.match(/^([\d.]+)(:\d+)?(\/.*)?$/); if (!m || !priv(m[1])) throw new Error('Bitte die Adresse deines Geräts eingeben, zum Beispiel 192.168.1.50.');
    const hol = async p => { const r = await fetch('/p?raw=1&u=' + encodeURIComponent('http://' + m[1] + (m[2] || '') + p)); if (!r.ok) throw 0; return r.text(); }, gut = u => { try { const x = new URL(u); return x.protocol === 'http:' && priv(x.hostname); } catch { return false; } }; let L = [], rtsp = 0;
    if (!m[3]) try { L = JSON.parse(await hol('/lineup.json')).filter(x => x.URL && !x.DRM && gut(x.URL)).map(x => ({ n: String(x.GuideName || x.GuideNumber), u: x.URL })); } catch {}
    if (!L.length && m[3]) { let n = ''; for (const l of (await hol(m[3]).catch(() => '')).split('\n').map(x => x.trim())) if (l.startsWith('#EXTINF')) n = l.slice(l.lastIndexOf(',') + 1).replace(/^\d+\.\s*/, '').trim(); else if (/^(rtsp|satip):/i.test(l)) rtsp++; else if (n && gut(l)) { L.push({ n, u: l }); n = ''; } }
    if (!L.length) throw new Error(rtsp ? 'Dieses Gerät sendet in einem Format, das die App nicht direkt abspielt. Richte es am PC ein und verbinde die App mit dem PC.' : 'Unter dieser Adresse habe ich keine Senderliste gefunden.');
    ant = { u: host, L: L.slice(0, 1500) }; S.set('antenne', ant); neuLaden(); return L.length;
  }
  function antSheet(){
    const pref = S.get('empfang', 'antenne'), d = sheet(`<h3>📡 Antenne und Internet</h3><p>Hast du ein Empfangsgerät im Heimnetz, stehen Antenne, Kabel oder Satellit und die Internet-Sender in einer Liste. Fällt ein Weg aus, übernimmt der andere.</p>${ant.L.length ? `<p><b>${ant.L.length} Sender</b> von ${esc(ant.u)}</p>` : ''}${pcTv.length ? `<p><b>${pcTv.length} Sender</b> über deinen PC</p>` : ''}<label>Adresse des Geräts (HDHomeRun oder M3U-Liste)<input id="au" inputmode="url" value="${esc(ant.u)}" placeholder="192.168.1.50" style="width:100%;margin-top:6px"></label><p id="am" role="status"></p><p>SAT&gt;IP und FRITZ!Box richtest du am PC ein (⚙ Optionen, „Eigener TV-Empfang“). Danach unter „Meine Senderliste“ vom PC holen.</p>`,
      [['Schließen'], ...(ant.L.length || pcTv.length ? [[pref === 'internet' ? 'Zuerst: Internet' : 'Zuerst: Antenne', () => { S.set('empfang', pref === 'internet' ? 'antenne' : 'internet'); neuLaden(); toast(pref === 'internet' ? 'Doppelte Sender kommen jetzt zuerst über die Antenne.' : 'Doppelte Sender kommen jetzt zuerst übers Internet.'); }], ['Antenne entfernen', () => { ant = { u: '', L: [] }; pcTv = []; S.set('antenne', ant); S.set('pcTv', pcTv); neuLaden(); }]] : [])]);
    const b = document.createElement('button'); b.className = 'on'; b.textContent = 'Sender holen'; b.onclick = async e => { e.stopPropagation(); $('am').textContent = 'Suche …'; try { const n = await antSuche($('au').value); d.close(); toast(n + ' Sender gefunden.'); } catch (x) { if ($('am')) $('am').textContent = x.message || 'Das Gerät antwortet nicht.'; } }; d.lastElementChild.prepend(b);
  }

  async function vomPc(){
    if (!pcUrl) { toast('Verbinde zuerst deinen PC.'); return pcSheet(); } let d; try { const r = await fetch('/pc?w=liste'); if (!r.ok) throw 0; d = await r.json(); } catch { return toast('Der PC ist nicht erreichbar oder braucht Version 2.6.'); }
    const T = d.tuner || [], neu = JSON.stringify(T) !== JSON.stringify(pcTv); if (neu) { pcTv = T; S.set('pcTv', T); } const L = d.nummern || [];
    if (L.length) { N = L.slice(0, 999).map(x => ({ n: String(x.n || ''), ...(x.leer ? { leer: 1 } : {}) })); save(); } if (neu) neuLaden(); else paint();
    toast(L.length ? `${L.filter(x => !x.leer).length} Sender vom PC übernommen${T.length ? ', dazu deine Antenne' : ''}.` : T.length ? 'Antenne übernommen. Am PC gibt es noch keine Senderliste.' : 'Am PC gibt es noch keine Senderliste. Leg sie dort unter „Umsteigen“ an.');
  }
  function nimm(t){
    const X = Umzug.ausText(t), f = finder(); if (!X.length || !list.length) return toast(list.length ? 'Darin habe ich keine Sender gefunden.' : 'Die Sender laden noch.');
    N = Umzug.plaetze(X.map(x => { const m = f(x.n); return { nr: x.nr, n: x.n, ziel: m ? { id: m.ref.id, n: m.ref.name } : null }; }), true).map(x => x.leer ? { n: x.n, leer: 1 } : x); save(); paint(); toast(`${N.filter(x => x.id).length} von ${X.length} Sendern gefunden.`);
  }
  function textSheet(){ let v = ''; sheet('<h3>📋 Senderliste einfügen</h3><p>Ein Sender pro Zeile, mit oder ohne Nummer. Fotos liest der Player am PC.</p><textarea id="lt" rows="9" placeholder="1 Das Erste&#10;2 ZDF"></textarea>', [['Einlesen', () => nimm(v), 1], ['Abbrechen']]); $('lt').oninput = () => { v = $('lt').value; }; }
  function listSheet(){
    const { P } = karte(), da = P.filter(Boolean).length, d = sheet(`<h3>🔢 Meine Senderliste</h3><p>${N.length ? `${da} Sender. Tipp beim Fernsehen die Nummer auf der Fernbedienung.` : 'Gib deinen Sendern Nummern wie beim alten Anbieter.'}</p><div class="pl"></div>`, [['🖥 Vom PC holen', vomPc, 1], ['★ Aus Favoriten', () => { for (const id of favs) { const g = byId.get(id); if (g && !nr(g)) { N.push({ id: g.id, n: g.name }); plan = null; } } save(); paint(); listSheet(); }], ['📋 Text einfügen', textSheet], ...(N.length ? [['Leeren', () => { const alt = N; N = []; save(); paint(); sheet('<h3>Liste geleert</h3>', [['Rückgängig', () => { N = alt; save(); paint(); }, 1], ['OK']]); }]] : []), ['Schließen']]), B = d.querySelector('.pl');
    const mal = () => { const { P } = karte(); B.innerHTML = N.map((x, i) => x.n ? `<div class="w" data-i="${i}"><button class="e" data-l="go"><span>${i + 1}</span><span>${esc(P[i] ? P[i].name : x.n)}${P[i] ? P[i].ant ? ' <small>📡</small>' : '' : ' <small>nicht dabei</small>'}</span></button><button class="m" data-l="up" aria-label="nach oben">↑</button><button class="m" data-l="dn" aria-label="nach unten">↓</button><button class="m" data-l="weg" aria-label="entfernen">✕</button></div>` : '').join(''); }; mal();
    B.onclick = e => { const b = e.target.closest('[data-l]'); if (!b) return; e.stopPropagation(); const i = +b.closest('[data-i]').dataset.i, a = b.dataset.l, g = karte().P[i]; if (a === 'go') { if (g) { d.close(); play(g.id); } return; } if (a === 'weg') N[i] = { n: '', leer: 1 }; else { const j = i + (a === 'up' ? -1 : 1); if (j < 0 || j >= N.length) return; [N[i], N[j]] = [N[j], N[i]]; } while (N.length && !N[N.length - 1].n) N.pop(); save(); mal(); const z = a === 'weg' ? i : i + (a === 'up' ? -1 : 1), f = B.querySelector(`[data-i="${z}"] [data-l="${a}"]`) || B.querySelector('button'); if (f) f.focus(); };
    d.addEventListener('close', () => paint());
  }
  const dazu = g => { if (nr(g)) return toast('Der Sender hat schon die Nummer ' + nr(g) + '.'); let i = N.findIndex(x => !x.n); if (i < 0) i = N.length; N[i] = { id: g.id, n: g.name }; save(); toast(`${g.name} hat jetzt die Nummer ${i + 1}.`); paint(); };
  const row = () => { const { P } = karte(), L = P.map((g, i) => g && tile(g).replace('<div class="pc', `<i class="nr">${i + 1}</i><div class="pc`)).filter(Boolean).slice(0, 40); return L.length ? tls('Meine Senderliste', L) : ''; };
  return { rein, punkte, src, nr, reihe, row, dazu, sheet: listSheet, x: { liste: listSheet, antenne: antSheet, tv: () => TV.um() }, _t: { nimm, antSuche, vomPc, karte, get N(){ return N; } } };
})();

// ---------- Fernseher: Bedienung nur mit Pfeilen, OK und Zurück ----------
window.TV = (() => {
  const C = document.createElement('style'); C.textContent = `
body.tv{padding:24px 40px 40px 124px;font-size:17px;scroll-padding:80px}
body.tv nav{top:0;bottom:0;right:auto;left:0;width:104px;flex-direction:column;justify-content:center;border-top:0;border-right:1px solid var(--line);padding:0 6px 0 16px}
body.tv nav button{flex:none;padding:13px 2px;border-radius:14px;font-size:13px}body.tv nav button i{font-size:23px}
body.tv :focus,body.tv :focus-visible{outline:none}
body.tv nav button:focus,body.tv .chips button:focus,body.tv .bs button:focus,body.tv .bs a:focus,body.tv .wide:focus,body.tv a:focus,body.tv input:focus,body.tv select:focus,body.tv textarea:focus,body.tv .e:focus,body.tv .m:focus{background:#fff;color:#11141b;border-color:#fff}body.tv .wide:focus small,body.tv .e:focus *{color:#33405a}
body.tv .hero{width:calc(100% + 60px);margin:-24px -40px 18px -20px;height:58vh}body.tv .hero .hi{padding:34px 40px 24px 20px}
body.tv .tls{margin:0 -40px 6px -14px;padding:8px 40px 10px 14px;gap:16px;scroll-padding:60px}body.tv .tl{flex:0 0 206px;transition:transform .14s}body.tv .tl.gr{flex-basis:262px}body.tv .pc{height:116px}body.tv .tl.gr .pc{height:148px}
body.tv .tl:focus{transform:scale(1.06)}body.tv .tl:focus .pc,body.tv .ks:focus .kb{box-shadow:0 0 0 4px #fff}body.tv .c:focus{background:#fff;border-color:#fff;color:#11141b}body.tv .c:focus small{color:#33405a}
body.tv .w>.st,body.tv .w>[data-i].m,body.tv .w>[data-mk]{display:none}body.tv h2{font-size:20px;margin:20px 0 6px}body.tv #toast{left:124px;right:40px;bottom:24px}body.tv dialog{width:min(80vw,680px);max-height:88vh}
#uhr{position:fixed;top:20px;right:40px;font-weight:600;font-size:19px;z-index:3;text-shadow:0 1px 6px #000;pointer-events:none}
.nr{position:absolute;z-index:2;left:8px;top:8px;font:700 14px/1 system-ui,sans-serif;background:rgba(8,10,14,.8);color:#fff;border-radius:7px;padding:5px 8px}.tl{position:relative}
dialog textarea{width:100%;font:inherit;color:inherit;background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:10px}
@media (prefers-reduced-motion:reduce){body.tv .tl{transition:none}}`; document.head.appendChild(C);
  const geraet = () => !!(D.isTv && D.isTv()); let an = S.get('tv', null) ?? geraet(), letzt = null, beruehrt = false; const zuletzt = new WeakMap(), REIHE = '.tls,.chips,.bs,.w';
  const uhr = document.createElement('div'); uhr.id = 'uhr'; document.body.appendChild(uhr); const tick = () => { uhr.hidden = !an || scrollY > 60 || tab !== 'start' && tab !== 'mehr'; uhr.textContent = hm(Date.now()); }; setInterval(tick, 10000); addEventListener('scroll', tick, { passive: true });
  const bereich = () => { const L = document.querySelectorAll('dialog[open]'); return L[L.length - 1] || document; };
  const alle = r => [...r.querySelectorAll('button,a[href],input,select,textarea')].filter(x => !x.disabled && x.getClientRects().length);
  const hin = (x, e) => { if (!x) return; x.focus({ preventScroll: true }); const r = x.closest('.tls,.chips'); if (x.closest('nav')) return; if (r) zuletzt.set(r, x); letzt = x.closest('dialog') ? letzt : x; x.scrollIntoView({ block: x.classList.contains('hero') ? 'end' : 'center', inline: 'center', behavior: e && e.repeat ? 'auto' : 'smooth' }); if (x.classList.contains('hero')) scrollTo({ top: 0, behavior: 'smooth' }); };
  const erste = () => document.querySelector('#app .hero') || document.querySelector('#app [data-p]') || alle($('app'))[0] || document.querySelector('nav .on');
  addEventListener('keydown', () => { beruehrt = true; }, true); addEventListener('pointerdown', () => { beruehrt = true; }, true);
  function key(e, [dx, dy]){
    const b = bereich(), A = alle(b), a = document.activeElement, r = a && a.getBoundingClientRect(); if (!a || a === document.body || !A.includes(a)) { e.preventDefault(); hin(b === document ? letzt && letzt.isConnected ? letzt : erste() : A[0], e); return true; }
    if (dx && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT' && !/checkbox|radio/.test(a.type)) && (dx < 0 ? a.selectionStart > 0 : a.selectionStart < a.value.length)) return true; // im Textfeld zuerst den Cursor bewegen
    e.preventDefault(); const nav = a.closest('nav');
    if (nav) { if (dy) hin(dy > 0 ? a.nextElementSibling : a.previousElementSibling, e); else if (dx > 0) hin(letzt && letzt.isConnected && letzt.getClientRects().length ? letzt : erste(), e); return true; }
    const L = A.filter(x => x !== a && !x.closest('nav')).map(x => [x, x.getBoundingClientRect()]), mx = r.left + r.width / 2;
    if (dx) {
      const reihe = a.closest(REIHE), R = reihe && !reihe.classList.contains('w') ? alle(reihe) : null, i = R ? R.indexOf(a) : -1; if (R && R[i + dx] && (reihe.matches('.tls,.chips') || Math.abs(R[i + dx].getBoundingClientRect().top - r.top) < 8)) return hin(R[i + dx], e), true;
      const neben = R && reihe.matches('.tls,.chips') ? [] : L.filter(([, s]) => (dx > 0 ? s.left >= r.right - 4 : s.right <= r.left + 4) && s.top < r.bottom - 4 && s.bottom > r.top + 4).sort((p, q) => dx * (p[1].left - q[1].left)); if (neben[0]) return hin(neben[0][0], e), true;
      if (dx < 0 && b === document) hin(document.querySelector('nav .on'), e); return true;
    }
    const V = L.filter(([, s]) => dy > 0 ? s.top >= r.bottom - 6 : s.bottom <= r.top + 6), d = s => dy > 0 ? s.top - r.bottom : r.top - s.bottom; if (!V.length) { scrollBy({ top: dy * 300, behavior: 'smooth' }); return true; }
    const min = Math.min(...V.map(x => d(x[1]))), Z = V.filter(x => d(x[1]) < min + 24).sort((p, q) => Math.abs(p[1].left + p[1].width / 2 - mx) - Math.abs(q[1].left + q[1].width / 2 - mx)), k = Z[0][0].closest('.tls,.chips'), m = k && k !== a.closest('.tls,.chips') && zuletzt.get(k); hin(m && m.isConnected ? m : Z[0][0], e); return true;
  }
  // OK kurz = ansehen, OK lang oder Menü-Taste = mehr zum Sender
  let lang = 0, war = false; const sender = x => x && x.dataset && x.dataset.p && byId.get(x.dataset.p);
  document.addEventListener('keydown', e => { if (!an || e.key !== 'Enter' || !sender(document.activeElement)) return; e.preventDefault(); e.stopPropagation(); if (e.repeat || lang) return; war = false; lang = setTimeout(() => { war = true; window.tvMenu(); }, 650); }, true);
  document.addEventListener('keyup', e => { if (!an || e.key !== 'Enter' || !lang) return; clearTimeout(lang); lang = 0; e.preventDefault(); if (!war && sender(document.activeElement)) document.activeElement.click(); }, true);
  addEventListener('blur', () => { clearTimeout(lang); lang = 0; });
  window.tvMenu = () => { if (document.querySelector('dialog[open]')) return; const g = sender(document.activeElement); if (g) chSheet(g); };
  // Nach dem Neuzeichnen bleibt der Rahmen, wo er war
  const _paint = paint; paint = () => { const a = document.activeElement, w = a && a !== document.body && !a.closest('dialog') ? JSON.stringify(a.dataset) : '', nav = w && a.closest('nav'), tag = w && a.tagName, reihe = w && a.closest('.tls'), t = reihe && reihe.dataset.r, y = scrollY; _paint(); tick(); if (!an || document.querySelector('dialog[open]')) return;
    if (w && !a.isConnected) { const G = [...document.querySelectorAll(nav ? 'nav button' : '#app ' + tag)].filter(x => JSON.stringify(x.dataset) === w), z = G.find(x => !t || (x.closest('.tls') || { dataset: {} }).dataset.r === t) || G[0]; if (z) { z.focus({ preventScroll: true }); if (!nav) letzt = z; scrollTo(0, y); } } if ((document.activeElement === document.body || !beruehrt) && tab !== 'sender') { const z = erste(); if (z && ready >= 99) { z.focus({ preventScroll: true }); if (!z.closest('nav')) letzt = z; } } };
  function malen(){ document.body.classList.toggle('tv', an); tick(); } malen();
  function um(){ an = !an; S.set('tv', an); malen(); paint(); toast(an ? 'TV-Ansicht an: Pfeile, OK und Zurück. OK lange drücken zeigt mehr.' : 'TV-Ansicht aus.'); }
  if (an && !S.get('tvHilfe', false)) { S.set('tvHilfe', true); setTimeout(() => toast('Willkommen! Pfeile bewegen, OK schaut, OK lange drücken zeigt mehr.'), 1500); }
  return { key: (e, d) => an && key(e, d), um, get an(){ return an; } };
})();
if (list.length || ready < 99) paint();
