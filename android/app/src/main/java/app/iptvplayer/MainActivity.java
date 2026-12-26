package app.iptvplayer;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.util.Collections;

/** Zeigt die Oberfläche (assets/index.html). Abgespielt wird in {@link PlayerActivity} mit ExoPlayer. */
public class MainActivity extends Activity {
    private static final String HOST = "app.local", HOME = "https://" + HOST + "/index.html";
    private WebView web;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(0xFF0F1115);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(), "Droid"); // sicher, weil nur die eigene Seite geladen wird (siehe unten)
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (HOST.equals(r.getUrl().getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception ignored) {}
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                try {
                    String path = u.getPath() == null ? "/" : u.getPath();
                    if (path.equals("/index.html")) return ok("text/html", getAssets().open("index.html"));
                    if (path.equals("/epg")) return ok("application/json", new ByteArrayInputStream(Net.epg(String.valueOf(u.getQueryParameter("c")))));
                    if (path.equals("/mediathek")) return ok("application/json", new ByteArrayInputStream(Net.mediathek(arg(u, "q"), arg(u, "ch"))));
                    if (path.equals("/p")) {
                        String target = u.getQueryParameter("u");
                        if (target == null || !target.matches("(?i)https?://.*")) return error(400);
                        HttpURLConnection c = Net.open(target, null);
                        return c.getResponseCode() / 100 == 2 ? ok("text/plain", c.getInputStream()) : error(502);
                    }
                    return error(404);
                } catch (Exception e) { return error(502); }
            }
        });
        FrameLayout root = new FrameLayout(this); // hält Abstand zu Status- und Navigationsleiste (Android 15)
        root.setBackgroundColor(0xFF0F1115);
        root.setFitsSystemWindows(true);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        if (state == null || web.restoreState(state) == null) web.loadUrl(HOME);
    }

    private static String arg(Uri u, String k) { String v = u.getQueryParameter(k); return v == null ? "" : v; }
    private static WebResourceResponse ok(String type, InputStream in) { return new WebResourceResponse(type, "utf-8", in); }
    private static WebResourceResponse error(int code) { return new WebResourceResponse("text/plain", "utf-8", code, "Fehler", Collections.emptyMap(), Net.empty()); }

    private final class Bridge {
        /** list = JSON [{id,name,now,src:[[url,ua,ref]]}], index = Startsender, zap = Zapping-Modus */
        @JavascriptInterface public void play(String list, int index, boolean zap) {
            try {
                PlayerActivity.channels = Net.Channel.list(list);
                startActivityForResult(new Intent(MainActivity.this, PlayerActivity.class).putExtra("i", index).putExtra("zap", zap), 1);
            } catch (Exception ignored) {}
        }
    }

    @Override protected void onActivityResult(int req, int res, Intent d) {
        super.onActivityResult(req, res, d);
        // Sehdauer je Sender an die Oberfläche melden (Zuletzt gesehen, Zapping-Geschmack)
        if (d != null && d.getStringExtra("seen") != null) web.evaluateJavascript("window.onSeen&&onSeen(" + d.getStringExtra("seen") + ")", null);
    }
    @Override public void onBackPressed() {
        web.evaluateJavascript("window.goBack?goBack():false", r -> { if (!"true".equals(r)) finish(); });
    }
    @Override protected void onSaveInstanceState(Bundle b) { super.onSaveInstanceState(b); web.saveState(b); }
    @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }
}
