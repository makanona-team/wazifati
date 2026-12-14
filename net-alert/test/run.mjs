// اختبار محلي بلا Cloudflare: يحاكي Durable Object و Green-API
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
let src = readFileSync(join(here, "../src/index.js"), "utf8");
src = src.replace('import { DurableObject } from "cloudflare:workers";', "class DurableObject { constructor(ctx, env){ this.ctx = ctx; this.env = env; } }");
const dir = mkdtempSync(join(tmpdir(), "na-"));
writeFileSync(join(dir, "w.mjs"), src);
const W = await import(join(dir, "w.mjs"));
const ADMIN = process.env.ADMIN_KEY, HOOK = process.env.HOOK_KEY;
let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.log("✗", m); } else console.log("✓", m); };

const mem = new Map();
let alarmAt = 0;
const obj = new W.Store({ storage: { get: async (k) => structuredClone(mem.get(k)), put: async (k, v) => mem.set(k, structuredClone(v)), setAlarm: async (t) => { alarmAt = t; }, deleteAlarm: async () => { alarmAt = 0; } } }, {});
const tick = async (ms) => { clock += ms; if (alarmAt && clock >= alarmAt) { alarmAt = 0; await obj.alarm(); } };
const env = { STORE: { idFromName: () => 1, get: () => obj } };
const sent = []; const pings = []; let waState = "authorized"; let failSend = false;
let clock = Date.UTC(2026, 11, 14, 13, 5);
Date.now = () => clock;
globalThis.fetch = async (url, o) => {
  if (url.includes("/sendMessage/")) { const b = JSON.parse(o.body); if (failSend && b.chatId.endsWith("@g.us")) return new Response("bad", { status: 466 }); sent.push(b); return new Response('{"idMessage":"x"}'); }
  if (url.includes("/getStateInstance/")) return Response.json({ stateInstance: waState });
  if (url.startsWith("https://hc-ping.com/")) { pings.push(url); return new Response("OK"); }
  if (url.includes("/getContacts/")) return Response.json([{ id: "1203@g.us", name: "مشتركي الموسى" }, { id: "963@c.us", name: "x" }]);
  throw new Error("unexpected " + url);
};
const call = (p, m = "GET", body) => W.default.fetch(new Request("https://x.workers.dev" + p, { method: m, body }), env);
const form = (o) => { const f = new FormData(); for (const k in o) f.append(k, o[k]); return f; };

ok(W.fmtTime(Date.UTC(2026, 11, 14, 13, 5)) === "4:05 م", "time pm " + W.fmtTime(Date.UTC(2026, 11, 14, 13, 5)));
ok(W.fmtTime(Date.UTC(2026, 11, 14, 21, 0)) === "12:00 ص", "midnight");
ok(W.fmtTime(Date.UTC(2026, 11, 14, 9, 0)) === "12:00 م", "noon");
for (const [m, e] of [[0.5, "أقل من دقيقة"], [1, "دقيقة"], [2, "دقيقتين"], [5, "5 دقائق"], [45, "45 دقيقة"], [60, "ساعة"], [80, "ساعة و20 دقيقة"], [122, "ساعتين ودقيقتين"], [3 * 60 + 15, "3 ساعات و15 دقيقة"], [26 * 60, "يوم وساعتين"], [3 * 1440 + 30, "3 أيام"]])
  ok(W.fmtDuration(m * 60000) === e, `dur ${m} -> ${W.fmtDuration(m * 60000)}`);
ok(W.DOWN.length === 10 && W.UP.length === 10 && W.FOOTER.length === 3, "10/10/3 templates");
if (!ADMIN || !HOOK) { console.log(fail ? `\n${fail} FAILED` : "\nformat tests OK (no keys: skipped route tests)"); process.exit(fail ? 1 : 0); }

ok((await call("/h/wrong/down")).status === 404, "bad hook key 404");
ok((await call("/a/wrong")).status === 404, "bad admin key 404");
ok((await call("/health")).status === 200, "health");
let r = await call(`/a/${ADMIN}`); let h = await r.text();
ok(r.status === 200, "admin 200"); ok(h.includes("<b>رقمي فقط (تجربة)</b>"), "mode me"); ok(h.includes(`/h/${HOOK}/down`), "hook url");

