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
const obj = new W.Store({ storage: { get: async (k) => structuredClone(mem.get(k)), put: async (k, v) => mem.set(k, structuredClone(v)) } }, {});
const env = { STORE: { idFromName: () => 1, get: () => obj } };
const sent = [];
let clock = Date.UTC(2026, 11, 14, 13, 5);
Date.now = () => clock;
globalThis.fetch = async (url, o) => {
  if (url.includes("/sendMessage/")) { sent.push(JSON.parse(o.body)); return new Response('{"idMessage":"x"}'); }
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

// حدث قبل الإعداد: لا إرسال، يسجل فشل
await call(`/h/${HOOK}/down`, "POST"); ok(sent.length === 0, "no send before config");
await call(`/a/${ADMIN}/reset`, "POST", form({}));

await call(`/a/${ADMIN}/save`, "POST", form({ apiUrl: "https://7105.api.greenapi.com/", id: "7105123456", token: "a".repeat(50), me: "+963 98 000 0000" }));
h = await (await call(`/a/${ADMIN}/groups`, "POST", form({}))).text();
ok(h.includes("مشتركي الموسى") && !h.includes(">x<"), "groups list only @g.us");
await call(`/a/${ADMIN}/save`, "POST", form({ apiUrl: "https://7105.api.greenapi.com", id: "7105123456", token: "", me: "963980000000", group: "1203@g.us" }));
ok(mem.get("s").cfg.token === "a".repeat(50), "empty token keeps old");
h = await (await call(`/a/${ADMIN}`)).text();
ok(!h.includes("a".repeat(50)), "token never shown in page");

// تجربة
await call(`/a/${ADMIN}/test`, "POST", form({ kind: "down" }));
ok(sent.at(-1).chatId === "963980000000@c.us" && sent.at(-1).message.startsWith("🧪"), "test goes to my number");
ok(!mem.get("s").st.down, "test does not change line state");

// انقطاع حقيقي في وضع رقمي
sent.length = 0;
await call(`/h/${HOOK}/down`, "POST");
ok(sent.length === 1 && sent[0].chatId === "963980000000@c.us", "real down in me-mode -> my number");
ok(sent[0].message.includes("4:05 م") && W.FOOTER.some((f) => sent[0].message.endsWith(f)), "down has time + footer");
clock += 30000; await call(`/h/${HOOK}/down`); ok(sent.length === 1, "duplicate down ignored");
clock += 80 * 60000; await call(`/h/${HOOK}/up`);
ok(sent.length === 2 && !sent[1].message.includes("{"), "up sent, placeholders filled: " + sent[1].message.split("\n")[0]);
ok(mem.get("s").stats.outages === 2 && mem.get("s").stats.downMs > 0, "stats");

// وضع المجموعة + عدم التكرار المتتالي
await call(`/a/${ADMIN}/mode`, "POST", form({ mode: "group" }));
let prev = -1, prevF = -1, rep = 0;
for (let i = 0; i < 60; i++) {
  clock += 10 * 60000; await call(`/h/${HOOK}/down`);
  const s = mem.get("s"); if (s.last.down === prev) rep++; prev = s.last.down;
  clock += (i % 3 + 1) * 60000; await call(`/h/${HOOK}/up`);
}
ok(rep === 0, "no same down template twice in a row");
ok(sent.at(-1).chatId === "1203@g.us", "group mode sends to group");
const texts = new Set(sent.slice(2).map((m) => m.message.split("\n")[0].replace(/[0-9:]+ [صم]/g, "")));
ok(texts.size >= 15, "variety of wordings: " + texts.size);

// إيقاف
await call(`/a/${ADMIN}/mode`, "POST", form({ mode: "off" }));
const n = sent.length; clock += 600000; await call(`/h/${HOOK}/down`); ok(sent.length === n, "off mode sends nothing");

// عودة بدون انقطاع معروف: صيغة بلا مدة
await call(`/a/${ADMIN}/mode`, "POST", form({ mode: "me" }));
await call(`/a/${ADMIN}/reset`, "POST", form({}));
clock += 600000; await call(`/h/${HOOK}/up`);
ok(!sent.at(-1).message.includes("{المدة}") && !sent.at(-1).message.includes("انقطاع {"), "up without known down: no duration placeholder");

console.log(fail ? `\n${fail} FAILED` : "\nALL OK");
process.exit(fail ? 1 : 0);
