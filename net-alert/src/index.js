// تنبيه انقطاع شبكة الموسى — يستقبل إشعار Healthchecks (انقطاع/عودة الخط التركي)
// ويرسل لمجموعة الواتساب عبر Green-API صيغة مختلفة في كل مرة + سطر تنويه أن المرسل بوت.
// لا يوجد أي سرّ في هذا الملف: مفاتيح الروابط محفوظة كبصمة SHA-256 فقط،
// وبيانات Green-API يدخلها صاحب الشبكة بنفسه من صفحة الإدارة وتُحفظ في Durable Object.

import { DurableObject } from "cloudflare:workers";

export const VERSION = "2.0";

// بصمة مفتاح رابط Healthchecks وبصمة مفتاح صفحة الإدارة (المفاتيح نفسها ليست هنا)
// مفتاح Healthchecks مشتق من مفتاح الإدارة، لذلك تعرضه صفحة الإدارة فقط
const HOOK_HASH = "df14f67b78223bcc27827dc3b7e0dc26b6f768b48c8ba686031b6476ea637eda";
const ADMIN_HASH = "3d644753b655b33ddda1ca1feca6faf786882ec79833e58c5e7ff8de8f75c8b6";

const TZ_OFFSET_MIN = 180; // توقيت دمشق UTC+3 ثابت (لا توقيت صيفي في سوريا منذ 2022)
const DEDUPE_MS = 2 * 60 * 1000; // تجاهل إشعار مكرر من نفس النوع خلال دقيقتين

export const DOWN = [
  "تنبيه من شبكة الموسى: الخط الرئيسي منقطع منذ {الوقت}، نعمل على إعادته.",
  "أهلنا مشتركي شبكة الموسى، الإنترنت متوقف حالياً من المصدر ({الوقت}). نعتذر عن الإزعاج.",
  "انقطاع في خط الإنترنت الرئيسي الساعة {الوقت}. سنبلغكم فور عودته.",
  "عذراً، الخدمة متوقفة الآن من المزوّد منذ {الوقت}، والمشكلة ليست من أجهزتكم.",
  "شبكة الموسى: يوجد انقطاع عام من المصدر بدأ {الوقت}. نتابع الموضوع.",
  "الإنترنت منقطع منذ {الوقت} بسبب عطل في الخط الرئيسي، لا داعي لإعادة تشغيل الراوتر.",
  "نعلمكم بانقطاع الخدمة الساعة {الوقت}. الخلل من المصدر وليس من الشبكة الداخلية.",
  "مشتركينا الكرام، توقف الإنترنت مؤقتاً منذ {الوقت}. نعتذر عن الانقطاع.",
  "خط الإنترنت الرئيسي خارج الخدمة منذ {الوقت}، وسيصلكم إشعار عند عودته.",
  "حالياً لا يوجد إنترنت من المصدر ({الوقت}). يمكنكم استخدام بيانات الهاتف مؤقتاً.",
];

export const UP = [
  "عاد الإنترنت الساعة {الوقت} بعد انقطاع {المدة}. شكراً لصبركم.",
  "أهلنا الكرام، الخدمة رجعت تعمل ({الوقت}). مدة الانقطاع {المدة}.",
  "شبكة الموسى: الخط الرئيسي عاد للعمل الساعة {الوقت}.",
  "الحمد لله، الإنترنت رجع. استمر الانقطاع {المدة}.",
  "عادت الخدمة الساعة {الوقت}. إن بقيت مشكلة عندك أعد تشغيل الراوتر.",
  "الإنترنت متاح من جديد منذ {الوقت}، بعد توقف دام {المدة}.",
  "نبشركم بعودة الخدمة الساعة {الوقت}. نعتذر عن الانقطاع.",
  "رجع الخط الرئيسي للعمل ({الوقت})، والشبكة تعمل بشكل طبيعي.",
  "انتهى الانقطاع الساعة {الوقت}، ومدته {المدة}. شكراً لتفهمكم.",
  "عادت خدمة الإنترنت في شبكة الموسى الساعة {الوقت}. استخدام ممتع.",
];

export const FOOTER = [
  "🤖 رسالة تلقائية من بوت شبكة الموسى عند انقطاع وعودة الإنترنت.",
  "🤖 هذه الرسالة أرسلها بوت تلقائياً، لا حاجة للرد.",
  "🤖 تنبيه آلي من شبكة الموسى يُرسل عند انقطاع الخدمة ورجوعها.",
];

