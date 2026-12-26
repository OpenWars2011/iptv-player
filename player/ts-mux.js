// Fügt getrennt gespeicherten Ton (AAC oder MPEG-TS) und Bild (MPEG-TS) zu einer Datei zusammen, ohne neu zu kodieren.
const APID = 0x1f1, P = 188;
const crcT = Array.from({ length: 256 }, (_, i) => { let c = i << 24; for (let k = 0; k < 8; k++) c = c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = ((c << 8) ^ crcT[((c >>> 24) ^ x) & 255]) >>> 0; return c; };
const pidOf = (b, i) => (b[i + 1] & 31) << 8 | b[i + 2];
const payload = (b, i) => { const af = b[i + 3] >> 4 & 3; return af & 1 ? i + 4 + (af & 2 ? 1 + b[i + 4] : 0) : -1; };
const section = (b, i) => { const p = payload(b, i); return p < 0 ? -1 : p + 1 + b[p]; };
function tables(b) { // PMT-PID und Ton-/Bildspuren finden
  let pmt = -1; const es = [];
  for (let i = 0; i + P <= b.length; i += P) {
    if (b[i] !== 0x47 || !(b[i + 1] & 0x40)) continue; const pid = pidOf(b, i), s = section(b, i);
    if (pid === 0 && pmt < 0 && s > 0) pmt = (b[s + 10] & 31) << 8 | b[s + 11];
    else if (pid === pmt) { const end = s + 3 + ((b[s + 1] & 15) << 8 | b[s + 2]) - 4; for (let k = s + 12 + ((b[s + 10] & 15) << 8 | b[s + 11]); k < end; k += 5 + ((b[k + 3] & 15) << 8 | b[k + 4])) es.push({ type: b[k], pid: (b[k + 1] & 31) << 8 | b[k + 2] }); break; }
  }
  return { pmt, es };
}
function addAudio(pkt, type) { // Tonspur in die PMT eintragen
  const s = section(pkt, 0), len = (pkt[s + 1] & 15) << 8 | pkt[s + 2], body = Buffer.concat([pkt.subarray(s, s + 3 + len - 4), Buffer.from([type, 0xe0 | APID >> 8, APID & 255, 0xf0, 0])]), n = body.length + 4 - 3;
  body[1] = body[1] & 0xf0 | n >> 8; body[2] = n & 255; const c = Buffer.alloc(4); c.writeUInt32BE(crc(body));
  const out = Buffer.alloc(P, 0xff); pkt.copy(out, 0, 0, 4); out[3] = 0x10 | pkt[3] & 15; out[4] = 0; if (body.length + 9 > P) return pkt; body.copy(out, 5); c.copy(out, 5 + body.length); return out;
}
class Muxer {
  constructor() { this.cc = 0; this.type = 0x0f; }
  packets(pes) { // PES in TS-Pakete zerlegen
    const out = []; let o = 0;
    while (o < pes.length) { const p = Buffer.alloc(P, 0xff), left = pes.length - o, n = Math.min(184, left); p[0] = 0x47; p[1] = (o ? 0 : 0x40) | APID >> 8; p[2] = APID & 255; const pad = 184 - n; p[3] = (pad ? 0x30 : 0x10) | this.cc++ & 15; if (pad) { p[4] = pad - 1; if (pad > 1) p[5] = 0; } pes.copy(p, 4 + pad, o, o + n); out.push(p); o += n; }
    return out;
  }
  audio(b) { // ein Tonstück -> Liste fertiger Pakete
    if (b[0] === 0x47) { const t = tables(b), a = t.es.find(x => [3, 4, 0x0f, 0x11, 0x81, 6].includes(x.type)), out = []; if (!a) return out; this.type = a.type; for (let i = 0; i + P <= b.length; i += P) if (pidOf(b, i) === a.pid) { const p = Buffer.from(b.subarray(i, i + P)); p[1] = p[1] & 0xe0 | APID >> 8; p[2] = APID & 255; if (p[3] & 0x10) p[3] = p[3] & 0xf0 | this.cc++ & 15; out.push(p); } return out; }
    let pos = 0, pts = this.next || 0;
    while (b.toString('latin1', pos, pos + 3) === 'ID3') { const n = (b[pos + 6] & 127) << 21 | (b[pos + 7] & 127) << 14 | (b[pos + 8] & 127) << 7 | b[pos + 9], k = b.indexOf('transportStreamTimestamp\0', pos, 'latin1'); if (k > 0 && k < pos + 10 + n) pts = Number(b.readBigUInt64BE(k + 25) & 0x1ffffffffn); pos += 10 + n; }
    const RATE = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000], out = []; let grp = [], t0 = pts;
    const flush = () => { if (!grp.length) return; const d = Buffer.concat(grp), t = Math.round(t0) % 2 ** 33, hi = Math.floor(t / 2 ** 30) & 7, mid = Math.floor(t / 2 ** 15) & 0x7fff, lo = t % 32768, len = d.length + 8;
      out.push(...this.packets(Buffer.concat([Buffer.from([0, 0, 1, 0xc0, len >> 8, len & 255, 0x84, 0x80, 5, 0x21 | hi << 1, mid >> 7, mid << 1 & 255 | 1, lo >> 7, lo << 1 & 255 | 1]), d]))); grp = []; };
    while (pos + 7 <= b.length) { if (b[pos] !== 0xff || (b[pos + 1] & 0xf0) !== 0xf0) { pos++; continue; } const n = (b[pos + 3] & 3) << 11 | b[pos + 4] << 3 | b[pos + 5] >> 5; if (n < 7 || pos + n > b.length) break; if (!grp.length) t0 = pts; grp.push(b.subarray(pos, pos + n)); pts += 1024 * 90000 / (RATE[b[pos + 2] >> 2 & 15] || 48000); pos += n; if (grp.length >= 6) flush(); }
    flush(); this.next = pts; return out;
  }
  video(b, audio) { // Bildstück mit den Tonpaketen verschränken
    const { pmt } = tables(b), n = Math.floor(b.length / P), out = []; let k = 0;
    for (let i = 0; i < n; i++) { let p = b.subarray(i * P, i * P + P); if (pidOf(p, 0) === pmt && p[1] & 0x40) p = addAudio(p, this.type); out.push(p); const goal = Math.floor((i + 1) / n * audio.length); while (k < goal) out.push(audio[k++]); }
    return Buffer.concat(out);
  }
}
module.exports = { Muxer, can: st => !!(st && st.info && st.info.audio && st.tracks.v && st.tracks.a && [...st.tracks.v.segs, ...st.tracks.a.segs].every(s => !s.map && !s.key)) };
