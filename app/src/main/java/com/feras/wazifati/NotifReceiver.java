package com.feras.wazifati;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.widget.Toast;

import org.json.JSONObject;

import java.util.LinkedHashSet;
import java.util.Set;

/** 4.0.1: زر «👎 لا تناسبني» في إشعار الفرص: يخفيها من القائمة ويرسل أسباب الإشعار للإحصاءات. */
public class NotifReceiver extends BroadcastReceiver {
    static final String NOPE = "com.feras.wazifati.NOPE";
    static final String SAVE = "com.feras.wazifati.SAVE";

    @Override
    public void onReceive(Context c, Intent i) {
        int nid = i.getIntExtra("nid", 10);
        if (SAVE.equals(i.getAction())) {   // 4.0.6: 🔖 احفظ من الإشعار
            long id = i.getLongExtra("id", 0);
            if (id <= 0) return;
            Set<String> favs = new LinkedHashSet<>(Store.set(c, "favs"));
            favs.add(String.valueOf(id));
            Store.p(c).edit().putString("favs", String.join(",", favs)).putLong("prefs_updated", System.currentTimeMillis()).apply();
            NotificationManager nm = c.getSystemService(NotificationManager.class);
            if (nm != null) nm.cancel(nid);
            try { Sync.ev(new JSONObject().put("k", "notif_save")); } catch (Exception ignored) { }
            Toast.makeText(c, "🔖 حُفظت في المحفوظات — ويصلك تذكير قبل آخر موعد", Toast.LENGTH_SHORT).show();
            return;
        }
        if (!NOPE.equals(i.getAction())) return;
        String ids = i.getStringExtra("ids"), why = i.getStringExtra("why");
        if (ids == null || ids.isEmpty()) return;
        Set<String> hidden = new LinkedHashSet<>(Store.set(c, "hidden"));
        int n = 0;
        for (String id : ids.split(",")) if (!id.isEmpty() && hidden.add(id)) n++;
        Store.p(c).edit().putString("hidden", String.join(",", hidden)).putLong("prefs_updated", System.currentTimeMillis()).apply();
        try { Sync.learnNope(c, Store.get(c).byIds(new LinkedHashSet<>(java.util.Arrays.asList(ids.split(","))))); } catch (Exception ignored) { }   // 4.0.8: يتعلّم
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.cancel(nid);
        try {
            int spec = 0, cv = 0, saved = 0, gov = 0;
            for (String w : (why == null ? "" : why).split(",")) { if (w.startsWith("📄")) cv++; else if (w.equals("🔎")) saved++; else if (w.equals("📍")) gov++; else if (!w.isEmpty()) spec++; }
            Sync.ev(new JSONObject().put("k", "notif_nope").put("n", n).put("spec", spec).put("cv", cv).put("saved", saved).put("gov", gov));
        } catch (Exception ignored) { }
        Toast.makeText(c, "👎 أُخفيت " + n + " فرصة — شكراً، يساعدنا هذا على تحسين المطابقة", Toast.LENGTH_SHORT).show();
    }
}
