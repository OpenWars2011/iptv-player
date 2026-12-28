// Kleiner lokaler Server: liefert die App aus und leitet Streams weiter (umgeht CORS,
// setzt User-Agent/Referer und schreibt HLS-Playlists so um, dass alles über den Proxy läuft).
// Start: node server.js  ->  http://localhost:8765
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Readable } = require('stream');

const PORT = Number(process.env.PORT) || 8765;
const VERSION = '2.7'; // auch in build/Setup.cs
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

// Relativ ("p?u=…" statt "/p?u=…"), damit Adressen ihren Pfad behalten – wichtig für den
// Fernseher, der alles unter /c/<Token>/ abruft.
function proxyUrl(abs, h) {
  return 'p?u=' + encodeURIComponent(abs) + (h ? '&h=' + encodeURIComponent(h) : '');
}

function rewritePlaylist(text, base, h) {
  return text.split(/\r?\n/).map(line => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith('#')) {
      // URI="..." in #EXT-X-KEY, #EXT-X-MEDIA, #EXT-X-MAP usw.
      return line.replace(/URI="([^"]+)"/g, (_, u) => {
        try { return 'URI="' + proxyUrl(new URL(u, base).href, h) + '"'; } catch { return _; }
      });
    }
    try { return proxyUrl(new URL(t, base).href, h); } catch { return line; }
  }).join('\n');
}

// Videos von NRK und SVT: die Auskunft des Senders nennt die echte Adresse, nur ohne Kopierschutz (siehe quellen.js)
const AUSKUNFT = /^https:\/\/(psapi\.nrk\.no\/playback\/manifest|api\.svt\.se\/video)\//, WIKI = /^https:\/\/(upload|commons)\.wikimedia\.org\//;
const quellenAdresse = require('./quellen.js')({ text: async u => { const r = await fetch(u, { headers: { 'User-Agent': DEFAULT_UA }, signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); } }).adresse;
async function handleProxy(req, res, q) {
  const target = q.get('u');
  const h = q.get('h') || '';
  if (AUSKUNFT.test(target || '')) {
    let echt = ''; try { echt = await quellenAdresse(target); } catch {}
    if (!echt || AUSKUNFT.test(echt)) { res.writeHead(403, { 'Access-Control-Allow-Origin': '*' }); return res.end('Der Sender gibt dieses Video hier nicht frei.'); }
    res.writeHead(302, { Location: proxyUrl(echt, ''), 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); return res.end();
  }
  if (!target || !/^https?:\/\//i.test(target)) { res.writeHead(400); return res.end('bad url'); }
  let extra = {};
  try { if (h) extra = JSON.parse(h); } catch {}
  const headers = { 'User-Agent': extra.ua || (WIKI.test(target) ? 'IPTV-Player/' + VERSION : DEFAULT_UA), 'Accept': '*/*' };
  if (extra.ref) { headers['Referer'] = extra.ref; try { headers['Origin'] = new URL(extra.ref).origin; } catch {} }
  if (req.headers.range) headers['Range'] = req.headers.range;

  let up;
  try {
    up = await upstream(target, headers, req);
    // Manche Server sperren Browser-Kennungen, lassen aber Player wie VLC durch
    if ((up.statusCode === 401 || up.statusCode === 403) && !extra.ua) {
      up.resume();
      up = await upstream(target, { ...headers, 'User-Agent': 'VLC/3.0.21 LibVLC/3.0.21' }, req);
    }
  } catch (e) {
    if (!res.headersSent) { res.writeHead(502, { 'Access-Control-Allow-Origin': '*' }); res.end('upstream error: ' + e.message); }
    return;
  }
  const ct = String(up.headers['content-type'] || '');
  const finalUrl = up.finalUrl;
  const isMedia = /^(video|audio)\//i.test(ct) && !/mpegurl/i.test(ct);
  const ok = up.statusCode >= 200 && up.statusCode < 300;

  // Playlist erkennen – am Inhalt, nicht nur an Endung/Content-Type
  if (ok && !isMedia && !req.headers.range) {
    const first = await firstChunk(up);
    const head = first ? first.toString('utf8', 0, Math.min(first.length, 64)).replace(/^﻿/, '').trimStart() : '';
    if (head.startsWith('#EXTM3U') && q.get('raw') !== '1') { // raw=1: Senderlisten unverändert durchreichen
      const chunks = [first];
      for await (const c of up) chunks.push(c);
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' });
      return res.end(rewritePlaylist(Buffer.concat(chunks).toString('utf8').replace(/^﻿/, ''), finalUrl, h));
    }
    sendStream(res, up, first);
    return;
  }
  sendStream(res, up, null);
}

function sendStream(res, up, first) {
  const out = { 'Access-Control-Allow-Origin': '*' };
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
    if (up.headers[k]) out[k] = up.headers[k];
  }
  res.writeHead(up.statusCode, out);
  if (first) res.write(first);
  if (up.readableEnded) return res.end();
  up.on('error', () => res.destroy()).pipe(res);
}

function firstChunk(stream) {
  return new Promise(resolve => {
    const done = c => { stream.pause(); stream.off('data', done); stream.off('end', end); resolve(c); };
    const end = () => { stream.off('data', done); resolve(null); };
    stream.on('data', done); stream.once('end', end);
  });
}

// Cookies pro Host merken (manche Streams setzen beim ersten Aufruf ein Session-Cookie)
const cookieJar = new Map();
function upstream(url, headers, clientReq, depth = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(e); }
    const lib = u.protocol === 'https:' ? https : http;
    const hdrs = { ...headers, 'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8', Connection: 'keep-alive' };
    const ck = cookieJar.get(u.host); if (ck) hdrs.Cookie = ck;
    const r = lib.request(u, { method: 'GET', headers: hdrs, rejectUnauthorized: false, timeout: 20000 }, resp => {
      const sc = resp.headers['set-cookie'];
      if (sc) {
        const jar = new Map((cookieJar.get(u.host) || '').split('; ').filter(Boolean).map(c => [c.split('=')[0], c]));
        for (const c of sc) { const kv = c.split(';')[0]; jar.set(kv.split('=')[0], kv); }
        cookieJar.set(u.host, [...jar.values()].join('; '));
      }
      if ([301, 302, 303, 307, 308].includes(resp.statusCode) && resp.headers.location && depth < 8) {
        resp.resume();
        return resolve(upstream(new URL(resp.headers.location, u).href, headers, clientReq, depth + 1));
      }
      resp.finalUrl = u.href;
      resolve(resp);
    });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', reject);
    clientReq.on('close', () => r.destroy());
    r.end();
  });
}

