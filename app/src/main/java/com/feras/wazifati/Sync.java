package com.feras.wazifati;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.HashSet;
import java.util.Set;

/** المزامنة مع الخادم: الحساب، الإعدادات، الفرص، التصحيحات، الإعلانات، والإشعارات. */
public final class Sync {
    private Sync() { }

    public static final String CH_JOBS = "jobs", CH_UPD = "upd", CH_REMIND = "remind", CH_ADMIN = "admin", CH_ANN = "ann";
    static final int JOB_ID = 501;
    private static final Object LOCK = new Object();

    public static void init(Context c) {
        Api.token = Store.token(c);
    }

    public static boolean loggedIn(Context c) {
        return !Store.token(c).isEmpty();
    }

    // ===== الجدولة كل 30 دقيقة =====
    public static void schedule(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js == null) return;
        for (JobInfo ji : js.getAllPendingJobs()) if (ji.getId() == JOB_ID) return;
        JobInfo info = new JobInfo.Builder(JOB_ID, new ComponentName(c, SyncJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(30 * 60_000L, 10 * 60_000L)
                .setPersisted(true)
                .build();
        js.schedule(info);
    }

    // ===== الحساب والإعدادات =====
    public static void ensureUser(Context c) throws Exception {
        init(c);
        SharedPreferences sp = Store.p(c);
        JSONObject u = Api.get("/me?ver=" + Api.enc(Updater.current(c)) + "&model=" + Api.enc(Build.MANUFACTURER + " " + Build.MODEL));
        Store.applyMe(c, u);
        JSONObject prefs = u.optJSONObject("prefs");
        long srvUpd = u.optLong("updated", 0);
        long locUpd = sp.getLong("prefs_updated", 0), pushed = sp.getLong("prefs_pushed", 0);
        if (prefs != null && srvUpd > pushed && locUpd <= pushed) {
            Store.applyPrefs(c, prefs, srvUpd);
        } else if (locUpd > pushed) {
            pushPrefsNow(c);
        }
    }

    public static void pushPrefsNow(Context c) throws Exception {
        init(c);
        JSONObject b = new JSONObject();
        b.put("prefs", Store.prefsJson(c));
        JSONObject r = Api.post("/me", b);
        long t = r.optLong("updated", System.currentTimeMillis());
        Store.p(c).edit().putLong("prefs_pushed", t).putLong("prefs_updated", t).apply();
    }

    public static void pushPrefs(Context c) {
        Context app = c.getApplicationContext();
        new Thread(() -> { try { pushPrefsNow(app); } catch (Throwable ignored) { } }).start();
    }

    // ===== الفرص =====
    /** يعيد الفرص الجديدة المطابقة للفلتر. */
    public static List<Store.Job> syncJobs(Context c) throws Exception {
        synchronized (LOCK) {
            init(c);
            SharedPreferences sp = Store.p(c);
            Store st = Store.get(c);
            long last = sp.getLong("last_id", 0);
            boolean first = last == 0 || st.count() == 0;
            if (first) last = 0;
            Store.Filter f = Store.Filter.of(c);
            Match.Profile prof = Store.bool(c, "cv_notify") && loggedIn(c) ? Match.profile(c) : null;
            int thr = Store.intv(c, "cv_threshold");
            ArrayList<Store.Job> matched = new ArrayList<>();
            ArrayList<Store.Job> tenders = new ArrayList<>();
            Store.TFilter tf = Store.bool(c, "t_notify") ? Store.TFilter.of(c) : null;
            List<Search.Query> sq = savedQueries(c);
            for (int round = 0; round < 10; round++) {
                JSONObject r = Api.get("/jobs?since=" + last + "&limit=800");
                long max = r.optLong("max", 0);
                if (last > 0 && max < last) {
                    st.getWritableDatabase().delete("jobs", null, null);
                    last = 0;
                    first = true;
                    continue;
                }
                JSONArray arr = r.optJSONArray("jobs");
                List<Store.Job> l = new ArrayList<>();
                if (arr != null) for (int i = 0; i < arr.length(); i++) {
                    Store.Job j = parseJob(arr.getJSONObject(i), first);
                    l.add(j);
                    if (j.tender()) { if (!first && tf != null && tf.match(j) && !Store.expired(j)) tenders.add(j); continue; }
                    if (!first && !Store.expired(j) && !(j.doubt == 1 && Store.bool(c, "hide_doubt")) && (f.match(j) || (prof != null && Match.score(c, j, prof).pct >= thr) || savedHit(j, sq))) matched.add(j);
                }
                st.insert(l);
                last = Math.max(last, r.optLong("last", last));
                sp.edit().putLong("last_id", last).putLong("last_sync", System.currentTimeMillis()).apply();
                if (!r.optBoolean("more")) break;
            }
            st.purge();
            if (first) sp.edit().putLong("changes_since", System.currentTimeMillis()).apply();
            if (!tenders.isEmpty() && !quietNow(c)) notifyTenders(c, tenders);
            return matched;
        }
    }

    /** الزائر: يستبدل القائمة المحلية بما يعرضه الخادم (أحدث 10 وظائف + مناقصتان) ويحفظ عدد المقفل. */
    static void syncGuest(Context c) throws Exception {
        synchronized (LOCK) {
            init(c);
            // 3.4: الزائر يرى أحدث الفرص المطابقة لاهتماماته التي اختارها عند أول فتح
            String sp = String.join(",", Store.set(c, "specs")), gv = String.join(",", Store.set(c, "govs"));
            JSONObject r = Api.get("/jobs" + (sp.isEmpty() && gv.isEmpty() ? "" : "?sp=" + android.net.Uri.encode(sp) + "&gv=" + android.net.Uri.encode(gv)));
            JSONArray arr = r.optJSONArray("jobs");
            List<Store.Job> l = new ArrayList<>();
            Store st = Store.get(c);
            java.util.HashSet<String> seen = new java.util.HashSet<>();
            for (Store.Job o : st.all()) if (o.seen == 1) seen.add(String.valueOf(o.id));
            if (arr != null) for (int i = 0; i < arr.length(); i++) {
                Store.Job j = parseJob(arr.getJSONObject(i), false);
                j.seen = seen.contains(String.valueOf(j.id)) ? 1 : 0;
                l.add(j);
            }
            st.getWritableDatabase().delete("jobs", null, null);
            st.insert(l);
            Store.p(c).edit().putLong("last_sync", System.currentTimeMillis())
                    .putInt("g_lim_j", r.optInt("limJobs", 10)).putInt("g_lim_t", r.optInt("limTenders", 2))
                    .putInt("g_lock_j", r.optInt("lockedJobs")).putInt("g_lock_t", r.optInt("lockedTenders")).apply();
        }
    }

    static Store.Job parseJob(JSONObject o, boolean seen) {
        Store.Job j = new Store.Job();
        j.id = o.optLong("id"); j.title = o.optString("t"); j.org = o.optString("o"); j.specs = o.optString("s");
        j.govs = o.optString("g"); j.sector = o.optString("c"); j.deadline = o.optString("d"); j.posted = o.optLong("p");
        j.src = o.optString("src"); j.nSrc = o.optInt("n", 1); j.url = o.optString("u"); j.apply = o.optString("a");
        j.text = o.optString("x"); j.shared = o.optInt("sh"); j.seen = seen ? 1 : 0;
        j.image = o.optString("im"); j.doubt = o.optInt("dt");
        j.kind = o.optString("k", "job"); j.tcat = o.optString("tc"); j.bond = o.optString("bd");
        j.tr = o.optInt("tr", 50); j.verified = o.optInt("v"); j.flags = o.optString("fl"); j.untitled = o.optInt("ut"); j.media = o.optString("md");
        return j;
    }

    /** يجلب فرصة واحدة (رابط مشاركة) ويحفظها محلياً. */
    static Store.Job fetchOne(Context c, long id) throws Exception {
        init(c);
        JSONArray a = Api.get("/jobs?id=" + id).optJSONArray("jobs");
        if (a == null || a.length() == 0) return null;
        Store.Job j = parseJob(a.getJSONObject(0), true);
        ArrayList<Store.Job> l = new ArrayList<>();
        l.add(j);
        Store.get(c).insert(l);
        return j;
    }

    /** تصحيحات التصنيف التي اعتمدها الأدمن. */
    static void syncChanges(Context c) throws Exception {
        SharedPreferences sp = Store.p(c);
        long since = sp.getLong("changes_since", 0);
        JSONObject r = Api.get("/changes?since=" + since);
        JSONArray a = r.optJSONArray("items");
        if (a != null) for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.getJSONObject(i);
            long id = o.optLong("id");
            if (o.optInt("h") == 1) { Store.get(c).delete(id); continue; }
            // 3.9: فرصة أُظهرت بعد مراجعة الأدمن ← تُضاف كاملة
            if (o.has("j")) Store.get(c).upsert(parseJob(o.getJSONObject("j"), false));
            if (!o.optString("t").isEmpty()) Store.get(c).updateTitle(id, o.optString("t"), o.optString("o"));
            if (!o.isNull("s")) Store.get(c).updateClass(id, o.optString("s"), o.optString("g"), o.optString("c"));
            Store.get(c).updateDoubt(id, o.optInt("dt"));
            if (o.has("k")) Store.get(c).updateKind(id, o.optString("k", "job"), o.optString("tc"), o.optString("bd"));
        }
        sp.edit().putLong("changes_since", r.optLong("now", System.currentTimeMillis())).apply();
    }

