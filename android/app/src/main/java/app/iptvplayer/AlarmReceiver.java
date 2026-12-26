package app.iptvplayer;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import org.json.JSONArray;
import org.json.JSONObject;

/** Erinnerungen an Sendungen und Sport-Alarm, auch wenn die App geschlossen ist. Android verschiebt Meldungen im Ruhezustand um einige Minuten. */
public class AlarmReceiver extends BroadcastReceiver {
    static final String CH = "alarm";

    /** a = {id, at, kind:"show"|"match", title, text, url, event} */
    static void set(Context c, JSONObject a) {
        try {
            AlarmManager m = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
            m.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, a.getLong("at"), intent(c, a.getString("id"), a.toString()));
        } catch (Exception ignored) {}
    }
    static void cancel(Context c, String id) { ((AlarmManager) c.getSystemService(Context.ALARM_SERVICE)).cancel(intent(c, id, "")); }
    private static PendingIntent intent(Context c, String id, String json) {
        Intent i = new Intent(c, AlarmReceiver.class).setData(Uri.parse("iptvalarm:" + Uri.encode(id))).putExtra("a", json);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override public void onReceive(Context c, Intent i) {
        SaveService.channel(c, CH, "Sport-Alarm und Erinnerungen", NotificationManager.IMPORTANCE_HIGH);
        final JSONObject a;
        try { a = new JSONObject(i.getStringExtra("a")); } catch (Exception e) { return; }
        if (!"match".equals(a.optString("kind"))) { SaveService.show(c, CH, a.optString("id").hashCode(), a.optString("title"), a.optString("text")); return; }
        final PendingResult done = goAsync();
        new Thread(() -> { try { match(c.getApplicationContext(), a); } catch (Exception ignored) {} finally { done.finish(); } }).start();
    }

    private static void match(Context c, JSONObject a) throws Exception {
        String old = a.optString("score", ""), state = "pre", score = "", names = a.optString("title");
        long since = System.currentTimeMillis() - a.optLong("start");
        try {
            JSONArray ev = new JSONObject(Net.text(a.getString("url"), null)).getJSONArray("events");
            for (int k = 0; k < ev.length(); k++) {
                JSONObject e = ev.getJSONObject(k);
                if (!e.optString("id").equals(a.optString("event"))) continue;
                JSONObject g = e.getJSONArray("competitions").getJSONObject(0);
                state = (e.has("status") ? e : g).getJSONObject("status").getJSONObject("type").optString("state");
                String h = "", w = "";
                JSONArray t = g.getJSONArray("competitors");
                for (int n = 0; n < t.length(); n++) if ("home".equals(t.getJSONObject(n).optString("homeAway"))) h = t.getJSONObject(n).optString("score"); else w = t.getJSONObject(n).optString("score");
                score = h + ":" + w;
            }
        } catch (Exception e) { state = "?"; }
        int id = a.optString("id").hashCode();
        if (state.equals("in") && old.isEmpty()) SaveService.show(c, CH, id, "Anpfiff!", names + (score.equals("0:0") ? "" : " · " + score));
        else if (state.equals("in") && !score.equals(old)) SaveService.show(c, CH, id, "Neuer Spielstand", names + " · " + score);
        else if (state.equals("post")) { SaveService.show(c, CH, id, "Schluss", names + " · " + score); return; }
        if (since > 4 * 3600_000L) return;
        if (state.equals("in")) a.put("score", score);
        set(c, a.put("at", System.currentTimeMillis() + (state.equals("in") ? 5 : 3) * 60_000L));
    }
}
