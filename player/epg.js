// TV-Programm laden und auswerten. Läuft in einem eigenen Thread, damit das Fernsehen nicht ruckelt,
// während mehrere Megabyte Programmdaten gelesen werden.
const zlib = require('zlib');
const { Readable } = require('stream');
const { parentPort, isMainThread } = require('worker_threads');
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

// ---------- EPG (TV-Programm) von epgshare01, pro Land ----------
const EPG_BASE = 'https://epgshare01.online/epgshare01/epg_ripper_';
const EPG_FILES = {
  AL:['AL1'], AR:['AR1'], AT:['AT1'], AU:['AU1'], BA:['BA1'], BE:['BE2'], BG:['BG1'], BR:['BR1'], CA:['CA1'], CH:['CH1'],
  CL:['CL1'], CO:['CO1'], CR:['CR1'], CY:['CY1'], CZ:['CZ1'], DE:['DE1','DELUXEMUSIC1'], DK:['DK1'], DO:['DO1'], EC:['EC1'],
  EG:['EG1'], ES:['ES1'], FI:['FI1'], FR:['FR1'], GR:['GR1'], HK:['HK1'], HR:['HR1'], HU:['HU1'], ID:['ID1'], IE:['IE1'],
  IL:['IL1'], IN:['IN1','IN4'], IT:['IT1'], JM:['JM1'], JP:['JP1','JP2'], KE:['KE1'], KR:['KR1'], LT:['LT1'], LV:['LV1'],
  MT:['MT1'], MX:['MX1'], MY:['MY1'], NG:['NG1'], NL:['NL1'], NO:['NO1'], NZ:['NZ1'], PA:['PA1'], PE:['PE1'], PH:['PH1','PH2'],
  PK:['PK1'], PL:['PL1'], PT:['PT1'], RO:['RO1','RO2'], RS:['RS1'], SA:['SA1','SA2'], SE:['SE1'], SG:['SG1'], SK:['SK1'],
  SV:['SV1'], TR:['TR1','TR3'], GB:['UK1'], US:['US2','DISTROTV1','PLEX1'], UY:['UY1'], VN:['VN1'], ZA:['ZA1'],
  INT:['ALJAZEERA1','BEIN1','VOA1','TBNPLUS1'],
};
// epg.pw: Länder-EPGs; i.mjh.nz: Pluto TV, Samsung TV Plus, Plex, Roku (viele Gratis-Sender aus iptv-org)
const EPGPW = new Set('AU BR CA CN DE ES FR GB HK ID IN JP KR MY NZ PH RU SG TH TW US VN ZA'.split(' '));
const MJH = 'https://i.mjh.nz/';
const MJH_COUNTRIES = {
  PlutoTV: 'ar br ca cl de dk es fr gb it mx no se us',
  SamsungTVPlus: 'at ca ch de es fr gb in it kr us',
  Plex: 'au ca es fr gb mx nz us',
};
const RAKUTEN = { DE:'RAKUTEN_DE1', ES:'RAKUTEN_ES1', FR:'RAKUTEN_FR1', IT:'RAKUTEN_IT1', NL:'RAKUTEN_NL1', PL:'RAKUTEN_PL1' };
// open-epg.com: freie Länder-EPGs (geprüft: nur Dateien mit echten Programmdaten)
const OPEN_EPG = Object.fromEntries(Object.entries({
  DE:'germany1 germany3 germany4 germany5 germany6 germany7 germany8 germany9 germany10',
  AT:'austria1 austria2 austria4',
  CH:'switzerland2 switzerland3 switzerland4',
  HU:'hungary1 hungary2 hungary3',
  GB:'unitedkingdom1 unitedkingdom2 unitedkingdom3 unitedkingdom4 unitedkingdom5 unitedkingdom6 unitedkingdom7 unitedkingdom8 unitedkingdom9',
  FR:'france1 france2 france4 france5 france6',
  IT:'italy2 italy3 italy4 italy5 italy7 italy8 italy9 italy10',
  ES:'spain1 spain2 spain3 spain4 spain5 spain6 spain8',
  NL:'netherlands1 netherlands2 netherlands3',
  BE:'belgium1 belgium2 belgium3',
  PL:'poland1 poland2 poland3 poland4 poland5',
  TR:'turkey1 turkey2 turkey3 turkey4 turkey5',
  PT:'portugal1 portugal2 portugal3 portugal4',
  HR:'croatia1 croatia2 croatia3 croatia4 croatia5 croatia7',
  RS:'serbia1 serbia2 serbia4 serbia5',
  RO:'romania1 romania2 romania3 romania4 romania6',
  GR:'greece1 greece2 greece3 greece4 greece5 greece6',
  SK:'slovakia1 slovakia2 slovakia3 slovakia4',
  SE:'sweden1 sweden2 sweden3 sweden4 sweden5 sweden6',
  NO:'norway1 norway2 norway3 norway4',
  DK:'denmark1 denmark2 denmark3 denmark4 denmark5 denmark6 denmark7 denmark8 denmark10',
  FI:'finland1 finland2 finland3 finland4 finland5 finland6',
  CA:'canada1 canada2 canada3 canada5 canada6 canada7 canada8 canada9 canada10',
}).map(([k, v]) => [k, v.split(" ")]));
const TUBI_EPG = 'https://raw.githubusercontent.com/BuddyChewChew/app-m3u-generator/main/playlists/tubi_epg.xml';
function epgSources(code) {
  const files = [...(EPG_FILES[code] || []), ...(RAKUTEN[code] ? [RAKUTEN[code]] : [])];
  const s = files.map(f => EPG_BASE + f + '.xml.gz');
  if (code === 'INT') return [...s, EPG_BASE + 'DISTROTV1.xml.gz', MJH + 'Plex/all.xml.gz', MJH + 'PlutoTV/all.xml.gz'];
  if (EPGPW.has(code)) s.push(`https://epg.pw/xmltv/epg_${code}.xml.gz`);
  const lc = code.toLowerCase();
  for (const [svc, list] of Object.entries(MJH_COUNTRIES)) if (list.split(' ').includes(lc)) s.push(`${MJH}${svc}/${lc}.xml.gz`);
  if (code === 'US') s.push(MJH + 'Roku/all.xml.gz', MJH + 'PBS/all.xml.gz', TUBI_EPG);
  if (code === 'DE') s.push('https://www.aktienkompass.app/tv/epg.xml'); // Aktienkompass TV
  for (const f of OPEN_EPG[code] || []) s.push(`https://www.open-epg.com/files/${f}.xml.gz`);
  return s;
}