    /** 3.9: إحصائيات مجهولة (بحث/تقديم) — أعداد فقط بلا ربط بشخص. */
    static void ev(JSONObject o) {
        new Thread(() -> { try { Api.post("/client/ev", o); } catch (Throwable ignored) { } }).start();
    }

    /** إعلانات الأدمن (قائمة الجرس) + الحد الأدنى للإصدار. */
    static void syncAnnouncements(Context c, boolean notify) throws Exception {
        SharedPreferences sp = Store.p(c);
        JSONObject r = Api.get("/announce?all=1");
        JSONArray a = r.optJSONArray("items");
        if (a == null) a = new JSONArray();
        long newest = a.length() > 0 ? a.getJSONObject(0).optLong("id") : 0;
        long prev = sp.getLong("ann_last", 0);
        SharedPreferences.Editor e = sp.edit().putString("ann_list", a.toString()).putLong("ann_last", Math.max(prev, newest))
                .putString("min_ver", r.optString("minVer", "")).putString("min_msg", r.optString("minMsg", ""));
        if (r.has("flags")) Store.saveFlags(c, r.optJSONObject("flags"));
        if (!sp.contains("ann_seen")) e.putLong("ann_seen", prev > 0 ? prev : newest);   // القديم يُعدّ مقروءاً
        e.apply();
        if (notify && prev > 0 && newest > prev) post(c, CH_ANN, 30, "📢 إعلان من وظيفتي", a.getJSONObject(0).optString("text"), 0);
    }