// ---------- Ungarische Staatssender (MTVA) über den offiziellen MediaKlikk-Player ----------
// Die Stream-Adressen enthalten ein kurzlebiges, an die eigene IP gebundenes Token. Deshalb wird
// bei jedem Einschalten eine frische Adresse beim Player abgeholt und über den Proxy abgespielt.
const MK_CHANNELS = new Set(['mtv1live', 'mtv2live', 'mtv4live', 'mtv4plus', 'mtv5live', 'dunalive', 'dunaworldlive']);
const mkCache = new Map(); // video -> { url, time }
const MK_REF = JSON.stringify({ ref: 'https://player.mediaklikk.hu/' });
// Folgen aus der Mediathek: Die Seite der Folge nennt einen Schlüssel, mit dem der offizielle Player die Adresse herausgibt
const MK_VOD = /^\/(?:[\w-]+\/){0,3}video\/[\w/-]{5,200}$/;
async function mkVideo(v) {
  if (!v.startsWith('/')) return v; const h = await (await fetch('https://mediaklikk.hu' + v, { headers: { 'User-Agent': DEFAULT_UA }, signal: AbortSignal.timeout(12000) })).text(), m = h.match(/"token"\s*:\s*"([\w%+/=-]+)"/);
  if (!m) throw new Error('kein Video auf der Seite'); return m[1];
}
async function mkUrl(v) {
  let c = mkCache.get(v);
  if (!c || Date.now() - c.time > 90 * 1000) {
    const id = await mkVideo(v);
    const ask = ms => fetch(`https://player.mediaklikk.hu/playernew/player.php?video=${id}&noflash=yes`, {
      headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://mediaklikk.hu/' }, signal: AbortSignal.timeout(ms) }).then(r => r.text());
    const page = await ask(4000).catch(() => ask(10000)); // antwortet manchmal erst beim zweiten Mal
    const m = page.match(/"file"\s*:\s*"([^"]+\.m3u8[^"]*)"/);
    if (!m) throw new Error('keine Stream-Adresse gefunden');
    let url = m[1].replace(/\\\//g, '/');
    if (url.startsWith('//')) url = 'https:' + url;
    c = { url, time: Date.now() };
    mkCache.set(v, c);
  }
  return c.url;
}
// Spielt eine Folge an diesem Standort? Nur nachsehen, nichts umgehen.
async function mkProbe(v) { if (!MK_VOD.test(v)) return true; const r = await fetch(await mkUrl(v), { headers: { 'User-Agent': DEFAULT_UA, Referer: 'https://player.mediaklikk.hu/' }, signal: AbortSignal.timeout(8000) }); r.body?.cancel().catch(() => {}); return ![403, 451].includes(r.status); }
async function handleMediaKlikk(req, res, v) {
  if (!MK_CHANNELS.has(v) && !MK_VOD.test(v)) { res.writeHead(404); return res.end('unbekannter Sender'); }
  res.writeHead(302, { Location: proxyUrl(await mkUrl(v), MK_REF), 'Cache-Control': 'no-store' });
  res.end();
}

// ---------- Sportergebnisse (öffentliche ESPN-Schnittstelle, kurz zwischengespeichert) ----------
const sportCache = new Map();
async function handleSportApi(req, res, q) {
  const league = q.get('l') || '', kind = q.get('k') === 'standings' ? 'standings' : 'scoreboard';
  const dates = (q.get('d') || '').replace(/[^0-9-]/g, '').slice(0, 17);
  if (!/^(soccer|hockey|basketball|football|racing|tennis|baseball|golf|mma|rugby|rugby-league|australian-football|lacrosse|volleyball|cricket)\/[a-z0-9._-]+$/.test(league)) return json(res, 400, { error: 'Ungültige Liga' });
  const url = kind === 'standings'
    ? `https://site.api.espn.com/apis/v2/sports/${league}/standings`
    : `https://site.api.espn.com/apis/site/v2/sports/${league}/scoreboard${dates ? '?dates=' + dates : ''}`;
  const c = sportCache.get(url);
  const ttl = kind === 'standings' ? 10 * 60000 : 20000;
  if (c && Date.now() - c.time < ttl) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); return res.end(c.body); }
  const r = await fetch(url, { headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  const body = await r.text();
  if (r.ok) sportCache.set(url, { time: Date.now(), body });
  res.writeHead(r.ok ? 200 : 502, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(r.ok ? body : '{"events":[]}');
}

// ---------- Alle Ligen einer Sportart für einen Tag (ESPN) ----------
const ESPN = 'https://site.api.espn.com/apis/site/v2';
const ALL_SPORTS = ['darts', 'soccer', 'hockey', 'basketball', 'football', 'baseball', 'rugby', 'rugby-league', 'racing', 'golf', 'tennis', 'mma', 'volleyball', 'lacrosse', 'australian-football'];
// Ligen, die in der Gesamtabfrage fehlen können, aber wichtig sind
const EXTRA_LEAGUES = { soccer: ['sui.1', 'aut.1', 'uefa.champions', 'uefa.europa', 'uefa.europa.conf', 'ger.1', 'ger.2', 'eng.1', 'esp.1', 'ita.1', 'fra.1', 'ned.1', 'por.1', 'tur.1', 'sco.1', 'bel.1', 'den.1', 'swe.1', 'nor.1', 'gre.1'] };
const leagueDir = new Map(); // sport -> { time, list }
async function espnJson(url, ttl) {
  const c = sportCache.get(url);
  if (c && Date.now() - c.time < ttl) return JSON.parse(c.body);
  const r = await fetch(url, { headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  const body = await r.text();
  if (!r.ok) throw new Error('HTTP ' + r.status);
  sportCache.set(url, { time: Date.now(), body });
  return JSON.parse(body);
}
async function leaguesOf(sport) {
  const c = leagueDir.get(sport);
  if (c && Date.now() - c.time < 24 * 3600e3) return c.list;
  const j = await espnJson(`${ESPN}/leagues/dropdown?sport=${sport}&limit=300`, 24 * 3600e3).catch(() => ({ leagues: [] }));
  const list = (j.leagues || []).filter(l => l.slug).map(l => ({ id: String(l.id), slug: l.slug, name: l.name || l.shortName || l.slug, logo: (l.logos && l.logos[0] && l.logos[0].href) || '' }));
  leagueDir.set(sport, { time: Date.now(), list });
  return list;
}
async function mapLimit(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]).catch(() => null); } }));
  return out;
}
// ---------- OpenLigaDB (frei, von der Community gepflegt): Regionalligen, deutsches Eishockey, CHL, Darts ----------
const OLDB = {
  soccer: [['bl3', '3. Liga'], ['rln', 'Regionalliga Nord'], ['rlno', 'Regionalliga Nordost'], ['regio-bayern', 'Regionalliga Bayern'],
           ['nofvon', 'NOFV-Oberliga Nord'], ['nofvos', 'NOFV-Oberliga Süd'], ['OL1', 'Oberliga Niederrhein'], ['thüli-26', 'Thüringenliga'],
           ['ffb1', 'Frauen-Bundesliga'], ['ffb2', '2. Frauen-Bundesliga'], ['rlw-frauen', 'Regionalliga West (Frauen)']],
  hockey: [['CHL', 'Champions Hockey League'], ['del', 'DEL'], ['DEL2', 'DEL2'], ['OLN', 'Oberliga Nord']],
  darts:  [['PDCWM', 'PDC Darts-WM'], ['darts-wm-26', 'Darts-WM'], ['PDCWGP', 'World Grand Prix'], ['wgp26', 'World Grand Prix'], ['PDCWMP', 'World Matchplay'],
           ['PDCWOMA', 'World Masters'], ['PDCUKO', 'UK Open'], ['PDCWC', 'World Cup of Darts'], ['PDCWSDF', 'World Series Finals'],
           ['PDCSDT', 'Swiss Darts Trophy'], ['PDCHDT', 'Hungarian Darts Trophy'], ['PDCADO', 'Austrian Darts Open'], ['gdgr', 'German Darts Grand Prix'],
           ['PDCEDGP', 'European Darts Grand Prix'], ['PDCEDO', 'European Darts Open'], ['PDCIDO', 'International Darts Open'], ['PDCBSDO', 'Baltic Sea Darts Open'],
           ['PDCSDO', 'Slovak Darts Open'], ['PDCCDO', 'Czech Darts Open'], ['PDCFDT', 'Flanders Darts Trophy'], ['ETBDO', 'Belgian Darts Open'], ['EUPDO', 'Poland Darts Open']],
};
function oldbToEspn(m, isDarts) {
  const start = Date.parse(m.matchDateTimeUTC || m.matchDateTime);
  const fin = !!m.matchIsFinished;
  const res = (m.matchResults || []).slice().sort((a, b) => (b.resultOrderID || b.resultTypeID) - (a.resultOrderID || a.resultTypeID))[0];
  const goals = m.goals || [];
  const last = goals[goals.length - 1];
  const s1 = res ? res.pointsTeam1 : last ? last.scoreTeam1 : (fin ? 0 : null), s2 = res ? res.pointsTeam2 : last ? last.scoreTeam2 : (fin ? 0 : null);
  const running = !fin && Date.now() > start && Date.now() - start < (isDarts ? 2 : 3) * 3600e3;
  const state = fin ? 'post' : running ? 'in' : 'pre';
  const team = (t, side) => ({ homeAway: side, score: s1 == null ? '' : String(side === 'home' ? s1 : s2),
    winner: fin && s1 != null ? (side === 'home' ? s1 > s2 : s2 > s1) : undefined,
    team: { id: side, shortDisplayName: t.shortName || t.teamName, displayName: t.teamName, logo: t.teamIconUrl || '' } });
  let prev1 = 0;
  const details = goals.map(g => { const home = g.scoreTeam1 > prev1; prev1 = g.scoreTeam1;
    return { scoringPlay: true, ownGoal: !!g.isOwnGoal, penaltyKick: !!g.isPenalty, clock: { displayValue: g.matchMinute != null ? g.matchMinute + "'" : '' },
             athletesInvolved: g.goalGetterName ? [{ displayName: g.goalGetterName }] : [], team: { id: home ? 'home' : 'away' } }; });
  return { id: 'oldb-' + m.matchID, date: new Date(start).toISOString(), name: m.team1.teamName + ' – ' + m.team2.teamName,
    status: { displayClock: running ? 'läuft' : '', type: { state, completed: fin, name: fin ? 'STATUS_FINAL' : '', shortDetail: running ? 'LIVE' : '' } },
    competitions: [{ competitors: [team(m.team1, 'home'), team(m.team2, 'away')], details, venue: m.location && m.location.locationCity ? { fullName: m.location.locationCity } : undefined,
      type: m.group && m.group.groupName ? { text: m.group.groupName, abbreviation: m.group.groupName } : undefined }] };
}
async function oldbDay(sport, dates) {
  const list = OLDB[sport] || [];
  const dayStart = Date.UTC(+dates.slice(0, 4), +dates.slice(4, 6) - 1, +dates.slice(6, 8)) - 2 * 3600e3; // lokaler Tag (MEZ/MESZ grob)
  const results = await mapLimit(list, 5, ([sc]) => espnJson(`https://api.openligadb.de/getmatchdata/${encodeURIComponent(sc)}/2026`, 5 * 60000));
  const out = [], seen = new Set();
  list.forEach(([sc, name], k) => {
    const arr = Array.isArray(results[k]) ? results[k] : [];
    const ev = arr.filter(m => { const t = Date.parse(m.matchDateTimeUTC || m.matchDateTime); return t >= dayStart && t < dayStart + 864e5; })
                  .filter(m => { const key = m.team1.teamName + '|' + m.team2.teamName + '|' + (m.matchDateTimeUTC || '').slice(0, 13); if (seen.has(key)) return false; seen.add(key); return true; })
                  .map(m => oldbToEspn(m, sport === 'darts'));
    if (ev.length) out.push({ slug: 'oldb-' + sc, name, logo: (arr[0] && arr[0].leagueIcon) || '', events: ev, src: 'OpenLigaDB' });
  });
  return out;
}

async function handleSportAll(req, res, q) {
  const sport = q.get('s') || '';
  const dates = (q.get('d') || '').replace(/[^0-9]/g, '').slice(0, 8);
  if (!ALL_SPORTS.includes(sport) || dates.length !== 8) return json(res, 400, { error: 'Ungültig' });
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const ttl = dates === today ? 20000 : 10 * 60000;
  if (sport === 'darts') return json(res, 200, { sport, leagues: await oldbDay('darts', dates) });
  const dir = await leaguesOf(sport);
  const byId = new Map(dir.map(l => [l.id, l])), bySlug = new Map(dir.map(l => [l.slug, l]));
  const groups = new Map(); // slug -> { league, events }
  const seen = new Set();
  const add = (league, events) => {
    for (const e of events || []) {
      if (seen.has(e.id)) continue; seen.add(e.id);
      const key = league.slug;
      if (!groups.has(key)) groups.set(key, { slug: league.slug, name: league.name, logo: league.logo, events: [] });
      groups.get(key).events.push(e);
    }
  };
  if (sport === 'soccer') {
    // Eine Sammelabfrage für alle Fussball-Ligen …
    const all = await espnJson(`${ESPN}/sports/soccer/all/scoreboard?dates=${dates}&limit=1000`, ttl).catch(() => ({ events: [] }));
    for (const e of all.events || []) {
      const m = (e.uid || '').match(/l:(\d+)/); const l = (m && byId.get(m[1])) || { slug: 'other-' + (m ? m[1] : '0'), name: (e.season && e.season.slug) || 'Weitere', logo: '' };
      add(l, [e]);
    }
    // … plus wichtige Ligen, die dort fehlen können (z.B. Super League)
    const extra = await mapLimit(EXTRA_LEAGUES.soccer, 6, slug => espnJson(`${ESPN}/sports/soccer/${slug}/scoreboard?dates=${dates}`, ttl));
    EXTRA_LEAGUES.soccer.forEach((slug, k) => { const j = extra[k]; if (!j) return; const lg = j.leagues && j.leagues[0];
      add(bySlug.get(slug) || { slug, name: (lg && lg.name) || slug, logo: (lg && lg.logos && lg.logos[0] && lg.logos[0].href) || '' }, j.events); });
  } else {
    const list = dir.length ? dir : [];
    const results = await mapLimit(list, 6, l => espnJson(`${ESPN}/sports/${sport}/${l.slug}/scoreboard?dates=${dates}`, ttl));
    list.forEach((l, k) => { const j = results[k]; if (j) add(l, j.events); });
  }
  const extra = OLDB[sport] ? await oldbDay(sport, dates).catch(() => []) : [];
  json(res, 200, { sport, leagues: [...groups.values(), ...extra] });
}

