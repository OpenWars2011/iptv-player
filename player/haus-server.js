// Fünfte Erweiterung des Servers (Version 2.4): Wunschfilme, Sportkalender und ein PC für die ganze Wohnung.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = ctx => {
  const { json, readBody, DATA_DIR, DEFAULT_UA, getEpg, createRec, mediathek, recOf, wd } = ctx;
  const newId = () => crypto.randomBytes(8).toString('hex'), file = n => path.join(DATA_DIR, n);
  const loadJ = (n, d) => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch { return d; } };
  const saveJ = (n, d) => { const t = file(n) + '.tmp'; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, file(n)); };

  // ---------- Wunschfilme: läuft einer davon frei im Fernsehen, nimmt der Player ihn auf ----------
  const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const titel = s => plain(String(s || '').replace(/^\s*(spielfilm|film|fernsehfilm|tv-film|kino|der film)\s*:\s*/i, '').replace(/\s*[([](\d{4}|WH|Wdh\.?|HD|OmU|\d+\/\d+)[)\]]\s*$/i, ''));
  const JAHR = /\b(19[1-9]\d|20[0-4]\d)\b/g, LAND = /(?:\b(?:USA|US|GB|UK|D|DE|DEU|F|FR|FRA|I|IT|ITA|E|ES|CH|A|AT|HU|CDN|CAN|AUS|S|DK|N|J|JP|Deutschland|Frankreich|Italien|Österreich|Schweiz|Spanien|Großbritannien|Kanada|Ungarn|magyar|amerikai|angol|francia|olasz|német)\b[\s,/–-]*)(19[1-9]\d|20[0-4]\d)\b/g;
  let W = loadJ('wunschfilme.json', []); const saveW = () => saveJ('wunschfilme.json', W);
  let sender = loadJ('filmsender.json', {}); // Konto -> freie Sender, die der Player gerade kennt
  const jahrAus = s => { const y = String(s).match(JAHR); return y ? +y[y.length - 1] : 0; };
  const val = c => c.rank !== 'deprecated' && c.mainsnak && c.mainsnak.datavalue ? c.mainsnak.datavalue.value : null;
  async function suche(q) { // Filme bei Wikidata finden, damit man den richtigen auswählen kann
    const j = await wd('action=wbsearchentities&language=de&uselang=de&type=item&limit=20&search=' + encodeURIComponent(q));
    return (j.search || []).filter(h => /film|movie/i.test(h.description || '') && !/filmreihe|filmserie|regisseur|schauspieler|festival|film score|filmmusik|soundtrack|studio|kritiker|preis|gesellschaft|verleih/i.test(h.description)).slice(0, 8).map(h => ({ id: h.id, titel: h.label || q, info: h.description || '', jahr: jahrAus(h.description) || null }));
  }
  async function kennen(b) { // alle Titel des Films in den wichtigsten Sprachen, dazu Jahr und Länge
    const t = String(b.titel || '').trim().slice(0, 120); let id = /^Q\d+$/.test(b.id || '') ? b.id : '', w = { titel: t, jahr: +b.jahr > 1900 && +b.jahr < 2100 ? +b.jahr : null, namen: [titel(t)], min: 0, info: '' };
    try {
      if (!id) { const L = (await suche(t)).filter(x => titel(x.titel) === titel(t) && (!w.jahr || !x.jahr || Math.abs(x.jahr - w.jahr) <= 1)); if (L.length === 1) id = L[0].id; }
      if (id) {
        const e = ((await wd('action=wbgetentities&props=labels|aliases|claims|descriptions&languages=de|en|hu|fr|it|es|mul&ids=' + id)).entities || {})[id]; if (!e) throw 0;
        const c = e.claims || {}, N = [t, ...Object.values(e.labels || {}).map(x => x.value), ...((e.aliases || {}).de || []).map(x => x.value)], y = (c.P577 || []).map(val).filter(Boolean).map(v => +v.time.slice(1, 5)).filter(Boolean), m = (c.P2047 || []).map(val).filter(Boolean).map(v => +v.amount * (/Q25235$/.test(v.unit) ? 60 : /Q11574$/.test(v.unit) ? 1 / 60 : 1)).filter(x => x > 20);
        w = { titel: (e.labels.de || e.labels.mul || e.labels.en || { value: t }).value, jahr: y.length ? Math.min(...y) : w.jahr, namen: [...new Set(N.map(titel))].filter(x => x.length > 1), min: m.length ? Math.round(Math.min(...m)) : 0, info: ((e.descriptions || {}).de || {}).value || '', wd: id };
      }
    } catch {}
    return w;
  }
  function passt(w, e) { // e = Sendung [Start, Ende, Titel, Untertitel, Text]
    if (!w.namen.includes(titel(e[2]))) return false;
    const len = (e[1] - e[0]) / 60000, text = [e[2], e[3], e[4]].join(' '), y = [...text.matchAll(JAHR)].map(m => +m[1]), nah = w.jahr && y.some(x => Math.abs(x - w.jahr) <= 1);
    if (len < 55 || len > 330) return false; if (nah) return true;
    if (w.jahr && [...text.matchAll(LAND)].length) return false; // im Programm steht ein anderes Herstellungsjahr: Neuverfilmung
    if (/\b(doku\w*|reportage|serie|staffel|folge \d|episode|making of|magazin|sorozat)\b/i.test(text)) return false;
    return w.min ? len >= w.min * .88 && len <= w.min * 1.7 + 15 : len >= 75;
  }
  // ---------- Merkliste: Sendungen aus den Mediatheken, mit dem Tag, an dem sie verschwinden ----------
  let M = loadJ('merkliste.json', []); const saveM = () => saveJ('merkliste.json', M), aCache = new Map();
  const SEITE = /^https:\/\/((www\.)?(ardmediathek\.de|zdf\.de|3sat\.de|kika\.de|phoenix\.de|arte\.tv|srf\.ch)|on\.orf\.at|tvthek\.orf\.at)\//i;
  function endeAus(t) { // Enddatum aus der Seite des Senders lesen
    let m = t.match(/"availableTo":"(20\d\d-[^"]+)"/) || t.match(/property="expires" content="(20\d\d-[^"]+)"/) || t.match(/Verfügbar bis <time dateTime="(20\d\d-[^"]+)"/i) || t.match(/"expires":"(20\d\d-[^"]+)"/); if (m && Date.parse(m[1])) return Date.parse(m[1]);
    m = t.match(/Verfügbar bis zum (\d\d)\/(\d\d)\/(20\d\d)/) || t.match(/Verfügbar bis:?\s*<\/dt>\s*<dd[^>]*>\s*bis (\d\d)\.(\d\d)\.(20\d\d)/); return m ? new Date(+m[3], m[2] - 1, +m[1], 23, 59).getTime() : 0;
  }
  async function ablauf(web) { // { bis: Zeitpunkt oder 0, weg: Seite gibt es nicht mehr }
    web = String(web || '').replace(/^http:/, 'https:'); if (!SEITE.test(web) || web.length > 700) return { bis: 0, weg: false }; const c = aCache.get(web); if (c && Date.now() - c.t < 3 * 3600e3) return c.d;
    const urn = (web.match(/urn:(?:srf|rts|rsi|rtr|swi):video:[\w-]+/) || [])[0], r = await fetch(urn ? 'https://il.srgssr.ch/integrationlayer/2.0/mediaComposition/byUrn/' + urn + '.json' : web, { headers: { 'User-Agent': DEFAULT_UA, 'Accept-Language': 'de' }, signal: AbortSignal.timeout(12000) });
    if (!r.ok && r.status !== 404 && r.status !== 410) throw new Error('HTTP ' + r.status); let d = { bis: 0, weg: !r.ok };
    if (r.ok) { const t = await r.text(), v = urn && t.match(/"validTo"\s*:\s*"([^"]+)"/); d.bis = urn ? (v && Date.parse(v[1])) || 0 : endeAus(t); }
    aCache.set(web, { t: Date.now(), d }); if (aCache.size > 300) aCache.delete(aCache.keys().next().value); return d;
  }
  let mBusy = false;
  async function pruefM() { // zweimal am Tag nachsehen, das Datum ändert sich manchmal
    if (mBusy) return; mBusy = true; let neu = false;
    try { for (const x of [...M]) { if (Date.now() - (x.gt || 0) < 12 * 3600e3 || !SEITE.test(x.web)) continue; try { const a = await ablauf(x.web); x.gt = Date.now(); x.bis = a.bis || (a.weg ? x.bis : 0); x.weg = a.weg; neu = true; } catch {} await new Promise(r => setTimeout(r, 400)); }
      const n = M.filter(x => !(x.bis && x.bis < Date.now() - 3 * 864e5)); if (n.length !== M.length) { M = n; neu = true; } if (neu) saveM();
    } finally { mBusy = false; }
  }
  setTimeout(() => pruefM().catch(() => {}), 45000).unref(); setInterval(() => pruefM().catch(() => {}), 3600e3).unref();
  const pubM = x => ({ url: x.url, title: x.title, ch: x.ch, topic: x.topic, dur: x.dur, web: x.web, bis: x.bis || 0, weg: !!x.weg, seit: x.seit });
  async function handleM(req, res, u, email) {
    const mein = () => M.filter(x => x.email === email);
    if (u.pathname === '/ablauf') { try { return json(res, 200, await ablauf(u.searchParams.get('web'))); } catch { return json(res, 200, { bis: 0, weg: false }); } }
    if (req.method !== 'POST') return json(res, 200, { items: mein().map(pubM) });
    const b = await readBody(req, 6000), url = String(b.url || ''); if (!/^https?:\/\/[^\s"'<>]+$/.test(url) || url.length > 1000) return json(res, 400, { error: 'Diese Sendung lässt sich nicht merken.' });
    const da = mein().find(x => x.url === url); if (b.weg) { M = M.filter(x => x !== da); saveM(); return json(res, 200, { ok: true }); } if (da) return json(res, 200, pubM(da));
    if (mein().length >= 200) return json(res, 409, { error: 'Mehr als 200 Sendungen gehen nicht.' });
    const s = (v, n) => String(v || '').slice(0, n), web = s(b.web, 700).replace(/^http:/, 'https:'), x = { email, url, title: s(b.title, 200) || 'Sendung', ch: s(b.ch, 30), topic: s(b.topic, 120), dur: Math.max(0, +b.dur || 0), web: SEITE.test(web) ? web : '', seit: Date.now(), bis: 0 };
    try { const a = await ablauf(x.web); x.bis = a.bis; x.weg = a.weg; x.gt = Date.now(); } catch {} // ohne Antwort holt es die nächste Prüfung nach
    const doppelt = mein().find(y => y.url === url); if (!doppelt) { M.push(x); saveM(); } json(res, 200, pubM(doppelt || x));
  }

  let busy = false, wieder = false;
  async function lauf(email) {
    if (busy) { wieder = true; return; } busy = true;
    try {
      const L = W.filter(w => !email || w.email === email); let neu = false;
      for (const w of L) if (w.status === 'geplant') { // was ist aus der Aufnahme geworden?
        const r = recOf(w.rec); if (r && (r.status === 'geplant' || r.status === 'laeuft')) continue; neu = true;
        if (r && r.status === 'fertig' && r.secs >= (w.lauf[1] - w.lauf[0]) / 1000 * .8) w.status = 'da';
        else { w.nicht = [...(w.nicht || []), w.lauf[2] + w.lauf[0]].slice(-40); w.status = 'sucht'; w.err = r ? 'Die Aufnahme hat nicht geklappt, ich warte auf den nächsten Termin.' : ''; w.rec = ''; w.lauf = null; }
      }
      const offen = L.filter(w => w.status !== 'da' && w.status !== 'geplant');
      for (const mail of new Set(offen.map(w => w.email))) {
        const mein = offen.filter(w => w.email === mail), S = sender[mail] || [], namen = new Set(mein.flatMap(w => w.namen)), hits = [], jetzt = Date.now();
        for (const cc of new Set(S.map(s => s.cc))) {
          let d; try { d = JSON.parse(await getEpg(cc)); } catch { continue; }
          for (const s of S) if (s.cc === cc) for (const e of d.prog[d.ids[s.key]] || []) if (e[0] > jetzt - 4 * 60000 && namen.has(titel(e[2]))) hits.push({ s, e });
          await new Promise(r => setImmediate(r));
        }
        hits.sort((a, b) => a.e[0] - b.e[0]);
        for (const w of mein) {
          const T = hits.filter(h => passt(w, h.e) && !(w.nicht || []).includes(h.s.name + h.e[0])); w.termine = T.slice(0, 4).map(h => [h.e[0], h.e[1], h.s.name]);
          if (w.status === 'gefunden' && !T.length) { w.status = 'sucht'; w.lauf = null; neu = true; }
          for (const { s, e } of T) {
            if (!w.auto) { if (w.status !== 'gefunden' || w.lauf[0] !== e[0]) { w.status = 'gefunden'; w.lauf = [e[0], e[1], s.name]; w.t = jetzt; neu = true; } break; }
            const r = createRec(mail, { path: s.path, alt: s.alt, name: s.name, logo: s.logo, title: w.titel + (w.jahr ? ` (${w.jahr})` : ''), start: e[0] - 2 * 60000, stop: e[1] + 10 * 60000, sub: e[3] || '', desc: e[4] || '' });
            if (r.code === 200) { w.status = 'geplant'; w.rec = r.data.id; w.lauf = [e[0], e[1], s.name]; w.t = jetzt; w.err = ''; neu = true; break; }
            w.err = r.data.error; neu = true;
          }
          if (jetzt - (w.mt || 0) > 5 * 3600e3) { // steht er gratis in einer Mediathek?
            try { const m = await mediathek(w.titel, '', 0), v = m.items.filter(x => (w.namen.includes(titel(x.title)) || (w.namen.includes(titel(x.topic)) && x.dur > 4200)) && (w.min ? x.dur > w.min * 60 * .85 && x.dur < w.min * 60 * 1.2 : x.dur > 4200))[0]; w.mt = jetzt; const alt = w.vod && w.vod.url; w.vod = v ? { url: v.url, title: v.title, ch: v.ch, dur: v.dur, topic: v.topic, bis: (await ablauf(v.web).catch(() => ({}))).bis || 0 } : null; if (v && alt !== v.url) w.t = jetzt; neu = true; } catch {}
          }
        }
      }
      if (neu) saveW();
    } finally { busy = false; if (wieder) { wieder = false; setTimeout(() => lauf().catch(() => {}), 500); } }
  }
  setTimeout(() => lauf().catch(() => {}), 60000).unref(); setInterval(() => lauf().catch(() => {}), 15 * 60000).unref();
  const pubW = w => ({ id: w.id, titel: w.titel, jahr: w.jahr, info: w.info, status: w.status, auto: w.auto, lauf: w.lauf || null, termine: w.termine || [], vod: w.vod || null, rec: w.rec || '', err: w.err || '', t: w.t || 0, wd: w.wd || '' });
  async function handleW(req, res, u, email) {
    const p = u.pathname, P = req.method === 'POST', mein = () => W.filter(w => w.email === email);
    if (p === '/wunsch' && !P) return json(res, 200, { items: mein().map(pubW), sender: (sender[email] || []).length });
    if (p === '/wunsch/suche') { const q = (u.searchParams.get('q') || '').trim().slice(0, 100); return json(res, 200, { items: q.length > 1 ? await suche(q) : [] }); }
    if (p === '/wunsch/sender' && P) {
      const b = await readBody(req, 3e6), ok = x => typeof x === 'string' && x.length < 3000 && /^\/(p\?u=|mk\?v=|srg\?urn=|tuner\?k=)/.test(x);
      sender[email] = (Array.isArray(b.L) ? b.L : []).filter(s => s && ok(s.path) && /^([A-Z]{2}|INT)$/.test(s.cc || '') && s.key).slice(0, 300).map(s => ({ name: String(s.name || '').slice(0, 120), logo: String(s.logo || '').slice(0, 500), path: s.path, alt: (Array.isArray(s.alt) ? s.alt : []).filter(ok).slice(0, 3), cc: s.cc, key: String(s.key).slice(0, 100) }));
      saveJ('filmsender.json', sender); setTimeout(() => lauf(email).catch(() => {}), 500); return json(res, 200, { ok: true, n: sender[email].length });
    }
    if (p === '/wunsch' && P) {
      const b = await readBody(req, 5000); if (plain(b.titel).length < 2) return json(res, 400, { error: 'Bitte einen Filmtitel eingeben.' });
      if (mein().length >= 100) return json(res, 409, { error: 'Mehr als 100 Filme gehen nicht.' });
      const w = await kennen(b), da = mein().find(x => (w.wd && x.wd === w.wd) || (titel(x.titel) === titel(w.titel) && x.jahr === w.jahr)); if (da) return json(res, 200, { ...pubW(da), schon: true });
      const n = { id: newId(), email, ...w, auto: b.auto !== false, status: 'sucht', t: 0, seit: Date.now() }; W.push(n); saveW();
      await Promise.race([lauf(email).catch(() => {}), new Promise(r => setTimeout(r, 9000))]); return json(res, 200, pubW(n));
    }
    const m = p.match(/^\/wunsch\/([a-f0-9]{16})\/(delete|auto|nochmal)$/), w = m && mein().find(x => x.id === m[1]); if (!w || !P) return json(res, 404, { error: 'Film nicht gefunden' });
    if (m[2] === 'delete') W = W.filter(x => x !== w); // eine schon geplante Aufnahme bleibt, sie steht unter „Aufnahmen“
    if (m[2] === 'auto') { w.auto = !!(await readBody(req, 500)).auto; if (w.auto && w.status === 'gefunden') { w.status = 'sucht'; w.lauf = null; } }
    if (m[2] === 'nochmal') { w.status = 'sucht'; w.rec = ''; w.lauf = null; }
    saveW(); if (m[2] !== 'delete') await Promise.race([lauf(email).catch(() => {}), new Promise(r => setTimeout(r, 6000))]); json(res, 200, { ok: true });
  }

  // ---------- Sportkalender: alle Termine der eigenen Teams und Rennserien (ESPN) ----------
  const kCache = new Map();
  async function espn(url, ttl) { const c = kCache.get(url); if (c && Date.now() - c.t < ttl) return c.d; const r = await fetch(url, { headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) }); if (!r.ok) { if (c) return c.d; throw new Error('HTTP ' + r.status); } const d = await r.json(); kCache.set(url, { t: Date.now(), d }); if (kCache.size > 150) kCache.delete(kCache.keys().next().value); return d; }
  const DAUER = { soccer: 115, hockey: 150, basketball: 140, football: 200, baseball: 190, rugby: 110, 'rugby-league': 110 }, SES = { Race: ['Rennen', 120], Qual: ['Qualifying', 65], SR: ['Sprint', 50], SS: ['Sprint-Qualifying', 50], FP1: ['1. Training', 65], FP2: ['2. Training', 65], FP3: ['3. Training', 65] };
  const nm = c => (c.team && (c.team.displayName || c.team.shortDisplayName)) || '?', logo = c => (c.team && (c.team.logo || (c.team.logos && c.team.logos[0] && c.team.logos[0].href))) || '';
  async function kalender(t) {
    const B = 'https://site.api.espn.com/apis/site/v2/sports/', ab = Date.now() - 3 * 3600e3, bis = Date.now() + 200 * 864e5;
    if (t.sport === 'racing') {
      const n = new Date(), tag = d => d.toISOString().slice(0, 10).replace(/-/g, ''), j = await espn(`${B}racing/${t.league}/scoreboard?dates=${tag(n)}-${tag(new Date(bis))}&limit=60`, 3 * 3600e3), L = (j.leagues && j.leagues[0] && j.leagues[0].name) || 'Rennen';
      return (j.events || []).flatMap(e => (e.competitions || []).map(c => { const k = (c.type || {}).abbreviation || 'Race', [s, min] = SES[k] || [k, 120], a = Date.parse(c.date); return { id: e.id + '-' + k, start: a, end: a + min * 60000, titel: e.name, teil: s, haupt: /^(Race|Qual|SR)$/.test(k), liga: L, slug: t.league, sport: 'racing', namen: [], logos: [], fest: c.timeValid !== false }; })).filter(x => x.start > ab && x.start < bis);
    }
    const j = await espn(`${B}${t.sport}/${t.sport === 'soccer' ? 'all' : t.league}/teams/${t.id}/schedule${t.sport === 'soccer' ? '?fixture=true' : ''}`, 3 * 3600e3);
    return (j.events || []).map(e => { const c = (e.competitions || [])[0] || {}, x = [...(c.competitors || [])].sort((a, b) => (a.homeAway === 'home' ? 0 : 1) - (b.homeAway === 'home' ? 0 : 1)), a = Date.parse(e.date), l = e.league || {}; return { id: String(e.id), start: a, end: a + (DAUER[t.sport] || 130) * 60000, titel: x.length === 2 ? `${nm(x[0])} – ${nm(x[1])}` : e.name, teil: '', haupt: true, liga: l.name || (e.season && e.season.displayName) || t.league.toUpperCase(), slug: l.slug || t.league, sport: t.sport, namen: x.map(nm), logos: x.map(logo), fest: e.timeValid !== false && c.timeValid !== false }; }).filter(x => x.start > ab && x.start < bis);
  }
  async function handleK(req, res, u) {
    if (u.pathname === '/sportkal/fahrer') { // Rennfahrer suchen: gemerkt wird die ganze Rennserie
      const q = (u.searchParams.get('q') || '').trim().slice(0, 60); if (q.length < 2) return json(res, 200, { items: [] });
      const j = await espn('https://site.web.api.espn.com/apis/common/v3/search?type=player&limit=20&query=' + encodeURIComponent(q), 3600e3);
      return json(res, 200, { items: (j.items || []).filter(x => x.sport === 'racing' && /^[a-z0-9-]+$/.test(x.league || '')).slice(0, 6).map(x => ({ id: 'f' + x.id, name: x.displayName, sport: 'racing', league: x.league, liga: (((x.leagueRelationships || [])[0] || {}).core || {}).name || x.league, logo: '' })) });
    }
    if (req.method !== 'POST') return json(res, 404, { error: 'Nicht gefunden' });
    const b = await readBody(req, 30000), T = (Array.isArray(b.teams) ? b.teams : []).filter(t => t && /^[a-z0-9]{1,12}$/i.test(t.id || '') && /^[a-z-]{2,30}$/.test(t.sport || '') && /^[a-z0-9._-]{1,60}$/i.test(t.league || '')).slice(0, 30), M = new Map(), fehlt = [], schon = new Set();
    await Promise.all(T.map(async t => { const k = t.sport === 'racing' ? 'r' + t.league : ''; if (k && schon.has(k)) return; schon.add(k); try { for (const e of await kalender(t)) M.set(e.id, e); } catch { fehlt.push(String(t.name || '').slice(0, 80)); } }));
    json(res, 200, { items: [...M.values()].sort((a, b) => a.start - b.start).slice(0, 400), fehlt });
  }

  return {
    forget(a) { M = M.filter(x => x.email !== a); saveM(); W = W.filter(w => w.email !== a); delete sender[a]; saveW(); saveJ('filmsender.json', sender); },
    rename(a, b) { for (const x of M) if (x.email === a) x.email = b; saveM(); for (const w of W) if (w.email === a) w.email = b; if (sender[a]) { sender[b] = sender[a]; delete sender[a]; saveJ('filmsender.json', sender); } saveW(); },
    handle: (req, res, u, email) => u.pathname === '/merk' || u.pathname === '/ablauf' ? handleM(req, res, u, email) : u.pathname === '/wunsch' || u.pathname.startsWith('/wunsch/') ? handleW(req, res, u, email) : u.pathname === '/sportkal' || u.pathname === '/sportkal/fahrer' ? handleK(req, res, u) : null,
    _t: { endeAus, ablauf, passt, titel, kennen, lauf, get W() { return W; } },
  };
};