    /** عدد الإعلانات غير المقروءة. */
    static int annUnread(Context c) {
        try {
            long seen = Store.p(c).getLong("ann_seen", 0);
            JSONArray a = new JSONArray(Store.p(c).getString("ann_list", "[]"));
            int n = 0;
            for (int i = 0; i < a.length(); i++) if (a.getJSONObject(i).optLong("id") > seen) n++;
            return n;
        } catch (Exception e) { return 0; }
    }

    /** للأدمن: مصادر مقترحة وتصحيحات بانتظار الموافقة. */
    static void syncAdmin(Context c, boolean notify) throws Exception {
        if (!Store.admin(c)) return;
        SharedPreferences sp = Store.p(c);
        long since = sp.getLong("admin_check", 0);
        JSONObject r = Api.get("/admin/pending?since=" + since);
        JSONArray srcs = r.optJSONArray("sources");
        int nSrc = srcs == null ? 0 : srcs.length();
        int newSrc = 0;
        String who = "";
        if (srcs != null) for (int i = 0; i < srcs.length(); i++) {
            JSONObject s = srcs.getJSONObject(i);
            if (s.optLong("created") > since) { newSrc++; who = s.optString("added_by"); }
        }
        int fixes = r.optInt("fixes"), newFixes = r.optInt("newFixes"), flags = r.optInt("flags"), newFlags = r.optInt("newFlags");
        sp.edit().putInt("pending_sources", nSrc).putInt("pending_fixes", fixes).putInt("pending_flags", flags).putInt("pending_edits", r.optInt("edits")).putInt("pending_reports", r.optInt("reports")).putInt("pending_chan", r.optInt("chanReview")).putLong("admin_check", System.currentTimeMillis()).apply();
        if (!notify || since == 0) return;
        if (newSrc > 0) post(c, CH_ADMIN, 40, "📡 مصدر جديد مقترح", (newSrc == 1 ? "من " + who : newSrc + " مصادر جديدة") + " — بانتظار موافقتك", 5);
        if (newFixes > 0) post(c, CH_ADMIN, 41, "🏷 تصحيحات تصنيف", newFixes + " تصحيح مقترح بانتظار موافقتك", 5);
        JSONArray off = r.optJSONArray("autoOff");
        if (off != null && off.length() > 0) {
            StringBuilder nm = new StringBuilder();
            for (int i = 0; i < off.length(); i++) nm.append(i > 0 ? "، " : "").append(off.optString(i));
            post(c, CH_ADMIN, 43, "⛔ أُوقف مصدر تلقائياً", nm + " — فشل 3 أيام متتالية. راجع صفحة المصادر.", 5);
        }
        if (r.optJSONObject("systemic") != null) post(c, CH_ADMIN, 44, "⚠️ عطل عام في الجلب", "أغلب المصادر فشلت معاً (غالباً حجب أو عطل شبكة). لم يُوقف شيء تلقائياً.", 5);
        if (newFlags > 0) post(c, CH_ADMIN, 42, "🚩 بلاغات جديدة", newFlags + " بلاغ «ليس إعلان وظيفة» بانتظار مراجعتك", 5);
        if (r.optInt("newReports") > 0) post(c, CH_ADMIN, 45, "🐞 تقارير أخطاء جديدة", r.optInt("newReports") + " تقرير انهيار أو فشل دخول بانتظار مراجعتك", 5);
    }

