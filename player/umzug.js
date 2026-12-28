// Senderliste vom alten Anbieter übernehmen (Version 2.6): Namen und Nummern aus Foto, Text oder M3U lesen und dem richtigen
// Sender zuordnen. Läuft gleich auf dem PC und in der Android-App.
window.Umzug = (() => {
  const REGION = '(?:fernsehen|fs|tv|deutschland|aachen|bielefeld|bonn|dortmund|duisburg|dusseldorf|essen|koln|munster|siegen|wuppertal|niedersachsen|nds|hamburg|hh|schleswigholstein|sh|mecklenburgvorpommern|mv|badenwurttemberg|bw|rheinlandpfalz|rp|sachsen|sachsenanhalt|thuringen|sued|sud|nord|berlin|brandenburg|bayern)';
  const GLEICH = { ard: 'daserste', arddaserste: 'daserste', erstes: 'daserste', pro7: 'prosieben', '7': 'prosieben', rtl2: 'rtlzwei', rtlii: 'rtlzwei', kabel1: 'kabeleins', k1: 'kabeleins', kabel1doku: 'kabeleinsdoku', pro7maxx: 'prosiebenmaxx', sat1gold: 'sat1gold', n24: 'welt', n24doku: 'weltn24doku', weltdoku: 'weltn24doku', rtlnitro: 'nitro', kinderkanal: 'kika', artedeutsch: 'arte', arted: 'arte', bayerischesfernsehen: 'br', bayern: 'br', bralpha: 'ardalpha', einsfestival: 'one', orfeins: 'orf1', orfzwei: 'orf2', orf3: 'orfiii', orfsportplus: 'orfsport', srf2: 'srfzwei', sf1: 'srf1', sfzwei: 'srfzwei', sf2: 'srfzwei', srfinfo: 'srfinfo', '3plus': '3+', '4plus': '4+', '5plus': '5+', '6plus': '6+', rsi1: 'rsila1', rsi2: 'rsila2', rtsun: 'rts1', rtsdeux: 'rts2', eurosport: 'eurosport1', puls4: 'puls4', servustvat: 'servustv', deutschewelle: 'dw', dwdeutsch: 'dw' };
  const roh = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\b(uhd|fhd|hd\+?|sd|4k|hevc|\d{3,4}p)(?=\s|$)/g, ' ').replace(/[^\p{L}\p{N}+]/gu, '');
  function key(s){ let k = roh(s); k = GLEICH[k] || k; const m = k.match(new RegExp('^(wdr|ndr|swr|mdr|br|hr|rbb|sat1|rtl|servustv|arte)' + REGION + '+$')); return m ? m[1] : k; }
  // Buchstaben, die auf Fotos verwechselt werden, gelten als gleich
  const foto = k => k.replace(/0/g, 'o').replace(/[1i|]/g, 'l').replace(/5/g, 's').replace(/8/g, 'b').replace(/rn/g, 'm').replace(/vv/g, 'w');
  const ziff = k => k.replace(/\D/g, '');
  function weit(a, b, max){ if (Math.abs(a.length - b.length) > max) return 99; let v = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const w = [i]; for (let j = 1; j <= b.length; j++) w[j] = Math.min(w[j - 1] + 1, v[j] + 1, v[j - 1] + (a[i - 1] !== b[j - 1])); v = w; } return v[b.length]; }

  // K = [{ n: Name, r: Rang (klein = bekannt), ref }]. Gibt { ref, sicher } oder null zurück.
  function verzeichnis(K){
    const G = new Map(), F = new Map(), rein = (M, k, x) => { if (k.length < 2) return; const o = M.get(k); if (!o || x.r < o.r) M.set(k, x); };
    for (const x of K) { const k = key(x.n); rein(G, k, x); rein(F, foto(k), x); } const L = [...G];
    return name => {
      const k = key(name); if (k.length < 2) return null; if (G.has(k)) return { ref: G.get(k).ref, sicher: true };
      const f = foto(k); if (F.has(f) && k.length > 2) return { ref: F.get(f).ref, sicher: false };
      if (k.length < 5) return null; const max = k.length < 9 ? 1 : 2, z = ziff(k); let best = null, bd = max + 1;
      for (const [g, x] of L) { if (g.length < 5 || ziff(g) !== z) continue; const d = weit(k, g, max); if (d < bd || d === bd && best && x.r < best.r) { bd = d; best = x; } } // andere Zahl = anderer Sender
      return best && bd <= max ? { ref: best.ref, sicher: false } : null;
    };
  }

  const NR = /^[\[(]?(\d{1,4})[.):\]]?$/, KEIN = /^(\d{1,2}[:.]\d{2}.*|programm|sender|senderliste|kanal|favoriten|menü|menu|einstellungen|zurück|live|jetzt|heute|alle|tv|hd|suche|[-–•·|]+)$/i;
  const sauber = s => s.replace(/^[\s\-–•·|*★☆.:)]+|[\s\-–•·|*★☆:]+$/g, '').replace(/\s+/g, ' ');
  // Wörter mit Position (vom Foto) zu Zeilen und Spalten zusammensetzen
  function ausFoto(W){
    W = W.filter(w => w.t && w.h > 0).map(w => ({ ...w, m: w.y + w.h / 2 })); if (!W.length) return []; const hs = W.map(w => w.h).sort((a, b) => a - b), H = hs[hs.length >> 1];
    const Z = []; for (const w of W.sort((a, b) => a.m - b.m)) { const z = Z.find(z => Math.abs(z.m - w.m) < H * .55); if (z) { z.L.push(w); z.m += (w.m - z.m) / z.L.length; } else Z.push({ m: w.m, L: [w] }); }
    const S = []; // Stücke: { nr, t, x, m }
    for (const z of Z) { z.L.sort((a, b) => a.x - b.x); let s = null, ende = -1e9;
      for (const w of z.L) { const luecke = w.x - ende, t = w.t.trim(), n = (t.match(NR) || /^[lI|]$/.test(t) && luecke > H * 1.2 && ['', '1'] || [])[1]; ende = w.x + w.w;
        if (n && luecke > H * 1.1) { S.push(s = { nr: +n, t: '', x: w.x, m: z.m }); continue; }
        if (!s || luecke > H * 2.6 && s.t) S.push(s = { nr: 0, t: '', x: w.x, m: z.m }); s.t += (s.t ? ' ' : '') + t; } }
    for (const s of S) if (s.nr && !s.t) { const p = S.filter(o => !o.nr && o.t && o.x > s.x && o.x - s.x < H * 14 && Math.abs(o.m - s.m) < H * 1.4).sort((a, b) => a.m - b.m || a.x - b.x)[0]; if (p) { p.nr = s.nr; s.weg = true; } } // grosse Nummer neben zwei Zeilen
    const R = S.filter(s => !s.weg && s.t).map(s => ({ nr: s.nr, n: sauber(s.t).replace(/([\s.])[Il|](?=\s|$)/g, (_, a) => a + '1'), x: s.x, m: s.m })).filter(s => s.n.length > 1 && !KEIN.test(s.n)), mit = R.filter(r => r.nr);
    if (mit.length >= 3 && mit.length >= R.length * .25) return mit.sort((a, b) => a.nr - b.nr).map(({ nr, n }) => ({ nr, n })); // Zeilen ohne Nummer sind dann Sendungstitel
    const Sp = []; for (const r of R.sort((a, b) => a.x - b.x)) { const s = Sp.find(s => Math.abs(s.x - r.x) < H * 3); s ? s.L.push(r) : Sp.push({ x: r.x, L: [r] }); }
    return Sp.flatMap(s => s.L.sort((a, b) => a.m - b.m)).map(({ n }) => ({ nr: 0, n, vage: true }));
  }
  function ausText(t){
    t = String(t || ''); if (/#EXTINF/.test(t)) return [...t.matchAll(/#EXTINF[^\n]*/g)].slice(0, 2000).map(([l]) => ({ nr: +(l.match(/tvg-chno="(\d{1,4})"/) || [])[1] || 0, n: sauber(l.slice(l.indexOf(',', l.lastIndexOf('"')) + 1)) })).filter(x => x.n);
    return t.split(/\r?\n/).slice(0, 2000).map(z => { z = z.replace(/^["']|["']$/g, '').trim(); let m = z.match(/^(\d{1,4})\s*(?:[.):;,\t]\s*|\s[-–]\s*|\s+)(?=\S)(.+)$/); if (m) return { nr: +m[1], n: sauber(m[2].split(/[\t;]/)[0]) }; m = z.match(/^(.+?)[\t;,]\s*(\d{1,4})$/); return m ? { nr: +m[2], n: sauber(m[1]) } : { nr: 0, n: sauber(z.split(/[\t;]/)[0]) }; }).filter(x => x.n.length > 1 && x.n.length < 60 && !KEIN.test(x.n));
  }
  // Mehrere Fotos zusammenlegen: gleiche Nummer oder gleicher Name zählt nur einmal
  function dazu(alt, neu){ const L = [...alt]; for (const x of neu) { const k = key(x.n); if (!k || L.some(y => key(y.n) === k && (!x.nr || !y.nr || x.nr === y.nr))) continue; L.push(L.some(y => y.nr && y.nr === x.nr) ? { ...x, nr: 0 } : x); } return L.sort((a, b) => (a.nr || 1e5) - (b.nr || 1e5)); }
  // Plätze vergeben. luecken = Nummern wie früher behalten, sonst lückenlos und ohne Fehlende
  function plaetze(L, luecken){
    if (!luecken || !L.some(x => x.nr)) return L.filter(x => x.ziel).map(x => x.ziel); const P = [], rest = [];
    for (const x of L) if (x.nr > 0 && x.nr <= 999 && !P[x.nr - 1]) P[x.nr - 1] = x.ziel || { u: '', n: x.n, leer: 1 }; else if (x.ziel) rest.push(x.ziel);
    P.push(...rest); return Array.from(P, x => x || { u: '', n: '', leer: 1 });
  }
  return { key, verzeichnis, ausFoto, ausText, dazu, plaetze };
})();
