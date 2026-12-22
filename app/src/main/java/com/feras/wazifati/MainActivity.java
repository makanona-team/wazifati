package com.feras.wazifati;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.app.ProgressDialog;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.Editable;
import android.text.TextWatcher;
import android.text.util.Linkify;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.inputmethod.InputMethodManager;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import android.graphics.drawable.GradientDrawable;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import static com.feras.wazifati.Ui.*;

public class MainActivity extends Activity {

    private final Handler ui = new Handler(Looper.getMainLooper());
    private FrameLayout content;
    private TextView status, syncIcon, bell;
    static final int T_JOBS = 0, T_TENDERS = 1, T_LEARN = 2, T_SAVED = 3, T_FILTER = 4, T_MORE = 5;
    private String appsFilter = "all";
    private int chanRevState = 0;
    private final TextView[] tabs = new TextView[6];
    private boolean tenderMode = false;
    private String quickCat = null;
    // مسودة الفلتر (لا تُطبّق إلا بزر التأكيد)
    private java.util.HashMap<String, Set<String>> draft = null;
    private boolean draftDirty = false;
    private TextView applyBtnLabel;
    private int tab = 0;
    private List<Store.Job> all = new ArrayList<>();
    private boolean syncing;

    private String query = "";
    private String quickGov = null;
    private boolean restOpen = false;   // 3.9: قسم «غير مصنّف» مطوي في آخر القائمة
    private String loggedQ = "";
    private final Runnable qLog = this::logQuery;

    private void logQuery() {
        String q0 = query;
        if (q0.length() < 2 || q0.equals(loggedQ) || tenderMode) return;
        loggedQ = q0;
        Sync.ev(jo("k", "q", "q", q0, "n", adapter == null ? 0 : adapter.items.size()));
    }
    private boolean useFilter = true, onlyNew = false, onlyShared = false;
    private int savedMode = 0;
    private boolean sortMatch = false;
    private static final int PICK_CV = 77, PICK_CV2 = 78;
    private JobAdapter adapter;
    private TextView countLabel;

    @Override
    protected void onCreate(Bundle b) {
        Ui.apply(this);
        setTheme(Ui.themeRes());
        super.onCreate(b);
        if (Api.VER.isEmpty()) Api.VER = Updater.current(this);
        new Thread(() -> { try { Updater.cleanup(getApplicationContext()); } catch (Throwable ignored) { } }).start();
        getWindow().setStatusBarColor(CARD);
        getWindow().setNavigationBarColor(CARD);
        if (!DARK) getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        getWindow().getDecorView().setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        CrashHandler.install(this);
        Sync.init(this);
        CrashHandler.sendPending(this);
        takeVia(getIntent());
        Sync.pingInstall(this, false);
        Sync.channels(this);
        if (outdated()) { setContentView(forceScreen()); return; }
        checkMinAsync();
        if (!Sync.loggedIn(this) && !Store.guest(this) && !Store.p(this).getBoolean("onb_done", false) && getIntent().getData() == null) {
            setContentView(onboardScreen());   // 3.4: أول فتح — الاختصاص ثم المحافظة، بلا حساب
            return;
        }
        if (!Sync.loggedIn(this) && !Store.guest(this)) {
            Uri link = getIntent().getData();
            if (link != null && "wazifati".equals(link.getScheme())) Store.p(this).edit().putBoolean("guest", true).apply();   // رابط مشاركة: ادخل كضيف مباشرة
            else { setContentView(loginScreen()); return; }
        }
        if (!guest()) {
            Sync.schedule(this);
            if (Build.VERSION.SDK_INT >= 33 && !Sync.canPost(this)) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
        }
        buildMain();
        all = Store.get(this).all();
        boolean setup = guest() || Store.p(this).getBoolean("setup_done", false);
        int reopen = Store.p(this).getInt("reopen_tab", -1);
        Store.p(this).edit().remove("reopen_tab").apply();
        show(!setup ? T_FILTER : reopen >= 0 ? reopen : getIntent().getIntExtra("tab", 0));
        if (getIntent().getBooleanExtra("new", false)) { onlyNew = true; show(0); }
        refresh(false);
        if (getIntent().getBooleanExtra("update", false)) checkUpdate(true);
        handleLink(getIntent());
        if (setup && !guest() && Store.intv(this, "gender_v") == 0) ui.postDelayed(this::askGenderOnce, 1500);
    }

    /** 4.0.1: سؤال الجنس مرة واحدة (لاستبعاد الإعلانات الموجّهة للجنس الآخر من الإشعارات فقط) */
    private void askGenderOnce() {
        if (isFinishing() || Store.intv(this, "gender_v") != 0) return;
        new AlertDialog.Builder(this).setTitle("👤 سؤال سريع")
                .setMessage("لنرسل لك إشعارات تناسبك فقط: بعض الإعلانات موجّهة للإناث أو للذكور فقط.\nتبقى كل الإعلانات ظاهرة في القائمة، والاستبعاد في الإشعارات فقط. يمكنك تغييره من صفحة الفلتر.")
                .setPositiveButton("ذكر", (d, w) -> setGender(1))
                .setNegativeButton("أنثى", (d, w) -> setGender(2))
                .setNeutralButton("لا أحدد", (d, w) -> setGender(3))
                .setCancelable(false).show();
    }

    private void setGender(int g) {
        Store.putInt(this, "gender_v", g);
        Sync.ev(jo("k", "gender", "v", g));
        Sync.pushPrefs(this);
    }

    // ===== التحديث الإجباري =====
    private boolean outdated() {
        String m = Store.p(this).getString("min_ver", "");
        return !m.isEmpty() && Updater.cmp(Updater.current(this), m) < 0;
    }

    /** يقرأ الحد الأدنى للإصدار من الخادم؛ إن صار الإصدار قديماً تُعاد البناء بشاشة الإجبار. */
    private void checkMinAsync() {
        Context app = getApplicationContext();
        new Thread(() -> {
            final String fb = flagsRaw(app);
            try {
                JSONObject r = Api.get("/api");
                Store.p(app).edit().putString("min_ver", r.optString("minVer", "")).putString("min_msg", r.optString("minMsg", "")).apply();
                if (r.has("flags")) Store.saveFlags(app, r.optJSONObject("flags"));
            } catch (Throwable ignored) { return; }
            ui.post(() -> { if (!isFinishing() && (outdated() || !fb.equals(flagsRaw(app)))) recreate(); });
        }).start();
    }

    static String flagsRaw(Context c) { return c.getSharedPreferences("w_id", Context.MODE_PRIVATE).getString("feature_flags", ""); }

    private View forceScreen() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setBackgroundColor(BG);
        l.setPadding(dp(this, 28), dp(this, 28), dp(this, 28), dp(this, 28));
        TextView e = text(this, "⬆️", 60, TEXT, false);
        e.setGravity(Gravity.CENTER);
        l.addView(e);
        TextView t = text(this, "يلزم تحديث التطبيق", 24, PRIMARY, true);
        t.setGravity(Gravity.CENTER);
        l.addView(t);
        String msg = Store.p(this).getString("min_msg", "");
        TextView m = text(this, (msg.isEmpty() ? "هذا الإصدار (" + Updater.current(this) + ") قديم ولم يعد مدعوماً." : msg) + "\nحدّث إلى أحدث إصدار للمتابعة.", 15, MUTED, false);
        m.setGravity(Gravity.CENTER);
        m.setPadding(0, dp(this, 10), 0, dp(this, 24));
        l.addView(m);
        Button up = button(this, "⬇  تحميل وتثبيت التحديث", true);
        up.setMinHeight(dp(this, 54));
        up.setOnClickListener(v -> {
            up.setEnabled(false);
            new Thread(() -> {
                Updater.Info info = null;
                String err = null;
                try { info = Updater.fetch(getApplicationContext()); } catch (Throwable x) { err = x.getMessage(); }
                final Updater.Info fi = info;
                final String fe = err;
                ui.post(() -> {
                    up.setEnabled(true);
                    if (fi == null) Toast.makeText(this, "تعذّر الاتصال: " + fe, Toast.LENGTH_LONG).show();
                    else download(fi);
                });
            }).start();
        });
        l.addView(up, lp(-1, -2));
        Button re = button(this, "🔄 ثبّتّ التحديث — فحص من جديد", false);
        re.setOnClickListener(v -> {
            new Thread(() -> {
                try {
                    JSONObject r = Api.get("/api");
                    Store.p(getApplicationContext()).edit().putString("min_ver", r.optString("minVer", "")).putString("min_msg", r.optString("minMsg", "")).apply();
                } catch (Throwable ignored) { }
                ui.post(this::recreate);
            }).start();
        });
        l.addView(re, lpm(this, -1, -2, 10, 0));
        return l;
    }

    // ===== إشعارات الأدمن (الجرس) =====
    private void showAnnouncements() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("الإشعارات", dh);
        Dialog d = dh[0];
        JSONArray a;
        try { a = new JSONArray(Store.p(this).getString("ann_list", "[]")); } catch (Exception e) { a = new JSONArray(); }
        long maxId = 0;
        if (Store.admin(this)) {
            Button add = button(this, "➕ إعلان جديد لكل المستخدمين", true);
            add.setOnClickListener(v -> { d.dismiss(); adminAnnounce(); });
            l.addView(add, lpm(this, -1, -2, 0, 10));
        }
        long seen = Store.p(this).getLong("ann_seen", 0);
        if (a.length() == 0) {
            TextView e = text(this, "لا توجد إشعارات.", 15, MUTED, false);
            e.setGravity(Gravity.CENTER);
            e.setPadding(0, dp(this, 40), 0, 0);
            l.addView(e);
        }
        for (int i = 0; i < a.length(); i++) {
            JSONObject o = a.optJSONObject(i);
            if (o == null) continue;
            final long id = o.optLong("id");
            maxId = Math.max(maxId, id);
            LinearLayout c = card(this);
            TextView when = text(this, (id > seen ? "🆕 " : "") + ago(o.optLong("created")), 12, id > seen ? PRIMARY : MUTED, id > seen);
            c.addView(when);
            TextView body = text(this, o.optString("text"), 15, TEXT, false);
            body.setPadding(0, dp(this, 4), 0, 0);
            body.setTextIsSelectable(true);
            body.setAutoLinkMask(Linkify.WEB_URLS);
            body.setLinkTextColor(PRIMARY);
            c.addView(body);
            if (Store.admin(this)) {
                Button del = button(this, "🗑 حذف الإعلان", false);
                del.setTextColor(RED);
                del.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("حذف هذا الإعلان عند كل المستخدمين؟")
                        .setPositiveButton("حذف", (x, w) -> post("/admin/announce/delete", jo("id", id), r -> {
                            Context app = getApplicationContext();
                            new Thread(() -> {
                                try { Sync.syncAnnouncements(app, false); } catch (Throwable ignored) { }
                                ui.post(() -> { d.dismiss(); setStatus(); showAnnouncements(); });
                            }).start();
                        })).setNegativeButton("إلغاء", null).show());
                c.addView(del, lpm(this, -1, -2, 8, 0));
            }
            l.addView(c, lpm(this, -1, -2, 0, 8));
        }
        Store.p(this).edit().putLong("ann_seen", Math.max(seen, maxId)).apply();
        setStatus();
        d.show();
    }

    /** الأدمن: تحديد أقدم إصدار مسموح. */
    private void adminMinVer() {
        String cur = Store.p(this).getString("min_ver", "");
        EditText ver = input("مثال: 1.9  (فارغ = إلغاء الإجبار)");
        ver.setText(cur);
        ver.setSingleLine(true);
        EditText msg = input("رسالة تظهر للمستخدم (اختيارية)");
        msg.setText(Store.p(this).getString("min_msg", ""));
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(this, 18), dp(this, 8), dp(this, 18), 0);
        box.addView(ver, lp(-1, -2));
        box.addView(msg, lpm(this, -1, -2, 8, 0));
        new AlertDialog.Builder(this).setTitle("⬆ تحديث إجباري")
                .setMessage("أي إصدار أقدم من الرقم المكتوب يُحجب ويُطلب منه التحديث.\nالحد الحالي: " + (cur.isEmpty() ? "غير مفعّل" : cur) + "\nإصدارك: " + Updater.current(this)
                        + "\nملاحظة: الإصدارات التي لا تحتوي هذه الميزة (قبل 1.9) لا يمكن إجبارها.")
                .setView(box)
                .setPositiveButton("حفظ", (dd, w) -> {
                    String v = ver.getText().toString().trim();
                    String m = msg.getText().toString().trim();
                    Context app = getApplicationContext();
                    new Thread(() -> {
                        String err = null;
                        try {
                            if (!v.isEmpty()) {
                                String stable = Updater.channels()[0];   // المنشورة للمستخدمين فقط، لا التجريبية
                                if (stable.isEmpty() || Updater.cmp(v, stable) > 0) throw new Exception("الحد (" + v + ") أعلى من آخر إصدار منشور للمستخدمين (" + stable + ")، سيُحجب الجميع بلا تحديث متاح. انشر النسخة للمستخدمين أولاً.");
                            }
                            Api.post("/admin/minver", jo("ver", v, "msg", m));
                            Store.p(app).edit().putString("min_ver", v).putString("min_msg", m).apply();
                        } catch (Throwable x) { err = x.getMessage(); }
                        final String fe = err;
                        ui.post(() -> Toast.makeText(this, fe != null ? "❌ " + fe : (v.isEmpty() ? "✅ أُلغي التحديث الإجباري" : "✅ أي إصدار أقدم من " + v + " سيُحجب"), Toast.LENGTH_LONG).show());
                    }).start();
                })
                .setNegativeButton("إلغاء", null).show();
    }

    /** ضيف = لا حساب (قراءة فقط). */
    private boolean guest() { return !Sync.loggedIn(this); }

    private void goLogin() {
        Store.p(this).edit().putBoolean("guest", false).apply();
        recreate();
    }

    /** رابط مشاركة: wazifati://job/<id> */
    /** 4.1.3: wazifati://i/<المصدر>/<رمز الدعوة> من صفحة التحميل ← يُحفظ ويُرسل مرة واحدة، ثم يُكمل الفتح العادي. */
    private void takeVia(Intent i) {
        Uri d = i == null ? null : i.getData();
        if (d == null || !"wazifati".equals(d.getScheme()) || !"i".equals(d.getHost())) return;
        List<String> s = d.getPathSegments();
        i.setData(null);
        if (s.isEmpty() || !s.get(0).matches("[\\w-]{1,20}")) return;
        String ref = s.size() > 1 && s.get(1).matches("[a-z0-9]{4,12}") ? s.get(1) : "";
        getSharedPreferences("w_id", MODE_PRIVATE).edit().putString("via_src", s.get(0)).putString("via_ref", ref).apply();
    }

    private void shareText(String body, String title) {
        startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, body), title));
    }

    /** 4.1.3: رابط دعوة خاص بالمستخدم وعدد من انضموا عبره. */
    private void inviteDialog() {
        Toast.makeText(this, "جارٍ تجهيز رابطك…", Toast.LENGTH_SHORT).show();
        post("/invite", new JSONObject(), r -> {
            if (r == null || r.optString("link").isEmpty()) return;
            int n = r.optInt("n");
            String msg = "أرسل رابطك لمن يبحث عن عمل. عندما يثبّت التطبيق أو يفتح البوت عبره يُحسب من دعوتك.\n\n🔗 " + r.optString("link")
                    + "\n\n" + (n == 0 ? "لم ينضم أحد بعد — كن أول من يساعد صديقاً 🤝" : "👥 انضم عبر دعوتك: " + n);
            new AlertDialog.Builder(this).setTitle("🎁 ادعُ صديقاً").setMessage(msg)
                    .setPositiveButton("↗ أرسل الدعوة", (d, w) -> shareText(r.optString("text"), "ادعُ صديقاً"))
                    .setNegativeButton("إغلاق", null).show();
        });
    }

    private void handleLink(Intent i) {
        Uri d = i == null ? null : i.getData();
        if (d == null || !"wazifati".equals(d.getScheme())) return;
        if (i.hasExtra("from_notif")) { try { Sync.ev(jo("k", "notif_open", "why", i.getStringExtra("from_notif"))); } catch (Throwable ignored) { } i.removeExtra("from_notif"); }
        i.setData(null);
        long id;
        try { id = Long.parseLong(d.getLastPathSegment()); } catch (Exception e) { return; }
        openJobById(id);
    }

    /** يفتح فرصة محلياً، أو يجلبها من الخادم إن لم تكن محفوظة. */
    private void openJobById(long id) {
        final long fid = id;
        List<Store.Job> l = Store.get(this).byIds(new HashSet<>(Arrays.asList(String.valueOf(fid))));
        if (!l.isEmpty()) { openJob(l.get(0)); return; }
        Context app = getApplicationContext();
        new Thread(() -> {
            Store.Job j = null;
            try { j = Sync.fetchOne(app, fid); } catch (Throwable ignored) { }
            final Store.Job fj = j;
            ui.post(() -> {
                if (fj != null) openJob(fj);
                else Toast.makeText(this, "هذه الفرصة لم تعد متاحة", Toast.LENGTH_LONG).show();
            });
        }).start();
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        takeVia(i);
        Sync.pingInstall(this, false);
        if (content == null) return;
        handleLink(i);
        if (i.getBooleanExtra("new", false)) { onlyNew = true; show(0); refresh(false); }
        else if (i.hasExtra("tab")) show(i.getIntExtra("tab", 0));
        if (i.getBooleanExtra("update", false)) checkUpdate(true);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (Sync.loggedIn(this) && Store.p(this).getLong("prefs_updated", 0) > Store.p(this).getLong("prefs_pushed", 0)) Sync.pushPrefs(this);
    }

    @Override
    public void onBackPressed() {
        if (content != null && tab != 0) show(0);
        else super.onBackPressed();
    }

    // =====================================================================
    // تسجيل الدخول
    // =====================================================================
    private View loginScreen() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setBackgroundColor(BG);
        l.setPadding(dp(this, 28), dp(this, 28), dp(this, 28), dp(this, 28));
        TextView logo = text(this, "💼", 44, TEXT, false);
        logo.setGravity(Gravity.CENTER);
        logo.setBackground(round(this, PRIMARY_LIGHT, 40));
        l.addView(logo, new LinearLayout.LayoutParams(dp(this, 84), dp(this, 84)));
        TextView t = text(this, "وظيفتي", 30, PRIMARY, true);
        t.setGravity(Gravity.CENTER);
        l.addView(t, lpm(this, -2, -2, 10, 0));
        TextView s = text(this, "فرص العمل والمناقصات في سوريا في مكان واحد", 15, MUTED, false);
        s.setGravity(Gravity.CENTER);
        s.setPadding(0, dp(this, 4), 0, dp(this, 18));
        l.addView(s);
        LinearLayout feats = card(this);
        String[] ft = {"🔎  تصنيف تلقائي حسب اختصاصك ومحافظتك", "🔔  إشعار فوري بما يناسبك", "⭐  احفظ فرصك وتابع تقديماتك"};
        for (String x : ft) feats.addView(text(this, x, 14, TEXT, false), lpm(this, -1, -2, 3, 3));
        l.addView(feats, lpm(this, -1, -2, 0, 22));
        Button g = button(this, "G   الدخول بحساب Google", true);
        g.setTextSize(17);
        g.setMinHeight(dp(this, 54));
        Button tgb = button(this, "✈️   الدخول عبر تيليغرام", !hasGms());
        tgb.setTextSize(17);
        tgb.setMinHeight(dp(this, 54));
        tgb.setOnClickListener(v -> telegramLogin(tgb));
        if (!hasGms()) {   // هواوي وغيرها: لا خدمات Google ← تيليغرام أولاً
            TextView hw = text(this, "📱 هاتفك لا يدعم الدخول بحساب Google، استخدم تيليغرام", 13, ORANGE, true);
            hw.setGravity(Gravity.CENTER);
            l.addView(hw, lpm(this, -1, -2, 0, 8));
            l.addView(tgb, lp(-1, -2));
            l.addView(g, lpm(this, -1, -2, 10, 0));
        } else {
            l.addView(g, lp(-1, -2));
            l.addView(tgb, lpm(this, -1, -2, 10, 0));
        }
        Button gu = button(this, "👀  تصفّح كضيف بدون حساب", false);
        gu.setMinHeight(dp(this, 50));
        gu.setOnClickListener(v -> { Store.p(this).edit().putBoolean("guest", true).apply(); Sync.pingInstall(this, true); recreate(); });
        if (Store.flag(this, "guest_mode")) l.addView(gu, lpm(this, -1, -2, 10, 0));
        TextView note = text(this, "بلا كلمة سر — ادخل بحساب Google أو تيليغرام بضغطة، وتعود محفوظاتك على أي هاتف.", 12, MUTED, false);
        note.setGravity(Gravity.CENTER);
        note.setPadding(0, dp(this, 16), 0, 0);
        l.addView(note);
        g.setOnClickListener(v -> {
            g.setEnabled(false);
            g.setText("جارٍ الدخول…");
            GoogleLogin.signIn(this, new GoogleLogin.Cb() {
                @Override public void ok(String idToken) { finishLogin(idToken, g); }
                @Override public void err(String msg) {
                    ui.post(() -> {
                        g.setEnabled(true);
                        g.setText("G   الدخول بحساب Google");
                        if (msg != null && !msg.isEmpty()) {
                            if (msg.length() > 80) new AlertDialog.Builder(MainActivity.this).setTitle("تعذّر تسجيل الدخول").setMessage(msg).setPositiveButton("حسناً", null).show();
                            else Toast.makeText(MainActivity.this, "تعذّر الدخول: " + msg, Toast.LENGTH_LONG).show();
                        }
                    });
                }
            });
        });
        return l;
    }

    // ===== 3.4: أول فتح — «ما اختصاصك؟» ثم «أين تبحث عن عمل؟» =====
    private int onbStep = 0;
    private Set<String> onbSpecs, onbGovs;

    private View onboardScreen() {
        if (onbSpecs == null) { onbSpecs = new LinkedHashSet<>(Store.set(this, "specs")); onbGovs = new LinkedHashSet<>(Store.set(this, "govs")); }
        getWindow().setStatusBarColor(CARD);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(CARD);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setPadding(dp(this, 20), dp(this, 18), dp(this, 20), dp(this, 18));
        LinearLayout top = row(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.addView(text(this, "خطوة " + (onbStep + 1) + " من 2", 14, MUTED, true), new LinearLayout.LayoutParams(0, -2, 1));
        TextView skip = text(this, onbStep == 0 ? "تخطَّ" : "رجوع", 14, PRIMARY, true);
        skip.setPadding(dp(this, 10), dp(this, 10), dp(this, 4), dp(this, 10));
        skip.setOnClickListener(v -> { if (onbStep == 0) onbFinish(); else { onbStep = 0; setContentView(onboardScreen()); } });
        top.addView(skip);
        root.addView(top);
        LinearLayout bar = row(this);
        bar.setBackground(round(this, LINE, 3));
        View fill = new View(this);
        fill.setBackground(round(this, PRIMARY, 3));
        bar.addView(fill, new LinearLayout.LayoutParams(0, dp(this, 6), onbStep + 1));
        bar.addView(new View(this), new LinearLayout.LayoutParams(0, dp(this, 6), 1 - onbStep));
        root.addView(bar, lpm(this, -1, dp(this, 6), 8, 18));
        root.addView(text(this, onbStep == 0 ? "ما اختصاصك؟" : "أين تبحث عن عمل؟", 28, TEXT, true));
        TextView sub = text(this, onbStep == 0 ? "اختر واحداً أو أكثر، ونعرض لك الفرص المناسبة فوراً. لا حاجة لحساب الآن." : "اختر محافظة أو أكثر، أو «كل المحافظات».", 15, MUTED, false);
        sub.setLineSpacing(0, 1.2f);
        root.addView(sub, lpm(this, -1, -2, 6, 14));
        ScrollView sv = new ScrollView(this);
        android.widget.GridLayout grid = new android.widget.GridLayout(this);
        grid.setColumnCount(2);
        java.util.Map<String, String> src = new LinkedHashMap<>();
        if (onbStep == 0) for (Map.Entry<String, String> e : Labels.SPECS.entrySet()) { if (!"other".equals(e.getKey())) src.put(e.getKey(), e.getValue()); }
        else {
            src.put("all", "🇸🇾 كل المحافظات");
            for (Map.Entry<String, String> e : Labels.GOVS.entrySet()) if (!Arrays.asList("all", "unknown", "abroad").contains(e.getKey())) src.put(e.getKey(), e.getValue());
        }
        Set<String> sel = onbStep == 0 ? onbSpecs : onbGovs;
        for (Map.Entry<String, String> e : src.entrySet()) {
            final String k = e.getKey();
            TextView b = text(this, "", 15, TEXT, false);
            b.setGravity(Gravity.CENTER_VERTICAL | Gravity.START);
            b.setPadding(dp(this, 14), dp(this, 6), dp(this, 14), dp(this, 6));
            b.setMinHeight(dp(this, 56));
            Runnable paint = () -> {
                boolean on = sel.contains(k);
                b.setText((on ? "✓ " : "") + e.getValue());
                b.setTextColor(on ? PRIMARY : TEXT);
                b.setTypeface(on ? Ui.BOLD : Ui.REG);
                GradientDrawable g = outline(this, on ? PRIMARY_LIGHT : CARD, on ? PRIMARY : LINE, 14);
                if (on) g.setStroke(dp(this, 2), PRIMARY);
                b.setBackground(g);
            };
            paint.run();
            b.setOnClickListener(v -> {
                if ("all".equals(k)) { boolean was = sel.contains("all"); sel.clear(); if (!was) sel.add("all"); }
                else { sel.remove("all"); if (!sel.remove(k)) sel.add(k); }
                if (onbStep == 1) { setContentView(onboardScreen()); return; }
                paint.run();
            });
            android.widget.GridLayout.LayoutParams gp = new android.widget.GridLayout.LayoutParams(
                    android.widget.GridLayout.spec(android.widget.GridLayout.UNDEFINED), android.widget.GridLayout.spec(android.widget.GridLayout.UNDEFINED, 1f));
            gp.width = 0;
            gp.setMargins(dp(this, 4), dp(this, 4), dp(this, 4), dp(this, 4));
            grid.addView(b, gp);
        }
        sv.addView(grid);
        root.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));
        Button next = button(this, onbStep == 0 ? "التالي: المحافظة" : "اعرض الفرص المناسبة", true);
        next.setTextSize(17);
        next.setMinHeight(dp(this, 54));
        next.setOnClickListener(v -> { if (onbStep == 0) { onbStep = 1; setContentView(onboardScreen()); } else onbFinish(); });
        root.addView(next, lpm(this, -1, -2, 12, 0));
        return root;
    }

    private void onbFinish() {
        Set<String> gv = new LinkedHashSet<>(onbGovs);
        gv.remove("all");
        Store.putSet(this, "specs", onbSpecs);
        Store.putSet(this, "govs", gv);
        android.content.SharedPreferences.Editor e = Store.p(this).edit().putBoolean("onb_done", true).putBoolean("setup_done", true);
        if (!Sync.loggedIn(this) && Store.flag(this, "guest_mode")) e.putBoolean("guest", true);
        e.apply();
        if (Sync.loggedIn(this)) Sync.pushPrefs(this);
        Sync.pingInstall(this, true);
        recreate();
    }

    /** هل على الهاتف خدمات Google Play؟ (هواوي الحديثة بلا خدمات Google) */
    private boolean hasGms() {
        try { getPackageManager().getPackageInfo("com.google.android.gms", 0); return true; } catch (Exception e) { return false; }
    }

    // ===== 3.1: الدخول عبر تيليغرام — رمز لمرة واحدة، يضغط المستخدم «ابدأ» في البوت، والتطبيق ينتظر =====
    private volatile boolean tgWaiting;

    private void telegramLogin(Button b) {
        Context app = getApplicationContext();
        b.setEnabled(false);
        b.setText("جارٍ فتح تيليغرام…");
        new Thread(() -> {
            JSONObject st = null;
            String err = null;
            try { Api.token = ""; st = Api.post("/tg/login/start", new JSONObject()); } catch (Throwable e) { err = e.getMessage(); }
            final JSONObject fs = st;
            final String fe = err;
            ui.post(() -> {
                b.setEnabled(true);
                b.setText("✈️   الدخول عبر تيليغرام");
                if (fs == null || fs.optString("nonce").isEmpty()) { Toast.makeText(this, "تعذّر بدء الدخول: " + fe, Toast.LENGTH_LONG).show(); return; }
                String nonce = fs.optString("nonce");
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(fs.optString("link"))));
                } catch (Exception e) {
                    new AlertDialog.Builder(this).setTitle("تيليغرام غير مثبّت").setMessage("ثبّت تطبيق تيليغرام أولاً، أو ادخل بحساب Google أو كضيف.").setPositiveButton("حسناً", null).show();
                    return;
                }
                AlertDialog wait = new AlertDialog.Builder(this).setTitle("✈️ الدخول عبر تيليغرام")
                        .setMessage("في تيليغرام اضغط «ابدأ» (Start) في بوت وظيفتي، ثم ارجع إلى هنا.\n\n⏳ بانتظار التأكيد…")
                        .setNegativeButton("إلغاء", (d, w) -> tgWaiting = false)
                        .setPositiveButton("فتح تيليغرام مجدداً", null).setCancelable(false).create();
                wait.setOnShowListener(d -> wait.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(fs.optString("link")))); } catch (Exception ignored) { }
                }));
                wait.show();
                tgWaiting = true;
                new Thread(() -> {
                    long end = System.currentTimeMillis() + 5 * 60_000L;
                    while (tgWaiting && System.currentTimeMillis() < end) {
                        try {
                            Thread.sleep(2000);
                            JSONObject r = Api.post("/tg/login/poll", new JSONObject().put("nonce", nonce));
                            if (r.optBoolean("expired")) break;
                            if (!r.optString("token").isEmpty()) {
                                tgWaiting = false;
                                Store.p(app).edit().putString("token", r.optString("token")).putBoolean("guest", false).apply();
                                Api.token = r.optString("token");
                                JSONObject me = r.optJSONObject("me");
                                if (me != null) {
                                    Store.applyMe(app, me);
                                    JSONObject pr = me.optJSONObject("prefs");
                                    if (pr != null) Store.applyPrefs(app, pr, me.optLong("updated", System.currentTimeMillis()));
                                }
                                Sync.pingInstall(app, true);
                                ui.post(() -> { safeDismiss(wait); recreate(); });
                                return;
                            }
                        } catch (Throwable ignored) { }
                    }
                    boolean cancelled = !tgWaiting;
                    tgWaiting = false;
                    ui.post(() -> {
                        safeDismiss(wait);
                        if (!cancelled) Toast.makeText(this, "⌛ انتهت مهلة الدخول، حاول مجدداً", Toast.LENGTH_LONG).show();
                    });
                }).start();
            });
        }).start();
    }

    private void finishLogin(String idToken, Button g) {
        Context app = getApplicationContext();
        new Thread(() -> {
            String err = null;
            try {
                Api.token = "";
                JSONObject r = Api.post("/auth", new JSONObject().put("idToken", idToken).put("dev", Store.dev(app)));
                Store.p(app).edit().putString("token", r.optString("token")).apply();
                Api.token = r.optString("token");
                JSONObject me = r.optJSONObject("me");
                if (me != null) {
                    Store.applyMe(app, me);
                    JSONObject pr = me.optJSONObject("prefs");
                    if (pr != null) Store.applyPrefs(app, pr, me.optLong("updated", System.currentTimeMillis()));
                }
                Sync.pingInstall(app, true);
            } catch (Throwable e) { err = e.getMessage(); CrashHandler.reportAuthFail(app, "server_auth", err); }
            final String fe = err;
            ui.post(() -> {
                if (fe != null) {
                    g.setEnabled(true);
                    g.setText("G   الدخول بحساب Google");
                    Toast.makeText(this, "تعذّر الدخول: " + fe, Toast.LENGTH_LONG).show();
                } else recreate();
            });
        }).start();
    }

    private void signedOut(String msg) {
        Store.logout(this);
        Api.token = "";
        Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
        recreate();
    }

    // =====================================================================
    // الهيكل
    // =====================================================================
    private void buildMain() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);

        LinearLayout head = row(this);
        head.setBackground(outline(this, CARD, CARD, 0));
        head.setElevation(dp(this, 2));
        head.setPadding(dp(this, 16), dp(this, 10), dp(this, 6), dp(this, 10));
        LinearLayout ht = new LinearLayout(this);
        ht.setOrientation(LinearLayout.VERTICAL);
        ht.addView(text(this, "وظيفتي", 22, PRIMARY, true));
        status = oneLine(text(this, "", 12, MUTED, false));
        ht.addView(status);
        head.addView(ht, new LinearLayout.LayoutParams(0, -2, 1));

        if (guest()) {
            TextView in = headBtn("🔑", "دخول");
            in.setOnClickListener(v -> goLogin());
            head.addView(in);
        }
        bell = headBtn("🔔", "إشعارات");
        bell.setOnClickListener(v -> showAnnouncements());
        head.addView(bell);
        TextView theme = headBtn("🌓", "المظهر");
        theme.setOnClickListener(v -> {
            String cur = Store.p(this).getString("theme", "auto");
            String next = cur.equals("auto") ? "light" : cur.equals("light") ? "dark" : "auto";
            Store.p(this).edit().putString("theme", next).putInt("reopen_tab", tab).apply();
            Toast.makeText(this, next.equals("auto") ? "المظهر: تلقائي حسب الهاتف" : next.equals("light") ? "المظهر: نهاري" : "المظهر: ليلي", Toast.LENGTH_SHORT).show();
            recreate();
        });
        head.addView(theme);
        syncIcon = headBtn("🔄", "مزامنة");
        syncIcon.setOnClickListener(v -> refresh(true));
        head.addView(syncIcon);
        root.addView(head);

        content = new FrameLayout(this);
        root.addView(content, new LinearLayout.LayoutParams(-1, 0, 1));

        LinearLayout nav = row(this);
        nav.setBackgroundColor(CARD);
        nav.setElevation(dp(this, 8));
        String[] names = {"💼\nالفرص", "📑\nالمناقصات", "🎓\nتعلّم", "⭐\nالمحفوظة", "🎯\nاهتماماتي", "☰\nالمزيد"};
        for (int i = 0; i < 6; i++) {
            final int k = i;
            TextView t = text(this, names[i], 12, MUTED, false);
            t.setGravity(Gravity.CENTER);
            t.setPadding(0, dp(this, 6), 0, dp(this, 6));
            t.setOnClickListener(v -> show(k));
            tabs[i] = t;
            if (i == T_TENDERS && !Store.flag(this, "tenders")) t.setVisibility(View.GONE);
            if (i == T_LEARN) t.setVisibility(View.GONE);   // 3.3: «تعلّم» انتقل إلى «المزيد»
            nav.addView(t, new LinearLayout.LayoutParams(0, -2, 1));
        }
        root.addView(nav);
        setContentView(root);
    }

    private TextView headBtn(String icon, String label) {
        TextView t = text(this, "", 10, MUTED, false);
        t.setText(headLabel(icon, label));
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(this, 8), dp(this, 2), dp(this, 8), dp(this, 2));
        return t;
    }

    private CharSequence headLabel(String icon, String label) {
        android.text.SpannableString sp = new android.text.SpannableString(icon + "\n" + label);
        sp.setSpan(new android.text.style.RelativeSizeSpan(1.9f), 0, icon.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return sp;
    }

    private void setStatus() {
        if (status == null) return;
        if (bell != null) { int un = Sync.annUnread(this); bell.setText(headLabel(un > 0 ? "🔔" + un : "🔔", "إشعارات")); bell.setTextColor(un > 0 ? RED : MUTED); }
        long ls = Store.p(this).getLong("last_sync", 0);
        status.setText(Ui.today() + " • " + (syncing ? "جارٍ المزامنة…" : (all.size() + " فرصة • آخر مزامنة " + (ls == 0 ? "—" : ago(ls)))));
        int pend = Store.admin(this) ? Store.p(this).getInt("pending_sources", 0) + Store.p(this).getInt("pending_fixes", 0) + Store.p(this).getInt("pending_flags", 0) + Store.p(this).getInt("pending_edits", 0) + Store.p(this).getInt("pending_reports", 0) + Store.p(this).getInt("pending_chan", 0) : 0;
        tabs[T_MORE].setText(pend > 0 ? "☰ " + pend + "🔴\nالمزيد" : "☰\nالمزيد");
    }

    private void refresh(boolean manual) {
        if (syncing) return;
        syncing = true;
        if (syncIcon != null) syncIcon.setAlpha(0.5f);
        setStatus();
        Context app = getApplicationContext();
        new Thread(() -> {
            String err = null;
            boolean auth = false;
            int n = 0;
            boolean wasSetup = Store.p(app).getBoolean("setup_done", false);
            final String flagsBefore = flagsRaw(app);
            try { n = Sync.run(app, false); }
            catch (Api.AuthException e) { auth = true; err = e.getMessage(); }
            catch (Throwable e) { err = e.getMessage(); }
            final Updater.Info upd = Updater.refreshLatest(app, manual) == null ? null : Updater.newer(app);
            final String fe = err;
            final boolean fa = auth;
            final int fn = n;
            List<Store.Job> l = fa ? new ArrayList<>() : Store.get(app).all();
            ui.post(() -> {
                syncing = false;
                if (syncIcon != null) syncIcon.setAlpha(1f);
                if (outdated() || !flagsBefore.equals(flagsRaw(app))) { recreate(); return; }   // تغيّر مفتاح ميزة ← أعد بناء الواجهة (إخفاء/إظهار التبويبات)
                if (fa) { signedOut(fe == null ? "سجّل الدخول من جديد" : fe); return; }
                all = l;
                setStatus();
                if (fe != null && manual) Toast.makeText(this, "تعذّرت المزامنة: " + fe, Toast.LENGTH_LONG).show();
                else if (manual) Toast.makeText(this, fn > 0 ? "✅ " + fn + " فرصة جديدة تناسبك" : "✅ تمت المزامنة — لا جديد الآن", Toast.LENGTH_SHORT).show();
                if (!wasSetup && Store.p(this).getBoolean("setup_done", false) && tab == T_FILTER) show(T_JOBS);
                else if (tab != T_FILTER) show(tab);
                maybeNagPower();
                if (manual && upd != null) showUpdateDialog(upd);
            });
        }).start();
    }

    private void show(int k) {
        if (tab == T_FILTER && k != T_FILTER && draftDirty && content != null && content.getChildCount() > 0) {
            new AlertDialog.Builder(this).setMessage("لديك تغييرات على الفلتر لم تُطبّق. تطبيقها؟")
                    .setPositiveButton("تطبيق", (d, w) -> { applyDraft(); show(k); })
                    .setNegativeButton("تجاهل", (d, w) -> { draft = null; draftDirty = false; show(k); })
                    .setNeutralButton("رجوع", null).show();
            return;
        }
        if (k == T_TENDERS && !Store.flag(this, "tenders")) { show(T_JOBS); return; }
        if (k == T_LEARN && !Store.flag(this, "learn_tab")) { show(T_JOBS); return; }
        if (k != T_FILTER) { draft = null; draftDirty = false; }
        tab = k;
        for (int i = 0; i < 6; i++) {
            tabs[i].setTextColor(i == k ? PRIMARY : MUTED);
            tabs[i].setTypeface(i == k ? Ui.BOLD : Typeface.DEFAULT);
        }
        content.removeAllViews();
        hideKeyboard();
        setStatus();
        if (k == T_JOBS) content.addView(jobsScreen(false));
        else if (k == T_TENDERS) content.addView(jobsScreen(true));
        else if (k == T_LEARN) content.addView(learnScreen());
        else if (k == T_SAVED) content.addView(guest() ? gateScreen("⭐ الفرص المحفوظة", "احفظ الفرص التي تهمك، وسنذكّرك قبل يوم من إغلاق التقديم، وتتابع ما قدّمت عليه.", false) : savedScreen());
        else if (k == T_FILTER) content.addView(guest() ? gateScreen("🎯 فلتري والإشعارات", "اختر اختصاصك ومحافظتك ليصلك إشعار بكل فرصة تناسبك، وارفع سيرتك الذاتية لتعرف نسبة مناسبتك لكل وظيفة.", false) : filterScreen());
        else content.addView(guest() ? guestMore() : moreScreen());
    }

    /** «المزيد» للزائر: جدول يشرح الفرق بين الزائر والمسجّل. */
    private View guestMore() {
        ScrollView sv = new ScrollView(this);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(this, 12), dp(this, 12), dp(this, 12), dp(this, 20));
        sv.addView(l);
        int lj = Store.p(this).getInt("g_lim_j", 10), lt = Store.p(this).getInt("g_lim_t", 2);
        l.addView(text(this, "الفرق بين الزائر والمسجّل", 19, TEXT, true));
        TextView sub = text(this, "التسجيل مجاني، بضغطة واحدة بحساب Google، بلا كلمة سر.", 13, MUTED, false);
        sub.setPadding(0, dp(this, 4), 0, dp(this, 10));
        l.addView(sub);
        String[][] rows = {
                {"الميزة", "👀 زائر", "✅ مسجّل"},
                {"الفرص المعروضة", "أحدث " + lj, "كل الفرص"},
                {"المناقصات المعروضة", "أحدث " + lt, "كل المناقصات"},
                {"البحث والتصفية السريعة", "❌", "✅"},
                {"رابط التقديم والإعلان الأصلي", "✅", "✅"},
                {"مشاركة الفرصة", "✅", "✅"},
                {"حفظ الفرص وتذكير قبل الإغلاق", "❌", "✅"},
                {"فلتري وإشعارات الفرص الجديدة", "❌", "✅"},
                {"السيرة الذاتية ونسبة المناسبة", "❌", "✅"},
                {"استعادة إعداداتك على أي هاتف", "❌", "✅"},
                {"الإبلاغ وتصحيح التصنيف واقتراح مصادر", "❌", "✅"},
        };
        LinearLayout tbl = card(this);
        for (int i = 0; i < rows.length; i++) {
            LinearLayout r = row(this);
            r.setPadding(0, dp(this, 8), 0, dp(this, 8));
            boolean head = i == 0;
            TextView a = text(this, rows[i][0], head ? 13 : 14, head ? MUTED : TEXT, head);
            TextView b = text(this, rows[i][1], head ? 13 : 14, head ? MUTED : TEXT, head);
            TextView c = text(this, rows[i][2], head ? 13 : 14, head ? MUTED : TEXT, head);
            b.setGravity(Gravity.CENTER);
            c.setGravity(Gravity.CENTER);
            r.addView(a, new LinearLayout.LayoutParams(0, -2, 5));
            r.addView(b, new LinearLayout.LayoutParams(0, -2, 2));
            r.addView(c, new LinearLayout.LayoutParams(0, -2, 2));
            tbl.addView(r);
            if (i < rows.length - 1) {
                View line = new View(this);
                line.setBackgroundColor(LINE);
                tbl.addView(line, new LinearLayout.LayoutParams(-1, dp(this, 1)));
            }
        }
        l.addView(tbl, lp(-1, -2));
        Button in = button(this, "G   سجّل الدخول بحساب Google", true);
        in.setOnClickListener(v -> goLogin());
        l.addView(in, lpm(this, -1, -2, 14, 0));
        Button sh = button(this, "↗ شارك التطبيق مع صديق", false);
        sh.setOnClickListener(v -> shareText("💼 تبحث عن عمل في سوريا؟\nتطبيق «وظيفتي» يجمع الفرص والمناقصات حسب اختصاصك ومحافظتك، مجاناً:\n" + Api.base() + "/d/share", "شارك التطبيق"));
        l.addView(sh, lpm(this, -1, -2, 8, 0));
        Button up = button(this, "🔄 البحث عن تحديث للتطبيق", false);
        up.setOnClickListener(v -> checkUpdate(false));
        l.addView(up, lpm(this, -1, -2, 8, 0));
        return sv;
    }

    /** شاشة «للمسجّلين فقط» في وضع الضيف. */
    private View gateScreen(String title, String msg, boolean withUpdate) {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setPadding(dp(this, 28), dp(this, 20), dp(this, 28), dp(this, 20));
        TextView lock = text(this, "🔒", 48, TEXT, false);
        lock.setGravity(Gravity.CENTER);
        l.addView(lock);
        TextView t = text(this, title, 19, TEXT, true);
        t.setGravity(Gravity.CENTER);
        l.addView(t);
        TextView m = text(this, msg, 14, MUTED, false);
        m.setGravity(Gravity.CENTER);
        m.setPadding(0, dp(this, 8), 0, dp(this, 18));
        l.addView(m);
        Button in = button(this, "G   الدخول بحساب Google", true);
        in.setOnClickListener(v -> goLogin());
        l.addView(in, lp(-1, -2));
        if (withUpdate) {
            Button up = button(this, "🔄 البحث عن تحديث للتطبيق", false);
            up.setOnClickListener(v -> checkUpdate(false));
            l.addView(up, lpm(this, -1, -2, 10, 0));
        }
        return l;
    }

    private void hideKeyboard() {
        InputMethodManager im = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (im != null && getCurrentFocus() != null) im.hideSoftInputFromWindow(getCurrentFocus().getWindowToken(), 0);
    }

    private EditText input(String hint) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setTextColor(TEXT);
        e.setHintTextColor(MUTED);
        e.setTextSize(15);
        e.setBackground(outline(this, CARD, LINE, 12));
        e.setPadding(dp(this, 12), dp(this, 10), dp(this, 12), dp(this, 10));
        return e;
    }

    // =====================================================================
    // شاشة الفرص
    // =====================================================================
    private View jobsScreen(boolean tenders) {
        if (tenderMode != tenders) { quickGov = null; quickCat = null; }
        tenderMode = tenders;
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(this, 10), dp(this, 8), dp(this, 10), 0);

        // 4.1.2: شاشة مبسطة — شريط التحديث يظهر فقط عند وجود نسخة أحدث (رقم النسخة في «المزيد»)
        if (Updater.newer(this) != null) l.addView(updateBanner(), lpm(this, -1, -2, 0, 8));

        if (guest()) {
            LinearLayout gb = row(this);
            gb.setBackground(round(this, PRIMARY_LIGHT, 12));
            gb.setPadding(dp(this, 12), dp(this, 8), dp(this, 8), dp(this, 8));
            int lj = Store.p(this).getInt("g_lim_j", 10), lt = Store.p(this).getInt("g_lim_t", 2);
            gb.addView(text(this, "👀 تتصفّح كضيف: تظهر لك أحدث " + lj + " فرص و" + lt + " مناقصتين فقط. سجّل الدخول لترى الكل وتفعّل الإشعارات.", 13, TEXT, false), new LinearLayout.LayoutParams(0, -2, 1));
            TextView go = text(this, "دخول", 14, PRIMARY, true);
            go.setPadding(dp(this, 12), dp(this, 6), dp(this, 8), dp(this, 6));
            go.setOnClickListener(v -> goLogin());
            gb.addView(go);
            l.addView(gb, lpm(this, -1, -2, 0, 8));
        }

        if (!guest() && staleSync()) {
            LinearLayout sb = row(this);
            sb.setBackground(round(this, WARN_BG, 12));
            sb.setPadding(dp(this, 12), dp(this, 8), dp(this, 8), dp(this, 8));
            TextView stx = text(this, "⚠ لم تعمل المزامنة في الخلفية منذ مدة، فقد تتأخر إشعاراتك. اضغط لإصلاح ذلك.", 13, TEXT, false);
            stx.setOnClickListener(v -> powerDialog());
            sb.addView(stx, new LinearLayout.LayoutParams(0, -2, 1));
            TextView sx = text(this, "✕", 18, MUTED, true);
            sx.setPadding(dp(this, 12), dp(this, 4), dp(this, 8), dp(this, 4));
            sx.setOnClickListener(v -> { Store.p(this).edit().putLong("pw_stale_hide", System.currentTimeMillis()).apply(); show(tab); });
            sb.addView(sx);
            l.addView(sb, lpm(this, -1, -2, 0, 8));
        }

        LinearLayout sr = row(this);
        EditText search = input(tenders ? "🔍 ابحث في المناقصات: توريد، ترميم، مولدات، الحسكة…" : "🔍 ابحث بأي كلمة: مهندس، محاسب، UNICEF، الرقة…");
        search.setText(query);
        search.setSingleLine(true);
        sr.addView(search, new LinearLayout.LayoutParams(0, -2, 1));
        TextView clr = text(this, "✕", 20, MUTED, true);
        clr.setPadding(dp(this, 12), dp(this, 6), dp(this, 6), dp(this, 6));
        clr.setVisibility(query.isEmpty() ? View.GONE : View.VISIBLE);
        clr.setOnClickListener(v -> { search.setText(""); hideKeyboard(); });
        sr.addView(clr);
        TextView bell = text(this, "🔔", 19, MUTED, true);
        bell.setPadding(dp(this, 8), dp(this, 6), dp(this, 6), dp(this, 6));
        Runnable bellUi = () -> {
            boolean on = Store.savedSearches(this).contains(query);
            bell.setText(on ? "🔔✓" : "🔔");
            bell.setTextColor(on ? PRIMARY : MUTED);
            bell.setVisibility(query.isEmpty() || tenders || guest() ? View.GONE : View.VISIBLE);
        };
        bell.setOnClickListener(v -> {
            List<String> ssq = Store.savedSearches(this);
            if (ssq.remove(query)) Toast.makeText(this, "أُلغي إشعار البحث «" + query + "»", Toast.LENGTH_SHORT).show();
            else {
                if (ssq.size() >= 10) { Toast.makeText(this, "الحد 10 عمليات بحث محفوظة؛ احذف بعضها من «فلتري»", Toast.LENGTH_LONG).show(); return; }
                ssq.add(query);
                Toast.makeText(this, "🔔 سنُشعرك بكل فرصة جديدة تطابق «" + query + "» حتى لو كانت خارج فلترك", Toast.LENGTH_LONG).show();
            }
            Store.putSavedSearches(this, ssq);
            bellUi.run();
        });
        sr.addView(bell);
        bellUi.run();
        final boolean hasFilter = tenders ? !Store.TFilter.of(this).isEmpty() : !Store.Filter.of(this).isEmpty();
        fltBtn = chip(this, "⚙ فلتر", false);
        fltBtn.setPadding(dp(this, 14), dp(this, 10), dp(this, 14), dp(this, 10));
        fltBtn.setOnClickListener(v -> { hideKeyboard(); filterSheet(tenders, hasFilter); });
        LinearLayout.LayoutParams fbp = lp(-2, -2);
        fbp.setMarginStart(dp(this, 8));
        sr.addView(fltBtn, fbp);
        l.addView(sr, lpm(this, -1, -2, 0, 8));

        if (guest()) {   // 3.4: الزائر يرى اهتماماته التي اختارها مع «تعديل»
            Set<String> gs1 = Store.set(this, "specs"), gv1 = Store.set(this, "govs");
            LinearLayout ir = row(this);
            ir.setPadding(dp(this, 4), dp(this, 2), dp(this, 4), dp(this, 6));
            String ints = (gs1.isEmpty() ? "كل الاختصاصات" : Labels.names(Labels.SPECS, String.join(",", gs1))) + " • " + (gv1.isEmpty() ? "كل المحافظات" : Labels.names(Labels.GOVS, String.join(",", gv1)));
            ir.addView(oneLine(text(this, "🎯 اهتماماتك: " + ints, 13, MUTED, false)), new LinearLayout.LayoutParams(0, -2, 1));
            TextView ed = text(this, "تعديل", 13, PRIMARY, true);
            ed.setPadding(dp(this, 10), dp(this, 4), dp(this, 4), dp(this, 4));
            ed.setOnClickListener(v -> { onbStep = 0; setContentView(onboardScreen()); });
            ir.addView(ed);
            l.addView(ir);
        }
        // سطر واحد: العدد والترتيب + الجديد + مسح الفلتر
        LinearLayout ir2 = row(this);
        ir2.setPadding(dp(this, 4), 0, dp(this, 4), dp(this, 6));
        countLabel = text(this, "", 12, MUTED, false);
        ir2.addView(countLabel, new LinearLayout.LayoutParams(0, -2, 1));
        newLink = text(this, "", 13, PRIMARY, true);
        newLink.setPadding(dp(this, 8), dp(this, 6), dp(this, 4), dp(this, 6));
        newLink.setOnClickListener(v -> { onlyNew = true; applyList(); });
        ir2.addView(newLink);
        fltClear = text(this, "✕ مسح الفلتر", 13, RED, true);
        fltClear.setPadding(dp(this, 8), dp(this, 6), dp(this, 4), dp(this, 6));
        fltClear.setOnClickListener(v -> { quickGov = null; quickCat = null; onlyNew = false; onlyShared = false; fltEv("clear"); applyList(); });
        ir2.addView(fltClear);
        l.addView(ir2);

        ListView lv = new ListView(this);
        lv.setDivider(null);
        lv.setDividerHeight(dp(this, 8));
        lv.setClipToPadding(false);
        lv.setPadding(0, 0, 0, dp(this, 12));
        adapter = new JobAdapter();
        int locked = Store.p(this).getInt(tenders ? "g_lock_t" : "g_lock_j", 0);
        if (guest() && locked > 0) {
            LinearLayout lk = card(this);
            lk.setGravity(Gravity.CENTER);
            TextView lt = text(this, "🔒 +" + locked + (tenders ? " مناقصة أخرى" : " فرصة أخرى") + " بانتظارك", 17, TEXT, true);
            lt.setGravity(Gravity.CENTER);
            lk.addView(lt);
            TextView lm = text(this, "سجّل الدخول بضغطة واحدة لتفتح كل الفرص، وتصلك إشعارات بما يناسب اختصاصك ومحافظتك.", 13, MUTED, false);
            lm.setGravity(Gravity.CENTER);
            lm.setPadding(0, dp(this, 6), 0, dp(this, 10));
            lk.addView(lm);
            Button lb = button(this, "G   الدخول بحساب Google", true);
            lb.setOnClickListener(v -> goLogin());
            lk.addView(lb, lp(-1, -2));
            lv.addFooterView(lk, null, false);
        }
        lv.setAdapter(adapter);
        lv.setOnItemClickListener((p, v, pos, id) -> {
            if (pos >= adapter.items.size()) return;
            Store.Job jj = adapter.items.get(pos);
            if (jj.id < 0) { restOpen = !restOpen; applyList(); return; }
            openJob(jj);
        });
        lv.setEmptyView(emptyView(l));
        l.addView(lv, new LinearLayout.LayoutParams(-1, 0, 1));

        search.addTextChangedListener(new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            public void onTextChanged(CharSequence s, int a, int b, int c) { }
            public void afterTextChanged(Editable s) { query = s.toString().trim(); clr.setVisibility(query.isEmpty() ? View.GONE : View.VISIBLE); bellUi.run(); applyList();
                ui.removeCallbacks(qLog); ui.postDelayed(qLog, 2500); }
        });
        applyList();
        return l;
    }

    // ===== 4.1.2: زر فلتر واحد بدل ثلاثة صفوف من الأزرار =====
    private TextView fltBtn, fltClear, newLink;

    private static void fltEv(String v) {
        try { Sync.ev(new JSONObject().put("k", "flt").put("v", v)); } catch (Throwable ignored) { }
    }

    /** يحدّث زر الفلتر وسطر العدد بعد كل تغيير. */
    private void filterUi() {
        if (fltBtn == null || fltClear == null || newLink == null) return;
        int temp = (quickGov != null ? 1 : 0) + (tenderMode && quickCat != null ? 1 : 0) + (onlyNew ? 1 : 0) + (onlyShared && !tenderMode ? 1 : 0);
        fltBtn.setText(temp > 0 ? "⚙ فلتر (" + temp + ")" : "⚙ فلتر");
        setChip(this, fltBtn, temp > 0);
        fltBtn.setPadding(dp(this, 14), dp(this, 10), dp(this, 14), dp(this, 10));
        fltClear.setVisibility(temp > 0 ? View.VISIBLE : View.GONE);
        int unseen = 0;
        for (Store.Job x : all) if (x.seen == 0 && x.tender() == tenderMode) unseen++;
        newLink.setText("✨ " + (unseen > 99 ? "+99" : String.valueOf(unseen)) + " جديدة");
        newLink.setVisibility(unseen > 0 && !onlyNew && temp == 0 ? View.VISIBLE : View.GONE);
    }

    /** أزرار اختيار واحد في شبكة من ثلاثة أعمدة. */
    private View choiceGrid(List<String> keys, List<String> labels, String[] sel) {
        LinearLayout g = new LinearLayout(this);
        g.setOrientation(LinearLayout.VERTICAL);
        ArrayList<TextView> chips = new ArrayList<>();
        LinearLayout r = null;
        for (int i = 0; i < keys.size(); i++) {
            if (i % 3 == 0) { r = row(this); g.addView(r, lpm(this, -1, -2, 0, 6)); }
            String key = keys.get(i);
            TextView t = chip(this, labels.get(i), java.util.Objects.equals(key, sel[0]));
            t.setMinHeight(dp(this, 40));
            LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, -2, 1);
            p.setMarginStart(dp(this, 3));
            p.setMarginEnd(dp(this, 3));
            r.addView(t, p);
            chips.add(t);
            t.setOnClickListener(v -> {
                sel[0] = key;
                for (int k = 0; k < chips.size(); k++) setChip(this, chips.get(k), java.util.Objects.equals(keys.get(k), sel[0]));
            });
        }
        for (int i = keys.size(); i % 3 != 0; i++) r.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        return g;
    }

    private Switch sheetSwitch(LinearLayout c, String label, boolean on) {
        Switch s = new Switch(this);
        s.setText(label);
        s.setTextSize(15);
        s.setTextColor(TEXT);
        s.setChecked(on);
        s.setPadding(0, dp(this, 8), 0, dp(this, 8));
        c.addView(s, lp(-1, -2));
        return s;
    }

    private void filterSheet(boolean tenders, boolean hasFilter) {
        fltEv("open");
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog(tenders ? "فلتر المناقصات" : "فلتر الفرص", dh);

        final String sort0 = sortMode();
        final String[] so = {sort0}, gv = {quickGov}, ct = {quickCat};
        LinearLayout c1 = card(this);
        c1.addView(text(this, "↕ الترتيب", 16, TEXT, true), lpm(this, -1, -2, 0, 8));
        ArrayList<String> sk = new ArrayList<>(Arrays.asList("recent", "deadline")), sl = new ArrayList<>(Arrays.asList("🕒 الأحدث", "⏳ الأقرب إغلاقاً"));
        if (!tenders && Match.enabled(this)) { sk.add(0, "match"); sl.add(0, "🎯 الأنسب لي"); }
        c1.addView(choiceGrid(sk, sl, so));
        l.addView(c1, lpm(this, -1, -2, 0, 12));

        LinearLayout c2 = card(this);
        c2.addView(text(this, "👁 العرض", 16, TEXT, true));
        final Switch wInt = guest() ? null : sheetSwitch(c2, "🎯 حسب اهتماماتي فقط", useFilter && hasFilter);
        if (wInt != null && !hasFilter) wInt.setEnabled(false);
        final Switch wNew = sheetSwitch(c2, "✨ الجديد فقط (لم أفتحه)", onlyNew);
        final boolean exp0 = Store.bool(this, "hide_expired");
        final Switch wExp = sheetSwitch(c2, "⏳ إخفاء المنتهي", exp0);
        final Switch wSh = tenders ? null : sheetSwitch(c2, "🤝 مشاركات الأصدقاء فقط", onlyShared);
        if (!guest()) {
            TextView ed = text(this, hasFilter ? "تعديل اهتماماتي ←" : "حدّد اهتماماتك أولاً ←", 14, PRIMARY, true);
            ed.setPadding(0, dp(this, 8), 0, dp(this, 4));
            ed.setOnClickListener(v -> { dh[0].dismiss(); show(T_FILTER); });
            c2.addView(ed);
        }
        l.addView(c2, lpm(this, -1, -2, 0, 12));

        if (!guest()) {
            LinkedHashSet<String> gk = new LinkedHashSet<>(Store.set(this, "govs"));
            gk.addAll(Labels.GOVS.keySet());
            gk.remove("unknown"); gk.remove("all");
            ArrayList<String> k = new ArrayList<>(), n = new ArrayList<>();
            k.add(null); n.add("📍 الكل");
            for (String x : gk) if (Labels.GOVS.get(x) != null) { k.add(x); n.add(Labels.GOVS.get(x)); }
            LinearLayout c3 = card(this);
            c3.addView(text(this, "📍 المحافظة", 16, TEXT, true), lpm(this, -1, -2, 0, 8));
            c3.addView(choiceGrid(k, n, gv));
            l.addView(c3, lpm(this, -1, -2, 0, 12));
            if (tenders) {
                ArrayList<String> k2 = new ArrayList<>(), n2 = new ArrayList<>();
                k2.add(null); n2.add("📑 الكل");
                for (Map.Entry<String, String> e : Labels.TCATS.entrySet()) { k2.add(e.getKey()); n2.add(e.getValue()); }
                LinearLayout c4 = card(this);
                c4.addView(text(this, "🗂 تصنيف المناقصة", 16, TEXT, true), lpm(this, -1, -2, 0, 8));
                c4.addView(choiceGrid(k2, n2, ct));
                l.addView(c4, lpm(this, -1, -2, 0, 12));
            }
        }

        TextView read = text(this, "✔ تعليم الكل كمقروء", 14, PRIMARY, true);
        read.setGravity(Gravity.CENTER);
        read.setPadding(0, dp(this, 10), 0, dp(this, 10));
        read.setOnClickListener(v -> {
            Store.get(this).markAllSeen();
            for (Store.Job j : all) j.seen = 1;
            onlyNew = false;
            dh[0].dismiss();
            applyList();
        });
        l.addView(read, lp(-1, -2));

        // زر التطبيق ثابت أسفل الشاشة خارج منطقة التمرير
        LinearLayout foot = row(this);
        foot.setBackgroundColor(CARD);
        foot.setPadding(dp(this, 12), dp(this, 8), dp(this, 12), dp(this, 8));
        Button ok = button(this, "عرض النتائج", true), rs = button(this, "مسح الكل", false);
        ok.setOnClickListener(v -> {
            StringBuilder u = new StringBuilder("apply");
            if (!so[0].equals(sort0)) { Store.p(this).edit().putString("sort", so[0]).apply(); u.append(",sort"); }
            if (gv[0] != null) u.append(",gov");
            if (ct[0] != null) u.append(",cat");
            quickGov = gv[0]; quickCat = ct[0];
            if (wInt != null && hasFilter) { useFilter = wInt.isChecked(); if (useFilter) u.append(",int"); }
            onlyNew = wNew.isChecked(); if (onlyNew) u.append(",new");
            if (wExp.isChecked() != exp0) Store.putBool(this, "hide_expired", wExp.isChecked());
            if (wExp.isChecked()) u.append(",exp");
            if (wSh != null) { onlyShared = wSh.isChecked(); if (onlyShared) u.append(",shared"); }
            fltEv(u.toString());
            dh[0].dismiss();
            applyList();
        });
        rs.setOnClickListener(v -> {
            quickGov = null; quickCat = null; onlyNew = false; onlyShared = false; useFilter = false;
            if (exp0) Store.putBool(this, "hide_expired", false);
            fltEv("clear");
            dh[0].dismiss();
            applyList();
        });
        foot.addView(ok, new LinearLayout.LayoutParams(0, -2, 2));
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(0, -2, 1);
        rp.setMarginStart(dp(this, 8));
        foot.addView(rs, rp);
        ((LinearLayout) l.getParent().getParent()).addView(foot, lp(-1, -2));
        dh[0].show();
    }

    // ===== 2.9: التقديم السريع — يلتقط الإيميل والواتساب والهاتف ونماذج التقديم من نص الإعلان =====
    private String applyMessage(Store.Job j) {
        String name = Store.p(this).getString("uname", "").trim();
        return "السلام عليكم،\n" +
                "أرغب بالتقدّم لشغل وظيفة «" + (j.title.isEmpty() ? "المعلن عنها" : j.title) + "»" + (j.org.isEmpty() ? "" : " لدى " + j.org) + ".\n" +
                "أرفقت سيرتي الذاتية، وأنا جاهز لأي استفسار أو مقابلة.\n" +
                "مع الشكر" + (name.isEmpty() ? "" : "،\n" + name);
    }

    private View quickApply(Store.Job j) {
        String t = j.text == null ? "" : j.text;
        StringBuilder sb = new StringBuilder();
        for (char ch : t.toCharArray()) sb.append(ch >= '٠' && ch <= '٩' ? (char) ('0' + (ch - '٠')) : ch >= '۰' && ch <= '۹' ? (char) ('0' + (ch - '۰')) : ch);
        String tn = sb.toString();
        LinkedHashSet<String> mails = new LinkedHashSet<>(), was = new LinkedHashSet<>(), forms = new LinkedHashSet<>(), phones = new LinkedHashSet<>();
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("[\\w.+-]+@[\\w-]+\\.[\\w.-]+").matcher(tn);
        while (m.find() && mails.size() < 2) mails.add(m.group().replaceAll("[.]+$", ""));
        m = java.util.regex.Pattern.compile("https?://[^\\s<>\"'()\\]]+").matcher(tn);
        while (m.find()) {
            String u = m.group().replaceAll("[.,،؛;:!?)]+$", "");
            if (u.matches("(?i).*(wa\\.me/|api\\.whatsapp\\.com|whatsapp\\.com/send).*")) was.add(u);
            else if (u.matches("(?i).*(docs\\.google\\.com/forms|forms\\.gle|kobotoolbox|forms\\.office\\.com|jotform|typeform|airtable\\.com|surveymonkey|forms\\.zoho).*")) forms.add(u);
        }
        m = java.util.regex.Pattern.compile("(?<![\\d/=])(?:\\+|00)?\\d[\\d \\-]{8,16}\\d(?![\\d/])").matcher(tn);
        while (m.find() && phones.size() < 2) {
            String d = m.group().replaceAll("[^\\d+]", "");
            boolean intl = d.startsWith("+") || d.startsWith("00");
            if (d.startsWith("00")) d = d.substring(2);
            if (d.startsWith("+")) d = d.substring(1);
            if (d.startsWith("09") && d.length() == 10) d = "963" + d.substring(1);
            else if (d.startsWith("05") && d.length() == 11) d = "90" + d.substring(1);
            if ((d.startsWith("9639") && d.length() == 12) || (d.startsWith("905") && d.length() == 12) || (intl && d.length() >= 10 && d.length() <= 13)) phones.add(d);
        }
        boolean waHint = tn.matches("(?is).*(واتس|وتس|whatsapp|wa\\.me).*");
        if (mails.isEmpty() && was.isEmpty() && forms.isEmpty() && phones.isEmpty()) return null;
        String msg = applyMessage(j);
        LinearLayout c = card(this);
        c.addView(text(this, "⚡ تقديم سريع", 15, TEXT, true));
        c.addView(text(this, "التقطنا طرق التواصل من نص الإعلان، مع رسالة جاهزة يمكنك تعديلها." + (Store.cvFile(this) != null ? (Store.cvFile(this, 2) != null ? " 📎 الأنسب من سيرتيك يُرفق تلقائياً بالإيميل." : " 📎 سيرتك الذاتية تُرفق تلقائياً بالإيميل.") : " ارفع سيرتك من «المزيد ← سيرتي الذاتية» لتُرفق تلقائياً بالإيميل."), 12, MUTED, false), lpm(this, -1, -2, 2, 6));
        for (String e : mails) {
            Button b = button(this, "✉️ إيميل: " + e, true);
            b.setOnClickListener(v -> { trackApply(j, "📧 إيميل"); sendApplyMail(j, e, msg); });
            c.addView(b, lpm(this, -1, -2, 0, 6));
        }
        for (String u : was) {
            Button b = button(this, "💬 واتساب (رابط الإعلان)", true);
            b.setOnClickListener(v -> { trackApply(j, "💬 واتساب"); openUrl(u + (u.contains("?") ? "&" : "?") + "text=" + Uri.encode(msg)); });
            c.addView(b, lpm(this, -1, -2, 0, 6));
        }
        for (String ph : phones) {
            LinearLayout r = row(this);
            Button w = button(this, "💬 واتساب +" + ph, waHint);
            w.setOnClickListener(v -> { trackApply(j, "💬 واتساب"); openUrl("https://wa.me/" + ph + "?text=" + Uri.encode(msg)); });
            Button call = button(this, "📞 اتصال", false);
            call.setOnClickListener(v -> { trackApply(j, "📞 اتصال"); try { startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:+" + ph))); } catch (Exception ignored) { } });
            r.addView(w, weight());
            r.addView(call, weight());
            c.addView(r, lpm(this, -1, -2, 0, 6));
        }
        for (String u : forms) {
            Button b = button(this, "📋 فتح نموذج التقديم", true);
            b.setOnClickListener(v -> { trackApply(j, "📋 نموذج"); openUrl(u); });
            c.addView(b, lpm(this, -1, -2, 0, 6));
        }
        Button cp = button(this, "📋 نسخ رسالة التقديم", false);
        cp.setOnClickListener(v -> {
            ((android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(android.content.ClipData.newPlainText("رسالة التقديم", msg));
            Toast.makeText(this, "نُسخت الرسالة", Toast.LENGTH_SHORT).show();
        });
        c.addView(cp);
        return c;
    }

    private void shareJobText(Store.Job j) {
        String body = j.title + (j.org.isEmpty() ? "" : "\n" + j.org) + "\n📍 " + Labels.names(Labels.GOVS, j.govs)
                    + (j.deadline.isEmpty() ? "" : "\n⏳ آخر موعد: " + j.deadline)
                    + (j.apply.isEmpty() ? "" : "\nللتقديم: " + j.apply.replace("mailto:", ""))
                    + (j.url.startsWith("http") && !j.url.matches("https?://(t|telegram)\\.me/.*") ? "\nالإعلان: " + j.url : "") + "\n\n🔗 " + Api.base() + "/j/" + j.id + "?c=share\n— عبر تطبيق وظيفتي\n🔔 فرص اختصاصك تصلك على تيليغرام مجاناً: t.me/wazifati_bot?start=share";
        startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, body), "مشاركة الفرصة"));
    }

    /** 4.0.7: بطاقة صورة لفرصة واحدة (1080×1350) للمشاركة على واتساب وفيسبوك والحالة */
    private void shareJobImage(Store.Job j) {
        try {
            int W = 1080, H = 1350, X = 90, TW = W - 180;
            android.graphics.Bitmap bm = android.graphics.Bitmap.createBitmap(W, H, android.graphics.Bitmap.Config.ARGB_8888);
            android.graphics.Canvas cv = new android.graphics.Canvas(bm);
            android.graphics.Paint bg = new android.graphics.Paint();
            bg.setShader(new android.graphics.LinearGradient(0, 0, W, H, 0xFF0D47A1, 0xFF1E88E5, android.graphics.Shader.TileMode.CLAMP));
            cv.drawRect(0, 0, W, H, bg);
            android.text.TextPaint tp = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            tp.setColor(0xCCFFFFFF);
            float y = drawRtl(cv, tp, j.tender() ? "📑 مناقصة / عرض سعر" : "💼 فرصة عمل", 44, true, X, 90, TW) + 30;
            android.graphics.Paint card = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            card.setColor(Color.WHITE);
            String title = j.title.length() > 120 ? j.title.substring(0, 118) + "…" : j.title;
            String gov = Labels.names(Labels.GOVS, j.govs), spec = Labels.names(Labels.SPECS, j.specs);
            List<String> lines = new ArrayList<>();
            if (!j.org.isEmpty()) lines.add("🏢 " + j.org);
            if (!gov.isEmpty()) lines.add("📍 " + gov);
            if (!spec.isEmpty()) lines.add("🏷 " + spec);
            int dl = Store.daysLeft(j);
            if (!j.deadline.isEmpty()) lines.add("⏳ آخر موعد: " + j.deadline + (dl >= 0 && dl != Integer.MIN_VALUE ? (dl == 0 ? " (اليوم!)" : " (باقي " + dl + " يوم)") : ""));
            float ch = rtlHeight(tp, title, 64, true, TW - 80) + 60;
            for (String ln : lines) ch += rtlHeight(tp, ln, 40, false, TW - 80) + 14;
            ch = Math.min(ch, H - y - 330);
            cv.drawRoundRect(new android.graphics.RectF(X - 20, y, W - X + 20, y + ch), 44, 44, card);
            tp.setColor(0xFF0D47A1);
            float yy = drawRtl(cv, tp, title, 64, true, X + 40, y + 34, TW - 80) + 18;
            tp.setColor(0xFF37474F);
            for (String ln : lines) { if (yy > y + ch - 50) break; yy = drawRtl(cv, tp, ln, 40, false, X + 40, yy, TW - 80) + 14; }
            float fy = H - 290;
            tp.setColor(Color.WHITE);
            float f2 = drawRtl(cv, tp, "التفاصيل وطريقة التقديم:", 40, true, X, fy, TW) + 6;
            f2 = drawRtl(cv, tp, "📲 تطبيق «وظيفتي» المجاني — الرابط مع الصورة", 38, false, X, f2, TW) + 6;
            drawRtl(cv, tp, "🔔 فرص اختصاصك يومياً: t.me/wazifati_bot", 38, false, X, f2, TW);
            java.io.File dir = new java.io.File(getCacheDir(), "share");
            dir.mkdirs();
            java.io.File out = new java.io.File(dir, "wazifati-job.png");
            try (java.io.FileOutputStream fo = new java.io.FileOutputStream(out)) { bm.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, fo); }
            Uri uri = androidx.core.content.FileProvider.getUriForFile(this, "com.feras.wazifati.files", out);
            String txt = "💼 " + j.title + (gov.isEmpty() ? "" : " — " + gov) + "\nالتفاصيل والتقديم: " + Api.base() + "/j/" + j.id + "?c=img\n🔔 فرص اختصاصك تصلك مجاناً: t.me/wazifati_bot?start=img";
            Intent si = new Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri).putExtra(Intent.EXTRA_TEXT, txt)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(si, "شارك صورة الفرصة"));
            new Thread(() -> { try { Api.post("/client/ev", jo("k", "job_img")); } catch (Throwable ignored) { } }).start();
        } catch (Throwable e) { Toast.makeText(this, "تعذّر إنشاء الصورة: " + e.getMessage(), Toast.LENGTH_LONG).show(); }
    }

    // ===== 3.3: صورة «فرص اليوم» لحالة واتساب =====
    private void shareStatusImage() {
        long now = System.currentTimeMillis();
        Set<String> sp = Store.set(this, "specs"), gv = Store.set(this, "govs");
        List<Store.Job> pick = new ArrayList<>(), any = new ArrayList<>();
        for (Store.Job j : all) {
            if (j.tender() || now - j.posted > 2 * Store.DAY || Store.daysLeft(j) < 0 && Store.daysLeft(j) != Integer.MIN_VALUE) continue;
            if (j.govs.contains("abroad")) continue;
            any.add(j);
            boolean so = sp.isEmpty(), go = gv.isEmpty();
            for (String x : j.specs.split(",")) if (sp.contains(x)) so = true;
            for (String x : j.govs.split(",")) if (gv.contains(x) || "all".equals(x)) go = true;
            if (so && go) pick.add(j);
        }
        if (pick.size() < 3) pick = any;
        pick.sort((a, b) -> Long.compare(b.posted, a.posted));
        if (pick.isEmpty()) { Toast.makeText(this, "لا فرص جديدة اليوم بعد — جرّب بعد المزامنة", Toast.LENGTH_LONG).show(); return; }
        List<Store.Job> top = pick.subList(0, Math.min(6, pick.size()));
        try {
            int W = 1080, H = 1920;
            android.graphics.Bitmap bm = android.graphics.Bitmap.createBitmap(W, H, android.graphics.Bitmap.Config.ARGB_8888);
            android.graphics.Canvas cv = new android.graphics.Canvas(bm);
            android.graphics.Paint bg = new android.graphics.Paint();
            bg.setShader(new android.graphics.LinearGradient(0, 0, 0, H, 0xFF0D47A1, 0xFF1976D2, android.graphics.Shader.TileMode.CLAMP));
            cv.drawRect(0, 0, W, H, bg);
            android.text.TextPaint tp = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            tp.setColor(Color.WHITE);
            float y = 110;
            y = drawRtl(cv, tp, "💼 فرص عمل اليوم", 78, true, 80, y, W - 160) + 10;
            y = drawRtl(cv, tp, Ui.today() + " • سوريا", 40, false, 80, y, W - 160) + 50;
            android.graphics.Paint card = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            card.setColor(0x26FFFFFF);
            for (Store.Job j : top) {
                String gov = Labels.names(Labels.GOVS, j.govs);
                String t1 = j.title.length() > 70 ? j.title.substring(0, 68) + "…" : j.title;
                String t2 = (j.org.isEmpty() ? "" : j.org + " • ") + (gov.isEmpty() ? "" : "📍 " + gov);
                float h1 = rtlHeight(tp, t1, 46, true, W - 220), h2 = t2.isEmpty() ? 0 : rtlHeight(tp, t2, 34, false, W - 220);
                if (y + h1 + h2 + 60 > H - 400) break;
                cv.drawRoundRect(new android.graphics.RectF(70, y, W - 70, y + h1 + h2 + 56), 36, 36, card);
                float yy = drawRtl(cv, tp, t1, 46, true, 110, y + 24, W - 220);
                if (!t2.isEmpty()) drawRtl(cv, tp, t2, 34, false, 110, yy + 4, W - 220);
                y += h1 + h2 + 56 + 26;
            }
            float fy = H - 340;
            android.graphics.Paint fb = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            fb.setColor(Color.WHITE);
            cv.drawRoundRect(new android.graphics.RectF(70, fy, W - 70, H - 90), 40, 40, fb);
            tp.setColor(0xFF0D47A1);
            float f2 = drawRtl(cv, tp, "التفاصيل وطريقة التقديم وفرص اختصاصك:", 40, true, 110, fy + 36, W - 220);
            f2 = drawRtl(cv, tp, "🔔 t.me/wazifati_bot", 46, true, 110, f2 + 10, W - 220);
            drawRtl(cv, tp, "📲 تطبيق «وظيفتي» المجاني", 38, false, 110, f2 + 10, W - 220);
            java.io.File dir = new java.io.File(getCacheDir(), "share");
            dir.mkdirs();
            java.io.File out = new java.io.File(dir, "wazifati-today.png");
            try (java.io.FileOutputStream fo = new java.io.FileOutputStream(out)) { bm.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, fo); }
            Uri uri = androidx.core.content.FileProvider.getUriForFile(this, "com.feras.wazifati.files", out);
            Intent si = new Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, uri)
                    .putExtra(Intent.EXTRA_TEXT, "💼 فرص عمل اليوم في سوريا — التفاصيل وتطبيق «وظيفتي» المجاني:\n" + Api.base() + "/d/status")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(si, "شارك على حالة واتساب أو أي مكان"));
            new Thread(() -> { try { Api.post("/client/ev", jo("k", "status_share")); } catch (Throwable ignored) { } }).start();
        } catch (Throwable e) { Toast.makeText(this, "تعذّر إنشاء الصورة: " + e.getMessage(), Toast.LENGTH_LONG).show(); }
    }

    private float rtlHeight(android.text.TextPaint tp, String s, float size, boolean bold, int w) {
        tp.setTextSize(size);
        tp.setTypeface(bold ? Ui.BOLD : android.graphics.Typeface.DEFAULT);
        return android.text.StaticLayout.Builder.obtain(s, 0, s.length(), tp, w).setTextDirection(android.text.TextDirectionHeuristics.RTL).setMaxLines(3)
                .setEllipsize(android.text.TextUtils.TruncateAt.END).build().getHeight();
    }

    /** يكتب نصاً عربياً (من اليمين) ويعيد أسفل النص المكتوب */
    private float drawRtl(android.graphics.Canvas cv, android.text.TextPaint tp, String s, float size, boolean bold, float x, float y, int w) {
        tp.setTextSize(size);
        tp.setTypeface(bold ? Ui.BOLD : android.graphics.Typeface.DEFAULT);
        android.text.StaticLayout sl = android.text.StaticLayout.Builder.obtain(s, 0, s.length(), tp, w)
                .setAlignment(android.text.Layout.Alignment.ALIGN_NORMAL).setTextDirection(android.text.TextDirectionHeuristics.RTL).setMaxLines(3)
                .setEllipsize(android.text.TextUtils.TruncateAt.END).build();
        cv.save();
        cv.translate(x, y);
        sl.draw(cv);
        cv.restore();
        return y + sl.getHeight();
    }

    // ===== 3.2: «طلباتي» =====
    /** 4.0.7: إيميل التقديم برسالة جاهزة، مع إرفاق ملف السيرة تلقائياً إن كان محفوظاً على الهاتف */
    private void sendApplyMail(Store.Job j, String to, String msg) {
        String subj = "طلب توظيف: " + j.title;
        java.io.File cv = Store.cvFileFor(this, j);   // 4.1: الأنسب من السيرتين لهذه الفرصة
        if (cv != null) {
            try {
                Uri uri = androidx.core.content.FileProvider.getUriForFile(this, "com.feras.wazifati.files", cv);
                String n = cv.getName().toLowerCase();
                Intent i = new Intent(Intent.ACTION_SEND)
                        .setType(n.endsWith(".pdf") ? "application/pdf" : n.endsWith(".docx") ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/octet-stream")
                        .putExtra(Intent.EXTRA_EMAIL, new String[]{to}).putExtra(Intent.EXTRA_SUBJECT, subj).putExtra(Intent.EXTRA_TEXT, msg)
                        .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                i.setSelector(new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:")));   // تطبيقات البريد فقط
                startActivity(i);
                Toast.makeText(this, "📎 أُرفقت سيرتك الذاتية: " + cv.getName(), Toast.LENGTH_LONG).show();
                new Thread(() -> { try { Api.post("/client/ev", jo("k", "cv_attach")); } catch (Throwable ignored) { } }).start();
                return;
            } catch (Exception ignored) { /* بريد لا يدعم المرفقات ← الطريقة العادية */ }
        }
        try {
            startActivity(new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:" + to + "?subject=" + Uri.encode(subj) + "&body=" + Uri.encode(msg))));
            Toast.makeText(this, cv == null ? "📎 لا تنسَ إرفاق سيرتك — ارفعها مرة من «سيرتي الذاتية» فتُرفق تلقائياً بعدها" : "📎 لا تنسَ إرفاق سيرتك الذاتية", Toast.LENGTH_LONG).show();
        } catch (Exception ex) { Toast.makeText(this, "لا يوجد تطبيق بريد", Toast.LENGTH_SHORT).show(); }
    }

    private void trackApply(Store.Job j, String method) {
        if (j == null || j.tender()) return;
        Sync.ev(jo("k", "apply", "id", j.id, "m", method));
        Apps.set(this, j, j.id, "opened", method);
        Store.p(this).edit().putLong("ap_id", j.id).putLong("ap_at", System.currentTimeMillis()).apply();
    }

    private String appBtnText(long id) {
        JSONObject o = Apps.get(this, id);
        if (o == null || !Apps.applied(o.optString("s"))) return "✔ قدّمت عليها";
        String l = Apps.label(o.optString("s"));
        return l.length() > 16 ? l.substring(0, 16) : l;
    }

    /** عند العودة من الإيميل/الواتساب/المتصفح: «هل قدّمت؟» */
    private void askApplied() {
        long id = Store.p(this).getLong("ap_id", 0), at = Store.p(this).getLong("ap_at", 0);
        if (id == 0) return;
        long el = System.currentTimeMillis() - at;
        if (el < 4000) return;   // لم يغادر التطبيق فعلاً
        Store.p(this).edit().remove("ap_id").remove("ap_at").apply();
        if (el > 6 * 3600e3) return;
        JSONObject o = Apps.get(this, id);
        if (o == null || !"opened".equals(o.optString("s"))) return;
        final long fid = id;
        Store.Job j = null;
        for (Store.Job x : all) if (x.id == id) { j = x; break; }
        final Store.Job fj = j;
        try {
            new AlertDialog.Builder(this).setTitle("هل قدّمت على هذه الفرصة؟")
                    .setMessage(o.optString("t") + (o.optString("o").isEmpty() ? "" : "\n" + o.optString("o")))
                    .setPositiveButton("✅ نعم قدّمت", (d, w) -> { Apps.set(this, fj, fid, "applied", null); Toast.makeText(this, "📋 أُضيفت إلى «طلباتي» — سنسألك بعد " + Apps.followText(this) + " إن وصلك رد", Toast.LENGTH_LONG).show(); })
                    .setNeutralButton("⏳ ليس بعد", (d, w) -> { Apps.set(this, fj, fid, "later", null); Toast.makeText(this, "سنذكّرك قبل انتهاء الموعد ⏰", Toast.LENGTH_SHORT).show(); })
                    .setNegativeButton("✖ لا يهمني", (d, w) -> Apps.set(this, null, fid, null, null)).show();
        } catch (Exception ignored) { }
    }

    private void statusDialog(long id, Runnable after) {
        JSONObject o = Apps.get(this, id);
        String[] items = new String[Apps.LABEL.length + 2];
        System.arraycopy(Apps.LABEL, 0, items, 0, Apps.LABEL.length);
        items[Apps.LABEL.length] = "📝 ملاحظة" + (o != null && !o.optString("n").isEmpty() ? ": " + o.optString("n") : "");
        items[Apps.LABEL.length + 1] = "🗑 حذف من «طلباتي»";
        new AlertDialog.Builder(this).setTitle(o == null ? "الحالة" : o.optString("t")).setItems(items, (d, w) -> {
            if (w < Apps.STATUS.length) Apps.set(this, null, id, Apps.STATUS[w], null);
            else if (w == Apps.STATUS.length) {
                EditText e = input("مثلاً: المقابلة الأحد الساعة 10");
                if (o != null) e.setText(o.optString("n"));
                new AlertDialog.Builder(this).setTitle("📝 ملاحظة").setView(e)
                        .setPositiveButton("حفظ", (d2, w2) -> { Apps.note(this, id, e.getText().toString().trim()); if (after != null) after.run(); })
                        .setNegativeButton("إلغاء", null).show();
                return;
            } else Apps.set(this, null, id, null, null);
            if (after != null) after.run();
        }).show();
    }

    private void appsView(LinearLayout l) {
        LinearLayout fr = row(this);
        String[][] fl = {{"all", "الكل"}, {"wait", "بانتظار الرد"}, {"interview", "المقابلات"}};
        for (String[] f : fl) {
            TextView t = chip(this, f[1], f[0].equals(appsFilter));
            t.setOnClickListener(v -> { appsFilter = f[0]; show(T_SAVED); });
            fr.addView(t, weight());
        }
        l.addView(fr, lpm(this, -1, -2, 0, 8));
        ScrollView sv = new ScrollView(this);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        sv.addView(box);
        // 4.1: متى نسألك «هل وصلك رد؟» (أسبوعان افتراضياً كما كان)
        box.addView(text(this, "⏰ اسألني «هل وصلك رد؟» بعد التقديم بـ:", 13, MUTED, false));
        box.addView(choiceRow("follow_days", new int[]{7, 14}, new String[]{"أسبوع", "أسبوعين"}), lpm(this, -1, -2, 0, 6));
        JSONObject a = Apps.all(this);
        List<String[]> ids = Apps.list(this, appsFilter);
        if (ids.isEmpty()) {
            TextView e = text(this, "لا طلبات بعد.\nحين تضغط زر تقديم (إيميل، واتساب، رابط) سنسألك عند عودتك: «هل قدّمت؟»، أو اضغط «✔ قدّمت عليها» داخل أي فرصة.", 15, MUTED, false);
            e.setGravity(Gravity.CENTER);
            e.setPadding(dp(this, 20), dp(this, 40), dp(this, 20), 0);
            box.addView(e);
        }
        java.text.SimpleDateFormat df = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US);
        for (String[] it : ids) {
            JSONObject o = a.optJSONObject(it[0]);
            if (o == null) continue;
            final long id = Long.parseLong(it[0]);
            LinearLayout c = card(this);
            c.addView(text(this, o.optString("t"), 15, TEXT, true));
            if (!o.optString("o").isEmpty()) c.addView(text(this, o.optString("o"), 13, MUTED, false));
            String s = o.optString("s");
            int col = "accepted".equals(s) ? GREEN : "rejected".equals(s) ? RED : "interview".equals(s) || "contact".equals(s) ? ORANGE : PRIMARY;
            c.addView(text(this, Apps.label(s), 14, col, true), lpm(this, -1, -2, 4, 0));
            String meta = (o.optLong("at") > 0 ? "📅 قدّمت: " + df.format(new java.util.Date(o.optLong("at"))) : "") + (o.optString("m").isEmpty() ? "" : "  •  " + o.optString("m"))
                    + (o.optString("cv").isEmpty() ? "" : "\n📄 السيرة المرسلة: " + o.optString("cv"))
                    + (o.optString("dl").isEmpty() ? "" : "\n⏳ آخر موعد: " + o.optString("dl"));
            if (!meta.trim().isEmpty()) c.addView(text(this, meta.trim(), 12, MUTED, false));
            if (!o.optString("n").isEmpty()) c.addView(text(this, "📝 " + o.optString("n"), 13, TEXT, false), lpm(this, -1, -2, 4, 0));
            LinearLayout br = row(this);
            Button st = button(this, "تغيير الحالة", false);
            st.setOnClickListener(v -> statusDialog(id, () -> show(T_SAVED)));
            Button op = button(this, "فتح الفرصة", false);
            op.setOnClickListener(v -> openJobById(id));
            br.addView(st, weight());
            br.addView(op, weight());
            c.addView(br, lpm(this, -1, -2, 8, 0));
            box.addView(c, lpm(this, -1, -2, 0, 8));
        }
        l.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));
    }

    /** إغلاق نافذة بأمان حتى لو أُعيد إنشاء الشاشة (تدوير، خروج ورجوع). */
    private void safeDismiss(android.app.Dialog d) {
        try { if (d != null && d.isShowing() && !isFinishing() && !isDestroyed()) d.dismiss(); } catch (Exception ignored) { }
    }

    private TextView emptyView(LinearLayout parent) {
        TextView e = text(this, "", 15, MUTED, false);
        e.setGravity(Gravity.CENTER);
        e.setPadding(dp(this, 24), dp(this, 40), dp(this, 24), dp(this, 40));
        e.setText(all.isEmpty()
                ? (syncing ? "جارٍ جلب الفرص لأول مرة…" : "لا توجد فرص محفوظة بعد.\nاضغط 🔄 مزامنة في الأعلى.")
                : (tenderMode ? "لا توجد مناقصات تطابق البحث أو الفلتر الحالي." : "لا توجد فرص تطابق البحث أو الفلتر الحالي."));
        parent.addView(e, lp(-1, -2));
        e.setVisibility(View.GONE);
        return e;
    }

    private void applyList() {
        if (adapter == null || countLabel == null) return;
        Store.Filter f = Store.Filter.of(this);
        Store.TFilter tf = Store.TFilter.of(this);
        boolean useF = useFilter && (tenderMode ? !tf.isEmpty() : !f.isEmpty());
        boolean hideExp = Store.bool(this, "hide_expired");
        boolean hideDoubt = Store.bool(this, "hide_doubt");
        Set<String> hidden = Store.set(this, "hidden");
        Search.Query sq = Search.parse(query);
        Match.Profile prof = !tenderMode && Match.enabled(this) ? Match.profile(this) : null;
        ArrayList<Store.Job> out = new ArrayList<>(), rest = new ArrayList<>();
        boolean specF = useF && !tenderMode && !f.specs.isEmpty();
        for (Store.Job j : all) {
            if (j.tender() != tenderMode) continue;
            if (hidden.contains(String.valueOf(j.id))) continue;
            if (tenderMode) {
                if (quickCat != null && !quickCat.equals(j.tcat.isEmpty() ? "other" : j.tcat)) continue;
                if (quickGov != null) {
                    Set<String> g = new HashSet<>(Arrays.asList(j.govs.split(",")));
                    if (!g.contains(quickGov) && !g.contains("all")) continue;
                } else if (useF && !tf.match(j)) continue;
            } else {
                // 3.9: غير المصنّف (بلا مسمى/عام كثير الاختصاصات) لا يُحسب مطابقاً لاختصاصك؛ يذهب لآخر القائمة
                boolean unc = j.unclassified();
                if (quickGov != null) {
                    Set<String> g = new HashSet<>(Arrays.asList(j.govs.split(",")));
                    if (!g.contains(quickGov) && !g.contains("all")) continue;
                    if (useF && !unc && !f.matchNoGov(j)) continue;
                } else if (useF && (unc ? !f.matchGovSector(j) : !f.match(j))) continue;
                if (unc && (specF || j.untitled == 1)) {
                    if (hideExp && Store.expired(j)) continue;
                    if (!sq.isEmpty()) { if (j.hay == null) j.hay = Search.hay(j); if (!sq.matches(j.hay)) continue; }
                    if (onlyNew && j.seen != 0) continue;
                    rest.add(j);
                    continue;
                }
            }
            if (hideExp && Store.expired(j)) continue;
            if (hideDoubt && j.doubt == 1) continue;
            if (onlyNew && j.seen != 0) continue;
            if (onlyShared && j.shared == 0) continue;
            if (!sq.isEmpty()) {
                if (j.hay == null) j.hay = Search.hay(j);
                if (!sq.matches(j.hay)) continue;
            }
            if (prof != null && j.match < 0) j.match = Match.score(this, j, prof).pct;
            out.add(j);
        }
        String sm = sortMode();
        if (sm.equals("recent")) { trustSort(out); trustSort(rest); }
        if (sm.equals("match") && prof != null) out.sort((x, y) -> y.match != x.match ? y.match - x.match : Long.compare(y.posted, x.posted));
        else if (sm.equals("deadline")) out.sort((x, y) -> {
            int dx = deadlineRank(x), dy = deadlineRank(y);
            return dx != dy ? Integer.compare(dx, dy) : Long.compare(y.posted, x.posted);
        });
        // 3.9.1: المنتهية بعد السارية دائماً (مع الحفاظ على الترتيب المختار داخل كل مجموعة)
        expiredLast(out); expiredLast(rest);
        adapter.q = sq;
        int matched = out.size();
        if (!rest.isEmpty()) {
            Store.Job hdr = new Store.Job();
            hdr.id = -1;
            hdr.title = "📂 غير مصنّف (" + rest.size() + ") — " + (restOpen ? "اضغط للطيّ" : "اضغط للعرض");
            out.add(hdr);
            if (restOpen) out.addAll(rest);
        }
        adapter.set(out);
        if (!sq.isEmpty()) countLabel.setText("🔎 " + matched + " نتيجة لـ «" + query + "»" + (useF ? " حسب فلترك" : "") + (quickGov != null ? " في " + Labels.GOVS.get(quickGov) : "") + " • من أصل " + all.size() + " فرصة");
        else countLabel.setText(matched + (tenderMode ? " مناقصة" : " فرصة") + (useF ? " حسب فلترك" : "") + (quickGov != null ? " في " + Labels.GOVS.get(quickGov) : "") + (all.size() != out.size() ? " من أصل " + all.size() : "") + " • " + sortLabel());
        filterUi();
    }

    private static void expiredLast(List<Store.Job> l) {
        ArrayList<Store.Job> live = new ArrayList<>(), exp = new ArrayList<>();
        for (Store.Job j : l) (Store.expired(j) ? exp : live).add(j);
        if (exp.isEmpty()) return;
        l.clear(); l.addAll(live); l.addAll(exp);
    }

    /** 3.9: «الأحدث»: يوماً بيوم، وداخل اليوم الموثوق أولاً ثم الأعلى ثقة ثم الأحدث. */
    private static void trustSort(List<Store.Job> l) {
        l.sort((x, y) -> {
            long dx = (x.posted + 3 * 3600_000L) / Store.DAY, dy = (y.posted + 3 * 3600_000L) / Store.DAY;
            if (dx != dy) return Long.compare(dy, dx);
            if (x.verified != y.verified) return y.verified - x.verified;
            int tx = x.tr / 20, ty = y.tr / 20;
            if (tx != ty) return ty - tx;
            return Long.compare(y.posted, x.posted);
        });
    }

    private String sortMode() {
        // 3.9.1: «الأنسب لي» هو الافتراضي (مرة واحدة لكل المستخدمين)؛ بلا سيرة ذاتية يرجع إلى «الأحدث»
        if (!Store.p(this).getBoolean("sort_v391", false)) Store.p(this).edit().putString("sort", "match").putBoolean("sort_v391", true).apply();
        String m = Store.p(this).getString("sort", "match");
        if (m.equals("match") && (tenderMode || !Match.enabled(this))) return "recent";
        return m;
    }

    private String sortLabel() {
        String m = sortMode();
        return m.equals("deadline") ? "↕ ⏳ الأقرب إغلاقاً" : m.equals("match") ? "↕ 🎯 الأنسب لي" : "↕ 🕒 الأحدث نشراً";
    }

    /** للترتيب حسب الإغلاق: الأقرب أولاً، ثم بلا موعد، ثم المنتهي. */
    private static int deadlineRank(Store.Job j) {
        int d = Store.daysLeft(j);
        if (d == Integer.MIN_VALUE) return 100000;
        if (d < 0) return 200000 - d;
        return d;
    }

    static String norm(String s) {
        return s.toLowerCase(Locale.ROOT)
                .replaceAll("[ً-ْـ]", "")
                .replaceAll("[أإآ]", "ا").replace('ة', 'ه').replace('ى', 'ي');
    }

    // =====================================================================
    // بطاقة الوظيفة
    // =====================================================================
    private class JobAdapter extends BaseAdapter {
        List<Store.Job> items = new ArrayList<>();
        Set<String> favs = new HashSet<>(), applied = new HashSet<>();
        Search.Query q = null;
        boolean showMatch;

        void set(List<Store.Job> l) {
            items = l;
            favs = Store.set(MainActivity.this, "favs");
            applied = Store.set(MainActivity.this, "applied");
            showMatch = Match.enabled(MainActivity.this);
            notifyDataSetChanged();
        }

        @Override public int getCount() { return items.size(); }
        @Override public int getViewTypeCount() { return 2; }
        @Override public int getItemViewType(int i) { return items.get(i).id < 0 ? 1 : 0; }
        @Override public Object getItem(int i) { return items.get(i); }
        @Override public long getItemId(int i) { return items.get(i).id; }

        @Override
        public View getView(int pos, View cv, ViewGroup parent) {
            Holder h;
            Context c = MainActivity.this;
            if (items.get(pos).id < 0) {   // 3.9: عنوان قسم «غير مصنّف»
                TextView t = cv instanceof TextView ? (TextView) cv : text(c, "", 14, PRIMARY, true);
                t.setText(items.get(pos).title);
                t.setGravity(Gravity.CENTER);
                t.setPadding(dp(c, 12), dp(c, 14), dp(c, 12), dp(c, 14));
                t.setBackground(round(c, CARD, 12));
                return t;
            }
            if (cv == null) {
                h = new Holder();
                // 3.4: بطاقة بتسلسل واضح — مربع الأيام الباقية، ثم العنوان، الجهة، سطر المكان والاختصاص
                LinearLayout card = card(c);
                card.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
                LinearLayout outer = row(c);
                outer.setGravity(Gravity.TOP);
                h.box = new FrameLayout(c);
                outer.addView(h.box, new LinearLayout.LayoutParams(dp(c, 58), -2));
                LinearLayout col = new LinearLayout(c);
                col.setOrientation(LinearLayout.VERTICAL);
                col.setPadding(dp(c, 12), 0, 0, 0);
                LinearLayout r1 = row(c);
                r1.setGravity(Gravity.CENTER_VERTICAL);
                h.title = text(c, "", 16.5f, TEXT, true);
                h.title.setMaxLines(2);
                h.title.setEllipsize(android.text.TextUtils.TruncateAt.END);
                r1.addView(h.title, new LinearLayout.LayoutParams(0, -2, 1));
                h.badge = new TextView(c);
                h.badge.setBackground(round(c, PRIMARY, 5));
                LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(dp(c, 9), dp(c, 9));
                bp.leftMargin = dp(c, 4);
                bp.rightMargin = dp(c, 6);
                r1.addView(h.badge, bp);
                h.marks = text(c, "", 13, TEXT, false);
                r1.addView(h.marks);
                h.match = text(c, "", 12, Color.WHITE, true);
                h.match.setPadding(dp(c, 7), dp(c, 2), dp(c, 7), dp(c, 2));
                LinearLayout.LayoutParams mp = lp(-2, -2);
                mp.rightMargin = dp(c, 6);
                r1.addView(h.match, mp);
                col.addView(r1);
                h.org = oneLine(text(c, "", 14, MUTED, false));
                h.org.setPadding(0, dp(c, 2), 0, 0);
                col.addView(h.org);
                h.tags = oneLine(text(c, "", 13, MUTED, false));
                h.tags.setPadding(0, dp(c, 2), 0, 0);
                col.addView(h.tags);
                h.snip = text(c, "", 12, TEXT, false);
                h.snip.setMaxLines(3);
                h.snip.setPadding(0, dp(c, 4), 0, 0);
                col.addView(h.snip);
                h.meta = oneLine(text(c, "", 11.5f, MUTED, false));
                h.meta.setPadding(0, dp(c, 4), 0, 0);
                col.addView(h.meta);
                h.deadline = text(c, "", 12, GREEN, true);
                h.deadline.setVisibility(View.GONE);
                outer.addView(col, new LinearLayout.LayoutParams(0, -2, 1));
                card.addView(outer);
                cv = card;
                cv.setTag(h);
            } else h = (Holder) cv.getTag();

            Store.Job j = items.get(pos);
            h.badge.setVisibility(j.seen == 0 ? View.VISIBLE : View.GONE);
            boolean searching = q != null && !q.isEmpty();
            h.title.setText(searching ? Search.highlight(j.title, q, Search.HL_BG(), Search.HL_FG()) : j.title);
            String sn = "";
            if (searching) {
                CharSequence ht = Search.highlight(j.title + " " + j.org, q, 0, 0);
                if (!(ht instanceof android.text.Spanned)) sn = Search.snippet(j.text, q);
            }
            h.snip.setVisibility(sn.isEmpty() ? View.GONE : View.VISIBLE);
            if (!sn.isEmpty()) h.snip.setText(Search.highlight(sn, q, Search.HL_BG(), Search.HL_FG()));
            String sec = Labels.SECTORS.get(j.sector);
            String org = j.org;
            if (sec != null && !"unknown".equals(j.sector)) org = org.isEmpty() ? sec : org + " • " + sec;
            h.org.setText(org);
            h.org.setVisibility(org.isEmpty() ? View.GONE : View.VISIBLE);
            String g = Labels.names(Labels.GOVS, j.govs), s = Labels.names(Labels.SPECS, j.specs);
            if (j.tender()) {
                String tc = Labels.TCATS.get(j.tcat.isEmpty() ? "other" : j.tcat);
                h.tags.setText(tc + " • " + (g.isEmpty() ? "غير محدد" : g) + (j.bond.isEmpty() ? "" : " • 💰 " + j.bond));
            } else h.tags.setText((g.isEmpty() ? "غير محدد" : g) + " • " + (s.isEmpty() ? "غير مصنف" : s));
            h.box.removeAllViews();
            h.box.addView(countdownBox(j, 58), new FrameLayout.LayoutParams(-1, -2));
            h.meta.setText((j.verified == 1 ? "✅ موثوق • " : "") + (j.phoneOnly() ? "📞 تواصل هاتفي فقط، تحقّق قبل الذهاب • " : "") + (j.doubt == 1 ? "⚠️ قد لا يكون وظيفة • " : "") + ago(j.posted) + " • " + j.src + (j.nSrc > 1 ? " +" + (j.nSrc - 1) : ""));
            String id = String.valueOf(j.id);
            h.marks.setText((favs.contains(id) ? "⭐" : "") + (applied.contains(id) ? "✅" : "") + (j.shared != 0 ? "🤝" : "") + (j.image.isEmpty() ? "" : "📷") + (j.media.contains("\"doc\"") ? "📎" : "") + (j.cancelled() ? "❌" : ""));
            if (showMatch && !j.tender() && j.match < 0) { Match.Profile pf = Match.profile(c); if (pf != null) j.match = Match.score(c, j, pf).pct; }
            if (showMatch && !j.tender() && j.match >= 45) {
                h.match.setVisibility(View.VISIBLE);
                h.match.setText("🎯 " + j.match + "%");
                h.match.setBackground(round(c, Match.color(j.match), 10));
            } else h.match.setVisibility(View.GONE);
            cv.setAlpha(Store.expired(j) ? 0.55f : 1f);
            return cv;
        }
    }

    private static class Holder { TextView badge, title, marks, match, org, snip, tags, deadline, meta; FrameLayout box; }

    private void deadlineText(TextView t, Store.Job j) {
        int d = Store.daysLeft(j);
        if (d == Integer.MIN_VALUE) { t.setText(""); return; }
        if (d < 0) { t.setText("⛔ انتهى التقديم"); t.setTextColor(RED); }
        else if (d == 0) { t.setText("⏰ يغلق اليوم"); t.setTextColor(RED); }
        else if (d <= 3) { t.setText("⏰ يغلق بعد " + d + (d == 1 ? " يوم" : " أيام")); t.setTextColor(ORANGE); }
        else { t.setText("⏳ يغلق " + j.deadline + " (" + d + " يوم)"); t.setTextColor(GREEN); }
    }

    // =====================================================================
    // نافذة كاملة (للتفاصيل وصفحات الأدمن)
    // =====================================================================
    // ===== ضمان وصول الإشعارات (2.1) =====
    private Dialog powerDlg;
    private LinearLayout powerBox;

    private int powerScore() {
        int n = 0;
        if (Power.notifOk(this)) n++;
        if (Power.isIgnoring(this)) n++;
        if (Store.p(this).getBoolean("pw_auto_done", false)) n++;
        return n;
    }

    private boolean staleSync() {
        android.content.SharedPreferences sp = Store.p(this);
        long bg = sp.getLong("bg_last", 0), now = System.currentTimeMillis();
        if (bg == 0 || now - bg < 4 * 3600_000L) return false;
        return now - sp.getLong("pw_stale_hide", 0) > 24 * 3600_000L;
    }

    /** تذكير مرة بعد أول إعداد ثم حتى 3 مرات بفارق أسبوع إن بقيت الخطوات ناقصة. */
    private void maybeNagPower() {
        android.content.SharedPreferences sp = Store.p(this);
        if (guest() || !sp.getBoolean("setup_done", false) || powerScore() >= 3 || powerDlg != null) return;
        int n = sp.getInt("pw_nag_n", 0);
        long last = sp.getLong("pw_nag_t", 0), now = System.currentTimeMillis();
        if (n >= 4 || (n > 0 && now - last < 7 * 24 * 3600_000L)) return;
        sp.edit().putInt("pw_nag_n", n + 1).putLong("pw_nag_t", now).apply();
        powerDialog();
    }

    private void powerDialog() {
        Dialog[] dh = new Dialog[1];
        powerBox = fullDialog("ضمان وصول الإشعارات", dh);
        powerDlg = dh[0];
        powerDlg.setOnDismissListener(d -> { powerDlg = null; powerBox = null; if (tab == T_MORE) show(T_MORE); });
        buildPower();
        powerDlg.show();
    }

    private void buildPower() {
        if (powerBox == null) return;
        LinearLayout l = powerBox;
        l.removeAllViews();
        int sc = powerScore();
        LinearLayout h = card(this);
        h.addView(text(this, sc >= 3 ? "✅ كل شيء جاهز — ستصلك الإشعارات" : "بعض الهواتف تُغلق التطبيقات في الخلفية فتتأخر الإشعارات أو لا تصل. أكمل الخطوات (" + sc + "/3):", 14, TEXT, sc < 3));
        l.addView(h, lpm(this, -1, -2, 0, 10));

        LinearLayout a = card(this);
        boolean n = Power.notifOk(this);
        a.addView(text(this, (n ? "✅ " : "❌ ") + "1) السماح بالإشعارات", 15, TEXT, true));
        if (!n) {
            Button b = button(this, "السماح", true);
            b.setOnClickListener(v -> {
                if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 77);
                try {
                    Intent i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
                    if (Build.VERSION.SDK_INT < 33) startActivity(i);
                } catch (Throwable ignored) { }
            });
            a.addView(b, lpm(this, -1, -2, 6, 0));
        }
        l.addView(a, lpm(this, -1, -2, 0, 10));

        LinearLayout b2 = card(this);
        boolean ig = Power.isIgnoring(this);
        b2.addView(text(this, (ig ? "✅ " : "❌ ") + "2) إلغاء توفير البطارية للتطبيق", 15, TEXT, true));
        if (!ig) {
            b2.addView(text(this, "اضغط «السماح» في النافذة التي ستظهر.", 13, MUTED, false));
            Button b = button(this, "إلغاء التقييد", true);
            b.setOnClickListener(v -> Power.requestIgnore(this));
            b2.addView(b, lpm(this, -1, -2, 6, 0));
        }
        l.addView(b2, lpm(this, -1, -2, 0, 10));

        LinearLayout c3 = card(this);
        boolean ad = Store.p(this).getBoolean("pw_auto_done", false);
        c3.addView(text(this, (ad ? "✅ " : "❌ ") + "3) التشغيل التلقائي / الخلفية (" + Power.brandName() + ")", 15, TEXT, true));
        c3.addView(text(this, Power.autostartHelp(), 13, TEXT, false));
        Button o = button(this, "فتح الإعدادات", false);
        o.setOnClickListener(v -> Power.openAutostart(this));
        c3.addView(o, lpm(this, -1, -2, 6, 0));
        Button t = button(this, ad ? "تراجع (لم أفعّله)" : "فعّلته ✔", !ad);
        t.setOnClickListener(v -> { Store.p(this).edit().putBoolean("pw_auto_done", !ad).apply(); buildPower(); });
        c3.addView(t, lpm(this, -1, -2, 6, 0));
        l.addView(c3, lpm(this, -1, -2, 0, 10));

        LinearLayout tip = card(this);
        tip.addView(text(this, "💡 نصيحة: افتح قائمة التطبيقات الأخيرة، واسحب بطاقة وظيفتي للأسفل (أو اضغط عليها مطوّلاً) واختر «قفل»، حتى لا يُغلقها «التنظيف».", 13, TEXT, false));
        l.addView(tip, lpm(this, -1, -2, 0, 10));
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (powerDlg != null) buildPower();
        if (pendingUpd != null && getPackageManager().canRequestPackageInstalls()) { Updater.Info u = pendingUpd; pendingUpd = null; download(u); }
        askApplied();
        String tip = Store.p(this).getString("crash_tip", "");
        if (!tip.isEmpty()) {
            Store.p(this).edit().remove("crash_tip").apply();
            new AlertDialog.Builder(this).setTitle("💡 ملاحظة").setMessage(tip).setPositiveButton("حسناً", null).show();
        }
    }

    @Override
    public void onRequestPermissionsResult(int rc, String[] p, int[] r) {
        super.onRequestPermissionsResult(rc, p, r);
        if (powerDlg != null) buildPower();
    }

    private LinearLayout fullDialog(String title, Dialog[] out) {
        Dialog d = new Dialog(this, Ui.themeRes());
        Window w = d.getWindow();
        if (w != null) { w.setStatusBarColor(HEADER); w.setNavigationBarColor(BG); }
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        LinearLayout bar = row(this);
        bar.setBackgroundColor(HEADER);
        bar.setPadding(dp(this, 8), dp(this, 10), dp(this, 8), dp(this, 10));
        TextView back = text(this, "→  " + title, 17, Color.WHITE, true);
        back.setPadding(dp(this, 8), dp(this, 4), dp(this, 8), dp(this, 4));
        back.setOnClickListener(v -> d.dismiss());
        bar.addView(back);
        root.addView(bar);
        ScrollView sv = new ScrollView(this);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(this, 12), dp(this, 12), dp(this, 12), dp(this, 24));
        sv.addView(l);
        root.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));
        d.setContentView(root);
        out[0] = d;
        return l;
    }

    // =====================================================================
    // تفاصيل الوظيفة
    // =====================================================================
    private void openJob(Store.Job j) {
        if (j.seen == 0) { j.seen = 1; Store.get(this).markSeen(j.id); if (adapter != null) adapter.notifyDataSetChanged(); }
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("رجوع", dh);
        Dialog d = dh[0];

        LinearLayout c = card(this);
        // 3.4: رأس الفرصة — مربع الأيام الباقية + العنوان والجهة والموعد
        LinearLayout hd = row(this);
        hd.setGravity(Gravity.TOP);
        hd.addView(countdownBox(j, 64), lp(dp(this, 64), -2));
        LinearLayout hcol = new LinearLayout(this);
        hcol.setOrientation(LinearLayout.VERTICAL);
        hcol.setPadding(dp(this, 12), 0, 0, 0);
        TextView title = text(this, "", 19, TEXT, true);
        title.setText(Search.highlight(j.title, Search.parse(query), Search.HL_BG(), Search.HL_FG()));
        title.setTextIsSelectable(true);
        title.setLineSpacing(0, 1.15f);
        hcol.addView(title);
        if (!j.org.isEmpty()) hcol.addView(text(this, j.org, 15, MUTED, false), lpm(this, -1, -2, 2, 0));
        if (!j.deadline.isEmpty()) hcol.addView(text(this, "آخر موعد: " + j.deadline, 13, MUTED, false), lpm(this, -1, -2, 2, 0));
        hd.addView(hcol, new LinearLayout.LayoutParams(0, -2, 1));
        c.addView(hd);
        addInfo(c, "📍 المكان", Labels.names(Labels.GOVS, j.govs));
        if (j.tender()) {
            addInfo(c, "📑 النوع", "مناقصة / طلب عروض");
            addInfo(c, "🗂 التصنيف", Labels.TCATS.get(j.tcat.isEmpty() ? "other" : j.tcat));
            if (!j.bond.isEmpty()) addInfo(c, "💰 التأمين الأولي", j.bond);
        } else addInfo(c, "🏷 الاختصاص", Labels.names(Labels.SPECS, j.specs));
        addInfo(c, "🏢 الجهة", Labels.SECTORS.get(j.sector));
        if (Store.daysLeft(j) < 0 && Store.daysLeft(j) != Integer.MIN_VALUE) { TextView dl = text(this, "⛔ انتهى التقديم", 14, RED, true); dl.setPadding(0, dp(this, 6), 0, 0); c.addView(dl); }
        if (Match.enabled(this) && !j.tender()) {
            Match.Result mr = Match.score(this, j, Match.profile(this));
            TextView mt = text(this, "🎯 مناسبة لك " + mr.pct + "%" + (mr.label == null ? "" : "\n📄 الأنسب لها: " + mr.label) + (mr.why.isEmpty() ? "" : "\nيطابق: " + String.join("، ", mr.why)), 14, Match.color(mr.pct), true);
            mt.setPadding(0, dp(this, 8), 0, 0);
            c.addView(mt);
        }
        addInfo(c, "🕒 نُشر", ago(j.posted));
        addInfo(c, "📡 المصدر", j.src + (j.nSrc > 1 ? " (ونُشر في " + (j.nSrc - 1) + " مصدر آخر)" : ""));
        if (j.doubt == 1) {
            TextView dw = text(this, "⚠️ قد لا يكون هذا إعلان وظيفة (نصه قصير أو ينقصه المسمى والموعد). تحقّق قبل التقديم.", 13, ORANGE, false);
            dw.setPadding(0, dp(this, 8), 0, 0);
            c.addView(dw);
        }
        l.addView(c, lpm(this, -1, -2, 0, 10));
        if (j.cancelled()) { TextView cx = text(this, "❌ أُلغيت هذه المناقصة بتنويه من الجهة", 14, RED, true); l.addView(cx, lpm(this, -1, -2, 0, 8)); }
        addMedia(l, j.image, j.media);

        View qaView = j.tender() ? null : quickApply(j);
        if (qaView != null) l.addView(qaView, lpm(this, -1, -2, 0, 8));
        final int textIdx = l.getChildCount();   // نص الإعلان يأتي بعد طريقة التقديم مباشرة
        if (j.url.startsWith("http")) {
            Button open = button(this, j.url.contains("t.me/wazifati_jobs") ? "📣 الإعلان في قناة وظيفتي" : "📄 الإعلان الأصلي", false);
            open.setOnClickListener(v -> openUrl(j.url));
            l.addView(open, lpm(this, -1, -2, 0, 8));
        }
        if (Store.flag(this, "learn_tab") && !j.tender()) {
            boolean[] hc = new boolean[1];
            List<JSONObject> ms = Skills.missingFor(this, j, hc);
            if (!ms.isEmpty()) {
                Set<String> ids = new HashSet<>();
                for (JSONObject m : ms) ids.add(m.optString("id"));
                Button lb = button(this, "🎓 " + (hc[0] ? "تعلّم ما ينقصك" : "مهارات مطلوبة في الوظيفة") + " (" + ms.size() + ")", false);
                lb.setOnClickListener(v -> { d.dismiss(); learnOnly = ids; learnMode = 1; show(T_LEARN); });
                l.addView(lb, lpm(this, -1, -2, 0, 8));
            }
        }

        String id = String.valueOf(j.id);
        LinearLayout r2 = row(this);
        Button fav = button(this, Store.set(this, "favs").contains(id) ? "⭐ محفوظة" : "☆ حفظ", false);
        fav.setOnClickListener(v -> {
            boolean on = Store.toggle(this, "favs", id);
            fav.setText(on ? "⭐ محفوظة" : "☆ حفظ");
            if (on && Store.bool(this, "remind") && Store.daysLeft(j) != Integer.MIN_VALUE)
                Toast.makeText(this, "سيصلك تذكير قبل يوم من إغلاق التقديم ⏰", Toast.LENGTH_SHORT).show();
            Sync.pushPrefs(this);
        });
        Button app = button(this, appBtnText(j.id), false);
        app.setOnClickListener(v -> {
            JSONObject ao = Apps.get(this, j.id);
            if (ao == null || !Apps.applied(ao.optString("s"))) {
                Apps.set(this, j, j.id, "applied", ao == null ? "✔ يدوياً" : null);
                Toast.makeText(this, "📋 أُضيفت إلى «طلباتي»", Toast.LENGTH_SHORT).show();
                app.setText(appBtnText(j.id));
            } else statusDialog(j.id, () -> app.setText(appBtnText(j.id)));
        });
        Button share = button(this, "↗ مشاركة", false);
        share.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("مشاركة الفرصة")
                .setItems(new String[]{"🖼 صورة جاهزة (واتساب، فيسبوك، الحالة)", "📝 نص ورابط"}, (dd, w) -> { if (w == 0) shareJobImage(j); else shareJobText(j); }).show());
        if (!guest()) { r2.addView(app, weight()); l.addView(r2, lpm(this, -1, -2, 0, 8)); }
        if (!guest()) {
            LinearLayout r3 = row(this);
            Button fix = button(this, "🏷 تصنيف خاطئ؟", false);
            fix.setOnClickListener(v -> fixDialog(j, d));
            boolean isHidden = Store.set(this, "hidden").contains(id);
            Button hide = button(this, isHidden ? "👁 إظهار مجدداً" : "🚫 إخفاء (لا يهمني)", false);
            hide.setOnClickListener(v -> {
                Store.toggle(this, "hidden", id);
                Sync.pushPrefs(this);
                d.dismiss();
                applyList();
                if (tab == T_SAVED) show(T_SAVED);
            });
            r3.addView(fix, weight());
            r3.addView(hide, weight());
            l.addView(r3, lpm(this, -1, -2, 0, 8));
            Button et = button(this, Store.admin(this) ? "✏️ تعديل العنوان والجهة" : "✏️ اقترح تصحيح العنوان", false);
            et.setOnClickListener(v -> editTitleDialog(j, d));
            l.addView(et, lpm(this, -1, -2, 0, 8));
            Button flag = button(this, Store.admin(this) ? "🚩 إعلان غير مفيد (حذف للجميع)" : "🚩 ليس إعلاناً مفيداً", false);
            flag.setTextColor(RED);
            flag.setOnClickListener(v -> new AlertDialog.Builder(this)
                    .setMessage(Store.admin(this) ? "حذف هذا الإعلان لكل المستخدمين؟" : "الإبلاغ أن هذا ليس إعلان وظيفة؟ سيختفي عندك فوراً، وإذا أبلغ عنه شخص آخر يختفي عن الجميع.")
                    .setPositiveButton("نعم", (x, w) -> post("/flag", jo("id", j.id), r -> {
                        Store.toggle(this, "hidden", id);
                        if (Store.admin(this)) { Store.get(this).delete(j.id); all.remove(j); }
                        Sync.pushPrefs(this);
                        Toast.makeText(this, "✅ شكراً، تم الإبلاغ", Toast.LENGTH_SHORT).show();
                        d.dismiss();
                        applyList();
                    })).setNegativeButton("إلغاء", null).show());
            l.addView(flag, lpm(this, -1, -2, 0, 10));
        }

        LinearLayout tc = card(this);
        tc.addView(text(this, "نص الإعلان", 14, MUTED, true));
        Search.Query dq = Search.parse(query);
        TextView body = text(this, "", 15, TEXT, false);
        // 3.9.2: الروابط والإيميلات والأرقام قابلة للضغط (كانت تُفعَّل قبل وضع النص فلا تعمل)
        android.text.SpannableString bsp = new android.text.SpannableString(Search.highlight(Store.get(this).fullText(j.id), dq, Search.HL_BG(), Search.HL_FG()));
        Linkify.addLinks(bsp, Linkify.WEB_URLS | Linkify.EMAIL_ADDRESSES | Linkify.PHONE_NUMBERS);
        body.setLineSpacing(0, 1.25f);
        body.setTextIsSelectable(true);
        body.setText(bsp);
        body.setLinkTextColor(PRIMARY);
        body.setLinksClickable(true);
        body.setMovementMethod(android.text.method.LinkMovementMethod.getInstance());
        body.setPadding(0, dp(this, 6), 0, 0);
        tc.addView(body);
        l.addView(tc, textIdx, lpm(this, -1, -2, 0, 8));
        TextView fr = text(this, "⚠️ لا تدفع أي مبلغ مقابل وظيفة • بلّغ عن احتيال", 12, MUTED, false);
        fr.setGravity(Gravity.CENTER);
        fr.setPadding(0, dp(this, 6), 0, dp(this, 6));
        fr.setOnClickListener(v -> openUrl("https://t.me/wazifati_bot?start=report_" + j.id));
        l.addView(fr, textIdx + 1);

        // 3.4: شريط ثابت أسفل التفاصيل: قدّم الآن + حفظ + مشاركة
        LinearLayout foot = row(this);
        foot.setBackgroundColor(CARD);
        foot.setElevation(dp(this, 8));
        foot.setPadding(dp(this, 12), dp(this, 10), dp(this, 12), dp(this, 12));
        final ScrollView sv = (ScrollView) l.getParent();
        Button now = button(this, j.tender() ? "📝 الوثائق والتقديم" : "✋ قدّم الآن", true);
        now.setTextSize(16);
        now.setMinHeight(dp(this, 50));
        now.setOnClickListener(v -> {
            if (j.apply.startsWith("mailto:")) { trackApply(j, "📧 إيميل"); sendApplyMail(j, j.apply.substring(7).split("\\?")[0], applyMessage(j)); }
            else if (!j.apply.isEmpty()) { trackApply(j, "🔗 رابط التقديم"); openUrl(j.apply); }
            else if (qaView != null) sv.smoothScrollTo(0, Math.max(0, qaView.getTop() - dp(this, 8)));
            else sv.smoothScrollTo(0, Math.max(0, tc.getTop() - dp(this, 8)));
        });
        foot.addView(now, new LinearLayout.LayoutParams(0, dp(this, 50), 1));
        if (!guest()) {
            fav.setText(Store.set(this, "favs").contains(id) ? "⭐" : "☆");
            fav.setTextSize(20);
            fav.setOnClickListener(v -> {
                boolean on = Store.toggle(this, "favs", id);
                fav.setText(on ? "⭐" : "☆");
                Toast.makeText(this, on ? (Store.bool(this, "remind") && Store.daysLeft(j) != Integer.MIN_VALUE ? "⭐ حُفظت — سيصلك تذكير قبل يوم من الإغلاق" : "⭐ حُفظت") : "أُزيلت من المحفوظة", Toast.LENGTH_SHORT).show();
                Sync.pushPrefs(this);
            });
            LinearLayout.LayoutParams fp = new LinearLayout.LayoutParams(dp(this, 54), dp(this, 50));
            fp.rightMargin = dp(this, 8);
            foot.addView(fav, fp);
        }
        share.setText("↗");
        share.setTextSize(20);
        LinearLayout.LayoutParams spp = new LinearLayout.LayoutParams(dp(this, 54), dp(this, 50));
        spp.rightMargin = dp(this, 8);
        foot.addView(share, spp);
        ((ViewGroup) sv.getParent()).addView(foot);

        d.setOnDismissListener(x -> { if (adapter != null) adapter.set(adapter.items); });
        d.show();
    }

    /** 3.4: مربع العدّ التنازلي — الأيام الباقية بلون الاستعجال (أحمر ≤2، برتقالي ≤7، أخضر، رمادي بلا موعد) */
    private LinearLayout countdownBox(Store.Job j, int size) {
        int d = Store.daysLeft(j);
        int bg, fg;
        String num, lbl;
        if (d == Integer.MIN_VALUE) { bg = DARK ? 0xFF2A3038 : 0xFFEEF1F6; fg = MUTED; num = "—"; lbl = "بلا موعد"; }
        else if (d < 0) { bg = DARK ? 0xFF2A3038 : 0xFFEEF1F6; fg = MUTED; num = "✕"; lbl = "انتهى"; }
        else if (d <= 2) { bg = RED; fg = Color.WHITE; num = d == 0 ? "!" : String.valueOf(d); lbl = d == 0 ? "اليوم" : d == 1 ? "يوم" : "يومان"; }
        else if (d <= 7) { bg = DARK ? 0xFF3A2A12 : 0xFFFFF1E0; fg = DARK ? ORANGE : 0xFFA65400; num = String.valueOf(d); lbl = "أيام"; }
        else { bg = DARK ? 0xFF1F3A27 : 0xFFE6F4EA; fg = DARK ? GREEN : 0xFF1E6B30; num = String.valueOf(d); lbl = d <= 10 ? "أيام" : "يوماً"; }
        LinearLayout b = new LinearLayout(this);
        b.setOrientation(LinearLayout.VERTICAL);
        b.setGravity(Gravity.CENTER);
        b.setBackground(round(this, bg, 12));
        b.setPadding(0, dp(this, 8), 0, dp(this, 8));
        b.setMinimumHeight(dp(this, size - 6));
        TextView n = text(this, num, size >= 64 ? 28 : 24, fg, true);
        n.setGravity(Gravity.CENTER);
        n.setIncludeFontPadding(false);
        b.addView(n);
        TextView t = text(this, lbl, 11.5f, fg, false);
        t.setGravity(Gravity.CENTER);
        b.addView(t);
        return b;
    }

    private LinearLayout.LayoutParams weight() {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, -2, 1);
        p.leftMargin = dp(this, 3);
        p.rightMargin = dp(this, 3);
        return p;
    }

    private void addInfo(LinearLayout c, String k, String v) {
        if (v == null || v.isEmpty()) return;
        TextView t = text(this, k + ":  " + v, 14, TEXT, false);
        t.setPadding(0, dp(this, 6), 0, 0);
        c.addView(t);
    }

    private void openUrl(String u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u))); }
        catch (Exception e) { Toast.makeText(this, "لا يوجد تطبيق لفتح الرابط", Toast.LENGTH_SHORT).show(); }
    }


    // ===== تبويب التعلّم (2.7): دورات وورشات تُجمع من نفس المصادر =====
    private JSONArray learnItems = new JSONArray();
    private int learnLocked = 0;
    private int learnMode = 0;            // 0 دورات جديدة، 1 دليل المهارات
    private Set<String> learnOnly = null; // مهارات وظيفة محددة (من تفاصيل الوظيفة)
    private boolean learnFiles = true;
    private String learnSec = "";   // 4.0: تصفية حسب قسم البوت الأصلي
    private boolean learnFree = true, learnLangAr = true, learnLangEn = true;
    private String learnQuery = "";
    private LinearLayout learnList;

    private View learnScreen() {
        ScrollView sv = new ScrollView(this);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(this, 12), dp(this, 8), dp(this, 12), dp(this, 16));
        sv.addView(l);
        LinearLayout seg = row(this);
        TextView mNew = chip(this, "🆕 دورات جديدة", learnMode == 0), mGuide = chip(this, "📚 دليل المهارات", learnMode == 1);
        mNew.setOnClickListener(v -> { learnMode = 0; learnOnly = null; show(T_LEARN); });
        mGuide.setOnClickListener(v -> { learnMode = 1; learnOnly = null; show(T_LEARN); });
        seg.addView(mNew, new LinearLayout.LayoutParams(0, -2, 1));
        seg.addView(mGuide, new LinearLayout.LayoutParams(0, -2, 1));
        mNew.setGravity(Gravity.CENTER); mGuide.setGravity(Gravity.CENTER);
        l.addView(seg, lpm(this, -1, -2, 0, 10));
        if (learnMode == 1) {
            LinearLayout g = new LinearLayout(this);
            g.setOrientation(LinearLayout.VERTICAL);
            l.addView(g);
            final Set<String> only = learnOnly;
            renderLearn(g, only);
            Context app = getApplicationContext();
            final boolean empty = Skills.list(this).length() == 0;
            new Thread(() -> {
                Skills.refresh(app, empty);
                if (empty) ui.post(() -> { if (!isFinishing() && tab == T_LEARN && learnMode == 1 && Skills.list(this).length() > 0) renderLearn(g, only); });
            }).start();
            return sv;
        }
        // ===== 2.8.1: يُعرض فقط ما يخصّ الشخص (اختصاصاته + سيرته + مجالاته المختارة) أو بحثه =====
        EditText q = input("🔍 ابحث: مجال، مهارة، منصة…");
        q.setSingleLine(true);
        q.setText(learnQuery);
        l.addView(q, lpm(this, -1, -2, 0, 6));

        LinearLayout chips = row(this);
        TextView cMine = chip(this, "⚙️ مجالاتي", false), cFree = chip(this, "🆓 مجاني فقط", learnFree),
                cFiles = chip(this, "📄 ملفات وكتب", learnFiles), cAr = chip(this, "عربي", learnLangAr), cEn = chip(this, "English", learnLangEn);
        cMine.setOnClickListener(v -> interestsDialog());
        cFree.setOnClickListener(v -> { learnFree = !learnFree; setChip(this, cFree, learnFree); fillLearn(); });
        cFiles.setOnClickListener(v -> { learnFiles = !learnFiles; setChip(this, cFiles, learnFiles); fillLearn(); });
        cAr.setOnClickListener(v -> { learnLangAr = !learnLangAr; setChip(this, cAr, learnLangAr); fillLearn(); });
        cEn.setOnClickListener(v -> { learnLangEn = !learnLangEn; setChip(this, cEn, learnLangEn); fillLearn(); });
        chips.addView(cMine); chips.addView(cFree); chips.addView(cFiles); chips.addView(cAr); chips.addView(cEn);
        if (Store.admin(this)) {
            TextView cAll = chip(this, "👁 الكل (مراجعة)", learnAll);
            cAll.setOnClickListener(v -> { learnAll = !learnAll; setChip(this, cAll, learnAll); loadLearn(); });
            chips.addView(cAll);
        }
        HorizontalScrollView hs = new HorizontalScrollView(this);
        hs.setHorizontalScrollBarEnabled(false);
        hs.addView(chips);
        l.addView(hs, lpm(this, -1, -2, 0, 8));

        learnList = new LinearLayout(this);
        learnList.setOrientation(LinearLayout.VERTICAL);
        l.addView(learnList);
        TextView more = text(this, "🔎 لم تجد ما تريد؟ منصات موصى بها وبحث في يوتيوب وتيليغرام ←", 14, PRIMARY, true);
        more.setPadding(0, dp(this, 12), 0, dp(this, 8));
        more.setOnClickListener(v -> { learnMode = 1; learnOnly = null; show(T_LEARN); });
        l.addView(more);
        Runnable[] pend = new Runnable[1];
        q.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(android.text.Editable e) {
                learnQuery = e.toString().trim();
                if (pend[0] != null) ui.removeCallbacks(pend[0]);
                pend[0] = () -> loadLearn();
                ui.postDelayed(pend[0], 700);
            }
        });
        try { learnItems = new JSONArray(Store.p(this).getString(learnCacheKey(), "[]")); } catch (Exception e) { learnItems = new JSONArray(); }
        learnLocked = Store.p(this).getInt("learn_locked", 0);
        fillLearn();
        loadLearn();
        return sv;
    }

    private boolean learnAll = false;
    private String learnWhyEmpty = "";

    private static final String[][] INTERESTS = {
            {"finance", "محاسبة ومالية"}, {"admin", "إدارة وموارد بشرية"}, {"management", "إدارة مشاريع وتنسيق"},
            {"meal", "متابعة وتقييم MEAL"}, {"protection", "حماية وإدارة حالة ودعم نفسي"}, {"health", "صحة وتمريض وتغذية"},
            {"education", "تعليم وتدريس"}, {"engineering", "هندسة"}, {"oil", "نفط وطاقة"}, {"it", "برمجة وتقنية"},
            {"logistics", "لوجستيات ومشتريات"}, {"wash", "مياه وإصحاح"}, {"livelihoods", "سبل عيش وزراعة"},
            {"media", "إعلام وتواصل وترجمة"}, {"legal", "قانون"}, {"sales", "تسويق ومبيعات"}};

    /** اهتمامات الشخص: اختصاصات فلتري + اختصاصات سيرته + مجالاته المختارة، وكلمات من مهاراته ومسمّياته. */
    private String learnBasis = "";

    /** الأولوية: مجالاتي المختارة ← وإلا اختصاصات فلتري ← وإلا سيرتي الذاتية. الاختيار الصريح يلغي ما بعده. */
    private JSONObject learnInterests() {
        Set<String> specs = new LinkedHashSet<>(Store.set(this, "learn_int"));
        List<String> terms = new ArrayList<>();
        if (!specs.isEmpty()) learnBasis = "مجالاتي";
        else {
            specs.addAll(Store.set(this, "specs"));
            specs.remove("other"); specs.remove("tender"); specs.remove("training");
            if (!specs.isEmpty()) learnBasis = "فلتري";
            else {
                Match.Profile pf = Match.profile(this);
                if (pf != null) {
                    specs.addAll(pf.specs.keySet());
                    for (String x : pf.skills) if (terms.size() < 40) terms.add(x);
                    for (String x : pf.titles) if (terms.size() < 55) terms.add(x);
                    learnBasis = "سيرتي الذاتية";
                } else learnBasis = "";
            }
        }
        specs.remove("other"); specs.remove("tender");
        learnBasisSpecs = Labels.names(Labels.SPECS, String.join(",", specs));
        JSONObject b = new JSONObject();
        try {
            b.put("specs", new JSONArray(specs));
            b.put("terms", new JSONArray(terms));
            if (!learnQuery.isEmpty()) b.put("q", learnQuery);
            if (learnAll) b.put("all", true);
        } catch (Exception ignored) { }
        return b;
    }

    private String learnBasisSpecs = "";

    private String learnCacheKey() { return "learn_find_" + (learnAll ? "all" : Integer.toHexString(learnInterests().toString().hashCode())); }

    private void loadLearn() {
        JSONObject body = learnInterests();
        boolean noInterest = body.optJSONArray("specs").length() == 0 && body.optJSONArray("terms").length() == 0;
        if (noInterest && learnQuery.isEmpty() && !learnAll) {
            learnItems = new JSONArray();
            learnWhyEmpty = "pick";
            fillLearn();
            return;
        }
        learnWhyEmpty = "";
        final String key = learnCacheKey(), qAt = learnQuery;
        Context app = getApplicationContext();
        new Thread(() -> {
            JSONObject r = null;
            try { r = Api.post("/learn/find", body); } catch (Throwable ignored) { }
            final JSONObject rr = r;
            ui.post(() -> {
                if (isFinishing() || tab != T_LEARN || learnMode != 0 || !qAt.equals(learnQuery)) return;
                if (rr == null) { if (learnItems.length() == 0) learnWhyEmpty = "net"; fillLearn(); return; }
                learnItems = rr.optJSONArray("items") != null ? rr.optJSONArray("items") : new JSONArray();
                learnLocked = rr.optInt("locked");
                if (learnQuery.isEmpty()) Store.p(app).edit().putString(key, learnItems.toString()).putInt("learn_locked", learnLocked).apply();
                fillLearn();
            });
        }).start();
    }

    private void interestsDialog() {
        Set<String> cur = new LinkedHashSet<>(Store.set(this, "learn_int"));
        String[] names = new String[INTERESTS.length];
        boolean[] on = new boolean[INTERESTS.length];
        for (int i = 0; i < INTERESTS.length; i++) { names[i] = INTERESTS[i][1]; on[i] = cur.contains(INTERESTS[i][0]); }
        new AlertDialog.Builder(this).setTitle("مجالاتك في التعلّم (إن تركتها فارغة نستخدم اختصاصات «فلتري»)")
                .setMultiChoiceItems(names, on, (d, w, c) -> on[w] = c)
                .setPositiveButton("حفظ", (d, w) -> {
                    Set<String> n = new LinkedHashSet<>();
                    for (int i = 0; i < INTERESTS.length; i++) if (on[i]) n.add(INTERESTS[i][0]);
                    Store.putSet(this, "learn_int", n);
                    show(T_LEARN);
                })
                .setNegativeButton("إلغاء", null).show();
    }

    private void fillLearn() {
        if (learnList == null) return;
        learnList.removeAllViews();
        if ("pick".equals(learnWhyEmpty)) {
            LinearLayout c = card(this);
            c.addView(text(this, "🎯 ماذا تريد أن تتعلّم؟", 16, TEXT, true));
            c.addView(text(this, "نعرض لك فقط ما يخصّك. اختر مجالاتك، أو حدّد اختصاصك في «فلتري»، أو ارفع سيرتك الذاتية، أو ابحث بكلمة.", 13, MUTED, false), lpm(this, -1, -2, 4, 8));
            Button b = button(this, "⚙️ اختيار مجالاتي", true);
            b.setOnClickListener(v -> interestsDialog());
            c.addView(b);
            learnList.addView(c);
            return;
        }
        if (learnQuery.isEmpty() && !learnAll && !learnBasis.isEmpty()) {
            TextView bs = text(this, "🎯 نعرض حسب " + learnBasis + ": " + learnBasisSpecs + "  ← تغيير", 12, PRIMARY, true);
            bs.setPadding(dp(this, 2), 0, dp(this, 2), dp(this, 8));
            bs.setOnClickListener(v -> interestsDialog());
            learnList.addView(bs);
        }
        String today = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(new java.util.Date());
        // 4.0: شريط الأقسام (أكثر 8 أقسام في النتائج) — تصفية بضغطة
        java.util.LinkedHashMap<String, Integer> secs = new java.util.LinkedHashMap<>();
        for (int i = 0; i < learnItems.length(); i++) { JSONObject it = learnItems.optJSONObject(i); String sc = it == null ? "" : it.optString("sc"); if (!sc.isEmpty()) secs.put(sc, (secs.containsKey(sc) ? secs.get(sc) : 0) + 1); }
        if (secs.size() > 1 || !learnSec.isEmpty()) {
            java.util.List<java.util.Map.Entry<String, Integer>> es = new java.util.ArrayList<>(secs.entrySet());
            java.util.Collections.sort(es, (a, b2) -> b2.getValue() - a.getValue());
            LinearLayout sr = row(this);
            TextView all = chip(this, "📚 كل الأقسام", learnSec.isEmpty());
            all.setOnClickListener(v -> { learnSec = ""; fillLearn(); });
            sr.addView(all);
            for (int i = 0; i < Math.min(8, es.size()); i++) {
                final String name = es.get(i).getKey();
                TextView ch = chip(this, "📁 " + name + " (" + es.get(i).getValue() + ")", name.equals(learnSec));
                ch.setOnClickListener(v -> { learnSec = name.equals(learnSec) ? "" : name; Sync.ev(jo("k", "lsec")); fillLearn(); });
                sr.addView(ch);
            }
            HorizontalScrollView hs = new HorizontalScrollView(this);
            hs.setHorizontalScrollBarEnabled(false);
            hs.addView(sr);
            learnList.addView(hs, lpm(this, -1, -2, 0, 8));
        }
        int shown = 0;
        for (int i = 0; i < learnItems.length() && shown < 150; i++) {
            JSONObject it = learnItems.optJSONObject(i);
            if (it == null) continue;
            boolean ar = "ar".equals(it.optString("l")), fl = !it.optString("ft").isEmpty();
            if ((ar && !learnLangAr) || (!ar && !learnLangEn)) continue;
            if (fl && !learnFiles) continue;
            if (!learnSec.isEmpty() && !learnSec.equals(it.optString("sc"))) continue;
            if (!fl && learnFree && it.optInt("f") != 1) continue;
            String dl = it.optString("d");
            if (!dl.isEmpty() && dl.compareTo(today) < 0) continue;
            learnList.addView(learnCard(it), lpm(this, -1, -2, 0, 8));
            shown++;
        }
        if (shown == 0) learnList.addView(text(this, "net".equals(learnWhyEmpty) ? "تعذّر الاتصال. اسحب للتحديث أو جرّب لاحقاً."
                : !learnQuery.isEmpty() ? "لا نتائج لبحثك. جرّب كلمة أخرى."
                : learnItems.length() == 0 ? "لا يوجد حالياً ما يطابق مجالاتك. نجمع الجديد كل ساعة؛ جرّب إضافة مجالات من «⚙️ مجالاتي» أو ابحث بكلمة."
                : "لا نتائج بهذه الفلاتر. جرّب إلغاء «مجاني فقط».", 14, MUTED, false), lpm(this, -1, -2, 8, 8));
        if (guest() && learnLocked > 0) {
            LinearLayout lk = card(this);
            lk.addView(text(this, "🔒 يوجد " + learnLocked + " عنصر آخر يناسبك. سجّل الدخول بحساب غوغل لعرضها كلها.", 14, TEXT, true));
            learnList.addView(lk, lpm(this, -1, -2, 8, 0));
        }
    }

    private View learnCard(JSONObject it) {
        LinearLayout c = card(this);
        boolean isFile = !it.optString("ft").isEmpty();
        if (it.optInt("hid") == 1) c.addView(text(this, "🙈 مخفي" + (it.optInt("rp") > 0 ? " • بلاغات: " + it.optInt("rp") : ""), 11, RED, true));
        c.addView(text(this, (isFile ? "📄 " : "") + it.optString("t"), 16, TEXT, true));
        if (!it.optString("w").isEmpty()) c.addView(text(this, "✨ لأنك مهتم بـ: " + it.optString("w"), 12, PRIMARY, false), lpm(this, -1, -2, 2, 0));
        LinearLayout pr = row(this);
        if (!it.optString("sc").isEmpty()) pr.addView(pill(this, "📁 " + it.optString("sc"), OK_BG));
        if (isFile) pr.addView(pill(this, it.optString("ft").toUpperCase() + (it.optString("fs").isEmpty() ? "" : " • " + it.optString("fs")), INFO_BG));
        if (!isFile && it.optInt("f") == 1) pr.addView(pill(this, "🆓 مجاني", OK_BG));
        if (it.optInt("c") == 1) pr.addView(pill(this, "🏅 شهادة", INFO_BG));
        pr.addView(pill(this, "ar".equals(it.optString("l")) ? "عربي" : "English", INFO_BG));
        if (!it.optString("d").isEmpty()) pr.addView(pill(this, "⏳ حتى " + it.optString("d"), WARN_BG));
        HorizontalScrollView hs = new HorizontalScrollView(this);
        hs.setHorizontalScrollBarEnabled(false);
        hs.addView(pr);
        c.addView(hs, lpm(this, -1, -2, 6, 0));
        String x = it.optString("x").replace("\n", " ");
        if (!isFile && !x.isEmpty()) c.addView(text(this, x.length() > 160 ? x.substring(0, 160) + "…" : x, 13, MUTED, false), lpm(this, -1, -2, 6, 0));
        if (!it.optString("p").isEmpty()) c.addView(text(this, "المصدر: " + it.optString("p"), 11, MUTED, false), lpm(this, -1, -2, 4, 0));
        if (!it.optString("h").isEmpty()) c.addView(text(this, "🧭 " + it.optString("h"), 12, PRIMARY, false), lpm(this, -1, -2, 4, 0));
        final String u = it.optString("a");
        final int id = it.optInt("id");
        Button b = button(this, isFile ? "📥 فتح في تيليغرام" : "فتح الدورة", true);
        final String sc0 = it.optString("sc");
        b.setOnClickListener(v -> { if (!u.isEmpty()) { if (isFile) Sync.ev(jo("k", "lib", "id", id, "sec", sc0)); openUrl(u); } });
        c.addView(b, lpm(this, -1, -2, 8, 0));
        LinearLayout acts = row(this);
        if (Store.admin(this)) {
            boolean hid = it.optInt("hid") == 1;
            TextView h = text(this, hid ? "👁 إظهار" : "🙈 إخفاء", 12, PRIMARY, true);
            h.setPadding(0, dp(this, 8), dp(this, 16), 0);
            h.setOnClickListener(v -> post("/admin/learn/hide", jo("id", id, "hide", !hid), r -> { Toast.makeText(this, hid ? "أُظهر" : "أُخفي", Toast.LENGTH_SHORT).show(); c.setAlpha(hid ? 1f : 0.4f); }));
            TextView j = text(this, "➡️ نقل للفرص", 12, PRIMARY, true);
            j.setPadding(0, dp(this, 8), dp(this, 16), 0);
            j.setOnClickListener(v -> post("/admin/learn/tojob", jo("id", id), r -> { Toast.makeText(this, "نُقل إلى الفرص", Toast.LENGTH_SHORT).show(); c.setVisibility(View.GONE); }));
            acts.addView(h); acts.addView(j);
        } else if (!guest()) {
            TextView rp = text(this, "🚩 ليس تعليمياً / إبلاغ", 12, MUTED, false);
            rp.setPadding(0, dp(this, 8), 0, 0);
            rp.setOnClickListener(v -> post("/learn/report", jo("id", id), r -> { Toast.makeText(this, "شكراً، سيراجعه المشرف", Toast.LENGTH_SHORT).show(); c.setVisibility(View.GONE); }));
            acts.addView(rp);
        }
        if (acts.getChildCount() > 0) c.addView(acts);
        return c;
    }

    // =====================================================================
    // قسم التعلّم (2.6)
    // =====================================================================
    private boolean learnAr = true;

    private void learnDialog(Set<String> only) {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog(only == null ? "🎓 تعلّم: مراجع وكورسات" : "🎓 تعلّم ما ينقصك", dh);
        dh[0].show();
        renderLearn(l, only);
        Context app = getApplicationContext();
        new Thread(() -> {
            Skills.refresh(app, true);
            ui.post(() -> { if (dh[0].isShowing() && !isFinishing()) renderLearn(l, only); });
        }).start();
    }

    private void renderLearn(LinearLayout l, Set<String> only) {
        l.removeAllViews();
        EditText q = input(only == null ? "🔍 ابحث عن مهارة أو موضوع: إكسل، MEAL، أوتوكاد…" : "موضوع البحث الخارجي");
        q.setSingleLine(true);
        String first = "";
        if (only != null) {
            JSONArray all = Skills.list(this);
            for (int i = 0; i < all.length() && first.isEmpty(); i++) {
                JSONObject sk = all.optJSONObject(i);
                if (sk != null && only.contains(sk.optString("id"))) first = learnAr && !sk.optString("ar").isEmpty() ? sk.optString("ar") : sk.optString("en");
            }
            q.setText(first);
        }
        l.addView(q, lpm(this, -1, -2, 0, 8));
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        LinearLayout lr = row(this);
        TextView cAr = chip(this, "عربي", learnAr), cEn = chip(this, "English", !learnAr);
        cAr.setOnClickListener(v -> { learnAr = true; setChip(this, cAr, true); setChip(this, cEn, false); fillSkills(body, only, q.getText().toString()); });
        cEn.setOnClickListener(v -> { learnAr = false; setChip(this, cAr, false); setChip(this, cEn, true); fillSkills(body, only, q.getText().toString()); });
        lr.addView(text(this, "لغة المصادر:  ", 13, MUTED, false));
        lr.addView(cAr);
        lr.addView(cEn, lpm(this, -2, -2, 0, 0));
        l.addView(lr, lpm(this, -1, -2, 0, 8));
        l.addView(body);
        fillSkills(body, only, q.getText().toString());
        if (only == null) q.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(android.text.Editable e) { fillSkills(body, null, e.toString()); }
        });

        l.addView(platformsCard(q), lpm(this, -1, -2, 8, 0));

        LinearLayout ex = card(this);
        ex.addView(text(this, "🔎 لم تجد ما تبحث عنه؟ ابحث في:", 15, TEXT, true));
        String[][] sites = {
                {"▶️ يوتيوب", "https://www.youtube.com/results?search_query="},
                {"🔎 غوغل", "https://www.google.com/search?q="},
                {"✈️ تيليغرام", "https://www.google.com/search?q=site%3At.me+"},
                {"💬 ريديت", "https://www.reddit.com/search/?q="},
                {"💼 لينكدإن", "https://www.linkedin.com/search/results/content/?keywords="},
                {"📘 فيسبوك", "https://www.facebook.com/search/posts/?q="},
        };
        for (int i = 0; i < sites.length; i += 2) {
            LinearLayout rr = row(this);
            for (int k = i; k < i + 2 && k < sites.length; k++) {
                final String[] st = sites[k];
                Button b = button(this, st[0], false);
                b.setOnClickListener(v -> {
                    String t = q.getText().toString().trim();
                    if (t.isEmpty()) { Toast.makeText(this, "اكتب الموضوع أولاً", Toast.LENGTH_SHORT).show(); return; }
                    try { openUrl(st[1] + java.net.URLEncoder.encode(t + (learnAr ? " دورة شرح" : " course tutorial"), "UTF-8")); } catch (Exception ignored) { }
                });
                LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(0, -2, 1);
                bp.setMargins(dp(this, 3), dp(this, 3), dp(this, 3), 0);
                rr.addView(b, bp);
            }
            ex.addView(rr);
        }
        l.addView(ex, lpm(this, -1, -2, 8, 8));
    }

    /** منصات تعلّم موصى بها: فتح الموقع، أو بحث داخله بموضوع خانة البحث. */
    private View platformsCard(EditText q) {
        LinearLayout c = card(this);
        c.addView(text(this, "🏫 منصات موصى بها", 15, TEXT, true));
        c.addView(text(this, "اكتب موضوعاً في خانة البحث أعلاه ثم اضغط منصة للبحث داخلها، أو اضغطها مباشرة لفتحها.", 12, MUTED, false), lpm(this, -1, -2, 2, 6));
        String[][] ps = {
                {"إدراك", "edraak.org", "عربي • مجاني بشهادة"},
                {"رواق", "rwaq.org", "عربي • مساقات جامعية"},
                {"أكاديمية حسوب", "academy.hsoub.com", "عربي • برمجة وتصميم"},
                {"دروب", "doroob.sa", "عربي • مهارات وظيفية"},
                {"Kaya", "kayaconnect.org", "عربي/English • عمل إنساني ومنظمات"},
                {"DisasterReady", "disasterready.org", "English • إنساني وحماية"},
                {"MSF Tembo", "tembo.msf.org", "English • صحة عامة"},
                {"Coursera", "coursera.org", "English/عربي • مساعدة مالية للشهادة"},
                {"edX", "edx.org", "English • جامعات عالمية"},
                {"Alison", "alison.com", "English • شهادات مجانية"},
                {"Khan Academy", "ar.khanacademy.org", "عربي • أساسيات"},
                {"Microsoft Learn", "learn.microsoft.com", "English • تقنية"},
        };
        for (String[] p : ps) {
            LinearLayout r = row(this);
            r.setPadding(0, dp(this, 7), 0, dp(this, 7));
            LinearLayout tx = new LinearLayout(this);
            tx.setOrientation(LinearLayout.VERTICAL);
            tx.addView(text(this, "🌐 " + p[0], 14, PRIMARY, true));
            tx.addView(text(this, p[2], 11, MUTED, false));
            r.addView(tx, new LinearLayout.LayoutParams(0, -2, 1));
            r.setOnClickListener(v -> {
                String t = q.getText().toString().trim();
                try {
                    openUrl(t.isEmpty() ? "https://" + p[1] : "https://www.google.com/search?q=" + java.net.URLEncoder.encode("site:" + p[1] + " " + t, "UTF-8"));
                } catch (Exception ignored) { }
            });
            c.addView(r);
        }
        return c;
    }

    private void fillSkills(LinearLayout body, Set<String> only, String query) {
        body.removeAllViews();
        JSONArray all = Skills.list(this);
        String qn = Search.light(query).trim();
        String lastCat = null;
        int shown = 0;
        for (int i = 0; i < all.length(); i++) {
            JSONObject sk = all.optJSONObject(i);
            if (sk == null) continue;
            if (only != null && !only.contains(sk.optString("id"))) continue;
            if (only == null && !qn.isEmpty()) {
                StringBuilder hay = new StringBuilder(sk.optString("ar") + " " + sk.optString("en"));
                JSONArray al = sk.optJSONArray("al");
                if (al != null) for (int k = 0; k < al.length(); k++) hay.append(' ').append(al.optString(k));
                if (!Search.light(hay.toString()).contains(qn)) continue;
            }
            String cat = sk.optString("cat");
            if (!cat.equals(lastCat)) { body.addView(section(cat.isEmpty() ? "أخرى" : cat)); lastCat = cat; }
            body.addView(skillCard(sk), lpm(this, -1, -2, 0, 8));
            shown++;
        }
        if (shown == 0) body.addView(text(this, all.length() == 0
                ? "نجهّز الآن مصادر وكورسات لأكثر المهارات طلباً في الوظائف. في الأثناء ابحث بالأزرار أدناه."
                : "لا نتائج في الدليل لهذا البحث. جرّب الأزرار أدناه.", 14, MUTED, false), lpm(this, -1, -2, 8, 8));
    }

    private View skillCard(JSONObject sk) {
        LinearLayout c = card(this);
        String ar = sk.optString("ar"), en = sk.optString("en");
        c.addView(text(this, ar + (!ar.isEmpty() && !en.isEmpty() ? "  •  " : "") + en, 16, TEXT, true));
        JSONArray ls = sk.optJSONArray("links");
        if (ls == null) return c;
        String want = learnAr ? "ar" : "en";
        for (int pass = 0; pass < 2; pass++) {
            for (int i = 0; i < ls.length(); i++) {
                JSONObject lk = ls.optJSONObject(i);
                if (lk == null) continue;
                boolean match = want.equals(lk.optString("l", "ar"));
                if ((pass == 0) != match) continue;
                final String u = lk.optString("u");
                String ty = lk.optString("ty", "site");
                String icon = ty.equals("course") ? "🎓" : ty.equals("video") ? "▶️" : ty.equals("playlist") ? "📺" : ty.equals("channel") ? "📡" : ty.equals("telegram") ? "✈️" : ty.equals("doc") ? "📄" : "🌐";
                LinearLayout r = row(this);
                r.setPadding(0, dp(this, 8), 0, dp(this, 2));
                LinearLayout tx = new LinearLayout(this);
                tx.setOrientation(LinearLayout.VERTICAL);
                tx.addView(text(this, icon + " " + lk.optString("t"), 14, PRIMARY, true));
                tx.addView(text(this, "en".equals(lk.optString("l")) ? "English" : "عربي", 11, MUTED, false));
                tx.setOnClickListener(v -> openUrl(u));
                r.addView(tx, new LinearLayout.LayoutParams(0, -2, 1));
                TextView rep = text(this, "⚠", 16, MUTED, false);
                rep.setPadding(dp(this, 12), dp(this, 6), dp(this, 4), dp(this, 6));
                rep.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("الإبلاغ عن أن هذا الرابط لا يعمل أو لم يعد مناسباً؟")
                        .setPositiveButton("إبلاغ", (d, w) -> {
                            if (guest()) { Toast.makeText(this, "سجّل الدخول لتتمكن من الإبلاغ", Toast.LENGTH_SHORT).show(); return; }
                            post("/link/report", jo("skill", sk.optString("id"), "url", u), x -> Toast.makeText(this, "شكراً، سنراجع الرابط", Toast.LENGTH_SHORT).show());
                        }).setNegativeButton("إلغاء", null).show());
                r.addView(rep);
                c.addView(r);
            }
        }
        return c;
    }

    // ===== الأدمن: دليل المهارات =====
    // ===== 3.0: قناة الإصدارات (تجريبي/منشور) + إيقاف النسخ القديمة =====
    private void adminReleases() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("الإصدارات والنسخ القديمة", dh);
        dh[0].show();
        LinearLayout rc = card(this);
        rc.addView(text(this, "📦 الإصدارات", 16, TEXT, true));
        TextView info = text(this, "⏳ جارٍ التحقق من GitHub…", 14, MUTED, false);
        rc.addView(info, lpm(this, -1, -2, 6, 8));
        Button pub = button(this, "📢 نشر للمستخدمين", true);
        pub.setVisibility(View.GONE);
        rc.addView(pub);
        rc.addView(text(this, "كل نسخة جديدة تُبنى «تجريبية»: تصلك أنت والأدمنية فقط. حين تقرر، اضغط «نشر للمستخدمين» ثم في صفحة GitHub اضغط Run workflow؛ فيصل التحديث للجميع مرة واحدة مع «ما الجديد» مجمّعاً.", 12, MUTED, false), lpm(this, -1, -2, 8, 0));
        l.addView(rc, lpm(this, -1, -2, 0, 12));
        new Thread(() -> {
            String[] ch = null;
            try { ch = Updater.channels(); } catch (Throwable ignored) { }
            final String[] fc = ch;
            ui.post(() -> {
                if (fc == null) { info.setText("تعذّر الاتصال بـ GitHub"); return; }
                info.setText("👥 عند المستخدمين: " + (fc[0].isEmpty() ? "—" : fc[0]) + "\n🧪 أحدث تجريبية: " + (fc[1].isEmpty() ? "لا يوجد (المنشورة هي الأحدث)" : fc[1]) + "\n📱 المثبّتة عندك: " + Updater.current(this));
                info.setTextColor(TEXT);
                if (!fc[1].isEmpty()) {
                    pub.setText("📢 نشر " + fc[1] + " للمستخدمين");
                    pub.setVisibility(View.VISIBLE);
                    pub.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("نشر " + fc[1] + " للمستخدمين؟")
                            .setMessage("ستُفتح صفحة GitHub: اضغط «Run workflow» ثم الزر الأخضر. خلال دقيقة يظهر التحديث لكل المستخدمين.")
                            .setPositiveButton("متابعة", (d, w) -> openUrl("https://github.com/makanona-team/wazifati/actions/workflows/publish.yml"))
                            .setNegativeButton("إلغاء", null).show());
                }
            });
        }).start();

        LinearLayout lc = card(this);
        lc.addView(text(this, "🧓 النسخ القديمة (أقدم من 3.0)", 16, TEXT, true));
        TextView ls = text(this, "⏳", 13, MUTED, false);
        lc.addView(ls, lpm(this, -1, -2, 6, 8));
        String[] modes = {"لا إيقاف", "إيقاف 1.8 وأقدم (لا تملك التحديث الإجباري) — المعروفة من حسابها فقط", "إيقاف كل نسخة أقدم من 3.0"};
        LinearLayout ml = new LinearLayout(this);
        ml.setOrientation(LinearLayout.VERTICAL);
        lc.addView(ml);
        lc.addView(text(this, "الموقوفة لا تصلها الفرص، بل بطاقة واحدة وإعلان يدعوانها لتحميل النسخة الجديدة. الترتيب الآمن: انشر النسخة للمستخدمين ← فعّل التحديث الإجباري (أدنى نسخة) ← بعد يوم أو يومين «إيقاف كل نسخة أقدم من 3.0».", 12, MUTED, false), lpm(this, -1, -2, 8, 0));
        l.addView(lc);
        Res[] show = new Res[1];
        show[0] = r -> {
            int mode = r.optInt("mode");
            JSONObject bv = r.optJSONObject("byVer");
            StringBuilder sb = new StringBuilder("أجهزة قديمة اتصلت خلال 7 أيام: " + r.optInt("total") + " (حسابات " + r.optInt("users") + " • زوار " + r.optInt("guests") + ")");
            if (bv != null && bv.length() > 0) {
                sb.append("\nحسب النسخة: ");
                java.util.Iterator<String> it = bv.keys();
                while (it.hasNext()) { String k = it.next(); sb.append(k).append(" ×").append(bv.optInt(k)).append(it.hasNext() ? "، " : ""); }
            }
            ls.setText(sb.toString());
            ml.removeAllViews();
            for (int i = 0; i < modes.length; i++) {
                final int mi = i;
                TextView o = text(this, (i == mode ? "🔘 " : "⚪ ") + modes[i], 14, i == mode ? PRIMARY : TEXT, i == mode);
                o.setPadding(0, dp(this, 8), 0, dp(this, 8));
                o.setOnClickListener(v -> {
                    if (mi == mode) return;
                    Runnable go = () -> post("/admin/legacy", jo("mode", mi), show[0]);
                    if (mi == 2) new AlertDialog.Builder(this).setTitle("إيقاف كل النسخ الأقدم من 3.0؟")
                            .setMessage("تأكد أنك نشرت 3.0 للمستخدمين وفعّلت التحديث الإجباري، وإلا سيُوقف من لم يصله التحديث بعد.")
                            .setPositiveButton("إيقاف", (d, w) -> go.run()).setNegativeButton("إلغاء", null).show();
                    else go.run();
                });
                ml.addView(o);
            }
        };
        post("/admin/legacy", new JSONObject(), show[0]);
    }

    private void adminSkills() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("دليل المهارات", dh);
        l.addView(text(this, "جارٍ التحميل…", 14, MUTED, false));
        dh[0].show();
        get("/admin/skills/top", r -> {
            l.removeAllViews();
            JSONArray a = r.optJSONArray("skills");
            if (a == null) return;
            l.addView(text(this, "المهارات مرتّبة حسب ظهورها في آخر " + r.optInt("scanned") + " إعلان وظيفة. اضغط مهارة لإضافة روابطها؛ لا تظهر للمستخدمين إلا بعد إضافة رابط واحد على الأقل.", 13, MUTED, false));
            Button nw = button(this, "➕ مهارة جديدة", true);
            nw.setOnClickListener(v -> skillEditor(null, dh[0]));
            l.addView(nw, lpm(this, -1, -2, 8, 0));
            Button rp = button(this, "🚩 روابط مبلَّغ عنها", false);
            rp.setOnClickListener(v -> adminLinkReports());
            l.addView(rp, lpm(this, -1, -2, 6, 8));
            for (int i = 0; i < a.length(); i++) {
                JSONObject it = a.optJSONObject(i);
                if (it == null) continue;
                int nl = it.optJSONArray("links") == null ? 0 : it.optJSONArray("links").length();
                LinearLayout c = card(this);
                c.addView(text(this, it.optInt("n") + "×  " + it.optString("ar") + (it.optString("en").isEmpty() ? "" : "  •  " + it.optString("en")), 15, TEXT, true));
                c.addView(text(this, (nl > 0 ? "✅ " + nl + " رابط" : "➕ بلا روابط") + "  •  " + it.optString("cat"), 12, nl > 0 ? GREEN : MUTED, false));
                c.setOnClickListener(v -> skillEditor(it, dh[0]));
                l.addView(c, lpm(this, -1, -2, 6, 0));
            }
        });
    }

    private void skillEditor(JSONObject it, Dialog parent) {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog(it == null ? "مهارة جديدة" : "تعديل المهارة", dh);
        EditText ar = input("الاسم بالعربية"), en = input("الاسم بالإنجليزية"), cat = input("التصنيف (هندسة، منظمات، مالية…)");
        EditText al = input("كلمات المطابقة مع نص الوظيفة، مفصولة بفواصل (excel, اكسل…)");
        EditText ln = input("كل رابط في سطر:\nعنوان | الرابط | ar أو en | النوع\nالنوع: course video playlist channel telegram doc site");
        for (EditText e : new EditText[]{al, ln}) { e.setSingleLine(false); e.setMinLines(e == ln ? 6 : 3); e.setGravity(Gravity.TOP | Gravity.START); }
        ln.setTextDirection(View.TEXT_DIRECTION_LTR);
        java.util.HashMap<String, Long> checked = new java.util.HashMap<>();
        if (it != null) {
            ar.setText(it.optString("ar")); en.setText(it.optString("en")); cat.setText(it.optString("cat"));
            JSONArray aa = it.optJSONArray("aliases");
            StringBuilder sb = new StringBuilder();
            if (aa != null) for (int i = 0; i < aa.length(); i++) sb.append(i > 0 ? ", " : "").append(aa.optString(i));
            al.setText(sb);
            JSONArray la = it.optJSONArray("links");
            StringBuilder lb = new StringBuilder();
            if (la != null) for (int i = 0; i < la.length(); i++) {
                JSONObject k = la.optJSONObject(i);
                if (k == null) continue;
                lb.append(k.optString("t")).append(" | ").append(k.optString("u")).append(" | ").append(k.optString("l", "ar")).append(" | ").append(k.optString("ty", "site")).append('\n');
                checked.put(k.optString("u"), k.optLong("c"));
            }
            ln.setText(lb);
        }
        l.addView(ar, lpm(this, -1, -2, 0, 6)); l.addView(en, lpm(this, -1, -2, 0, 6)); l.addView(cat, lpm(this, -1, -2, 0, 6));
        l.addView(text(this, "كلمات المطابقة (تربط الوظيفة بالمهارة؛ العربية تُطبَّع تلقائياً)", 12, MUTED, false));
        l.addView(al, lpm(this, -1, -2, 2, 8));
        l.addView(text(this, "الروابط (تأكد أن كل رابط يعمل ومجاني قبل إضافته)", 12, MUTED, false));
        l.addView(ln, lpm(this, -1, -2, 2, 8));
        Button save = button(this, "💾 حفظ", true);
        save.setOnClickListener(v -> {
            JSONArray aliases = new JSONArray();
            for (String x : al.getText().toString().split("[,،\n]")) if (!x.trim().isEmpty()) aliases.put(x.trim());
            JSONArray links = new JSONArray();
            for (String line : ln.getText().toString().split("\n")) {
                String[] p = line.split("\\|");
                String t = "", u = "", lg = "ar", ty = "site";
                if (p.length == 1 && p[0].trim().startsWith("http")) u = p[0].trim();
                else if (p.length >= 2) { t = p[0].trim(); u = p[1].trim(); if (p.length >= 3) lg = p[2].trim().toLowerCase().startsWith("en") ? "en" : "ar"; if (p.length >= 4) ty = p[3].trim().toLowerCase(); }
                if (!u.startsWith("http")) continue;
                Long ck = checked.get(u);
                links.put(jo("t", t, "u", u, "l", lg, "ty", ty, "c", ck == null ? 0 : ck));
            }
            post("/admin/skills/save", jo("id", it == null ? "" : it.optString("id"), "ar", ar.getText().toString(), "en", en.getText().toString(),
                    "cat", cat.getText().toString(), "aliases", aliases, "links", links), r -> {
                Toast.makeText(this, "✅ تم الحفظ", Toast.LENGTH_SHORT).show();
                dh[0].dismiss(); parent.dismiss(); adminSkills();
                Skills.refresh(getApplicationContext(), true);
            });
        });
        l.addView(save, lpm(this, -1, -2, 0, 0));
        if (it != null && it.optBoolean("saved")) {
            Button del = button(this, "🗑 حذف المهارة من الدليل", false);
            del.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("حذف «" + it.optString("ar") + "» وروابطها؟")
                    .setPositiveButton("حذف", (d, w) -> post("/admin/skills/delete", jo("id", it.optString("id")), r -> { dh[0].dismiss(); parent.dismiss(); adminSkills(); }))
                    .setNegativeButton("إلغاء", null).show());
            l.addView(del, lpm(this, -1, -2, 8, 0));
        }
        dh[0].show();
    }

    private void adminLinkReports() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("روابط مبلَّغ عنها", dh);
        l.addView(text(this, "جارٍ التحميل…", 14, MUTED, false));
        dh[0].show();
        get("/admin/link-reports", r -> {
            l.removeAllViews();
            JSONArray a = r.optJSONArray("reports");
            if (a == null || a.length() == 0) { l.addView(text(this, "لا بلاغات 👌", 15, MUTED, false)); return; }
            for (int i = 0; i < a.length(); i++) {
                JSONObject it = a.optJSONObject(i);
                if (it == null) continue;
                LinearLayout c = card(this);
                c.addView(text(this, "🚩 " + it.optInt("n") + " بلاغ • مهارة: " + it.optString("skill"), 14, TEXT, true));
                c.addView(text(this, it.optString("url"), 12, PRIMARY, false));
                LinearLayout rr = row(this);
                Button op = button(this, "فتح", false);
                op.setOnClickListener(v -> openUrl(it.optString("url")));
                Button ok = button(this, "تمت المعالجة", true);
                ok.setOnClickListener(v -> post("/admin/link-reports/clear", jo("skill", it.optString("skill"), "url", it.optString("url")), x -> { dh[0].dismiss(); adminLinkReports(); }));
                rr.addView(op, new LinearLayout.LayoutParams(0, -2, 1));
                rr.addView(ok, new LinearLayout.LayoutParams(0, -2, 1));
                c.addView(rr, lpm(this, -1, -2, 6, 0));
                l.addView(c, lpm(this, -1, -2, 6, 0));
            }
        });
    }

    // ===== تعديل العنوان =====
    private void editTitleDialog(Store.Job j, Dialog parent) {
        boolean admin = Store.admin(this);
        EditText t = input("عنوان الإعلان");
        t.setText(j.title);
        t.setMinLines(2);
        EditText o = input("الجهة المعلنة (اختياري)");
        o.setText(j.org);
        o.setSingleLine(true);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(this, 18), dp(this, 8), dp(this, 18), 0);
        box.addView(t, lp(-1, -2));
        box.addView(o, lpm(this, -1, -2, 8, 0));
        new AlertDialog.Builder(this).setTitle(admin ? "✏️ تعديل العنوان والجهة" : "✏️ اقتراح تصحيح العنوان")
                .setMessage(admin ? "يُطبّق التعديل عند كل المستخدمين، ويُحفظ الأصل في «المنشورات المصححة» لتسترجعه." : "يصل اقتراحك للأدمن، وبعد موافقته يظهر العنوان الجديد للجميع.")
                .setView(box)
                .setPositiveButton("حفظ", (dd, w) -> {
                    String nt = t.getText().toString().trim(), no = o.getText().toString().trim();
                    if (nt.length() < 3) { Toast.makeText(this, "العنوان قصير جداً", Toast.LENGTH_SHORT).show(); return; }
                    post(admin ? "/admin/job/edit" : "/fix", jo("id", j.id, "title", nt, "org", no), r -> {
                        if (admin) {
                            Store.get(this).updateTitle(j.id, nt, no);
                            j.title = nt; j.org = no;
                            Toast.makeText(this, r.optBoolean("changed", true) ? "✅ تم تعديل العنوان للجميع" : "لم يتغيّر شيء", Toast.LENGTH_SHORT).show();
                            parent.dismiss();
                            openJob(j);
                            applyList();
                            refreshPending();
                        } else Toast.makeText(this, "✅ شكراً! وصل اقتراحك للأدمن", Toast.LENGTH_SHORT).show();
                    });
                })
                .setNegativeButton("إلغاء", null).show();
    }

    private boolean editsAll = false;

    /** الأدمن: قائمة المنشورات التي عُدّل عنوانها أو جهتها، للمراجعة والاسترجاع. */
    private void adminEdits() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("المنشورات المصححة", dh);
        l.addView(text(this, "جارٍ التحميل…", 14, MUTED, false));
        dh[0].show();
        get("/admin/edits" + (editsAll ? "?filter=all" : ""), r -> {
            l.removeAllViews();
            LinearLayout fr = row(this);
            TextView c1 = chip(this, "🔴 غير المراجَع", !editsAll), c2 = chip(this, "الكل", editsAll);
            c1.setOnClickListener(v -> { editsAll = false; dh[0].dismiss(); adminEdits(); });
            c2.setOnClickListener(v -> { editsAll = true; dh[0].dismiss(); adminEdits(); });
            fr.addView(c1, lp(-2, -2));
            LinearLayout.LayoutParams p2 = lp(-2, -2);
            p2.rightMargin = dp(this, 6);
            fr.addView(c2, p2);
            l.addView(fr, lpm(this, -1, -2, 0, 8));
            JSONArray a = r.optJSONArray("edits");
            if (a == null || a.length() == 0) { l.addView(text(this, editsAll ? "لا توجد منشورات مصححة بعد." : "لا توجد تعديلات بانتظار المراجعة ✅", 15, MUTED, false)); return; }
            if (!editsAll) {
                Button all = button(this, "✔ تمت مراجعة الكل", false);
                all.setOnClickListener(v -> post("/admin/edits/review", jo("all", true), x -> { dh[0].dismiss(); adminEdits(); refreshPending(); }));
                l.addView(all, lpm(this, -1, -2, 0, 8));
            }
            for (int i = 0; i < a.length(); i++) {
                JSONObject e = a.optJSONObject(i);
                if (e == null) continue;
                final long id = e.optLong("id");
                boolean reviewed = e.optInt("edit_reviewed") == 1;
                LinearLayout c = card(this);
                TextView nw = text(this, str(e, "title"), 15, TEXT, true);
                nw.setTextIsSelectable(true);
                c.addView(nw);
                if (!str(e, "title_orig").equals(str(e, "title"))) {
                    TextView old = text(this, "الأصلي: " + str(e, "title_orig"), 12, MUTED, false);
                    old.setPaintFlags(old.getPaintFlags() | android.graphics.Paint.STRIKE_THRU_TEXT_FLAG);
                    c.addView(old);
                }
                if (!str(e, "org_orig").equals(str(e, "org"))) {
                    c.addView(text(this, "🏢 الجهة: " + (str(e, "org").isEmpty() ? "—" : str(e, "org")) + "   (الأصلية: " + (str(e, "org_orig").isEmpty() ? "—" : str(e, "org_orig")) + ")", 12, MUTED, false));
                }
                c.addView(text(this, "✏️ " + str(e, "edited_by") + (str(e, "edit_via").isEmpty() ? "" : " • اقتراح من " + str(e, "edit_via")) + " • " + ago(e.optLong("edited_at")) + (reviewed ? " • ✔ مراجَع" : " • 🔴 غير مراجَع"), 11, MUTED, false));
                LinearLayout r2 = row(this);
                if (!reviewed) {
                    Button ok = button(this, "✔ مراجعة", true);
                    ok.setOnClickListener(v -> post("/admin/edits/review", jo("id", id), x -> { dh[0].dismiss(); adminEdits(); refreshPending(); }));
                    r2.addView(ok, weight());
                }
                Button rs = button(this, "↩ استرجاع الأصلي", false);
                rs.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("استرجاع العنوان والجهة الأصليين لكل المستخدمين؟")
                        .setPositiveButton("استرجاع", (x, w) -> post("/admin/edits/restore", jo("id", id), y -> {
                            Toast.makeText(this, "✅ استُرجع الأصل", Toast.LENGTH_SHORT).show();
                            dh[0].dismiss();
                            adminEdits();
                            refreshPending();
                            refresh(false);
                        })).setNegativeButton("إلغاء", null).show());
                Button op = button(this, "👁 فتح", false);
                op.setOnClickListener(v -> openJobById(id));
                r2.addView(rs, weight());
                r2.addView(op, weight());
                c.addView(r2, lpm(this, -1, -2, 8, 0));
                l.addView(c, lpm(this, -1, -2, 0, 8));
            }
        });
    }

    // ===== تصحيح التصنيف =====
    private void fixDialog(Store.Job j, Dialog parent) {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("تصحيح التصنيف", dh);
        Dialog d = dh[0];
        l.addView(text(this, j.title, 16, TEXT, true));
        l.addView(text(this, Store.admin(this) ? "تعديلك يُطبّق مباشرة على كل المستخدمين." : "يصل اقتراحك للأدمن، وبعد موافقته يُصحَّح لكل المستخدمين.", 13, MUTED, false));
        Set<String> specs = new LinkedHashSet<>(Arrays.asList(j.specs.split(",")));
        Set<String> govs = new LinkedHashSet<>(Arrays.asList(j.govs.split(",")));
        l.addView(checkGroup("🏷 الاختصاص الصحيح", Labels.SPECS, specs), lpm(this, -1, -2, 10, 10));
        l.addView(checkGroup("📍 المكان الصحيح", Labels.GOVS, govs), lpm(this, -1, -2, 0, 10));
        Button send = button(this, "إرسال التصحيح", true);
        l.addView(send, lp(-1, -2));
        send.setOnClickListener(v -> {
            specs.remove(""); govs.remove("");
            if (specs.isEmpty() || govs.isEmpty()) { Toast.makeText(this, "اختر اختصاصاً ومكاناً واحداً على الأقل", Toast.LENGTH_SHORT).show(); return; }
            String ss = String.join(",", specs), gg = String.join(",", govs);
            post("/fix", jo("id", j.id, "specs", ss, "govs", gg), r -> {
                if (r.optBoolean("applied")) {
                    Store.get(this).updateClass(j.id, ss, gg, j.sector);
                    j.specs = ss; j.govs = gg;
                    Toast.makeText(this, "✅ تم التصحيح لكل المستخدمين", Toast.LENGTH_SHORT).show();
                } else Toast.makeText(this, "✅ شكراً! وصل اقتراحك للأدمن", Toast.LENGTH_SHORT).show();
                d.dismiss();
                parent.dismiss();
                applyList();
            });
        });
        d.show();
    }

    private View checkGroup(String title, Map<String, String> items, Set<String> sel) {
        LinearLayout c = card(this);
        c.addView(text(this, title, 15, TEXT, true));
        for (Map.Entry<String, String> e : items.entrySet()) {
            CheckBox cb = new CheckBox(this);
            cb.setText(e.getValue());
            cb.setTextColor(TEXT);
            cb.setChecked(sel.contains(e.getKey()));
            cb.setOnCheckedChangeListener((b, on) -> { if (on) sel.add(e.getKey()); else sel.remove(e.getKey()); });
            c.addView(cb);
        }
        return c;
    }

    // =====================================================================
    // المحفوظة
    // =====================================================================
    private View savedScreen() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(this, 10), dp(this, 8), dp(this, 10), 0);
        long oa = Store.p(this).getLong("open_apps", 0);
        if (oa > 0) { Store.p(this).edit().remove("open_apps").apply(); if (System.currentTimeMillis() - oa < 2 * Store.DAY) savedMode = 1; }
        Set<String> favs = Store.set(this, "favs"), applied = Store.set(this, "applied"), hidden = Store.set(this, "hidden");
        LinearLayout seg = row(this);
        String[] names = {"⭐ المفضلة (" + favs.size() + ")", "📋 طلباتي (" + Apps.all(this).length() + ")", "🚫 المخفية (" + hidden.size() + ")"};
        for (int i = 0; i < 3; i++) {
            final int k = i;
            TextView t = chip(this, names[i], savedMode == i);
            t.setOnClickListener(v -> { savedMode = k; show(T_SAVED); });
            seg.addView(t, weight());
        }
        l.addView(seg, lpm(this, -1, -2, 0, 8));
        if (savedMode == 1) { appsView(l); return l; }
        Set<String> pick = savedMode == 0 ? favs : hidden;
        ArrayList<Store.Job> out = new ArrayList<>();
        for (Store.Job j : all) if (pick.contains(String.valueOf(j.id))) out.add(j);
        ListView lv = new ListView(this);
        lv.setDivider(null);
        lv.setDividerHeight(dp(this, 8));
        JobAdapter a = new JobAdapter();
        adapter = a;
        countLabel = null;
        lv.setAdapter(a);
        a.set(out);
        lv.setOnItemClickListener((p, v, pos, id) -> openJob(a.items.get(pos)));
        if (out.isEmpty()) {
            TextView e = text(this, savedMode == 0 ? "لم تحفظ أي فرصة بعد.\nافتح أي فرصة واضغط «☆ حفظ»." : savedMode == 1 ? "لم تعلّم أي فرصة كمُقدَّم عليها بعد." : "لا توجد إعلانات مخفية.", 15, MUTED, false);
            e.setGravity(Gravity.CENTER);
            e.setPadding(dp(this, 20), dp(this, 40), dp(this, 20), 0);
            l.addView(e, lp(-1, -2));
        }
        l.addView(lv, new LinearLayout.LayoutParams(-1, 0, 1));
        return l;
    }

    // =====================================================================
    // فلتري
    // =====================================================================
    private View filterScreen() {
        if (draft == null) {
            draft = new java.util.HashMap<>();
            for (String k : new String[]{"specs", "govs", "sectors", "t_cats", "t_govs"}) draft.put(k, new LinkedHashSet<>(Store.set(this, k)));
            draftDirty = false;
        }
        LinearLayout outer = new LinearLayout(this);
        outer.setOrientation(LinearLayout.VERTICAL);
        ScrollView sv = new ScrollView(this);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(this, 12), dp(this, 12), dp(this, 12), dp(this, 20));
        sv.addView(l);
        outer.addView(sv, new LinearLayout.LayoutParams(-1, 0, 1));
        List<String> saved = Store.savedSearches(this);
        if (!saved.isEmpty() && !guest()) {
            LinearLayout ssCard = card(this);
            ssCard.addView(text(this, "🔔 عمليات البحث المحفوظة", 15, TEXT, true));
            ssCard.addView(text(this, "يصلك إشعار بكل فرصة جديدة تطابق أياً منها، حتى خارج الفلتر. اضغط ✕ للحذف.", 12, MUTED, false), lpm(this, -1, -2, 2, 6));
            for (String q0 : saved) {
                LinearLayout sqRow = row(this);
                sqRow.setPadding(0, dp(this, 6), 0, dp(this, 6));
                TextView sqT = text(this, "🔎 " + q0, 14, PRIMARY, true);
                sqT.setOnClickListener(v -> { query = q0; show(T_JOBS); });
                sqRow.addView(sqT, new LinearLayout.LayoutParams(0, -2, 1));
                TextView sqX = text(this, "✕", 18, RED, true);
                sqX.setPadding(dp(this, 12), 0, dp(this, 6), 0);
                sqX.setOnClickListener(v -> { List<String> s2 = Store.savedSearches(this); s2.remove(q0); Store.putSavedSearches(this, s2); show(T_FILTER); });
                sqRow.addView(sqX);
                ssCard.addView(sqRow);
            }
            l.addView(ssCard, lpm(this, -1, -2, 0, 12));
        }

        if (!Store.p(this).getBoolean("setup_done", false)) {
            LinearLayout w = card(this);
            w.setBackground(round(this, PRIMARY_LIGHT, 14));
            String nm = Store.p(this).getString("uname", "");
            w.addView(text(this, "أهلاً " + nm + " 👋", 18, PRIMARY, true));
            w.addView(text(this, "اختر اختصاصاتك ومحافظاتك ثم اضغط «تطبيق الفلتر» في الأسفل، وسيصلك إشعار بكل فرصة جديدة تناسبك. يمكنك دائماً تصفّح كل الفرص من تبويب «الفرص».", 14, TEXT, false));
            Button skip = button(this, "تخطّي الآن — أتصفّح كل الفرص", false);
            skip.setOnClickListener(v -> { Store.p(this).edit().putBoolean("setup_done", true).apply(); draft = null; draftDirty = false; show(T_JOBS); });
            w.addView(skip, lpm(this, -1, -2, 8, 0));
            l.addView(w, lpm(this, -1, -2, 0, 12));
        }

        LinearLayout sw = card(this);
        sw.addView(switchRow("❔ أظهر الإعلانات غير المصنفة ضمن فلتري (حتى لا تفوتك فرصة)", "unk"));
        sw.addView(switchRow("⏳ إخفاء الإعلانات المنتهية", "hide_expired"));
        sw.addView(switchRow("⚠️ إخفاء الإعلانات المشكوك أنها ليست وظائف", "hide_doubt"));
        sw.addView(switchRow("🎓 أشعرني أيضاً بالتدريبات والورش والفعاليات", "notify_training"));
        sw.addView(text(this, "👤 الجنس (لتصلك الإشعارات المناسبة فقط):", 13, TEXT, false));
        sw.addView(choiceRow("gender_v", new int[]{1, 2, 3}, new String[]{"ذكر", "أنثى", "لا أحدد"}));
        l.addView(sw, lpm(this, -1, -2, 0, 12));

        l.addView(section("🔎 فلتر الوظائف"));
        l.addView(group("🏷 الاختصاصات", "specs", Labels.SPECS, "اترك الكل فارغاً لكل الاختصاصات"), lpm(this, -1, -2, 0, 12));
        l.addView(group("📍 المحافظات", "govs", Labels.GOVS, "اترك الكل فارغاً لكل المحافظات. الإعلانات الموجّهة «لكل سوريا» تظهر دائماً."), lpm(this, -1, -2, 0, 12));
        l.addView(group("🏢 نوع الجهة", "sectors", Labels.SECTORS, "اترك الكل فارغاً لكل الجهات"), lpm(this, -1, -2, 0, 12));

        l.addView(section("📑 فلتر المناقصات"));
        l.addView(group("🗂 تصنيف المناقصة", "t_cats", Labels.TCATS, "اترك الكل فارغاً لكل التصنيفات"), lpm(this, -1, -2, 0, 12));
        l.addView(group("📍 محافظات المناقصات", "t_govs", Labels.GOVS, "اترك الكل فارغاً لكل المحافظات"), lpm(this, -1, -2, 0, 12));

        // الشريط الثابت: تطبيق / إلغاء
        LinearLayout bar = row(this);
        bar.setBackgroundColor(CARD);
        bar.setElevation(dp(this, 10));
        bar.setPadding(dp(this, 10), dp(this, 8), dp(this, 10), dp(this, 8));
        Button apply = button(this, "", true);
        applyBtnLabel = apply;
        apply.setOnClickListener(v -> {
            applyDraft();
            Store.p(this).edit().putBoolean("setup_done", true).apply();
            Toast.makeText(this, "✅ تم تطبيق الفلتر", Toast.LENGTH_SHORT).show();
            show(T_JOBS);
        });
        Button cancel = button(this, "↩ إلغاء التغييرات", false);
        cancel.setOnClickListener(v -> { draft = null; draftDirty = false; show(T_FILTER); });
        LinearLayout.LayoutParams ap = new LinearLayout.LayoutParams(0, -2, 2);
        ap.leftMargin = dp(this, 6);
        bar.addView(apply, ap);
        bar.addView(cancel, new LinearLayout.LayoutParams(0, -2, 1));
        outer.addView(bar, lp(-1, -2));
        updateApplyLabel();
        return outer;
    }

    /** عدد الفرص المتوقع مع المسودة الحالية. */
    private void updateApplyLabel() {
        if (applyBtnLabel == null || draft == null) return;
        Store.Filter f = Store.Filter.of(draft.get("specs"), draft.get("govs"), draft.get("sectors"), Store.bool(this, "unk"));
        Store.TFilter tf = Store.TFilter.of(draft.get("t_cats"), draft.get("t_govs"));
        Set<String> hidden = Store.set(this, "hidden");
        boolean hideExp = Store.bool(this, "hide_expired"), hideDoubt = Store.bool(this, "hide_doubt");
        int nj = 0, nt = 0;
        for (Store.Job j : all) {
            if (hidden.contains(String.valueOf(j.id)) || (hideExp && Store.expired(j)) || (hideDoubt && j.doubt == 1)) continue;
            if (j.tender()) { if (tf.match(j)) nt++; }
            else if (f.match(j)) nj++;
        }
        applyBtnLabel.setText((draftDirty ? "✅ تطبيق الفلتر" : "✅ الفلتر مطبّق") + "\n" + nj + " فرصة • " + nt + " مناقصة");
        applyBtnLabel.setAlpha(draftDirty ? 1f : 0.75f);
    }

    private void applyDraft() {
        if (draft == null) return;
        for (Map.Entry<String, Set<String>> e : draft.entrySet()) Store.putSet(this, e.getKey(), e.getValue());
        draftDirty = false;
        Sync.pushPrefs(this);
    }

    private View switchRow(String label, String key) {
        Switch s = new Switch(this);
        s.setText(label);
        s.setTextSize(14);
        s.setTextColor(TEXT);
        s.setChecked(Store.bool(this, key));
        s.setPadding(0, dp(this, 8), 0, dp(this, 8));
        s.setOnCheckedChangeListener((b, on) -> { Store.putBool(this, key, on); Sync.pushPrefs(this); });
        return s;
    }

    private View group(String title, String key, Map<String, String> items, String hint) {
        LinearLayout c = card(this);
        LinearLayout hr = row(this);
        hr.addView(text(this, title, 16, TEXT, true), new LinearLayout.LayoutParams(0, -2, 1));
        TextView clear = text(this, "مسح", 13, PRIMARY, true);
        clear.setPadding(dp(this, 10), dp(this, 4), dp(this, 10), dp(this, 4));
        hr.addView(clear);
        c.addView(hr);
        c.addView(text(this, hint, 12, MUTED, false));
        Set<String> sel = draft != null && draft.containsKey(key) ? draft.get(key) : Store.set(this, key);
        ArrayList<CheckBox> boxes = new ArrayList<>();
        for (Map.Entry<String, String> e : items.entrySet()) {
            if ((key.equals("govs") || key.equals("t_govs")) && e.getKey().equals("all")) continue;
            CheckBox cb = new CheckBox(this);
            cb.setText(e.getValue());
            cb.setTextSize(15);
            cb.setTextColor(TEXT);
            cb.setChecked(sel.contains(e.getKey()));
            cb.setOnCheckedChangeListener((b, on) -> {
                if (on) sel.add(e.getKey()); else sel.remove(e.getKey());
                draftDirty = true;
                updateApplyLabel();
            });
            boxes.add(cb);
            c.addView(cb);
        }
        clear.setOnClickListener(v -> { for (CheckBox bx : boxes) bx.setChecked(false); });
        return c;
    }

    // =====================================================================
    // المزيد
    // =====================================================================
    private View moreScreen() {
        ScrollView sv = new ScrollView(this);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(this, 12), dp(this, 12), dp(this, 12), dp(this, 30));
        sv.addView(l);
        boolean admin = Store.admin(this);

        LinearLayout ac = card(this);
        LinearLayout ar = row(this);
        LinearLayout at = new LinearLayout(this);
        at.setOrientation(LinearLayout.VERTICAL);
        at.addView(text(this, "👤 " + Store.p(this).getString("uname", ""), 16, TEXT, true));
        at.addView(text(this, Store.p(this).getString("email", ""), 13, MUTED, false));
        ar.addView(at, new LinearLayout.LayoutParams(0, -2, 1));
        if (admin) {
            TextView badge = text(this, "أدمن", 12, Color.WHITE, true);
            badge.setBackground(round(this, GREEN, 10));
            badge.setPadding(dp(this, 10), dp(this, 3), dp(this, 10), dp(this, 3));
            ar.addView(badge);
        }
        ac.addView(ar);
        Button out = button(this, "تسجيل الخروج", false);
        out.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("تسجيل الخروج من هذا الهاتف؟ إعداداتك محفوظة على حسابك.")
                .setPositiveButton("خروج", (d, w) -> {
                    post("/logout", new JSONObject(), null);
                    ui.postDelayed(() -> signedOut("تم تسجيل الخروج"), 300);
                }).setNegativeButton("إلغاء", null).show());
        ac.addView(out, lpm(this, -1, -2, 8, 0));
        Button delAcc = button(this, "🗑 حذف حسابي نهائياً", false);
        delAcc.setTextColor(RED);
        delAcc.setOnClickListener(v -> deleteAccountStep1());
        ac.addView(delAcc, lpm(this, -1, -2, 6, 0));
        l.addView(ac, lpm(this, -1, -2, 0, 12));

        // 3.3: البوت، صورة الحالة، تعلّم
        LinearLayout toolsCard = card(this);
        Button botBtn = button(this, "🔔 فرص اختصاصك تصلك على تيليغرام (البوت)", true);
        botBtn.setOnClickListener(v -> openUrl("https://t.me/wazifati_bot?start=app"));
        toolsCard.addView(botBtn);
        Button invBtn = button(this, "🎁 ادعُ صديقاً يبحث عن عمل", false);
        invBtn.setOnClickListener(v -> inviteDialog());
        toolsCard.addView(invBtn, lpm(this, -1, -2, 6, 0));
        Button stBtn = button(this, "📸 شارك فرص اليوم على حالة واتساب", false);
        stBtn.setOnClickListener(v -> shareStatusImage());
        toolsCard.addView(stBtn, lpm(this, -1, -2, 6, 0));
        if (Store.flag(this, "learn_tab")) {
            Button lrBtn = button(this, "🎓 تعلّم: دورات ومنح وملفات", false);
            lrBtn.setOnClickListener(v -> show(T_LEARN));
            toolsCard.addView(lrBtn, lpm(this, -1, -2, 6, 0));
        }
        l.addView(toolsCard, lpm(this, -1, -2, 0, 12));

        if (Store.flag(this, "cv_match")) l.addView(cvCard(), lpm(this, -1, -2, 0, 12));

        if (!guest()) {
            Button pw = button(this, (powerScore() < 3 ? "⚠ " : "✅ ") + "ضمان وصول الإشعارات", powerScore() < 3);
            pw.setOnClickListener(v -> powerDialog());
            l.addView(pw, lpm(this, -1, -2, 0, 12));
        }

        if (admin) {
            LinearLayout ad = card(this);
            ad.addView(text(this, "🛠 لوحة الأدمن", 16, TEXT, true));
            int ps = Store.p(this).getInt("pending_sources", 0), pf = Store.p(this).getInt("pending_fixes", 0);
            Button bs = button(this, "📡 المصادر" + (ps > 0 ? "  (" + ps + " بانتظار موافقتك 🔴)" : ""), ps > 0);
            bs.setOnClickListener(v -> adminSources());
            boolean isDev = "eng.feras8585@gmail.com".equalsIgnoreCase(Store.p(this).getString("email", ""));
            Button bu = button(this, "👥 المستخدمون", false);
            bu.setOnClickListener(v -> adminUsers());
            if (!isDev) bu.setVisibility(View.GONE);
            Button bf = button(this, "🏷 تصحيحات التصنيف" + (pf > 0 ? "  (" + pf + " 🔴)" : ""), pf > 0);
            bf.setOnClickListener(v -> adminFixes());
            int pfl = Store.p(this).getInt("pending_flags", 0);
            Button bfl = button(this, "🚩 البلاغات" + (pfl > 0 ? "  (" + pfl + " 🔴)" : ""), pfl > 0);
            bfl.setOnClickListener(v -> adminFlags());
            int pe = Store.p(this).getInt("pending_edits", 0);
            Button be = button(this, "✏️ المنشورات المصححة" + (pe > 0 ? "  (" + pe + " 🔴)" : ""), pe > 0);
            be.setOnClickListener(v -> adminEdits());
            Button ba = button(this, "📢 إشعارات المستخدمين (إرسال / حذف)", false);
            ba.setOnClickListener(v -> showAnnouncements());
            Button bm = button(this, "⬆ تحديث إجباري", false);
            bm.setOnClickListener(v -> adminMinVer());
            Button bft = button(this, "🎛 مفاتيح الميزات (تشغيل / إيقاف)", false);
            bft.setOnClickListener(v -> adminFeatures());
            int prp = Store.p(this).getInt("pending_reports", 0);
            Button brp = button(this, "🐞 الأخطاء وفشل الدخول" + (prp > 0 ? "  (" + prp + " 🔴)" : ""), prp > 0);
            brp.setOnClickListener(v -> adminReports());
            Button bt = button(this, "📊 الإحصائيات", false);
            bt.setOnClickListener(v -> adminStats());
            Button bsk = button(this, "🎓 دليل المهارات (التعلّم)", false);
            bsk.setOnClickListener(v -> adminSkills());
            Button brl = button(this, "📦 الإصدارات والنسخ القديمة", false);
            brl.setOnClickListener(v -> adminReleases());
            int pch = Store.p(this).getInt("pending_chan", 0);
            Button bch = button(this, "📣 قناة الوظائف على تيليغرام" + (pch > 0 ? "  (" + pch + " ⏳ مراجعة 🔴)" : ""), pch > 0);
            bch.setOnClickListener(v -> adminChannel());
            Button blk = button(this, "✈️ ربط حسابي ببوت تيليغرام (لوحة التحكم والتنبيهات)", false);
            blk.setOnClickListener(v -> post("/tg/link/start", jo(), x -> {
                String lk = x.optString("link");
                if (lk.isEmpty()) return;
                new AlertDialog.Builder(this).setTitle("ربط البوت").setMessage((x.optBoolean("linked") ? "حسابك مربوط مسبقاً، ويمكنك إعادة الربط من هاتف آخر.\n\n" : "") + "سيفتح البوت: اضغط «ابدأ / Start» فتظهر لك لوحة التحكم بالأزرار والتنبيهات.")
                        .setPositiveButton("فتح البوت", (d2, w) -> openUrl(lk)).setNegativeButton("إلغاء", null).show();
            }));
            for (Button bb : new Button[]{bs, bu, bf, bfl, be, brp, bft, bsk, brl, bch, blk, ba, bm, bt}) ad.addView(bb, lpm(this, -1, -2, 6, 0));
            l.addView(ad, lpm(this, -1, -2, 0, 12));
        }

        LinearLayout sc = card(this);
        sc.addView(text(this, admin ? "➕ إضافة مصدر" : "➕ اقترح مصدراً للفرص", 16, TEXT, true));
        sc.addView(text(this, admin ? "قناة تيليغرام أو موقع وظائف — يبدأ الجلب منه خلال ساعة." : "تعرف قناة تيليغرام أو موقعاً ينشر وظائف؟ أرسله، وبعد موافقة الأدمن تصل فرصه للجميع.", 13, MUTED, false));
        EditText src = input("رابط قناة تيليغرام أو موقع وظائف");
        src.setSingleLine(true);
        sc.addView(src, lpm(this, -1, -2, 8, 6));
        Button add = button(this, admin ? "إضافة" : "إرسال الاقتراح", true);
        add.setOnClickListener(v -> suggest(src));
        sc.addView(add, lp(-1, -2));
        if (admin || Store.flag(this, "suggest_source")) l.addView(sc, lpm(this, -1, -2, 0, 12));

        LinearLayout hc = card(this);
        hc.addView(text(this, "🤝 مشاركة فرصة من فيسبوك أو لينكدإن", 16, TEXT, true));
        hc.addView(text(this, "عندما ترى إعلاناً هناك: اضغط «مشاركة» ← «المزيد» ← اختر «وظيفتي». يصل الإعلان لكل المستخدمين ويُصنَّف تلقائياً.", 13, TEXT, false));
        if (Store.flag(this, "share_job")) l.addView(hc, lpm(this, -1, -2, 0, 12));

        l.addView(notifyCard(), lpm(this, -1, -2, 0, 12));

        LinearLayout tc = card(this);
        tc.addView(text(this, "🌓 المظهر", 16, TEXT, true));
        LinearLayout tr = row(this);
        String cur = Store.p(this).getString("theme", "auto");
        String[][] th = {{"auto", "تلقائي"}, {"light", "☀️ نهاري"}, {"dark", "🌙 ليلي"}};
        for (String[] t : th) {
            TextView ch = chip(this, t[1], cur.equals(t[0]));
            ch.setOnClickListener(v -> { Store.p(this).edit().putString("theme", t[0]).putInt("reopen_tab", T_MORE).apply(); recreate(); });
            tr.addView(ch, weight());
        }
        tc.addView(tr, lpm(this, -1, -2, 8, 0));
        l.addView(tc, lpm(this, -1, -2, 0, 12));

        LinearLayout uc = card(this);
        uc.addView(text(this, "⬆️ التطبيق", 16, TEXT, true));
        uc.addView(text(this, "الإصدار الحالي: " + Updater.current(this), 13, MUTED, false));
        LinearLayout ub = row(this);
        Button chk = button(this, "البحث عن تحديث", true);
        chk.setOnClickListener(v -> checkUpdate(false));
        Button news = button(this, "ما الجديد", false);
        news.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("ما الجديد").setMessage(Updater.whatsNew(this)).setPositiveButton("حسناً", null).show());
        ub.addView(chk, weight());
        ub.addView(news, weight());
        uc.addView(ub, lpm(this, -1, -2, 8, 4));
        TextView about = text(this, "وظيفتي — مساعد البحث عن الوظائف في سوريا\nتطوير: م. فراس\n📞 للتواصل: 0996265003", 13, MUTED, false);
        about.setGravity(Gravity.CENTER);
        about.setPadding(0, dp(this, 8), 0, 0);
        about.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("التواصل مع المطوّر — م. فراس").setMessage("0996265003")
                .setPositiveButton("💬 واتساب", (d2, w) -> openUrl("https://wa.me/963996265003"))
                .setNeutralButton("📞 اتصال", (d2, w) -> { try { startActivity(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:0996265003"))); } catch (Exception ignored) { } })
                .setNegativeButton("إغلاق", null).show());
        uc.addView(about);
        l.addView(uc, lp(-1, -2));
        return sv;
    }

    // =====================================================================
    // السيرة الذاتية
    // =====================================================================
    private View cvCard() {
        LinearLayout c = card(this);
        c.addView(text(this, "📄 سيرتي الذاتية", 16, TEXT, true));
        Match.Profile p = Match.profile(this);
        if (p == null) {
            c.addView(text(this, "ارفع سيرتك (PDF أو Word) فيقترح التطبيق الاختصاصات المناسبة لك، ويُظهر نسبة تطابق كل فرصة مع خبرتك، ويُشعرك بالفرص الأنسب.", 13, MUTED, false));
            Button up = button(this, "📎 اختر ملف السيرة (PDF أو Word)", true);
            up.setOnClickListener(v -> pickCv());
            c.addView(up, lpm(this, -1, -2, 8, 0));
            return c;
        }
        long upd = Store.p(this).getLong("cv_updated", 0);
        Match.Profile p2 = Match.profile2(this);
        if (p2 != null) c.addView(text(this, "1️⃣ " + Match.label(this, 1), 14, PRIMARY, true));
        c.addView(oneLine(text(this, "📎 " + Store.p(this).getString("cv_name", "") + " • آخر تحديث " + ago(upd), 12, MUTED, false)));
        if (Store.cvFile(this) == null) {
            Button re = button(this, "📎 أعد رفع الملف ليُرفق تلقائياً بإيميلات التقديم", false);
            re.setOnClickListener(v -> pickCv());
            c.addView(re, lpm(this, -1, -2, 4, 4));
        } else c.addView(text(this, "✅ يُرفق تلقائياً عند التقديم بالإيميل", 12, GREEN, false));

        c.addView(text(this, "الاختصاصات المناسبة لك:", 14, TEXT, true));
        JSONArray specs = p.raw.optJSONArray("specs");
        if (specs != null) for (int i = 0; i < specs.length(); i++) {
            JSONObject s = specs.optJSONObject(i);
            LinearLayout rr = row(this);
            rr.setPadding(0, dp(this, 3), 0, dp(this, 3));
            rr.addView(oneLine(text(this, s.optString("name"), 13, TEXT, false)), new LinearLayout.LayoutParams(0, -2, 1));
            View bar = new View(this);
            bar.setBackground(round(this, Match.color(Math.max(45, s.optInt("pct"))), 4));
            rr.addView(bar, new LinearLayout.LayoutParams(Math.max(dp(this, 4), dp(this, 90) * s.optInt("pct") / 100), dp(this, 10)));
            TextView pc = text(this, " " + s.optInt("pct") + "%", 12, MUTED, false);
            rr.addView(pc, new LinearLayout.LayoutParams(dp(this, 42), -2));
            c.addView(rr);
        }
        if (!p.titles.isEmpty()) c.addView(info2("💼 المسميات", String.join("، ", p.titles)));
        if (p.years > 0) c.addView(info2("⏳ الخبرة", "حوالي " + p.years + " سنة"));
        if (!p.langs.isEmpty()) c.addView(info2("🗣 اللغات", String.join("، ", p.langs)));
        if (!p.skills.isEmpty()) c.addView(info2("🛠 المهارات", String.join(" • ", p.skills)));

        LinearLayout b1 = row(this);
        Button apply = button(this, "✅ طبّق على فلتري", true);
        apply.setOnClickListener(v -> applyCvToFilter(p));
        Button upd2 = button(this, "🔄 تحديث السيرة", false);
        upd2.setOnClickListener(v -> pickCv());
        b1.addView(apply, weight());
        b1.addView(upd2, weight());
        c.addView(b1, lpm(this, -1, -2, 10, 6));

        c.addView(switchRow("🎯 أظهر نسبة التطابق على الفرص", "show_match"));
        c.addView(switchRow("🔔 أشعرني بالفرص المطابقة لسيرتي (حتى خارج فلتري)", "cv_notify"));
        c.addView(text(this, "أقل نسبة تطابق للإشعار:", 13, TEXT, false));
        c.addView(choiceRow("cv_threshold", new int[]{50, 60, 70, 80}, new String[]{"50%", "60%", "70%", "80%"}));
        c.addView(text(this, "تذكير بتحديث السيرة:", 13, TEXT, false));
        c.addView(choiceRow("cv_remind", new int[]{0, 3, 6}, new String[]{"بدون", "كل 3 أشهر", "كل 6 أشهر"}));

        c.addView(cv2Section(p2), lpm(this, -1, -2, 12, 0));

        Button del = button(this, p2 != null ? "🗑 حذف السيرة الأولى" : "🗑 حذف سيرتي", false);
        del.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("حذف سيرتك الذاتية وتحليلها من حسابك نهائياً؟")
                .setPositiveButton("حذف", (d, w) -> post("/cv/delete", new JSONObject(), r -> {
                    Store.applyCv(this, null);
                    all = Store.get(this).all();
                    Toast.makeText(this, "تم حذف السيرة", Toast.LENGTH_SHORT).show();
                    show(T_MORE);
                })).setNegativeButton("إلغاء", null).show());
        c.addView(del, lpm(this, -1, -2, 10, 0));
        return c;
    }

    /** 4.1: سيرة ثانية اختيارية (مثلاً سيرة «MEAL» وأخرى «مشاريع وتفتيش»): كل فرصة تُقارن بالسيرتين ويظهر الأنسب */
    private View cv2Section(Match.Profile p2) {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        if (p2 == null) {
            c.addView(text(this, "لديك أكثر من سيرة لمجالات مختلفة؟ أضف سيرة ثانية (اختياري)، فنقارن كل فرصة بالسيرتين ونخبرك أيهما ترسل، وتُرفق الأنسب تلقائياً.", 12, MUTED, false));
            Button add = button(this, "➕ أضف سيرة ثانية (اختياري)", false);
            add.setOnClickListener(v -> pickCv(2));
            c.addView(add, lpm(this, -1, -2, 6, 0));
            return c;
        }
        c.addView(text(this, "2️⃣ " + Match.label(this, 2), 14, PRIMARY, true));
        c.addView(oneLine(text(this, "📎 " + Store.p(this).getString("cv2_name", "") + " • آخر تحديث " + ago(Store.p(this).getLong("cv2_updated", 0)), 12, MUTED, false)));
        JSONArray sp = p2.raw.optJSONArray("specs");
        ArrayList<String> top = new ArrayList<>();
        if (sp != null) for (int i = 0; i < Math.min(3, sp.length()); i++) top.add(sp.optJSONObject(i).optString("name") + " " + sp.optJSONObject(i).optInt("pct") + "%");
        if (!top.isEmpty()) c.addView(text(this, "🏷 " + String.join(" • ", top), 12, TEXT, false));
        if (Store.cvFile(this, 2) == null) c.addView(text(this, "أعد رفع الملف ليُرفق تلقائياً بإيميلات التقديم", 12, ORANGE, false));
        LinearLayout r = row(this);
        Button nm = button(this, "✏️ تسمية السيرتين", false);
        nm.setOnClickListener(v -> nameCvs());
        Button up = button(this, "🔄 تحديث", false);
        up.setOnClickListener(v -> pickCv(2));
        Button dl = button(this, "🗑 حذف", false);
        dl.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage("حذف السيرة الثانية «" + Match.label(this, 2) + "»؟ تبقى سيرتك الأولى كما هي.")
                .setPositiveButton("حذف", (d, w) -> post("/cv/delete", jo("slot", 2), x -> {
                    Store.applyCv2(this, null);
                    all = Store.get(this).all();
                    Toast.makeText(this, "تم حذف السيرة الثانية", Toast.LENGTH_SHORT).show();
                    show(T_MORE);
                })).setNegativeButton("إلغاء", null).show());
        r.addView(nm, weight());
        r.addView(up, weight());
        r.addView(dl, weight());
        c.addView(r, lpm(this, -1, -2, 6, 0));
        return c;
    }

    /** تسمية السيرتين (تظهر في «الأنسب لها» وفي البوت وفي «طلباتي») */
    private void nameCvs() {
        LinearLayout b = new LinearLayout(this);
        b.setOrientation(LinearLayout.VERTICAL);
        b.setPadding(dp(this, 20), dp(this, 8), dp(this, 20), 0);
        EditText e1 = input("مثلاً: مشاريع وتفتيش"), e2 = input("مثلاً: MEAL");
        e1.setText(Store.p(this).getString("cv_label", ""));
        e2.setText(Store.p(this).getString("cv2_label", ""));
        b.addView(text(this, "اسم السيرة الأولى", 13, MUTED, false));
        b.addView(e1);
        b.addView(text(this, "اسم السيرة الثانية", 13, MUTED, false));
        b.addView(e2);
        new AlertDialog.Builder(this).setTitle("✏️ تسمية السيرتين").setView(b)
                .setPositiveButton("حفظ", (d, w) -> {
                    String l1 = cut(e1.getText().toString().trim(), 30), l2 = cut(e2.getText().toString().trim(), 30);
                    post("/cv/label", jo("slot", 1, "label", l1), x -> post("/cv/label", jo("slot", 2, "label", l2), y -> {
                        Store.p(this).edit().putString("cv_label", l1).putString("cv2_label", l2).apply();
                        Toast.makeText(this, "✔ حُفظت التسمية", Toast.LENGTH_SHORT).show();
                        show(T_MORE);
                    }));
                }).setNegativeButton("إلغاء", null).show();
    }

    private static String cut(String s, int n) { return s.length() > n ? s.substring(0, n) : s; }

    private TextView info2(String k, String v) {
        TextView t = text(this, k + ":  " + v, 13, TEXT, false);
        t.setPadding(0, dp(this, 6), 0, 0);
        return t;
    }

    private View choiceRow(String key, int[] vals, String[] labels) {
        LinearLayout r = row(this);
        r.setPadding(0, dp(this, 4), 0, dp(this, 6));
        ArrayList<TextView> chips = new ArrayList<>();
        int cur = Store.intv(this, key);
        for (int i = 0; i < vals.length; i++) {
            final int v = vals[i];
            TextView t = chip(this, labels[i], cur == v);
            chips.add(t);
            t.setOnClickListener(x -> {
                Store.putInt(this, key, v);
                Sync.pushPrefs(this);
                for (int k = 0; k < chips.size(); k++) setChip(this, chips.get(k), vals[k] == v);
            });
            r.addView(t, weight());
        }
        return r;
    }

    private void pickCv() { pickCv(1); }

    private void pickCv(int slot) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/msword", "text/plain"});
        try { startActivityForResult(i, slot == 2 ? PICK_CV2 : PICK_CV); }
        catch (Exception e) { Toast.makeText(this, "لا يوجد مدير ملفات على الهاتف", Toast.LENGTH_LONG).show(); }
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if ((req != PICK_CV && req != PICK_CV2) || res != RESULT_OK || data == null || data.getData() == null) return;
        final int slot = req == PICK_CV2 ? 2 : 1;
        Uri u = data.getData();
        ProgressDialog pd = new ProgressDialog(this);
        pd.setMessage("جارٍ قراءة السيرة وتحليلها…");
        pd.setCancelable(false);
        pd.show();
        Context app = getApplicationContext();
        new Thread(() -> {
            String err = null;
            JSONObject r = null;
            try {
                String name = CvText.name(app, u);
                String text = CvText.extract(app, u, name);
                JSONObject body = new JSONObject().put("text", text).put("name", name);
                if (slot == 2) body.put("slot", 2);
                r = Api.post("/cv", body);
                if (slot == 2) Store.applyCv2(app, r); else Store.applyCv(app, r);
                Store.cvSave(app, u, name, slot);
            } catch (Throwable e) { err = e.getMessage(); }
            final String fe = err;
            final JSONObject fr = r;
            ui.post(() -> {
                safeDismiss(pd);
                if (fe != null) { new AlertDialog.Builder(this).setTitle("تعذّرت قراءة السيرة").setMessage(fe).setPositiveButton("حسناً", null).show(); return; }
                all = Store.get(this).all();
                show(T_MORE);
                if (slot == 2) {
                    Toast.makeText(this, "✅ أُضيفت السيرة الثانية — سمِّ السيرتين ليظهر الاسم مع كل فرصة", Toast.LENGTH_LONG).show();
                    nameCvs();
                } else cvResult(fr);
            });
        }).start();
    }

    private void cvResult(JSONObject r) {
        Match.Profile p = Match.profile(this);
        if (p == null) return;
        StringBuilder sb = new StringBuilder();
        sb.append("🏷 الاختصاصات المناسبة لك:\n");
        JSONArray specs = p.raw.optJSONArray("specs");
        if (specs != null) for (int i = 0; i < specs.length(); i++) {
            JSONObject s = specs.optJSONObject(i);
            sb.append("• ").append(s.optString("name")).append(" — ").append(s.optInt("pct")).append("%\n");
        }
        if (!p.titles.isEmpty()) sb.append("\n💼 ").append(String.join("، ", p.titles)).append("\n");
        if (p.years > 0) sb.append("⏳ خبرة حوالي ").append(p.years).append(" سنة\n");
        JSONObject d = r == null ? null : r.optJSONObject("diff");
        if (d != null) {
            sb.append("\n🔄 ماذا تغيّر عن النسخة السابقة:\n");
            boolean any = false;
            JSONArray ns = d.optJSONArray("newSkills"), nsp = d.optJSONArray("newSpecs"), lost = d.optJSONArray("lostSkills");
            if (nsp != null && nsp.length() > 0) { sb.append("➕ اختصاصات جديدة: ").append(join(nsp)).append("\n"); any = true; }
            if (ns != null && ns.length() > 0) { sb.append("➕ مهارات جديدة: ").append(join(ns)).append("\n"); any = true; }
            if (lost != null && lost.length() > 0) { sb.append("➖ لم تعد مذكورة: ").append(join(lost)).append("\n"); any = true; }
            JSONArray y = d.optJSONArray("years");
            if (y != null && y.optInt(1) != y.optInt(0)) { sb.append("⏳ الخبرة: ").append(y.optInt(0)).append(" ← ").append(y.optInt(1)).append(" سنة\n"); any = true; }
            if (!any) sb.append("لا تغييرات تُذكر\n");
        }
        new AlertDialog.Builder(this).setTitle("✅ تم تحليل سيرتك").setMessage(sb.toString().trim())
                .setPositiveButton("طبّق على فلتري", (x, w) -> applyCvToFilter(p))
                .setNegativeButton("لاحقاً", null).show();
    }

    private static String join(JSONArray a) {
        ArrayList<String> l = new ArrayList<>();
        for (int i = 0; i < a.length(); i++) l.add(a.optString(i));
        return String.join("، ", l);
    }

    private void applyCvToFilter(Match.Profile p) {
        LinkedHashSet<String> specs = new LinkedHashSet<>();
        for (String id : p.specOrder) { Integer v = p.specs.get(id); if (v != null && v >= 40) specs.add(id); }
        if (specs.isEmpty() && !p.specOrder.isEmpty()) specs.add(p.specOrder.get(0));
        StringBuilder msg = new StringBuilder("سيُضبط فلتر الاختصاصات على:\n");
        for (String id : specs) msg.append("• ").append(Labels.SPECS.get(id)).append("\n");
        boolean setGov = Store.set(this, "govs").isEmpty() && !p.govs.isEmpty();
        if (setGov) {
            msg.append("\nوالمحافظات المذكورة في سيرتك:\n");
            for (String g : p.govs) msg.append("• ").append(Labels.GOVS.get(g)).append("\n");
        }
        msg.append("\nيمكنك تعديله لاحقاً من «فلتري».");
        new AlertDialog.Builder(this).setTitle("تطبيق على فلتري").setMessage(msg.toString())
                .setPositiveButton("تطبيق", (d, w) -> {
                    Store.putSet(this, "specs", specs);
                    if (setGov) Store.putSet(this, "govs", new LinkedHashSet<>(p.govs));
                    Store.p(this).edit().putBoolean("setup_done", true).apply();
                    Sync.pushPrefs(this);
                    Toast.makeText(this, "✅ تم ضبط فلترك حسب سيرتك", Toast.LENGTH_SHORT).show();
                    Store.p(this).edit().putString("sort", "match").apply();
                    show(0);
                }).setNegativeButton("إلغاء", null).show();
    }

    private View notifyCard() {
        LinearLayout c = card(this);
        c.addView(text(this, "🔔 الإشعارات", 16, TEXT, true));
        c.addView(switchRow("إشعار بالفرص الجديدة المطابقة لاهتماماتي", "notify"));
        {   // 4.0.8: الإشعار فقط لاختصاصات «اهتماماتي»
            Set<String> ms = new java.util.HashSet<>(Store.set(this, "specs"));
            ms.remove("other"); ms.remove("tender"); ms.remove("training");
            c.addView(text(this, ms.isEmpty() ? "⚠️ لم تختر اختصاصات في «اهتماماتي» — لن تصلك إشعارات إلا من سيرتك (70%+) أو بحثك المحفوظ"
                    : "يصلك إشعار فقط لفرصة اختصاصها في مسمّاها من اهتماماتك، أو تطابق سيرتك 70%+", 12, MUTED, false));
        }
        c.addView(switchRow("⏰ تذكير قبل يوم من إغلاق الفرص المحفوظة", "remind"));
        c.addView(switchRow("📑 إشعار بالمناقصات الجديدة (حسب فلتر المناقصات)", "t_notify"));

        c.addView(text(this, "طريقة الإشعار:", 14, TEXT, false));
        LinearLayout mr = row(this);
        boolean daily = "daily".equals(Store.p(this).getString("notify_mode", "instant"));
        TextView inst = chip(this, "⚡ فوري", !daily);
        TextView dig = chip(this, "📋 ملخص يومي " + hh(Store.intv(this, "digest_hour")), daily);
        inst.setOnClickListener(v -> {
            Store.p(this).edit().putString("notify_mode", "instant").putLong("prefs_updated", System.currentTimeMillis()).apply();
            setChip(this, inst, true); setChip(this, dig, false); Sync.pushPrefs(this);
        });
        dig.setOnClickListener(v -> pickHour("ساعة الملخص اليومي", "digest_hour", h -> {
            Store.p(this).edit().putString("notify_mode", "daily").putLong("prefs_updated", System.currentTimeMillis()).apply();
            dig.setText("📋 ملخص يومي " + hh(h));
            setChip(this, inst, false); setChip(this, dig, true);
            Sync.pushPrefs(this);
        }));
        mr.addView(inst, weight());
        mr.addView(dig, weight());
        c.addView(mr, lpm(this, -1, -2, 6, 8));

        c.addView(switchRow("🌙 ساعات هدوء (بدون إشعارات ليلاً)", "quiet"));
        LinearLayout qr = row(this);
        TextView from = chip(this, "من " + hh(Store.intv(this, "quiet_from")), false);
        TextView to = chip(this, "إلى " + hh(Store.intv(this, "quiet_to")), false);
        from.setOnClickListener(v -> pickHour("بداية الهدوء", "quiet_from", h -> from.setText("من " + hh(h))));
        to.setOnClickListener(v -> pickHour("نهاية الهدوء", "quiet_to", h -> to.setText("إلى " + hh(h))));
        qr.addView(from, weight());
        qr.addView(to, weight());
        c.addView(qr, lpm(this, -1, -2, 4, 0));
        return c;
    }

    private static String hh(int h) { return String.format(Locale.US, "%02d:00", h); }

    private interface IntCb { void on(int v); }

    private void pickHour(String title, String key, IntCb cb) {
        String[] items = new String[24];
        for (int i = 0; i < 24; i++) items[i] = hh(i);
        new AlertDialog.Builder(this).setTitle(title).setItems(items, (d, w) -> {
            Store.putInt(this, key, w);
            Sync.pushPrefs(this);
            cb.on(w);
        }).show();
    }

    private void suggest(EditText in) {
        String v = in.getText().toString().trim();
        if (v.length() < 4) { Toast.makeText(this, "أدخل رابطاً صحيحاً", Toast.LENGTH_SHORT).show(); return; }
        new AlertDialog.Builder(this).setTitle("نوع المصدر")
                .setItems(new String[]{"📡 شامل — الأولوية للوظائف والمناقصات (والدورات تُلتقط أيضاً)", "🎓 شامل — الأولوية للدورات والمنح والملفات (والوظائف تُلتقط أيضاً)"},
                        (dd, w) -> suggestSend(in, v, w == 1 ? "learn" : "jobs"))
                .setNegativeButton("إلغاء", null).show();
    }

    private void suggestSend(EditText in, String v, String purpose) {
        post("/suggest", jo("value", v, "purpose", purpose), r -> {
            if (r.optBoolean("dup")) {
                String nm = r.isNull("name") ? "" : r.optString("name", "");
                String msg = r.optBoolean("pending") ? "⚠️ هذا المصدر مقترح مسبقاً وينتظر الموافقة"
                        : (nm.isEmpty() ? "⚠️ هذا المصدر موجود مسبقاً، شكراً لك" : "⚠️ هذا المصدر موجود مسبقاً باسم «" + nm + "»");
                new AlertDialog.Builder(this).setMessage(msg).setPositiveButton("حسناً", null).show();
            } else {
                in.setText("");
                Toast.makeText(this, r.optBoolean("pending") ? "✅ شكراً لمساهمتك! سيُراجع الأدمن المصدر" : "✅ أُضيف المصدر، يبدأ الجلب منه خلال ساعة", Toast.LENGTH_LONG).show();
            }
        });
    }

    // =====================================================================
    // صفحات الأدمن
    // =====================================================================
    private void adminSources() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("المصادر", dh);
        l.addView(text(this, "جارٍ التحميل…", 14, MUTED, false));
        dh[0].show();
        get("/admin/sources", r -> {
            l.removeAllViews();
            JSONArray a = r.optJSONArray("sources");
            if (a == null) return;
            JSONObject tg = r.optJSONObject("tg");
            LinearLayout ac = card(this);
            boolean tok = tg != null && tg.optBoolean("ok");
            ac.addView(text(this, "👤 حساب قراءة تيليغرام (للمجموعات والقنوات الخاصة وبوتات المكتبات)", 14, TEXT, true));
            ac.addView(text(this, tg == null ? "⏸ غير مفعّل بعد — سجّل الدخول من GitHub" : tok ? "✅ متصل" + (tg.optString("name").isEmpty() ? "" : " باسم " + tg.optString("name")) + " • " + ago(tg.optLong("at"))
                    : "❌ متوقف: " + tg.optString("err"), 12, tok ? MUTED : RED, false), lpm(this, -1, -2, 4, 0));
            if (!tok) {
                Button lg = button(this, "🔑 فتح صفحة تسجيل الدخول", false);
                lg.setOnClickListener(v -> openUrl("https://github.com/makanona-team/wazifati/actions/workflows/tg-login.yml"));
                ac.addView(lg, lpm(this, -1, -2, 8, 0));
            }
            l.addView(ac, lpm(this, -1, -2, 0, 8));
            Button dsc = button(this, "📡 القنوات المكتشفة والبحث عن قنوات جديدة", true);
            dsc.setOnClickListener(v -> adminDisc(0));
            l.addView(dsc, lpm(this, -1, -2, 0, 8));
            // 4.0.10: بحث في المصادر (الاسم/الرابط/المعرّف) + بطاقة الأداء
            android.widget.EditText sq = new android.widget.EditText(this);
            sq.setHint("🔎 ابحث عن مصدر بالاسم أو الرابط…");
            sq.setSingleLine(true);
            l.addView(sq, lpm(this, -1, -2, 0, 8));
            final java.util.ArrayList<View> rowsV = new java.util.ArrayList<>();
            final java.util.ArrayList<String> hay = new java.util.ArrayList<>();
            boolean pendHeader = false, actHeader = false;
            for (int i = 0; i < a.length(); i++) {
                JSONObject s = a.optJSONObject(i);
                if (s == null) continue;
                boolean pending = s.optInt("pending") == 1;
                if (pending && !pendHeader) { l.addView(section("🔴 بانتظار موافقتك")); pendHeader = true; }
                if (!pending && !actHeader) { l.addView(section("📡 كل المصادر (" + countActive(a) + ")")); actHeader = true; }
                View rv = pending ? pendingRow(s, dh[0]) : sourceRow(s, dh[0]);
                if (!pending) { final long sid0 = s.optLong("id"); rv.setOnLongClickListener(v -> { sourcePerf(sid0); return true; }); }
                l.addView(rv, lpm(this, -1, -2, 0, 8));
                rowsV.add(rv); hay.add((str(s, "name") + " " + str(s, "value") + " " + str(s, "orig")).toLowerCase());
            }
            sq.addTextChangedListener(new android.text.TextWatcher() {
                public void beforeTextChanged(CharSequence c, int a1, int b1, int c1) { }
                public void onTextChanged(CharSequence c, int a1, int b1, int c1) { }
                public void afterTextChanged(android.text.Editable e) {
                    String q = e.toString().trim().toLowerCase();
                    for (int i = 0; i < rowsV.size(); i++) rowsV.get(i).setVisibility(q.isEmpty() || hay.get(i).contains(q) ? View.VISIBLE : View.GONE);
                }
            });
        });
    }

    /** 4.0.10: بطاقة أداء مصدر (اضغط مطولاً على أي مصدر) */
    private void sourcePerf(long id) {
        get("/admin/sources/perf?id=" + id, r -> {
            boolean repo = r.optInt("repo") == 1;
            AlertDialog.Builder b = new AlertDialog.Builder(this).setTitle("📊 أداء المصدر").setMessage(str(r, "text")).setNegativeButton("إغلاق", null);
            java.util.function.Consumer<String> act = a -> post("/admin/sources/act", jo("id", id, "act", a), z -> Toast.makeText(this,
                    a.equals("repo") ? "🗄 نُقل إلى المستودع" : a.equals("keep") ? "✅ أُبقي (لن يُقترح قبل 60 يوماً)" : a.equals("daily") ? "📉 صار يُجلب مرة يومياً" : "↩ أُعيد للجلب", Toast.LENGTH_SHORT).show());
            if (repo) b.setPositiveButton("↩ أعِده", (d, w) -> act.accept("back"));
            else {
                b.setPositiveButton("🗄 إلى المستودع", (d, w) -> act.accept("repo"));
                b.setNeutralButton("✅ أبقِه", (d, w) -> act.accept("keep"));
            }
            b.show();
        });
    }

    private int countActive(JSONArray a) {
        int n = 0;
        for (int i = 0; i < a.length(); i++) { JSONObject s = a.optJSONObject(i); if (s != null && s.optInt("pending") == 0) n++; }
        return n;
    }

    private TextView section(String t) {
        TextView v = text(this, t, 15, PRIMARY, true);
        v.setPadding(dp(this, 4), dp(this, 10), dp(this, 4), dp(this, 6));
        return v;
    }

    private String kindIcon(String k) {
        return k.equals("tg") ? "✈️" : (k.equals("tgp") || k.equals("tgc")) ? "🔒" : k.equals("tgbot") ? "🤖" : k.equals("rss") ? "📰" : k.equals("manual") ? "🤝" : k.equals("link") ? "🔗" : "🌐";
    }

    private String sourceLink(JSONObject s) {
        String k = s.optString("kind"), v = s.optString("value");
        if (k.equals("tgbot")) return "https://t.me/" + v;
        if (k.equals("tgc")) return "https://t.me/c/" + v + "/1";
        return k.equals("tg") ? "https://t.me/s/" + v : k.equals("reliefweb") ? "https://reliefweb.int/jobs?search=" + v : v;
    }

    private static String str(JSONObject o, String k) {
        return o.isNull(k) ? "" : o.optString(k, "");
    }

    private View pendingRow(JSONObject s, Dialog d) {
        LinearLayout c = card(this);
        c.addView(oneLine(text(this, kindIcon(s.optString("kind")) + " " + str(s, "name"), 15, TEXT, true)));
        String orig = str(s, "orig");
        c.addView(oneLine(text(this, orig.isEmpty() ? str(s, "value") : orig, 12, MUTED, false)));
        c.addView(text(this, "اقترحه: " + str(s, "added_by") + " • " + ago(s.optLong("created")), 12, MUTED, false));
        c.setOnClickListener(v -> openUrl(sourceLink(s)));
        LinearLayout r = row(this);
        Button ok = button(this, "✅ قبول", true);
        Button no = button(this, "✕ رفض", false);
        ok.setOnClickListener(v -> post("/admin/sources/approve", jo("id", s.optInt("id"), "ok", true), x -> { d.dismiss(); adminSources(); refreshPending(); }));
        no.setOnClickListener(v -> post("/admin/sources/approve", jo("id", s.optInt("id"), "ok", false), x -> { d.dismiss(); adminSources(); refreshPending(); }));
        r.addView(ok, weight());
        r.addView(no, weight());
        c.addView(r, lpm(this, -1, -2, 8, 0));
        return c;
    }

    private View sourceRow(JSONObject s, Dialog d) {
        String kind = s.optString("kind");
        LinearLayout c = card(this);
        LinearLayout r = row(this);
        LinearLayout t = new LinearLayout(this);
        t.setOrientation(LinearLayout.VERTICAL);
        t.addView(oneLine(text(this, kindIcon(kind) + " " + str(s, "name"), 14, TEXT, true)));
        String err = str(s, "last_err");
        String st;
        if (kind.equals("manual")) st = "فيسبوك/لينكدإن — بالمشاركة فقط";
        else if (!err.isEmpty()) st = "❌ " + err;
        else if (s.optLong("last_ok", 0) > 0) st = "✅ " + ago(s.optLong("last_ok")) + " • أضاف " + s.optInt("total") + " إعلاناً" + (s.optInt("learn_total") > 0 ? " و" + s.optInt("learn_total") + " دورة" : "");
        else st = "⏳ بانتظار أول جلب";
        t.addView(oneLine(text(this, st, 12, err.isEmpty() ? MUTED : RED, false)));
        if (s.optInt("repo") == 1) t.addView(oneLine(text(this, "🗄 في المستودع: " + str(s, "repo_why"), 11, ORANGE, false)));
        TextView pf = text(this, "📊 الأداء", 11, PRIMARY, true);
        pf.setPadding(0, dp(this, 2), 0, dp(this, 2));
        pf.setOnClickListener(v -> sourcePerf(s.optLong("id")));
        t.addView(pf);
        int rej = s.optInt("rejected"), tot = s.optInt("total");
        if (rej > 0) {
            int pct = Math.round(100f * rej / Math.max(1, rej + tot));
            t.addView(oneLine(text(this, "🗑 رُفض " + rej + " منشوراً ليس وظيفة (" + pct + "%)", 11, pct >= 50 ? ORANGE : MUTED, false)));
        }
        if (kind.equals("tgbot")) {
            JSONObject bst = null;
            try { bst = new JSONObject(s.optString("state", "{}")); } catch (Exception ignored) { }
            if (bst != null) {
                int todo = bst.optJSONArray("todo") != null ? bst.optJSONArray("todo").length() : 0;
                long at = (long) (bst.optDouble("at", 0) * 1000), pause = (long) (bst.optDouble("pause_until", 0) * 1000);
                String line = "📚 حُوّل " + bst.optInt("fwd") + " ملفاً للقناة"
                        + (todo > 0 ? " • باقٍ " + todo + " قسم" : at > 0 ? " • آخر فهرسة كاملة: " + ago(at) + " • القادمة بعد 3 أشهر" : "")
                        + (pause > System.currentTimeMillis() ? "\n⏸ " + bst.optString("note", "متوقف مؤقتاً") : "");
                t.addView(text(this, line, 11, PRIMARY, false));
            }
            TextView rc = text(this, "🔄 أعد الفهرسة الآن", 11, PRIMARY, true);
            rc.setPadding(0, dp(this, 4), 0, dp(this, 2));
            rc.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("إعادة فهرسة البوت؟")
                    .setMessage("تبدأ من الجلب القادم على دفعات بطيئة. الملفات المحوّلة سابقاً لا تُكرّر في القناة.")
                    .setPositiveButton("ابدأ", (dd, w) -> post("/admin/sources/recrawl", jo("id", s.optInt("id")), x -> Toast.makeText(this, "ستبدأ الفهرسة من الجلب القادم", Toast.LENGTH_SHORT).show()))
                    .setNegativeButton("إلغاء", null).show());
            t.addView(rc);
        }
        if (!kind.equals("manual")) {
            final boolean isLearn = "learn".equals(s.optString("purpose"));
            TextView pu = text(this, isLearn ? "🎓 شامل • الأولوية للدورات والملفات  ⇄" : "📡 شامل: وظائف + مناقصات + دورات (الأولوية للوظائف)  ⇄", 11, PRIMARY, true);
            pu.setPadding(0, dp(this, 4), 0, dp(this, 2));
            pu.setOnClickListener(v -> post("/admin/sources/purpose", jo("id", s.optInt("id"), "purpose", isLearn ? "jobs" : "learn"), x -> {
                try { s.put("purpose", isLearn ? "jobs" : "learn"); } catch (Exception ignored) { }
                pu.setText(!isLearn ? "🎓 شامل • الأولوية للدورات والملفات  ⇄" : "📡 شامل: وظائف + مناقصات + دورات (الأولوية للوظائف)  ⇄");
                Toast.makeText(this, "تم التغيير، يُطبّق من الجلب القادم", Toast.LENGTH_SHORT).show();
            }));
            t.addView(pu);
        }
        String by = str(s, "added_by");
        if (!by.isEmpty() && !by.equals("seed") && by.contains("@")) t.addView(oneLine(text(this, "أضافه: " + by, 11, MUTED, false)));
        r.addView(t, new LinearLayout.LayoutParams(0, -2, 1));
        Switch sw = new Switch(this);
        sw.setChecked(s.optInt("enabled", 1) == 1);
        sw.setOnCheckedChangeListener((b, v) -> post("/admin/sources/toggle", jo("id", s.optInt("id"), "enabled", v), null));
        r.addView(sw);
        c.addView(r);
        t.setOnClickListener(v -> openUrl(sourceLink(s)));
        t.setOnLongClickListener(v -> {
            new AlertDialog.Builder(this).setMessage("حذف المصدر «" + str(s, "name") + "»؟")
                    .setPositiveButton("حذف", (x, w) -> post("/admin/sources/delete", jo("id", s.optInt("id")), y -> { d.dismiss(); adminSources(); }))
                    .setNegativeButton("إلغاء", null).show();
            return true;
        });
        return c;
    }

    // ===== 3.3: المستخدمون بتبويبات وفلاتر: الحسابات، مشتركو البوت، الزوار =====
    private JSONObject usersData;
    private int usersTab = 0, usersSort = 0, usersVia = 0, usersAct = 0, usersExtra = 0;
    private String usersQ = "";

    private void adminUsers() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("المستخدمون", dh);
        l.addView(text(this, "جارٍ التحميل…", 14, MUTED, false));
        dh[0].show();
        get("/admin/users", r -> { usersData = r; renderUsers(l, dh); });
    }

    private void renderUsers(LinearLayout l, Dialog[] dh) {
        l.removeAllViews();
        JSONObject r = usersData;
        if (r == null) return;
        JSONArray a = r.optJSONArray("users"), subs = r.optJSONArray("subs");
        JSONObject gs = r.optJSONObject("guests");
        int na = a == null ? 0 : a.length(), ns = 0;
        for (int i = 0; subs != null && i < subs.length(); i++) if (subs.optJSONObject(i).optInt("active") == 1) ns++;
        LinearLayout tabsRow = row(this);
        String[] tn = {"👤 الحسابات (" + na + ")", "🤖 البوت (" + ns + ")", "👀 الزوار (" + (gs == null ? 0 : gs.optInt("total")) + ")"};
        for (int i = 0; i < 3; i++) {
            final int k = i;
            TextView t = chip(this, tn[i], usersTab == i);
            t.setOnClickListener(v -> { usersTab = k; renderUsers(l, dh); });
            tabsRow.addView(t, weight());
        }
        l.addView(tabsRow, lpm(this, -1, -2, 0, 8));
        long now = System.currentTimeMillis(), D = Store.DAY;
        if (usersTab == 2) {
            LinearLayout c = card(this);
            StringBuilder sb = new StringBuilder("👀 زوار بلا حساب (ثبّتوا التطبيق ولم يسجّلوا)\n\nالمجموع: " + (gs == null ? 0 : gs.optInt("total"))
                    + "\nنشطون آخر 7 أيام: " + (gs == null ? 0 : gs.optInt("active7")) + "\nجدد آخر 7 أيام: " + (gs == null ? 0 : gs.optInt("new7")));
            JSONArray vv = gs == null ? null : gs.optJSONArray("vers"), mm = gs == null ? null : gs.optJSONArray("models");
            if (vv != null && vv.length() > 0) { sb.append("\n\n🔢 النسخ:"); for (int i = 0; i < vv.length(); i++) sb.append("\n  ").append(vv.optJSONObject(i).optString("v", "?")).append(" ← ").append(vv.optJSONObject(i).optInt("n")); }
            if (mm != null && mm.length() > 0) { sb.append("\n\n📱 الأجهزة:"); for (int i = 0; i < mm.length(); i++) sb.append("\n  ").append(mm.optJSONObject(i).optString("v", "?")).append(" ← ").append(mm.optJSONObject(i).optInt("n")); }
            c.addView(text(this, sb.toString(), 13, TEXT, false));
            l.addView(c);
            return;
        }
        // بحث + فلاتر (تبديل بالضغط)
        EditText q = input("🔎 بحث بالاسم أو الإيميل أو المعرّف");
        q.setText(usersQ);
        q.setSingleLine(true);
        q.setImeOptions(android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH);
        q.setOnEditorActionListener((v, act, ev) -> { usersQ = q.getText().toString().trim(); renderUsers(l, dh); return true; });
        l.addView(q, lpm(this, -1, -2, 0, 6));
        String[] sorts = {"↕ الأحدث اشتراكاً", "↕ آخر فتح/استلام", "↕ الاسم"};
        String[] vias = {"🔑 كل طرق الدخول", "🔑 Google", "🔑 تيليغرام"};
        String[] acts = {"⏱ كل النشاط", "⏱ نشط 7 أيام", "⏱ غير نشط 7 أيام", "⏱ غير نشط 30 يوماً"};
        String[] extras = usersTab == 0 ? new String[]{"➕ بلا فلتر إضافي", "📄 رفع سيرة", "📋 لديه طلبات", "🛠 أدمن", "⛔ موقوف"} : new String[]{"➕ كل المشتركين", "✅ فعّال", "⏸ أوقف/حظر", "⚡ فوري", "🌙 ملخص يومي"};
        LinearLayout f1 = row(this), f2 = row(this);
        TextView cs = chip(this, sorts[usersSort], false), cv = chip(this, vias[usersVia], usersVia > 0), ca = chip(this, acts[usersAct], usersAct > 0), ce = chip(this, extras[Math.min(usersExtra, extras.length - 1)], usersExtra > 0);
        cs.setOnClickListener(v -> { usersSort = (usersSort + 1) % 3; renderUsers(l, dh); });
        cv.setOnClickListener(v -> { usersVia = (usersVia + 1) % 3; renderUsers(l, dh); });
        ca.setOnClickListener(v -> { usersAct = (usersAct + 1) % 4; renderUsers(l, dh); });
        ce.setOnClickListener(v -> { usersExtra = (usersExtra + 1) % extras.length; renderUsers(l, dh); });
        f1.addView(cs, weight());
        if (usersTab == 0) f1.addView(cv, weight());
        f2.addView(ca, weight());
        f2.addView(ce, weight());
        l.addView(f1, lpm(this, -1, -2, 0, 4));
        l.addView(f2, lpm(this, -1, -2, 0, 8));
        String ql = usersQ.toLowerCase();
        java.util.List<JSONObject> items = new java.util.ArrayList<>();
        JSONArray src = usersTab == 0 ? a : subs;
        for (int i = 0; src != null && i < src.length(); i++) {
            JSONObject u = src.optJSONObject(i);
            if (u == null) continue;
            String hay = (str(u, "name") + " " + str(u, "email") + " " + str(u, "uname")).toLowerCase();
            if (!ql.isEmpty() && !hay.contains(ql)) continue;
            long last = usersTab == 0 ? u.optLong("last_seen") : u.optLong("last_sent");
            if (usersAct == 1 && now - last > 7 * D) continue;
            if (usersAct == 2 && now - last <= 7 * D) continue;
            if (usersAct == 3 && now - last <= 30 * D) continue;
            if (usersTab == 0) {
                if (usersVia == 1 && !"google".equals(str(u, "via"))) continue;
                if (usersVia == 2 && !"tg".equals(str(u, "via"))) continue;
                if (usersExtra == 1 && u.optInt("cv") != 1) continue;
                if (usersExtra == 2 && u.optInt("apps") == 0) continue;
                if (usersExtra == 3 && !"admin".equals(str(u, "role"))) continue;
                if (usersExtra == 4 && !"blocked".equals(str(u, "status"))) continue;
            } else {
                boolean act = u.optInt("active") == 1 && u.optInt("blocked") == 0;
                if (usersExtra == 1 && !act) continue;
                if (usersExtra == 2 && act) continue;
                if (usersExtra == 3 && !"instant".equals(str(u, "mode"))) continue;
                if (usersExtra == 4 && !"daily".equals(str(u, "mode"))) continue;
            }
            items.add(u);
        }
        final int tab = usersTab;
        items.sort((x, y) -> usersSort == 2 ? str(x, "name").compareTo(str(y, "name"))
                : Long.compare(usersSort == 0 ? y.optLong("created") : (tab == 0 ? y.optLong("last_seen") : y.optLong("last_sent")),
                               usersSort == 0 ? x.optLong("created") : (tab == 0 ? x.optLong("last_seen") : x.optLong("last_sent"))));
        l.addView(text(this, "المعروض: " + items.size() + " من " + (src == null ? 0 : src.length()), 13, MUTED, true), lpm(this, -1, -2, 0, 6));
        java.text.SimpleDateFormat df = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US);
        String meEmail = Store.p(this).getString("email", ""), latest = Store.p(this).getString("upd_ver", "");
        for (JSONObject u : items.subList(0, Math.min(items.size(), 300))) {
            LinearLayout c = card(this);
            String name = str(u, "name");
            if (tab == 1) {
                boolean act = u.optInt("active") == 1 && u.optInt("blocked") == 0;
                c.addView(oneLine(text(this, (act ? "🤖 " : u.optInt("blocked") == 1 ? "🚫 " : "⏸ ") + (name.isEmpty() ? "مستخدم" : name) + (str(u, "uname").isEmpty() ? "" : "  @" + str(u, "uname")), 15, TEXT, true)));
                String sp = "all".equals(str(u, "specs")) ? "كل الاختصاصات" : Labels.names(Labels.SPECS, str(u, "specs"));
                String gv = "all".equals(str(u, "govs")) ? "كل المحافظات" : Labels.names(Labels.GOVS, str(u, "govs"));
                c.addView(text(this, "🎓 " + (sp.isEmpty() ? "—" : sp) + (u.optInt("tenders") == 1 ? " + 📑 مناقصات" : "") + "\n📍 " + (gv.isEmpty() ? "—" : gv)
                        + "\n🔔 " + ("daily".equals(str(u, "mode")) ? "ملخص يومي" : "فوري") + " • 📨 استلم " + u.optInt("sent") + " فرصة"
                        + "\n📅 اشترك: " + df.format(new java.util.Date(u.optLong("created"))) + " • آخر استلام: " + (u.optLong("last_sent") > 0 ? ago(u.optLong("last_sent")) : "—")
                        + (str(u, "src").isEmpty() ? "" : " • من: " + str(u, "src")), 12, MUTED, false));
                l.addView(c, lpm(this, -1, -2, 0, 8));
                continue;
            }
            String email = str(u, "email");
            boolean isAdmin = "admin".equals(str(u, "role")), blocked = "blocked".equals(str(u, "status"));
            c.addView(oneLine(text(this, (blocked ? "⛔ " : isAdmin ? "🛠 " : "👤 ") + (name.isEmpty() ? email : name) + ("tg".equals(str(u, "via")) ? "  ✈️" : "  G"), 15, TEXT, true)));
            if (!"tg".equals(str(u, "via"))) c.addView(oneLine(text(this, email, 12, MUTED, false)));
            String model = str(u, "model"), ver = str(u, "ver");
            c.addView(text(this, "📅 اشترك: " + (u.optLong("created") > 0 ? df.format(new java.util.Date(u.optLong("created"))) : "—")
                    + "\n🕒 آخر فتح: " + (u.optLong("last_seen") > 0 ? ago(u.optLong("last_seen")) : "—")
                    + "  •  🔄 آخر مزامنة: " + (u.optLong("last_sync") > 0 ? ago(u.optLong("last_sync")) : "—")
                    + "\n" + (u.optInt("cv") == 1 ? "📄 سيرة ذاتية • " : "") + "📋 طلبات: " + u.optInt("apps") + " • مصادر: " + u.optInt("contrib") + " • مشاركات: " + u.optInt("shares")
                    + (model.isEmpty() ? "" : "\n📱 " + model + (ver.isEmpty() ? "" : " • v" + ver + (!latest.isEmpty() && Updater.cmp(latest, ver) > 0 ? " 🟠 قديم" : ""))), 12, MUTED, false));
            if (!email.equals("eng.feras8585@gmail.com") && !email.equals(meEmail)) {
                LinearLayout r2 = row(this);
                Button role = button(this, isAdmin ? "إزالة صلاحية الأدمن" : "اجعله أدمن", false);
                String who = name.isEmpty() ? email : name;
                role.setOnClickListener(v -> new AlertDialog.Builder(this)
                        .setMessage(isAdmin ? "إزالة صلاحية الأدمن من " + who + "؟" : "هل تريد جعل " + who + " أدمن؟\nسيرى المصادر والتصحيحات والبلاغات ويستطيع الموافقة والإدارة (دون صلاحية عرض المستخدمين أو رفع أدمن).")
                        .setPositiveButton("نعم", (x, w) -> post("/admin/users/role", jo("email", email, "role", isAdmin ? "user" : "admin"), y -> { dh[0].dismiss(); adminUsers(); }))
                        .setNegativeButton("إلغاء", null).show());
                Button blk = button(this, blocked ? "✅ تفعيل" : "⛔ إيقاف", false);
                blk.setOnClickListener(v -> new AlertDialog.Builder(this).setMessage((blocked ? "تفعيل " : "إيقاف ") + who + "؟")
                        .setPositiveButton("نعم", (x, w) -> post("/admin/users/status", jo("email", email, "status", blocked ? "active" : "blocked"), y -> { dh[0].dismiss(); adminUsers(); }))
                        .setNegativeButton("إلغاء", null).show());
                r2.addView(role, weight());
                r2.addView(blk, weight());
                c.addView(r2, lpm(this, -1, -2, 8, 0));
            }
            l.addView(c, lpm(this, -1, -2, 0, 8));
        }
    }

    private void adminFixes() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("تصحيحات التصنيف", dh);
        l.addView(text(this, "جارٍ التحميل…", 14, MUTED, false));
        dh[0].show();
        get("/admin/fixes", r -> {
            l.removeAllViews();
            JSONArray a = r.optJSONArray("fixes");
            if (a == null || a.length() == 0) { l.addView(text(this, "لا توجد تصحيحات بانتظار الموافقة ✅", 15, MUTED, false)); return; }
            for (int i = 0; i < a.length(); i++) {
                JSONObject f = a.optJSONObject(i);
                if (f == null) continue;
                LinearLayout c = card(this);
                String tt = str(f, "title");
                c.addView(text(this, tt.isEmpty() ? "إعلان محذوف" : tt, 15, TEXT, true));
                if (!str(f, "specs").isEmpty() || !str(f, "govs").isEmpty()) {
                    c.addView(text(this, "الحالي: 🏷 " + Labels.names(Labels.SPECS, str(f, "j_specs")) + "  📍 " + Labels.names(Labels.GOVS, str(f, "j_govs")), 12, MUTED, false));
                    c.addView(text(this, "المقترح: 🏷 " + Labels.names(Labels.SPECS, str(f, "specs")) + "  📍 " + Labels.names(Labels.GOVS, str(f, "govs")), 13, GREEN, true));
                }
                if (!str(f, "s_title").isEmpty()) c.addView(text(this, "✏️ العنوان المقترح: " + str(f, "s_title"), 13, GREEN, true));
                if (!str(f, "s_org").isEmpty()) c.addView(text(this, "🏢 الجهة المقترحة: " + str(f, "s_org") + (str(f, "j_org").isEmpty() ? "" : "  (الحالية: " + str(f, "j_org") + ")"), 13, GREEN, true));
                c.addView(text(this, "من: " + str(f, "email") + " • " + ago(f.optLong("created")), 11, MUTED, false));
                LinearLayout r2 = row(this);
                Button ok = button(this, "✅ اعتماد", true);
                Button no = button(this, "✕ رفض", false);
                ok.setOnClickListener(v -> post("/admin/fixes/decide", jo("id", f.optInt("id"), "ok", true), x -> { dh[0].dismiss(); adminFixes(); refreshPending(); }));
                no.setOnClickListener(v -> post("/admin/fixes/decide", jo("id", f.optInt("id"), "ok", false), x -> { dh[0].dismiss(); adminFixes(); refreshPending(); }));
                r2.addView(ok, weight());
                r2.addView(no, weight());
                c.addView(r2, lpm(this, -1, -2, 8, 0));
                l.addView(c, lpm(this, -1, -2, 0, 8));
            }
        });
    }

    private void adminAnnounce() {
        EditText e = input("نص الإعلان…");
        e.setMinLines(3);
        LinearLayout box = new LinearLayout(this);
        box.setPadding(dp(this, 18), dp(this, 8), dp(this, 18), 0);
        box.addView(e, lp(-1, -2));
        new AlertDialog.Builder(this).setTitle("📢 إعلان لكل المستخدمين").setMessage("يظهر في قائمة الإشعارات 🔔 عند الجميع ويصل كإشعار على الهاتف.").setView(box)
                .setPositiveButton("إرسال", (d, w) -> post("/admin/announce", jo("text", e.getText().toString().trim()), r -> {
                    Toast.makeText(this, "✅ أُرسل الإعلان", Toast.LENGTH_SHORT).show();
                    Context app = getApplicationContext();
                    new Thread(() -> {
                        try { Sync.syncAnnouncements(app, false); } catch (Throwable ignored) { }
                        ui.post(() -> { setStatus(); showAnnouncements(); });
                    }).start();
                }))
                .setNegativeButton("إلغاء", null).show();
    }

    private void adminStats() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("الإحصائيات", dh);
        l.addView(text(this, "جارٍ التحميل…", 14, MUTED, false));
        dh[0].show();
        get("/admin/stats", r -> {
            l.removeAllViews();
            LinearLayout c = card(this);
            c.addView(text(this, "📦 الإعلانات المحفوظة: " + r.optInt("jobs") + "\n🆕 آخر 24 ساعة: " + r.optInt("today")
                    + "\n👥 المستخدمون: " + r.optInt("users") + " (نشطون هذا الأسبوع: " + r.optInt("active7") + ")"
                    + "\n🔄 آخر جلب: " + (r.optLong("lastRun") > 0 ? ago(r.optLong("lastRun")) : "—"), 15, TEXT, false));
            l.addView(c, lpm(this, -1, -2, 0, 10));
            // 3.2: الوصول (صفحة التحميل ← التحميل ← التثبيت ← الحساب، القناة، التقديم، طلباتي)
            LinearLayout reachCard = card(this);
            LinearLayout reachRow = row(this);
            TextView reachTxt = text(this, "⏳", 14, TEXT, false);
            reachTxt.setTextIsSelectable(true);
            int[] reachDs = {1, 7, 30};
            String[] reachDn = {"اليوم", "7 أيام", "30 يوماً"};
            TextView[] reachChips = new TextView[3];
            Runnable[] reachLoad = new Runnable[1];
            int[] reachCur = {7};
            reachLoad[0] = () -> {
                reachTxt.setText("⏳");
                get("/admin/reach?d=" + reachCur[0], x -> reachTxt.setText(x.optString("text") + "\n\n" + x.optString("sum")));
            };
            for (int i = 0; i < 3; i++) {
                final int di = reachDs[i];
                reachChips[i] = chip(this, reachDn[i], di == 7);
                reachChips[i].setOnClickListener(v -> { reachCur[0] = di; for (int k = 0; k < 3; k++) setChip(this, reachChips[k], reachDs[k] == di); reachLoad[0].run(); });
                reachRow.addView(reachChips[i], weight());
            }
            reachCard.addView(reachRow, lpm(this, -1, -2, 0, 8));
            reachCard.addView(reachTxt);
            l.addView(reachCard, lpm(this, -1, -2, 0, 10));
            get("/admin/reach?d=7", x -> reachTxt.setText(x.optString("text") + "\n\n" + x.optString("sum")));

            JSONObject ins = r.optJSONObject("installs");
            if (ins != null) {
                LinearLayout ic = card(this);
                ic.addView(text(this, "📱 التثبيتات والأجهزة والزوار", 15, TEXT, true));
                int tot = ins.optInt("total"), reg = ins.optInt("registered"), gst = ins.optInt("guest");
                int regPct = tot > 0 ? Math.round(100f * reg / tot) : 0;
                int gstPct = tot > 0 ? 100 - regPct : 0;
                ic.addView(text(this, "📲 إجمالي الهواتف المثبّتة: " + tot
                        + "\n✅ مسجّلون بحساب Google: " + reg + " (" + regPct + "%)"
                        + "\n👀 زوار بدون حساب: " + gst + " (" + gstPct + "%)"
                        + "\n🕒 نشطون آخر 7 أيام: " + ins.optInt("active7")
                        + (ins.optInt("rooted") > 0 ? "\n🔓 أجهزة عليها روت: " + ins.optInt("rooted") : ""), 14, TEXT, false));
                ic.addView(text(this, "🆕 جديد: اليوم " + ins.optInt("new1") + " • آخر 7 أيام " + ins.optInt("new7")
                        + (ins.optInt("legacy30") > 0 ? "\n🧓 أجهزة بنسخ قديمة جداً (بلا بصمة) خلال 30 يوماً: " + ins.optInt("legacy30") : ""), 13, TEXT, false), lpm(this, -1, -2, 6, 0));
                JSONArray daily = ins.optJSONArray("daily");
                if (daily != null && daily.length() > 0) {
                    int mx = 1;
                    for (int i = 0; i < daily.length(); i++) mx = Math.max(mx, daily.optJSONObject(i).optInt("n"));
                    StringBuilder sp = new StringBuilder("تثبيتات آخر 30 يوماً: ");
                    String bars = "▁▂▃▄▅▆▇█";
                    for (int i = 0; i < daily.length(); i++) sp.append(bars.charAt(Math.min(7, daily.optJSONObject(i).optInt("n") * 7 / mx)));
                    ic.addView(text(this, sp.toString(), 13, PRIMARY, false), lpm(this, -1, -2, 4, 0));
                }
                JSONArray brs = ins.optJSONArray("brands");
                if (brs != null && brs.length() > 0) {
                    StringBuilder bs = new StringBuilder("\nحسب الشركة والطراز:");
                    for (int i = 0; i < brs.length(); i++) {
                        JSONObject b2 = brs.optJSONObject(i);
                        bs.append("\n▪ ").append(str(b2, "brand")).append(" — ").append(b2.optInt("n"));
                        JSONArray ms2 = b2.optJSONArray("models");
                        if (ms2 != null) for (int j = 0; j < ms2.length(); j++) {
                            JSONObject m2 = ms2.optJSONObject(j);
                            bs.append("\n     • ").append(str(m2, "model")).append(" (").append(m2.optInt("n")).append(")");
                        }
                    }
                    ic.addView(text(this, bs.toString(), 13, TEXT, false));
                }
                JSONArray avs2 = ins.optJSONArray("appVers");
                if (avs2 != null && avs2.length() > 0) {
                    StringBuilder vs = new StringBuilder("\nنسخ التطبيق على الهواتف: ");
                    for (int i = 0; i < avs2.length(); i++) {
                        JSONObject a3 = avs2.optJSONObject(i);
                        if (i > 0) vs.append(" • ");
                        vs.append(str(a3, "v")).append(" (").append(a3.optInt("n")).append(")");
                    }
                    ic.addView(text(this, vs.toString(), 12, MUTED, false));
                }
                JSONArray mods = brs != null && brs.length() > 0 ? null : ins.optJSONArray("topModels");
                if (mods != null && mods.length() > 0) {
                    StringBuilder ms = new StringBuilder("\nأكثر الهواتف انتشاراً:");
                    for (int i = 0; i < mods.length(); i++) {
                        JSONObject m = mods.optJSONObject(i);
                        ms.append("\n  • ").append(str(m, "model")).append(" ← ").append(m.optInt("n"));
                    }
                    ic.addView(text(this, ms.toString(), 13, MUTED, false));
                }
                JSONArray avs = ins.optJSONArray("androidVers");
                if (avs != null && avs.length() > 0) {
                    StringBuilder as = new StringBuilder("\nإصدارات أندرويد: ");
                    for (int i = 0; i < avs.length(); i++) {
                        JSONObject a2 = avs.optJSONObject(i);
                        if (i > 0) as.append(" • ");
                        as.append("Android ").append(str(a2, "v")).append(" (").append(a2.optInt("n")).append(")");
                    }
                    ic.addView(text(this, as.toString(), 12, MUTED, false));
                }
                l.addView(ic, lpm(this, -1, -2, 0, 10));
            }
            JSONObject del = r.optJSONObject("deletions");
            if (del != null && del.optInt("total") > 0) {
                LinearLayout dl = card(this);
                dl.addView(text(this, "🗑 الحسابات المحذوفة (" + del.optInt("total") + ")", 15, RED, true));
                JSONArray br = del.optJSONArray("byReason");
                if (br != null) for (int i = 0; i < br.length(); i++) {
                    JSONObject o = br.optJSONObject(i);
                    dl.addView(text(this, "• " + delReasonLabel(str(o, "reason")) + ": " + o.optInt("n"), 13, TEXT, false));
                }
                l.addView(dl, lpm(this, -1, -2, 0, 10));
            }
                        JSONArray days = r.optJSONArray("days");
            if (days != null) {
                LinearLayout dc = card(this);
                dc.addView(text(this, "📈 الفرص الجديدة يومياً (آخر 14 يوم)", 15, TEXT, true));
                int max = 1;
                for (int i = 0; i < days.length(); i++) max = Math.max(max, days.optJSONObject(i).optInt("n"));
                for (int i = 0; i < days.length(); i++) {
                    JSONObject dd = days.optJSONObject(i);
                    LinearLayout rr = row(this);
                    rr.setPadding(0, dp(this, 3), 0, dp(this, 3));
                    String day = dd.optString("day");
                    rr.addView(text(this, day.length() > 5 ? day.substring(5) : day, 12, MUTED, false), new LinearLayout.LayoutParams(dp(this, 48), -2));
                    View bar = new View(this);
                    bar.setBackground(round(this, PRIMARY, 4));
                    int w = Math.max(dp(this, 2), (int) (dp(this, 200) * dd.optInt("n") / (float) max));
                    rr.addView(bar, new LinearLayout.LayoutParams(w, dp(this, 12)));
                    rr.addView(text(this, "  " + dd.optInt("n"), 12, TEXT, false));
                    dc.addView(rr);
                }
                l.addView(dc, lpm(this, -1, -2, 0, 10));
            }
            JSONArray top = r.optJSONArray("topSources");
            if (top != null) {
                LinearLayout tc = card(this);
                tc.addView(text(this, "🏆 أكثر المصادر إفادة", 15, TEXT, true));
                for (int i = 0; i < top.length(); i++) {
                    JSONObject s = top.optJSONObject(i);
                    tc.addView(text(this, (i + 1) + ". " + str(s, "name") + " — " + s.optInt("total") + " إعلان", 13, TEXT, false));
                }
                l.addView(tc, lpm(this, -1, -2, 0, 10));
            }
            JSONArray noisy = r.optJSONArray("noisy");
            if (noisy != null && noisy.length() > 0) {
                LinearLayout nc = card(this);
                nc.addView(text(this, "🗑 أكثر المصادر نشراً لغير الوظائف", 15, ORANGE, true));
                for (int i = 0; i < noisy.length(); i++) {
                    JSONObject s = noisy.optJSONObject(i);
                    int rj = s.optInt("rejected"), tt = s.optInt("total");
                    nc.addView(text(this, "• " + str(s, "name") + ": " + Math.round(100f * rj / Math.max(1, rj + tt)) + "% مرفوض (" + rj + " من " + (rj + tt) + ")", 13, TEXT, false));
                }
                l.addView(nc, lpm(this, -1, -2, 0, 10));
            }
            JSONObject cl = r.optJSONObject("cleanup");
            if (cl != null) {
                LinearLayout cc = card(this);
                cc.addView(text(this, "🧹 التنظيف التلقائي: حُذف " + cl.optInt("removed") + " منشوراً ليس وظيفة، ووُسم " + cl.optInt("doubt") + " كمشكوك", 13, TEXT, false));
                l.addView(cc, lpm(this, -1, -2, 0, 10));
            }
            JSONArray broken = r.optJSONArray("broken");
            if (broken != null && broken.length() > 0) {
                LinearLayout bc = card(this);
                bc.addView(text(this, "⚠️ مصادر معطلة", 15, RED, true));
                for (int i = 0; i < broken.length(); i++) {
                    JSONObject s = broken.optJSONObject(i);
                    bc.addView(text(this, "• " + str(s, "name") + ": " + str(s, "last_err"), 13, TEXT, false));
                }
                l.addView(bc, lp(-1, -2));
            }
        });
    }

    // صورة الإعلان (منشورات تيليغرام بالصورة)
    /** 4.0.11: صور الإعلان (حتى 4) + ملف الإعلان الرسمي من خادمنا */
    private void addMedia(LinearLayout l, String image, String media) {
        JSONObject md = null;
        try { if (media != null && !media.isEmpty()) md = new JSONObject(media); } catch (Exception ignored) { }
        JSONArray imgs = md == null ? null : md.optJSONArray("imgs");
        if (imgs != null && imgs.length() > 0) { for (int i = 0; i < imgs.length(); i++) l.addView(imageView(imgs.optString(i)), lpm(this, -1, -2, 0, 10)); }
        else if (image != null && !image.isEmpty()) l.addView(imageView(image), lpm(this, -1, -2, 0, 10));
        JSONObject doc = md == null ? null : md.optJSONObject("doc");
        if (doc != null) {
            boolean ready = doc.optInt("ready") == 1;
            String nm = doc.optString("name"), sz = doc.optString("size");
            Button b = button(this, (ready ? "📎 " : "⏳ ") + (nm.isEmpty() ? "ملف الإعلان الرسمي" : nm) + (sz.isEmpty() ? "" : " • " + sz) + (ready ? "" : "\n(قيد التجهيز — يجهز خلال دقائق)"), false);
            final String u = doc.optString("url");
            b.setEnabled(ready && !u.isEmpty());
            b.setOnClickListener(v -> { openUrl(u); try { Sync.ev(jo("k", "media")); } catch (Throwable ignored) { } });
            l.addView(b, lpm(this, -1, -2, 0, 10));
        }
    }

    private View imageView(String url) {
        android.widget.ImageView iv = new android.widget.ImageView(this);
        iv.setAdjustViewBounds(true);
        iv.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
        iv.setBackground(round(this, CARD, 14));
        iv.setMinimumHeight(dp(this, 160));
        iv.setContentDescription("صورة الإعلان");
        new Thread(() -> {
            android.graphics.Bitmap bm = loadBitmap(url);
            ui.post(() -> {
                if (bm != null) {
                    iv.setImageBitmap(bm);
                    iv.setOnClickListener(v -> {
                        Dialog full = new Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
                        android.widget.ImageView big = new android.widget.ImageView(this);
                        big.setImageBitmap(bm);
                        big.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
                        big.setBackgroundColor(Color.BLACK);
                        big.setOnClickListener(x -> full.dismiss());
                        full.setContentView(big);
                        full.show();
                        Toast.makeText(this, "اضغط على الصورة للإغلاق", Toast.LENGTH_SHORT).show();
                    });
                } else {
                    iv.setMinimumHeight(0);
                    iv.setVisibility(View.GONE);
                }
            });
        }).start();
        return iv;
    }

    private static android.graphics.Bitmap loadBitmap(String url) {
        try {
            java.net.HttpURLConnection con = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
            con.setConnectTimeout(15000);
            con.setReadTimeout(30000);
            con.setRequestProperty("User-Agent", "Mozilla/5.0");
            try (java.io.InputStream in = con.getInputStream()) {
                android.graphics.BitmapFactory.Options o = new android.graphics.BitmapFactory.Options();
                o.inPreferredConfig = android.graphics.Bitmap.Config.RGB_565;
                return android.graphics.BitmapFactory.decodeStream(in, null, o);
            }
        } catch (Throwable e) {
            return null;
        }
    }

    private void adminFlags() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("البلاغات", dh);
        l.addView(text(this, "جارٍ التحميل…", 14, MUTED, false));
        dh[0].show();
        get("/admin/flags", r -> {
            l.removeAllViews();
            JSONArray a = r.optJSONArray("flags");
            if (a == null || a.length() == 0) { l.addView(text(this, "لا توجد بلاغات ✅", 15, MUTED, false)); return; }
            l.addView(text(this, "الإعلانات التي أبلغ عنها المستخدمون أنها ليست وظائف. ما وصل لبلاغين أُخفي تلقائياً عن الجميع.", 13, MUTED, false));
            for (int i = 0; i < a.length(); i++) {
                JSONObject f = a.optJSONObject(i);
                if (f == null) continue;
                LinearLayout c = card(this);
                c.addView(text(this, str(f, "title"), 15, TEXT, true));
                c.addView(text(this, "🚩 " + f.optInt("n") + " بلاغ" + (f.optInt("hidden") > 0 ? " • مخفي عن الجميع" : " • ما زال ظاهراً") + "\nمن: " + str(f, "who") + "\nالمصدر: " + str(f, "src"), 12, MUTED, false));
                String u = str(f, "url");
                if (u.startsWith("http")) c.setOnClickListener(v -> openUrl(u));
                LinearLayout r2 = row(this);
                Button del = button(this, "🗑 حذف نهائياً", true);
                Button res = button(this, "↩ إعادة (إعلان سليم)", false);
                del.setOnClickListener(v -> post("/admin/flags/decide", jo("id", f.optInt("id"), "action", "delete"), x -> { dh[0].dismiss(); adminFlags(); refreshPending(); }));
                res.setOnClickListener(v -> post("/admin/flags/decide", jo("id", f.optInt("id"), "action", "restore"), x -> { dh[0].dismiss(); adminFlags(); refreshPending(); }));
                r2.addView(del, weight());
                r2.addView(res, weight());
                c.addView(r2, lpm(this, -1, -2, 8, 0));
                l.addView(c, lpm(this, -1, -2, 0, 8));
            }
        });
    }

    // =====================================================================
    // حذف الحساب نهائياً (2.4)
    // =====================================================================
    private static final String[][] DEL_REASONS = {
            {"found_job", "وجدت وظيفة مناسبة 🎉"},
            {"not_relevant", "الوظائف لا تناسب اختصاصي أو منطقتي"},
            {"too_many_notifs", "كثرة الإشعارات"},
            {"tech_issue", "مشكلة تقنية أو بطء في التطبيق"},
            {"privacy", "أسباب تتعلق بالخصوصية"},
            {"other", "سبب آخر"},
    };

    private static String delReasonLabel(String code) {
        for (String[] r : DEL_REASONS) if (r[0].equals(code)) return r[1];
        return code;
    }

    private void deleteAccountStep1() {
        String[] labels = new String[DEL_REASONS.length];
        for (int i = 0; i < DEL_REASONS.length; i++) labels[i] = DEL_REASONS[i][1];
        final int[] picked = {-1};
        EditText note = input("ملاحظة إضافية لتحسين التطبيق (اختياري)");
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(this, 18), dp(this, 4), dp(this, 18), 0);
        box.addView(note, lp(-1, -2));
        AlertDialog dlg = new AlertDialog.Builder(this)
                .setTitle("🗑 لماذا تريد حذف حسابك؟")
                .setSingleChoiceItems(labels, -1, (d, which) -> picked[0] = which)
                .setView(box)
                .setPositiveButton("متابعة ←", null)
                .setNegativeButton("إلغاء", null)
                .create();
        dlg.setOnShowListener(x -> dlg.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (picked[0] < 0) {
                Toast.makeText(this, "يرجى اختيار سبب الحذف أولاً", Toast.LENGTH_SHORT).show();
                return;
            }
            dlg.dismiss();
            deleteAccountStep2(DEL_REASONS[picked[0]][0], note.getText().toString().trim());
        }));
        dlg.show();
    }

    private void deleteAccountStep2(String reason, String note) {
        EditText confirm = input("اكتب كلمة delete هنا للتأكيد");
        confirm.setSingleLine(true);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(this, 18), dp(this, 8), dp(this, 18), 0);
        box.addView(confirm, lp(-1, -2));
        AlertDialog dlg = new AlertDialog.Builder(this)
                .setTitle("⚠️ تأكيد الحذف النهائي")
                .setMessage("سيُمسح حسابك وسيرتك الذاتية ومحفوظاتك وإعداداتك نهائياً من الخادم ولا يمكن التراجع.\n\nاكتب عبارة  delete  للتأكيد:")
                .setView(box)
                .setPositiveButton("حذف نهائي", (d, w) -> post("/account/delete", jo("reason", reason, "note", note, "confirm", confirm.getText().toString().trim()), r -> {
                    Sync.pingInstall(this, true);
                    signedOut("تم حذف حسابك وجميع بياناتك نهائياً");
                }))
                .setNegativeButton("تراجع", null)
                .create();
        dlg.setOnShowListener(x -> {
            Button ok = dlg.getButton(AlertDialog.BUTTON_POSITIVE);
            ok.setTextColor(RED);
            ok.setEnabled(false);
            confirm.addTextChangedListener(new TextWatcher() {
                public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
                public void onTextChanged(CharSequence s, int a, int b, int c) { }
                public void afterTextChanged(Editable s) {
                    ok.setEnabled("delete".equalsIgnoreCase(s.toString().trim()));
                }
            });
        });
        dlg.show();
    }

    // =====================================================================
    // الأدمن: مفاتيح التشغيل عن بُعد (2.4)
    // =====================================================================
    private void adminFeatures() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("مفاتيح الميزات عن بُعد", dh);
        l.addView(text(this, "جارٍ التحميل…", 14, MUTED, false));
        dh[0].show();
        get("/admin/features", r -> {
            l.removeAllViews();
            JSONObject f = r.optJSONObject("flags");
            if (f == null) return;
            Store.saveFlags(this, f);
            l.addView(text(this, "تغييراتك تُحفظ فوراً على الخادم وتُطبّق عند المستخدمين في المزامنة التالية دون الحاجة لتحديث التطبيق.", 13, MUTED, false));
            String[][] items = {
                    {"tenders", "📑 قسم المناقصات"},
                    {"cv_match", "📄 السيرة الذاتية ونسبة التطابق"},
                    {"suggest_source", "➕ اقتراح المصادر من المستخدمين"},
                    {"share_job", "🤝 بطاقة مشاركة الفرص"},
                    {"guest_mode", "👀 التصفّح كضيف بدون حساب"},
                    {"learn_tab", "📚 قسم التعلّم والمراجع"},
            };
            for (String[] it : items) {
                LinearLayout c = card(this);
                Switch sw = new Switch(this);
                sw.setText(it[1]);
                sw.setTextSize(15);
                sw.setTextColor(TEXT);
                sw.setChecked(f.optBoolean(it[0], true));
                sw.setOnCheckedChangeListener((b, on) -> post("/admin/features", jo("key", it[0], "enabled", on), res -> {
                    if (res.has("flags")) Store.saveFlags(this, res.optJSONObject("flags"));
                    Toast.makeText(this, on ? "✅ تم التفعيل" : "⛔ تم الإيقاف", Toast.LENGTH_SHORT).show();
                }));
                c.addView(sw);
                l.addView(c, lpm(this, -1, -2, 8, 0));
            }
        });
    }

    // =====================================================================
    // الأدمن: تقارير الأخطاء وفشل تسجيل الدخول (2.4)
    // =====================================================================
    private boolean reportsAll = false;

    // ===== 3.1.2: قناة الوظائف =====
    private void adminChannel() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("📣 قناة الوظائف", dh);
        dh[0].show();
        l.addView(text(this, "⏳", 14, MUTED, false));
        get("/admin/channel", r -> {
            l.removeAllViews();
            JSONObject cfg = r.optJSONObject("cfg");
            if (cfg == null) cfg = new JSONObject();
            final String chat = cfg.optString("chat", "@wazifati_jobs");
            LinearLayout c = card(this);
            c.addView(text(this, "القناة: " + chat, 16, TEXT, true));
            TextView op = text(this, "🔗 فتح القناة", 14, PRIMARY, true);
            op.setPadding(0, dp(this, 6), 0, dp(this, 6));
            op.setOnClickListener(v -> openUrl("https://t.me/" + chat.replace("@", "")));
            c.addView(op);
            JSONObject err = r.optJSONObject("err");
            if (err != null) c.addView(text(this, "⚠️ آخر خطأ: " + err.optString("err") + "\nتأكد أن البوت مشرف في القناة وله صلاحية النشر.", 13, RED, false), lpm(this, -1, -2, 4, 4));
            c.addView(text(this, "نُشر خلال 24 ساعة: " + r.optInt("today") + " • المجموع: " + r.optInt("total"), 13, MUTED, false), lpm(this, -1, -2, 4, 8));
            JSONObject fillSt = r.optJSONObject("fill");
            if (fillSt != null && fillSt.optInt("on") == 1) c.addView(text(this, "📥 التعبئة جارية: نُشر " + fillSt.optInt("n") + " حتى الآن (تُكمل تلقائياً كل دقيقة)", 13, ORANGE, true), lpm(this, -1, -2, 0, 8));
            Button rst = button(this, "🧹 مسح القناة وإعادة النشر (" + r.optInt("fillCount") + " من آخر 7 أيام)", false);
            rst.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("🧹 مسح القناة وإعادة النشر؟")
                    .setMessage("يحذف البوت كل منشوراته في " + chat + " (منشوراتك اليدوية لا تُمس)، ثم يعيد تثبيت ملف التطبيق ويعيد نشر " + r.optInt("fillCount") + " فرصة ومناقصة من آخر 7 أيام بالترتيب الزمني وبصمت (قرابة 20 منشوراً بالدقيقة). المشتركون لا يتأثرون، وسيصلك تنبيه على البوت عند الانتهاء.")
                    .setPositiveButton("امسح وأعد النشر", (d2, w) -> post("/admin/channel/post-now", jo("reset", true), x -> {
                        Toast.makeText(this, x.optBoolean("ok") ? "🧹 حُذف " + x.optInt("deleted") + " منشور — بدأت التعبئة" : "❌ " + x.optString("err"), Toast.LENGTH_LONG).show();
                        dh[0].dismiss(); adminChannel(); }))
                    .setNegativeButton("إلغاء", null).show());
            c.addView(rst, lpm(this, -1, -2, 0, 8));
            Switch on = new Switch(this);
            on.setText("النشر التلقائي");
            on.setTextColor(TEXT);
            on.setChecked(cfg.optInt("on", 1) == 1);
            c.addView(on);
            Switch tn = new Switch(this);
            tn.setText("📑 منشور «مناقصات اليوم» مع آخر موعد يومي");
            tn.setTextColor(TEXT);
            tn.setChecked(cfg.optInt("tenders", 1) == 1);
            c.addView(tn, lpm(this, -1, -2, 6, 6));
            Switch md = new Switch(this);
            md.setText("كل فرصة ومناقصة فور التقاطها (بصمت) + «⭐ أبرز الفرص» بإشعار في المواعيد");
            md.setTextColor(TEXT);
            md.setChecked(!"best".equals(cfg.optString("mode", "all")));
            c.addView(md, lpm(this, -1, -2, 0, 6));
            c.addView(text(this, "الحد الأعلى للمنشورات يومياً (وضع كل الفرص):", 13, MUTED, false));
            EditText cap = input("150");
            cap.setInputType(android.text.InputType.TYPE_CLASS_NUMBER);
            cap.setText(String.valueOf(cfg.optInt("cap", 150)));
            c.addView(cap, lpm(this, -1, -2, 4, 6));
            c.addView(text(this, "عدد الفرص في «أبرز الفرص» (أو في كل دفعة بوضع الأبرز فقط):", 13, MUTED, false));
            EditText n = input("8");
            n.setInputType(android.text.InputType.TYPE_CLASS_NUMBER);
            n.setText(String.valueOf(cfg.optInt("n", 8)));
            c.addView(n, lpm(this, -1, -2, 4, 6));
            c.addView(text(this, "مواعيد النشر (ساعات بتوقيت دمشق، مفصولة بفاصلة):", 13, MUTED, false));
            JSONArray ta = cfg.optJSONArray("times");
            StringBuilder ts = new StringBuilder();
            for (int i = 0; ta != null && i < ta.length(); i++) ts.append(i > 0 ? "، " : "").append(ta.optInt(i));
            EditText t = input("9، 18");
            t.setText(ts.toString());
            c.addView(t, lpm(this, -1, -2, 4, 6));
            c.addView(text(this, "قد يتأخر النشر حتى ساعة عن الموعد (يتم مع دورة الجلب).", 12, MUTED, false));
            Button save = button(this, "💾 حفظ الإعدادات", true);
            save.setOnClickListener(v -> post("/admin/channel", jo("on", on.isChecked(), "tenders", tn.isChecked(), "n", n.getText().toString().trim(), "times", t.getText().toString().replace('،', ','),
                    "mode", md.isChecked() ? "all" : "best", "cap", cap.getText().toString().trim()),
                    x -> { Toast.makeText(this, "✅ حُفظت", Toast.LENGTH_SHORT).show(); dh[0].dismiss(); adminChannel(); }));
            c.addView(save, lpm(this, -1, -2, 8, 0));
            l.addView(c, lpm(this, -1, -2, 0, 12));

            JSONObject cnts = r.optJSONObject("counts");
            int rc = cnts == null ? 0 : cnts.optInt("pending");
            if (Store.p(this).getInt("pending_chan", 0) != rc) { Store.p(this).edit().putInt("pending_chan", rc).apply(); setStatus(); }
            LinearLayout rcard = card(this);
            rcard.addView(text(this, "🔎 مراجعة الفرص قبل القناة", 16, rc > 0 ? ORANGE : TEXT, true));
            rcard.addView(text(this, "فرص فيها واتساب أو هاتف أو معرّف تيليغرام لا تُنشر إلا بموافقتك أو موافقة الأدمنية. ما لا يُراجع خلال 5 أيام يُؤرشف تلقائياً. المرفوضة والمؤرشفة تبقى في التطبيق عادي.", 12, MUTED, false), lpm(this, -1, -2, 2, 6));
            LinearLayout tabs = row(this);
            String[] tnames = {"⏳ بانتظار (" + rc + ")", "🚫 مرفوضة (" + (cnts == null ? 0 : cnts.optInt("rejected")) + ")", "🗄 مؤرشفة (" + (cnts == null ? 0 : cnts.optInt("archived")) + ")"};
            int[] tstate = {0, 2, 3};
            LinearLayout rbox = new LinearLayout(this);
            rbox.setOrientation(LinearLayout.VERTICAL);
            final int[] rcnt = {rc, cnts == null ? 0 : cnts.optInt("rejected"), cnts == null ? 0 : cnts.optInt("archived")};
            final TextView[] rtabs = new TextView[3];
            for (int i = 0; i < 3; i++) {
                final int st = tstate[i];
                TextView tc = chip(this, tnames[i], st == chanRevState);
                rtabs[i] = tc;
                tc.setOnClickListener(v -> { chanRevState = st; dh[0].dismiss(); adminChannel(); });
                tabs.addView(tc, weight());
            }
            rcard.addView(tabs, lpm(this, -1, -2, 0, 8));
            rcard.addView(rbox);
            Res fill = x -> {
                rbox.removeAllViews();
                JSONArray rv = x.optJSONArray(chanRevState == 0 ? "review" : "items");
                int k = rv == null ? 0 : rv.length();
                if (k == 0) rbox.addView(text(this, chanRevState == 0 ? "لا شيء بانتظار المراجعة ✅" : "القائمة فارغة.", 13, MUTED, false));
                for (int i = 0; i < k; i++) {
                    JSONObject o = rv.optJSONObject(i);
                    if (o == null) continue;
                    final long id = o.optLong("id");
                    LinearLayout rw = new LinearLayout(this);
                    rw.setOrientation(LinearLayout.VERTICAL);
                    rw.addView(text(this, str(o, "title"), 15, TEXT, true));
                    if (!str(o, "org").isEmpty()) rw.addView(text(this, str(o, "org"), 12, MUTED, false));
                    rw.addView(text(this, "📞 " + str(o, "contact"), 14, ORANGE, true), lpm(this, -1, -2, 4, 2));
                    if (chanRevState != 0) rw.addView(text(this, (chanRevState == 2 ? "رُفضت" : "أُرشفت") + ": " + new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(new java.util.Date(o.optLong("at"))) + " — " + str(o, "by").replaceAll("@.*", ""), 12, MUTED, false));
                    if (o.optInt("expired") == 1) rw.addView(text(this, "⏳ انتهى موعدها", 12, RED, true));
                    TextView full = text(this, str(o, "text"), 13, TEXT, false);
                    full.setTextIsSelectable(true);
                    rw.addView(full, lpm(this, -1, -2, 4, 0));
                    addMedia(rw, str(o, "im"), str(o, "md"));
                    // 4.0.9: المنشور الأصلي + النص قبل التنظيف + التعديل قبل الموافقة
                    if (o.optInt("edited") == 1) rw.addView(text(this, "✏️ عُدّلت", 12, GREEN, true));
                    LinearLayout tools = row(this);
                    final String ourl = str(o, "url");
                    final TextView titleV = (TextView) rw.getChildAt(0);
                    if (!ourl.isEmpty()) { Button ob = button(this, "🔗 الأصلي", false); ob.setOnClickListener(v -> openUrl(ourl)); tools.addView(ob, weight()); }
                    if (o.optInt("raw") == 1) { Button rb = button(this, "📄 قبل التنظيف", false); rb.setOnClickListener(v -> reviewRawDialog(id, full)); tools.addView(rb, weight()); }
                    Button eb = button(this, "✏️ تعديل", false);
                    eb.setOnClickListener(v -> reviewEditDialog(o, titleV, full));
                    tools.addView(eb, weight());
                    rw.addView(tools, lpm(this, -1, -2, 6, 0));
                    LinearLayout br = row(this);
                    Button yes = button(this, chanRevState == 0 ? "✅ موافق" : "✅ موافق وانشر", true), no = button(this, chanRevState == 0 ? "❌ رفض" : "↩ تراجع", false);
                    yes.setEnabled(o.optInt("expired") != 1);
                    // 3.4.1: القرار يُطبَّق في مكانه — تختفي الفرصة من القائمة دون إعادة تحميل الصفحة أو الرجوع لأعلاها
                    final int from = chanRevState;
                    java.util.function.IntConsumer decide = to -> post("/admin/channel/review", jo("id", id, "state", to), z -> {
                        rbox.removeView(rw);
                        int fi = from == 0 ? 0 : from == 2 ? 1 : 2;
                        rcnt[fi] = Math.max(0, rcnt[fi] - 1);
                        if (to == 0) rcnt[0]++; else if (to == 2) rcnt[1]++;
                        String[] lb = {"⏳ بانتظار (", "🚫 مرفوضة (", "🗄 مؤرشفة ("};
                        for (int q = 0; q < 3; q++) rtabs[q].setText(lb[q] + rcnt[q] + ")");
                        Store.p(this).edit().putInt("pending_chan", rcnt[0]).apply();
                        setStatus();
                        Toast.makeText(this, to == 1 ? "✅ تمت الموافقة — تُنشر الآن" : to == 2 ? "❌ رُفضت — تبقى في التطبيق فقط" : "↩ أُعيدت إلى «بانتظار»", Toast.LENGTH_SHORT).show();
                        if (rbox.getChildCount() == 0) rbox.addView(text(this, from == 0 ? "لا شيء بانتظار المراجعة ✅" : "القائمة فارغة.", 13, MUTED, false));
                    });
                    yes.setOnClickListener(v -> { yes.setEnabled(false); no.setEnabled(false); decide.accept(1); });
                    no.setOnClickListener(v -> { yes.setEnabled(false); no.setEnabled(false); decide.accept(from == 0 ? 2 : 0); });
                    LinearLayout.LayoutParams w1 = new LinearLayout.LayoutParams(0, -2, 1f), w2 = new LinearLayout.LayoutParams(0, -2, 1f);
                    w2.rightMargin = dp(this, 8);
                    br.addView(yes, w1);
                    br.addView(no, w2);
                    rw.addView(br, lpm(this, -1, -2, 6, 12));
                    rbox.addView(rw, lpm(this, -1, -2, 8, 0));
                }
            };
            if (chanRevState == 0) fill.on(r);
            else { rbox.addView(text(this, "⏳", 13, MUTED, false)); get("/admin/channel/reviews?state=" + chanRevState, fill); }
            l.addView(rcard, lpm(this, -1, -2, 0, 12));

            LinearLayout nc = card(this);
            JSONArray nx = r.optJSONArray("next");
            int cnt = nx == null ? 0 : nx.length();
            nc.addView(text(this, "👀 الدفعة القادمة (" + cnt + " من " + r.optInt("waiting") + " بانتظار النشر)", 16, TEXT, true));
            if (cnt == 0) nc.addView(text(this, "لا توجد فرص جديدة غير منشورة حالياً.", 13, MUTED, false));
            for (int i = 0; i < cnt; i++) {
                JSONObject o = nx.optJSONObject(i);
                if (o == null) continue;
                final long id = o.optLong("id");
                LinearLayout rw = new LinearLayout(this);
                rw.setOrientation(LinearLayout.VERTICAL);
                rw.addView(text(this, (i + 1) + ". " + str(o, "title"), 14, TEXT, true));
                rw.addView(text(this, str(o, "org") + (str(o, "src").isEmpty() ? "" : " • 🌐 " + str(o, "src")) + (o.optInt("contact") == 1 ? " • 📞 تمت الموافقة" : ""), 12, MUTED, false));
                TextView sk = text(this, "🚫 لا تنشر هذه", 13, RED, true);
                sk.setPadding(0, dp(this, 4), 0, dp(this, 8));
                sk.setOnClickListener(v -> post("/admin/channel/skip", jo("id", id), x -> { nc.removeView(rw); Toast.makeText(this, "🚫 لن تُنشر هذه الفرصة", Toast.LENGTH_SHORT).show(); }));
                rw.addView(sk);
                nc.addView(rw, lpm(this, -1, -2, 6, 0));
            }
            Button pv = button(this, "📝 معاينة أول 3 منشورات", false);
            final String prev = r.optString("preview");
            pv.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("معاينة").setMessage(prev).setPositiveButton("حسناً", null).show());
            nc.addView(pv, lpm(this, -1, -2, 8, 0));
            nc.addView(text(this, "all".equals(cfg.optString("mode", "all")) ? "كل فرصة بمنشور مستقل وبصمت، و«⭐ أبرز الفرص» بإشعار في المواعيد." : "كل فرصة بمنشور مستقل؛ الأول بإشعار والباقي صامت.", 12, MUTED, false), lpm(this, -1, -2, 6, 0));
            Button now = button(this, "🚀 انشر الآن", true);
            now.setEnabled(cnt > 0);
            now.setOnClickListener(v -> new AlertDialog.Builder(this).setTitle("نشر " + cnt + " فرصة الآن؟")
                    .setMessage("تُنشر مباشرة في " + chat + " ولن تتكرر لاحقاً.")
                    .setPositiveButton("انشر", (d2, w) -> post("/admin/channel/post-now", jo(), x -> {
                        Toast.makeText(this, x.optBoolean("ok") ? "✅ نُشرت " + x.optInt("n") + " فرصة" : "❌ " + x.optString("err"), Toast.LENGTH_LONG).show();
                        dh[0].dismiss(); adminChannel(); }))
                    .setNegativeButton("إلغاء", null).show());
            nc.addView(now, lpm(this, -1, -2, 8, 0));
            Button hl = button(this, "⭐ انشر «أبرز الفرص» الآن", false);
            hl.setOnClickListener(v -> post("/admin/channel/post-now", jo("hl", true), x -> {
                Toast.makeText(this, x.optBoolean("ok") ? (x.optBoolean("empty") ? "لا فرص منشورة جديدة لإبرازها" : "✅ نُشر") : "❌ " + x.optString("err"), Toast.LENGTH_LONG).show(); }));
            nc.addView(hl, lpm(this, -1, -2, 6, 0));
            l.addView(nc, lpm(this, -1, -2, 0, 12));

            JSONArray tz = r.optJSONArray("tenders");
            int tc = tz == null ? 0 : tz.length();
            LinearLayout tcard = card(this);
            tcard.addView(text(this, "📑 مناقصات بانتظار النشر: " + tc, 16, TEXT, true));
            for (int i = 0; i < Math.min(tc, 12); i++) { JSONObject o = tz.optJSONObject(i); if (o != null) tcard.addView(text(this, "• " + str(o, "title"), 13, TEXT, false)); }
            boolean allMode = !"best".equals(cfg.optString("mode", "all"));
            if (allMode) tcard.addView(text(this, "كل مناقصة من مصدر نظامي تُنشر فوراً (مناقصات الجهة الواحدة تُجمع بمنشور واحد). الزر أدناه ينشر ملخص «📑 مناقصات اليوم» بإشعار.", 12, MUTED, false), lpm(this, -1, -2, 4, 0));
            Button tnow = button(this, allMode ? "📑 انشر ملخص «مناقصات اليوم» الآن" : "🚀 انشر المناقصات الآن", false);
            tnow.setEnabled(allMode || tc > 0);
            tnow.setOnClickListener(v -> post("/admin/channel/post-now", jo("tenders", true), x -> {
                Toast.makeText(this, x.optBoolean("ok") ? "✅ نُشرت" : "❌ " + x.optString("err"), Toast.LENGTH_LONG).show();
                dh[0].dismiss(); adminChannel(); }));
            tcard.addView(tnow, lpm(this, -1, -2, 8, 0));
            l.addView(tcard);
        });
    }

    // ===== 3.5: اكتشاف قنوات التوظيف =====
    private String discPu = "all";   // 3.9: 💼 وظائف / 🎓 تعلّم / الكل

    private void adminDisc(int state) {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("📡 القنوات المكتشفة", dh);
        l.addView(text(this, "⏳", 14, MUTED, false));
        dh[0].show();
        get("/admin/disc?state=" + state + "&pu=" + discPu, r -> {
            l.removeAllViews();
            JSONObject cn = r.optJSONObject("counts");
            LinearLayout top = card(this);
            top.addView(text(this, "حساب القراءة يبحث في تيليغرام عن قنوات وظائف جديدة (أسبوعياً، أو الآن بالزر)، ويقيّم كل قناة من آخر 50 منشوراً: نسبة الوظائف، سوريا، الجديد علينا، والنشاط. لا ينضم لأي قناة.", 12, MUTED, false));
            Button go = button(this, "🔎 ابحث عن قنوات جديدة الآن", true);
            go.setOnClickListener(v -> post("/admin/disc/run", jo(), x -> Toast.makeText(this, "started".equals(x.optString("mode")) ? "⏳ بدأ البحث — تصلك النتيجة على البوت" : "⏳ سُجّل الطلب — يبدأ خلال ساعة مع جولة حساب القراءة", Toast.LENGTH_LONG).show()));
            top.addView(go, lpm(this, -1, -2, 8, 0));
            Button kw = button(this, "🔤 كلمات البحث", false);
            kw.setOnClickListener(v -> {
                JSONArray ka = r.optJSONArray("keywords");
                StringBuilder sb = new StringBuilder();
                for (int i = 0; ka != null && i < ka.length(); i++) sb.append(i > 0 ? "\n" : "").append(ka.optString(i));
                EditText e = input("كلمة في كل سطر");
                e.setText(sb.toString());
                e.setMinLines(6);
                e.setSingleLine(false);
                new AlertDialog.Builder(this).setTitle("🔤 كلمات البحث (كلمة في كل سطر)").setView(e)
                        .setPositiveButton("حفظ", (d2, w) -> post("/admin/disc/keywords", jo("keywords", e.getText().toString()), x -> Toast.makeText(this, "✅ حُفظت", Toast.LENGTH_SHORT).show()))
                        .setNegativeButton("إلغاء", null).show();
            });
            top.addView(kw, lpm(this, -1, -2, 6, 0));
            l.addView(top, lpm(this, -1, -2, 0, 8));
            LinearLayout pus = row(this);
            String[][] pn = {{"job", "💼 وظائف"}, {"learn", "🎓 تعلّم"}, {"all", "الكل"}};
            for (String[] x : pn) {
                TextView t = chip(this, x[1], x[0].equals(discPu));
                t.setOnClickListener(v -> { discPu = x[0]; dh[0].dismiss(); adminDisc(state); });
                pus.addView(t, weight());
            }
            l.addView(pus, lpm(this, -1, -2, 0, 6));
            LinearLayout tabs = row(this);
            String[] tn = {"⏳ بانتظار (" + (cn == null ? 0 : cn.optInt("pending")) + ")", "✅ مضافة (" + (cn == null ? 0 : cn.optInt("added")) + ")", "🚫 متجاهلة (" + (cn == null ? 0 : cn.optInt("ignored")) + ")"};
            for (int i = 0; i < 3; i++) {
                final int st = i;
                TextView t = chip(this, tn[i], st == state);
                t.setOnClickListener(v -> { dh[0].dismiss(); adminDisc(st); });
                tabs.addView(t, weight());
            }
            l.addView(tabs, lpm(this, -1, -2, 0, 8));
            JSONArray items = r.optJSONArray("items");
            if (items == null || items.length() == 0) l.addView(text(this, "القائمة فارغة.", 14, MUTED, false));
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject o = items.optJSONObject(i);
                if (o == null) continue;
                final String h = str(o, "handle");
                LinearLayout c = card(this);
                c.addView(text(this, ("learn".equals(str(o, "purpose")) ? "🎓 " : "💼 ") + str(o, "title") + "  @" + h, 15, TEXT, true));
                TextView lk = text(this, "t.me/" + h, 13, PRIMARY, false);
                lk.setOnClickListener(v -> openUrl("https://t.me/" + h));
                c.addView(lk);
                c.addView(text(this, "⭐ " + o.optInt("score") + "/100" + (o.optInt("subs") > 0 ? " • 👥 " + o.optInt("subs") : "")
                        + ("learn".equals(str(o, "purpose")) ? "\n🎓 تعلّم " + o.optInt("learn_pct") + "٪ • 📄 " + o.optInt("files") + " ملفاً • 🌐 عربي " + o.optInt("ar_pct") + "٪"
                           : "\n💼 وظائف " + o.optInt("job_pct") + "٪ • 🇸🇾 سورية " + o.optInt("syr_pct") + "٪ • 🆕 جديد " + o.optInt("new_pct") + "٪")
                        + "\n📈 " + o.optDouble("per_week") + " منشور/أسبوع • 🔎 " + str(o, "via")
                        + (str(o, "sample").isEmpty() ? "" : "\n📝 " + str(o, "sample"))
                        + (state == 1 ? "\n✅ جلبت " + o.optInt("got") + " فرصة منذ إضافتها" : "")
                        + (state == 2 && !str(o, "by").isEmpty() ? "\n🚫 " + str(o, "by") : ""), 12, MUTED, false), lpm(this, -1, -2, 4, 0));
                LinearLayout br = row(this);
                if (state == 0 || state == 2) {
                    Button add = button(this, "✅ أضفها", true);
                    add.setOnClickListener(v -> post("/admin/disc/decide", jo("handle", h, "state", 1), x -> { l.removeView(c); Toast.makeText(this, "✅ أُضيفت للمصادر", Toast.LENGTH_SHORT).show(); }));
                    br.addView(add, weight());
                    Button ig = button(this, state == 0 ? "❌ تجاهل" : "↩ تراجع", false);
                    ig.setOnClickListener(v -> post("/admin/disc/decide", jo("handle", h, "state", state == 0 ? 2 : 0), x -> l.removeView(c)));
                    br.addView(ig, weight());
                } else {
                    Button ps = button(this, "⏸ إيقاف", false);
                    ps.setOnClickListener(v -> post("/admin/disc/decide", jo("handle", h, "state", 3), x -> l.removeView(c)));
                    br.addView(ps, weight());
                }
                c.addView(br, lpm(this, -1, -2, 8, 0));
                l.addView(c, lpm(this, -1, -2, 0, 8));
            }
        });
    }

    // ===== 3.0.3: قاموس الحلول =====
    private void adminKb() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("📚 قاموس الحلول", dh);
        dh[0].show();
        Button add = button(this, "➕ حل جديد", true);
        add.setOnClickListener(v -> kbEditor(null, "", () -> { dh[0].dismiss(); adminKb(); }));
        l.addView(add, lpm(this, -1, -2, 0, 8));
        l.addView(text(this, "كل خطأ يطابق «النمط» يظهر تحته الحل تلقائياً في شاشة الأخطاء وفي رسالة البوت، و«رسالة المستخدم» تظهر لصاحب الهاتف بعد الخطأ.", 12, MUTED, false), lpm(this, -1, -2, 0, 8));
        get("/admin/kb", r -> {
            JSONArray a = r.optJSONArray("kb");
            if (a == null) return;
            for (int i = 0; i < a.length(); i++) {
                JSONObject k = a.optJSONObject(i);
                LinearLayout c = card(this);
                c.addView(text(this, "💡 " + str(k, "title") + (k.optInt("needs_code") == 1 ? "  🛠" : "  👤"), 14, TEXT, true));
                c.addView(text(this, "النمط: " + str(k, "match"), 11, MUTED, false));
                if (!str(k, "fix").isEmpty()) c.addView(text(this, "الحل: " + str(k, "fix"), 12, TEXT, false));
                if (!str(k, "user_msg").isEmpty()) c.addView(text(this, "👤 للمستخدم: " + str(k, "user_msg"), 12, PRIMARY, false));
                c.setOnClickListener(v -> kbEditor(k, null, () -> { dh[0].dismiss(); adminKb(); }));
                l.addView(c, lpm(this, -1, -2, 0, 8));
            }
        });
    }

    private void kbEditor(JSONObject k, String match, Runnable done) {
        LinearLayout f = new LinearLayout(this);
        f.setOrientation(LinearLayout.VERTICAL);
        f.setPadding(dp(this, 18), dp(this, 6), dp(this, 18), 0);
        EditText m = input("النمط: كلمة من الخطأ (أكثر من واحدة بينها |)"), t = input("العنوان المختصر"), cs = input("السبب (بلغة بسيطة)"),
                fx = input("الحل"), um = input("رسالة للمستخدم (اختياري)");
        m.setText(k != null ? str(k, "match") : (match == null ? "" : match));
        if (k != null) { t.setText(str(k, "title")); cs.setText(str(k, "cause")); fx.setText(str(k, "fix")); um.setText(str(k, "user_msg")); }
        CheckBox nc = new CheckBox(this);
        nc.setText("🛠 يحتاج إصلاحاً في الكود");
        nc.setChecked(k != null && k.optInt("needs_code") == 1);
        for (View v : new View[]{m, t, cs, fx, um, nc}) f.addView(v, lpm(this, -1, -2, 4, 0));
        ScrollView sv = new ScrollView(this);
        sv.addView(f);
        AlertDialog.Builder bd = new AlertDialog.Builder(this).setTitle(k == null ? "إضافة حل" : "تعديل الحل").setView(sv)
                .setPositiveButton("حفظ", (d, w) -> {
                    JSONObject b = jo("match", m.getText().toString().trim(), "title", t.getText().toString().trim(), "cause", cs.getText().toString().trim(),
                            "fix", fx.getText().toString().trim(), "user_msg", um.getText().toString().trim(), "needs_code", nc.isChecked());
                    try { if (k != null) b.put("id", k.optLong("id")); } catch (Exception ignored) { }
                    post("/admin/kb/save", b, r -> { Toast.makeText(this, "✅ حُفظ في القاموس", Toast.LENGTH_SHORT).show(); done.run(); });
                })
                .setNegativeButton("إلغاء", null);
        if (k != null) bd.setNeutralButton("حذف", (d, w) -> post("/admin/kb/delete", jo("id", k.optLong("id")), r -> done.run()));
        bd.show();
    }

    private void adminReports() {
        Dialog[] dh = new Dialog[1];
        LinearLayout l = fullDialog("الأخطاء وفشل الدخول", dh);
        l.addView(text(this, "جارٍ التحميل…", 14, MUTED, false));
        dh[0].show();
        get("/admin/reports" + (reportsAll ? "?all=1" : ""), r -> {
            l.removeAllViews();
            LinearLayout fr = row(this);
            TextView c1 = chip(this, "🔴 الجديدة", !reportsAll), c2 = chip(this, "الكل", reportsAll);
            c1.setOnClickListener(v -> { reportsAll = false; dh[0].dismiss(); adminReports(); });
            c2.setOnClickListener(v -> { reportsAll = true; dh[0].dismiss(); adminReports(); });
            fr.addView(c1, lp(-2, -2));
            LinearLayout.LayoutParams p2 = lp(-2, -2);
            p2.rightMargin = dp(this, 6);
            fr.addView(c2, p2);
            l.addView(fr, lpm(this, -1, -2, 0, 8));
            JSONArray a = r.optJSONArray("reports");
            if (a == null || a.length() == 0) { l.addView(text(this, reportsAll ? "لا توجد تقارير أخطاء." : "لا توجد أخطاء جديدة ✅", 15, MUTED, false)); return; }
            Button kbBtn = button(this, "📚 قاموس الحلول", false);
            kbBtn.setOnClickListener(v -> adminKb());
            l.addView(kbBtn, lpm(this, -1, -2, 0, 8));
            if (!reportsAll) {
                Button clrAll = button(this, "✔ تعليم الكل كمحلول", false);
                clrAll.setOnClickListener(v -> post("/admin/reports/clear", jo("all", true), x -> { dh[0].dismiss(); adminReports(); refreshPending(); }));
                l.addView(clrAll, lpm(this, -1, -2, 0, 8));
            }
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o == null) continue;
                final long id = o.optLong("id");
                boolean authFail = "auth_fail".equals(str(o, "kind"));
                boolean rooted = o.optInt("rooted") == 1;
                LinearLayout c = card(this);
                c.addView(text(this, (authFail ? "🔑 فشل دخول" : "💥 انهيار") + " • " + str(o, "err_code") + " (×" + o.optInt("count", 1) + ")", 15, authFail ? ORANGE : RED, true));
                c.addView(text(this, "📱 " + str(o, "model") + " • Android " + str(o, "android_ver") + " • v" + str(o, "app_ver") + (rooted ? " • 🔓 روت" : ""), 12, MUTED, false));
                c.addView(text(this, "🕒 آخر مرة: " + ago(o.optLong("last_seen")), 11, MUTED, false));
                String msg = str(o, "msg");
                if (!msg.isEmpty()) {
                    TextView mt = text(this, msg, 13, TEXT, false);
                    mt.setPadding(0, dp(this, 4), 0, 0);
                    mt.setTextIsSelectable(true);
                    c.addView(mt);
                }
                JSONObject kb = o.optJSONObject("kb");
                if (kb != null) {
                    LinearLayout kc = new LinearLayout(this);
                    kc.setOrientation(LinearLayout.VERTICAL);
                    kc.setBackground(round(this, OK_BG, 10));
                    kc.setPadding(dp(this, 10), dp(this, 8), dp(this, 10), dp(this, 8));
                    kc.addView(text(this, "💡 " + str(kb, "title") + (kb.optInt("needs_code") == 1 ? "  • 🛠 يحتاج إصلاح كود" : "  • 👤 لا يحتاج كوداً"), 13, TEXT, true));
                    if (!str(kb, "cause").isEmpty()) kc.addView(text(this, "السبب: " + str(kb, "cause"), 12, TEXT, false));
                    if (!str(kb, "fix").isEmpty()) kc.addView(text(this, "الحل: " + str(kb, "fix"), 12, TEXT, false));
                    kc.setOnClickListener(v -> kbEditor(kb, null, () -> { dh[0].dismiss(); adminReports(); }));
                    c.addView(kc, lpm(this, -1, -2, 6, 0));
                } else {
                    TextView add = text(this, "📝 خطأ غير معروف — أضف حله للقاموس", 12, PRIMARY, true);
                    add.setPadding(0, dp(this, 6), 0, 0);
                    String guess = str(o, "err_code").isEmpty() ? str(o, "msg") : str(o, "err_code");
                    add.setOnClickListener(v -> kbEditor(null, guess, () -> { dh[0].dismiss(); adminReports(); }));
                    c.addView(add);
                }
                String tr = str(o, "trace");
                LinearLayout r2 = row(this);
                if (!tr.isEmpty()) {
                    Button showTr = button(this, "📄 السجل", false);
                    String full = str(o, "err_code") + ": " + str(o, "msg") + "\n📱 " + str(o, "model") + " • Android " + str(o, "android_ver") + " • v" + str(o, "app_ver") + "\n\n" + tr;
                    showTr.setOnClickListener(v -> {
                        TextView tv = text(this, full, 12, TEXT, false);
                        tv.setTextIsSelectable(true);
                        tv.setPadding(dp(this, 18), dp(this, 8), dp(this, 18), dp(this, 8));
                        ScrollView sv = new ScrollView(this);
                        sv.addView(tv);
                        new AlertDialog.Builder(this).setTitle("تفاصيل السجل").setView(sv)
                                .setNeutralButton("📋 نسخ", (d, w) -> {
                                    ((android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(android.content.ClipData.newPlainText("سجل الخطأ", full));
                                    Toast.makeText(this, "نُسخ السجل — الصقه في أي محادثة", Toast.LENGTH_SHORT).show();
                                })
                                .setPositiveButton("إغلاق", null).show();
                    });
                    r2.addView(showTr, weight());
                }
                if (o.optInt("resolved") == 0) {
                    Button ok = button(this, "✔ تم الحل", true);
                    ok.setOnClickListener(v -> post("/admin/reports/clear", jo("id", id), x -> { dh[0].dismiss(); adminReports(); refreshPending(); }));
                    r2.addView(ok, weight());
                }
                Button dl = button(this, "🗑 حذف", false);
                dl.setTextColor(RED);
                dl.setOnClickListener(v -> post("/admin/reports/clear", jo("deleteId", id), x -> { dh[0].dismiss(); adminReports(); refreshPending(); }));
                r2.addView(dl, weight());
                c.addView(r2, lpm(this, -1, -2, 8, 0));
                l.addView(c, lpm(this, -1, -2, 0, 8));
            }
        });
    }

    private void refreshPending() {
        Context app = getApplicationContext();
        new Thread(() -> {
            try { Sync.syncAdmin(app, false); } catch (Throwable ignored) { }
            ui.post(() -> { setStatus(); if (tab == T_MORE) show(T_MORE); });
        }).start();
    }

    // =====================================================================
    // أدوات الشبكة
    // =====================================================================
    private interface Res { void on(JSONObject r); }

    private static JSONObject jo(Object... kv) {
        JSONObject j = new JSONObject();
        try { for (int i = 0; i + 1 < kv.length; i += 2) j.put(String.valueOf(kv[i]), kv[i + 1]); } catch (Exception ignored) { }
        return j;
    }

    /** 4.0.9: النص الأصلي وما حذفه التنظيف؛ تحديد أسطر لإرجاعها (ويتعلّم التطبيق ألا يحذفها) */
    private void reviewRawDialog(long id, TextView full) {
        get("/admin/channel/raw?id=" + id, r -> {
            JSONArray rm = r.optJSONArray("removed");
            int n = rm == null ? 0 : rm.length();
            LinearLayout box = new LinearLayout(this);
            box.setOrientation(LinearLayout.VERTICAL);
            int pd = dp(this, 14); box.setPadding(pd, pd, pd, pd);
            box.addView(text(this, "✂️ ما حذفه التطبيق (" + n + "):", 14, ORANGE, true));
            final android.widget.CheckBox[] cb = new android.widget.CheckBox[n];
            for (int i = 0; i < n; i++) {
                JSONObject x = rm.optJSONObject(i);
                cb[i] = new android.widget.CheckBox(this);
                android.text.SpannableString sp = new android.text.SpannableString(str(x, "line") + "\n↳ " + str(x, "why"));
                sp.setSpan(new android.text.style.StrikethroughSpan(), 0, str(x, "line").length(), 0);
                cb[i].setText(sp); cb[i].setTextColor(TEXT); cb[i].setTag(str(x, "line"));
                box.addView(cb[i]);
            }
            box.addView(text(this, "\n📄 النص الأصلي كاملاً:", 14, TEXT, true));
            TextView rawV = text(this, str(r, "raw"), 13, MUTED, false); rawV.setTextIsSelectable(true);
            box.addView(rawV);
            android.widget.ScrollView sv = new android.widget.ScrollView(this); sv.addView(box);
            AlertDialog.Builder bd = new AlertDialog.Builder(this).setTitle("📄 قبل التنظيف").setView(sv).setNegativeButton("إغلاق", null);
            if (!str(r, "url").isEmpty()) bd.setNeutralButton("🔗 الأصلي", (d, w) -> openUrl(str(r, "url")));
            if (n > 0) bd.setPositiveButton("↩️ أرجِع المحدد", (d, w) -> {
                JSONArray back = new JSONArray();
                for (android.widget.CheckBox c : cb) if (c.isChecked()) back.put(String.valueOf(c.getTag()));
                if (back.length() == 0) return;
                post("/admin/channel/edit", jo("id", id, "restore", back), z -> {
                    get("/admin/channel/raw?id=" + id, q -> full.setText(str(q, "text")));
                    Toast.makeText(this, "↩️ أُرجع " + back.length() + " سطر — ولن يحذف التطبيق أمثاله بعد الآن", Toast.LENGTH_LONG).show();
                });
            });
            bd.show();
        });
    }

    /** 4.0.9: تعديل المسمى والجهة والاختصاص والمحافظة والنص قبل الموافقة — والتطبيق يتعلّم منه */
    private void reviewEditDialog(JSONObject o, TextView titleV, TextView full) {
        final long id = o.optLong("id");
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pd = dp(this, 14); box.setPadding(pd, pd, pd, pd);
        android.widget.EditText et = new android.widget.EditText(this), eo = new android.widget.EditText(this), ex = new android.widget.EditText(this);
        et.setText(str(o, "title")); eo.setText(str(o, "org")); ex.setText(str(o, "text"));
        et.setHint("المسمى"); eo.setHint("الجهة (تُحفظ ليتعرّف عليها التطبيق مستقبلاً)"); ex.setHint("النص");
        ex.setMinLines(4);
        box.addView(text(this, "المسمى:", 13, MUTED, false)); box.addView(et);
        box.addView(text(this, "الجهة:", 13, MUTED, false)); box.addView(eo);
        final java.util.LinkedHashSet<String> sp = new java.util.LinkedHashSet<>(), gv = new java.util.LinkedHashSet<>();
        for (String x : str(o, "specs").split(",")) if (!x.isEmpty()) sp.add(x);
        for (String x : str(o, "govs").split(",")) if (!x.isEmpty()) gv.add(x);
        Button bs = button(this, "🏷 الاختصاص: " + Labels.names(Labels.SPECS, String.join(",", sp)), false);
        Button bg = button(this, "📍 المحافظة: " + Labels.names(Labels.GOVS, String.join(",", gv)), false);
        bs.setOnClickListener(v -> pickMulti("🏷 الاختصاص", Labels.SPECS, sp, () -> bs.setText("🏷 الاختصاص: " + Labels.names(Labels.SPECS, String.join(",", sp)))));
        bg.setOnClickListener(v -> pickMulti("📍 المحافظة", Labels.GOVS, gv, () -> bg.setText("📍 المحافظة: " + Labels.names(Labels.GOVS, String.join(",", gv)))));
        box.addView(bs); box.addView(bg);
        box.addView(text(this, "النص:", 13, MUTED, false)); box.addView(ex);
        android.widget.ScrollView sv = new android.widget.ScrollView(this); sv.addView(box);
        new AlertDialog.Builder(this).setTitle("✏️ تعديل قبل الموافقة").setView(sv).setNegativeButton("إلغاء", null)
                .setPositiveButton("💾 حفظ", (d, w) -> post("/admin/channel/edit", jo("id", id, "title", et.getText().toString(), "org", eo.getText().toString(),
                        "text", ex.getText().toString(), "specs", String.join(",", sp), "govs", String.join(",", gv)), z -> {
                    titleV.setText(et.getText().toString()); full.setText(ex.getText().toString());
                    JSONArray lr = z.optJSONArray("learned");
                    StringBuilder ls = new StringBuilder();
                    for (int q = 0; lr != null && q < lr.length(); q++) { if (ls.length() > 0) ls.append("، "); ls.append(lr.optString(q)); }
                    Toast.makeText(this, "💾 حُفظ" + (ls.length() > 0 ? " — وتعلّم التطبيق: " + ls : ""), Toast.LENGTH_LONG).show();
                })).show();
    }

    private void pickMulti(String title, java.util.LinkedHashMap<String, String> m, java.util.Set<String> sel, Runnable after) {
        String[] keys = m.keySet().toArray(new String[0]), names = m.values().toArray(new String[0]);
        boolean[] ch = new boolean[keys.length];
        for (int i = 0; i < keys.length; i++) ch[i] = sel.contains(keys[i]);
        new AlertDialog.Builder(this).setTitle(title).setMultiChoiceItems(names, ch, (d, i, c) -> ch[i] = c)
                .setPositiveButton("تم", (d, w) -> { sel.clear(); for (int i = 0; i < keys.length; i++) if (ch[i]) sel.add(keys[i]); after.run(); })
                .setNegativeButton("إلغاء", null).show();
    }

    private void post(String path, JSONObject body, Res after) { net("POST", path, body, after); }

    private void get(String path, Res after) { net("GET", path, null, after); }

    private void net(String method, String path, JSONObject body, Res after) {
        new Thread(() -> {
            String err = null;
            boolean auth = false;
            JSONObject r = null;
            try { r = method.equals("GET") ? Api.get(path) : Api.post(path, body); }
            catch (Api.AuthException e) { auth = true; err = e.getMessage(); }
            catch (Throwable e) { err = e.getMessage(); }
            final String fe = err;
            final boolean fa = auth;
            final JSONObject fr = r;
            ui.post(() -> {
                if (isFinishing() || path.equals("/logout")) return;
                if (fa) { signedOut(fe); return; }
                if (fe != null) Toast.makeText(this, "خطأ: " + fe, Toast.LENGTH_LONG).show();
                else if (after != null) after.on(fr);
            });
        }).start();
    }

    // =====================================================================
    // التحديثات
    // =====================================================================
    private void checkUpdate(boolean quiet) {
        new Thread(() -> {
            Updater.Info info = null;
            String err = null;
            try { info = Updater.fetch(getApplicationContext()); } catch (Throwable e) { err = e.getMessage(); }
            final Updater.Info fi = info;
            final String fe = err;
            ui.post(() -> {
                if (isFinishing()) return;
                if (fi == null) { if (!quiet) Toast.makeText(this, "تعذّر الفحص: " + fe, Toast.LENGTH_LONG).show(); return; }
                if (Updater.cmp(fi.version, Updater.current(this)) <= 0) {
                    if (!quiet) Toast.makeText(this, "لديك آخر إصدار ✅", Toast.LENGTH_SHORT).show();
                    return;
                }
                showUpdateDialog(fi);
            });
        }).start();
    }

    private void showUpdateDialog(Updater.Info fi) {
        if (isFinishing()) return;
        new AlertDialog.Builder(this).setTitle("إصدار جديد " + fi.version)
                .setMessage(Updater.clean(fi.notes))
                .setPositiveButton("تحميل وتثبيت", (d, w) -> download(fi))
                .setNegativeButton("لاحقاً", null).show();
    }

    /** شريط التحديث في الصفحة الرئيسية (3.0.2): نسختك + المتوفر، والضغط ينزّل ويثبّت من داخل التطبيق. */
    private View updateBanner() {
        String cur = Updater.current(this);
        Updater.Info n = Updater.newer(this);
        if (n == null) {
            TextView ok = text(this, "✅ نسختك " + cur + " (الأحدث)", 11, MUTED, false);
            ok.setGravity(Gravity.CENTER);
            return ok;
        }
        android.content.SharedPreferences p = Store.p(this);
        boolean snoozed = n.version.equals(p.getString("upd_snooze_v", "")) && System.currentTimeMillis() < p.getLong("upd_snooze", 0);
        if (snoozed) {
            TextView s = text(this, "📱 نسختك " + cur + " • متوفر " + n.version + " — اضغط للتحديث", 12, ORANGE, true);
            s.setGravity(Gravity.CENTER);
            s.setPadding(0, dp(this, 2), 0, dp(this, 2));
            s.setOnClickListener(v -> download(n));
            return s;
        }
        LinearLayout b = row(this);
        b.setBackground(round(this, ORANGE, 12));
        b.setPadding(dp(this, 12), dp(this, 10), dp(this, 12), dp(this, 10));
        b.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout tx = new LinearLayout(this);
        tx.setOrientation(LinearLayout.VERTICAL);
        boolean rdy = Updater.ready(this, n.version) != null;
        tx.addView(text(this, rdy ? "✅ التحديث " + n.version + " جاهز — اضغط للتثبيت" : "📱 نسختك " + cur + "  •  ✨ متوفر " + n.version + (n.pre ? "  🧪 تجريبية" : ""), 14, Color.WHITE, true));
        String pubPath = p.getString("upd_pub_path", "");
        tx.addView(text(this, rdy ? "محمّل مسبقاً، لا حاجة لتنزيله مجدداً" + (pubPath.contains(n.version) ? "\n📂 ونسخة في: " + pubPath : "")
                : "اضغط هنا للتحديث الآن — يُنزَّل ويُثبَّت من داخل التطبيق", 12, Color.WHITE, false));
        b.addView(tx, new LinearLayout.LayoutParams(0, -2, 1));
        TextView later = text(this, "لاحقاً", 12, Color.WHITE, true);
        later.setPadding(dp(this, 10), dp(this, 6), 0, dp(this, 6));
        later.setOnClickListener(v -> {
            p.edit().putString("upd_snooze_v", n.version).putLong("upd_snooze", System.currentTimeMillis() + 24 * 3_600_000L).apply();
            show(tab);
        });
        b.addView(later);
        b.setOnClickListener(v -> download(n));
        return b;
    }

    @SuppressWarnings("deprecation")
    private Updater.Info pendingUpd;

    /** قبل التثبيت: شرح تحذير Play Protect + مسار نسخة في «التنزيلات» للتثبيت اليدوي عند الحاجة. */
    private void installWithNote(Updater.Info info, File f) {
        Context app = getApplicationContext();
        Runnable go = () -> new Thread(() -> {
            String pub = Updater.publicCopy(app, f, info.version);
            String err = null;
            try { Updater.install(app, f); } catch (Throwable e) { err = e.getMessage(); }
            final String fe = err;
            ui.post(() -> {
                if (fe != null) Toast.makeText(app, "تعذّر فتح التثبيت: " + fe, Toast.LENGTH_LONG).show();
                if (!pub.isEmpty()) Store.p(app).edit().putString("upd_pub_path", pub).apply();
                if (!isFinishing()) show(tab);
            });
        }).start();
        if (Store.p(this).getBoolean("pp_note_off", false)) { go.run(); return; }
        CheckBox cb = new CheckBox(this);
        cb.setText("لا تُظهر هذه الرسالة مجدداً");
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(this, 20), dp(this, 4), dp(this, 20), 0);
        box.addView(text(this, "قد يظهر تحذير من «Google Play Protect» لأن التطبيق ليس من متجر Play.\n\nالتطبيق آمن: اضغط «مزيد من التفاصيل» ثم «التثبيت على أي حال».\n\nإن توقف التثبيت لا تقلق: الملف محفوظ، اضغط الشريط «✅ التحديث جاهز» لإعادة التثبيت دون تنزيل، أو ثبّته من مجلد «التنزيلات/Wazifati».", 14, TEXT, false));
        box.addView(cb, lpm(this, -1, -2, 8, 0));
        new AlertDialog.Builder(this).setTitle("🛡 قبل التثبيت").setView(box)
                .setPositiveButton("متابعة التثبيت", (d, w) -> { if (cb.isChecked()) Store.p(this).edit().putBoolean("pp_note_off", true).apply(); go.run(); })
                .setNegativeButton("لاحقاً", null).show();
    }

    private void download(Updater.Info info) {
        if (!getPackageManager().canRequestPackageInstalls()) {
            pendingUpd = info;
            Toast.makeText(this, "اسمح لوظيفتي بتثبيت التطبيقات وسيكمل التحديث تلقائياً", Toast.LENGTH_LONG).show();
            startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
            return;
        }
        File ready = Updater.ready(this, info.version);
        if (ready != null) { installWithNote(info, ready); return; }   // محمّل مسبقاً: لا تنزيل
        ProgressDialog pd = new ProgressDialog(this);
        pd.setMessage("جارٍ التحميل…");
        pd.setProgressStyle(ProgressDialog.STYLE_HORIZONTAL);
        pd.setMax(100);
        pd.setCancelable(false);
        pd.show();
        Context app = getApplicationContext();
        new Thread(() -> {
            String err = null;
            File f = null;
            try {
                f = Updater.download(app, info.apkUrl, info.version, pct -> ui.post(() -> pd.setProgress(pct)));
            } catch (Throwable e) { err = e.getMessage(); }
            final String fe = err;
            final File ff = f;
            ui.post(() -> {
                safeDismiss(pd);
                if (fe != null) { Toast.makeText(getApplicationContext(), "فشل التحديث: " + fe, Toast.LENGTH_LONG).show(); return; }
                if (!isFinishing()) installWithNote(info, ff);
                else try { Updater.install(app, ff); } catch (Throwable ignored) { }
            });
        }).start();
    }
}