    /** مزامنة كاملة (من الخلفية ومن زر المزامنة). يعيد عدد الفرص الجديدة المطابقة. */
    public static int run(Context c, boolean background) throws Exception {
        if (Api.VER.isEmpty()) Api.VER = Updater.current(c);
        init(c);
        Api.BG.set(background);
        if (!background) pingInstall(c, false);
        if (!loggedIn(c)) {
            // ضيف: قراءة فقط، بلا إشعارات ولا مزامنة إعدادات
            if (!Store.guest(c) || background) return 0;
            syncGuest(c);
            try { syncAnnouncements(c, false); } catch (Throwable ignored) { }
            Skills.refresh(c, false);
            JobsWidget.update(c);
            Updater.autoCheck(c);
            return 0;
        }
        try { ensureUser(c); } catch (Api.AuthException e) { throw e; } catch (Throwable ignored) { }
        if (background) Store.p(c).edit().putLong("bg_last", System.currentTimeMillis()).apply();
        List<Store.Job> matched = syncJobs(c);
        try { syncChanges(c); } catch (Throwable ignored) { }
        try { syncAnnouncements(c, background); } catch (Throwable ignored) { }
        try { syncAdmin(c, background); } catch (Throwable ignored) { }
        Skills.refresh(c, false);
        deliver(c, matched);
        remindDeadlines(c);
        try { Apps.remind(c); } catch (Throwable ignored) { }
        remindCv(c);
        JobsWidget.update(c);
        Updater.autoCheck(c);
        return matched.size();
    }


    /** يسجّل/يحدّث بيانات التثبيت المجهولة (النوع، إصدار أندرويد، زائر/مسجّل) كل 6 ساعات أو عند تغيّر الوضع. */
    public static void pingInstall(Context c, boolean force) {
        final Context app = c.getApplicationContext();
        SharedPreferences sp = app.getSharedPreferences("w_id", Context.MODE_PRIVATE);
        String mode = loggedIn(app) ? "registered" : "guest";
        String ver = Updater.current(app);
        long now = System.currentTimeMillis();
        boolean changed = !mode.equals(sp.getString("ping_mode", "")) || !ver.equals(sp.getString("ping_ver", ""));
        final String vs = sp.getString("via_src", ""), vr = sp.getString("via_ref", "");   // 4.1.3: مصدر التثبيت/الدعوة، يُرسل مرة
        if (!force && !changed && vs.isEmpty() && now - sp.getLong("ping_at", 0) < 6 * 3_600_000L) return;
        new Thread(() -> {
            try {
                init(app);
                JSONObject j = new JSONObject();
                j.put("installId", Store.installId(app));
                j.put("model", CrashHandler.deviceModel());
                j.put("android", Build.VERSION.RELEASE == null ? "" : Build.VERSION.RELEASE);
                j.put("ver", ver);
                j.put("mode", mode);
                j.put("rooted", CrashHandler.isRooted());
                if (!vs.isEmpty()) { j.put("src", vs); j.put("ref", vr); }
                Api.post("/client/ping", j);
                if (!vs.isEmpty()) sp.edit().remove("via_src").remove("via_ref").apply();
                sp.edit().putLong("ping_at", System.currentTimeMillis()).putString("ping_mode", mode).putString("ping_ver", ver).apply();
            } catch (Throwable ignored) { }
        }).start();
    }

