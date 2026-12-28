// Sechste Erweiterung des Servers (Version 2.5): Gratis-Mediathek. Zeigt nur, was ARD, ZDF, Arte, ORF, SRF und Co. selbst
// frei ins Netz stellen. Der Player speichert und verteilt davon nichts, er ordnet es nur und spielt es beim Sender ab.
const fs = require('fs');
const path = require('path');

module.exports = ctx => {
  const { json, DATA_DIR, VERSION, DEFAULT_UA } = ctx, file = n => path.join(DATA_DIR, n);
  const loadJ = (n, d) => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch { return d; } };
  const saveJ = (n, d) => { try { const t = file(n) + '.tmp'; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, file(n)); } catch {} };
  // Unsere Auswahl. Angezeigt wird nur, was heute wirklich da ist.
  const AUSWAHL = {
    'Krimi & Spannung': ['Babylon Berlin', 'Sherlock', 'The Tourist', 'Death in Paradise', 'The Assassin', 'Mord auf Shetland', 'Agatha Christies Poirot', 'Ludwig - Mörderische Rätsel', 'Paris Police 1900', 'Kommissar Wisting', 'The Pier', 'Oderbruch', 'Nightsleeper', 'Das Geheimnis des Totenwaldes', 'Harry Wild - Mörderjagd in Dublin', 'Agatha Christies Marple', 'Kommissar Bäckström', 'Prisoner - Auf der Flucht', 'The Suspect - Trügerische Wahrheit', 'The Chelsea Detective', 'Under Salt Marsh - Tod in den Salzwiesen', 'Passenger', 'Time', 'Blackwater', 'Smillas Gespür für Schnee', 'Oxen', 'Kommissar Van der Valk', 'Der Zürich-Krimi', 'Der Bozen-Krimi', 'Nord bei Nordwest', 'Nord Nord Mord', 'München Mord', 'Morden im Norden', 'WaPo Duisburg', 'SOKO Potsdam', 'Friesland', 'Stralsund', 'Helen Dorn', 'Neben der Spur', 'Unter Verdacht', 'Dengler', 'Ostfriesenkrimis', 'Rebecka Martinsson', 'Der Kommissar und der See', 'Take the Money and Run', 'Dead End', 'Decision Game', 'Serial Cleaner', 'Letzte Beute', 'Eiskalte Spur', 'WaPo Bodensee', 'WaPo Berlin', 'WaPo Elbe', 'Ein Fall für zwei', 'Der Alte', 'Der letzte Zeuge'],
    'Drama & grosse Geschichten': ['Charité', 'This Is Us - Das ist Leben', 'Suits', 'KRANK BERLIN', 'The Forsytes - Familie verpflichtet', 'Der Doktor und das liebe Vieh', 'Hotel Portofino', 'The Summer I Turned Pretty', 'Little Women', 'Die Zweiflers', 'Seaside Hotel', 'The Spanish Princess', 'Becoming Elizabeth', 'The Hardacres', "Ku'damm", 'So Long, Marianne', 'Kafka', 'Herrhausen - Der Herr des Geldes', 'Howards End', 'Oktoberfest · Die Serie', 'The Miniaturist', 'Ein Hauch von Amerika', 'Billion Dollar Babies', 'ZERV - Zeit der Abrechnung', 'Weissensee', 'Preis der Freiheit', 'Altes Land', 'Unterleuten - Das zerrissene Dorf', 'Der Mordanschlag', 'Bonusfamilie', 'Schnee', 'Nackt über Berlin', 'Marzahn Mon Amour', 'Die Rebellin', 'Honigfrauen', 'Bella Germania', 'Wendland', 'Phoenixsee', 'Der Schatten', 'Unbroken', 'PUSH', 'Tod im Internat'],
    'Fantasy, Abenteuer & Action': ['Der Herr der Ringe: Die Ringe der Macht', 'In 80 Tagen um die Welt', 'Nautilus', 'The Rookie', 'Extraordinary', 'Der Schwarm', 'Ronja Räubertochter', 'Survivors', 'Evil', 'Gnomes - Angriff der Killerzwerge', 'Love Sucks', 'Generation Z', 'The Frankenstein Chronicles', 'Das Netz - Prometheus', 'Surface - Das versunkene Dorf', 'Anaon - Hüter der Nacht', 'Club der Dinosaurier', 'Rembetis - Die Geisterjäger', 'Patrik Pacard', 'Oliver Maass', 'Dunkelstadt', 'Spuk von draußen'],
    'Zum Lachen': ['Ghosts', 'Doppelhaushälfte', 'Mord mit Aussicht', 'Merz gegen Merz', 'Parlament', 'The Outlaws', 'The Dry - Sekt oder Selters', 'Tschappel', 'Nine to Five - Das Amt', 'Back to Life', 'Kir Royal', 'Ein Herz und eine Seele', 'Familie Heinz Becker', 'Sketch-History', 'Rentnercops', 'BFF - Best Family Forever', 'Sister Boniface Mysteries', 'Die Kirche bleibt im Dorf', 'Das Institut - Oase des Scheiterns', 'Sonnenallee', 'Deadlines', 'Kroymann', 'Die Heiland - Wir sind Anwalt', 'Mein Freund, das Ekel', 'Heiter bis tödlich - Fuchs und Gans', 'Spätzle arrabbiata - oder eine Hand wäscht die andere'],
    'Ärzte, Berge & Familie': ['Der Bergdoktor', 'In aller Freundschaft', 'In aller Freundschaft - Die jungen Ärzte', 'Bettys Diagnose', 'Die Bergretter', 'Die Notärztin', 'Notruf Hafenkante', 'Praxis mit Meerblick', 'Familie Dr. Kleist', 'Tierärztin Dr. Mertens', 'Die Schwarzwaldklinik', 'Das Traumschiff', 'Lena Lorenz', 'Frühling', 'Ella Schön', 'Ich heirate eine Familie', 'Diese Drombuschs', 'Die Wicherts von nebenan', 'Die Rettungsflieger', 'Alle meine Töchter', 'Dr. Nice', 'Reiff für die Insel', 'Toni, männlich, Hebamme', 'Bianca - Wege zum Glück', 'Der Dicke', 'Die Kanzlei'],
    'Für Kinder': ['H2O - Plötzlich Meerjungfrau', 'Löwenzahn', 'Bibi und Tina', 'Bibi Blocksberg', 'Ein Fall für TKKG', 'School of Champions', 'Mako - Einfach Meerjungfrau', 'Theodosia', 'Pan Tau', 'Dance Academy', 'Find me in Paris', 'Mia and me', 'Löwenzahn mit Peter Lustig', 'Eine lausige Hexe', 'Peter Pan', 'Die Wilden Kerle', 'Silverpoint', 'Ein Fall für TKKG!', 'Checkpoint', 'Die Jungs-WG - Pistengaudi im Pitztal', 'Im Labyrinth der Lügen', 'Princess of Science', 'Leider lustig'],
  };
  const FILME = ['Filme in der ARD', 'Spielfilm', 'Filme', 'Spielfilme', 'Kino - Filme', 'James Bond 007', 'Film'];
  const OHNE = /audiodeskription|\(AD\)|gebärdensprache|hörfassung|klare sprache|leichte sprache|trailer|teaser|making.of|recap/i, OV = /original(version|ton|fassung)|\(ov\)|\((englisch|englische|französisch|swe|dän|nor|spanisch|italienisch|eng)[^)]*\)|\bOmU\b/i, KEINE = /handball|fu(ß|ss)ball|\bliga\b|league|pokal|olympia|paralympics|biathlon|ski\b|skispringen|wintersport|radsport|reiten|schwimmen|tennis|turnen|leichtathletik|volleyball|gottesdienst|heute journal|morgenmagazin|mittagsmagazin|\btest\b|^sport/i;
  const DOKU = /doku|reportage|geschichte|terra x|wissen|natur|erde|welt|tiere?\b|tierwelt|ozean|dino|universum|kosmos|antike|pharao|hitler|krieg|imperium|nazi|ddr|putin|trump|crime|konzern|macht|geheim|mythos|expedition|planet|stasi|cia|mafia/i;
  const ohneHttp = u => String(u || '').replace(/^http:/, 'https:');
  async function frage(...a) { try { return await frage1(...a); } catch { return frage1(...a); } } // hängt die Leitung kurz, hilft ein zweiter Versuch
  async function frage1(field, query, size, offset = 0, min = 900) {
    const r = await fetch('https://mediathekviewweb.de/api/query', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'User-Agent': 'IPTV-Player/' + VERSION }, signal: AbortSignal.timeout(12000), body: JSON.stringify({ queries: [{ fields: [field], query }], sortBy: 'timestamp', sortOrder: 'desc', future: false, offset, size, duration_min: min }) });
    if (!r.ok) throw new Error('HTTP ' + r.status); return (((await r.json()).result || {}).results || []).filter(x => /^https?:\/\//.test(x.url_video || ''));
  }
  const nr = t => { let m = t.match(/S(\d{1,4})\s*\/\s*E(\d{1,4})/i); if (m) return [+m[1], +m[2]]; m = t.match(/\((\d{1,3})\s*\/\s*\d{1,3}\)/) || t.match(/\b(?:Folge|Episode|Teil)\s+(\d{1,4})\b/i) || t.match(/^(\d{1,3})\.\s/); return m ? [1, +m[1]] : null; };

  // Viele Sender sperren Serien ausserhalb ihres Landes. Der Player umgeht das nicht, er prüft es nur und zeigt zuerst, was hier läuft.
  // Sparsam: /none/, /int/ und /weltweit/ heissen beim Sender „für alle frei". Andere Ordner verhalten sich einheitlich, nach vier
  // gleichen Ergebnissen gilt das für den Rest. Antwortet niemand, gilt das letzte bekannte Ergebnis oder die Mehrheit im Ordner.
  let art = {}, bekannt = new Map(), land = [0, 0]; const DE = /\/(de|dach|geo|cms-austria|deutschlandweit|progressive_geo|geoavailability[^/]*)\/$/; const artVon = u => { const x = new URL(u), m = x.pathname.match(/\/(de|at|ch|int|none|geo|dach|ebu|weltweit|cms-worldwide|cms-austria|deutschlandweit|progressive_geo|geoavailability[^/]*|europa|eu)\//i); return m ? x.host + m[0].toLowerCase() : ''; };
  async function gesperrt(url, bis = Date.now() + 9000) {
    let k; try { url = ohneHttp(url); k = artVon(url); } catch { return false; } if (/\/(none|int|weltweit|cms-worldwide)\/$/.test(k)) return false; if (bekannt.has(url)) return bekannt.get(url);
    const a = k && (art[k] ||= [0, 0]); if (a && a[0] + a[1] >= 4 && !(a[0] && a[1])) return a[1] > 0;
    for (const method of ['HEAD', 'GET']) { if (Date.now() > bis) break; try { const r = await fetch(url, { method, headers: { Range: 'bytes=0-1', 'User-Agent': DEFAULT_UA }, signal: AbortSignal.timeout(3000) }); r.body?.cancel().catch(() => {}); if (r.status === 405 || r.status === 501) continue; const zu = r.status === 403 || r.status === 451 || r.redirected && /geo-?block|geopr|tafel/i.test(r.url); if (a && (zu || r.ok)) { a[zu ? 1 : 0]++; if (DE.test(k)) land[zu ? 1 : 0]++; } if (zu || r.ok) bekannt.set(url, zu); return zu; } catch {} }
    return a && a[0] !== a[1] ? a[1] > a[0] : DE.test(k) && land[1] > land[0];
  }
  const alle = async (L, fn, n = 6) => { let i = 0; await Promise.all([...Array(n)].map(async () => { while (i < L.length) await fn(L[i++]); })); };

  // ---------- Verzeichnis: einmal am Tag holen, damit der freie Dienst MediathekView nicht unnötig belastet wird ----------
  let kat = loadJ('kino.json', null), lauf = null; if (kat && kat.v !== 2) kat = null; let frisch = false; if (kat && kat.bek) bekannt = new Map(Object.entries(kat.bek));
  async function bauen() {
    const S = new Map(); let ok = 0;
    await alle([['S01/E01', 0], ['S01/E01', 1000], ['S01/E02', 0], ['S02/E01', 0], ['S03/E01', 0], ['S05/E02', 0]], async ([q, o]) => {
      let L; try { L = await frage('title', q, 1000, o); ok++; } catch { return; }
      for (const x of L) { const n = nr(x.title); if (!n || OHNE.test(x.title) || !x.topic || KEINE.test(x.topic)) continue; const s = S.get(x.topic) || S.set(x.topic, { t: x.topic, ch: x.channel, web: '', r: 1e9, st: 0, neu: 0 }).get(x.topic), r = n[0] * 1000 + n[1] + (OV.test(x.title) ? .5 : 0); if (r < s.r) { s.r = r; s.web = ohneHttp(x.url_website); s.ch = x.channel; s.u = x.url_video; s.min = Math.round(x.duration / 60); } if (n[0] < 100) s.st = Math.max(s.st, n[0]); if (x.timestamp * 1000 > s.neu) { s.neu = x.timestamp * 1000; s.web2 = ohneHttp(x.url_website); } }
    }, 3);
    if (ok < 2 || S.size < 40) throw new Error('Mediathek nicht erreichbar');
    const F = new Map(); await alle(FILME, async t => { try { for (const x of await frage('topic', t, 200, 0, 4200)) if (x.topic === t && x.duration < 14400 && !OHNE.test(x.title) && !OV.test(x.title) && !/arena|club/i.test(x.topic)) { const T = x.title.replace(/\s*[-–]\s*(Spiel|Fernseh|Kino)film,?.*$/i, '').replace(/\s*\((FSK|ab)[^)]*\)/i, '').replace(/^(Spiel|Fernseh)?film:\s*/i, '').trim(); if (!F.has(T.toLowerCase())) F.set(T.toLowerCase(), { title: T, ch: x.channel, topic: x.topic, dur: x.duration, t: x.timestamp * 1000, url: x.url_video_hd || x.url_video, web: ohneHttp(x.url_website), text: String(x.description || '').slice(0, 300), kind: /tivi|kika/i.test(x.channel) }); } } catch {} }, 3);
    const vor = art; art = {}; land = [0, 0]; let bis = Date.now() + 12000; if (bekannt.size > 6000 || frisch) { bekannt.clear(); frisch = false; }
    const probe = [...new Map([...S.values()].map(s => [artVon(ohneHttp(s.u)), s])).entries()].filter(([k]) => /\/(de|dach)\/$/.test(k)).slice(0, 3); // anderes Land als gestern? Dann alles neu prüfen
    for (const [k, s] of probe) { const alt = vor[k] || (kat && kat.art && kat.art[k]); bekannt.delete(ohneHttp(s.u)); const zu = await gesperrt(s.u); if (alt && art[k] && (art[k][0] || art[k][1]) && !(alt[0] && alt[1]) && zu !== alt[1] > 0) { bekannt.clear(); break; } }
    const wahl = new Set(Object.values(AUSWAHL).flat()), pruefS = L => alle(L, async s => { s.zu = await gesperrt(s.u, bis); }); await pruefS([...S.values()].filter(s => wahl.has(s.t))); // zuerst unsere Auswahl, der Rest folgt im Hintergrund
    const klein = s => ({ t: s.t, ch: s.ch, web: s.web, web2: s.web2 === s.web ? '' : s.web2, st: s.st, min: s.min, neu: s.neu, ...(s.zu ? { zu: true } : {}) }), weg = new Set(Object.values(AUSWAHL).flat()), rest = [...S.values()].filter(s => !weg.has(s.t));
    const stand = voll => ({ v: 2, voll, art, bek: Object.fromEntries([...bekannt].slice(-3000)), zeit: Date.now(), gruppen: Object.entries(AUSWAHL).map(([name, L]) => ({ name, serien: L.map(t => S.get(t)).filter(Boolean).map(klein) })).filter(g => g.serien.length),
      dokus: rest.filter(s => /zdfinfo|3sat|phoenix/i.test(s.ch) || DOKU.test(s.t)).sort((a, b) => !!a.zu - !!b.zu || b.neu - a.neu).slice(0, 60).map(klein), alle: [...S.values()].sort((a, b) => a.t.localeCompare(b.t, 'de')).map(klein), filme: [...F.values()].sort((a, b) => !!a.zu - !!b.zu || b.t - a.t).slice(0, 220) });
    kat = stand(false);
    bis = Date.now() + 40000; alle([...F.values()], async f => { if (await gesperrt(f.url, bis)) f.zu = true; }).then(() => { bis = Date.now() + 60000; return pruefS([...S.values()].filter(s => !wahl.has(s.t))); }).then(() => { kat = stand(true); saveJ('kino.json', kat); }).catch(() => {});
    return kat;
  }
  const katalog = async neu => { if (neu && kat && Date.now() - kat.zeit > 6e5) { sC.clear(); frisch = true; return lauf ||= bauen().finally(() => { lauf = null; }); } if (kat && Date.now() - kat.zeit < 20 * 3600e3) return kat; lauf ||= bauen().finally(() => { lauf = null; }); if (kat) { lauf.catch(() => {}); return kat; } return lauf; };

  // ---------- Eine Serie mit allen Staffeln ----------
  const sC = new Map();
  async function serie(t) {
    const c = sC.get(t); if (c && Date.now() - c.t < 3 * 3600e3) return c.d;
    const L = (await frage('topic', t, 1000, 0, 600)).filter(x => x.topic === t && !OHNE.test(x.title)), M = new Map(), extra = [];
    const sauber = x => x.title.replace(/\s*\(S\d+\s*\/\s*E\d+\)/i, '').replace(OV, '').replace(/\(\s*\)/g, '').replace(/\s*[|·–-]\s*Staffel\s+\d+/i, '').replace(/^(Folge|Episode)\s+\d+\s*[:·|-]\s*/i, '').split('|').map(s => s.trim()).filter(s => s && s.toLowerCase() !== t.toLowerCase()).join(' · ').replace(/\s{2,}/g, ' ').trim();
    for (const x of L) {
      const n = nr(x.title), ov = OV.test(x.title), f = { title: sauber(x) || (n ? 'Folge ' + n[1] : t), url: x.url_video_hd || x.url_video, dur: x.duration, t: x.timestamp * 1000, web: ohneHttp(x.url_website), ch: x.channel, topic: t, text: String(x.description || '').slice(0, 260) };
      if (!n) { if (!ov && extra.length < 40 && !extra.some(e => e.title === f.title)) extra.push(f); continue; }
      const k = n[0] + '/' + n[1], a = M.get(k); if (!a) M.set(k, { s: n[0], e: n[1], k, ...f, ...(ov ? { nurOv: true } : {}) }); else if (ov) a.ov ||= f.url; else if (a.nurOv) M.set(k, { s: n[0], e: n[1], k, ...f, ov: a.url });
    }
    const bis = Date.now() + 9000; await alle([...M.values(), ...extra], async f => { if (await gesperrt(f.url, bis)) f.zu = true; }, 6);
    const d = { t, folgen: [...M.values()].sort((a, b) => a.s - b.s || a.e - b.e), extra }; sC.set(t, { t: Date.now(), d }); if (sC.size > 60) sC.delete(sC.keys().next().value); return d;
  }

  // ---------- Titelbild von der Seite des Senders ----------
  const SEITE = /^https:\/\/((www\.)?(ardmediathek\.de|zdf\.de|3sat\.de|kika\.de|phoenix\.de|arte\.tv|srf\.ch)|on\.orf\.at)\//i, bilder = loadJ('kinobilder.json', {}); let bT, offen = 0; const warte = [];
  const platz = () => offen < 4 ? (offen++, Promise.resolve()) : new Promise(r => warte.push(r)), frei = () => { const n = warte.shift(); n ? n() : offen--; };
  async function bild(web) {
    const c = bilder[web]; if (c && Date.now() - c[1] < (c[0] ? 30 : 1) * 864e5) return c[0]; await platz();
    try {
      const r = await fetch(web, { headers: { 'User-Agent': DEFAULT_UA, 'Accept-Language': 'de' }, signal: AbortSignal.timeout(12000) }), h = r.ok ? await r.text() : '', m = h.match(/<meta[^>]+(?:property|name)="og:image"[^>]*content="([^"]+)"/) || h.match(/<meta[^>]+content="([^"]+)"[^>]*(?:property|name)="og:image"/) || h.match(/"thumbnailUrl":\s*\[?"([^"]+)"/);
      let u = m ? m[1].replace(/&amp;/g, '&').replace(/\\u002F/gi, '/').replace(/imwidth=\d+/, 'imwidth=640').replace(/~\d+x\d+/, '~768x432').replace(/layout=\d+x\d+/, 'layout=768x432') : ''; if (!/^https:\/\/[^\s"'<>]+$/.test(u)) u = '';
      bilder[web] = [u, Date.now()]; clearTimeout(bT); bT = setTimeout(() => { const K = Object.keys(bilder); for (const k of K.slice(0, Math.max(0, K.length - 1500))) delete bilder[k]; saveJ('kinobilder.json', bilder); }, 3000); return u;
    } finally { frei(); }
  }

  // ---------- Weitere Quellen: Schweiz, Ungarn, ORF, Klassiker und so weiter (siehe quellen.js) ----------
  const hole = async url => { for (let i = 0; ; i++) try { const r = await fetch(url, { headers: { 'User-Agent': /^https:\/\/(commons|upload)\.wikimedia\.org\//.test(url) ? 'IPTV-Player/' + VERSION : DEFAULT_UA, 'Accept-Language': 'de,hu;q=0.8,en;q=0.6' }, signal: AbortSignal.timeout(14000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); } catch (e) { if (i || /HTTP 4/.test(e.message)) throw e; } };
  const mvw = async ({ ch, q, f, min }) => { const holen = async () => { const r = await fetch('https://mediathekviewweb.de/api/query', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'User-Agent': 'IPTV-Player/' + VERSION }, signal: AbortSignal.timeout(14000), body: JSON.stringify({ queries: [...(ch ? [{ fields: ['channel'], query: ch }] : []), ...(q ? [{ fields: [f], query: q }] : [])], sortBy: 'timestamp', sortOrder: 'desc', future: false, offset: 0, size: 1000, duration_min: min }) }); if (!r.ok) throw new Error('HTTP ' + r.status); return (await r.json()).result.results; }; return (await holen().catch(holen)).filter(x => /^https?:/.test(x.url_video || '') && (!ch || x.channel === ch)).map(x => ({ ch: x.channel, topic: x.topic, title: x.title, dur: x.duration, t: x.timestamp * 1000, url: ohneHttp(x.url_video_hd || x.url_video), web: ohneHttp(x.url_website), text: String(x.description || '').slice(0, 300) })); };
  const Q = require('./quellen.js')({ text: hole, mvw, gesperrt: async url => url.startsWith('mk:') ? !await ctx.mkProbe(url.slice(3)).catch(() => true) : gesperrt(url, Date.now() + 7000) });
  const qC = {}, qL = {}, ALTER = { sport: 36e5, youtube: 3 * 36e5, kinder: 6 * 36e5 }, qAlt = n => ALTER[n] || 8 * 36e5;
  async function quelle(n) {
    const c = qC[n] ||= loadJ('quelle-' + n + '.json', null) || undefined; if (c && c.v === 1 && Date.now() - c.zeit < qAlt(n)) return c;
    qL[n] ||= Q.liste(n).then(d => { if (c && c.v === 1) for (const r of d.reihen) { const a = c.reihen.find(x => x.name === r.name); if (a && r.items[0] && r.items[0].yt) r.items = [...r.items, ...a.items.filter(x => !r.items.some(y => y.yt === x.yt))].slice(0, 60); } // YouTube nennt nur die 15 neuesten, ältere behalten
      if (!d.reihen.length) throw new Error('leer'); const x = { v: 1, zeit: Date.now(), ...d }; qC[n] = x; saveJ('quelle-' + n + '.json', x); return x; }).finally(() => { delete qL[n]; });
    if (c && c.v === 1) { qL[n].catch(() => {}); return c; } return qL[n];
  }
  const qs = new Map(); const merkLeer = (id, d) => { const c = qC.ungarn; if (!c || !id.startsWith('mk:') || d.folgen.length) return; for (const r of c.reihen) r.items = r.items.filter(s => s.id !== id); c.reihen = c.reihen.filter(r => r.items.length); c.alle = c.alle.filter(s => s.id !== id); saveJ('quelle-ungarn.json', c); }; // leere Reihen verschwinden nach dem ersten Öffnen
  async function qSerie(id) { const c = qs.get(id); if (c && Date.now() - c.t < 36e5) return c.d; const d = await Q.serie(id); merkLeer(id, d); qs.set(id, { t: Date.now(), d }); if (qs.size > 80) qs.delete(qs.keys().next().value); return d; }

  // ---------- Radio-Welt: Sender aus dem freien Verzeichnis radio-browser.info ----------
  const rC = new Map(); async function radio(u) {
    const g = k => (u.searchParams.get(k) || '').trim().slice(0, 60), k = u.pathname + '|' + g('land') + '|' + g('stil') + '|' + g('q').toLowerCase(), c = rC.get(k); if (c && Date.now() - c.t < 36e5) return c.d;
    const d = u.pathname === '/radio/laender' ? { laender: await Q.radioLaender() } : { items: await Q.radio({ land: g('land'), stil: g('stil'), q: g('q') }) }; rC.set(k, { t: Date.now(), d }); if (rC.size > 100) rC.delete(rC.keys().next().value); return d;
  }

  async function handle(req, res, u) {
    if (u.pathname.startsWith('/radio/')) { try { return json(res, 200, await radio(u)); } catch { return json(res, 502, { error: 'Das Radio-Verzeichnis ist gerade nicht erreichbar.' }); } }
    if (u.pathname === '/quelle') { const n = u.searchParams.get('q') || ''; if (!Q.namen.includes(n)) return json(res, 404, { error: 'unbekannt' }); try { return json(res, 200, await quelle(n)); } catch { return json(res, 502, { error: 'Diese Quelle ist gerade nicht erreichbar.' }); } }
    if (u.pathname === '/quelle/serie') { try { return json(res, 200, await qSerie((u.searchParams.get('id') || '').slice(0, 200))); } catch { return json(res, 502, { error: 'Diese Quelle ist gerade nicht erreichbar.' }); } }
    if (u.pathname === '/kino') { try { const { bek, art: _, ...d } = await katalog(u.searchParams.get('neu') === '1'); return json(res, 200, d); } catch { return json(res, 502, { error: 'Die Mediathek ist gerade nicht erreichbar.' }); } }
    if (u.pathname === '/kino/serie') { const t = (u.searchParams.get('t') || '').slice(0, 150); try { return json(res, 200, t ? await serie(t) : { folgen: [], extra: [] }); } catch { return json(res, 502, { error: 'Die Mediathek ist gerade nicht erreichbar.' }); } }
    let b = ''; for (const web of u.searchParams.getAll('web').slice(0, 2)) if (!b && SEITE.test(web) && web.length < 700) try { b = await bild(web); } catch {}
    if (!b) { res.writeHead(404, { 'Cache-Control': 'max-age=3600' }); return res.end(); } res.writeHead(302, { Location: b, 'Cache-Control': 'private, max-age=86400' }); res.end();
  }
  return { handle: (req, res, u) => /^\/(kino(\/serie|\/bild)?|quelle(\/serie)?|radio\/(laender|suche))$/.test(u.pathname) && req.method === 'GET' ? handle(req, res, u) : null, _t: { Q, nr, serie, bauen, bild } };
};