function epgNorm(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/@.*$/, '').replace(/\.[a-z]{2}$/, '').replace(/[^a-z0-9]/g, '').replace(/(hd|sd|fhd|uhd)$/, '');
}
function xmlDecode(s) {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
    const map = { lt:'<', gt:'>', quot:'"', apos:"'", amp:'&' };
    if (map[e.toLowerCase()]) return map[e.toLowerCase()];
    return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });
}
function xmltvTime(s) {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*([+-]\d{4})?/.exec(s || '');
  if (!m) return 0;
  let t = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  if (m[7]) { const sign = m[7][0] === '-' ? -1 : 1; t -= sign * (parseInt(m[7].slice(1, 3)) * 60 + parseInt(m[7].slice(3))) * 60000; }
  return t;
}

async function loadEpgFile(url, out, tag) {
  // Manche Quellen (z.B. open-epg.com) liefern bei vielen Anfragen kurz leere Antworten -> bis zu 3 Versuche
  let raw = Buffer.alloc(0);
  for (let attempt = 0; attempt < 3 && !raw.length; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, 1500 * attempt));
    let r;
    try { r = await fetch(url, { headers: { 'User-Agent': DEFAULT_UA }, signal: AbortSignal.timeout(90000) }); }
    catch (e) { if (attempt < 2) continue; throw e; } // Verbindung kurz weg: noch einmal versuchen
    if (!r.ok) throw new Error('HTTP ' + r.status);
    raw = Buffer.from(await r.arrayBuffer());
  }
  if (!raw.length) throw new Error('leere Antwort');
  const from = Date.now() - 16 * 3600 * 1000, to = Date.now() + (/\/\/epg\.pw\//.test(url) ? 38 : 26) * 3600 * 1000; // epg.pw: Zeiten werden danach noch berichtigt
  const isGz = raw[0] === 0x1f && raw[1] === 0x8b; // manche Server liefern schon entpackt
  const gunzip = isGz ? Readable.from([raw]).pipe(zlib.createGunzip()) : Readable.from([raw]);
  if (isGz) gunzip.setEncoding('utf8');
  const decoder = new (require('string_decoder').StringDecoder)('utf8');
  let buf = '';
  const take = (final) => {
    const re = /<channel\s+id="([^"]*)"[^>]*>([\s\S]*?)<\/channel>|<programme\b([^>]*)>([\s\S]*?)<\/programme>/g;
    let m, last = 0;
    while ((m = re.exec(buf))) {
      last = re.lastIndex;
      if (m[1] !== undefined) {
        const id = tag + xmlDecode(m[1]);
        const keys = [epgNorm(xmlDecode(m[1]))];
        m[2].replace(/<display-name[^>]*>([\s\S]*?)<\/display-name>/g, (_, n) => { keys.push(epgNorm(xmlDecode(n))); });
        for (const k of new Set(keys)) if (k) (out.ids[k] ||= []).push(id);
      } else {
        const a = m[3];
        const start = xmltvTime((/start="([^"]*)"/.exec(a) || [])[1]);
        const stop = xmltvTime((/stop="([^"]*)"/.exec(a) || [])[1]);
        if (!start || stop < from || start > to) continue;
        const ch = tag + xmlDecode((/channel="([^"]*)"/.exec(a) || [])[1] || '');
        const title = xmlDecode(((/<title[^>]*>([\s\S]*?)<\/title>/.exec(m[4])) || [])[1] || '').trim();
        let desc = xmlDecode(((/<desc[^>]*>([\s\S]*?)<\/desc>/.exec(m[4])) || [])[1] || '').replace(/\\n|\s+/g, ' ').trim();
        if (desc.length > 400) desc = desc.slice(0, 400) + '…';
        const sub = xmlDecode(((/<sub-title[^>]*>([\s\S]*?)<\/sub-title>/.exec(m[4])) || [])[1] || '').trim();
        const x = [start, stop, title, sub, desc], pic = xmlDecode(((/<icon\b[^>]*\bsrc="([^"]+)"/.exec(m[4])) || [])[1] || '').trim(); // Szenenbild, wenn die Quelle eins mitliefert
        if (/^https?:\/\/[^\s"'<>]{8,300}$/.test(pic)) x.push(pic.replace(/^http:\/\/(img\.tvspielfilm\.de|www\.tvmustra\.hu)/, 'https://$1'));
        (out.prog[ch] ||= []).push(x);
      }
    }
    buf = final ? '' : buf.slice(last);
  };
  for await (const chunk of gunzip) {
    buf += typeof chunk === 'string' ? chunk : decoder.write(chunk);
    if (buf.length > 1 << 20) take(false);
  }
  take(true);
}


async function eachLimit(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); }
// epg.pw schreibt seine Zeiten verschoben (Dezember 2026: genau 8 Stunden). Der Versatz wird an gleichen Sendungen
// der anderen Quellen gemessen, damit es auch stimmt, wenn der Anbieter es behebt.
let pwOff = 8 * 3600e3;
function richten(out, i) {
  const own = i + ':', H = new Map(), t = s => epgNorm(s);
  for (const L of Object.values(out.ids)) {
    const a = L.filter(id => id.startsWith(own)), b = L.filter(id => !id.startsWith(own)); if (!a.length || !b.length) continue;
    const W = new Map(); for (const id of b) for (const e of out.prog[id] || []) { const k = t(e[2]); if (k.length > 3) (W.get(k) || W.set(k, []).get(k)).push(e[0]); }
    const S = new Map(); for (const id of a) for (const e of out.prog[id] || []) for (const x of W.get(t(e[2])) || []) { const d = Math.round((e[0] - x) / 18e5); if (Math.abs(d) <= 28) S.set(d, (S.get(d) || 0) + 1); }
    const best = [...S].sort((x, y) => y[1] - x[1])[0]; if (best && best[1] > 2) H.set(best[0], (H.get(best[0]) || 0) + 1);
  }
  const n = [...H.values()].reduce((x, y) => x + y, 0), top = [...H].sort((x, y) => y[1] - x[1])[0];
  if (top && top[1] >= 4 && top[1] > n * .6) pwOff = top[0] * 18e5;
  const end = Date.now() + 26 * 3600e3;
  for (const id in out.prog) if (id.startsWith(own)) { for (const e of out.prog[id]) { e[0] -= pwOff; e[1] -= pwOff; } out.prog[id] = out.prog[id].filter(e => e[0] < end); }
}
async function buildEpg(code, override) {
  const out = { ids: {}, prog: {} };
  const srcs = override || epgSources(code); let failed = 0;
  await eachLimit(srcs, 4, (u, i) => loadEpgFile(u, out, i + ':').catch(e => { if (!/HTTP 404/.test(e.message)) { failed++; console.warn('EPG nicht geladen:', u, e.message, (e.cause && (e.cause.code || e.cause.message)) || ''); } }));
  const pw = srcs.findIndex(u => /\/\/epg\.pw\//.test(u)); if (pw >= 0) richten(out, pw);
  for (const k in out.prog) {
    // Doppelte Einträge (gleiche Startzeit) entfernen und sortieren
    const seen = new Set();
    out.prog[k] = out.prog[k].sort((a, b) => a[0] - b[0]).filter(e => !seen.has(e[0]) && seen.add(e[0]));
  }
  // Pro Name die Quelle mit den meisten Sendungen wählen
  const ids = {};
  for (const [k, list] of Object.entries(out.ids)) {
    let best = null, n = 0;
    for (const id of list) { const l = (out.prog[id] || []).length * (pw >= 0 && id.startsWith(pw + ':') ? .5 : 1); if (l > n) { n = l; best = id; } }
    if (best) ids[k] = best;
  }
  // Fehlende Bilder aus den anderen Quellen desselben Senders holen; immer gleiche Bilder (Logos, Platzhalter) weglassen
  for (const k in out.prog) { const n = new Map(); for (const e of out.prog[k]) if (e[5]) (n.get(e[5]) || n.set(e[5], new Set()).get(e[5])).add(e[2]); for (const e of out.prog[k]) if (e[5] && n.get(e[5]).size > 3) e.length = 5; }
  const tn = s => epgNorm(s).slice(0, 14);
  for (const [k, best] of Object.entries(ids)) {
    const rest = new Map(); for (const id of out.ids[k]) if (id !== best) for (const e of out.prog[id] || []) if (e[5]) rest.set(Math.round(e[0] / 6e5) + tn(e[2]), e[5]);
    if (rest.size) for (const e of out.prog[best]) if (!e[5]) { const t = Math.round(e[0] / 6e5), p = [t, t - 1, t + 1].map(x => rest.get(x + tn(e[2]))).find(Boolean); if (p) e[5] = p; }
  }
  const used = new Set(Object.values(ids));
  const prog = {};
  for (const id of used) prog[id] = out.prog[id];
  console.log(`EPG ${code}: ${used.size} Sender mit Programm`);
  return { json: JSON.stringify({ ids, prog }), n: used.size, failed };
}

module.exports = { xmlDecode };
if (!isMainThread && parentPort) {
  let chain = Promise.resolve(); // ein Land nach dem anderen
  parentPort.on('message', ({ id, code, override }) => {
    chain = chain.then(() => buildEpg(code, override)).then(r => parentPort.postMessage({ id, ...r }), e => parentPort.postMessage({ id, error: e.message }));
  });
}
