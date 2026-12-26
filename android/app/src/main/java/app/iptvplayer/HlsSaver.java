package app.iptvplayer;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Speichert einen HLS-Stream in einen Ordner, der sich danach ohne Internet abspielen lässt (index.m3u8).
 * Nimmt laufende Sender auf und lädt fertige Aufnahmen vom PC. Ohne Android-Klassen, damit es sich auch so testen lässt.
 */
class HlsSaver {
    interface Progress { void at(double seconds, long bytes); }

    private static final class Seg { String url, map; double dur; long seq; boolean disc; }
    private static final class Playlist { final List<Seg> segs = new ArrayList<>(); boolean end; double target = 6; }
    private static final class Track {
        final String key; String url; long last = -1; int n = 0, maps = 0; double secs = 0; String map = null;
        final StringBuilder list = new StringBuilder(); final Map<String, String> mapFiles = new HashMap<>();
        Track(String key, String url) { this.key = key; this.url = url; }
    }

    private final File dir;
    private final String ua, referer;
    private final Progress progress;
    volatile boolean stopped = false;
    long bytes = 0;
    double seconds = 0;
    boolean complete = false; // bis zum Ende der Liste geladen?

    HlsSaver(File dir, String ua, String referer, Progress progress) {
        this.dir = dir; this.ua = ua; this.referer = referer; this.progress = progress;
    }

