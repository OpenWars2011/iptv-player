package app.iptvplayer;

import android.util.Xml;
import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import org.json.JSONArray;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;

/** Abrufe aus dem Internet: Senderlisten, TV-Programm und frische Adressen der ungarischen Staatssender. */
final class Net {
    static final String UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";

    static HttpURLConnection open(String url, String referer) throws IOException {
        for (int i = 0; i < 8; i++) { // Weiterleitungen auch zwischen http und https folgen
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", UA);
            if (referer != null) c.setRequestProperty("Referer", referer);
            int code = c.getResponseCode();
            String to = c.getHeaderField("Location");
            if (code >= 300 && code < 400 && to != null) { url = new URL(new URL(url), to).toString(); c.disconnect(); continue; }
            return c;
        }
        throw new IOException("Zu viele Weiterleitungen");
    }

    /** Gibt der Sender dieses Video am Standort des Handys frei? Es werden nur die Kopfzeilen gelesen. */
    static boolean frei(String url) throws IOException {
        HttpURLConnection c = open(url, null);
        try {
            int code = c.getResponseCode();
            return code != 403 && code != 451 && !c.getURL().toString().matches("(?i).*(geo-?block|geopr|tafel).*");
        } finally { c.disconnect(); }
    }

    static String text(String url, String referer) throws IOException {
        HttpURLConnection c = open(url, referer);
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
            return out.toString("UTF-8");
        } finally { c.disconnect(); }
    }

    /** MediaKlikk-Adressen gelten nur kurz und werden deshalb bei jedem Einschalten neu geholt. */
    static String mediaKlikk(String video) throws IOException {
        if (video.matches("/(?:[\\w-]+/){0,3}video/[\\w/-]{5,200}")) { // Folge aus der Mediathek: Ihre Seite nennt den Schlüssel für den offiziellen Player
            Matcher k = Pattern.compile("\"token\"\\s*:\\s*\"([\\w%+/=-]+)\"").matcher(text("https://mediaklikk.hu" + video, null));
            if (!k.find()) throw new IOException("kein Video auf der Seite");
            video = k.group(1);
        } else if (!video.matches("[a-z0-9]{3,20}")) throw new IOException("unbekannter Sender");
        String page = text("https://player.mediaklikk.hu/playernew/player.php?video=" + video + "&noflash=yes", "https://mediaklikk.hu/");
        Matcher m = Pattern.compile("\"file\"\\s*:\\s*\"([^\"]+\\.m3u8[^\"]*)\"").matcher(page);
        if (!m.find()) throw new IOException("keine Stream-Adresse gefunden");
        String u = m.group(1).replace("\\/", "/");
        return u.startsWith("//") ? "https:" + u : u;
    }

    /** Folgen von SRF, RTS und RSI: frische Adresse von der SRG-Schnittstelle, nur ohne Kopierschutz. */
    static String srg(String urn) throws Exception {
        if (!urn.matches("urn:(srf|rts|rsi|rtr|swi):(video|audio):[\\w-]+")) throw new IOException("unbekannt");
        JSONArray ch = new JSONObject(text("https://il.srgssr.ch/integrationlayer/2.0/mediaComposition/byUrn/" + urn + ".json", null)).getJSONArray("chapterList");
        JSONObject c = ch.getJSONObject(0), best = null;
        for (int i = 0; i < ch.length(); i++) if (urn.equals(ch.getJSONObject(i).optString("urn"))) c = ch.getJSONObject(i);
        JSONArray res = c.optJSONArray("resourceList");
        for (int i = 0; res != null && i < res.length(); i++) {
            JSONObject r = res.getJSONObject(i);
            JSONArray drm = r.optJSONArray("drmList");
            if (drm != null && drm.length() > 0) continue;
            if (best == null || r.optString("streaming").contains("HLS") && !best.optString("streaming").contains("HLS")) best = r;
        }
        if (best == null) throw new IOException("kopiergeschützt oder gesperrt");
        String url = best.getString("url");
        if (best.optString("tokenType").equals("AKAMAI")) {
            String p = new URL(url).getPath();
            String acl = java.net.URLEncoder.encode(p.substring(0, p.lastIndexOf('/')) + "/*", "UTF-8");
            url += (url.contains("?") ? "&" : "?") + new JSONObject(text("https://tp.srgssr.ch/akahd/token?acl=" + acl, null)).getJSONObject("token").getString("authparams");
        }
        return url;
    }

    /** Eigene Kurzadressen (mk:, srg:) erst beim Abspielen in eine echte, frische Adresse umwandeln. */
    static boolean kurz(String u) { return u.startsWith("mk:") || u.startsWith("srg:"); }
    static String frisch(String u) throws Exception { return u.startsWith("mk:") ? mediaKlikk(u.substring(3)) : u.startsWith("srg:") ? srg(u.substring(4)) : u; }

    /** Suche in den Mediatheken (MediathekViewWeb). feld: leer = normale Suche, title oder topic = bis 1000 Treffer nur in diesem Feld. */
    static byte[] mediathek(String q, String channel, String feld, String min) throws Exception {
        JSONArray queries = new JSONArray();
        boolean viele = feld.equals("title") || feld.equals("topic");
        if (!q.isEmpty()) queries.put(new JSONObject().put("fields", viele ? new JSONArray().put(feld) : new JSONArray().put("title").put("topic")).put("query", q));
        if (!channel.isEmpty()) queries.put(new JSONObject().put("fields", new JSONArray().put("channel")).put("query", channel));
        JSONObject body = new JSONObject().put("queries", queries).put("sortBy", "timestamp").put("sortOrder", "desc").put("future", false).put("offset", 0).put("size", viele ? 1000 : 50).put("duration_min", min.matches("\\d{1,5}") ? Integer.parseInt(min) : viele ? 600 : 240);
        HttpURLConnection c = (HttpURLConnection) new URL("https://mediathekviewweb.de/api/query").openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "text/plain");
        c.setRequestProperty("User-Agent", "IPTV-Player/2.5");
        try {
            c.getOutputStream().write(body.toString().getBytes(StandardCharsets.UTF_8));
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            try (InputStream in = c.getInputStream()) { for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n); }
            JSONArray in = new JSONObject(out.toString("UTF-8")).getJSONObject("result").getJSONArray("results"), items = new JSONArray();
            for (int i = 0; i < in.length(); i++) {
                JSONObject x = in.getJSONObject(i);
                String v = x.optString("url_video_hd");
                if (v.isEmpty()) v = x.optString("url_video");
                if (!v.startsWith("http") || x.optString("title").toLowerCase(Locale.ROOT).contains("audiodeskription")) continue;
                items.put(new JSONObject().put("ch", x.optString("channel")).put("topic", x.optString("topic")).put("title", x.optString("title")).put("dur", x.optLong("duration")).put("t", x.optLong("timestamp") * 1000).put("url", v).put("web", x.optString("url_website")));
            }
            return new JSONObject().put("items", items).toString().getBytes(StandardCharsets.UTF_8);
        } finally { c.disconnect(); }
    }

    static String norm(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT)
                .replaceAll("@.*$", "").replaceAll("\\.[a-z]{2}$", "").replaceAll("[^a-z0-9]", "").replaceAll("(fhd|uhd|hd|sd)$", "");
    }

    private static final Map<String, Object[]> epgCache = new HashMap<>();

    /** Programm eines Landes von vor 14 bis in 26 Stunden: {"ids":{name:id},"prog":{id:[[von,bis,titel,untertitel,bild?]]}} */
    static synchronized byte[] epg(String cc) throws Exception {
        if (!cc.matches("[A-Z]{2}")) throw new IOException("ungültig");
        Object[] hit = epgCache.get(cc);
        if (hit != null && System.currentTimeMillis() - (Long) hit[0] < 2 * 3600_000L) return (byte[]) hit[1];
        String file = cc.equals("GB") ? "UK1" : cc.equals("US") ? "US2" : cc.equals("BE") ? "BE2" : cc + "1";
        JSONObject ids = new JSONObject();
        Map<String, JSONArray> prog = new HashMap<>();
        long now = System.currentTimeMillis(), from = now - 14 * 3600_000L, to = now + 26 * 3600_000L;
        HttpURLConnection c = open("https://epgshare01.online/epgshare01/epg_ripper_" + file + ".xml.gz", null);
        try (InputStream raw = new BufferedInputStream(c.getInputStream(), 65536)) {
            raw.mark(4);
            boolean gz = raw.read() == 0x1f && raw.read() == 0x8b;
            raw.reset();
            XmlPullParser p = Xml.newPullParser();
            p.setInput(gz ? new GZIPInputStream(raw, 65536) : raw, "UTF-8");
            SimpleDateFormat f = new SimpleDateFormat("yyyyMMddHHmmss Z", Locale.ROOT);
            String chan = null, title = null, sub = null, pic = null, progCh = null;
            long a = 0, b = 0;
            for (int e = p.getEventType(); e != XmlPullParser.END_DOCUMENT; e = p.next()) {
                String n = p.getName();
                if (e == XmlPullParser.START_TAG) {
                    if (n.equals("channel")) { chan = p.getAttributeValue(null, "id"); ids.put(norm(chan), chan); }
                    else if (n.equals("display-name") && chan != null) { String k = norm(p.nextText()); if (!k.isEmpty() && !ids.has(k)) ids.put(k, chan); }
                    else if (n.equals("programme")) {
                        progCh = null; title = null; sub = null; pic = null;
                        try { a = f.parse(p.getAttributeValue(null, "start")).getTime(); b = f.parse(p.getAttributeValue(null, "stop")).getTime(); } catch (Exception x) { continue; }
                        if (b > from && a < to) progCh = p.getAttributeValue(null, "channel");
                    } else if (n.equals("title") && progCh != null && title == null) title = p.nextText().trim();
                    else if (n.equals("sub-title") && progCh != null && sub == null) sub = p.nextText().trim();
                    else if (n.equals("icon") && progCh != null && pic == null) pic = p.getAttributeValue(null, "src");
                } else if (e == XmlPullParser.END_TAG) {
                    if (n.equals("channel")) chan = null;
                    else if (n.equals("programme") && progCh != null && title != null) {
                        JSONArray l = prog.get(progCh);
                        if (l == null) prog.put(progCh, l = new JSONArray());
                        JSONArray x = new JSONArray().put(a).put(b).put(title).put(sub == null ? "" : sub);
                        if (pic != null && pic.startsWith("http") && pic.length() < 300) x.put(pic);
                        l.put(x);
                    }
                }
            }
        } finally { c.disconnect(); }
        JSONObject pr = new JSONObject();
        for (Map.Entry<String, JSONArray> x : prog.entrySet()) pr.put(x.getKey(), x.getValue());
        byte[] out = new JSONObject().put("ids", ids).put("prog", pr).toString().getBytes(StandardCharsets.UTF_8);
        epgCache.put(cc, new Object[] { System.currentTimeMillis(), out });
        return out;
    }

    /** Ein Sender mit allen Quellen (erste = beste). */
    static final class Channel {
        String id, name, now;
        int nr; // Platz in der eigenen Senderliste, 0 = keiner
        long pos; // Sekunden: hier weiterschauen
        boolean vod;
        final List<String[]> sources = new ArrayList<>(); // {url, user-agent, referer}

        static List<Channel> list(String json) throws Exception {
            JSONArray a = new JSONArray(json);
            List<Channel> out = new ArrayList<>();
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.getJSONObject(i);
                Channel c = new Channel();
                c.id = o.optString("id"); c.name = o.optString("name"); c.now = o.optString("now"); c.nr = o.optInt("nr"); c.pos = o.optLong("pos"); c.vod = o.optBoolean("vod");
                JSONArray s = o.getJSONArray("src");
                for (int k = 0; k < s.length(); k++) { JSONArray x = s.getJSONArray(k); c.sources.add(new String[] { x.getString(0), x.optString(1), x.optString(2) }); }
                if (!c.sources.isEmpty()) out.add(c);
            }
            return out;
        }
    }

    /** Kurze Nachricht an den gekoppelten PC. */
    static void post(String url, String json) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(5000); c.setReadTimeout(8000); c.setRequestMethod("POST"); c.setDoOutput(true); c.setRequestProperty("Content-Type", "application/json");
        try { c.getOutputStream().write(json.getBytes(StandardCharsets.UTF_8)); if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode()); } finally { c.disconnect(); }
    }

    /** App am Fernseher mit dem Zahlencode vom PC verbinden: gibt den Schlüssel zurück. */
    static byte[] koppeln(String host, String code) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL("http://" + host + "/api/koppeln").openConnection();
        c.setConnectTimeout(5000); c.setReadTimeout(8000); c.setRequestMethod("POST"); c.setDoOutput(true); c.setRequestProperty("Content-Type", "application/json");
        try {
            c.getOutputStream().write(("{\"app\":true,\"code\":\"" + code + "\"}").getBytes(StandardCharsets.UTF_8));
            if (c.getResponseCode() != 200) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream(); byte[] b = new byte[1024];
            try (InputStream in = c.getInputStream()) { for (int n; (n = in.read(b)) > 0 && out.size() < 4096; ) out.write(b, 0, n); }
            return out.toByteArray();
        } finally { c.disconnect(); }
    }

    static InputStream empty() { return new ByteArrayInputStream(new byte[0]); }
    private Net() {}
}
