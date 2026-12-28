// Täglicher Sender-Test. Läuft auf GitHub (.github/workflows/sender-test.yml) und schreibt status.json.
// Der Player liest das Ergebnis und zeigt von Anfang an, welche Sender laufen.
// Aufruf: node tools/sender-test.js <altes status.json oder -> <neues status.json> [höchstens so viele Sender]
//
// Wichtig: GitHub testet aus den USA. Eine Absage (403, 451) oder Zeitüberschreitung heisst deshalb NICHT, dass
// der Sender tot ist, vielleicht ist er nur dort gesperrt. Als tot gilt nur, was an zwei Tagen hintereinander
// eindeutig weg war: Server existiert nicht mehr, lehnt die Verbindung ab oder die Datei gibt es nicht (404, 410).
process.env.UV_THREADPOOL_SIZE = process.env.UV_THREADPOOL_SIZE || '64'; // sonst werden nur 4 Servernamen gleichzeitig aufgelöst
const fs = require('fs'), http = require('http'), https = require('https');
const FAST = 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/', APS = 'https://www.apsattv.com/';
const LISTS = [ // dieselben öffentlichen Listen wie im Player (index.html, BUILTIN)
  'https://www.aktienkompass.app/tv/aktienkompass-tv.m3u',
  'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8',
  'https://iptv-org.github.io/iptv/index.category.m3u',
  FAST + 'plutotv_all.m3u',
  FAST + 'samsungtvplus_all.m3u',
  FAST + 'plex_all.m3u',
  FAST + 'roku_all.m3u',
  FAST + 'tubi_all.m3u',
  APS + 'freelivesports.m3u',
  APS + 'xumo.m3u',
  APS + 'localnow.m3u',
  APS + 'lg.m3u',
  APS + 'tcl.m3u',
  APS + 'vizio.m3u',
  APS + 'ssungusa.m3u',
  'https://raw.githubusercontent.com/jnk22/kodinerds-iptv/master/iptv/clean/clean.m3u',
  'https://raw.githubusercontent.com/Paradise-91/ParaTV/main/playlists/paratv/main/paratv.m3u',
  'https://raw.githubusercontent.com/LITUATUI/M3UPT/main/M3U/M3UPT.m3u',
  'https://www.tdtchannels.com/lists/tv.m3u8',
  ...['delg', 'atlg', 'chlg', 'gblg', 'frlg', 'itlg', 'eslg'].map(f => APS + f + '.m3u'),
];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
function hash(s){ let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } a = Math.imul(a ^ a >>> 16, 2246822507) ^ Math.imul(b ^ b >>> 13, 3266489909); b = Math.imul(b ^ b >>> 16, 2246822507) ^ Math.imul(a ^ a >>> 13, 3266489909); return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36); }
const foreign = u => /^https?:\/\/[^/]+(\/live)?\/[^/]+\/[^/]+\/\d+(\.(ts|m3u8))?$/i.test(u); // fremde Zugänge nie anfassen

