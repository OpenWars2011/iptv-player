// Dritte Erweiterung des Servers (Version 2.2): eigener TV-Empfang (HDHomeRun, SAT>IP, FRITZ!Box),
// Werbung in Aufnahmen erkennen, täglicher Sender-Test, Streaming-Dienste und Zugriff von unterwegs.
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const dns = require('dns');
const dgram = require('dgram');
const crypto = require('crypto');
const { spawn } = require('child_process');

// ---------- Werbung aus den Messwerten von FFmpeg herauslesen ----------
// Vor, zwischen und nach Werbespots ist das Bild kurz schwarz und der Ton gleichzeitig still.
// Mehrere solche Schnitte in kurzen Abständen sind ein Werbeblock. Ein einzelner Schnitt ist nur eine Szene.
function blocksFrom(log) {
  const black = [...log.matchAll(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g)].map(m => [+m[1], +m[2]]);
  const quiet = []; let st = null;
  for (const m of log.matchAll(/silence_(start|end):\s*(-?[\d.]+)/g)) { if (m[1] === 'start') st = Math.max(0, +m[2]); else if (st !== null) { quiet.push([st, +m[2]]); st = null; } }
  const cuts = black.filter(b => b[1] - b[0] < 6 && quiet.some(q => q[0] < b[1] + .3 && q[1] > b[0] - .3)).map(b => (b[0] + b[1]) / 2);
  const out = []; let run = [];
  const close = () => { const len = run.length ? run[run.length - 1] - run[0] : 0; if (run.length >= 5 && len >= 80 && len <= 900) out.push([Math.round(run[0] * 10) / 10, Math.round(run[run.length - 1] * 10) / 10]); };
  for (const c of cuts) { if (run.length && c - run[run.length - 1] > 65) { close(); run = []; } if (!run.length || c - run[run.length - 1] > 3) run.push(c); }
  close(); return out;
}
// Manche Sender kennzeichnen Werbung im Stream selbst (seg.ad)
function blocksOf(segs) {
  const out = []; let t = 0, cur = null;
  for (const s of segs) { if (s.ad) { if (cur) cur[1] = t + s.dur; else out.push(cur = [t, t + s.dur]); } else cur = null; t += s.dur; }
  return out.filter(b => b[1] - b[0] >= 10).map(b => b.map(x => Math.round(x * 10) / 10));
}