    // ===== الإشعارات =====
    public static void channels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel a = new NotificationChannel(CH_JOBS, "فرص جديدة", NotificationManager.IMPORTANCE_DEFAULT);
        a.setDescription("إشعار بالفرص الجديدة المطابقة لفلترك");
        nm.createNotificationChannel(a);
        nm.createNotificationChannel(new NotificationChannel(CH_REMIND, "تذكير قبل الإغلاق", NotificationManager.IMPORTANCE_DEFAULT));
        nm.createNotificationChannel(new NotificationChannel(CH_ANN, "إعلانات التطبيق", NotificationManager.IMPORTANCE_DEFAULT));
        nm.createNotificationChannel(new NotificationChannel(CH_ADMIN, "تنبيهات الأدمن", NotificationManager.IMPORTANCE_DEFAULT));
        nm.createNotificationChannel(new NotificationChannel(CH_UPD, "تحديثات التطبيق", NotificationManager.IMPORTANCE_LOW));
    }

    public static boolean canPost(Context c) {
        return Build.VERSION.SDK_INT < 33 || c.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
    }

    static boolean quietNow(Context c) {
        if (!Store.bool(c, "quiet")) return false;
        int h = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
        int from = Store.intv(c, "quiet_from"), to = Store.intv(c, "quiet_to");
        if (from == to) return false;
        return from < to ? (h >= from && h < to) : (h >= from || h < to);
    }

    /** فوري أو ملخص يومي، مع احترام ساعات الهدوء. */
    static void deliver(Context c, List<Store.Job> matched) {
        if (!Store.bool(c, "notify")) return;
        Set<String> queue = Store.set(c, "queue");
        for (Store.Job j : matched) queue.add(String.valueOf(j.id));
        SharedPreferences sp = Store.p(c);
        sp.edit().putString("queue", String.join(",", queue)).apply();
        if (queue.isEmpty() || quietNow(c)) return;
        boolean daily = "daily".equals(sp.getString("notify_mode", "instant"));
        if (daily) {
            Calendar now = Calendar.getInstance();
            String today = Store.today();
            if (now.get(Calendar.HOUR_OF_DAY) < Store.intv(c, "digest_hour") || today.equals(sp.getString("digest_day", ""))) return;
            sp.edit().putString("digest_day", today).apply();
        }
        List<Store.Job> jobs = Store.get(c).byIds(queue);
        Store.Filter f = Store.Filter.of(c);
        Match.Profile prof = Store.bool(c, "cv_notify") ? Match.profile(c) : null;
        int thr = Math.max(70, Store.intv(c, "cv_threshold"));   // 4.0.8: السيرة وحدها لا تكفي تحت 70%
        int gender = Store.intv(c, "gender_v");   // 1 ذكر • 2 أنثى • 3/0 غير محدد
        boolean train = Store.bool(c, "notify_training");
        Set<String> hidden = Store.set(c, "hidden");
        Set<String> mySpecs = new HashSet<>(Store.set(c, "specs"));
        mySpecs.remove("other"); mySpecs.remove("tender"); mySpecs.remove("training");
        Set<String> myGovs = Store.set(c, "govs");
        java.util.Map<String, Integer> nopeW = nopeWords(c);
        ArrayList<Store.Job> ok = new ArrayList<>();
        java.util.HashMap<Long, String> why = new java.util.HashMap<>();
        // بلا مسمى • تدريب • جنس • محافظة • لا تطابق • خارج الاهتمامات • اختصاص ضعيف • إعلان عام • خارج سوريا • تعلّم «لا تناسبني»
        int[] skip = new int[10];
        List<Search.Query> sq = savedQueries(c);
        for (Store.Job j : jobs) {
            if (Store.expired(j) || (j.doubt == 1 && Store.bool(c, "hide_doubt")) || hidden.contains(String.valueOf(j.id))) continue;
            if (j.untitled == 1 || j.cancelled()) { skip[0]++; continue; }                       // لا إشعار لإعلان بلا مسمى
            if (j.training() && !train) { skip[1]++; continue; }                 // التدريبات بمفتاح مستقل
            if ((gender == 1 && j.hasFlag("f")) || (gender == 2 && j.hasFlag("m"))) { skip[2]++; continue; }
            Set<String> jg = csvSet(j.govs);
            // 4.0.8: خارج سوريا لا يُرسل إلا لمن اختار «خارج سوريا» صراحةً
            if (jg.contains("abroad") && !myGovs.contains("abroad")) { skip[8]++; continue; }
            boolean govKnown = !(jg.isEmpty() || jg.contains("unknown") || jg.contains(""));
            boolean govOk = myGovs.isEmpty() || jg.contains("all") || jg.contains("remote") || intersects(myGovs, jg);
            if (govKnown && !govOk) { skip[3]++; continue; }                  // المحافظة شرط أساسي
            if (nopeHit(j, nopeW)) { skip[9]++; continue; }                  // تعلّم من «لا تناسبني»
            // 4.0.8: الاهتمامات أولاً وبصرامة: اختصاص حقيقي من المسمى، لا «غير مصنّف» ولا إعلان عام
            Set<String> js = csvSet(j.specs);
            js.remove("other"); js.remove("");
            boolean specHit = !mySpecs.isEmpty() && intersects(mySpecs, js);
            String r = null;
            if (specHit && js.size() > 3) { skip[7]++; specHit = false; }
            else if (specHit && j.hasFlag("sw")) { skip[6]++; specHit = false; }
            if (specHit) r = "🎯";
            int pct = 0;
            if (r == null && prof != null && govKnown) { pct = Match.score(c, j, prof).pct; if (pct >= thr) r = "📄" + pct + "%"; }
            if (r == null && savedHit(j, sq)) r = "🔎";
            if (r == null) { skip[mySpecs.isEmpty() ? 4 : 5]++; continue; }
            if (!govKnown && !specHit && !r.equals("🔎")) { skip[3]++; continue; }   // «غير محدد» فقط مع اختصاص مطابق
            why.put(j.id, r); ok.add(j);
        }
        sp.edit().putString("queue", "").apply();
        try {   // إحصاءات الإشعارات (للأدمن)
            int sent = ok.size(), cv = 0, spec = 0, saved = 0;
            for (String r : why.values()) { if (r.startsWith("📄")) cv++; else if (r.equals("🔎")) saved++; else spec++; }
            int sk = 0; for (int x : skip) sk += x;
            if (sent + sk > 0)
                ev(new org.json.JSONObject().put("k", "notif").put("sent", sent).put("spec", spec).put("cv", cv).put("saved", saved)
                        .put("s_untitled", skip[0]).put("s_train", skip[1]).put("s_gender", skip[2]).put("s_gov", skip[3])
                        .put("s_nospec", skip[4] + skip[5]).put("s_weak", skip[6]).put("s_wide", skip[7]).put("s_abroad", skip[8]).put("s_learn", skip[9]));
        } catch (Exception ignored) { }
        if (!ok.isEmpty()) notifyJobs(c, ok, daily, why);
    }

    static Set<String> csvSet(String csv) {
        HashSet<String> out = new HashSet<>();
        if (csv != null) for (String x : csv.split(",")) { x = x.trim(); if (!x.isEmpty()) out.add(x); }
        return out;
    }

    static boolean intersects(Set<String> a, Set<String> b) { for (String x : b) if (a.contains(x)) return true; return false; }

    /** 4.0.8: كلمات مسمّيات الفرص التي ضغط عليها «لا تناسبني» (كلمة ← عدد المرات). */
    static java.util.Map<String, Integer> nopeWords(Context c) {
        java.util.HashMap<String, Integer> m = new java.util.HashMap<>();
        for (String e : Store.p(c).getString("nope_words", "").split(",")) {
            int k = e.lastIndexOf(':');
            if (k > 0) try { m.put(e.substring(0, k), Integer.parseInt(e.substring(k + 1))); } catch (Exception ignored) { }
        }
        return m;
    }

    static final java.util.List<String> NOPE_STOP = java.util.Arrays.asList("مسؤول", "مساعد", "مدير", "منسق", "مشرف", "موظف", "officer", "assistant", "manager", "senior", "junior", "coordinator", "syria", "سوريا", "سوريه", "اعلان", "وظيفه", "فرصه", "مطلوب", "field", "project");

    static List<String> titleWords(Store.Job j) {
        ArrayList<String> out = new ArrayList<>();
        for (String x : Search.norm(j.title == null ? "" : j.title).split("[^\\p{L}\\p{N}]+"))
            if (x.length() >= 4 && !NOPE_STOP.contains(x) && !out.contains(x)) out.add(x);
        return out;
    }

    /** كلمة في المسمى رُفضت مرتين أو أكثر ← لا إشعار لما يشبهها. */
    static boolean nopeHit(Store.Job j, java.util.Map<String, Integer> m) {
        if (m.isEmpty()) return false;
        for (String w : titleWords(j)) { Integer n = m.get(w); if (n != null && n >= 2) return true; }
        return false;
    }

    static void learnNope(Context c, List<Store.Job> jobs) {
        java.util.Map<String, Integer> m = nopeWords(c);
        for (Store.Job j : jobs) for (String w : titleWords(j)) m.put(w, (m.containsKey(w) ? m.get(w) : 0) + 1);
        ArrayList<java.util.Map.Entry<String, Integer>> l = new ArrayList<>(m.entrySet());
        java.util.Collections.sort(l, (a, b) -> b.getValue() - a.getValue());
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < Math.min(300, l.size()); i++) { if (sb.length() > 0) sb.append(','); sb.append(l.get(i).getKey().replace(",", "").replace(":", "")).append(':').append(l.get(i).getValue()); }
        Store.p(c).edit().putString("nope_words", sb.toString()).apply();
    }

    static List<Search.Query> savedQueries(Context c) {
        ArrayList<Search.Query> out = new ArrayList<>();
        if (!loggedIn(c)) return out;
        for (String q : Store.savedSearches(c)) { Search.Query p = Search.parse(q); if (!p.isEmpty()) out.add(p); }
        return out;
    }

    static boolean savedHit(Store.Job j, List<Search.Query> sq) {
        if (sq == null || sq.isEmpty() || j.tender()) return false;
        if (j.hay == null) j.hay = Search.hay(j);
        for (Search.Query q : sq) if (q.matches(j.hay)) return true;
        return false;
    }

    static void notifyJobs(Context c, List<Store.Job> jobs, boolean digest) { notifyJobs(c, jobs, digest, null); }

    static void notifyJobs(Context c, List<Store.Job> jobs, boolean digest, java.util.Map<Long, String> why) {
        if (!canPost(c)) return;
        channels(c);
        if (!digest) { notifyEach(c, jobs, why); return; }
        int n = jobs.size();
        Intent o = new Intent(c, MainActivity.class).putExtra("tab", 0).putExtra("new", true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(c, 1, o, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.InboxStyle style = new Notification.InboxStyle();
        StringBuilder first = new StringBuilder();
        for (int i = 0; i < Math.min(6, n); i++) {
            Store.Job j = jobs.get(i);
            String g = Labels.names(Labels.GOVS, j.govs);
            String w = why == null ? null : why.get(j.id);
            String line = (w == null ? "" : w + " ") + j.title + (g.isEmpty() ? "" : " – " + g);
            style.addLine(line);
            if (i == 0) first.append(line);
        }
        if (n > 6) style.setSummaryText("و" + (n - 6) + " غيرها");
        String title = digest ? "📋 ملخص اليوم: " + n + (n == 1 ? " فرصة تناسبك" : " فرص تناسبك") : (n == 1 ? "فرصة جديدة تناسبك" : n + " فرص جديدة تناسبك");
        style.setBigContentTitle(title);
        // 4.0.1: زر «لا تناسبني» يخفي فرص هذا الإشعار ويرسل السبب للإحصاءات
        StringBuilder ids = new StringBuilder(), rs = new StringBuilder();
        for (Store.Job j : jobs) { if (ids.length() > 0) { ids.append(','); rs.append(','); } ids.append(j.id); rs.append(why == null || why.get(j.id) == null ? "" : why.get(j.id).replaceAll("[0-9%]", "")); }
        Intent nope = new Intent(c, NotifReceiver.class).setAction(NotifReceiver.NOPE).putExtra("ids", ids.toString()).putExtra("why", rs.toString());
        PendingIntent npi = PendingIntent.getBroadcast(c, 77, nope, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Action act = new Notification.Action.Builder(null, n == 1 ? "👎 لا تناسبني" : "👎 لا تناسبني (" + n + ")", npi).build();
        Notification note = new Notification.Builder(c, CH_JOBS)
                .addAction(act)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(title)
                .setContentText(first.toString())
                .setStyle(style)
                .setNumber(n)
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(10, note);
    }

    /** 4.0.6: إشعار لكل فرصة (أفضل 5) مجمّعة تحت عنوان واحد؛ الضغط يفتح الفرصة نفسها */
    static void notifyEach(Context c, List<Store.Job> jobs, java.util.Map<Long, String> why) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null || jobs.isEmpty()) return;
        ArrayList<Store.Job> l = new ArrayList<>(jobs);
        final java.util.Map<Long, String> w0 = why == null ? new java.util.HashMap<>() : why;
        java.util.Collections.sort(l, (a, b) -> rank(w0.get(b.id)) - rank(w0.get(a.id)));   // الأقوى مطابقةً أولاً
        int n = l.size(), show = Math.min(5, n);
        String GROUP = "wazifati_jobs";
        Notification.InboxStyle sum = new Notification.InboxStyle();
        for (int i = 0; i < show; i++) {
            Store.Job j = l.get(i);
            String w = w0.get(j.id);
            String g = Labels.names(Labels.GOVS, j.govs);
            String sub = (j.org == null || j.org.isEmpty() ? "" : j.org) + (g.isEmpty() ? "" : (j.org == null || j.org.isEmpty() ? "" : " • ") + "📍 " + g);
            String snip = j.text == null ? "" : j.text.replaceAll("\\s+", " ").trim();
            if (snip.length() > 220) snip = snip.substring(0, 220) + "…";
            int nid = 2000 + (int) (j.id % 100000);
            Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("wazifati://job/" + j.id), c, MainActivity.class)
                    .putExtra("from_notif", w == null ? "" : w.replaceAll("[0-9%]", "")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent pi = PendingIntent.getActivity(c, nid, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Intent nope = new Intent(c, NotifReceiver.class).setAction(NotifReceiver.NOPE).putExtra("ids", String.valueOf(j.id)).putExtra("why", w == null ? "" : w.replaceAll("[0-9%]", "")).putExtra("nid", nid);
            Intent save = new Intent(c, NotifReceiver.class).setAction(NotifReceiver.SAVE).putExtra("id", j.id).putExtra("nid", nid);
            Notification.Builder b = new Notification.Builder(c, CH_JOBS)
                    .setSmallIcon(R.drawable.ic_stat)
                    .setContentTitle((w == null ? "" : w + " ") + j.title)
                    .setContentText(sub.isEmpty() ? snip : sub)
                    .setStyle(new Notification.BigTextStyle().bigText((sub.isEmpty() ? "" : sub + "\n\n") + snip))
                    .setGroup(GROUP).setAutoCancel(true).setContentIntent(pi).setWhen(j.posted > 0 ? j.posted : System.currentTimeMillis()).setShowWhen(true)
                    .addAction(new Notification.Action.Builder(null, "🔖 احفظ", PendingIntent.getBroadcast(c, nid * 10 + 1, save, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build())
                    .addAction(new Notification.Action.Builder(null, "👎 لا تناسبني", PendingIntent.getBroadcast(c, nid * 10 + 2, nope, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)).build());
            if (i > 0) b.setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY);   // صوت واحد للدفعة
            nm.notify(nid, b.build());
            sum.addLine((w == null ? "" : w + " ") + j.title);
        }
        String title = n == 1 ? "فرصة جديدة تناسبك" : n + " فرص جديدة تناسبك";
        if (n > show) sum.setSummaryText("و" + (n - show) + " فرص أخرى — اضغط للقائمة");
        sum.setBigContentTitle(title);
        Intent o = new Intent(c, MainActivity.class).putExtra("tab", 0).putExtra("new", true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent opi = PendingIntent.getActivity(c, 1, o, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        nm.notify(10, new Notification.Builder(c, CH_JOBS).setSmallIcon(R.drawable.ic_stat).setContentTitle(title)
                .setContentText(n > show ? "أفضل " + show + " هنا، و" + (n - show) + " أخرى في التطبيق" : l.get(0).title)
                .setStyle(sum).setGroup(GROUP).setGroupSummary(true).setNumber(n).setAutoCancel(true).setContentIntent(opi)
                .setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY).build());
        try { ev(new org.json.JSONObject().put("k", "notif_each").put("shown", show).put("more", n - show)); } catch (Exception ignored) { }
    }

    static int rank(String w) {
        if (w == null) return 0;
        if (w.startsWith("🎯")) return 300;
        if (w.startsWith("📄")) { try { return 100 + Integer.parseInt(w.replaceAll("\\D", "")); } catch (Exception e) { return 150; } }
        if (w.startsWith("🔎")) return 250;
        return 50;
    }

    static void notifyTenders(Context c, List<Store.Job> l) {
        int n = l.size();
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < Math.min(5, n); i++) sb.append("• ").append(l.get(i).title).append("\n");
        post(c, CH_JOBS, 11, n == 1 ? "📑 مناقصة جديدة تناسبك" : "📑 " + n + " مناقصات جديدة تناسبك", sb.toString().trim(), 1);
    }

    /** تذكير قبل يوم من إغلاق التقديم على الفرص المحفوظة. */
    static void remindDeadlines(Context c) {
        if (!Store.bool(c, "remind") || quietNow(c)) return;
        Set<String> favs = Store.set(c, "favs"), applied = Store.set(c, "applied");
        Set<String> done = Store.set(c, "reminded");
        LinkedHashSet<String> newDone = new LinkedHashSet<>(done);
        int nid = 100;
        for (Store.Job j : Store.get(c).byIds(favs)) {
            String id = String.valueOf(j.id);
            if (done.contains(id) || applied.contains(id)) continue;
            int d = Store.daysLeft(j);
            if (d == 0 || d == 1) {
                post(c, CH_REMIND, nid++, d == 0 ? "⏰ اليوم آخر موعد للتقديم" : "⏰ غداً آخر موعد للتقديم", j.title + (j.org.isEmpty() ? "" : " – " + j.org), 0);
                newDone.add(id);
            }
        }
        if (newDone.size() != done.size()) Store.p(c).edit().putString("reminded", String.join(",", newDone)).apply();
    }

    /** تذكير بتحديث السيرة الذاتية كل 3 أو 6 أشهر. */
    static void remindCv(Context c) {
        SharedPreferences sp = Store.p(c);
        int months = Store.intv(c, "cv_remind");
        long upd = sp.getLong("cv_updated", 0);
        if (months <= 0 || upd == 0 || quietNow(c)) return;
        long now = System.currentTimeMillis();
        if (now - upd < months * 30L * Store.DAY) return;
        if (now - sp.getLong("cv_reminded", 0) < 30L * Store.DAY) return;
        sp.edit().putLong("cv_reminded", now).apply();
        post(c, CH_REMIND, 60, "📄 حان وقت تحديث سيرتك الذاتية؟", "مرّ أكثر من " + months + " أشهر على آخر تحديث. ارفع النسخة الجديدة لتحصل على اقتراحات أدق.", 5);
    }

    static void post(Context c, String ch, int id, String title, String text, int tab) {
        if (!canPost(c)) return;
        channels(c);
        Intent o = new Intent(c, MainActivity.class).putExtra("tab", tab).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pi = PendingIntent.getActivity(c, id, o, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(c, ch)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setContentIntent(pi)
                .build();
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(id, n);
    }
}