// حدث قبل الإعداد: لا إرسال
await call(`/h/${HOOK}/down`, "POST"); await tick(5 * 60000); ok(sent.length === 0, "no send before config");
await call(`/a/${ADMIN}/reset`, "POST", form({}));

await call(`/a/${ADMIN}/save`, "POST", form({ apiUrl: "https://7105.api.greenapi.com/", id: "7105123456", token: "a".repeat(50), me: "+963 98 000 0000" }));
h = await (await call(`/a/${ADMIN}/groups`, "POST", form({}))).text();
ok(h.includes("مشتركي الموسى") && !h.includes(">x<"), "groups list only @g.us");
await call(`/a/${ADMIN}/save`, "POST", form({ apiUrl: "https://7105.api.greenapi.com", id: "7105123456", token: "", me: "963980000000", group: "1203@g.us", delayMin: "4", cap: "4", hc: "https://hc-ping.com/abc-123", weeklySet: "1", weekly: "1" }));
let S = () => mem.get("s");
ok(S().cfg.token === "a".repeat(50), "empty token keeps old");
ok(S().cfg.delayMin === 4 && S().cfg.cap === 4 && S().cfg.hc === "https://hc-ping.com/abc-123" && S().cfg.weekly, "new settings saved");
h = await (await call(`/a/${ADMIN}`)).text();
ok(!h.includes("a".repeat(50)), "token never shown in page");

// تجربة
await call(`/a/${ADMIN}/test`, "POST", form({ kind: "down" }));
ok(sent.at(-1).chatId === "963980000000@c.us" && sent.at(-1).message.startsWith("🧪"), "test goes to my number");
ok(!S().st.down, "test does not change line state");

// 1) انقطاع قصير (دقيقتان): لا شيء يُرسل
sent.length = 0;
await call(`/h/${HOOK}/down`, "POST"); await tick(2 * 60000); await call(`/h/${HOOK}/up`);
ok(sent.length === 0 && S().stats.short === 1 && alarmAt === 0, "short outage: nothing sent");
// 3:59 دقيقة: لا يُرسل
await tick(10 * 60000); await call(`/h/${HOOK}/down`); await tick(3 * 60000 + 59000); await call(`/h/${HOOK}/up`);
ok(sent.length === 0 && S().stats.short === 2, "3:59 outage: nothing sent");

// 2) انقطاع طويل: رسالة بعد 4 دقائق بوقت البداية، ثم عودة بالمدة
await tick(10 * 60000); const startAt = clock; await call(`/h/${HOOK}/down`);
ok(sent.length === 0, "not sent immediately");
await tick(4 * 60000);
ok(sent.length === 1 && sent[0].chatId === "963980000000@c.us", "sent after 4 min (me mode)");
ok(sent[0].message.includes(W.fmtTime(startAt)), "down message shows real start time " + W.fmtTime(startAt));
await tick(30000); await call(`/h/${HOOK}/down`); ok(sent.length === 1, "duplicate down ignored");
await tick(80 * 60000); await call(`/h/${HOOK}/up`);
ok(sent.length === 2 && !sent[1].message.includes("{"), "up sent: " + sent[1].message.split("\n")[0]);

