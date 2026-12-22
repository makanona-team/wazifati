// 4.2.6: اختبارات الخادم على قاعدة وهمية في الذاكرة: node worker/test/server.mjs — تفشل النشر إن رجع خطأ قديم
import { DatabaseSync } from 'node:sqlite';
import { Db } from '../src/index.js';
import { moderate, badTitle, classify } from '../src/classify.js';

let bad = 0;
const ok = (name, cond, got) => { if (cond) console.log('✅ ' + name); else { bad++; console.log('❌ ' + name + ' ← ' + JSON.stringify(got)); } };
let sent = [];
globalThis.fetch = async (u, o) => { sent.push({ m: String(u).split('/').pop(), b: o && o.body ? JSON.parse(o.body) : {} }); return new Response('{"ok":true,"result":{}}'); };

async function make() {
  const db = new DatabaseSync(':memory:');
  const sql = { exec(q, ...b) { const st = db.prepare(q), rd = /^\s*(SELECT|WITH|PRAGMA)/i.test(q); const r = rd ? st.all(...b) : (st.run(...b), []); return { toArray: () => r, one: () => r[0], rowsRead: r.length, rowsWritten: rd ? 0 : 1 }; } };
  const storage = { sql, setAlarm() {}, getAlarm() { return null; }, transactionSync(f) { db.exec('BEGIN'); try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
  const D = new Db({ storage, blockConcurrencyWhile: f => f(), waitUntil: p => p }, { INGEST_KEY: 'k', TG_BOT_TOKEN: 'x', TG_CHAT_ID: '1' });
  await new Promise(r => setTimeout(r, 30));
  const call = async (p, b, h = {}) => { const r = await D.fetch(new Request('https://x' + p, b === undefined ? { headers: h } : { method: 'POST', body: JSON.stringify(b), headers: h })); const t = await r.text(); let j = {}; try { j = JSON.parse(t); } catch (_) { /* */ } return { st: r.status, j }; };
  const user = (e, tok) => { D.run(`INSERT INTO accounts(email,name,role,status,created) VALUES(?,'U','user','active',1)`, e); D.run(`INSERT INTO sessions(token,email,created) VALUES(?,?,1)`, tok, e); };
  const n = (q, ...a) => D.one(q, ...a).n;
  return { D, call, user, n };
}
const K = { 'X-Key': 'k' };

// ===== الفلتر =====
const lvl = (t, allow) => moderate(t, {}, { kw: { allow: allow || [] } }).level;
ok('بارمان محجوب', lvl('مطلوب بارمان في مطعم') === 2);
ok('استثناء «بار» لا يمرّر «بارمان»', lvl('مطلوب بارمان في مطعم', ['بار']) === 2);
ok('استثناء «مهر» لا يمرّر «مهرب»', lvl('مطلوب مهرب بضائع', ['مهر']) === 2);
ok('استثناء «محادثات» يشمل «المحادثات»', lvl('للرد على المحادثات يوميا', ['محادثات']) === 0);
ok('«10 بار» ضغط لا يُحجب', lvl('تركيب اجهزة قياس الضغط 10 بار') === 0);
ok('«مدينة ملاهي» لا تُحجب', lvl('مشغل العاب في مدينة ملاهي للاطفال') === 0);
ok('«بار فندق» للمراجعة لا الحجب', lvl('نادل للعمل في بار فندق') === 1);
ok('«ملهى ليلي» محجوب', lvl('للعمل في ملهى ليلي') === 2);
ok('model لا يوقف الإعلان', lvl('new operating model for the program') === 0);

// ===== العناوين =====
for (const t of ['6. على السائق أن يلتزم قواعد الأمن والسلامة', '7. يشترط أن يكون لدى مالك المركبة حساب بنك', 'Registration deadline: 17 December 2026']) ok('ليس مسمى: ' + t.slice(0, 28), badTitle(t));
for (const t of ['سائق', 'محاسب أول', 'علي بابا للتجارة - محاسب', 'Protection Officer', 'مسؤول التزام']) ok('مسمى صحيح: ' + t, !badTitle(t));
{ const c = classify('6. على السائق أن يلتزم قواعد الأمن والسلامة\nمطلوب سائق شاحنة في حماة بخبرة سنتين للعمل مع منظمة'); ok('العنوان ينتقل للسطر الصحيح', c.title.includes('سائق شاحنة'), c.title); }

// ===== الطلبات المجهولة =====
{
  const { D, call, user, n } = await make();
  D.run(`INSERT INTO jobs(k1,k2,url,title,created,doubt,hidden) VALUES('a','b','u','t',?,1,0)`, Date.now());
  for (let i = 0; i < 5; i++) await call('/client/ev', { k: 'apply', id: 1 });
  ok('طلبات مجهولة لا تزيل «مشكوك»', D.one('SELECT doubt FROM jobs').doubt === 1);
  for (let i = 0; i < 3; i++) { user(`u${i}@x`, 't' + i); await call('/client/ev', { k: 'apply', id: 1 }, { Authorization: 'Bearer t0' }); }
  ok('حساب واحد 3 مرات لا يكفي', D.one('SELECT doubt FROM jobs').doubt === 1);
  for (let i = 0; i < 3; i++) await call('/client/ev', { k: 'apply', id: 1 }, { Authorization: 'Bearer t' + i });
  ok('3 حسابات مختلفة تكفي', D.one('SELECT doubt FROM jobs').doubt === 0);
  for (let i = 0; i < 400; i++) await call('/client/ping', { installId: 'fake-install-' + i }, { 'CF-Connecting-IP': '9.9.9.9' });
  ok('حد التسجيلات من عنوان واحد', n('SELECT COUNT(*) n FROM installs') === 150, n('SELECT COUNT(*) n FROM installs'));
  await call('/client/ping', { installId: 'real-install-1' }, { 'CF-Connecting-IP': '8.8.8.8' });
  ok('عنوان آخر لا يتأثر', n(`SELECT COUNT(*) n FROM installs WHERE install_id='real-install-1'`) === 1);
  sent = [];
  for (let i = 0; i < 20; i++) await call('/client/report', { kind: 'crash', msg: 'boom ' + i, ver: '9' });
  ok('20 بلاغاً مزيفاً ← 6 رسائل كحد أقصى', sent.filter(x => x.m === 'sendMessage').length <= 6 && sent.length > 0, sent.length);
  ok('مفتاح الجالب لا يُحدّ', (await Promise.all(Array.from({ length: 300 }, () => call('/tg/libstats', undefined, K)))).every(r => r.st === 200));
}
// ===== النسخ والاسترجاع =====
{
  const { D, call, user, n } = await make();
  for (let i = 1; i <= 5; i++) D.run(`INSERT INTO jobs(k1,k2,url,title,created) VALUES(?,?,?,?,?)`, 'a' + i, 'b' + i, 'u' + i, 't' + i, Date.now());
  user('u@x', 'tok'); D.run(`INSERT INTO tg_secret(k,v,at) VALUES('session','SECRET',1),('lib','{}',1)`);
  const bk = (await call('/admin/backup', undefined, K)).j;
  ok('النسخة بلا رموز دخول ولا جلسات تيليغرام', !bk.tables.sessions && !JSON.stringify(bk).includes('SECRET') && bk.tables.jobs.length === 5);
  ok('النسخة محمية بالمفتاح', (await call('/admin/backup')).st === 401);
  const broken = structuredClone(bk); broken.tables.jobs[2] = null;
  let r = await call('/admin/restore', broken, K);
  ok('ملف تالف لا يغيّر شيئاً', r.st === 400 && n('SELECT COUNT(*) n FROM jobs') === 5, r);
  const nested = structuredClone(bk); nested.tables.jobs[3].title = { x: 1 };
  r = await call('/admin/restore', nested, K);
  ok('خطأ في منتصف الكتابة يُلغى كله', r.st === 500 && n('SELECT COUNT(*) n FROM jobs') === 5, r);
  D.run('DELETE FROM jobs WHERE id>2');
  r = await call('/admin/restore?dry=1', bk, K);
  ok('الفحص لا يغيّر', r.j.dry && n('SELECT COUNT(*) n FROM jobs') === 2, r);
  bk.tables.jobs[0].old_col = 1;
  r = await call('/admin/restore', bk, K);
  ok('الاسترجاع يعيد الكل ويذكر العمود المجهول', r.st === 200 && n('SELECT COUNT(*) n FROM jobs') === 5 && r.j.ignored.jobs[0] === 'old_col', r);
  ok('الجلسات الحالية تبقى', n('SELECT COUNT(*) n FROM sessions') === 1 && D.one(`SELECT v FROM tg_secret WHERE k='session'`).v === 'SECRET');
  const big = { tables: { jobs: Array.from({ length: 30000 }, (_, i) => ({ id: i + 1, title: 'x' })) } };
  r = await call('/admin/restore', big, K);
  ok('ما يتجاوز حد الكتابات يُرفض بلا تغيير', r.st === 400 && n('SELECT COUNT(*) n FROM jobs') === 5, r);
}
// ===== الحساب، المصادر، البوت =====
{
  const { D, call, user, n } = await make();
  user('tg55@telegram.user', 'tok');
  D.run(`INSERT INTO tg_links(tg_id,email,at) VALUES('55','tg55@telegram.user',1)`); D.run(`INSERT INTO bot_apps(tg_id,apps,upd) VALUES('55','{}',1),('77','{}',1)`); D.run(`INSERT INTO bot_subs(tg_id,name) VALUES('55','U'),('77','V')`);
  await call('/account/delete', { confirm: 'delete' }, { Authorization: 'Bearer tok' });
  ok('حذف الحساب يحذف ربط تيليغرام فقط له', n('SELECT COUNT(*) n FROM tg_links') === 0 && n('SELECT COUNT(*) n FROM bot_apps') === 1 && n('SELECT COUNT(*) n FROM bot_subs') === 1);
  ok('اسم قناة أخرى لا يظهر', D.jobRow({ id: 9, url: 'https://t.me/other/5', src: 'وظائف سوريا الحرة' }).src === '📡 تيليغرام');
  ok('رابط المصدر يظهر كاسم موقع', D.jobRow({ id: 9, url: 'https://www.job.sy/x', src: 'https://www.job.sy/index.php' }).src === 'job.sy');
  sent = []; D.botMessage = async () => { throw new Error('test-crash'); };
  const h = { 'X-Telegram-Bot-Api-Secret-Token': await D.tgSecret() };
  const r = await call('/tg/webhook', { message: { chat: { id: 5, type: 'private' }, from: { id: 5 }, text: 'x' } }, h);
  ok('خطأ البوت يُسجَّل ويُردّ على المستخدم', r.st === 200 && n(`SELECT COUNT(*) n FROM client_reports WHERE msg LIKE '%test-crash%'`) === 1 && sent.some(x => x.b.chat_id === 5), sent);
}
// ===== إعادة فحص القديم =====
{
  const { D, n } = await make();
  const add = (id, title, text, hidden, mod, edited) => D.run(`INSERT INTO jobs(id,k1,k2,url,title,text,created,hidden,mod,edited_at,kind) VALUES(?,?,?,?,?,?,?,?,?,?,'job')`, id, 'k' + id, 'm' + id, 'u' + id, title, text, Date.now(), hidden, mod, edited || 0);
  add(1, 'فني قياس', 'مطلوب فني قياس لتركيب أجهزة ضغط 10 بار في حلب لدى شركة هندسية بدوام كامل', 6, 2);
  add(2, 'نادل', 'مطلوب نادل للعمل في بار فندق بدمشق بدوام كامل وراتب جيد', 6, 2);
  add(3, 'بارمان', 'مطلوب بارمان للعمل في مطعم بدمشق بدوام كامل', 6, 2);
  add(4, 'سائق', 'مطلوب سائق ومقياس ضغط 10 بار رفضه الأدمن يدويا للعمل في حلب', 6, 2);
  D.run(`INSERT INTO chan_review(job_id,state,contact,at) VALUES(4,2,'',1)`);
  add(5, '6. على السائق أن يلتزم قواعد الأمن', '6. على السائق أن يلتزم قواعد الأمن\nمطلوب سائق شاحنة في حماة بخبرة سنتين للعمل مع منظمة', 0, 0);
  add(6, '7. يشترط عنوان عدّله الأدمن', '7. يشترط كذا\nمطلوب محاسب في حلب', 0, 0, 5);
  D.ingest({ jobs: [], posts: [], items: [] });
  const h = id => D.one(`SELECT hidden, title FROM jobs WHERE id=?`, id);
  ok('إفراج عن المحجوب خطأً', h(1).hidden === 0, h(1));
  ok('المشكوك يصل للمراجعة', h(2).hidden === 5 && n('SELECT COUNT(*) n FROM chan_review WHERE job_id=2 AND state=0') === 1, h(2));
  ok('المحجوب فعلاً يبقى', h(3).hidden === 6);
  ok('رفضك اليدوي يبقى', h(4).hidden === 6);
  ok('العنوان القديم يُصلح', h(5).title.includes('سائق شاحنة'), h(5));
  ok('عنوان عدّلته أنت لا يُمس', h(6).title.startsWith('7. يشترط'), h(6));
}
// ===== 4.2.7: النسخة إلى المحادثة الخاصة + إيقاف المكتبة =====
{
  const { D, call, n } = await make();
  const old = globalThis.fetch; let type = 'private', docs = 0;
  globalThis.fetch = async (u, o) => { const m = String(u).split('/').pop(); if (m === 'getChat') return new Response(JSON.stringify({ ok: true, result: { type } })); if (m === 'sendDocument') { docs++; return new Response(JSON.stringify({ ok: true, result: { document: { file_size: o.body.get('document').size } } })); } return old(u, o); };
  const send = async (txt, h) => (await D.fetch(new Request('https://x/admin/backup/send?name=b.enc', { method: 'POST', body: txt, headers: h || K }))).status;
  const enc = 'Salted__' + 'x'.repeat(500);
  ok('إرسال النسخة يحتاج المفتاح', await send(enc, {}) === 401 && !docs);
  ok('ملف غير مشفّر لا يُرسل', await send('{"tables":' + 'x'.repeat(100)) === 400 && !docs);
  type = 'supergroup'; ok('لا تُرسل إلى مجموعة', await send(enc) === 409 && !docs);
  type = 'private'; ok('تُرسل إلى المحادثة الخاصة', await send(enc) === 200 && docs === 1);
  globalThis.fetch = old;
  const src = async () => (await call('/sources', undefined, K)).j.sources;
  const cfg = async () => (await call('/tg/libtodo?mode=cfg', undefined, K)).j.cfg;
  D.run(`UPDATE sources SET enabled=1, pending=0 WHERE kind='tgbot'`); const bots = n(`SELECT COUNT(*) n FROM sources WHERE kind='tgbot'`);
  const s1 = await src();
  ok('المكتبة متوقفة افتراضياً والوظائف مستمرة', bots > 0 && !s1.some(x => x.kind === 'tgbot') && s1.length > 5 && (await cfg()).paused === 1, s1.length);
  ok('لا بحث تلقائي عن ملفات', (await call('/tg/libsearch?n=2', undefined, K)).j.auto.length === 0);
  let shown; D.botShow = async (c, m, t, kb) => { shown = { t, kb }; };
  await D.botPanel(1, 1, 'lg:pause', { owner: false }, 1); ok('غير المالك لا يشغّلها', D.libPaused());
  await D.botPanel(1, 1, 'lg:pause', { owner: true }, 1); ok('المالك يشغّلها بزر', !D.libPaused() && (await src()).some(x => x.kind === 'tgbot'));
  await D.botPanel(1, 1, 'lb', { owner: true }, 1); ok('لوحة المكتبة تعرض الحالة', shown.t.includes('الجلب التلقائي يعمل'));
  await call('/client/ev', { k: 'flt', v: 'open,gov,evil' });
  ok('إحصاء الفلتر', n(`SELECT COUNT(*) n FROM ev WHERE k='flt'`) === 2);
}
// ===== 4.3: الدعوات، مصدر التثبيت، المنشور اليومي =====
{
  const { D, call, user, n } = await make();
  const get = async (p, h) => { const r = await D.fetch(new Request('https://x' + p, { headers: h || {} })); return { st: r.status, loc: r.headers.get('location') || '', t: r.status === 200 ? await r.text() : '' }; };
  D.relLatest = async () => ({ tag: 'v9', url: 'https://gh/x.apk', size: 1e6 });
  user('u@x', 'tok');
  ok('الدعوة تحتاج حساباً', (await call('/invite', {})).st === 401);
  const inv = (await call('/invite', {}, { Authorization: 'Bearer tok' })).j;
  ok('رابط دعوة ثابت للمستخدم', /\/i\/[a-z0-9]{6}$/.test(inv.link) && (await call('/invite', {}, { Authorization: 'Bearer tok' })).j.code === inv.code, inv);
  ok('رابط الدعوة يفتح صفحة التحميل برمزه', (await get('/i/' + inv.code)).loc.endsWith('/download?from=friend&ref=' + inv.code));
  ok('رمز وهمي لا يُمرَّر', !(await get('/i/zzzzzz')).loc.includes('ref='));
  const pg = (await get('/download?from=friend&ref=' + inv.code)).t;
  ok('صفحة التحميل تحمل الرمز للتنزيل والفتح', pg.includes(`/apk?from=friend&ref=${inv.code}`) && pg.includes(`intent://i/friend/${inv.code}#`));
  const ip = x => ({ 'CF-Connecting-IP': x });
  await get(`/apk?from=friend&ref=${inv.code}`, ip('1.1.1.1'));
  await call('/client/ping', { installId: 'phone-aaaa' }, ip('1.1.1.1'));
  const via = id => D.one(`SELECT via, via_how FROM installs WHERE install_id=?`, id) || {};
  ok('تثبيت من التنزيل نفسه يُنسب للدعوة (تقديري)', via('phone-aaaa').via === 'friend' && via('phone-aaaa').via_how === 'auto' && n('SELECT COUNT(*) n FROM inv_use') === 1, via('phone-aaaa'));
  await call('/client/ping', { installId: 'phone-aaaa', src: 'friend', ref: inv.code }, ip('1.1.1.1'));
  ok('التأكيد لا يعدّه مرتين', via('phone-aaaa').via_how === 'link' && n('SELECT COUNT(*) n FROM inv_use') === 1 && D.evSumSub('inst_src', 'friend', 1) === 1);
  await call('/client/ping', { installId: 'phone-bbbb' }, ip('2.2.2.2'));
  ok('بلا تنزيل معروف ← غير معروف', !via('phone-bbbb').via);
  await get('/apk?from=wa', ip('3.3.3.3')); await get('/apk?from=fb', ip('3.3.3.3'));
  await call('/client/ping', { installId: 'phone-cccc' }, ip('3.3.3.3'));
  ok('مصدران من شبكة واحدة ← لا تخمين', !via('phone-cccc').via);
  D.run(`UPDATE installs SET first_seen=1 WHERE install_id='phone-bbbb'`);
  await call('/client/ping', { installId: 'phone-bbbb', src: 'friend', ref: inv.code }, ip('2.2.2.2'));
  ok('مستخدم قديم لا يُحسب مدعواً', n('SELECT COUNT(*) n FROM inv_use') === 1);
  ok('لا نحفظ عنوان الشبكة', !JSON.stringify(D.q('SELECT * FROM dl_ref')).includes('1.1.1.1'));
  const hook = async (id, text) => { await D.botMessage({ chat: { id, type: 'private' }, from: { id, first_name: 'S' }, text }); };
  await hook(71, '/start i_' + inv.code); await hook(71, '/start i_' + inv.code);
  ok('دعوة عبر البوت تُحسب مرة', n(`SELECT COUNT(*) n FROM inv_use WHERE who='tg:71'`) === 1 && D.one(`SELECT src FROM bot_subs WHERE tg_id='71'`).src === 'friend');
  let shown; const bs = D.botShow; D.botShow = async (c, m, t, kb) => { shown = { t, kb }; };
  await D.subCallback({ id: '1', from: { id: 72, first_name: 'Z' }, message: { chat: { id: 72 }, message_id: 1 } }, 'u:inv');
  const c2 = D.one(`SELECT code FROM invites WHERE owner='tg:72'`).code;
  ok('زر الدعوة في البوت', shown.t.includes('/i/' + c2));
  D.run(`DELETE FROM bot_subs WHERE tg_id='72'`); D.botShow = bs; await hook(72, '/start i_' + c2);
  ok('لا يدعو نفسه', n(`SELECT COUNT(*) n FROM inv_use WHERE who='tg:72'`) === 0);
  ok('لوحة الدعوات', D.inviteText(30).includes('دعوة صديق: 1') && D.inviteText(30).includes('انضموا: 2') && D.inviteText(30).includes('1. U: 2'), D.inviteText(30));
  // المنشور اليومي
  const G = ['damascus', 'aleppo', 'homs', 'hama', 'latakia'];
  for (let i = 1; i <= 12; i++) D.run(`INSERT INTO jobs(id,k1,k2,url,title,org,text,specs,govs,apply,created,hidden,kind,doubt,untitled) VALUES(?,?,?,?,?,?,?,?,?,'x@y.z',?,0,'job',?,0)`, i, 'p' + i, 'q' + i, 'u' + i, i === 12 ? 'محتال' : 'محاسب فرع ' + i, 'شركة ' + i, 'مطلوب محاسب', 'finance', G[i % 5], Date.now() - i * 1000, i === 12 ? 1 : 0);
  sent = []; ok('المنشور يُرسل', await D.postDaily(true) === 'sent');
  const msg = sent.find(x => x.m === 'sendMessage').b, c = D.postCfg();
  ok('5 فرص بروابط واتساب ورابط التطبيق', c.ids.length === 5 && !c.ids.includes(12) && (msg.text.match(/\?c=wa/g) || []).length === 5 && msg.text.includes('/d/wa'), msg.text);
  const first = [...c.ids]; await D.botPanel(1, 5, 'pd:re', { owner: 1 }, 1);
  ok('«فرص أخرى» لا تكرر', !D.postCfg().ids.some(x => first.includes(x)));
  const real = Date.now; Date.now = () => real() - (new Date(real()).getUTCHours() - 7) * 3600e3; D.postSave({ ...D.postCfg(), day: '', used: [] });
  const a1 = await D.postDaily(false), a2 = await D.postDaily(false); Date.now = () => real() - (new Date(real()).getUTCHours() - 2) * 3600e3; D.postSave({ ...D.postCfg(), day: '' }); const a3 = await D.postDaily(false); Date.now = real;
  ok('مرة واحدة صباحاً وليس ليلاً', a1 === 'sent' && a2 === null && a3 === null, [a1, a2, a3]);
  const fb = (await get('/today/share?c=fb')).t, td = (await get('/today?c=fb')).t;
  ok('نص فيسبوك برابط واحد', (fb.match(/workers\.dev/g) || []).length === 1 && fb.includes('/today?c=fb') && (td.match(/class="c" href="\/j\//g) || []).length === D.postCfg().ids.length);
  await D.botPanel(1, 5, 'pd:ok', { owner: 1 }, 1); await D.botPanel(1, 5, 'pd:ok', { owner: 1 }, 1);
  ok('«نشرته» يُحسب مرة في اليوم', D.evSumSub('pd', 'posted', 1) === 1);
  D.run(`INSERT INTO sources(kind,value,enabled) VALUES('web','https://www.bayt.com/en/syria/jobs/',1)`); D.run(`DELETE FROM meta WHERE k='bayt_off'`); await D.cronTick();
  ok('Bayt متوقف', D.one(`SELECT enabled FROM sources WHERE value LIKE '%bayt%'`).enabled === 0);
  await call('/account/delete', { confirm: 'delete' }, { Authorization: 'Bearer tok' });
  ok('حذف الحساب يحذف دعواته', n(`SELECT COUNT(*) n FROM invites WHERE owner='u@x'`) === 0);
}
if (bad) { console.log(`\n${bad} حالة فشلت`); process.exit(1); }
console.log('\nاختبارات الخادم كلها ناجحة');
process.exit(0);