// ───────── أدوات ─────────

async function sha256(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function fmtTime(ms) {
  const d = new Date(ms + TZ_OFFSET_MIN * 60000);
  let h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const ap = h < 12 ? "ص" : "م";
  h = h % 12;
  if (h === 0) h = 12;
  return `${h}:${String(m).padStart(2, "0")} ${ap}`;
}

export function fmtDate(ms) {
  const d = new Date(ms + TZ_OFFSET_MIN * 60000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")} ${fmtTime(ms)}`;
}

function unit(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${many}`;
}

export function fmtDuration(ms) {
  const totalMin = Math.floor(ms / 60000);
  if (totalMin < 1) return "أقل من دقيقة";
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  const parts = [];
  if (days) parts.push(unit(days, "يوم", "يومين", "أيام", "يوماً"));
  if (hours) parts.push(unit(hours, "ساعة", "ساعتين", "ساعات", "ساعة"));
  if (mins && !days) parts.push(unit(mins, "دقيقة", "دقيقتين", "دقائق", "دقيقة"));
  return parts.join(" و");
}

// يختار صيغة عشوائية غير الأخيرة، ومن الصيغ المناسبة فقط
export function pick(list, last, ok = () => true) {
  let idx = list.map((_, i) => i).filter((i) => ok(list[i]));
  if (idx.length > 1) idx = idx.filter((i) => i !== last);
  if (!idx.length) idx = list.map((_, i) => i);
  return idx[Math.floor(Math.random() * idx.length)];
}

// at = الوقت الذي يظهر في الرسالة (للانقطاع: لحظة بدء الانقطاع الفعلية)
export function buildMessage(kind, now, downAt, lastIdx = {}, at = now) {
  const hasDur = kind === "up" && downAt && now > downAt;
  const list = kind === "down" ? DOWN : UP;
  const i = pick(list, lastIdx[kind], (t) => hasDur || !t.includes("{المدة}"));
  const f = pick(FOOTER, lastIdx.footer);
  let body = list[i].replaceAll("{الوقت}", fmtTime(at));
  if (hasDur) body = body.replaceAll("{المدة}", fmtDuration(now - downAt));
  return { text: `${body}\n\n${FOOTER[f]}`, idx: i, footer: f };
}

function normChat(s) {
  s = String(s || "").trim();
  if (!s) return "";
  if (s.includes("@")) return s;
  const digits = s.replace(/[^0-9]/g, "").replace(/^00/, "");
  return digits ? `${digits}@c.us` : "";
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const MODES = { group: "المجموعة", me: "رقمي فقط (تجربة)", off: "متوقف" };
const HOUR = 3600000, DAY = 86400000, WEEK = 7 * DAY;

// تقرير أسبوعي من سجل الانقطاعات
export function weekStats(hist, sentT, from, to) {
  const h = hist.filter((x) => x.b >= from && x.b < to);
  const ms = h.map((x) => x.b - x.a);
  const total = ms.reduce((a, b) => a + b, 0);
  return {
    count: h.length,
    ann: h.filter((x) => x.ann).length,
    short: h.filter((x) => x.s).length,
    total,
    longest: ms.length ? Math.max(...ms) : 0,
    avg: ms.length ? total / ms.length : 0,
    sent: sentT.filter((t) => t >= from && t < to).length,
  };
}

function cmp(a, b, dur) {
  if (a === b) return "(مثل الأسبوع الماضي)";
  const d = Math.abs(a - b);
  const v = dur ? fmtDuration(d) : String(d);
  return a > b ? `(⬆️ أكثر بـ ${v})` : `(⬇️ أقل بـ ${v})`;
}

export function weeklyText(cur, prev, now) {
  const D = (x) => (x ? fmtDuration(x) : "0");
  return [
    "📊 تقرير الأسبوع لشبكة الموسى",
    `حتى ${fmtDate(now)}`,
    "",
    `الانقطاعات: ${cur.count} ${cmp(cur.count, prev.count)}`,
    `· أُرسلت عنها رسالة: ${cur.ann}`,
    `· قصيرة لم تُرسل: ${cur.short}`,
    `مجموع مدة الانقطاع: ${D(cur.total)} ${cmp(cur.total, prev.total, true)}`,
    `أطول انقطاع: ${D(cur.longest)}`,
    `متوسط الانقطاع: ${D(cur.avg)}`,
    `رسائل أرسلها البوت: ${cur.sent}`,
    "",
    "🤖 هذا التقرير يصلك أنت فقط.",
  ].join("\n");
}

// ───────── المخزن (Durable Object) ─────────

export class Store extends DurableObject {
  async load() {
    const s = (await this.ctx.storage.get("s")) || {};
    s.cfg ||= {};
    s.cfg = { apiUrl: "https://api.green-api.com", id: "", token: "", group: "", me: "", mode: "me", delayMin: 4, cap: 4, hc: "", weekly: true, ...s.cfg };
    s.st ||= {};
    s.st = { down: false, downAt: 0, lastDownEvt: 0, lastUpEvt: 0, announced: false, capAlertAt: 0, ...s.st };
    s.last ||= {};
    s.stats ||= {};
    s.stats = { outages: 0, downMs: 0, longestMs: 0, sent: 0, failed: 0, ignored: 0, hooks: 0, short: 0, capped: 0, since: Date.now(), ...s.stats };
    s.log ||= [];
    s.hist ||= []; // [{a: بداية, b: نهاية, ann: هل أُعلن}]
    s.sentT ||= []; // أوقات الرسائل الحقيقية المرسلة (للحد الأقصى والتقرير)
    s.wa ||= { state: "", at: 0 };
    return s;
  }
  async save(s) {
    const now = Date.now();
    s.log = s.log.slice(0, 40);
    s.hist = s.hist.filter((x) => x.b > now - 60 * DAY).slice(-500);
    s.sentT = s.sentT.filter((t) => t > now - 15 * DAY);
    await this.ctx.storage.put("s", s);
  }

  async send(cfg, chatId, text) {
    if (!cfg.id || !cfg.token) return { ok: false, err: "بيانات Green-API غير مدخلة" };
    if (!chatId) return { ok: false, err: "لا يوجد رقم/مجموعة مستلمة" };
    const url = `${cfg.apiUrl.replace(/\/+$/, "")}/waInstance${cfg.id}/sendMessage/${cfg.token}`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ chatId, message: text }),
        });
        const body = await r.text();
        if (r.ok && body.includes("idMessage")) return { ok: true };
        if (attempt === 2) return { ok: false, err: `Green-API ${r.status}: ${body.slice(0, 120)}` };
      } catch (e) {
        if (attempt === 2) return { ok: false, err: `تعذر الاتصال بـ Green-API: ${String(e).slice(0, 100)}` };
      }
      await new Promise((res) => setTimeout(res, 3000));
    }
  }

  // نبضة لفحص «بوت الواتساب» في Healthchecks: سليم أو /fail
  async hcPing(cfg, fail, note = "") {
    if (!cfg.hc) return;
    try {
      await fetch(cfg.hc + (fail ? "/fail" : ""), { method: "POST", body: note.slice(0, 500) });
    } catch (e) {}
  }

  // تنبيه لرقمه هو (لا يمر بالحد الأقصى)
  async alertMe(s, text) {
    const to = normChat(s.cfg.me);
    if (!to) return { ok: false };
    const r = await this.send(s.cfg, to, text);
    s.log.unshift({ t: Date.now(), k: "alert", to: "me", ok: r.ok, note: "تنبيه لرقمك", text });
    return r;
  }

  // الإرسال الحقيقي لحدث انقطاع/عودة مع الحد الأقصى وتنبيه الفشل
  async deliver(s, kind, now, downAt) {
    const msg = buildMessage(kind, now, downAt, s.last, kind === "down" ? downAt : now);
    const mode = s.cfg.mode;
    if (mode === "off") {
      s.log.unshift({ t: now, k: kind, to: mode, ok: true, note: "الإرسال متوقف من صفحة الإدارة", text: msg.text });
      return { ok: true, sent: false };
    }
    const lastHour = s.sentT.filter((t) => t > now - HOUR).length;
    if (s.cfg.cap > 0 && lastHour >= s.cfg.cap) {
      s.stats.capped++;
      s.log.unshift({ t: now, k: kind, to: mode, ok: true, note: `أوقفها الحد الأقصى (${s.cfg.cap} رسائل بالساعة)`, text: msg.text });
      if (now - s.st.capAlertAt > HOUR) {
        s.st.capAlertAt = now;
        await this.alertMe(s, `⚠️ تنبيه لك فقط: الخط التركي يقطع ويرجع كثيراً، فأوقفت رسائل المجموعة مؤقتاً لحماية رقمك (أكثر من ${s.cfg.cap} رسائل خلال ساعة).\nيعود الإرسال تلقائياً عندما يهدأ الخط.`);
      }
      return { ok: true, sent: false, capped: true };
    }
    s.last[kind] = msg.idx;
    s.last.footer = msg.footer;
    const to = mode === "group" ? s.cfg.group : normChat(s.cfg.me);
    const res = await this.send(s.cfg, to, msg.text);
    s.log.unshift({ t: now, k: kind, to: mode, ok: res.ok, note: res.err || "", text: msg.text });
    if (res.ok) {
      s.stats.sent++;
      s.sentT.push(now);
      return { ok: true, sent: true };
    }
    s.stats.failed++;
    await this.hcPing(s.cfg, true, `فشل إرسال رسالة ${kind === "down" ? "الانقطاع" : "العودة"}: ${res.err}`);
    if (mode === "group") await this.alertMe(s, `⚠️ تنبيه لك فقط: فشل إرسال رسالة ${kind === "down" ? "الانقطاع" : "العودة"} للمجموعة.\nالسبب: ${res.err}`);
    return { ok: false, err: res.err, sent: false };
  }

  // حدث حقيقي من Healthchecks
  async hook(kind) {
    const s = await this.load();
    const now = Date.now();
    s.stats.hooks++;
    const lastSame = kind === "down" ? s.st.lastDownEvt : s.st.lastUpEvt;
    if (lastSame && now - lastSame < DEDUPE_MS && (kind === "down") === s.st.down) {
      s.stats.ignored++;
      s.log.unshift({ t: now, k: kind, to: "-", ok: true, note: "مكرر خلال دقيقتين، تم تجاهله" });
      await this.save(s);
      return { ok: true, ignored: true };
    }
    let res = { ok: true };
    if (kind === "down") {
      if (s.st.down) {
        s.stats.ignored++;
        s.log.unshift({ t: now, k: kind, to: "-", ok: true, note: "الخط مسجل منقطعاً أصلاً، تم تجاهله" });
        await this.save(s);
        return { ok: true, ignored: true };
      }
      s.st.down = true;
      s.st.downAt = now;
      s.st.lastDownEvt = now;
      s.st.announced = false;
      s.stats.outages++;
      const delay = Math.max(0, Number(s.cfg.delayMin) || 0) * 60000;
      if (delay) {
        await this.ctx.storage.setAlarm(now + delay);
        s.log.unshift({ t: now, k: "down", to: "-", ok: true, note: `بدأ انقطاع. ننتظر ${fmtDuration(delay)}، فإن استمر تُرسل الرسالة` });
      } else {
        res = await this.deliver(s, "down", now, now);
        s.st.announced = !!res.sent;
      }
    } else {
      const downAt = s.st.down ? s.st.downAt : 0;
      const announced = s.st.announced;
      s.st.down = false;
      s.st.lastUpEvt = now;
      s.st.announced = false;
      try { await this.ctx.storage.deleteAlarm(); } catch (e) {}
      if (downAt) {
        const d = now - downAt;
        s.stats.downMs += d;
        if (d > s.stats.longestMs) s.stats.longestMs = d;
        s.hist.push({ a: downAt, b: now, ann: announced, s: !announced && d < (Number(s.cfg.delayMin) || 0) * 60000 });
      }
      if (announced) res = await this.deliver(s, "up", now, downAt);
      else if (downAt) {
        s.stats.short++;
        s.log.unshift({ t: now, k: "up", to: "-", ok: true, note: `انقطاع قصير (${fmtDuration(now - downAt)})، لم تُرسل رسالة` });
      } else s.log.unshift({ t: now, k: "up", to: "-", ok: true, note: "عودة بلا انقطاع مسجل، لم تُرسل رسالة" });
    }
    await this.save(s);
    return res;
  }

  // انتهاء مهلة الانتظار: الخط ما زال منقطعاً → أرسل رسالة الانقطاع
  async alarm() {
    const s = await this.load();
    await this.announceIfDue(s);
    await this.save(s);
  }

  async announceIfDue(s) {
    const now = Date.now();
    const delay = Math.max(0, Number(s.cfg.delayMin) || 0) * 60000;
    if (s.st.down && !s.st.announced && now >= s.st.downAt + delay - 1000) {
      const r = await this.deliver(s, "down", now, s.st.downAt);
      s.st.announced = !!r.sent;
    }
  }

  // كل ساعة: حالة واتساب في Green-API + نبضة Healthchecks + احتياط لمهلة فائتة
  async hourly() {
    const s = await this.load();
    await this.announceIfDue(s);
    const c = s.cfg;
    if (c.id && c.token) {
      let state = "";
      try {
        const r = await fetch(`${c.apiUrl}/waInstance${c.id}/getStateInstance/${c.token}`);
        state = r.ok ? (await r.json()).stateInstance || "?" : `HTTP ${r.status}`;
      } catch (e) {
        state = "تعذر الاتصال";
      }
      const prev = s.wa.state;
      s.wa = { state, at: Date.now() };
      const good = state === "authorized";
      await this.hcPing(c, !good, `حالة واتساب: ${state}`);
      if (!good && prev !== state) s.log.unshift({ t: Date.now(), k: "wa", to: "-", ok: false, note: `واتساب غير متصل بـ Green-API (${state})` });
      if (good && prev && prev !== "authorized") s.log.unshift({ t: Date.now(), k: "wa", to: "-", ok: true, note: "واتساب عاد متصلاً بـ Green-API" });
    }
    await this.save(s);
  }

  async weekly(force = false) {
    const s = await this.load();
    if (!s.cfg.weekly && !force) return { ok: true, skipped: true };
    const now = Date.now();
    const text = weeklyText(weekStats(s.hist, s.sentT, now - WEEK, now), weekStats(s.hist, s.sentT, now - 2 * WEEK, now - WEEK), now);
    const r = await this.alertMe(s, text);
    s.log[0].note = "التقرير الأسبوعي لرقمك";
    await this.save(s);
    return r;
  }

  // تجربة من صفحة الإدارة: ترسل دائماً لرقمه فقط ولا تغيّر حالة الخط
  async test(kind) {
    const s = await this.load();
    const now = Date.now();
    const msg = buildMessage(kind, now, kind === "up" ? now - 37 * 60000 : 0, s.last);
    s.last[kind] = msg.idx;
    s.last.footer = msg.footer;
    const res = await this.send(s.cfg, normChat(s.cfg.me), "🧪 تجربة\n" + msg.text);
    s.log.unshift({ t: now, k: kind, to: "test", ok: res.ok, note: res.err || "تجربة لرقمي", text: msg.text });
    await this.save(s);
    return res;
  }

  async getState() {
    return this.load();
  }

  async setCfg(f) {
    const s = await this.load();
    const c = s.cfg;
    if (f.apiUrl !== undefined && /^https:\/\/[a-z0-9.-]+$/i.test(f.apiUrl.trim().replace(/\/+$/, ""))) c.apiUrl = f.apiUrl.trim().replace(/\/+$/, "");
    if (f.id !== undefined && /^\d{6,15}$/.test(f.id.trim())) c.id = f.id.trim();
    if (f.token && f.token.trim().length >= 20) c.token = f.token.trim();
    if (f.me !== undefined) c.me = f.me.replace(/[^0-9]/g, "");
    if (f.group !== undefined && f.group.trim()) c.group = f.group.trim();
    if (f.mode && MODES[f.mode]) c.mode = f.mode;
    if (f.delayMin !== undefined && /^\d{1,2}$/.test(f.delayMin.trim())) c.delayMin = Math.min(30, Number(f.delayMin));
    if (f.cap !== undefined && /^\d{1,2}$/.test(f.cap.trim())) c.cap = Number(f.cap);
    if (f.hc !== undefined) {
      const v = f.hc.trim().replace(/\/+$/, "");
      if (v === "" || /^https:\/\/hc-ping\.com\/[A-Za-z0-9\-_/]+$/.test(v)) c.hc = v;
    }
    if (f.weeklySet !== undefined) c.weekly = f.weekly === "1";
    await this.save(s);
  }

  async setMode(mode) {
    const s = await this.load();
    if (MODES[mode]) s.cfg.mode = mode;
    s.log.unshift({ t: Date.now(), k: "mode", to: mode, ok: true, note: "تغيير وضع الإرسال إلى: " + MODES[mode] });
    await this.save(s);
  }

  async resetLine() {
    const s = await this.load();
    s.st.down = false;
    s.st.downAt = 0;
    s.st.announced = false;
    try { await this.ctx.storage.deleteAlarm(); } catch (e) {}
    await this.save(s);
  }

  async groups() {
    const s = await this.load();
    const c = s.cfg;
    if (!c.id || !c.token) return { err: "أدخل رقم المثيل والتوكن أولاً" };
    try {
      const r = await fetch(`${c.apiUrl}/waInstance${c.id}/getContacts/${c.token}`);
      if (!r.ok) return { err: `Green-API ${r.status}` };
      const list = await r.json();
      return { list: (Array.isArray(list) ? list : []).filter((x) => String(x.id || "").endsWith("@g.us")).map((x) => ({ id: x.id, name: x.name || x.contactName || x.id })) };
    } catch (e) {
      return { err: String(e).slice(0, 100) };
    }
  }
}

// ───────── صفحة الإدارة ─────────

const CSS = `body{font-family:system-ui,Tahoma,sans-serif;margin:0;background:#f4f6f8;color:#1c2733}
.w{max-width:640px;margin:auto;padding:12px}h1{font-size:19px;margin:6px 0 12px}h2{font-size:16px;margin:0 0 8px}
.c{background:#fff;border-radius:12px;padding:14px;margin-bottom:12px;box-shadow:0 1px 3px #0001}
label{display:block;font-size:13px;margin:8px 0 3px;color:#556}input,select{width:100%;box-sizing:border-box;padding:10px;border:1px solid #ccd;border-radius:8px;font-size:15px}
button{padding:11px 14px;border:0;border-radius:8px;background:#0a7a5a;color:#fff;font-size:15px;margin:6px 4px 0 0}
button.g{background:#5a6675}button.r{background:#b33}.ok{color:#0a7a5a}.bad{color:#b33}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.n{font-size:22px;font-weight:700}.s{font-size:12px;color:#667}
.log{font-size:13px;border-top:1px solid #eee;padding:6px 0;white-space:pre-wrap}.msg{background:#e9f7ef;border-radius:8px;padding:8px;font-size:13px;white-space:pre-wrap;margin-top:4px}
code{font-size:12px;word-break:break-all;background:#eef;padding:2px 4px;border-radius:4px}.mode{display:flex;gap:6px;flex-wrap:wrap}`;

function page(s, base, origin, notice, groups, hookKey) {
  const c = s.cfg, st = s.stats;
  const ready = c.id && c.token;
  const logs = s.log
    .map((l) => `<div class="log"><b>${fmtDate(l.t)}</b> · ${l.k === "down" ? "🔴 انقطاع" : l.k === "up" ? "🟢 عودة" : l.k === "alert" ? "📩" : l.k === "wa" ? "📶" : "⚙️"} · ${esc(l.to === "test" ? "تجربة" : l.to === "me" ? "لرقمك" : MODES[l.to] || l.to)} · <span class="${l.ok ? "ok" : "bad"}">${l.ok ? "✓" : "✗"}</span> ${esc(l.note || "")}${l.text ? `<div class="msg">${esc(l.text)}</div>` : ""}</div>`)
    .join("") || '<div class="s">لا أحداث بعد</div>';
  const gsel = groups && groups.list
    ? `<label>اختر المجموعة</label><select name="group">${groups.list.map((g) => `<option value="${esc(g.id)}"${g.id === c.group ? " selected" : ""}>${esc(g.name)}</option>`).join("")}</select>`
    : `<label>معرّف المجموعة (ينتهي بـ ‎@g.us)</label><input name="group" value="${esc(c.group)}" placeholder="أو اضغط «اجلب مجموعاتي» بالأسفل">${groups && groups.err ? `<div class="bad s">${esc(groups.err)}</div>` : ""}`;
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>تنبيه انقطاع شبكة الموسى</title><style>${CSS}</style></head><body><div class="w">
<h1>📡 تنبيه انقطاع شبكة الموسى <span class="s">v${VERSION}</span></h1>
${notice ? `<div class="c ${notice.ok ? "ok" : "bad"}">${esc(notice.text)}</div>` : ""}
<div class="c"><h2>الحالة</h2>
<div>الخط التركي الآن: ${s.st.down ? `<b class="bad">🔴 منقطع منذ ${fmtDate(s.st.downAt)} (${fmtDuration(Date.now() - s.st.downAt)})</b>` : '<b class="ok">🟢 يعمل</b>'}</div>
<div style="margin-top:6px">واتساب في Green-API: ${s.wa.state ? (s.wa.state === "authorized" ? '<b class="ok">متصل</b>' : `<b class="bad">غير متصل (${esc(s.wa.state)})</b>`) + ` <span class="s">آخر فحص ${fmtDate(s.wa.at)}</span>` : '<span class="s">لم يُفحص بعد (يُفحص كل ساعة)</span>'}</div>
<div style="margin-top:6px">وضع الإرسال: <b>${MODES[c.mode]}</b> ${ready ? "" : '<span class="bad">· بيانات Green-API غير مدخلة</span>'}</div>
<form method="post" action="${base}/mode" class="mode">
<button name="mode" value="group" ${c.mode === "group" ? 'class="g" disabled' : ""}>أرسل للمجموعة</button>
<button name="mode" value="me" ${c.mode === "me" ? 'class="g" disabled' : ""}>لرقمي فقط</button>
<button name="mode" value="off" class="r" ${c.mode === "off" ? "disabled" : ""}>إيقاف الإرسال</button></form></div>
<div class="c"><h2>📊 إحصائيات (منذ ${fmtDate(st.since)})</h2><div class="grid">
<div><div class="n">${st.outages}</div><div class="s">انقطاع</div></div>
<div><div class="n">${st.short}</div><div class="s">انقطاع قصير لم يُرسل (أقل من ${c.delayMin} د)</div></div>
<div><div class="n">${st.downMs ? fmtDuration(st.downMs) : "0"}</div><div class="s">مجموع مدة الانقطاع</div></div>
<div><div class="n">${st.longestMs ? fmtDuration(st.longestMs) : "0"}</div><div class="s">أطول انقطاع</div></div>
<div><div class="n">${st.outages ? fmtDuration(st.downMs / Math.max(1, st.outages - (s.st.down ? 1 : 0))) : "0"}</div><div class="s">متوسط الانقطاع</div></div>
<div><div class="n">${st.sent}</div><div class="s">رسالة أرسلت</div></div>
<div><div class="n ${st.failed ? "bad" : ""}">${st.failed}</div><div class="s">فشل إرسال</div></div>
<div><div class="n">${st.hooks}</div><div class="s">إشعار من Healthchecks</div></div>
<div><div class="n">${st.ignored}</div><div class="s">مكرر تم تجاهله</div></div>
<div><div class="n ${st.capped ? "bad" : ""}">${st.capped}</div><div class="s">رسالة أوقفها الحد الأقصى</div></div></div>
<form method="post" action="${base}/weekly"><button class="g">أرسل التقرير الأسبوعي لرقمي الآن</button></form></div>
<div class="c"><h2>🧪 تجربة (تصل لرقمك فقط ولا تغيّر حالة الخط)</h2>
<form method="post" action="${base}/test"><button name="kind" value="down">رسالة انقطاع</button><button name="kind" value="up">رسالة عودة</button></form></div>
<div class="c"><h2>⚙️ الإعدادات</h2><form method="post" action="${base}/save">
<label>رابط Green-API (apiUrl)</label><input name="apiUrl" value="${esc(c.apiUrl)}" dir="ltr">
<label>رقم المثيل (idInstance)</label><input name="id" value="${esc(c.id)}" dir="ltr" inputmode="numeric">
<label>التوكن (apiTokenInstance) ${c.token ? '<span class="ok">✓ محفوظ (اتركه فارغاً للإبقاء عليه)</span>' : ""}</label><input name="token" type="password" autocomplete="off" dir="ltr">
<label>رقمك للتجربة (مع رمز الدولة، بدون +)</label><input name="me" value="${esc(c.me)}" dir="ltr" inputmode="numeric" placeholder="9639xxxxxxxx">
${gsel}
<label>لا تُرسل رسالة الانقطاع إلا إذا استمر (بالدقائق)</label><input name="delayMin" value="${esc(c.delayMin)}" inputmode="numeric">
<label>الحد الأقصى للرسائل في الساعة (0 = بلا حد)</label><input name="cap" value="${esc(c.cap)}" inputmode="numeric">
<label>رابط نبضة فحص «بوت الواتساب» في Healthchecks ${c.hc ? '<span class="ok">✓</span>' : ""}</label><input name="hc" value="${esc(c.hc)}" dir="ltr" placeholder="https://hc-ping.com/...">
<input type="hidden" name="weeklySet" value="1"><label><input type="checkbox" name="weekly" value="1" style="width:auto" ${c.weekly ? "checked" : ""}> تقرير أسبوعي لرقمي كل سبت 9 صباحاً</label>
<button>حفظ</button></form>
<form method="post" action="${base}/groups"><button class="g">اجلب مجموعاتي من الواتساب</button></form></div>
<div class="c"><h2>🔗 روابط Healthchecks</h2><div class="s">يوضع هذان الرابطان في تكامل Webhook على فحص «الخط التركي»:</div>
<div style="margin-top:6px">عند الانقطاع:<br><code dir="ltr">${esc(origin)}/h/${esc(hookKey)}/down</code></div>
<div style="margin-top:6px">عند العودة:<br><code dir="ltr">${esc(origin)}/h/${esc(hookKey)}/up</code></div>
<form method="post" action="${base}/reset" onsubmit="return confirm('اعتبار الخط يعمل الآن دون إرسال رسالة؟')"><button class="g">تصفير حالة الخط (بدون إرسال)</button></form></div>
<div class="c"><h2>🕘 آخر الأحداث</h2>${logs}</div>
<div class="s" style="text-align:center">الرسائل: 10 للانقطاع، 10 للعودة، 3 أسطر تنويه · لا تتكرر الصيغة نفسها مرتين متتاليتين · الانقطاع القصير لا يُرسل وتُحذف عودته أيضاً</div>
</div></body></html>`;
}

const html = (b, status = 200) => new Response(b, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const parts = url.pathname.split("/").filter(Boolean);
    const store = env.STORE.get(env.STORE.idFromName("main"));

    if (url.pathname === "/" || url.pathname === "/health") {
      return new Response(`ok ${VERSION}`, { headers: { "content-type": "text/plain" } });
    }

    // /h/<مفتاح>/down أو /up — من Healthchecks (GET أو POST)
    if (parts[0] === "h" && parts.length === 3 && (parts[2] === "down" || parts[2] === "up")) {
      if ((await sha256(parts[1])) !== HOOK_HASH) return new Response("not found", { status: 404 });
      const r = await store.hook(parts[2]);
      return Response.json(r);
    }

    // /a/<مفتاح>[/فعل] — صفحة الإدارة
    if (parts[0] === "a" && parts.length >= 2) {
      if ((await sha256(parts[1])) !== ADMIN_HASH) return new Response("not found", { status: 404 });
      const base = `/a/${parts[1]}`;
      const action = parts[2] || "";
      let notice = null, groups = null;
      if (req.method === "POST") {
        const f = Object.fromEntries((await req.formData()).entries());
        if (action === "save") { await store.setCfg(f); notice = { ok: true, text: "تم الحفظ ✓" }; }
        else if (action === "mode") { await store.setMode(f.mode); notice = { ok: true, text: "تم تغيير وضع الإرسال إلى: " + (MODES[f.mode] || "") }; }
        else if (action === "test") {
          const r = await store.test(f.kind === "up" ? "up" : "down");
          notice = r.ok ? { ok: true, text: "أُرسلت رسالة التجربة لرقمك ✓" } : { ok: false, text: "فشل الإرسال: " + r.err };
        } else if (action === "groups") { groups = await store.groups(); notice = groups.err ? { ok: false, text: groups.err } : { ok: true, text: `وجدت ${groups.list.length} مجموعة. اختر واحدة ثم اضغط حفظ.` }; }
        else if (action === "weekly") { const r = await store.weekly(true); notice = r.ok ? { ok: true, text: "أُرسل التقرير لرقمك ✓" } : { ok: false, text: "فشل إرسال التقرير" }; }
        else if (action === "reset") { await store.resetLine(); notice = { ok: true, text: "اعتُبر الخط يعمل الآن (بدون إرسال)" }; }
      }
      const s = await store.getState();
      const hookKey = (await sha256("hook:" + parts[1])).slice(0, 32);
      return html(page(s, base, url.origin, notice, groups, hookKey));
    }

    return new Response("not found", { status: 404 });
  },

  // كل ساعة: فحص واتساب. كل سبت 6:00 UTC (9 صباحاً بدمشق): التقرير الأسبوعي
  async scheduled(ev, env, ctx) {
    const store = env.STORE.get(env.STORE.idFromName("main"));
    if (ev.cron === "0 6 * * 6") await store.weekly();
    else await store.hourly();
  },
};
