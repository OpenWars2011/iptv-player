package app.iptvplayer;

import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.ViewGroup;
import android.widget.ArrayAdapter;
import android.widget.FrameLayout;
import android.widget.ListView;
import android.widget.TextView;
import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;

/** Vollbild-Player. Hoch/Runter (Fernbedienung) oder Wischen = Sender wechseln; bei Ausfall springt er zur nächsten Quelle. */
@OptIn(markerClass = UnstableApi.class)
public class PlayerActivity extends Activity {
    static List<Net.Channel> channels = Collections.emptyList();

    private final Handler ui = new Handler(Looper.getMainLooper());
    private final JSONArray seen = new JSONArray();
    private ExoPlayer player;
    private PlayerView view;
    private TextView info;
    private GestureDetector gestures;
    private int index, source, skipped, job, zuletzt = -1;
    private ListView liste; // Senderliste über dem Bild (OK-Taste)
    private String getippt = "";
    private final Runnable oeffnen = this::openSource, nummer = this::nummerWaehlen, listeWeg = () -> { if (liste != null) liste.setVisibility(View.GONE); };
    private boolean zap;
    private long since;
    private final Runnable hideInfo = () -> info.setVisibility(View.GONE);
    private final Runnable tooSlow = () -> nextSource("keine Antwort");

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (channels.isEmpty()) { finish(); return; } // nach einem Neustart durch Android ist die Liste weg
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        index = Math.max(0, Math.min(channels.size() - 1, getIntent().getIntExtra("i", 0)));
        zap = getIntent().getBooleanExtra("zap", false);
        view = new PlayerView(this);
        view.setUseController(vod()); // Aufnahmen und Mediathek: mit Zeitleiste
        view.setShowPreviousButton(false);
        view.setShowNextButton(false);
        view.setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING);
        view.setKeepScreenOn(true);
        info = new TextView(this);
        info.setTextColor(Color.WHITE);
        info.setTextSize(20);
        info.setPadding(40, 24, 40, 24);
        info.setBackgroundColor(0xB3000000);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.addView(view, new FrameLayout.LayoutParams(-1, -1));
        root.addView(info, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
        setContentView(root);
        fullscreen();
        gestures = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDown(MotionEvent e) { return true; }
            @Override public boolean onSingleTapUp(MotionEvent e) { showInfo(null); return true; }
            @Override public boolean onDoubleTap(MotionEvent e) { toggle(); return true; }
            @Override public boolean onFling(MotionEvent a, MotionEvent b, float vx, float vy) {
                if (Math.abs(vy) < Math.abs(vx) || Math.abs(vy) < 600) return false;
                skipped = 0; go(vy < 0 ? 1 : -1); return true;
            }
        });
        if (vod()) view.requestFocus(); else root.setOnTouchListener((v, e) -> gestures.onTouchEvent(e));
        start();
    }

    private boolean vod() { return channels.get(index).vod; }

    private void start() {
        source = 0; since = System.currentTimeMillis();
        showInfo(null);
        // Beim schnellen Durchschalten erst laden, wenn man kurz stehen bleibt
        long t = System.currentTimeMillis(); boolean schnell = t - geschaltet < 700; geschaltet = t;
        ui.removeCallbacks(oeffnen); job++; release();
        if (schnell) ui.postDelayed(oeffnen, 350); else openSource();
    }
    private long geschaltet;

    private void openSource() {
        release();
        final int id = ++job;
        final String[] s = channels.get(index).sources.get(source);
        ui.postDelayed(tooSlow, 14000);
        if (!Net.kurz(s[0])) { prepare(s[0], s[1], s[2]); return; }
        new Thread(() -> {
            try { String u = Net.frisch(s[0]); ui.post(() -> { if (id == job) prepare(u, "", s[0].startsWith("mk:") ? "https://player.mediaklikk.hu/" : ""); }); }
            catch (Exception e) { ui.post(() -> { if (id == job) nextSource(e.getMessage()); }); }
        }).start();
    }

    private void prepare(String url, String ua, String ref) {
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true)
                .setUserAgent(ua.isEmpty() ? Net.UA : ua).setConnectTimeoutMs(12000).setReadTimeoutMs(15000);
        if (!ref.isEmpty()) http.setDefaultRequestProperties(Collections.singletonMap("Referer", ref));
        player = new ExoPlayer.Builder(this).setMediaSourceFactory(new DefaultMediaSourceFactory(new DefaultDataSource.Factory(this, http)))
                .setHandleAudioBecomingNoisy(true).build();
        player.setAudioAttributes(new androidx.media3.common.AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true);
        view.setPlayer(player);
        MediaItem.Builder m = new MediaItem.Builder().setUri(Uri.parse(url));
        if (url.contains(".m3u8")) m.setMimeType(MimeTypes.APPLICATION_M3U8);
        player.addListener(new Player.Listener() {
            @Override public void onPlaybackStateChanged(int st) { if (st == Player.STATE_READY) { ui.removeCallbacks(tooSlow); skipped = 0; } }
            @Override public void onPlayerError(PlaybackException e) {
                if (e.errorCode == PlaybackException.ERROR_CODE_BEHIND_LIVE_WINDOW && player != null) { player.seekToDefaultPosition(); player.prepare(); return; }
                nextSource(e.getErrorCodeName());
            }
        });
        long pos = channels.get(index).pos;
        if (pos > 5) player.setMediaItem(m.build(), pos * 1000); else player.setMediaItem(m.build());
        player.setPlayWhenReady(true);
        player.prepare();
    }

    private void nextSource(String why) {
        ui.removeCallbacks(tooSlow);
        if (source + 1 < channels.get(index).sources.size()) { source++; showInfo("Ersatz-Stream " + source + " …"); openSource(); return; }
        if (zap && skipped++ < 8) { go(1); return; } // beim Zappen tote Sender überspringen
        release();
        info.setText(channels.get(index).name + "\nDieser Sender ist gerade nicht erreichbar.");
        info.setVisibility(View.VISIBLE);
        ui.removeCallbacks(hideInfo);
    }

    private void go(int d) { zu((index + d + channels.size()) % channels.size()); }
    private void zu(int i) {
        if (i < 0 || i >= channels.size()) return;
        if (i != index) { note(); zuletzt = index; index = i; }
        start();
    }

    /** Zifferntasten: Nummer aus der eigenen Senderliste, 0 = voriger Sender. */
    private void ziffer(int z) {
        if (getippt.isEmpty() && z == 0) { if (zuletzt >= 0) { skipped = 0; zu(zuletzt); } return; }
        if (getippt.length() < 3) getippt += z;
        int i = platz(Integer.parseInt(getippt));
        info.setText(getippt + (i < 0 ? " …" : "  " + channels.get(i).name));
        info.setVisibility(View.VISIBLE);
        ui.removeCallbacks(hideInfo); ui.removeCallbacks(nummer); ui.postDelayed(nummer, 1300);
    }
    private static int platz(int nr) { for (int i = 0; i < channels.size(); i++) if (channels.get(i).nr == nr) return i; return -1; }
    private void nummerWaehlen() {
        if (getippt.isEmpty()) return;
        int nr = Integer.parseInt(getippt), i = platz(nr); getippt = "";
        if (i >= 0) { skipped = 0; zu(i); } else { info.setText("Platz " + nr + " ist leer"); info.setVisibility(View.VISIBLE); ui.removeCallbacks(hideInfo); ui.postDelayed(hideInfo, 2500); }
    }

    /** Senderliste links über dem laufenden Bild. */
    private void zeigeListe() {
        if (liste == null) {
            liste = new ListView(this);
            liste.setBackgroundColor(0xE60F1115);
            liste.setDivider(null);
            liste.setPadding(24, 24, 24, 24);
            liste.setClipToPadding(false);
            liste.setSelector(new android.graphics.drawable.ColorDrawable(0xFF2D5FC4));
            liste.setAdapter(new ArrayAdapter<Net.Channel>(this, android.R.layout.simple_list_item_2, android.R.id.text1, channels) {
                @Override public View getView(int i, View v, ViewGroup p) {
                    v = super.getView(i, v, p); Net.Channel c = channels.get(i);
                    TextView a = v.findViewById(android.R.id.text1), b = v.findViewById(android.R.id.text2);
                    a.setText((c.nr > 0 ? c.nr + "  " : "") + c.name + (i == index ? "  ●" : "")); a.setTextColor(Color.WHITE); a.setTextSize(18); a.setSingleLine();
                    b.setText(c.now); b.setTextColor(0xFFB8C0D0); b.setTextSize(14); b.setSingleLine(); b.setVisibility(c.now.isEmpty() ? View.GONE : View.VISIBLE);
                    return v;
                }
            });
            liste.setOnItemClickListener((p, v, i, id) -> { listeWeg.run(); skipped = 0; if (i != index) zu(i); });
            liste.setOnKeyListener((v, key, e) -> { ui.removeCallbacks(listeWeg); ui.postDelayed(listeWeg, 12000); return false; });
            ((ViewGroup) view.getParent()).addView(liste, new FrameLayout.LayoutParams(Math.min(getResources().getDisplayMetrics().widthPixels, (int) (380 * getResources().getDisplayMetrics().density)), -1, Gravity.START));
        }
        ((ArrayAdapter<?>) liste.getAdapter()).notifyDataSetChanged();
        liste.setVisibility(View.VISIBLE); liste.setSelection(Math.max(0, index - 3)); liste.requestFocus();
        liste.post(() -> liste.setSelectionFromTop(index, liste.getHeight() / 3));
        ui.removeCallbacks(listeWeg); ui.postDelayed(listeWeg, 12000);
    }
    private boolean listeOffen() { return liste != null && liste.getVisibility() == View.VISIBLE; }

    private void keep() { if (player != null && vod() && player.getCurrentPosition() > 0) channels.get(index).pos = player.getCurrentPosition() / 1000; }
    private void note() { keep(); seen.put(new JSONArray().put(channels.get(index).id).put((System.currentTimeMillis() - since) / 1000).put(channels.get(index).pos).put(player != null && player.getDuration() > 0 ? player.getDuration() / 1000 : 0)); setResult(RESULT_OK, new Intent().putExtra("seen", seen.toString())); }

    private void showInfo(String extra) {
        Net.Channel c = channels.get(index);
        info.setText((c.nr > 0 ? c.nr + "  " : "") + c.name + (c.now.isEmpty() ? "" : "\n" + c.now) + (extra == null ? "" : "\n" + extra));
        info.setVisibility(View.VISIBLE);
        ui.removeCallbacks(hideInfo);
        ui.postDelayed(hideInfo, 4000);
    }
    private void toggle() { if (player != null) { if (player.isPlaying()) player.pause(); else player.play(); showInfo(player.getPlayWhenReady() ? null : "Pause"); } }

    @Override public boolean onKeyDown(int key, KeyEvent e) {
        if (vod() && key != KeyEvent.KEYCODE_BACK) { view.showController(); return super.onKeyDown(key, e); }
        if (listeOffen()) return super.onKeyDown(key, e); // die Liste bekommt die Tasten selbst
        if (key >= KeyEvent.KEYCODE_0 && key <= KeyEvent.KEYCODE_9) { ziffer(key - KeyEvent.KEYCODE_0); return true; }
        if (key >= KeyEvent.KEYCODE_NUMPAD_0 && key <= KeyEvent.KEYCODE_NUMPAD_9) { ziffer(key - KeyEvent.KEYCODE_NUMPAD_0); return true; }
        switch (key) {
            case KeyEvent.KEYCODE_DPAD_UP: case KeyEvent.KEYCODE_CHANNEL_UP: case KeyEvent.KEYCODE_PAGE_UP: skipped = 0; go(1); return true;
            case KeyEvent.KEYCODE_DPAD_DOWN: case KeyEvent.KEYCODE_CHANNEL_DOWN: case KeyEvent.KEYCODE_PAGE_DOWN: skipped = 0; go(-1); return true;
            case KeyEvent.KEYCODE_DPAD_CENTER: case KeyEvent.KEYCODE_ENTER: case KeyEvent.KEYCODE_NUMPAD_ENTER:
                if (!getippt.isEmpty()) { ui.removeCallbacks(nummer); nummerWaehlen(); } else if (channels.size() > 1) zeigeListe(); else toggle(); return true;
            case KeyEvent.KEYCODE_MENU: case KeyEvent.KEYCODE_GUIDE: if (channels.size() > 1) zeigeListe(); return true;
            case KeyEvent.KEYCODE_LAST_CHANNEL: if (zuletzt >= 0) { skipped = 0; zu(zuletzt); } return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: toggle(); return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY: if (player != null) player.play(); return true;
            case KeyEvent.KEYCODE_MEDIA_PAUSE: if (player != null) player.pause(); return true;
            case KeyEvent.KEYCODE_DPAD_LEFT: if (player != null && player.isCurrentMediaItemSeekable()) player.seekBack(); return true;
            case KeyEvent.KEYCODE_DPAD_RIGHT: if (player != null && player.isCurrentMediaItemSeekable()) player.seekForward(); return true;
            default: return super.onKeyDown(key, e);
        }
    }

    @Override protected void onUserLeaveHint() { // Home-Taste am Handy: klein weiterlaufen
        if (Build.VERSION.SDK_INT >= 26 && player != null && player.isPlaying() && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
                && !getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK)) try { enterPictureInPictureMode(new PictureInPictureParams.Builder().build()); } catch (Exception ignored) {}
    }
    @Override public void onPictureInPictureModeChanged(boolean pip, Configuration c) { super.onPictureInPictureModeChanged(pip, c); if (pip) info.setVisibility(View.GONE); }

    private void fullscreen() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }
    @Override public void onWindowFocusChanged(boolean f) { super.onWindowFocusChanged(f); if (f) fullscreen(); }
    private void release() { ui.removeCallbacks(tooSlow); if (player != null) { view.setPlayer(null); player.release(); player = null; } }

    @Override public void onBackPressed() { if (listeOffen()) { listeWeg.run(); return; } note(); finish(); }
    @Override protected void onStop() { super.onStop(); keep(); job++; ui.removeCallbacks(oeffnen); release(); }
    @Override protected void onRestart() { super.onRestart(); if (!channels.isEmpty() && player == null) start(); }
    @Override protected void onDestroy() { ui.removeCallbacksAndMessages(null); release(); super.onDestroy(); }
}
