package com.feras.wazifati;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.widget.Toast;

import org.json.JSONObject;

import java.util.LinkedHashSet;
import java.util.Set;

/** 3.10.1: زر «👎 لا تناسبني» في إشعار الفرص: يخفيها من القائمة ويرسل أسباب الإشعار للإحصاءات. */
public class NotifReceiver extends BroadcastReceiver {
    static final String NOPE = "com.feras.wazifati.NOPE";

    @Override
    public void onReceive(Context c, Intent i) {
        if (!NOPE.equals(i.getAction())) return;
        String ids = i.getStringExtra("ids"), why = i.getStringExtra("why");
        if (ids == null || ids.isEmpty()) return;
        Set<String> hidden = new LinkedHashSet<>(Store.set(c, "hidden"));
        int n = 0;
        for (String id : ids.split(",")) if (!id.isEmpty() && hidden.add(id)) n++;
        Store.p(c).edit().putString("hidden", String.join(",", hidden)).putLong("prefs_updated", System.currentTimeMillis()).apply();
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.cancel(10);
        try {
            int spec = 0, cv = 0, saved = 0, gov = 0;
            for (String w : (why == null ? "" : why).split(",")) { if (w.startsWith("📄")) cv++; else if (w.equals("🔎")) saved++; else if (w.equals("📍")) gov++; else if (!w.isEmpty()) spec++; }
            Sync.ev(new JSONObject().put("k", "notif_nope").put("n", n).put("spec", spec).put("cv", cv).put("saved", saved).put("gov", gov));
        } catch (Exception ignored) { }
        Toast.makeText(c, "👎 أُخفيت " + n + " فرصة — شكراً، يساعدنا هذا على تحسين المطابقة", Toast.LENGTH_SHORT).show();
    }
}