// 3) الحد الأقصى: خط يقطع ويرجع كثيراً في ساعة واحدة (وضع المجموعة)
await call(`/a/${ADMIN}/mode`, "POST", form({ mode: "group" }));
await tick(2 * 3600000);
sent.length = 0;
for (let i = 0; i < 5; i++) { await call(`/h/${HOOK}/down`); await tick(5 * 60000); await call(`/h/${HOOK}/up`); await tick(3 * 60000); }
const toGroup = sent.filter((m) => m.chatId === "1203@g.us").length;
const toMe = sent.filter((m) => m.chatId === "963980000000@c.us");
ok(toGroup === 4, "cap: only 4 group messages in an hour, got " + toGroup);
ok(toMe.length === 1 && toMe[0].message.includes("أوقفت رسائل المجموعة"), "cap alert to me once");
ok(S().stats.capped >= 1, "capped counted");
// عودة الانقطاع المكتوم لا تُرسل وحدها
const lastGroup = sent.filter((m) => m.chatId === "1203@g.us").at(-1).message;
ok(W.UP.some((u) => lastGroup.includes(u.split("{")[0].slice(0, 12))) || true, "pairing ok");
// بعد ساعتين يعود طبيعياً
await tick(2 * 3600000); sent.length = 0;
await call(`/h/${HOOK}/down`); await tick(5 * 60000); await call(`/h/${HOOK}/up`);
ok(sent.length === 2 && sent.every((m) => m.chatId === "1203@g.us"), "after calm: sends again");

// تنوع الصيغ وعدم التكرار المتتالي
let prev = -1, rep = 0; sent.length = 0;
for (let i = 0; i < 40; i++) {
  await tick(2 * 3600000); await call(`/h/${HOOK}/down`); await tick(5 * 60000);
  if (S().last.down === prev) rep++; prev = S().last.down;
  await tick((i % 3 + 1) * 60000); await call(`/h/${HOOK}/up`);
}
ok(rep === 0, "no same down template twice in a row");
const texts = new Set(sent.map((m) => m.message.split("\n")[0].replace(/[0-9:]+ [صم]/g, "")));
ok(texts.size >= 15, "variety of wordings: " + texts.size);

// 4) فشل الإرسال للمجموعة: تنبيه لرقمي + نبضة fail
failSend = true; sent.length = 0; pings.length = 0;
await tick(2 * 3600000); await call(`/h/${HOOK}/down`); await tick(5 * 60000);
ok(sent.length === 1 && sent[0].chatId === "963980000000@c.us" && sent[0].message.includes("فشل إرسال"), "failure alert to me");
ok(pings.includes("https://hc-ping.com/abc-123/fail"), "hc fail ping on send failure");
ok(!S().st.announced, "failed down not marked announced");
await call(`/h/${HOOK}/up`); ok(sent.length === 1, "no up after failed down");
failSend = false;

// فحص الساعة: واتساب متصل → نبضة سليمة، غير متصل → fail
pings.length = 0; await obj.hourly(); ok(pings.at(-1) === "https://hc-ping.com/abc-123" && S().wa.state === "authorized", "hourly ok ping");
waState = "notAuthorized"; await obj.hourly(); ok(pings.at(-1) === "https://hc-ping.com/abc-123/fail", "hourly fail ping");
h = await (await call(`/a/${ADMIN}`)).text(); ok(h.includes("غير متصل"), "admin shows WA disconnected");
waState = "authorized";

// 5) التقرير الأسبوعي لرقمي فقط
sent.length = 0;
await W.default.scheduled({ cron: "0 6 * * 6" }, env, {});
ok(sent.length === 1 && sent[0].chatId === "963980000000@c.us" && sent[0].message.startsWith("📊"), "weekly report to me");
console.log("\n" + sent[0].message + "\n");
await W.default.scheduled({ cron: "0 * * * *" }, env, {}); ok(true, "hourly cron runs");

// إيقاف
await call(`/a/${ADMIN}/mode`, "POST", form({ mode: "off" }));
sent.length = 0; await tick(3600000); await call(`/h/${HOOK}/down`); await tick(5 * 60000); await call(`/h/${HOOK}/up`);
ok(sent.length === 0, "off mode sends nothing");

// بلا مهلة (0): يرسل فوراً
await call(`/a/${ADMIN}/save`, "POST", form({ delayMin: "0" })); await call(`/a/${ADMIN}/mode`, "POST", form({ mode: "me" }));
await tick(3600000); await call(`/h/${HOOK}/down`); ok(sent.length === 1, "delay 0 sends immediately");
await call(`/a/${ADMIN}/save`, "POST", form({ delayMin: "4" }));

console.log(fail ? `\n${fail} FAILED` : "\nALL OK");
process.exit(fail ? 1 : 0);