    /** Läuft bis until (Millisekunden) oder bis die Liste zu Ende ist. Gibt true zurück, wenn etwas gespeichert wurde. */
    boolean run(String url, long until, int maxHeight) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Kein Platz zum Speichern");
        String[] real = { url };
        String text = text(real);
        if (!text.startsWith("#EXTM3U")) throw new IOException("Dieser Stream lässt sich nicht aufnehmen");
        Track v, a = null;
        String codecs = "";
        if (text.contains("#EXT-X-STREAM-INF")) {
            String[] pick = variant(text, real[0], maxHeight);
            v = new Track("v", pick[0]);
            if (pick[1] != null) a = new Track("a", pick[1]);
            codecs = pick[2];
        } else v = new Track("v", real[0]);
        int errors = 0;
        while (!stopped) {
            boolean end; double wait;
            try {
                Playlist p = media(v.url);
                end = p.end; wait = p.target / 2;
                fetch(v, p, until);
                if (a != null) { Playlist q = media(a.url); end &= q.end; fetch(a, q, until); }
                errors = 0;
            } catch (Encrypted | Encrypted2 e) { throw e; } catch (IOException e) {
                if (++errors > 8) { if (v.n > 0) break; throw e; }
                end = false; wait = Math.min(10, errors * 2);
            }
            if (v.n > 0) write(v, a, codecs, false);
            if (end) complete = true;
            if (end || System.currentTimeMillis() >= until) break;
            try { Thread.sleep((long) (Math.max(1, Math.min(6, wait)) * 1000)); } catch (InterruptedException e) { break; }
        }
        if (v.n == 0) return false;
        write(v, a, codecs, true);
        return true;
    }

    static final class Encrypted extends IOException { Encrypted() { super("Der Sender ist verschlüsselt"); } }

    private void fetch(Track t, Playlist p, long until) throws IOException {
        if (t.last < 0 && !p.end && p.segs.size() > 3) t.last = p.segs.get(p.segs.size() - 4).seq; // live: bei jetzt anfangen
        else if (t.last >= 0 && !p.segs.isEmpty() && p.segs.get(p.segs.size() - 1).seq < t.last - 20) t.last = p.segs.get(0).seq - 1; // Sender hat neu gezählt
        for (Seg s : p.segs) {
            if (s.seq <= t.last) continue;
            if (stopped || (!p.end && System.currentTimeMillis() > until + 15000)) return;
            if (s.map != null && !s.map.equals(t.map)) {
                String f = t.mapFiles.get(s.map);
                if (f == null) { f = t.key + "init" + t.maps++ + ".mp4"; save(s.map, new File(dir, f)); t.mapFiles.put(s.map, f); }
                if (t.map != null) t.list.append("#EXT-X-DISCONTINUITY\n");
                t.list.append("#EXT-X-MAP:URI=\"").append(f).append("\"\n");
                t.map = s.map;
            } else if (s.disc && t.n > 0) t.list.append("#EXT-X-DISCONTINUITY\n");
            String f = t.key + t.n + (s.map != null ? ".m4s" : s.url.matches("(?i).*\\.aac(\\?.*)?") ? ".aac" : ".ts");
            save(s.url, new File(dir, f));
            t.list.append(String.format(Locale.ROOT, "#EXTINF:%.3f,\n%s\n", s.dur, f));
            t.n++; t.secs += s.dur; t.last = s.seq;
            if (t.key.equals("v")) seconds = t.secs;
            if (progress != null) progress.at(seconds, bytes);
        }
    }

    private void write(Track v, Track a, String codecs, boolean done) throws IOException {
        for (Track t : a == null ? new Track[] { v } : new Track[] { v, a })
            put(t.key + ".m3u8", "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:12\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:" + (done ? "VOD" : "EVENT") + "\n" + t.list + (done ? "#EXT-X-ENDLIST\n" : ""));
        String c = codecs.isEmpty() ? "" : ",CODECS=\"" + codecs + "\"";
        put("index.m3u8", "#EXTM3U\n#EXT-X-VERSION:7\n" + (a == null ? "" : "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"a\",NAME=\"Ton\",DEFAULT=YES,AUTOSELECT=YES,URI=\"a.m3u8\"\n")
                + "#EXT-X-STREAM-INF:BANDWIDTH=3000000" + c + (a == null ? "" : ",AUDIO=\"a\"") + "\nv.m3u8\n");
    }

    private void put(String name, String s) throws IOException {
        File tmp = new File(dir, name + ".tmp"), f = new File(dir, name);
        try (OutputStream o = new FileOutputStream(tmp)) { o.write(s.getBytes(StandardCharsets.UTF_8)); }
        if (!tmp.renameTo(f)) { f.delete(); if (!tmp.renameTo(f)) throw new IOException("Speichern fehlgeschlagen"); }
    }

    private static final Pattern ATTR = Pattern.compile("([A-Z0-9-]+)=(\"[^\"]*\"|[^,]*)");
    private static Map<String, String> attrs(String s) {
        Map<String, String> m = new HashMap<>();
        for (Matcher x = ATTR.matcher(s); x.find(); ) m.put(x.group(1), x.group(2).replace("\"", ""));
        return m;
    }

    /** Beste Qualität bis maxHeight: { Bild-Adresse, Ton-Adresse oder null, Codecs } */
    private static String[] variant(String text, String base, int maxHeight) throws IOException {
        Map<String, String> audio = new HashMap<>();
        Map<String, String> cur = null;
        String best = null, group = null, codecs = "";
        long score = Long.MIN_VALUE;
        for (String raw : text.split("\\r?\\n")) {
            String l = raw.trim();
            if (l.startsWith("#EXT-X-MEDIA:")) {
                Map<String, String> m = attrs(l.substring(13));
                if ("AUDIO".equals(m.get("TYPE")) && m.get("URI") != null && (!audio.containsKey(m.get("GROUP-ID")) || "YES".equals(m.get("DEFAULT")))) audio.put(m.get("GROUP-ID"), abs(base, m.get("URI")));
            } else if (l.startsWith("#EXT-X-STREAM-INF:")) cur = attrs(l.substring(18));
            else if (!l.isEmpty() && !l.startsWith("#") && cur != null) {
                long bw = 0; int h = 0;
                try { bw = Long.parseLong(cur.get("BANDWIDTH")); } catch (Exception ignored) {}
                try { h = Integer.parseInt(cur.get("RESOLUTION").split("x")[1]); } catch (Exception ignored) {}
                long s = h > maxHeight ? -bw : h == 0 ? bw / 1000 : bw; // zu grosse nur, wenn es nichts anderes gibt
                if (s > score) { score = s; best = abs(base, l); group = cur.get("AUDIO"); codecs = cur.get("CODECS") == null ? "" : cur.get("CODECS"); }
                cur = null;
            }
        }
        if (best == null) throw new IOException("Dieser Stream lässt sich nicht aufnehmen");
        return new String[] { best, group == null ? null : audio.get(group), codecs };
    }

    private Playlist media(String url) throws IOException {
        String[] real = { url };
        String text = text(real);
        if (!text.startsWith("#EXTM3U")) throw new IOException("Senderliste nicht lesbar");
        Playlist p = new Playlist();
        long seq = 0; double dur = 6; boolean disc = false; String map = null;
        for (String raw : text.split("\\r?\\n")) {
            String l = raw.trim();
            if (l.isEmpty()) continue;
            if (l.startsWith("#EXT-X-MEDIA-SEQUENCE:")) seq = num(l.substring(22), 0).longValue();
            else if (l.startsWith("#EXT-X-TARGETDURATION:")) p.target = num(l.substring(22), 6);
            else if (l.startsWith("#EXTINF:")) dur = num(l.substring(8).split(",")[0], 6);
            else if (l.equals("#EXT-X-DISCONTINUITY")) disc = true;
            else if (l.startsWith("#EXT-X-BYTERANGE")) throw new Encrypted2("Dieses Streamformat lässt sich nicht aufnehmen");
            else if (l.startsWith("#EXT-X-KEY:")) { String m = attrs(l.substring(11)).get("METHOD"); if (m != null && !m.equals("NONE")) throw new Encrypted(); }
            else if (l.startsWith("#EXT-X-MAP:")) map = abs(real[0], attrs(l.substring(11)).get("URI"));
            else if (l.equals("#EXT-X-ENDLIST")) p.end = true;
            else if (!l.startsWith("#")) { Seg s = new Seg(); s.url = abs(real[0], l); s.dur = dur; s.seq = seq++; s.disc = disc; s.map = map; disc = false; p.segs.add(s); }
        }
        return p;
    }
    static final class Encrypted2 extends IOException { Encrypted2(String m) { super(m); } }

    private static Double num(String s, double d) { try { return Double.parseDouble(s.trim()); } catch (Exception e) { return d; } }
    private static String abs(String base, String u) throws IOException { return new URL(new URL(base), u).toString(); }

    private HttpURLConnection open(String[] url) throws IOException {
        for (int i = 0; i < 8; i++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url[0]).openConnection();
            c.setConnectTimeout(12000); c.setReadTimeout(20000); c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", ua);
            if (referer != null && !referer.isEmpty()) c.setRequestProperty("Referer", referer);
            int code = c.getResponseCode();
            String to = c.getHeaderField("Location");
            if (code >= 300 && code < 400 && to != null) { url[0] = abs(url[0], to); c.disconnect(); continue; }
            if (code != 200) { c.disconnect(); throw new IOException("HTTP " + code); }
            return c;
        }
        throw new IOException("Zu viele Weiterleitungen");
    }
    private String text(String[] url) throws IOException {
        HttpURLConnection c = open(url);
        try (InputStream in = c.getInputStream()) {
            java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream(); byte[] b = new byte[16384];
            for (int n; (n = in.read(b)) > 0 && o.size() < 8_000_000; ) o.write(b, 0, n);
            return new String(o.toByteArray(), StandardCharsets.UTF_8).replace("\uFEFF", "").trim();
        } finally { c.disconnect(); }
    }
    private void save(String url, File f) throws IOException {
        IOException last = null;
        for (int k = 0; k < 3 && !stopped; k++) {
            HttpURLConnection c = null; long n0 = 0;
            try {
                c = open(new String[] { url });
                try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(f)) { byte[] b = new byte[65536]; for (int n; (n = in.read(b)) > 0; ) { o.write(b, 0, n); n0 += n; } }
                bytes += n0; return;
            } catch (IOException e) { last = e; f.delete(); try { Thread.sleep(600); } catch (InterruptedException x) { break; } }
            finally { if (c != null) c.disconnect(); }
        }
        throw last != null ? last : new IOException("Angehalten");
    }
}
