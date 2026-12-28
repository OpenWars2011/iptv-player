// Erweiterungen für den IPTV-Player-Server: Zurückspulen (Zwischenspeicher), Aufnahmen,
// Mediathek-Suche und Handy-Fernbedienung. Wird von server.js eingebunden.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

module.exports = ctx => {
  const { upstream, json, readBody, resolveSource, DATA_DIR, DEFAULT_UA, config } = ctx;
  const EventEmitter = require('events').EventEmitter;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const newId = () => crypto.randomBytes(8).toString('hex');

  // ---------- Laden ----------
  async function load(url, headers, sig) {
    const fake = new EventEmitter();
    const stop = () => fake.emit('close');
    if (sig) sig.on('stop', stop);
    const timer = setTimeout(stop, 25000);
    try {
      const up = await upstream(url, { 'User-Agent': DEFAULT_UA, Accept: '*/*', ...headers }, fake);
      if (up.statusCode < 200 || up.statusCode >= 300) { up.resume(); throw new Error('HTTP ' + up.statusCode); }
      const chunks = []; let n = 0;
      for await (const c of up) { chunks.push(c); n += c.length; if (n > 80e6) throw new Error('Datei zu gross'); }
      if (!up.complete) throw new Error('Übertragung abgebrochen');
      return { buf: Buffer.concat(chunks), url: up.finalUrl };
    } finally { clearTimeout(timer); if (sig) sig.off('stop', stop); }
  }
  const attrs = s => { const o = {}; s.replace(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g, (_, k, v) => { o[k] = v.replace(/^"|"$/g, ''); }); return o; };

  // ---------- Playlists lesen ----------
  function pickVariant(text, base, maxHeight) {
    const lines = text.split(/\r?\n/), vars = [], audio = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim();
      if (l.startsWith('#EXT-X-STREAM-INF:')) {
        let j = i + 1; while (j < lines.length && (!lines[j].trim() || lines[j].startsWith('#'))) j++;
        if (lines[j]) { const a = attrs(l.slice(18)); vars.push({ url: new URL(lines[j].trim(), base).href, bw: +a.BANDWIDTH || 0, h: +(a.RESOLUTION || '').split('x')[1] || 0, audio: a.AUDIO, codecs: a.CODECS, res: a.RESOLUTION }); }
      } else if (l.startsWith('#EXT-X-MEDIA:')) {
        const a = attrs(l.slice(13)); if (a.TYPE === 'AUDIO' && a.URI) audio.push({ ...a, url: new URL(a.URI, base).href });
      }
    }
    if (!vars.length) return null;
    const fit = vars.filter(v => !v.h || v.h <= maxHeight);
    const v = (fit.length ? fit : vars).sort((a, b) => fit.length ? b.bw - a.bw : a.bw - b.bw)[0];
    const group = audio.filter(a => a['GROUP-ID'] === v.audio);
    return { v, a: group.find(x => x.DEFAULT === 'YES') || group[0] || null };
  }
  function parseMedia(text, base) {
    const segs = []; let seq = 0, dur = 0, ad = 0, disc = false, map = null, key = null, target = 6, end = false;
    for (const raw of text.split(/\r?\n/)) {
      const l = raw.trim(); if (!l) continue;
      if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = +l.slice(22) || 0;
      else if (l.startsWith('#EXT-X-TARGETDURATION:')) target = +l.slice(22) || 6;
      else if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8)) || target;
      else if (l === '#EXT-X-DISCONTINUITY') disc = true;
      else if (/^#EXT-X-CUE-OUT/.test(l)) { if (!ad || !l.includes('CONT')) { const n = l.match(/CUE-OUT(?:-CONT)?:(?:.*?DURATION=)?([\d.]+)(?:\/([\d.]+))?/i); ad = n ? (n[2] ? Math.max(1, n[2] - n[1]) : +n[1] || 1) : 180; } } // Sender kennzeichnet Werbung
      else if (l.startsWith('#EXT-X-CUE-IN')) ad = 0;
      else if (l.startsWith('#EXT-X-BYTERANGE')) throw new Error('Dieses Streamformat wird nicht unterstützt');
      else if (l.startsWith('#EXT-X-MAP:')) { const a = attrs(l.slice(11)); if (a.BYTERANGE) throw new Error('Dieses Streamformat wird nicht unterstützt'); map = new URL(a.URI, base).href; }
      else if (l.startsWith('#EXT-X-KEY:')) { const a = attrs(l.slice(11)); key = !a.METHOD || a.METHOD === 'NONE' ? null : { method: a.METHOD, uri: a.URI ? new URL(a.URI, base).href : '', iv: a.IV || '', format: a.KEYFORMAT || 'identity' }; }
      else if (l === '#EXT-X-ENDLIST') end = true;
      else if (!l.startsWith('#')) { segs.push({ seq: seq + segs.length, dur, disc, map, key, ad: ad > .5, url: new URL(l, base).href }); disc = false; ad = Math.max(0, ad - dur); }
    }
    return { segs, target, end };
  }

  // ---------- Rekorder: speichert einen Live-Stream laufend auf die Festplatte ----------
  // Grundlage für Zurückspulen (maxSecs = Ringspeicher) und Aufnahmen (alles behalten).
  class Recorder {
    constructor({ src, dir, maxSecs = 0, keepEncrypted = false, maxHeight = 720, saved = null }) {
      Object.assign(this, { src, dir, maxSecs, keepEncrypted, maxHeight });
      this.sig = new EventEmitter(); this.sig.setMaxListeners(50);
      this.tracks = saved ? saved.tracks : {}; this.info = saved ? saved.info : null;
      for (const t of Object.values(this.tracks)) t.resume = true;
      this.stopped = false; this.error = ''; this.bytes = saved ? saved.bytes : 0;
      fs.mkdirSync(dir, { recursive: true });
    }
    get secs() { const t = this.tracks.v; return t ? t.segs.reduce((n, s) => n + s.dur, 0) : 0; }
    state() { return { tracks: this.tracks, info: this.info, bytes: this.bytes }; }
    async run() {
      let fails = 0;
      while (!this.stopped) {
        const before = this.secs;
        try { await this.session(); if (!this.stopped) this.stopped = true; return; } // Stream regulär zu Ende
        catch (e) {
          if (this.stopped) return;
          this.error = e.message;
          if (e.final) { this.stopped = true; throw e; }
          fails = this.secs > before ? 1 : fails + 1;
          if (fails > 6) { this.stopped = true; throw e; }
          await sleep(1500 * fails);
          for (const t of Object.values(this.tracks)) t.resume = true; // neue Verbindung -> Sprung markieren
        }
      }
    }
    async session() {
      const { url, headers } = await resolveSource(this.src);
      const m = await load(url, headers, this.sig);
      const text = m.buf.toString('utf8').replace(/^\uFEFF/, '');
      if (!text.trimStart().startsWith('#EXTM3U')) throw Object.assign(new Error('Nur Live-TV-Streams lassen sich speichern'), { final: true });
      const p = pickVariant(text, m.url, this.maxHeight);
      this.info = p ? { bw: p.v.bw, codecs: p.v.codecs, res: p.v.res, audio: !!p.a } : { bw: 3e6, audio: false };
      const jobs = p ? [['v', p.v.url], ...(p.a ? [['a', p.a.url]] : [])] : [['v', m.url]];
      let failed = null;
      await Promise.all(jobs.map(([k, u]) => this.track(k, u, headers).catch(e => { failed = failed || e; this.sig.emit('stop'); })));
      if (failed) throw failed;
    }
    async track(kind, url, headers) {
      const t = this.tracks[kind] = this.tracks[kind] || { segs: [], n: 0, drop: 0, dropDisc: 0 };
      let last = -1, bad = 0; const maps = {};
      let halt = false; const onStop = () => { halt = true; }; this.sig.on('stop', onStop);
      try {
        while (!this.stopped && !halt) {
          const t0 = Date.now(); let pl;
          try { const r = await load(url, headers, this.sig); pl = parseMedia(r.buf.toString('utf8'), r.url); bad = 0; }
          catch (e) { if (this.stopped || halt) return; if (/Format|format/.test(e.message)) e.final = true; if (e.final || ++bad > 4) throw e; await sleep(1500); continue; }
          let fresh = pl.segs.filter(s => s.seq > last);
          if (last >= 0 && pl.segs.length && pl.segs[pl.segs.length - 1].seq < last - 5) { fresh = pl.segs.slice(-2); t.resume = true; } // Zähler zurückgesetzt
          if (last < 0) fresh = pl.segs.slice(this.maxSecs ? -8 : -3);
          for (const s of fresh) {
            if (this.stopped || halt) return;
            if (s.key) {
              if (!this.keepEncrypted) throw Object.assign(new Error('Dieser Sender ist verschlüsselt und kann nicht aufgenommen werden'), { final: true });
              if (s.key.method !== 'AES-128' || s.key.format !== 'identity') throw Object.assign(new Error('Dieser Sender ist kopiergeschützt'), { final: true });
            }
            let map = null;
            if (s.map) {
              if (!maps[s.map]) { const r = await load(s.map, headers, this.sig); const f = kind + 'init' + t.n + '.mp4'; fs.writeFileSync(path.join(this.dir, f), r.buf); maps[s.map] = f; }
              map = maps[s.map];
            }
            let buf;
            try { buf = (await load(s.url, headers, this.sig)).buf; }
            catch (e) { if (this.stopped || halt) return; last = s.seq; t.resume = true; if (++bad > 6) throw e; continue; } // Lücke statt Abbruch
            const f = kind + (t.n++) + (map ? '.m4s' : '.ts');
            fs.writeFileSync(path.join(this.dir, f), buf); this.bytes += buf.length;
            t.segs.push({ f, dur: s.dur, size: buf.length, disc: !!(s.disc || t.resume), map, ...(s.ad ? { ad: 1 } : {}),
              key: s.key ? { uri: s.key.uri, iv: s.key.iv || '0x' + s.seq.toString(16).padStart(32, '0'), h: headers } : null });
            t.resume = false; last = s.seq; this.error = '';
            if (this.maxSecs) this.trim(t);
            if (this.onSeg) this.onSeg();
          }
          if (pl.end) return;
          await sleep(Math.max(500, Math.min(pl.target, 6) * 500 - (Date.now() - t0)));
        }
      } finally { this.sig.off('stop', onStop); }
    }
    trim(t) {
      let sum = t.segs.reduce((n, s) => n + s.dur, 0);
      while (t.segs.length > 3 && sum - t.segs[0].dur > this.maxSecs) {
        const s = t.segs.shift(); sum -= s.dur; t.drop++; if (s.disc) t.dropDisc++; this.bytes -= s.size;
        fs.unlink(path.join(this.dir, s.f), () => {});
      }
    }
    stop() { this.stopped = true; this.sig.emit('stop'); }
  }

  function masterOf(st) {
    const i = st.info || {}; let out = '#EXTM3U\n#EXT-X-VERSION:6\n';
    if (i.audio) out += '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Ton",DEFAULT=YES,AUTOSELECT=YES,URI="a.m3u8"\n';
    return out + `#EXT-X-STREAM-INF:BANDWIDTH=${i.bw || 3e6}${i.res ? ',RESOLUTION=' + i.res : ''}${i.codecs ? `,CODECS="${i.codecs}"` : ''}${i.audio ? ',AUDIO="a"' : ''}\nv.m3u8\n`;
  }
  function mediaOf(t, done, event) {
    const max = Math.ceil(t.segs.reduce((n, s) => Math.max(n, s.dur), 1));
    let out = `#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-TARGETDURATION:${max}\n#EXT-X-MEDIA-SEQUENCE:${t.drop || 0}\n#EXT-X-DISCONTINUITY-SEQUENCE:${t.dropDisc || 0}\n`;
    if (event) out += '#EXT-X-PLAYLIST-TYPE:' + (done ? 'VOD' : 'EVENT') + '\n';
    let map = null, key = '';
    t.segs.forEach((s, i) => {
      if (s.disc && (i || t.drop)) out += '#EXT-X-DISCONTINUITY\n';
      if (s.key) { const k = `#EXT-X-KEY:METHOD=AES-128,URI="/p?u=${encodeURIComponent(s.key.uri)}${Object.keys(s.key.h || {}).length ? '&h=' + encodeURIComponent(JSON.stringify({ ua: s.key.h['User-Agent'], ref: s.key.h.Referer })) : ''}",IV=${s.key.iv}\n`; out += k; key = k; }
      else if (key) { out += '#EXT-X-KEY:METHOD=NONE\n'; key = ''; }
      if (s.map && s.map !== map) { out += `#EXT-X-MAP:URI="${s.map}"\n`; map = s.map; }
      out += `#EXTINF:${s.dur.toFixed(3)},\n${s.f}\n`;
    });
    return out + (done ? '#EXT-X-ENDLIST\n' : '');
  }
  function sendList(res, text) { res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' }); res.end(text); }
  function serveDir(res, st, dir, file, done, event) {
    if (file === 'index.m3u8') return sendList(res, masterOf(st));
    const m = file.match(/^([va])\.m3u8$/);
    if (m) { const t = st.tracks[m[1]]; if (!t || !t.segs.length) { res.writeHead(404); return res.end(); } return sendList(res, mediaOf(t, done, event)); }
    if (!/^[va](init)?\d+\.(ts|m4s|mp4)$/.test(file)) { res.writeHead(404); return res.end(); }
    const s = fs.createReadStream(path.join(dir, file));
    s.on('open', () => res.writeHead(200, { 'Content-Type': file.endsWith('.ts') ? 'video/mp2t' : 'video/mp4', 'Cache-Control': 'no-store' }));
    s.on('error', () => { if (!res.headersSent) res.writeHead(404); res.end(); });
    s.pipe(res);
  }
  function freeGB(dir) { try { const s = fs.statfsSync(dir); return s.bavail * s.bsize / 1e9; } catch { return 99; } }

  // ---------- Zurückspulen ----------
  const TS_DIR = path.join(DATA_DIR, 'zurueckspulen');
  fs.rmSync(TS_DIR, { recursive: true, force: true });
  const shifts = new Map(); // id -> { rec, email, seen }
  function endShift(id) { const s = shifts.get(id); if (!s) return; shifts.delete(id); s.rec.stop(); setTimeout(() => fs.rm(s.rec.dir, { recursive: true, force: true }, () => {}), 1500); }
  setInterval(() => { for (const [id, s] of shifts) if (Date.now() - s.seen > 90000) endShift(id); }, 15000).unref();

  async function handleTs(req, res, u, email) {
    if (u.pathname === '/ts/start') {
      const b = await readBody(req, 20000);
      for (const [id, s] of shifts) if (s.email === email && s.client === b.client) endShift(id); // pro Fenster nur einer
      if (shifts.size >= 4) return json(res, 429, { error: 'Zu viele Zwischenspeicher gleichzeitig.' });
      fs.mkdirSync(TS_DIR, { recursive: true });
      if (freeGB(TS_DIR) < 4) return json(res, 507, { error: 'Zu wenig freier Speicher zum Zurückspulen.' });
      const id = newId(), mins = Math.min(120, Math.max(10, +config.tsMinutes || 60));
      const rec = new Recorder({ src: String(b.path || ''), dir: path.join(TS_DIR, id), maxSecs: mins * 60, keepEncrypted: true });
      shifts.set(id, { rec, email, client: b.client, seen: Date.now() });
      rec.run().catch(() => {});
      return json(res, 200, { id });
    }
    const m = u.pathname.match(/^\/ts\/([a-f0-9]{16})\/([a-z0-9.]+)$/i), s = m && shifts.get(m[1]);
    if (!s || s.email !== email) return json(res, 404, { error: 'Nicht mehr vorhanden' });
    s.seen = Date.now();
    if (m[2] === 'state') return json(res, 200, { secs: s.rec.secs, bytes: s.rec.bytes, error: s.rec.error, ended: s.rec.stopped });
    if (m[2] === 'stop') { endShift(m[1]); return json(res, 200, { ok: true }); }
    serveDir(res, s.rec.state(), s.rec.dir, m[2], s.rec.stopped, false);
  }

  // ---------- Aufnahmen ----------
  const videos = path.join(os.homedir(), 'Videos');
  const REC_DEF = process.env.IPTV_DATA || !fs.existsSync(videos) ? path.join(DATA_DIR, 'aufnahmen') : path.join(videos, 'IPTV Player');
  const REC_FILE = path.join(DATA_DIR, 'aufnahmen.json');
  let recs = []; try { recs = JSON.parse(fs.readFileSync(REC_FILE, 'utf8')); } catch {}
  const running = new Map(); // id -> Recorder
  for (const r of recs) delete r.sucht;
  const saveRecs = () => { const t = REC_FILE + '.tmp'; fs.writeFileSync(t, JSON.stringify(recs, null, 1)); fs.renameSync(t, REC_FILE); };
  const recBase = () => config.recDir || REC_DEF; // auf Wunsch eine andere Festplatte oder ein NAS
  const recDir = r => path.join(r.dir || REC_DEF, r.id);
  const metaOf = r => { try { return JSON.parse(fs.readFileSync(path.join(recDir(r), 'meta.json'), 'utf8')); } catch { return null; } };
  const writeMeta = (r, rec) => { try { fs.writeFileSync(path.join(recDir(r), 'meta.json'), JSON.stringify(rec.state())); } catch {} };
  for (const r of recs) if (r.status === 'laeuft') r.status = r.stop > Date.now() ? 'geplant' : metaOf(r) ? 'fertig' : 'fehler'; // nach Neustart weiter

  function startRec(r) {
    if (!r.dir) {
      r.dir = metaOf(r) ? REC_DEF : recBase();
      try { fs.mkdirSync(path.join(r.dir, r.id), { recursive: true }); } catch { r.dir = REC_DEF; r.hinweis = 'Der gewählte Ordner war nicht erreichbar, deshalb liegt die Aufnahme auf dem PC.'; }
    }
    try { fs.mkdirSync(recDir(r), { recursive: true }); } catch { r.status = 'fehler'; r.error = 'Der Speicherort ist nicht erreichbar'; return saveRecs(); }
    if (freeGB(r.dir) < 3) { r.status = 'fehler'; r.error = 'Zu wenig freier Speicherplatz (mindestens 3 GB nötig)'; return saveRecs(); }
    const rec = new Recorder({ src: r.path, dir: recDir(r), maxHeight: 1080, saved: metaOf(r) });
    running.set(r.id, rec); r.status = 'laeuft'; delete r.error; saveRecs();
    let n = 0; rec.onSeg = () => { if (++n % 8 === 0) { writeMeta(r, rec); if (freeGB(r.dir) < 1) finishRec(r, 'Speicher voll'); } };
    rec.run().then(() => running.get(r.id) === rec && finishRec(r), e => running.get(r.id) === rec && finishRec(r, e.message));
    if (r.alt && r.alt.length) setTimeout(() => { if (running.get(r.id) === rec && !rec.secs) finishRec(r, 'Die Quelle liefert nichts'); }, 12000); // nicht lange auf eine tote Quelle warten
  }
  function ads(r) { // Werbeblöcke suchen, damit der Player sie überspringen kann
    const st = r.status === 'fertig' && metaOf(r); if (!st) return;
    extra.findAds(r, st, recDir(r), () => ['v', 'a'].filter(k => st.tracks[k] && st.tracks[k].segs.length).map(k => mediaOf(st.tracks[k], true, true)), saveRecs);
  }
  function finishRec(r, err) {
    const rec = running.get(r.id); if (!rec) return;
    running.delete(r.id); rec.stop(); writeMeta(r, rec);
    r.secs = Math.round(rec.secs); r.bytes = rec.bytes; r.audio = !!(rec.info && rec.info.audio);
    if (err && !r.secs && r.alt && r.alt.length && r.stop > Date.now() + 5000) { r.path = r.alt.shift(); fs.rmSync(recDir(r), { recursive: true, force: true }); return startRec(r); } // gesperrt oder tot: nächste Quelle
    r.status = r.secs > 0 ? 'fertig' : 'fehler'; if (err) r.error = err;
    saveRecs(); ads(r); if (r.status === 'fertig') komfort.ablegen(r).catch(e => console.error('Ablegen:', e.message));
  }
  setInterval(() => {
    const now = Date.now(); let dirty = false;
    for (const r of recs) {
      if (r.status === 'geplant' && r.start <= now) { if (r.stop <= now) { r.status = 'fehler'; r.error = 'Verpasst: PC oder Player war aus'; dirty = true; } else startRec(r); }
      else if (r.status === 'laeuft' && r.stop <= now) finishRec(r);
    }
    if (dirty) saveRecs();
  }, 3000).unref();
  const mux = require('./ts-mux.js');
  async function* fileParts(st, D) { // alle Stücke einer Aufnahme als eine Videodatei, getrennter Ton wird eingefügt
    const segs = st.tracks.v.segs;
    if (st.info && st.info.audio) {
      const M = new mux.Muxer(), A = [...st.tracks.a.segs]; let vt = 0, at = 0;
      for (const s of segs) { vt += s.dur; const snd = []; while (A.length && at < vt - .01) { const x = A.shift(); at += x.dur; try { snd.push(...M.audio(await fs.promises.readFile(path.join(D, x.f)))); } catch {} } let out; try { out = M.video(await fs.promises.readFile(path.join(D, s.f)), snd); } catch { continue; } yield out; }
    } else for (const f of [...(segs[0].map ? [segs[0].map] : []), ...segs.map(s => s.f)]) { let b; try { b = await fs.promises.readFile(path.join(D, f)); } catch { continue; } yield b; }
  }
  const komfort = require('./komfort-server.js')({ ...ctx, rec: { list: () => recs, save: () => saveRecs(), base: recBase, def: REC_DEF, dirOf: recDir, meta: metaOf, canFile: r => canFile(r), parts: fileParts } });
  const canFile = r => r.status === 'fertig' && !!r.secs && (!r.audio || (r.mux === undefined ? r.mux = mux.can(metaOf(r)) : r.mux)); // als eine Videodatei speicherbar?
  const pub = r => { const rec = running.get(r.id); return { id: r.id, name: r.name, title: r.title, logo: r.logo, start: r.start, stop: r.stop, status: r.status, error: r.error, secs: rec ? Math.round(rec.secs) : r.secs || 0, bytes: rec ? rec.bytes : r.bytes || 0, file: canFile(r), serie: !!r.serie, werbung: r.werbung || [], sucht: !!r.sucht, reihe: r.reihe || r.title, sub: r.sub || '', desc: r.desc || '', bild: !!r.bild, hinweis: r.hinweis || '', abgelegt: !!r.datei }; };

  function createRec(email, b) { // von der Seite, vom Handy oder vom Serien-Autopiloten
    const now = Date.now(), start = Math.max(now, +b.start || now), stop = Math.min(+b.stop || now + 2 * 3600e3, start + 6 * 3600e3);
    if (!/^\/(p\?u=|mk\?v=|srg\?urn=|tuner\?k=)/.test(b.path || '') || stop - start < 10000 || start > now + 14 * 864e5) return { code: 400, data: { error: 'Diese Aufnahme ist nicht möglich.' } };
    const twin = recs.find(r => r.email === email && r.name === b.name && r.status !== 'fehler' && Math.abs(r.start - start) < 5 * 60000 && Math.abs(r.stop - stop) < 15 * 60000 && r.stop > now);
    if (twin) return { code: 200, data: pub(twin) }; // schon geplant
    if (recs.filter(r => (r.status === 'geplant' || r.status === 'laeuft') && r.start < stop && r.stop > start).length >= 3) return { code: 409, data: { error: 'Es laufen in dieser Zeit schon 3 Aufnahmen.' } };
    const r = { id: newId(), email, path: b.path, name: String(b.name || '').slice(0, 120), title: String(b.title || b.name || '').slice(0, 200), logo: String(b.logo || '').slice(0, 500), start, stop, status: 'geplant', ...(Array.isArray(b.alt) ? { alt: b.alt.filter(x => typeof x === 'string' && x.length < 3000 && /^\/(p\?u=|mk\?v=|srg\?urn=|tuner\?k=)/.test(x)).slice(0, 4) } : {}), ...(b.sub ? { sub: String(b.sub).slice(0, 160) } : {}), ...(b.desc ? { desc: String(b.desc).slice(0, 500) } : {}), ...(b.reihe ? { reihe: String(b.reihe).slice(0, 160) } : {}), ...(b.serie ? { serie: b.serie } : {}) };
    recs.push(r); if (start <= now) startRec(r); saveRecs();
    return { code: 200, data: pub(r) };
  }
  async function handleRec(req, res, u, email) {
    const mine = recs.filter(r => r.email === email);
    if (u.pathname === '/rec' && req.method === 'GET') return json(res, 200, { items: mine.map(pub).sort((a, b) => b.start - a.start), dir: recBase() });
    if (u.pathname === '/rec' && req.method === 'POST') {
      const { serie, ...b } = await readBody(req, 20000), r = createRec(email, b);
      return json(res, r.code, r.data);
    }
    const m = u.pathname.match(/^\/rec\/([a-f0-9]{16})\/([a-z0-9.]+)$/i), r = m && mine.find(x => x.id === m[1]);
    if (!r) return json(res, 404, { error: 'Aufnahme nicht gefunden' });
    const rec = running.get(r.id), what = m[2];
    if (what === 'bild') { // Titelbild aus der Aufnahme, vom Player erzeugt
      const f = path.join(recDir(r), 'bild.jpg');
      if (req.method === 'POST') { const b = Buffer.from(String((await readBody(req, 700000)).d || ''), 'base64'); if (b[0] !== 0xff || b[1] !== 0xd8 || b.length < 500) return json(res, 400, { error: 'Kein Bild' }); await fs.promises.writeFile(f, b); r.bild = true; saveRecs(); return json(res, 200, { ok: true }); }
      const s = fs.createReadStream(f); s.on('open', () => res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' })); s.on('error', () => { if (!res.headersSent) res.writeHead(404); res.end(); }); return void s.pipe(res);
    }
    if (what === 'stop' && req.method === 'POST') { finishRec(r); return json(res, 200, pub(r)); }
    if (what === 'delete' && req.method === 'POST') {
      if (rec) finishRec(r);
      recs = recs.filter(x => x !== r); saveRecs();
      setTimeout(() => fs.rm(recDir(r), { recursive: true, force: true }, () => {}), rec ? 1500 : 0);
      return json(res, 200, { ok: true });
    }
    if (what === 'werbung') { if (!rec) ads(r); const x = pub(r); return json(res, 200, { werbung: x.werbung, sucht: x.sucht }); }
    const st = rec ? rec.state() : metaOf(r);
    if (!st) return json(res, 404, { error: 'Aufnahme ist leer' });
    if (what === 'datei') { // eine einzelne Videodatei (nur wenn Ton und Bild zusammen gespeichert sind)
      const split = !!(st.info && st.info.audio);
      if (rec || (split && !mux.can(st))) return json(res, 409, { error: 'Diese Aufnahme lässt sich nur im Player ansehen.' });
      const segs = st.tracks.v.segs, mp4 = !!segs[0].map;
      const name = ((r.title || r.name) + ' ' + new Date(r.start).toISOString().slice(0, 10)).replace(/[^\p{L}\p{N} ._-]/gu, '').trim() + (mp4 ? '.mp4' : '.ts');
      res.writeHead(200, { 'Content-Type': mp4 ? 'video/mp4' : 'video/mp2t', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` });
      for await (const b of fileParts(st, recDir(r))) { if (res.destroyed) return; if (!res.write(b)) await new Promise(ok => { res.once('drain', ok); res.once('close', ok); }); }
      return res.end();
    }
    serveDir(res, st, recDir(r), what, !rec, true);
  }

  // ---------- Mediathek (MediathekViewWeb: ARD, ZDF, Arte, ORF, SRF, 3sat, KiKA …) ----------
  const mCache = new Map();
  const handleMediathek = async (req, res, u) => json(res, 200, await mediathek((u.searchParams.get('q') || '').trim().slice(0, 100), (u.searchParams.get('ch') || '').slice(0, 20), Math.max(0, +u.searchParams.get('o') || 0)));
  async function mediathek(q, ch, off) {
    const key = q + '|' + ch + '|' + off, c = mCache.get(key);
    if (c && Date.now() - c.t < 10 * 60000) return c.d;
    const queries = [];
    if (q) queries.push({ fields: ['title', 'topic'], query: q });
    if (ch) queries.push({ fields: ['channel'], query: ch });
    const r = await fetch('https://mediathekviewweb.de/api/query', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'User-Agent': 'IPTV-Player/' + ctx.VERSION }, signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ queries, sortBy: 'timestamp', sortOrder: 'desc', future: false, offset: off, size: 60, duration_min: 240 }) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json(), seen = new Set();
    const items = (((j.result || {}).results) || []).filter(x => !/audiodeskription|gebärdensprache|\(hörfassung|\(originalversion mit audio/i.test(x.title) && /^https?:/.test(x.url_video || ''))
      .filter(x => { const k = x.topic + x.title + x.duration; if (seen.has(k)) return false; seen.add(k); return true; })
      .map(x => ({ ch: x.channel, topic: x.topic, title: x.title, text: String(x.description || '').slice(0, 300), t: x.timestamp * 1000, dur: x.duration, url: x.url_video_hd || x.url_video, sd: x.url_video, web: x.url_website }));
    const d = { items, more: (((j.result || {}).results) || []).length === 60 };
    mCache.set(key, { t: Date.now(), d }); if (mCache.size > 200) mCache.delete(mCache.keys().next().value);
    return d;
  }

  const extra = require('./extra-server.js')(ctx); komfort.dienste = extra.dienste;
  const mehr = require('./mehr-server.js')({ ...ctx, createRec, mediathek });
  const kino = require('./kino-server.js')(ctx), umzug = require('./umzug-server.js')(ctx);
  const haus = require('./haus-server.js')({ ...ctx, createRec, mediathek, wd: komfort.wd, recOf: id => recs.find(r => r.id === id) });

  // ---------- Team-Suche für den Sport-Alarm ----------
  async function handleTeam(req, res, u) {
    const q = (u.searchParams.get('q') || '').trim().slice(0, 60); if (q.length < 2) return json(res, 200, { items: [] });
    const r = await fetch('https://site.web.api.espn.com/apis/common/v3/search?type=team&limit=12&query=' + encodeURIComponent(q), { headers: { 'User-Agent': DEFAULT_UA }, signal: AbortSignal.timeout(12000) });
    const j = await r.json();
    json(res, 200, { items: (j.items || []).filter(t => t.id && t.sport).map(t => ({ id: String(t.id), name: t.displayName, sport: t.sport, league: t.defaultLeagueSlug || t.league || '', logo: (t.logos && t.logos[0] && t.logos[0].href) || '' })) });
  }

  // ---------- Handy als Fernbedienung ----------
  // Der Player öffnet einen Raum mit zufälligem Schlüssel. Wer den QR-Code hat, darf Befehle aus der Liste
  // unten schicken, mitschauen und Aufnahmen ansehen oder laden – keine Konten, keine Einstellungen.
  // Die Kopplung bleibt nach einem Neustart erhalten, bis man das Handy trennt (oder 90 Tage nichts passiert).
  const ROOM_FILE = path.join(DATA_DIR, 'handys.json');
  const rooms = new Map(); // token -> { email, sse, state, seen }
  try { for (const [t, r] of Object.entries(JSON.parse(fs.readFileSync(ROOM_FILE, 'utf8')))) if (/^[a-f0-9]{32}$/.test(t)) rooms.set(t, { email: r.email, seen: r.seen, tv: !!r.tv, sse: null, state: {} }); } catch {}
  const saveRooms = () => { try { fs.writeFileSync(ROOM_FILE, JSON.stringify(Object.fromEntries([...rooms].map(([t, r]) => [t, { email: r.email, seen: r.seen, tv: r.tv }])))); } catch {} };
  setInterval(saveRooms, 10 * 60000).unref();
  const CMDS = new Set(['play', 'next', 'prev', 'pause', 'mute', 'vol', 'full', 'back', 'fwd', 'live', 'search', 'view', 'rec', 'close', 'still', 'vod']);
  setInterval(() => { for (const [t, r] of rooms) { if (r.sse) r.sse.write(': ping\n\n'); if (Date.now() - r.seen > 90 * 864e5) rooms.delete(t); } }, 20000).unref();
  async function handleRcPc(req, res, u, email) { // Seite am PC (angemeldet)
    if (u.pathname === '/rc/new') {
      // Schon einmal gekoppelt? Dann denselben Schlüssel weiterverwenden, damit das Handy verbunden bleibt.
      const old = u.searchParams.get('token') || '', known = /^[a-f0-9]{32}$/.test(old) && (!rooms.has(old) || rooms.get(old).email === email);
      if (!known) for (const [t, r] of rooms) if (r.email === email && !r.sse && !r.tv) rooms.delete(t);
      const token = known ? old : crypto.randomBytes(16).toString('hex'); if (!rooms.has(token)) rooms.set(token, { email, sse: null, state: {}, seen: Date.now() }); saveRooms();
      const ip = ctx.lanAddresses().filter(a => !extra.isTs(a))[0], f = config.unterwegs && extra.fern();
      return json(res, 200, { token, lan: config.lan, url: ip ? `http://${ip}:${ctx.PORT}/fernbedienung/${token}` : '', fern: f ? `http://${f}:${ctx.PORT}/fernbedienung/${token}` : '' });
    }
    const m = u.pathname.match(/^\/rc\/([a-f0-9]{32})\/(events|report)$/), r = m && rooms.get(m[1]);
    if (!r || r.email !== email) return json(res, 404, { error: 'Raum nicht gefunden' });
    r.seen = Date.now();
    if (m[2] === 'report') { r.state = await readBody(req, 300000); r.at = Date.now(); return json(res, 200, { ok: true }); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(': verbunden\n\n'); r.sse = res; req.on('close', () => { if (r.sse === res) r.sse = null; });
  }
  async function handleRcPhone(req, res, u) { // Handy (nur mit Schlüssel); true = erledigt
    let m = u.pathname.match(/^\/fernbedienung\/([a-f0-9]{32})$/);
    if (m) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      fs.createReadStream(path.join(__dirname, 'fernbedienung.html')).pipe(res); return true;
    }
    m = u.pathname.match(/^\/rc\/([a-f0-9]{32})\/([a-z]+)(?:\/([a-f0-9]{16})\/([a-z0-9.]+))?$/i);
    if (!m) { json(res, 404, { error: 'Nicht gefunden' }); return true; }
    let r = rooms.get(m[1]);
    if (!r) { json(res, 404, { error: 'Die Verbindung ist abgelaufen. Bitte den QR-Code neu scannen.' }); return true; }
    r.seen = Date.now(); if (r.tv) r = [...rooms.values()].find(x => x.email === r.email && x.sse) || r; // App am Fernseher: Zustand vom offenen Player
    const what = m[2], T = '/rc/' + m[1];
    if (what === 'state') { const { mit, ...st } = r.state; json(res, 200, { online: !!r.sse, ...st, kann: !!(mit && r.sse) }); return true; }
    if (what === 'mit') { // hier weiterschauen: gleiche Sendung, gleiche Stelle
      const x = r.state.mit; if (!x || !r.sse) { json(res, 409, { error: 'Am PC läuft gerade nichts.' }); return true; }
      const gone = r.state.paused ? 0 : (Date.now() - r.at) / 1000;
      if (x.vod) json(res, 200, { name: x.name, vod: true, key: x.url, from: x.from || '', pos: Math.max(0, x.pos + gone - 2), url: x.url.startsWith('/rec/') ? T + x.url : x.url, via: x.url.startsWith('/rec/') ? '' : T + '/p?u=' + encodeURIComponent(x.url) });
      else json(res, 200, { name: x.name, vod: false, ch: x.url, radio: !!x.radio, url: T + x.path, shift: x.ts && x.behind > 25 ? { url: T + '/ts/' + x.ts + '/index.m3u8', behind: Math.round(x.behind + (r.state.paused ? (Date.now() - r.at) / 1000 : 0)) } : null });
      return true;
    }
    if (what === 'adressen') { const L = ctx.lanAddresses(); json(res, 200, { urls: [...(config.lan ? L.filter(a => !extra.isTs(a)).slice(0, 2) : []), ...(config.unterwegs && extra.fern() ? [extra.fern()] : [])].map(a => `http://${a}:${ctx.PORT}${T}`) }); return true; }
    if (what === 'liste') { const S = ctx.syncOf(r.email); json(res, 200, { nummern: Array.isArray(S.nummern) ? S.nummern : [], tuner: extra.sender() }); return true; } // eigene Senderliste und Antenne für die App
    if (what === 'tuner') { await extra.playTuner(req, res, u); return true; }
    if (what === 'p' || what === 'mk' || what === 'srg') { await ctx.stream[what](req, res, u); return true; }
    if (what === 'ts' && m[3] && !/^(start|stop)$/.test(m[4])) { u.pathname = '/ts/' + m[3] + '/' + m[4]; await handleTs(req, res, u, r.email); return true; }
    if (what === 'rec' && m[3] && req.method === 'GET') { u.pathname = '/rec/' + m[3] + '/' + m[4]; await handleRec(req, res, u, r.email); return true; }
    if (what === 'recs') { json(res, 200, { items: recs.filter(x => x.email === r.email).map(pub).sort((a, b) => b.start - a.start), weiter: mehr.weiterList(r.email) }); return true; }
    if (req.method !== 'POST') { json(res, 404, { error: 'Nicht gefunden' }); return true; }
    const b = await readBody(req, 20000);
    if (what === 'weiter') { json(res, mehr.weiterSet(r.email, { ...b, dev: 'Handy' }) ? 200 : 400, { ok: true }); return true; }
    if (what === 'plan') { const { serie, ...x } = b, d = createRec(r.email, x); json(res, d.code, d.data); return true; }
    if (what !== 'cmd') { json(res, 404, { error: 'Nicht gefunden' }); return true; }
    if (!CMDS.has(b.c)) { json(res, 400, { error: 'Unbekannter Befehl' }); return true; }
    if (!r.sse) { json(res, 409, { error: 'Der Player ist gerade nicht geöffnet.' }); return true; }
    r.sse.write('data: ' + JSON.stringify({ c: b.c, v: String(b.v ?? '').slice(0, 1200) }) + '\n\n');
    json(res, 200, { ok: true }); return true;
  }

  return {
    recsOf: email => recs.filter(r => r.email === email && r.secs && r.status === 'fertig').sort((a, b) => b.start - a.start),
    forget(a) { mehr.forget(a); haus.forget(a); for (const r of recs) if (r.email === a && r.status === 'geplant') { r.status = 'fehler'; r.error = 'Konto gelöscht'; } saveRecs(); for (const [t, r] of rooms) if (r.email === a) rooms.delete(t); saveRooms(); },
    castRec(req, res, id, file, email) { const r = req.method === 'GET' && /^(index|v|a)\.m3u8$|^[va](init)?\d+\.(ts|m4s|mp4)$|^datei$/.test(file) && recs.find(x => x.id === id && (!email || x.email === email)); if (!r) return json(res, 404, { error: 'Nicht gefunden' }); return handleRec(req, res, new URL(`/rec/${id}/${file}`, 'http://x'), r.email); },
    tvRaum(email) { const t = crypto.randomBytes(16).toString('hex'); rooms.set(t, { email, sse: null, state: {}, seen: Date.now(), tv: true }); saveRooms(); return t; },
    tuner: extra.playTuner, tunerSource: extra.source, fern: extra.fern,
    rename(a, b) { for (const r of recs) if (r.email === a) r.email = b; saveRecs(); for (const r of rooms.values()) if (r.email === a) r.email = b; saveRooms(); mehr.rename(a, b); haus.rename(a, b); },
    open: (req, res, u) => extra.open(req, res, u) ? true : /^\/(fernbedienung|rc)\/[a-f0-9]{32}(\/.+)?$/.test(u.pathname) && !/\/(events|report)$/.test(u.pathname) ? (handleRcPhone(req, res, u).catch(() => { try { if (!res.headersSent) json(res, 400, { error: 'Ungültige Anfrage' }); else res.end(); } catch {} }), true) : false,
    handle: (req, res, u, email) => {
      const p = u.pathname; let job;
      if (p.startsWith('/ts/')) job = handleTs(req, res, u, email);
      else if ((job = komfort.handle(req, res, u, email)));
      else if ((job = haus.handle(req, res, u, email)));
      else if ((job = kino.handle(req, res, u)));
      else if ((job = umzug.handle(req, res, u)));
      else if (p === '/rec' || p.startsWith('/rec/')) job = handleRec(req, res, u, email);
      else if (p === '/sport-team') job = handleTeam(req, res, u);
      else if (p === '/mediathek') job = handleMediathek(req, res, u);
      else if (p.startsWith('/rc/')) job = handleRcPc(req, res, u, email);
      else job = mehr.handle(req, res, u, email) || extra.handle(req, res, u);
      if (!job) return false;
      job.catch(e => { try { if (!res.headersSent) json(res, 502, { error: 'Gerade nicht erreichbar: ' + e.message }); else res.end(); } catch {} });
      return true;
    },
  };
};
