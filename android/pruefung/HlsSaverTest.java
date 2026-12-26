package app.iptvplayer;

import com.sun.net.httpserver.HttpServer;
import java.io.File;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** Prüft das Aufnehmen und Herunterladen gegen einen kleinen Test-Server (läuft beim Bauen der App). */
public class HlsSaverTest {
    static int live = 0, flaky = 0;
    public static void main(String[] x) throws Exception {
        HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        s.createContext("/", h -> {
            String p = h.getRequestURI().getPath(), out; int code = 200;
            if (p.equals("/m.m3u8")) out = "#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"g\",DEFAULT=YES,URI=\"live/a.m3u8\"\n#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160,AUDIO=\"g\"\nlive/uhd.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,CODECS=\"avc1.4d401f,mp4a.40.2\",AUDIO=\"g\"\nlive/v.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360,AUDIO=\"g\"\nlive/low.m3u8\n";
            else if (p.equals("/live/v.m3u8") || p.equals("/live/a.m3u8")) {
                if (p.endsWith("v.m3u8")) live++;
                StringBuilder b = new StringBuilder("#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:" + (100 + live) + "\n");
                for (int i = 0; i < 6; i++) b.append("#EXTINF:1.0,\n").append(p.contains("v.") ? "seg" : "ton").append(100 + live + i).append(".ts\n");
                out = b.toString();
            } else if (p.equals("/weiter.m3u8")) { h.getResponseHeaders().add("Location", "/vod/index.m3u8"); h.sendResponseHeaders(302, -1); return; }
            else if (p.equals("/vod/index.m3u8")) out = "#EXTM3U\n#EXTINF:2,\nv0.ts\n#EXTINF:2,\nv1.ts\n#EXTINF:2.5,\nv2.ts\n#EXT-X-ENDLIST\n";
            else if (p.equals("/zu.m3u8")) out = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"k\"\n#EXTINF:2,\nv0.ts\n";
            else if (p.equals("/vod/v1.ts") && flaky++ == 0) { code = 503; out = "kurz weg"; }
            else out = p;
            byte[] b = out.getBytes(StandardCharsets.UTF_8); h.sendResponseHeaders(code, b.length); h.getResponseBody().write(b); h.close();
        });
        s.setExecutor(java.util.concurrent.Executors.newCachedThreadPool()); s.start();
        String base = "http://127.0.0.1:" + s.getAddress().getPort();
        File d = Files.createTempDirectory("hls").toFile();

        HlsSaver a = new HlsSaver(new File(d, "live"), "t", "", null);
        check(a.run(base + "/m.m3u8", System.currentTimeMillis() + 6000, 720), "Live-Aufnahme");
        String v = read(d, "live/v.m3u8"), i = read(d, "live/index.m3u8");
        check(v.contains("#EXT-X-ENDLIST") && a.seconds >= 6, "Aufnahme vollständig: " + a.seconds);
        String first = read(d, "live/v0.ts"), second = read(d, "live/v1.ts");
        check(num(second) == num(first) + 1 && first.startsWith("/live/seg"), "keine Lücke: " + first + " " + second);
        for (int k = 1; k < (int) a.seconds; k++) check(num(read(d, "live/v" + k + ".ts")) == num(first) + k, "Stück " + k);
        check(i.contains("a.m3u8") && read(d, "live/a0.ts").startsWith("/live/ton"), "eigene Tonspur");

        HlsSaver b = new HlsSaver(new File(d, "vod"), "t", "", null);
        check(b.run(base + "/weiter.m3u8", Long.MAX_VALUE / 2, 4320) && b.complete && Math.abs(b.seconds - 6.5) < .01, "Download mit Weiterleitung und Aussetzer");
        check(read(d, "vod/v1.ts").equals("/vod/v1.ts"), "Stück nachgeladen");
        boolean no = false;
        try { new HlsSaver(new File(d, "zu"), "t", "", null).run(base + "/zu.m3u8", System.currentTimeMillis() + 3000, 720); } catch (HlsSaver.Encrypted e) { no = true; }
        check(no, "verschlüsselte Sender werden abgelehnt");
        System.out.println("Alle Prüfungen bestanden");
        System.exit(0);
    }
    static int num(String s) { return Integer.parseInt(s.replaceAll("\\D", "")); }
    static String read(File d, String f) throws Exception { return new String(Files.readAllBytes(new File(d, f).toPath()), StandardCharsets.UTF_8); }
    static void check(boolean ok, String what) { System.out.println((ok ? "ok      " : "FEHLER  ") + what); if (!ok) System.exit(1); }
}
