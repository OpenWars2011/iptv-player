// Live-Untertitel: läuft als Hintergrund-Prozess im Browser. Whisper erkennt die Sprache,
// ein kleines Übersetzungsmodell macht daraus Deutsch. Alles rechnet auf diesem PC.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.5';
env.allowLocalModels = false;
// Mehrere Prozessorkerne gehen nur, wenn der Server die Seite dafür freigibt (siehe server.js)
if (self.crossOriginIsolated) env.backends.onnx.wasm.numThreads = Math.max(1, Math.min(4, Math.floor(navigator.hardwareConcurrency / 2)));
let asr = null, tr = null;
const sizes = new Map();
const progress = p => {
  if (p.status !== 'progress' || !p.total) return;
  sizes.set(p.file, [p.loaded, p.total]); let a = 0, b = 0; for (const [x, y] of sizes.values()) { a += x; b += y; }
  postMessage({ load: `Lade Sprachmodell… ${Math.round(a / 1e6)} von ${Math.round(b / 1e6)} MB` });
};
const loadTr = async () => { sizes.clear(); tr = await pipeline('translation', 'Xenova/opus-mt-en-de', { device: 'wasm', dtype: 'q8', progress_callback: progress }); };
async function init(toDe){
  asr = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-base', { device: 'wasm', dtype: 'q8', progress_callback: progress });
  if (toDe) await loadTr();
  postMessage({ ready: true });
}
// Whisper erfindet bei Musik und Stille gern Floskeln oder wiederholt sich
const junk = t => /^[\s.\[\]()♪*-]*$/.test(t) || /^\[.*\]$|^\(.*\)$|^\*.*\*$/.test(t) || /(untertitel(ung)? (des|der|von|im)|amara\.org|thanks? (you )?for watching|subtitles by)/i.test(t) || /(\b[\p{L}']+\b[\s,.]*)\1{4,}/iu.test(t);
// Hängt das Modell fest, kommt dieselbe Wortfolge immer wieder: dann lieber gar keinen Text zeigen
const loops = t => { const w = t.toLowerCase().match(/[\p{L}\p{N}']+/gu) || [], n = new Map(); for (let i = 0; i + 3 <= w.length; i++) { const k = w.slice(i, i + 3).join(' '), c = (n.get(k) || 0) + 1; if (c >= 3) return true; n.set(k, c); } return false; };
onmessage = async ({ data: d }) => {
  try {
    if (d.init) return await init(d.toDe);
    const r = await asr(d.audio, { language: d.lang, task: d.toDe && d.lang !== 'english' ? 'translate' : 'transcribe', max_new_tokens: 200 });
    let t = (r.text || '').trim(); if (junk(t) || loops(t)) return postMessage({ text: '' });
    if (d.toDe) {
      if (!tr) await loadTr();
      const o = await tr(t, { max_new_tokens: 240 }); t = o[0].translation_text; if (loops(t)) t = '';
    }
    postMessage({ text: t });
  } catch (e) { console.error(e); postMessage(d.init || (d.toDe && !tr) ? { error: 'Das Sprachmodell konnte nicht geladen werden (' + e.message + ')' } : { text: '' }); }
};