function parse(text, out) {
  let o = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim(); let m;
    if (l.startsWith('#EXTINF')) o = { ua: (l.match(/http-user-agent="([^"]*)"/i) || [])[1], ref: (l.match(/http-referrer="([^"]*)"/i) || [])[1] };
    else if (o && (m = l.match(/^#EXTVLCOPT:http-(user-agent|referrer)=(.*)$/i))) o[m[1] === 'referrer' ? 'ref' : 'ua'] = m[2];
    else if (o && l && !l.startsWith('#')) { if (/^https?:\/\//i.test(l) && !foreign(l) && !out.has(l)) out.set(l, o); o = null; }
  }
}
// Ergebnis: 'ok' läuft, 'tot' eindeutig weg, '' unklar
function probe(url, o, depth = 0) {
  return new Promise(done => {
    let u, r, fin = false; const end = x => { if (fin) return; fin = true; clearTimeout(t); if (r) r.destroy(); done(x); };
    const t = setTimeout(() => end(''), 9000);
    try { u = new URL(url); } catch { return end('tot'); }
    const h = { 'User-Agent': o.ua || UA, Accept: '*/*' }; if (o.ref) h.Referer = o.ref;
    try { r = (u.protocol === 'https:' ? https : http).get(u, { headers: h, rejectUnauthorized: false, timeout: 9000 }, s => {
      if ([301, 302, 303, 307, 308].includes(s.statusCode) && s.headers.location && depth < 6) { let n; try { n = new URL(s.headers.location, u).href; } catch { return end(''); } fin = true; clearTimeout(t); r.destroy(); return probe(n, o, depth + 1).then(done); }
      if (s.statusCode === 404 || s.statusCode === 410) return end('tot'); if (s.statusCode !== 200) return end('');
      s.once('data', c => { const head = c.toString('utf8', 0, 64).replace(/^\uFEFF/, '').trimStart(); end(head.startsWith('#EXTM3U') || /^(video|audio)\/|octet-stream|mp2t/i.test(s.headers['content-type'] || '') ? 'ok' : ''); }); s.on('end', () => end('')); s.on('error', () => end(''));
    }); } catch { return end('tot'); }
    r.on('error', e => end(['ENOTFOUND', 'ECONNREFUSED'].includes(e.code) ? 'tot' : ''));
  });
}
async function main() {
  const [, , oldF, newF, max] = process.argv; let old = null; try { old = JSON.parse(fs.readFileSync(oldF, 'utf8')); } catch {}
  const urls = new Map(); let miss = 0;
  const load = async (L, n = 0) => { try { const r = await fetch(L, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error(r.status); parse(await r.text(), urls); } catch (e) { if (n < 2) return load(L, n + 1); miss++; console.log('Liste nicht erreichbar:', L, e.message); } };
  await Promise.all(LISTS.map(L => load(L)));
  console.log(`${urls.size} Sender in den Listen (${Math.round(process.uptime())} s)`);
  let all = [...urls]; if (max) all = all.filter((_, i) => i % Math.ceil(all.length / max) === 0);
  if (!all.length) throw new Error('Keine Listen geladen');
  const res = new Map(), host = new Map(); let i = 0, left = all.length;
  const PER = 10, stop = Date.now() + (+process.env.MINUTEN || 40) * 60000; // was bis dahin nicht dran war, bleibt „unklar“
  const later = []; // je Server höchstens 10 Anfragen gleichzeitig
  const take = () => { for (let k = 0; k < later.length; k++) { const h = new URL(later[k][0]).host; if ((host.get(h) || 0) < PER) return later.splice(k, 1)[0]; } while (i < all.length) { const x = all[i++]; let h = ''; try { h = new URL(x[0]).host; } catch { res.set(x[0], 'tot'); left--; continue; } if ((host.get(h) || 0) < PER) return x; later.push(x); } return null; };
  await Promise.all(Array.from({ length: 150 }, async () => {
    while (left > 0 && Date.now() < stop) { const x = take(); if (!x) { if (i >= all.length && !later.length) return; await new Promise(r => setTimeout(r, 100)); continue; }
      const h = new URL(x[0]).host; host.set(h, (host.get(h) || 0) + 1); let a = await probe(x[0], x[1]); if (a === 'tot') a = await probe(x[0], x[1]); host.set(h, host.get(h) - 1); res.set(x[0], a); left--; }
  }));
  const ok = [], weg = []; for (const [u, a] of res) if (a === 'ok') ok.push(hash(u)); else if (a === 'tot') weg.push(hash(u));
  const before = new Set((old && (old.weg || [])) || []), fresh = old && Date.now() - old.t < 12 * 3600e3; // zweimal am selben Tag zählt nicht doppelt
  const tot = fresh ? weg.filter(x => (old.tot || []).includes(x)) : weg.filter(x => before.has(x));
  // Sicherung: ist auf einmal fast alles weg, stimmt etwas mit dem Test nicht
  if (old && old.ok && !max && ok.length < old.ok.length * .5) throw new Error(`Nur ${ok.length} statt ${old.ok.length} Sender laufen, Ergebnis verworfen`);
  fs.writeFileSync(newF, JSON.stringify({ t: Date.now(), geprueft: res.size, ok, tot, weg }));
  console.log(`${res.size} geprüft, ${ok.length} laufen, ${weg.length} heute weg, ${tot.length} seit zwei Tagen tot, ${miss} Listen fehlten`);
  process.exit(0);
}
if (require.main === module) main().catch(e => { console.error(e.message); process.exit(1); }); else module.exports = { hash };
