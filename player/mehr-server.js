// Zweite Erweiterung des IPTV-Player-Servers: Updates mit einem Klick, Serien-Autopilot,
// Weiterschauen auf allen Geräten und das Heimat-Paket (Nachrichten, Wetter). Wird von plus-server.js eingebunden.
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const crypto = require('crypto');

module.exports = ctx => {
  const { json, readBody, DATA_DIR, VERSION, getEpg, createRec, mediathek, parseFeed, isLocalReq } = ctx;
  const newId = () => crypto.randomBytes(8).toString('hex');
  const file = n => path.join(DATA_DIR, n);
  const loadJ = (n, d) => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch { return d; } };
  const saveJ = (n, d) => { const t = file(n) + '.tmp'; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, file(n)); };

  // ---------- Updates ----------
  const REPO = 'OpenWars2011/iptv-player';
  const API = process.env.IPTV_DATA && process.env.IPTV_UPDATE_API || `https://api.github.com/repos/${REPO}/releases/latest`; // Test-Adresse nur im Testbetrieb
  const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  const installed = fs.existsSync(path.join(__dirname, '.installiert')); // mit dem Setup eingerichtet?
  let upCache = null; const prog = { state: '', pct: 0, error: '' };
  async function latest(force) {
    if (upCache && !force && Date.now() - upCache.t < 3 * 3600e3) return upCache.d;
    const r = await fetch(API, { headers: { 'User-Agent': 'IPTV-Player', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json(), want = installed ? 'IPTV-Player-Setup.exe' : 'IPTV-Player.zip';
    const a = (j.assets || []).find(x => x.name === want), v = String(j.tag_name || '').replace(/^v/, '');
    const d = { latest: v, notes: String(j.body || '').slice(0, 4000), asset: a && /^sha256:[a-f0-9]{64}$/.test(a.digest || '') ? { url: a.browser_download_url, size: a.size, sha: a.digest.slice(7), name: a.name } : null };
    upCache = { t: Date.now(), d }; return d;
  }
  function unzip(buf) { // kleine ZIP-Datei in den Speicher auspacken
    let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
    if (e < 0) throw new Error('ZIP beschädigt');
    const out = []; let p = buf.readUInt32LE(e + 16);
    for (let n = buf.readUInt16LE(e + 10); n > 0; n--) {
      if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('ZIP beschädigt');
      const m = buf.readUInt16LE(p + 10), cs = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), off = buf.readUInt32LE(p + 42);
      const name = buf.toString('utf8', p + 46, p + 46 + nl).replace(/\\/g, '/');
      const s = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), raw = buf.subarray(s, s + cs);
      if (!name.endsWith('/')) out.push({ name, data: m === 0 ? raw : zlib.inflateRawSync(raw) });
      p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
    return out;
  }
  async function install() {
    const d = await latest(true);
    if (!d.asset || !newer(d.latest, VERSION)) throw new Error('Es gibt keine neuere Version.');
    prog.state = 'laden'; prog.pct = 0;
    const r = await fetch(d.asset.url, { headers: { 'User-Agent': 'IPTV-Player' }, signal: AbortSignal.timeout(15 * 60000) });
    if (!r.ok) throw new Error('Download fehlgeschlagen (HTTP ' + r.status + ')');
    const parts = []; let n = 0;
    for await (const c of r.body) { parts.push(c); n += c.length; prog.pct = Math.min(99, Math.round(n / d.asset.size * 100)); if (n > 300e6) throw new Error('Datei zu gross'); }
    const buf = Buffer.concat(parts);
    if (crypto.createHash('sha256').update(buf).digest('hex') !== d.asset.sha) throw new Error('Die Prüfsumme stimmt nicht. Es wurde nichts geändert.');
    prog.state = 'einbauen'; prog.pct = 100;
    const { spawn } = require('child_process');
    if (installed) { // das neue Setup ersetzt die Dateien, beendet diesen Server und startet ihn neu
      const f = path.join(os.tmpdir(), `IPTV-Player-Setup-${d.latest}.exe`); fs.writeFileSync(f, buf);
      spawn(f, ['/update', '/D=' + __dirname], { detached: true, stdio: 'ignore' }).unref();
      return;
    }
    // ZIP-Version: nur Programmdateien ersetzen, die alten vorher sichern. Konten und Aufnahmen bleiben unberührt.
    const files = unzip(buf).map(x => ({ ...x, name: x.name.replace(/^[^/]+\//, '') })).filter(x => /^[\w .-]+\.(js|css|html|bat|vbs|exe)$/i.test(x.name));
    if (!files.some(x => x.name === 'server.js') || !files.some(x => x.name === 'index.html')) throw new Error('Das Paket ist unvollständig.');
    const old = file('vorher-' + VERSION); fs.mkdirSync(old, { recursive: true });
    for (const x of files) { const t = path.join(__dirname, x.name); if (fs.existsSync(t)) fs.copyFileSync(t, path.join(old, x.name)); }
    for (const x of files) try { fs.writeFileSync(path.join(__dirname, x.name), x.data); } catch (e) { if (!/\.exe$/i.test(x.name)) { for (const y of fs.readdirSync(old)) try { fs.copyFileSync(path.join(old, y), path.join(__dirname, y)); } catch {} throw e; } } // laufende .exe: beim nächsten Mal
    spawn(process.execPath, [process.argv[1]], { detached: true, stdio: 'ignore', windowsHide: true, cwd: __dirname, env: { ...process.env, IPTV_WARTE: '1' } }).unref();
    setTimeout(() => process.exit(0), 600);
  }
  async function handleUpdate(req, res, u) {
    if (u.pathname === '/update/install' && req.method === 'POST') {
      if (!isLocalReq(req)) return json(res, 403, { error: 'Updates gehen nur direkt am PC.' });
      if (prog.state && prog.state !== 'fehler') return json(res, 200, { ok: true });
      Object.assign(prog, { state: 'laden', pct: 0, error: '' });
      install().catch(e => Object.assign(prog, { state: 'fehler', error: e.message }));
      return json(res, 200, { ok: true });
    }
    const base = { version: VERSION, local: isLocalReq(req), progress: prog };
    try { const d = await latest(u.searchParams.has('neu')); json(res, 200, { ...base, latest: d.latest, notes: d.notes, size: d.asset ? d.asset.size : 0, available: !!d.asset && newer(d.latest, VERSION) }); }
    catch (e) { json(res, 200, { ...base, available: false, error: e.message }); }
  }

  // ---------- Weiterschauen: Position in Aufnahmen und Mediathek, für alle Geräte ----------
  const weiter = loadJ('weiter.json', {}); let wT;
  const saveWeiter = () => { clearTimeout(wT); wT = setTimeout(() => saveJ('weiter.json', weiter), 1500); };
  const okVod = x => /^\/rec\/[a-f0-9]{16}\/index\.m3u8$|^https?:\/\/[^\s]+$/.test(x || '');
  const weiterList = email => Object.values(weiter[email] || {}).sort((a, b) => b.t - a.t);
  function weiterSet(email, b) {
    if (!okVod(b.url) || b.url.length > 1000) return false;
    const w = weiter[email] = weiter[email] || {}, pos = Math.max(0, +b.pos || 0), dur = Math.max(0, +b.dur || 0);
    if (b.weg || (dur && pos > dur * .95)) delete w[b.url];
    else w[b.url] = { url: b.url, name: String(b.name || '').slice(0, 200), from: String(b.from || '').slice(0, 120), logo: String(b.logo || '').slice(0, 500), pos: Math.round(pos), dur: Math.round(dur), t: Date.now(), dev: String(b.dev || '').slice(0, 20) };
    for (const x of weiterList(email).slice(40)) delete w[x.url];
    saveWeiter(); return true;
  }

  // ---------- Serien-Autopilot ----------
  const serien = loadJ('serien.json', []); const saveSerien = () => saveJ('serien.json', serien);
  const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\((\d+|teil)[^)]*\)|\b(folge|episode|staffel|teil)\s*\d+|s\d+\s*e\d+/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const same = (t, title) => { const a = norm(t), b = norm(title); return !!b && (a === b || (b.length > 3 && a.startsWith(b + ' ') && /[:–—-]/.test(String(t).slice(title.length, title.length + 4)))); };
  let serT = 0, serBusy = false;
  async function runSerien(only) {
    if (serBusy) { if (only) setTimeout(() => runSerien(only), 4000); return; } serBusy = true;
    const cache = {}, now = Date.now(); let dirty = false;
    try {
      for (const s of only ? [only] : [...serien]) {
        if (s.rec && s.cc && s.key) try {
          const d = cache[s.cc] || (cache[s.cc] = JSON.parse(await getEpg(s.cc))), p = d.prog[d.ids[s.key]] || [];
          s.next = null;
          for (const e of p) {
            if (e[1] < now + 5 * 60000 || !same(e[2], s.title)) continue;
            const fp = e[3] ? norm(e[3]) : String(Math.round(e[0] / 1800e3)); // gleiche Folge nicht doppelt aufnehmen
            if (!s.next) s.next = [e[0], e[3] || ''];
            if (s.done.includes(fp)) continue;
            const r = createRec(s.email, { path: s.path, name: s.name, logo: s.logo, title: s.title + (e[3] ? ' – ' + e[3] : ''), start: Math.max(now, e[0] - 60000), stop: e[1] + 5 * 60000, serie: s.id, reihe: s.title, sub: e[3] || '', desc: e[4] || '' });
            if (r.code === 200) { s.done.push(fp); s.done = s.done.slice(-300); s.err = ''; } else s.err = r.data.error;
            dirty = true;
          }
        } catch (e) { s.err = 'TV-Programm: ' + e.message; }
        if (s.vod) try {
          const m = await mediathek(s.title, '', 0);
          const hit = m.items.filter(x => (same(x.topic, s.title) || same(x.title, s.title)) && x.dur > 300).slice(0, 12);
          s.items = hit.map(x => ({ url: x.url, title: x.title, ch: x.ch, t: x.t, dur: x.dur, neu: x.t > s.seen && x.t > s.created - 864e5 })); dirty = true;
        } catch {}
      }
    } finally { serBusy = false; if (dirty || only) saveSerien(); }
  }
  setTimeout(() => runSerien().catch(() => {}), 45000).unref();
  serT = setInterval(() => runSerien().catch(() => {}), 20 * 60000); serT.unref();
  const pubS = s => ({ id: s.id, title: s.title, name: s.name, logo: s.logo, rec: s.rec, vod: s.vod, next: s.next, err: s.err, items: s.items || [], recorded: s.done.length });
  async function handleSerien(req, res, u, email) {
    const mine = serien.filter(s => s.email === email);
    if (u.pathname === '/serien' && req.method === 'GET') return json(res, 200, { items: mine.map(pubS) });
    if (u.pathname === '/serien' && req.method === 'POST') {
      const b = await readBody(req, 20000), title = String(b.title || '').trim().slice(0, 150);
      if (norm(title).length < 2) return json(res, 400, { error: 'Diese Sendung hat keinen passenden Titel.' });
      if (mine.length >= 60) return json(res, 409, { error: 'Mehr als 60 Serien gehen nicht.' });
      const canRec = !!b.rec && /^\/(p\?u=|mk\?v=|srg\?urn=)/.test(b.path || '') && /^([A-Z]{2}|INT)$/.test(b.cc || '');
      let s = mine.find(x => norm(x.title) === norm(title) && x.name === b.name);
      if (!s) serien.push(s = { id: newId(), email, title, name: String(b.name || '').slice(0, 120), done: [], created: Date.now(), seen: Date.now() });
      Object.assign(s, { logo: String(b.logo || '').slice(0, 500), path: b.path, cc: b.cc, key: String(b.key || '').slice(0, 100), rec: canRec, vod: !!b.vod });
      saveSerien(); await Promise.race([runSerien(s), new Promise(r => setTimeout(r, 12000))]);
      return json(res, 200, pubS(s));
    }
    const m = u.pathname.match(/^\/serien\/([a-f0-9]{16})\/(delete|gesehen)$/), s = m && mine.find(x => x.id === m[1]);
    if (!s || req.method !== 'POST') return json(res, 404, { error: 'Serie nicht gefunden' });
    if (m[2] === 'gesehen') { s.seen = Date.now(); (s.items || []).forEach(x => { x.neu = false; }); }
    else serien.splice(serien.indexOf(s), 1);
    saveSerien(); json(res, 200, { ok: true });
  }

  // ---------- Heimat-Paket: Schlagzeilen der Redaktionen (nur Titel und Link) und Wetter ----------
  const HEIMAT = { // Land: [Nachrichten, Quelle, Stadt, Breite, Länge]
    HU: ['https://telex.hu/rss', 'Telex', 'Budapest', 47.5, 19.04], DE: ['https://www.tagesschau.de/index~rss2.xml', 'tagesschau', 'Berlin', 52.52, 13.4],
    CH: ['https://www.srf.ch/news/bnf/rss/1890', 'SRF News', 'Zürich', 47.37, 8.54], AT: ['https://rss.orf.at/news.xml', 'ORF.at', 'Wien', 48.21, 16.37],
    IT: ['https://www.ansa.it/sito/ansait_rss.xml', 'ANSA', 'Rom', 41.9, 12.5], ES: ['https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada', 'El País', 'Madrid', 40.42, -3.7],
    PT: ['https://www.rtp.pt/noticias/rss', 'RTP', 'Lissabon', 38.72, -9.14], TR: ['https://www.trthaber.com/sondakika.rss', 'TRT Haber', 'Istanbul', 41.01, 28.98],
    HR: ['https://www.index.hr/rss', 'Index.hr', 'Zagreb', 45.81, 15.98], BA: ['https://www.klix.ba/rss', 'Klix', 'Sarajevo', 43.86, 18.41],
    RO: ['https://www.digi24.ro/rss', 'Digi24', 'Bukarest', 44.43, 26.1], UA: ['https://www.pravda.com.ua/rss/', 'Ukrajinska Prawda', 'Kiew', 50.45, 30.52],
    FR: ['https://www.francetvinfo.fr/titres.rss', 'franceinfo', 'Paris', 48.86, 2.35], GB: ['https://feeds.bbci.co.uk/news/rss.xml', 'BBC News', 'London', 51.51, -.13],
    PL: ['https://tvn24.pl/najnowsze.xml', 'TVN24', 'Warschau', 52.23, 21.01], CZ: ['https://ct24.ceskatelevize.cz/rss', 'ČT24', 'Prag', 50.08, 14.44],
    SK: ['https://spravy.pravda.sk/rss/xml/', 'Pravda', 'Bratislava', 48.15, 17.11], BG: ['https://www.dnevnik.bg/rss/', 'Dnevnik', 'Sofia', 42.7, 23.32],
    SI: ['https://www.24ur.com/rss', '24ur', 'Ljubljana', 46.06, 14.51], NL: ['https://feeds.nos.nl/nosnieuwsalgemeen', 'NOS', 'Amsterdam', 52.37, 4.9],
    MK: ['https://mkd.mk/feed', 'MKD.mk', 'Skopje', 42, 21.43], RS: ['', '', 'Belgrad', 44.79, 20.45], AL: ['', '', 'Tirana', 41.33, 19.82], XK: ['', '', 'Pristina', 42.66, 21.17],
    GR: ['', '', 'Athen', 37.98, 23.73], US: ['', '', 'New York', 40.71, -74.01], BR: ['', '', 'São Paulo', -23.55, -46.63],
  };
  const hCache = new Map();
  async function handleHeimat(req, res, u) {
    const cc = (u.searchParams.get('c') || '').toUpperCase(), h = HEIMAT[cc]; if (!h) return json(res, 200, { news: [], countries: Object.keys(HEIMAT) });
    const c = hCache.get(cc); if (c && Date.now() - c.t < 10 * 60000) return json(res, 200, c.d);
    const [news, w] = await Promise.all([
      h[0] ? fetch(h[0], { headers: { 'User-Agent': ctx.DEFAULT_UA, Accept: 'application/rss+xml, text/xml, */*' }, signal: AbortSignal.timeout(12000) }).then(r => r.ok ? r.text() : '').then(t => t ? parseFeed(t, cc) : []).catch(() => []) : [],
      fetch(`https://api.open-meteo.com/v1/forecast?latitude=${h[3]}&longitude=${h[4]}&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min&forecast_days=1&timezone=auto`, { signal: AbortSignal.timeout(8000) }).then(r => r.json()).catch(() => null),
    ]);
    const d = { source: h[1], city: h[2], countries: Object.keys(HEIMAT), news: news.slice(0, 14).map(x => ({ title: x.title, link: x.link, date: x.date, img: x.img || x.image || '' })),
      weather: w && w.current ? { temp: Math.round(w.current.temperature_2m), code: w.current.weather_code, day: !!w.current.is_day, max: Math.round(w.daily.temperature_2m_max[0]), min: Math.round(w.daily.temperature_2m_min[0]), tz: w.timezone } : null };
    if (d.news.length || d.weather) hCache.set(cc, { t: Date.now(), d });
    json(res, 200, d);
  }

  return {
    forget(a) { delete weiter[a]; saveWeiter(); for (let i = serien.length; i--;) if (serien[i].email === a) serien.splice(i, 1); saveSerien(); },
    weiterList, weiterSet,
    rename(a, b) { if (weiter[a]) { weiter[b] = weiter[a]; delete weiter[a]; saveWeiter(); } for (const s of serien) if (s.email === a) s.email = b; saveSerien(); },
    handle(req, res, u, email) {
      const p = u.pathname;
      if (p === '/update' || p === '/update/install') return handleUpdate(req, res, u);
      if (p === '/serien' || p.startsWith('/serien/')) return handleSerien(req, res, u, email);
      if (p === '/heimat') return handleHeimat(req, res, u);
      if (p === '/weiter') return req.method === 'GET' ? Promise.resolve(json(res, 200, { items: weiterList(email) })) : readBody(req, 5000).then(b => json(res, weiterSet(email, b) ? 200 : 400, { ok: true }));
      return null;
    },
  };
};
