// Sechste Erweiterung des Servers (Version 2.6): Text auf Fotos lesen. Das macht die Texterkennung von Windows auf diesem PC,
// das Bild geht nicht ins Internet und wird danach gelöscht.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { execFile } = require('child_process');

const SKRIPT = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime];$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime];$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime];$null=[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
$g=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'})[0]
function Warte($o,$t){$k=$g.MakeGenericMethod($t).Invoke($null,@($o));$null=$k.Wait(-1);$k.Result}
$f=Warte ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:IPTV_BILD)) ([Windows.Storage.StorageFile])
$s=Warte ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$d=Warte ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder])
$b=Warte ($d.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$e=$null;$L=[Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages|%{$_.LanguageTag};foreach($p in 'de','en','hu','fr','it'){if(!$e){$t=$L|?{$_ -like "$p*"}|select -First 1;if($t){$e=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language $t))}}}
if(!$e){$e=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()};if(!$e){'KEINE';exit}
$r=Warte ($e.RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult]);$s.Dispose()
$w=@($r.Lines|%{$_.Words}|%{$q=$_.BoundingRect;@{t=$_.Text;x=[int]$q.X;y=[int]$q.Y;w=[int]$q.Width;h=[int]$q.Height}});ConvertTo-Json -Compress -InputObject $w`;

module.exports = ({ json }) => {
  let dran = Promise.resolve();
  const bild = (req, max) => new Promise((ok, no) => { const L = []; let n = 0; req.on('data', c => { n += c.length; if (n > max) { no(Object.assign(new Error('Das Bild ist zu gross.'), { code: 413 })); req.destroy(); } else L.push(c); }); req.on('end', () => ok(Buffer.concat(L))); req.on('error', no); });
  function lesen(b, art) {
    const f = path.join(os.tmpdir(), 'iptv-foto-' + crypto.randomBytes(8).toString('hex') + art); fs.writeFileSync(f, b);
    return new Promise((ok, no) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SKRIPT, 'utf16le').toString('base64')], { windowsHide: true, timeout: 45000, maxBuffer: 2e7, env: { ...process.env, IPTV_BILD: f } }, (e, out) => {
      fs.rm(f, { force: true }, () => {}); if (e) return no(new Error('Das Bild lässt sich nicht lesen.')); out = out.replace(/^\uFEFF/, '').trim();
      if (out === 'KEINE') return no(new Error('Auf diesem Windows fehlt die Texterkennung. Füge die Liste als Text ein.')); try { const w = JSON.parse(out || '[]'); ok(Array.isArray(w) ? w : [w]); } catch { no(new Error('Das Bild lässt sich nicht lesen.')); }
    }));
  }
  async function foto(req, res) {
    if (process.platform !== 'win32') return json(res, 501, { error: 'Fotos lesen geht nur unter Windows. Füge die Liste als Text ein.' });
    let b; try { b = await bild(req, 15e6); } catch (e) { return json(res, e.code || 400, { error: e.message }); }
    const art = b.length > 100 && b[0] === 0xff && b[1] === 0xd8 ? '.jpg' : b.length > 100 && b.readUInt32BE(0) === 0x89504e47 ? '.png' : ''; if (!art) return json(res, 415, { error: 'Bitte ein Foto als JPG oder PNG nehmen.' });
    const j = dran.then(() => lesen(b, art)); dran = j.catch(() => {}); // eins nach dem anderen
    try { json(res, 200, { worte: await j }); } catch (e) { json(res, 422, { error: e.message }); }
  }
  return { handle: (req, res, u) => u.pathname === '/umzug/foto' && req.method === 'POST' ? foto(req, res) : null };
};