// ---------- Sender-Check: prüft im Hintergrund, ob ein Stream gerade antwortet ----------
const CHECK_FILE = path.join(process.env.IPTV_DATA || path.join(__dirname, 'data'), 'check.json');
const CHECK_TTL = 6 * 3600e3;
const checkResults = (() => { try { return JSON.parse(fs.readFileSync(CHECK_FILE, 'utf8')); } catch { return {}; } })(); // url -> { ok, t }
const checkQueue = []; const queued = new Set(); let checkRunning = 0, checkDirty = 0;
function checkOne(item) {
  return new Promise(resolve => {
    const fakeReq = new (require('events').EventEmitter)();
    const headers = { 'User-Agent': item.ua || DEFAULT_UA, Accept: '*/*' };
    if (item.ref) headers.Referer = item.ref;
    const timer = setTimeout(() => { fakeReq.emit('close'); resolve(false); }, 10000);
    upstream(item.url, headers, fakeReq).then(up => {
      up.on('error', () => {});
      const ct = String(up.headers['content-type'] || '');
      if (up.statusCode !== 200) { up.resume(); clearTimeout(timer); fakeReq.emit('close'); return resolve(false); }
      firstChunk(up).then(c => {
        clearTimeout(timer); fakeReq.emit('close');
        const head = c ? c.toString('utf8', 0, 64).replace(/^﻿/, '').trimStart() : '';
        resolve(head.startsWith('#EXTM3U') || /^(video|audio)\/|mpegurl|octet-stream|mp2t/i.test(ct));
      });
    }).catch(() => { clearTimeout(timer); resolve(false); });
  });
}
function pumpChecks() {
  while (checkRunning < 10 && checkQueue.length) {
    const item = checkQueue.shift();
    checkRunning++;
    const t0 = Date.now();
    checkOne(item).then(ok => {
      noteCheck(item.url, ok, Date.now() - t0);
      queued.delete(item.url); checkRunning--;
      if (++checkDirty >= 25 || (!checkQueue.length && !checkRunning)) { checkDirty = 0; try { saveJson(CHECK_FILE, checkResults); } catch {} }
      pumpChecks();
    });
  }
}
// Ampel: Ergebnis merken, dazu die letzten 8 Ergebnisse (h) und die Antwortzeit (ms)
function noteCheck(url, ok, ms) { const o = checkResults[url] || {}; checkResults[url] = { ok, t: Date.now(), ms: Math.round(ms), h: ((o.h || '') + (ok ? '1' : '0')).slice(-8) }; }
const isWeak = r => r.ok && (r.ms > 5000 || (r.h || '').split('0').length - 1 >= 2);
async function handleCheck(req, res) {
  let b; try { b = await readBody(req, 2e6); } catch { return json(res, 400, { error: 'Ungültig' }); }
  const items = (Array.isArray(b.items) ? b.items : []).filter(i => i && typeof i.url === 'string' && /^https?:\/\//.test(i.url)).slice(0, 5000);
  if (Array.isArray(b.erlebt)) { for (const x of b.erlebt.slice(0, 20)) if (x && /^https?:\/\//.test(x.url || '')) noteCheck(x.url, !!x.ok, +x.ms || 0); } // beim Ansehen gemerkt
  const out = {}, weak = []; let pending = 0;
  for (const i of items) {
    const r = checkResults[i.url];
    if (r && Date.now() - r.t < CHECK_TTL && !b.force) { out[i.url] = r.ok; if (isWeak(r)) weak.push(i.url); continue; }
    pending++;
    if (b.peek) continue;
    if (!queued.has(i.url)) { queued.add(i.url); checkQueue.push({ url: i.url, ua: String(i.ua || ''), ref: String(i.ref || '') }); }
  }
  pumpChecks();
  json(res, 200, { results: out, weak, pending, queue: checkQueue.length + checkRunning });
}

// ---------- Sport-News (RSS-Feeds der Redaktionen, nur Schlagzeile + Anriss + Link zum Original) ----------
const NEWS_SOURCES = {
  srf:      { name: 'SRF Sport',      region: 'CH', url: 'https://www.srf.ch/sport/bnf/rss/718' },
  '20min':  { name: '20 Minuten',     region: 'CH', url: 'https://partner-feeds.20min.ch/rss/20minuten/sport' },
  nzz:      { name: 'NZZ',            region: 'CH', url: 'https://www.nzz.ch/sport.rss' },
  watson:   { name: 'watson',         region: 'CH', url: 'https://www.watson.ch/api/2.0/rss/index.xml?tag=Sport' },
  kicker:   { name: 'kicker',         region: 'DE', url: 'https://newsfeed.kicker.de/news/aktuell' },
  sportschau:{ name: 'Sportschau',    region: 'DE', url: 'https://www.sportschau.de/index~rss2.xml' },
  spiegel:  { name: 'Spiegel Sport',  region: 'DE', url: 'https://www.spiegel.de/sport/index.rss' },
  sz:       { name: 'Süddeutsche',    region: 'DE', url: 'https://rss.sueddeutsche.de/rss/Sport' },
  index:    { name: 'Index Sport',    region: 'HU', url: 'https://index.hu/sport/rss/' },
  hvg:      { name: 'HVG Sport',      region: 'HU', url: 'https://hvg.hu/rss/sport' },
  origo:    { name: 'Origo Sport',    region: 'HU', url: 'https://www.origo.hu/contentpartner/rss/sport/origo.xml' },
  bbc:      { name: 'BBC Sport',      region: 'INT', url: 'https://feeds.bbci.co.uk/sport/rss.xml' },
  espn:     { name: 'ESPN',           region: 'INT', url: 'https://www.espn.com/espn/rss/news' },
  marca:    { name: 'Marca',          region: 'INT', url: 'https://www.marca.com/rss/portada.xml' },
  sky:      { name: 'Sky Sports',     region: 'INT', url: 'https://www.skysports.com/rss/12040' },
  guardian: { name: 'The Guardian',   region: 'INT', url: 'https://www.theguardian.com/uk/sport/rss' },
  corriere: { name: 'Corriere dello Sport', region: 'INT', url: 'https://www.corrieredellosport.it/rss/calcio' },
  as:       { name: 'AS',             region: 'INT', url: 'https://feeds.as.com/mrss-s/pages/as/site/as.com/portada/' },
};
const newsCache = new Map();
function stripTags(s) { return xmlDecode(String(s || '')).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); }
function parseFeed(xml, srcId) {
  const items = [];
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/g) || [];
  for (const b of blocks.slice(0, 40)) {
    const tag = n => { const m = b.match(new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)<\\/${n}>`)); return m ? m[1] : ''; };
    const title = stripTags(tag('title'));
    let link = stripTags(tag('link'));
    if (!link) { const m = b.match(/<link\b[^>]*href="([^"]+)"/); if (m) link = xmlDecode(m[1]); }
    if (!title || !/^https?:\/\//.test(link)) continue;
    const descRaw = tag('description') || tag('summary') || tag('content:encoded') || tag('content');
    let img = (b.match(/<enclosure\b[^>]*url="([^"]+)"[^>]*type="image/) || b.match(/<enclosure\b[^>]*type="image[^"]*"[^>]*url="([^"]+)"/) ||
               b.match(/<media:content\b[^>]*url="([^"]+)"/) || b.match(/<media:thumbnail\b[^>]*url="([^"]+)"/) ||
               xmlDecode(descRaw).match(/<img\b[^>]*src="([^"]+)"/) || [])[1] || '';
    img = xmlDecode(img);
    let text = stripTags(descRaw);
    if (text.length > 220) text = text.slice(0, 217).replace(/\s\S*$/, '') + ' …';
    const date = Date.parse(stripTags(tag('pubDate') || tag('dc:date') || tag('updated') || tag('published'))) || 0;
    items.push({ title, link, text, img: /^https?:\/\//.test(img) ? img : '', date, src: srcId });
  }
  return items;
}
async function getNews(id) {
  const s = NEWS_SOURCES[id];
  const c = newsCache.get(id);
  if (c && Date.now() - c.time < 10 * 60000) return c.items;
  try {
    const r = await fetch(s.url, { headers: { 'User-Agent': DEFAULT_UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(12000) });
    const items = r.ok ? parseFeed(await r.text(), id) : [];
    newsCache.set(id, { time: Date.now(), items });
    return items;
  } catch { return c ? c.items : []; }
}
async function handleNews(req, res, q) {
  const want = (q.get('src') || '').split(',').filter(id => NEWS_SOURCES[id]);
  const ids = want.length ? want : Object.keys(NEWS_SOURCES);
  const lists = await Promise.all(ids.map(getNews));
  const items = lists.flat().sort((a, b) => b.date - a.date);
  json(res, 200, { sources: Object.entries(NEWS_SOURCES).map(([id, s]) => ({ id, name: s.name, region: s.region })), items });
}

// ---------- Schweizer SRG-Sender (SRF, RTS, RSI, RTR) über die offizielle SRG-Schnittstelle ----------
// Nur Streams OHNE Kopierschutz (DRM) werden angeboten – SRF 1/zwei, RTS 1/2, LA 1/2 sind DRM-geschützt
// und laufen nur in Play SRF/RTS/RSI. Frei sind z.B. RTS Info, Couleur 3 und alle SRG-Radios.
const SRG_IL = 'https://il.srgssr.ch/integrationlayer/2.0';
let srgListCache = null;
async function srgFreeResource(urn) {
  const mc = await (await fetch(`${SRG_IL}/mediaComposition/byUrn/${encodeURIComponent(urn)}.json`, { signal: AbortSignal.timeout(15000) })).json();
  const ch = (mc.chapterList || []).find(c => c.urn === urn) || (mc.chapterList || [])[0];
  const res = ((ch && ch.resourceList) || []).filter(r => !r.drmList || !r.drmList.length);
  return res.find(r => /HLS/i.test(r.streaming || '')) || res.find(r => /HTTP/i.test(r.streaming || '')) || null;
}
async function srgList() {
  if (srgListCache && Date.now() - srgListCache.time < 6 * 3600 * 1000) return srgListCache.data;
  const out = [];
  for (const bu of ['srf', 'rts', 'rsi', 'rtr']) {
    for (const kind of ['video', 'audio']) {
      let l; try { l = await (await fetch(`${SRG_IL}/${bu}/mediaList/${kind}/livestreams`, { signal: AbortSignal.timeout(15000) })).json(); } catch { continue; }
      for (const m of l.mediaList || []) {
        try { if (!(await srgFreeResource(m.urn))) continue; } catch { continue; }
        const title = (m.channel && m.channel.title) || m.title.replace(/^Livestream für /, '').replace(/ en direct$| - live$| Live$/i, '');
        out.push({ urn: m.urn, name: kind === 'audio' && !/radio|rete|rts/i.test(title) ? 'Radio ' + title : title, kind, bu: bu.toUpperCase(),
                   logo: (m.channel && m.channel.imageUrl) || m.imageUrl || '' });
      }
    }
  }
  srgListCache = { time: Date.now(), data: out };
  return out;
}
const SRG_URN = /^urn:(srf|rts|rsi|rtr|swi):(video|audio):[\w-]+$/;
async function srgUrl(urn) {
  const r = await srgFreeResource(urn);
  if (!r) return null; // kopiergeschützt
  let url = r.url;
  if (r.tokenType === 'AKAMAI') {
    const acl = new URL(url).pathname.split('/').slice(0, -1).join('/') + '/*';
    const tk = await (await fetch(`https://tp.srgssr.ch/akahd/token?acl=${encodeURIComponent(acl)}`, { signal: AbortSignal.timeout(10000) })).json();
    url += (url.includes('?') ? '&' : '?') + tk.token.authparams;
  }
  return url;
}
async function handleSrg(req, res, urn) {
  if (!SRG_URN.test(urn)) { res.writeHead(400); return res.end('ungültig'); }
  const url = await srgUrl(urn);
  if (!url) { res.writeHead(403); return res.end('Dieser Sender ist kopiergeschützt (DRM) und läuft nur in der offiziellen App.'); }
  res.writeHead(302, { Location: proxyUrl(url, ''), 'Cache-Control': 'no-store' });
  res.end();
}

// ---------- EPG (TV-Programm): Quellen und Auswertung stehen in epg.js (eigener Thread) ----------
const { xmlDecode } = require('./epg.js');
const EPG_TTL = 3 * 3600 * 1000;
const epgCache = new Map(); // code -> { time, promise }
let epgWorker = null, epgSeq = 0; const epgJobs = new Map();
function askEpg(code, override) {
  if (!epgWorker) {
    const { Worker } = require('worker_threads');
    epgWorker = new Worker(path.join(__dirname, 'epg.js'));
    epgWorker.on('message', m => { const j = epgJobs.get(m.id); epgJobs.delete(m.id); if (j) m.error ? j.no(new Error(m.error)) : j.ok(m); });
    const lost = e => { epgWorker = null; for (const j of epgJobs.values()) j.no(e instanceof Error ? e : new Error('EPG-Thread beendet')); epgJobs.clear(); };
    epgWorker.on('error', lost); epgWorker.on('exit', lost); epgWorker.unref();
  }
  return new Promise((ok, no) => { const id = ++epgSeq; epgJobs.set(id, { ok, no }); epgWorker.postMessage({ id, code, override }); });
}
const epgFile = code => path.join(DATA_DIR, 'epg', code + '-3.json');
function getEpg(code, override) {
  const c = epgCache.get(code);
  if (c && Date.now() - c.time < EPG_TTL) return c.promise;
  const load = askEpg(code, override).then(r => {
    // Waren viele Quellen nicht erreichbar, in ein paar Minuten noch einmal versuchen
    if (!r.n || r.failed > 2) { const x = epgCache.get(code); if (x) x.time = Date.now() - EPG_TTL + (r.n ? 10 : 2) * 60000; }
    if (r.n && !override) { try { fs.mkdirSync(path.dirname(epgFile(code)), { recursive: true }); fs.writeFile(epgFile(code), r.json, () => {}); } catch {} }
    return r;
  });
  // Von der letzten Sitzung gespeichertes Programm (bis 12 Stunden alt) sofort zeigen, das neue lädt im Hintergrund
  let saved = null;
  if (!override && !c) { try { if (Date.now() - fs.statSync(epgFile(code)).mtimeMs < 12 * 3600e3) saved = fs.readFileSync(epgFile(code), 'utf8'); } catch {} }
  if (saved) {
    const entry = { time: Date.now(), promise: Promise.resolve(saved) }; epgCache.set(code, entry);
    load.then(r => { if (r.n) entry.promise = Promise.resolve(r.json); }).catch(() => {});
    return entry.promise;
  }
  const promise = load.then(r => r.n || !c ? r.json : c.promise);
  epgCache.set(code, { time: Date.now(), promise });
  promise.catch(() => epgCache.delete(code));
  return promise;
}

async function handleEpg(req, res, q) {
  const code = (q.get('c') || '').toUpperCase();
  if (code === 'MINE') { // eigene Programm-Quellen des angemeldeten Kontos
    const email = currentUser(req), urls = (users[email] && users[email].epg) || [];
    const data = urls.length ? await getEpg('MINE:' + email + ':' + urls.join('|'), urls) : '{"ids":{},"prog":{}}';
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(data);
  }
  if (!/^([A-Z]{2}|INT)$/.test(code)) { res.writeHead(404, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); return res.end('{}'); }
  const json = await getEpg(code);
  const gz = /gzip/.test(req.headers['accept-encoding'] || '');
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', ...(gz ? { 'Content-Encoding': 'gzip' } : {}) });
  res.end(gz ? zlib.gzipSync(json) : json);
}

// ---------- Konten: Registrierung & Login mit E-Mail und Passwort ----------
// Passwörter werden nie im Klartext gespeichert (scrypt mit Salt). Daten liegen in ./data/
const crypto = require('crypto');
const DATA_DIR = process.env.IPTV_DATA || path.join(__dirname, 'data'); // IPTV_DATA: eigener Datenordner für Tests
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');
const SESSION_DAYS = 30;
fs.mkdirSync(DATA_DIR, { recursive: true });
const loadJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const saveJson = (f, d) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(d, null, 1)); fs.renameSync(tmp, f); };
const users = loadJson(USERS_FILE);       // email -> { salt, hash, created, favs, custom }
const sessions = loadJson(SESSIONS_FILE); // token -> { email, exp }

