// Weitere Gratis-Quellen (Version 2.5): SRG, MédiaKlikk, ORF, Play Suisse, freie Klassiker, YouTube-Kanäle, Dokus und Sport.
// Läuft gleich auf dem PC (Server) und in der Android-App. Es werden nur Adressen gezeigt, die der Anbieter selbst veröffentlicht;
// Kopierschutz und Ländersperren bleiben unangetastet, Gesperrtes trägt ein Schloss.
(function (wurzel, bau) { if (typeof module === 'object' && module.exports) module.exports = bau; else wurzel.Quellen = bau; })(typeof window === 'object' ? window : this, ({ text, mvw, gesperrt }) => {
  const IL = 'https://il.srgssr.ch/integrationlayer/2.0', MK = 'https://mediaklikk.hu', enc = encodeURIComponent;
  const deko = s => String(s || '').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const js = async u => JSON.parse(await text(u)), reihe = (name, items) => ({ name, items: items.filter(Boolean) });
  const alle = async (L, fn, n = 5) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < L.length) await fn(L[i++]); })); }, still = p => p.catch(() => null);
  const OHNE = /audiodeskription|gebärdensprache|hörfassung|klare sprache|leichte sprache|trailer|teaser|\bÖGS\b|\bsigné\b|langue des signes|audiodescri|lingua dei segni/i;
  const pruef = L => alle(L, async f => { if (await gesperrt(f.url)) f.zu = true; }, 5), ordne = L => L.sort((a, b) => !!a.zu - !!b.zu);

  // ---------- Schweiz: SRF, RTS und RSI über die Schnittstelle, die auch Play SRF benutzt ----------
  const sbild = u => u ? `https://il.srgssr.ch/images/?imageUrl=${enc(u)}&format=jpg&width=480` : '', THEMEN = [
    ['SRF: Serien', 'urn:srf:topic:tv:fa793c13-bebc-41b9-9710-bf8a34192c15'], ['SRF: Filme', 'urn:srf:topic:tv:67f812fd-19a3-4c22-9e6b-ec36e65a4703'], ['SRF: Dokus und Reportagen', 'urn:srf:topic:tv:516421f0-ec89-43ba-823b-1b5ceec262f3'], ['SRF: Für Kinder', 'urn:srf:topic:tv:1d7d9cfb-6682-4d5b-9e36-322e8fa93c03'],
    ['RTS: Serien und Filme (Französisch)', 'urn:rts:topic:tv:1353'], ['RTS: Dokus (Französisch)', 'urn:rts:topic:tv:623'], ['RTS: Für Kinder (Französisch)', 'urn:rts:topic:tv:2743'],
    ['RSI: Filme (Italienisch)', 'urn:rsi:topic:tv:6000'], ['RSI: Serien (Italienisch)', 'urn:rsi:topic:tv:600'], ['RSI: Dokus (Italienisch)', 'urn:rsi:topic:tv:40'], ['RSI: Für Kinder (Italienisch)', 'urn:rsi:topic:tv:11']];
  const EINZELN = /^(film|téléfilm|film jeunesse|classiques du cinéma|l'avent du cinéphile|ch:filmszene|tatort|dokumentationen aus aller welt|sportdokus|calendrier de l'avent)/i;
  const smedia = m => ({ a: 'f', t: deko(m.title), url: 'srg:' + m.urn, dur: Math.round((m.duration || 0) / 1000), ch: m.vendor, bild: sbild(m.imageUrl), text: deko(m.lead || m.description).slice(0, 300), web: m.vendor === 'SRF' ? 'https://www.srf.ch/play/tv/-/video/-?urn=' + m.urn : '', d: Date.parse(m.date) || 0, ...(m.blockReason ? { zu: true } : {}) }), jetztDa = m => m.blockReason !== 'STARTDATE' && m.blockReason !== 'ENDDATE' && !(Date.parse(m.validFrom) > Date.now());
  async function srgThema(name, urn) {
    const L = (await js(`${IL}/mediaList/latest/byTopicUrn/${urn}?pageSize=100&vector=portalplay`)).mediaList || [], S = new Map(), F = new Map();
    for (const m of L) { if (!jetztDa(m) || m.mediaType !== 'VIDEO' || m.duration < 240000 || OHNE.test(m.title) || OHNE.test((m.show || {}).title || '')) continue; const s = m.show;
      if (!s || EINZELN.test(s.title) || m.duration > 4.3e6 && !/staffel|saison|folge|episode/i.test(m.title)) { const f = smedia(m); if (!F.has(f.t)) F.set(f.t, f); continue; }
      const x = S.get(s.urn) || S.set(s.urn, { a: 's', id: 'srg:' + s.urn, t: deko(s.title), ch: s.vendor, bild: sbild(s.imageUrl || m.imageUrl), min: Math.round(m.duration / 6e4), zu: true }).get(s.urn); if (!m.blockReason) delete x.zu; }
    return reihe(name, ordne([...S.values(), ...F.values()]));
  }
  async function schweiz() {
    const R = []; await alle(THEMEN.map((t, i) => [t, i]), async ([t, i]) => { R[i] = await still(srgThema(...t)); }, 4); const A = [];
    await alle(['srf', 'rts', 'rsi'], async b => { const d = await still(js(`${IL}/${b}/showList/tv/alphabetical?pageSize=unlimited&vector=portalplay`)); for (const s of (d && d.showList) || []) if (!OHNE.test(s.title)) A.push({ a: 's', id: 'srg:' + s.urn, t: deko(s.title), ch: s.vendor, bild: sbild(s.imageUrl) }); }, 3);
    return { reihen: R.filter(Boolean), alle: A };
  }
  async function srgSerie(urn) {
    const d = await js(`${IL}/episodeComposition/latestByShow/byUrn/${urn}?pageSize=100&vector=portalplay`), L = [], X = [];
    for (const e of d.episodeList || []) for (const m of e.mediaList || []) if (m.mediaType === 'VIDEO' && jetztDa(m) && !OHNE.test(m.title)) (m.type === 'EPISODE' || (e.mediaList || []).length === 1 ? L : X).push(smedia(m));
    return { folgen: nummern(L), extra: X.slice(0, 20).map(f => ({ ...f, title: f.t })) };
  }
  // Staffel und Folge aus dem Titel lesen; steht nichts da, zählt das Datum
  const ROEM = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12, XIII: 13 };
  function nummern(L) {
    const M = new Map(), lesen = t => { const s = (t.match(/(?:Staffel|Saison|Stagione|Season)\s*(\d+)/i) || [])[1], e = (t.match(/(?:Folge|[ÉEé]pisode|Episodio|Teil|Kapitel)\s*(\d+)/i) || t.match(/\((\d+)\s*\/\s*\d+\)/) || t.match(/\b(\d+)\.\s*(?:rész|epizód|évad)/i) || t.match(/,\s*(\d+)$/) || [])[1] || ROEM[(t.match(/\b([IVX]+)\.\s*rész/) || [])[1]]; return e ? [+(s || 1), +e] : null; };
    L.sort((a, b) => a.d - b.d); const mit = L.filter(f => lesen(f.t)).length > L.length * .6; let i = 0;
    for (const f of L) { let n = mit ? lesen(f.t) : null; if (mit && !n) continue; if (!n) n = [1, ++i]; const title = f.t.replace(/\s*\([^)]*(?:Staffel|Saison|Stagione|Folge|[ÉE]pisode|Episodio)[^)]*\)/i, '').trim() || 'Folge ' + n[1], k = n.join('/'), a = M.get(k); if (!a || (a.zu && !f.zu)) M.set(k, { ...f, s: n[0], e: n[1], k, title }); }
    return [...M.values()].sort((a, b) => a.s - b.s || a.e - b.e);
  }

  // ---------- Ungarn: MédiaKlikk ----------
  const GENRE = [['Retro-Serien', /^retro$/], ['Für Kinder', /^gyerekeknek$/], ['Filme und Serien', /^(film|sorozat|filmek)$/], ['Wissen und Dokus', /^(ismeretterjeszto|tortenelem)$/], ['Shows und Quiz', /^(show|vetelkedo|szorakozas)$/], ['Kultur und Musik', /^(kultura|zene|klasszikus-zene|versnaprolnapra)$/], ['Sport', /^sport$/], ['Essen und Leben', /^(gasztro|eletmod|magazin)$/]];
  function mkListe(h) {
    const A = [], da = new Set();
    for (const b of h.split('<div class="programItem').slice(1)) { const g = k => (b.match(new RegExp(k + '\\s*=\\s*"([^"]*)"')) || [])[1] || '', u = (b.match(/<a href="https?:\/\/mediaklikk\.hu(\/musor\/[^"]+)"/) || [])[1], t = deko(((b.match(/programTitle"[^>]*>([\s\S]*?)<\/h3>/) || [])[1] || '').replace(/<[^>]+>/g, '')); if (!/^tv$/i.test(g('data-type')) || !u || !t || da.has(u)) continue; da.add(u); A.push({ a: 's', id: 'mk:' + u, t, ch: 'MTVA', bild: g('data-src'), g: g('data-genre') }); }
    return A;
  }
  async function ungarn() {
    const A = mkListe(await text(MK + '/musoraink')); if (!A.length) throw new Error('MédiaKlikk liefert gerade keine Liste');
    const R = GENRE.map(([n, x]) => reihe(n, A.filter(s => x.test(s.g)).slice(0, 40))).filter(r => r.items.length);
    // ausserhalb Ungarns ist vieles gesperrt: zwei Stichproben genügen. Mehr Abfragen auf einmal wären für den Sender unfreundlich.
    const P = []; for (const s of R[0].items.slice(0, 2)) { const d = await still(mkSerie(s.id.slice(3))); if (d) { s.n = d.folgen.length; if (d.folgen[0]) P.push(await gesperrt(d.folgen[0].url)); } } if (P.length && P.every(Boolean)) for (const s of A) s.zu = true;
    return { reihen: R.filter(r => r.items.length), alle: A.filter(s => s.n !== 0) };
  }
  async function mkSerie(p) {
    const h = await text(MK + p), slug = p.split('/').pop(), L = [], da = new Set();
    for (const b of h.split(/<div class="cikk video/).slice(1)) { const u = (b.match(/<a href="(?:https?:)?\/\/(?:www\.)?mediaklikk\.hu(\/[^"]*\/?video\/[^"]+)"/) || [])[1], t = deko(((b.match(/<h1>([\s\S]*?)<(?:span|\/h1)/) || [])[1] || '').replace(/<[^>]+>/g, '')); if (!u || !t) continue; const s = u.split('/').pop(); if (!s.startsWith(slug.replace(/-\d+$/, '')) || da.has(t)) continue; da.add(t); const d = u.match(/(\d{4})\/(\d\d)\/(\d\d)/); L.push({ a: 'f', t, url: 'mk:' + u, dur: 0, ch: 'MTVA', bild: (b.match(/data-src="([^"]+)"/) || [])[1] || '', text: '', web: '', d: (d ? Date.UTC(+d[1], d[2] - 1, +d[3]) : 0) * 1000 - L.length }); }
    const name = deko((h.match(/<title>([^<|]*)/) || [])[1]); return { folgen: nummern(L).map(f => ({ ...f, title: f.title.startsWith(name) && f.title.length > name.length + 2 ? f.title.slice(name.length).replace(/^[\s,:–-]+/, '') : f.title })), extra: [] };
  }

  // ---------- ORF: Serien stehen dort nach Staffeln sortiert ----------
  const KIND_ORF = /hexe lilli|michel|silverpoint|superklasse|magischen dinge|addie|tierärztin vida|pumuckl|yoga kids|kung fu panda|hotzenplotz|zauberwald|wickie|heidi|biene maja|frau holle|dornröschen|drosselbart|aschenbrödel|märchen|geschrumpft|schneeflöckchen|rumpel|froschkönig/i;
  const orfRoh = async () => mvw({ ch: 'ORF', q: 'Staffel', f: 'topic', min: 300 }), einz = x => ({ a: 'f', t: deko(x.title.replace(/\s*\((mit Untertitel|Originalversion mit Untertitel|Originalversion)\)/i, '')), url: x.url, dur: x.dur, ch: x.ch, web: x.web, text: x.text || '', d: x.t });
  async function orf() {
    const S = new Map(); for (const x of await orfRoh()) { const m = x.topic.match(/^(.*?)\s*\(?Staffel (\d+)/); if (!m || OHNE.test(x.title) || OHNE.test(x.topic)) continue; const s = S.get(m[1]) || S.set(m[1], { a: 's', id: 'orf:' + m[1], t: m[1], ch: 'ORF', web: x.web, min: Math.round(x.dur / 60), n: 0, url: x.url }).get(m[1]); s.n++; if (/cms-worldwide/.test(x.url)) s.url = x.url; }
    const W = [...S.values()].filter(s => s.n > 1), F = new Map(); for (const x of await mvw({ ch: 'ORF', q: '', f: 'title', min: 4500 })) if (x.dur < 10800 && !OHNE.test(x.title + x.topic) && !/staffel|cup|liga|ball|bundesl|live|licht ins|aktuell|wetter|messe|gottesdienst|konzert|show|bühne|sport|morgen|kabarett|festspiel|gala|ZIB|heute|panorama|vienna|aiderbichl|abend|philharm|oper|stream|diskussion|parlament|pressekonf/i.test(x.topic + ' ' + x.title) && !F.has(x.title)) F.set(x.title, einz(x));
    const FL = [...F.values()].slice(0, 50); await pruef([...W, ...FL]); for (const s of W) delete s.url;
    return { reihen: [reihe('ORF: Serien und Reihen', ordne(W.filter(s => !KIND_ORF.test(s.t)))), reihe('ORF: Für Kinder', ordne([...W, ...FL].filter(s => KIND_ORF.test(s.t)))), reihe('ORF: Filme', ordne(FL.filter(f => !KIND_ORF.test(f.t))))] };
  }
  async function orfSerie(t) {
    const L = (await mvw({ ch: 'ORF', q: t.replace(/[+\-!#^>]/g, ' ') + ' Staffel', f: 'topic', min: 300 })).filter(x => x.topic.startsWith(t) && /Staffel \d+/.test(x.topic) && !OHNE.test(x.title + x.topic)), St = new Map();
    for (const x of L) { const s = +x.topic.match(/Staffel (\d+)/)[1], f = einz(x); if (f.t.startsWith(t + ':')) f.t = f.t.slice(t.length + 1).trim(); (St.get(s) || St.set(s, []).get(s)).push(f); }
    const F = [...St].flatMap(([s, A]) => { const da = new Set(); return nummern(A.filter(f => !da.has(f.t) && da.add(f.t))).map(f => ({ ...f, s, k: s + '/' + f.e })); }).sort((a, b) => a.s - b.s || a.e - b.e); await pruef(F); return { folgen: F, extra: [] };
  }

  // ---------- Play Suisse: nur finden und dort öffnen, zum Schauen braucht es ein Gratis-Konto ----------
  async function suisse() {
    const h = await text('https://www.playsuisse.ch/de'), M = new Map(); for (const m of h.matchAll(/aria-label="([^"]+)" href="(\/de\/show\/\d+)"[\s\S]{0,700}?<img[^>]*srcSet="([^" ]+)/g)) if (!M.has(m[2])) M.set(m[2], { a: 'l', t: deko(m[1]), href: 'https://www.playsuisse.ch' + m[2], bild: deko(m[3]).replace(/imwidth=\d+/, 'imwidth=480'), ch: 'Play Suisse' });
    if (!M.size) throw new Error('Play Suisse liefert gerade keine Liste'); return { reihen: [reihe('Aktuell bei Play Suisse', [...M.values()])], hinweis: 'Diese Titel öffnen sich bei Play Suisse. Das Konto dort ist gratis, ausserhalb der Schweiz ist die Auswahl kleiner.', mehr: ['Alles bei Play Suisse', 'https://www.playsuisse.ch/de'] };
  }

  // ---------- Klassiker: Regie und Drehbuch sind seit über 70 Jahren tot, der Schutz ist also auch in Europa abgelaufen ----------
  const KLASSIK = [['Nosferatu1922', 'Nosferatu', 1922, 'F. W. Murnau', 'Der erste grosse Vampirfilm. Stummfilm.'], ['DasKabinettdesDoktorCaligariTheCabinetofDrCaligari', 'Das Cabinet des Dr. Caligari', 1920, 'Robert Wiene', 'Ein Schausteller, ein Schlafwandler und eine Mordserie. Stummfilm.'], ['Faust1926_201808', 'Faust', 1926, 'F. W. Murnau', 'Der Pakt mit dem Teufel nach der alten Sage. Stummfilm.'], ['ThePhantomoftheOpera', 'Das Phantom der Oper', 1925, 'Rupert Julian', 'Lon Chaney spukt unter der Pariser Oper. Stummfilm.'], ['Frankenstein_1910', 'Frankenstein', 1910, 'J. Searle Dawley', 'Die allererste Verfilmung, 13 Minuten lang. Stummfilm.'], ['The_Impossible_Voyage', 'Die unmögliche Reise', 1904, 'Georges Méliès', 'Mit dem Zug in die Sonne. Stummfilm.'], ['the-kingdom-of-the-fairies-1903-directed-by-georges-melies', 'Das Königreich der Feen', 1903, 'Georges Méliès', 'Ein Prinz rettet seine Braut vor einer Hexe. Stummfilm.'], ['TripToTheMoon', 'Die Reise zum Mond', 1902, 'Georges Méliès', 'Der erste Science-Fiction-Film der Welt. Stummfilm.'], ['TheGreatTrainRobbery1903_201307', 'Der grosse Eisenbahnraub', 1903, 'Edwin S. Porter', 'Einer der ersten Western. Stummfilm.'], ['BrokenBlossoms', 'Gebrochene Blüten', 1919, 'D. W. Griffith', 'Eine traurige Liebe im Londoner Hafenviertel. Stummfilm.']];
  const FREI = [['BigBuckBunny_124', 'Big Buck Bunny', 2008], ['Sintel', 'Sintel', 2010], ['Tears-of-Steel', 'Tears of Steel', 2012], ['CosmosLaundromatFirstCycle', 'Cosmos Laundromat', 2015], ['spring_blenderopenmovie', 'Spring', 2019], ['sprite-fright', 'Sprite Fright', 2021], ['ElephantsDream', 'Elephants Dream', 2006]];
  async function archiv(id, t, jahr, von, was) {
    const d = await js('https://archive.org/metadata/' + id), L = (d.files || []).filter(f => /\.mp4$/i.test(f.name) && +f.length > 60 && f.size < 3e9), b = L.sort((x, y) => (y.height >= 400 && y.height <= 1080) - (x.height >= 400 && x.height <= 1080) || /ia\.mp4$|h\.264/i.test(y.name + y.format) - /ia\.mp4$|h\.264/i.test(x.name + x.format) || x.size - y.size).find(f => !/CD\d|\dof\d|YTS|x264/i.test(f.name)); // keine halben Filme und keine Kopien aus fremden Paketen
    return b && { a: 'f', t: `${t} (${jahr})`, url: `https://archive.org/download/${id}/` + b.name.split('/').map(enc).join('/'), dur: Math.round(+b.length), ch: 'Internet Archive', bild: 'https://archive.org/services/img/' + id, web: '', text: [was, von && 'Von ' + von + '.'].filter(Boolean).join(' ') };
  }
  async function klassiker() { const A = [], B = []; await alle([...KLASSIK.map((x, i) => [A, i, x]), ...FREI.map((x, i) => [B, i, [...x, 'Blender Studio', 'Animationsfilm unter freier Lizenz (Creative Commons).']])], async ([Z, i, x]) => { Z[i] = await still(archiv(...x)); }, 4); return { reihen: [reihe('Kino-Klassiker', A), reihe('Freie Animationsfilme', B)].filter(r => r.items.length), hinweis: 'Hier stehen nur Filme, deren Schutz abgelaufen ist oder die unter freier Lizenz stehen. Chaplin, Keaton und Metropolis sind in Europa noch geschützt.' }; }

  // ---------- YouTube: neueste Videos ausgewählter offizieller Kanäle, abgespielt im YouTube-Player ----------
  const KANAL = { yt: [['Netzkino: ganze Filme', 'UCGkHFrwE8KEuOHPVsIOskAg'], ['Moviedome: ganze Filme', 'UCh4JH8axA_jUjB8YoRnm0cg'], ['ARTE', 'UCLLibJTCy3sXjHLVaDimnpQ'], ['Blender Studio', 'UCz75RVbH8q2jdBJ4SnwuZZQ']], doku: [['DW Doku', 'UCH1kA4LQsyjKeW0mPLOAdGQ'], ['DW Documentary (Englisch)', 'UCW39zufHfsuGgpLviKh297Q'], ['NASA (Englisch)', 'UCLA_DiR1FfKNvjuUpBHmylQ']], sport: [['Red Bull', 'UCblfuW_4rakIf2h6aqANefA'], ['Red Bull Snow', 'UCTtEhdlWz5erVK734-Gn0VQ'], ['Red Bull Bike', 'UCXqlds5f7B2OOs9vQuevl4A'], ['Red Bull Motorsport', 'UC0mJA1lqKjB4Qaaa2PNf0zg'], ['FIFA', 'UCpcTrCXblq78GZrTUTLWeBw']] };
  const kanaele = async g => { const R = []; await alle(KANAL[g].map((k, i) => [k, i]), async ([[n, c], i]) => { const h = await still(text('https://www.youtube.com/feeds/videos.xml?channel_id=' + c)); if (h) R[i] = reihe('YouTube: ' + n, h.split('<entry>').slice(1).filter(e => !/youtube\.com\/shorts\//.test(e)).map(e => { const id = (e.match(/<yt:videoId>([\w-]{11})</) || [])[1]; return id && { a: 'y', yt: id, t: deko((e.match(/<title>([^<]*)/) || [])[1]).replace(/\s*[([|][^([|]*(ganzer Film|Filme? Deutsch|komplett)[^)\]]*[)\]]?\s*$/i, '').replace(/\s+-\s+Ganzer Film.*$/i, ''), bild: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`, ch: n.split(/[:(]/)[0].trim(), d: Date.parse((e.match(/<published>([^<]+)/) || [])[1]) || 0 }; })); }, 3); return R.filter(r => r && r.items.length); };
  const youtube = async () => { const R = await kanaele('yt'); if (!R.length) throw new Error('YouTube antwortet gerade nicht'); return { reihen: R, hinweis: 'Die Videos laufen im YouTube-Player und können Werbung enthalten.' }; };

  // ---------- Doku-Welt ----------
  const SPR = [['ARTE.DE', 'ARTE auf Deutsch'], ['ARTE.FR', 'ARTE auf Französisch'], ['ARTE.EN', 'ARTE auf Englisch'], ['ARTE.ES', 'ARTE auf Spanisch'], ['ARTE.IT', 'ARTE auf Italienisch'], ['ARTE.PL', 'ARTE auf Polnisch']], KEINDOKU = /concert|konzert|cin[eé]ma|\bkino\b|\bcine\b|\bcinema\b|film|s[ée]ries?|serien|fiction|ficciones|filmy|court|kurz/i;
  async function doku() {
    const R = []; await alle(SPR.map((s, i) => [s, i]), async ([[ch, n], i]) => { const L = await still(mvw({ ch, q: '', f: 'title', min: 2400 })), da = new Set(); if (L) R[i] = reihe(n, L.filter(x => !KEINDOKU.test(x.topic) && !OHNE.test(x.title)).map(einz).filter(f => f.dur < 7200 && !da.has(f.t) && da.add(f.t)).slice(0, 30)); }, 3);
    const dw = await still(mvw({ ch: 'DW', q: 'DokFilm', f: 'topic', min: 1200 })); if (dw) R.push(reihe('DW DokFilm', dw.map(einz).slice(0, 30)));
    const A = R.filter(r => r && r.items.length); await pruef(A.flatMap(r => r.items)); for (const r of A) ordne(r.items); return { reihen: [...A, ...await kanaele('doku')] };
  }

  // ---------- Sport nach Sportart ----------
  const ART = [['⚽ Fussball', /fu(ß|ss)ball|bundesliga|dfb|champions league|europa league|3\. liga|wm-quali|nations league|em-quali|fifa|super league|torwand/i], ['⛷ Ski und Snowboard', /ski alpin|abfahrt|slalom|super-g|snowboard|freestyle|skicross|freeski/i], ['🎿 Skispringen, Langlauf, Kombination', /skispr|skiflug|langlauf|nordische kombi|schanze/i], ['🎯 Biathlon', /biathlon/i], ['🛷 Bob, Rodeln, Skeleton', /\bbob|rodel|skeleton/i], ['🏒 Eishockey', /eishockey|\bNHL\b|ice hockey/i], ['🤾 Handball', /handball/i], ['🏀 Basketball und Volleyball', /basketball|volleyball/i], ['🚴 Radsport', /radsport|tour de|giro|vuelta|radcross/i], ['🎾 Tennis', /\btennis|wimbledon|davis cup/i], ['🏎 Motorsport', /formel|motorsport|motogp|rallye|dtm/i], ['🏃 Leichtathletik und mehr', /leichtathletik|turnen|schwimm|tischtennis|marathon|triathlon|judo|reiten|eiskunst|eisschnell/i]];
  async function sport() {
    const L = []; await alle([['Sportschau', 'topic'], ['Weltcup', 'topic'], ['Wintersport', 'topic'], ['Sport', 'topic'], ['Highlights', 'title'], ['Zusammenfassung', 'title']], async ([q, f]) => { L.push(...(await still(mvw({ ch: '', q, f, min: 60 })) || [])); }, 3); const da = new Set(), G = ART.map(() => []);
    for (const x of L.sort((a, b) => b.t - a.t)) { if (OHNE.test(x.title) || /KiKA|podcast|pressekonferenz|radio/i.test(x.ch + x.topic + x.title) || x.t < Date.now() - 60 * 864e5 || !/sport|cup|liga|highlight|olympia|\bWM\b|\bEM\b|tour|ski|ball/i.test(x.topic) || da.has(x.title)) continue; const i = ART.findIndex(a => a[1].test(x.topic + ' ' + x.title)); if (i < 0 || G[i].length >= 24) continue; da.add(x.title); G[i].push(einz(x)); }
    if (!da.size) throw new Error('Gerade keine Sport-Videos da'); await pruef(G.flat()); return { reihen: [...ART.map((a, i) => reihe(a[0], ordne(G[i]))).filter(r => r.items.length), ...await kanaele('sport')] };
  }

  // ---------- Kinder-Ecke: nur diese ausgesuchten Reihen. Das Alter ist unsere Einschätzung, keine amtliche Freigabe. ----------
  const KA = [[3, ['Unser Sandmännchen', 'Die Sendung mit dem Elefanten', 'Kikaninchen Schnipselwelt', 'Feuerwehrmann Sam', 'Meine Freundin Conni', 'INUI', 'Zogg', 'Karlchen', 'SingAlarm', 'ENE MENE BU', 'Simon', 'Der kleine Rabe Socke', 'Vilda', 'Sesamstraße', 'Dylans Spielkiste', 'Kiwi & Strit', 'Odo - Kleine Eule ganz groß', 'Simon Superhase', 'TOM und das Erdbeermarmeladebrot mit Honig', 'Animanimals']], [5, ['Die Maus', 'Die Sendung mit der Maus', 'Shaun das Schaf', 'Pettersson und Findus', 'Mascha und der Bär', 'Wickie und die starken Männer', 'Heidi', 'Yakari', 'Rudis Rabenteuer', 'Rudis Siebenstein', 'Meister Eder und sein Pumuckl', 'Die Schlümpfe', 'Ernest & Celestine', 'Grisu - Der kleine Drache', 'Wir Kinder aus dem Möwenweg', 'Peter Pan', 'Der Kater mit Hut']], [6, ['Löwenzahn', 'Löwenzahn mit Peter Lustig', 'Löwenzahn mit Fritz Fuchs', 'Checker Reportagen', 'Checker Can, Checker Tobi und Checker Julian', 'Die Checker-Webshow', 'Sonntagsmärchen', 'Die WG - Wildes Waldabenteuer', 'Die Borger', '1, 2 oder 3', 'Belle und Sebastian', 'Lassie', 'besseresser Kids: Lege packt‘s an']], [8, ['logo!', 'PUR+', 'Schloss Einstein', 'H2O - Plötzlich Meerjungfrau', 'Team Timster', 'Die Mixed WG - Ab nach Alicante', 'Die WG']]];
  const KSRG = { 'Kiri und Lou': 3, 'SRF Kids News': 8, 'SRF Kids Inside': 6, 'Guetnachtgschichtli': 3 }, KMK = { 'Csillagok esti mesefényben': 3, 'Kukori és Kotkoda': 3, 'A nagy ho-ho-ho horgász': 3, 'Mézga család': 5, 'A kockásfülű nyúl': 3 };
  async function kinder() {
    const M = new Map(KA.flatMap(([a, L]) => L.map(n => [n, a]))), S = new Map(), [c, h, ...L] = await Promise.all([still(srgThema('', THEMEN[3][1])), Promise.race([still(text(MK + '/musoraink')), new Promise(r => setTimeout(r, 9000))]), ...[['KiKA', ''], ['ZDF-tivi', ''], ['', 'Maus'], ['', 'Sandmännchen'], ['BR', 'Checker']].map(([ch, q]) => still(mvw({ ch, q, f: 'topic', min: 200 })))]);
    if (!L.some(Boolean)) throw new Error('nicht erreichbar');
    for (const x of L.flat()) { const alter = x && M.get(x.topic); if (!alter || OHNE.test(x.title)) continue; const s = S.get(x.topic) || S.set(x.topic, { a: 's', id: 'tv:' + x.topic, t: x.topic, ch: x.ch, web: x.web, min: Math.round(x.dur / 60), alter, url: x.url }).get(x.topic); if (/\/(none|int|weltweit)\//.test(x.url)) s.url = x.url; }
    const A = [...S.values()]; await pruef(A); for (const s of A) delete s.url;
    if (c) for (const x of c.items) if (KSRG[x.t]) A.push({ ...x, alter: KSRG[x.t] }); if (h) for (const s of mkListe(h)) if (KMK[s.t]) A.push({ ...s, t: s.t + ' (Ungarisch)', alter: KMK[s.t] });
    return { reihen: [[3, 'Ab 3 Jahren'], [5, 'Ab 5 Jahren'], [6, 'Ab 6 Jahren'], [8, 'Ab 8 Jahren']].map(([a, n]) => reihe(n, A.filter(s => s.alter === a && !s.zu))).filter(r => r.items.length) };
  }
  async function tvSerie(t) { // eine Reihe aus der Kinder-Ecke, neueste Folgen zuerst
    const da = new Set(), L = (await mvw({ ch: '', q: t.replace(/[+\-!#^>]/g, ' '), f: 'topic', min: 200 })).filter(x => x.topic === t && !OHNE.test(x.title)).map(einz).filter(f => !da.has(f.t) && da.add(f.t)).slice(0, 60); await pruef(L);
    return { folgen: L.filter(f => !f.zu).map((f, i) => ({ ...f, s: 1, e: i + 1, k: '1/' + f.t, title: f.t })), extra: [] };
  }

  const LISTE = { schweiz, ungarn, orf, suisse, klassiker, youtube, doku, sport, kinder };
  return { namen: Object.keys(LISTE), liste: n => LISTE[n](), serie: id => /^srg:urn:(srf|rts|rsi|rtr):show:tv:[\w-]+$/.test(id) ? srgSerie(id.slice(4)) : /^mk:\/musor\/[\w/-]+$/.test(id) ? mkSerie(id.slice(3)) : /^orf:./.test(id) ? orfSerie(id.slice(4, 120)) : /^tv:./.test(id) ? tvSerie(id.slice(3, 120)) : Promise.reject(new Error('unbekannte Reihe')), _t: { nummern } };
});