module.exports = ctx => {
  const { json, readBody, DATA_DIR, config, PORT, VERSION, isLocalReq } = ctx;
  const file = n => path.join(DATA_DIR, n);
  const loadJ = (n, d) => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch { return d; } };
  const saveJ = (n, d) => { const t = file(n) + '.tmp'; fs.writeFileSync(t, JSON.stringify(d)); fs.renameSync(t, file(n)); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // ---------- FFmpeg (freies Zusatzprogramm, nur für eigenen Empfang und Werbung nötig) ----------
  let ffPath = '';
  function ffmpeg() {
    if (ffPath && fs.existsSync(ffPath)) return ffPath;
    const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg', wg = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet');
    const dirs = [file('ffmpeg'), path.join(wg, 'Links'), ...(process.env.PATH || '').split(path.delimiter).filter(Boolean)];
    try { for (const d of fs.readdirSync(path.join(wg, 'Packages'))) if (/ffmpeg/i.test(d)) for (const e of fs.readdirSync(path.join(wg, 'Packages', d))) dirs.push(path.join(wg, 'Packages', d, e, 'bin')); } catch {}
    return ffPath = dirs.map(d => path.join(d, exe)).find(f => fs.existsSync(f)) || '';
  }
  const inst = { state: '', error: '' };
  function installFfmpeg() { // über den Paketdienst von Windows, nur auf Klick
    if (inst.state === 'laeuft') return;
    Object.assign(inst, { state: 'laeuft', error: '' });
    const p = spawn('winget', ['install', '--id', 'Gyan.FFmpeg.Essentials', '-e', '--source', 'winget', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity'], { windowsHide: true, stdio: 'ignore' });
    p.on('error', () => Object.assign(inst, { state: 'fehler', error: 'Der Windows-Paketdienst (winget) fehlt auf diesem PC.' }));
    p.on('exit', () => { ffPath = ''; if (ffmpeg()) inst.state = 'fertig'; else if (inst.state !== 'fehler') Object.assign(inst, { state: 'fehler', error: 'Die Installation hat nicht geklappt.' }); });
  }

  // ---------- Eigener TV-Empfang ----------
  // Nur Geräte im eigenen Netz: die Adresse muss auf eine private IP zeigen.
  const priv = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) || (!!process.env.IPTV_DATA && ip === '127.0.0.1');
  async function ownNet(u) { try { const h = new URL(u).hostname; return priv(net.isIP(h) ? h : (await dns.promises.lookup(h, { family: 4 })).address); } catch { return false; } }
  const tuner = loadJ('tuner.json', { quellen: [], sender: [] });
  const keyOf = u => crypto.createHash('sha1').update(u).digest('hex').slice(0, 16);
  const lanJson = async (u, ms = 4000) => { const r = await fetch(u, { signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r; };

  function ask(port, host, msg, ms, onMsg) { // kurze Rundfrage im Heimnetz
    return new Promise(done => {
      let s; try { s = dgram.createSocket({ type: 'udp4', reuseAddr: true }); } catch { return done(); }
      s.on('message', (m, r) => { try { onMsg(m, r); } catch {} }); s.on('error', () => {});
      s.bind(0, () => { try { s.setBroadcast(true); } catch {} for (let i = 0; i < 2; i++) setTimeout(() => s.send(msg, port, host, () => {}), i * 300); });
      setTimeout(() => { try { s.close(); } catch {} done(); }, ms);
    });
  }
  function hdhrAsk() { // Suchpaket von HDHomeRun: Typ 2, "alle Tuner", CRC32 am Ende
    const b = Buffer.from('0002000c0104000000010204ffffffff', 'hex'); let c = ~0;
    for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 0xEDB88320 : 0); }
    const e = Buffer.alloc(4); e.writeUInt32LE(~c >>> 0); return Buffer.concat([b, e]);
  }
  function parseList(text, src) {
    const out = []; let inf = null;
    for (const raw of text.split(/\r?\n/)) {
      const l = raw.trim();
      if (l.startsWith('#EXTINF')) inf = { name: l.slice(l.lastIndexOf(',') + 1).replace(/^\d+\.\s*/, '').trim(), logo: (l.match(/tvg-logo="(https?:[^"]*)"/) || [])[1] || '', radio: /radio/i.test((l.match(/group-title="([^"]*)"/) || [])[1] || '') };
      else if (/^(rtsp|satip|https?):\/\//i.test(l) && inf) { out.push({ name: inf.name || 'Sender', logo: inf.logo, radio: inf.radio, url: l, src }); inf = null; }
    }
    return out;
  }
  const fromM3u = async (url, src) => parseList(await (await lanJson(url)).text(), src);
  async function fromHdhr(base) {
    const d = await (await lanJson(base + '/discover.json')).json(), L = await (await lanJson(d.LineupURL && await ownNet(d.LineupURL) ? d.LineupURL : base + '/lineup.json')).json();
    const src = d.FriendlyName || 'HDHomeRun';
    return { src, items: L.filter(x => x.URL && !x.DRM).map(x => ({ name: String(x.GuideName || x.GuideNumber), logo: '', url: x.URL, src })) };
  }
  async function scan(extra) {
    const found = [], add = (name, items) => { if (items.length && !found.some(f => f.name === name)) found.push({ name, items }); }, bases = new Set(), sat = new Set();
    await Promise.all([
      ask(65001, '255.255.255.255', hdhrAsk(), 2500, (m, r) => { if (m.readUInt16BE(0) === 3) bases.add('http://' + r.address); }),
      ask(1900, '239.255.255.250', Buffer.from('M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: urn:ses-com:device:SatIPServer:1\r\n\r\n'), 3000, m => { const l = String(m).match(/^location:\s*(\S+)/im); if (l) sat.add(l[1]); }),
    ]);
    const box = async h => { let all = []; for (const [f, radio] of [['tvhd', 0], ['tvsd', 0], ['radio', 1]]) try { all.push(...(await fromM3u(`http://${h}/dvb/m3u/${f}.m3u`, 'FRITZ!Box')).map(x => ({ ...x, radio: !!radio }))); } catch {} return all; };
    await Promise.all([
      ...[...bases].map(async b => { try { const r = await fromHdhr(b); add(r.src, r.items); } catch {} }),
      ...[...sat].map(async loc => { try { if (!await ownNet(loc)) return; const xml = await (await lanJson(loc)).text(), name = (xml.match(/<friendlyName>([^<]*)/) || [])[1] || 'SAT>IP', m = (xml.match(/X_SATIPM3U[^>]*>([^<]+)</) || [])[1]; if (/fritz/i.test(name)) return; const items = m ? await fromM3u(new URL(m.replace(/&amp;/g, '&'), loc).href, name) : []; items.length ? add(name, items) : found.push({ name, items: [], hint: true }); } catch {} }),
      (async () => { if (await ownNet('http://fritz.box')) add('FRITZ!Box', await box('fritz.box')); })(),
      ...[...new Set([...(tuner.eigene || []), ...(extra ? [extra] : [])])].map(async u => {
        if (!await ownNet(u)) { if (u !== extra) return; throw new Error('Die Adresse muss zu einem Gerät in deinem eigenen Netz gehören.'); }
        const name = new URL(u).hostname; let items = [], r = null;
        try { items = await fromM3u(u, name); } catch {}
        if (!items.length) try { r = await fromHdhr(new URL(u).origin); } catch {}
        if (r) add(r.src, r.items); else add(name, items);
        if (extra === u) { if (!items.length && !r) throw new Error('Unter dieser Adresse habe ich keine Senderliste gefunden.'); tuner.eigene = [...new Set([...(tuner.eigene || []), u])]; }
      }),
    ]);
    const seen = new Set(), list = [];
    for (const f of found) for (const x of f.items) { const k = keyOf(x.url); if (seen.has(k) || !await ownNet(x.url)) continue; seen.add(k); list.push({ ...x, k }); }
    tuner.quellen = found.map(f => ({ name: f.name, n: f.items.length, hint: !!f.hint })); tuner.sender = list; tuner.t = Date.now(); saveJ('tuner.json', tuner);
  }
  const pubTuner = () => ({ quellen: tuner.quellen, eigene: tuner.eigene || [], sender: tuner.sender.map(({ url, ...x }) => x), ffmpeg: !!ffmpeg(), inst });

  // Ein Sender = ein FFmpeg-Prozess, der den Empfang in kleine HLS-Stücke für den Browser umpackt.
  const TN = file('tuner'); fs.rmSync(TN, { recursive: true, force: true });
  const live = new Map(); // sid -> { k, proc, dir, seen, err }
  const end = sid => { const s = live.get(sid); if (!s) return; live.delete(sid); s.dead = true; try { s.proc.kill(); } catch {} setTimeout(() => fs.rm(s.dir, { recursive: true, force: true }, () => {}), 1500); };
  setInterval(() => { for (const [id, s] of live) if (Date.now() - s.seen > 45000) end(id); }, 10000).unref();
  process.on('exit', () => { for (const s of live.values()) try { s.proc.kill(); } catch {} });
  function run(s, url, recode) {
    const rtsp = /^(rtsp|satip):/i.test(url);
    const a = ['-hide_banner', '-nostdin', ...(rtsp ? ['-rtsp_transport', 'udp', '-buffer_size', '4000000'] : ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5']), '-fflags', '+genpts+discardcorrupt', '-i', url,
      ...(s.x.radio ? ['-map', '0:a:0', '-vn'] : ['-map', '0:v:0', '-map', '0:a:0?', ...(recode ? ['-vf', 'yadif=deint=interlaced', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-g', '75', '-pix_fmt', 'yuv420p'] : ['-c:v', 'copy'])]),
      '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-f', 'hls', '-hls_time', '3', '-hls_list_size', '10', '-hls_flags', 'delete_segments+omit_endlist', '-hls_segment_filename', path.join(s.dir, 's%d.ts'), path.join(s.dir, 'index.m3u8')];
    const p = s.proc = spawn(ffmpeg(), a, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); let log = '';
    p.stderr.on('data', d => { if (log.length > 20000 && s.ok) return; log = (log + d).slice(-40000);
      if (!recode && !s.ok && !s.swap && /Stream #0:\d+.*Video: (mpeg2video|hevc|mpeg4|vc1)/.test(log)) { s.x.recode = true; saveJ('tuner.json', tuner); s.swap = true; p.kill(); } });
    p.on('error', e => { s.err = e.message; });
    p.on('exit', () => {
      if (s.dead || s.proc !== p) return;
      if (s.swap) { s.swap = false; for (const f of fs.readdirSync(s.dir)) fs.rmSync(path.join(s.dir, f), { force: true }); return run(s, url, true); } // Reste des ersten Versuchs weg, dann umwandeln
      if (rtsp && !s.ok && !s.alt) { s.alt = true; return run(s, url.replace(/^\w+:/, m => /^rtsp/i.test(m) ? 'satip:' : 'rtsp:'), recode); } // SAT>IP-Geräte brauchen einen eigenen Dialekt
      s.err = /503|busy|No More Sessions/i.test(log) ? 'Alle Empfänger des Geräts sind gerade belegt.' : 'Das Empfangsgerät liefert kein Bild.'; s.dead = true;
    });
  }
  async function open(k) { // liefert die Kennung, sobald das erste Bild da ist
    const x = tuner.sender.find(y => y.k === k); if (!x) throw Object.assign(new Error('Sender nicht gefunden. Bitte den Empfang neu suchen.'), { final: true });
    if (!ffmpeg()) throw Object.assign(new Error('Für den eigenen Empfang fehlt FFmpeg.'), { final: true });
    let [sid, s] = [...live].find(([, v]) => v.k === k && !v.dead) || [];
    if (!s) {
      sid = crypto.randomBytes(16).toString('hex'); s = { k, x, dir: path.join(TN, sid), seen: Date.now() }; fs.mkdirSync(s.dir, { recursive: true }); live.set(sid, s); run(s, x.url, !!x.recode);
    }
    s.seen = Date.now(); const idx = path.join(s.dir, 'index.m3u8');
    for (let i = 0; i < 120 && (s.swap || !fs.existsSync(idx)); i++) { if (s.dead) break; await sleep(250); }
    if (!fs.existsSync(idx)) { const m = s.err || 'Das Empfangsgerät antwortet nicht.'; end(sid); throw new Error(m); }
    s.ok = true; return sid;
  }
  const playTuner = async (req, res, u) => { try { const sid = await open(u.searchParams.get('k') || ''); res.writeHead(302, { Location: `/tn/${sid}/index.m3u8`, 'Cache-Control': 'no-store' }); res.end(); } catch (e) { json(res, 502, { error: e.message }); } };
  function serveTn(req, res, m) { // Kennung ist zufällig und gilt nur, solange der Sender läuft
    const s = live.get(m[1]); if (!s) { res.writeHead(404); return res.end(); }
    s.seen = Date.now(); const f = fs.createReadStream(path.join(s.dir, m[2]));
    f.on('open', () => res.writeHead(200, { 'Content-Type': m[2].endsWith('.ts') ? 'video/mp2t' : 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' }));
    f.on('error', () => { if (!res.headersSent) res.writeHead(404); res.end(); }); f.pipe(res);
  }

  // ---------- Werbung in Aufnahmen ----------
  const queue = []; let busy = false;
  function measure(dir, lists) {
    return new Promise((ok, no) => {
      const ins = lists.map((t, i) => { const f = path.join(dir, `pruef${i}.m3u8`); fs.writeFileSync(f, t); return f; });
      const p = spawn(ffmpeg(), ['-hide_banner', '-nostdin', '-nostats', ...ins.flatMap(f => ['-allowed_extensions', 'ALL', '-i', f]), '-map', '0:v:0', '-vf', 'scale=160:-2,blackdetect=d=0.05:pix_th=0.10:pic_th=0.97', '-map', (ins.length - 1) + ':a:0', '-af', 'silencedetect=n=-50dB:d=0.05', '-f', 'null', '-'], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      try { os.setPriority(p.pid, os.constants.priority.PRIORITY_LOW); } catch {}
      let log = ''; p.stderr.on('data', d => { log += String(d).split('\n').filter(l => /black_start|silence_|rror/.test(l)).join('\n') + '\n'; if (log.length > 5e6) p.kill(); });
      const done = c => { ins.forEach(f => fs.rm(f, { force: true }, () => {})); c === 0 ? ok(blocksFrom(log)) : no(new Error('FFmpeg ' + c + ' ' + log.slice(-200))); };
      p.on('error', no); p.on('exit', done);
    });
  }
  async function work() {
    if (busy) return; busy = true;
    for (let j; (j = queue.shift());) { try { j.r.werbung = await measure(j.dir, j.lists()); } catch (e) { j.r.werbung = []; console.error('Werbung suchen:', e.message); } delete j.r.sucht; j.save(); }
    busy = false;
  }
  function findAds(r, st, dir, lists, save) { // nach der Aufnahme; nutzt zuerst die Kennzeichnung des Senders
    if (r.werbung || r.sucht) return; const own = blocksOf(st.tracks.v ? st.tracks.v.segs : []);
    if (own.length) { r.werbung = own; return save(); }
    if (!ffmpeg() || !(r.secs > 300)) return;
    r.sucht = true; queue.push({ r, dir, lists, save }); work();
  }

  // ---------- Täglicher Sender-Test (läuft auf GitHub, Ergebnis für alle) ----------
  const STATUS = process.env.IPTV_DATA && process.env.IPTV_STATUS_URL || 'https://raw.githubusercontent.com/OpenWars2011/iptv-player/daten/status.json';
  let stat = loadJ('status.json', null), statTry = 0;
  async function status() {
    if ((!stat || Date.now() - stat.geholt > 6 * 3600e3) && Date.now() - statTry > 10 * 60000) {
      statTry = Date.now();
      try { const r = await fetch(STATUS, { headers: { 'User-Agent': 'IPTV-Player/' + VERSION }, signal: AbortSignal.timeout(8000) }); if (r.ok) { const d = await r.json(); if (Array.isArray(d.ok) && Array.isArray(d.tot)) { stat = { t: d.t, ok: d.ok, tot: d.tot, geholt: Date.now() }; saveJ('status.json', stat); } } } catch {}
    }
    return stat && Date.now() - stat.t < 4 * 864e5 ? stat : { t: 0, ok: [], tot: [] };
  }

  // ---------- Läuft der Titel auch bei einem Streaming-Dienst? (Wikidata, freie Daten) ----------
  const WD = 'https://www.wikidata.org/w/api.php?format=json&', enc = encodeURIComponent, DIENST = {
    P1874: ['Netflix', x => 'https://www.netflix.com/title/' + enc(x)], P14440: ['Prime Video', x => 'https://www.primevideo.com/detail/' + enc(x)], P8055: ['Prime Video', x => 'https://www.primevideo.com/detail/' + enc(x)],
    P7595: ['Disney+', x => 'https://www.disneyplus.com/movies/wd/' + enc(x)], P7596: ['Disney+', x => 'https://www.disneyplus.com/series/wp/' + enc(x)],
    P9586: ['Apple TV', x => 'https://tv.apple.com/movie/' + enc(x)], P9751: ['Apple TV', x => 'https://tv.apple.com/show/' + enc(x)],
  };
  const dienste = cl => { const links = []; for (const [p, [name, url]] of Object.entries(DIENST)) for (const c of cl[p] || []) if (c.rank !== 'deprecated' && !(c.qualifiers || {}).P582 && c.mainsnak.datavalue && !links.some(l => l.name === name)) links.push({ name, url: url(c.mainsnak.datavalue.value) }); return links; };
  dienste.P = Object.keys(DIENST);
  const woCache = new Map(), plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  async function wo(q) {
    const k = plain(q); if (k.length < 2) return []; const c = woCache.get(k); if (c && Date.now() - c.t < 864e5) return c.d;
    const g = async p => { const r = await fetch(WD + p, { headers: { 'User-Agent': 'IPTV-Player/' + VERSION + ' (Open-Source)' }, signal: AbortSignal.timeout(9000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
    const hits = ((await g('action=wbsearchentities&language=de&uselang=de&type=item&limit=10&search=' + enc(q))).search || []).filter(h => [h.label, ...(h.aliases || []), h.match && h.match.text].some(x => plain(x) === k));
    let out = [];
    if (hits.length) {
      const e = (await g('action=wbgetentities&props=claims&ids=' + hits.map(h => h.id).join('|'))).entities || {};
      out = hits.map(h => {
        return { title: h.label, info: String(h.description || '').slice(0, 120), links: dienste((e[h.id] || {}).claims || {}) };
      }).filter(x => x.links.length).slice(0, 3);
    }
    woCache.set(k, { t: Date.now(), d: out }); if (woCache.size > 300) woCache.delete(woCache.keys().next().value);
    return out;
  }

  // ---------- Von unterwegs: verschlüsselt über Tailscale (eigenes privates Netz, kein offener Port) ----------
  const isTs = ip => { const p = ip.split('.').map(Number); return p[0] === 100 && p[1] >= 64 && p[1] < 128; };
  const fern = () => ctx.lanAddresses().filter(isTs)[0] || '';
  const fernInfo = () => ({ an: !!config.unterwegs, ip: fern(), da: !!fern() || [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].some(d => d && fs.existsSync(path.join(d, 'Tailscale'))) });

  const local = (req, res) => isLocalReq(req) || (json(res, 403, { error: 'Das geht nur direkt am PC.' }), false);
  let scanning = null;
  async function handle(req, res, u) {
    const p = u.pathname, P = req.method === 'POST';
    if (p === '/sender-status') return json(res, 200, await status());
    if (p === '/wo') return json(res, 200, { items: await wo((u.searchParams.get('q') || '').slice(0, 120)) });
    if (p === '/tuner') return playTuner(req, res, u);
    if (p === '/tuner/liste') return json(res, 200, pubTuner());
    if (p === '/tuner/suchen' && P) {
      const b = await readBody(req, 2000), extra = String(b.url || '').trim(); if (!local(req, res)) return;
      if (extra && !/^https?:\/\/[^\s]{3,300}$/.test(extra)) return json(res, 400, { error: 'Bitte eine Adresse eingeben, die mit http:// beginnt.' });
      try { await (scanning = scanning && !extra ? scanning : scan(extra)); } catch (e) { return json(res, 400, { error: e.message }); } finally { scanning = null; }
      return json(res, 200, pubTuner());
    }
    if (p === '/tuner/weg' && P) { if (!local(req, res)) return; Object.assign(tuner, { quellen: [], sender: [], eigene: [] }); saveJ('tuner.json', tuner); return json(res, 200, pubTuner()); }
    if (p === '/ffmpeg') return json(res, 200, { da: !!ffmpeg(), ...inst });
    if (p === '/ffmpeg/install' && P) { if (!local(req, res)) return; if (!ffmpeg()) installFfmpeg(); return json(res, 200, { ok: true }); }
    if (p === '/fern' && !P) return json(res, 200, fernInfo());
    if (p === '/fern' && P) { if (!local(req, res)) return; config.unterwegs = !!(await readBody(req, 500)).an; ctx.saveConfig(); json(res, 200, fernInfo()); return void setTimeout(ctx.relisten, 300); }
    json(res, 404, { error: 'Nicht gefunden' });
  }
  const OWN = /^\/(sender-status|wo|tuner(\/(liste|suchen|weg))?|ffmpeg(\/install)?|fern)$/;
  return {
    handle: (req, res, u) => OWN.test(u.pathname) ? handle(req, res, u) : null,
    open: (req, res, u) => { const m = u.pathname.match(/^\/tn\/([a-f0-9]{32})\/(index\.m3u8|s\d+\.ts)$/); if (!m) return false; serveTn(req, res, m); return true; },
    dienste, playTuner, findAds, fern, isTs,
    sender: () => ffmpeg() ? tuner.sender.map(x => ({ k: x.k, name: x.name, logo: x.logo || '', radio: !!x.radio })) : [],
    source: async k => `http://127.0.0.1:${PORT}/tn/${await open(k)}/index.m3u8`, // für Aufnahmen und Zurückspulen
  };
};
module.exports.blocksFrom = blocksFrom; module.exports.blocksOf = blocksOf;
