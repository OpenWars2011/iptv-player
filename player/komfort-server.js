// Vierte Erweiterung des Servers (Version 2.3): Speicherort und Ablage der Aufnahmen, Film-Infos, Selbsthilfe.
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');

module.exports = ctx => {
  const { json, readBody, DATA_DIR, VERSION, config, resolveSource, isLocalReq, saveConfig, rec: R } = ctx;
  const enc = encodeURIComponent, WIN = process.platform === 'win32';

  // ---------- Speicherort der Aufnahmen ----------
  const inTime = (p, ms, d) => Promise.race([p.catch(() => d), new Promise(r => setTimeout(r, ms, d))]); // ein ausgeschaltetes NAS darf nichts blockieren
  async function space(dir) { return inTime(fs.promises.statfs(dir).then(s => ({ frei: Math.round(s.bavail * s.bsize / 1e9), gesamt: Math.round(s.blocks * s.bsize / 1e9) })), 2500, null); }
  async function checkDir(d) {
    d = String(d || '').trim(); if (!d) return '';
    if (!path.isAbsolute(d) || d.length > 200 || (WIN && !/^([a-z]:[\\/]|\\\\[^\\/]+\\[^\\/]+)/i.test(d))) throw new Error('Bitte einen vollständigen Ordner angeben, zum Beispiel E:\\Aufnahmen.');
    d = path.normalize(d); if (path.parse(d).root.replace(/\\$/, '') === d.replace(/\\$/, '')) d = path.join(d, 'IPTV Player');
    if (WIN && [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)']].some(x => x && (d + '\\').toLowerCase().startsWith(x.toLowerCase() + '\\'))) throw new Error('In Windows-Ordner lege ich keine Aufnahmen. Bitte einen anderen wählen.');
    const t = path.join(d, '.schreibtest'), ok = await inTime((async () => { await fs.promises.mkdir(d, { recursive: true }); await fs.promises.writeFile(t, 'x'); await fs.promises.rm(t); return true; })(), 8000, false);
    if (!ok) throw new Error('In diesen Ordner kann ich nicht schreiben. Ist das Laufwerk angeschlossen?');
    return d;
  }
  async function drives() {
    if (!WIN) return [];
    const L = await Promise.all('CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(async c => { const s = await space(c + ':\\'); return s && s.gesamt ? { p: c + ':\\', ...s } : null; })); return L.filter(Boolean);
  }
  const zug = { n: 0, von: 0, laeuft: false, fehler: '' };
  async function size(dir) { let n = 0; for (const f of await fs.promises.readdir(dir)) n += (await fs.promises.stat(path.join(dir, f))).size; return n; }
  async function move(email) { // kopieren, vergleichen, erst dann das Original löschen
    const ziel = R.base(), L = R.list().filter(r => r.email === email && r.status === 'fertig' && !r.sucht && path.dirname(R.dirOf(r)) !== ziel);
    Object.assign(zug, { n: 0, von: L.length, laeuft: true, fehler: '' });
    try {
      for (const r of L) {
        const alt = R.dirOf(r), neu = path.join(ziel, r.id); if (!fs.existsSync(alt)) { zug.n++; continue; }
        const s = await space(ziel), g = await size(alt); if (s && s.frei * 1e9 < g + 3e9) throw new Error('Am neuen Ort ist zu wenig Platz.');
        await fs.promises.cp(alt, neu, { recursive: true }); if (await size(neu) !== g) throw new Error('Beim Kopieren ist etwas schiefgegangen. Die Originale sind noch da.');
        r.dir = ziel; R.save(); await fs.promises.rm(alt, { recursive: true, force: true }); zug.n++;
      }
    } catch (e) { zug.fehler = e.message; }
    zug.laeuft = false;
  }

  // ---------- Fertige Aufnahmen als normale Videodateien ablegen (für Kodi, Plex, VLC …) ----------
  const clean = s => String(s || '').replace(/[^\p{L}\p{N} .,!&'()_-]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 90) || 'Aufnahme';
  async function ablegen(r) {
    if (!config.recDateien || r.datei) return; const st = R.meta(r); if (!st || !R.canFile(r)) return;
    const titel = clean(r.reihe || r.title), t = new Date(r.start), tag = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    const serie = !!(r.serie || r.sub || r.secs < 3600), dir = path.join(r.dir || R.def, serie ? 'Sendungen' : 'Filme', titel), ext = st.tracks.v.segs[0].map ? '.mp4' : '.ts';
    const free = await space(r.dir || R.def); if (free && free.frei * 1e9 < (r.bytes || 0) + 3e9) return;
    let base = path.join(dir, clean([titel, serie && tag, serie && r.sub].filter(Boolean).join(' - '))), f = base + ext; for (let i = 2; fs.existsSync(f); i++) f = `${base} (${i})${ext}`;
    await fs.promises.mkdir(dir, { recursive: true });
    try { await pipeline(Readable.from(R.parts(st, R.dirOf(r))), fs.createWriteStream(f + '.teil')); await fs.promises.rename(f + '.teil', f); r.datei = f; R.save(); }
    catch (e) { fs.rm(f + '.teil', { force: true }, () => {}); console.error('Ablegen:', e.message); }
  }

  // ---------- Film-Infos (Wikidata, freie Daten) ----------
  const FF = path.join(DATA_DIR, 'filme.json'); let films = {}; try { films = JSON.parse(fs.readFileSync(FF, 'utf8')); } catch {}
  let fT; const saveFilms = () => { clearTimeout(fT); fT = setTimeout(() => { const K = Object.keys(films); if (K.length > 3000) for (const k of K.slice(0, 1000)) delete films[k]; fs.writeFile(FF, JSON.stringify(films), () => {}); }, 3000); };
  const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  let wdQ = Promise.resolve(), wdStop = 0; // eine Anfrage nach der anderen mit Pause, damit Wikidata uns nicht bremst
  const wd = p => { const j = wdQ.then(() => wdGet(p)); wdQ = j.catch(() => {}).then(() => new Promise(r => setTimeout(r, 700))); return j; };
  const wdGet = async p => { if (wdStop > Date.now()) await new Promise(r => setTimeout(r, Math.min(90000, wdStop - Date.now()))); const r = await fetch('https://www.wikidata.org/w/api.php?format=json&' + p, { headers: { 'User-Agent': 'IPTV-Player/' + VERSION + ' (Open-Source)' }, signal: AbortSignal.timeout(9000) }); if (r.status === 429 || r.status === 503) wdStop = Date.now() + Math.min(600, +r.headers.get('retry-after') || 90) * 1000; if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  const wdNow = p => wdStop > Date.now() ? Promise.reject(new Error('Wikidata macht Pause')) : wdGet(p); // für Suchen, auf die gerade jemand wartet
  const FROM = { Q37312: 'IMDb', Q105584: 'Rotten Tomatoes', Q150248: 'Metacritic' };
  function score(v) { let m; v = String(v).replace(',', '.').trim(); if ((m = v.match(/^([\d.]+)\s*%$/))) return m[1] / 10; if ((m = v.match(/^([\d.]+)\s*\/\s*(\d+)$/)) && +m[2] >= 5) return m[1] / m[2] * 10; return null; }
  const val = c => c.rank !== 'deprecated' && c.mainsnak.datavalue ? c.mainsnak.datavalue.value : null, ids = (cl, p) => (cl[p] || []).map(val).filter(Boolean).map(v => v.id);
  const jahr = cl => { const y = (cl.P577 || cl.P580 || []).map(val).filter(Boolean).map(v => +v.time.slice(1, 5)).filter(Boolean); return y.length ? Math.min(...y) : 0; };
  const passt = (y, years) => years.some(x => Math.abs(x - y) <= 1), put = (key, d) => { delete films[key]; films[key] = { t: Date.now(), d }; saveFilms(); return d; };
  const cached = key => { const c = films[key]; return c && Date.now() - c.t < (c.d ? 30 : 7) * 864e5 ? c : null; };
  function daten(titel, info, cl, sicher) {
    const S = {}; for (const c of cl.P444 || []) { const v = val(c), from = FROM[(((c.qualifiers || {}).P447 || [])[0]?.datavalue?.value || {}).id], n = v && from && score(v); if (n && !(from in S)) S[from] = Math.round(n * 10) / 10; }
    const quelle = ['IMDb', 'Metacritic', 'Rotten Tomatoes'].find(k => S[k]);
    return { titel, info: String(info || '').slice(0, 140), jahr: jahr(cl) || null, film: /film|movie/i.test(info || '') && !/reihe|serie/i.test(info || ''), sicher, punkte: quelle ? S[quelle] : null, quelle: quelle || '', alle: S, imdb: (cl.P345 || []).map(val).find(v => /^tt\d+$/.test(v || '')) || '', _c: ids(cl, 'P161').slice(0, 5), _r: ids(cl, 'P57').slice(0, 2) };
  }
  async function namen(d) { // Schauspieler und Regie erst holen, wenn jemand den Film öffnet
    if (!d || d.cast) return d; const L = [...d._c, ...d._r], lab = L.length ? (await wd('action=wbgetentities&props=labels&languages=de|en|mul&ids=' + L.join('|'))).entities || {} : {};
    const nm = i => { const l = (lab[i] || {}).labels || {}; return (l.de || l.mul || l.en || {}).value; }; d.cast = d._c.map(nm).filter(Boolean); d.regie = d._r.map(nm).filter(Boolean); saveFilms(); return d;
  }
  async function film(q, years) {
    const name = plain(q), key = name + '|' + years.join(); if (name.length < 2) return null;
    const c = cached(key); if (c && (c.d || !c.grob)) return namen(c.d);
    const hits = ((await wd('action=wbsearchentities&language=de&uselang=de&type=item&limit=15&search=' + enc(q))).search || []).filter(h => [h.label, ...(h.aliases || []), h.match && h.match.text].some(x => plain(x) === name) && /film|movie|serie\b|fernsehreihe|filmreihe/i.test(h.description || ''));
    if (!hits.length) return put(key, null);
    const e = (await wd('action=wbgetentities&props=claims&ids=' + hits.map(h => h.id).join('|'))).entities || {};
    let L = hits.map(h => { const cl = (e[h.id] || {}).claims || {}; return { h, cl, y: jahr(cl) }; });
    let fit = L.filter(x => x.y && passt(x.y, years)); const genau = fit.filter(x => years.includes(x.y)); if (genau.length) fit = genau;
    const eins = fit.filter(x => !/reihe/i.test(x.h.description) && (x.cl.P345 || x.cl.P444)); if (eins.length === 1) fit = eins; // Filmreihe und Film heißen oft gleich
    const sicher = fit.length === 1; if (fit.length) L = fit;
    return namen(put(key, daten(L[0].h.label, L[0].h.description, L[0].cl, sicher)));
  }
  // Viele Titel auf einmal (Abendprogramm): über die Seitentitel der deutschen Wikipedia, 50 Seiten je Anfrage
  async function filme(L) {
    const out = [], todo = []; L.forEach((x, i) => { const c = cached(x.key); if (c) out[i] = c.d; else todo.push({ ...x, i }); });
    const seiten = x => [x.q, x.q + ' (Film)', ...x.y.slice(0, 1).map(y => `${x.q} (${y})`)].map(t => t.replace(/[|#<>[\]{}]/g, ' ').trim()).map(t => t[0].toUpperCase() + t.slice(1));
    for (let k = 0; k < todo.length; k += 16) {
      const T = todo.slice(k, k + 16), e = Object.values((await wd('action=wbgetentities&props=claims|descriptions|sitelinks&languages=de&sitefilter=dewiki&sites=dewiki&titles=' + enc([...new Set(T.flatMap(seiten))].join('|')))).entities || {}).filter(x => x.sitelinks && x.sitelinks.dewiki);
      for (const x of T) {
        const S = seiten(x), C = e.filter(y => S.includes(y.sitelinks.dewiki.title)).map(y => ({ cl: y.claims || {}, info: ((y.descriptions || {}).de || {}).value || '' })).filter(y => /film/i.test(y.info) && !/reihe|serie|regisseur|schauspieler/i.test(y.info)), fit = C.filter(y => passt(jahr(y.cl), x.y));
        const h = fit.length === 1 ? fit[0] : !x.y.length && C.length === 1 ? C[0] : null; out[x.i] = put(x.key, h ? daten(x.q, h.info, h.cl, !!x.y.length) : null); if (!h) films[x.key].grob = true;
      }
    }
    return L.map((x, i) => out[i] || null);
  }

  // ---------- Suche nach einem Film oder einer Serie: Infos, Titelbild und wo es läuft ----------
  const KEINS = /regisseur|schauspieler|festival|soundtrack|filmmusik|studio|kritiker|preis|gesellschaft|verleih|episode|folge|staffel|album|lied|videospiel|figur|charakter|komponist|autor|unternehmen|sender\b|musiker|liste|genre|begriff|zeitschrift|porno|erotik/i, IST = /film|movie|serie\b|sitcom|anime|telenovela|serial|fernsehreihe|trilogie/i;
  const web = async (u, json) => { const r = await fetch(u, { headers: { 'User-Agent': 'IPTV-Player/' + VERSION + ' (Open-Source)', 'Accept-Language': 'de' }, signal: AbortSignal.timeout(8000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return json ? r.json() : r.text(); };
  const still = p => p.catch(() => null), bildOk = u => /^https:\/\/[^\s"'<>]{8,600}$/.test(u || '') ? u : '';
  async function appleBild(id) { const t = await web('https://tv.apple.com/de/' + id), m = t.match(/<meta[^>]+property="og:image"[^>]*content="([^"]+)"/); return m ? bildOk(m[1].replace(/&amp;/g, '&')) : ''; }
  async function details(id, h, e) {
    const key = 'I|' + id, c = cached(key); if (c) return c.d;
    const cl = e.claims || {}, one = p => (cl[p] || []).map(val).filter(Boolean)[0], page = ((e.sitelinks || {}).dewiki || {}).title, d = daten(h.label, h.description, cl, true), serie = /serie|sitcom|anime|telenovela|reihe/i.test(h.description || '') && !/film/i.test(h.description || '');
    const min = (cl.P2047 || []).map(val).filter(Boolean).map(v => +v.amount * (/Q25235$/.test(v.unit) ? 60 : /Q11574$/.test(v.unit) ? 1 / 60 : 1)).filter(x => x > 4 && x < 900), genre = ids(cl, 'P136').slice(0, 4), L = [...new Set([...d._c, ...d._r, ...genre])];
    const film = one('P9586'), show = one('P9751');
    const [lab, wiki, apple, maze] = await Promise.all([
      L.length ? still(wdNow('action=wbgetentities&props=labels&languages=de|en|mul&ids=' + L.join('|'))) : null,
      page ? still(web('https://de.wikipedia.org/api/rest_v1/page/summary/' + enc(page.replace(/ /g, '_')), true)) : null,
      film || show ? still(appleBild((film ? 'movie/' : 'show/') + enc(film || show))) : null,
      serie && d.imdb ? still(web('https://api.tvmaze.com/lookup/shows?imdb=' + d.imdb, true)) : null]);
    const nm = i => { const l = (((lab && lab.entities) || {})[i] || {}).labels || {}; return (l.de || l.mul || l.en || {}).value; }, hoch = maze && maze.image ? bildOk(maze.image.original || maze.image.medium) : '', w = wiki && wiki.thumbnail ? bildOk(wiki.thumbnail.source) : '';
    const x = { id, titel: h.label, info: d.info, jahr: d.jahr, serie, min: min.length ? Math.round(min[0]) : 0, punkte: d.punkte, quelle: d.quelle, alle: d.alle, imdb: d.imdb, cast: d._c.map(nm).filter(Boolean), regie: d._r.map(nm).filter(Boolean), genre: genre.map(nm).filter(Boolean).slice(0, 3),
      bild: apple || hoch || w, art: apple ? 'quer' : hoch ? 'hoch' : 'wiki', text: wiki && wiki.extract ? String(wiki.extract).replace(/ \[[^\]]*\]/g, '').slice(0, 700) : '', wiki: page ? 'https://de.wikipedia.org/wiki/' + enc(page.replace(/ /g, '_')) : '', links: api.dienste ? api.dienste(cl) : [] };
    return lab || !L.length ? put(key, x) : x; // unvollständige Antworten nicht merken
  }
  const sCache = new Map();
  // Ersatz, wenn Wikidata gerade bremst: die deutsche Wikipedia kennt Bild und Inhalt, nur keine Dienste
  async function ausWiki(q) {
    const k = plain(q), ohne = t => plain(String(t).replace(/\s*\([^)]*\)$/, '')), r = await web('https://de.wikipedia.org/w/api.php?format=json&action=query&generator=search&gsrlimit=8&prop=description|extracts|pageimages&exintro=1&explaintext=1&exsentences=3&exlimit=8&piprop=thumbnail&pithumbsize=500&gsrsearch=' + enc(q + ' Film'), true);
    const L = Object.values((r.query || {}).pages || {}).filter(p => IST.test(p.description || '') && !KEINS.test(p.description) && ohne(p.title).startsWith(k)).sort((a, b) => (ohne(b.title) === k) - (ohne(a.title) === k) || a.index - b.index), p = L[0]; if (!p) return { titel: null, andere: [] };
    const j = (p.description.match(/\b(19|20)\d\d\b/) || p.title.match(/\b(19|20)\d\d\b/) || [])[0];
    return { titel: { id: '', titel: p.title.replace(/\s*\([^)]*\)$/, ''), info: p.description, jahr: +j || null, serie: /serie|sitcom|anime|reihe/i.test(p.description), min: 0, punkte: null, quelle: '', alle: {}, imdb: '', cast: [], regie: [], genre: [], bild: p.thumbnail ? bildOk(p.thumbnail.source) : '', art: 'wiki', text: String(p.extract || '').replace(/ \[[^\]]*\]/g, '').slice(0, 700), wiki: 'https://de.wikipedia.org/wiki/' + enc(p.title.replace(/ /g, '_')), links: [] }, andere: [] };
  }
  async function titelSuche(q, id) {
    const k = plain(q); let S = sCache.get(k);
    if (!S) {
      const f = async l => ((await wdNow('action=wbsearchentities&language=' + l + '&uselang=de&type=item&limit=20&search=' + enc(q))).search || []).filter(h => h.label && IST.test(h.description || '') && !KEINS.test(h.description));
      let H = await f('de'); if (!H.length) H = await f('en'); H = H.slice(0, 12);
      if (!H.length) S = []; else {
        const E = (await wdNow('action=wbgetentities&props=claims|sitelinks&ids=' + H.map(h => h.id).join('|'))).entities || {};
        const genau = h => [h.label, ...(h.aliases || []), h.match && h.match.text].some(x => plain(x) === k);
        S = H.map(h => { const e = E[h.id] || {}, n = Object.keys(e.sitelinks || {}).length; return { h, n, e: { claims: e.claims, sitelinks: { dewiki: (e.sitelinks || {}).dewiki } }, y: jahr(e.claims || {}) || null, p: n + (genau(h) ? 25 : 0) }; }).filter(x => x.n || genau(x.h)).sort((a, b) => b.p - a.p).slice(0, 8);
      }
      sCache.set(k, S); setTimeout(() => sCache.delete(k), 6 * 3600e3).unref(); if (sCache.size > 60) sCache.delete(sCache.keys().next().value);
    }
    const x = S.find(s => s.h.id === id) || S[0]; if (!x) return { titel: null, andere: [] };
    return { titel: await details(x.h.id, x.h, x.e), andere: S.map(s => ({ id: s.h.id, titel: s.h.label, info: String(s.h.description || '').slice(0, 90), jahr: s.y })) };
  }

  // ---------- Selbsthilfe: Woran liegt es, dass ein Sender nicht läuft? ----------
  async function head(url, headers, max = 6e6) {
    const t0 = Date.now(), r = await fetch(url, { headers, signal: AbortSignal.timeout(9000) }); const parts = []; let n = 0;
    if (r.ok && r.body) for await (const c of r.body) { parts.push(c); n += c.length; if (n >= max) break; }
    return { status: r.status, url: r.url, text: () => Buffer.concat(parts).toString('utf8'), n, ms: Date.now() - t0 };
  }
  async function probe(p) {
    try {
      const { url, headers } = await resolveSource(p); let r = await head(url, headers);
      const bad = s => s === 403 || s === 401 || s === 451 ? 'zu' : s === 404 || s === 410 ? 'weg' : s >= 400 ? 'fehler' : '';
      if (bad(r.status)) return bad(r.status); let t = r.text(), base = r.url; if (!t.trimStart().startsWith('#EXTM3U')) return r.n > 1000 && !/^\s*</.test(t) ? 'ok' : 'weg';
      const drm = x => /METHOD=SAMPLE-AES|com\.apple\.streamingkeydelivery|widevine|edef8ba9/i.test(x); let bw = 0; if (drm(t)) return 'drm';
      if (/#EXT-X-STREAM-INF/.test(t)) { const L = t.split(/\r?\n/), i = L.findIndex(l => l.startsWith('#EXT-X-STREAM-INF')), v = L.slice(i + 1).find(l => l.trim() && !l.startsWith('#')); if (!v) return 'weg'; r = await head(new URL(v.trim(), base).href, headers); if (bad(r.status)) return bad(r.status); t = r.text(); base = r.url; if (drm(t)) return 'drm'; }
      const L = t.split(/\r?\n/), segs = L.map((l, i) => [l, i]).filter(([l]) => l.trim() && !l.startsWith('#')); if (!segs.length) return 'weg';
      const [s, i] = segs[Math.max(0, segs.length - 2)], dur = +((L.slice(0, i).reverse().find(l => l.startsWith('#EXTINF')) || '').match(/EXTINF:([\d.]+)/) || [])[1] || 0;
      const g = await head(new URL(s.trim(), base).href, headers, 12e6); if (bad(g.status)) return bad(g.status); if (!g.n) return 'weg';
      return dur && g.ms / 1000 > dur * .9 ? 'langsam' : 'ok';
    } catch (e) { const c = (e.cause && e.cause.code) || ''; return e.final ? 'drm' : /ENOTFOUND|ECONNREFUSED/.test(c) ? 'weg' : 'zeit'; }
  }
  async function online() { const t = u => fetch(u, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).then(() => true); return Promise.any([t('https://raw.githubusercontent.com/'), t('https://www.wikidata.org/'), t('https://iptv-org.github.io/')]).catch(() => false); }

  const local = (req, res) => isLocalReq(req) || (json(res, 403, { error: 'Das geht nur direkt am PC.' }), false);
  async function handle(req, res, u, email) {
    const p = u.pathname, P = req.method === 'POST';
    if (p === '/rec/ordner') {
      if (P) { const b = await readBody(req, 3000); if (!local(req, res)) return; try { if ('dir' in b) config.recDir = await checkDir(b.dir); if ('dateien' in b) config.recDateien = !!b.dateien; saveConfig(); } catch (e) { return json(res, 400, { error: e.message }); } }
      const da = await inTime(fs.promises.mkdir(R.base(), { recursive: true }).then(() => true), 2500, false), wo = R.base();
      return json(res, 200, { dir: wo, def: R.def, eigener: !!config.recDir, da, dateien: !!config.recDateien, laufwerke: await drives(), platz: await space(wo), zug, andere: R.list().filter(r => r.email === email && r.status === 'fertig' && path.dirname(R.dirOf(r)) !== wo).length });
    }
    if (p === '/rec/umzug' && P) { if (!local(req, res)) return; if (!zug.laeuft) move(email); return json(res, 200, { ok: true }); }
    if (p === '/film') return json(res, 200, { film: await film((u.searchParams.get('q') || '').slice(0, 120), (u.searchParams.get('y') || '').split(',').map(Number).filter(y => y > 1900 && y < 2100).slice(0, 4)) });
    if (p === '/titel') { const q = (u.searchParams.get('q') || '').trim().slice(0, 100), id = u.searchParams.get('id') || ''; return json(res, 200, plain(q).length > 1 ? await titelSuche(q, id).catch(() => ausWiki(q)) : { titel: null, andere: [] }); }
    if (p === '/filme' && P) { const b = await readBody(req, 60000), L = (Array.isArray(b.L) ? b.L : []).slice(0, 64).map(x => ({ q: String(x.q || '').slice(0, 120).trim(), y: (Array.isArray(x.y) ? x.y : []).map(Number).filter(y => y > 1900 && y < 2100).slice(0, 4) })).map(x => ({ ...x, key: plain(x.q) + '|' + x.y.join() })), ok = L.filter(x => plain(x.q).length > 1), F = await filme(ok); return json(res, 200, { L: L.map(x => { const i = ok.indexOf(x); return i < 0 ? null : F[i]; }) }); }
    if (p === '/diagnose' && P) { const b = await readBody(req, 30000), L = (Array.isArray(b.wege) ? b.wege : []).filter(x => /^\/(p\?u=|mk\?v=|srg\?urn=|tuner\?k=)/.test(x)).slice(0, 6), [n, ...w] = await Promise.all([online(), ...L.map(probe)]); return json(res, 200, { netz: n || w.some(x => /ok|langsam|zu|drm/.test(x)) || await online(), wege: w }); } // lieber zweimal fragen als falschen Alarm geben
    json(res, 404, { error: 'Nicht gefunden' });
  }
  const api = { ablegen, wd, handle: (req, res, u, email) => /^\/(rec\/(ordner|umzug)|filme?|titel|diagnose)$/.test(u.pathname) ? handle(req, res, u, email) : null, _score: score };
  return api;
};
