// Prüft eigenen TV-Empfang und Werbeerkennung mit echtem FFmpeg und einem simulierten HDHomeRun (läuft auf GitHub).
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn, spawnSync, execFileSync } = require('child_process');
const D = fs.mkdtempSync(path.join(os.tmpdir(), 'iptv-')); process.env.IPTV_DATA = D; process.env.PORT = '8791';
const must = (ok, was) => { console.log((ok ? '✓ ' : '✗ ') + was); if (!ok) process.exitCode = 1; }, sleep = ms => new Promise(r => setTimeout(r, ms));
const SRC = (codec) => ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440', ...codec, '-g', '25', '-c:a', 'mp2', '-f', 'mpegts', 'pipe:1'];
http.createServer((q, r) => { // das "Gerät"
  if (q.url === '/discover.json') return r.end(JSON.stringify({ FriendlyName: 'HDHomeRun Test', LineupURL: 'http://127.0.0.1:8792/lineup.json' }));
  if (q.url === '/lineup.json') return r.end(JSON.stringify([{ GuideNumber: '1', GuideName: 'Alt SD', URL: 'http://127.0.0.1:8792/auto/v1' }, { GuideNumber: '2', GuideName: 'Neu HD', URL: 'http://127.0.0.1:8792/auto/v2' }, { GuideName: 'Gesperrt', URL: 'http://127.0.0.1:8792/auto/v3', DRM: 1 }, { GuideName: 'Fremd', URL: 'http://93.184.216.34/x' }]));
  const c = q.url === '/auto/v1' ? ['-c:v', 'mpeg2video'] : q.url === '/auto/v2' ? ['-c:v', 'libx264', '-preset', 'ultrafast'] : null; if (!c) { r.writeHead(404); return r.end(); }
  const p = spawn('ffmpeg', SRC(c)); r.writeHead(200, { 'Content-Type': 'video/mpeg' }); p.stdout.pipe(r); q.on('close', () => p.kill());
}).listen(8792);
require('../server.js');
const B = 'http://localhost:8791'; let ck = '';
const f = async (p, b) => { const r = await fetch(B + p, { method: b ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie: ck }, body: b && JSON.stringify(b) }); if (r.headers.get('set-cookie')) ck = r.headers.get('set-cookie').split(';')[0]; return r; };
async function tuner() {
  await sleep(700); await f('/api/gast', {}); const t = await (await f('/tuner/suchen', { url: 'http://127.0.0.1:8792/' })).json();
  must(t.ffmpeg && t.sender.length === 2 && t.sender.every(s => !s.url), 'Gerät gefunden, gesperrte und fremde Sender aussortiert: ' + JSON.stringify(t.sender || t));
  for (const s of t.sender) {
    const t0 = Date.now(), r = await f('/tuner?k=' + s.k), m = await r.text(), seg = m.split('\n').filter(l => l.endsWith('.ts')); must(r.ok && seg.length > 0, `${s.name} startet nach ${Date.now() - t0} ms`); if (!seg.length) { console.log(r.status, m); continue; }
    const file = path.join(D, s.k + '.ts'); fs.writeFileSync(file, Buffer.from(await (await fetch(new URL(seg[0], r.url))).arrayBuffer()));
    const c = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file]).toString().split(/\s+/).filter(Boolean); must(c.includes('h264') && c.includes('aac'), `${s.name} kommt als ${c.join(' + ')}`);
  }
  const s = t.sender[1], now = Date.now(), r = await (await f('/rec', { path: '/tuner?k=' + s.k, name: s.name, title: 'Test', start: now, stop: now + 70000 })).json(); await sleep(22000);
  const l = (await (await f('/rec')).json()).items || []; must(l[0] && l[0].secs >= 8, 'Aufnahme vom eigenen Empfang läuft: ' + JSON.stringify(l[0] || r)); if (l[0]) await f(`/rec/${l[0].id}/stop`, {});
}
async function werbung() { // 7 Minuten Bild, Werbeblock von 2:00 bis 5:00 mit Spots zu 30 Sekunden, dazu ein einzelner Filmschnitt bei 6:20
  const dir = path.join(D, 'w'); fs.mkdirSync(dir); const cuts = [120, 150, 180, 210, 240, 270, 300, 380], on = cuts.map(c => `between(t,${c - .2},${c + .2})`).join('+');
  const p = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=420', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=420', '-vf', `drawbox=color=black:t=fill:enable='${on}'`, '-af', `volume=0:enable='${on}'`, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-c:a', 'aac', '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod', path.join(dir, 'x.m3u8')]);
  if (p.status) console.log(String(p.stderr));
  const x = require('../extra-server.js')({ DATA_DIR: D, config: {}, PORT: 1, VERSION: 't', json() {}, lanAddresses: () => [] }), r = { secs: 420 };
  await new Promise(ok => x.findAds(r, { tracks: { v: { segs: [] } } }, dir, () => [fs.readFileSync(path.join(dir, 'x.m3u8'), 'utf8')], ok));
  must(r.werbung.length === 1 && Math.abs(r.werbung[0][0] - 120) < 1 && Math.abs(r.werbung[0][1] - 300) < 1, 'Werbeblock erkannt: ' + JSON.stringify(r.werbung));
}
Promise.all([tuner(), werbung()]).catch(e => { console.error(e); process.exitCode = 1; }).finally(() => process.exit());
