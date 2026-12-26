package app.iptvplayer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONArray;
import org.json.JSONObject;

/** Nimmt laufende Sender auf und lädt Aufnahmen vom PC, auch wenn die App im Hintergrund ist. */
public class SaveService extends Service {
    static final String CH = "aufnahmen";
    private static final class Job { HlsSaver saver; JSONObject meta; }
    private static final Map<String, Job> jobs = new ConcurrentHashMap<>();

    static File root(Context c) { File f = c.getExternalFilesDir("Aufnahmen"); return f != null ? f : new File(c.getFilesDir(), "Aufnahmen"); }
    static boolean valid(String id) { return id != null && id.matches("[a-z0-9]{4,24}"); }

    /** job = {id,title,name,kind:"rec"|"pc",until,src:[[url,ua,ref]]} */
    static void start(Context c, String job) {
        Intent i = new Intent(c, SaveService.class).putExtra("job", job);
        if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
    }
    static void stop(String id) { Job j = jobs.get(id); if (j != null) j.saver.stopped = true; }

    static String list(Context c) {
        JSONArray out = new JSONArray();
        File[] dirs = root(c).listFiles();
        if (dirs != null) for (File d : dirs) {
            try {
                Job j = jobs.get(d.getName());
                JSONObject m = j != null ? new JSONObject(j.meta.toString()).put("secs", j.saver.seconds).put("bytes", j.saver.bytes) : read(new File(d, "meta.json"));
                if (j == null && "laeuft".equals(m.optString("status"))) m.put("status", new File(d, "index.m3u8").exists() ? "fertig" : "fehler").put("error", "unterbrochen");
                m.put("url", new File(d, "index.m3u8").exists() ? "file://" + new File(d, "index.m3u8").getAbsolutePath() : "");
                out.put(m);
            } catch (Exception ignored) {}
        }
        return out.toString();
    }
    static boolean delete(Context c, String id) {
        if (!valid(id)) return false;
        stop(id);
        File d = new File(root(c), id); File[] f = d.listFiles();
        if (f != null) for (File x : f) x.delete();
        return d.delete();
    }
    private static JSONObject read(File f) throws Exception {
        try (FileInputStream in = new FileInputStream(f)) { byte[] b = new byte[(int) f.length()]; int n = in.read(b); return new JSONObject(new String(b, 0, Math.max(0, n), StandardCharsets.UTF_8)); }
    }
    private static void write(File f, JSONObject o) { try (FileOutputStream s = new FileOutputStream(f)) { s.write(o.toString().getBytes(StandardCharsets.UTF_8)); } catch (Exception ignored) {} }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent in, int flags, int startId) {
        channel(this, CH, "Aufnahmen", NotificationManager.IMPORTANCE_LOW);
        Notification n = note("Aufnahme läuft");
        if (Build.VERSION.SDK_INT >= 29) startForeground(7, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC); else startForeground(7, n);
        try {
            JSONObject o = new JSONObject(in.getStringExtra("job"));
            String id = o.getString("id");
            if (!valid(id) || jobs.containsKey(id)) { finish(); return START_NOT_STICKY; }
            new Thread(() -> work(id, o)).start();
        } catch (Exception e) { finish(); }
        return START_NOT_STICKY;
    }

    private void work(String id, JSONObject o) {
        File dir = new File(root(this), id);
        PowerManager.WakeLock lock = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "iptvplayer:aufnahme");
        JSONObject meta = new JSONObject();
        try {
            boolean pc = "pc".equals(o.optString("kind"));
            long until = Math.min(o.optLong("until"), System.currentTimeMillis() + 5 * 3600_000L);
            lock.acquire(5 * 3600_000L + 60_000L);
            meta.put("id", id).put("title", o.optString("title")).put("name", o.optString("name")).put("kind", o.optString("kind")).put("total", o.optDouble("total", 0)).put("start", System.currentTimeMillis()).put("status", "laeuft");
            JSONArray src = o.getJSONArray("src");
            String error = "Der Sender antwortet nicht";
            boolean ok = false;
            for (int k = 0; k < src.length() && !ok; k++) {
                JSONArray s = src.getJSONArray(k);
                String url = s.getString(0), ref = s.optString(2), ua = s.optString(1);
                Job j = new Job();
                j.meta = meta;
                j.saver = new HlsSaver(dir, ua.isEmpty() ? Net.UA : ua, url.startsWith("mk:") ? "https://player.mediaklikk.hu/" : ref, null);
                jobs.put(id, j);
                if (!dir.isDirectory()) dir.mkdirs();
                write(new File(dir, "meta.json"), meta);
                try { ok = j.saver.run(url.startsWith("mk:") ? Net.mediaKlikk(url.substring(3)) : url, pc ? Long.MAX_VALUE / 2 : until, pc ? 4320 : 720); } catch (Exception e) { if (e.getMessage() != null) error = e.getMessage(); }
                meta.put("secs", j.saver.seconds).put("bytes", j.saver.bytes);
                if (ok && pc && !j.saver.complete) meta.put("error", "unvollständig geladen");
                if (j.saver.stopped) break;
            }
            meta.put("status", ok ? "fertig" : "fehler");
            if (!ok) meta.put("error", error);
            if (dir.isDirectory()) write(new File(dir, "meta.json"), meta);
            show(this, CH, id.hashCode(), ok ? "Gespeichert" : "Speichern fehlgeschlagen", meta.optString("title") + (ok ? "" : ": " + error));
        } catch (Exception ignored) {
        } finally { jobs.remove(id); if (lock.isHeld()) lock.release(); finish(); }
    }

    private synchronized void finish() {
        if (!jobs.isEmpty()) return;
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE); else stopForeground(true);
        stopSelf();
    }
    /** Android 15 begrenzt Hintergrund-Downloads auf 6 Stunden am Tag: dann sauber beenden. */
    @Override public void onTimeout(int startId, int type) { for (Job j : jobs.values()) j.saver.stopped = true; stopSelf(); }

    private Notification note(String text) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CH) : new Notification.Builder(this);
        return b.setSmallIcon(R.drawable.ic_note).setContentTitle("IPTV Player").setContentText(text).setOngoing(true).setContentIntent(open(this)).build();
    }
    static PendingIntent open(Context c) { return PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE); }
    static void channel(Context c, String id, String name, int importance) { if (Build.VERSION.SDK_INT >= 26) c.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(id, name, importance)); }
    static void show(Context c, String channel, int id, String title, String text) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, channel) : new Notification.Builder(c).setDefaults(Notification.DEFAULT_ALL).setPriority(Notification.PRIORITY_HIGH);
        try { ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).notify(id, b.setSmallIcon(R.drawable.ic_note).setContentTitle(title).setContentText(text).setAutoCancel(true).setContentIntent(open(c)).build()); } catch (SecurityException ignored) {}
    }
}