function hashPassword(pw, salt) { return crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex'); }
function checkPassword(user, pw) {
  const a = Buffer.from(hashPassword(pw, user.salt), 'hex'), b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function getCookie(req, name) {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}
function currentUser(req) {
  const t = getCookie(req, 'sid');
  const s = t && sessions[t];
  if (!s) return null;
  if (s.exp < Date.now() || !users[s.email]) { delete sessions[t]; saveJson(SESSIONS_FILE, sessions); return null; }
  return s.email;
}
function startSession(res, email, days = SESSION_DAYS, name) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions[token] = { email, exp: Date.now() + days * 864e5, ...(name ? { name } : {}) };
  for (const [k, s] of Object.entries(sessions)) if (s.exp < Date.now()) delete sessions[k];
  saveJson(SESSIONS_FILE, sessions);
  res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${days * 86400}`);
}
function readBody(req, limit = 200000) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', c => { d += c; if (d.length > limit) { reject(new Error('zu groß')); req.destroy(); } });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(e); } });
  });
}
function isLocalReq(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}
function json(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); }

// ---------- Tessera ID: ein Login für Aktienkompass, WerkSuite und den IPTV Player ----------
// Anmeldung über OAuth 2.0 mit PKCE. Nur am PC selbst (localhost), weil Tessera ID nur dorthin zurückleiten darf.
const TESSERA_URL = () => (process.env.TESSERA_URL || config.tesseraUrl || 'https://www.aktienkompass.app').replace(/\/+$/, '');
const TESSERA_CLIENT = 'iptv-player';
const tesseraPending = new Map();   // state -> { verifier, redirect, exp }
const tesseraLinks = new Map();     // id -> { email, sub, exp }: Tessera ID mit bestehendem Konto verbinden
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const loopbackHost = (h) => /^(localhost|127\.0\.0\.1):\d{1,5}$/.test(h || '');
function tesseraClean() { const now = Date.now(); for (const m of [tesseraPending, tesseraLinks]) for (const [k, v] of m) if (v.exp < now) m.delete(k); }
function tesseraPage(res, code, title, text) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  const esc = (t) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  res.end(`<!doctype html><html lang="de"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1115;color:#e6e8ec;font:15px/1.5 system-ui,Segoe UI,sans-serif;padding:24px">
<div style="max-width:380px;background:#171a21;border:1px solid #2a2f3a;border-radius:14px;padding:26px"><h1 style="font-size:20px;margin:0 0 8px">${esc(title)}</h1>
<p style="color:#8b93a3;margin:0 0 18px">${esc(text)}</p><a href="/login" style="color:#4f8cff">Zurück zur Anmeldung</a></div></body></html>`);
}
async function tesseraStart(req, res) {
  const host = req.headers.host;
  if (!isLocalReq(req) || !loopbackHost(host)) return tesseraPage(res, 400, 'Nur am PC möglich', 'Die Anmeldung mit Tessera ID funktioniert nur direkt am PC (http://localhost). Im WLAN meldest du dich mit E-Mail und Passwort an.');
  tesseraClean();
  const state = b64url(crypto.randomBytes(24)), verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const redirect = `http://${host}/auth/tessera/callback`;
  tesseraPending.set(state, { verifier, redirect, exp: Date.now() + 10 * 60000 });
  const q = new URLSearchParams({ response_type: 'code', client_id: TESSERA_CLIENT, redirect_uri: redirect, state,
    code_challenge: challenge, code_challenge_method: 'S256', scope: 'profile' });
  res.writeHead(302, { Location: `${TESSERA_URL()}/oauth/authorize?${q}`, 'Cache-Control': 'no-store' });
  res.end();
}
async function tesseraCallback(req, res, params) {
  tesseraClean();
  const st = tesseraPending.get(params.get('state') || '');
  tesseraPending.delete(params.get('state') || '');
  if (!st || !isLocalReq(req)) return tesseraPage(res, 400, 'Anmeldung abgelaufen', 'Bitte starte die Anmeldung mit Tessera ID noch einmal.');
  if (params.get('error')) return tesseraPage(res, 400, 'Anmeldung abgebrochen', 'Du hast die Anmeldung mit Tessera ID abgebrochen.');
  let info;
  try {
    const t = await fetch(`${TESSERA_URL()}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: params.get('code') || '', redirect_uri: st.redirect,
        client_id: TESSERA_CLIENT, code_verifier: st.verifier }), signal: AbortSignal.timeout(15000) });
    const tok = await t.json();
    if (!t.ok || !tok.access_token) throw new Error(tok.error_description || 'Token abgelehnt');
    const ui = await fetch(`${TESSERA_URL()}/oauth/userinfo`, { headers: { Authorization: 'Bearer ' + tok.access_token }, signal: AbortSignal.timeout(15000) });
    info = await ui.json();
    if (!ui.ok || !info.sub || !info.email) throw new Error('Keine Nutzerdaten');
    fetch(`${TESSERA_URL()}/oauth/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: tok.refresh_token || '' }) }).catch(() => {});   // der Player braucht nur die einmalige Anmeldung
  } catch (e) {
    return tesseraPage(res, 502, 'Tessera ID nicht erreichbar', 'Die Anmeldung hat nicht geklappt. Prüfe die Internetverbindung und versuche es noch einmal.');
  }
  const email = String(info.email).trim().toLowerCase();
  let key = Object.keys(users).find(k => users[k].tessera === info.sub);
  if (!key) {
    if (users[email] && users[email].tessera && users[email].tessera !== info.sub) return tesseraPage(res, 409, 'Konto schon verbunden', 'Dieses IPTV-Konto ist bereits mit einer anderen Tessera ID verbunden.');
    if (users[email]) {
      // Bestehendes Konto: einmal mit Passwort bestätigen, dann ist Tessera ID verbunden (schützt vor fremden Tessera-Konten mit derselben E-Mail)
      const id = b64url(crypto.randomBytes(24));
      tesseraLinks.set(id, { email, sub: info.sub, exp: Date.now() + 15 * 60000 });
      res.writeHead(302, { Location: '/login#tessera-verbinden', 'Set-Cookie': `tlink=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=900`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    const salt = crypto.randomBytes(16).toString('hex');
    users[email] = { salt, hash: hashPassword(crypto.randomBytes(32).toString('hex'), salt), created: new Date().toISOString(), favs: [], custom: [], tessera: info.sub };
    saveJson(USERS_FILE, users);
    key = email;
  }
  startSession(res, key);
  res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
  res.end();
}
function tesseraLinkAfterLogin(req, res, email) {
  const id = getCookie(req, 'tlink'), l = id && tesseraLinks.get(id);
  if (!l) return;
  tesseraLinks.delete(id);
  res.setHeader('Set-Cookie', [res.getHeader('Set-Cookie'), 'tlink=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'].flat().filter(Boolean));
  if (l.exp < Date.now() || l.email !== email || !users[email] || users[email].tessera) return;
  users[email].tessera = l.sub;
  saveJson(USERS_FILE, users);
}

// Schutz gegen Passwort-Raten: max. 10 Fehlversuche pro 15 Minuten und Adresse
const attempts = new Map();
function tooMany(ip) { const a = attempts.get(ip); return a && a.n >= 10 && Date.now() - a.t < 15 * 60000; }
function failed(ip) { const a = attempts.get(ip); if (!a || Date.now() - a.t > 15 * 60000) attempts.set(ip, { n: 1, t: Date.now() }); else a.n++; }

// ---------- Ein PC für die ganze Wohnung: Geräte koppeln, gleicher Stand überall ----------
// Ein neues Gerät meldet sich mit einem Einmal-Code an (10 Minuten gültig), statt das Passwort am Fernseher zu tippen.
const codes = new Map(); let falsch = 0; // Code -> { email, key, exp }
const stand = new Map(), geraete = new Map(); // Konto -> Zähler; Sitzung -> { cur, t, cmd }
const hausId = t => crypto.createHash('sha256').update('geraet' + t).digest('hex').slice(0, 16);
const standOf = m => stand.get(m) || (stand.set(m, Date.now()), stand.get(m));
function neuStand(m) { stand.set(m, Math.max(Date.now(), standOf(m) + 1)); }
const SYNC = new Set(['teams', 'nummern', 'raeume', 'mein', 'heimat', 'heimatNein', 'startRows', 'startHide', 'filmMin', 'kalender', 'dienste', 'kinoStand']);
function geraetName(ua) {
  ua = String(ua || ''); const m = [[/Web0S|webOS|NetCast/i, 'LG-Fernseher'], [/Tizen.*(TV|SMART)|SMART-TV.*Samsung/i, 'Samsung-Fernseher'], [/BRAVIA/i, 'Sony-Fernseher'], [/AFT[A-Z]|FireTV/i, 'Fire TV'], [/Android TV|GoogleTV|Chromecast|SMART-?TV|HbbTV/i, 'Fernseher'], [/iPhone/i, 'iPhone'], [/iPad/i, 'iPad'], [/Android.*Mobile/i, 'Android-Handy'], [/Android/i, 'Android-Tablet'], [/Windows/i, 'Windows-PC'], [/Macintosh/i, 'Mac'], [/Linux|CrOS/i, 'Linux-PC']].find(x => x[0].test(ua)); return m ? m[1] : 'Gerät';
}
async function koppeln(req, res) {
  const ip = req.socket.remoteAddress, origin = req.headers.origin; if (origin && origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Ungültige Herkunft.' });
  if (tooMany(ip)) return json(res, 429, { error: 'Zu viele Versuche. Bitte in 15 Minuten erneut probieren.' });
  let b; try { b = await readBody(req, 1000); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
  const x = String(b.code || '').replace(/\s/g, ''), now = Date.now(); for (const [k, c] of codes) if (c.exp < now || !users[c.email]) codes.delete(k);
  const hit = [...codes].find(([k, c]) => k === x || (x.length === 32 && c.key === x));
  if (!hit) { failed(ip); if (++falsch >= 25) { codes.clear(); falsch = 0; } return json(res, 401, { error: 'Der Code stimmt nicht oder ist abgelaufen.' }); } // viele Fehlversuche: alle Codes ungültig
  codes.delete(hit[0]); falsch = 0; attempts.delete(ip); if (b.app) return json(res, 200, { t: plus.tvRaum(hit[1].email) }); // App am Fernseher: nur Fernbedienungs-Rechte, kein Konto-Login
  startSession(res, hit[1].email, 365, geraetName(req.headers['user-agent']));
  return json(res, 200, { ok: true });
}
async function handleHaus(req, res, p, email) {
  const user = users[email], mine = getCookie(req, 'sid'), origin = req.headers.origin; if (req.method !== 'POST') return json(res, 404, { error: 'Unbekannt.' });
  if (origin && origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Ungültige Herkunft.' });
  let b; try { b = await readBody(req, 300000); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
  if (p === '/api/haus/code') {
    for (const [k, c] of codes) if (c.email === email) codes.delete(k); let code; do code = String(crypto.randomInt(1e6)).padStart(6, '0'); while (codes.has(code));
    const key = crypto.randomBytes(16).toString('hex'); codes.set(code, { email, key, exp: Date.now() + 10 * 60000 });
    const ip = config.lan && lanAddresses().filter(a => a !== plus.fern())[0], w = ip || (config.unterwegs && plus.fern()); return json(res, 200, { code, lan: !!w, url: w ? `http://${w}:${PORT}` : '', link: w ? `http://${w}:${PORT}/login#k=${key}` : '', local: isLocalReq(req) });
  }
  if (p === '/api/haus/sync') { // Einstellungen, die auf allen Geräten gleich sein sollen
    if (!SYNC.has(b.k)) return json(res, 400, { error: 'Unbekannt.' }); const s = JSON.stringify(b.v ?? null); if (s.length > 100000) return json(res, 400, { error: 'Zu gross.' });
    user.sync = user.sync || {}; if (JSON.stringify(user.sync[b.k]) !== s) { user.sync[b.k] = b.v; saveJson(USERS_FILE, users); neuStand(email); } return json(res, 200, { ok: true });
  }
  if (p === '/api/haus/takt') { // Lebenszeichen: Was läuft hier, was hat sich woanders geändert?
    const g = geraete.get(mine) || { cmd: null }, c = b.cur, now = Date.now(); if (sessions[mine] && !sessions[mine].name) { sessions[mine].name = geraetName(req.headers['user-agent']); saveJson(SESSIONS_FILE, sessions); }
    if (!b.nur) g.t = now, g.cur = c && typeof c.url === 'string' && c.url.length < 2000 ? { url: c.url, name: String(c.name || '').slice(0, 200), text: String(c.text || '').slice(0, 200), from: String(c.from || '').slice(0, 120), vod: !!c.vod, pos: Math.max(0, +c.pos || 0), an: !!c.an } : null;
    const cmd = b.nimm && g.cmd && now - g.cmd.t < 60000 ? g.cmd : null; if (b.nimm) g.cmd = null; if (!b.nur) geraete.set(mine, g); for (const k of geraete.keys()) if (!sessions[k]) geraete.delete(k);
    const L = Object.entries(sessions).filter(([, s]) => s.email === email && s.exp > now).map(([k, s]) => { const x = geraete.get(k); return { id: hausId(k), name: s.name || 'Gerät', ich: k === mine, on: !!x && now - x.t < 25000, t: x ? x.t : 0, cur: x && now - x.t < 25000 ? x.cur : null }; });
    const v = standOf(email); return json(res, 200, { v, g: L, cmd: cmd && cmd.x, ...(b.v !== v ? { favs: user.favs || [], custom: user.custom || [], sync: user.sync || {} } : {}) });
  }
  if (p === '/api/haus/geraet') {
    const k = Object.keys(sessions).find(t => sessions[t].email === email && hausId(t) === b.id); if (!k) return json(res, 404, { error: 'Dieses Gerät ist nicht mehr angemeldet.' });
    if (typeof b.name === 'string') sessions[k].name = b.name.trim().slice(0, 40) || sessions[k].name; if (b.weg && k !== mine) { delete sessions[k]; geraete.delete(k); }
    if (b.spiel || b.stopp) { const g = geraete.get(k); if (!g || Date.now() - g.t > 25000) return json(res, 409, { error: 'Auf diesem Gerät ist der Player gerade nicht offen.' }); const x = b.spiel || {}; if (b.spiel && (typeof x.url !== 'string' || x.url.length > 2000)) return json(res, 400, { error: 'Ungültig.' }); g.cmd = { t: Date.now(), x: b.stopp ? { stopp: true } : { url: x.url, name: String(x.name || '').slice(0, 200), from: String(x.from || '').slice(0, 120), vod: !!x.vod, pos: Math.max(0, +x.pos || 0) } }; }
    saveJson(SESSIONS_FILE, sessions); return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'Unbekannt.' });
}

async function handleApi(req, res, p) {
  const ip = req.socket.remoteAddress;
  if (req.method === 'POST' && (p === '/api/register' || p === '/api/login')) {
    // Nur Anfragen von der eigenen Seite annehmen
    const origin = req.headers.origin;
    if (origin && origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Ungültige Herkunft.' });
    if (tooMany(ip)) return json(res, 429, { error: 'Zu viele Versuche. Bitte in 15 Minuten erneut probieren.' });
    let b; try { b = await readBody(req, 5000); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
    const email = String(b.email || '').trim().toLowerCase(), pw = String(b.password || '');
    if (p === '/api/register') {
      if (!isLocalReq(req) && !config.lanRegister) return json(res, 403, { error: 'Neue Konten können nur am PC erstellt werden. Melde dich mit einem bestehenden Konto an.' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) return json(res, 400, { error: 'Bitte eine gültige E-Mail-Adresse eingeben.' });
      if (pw.length < 8) return json(res, 400, { error: 'Das Passwort muss mindestens 8 Zeichen lang sein.' });
      if (pw.length > 200) return json(res, 400, { error: 'Das Passwort ist zu lang.' });
      if (users[email]) { failed(ip); return json(res, 409, { error: 'Mit dieser E-Mail gibt es schon ein Konto. Bitte anmelden.' }); }
      const salt = crypto.randomBytes(16).toString('hex');
      users[email] = { salt, hash: hashPassword(pw, salt), created: new Date().toISOString(), favs: [], custom: [] };
      saveJson(USERS_FILE, users);
      startSession(res, email);
      return json(res, 200, { email });
    }
    const user = users[email];
    if (!user || !checkPassword(user, pw)) { failed(ip); return json(res, 401, { error: 'E-Mail oder Passwort ist falsch.' }); }
    attempts.delete(ip);
    startSession(res, email);
    tesseraLinkAfterLogin(req, res, email);
    return json(res, 200, { email, tessera: !!users[email].tessera });
  }
  // Ohne Konto starten: ein Gastkonto nur für diesen PC, ohne E-Mail und Passwort. Später in ein richtiges Konto umwandelbar.
  if (req.method === 'POST' && p === '/api/gast') {
    const o = req.headers.origin;
    if (o && o !== `http://${req.headers.host}`) return json(res, 403, { error: 'Ungültige Herkunft.' });
    if (!isLocalReq(req) || !loopbackHost(req.headers.host)) return json(res, 403, { error: 'Ohne Konto geht es nur direkt am PC.' });
    let g = Object.keys(users).find(k => users[k].gast);
    if (!g) { g = 'gast@lokal'; const salt = crypto.randomBytes(16).toString('hex'); users[g] = { salt, hash: hashPassword(crypto.randomBytes(24).toString('hex'), salt), gast: true, created: new Date().toISOString(), favs: [], custom: [] }; saveJson(USERS_FILE, users); }
    startSession(res, g);
    return json(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/koppeln') return koppeln(req, res);
  if (req.method === 'POST' && p === '/api/logout') {
    const t = getCookie(req, 'sid');
    if (t && sessions[t]) { delete sessions[t]; saveJson(SESSIONS_FILE, sessions); }
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return json(res, 200, { ok: true });
  }
  const email = currentUser(req);
  if (!email) return json(res, 401, { error: 'Nicht angemeldet.' });
  const user = users[email];
  if (p === '/api/me' && req.method === 'GET') return json(res, 200, { email: user.gast ? '' : email, gast: !!user.gast, name: user.name || '', created: user.created, favs: user.favs || [], custom: user.custom || [], epg: user.epg || [] });
  if (p === '/api/me' && req.method === 'PUT') {
    let b; try { b = await readBody(req); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
    if (Array.isArray(b.favs)) user.favs = b.favs.filter(x => typeof x === 'string').slice(0, 5000);
    if (Array.isArray(b.epg)) user.epg = b.epg.filter(x => typeof x === 'string' && /^https?:\/\//.test(x)).slice(0, 20);
    if (Array.isArray(b.custom)) user.custom = b.custom.filter(x => typeof x === 'string' && /^https?:\/\//.test(x)).slice(0, 50);
    neuStand(email);
    saveJson(USERS_FILE, users);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/password' && req.method === 'POST') {
    let b; try { b = await readBody(req, 5000); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
    if (!checkPassword(user, String(b.old || ''))) { failed(ip); return json(res, 401, { error: 'Das alte Passwort ist falsch.' }); }
    const pw = String(b.password || '');
    if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: 'Das neue Passwort muss mindestens 8 Zeichen lang sein.' });
    user.salt = crypto.randomBytes(16).toString('hex'); user.hash = hashPassword(pw, user.salt);
    // alle anderen Sitzungen dieses Kontos beenden
    const mine = getCookie(req, 'sid');
    for (const [k, s] of Object.entries(sessions)) if (s.email === email && k !== mine) delete sessions[k];
    saveJson(USERS_FILE, users); saveJson(SESSIONS_FILE, sessions);
    return json(res, 200, { ok: true });
  }
  // ----- Zugriff vom Handy/TV im WLAN -----
  if (p.startsWith('/api/haus/')) return handleHaus(req, res, p, email);
  if (p.startsWith('/api/tv/')) return handleTv(req, res, p);
  if (p === '/api/tvlist') {
    const lanIp = lanAddresses()[0];
    const urlOf = () => user.tvToken && lanIp ? `http://${lanIp}:${PORT}/m3u/${user.tvToken}.m3u` : '';
    if (req.method === 'GET') return json(res, 200, { url: urlOf(), count: (user.tvlist || []).length, lan: config.lan });
    let b; try { b = await readBody(req, 3e6); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
    if (b.reset) user.tvToken = '';
    if (Array.isArray(b.items)) {
      user.tvlist = b.items.slice(0, 3000).map(i => ({ name: String(i.name || '').slice(0, 120), logo: /^https?:\/\//.test(i.logo || '') ? String(i.logo).slice(0, 500) : '',
        group: String(i.group || '').slice(0, 60), path: String(i.path || '') }))
        .filter(i => i.name && /^\/(p\?u=|mk\?v=|srg\?urn=|tuner\?k=)/.test(i.path));
    }
    if (!user.tvToken) user.tvToken = crypto.randomBytes(16).toString('hex');
    saveJson(USERS_FILE, users);
    return json(res, 200, { url: urlOf(), count: (user.tvlist || []).length, lan: config.lan });
  }
  if (p === '/api/lan' && req.method === 'GET') {
    return json(res, 200, { lan: config.lan, lanRegister: config.lanRegister, local: isLocalReq(req),
      urls: lanAddresses().map(a => `http://${a}:${PORT}`) });
  }
  if (p === '/api/lan' && req.method === 'POST') {
    if (!isLocalReq(req)) return json(res, 403, { error: 'Diese Einstellung kann nur direkt am PC geändert werden.' });
    let b; try { b = await readBody(req, 2000); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
    const changedLan = typeof b.lan === 'boolean' && b.lan !== config.lan;
    if (typeof b.lan === 'boolean') config.lan = b.lan;
    if (typeof b.lanRegister === 'boolean') config.lanRegister = b.lanRegister;
    saveJson(CONFIG_FILE, config);
    json(res, 200, { ok: true, lan: config.lan, lanRegister: config.lanRegister, urls: lanAddresses().map(a => `http://${a}:${PORT}`) });
    if (changedLan) setTimeout(startListeners, 300); // Netzwerk-Freigabe neu anwenden
    return;
  }

  // ----- Mein Profil -----
  if (p === '/api/profile' && req.method === 'PUT') {
    let b; try { b = await readBody(req, 5000); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
    const name = String(b.name || '').trim().slice(0, 60);
    user.name = name;
    saveJson(USERS_FILE, users);
    return json(res, 200, { ok: true, name });
  }
  if (p === '/api/konto' && req.method === 'POST') { // Gast wird zum richtigen Konto, alles bleibt erhalten
    let b; try { b = await readBody(req, 5000); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
    const neu = String(b.email || '').trim().toLowerCase(), pw = String(b.password || '');
    if (!user.gast || !isLocalReq(req)) return json(res, 403, { error: 'Das geht nur mit dem Gastzugang am PC.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(neu) || neu.length > 200) return json(res, 400, { error: 'Bitte eine gültige E-Mail-Adresse eingeben.' });
    if (pw.length < 8 || pw.length > 200) return json(res, 400, { error: 'Das Passwort muss mindestens 8 Zeichen lang sein.' });
    if (users[neu]) return json(res, 409, { error: 'Mit dieser E-Mail gibt es schon ein Konto.' });
    user.salt = crypto.randomBytes(16).toString('hex'); user.hash = hashPassword(pw, user.salt); delete user.gast;
    users[neu] = user; delete users[email]; plus.rename(email, neu);
    for (const s of Object.values(sessions)) if (s.email === email) s.email = neu;
    saveJson(USERS_FILE, users); saveJson(SESSIONS_FILE, sessions);
    return json(res, 200, { ok: true, email: neu });
  }
  if (p === '/api/email' && req.method === 'POST') {
    let b; try { b = await readBody(req, 5000); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
    if (!checkPassword(user, String(b.password || ''))) { failed(ip); return json(res, 401, { error: 'Das Passwort ist falsch.' }); }
    const neu = String(b.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(neu) || neu.length > 200) return json(res, 400, { error: 'Bitte eine gültige E-Mail-Adresse eingeben.' });
    if (neu === email) return json(res, 400, { error: 'Das ist bereits deine E-Mail-Adresse.' });
    if (users[neu]) return json(res, 409, { error: 'Diese E-Mail wird schon von einem anderen Konto benutzt.' });
    users[neu] = user; delete users[email]; plus.rename(email, neu); // Aufnahmen, Serien und Handys ziehen mit um
    for (const s of Object.values(sessions)) if (s.email === email) s.email = neu;
    saveJson(USERS_FILE, users); saveJson(SESSIONS_FILE, sessions);
    return json(res, 200, { ok: true, email: neu });
  }
  if (p === '/api/export' && req.method === 'GET') {
    const { salt, hash, tvToken, ...rest } = user; // Passwort-Daten und Listen-Schlüssel nie herausgeben
    const data = { email, ...rest, exportiert: new Date().toISOString() };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="iptv-meine-daten.json"', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(data, null, 2));
  }
  if (p === '/api/sessions' && req.method === 'GET') {
    const mine = getCookie(req, 'sid');
    const n = Object.values(sessions).filter(s => s.email === email).length;
    return json(res, 200, { count: n });
  }
  if (p === '/api/logout-all' && req.method === 'POST') {
    const mine = getCookie(req, 'sid');
    for (const [k, s] of Object.entries(sessions)) if (s.email === email && k !== mine) delete sessions[k];
    saveJson(SESSIONS_FILE, sessions);
    return json(res, 200, { ok: true });
  }
  if (p === '/api/delete' && req.method === 'POST') {
    let b; try { b = await readBody(req, 5000); } catch { return json(res, 400, { error: 'Ungültige Anfrage.' }); }
    if (!(user.gast && isLocalReq(req)) && !checkPassword(user, String(b.password || ''))) { failed(ip); return json(res, 401, { error: 'Das Passwort ist falsch.' }); }
    delete users[email]; plus.forget(email);
    for (const [k, s] of Object.entries(sessions)) if (s.email === email) delete sessions[k];
    saveJson(USERS_FILE, users); saveJson(SESSIONS_FILE, sessions);
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return json(res, 200, { ok: true });
  }
  json(res, 404, { error: 'Unbekannt.' });
}

// ---------- Auf den Fernseher senden ----------
// Der Fernseher hat kein Login. Er bekommt deshalb eine Adresse mit zeitlich begrenztem Token,
// die NUR die Stream-Weiterleitung (p, mk, srg) freigibt – keine Konten, keine Einstellungen.
const CAST_SECRET = crypto.randomBytes(32);
function castToken() {
  const exp = Date.now() + 12 * 3600e3;
  return exp + '-' + crypto.createHmac('sha256', CAST_SECRET).update(String(exp)).digest('hex');
}
function castTokenValid(exp, sig) {
  if (+exp < Date.now()) return false;
  const want = crypto.createHmac('sha256', CAST_SECRET).update(String(exp)).digest('hex');
  return want.length === sig.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig));
}

// DLNA/UPnP: Smart-TVs im WLAN finden, die Videos empfangen können (Samsung, LG, Sony, Philips …)
const dgram = require('dgram');
let tvCache = { time: 0, list: [] };
function ssdpSearch(ms = 3000) {
  return new Promise(resolve => {
    const found = new Set();
    let sock;
    try { sock = dgram.createSocket({ type: 'udp4', reuseAddr: true }); } catch { return resolve([]); }
    sock.on('message', m => { const loc = String(m).match(/^location:\s*(.+)$/im); if (loc) found.add(loc[1].trim()); });
    sock.on('error', () => {});
    sock.bind(0, () => {
      const msg = Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: urn:schemas-upnp-org:service:AVTransport:1\r\n\r\n');
      for (let i = 0; i < 2; i++) setTimeout(() => sock.send(msg, 1900, '239.255.255.250', () => {}), i * 400);
    });
    setTimeout(() => { try { sock.close(); } catch {} resolve([...found]); }, ms);
  });
}
async function tvDevices(force) {
  if (!force && Date.now() - tvCache.time < 60000) return tvCache.list;
  const locs = await ssdpSearch();
  const list = [];
  await Promise.all(locs.map(async loc => {
    try {
      const xml = await (await fetch(loc, { signal: AbortSignal.timeout(4000) })).text();
      const tag = n => { const m = xml.match(new RegExp(`<${n}>([^<]*)</${n}>`)); return m ? xmlDecode(m[1]).trim() : ''; };
      const svc = xml.split(/<service>/i).find(s => /AVTransport:1/.test(s));
      if (!svc) return;
      const ctrl = (svc.match(/<controlURL>([^<]+)<\/controlURL>/) || [])[1];
      if (!ctrl) return;
      const base = tag('URLBase') || loc;
      const id = crypto.createHash('sha1').update(loc).digest('hex').slice(0, 12);
      list.push({ id, name: tag('friendlyName') || 'Fernseher', maker: tag('manufacturer'), model: tag('modelName'),
                  control: new URL(ctrl, base).href, host: new URL(loc).hostname });
    } catch {}
  }));
  tvCache = { time: Date.now(), list };
  return list;
}
async function avSoap(control, action, args) {
  const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="urn:schemas-upnp-org:service:AVTransport:1"><InstanceID>0</InstanceID>${args || ''}</u:${action}></s:Body></s:Envelope>`;
  const r = await fetch(control, { method: 'POST', body, signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"urn:schemas-upnp-org:service:AVTransport:1#${action}"` } });
  if (!r.ok) throw new Error(action + ' ' + r.status);
  return r.text();
}
const hms = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const xmlEsc = s => String(s).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
async function tvPlay(dev, url, title) {
  const mime = /\.mp4(\?|&|$)/i.test(decodeURIComponent(url)) ? 'video/mp4' : 'application/vnd.apple.mpegurl';
  const didl = `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="1" parentID="0" restricted="1"><dc:title>${xmlEsc(title || 'IPTV Player')}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:${mime}:*">${xmlEsc(url)}</res></item></DIDL-Lite>`;
  try { await avSoap(dev.control, 'Stop'); } catch {}
  await avSoap(dev.control, 'SetAVTransportURI', `<CurrentURI>${xmlEsc(url)}</CurrentURI><CurrentURIMetaData>${xmlEsc(didl)}</CurrentURIMetaData>`);
  await avSoap(dev.control, 'Play', '<Speed>1</Speed>');
}
async function handleTv(req, res, p) {
  if (!config.lan) return json(res, 409, { error: 'lan', message: 'Für den Fernseher muss „Zugriff im WLAN“ eingeschaltet sein.' });
  const lanIp = lanAddresses()[0];
  if (!lanIp) return json(res, 409, { error: 'nonet', message: 'Kein WLAN/Netzwerk gefunden.' });
  if (p === '/api/tv/base') return json(res, 200, { base: `http://${lanIp}:${PORT}/c/${castToken()}/` });
  if (p === '/api/tv/devices') return json(res, 200, { devices: (await tvDevices(req.url.includes('refresh'))).map(({ control, ...d }) => d) });
  let b; try { b = await readBody(req, 20000); } catch { return json(res, 400, { error: 'bad' }); }
  const dev = (await tvDevices()).find(d => d.id === b.id);
  if (!dev) return json(res, 404, { error: 'notfound', message: 'Fernseher nicht mehr gefunden. Bitte neu suchen.' });
  try {
    if (p === '/api/tv/pos') { const t = await avSoap(dev.control, 'GetPositionInfo'), m = t.match(/<RelTime>(\d+):(\d+):(\d+)/); return json(res, 200, { pos: m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0 }); }
    if (p === '/api/tv/seek') { await avSoap(dev.control, 'Seek', `<Unit>REL_TIME</Unit><Target>${hms(+b.pos || 0)}</Target>`); return json(res, 200, { ok: true }); }
    if (p === '/api/tv/stop') { await avSoap(dev.control, 'Stop'); return json(res, 200, { ok: true }); }
    if (!/^http:\/\/[\d.]+:\d+\/c\//.test(String(b.url || ''))) return json(res, 400, { error: 'bad' });
    await tvPlay(dev, b.url, b.title);
    json(res, 200, { ok: true, name: dev.name });
  } catch (e) { json(res, 502, { error: 'tv', message: 'Der Fernseher hat abgelehnt (' + e.message + '). Manche Geräte spielen keine Live-Streams per DLNA.' }); }
}

// Persönliche Senderliste für TV-Apps (VLC auf Apple TV, Android TV, Smart-TV-IPTV-Apps).
// Jedes Konto hat einen eigenen, widerrufbaren Schlüssel; er gibt nur die Liste und die Streams frei.
function userByTvToken(t) {
  if (!/^[a-f0-9]{32}$/.test(t)) return null;
  for (const u of Object.values(users)) if (u.tvToken === t) return u;
  return null;
}
const mailOf = user => Object.keys(users).find(k => users[k] === user);
function servePlaylist(req, res, token) {
  const user = userByTvToken(token);
  if (!user || !Array.isArray(user.tvlist)) { res.writeHead(404); return res.end('Liste nicht gefunden'); }
  const host = req.headers.host || ('localhost:' + PORT);
  const base = `http://${host}/t/${token}/`;
  const clean = s => String(s || '').replace(/[\r\n",]/g, ' ').trim();
  let out = '#EXTM3U\n';
  for (const it of user.tvlist) {
    out += `#EXTINF:-1 tvg-logo="${clean(it.logo)}" group-title="${clean(it.group) || 'Favoriten'}",${clean(it.name)}\n${base}${String(it.path).replace(/^\//, '')}\n`;
  }
  for (const r of plus.recsOf(mailOf(user)).slice(0, 200)) out += `#EXTINF:${r.secs} tvg-logo="${clean(r.logo)}" group-title="Aufnahmen",${clean(r.title)} (${new Date(r.start).toLocaleDateString('de')})\n${base}rec/${r.id}/index.m3u8\n`; // auch die Aufnahmen am Fernseher
  res.writeHead(200, { 'Content-Type': 'audio/x-mpegurl; charset=utf-8', 'Content-Disposition': 'inline; filename="iptv-player.m3u"', 'Cache-Control': 'no-store' });
  res.end(out);
}

// Interne Abspieladresse ("/p?u=…", "/mk?v=…", "/srg?urn=…") in echte Adresse + Kopfzeilen auflösen
async function resolveSource(p) {
  const u = new URL(p, 'http://localhost'), q = u.searchParams;
  let url = q.get('u') || '', h = q.get('h') || '';
  if (u.pathname === '/tuner') { url = await plus.tunerSource(q.get('k') || ''); h = ''; }
  else if (u.pathname === '/mk') { const v = q.get('v') || ''; if (!MK_CHANNELS.has(v)) throw new Error('unbekannter Sender'); url = await mkUrl(v); h = MK_REF; }
  else if (u.pathname === '/srg') { const urn = q.get('urn') || ''; if (!SRG_URN.test(urn)) throw new Error('unbekannter Sender'); url = await srgUrl(urn); h = ''; if (!url) throw Object.assign(new Error('Dieser Sender ist kopiergeschützt'), { final: true }); }
  if (AUSKUNFT.test(url)) { url = await quellenAdresse(url); if (AUSKUNFT.test(url)) throw Object.assign(new Error('Ungültige Adresse'), { final: true }); }
  if (!/^https?:\/\//i.test(url)) throw Object.assign(new Error('Ungültige Adresse'), { final: true });
  let x = {}; try { if (h) x = JSON.parse(h); } catch {}
  const headers = {};
  if (x.ua) headers['User-Agent'] = x.ua;
  if (x.ref) { headers.Referer = x.ref; try { headers.Origin = new URL(x.ref).origin; } catch {} }
  return { url, headers };
}
let plus = null; // wird nach dem Laden der Einstellungen gestartet (siehe unten)
const STATIC = { '/plus.js': 'text/javascript', '/mehr.js': 'text/javascript', '/extra.js': 'text/javascript', '/komfort.js': 'text/javascript', '/haus.js': 'text/javascript', '/kino.js': 'text/javascript', '/quellen-ui.js': 'text/javascript', '/umzug.js': 'text/javascript', '/umzug-ui.js': 'text/javascript', '/plus.css': 'text/css', '/untertitel.js': 'text/javascript' };

function handler(req, res) {
  const u = new URL(req.url, 'http://localhost');
  if (plus.open(req, res, u)) return; // Handy-Fernbedienung (Schlüssel statt Login)
  // Senderliste und Streams für TV-Apps (Schlüssel statt Login)
  const pm = u.pathname.match(/^\/m3u\/([a-f0-9]{32})(?:\.m3u8?|\/playlist\.m3u8?)?$/);
  if (pm) return servePlaylist(req, res, pm[1]);
  const tr = u.pathname.match(/^\/t\/([a-f0-9]{32})\/rec\/([a-f0-9]{16})\/([a-z0-9.]+)$/i);
  if (tr) { const w = userByTvToken(tr[1]); if (!w) { res.writeHead(401); return res.end('Schlüssel ungültig'); } Promise.resolve(plus.castRec(req, res, tr[2], tr[3], mailOf(w))).catch(() => { try { res.writeHead(502); res.end(); } catch {} }); return; }
  const tm = u.pathname.match(/^\/t\/([a-f0-9]{32})\/(p|mk|srg|tuner)$/);
  if (tm) {
    if (!userByTvToken(tm[1])) { res.writeHead(401); return res.end('Schlüssel ungültig'); }
    const go = tm[2] === 'tuner' ? plus.tuner(req, res, u) : tm[2] === 'p' ? handleProxy(req, res, u.searchParams)
      : tm[2] === 'mk' ? handleMediaKlikk(req, res, u.searchParams.get('v') || '')
      : handleSrg(req, res, u.searchParams.get('urn') || '');
    go.catch(() => { try { res.writeHead(502); res.end(); } catch {} });
    return;
  }
  if (u.pathname === '/ping') {
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); return res.end('ok');
  }
  // Stream-Adressen für den Fernseher (Token statt Login)
  const cr = u.pathname.match(/^\/c\/(\d+)-([a-f0-9]{64})\/rec\/([a-f0-9]{16})\/([a-z0-9.]+)$/i);
  if (cr) { if (!castTokenValid(cr[1], cr[2])) { res.writeHead(401); return res.end('Freigabe abgelaufen'); } Promise.resolve(plus.castRec(req, res, cr[3], cr[4])).catch(() => { try { res.writeHead(502); res.end(); } catch {} }); return; }
  const cm = u.pathname.match(/^\/c\/(\d+)-([a-f0-9]{64})\/(p|mk|srg|tuner)$/);
  if (cm) {
    if (!castTokenValid(cm[1], cm[2])) { res.writeHead(401); return res.end('Freigabe abgelaufen'); }
    const go = cm[3] === 'tuner' ? plus.tuner(req, res, u) : cm[3] === 'p' ? handleProxy(req, res, u.searchParams)
      : cm[3] === 'mk' ? handleMediaKlikk(req, res, u.searchParams.get('v') || '')
      : handleSrg(req, res, u.searchParams.get('urn') || '');
    go.catch(() => { try { res.writeHead(502); res.end(); } catch {} });
    return;
  }
  if (u.pathname === '/auth/tessera') { tesseraStart(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch {} }); return; }
  if (u.pathname === '/auth/tessera/callback') { tesseraCallback(req, res, u.searchParams).catch(() => { try { res.writeHead(500); res.end(); } catch {} }); return; }
  if (u.pathname === '/login') {
    if (currentUser(req)) { res.writeHead(302, { Location: '/' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return fs.createReadStream(path.join(__dirname, 'login.html')).pipe(res);
  }
  if (u.pathname.startsWith('/api/')) {
    handleApi(req, res, u.pathname).catch(e => { try { json(res, 500, { error: 'Serverfehler.' }); } catch {} });
    return;
  }
  // Alles Weitere nur mit Anmeldung
  if (!currentUser(req)) {
    if (u.pathname === '/' || u.pathname === '/index.html' || u.pathname === '/profil' || u.pathname === '/sport' || u.pathname === '/news') { res.writeHead(302, { Location: '/login' }); return res.end(); }
    res.writeHead(401); return res.end('Bitte anmelden.');
  }
  if (STATIC[u.pathname]) {
    res.writeHead(200, { 'Content-Type': STATIC[u.pathname] + '; charset=utf-8', 'Cache-Control': 'no-store', ...(u.pathname === '/untertitel.js' ? { 'Cross-Origin-Embedder-Policy': 'credentialless' } : {}) });
    return fs.createReadStream(path.join(__dirname, u.pathname.slice(1))).pipe(res);
  }
  // Ändern darf nur die eigene Seite, nicht irgendeine andere im Browser
  if (req.method === 'POST' && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Ungültige Herkunft.' });
  if (plus.handle(req, res, u, currentUser(req))) return;
  if (u.pathname === '/sport-api') {
    handleSportApi(req, res, u.searchParams).catch(() => json(res, 502, { error: 'Sportdaten nicht erreichbar' }));
    return;
  }
  if (u.pathname === '/check' && req.method === 'GET') {
    const out = {}, weak = []; const now = Date.now();
    for (const [k, v] of Object.entries(checkResults)) if (now - v.t < CHECK_TTL) { out[k] = v.ok; if (isWeak(v)) weak.push(k); }
    return json(res, 200, { results: out, weak });
  }
  if (u.pathname === '/check' && req.method === 'POST') {
    handleCheck(req, res).catch(() => json(res, 500, { results: {}, pending: 0 }));
    return;
  }
  if (u.pathname === '/sport-all') {
    handleSportAll(req, res, u.searchParams).catch(() => json(res, 502, { leagues: [] }));
    return;
  }
  if (u.pathname === '/news-api') {
    handleNews(req, res, u.searchParams).catch(() => json(res, 502, { items: [] }));
    return;
  }
  if (u.pathname === '/news') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return fs.createReadStream(path.join(__dirname, 'news.html')).pipe(res);
  }
  if (u.pathname === '/sport') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return fs.createReadStream(path.join(__dirname, 'sport.html')).pipe(res);
  }
  if (u.pathname === '/srg') {
    handleSrg(req, res, u.searchParams.get('urn') || '').catch(() => { try { res.writeHead(502); res.end('SRG nicht erreichbar'); } catch {} });
    return;
  }
  if (u.pathname === '/srg-list') {
    srgList().then(d => json(res, 200, d)).catch(() => json(res, 200, []));
    return;
  }
  if (u.pathname === '/mk') {
    handleMediaKlikk(req, res, u.searchParams.get('v') || '').catch(() => { try { res.writeHead(502); res.end('MediaKlikk nicht erreichbar'); } catch {} });
    return;
  }
  if (u.pathname === '/epg') {
    handleEpg(req, res, u.searchParams).catch(e => { try { res.writeHead(500); res.end('{}'); } catch {} });
    return;
  }
  if (u.pathname === '/p') {
    handleProxy(req, res, u.searchParams).catch(e => { try { res.writeHead(500); res.end(String(e)); } catch {} });
    return;
  }
  if (u.pathname === '/' || u.pathname === '/index.html') {
    // Für Live-Untertitel darf die Seite mehrere Prozessorkerne nutzen. Nur dann, weil es Chromecast stören könnte.
    const kerne = /(?:^|;\s*)ut=1(?:;|$)/.test(req.headers.cookie || '') ? { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' } : {};
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...kerne });
    return fs.createReadStream(path.join(__dirname, 'index.html')).pipe(res);
  }
  if (u.pathname === '/profil') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return fs.createReadStream(path.join(__dirname, 'profil.html')).pipe(res);
  }
  res.writeHead(404); res.end('not found');
}

// ---------- Erreichbarkeit: nur dieser PC oder auch Handy/TV im WLAN ----------
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const config = Object.assign({ lan: false, lanRegister: false, unterwegs: false }, loadJson(CONFIG_FILE));
let servers = [];

function lanAddresses() {
  const out = [];
  for (const list of Object.values(require('os').networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push(a.address);
    }
  }
  // Echtes Heimnetz zuerst, VPN (100.64–127.x) und virtuelle Netze (172.16–31.x) zuletzt
  const rank = ip => /^192\.168\./.test(ip) ? 0 : /^10\./.test(ip) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : /^100\./.test(ip) ? 4 : 3;
  return out.sort((a, b) => rank(a) - rank(b));
}

function startListeners() {
  for (const s of servers) s.close();
  servers = [];
  const listen = (host, main) => {
    const srv = http.createServer(handler);
    srv.on('error', e => {
      if (!main) return;
      if (e.code === 'EADDRINUSE') {
        console.log('Der Server läuft bereits – öffne http://localhost:' + PORT);
        if (process.argv.includes('--open')) require('child_process').exec(`start "" "http://localhost:${PORT}"`);
      } else console.error(e);
    });
    srv.listen(PORT, host, () => {
      if (!main) return;
      console.log('IPTV-Player läuft auf http://localhost:' + PORT + (config.lan ? '  · im WLAN: ' + lanAddresses().map(a => `http://${a}:${PORT}`).join(', ') : '') +
        '  (Beenden mit "IPTV beenden.bat" oder Strg+C)');
      if (process.argv.includes('--open')) require('child_process').exec(`start "" "http://localhost:${PORT}"`);
    });
    servers.push(srv);
  };
  if (process.env.HOST) listen(process.env.HOST, true);
  else if (config.lan) listen('::', true);            // IPv4 + IPv6, alle Netzwerke (dein WLAN)
  else { listen('127.0.0.1', true); listen('::1', false); if (config.unterwegs && plus.fern()) listen(fernIp = plus.fern(), false); } // nur dieser PC (und auf Wunsch das eigene Tailscale-Netz)
}
let fernIp = '';
setInterval(() => { if (config.unterwegs && !config.lan && !process.env.HOST && plus.fern() !== fernIp) { fernIp = plus.fern(); startListeners(); } }, 60000).unref(); // Tailscale kam erst später dazu
plus = require('./plus-server.js')({ upstream, json, readBody, resolveSource, DATA_DIR, DEFAULT_UA, config, lanAddresses, PORT, VERSION, syncOf: m => (users[m] || {}).sync || {}, getEpg, mkProbe, parseFeed, isLocalReq, saveConfig: () => saveJson(CONFIG_FILE, config), relisten: () => startListeners(),
  stream: { p: (q, r, u) => handleProxy(q, r, u.searchParams), mk: (q, r, u) => handleMediaKlikk(q, r, u.searchParams.get('v') || ''), srg: (q, r, u) => handleSrg(q, r, u.searchParams.get('urn') || '') } });
if (process.env.IPTV_WARTE) { delete process.env.IPTV_WARTE; setTimeout(startListeners, 2500); } else startListeners(); // nach einem Update erst den alten Server gehen lassen

// Ein einzelner fehlerhafter Stream darf nie den ganzen Server beenden
process.on('uncaughtException', e => console.error('Fehler (Server läuft weiter):', e && e.message));
process.on('unhandledRejection', e => console.error('Fehler (Server läuft weiter):', e && e.message));
