// خادم «وظيفتي» على Cloudflare Workers + Durable Object (قاعدة SQLite مجانية).
// الدخول بحساب Google فقط. أدوار: admin / user.
import { AsyncLocalStorage } from 'node:async_hooks';
import { titleSpecs, bodySpecs, classify, dupKeys, LABELS, jobScore, tenderInfo, learnInfo, SPECS, norm, moderate, formalOrg, cleanPromo, crossKeys, findTitle, isLabelTitle, sigCands, sigNorm, strongSignals, badTitle } from './classify.js';
import { PRIVACY, TERMS } from './pages.js';
import { analyzeCV, diffProfiles, cvPrep, cvScore } from './cv.js';

const VERSION = '4.3';
// 4.0.3: وسم القراءات لكل طلب على حدة (كان متغيراً واحداً يختلط بين الطلبات المتزامنة)
const ALS = new AsyncLocalStorage();
const sigOf = str => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + '.' + str.length; };
const DEFAULT_FLAGS = {
  tenders: true,        // قسم المناقصات
  cv_match: true,       // السيرة الذاتية ونسبة التطابق
  suggest_source: true, // اقتراح المصادر
  share_job: true,      // مشاركة الفرص
  guest_mode: true,     // التصفح كضيف
  learn_tab: true,      // قسم التعلّم والمراجع (2.6)
  bot_assist: true,     // 4.2: «مساعد التقديم» في البوت (اختياري لكل مشترك): أفضل فرص اليوم + طلباتي + التذكيرات
};
const GUEST_JOBS = 10;      // الزائر يرى أحدث 10 وظائف
const GUEST_TENDERS = 2;    // وأحدث مناقصتين
const SITE = 'https://wazifati.eng-feras8585.workers.dev';
const RELEASE = SITE + '/download';
const GH_LATEST = 'https://api.github.com/repos/makanona-team/wazifati/releases/latest';
const DEV_NAME = 'م. فراس', DEV_PHONE = '0996265003', DEV_WA = '963996265003';
/** 4.2: دمج «طلباتي»: الأحدث (u) يفوز لكل فرصة؛ onlyBot ← فقط ما سُجّل من البوت (b:1) */
function appsMerge(base, other, onlyBot) {
  for (const [k, o] of Object.entries(other || {})) {
    if (!o || (onlyBot && !o.b)) continue;
    if (!base[k] || (+o.u || 0) > (+base[k].u || 0)) base[k] = o;
  }
  return base;
}
function cmpVer(a, b) {
  const x = String(a).split(/\D+/), y = String(b).split(/\D+/);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const p = +x[i] || 0, q = +y[i] || 0; if (p !== q) return p < q ? -1 : 1; }
  return 0;
}
const FAIL_DAYS = 3;
const DAY = 864e5;

// مهارات مرشّحة لدليل التعلّم (المرادفات للمطابقة؛ الأدمن يعدّلها ويضيف الروابط من التطبيق)
const SEED_SKILLS = [
  ['excel', 'إكسل', 'Excel', 'مكتبية', ['excel', 'اكسل', 'pivot', 'vlookup', 'microsoft excel']],
  ['english', 'اللغة الإنجليزية', 'English', 'لغات', ['english', 'انجليزي', 'اللغه الانجليزيه', 'ielts', 'toefl']],
  ['office', 'أوفيس (وورد وباوربوينت)', 'MS Office', 'مكتبية', ['microsoft office', 'ms office', 'ms word', 'microsoft word', 'powerpoint', 'اوفيس']],
  ['reports', 'كتابة التقارير', 'Report writing', 'مكتبية', ['report writing', 'كتابه التقارير', 'كتابه تقارير', 'technical writing', 'minutes of meeting']],
  ['meal', 'المتابعة والتقييم MEAL', 'MEAL', 'منظمات', ['meal', 'm&e', 'monitoring and evaluation', 'monitoring & evaluation', 'المتابعه والتقييم', 'الرصد والتقييم']],
  ['pm', 'إدارة المشاريع', 'Project management', 'إدارة', ['project management', 'pmp', 'pm4ngos', 'prince2', 'ادارة المشاريع', 'ادارة المشروع']],
  ['proposals', 'كتابة المقترحات والمنح', 'Proposal writing', 'منظمات', ['proposal writing', 'grant writing', 'concept note', 'كتابه المقترحات', 'كتابه مقترحات', 'funding proposals']],
  ['kobo', 'جمع البيانات KoBoToolbox', 'KoBoToolbox', 'منظمات', ['kobo', 'kobotoolbox', 'odk', 'commcare', 'mobile data collection', 'جمع البيانات']],
  ['protection', 'الحماية وPSEA', 'Safeguarding & PSEA', 'منظمات', ['psea', 'safeguarding', 'child protection', 'gbv', 'protection officer', 'حمايه الطفل']],
  ['procurement', 'المشتريات واللوجستيات', 'Procurement & logistics', 'منظمات', ['procurement', 'logistics', 'supply chain', 'المشتريات', 'اللوجستيات', 'لوجستيك', 'سلسله الامداد']],
  ['autocad', 'أوتوكاد', 'AutoCAD', 'هندسة', ['autocad', 'اوتوكاد', 'cad', 'civil 3d', 'civil3d']],
  ['primavera', 'بريمافيرا / MS Project', 'Primavera / MS Project', 'هندسة', ['primavera', 'ms project', 'microsoft project', 'p6', 'بريمافيرا']],
  ['revit', 'ريفيت والتصميم الإنشائي', 'Revit / structural design', 'هندسة', ['revit', 'staad', 'etabs', 'sap2000', 'sketchup', '3ds max']],
  ['maintenance', 'الصيانة والتشغيل', 'Maintenance', 'هندسة', ['maintenance', 'preventive maintenance', 'cmms', 'plc', 'scada', 'الصيانه']],
  ['hse', 'السلامة المهنية HSE', 'HSE', 'هندسة', ['hse', 'ehs', 'osha', 'nebosh', 'iosh', 'health and safety', 'السلامه المهنيه', 'الصحه والسلامه']],
  ['accounting', 'المحاسبة', 'Accounting', 'مالية', ['accounting', 'quickbooks', 'bookkeeping', 'erp', 'sap', 'odoo', 'tally', 'المحاسبه']],
  ['finance', 'الإدارة المالية والموازنات', 'Financial management', 'مالية', ['financial management', 'budgeting', 'financial reporting', 'donor regulations', 'الاداره الماليه', 'الموازنات']],
  ['data', 'تحليل البيانات (Power BI / SQL)', 'Data analysis', 'بيانات', ['power bi', 'powerbi', 'tableau', 'data analysis', 'sql', 'spss', 'stata', 'تحليل البيانات']],
  ['gis', 'نظم المعلومات الجغرافية GIS', 'GIS', 'بيانات', ['gis', 'arcgis', 'qgis', 'remote sensing', 'نظم المعلومات الجغرافيه']],
  ['design', 'التصميم الجرافيكي', 'Graphic design', 'تصميم وتسويق', ['photoshop', 'illustrator', 'canva', 'indesign', 'graphic design', 'premiere', 'after effects', 'فوتوشوب']],
  ['marketing', 'التسويق الرقمي', 'Digital marketing', 'تصميم وتسويق', ['digital marketing', 'social media', 'seo', 'content creation', 'media buying', 'التسويق الالكتروني', 'التسويق الرقمي']],
  ['hr', 'الموارد البشرية', 'Human resources', 'إدارة', ['human resources', 'hr', 'recruitment', 'payroll', 'الموارد البشريه']],
  ['programming', 'البرمجة', 'Programming', 'برمجة', ['python', 'javascript', 'java', 'php', 'react', 'web development', 'flutter', 'برمجه']],
  ['training', 'التدريب والتدريس', 'Training & teaching', 'مهارات', ['training of trainers', 'tot', 'curriculum', 'lesson planning', 'teaching', 'تدريب المدربين', 'المناهج']],
  ['soft', 'مهارات التواصل والتفاوض', 'Communication & negotiation', 'مهارات', ['communication skills', 'negotiation', 'presentation skills', 'public speaking', 'مهارات التواصل', 'التفاوض']],
];
const nrm = (s) => String(s || '').toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي');
const aliasHit = (text, al) => {
  const a = nrm(al).trim();
  if (!a) return false;
  if (/^[a-z0-9 .+#&-]+$/.test(a)) return new RegExp('(^|[^a-z0-9])' + a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(text);
  return text.includes(a);
};

const KEEP_DAYS = 60;
const FIRST_DAYS = 30;
const JOBISH = /(وظيف|شاغر|توظيف|فرصه عمل|فرص عمل|مطلوب|تعلن|يعلن|vacanc|job|hiring|position|recruit|للتقديم|التقديم|السيره الذاتيه|\bcv\b|مناقصه|عرض سعر)/i;
const MAX_TEXT = 3500;
const LEARN_EN = { admin: 'HR management', finance: 'accounting', logistics: 'supply chain logistics', meal: 'monitoring and evaluation', protection: 'case management protection', health: 'public health', wash: 'WASH water sanitation', livelihoods: 'agriculture', education: 'teaching', engineering: 'engineering', oil: 'petroleum engineering', it: 'programming', management: 'project management', media: 'journalism', legal: 'law', drivers: 'driving', sales: 'marketing', training: 'training' };
// يزيل أنصاف الرموز التعبيرية المقطوعة (القص بـslice قد يشطر الرمز فيرفض تيليغرام النص: «must be encoded in UTF-8»)
const wellFormed = (x) => typeof x !== 'string' ? x : (x.toWellFormed ? x.toWellFormed() : x.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD')).replace(/\uFFFD/g, '');
const tgJson = (body) => JSON.stringify(body, (k, v) => wellFormed(v));
const FIRST_ADMIN = 'eng.feras8585@gmail.com';

const SEED_SOURCES = [
  ['tg', 'kafaatsyria', 'كفاءات'],
  ['tg', 'syrianpower', 'Syrian Power'],
  ['tg', 'KhotwaInsideSyria', 'خطوة سوريا'],
  ['tg', 'JobsvacanciesinSyriaandTurkey', 'وظائف سوريا وتركيا'],
  ['tg', 'syrjob', 'فرص عمل للسوريين'],
  ['reliefweb', 'Syria', 'ReliefWeb'],
  ['site', 'https://www.nsjobs.net/', 'North Syria Jobs'],
  ['site', 'https://sams-usa.net/careers/', 'SAMS'],
  ['site', 'https://untalent.org/jobs/in-anything/contract-all/syria', 'UN Talent'],
];

// مصادر تعلّم افتراضية (2.7). الأسماء غير مجرّبة من بيئة التطوير: أي مصدر يفشل 3 أيام يُعطَّل تلقائياً.
const SEED_LEARN = [
  ['tg', 'learningforchanges', 'التعلم من أجل التغيير (شهادات Coursera/edX)'],
  ['tg', 'edlibrecom', 'التعلم الحر EDLibre'],
  ['tg', 'Programmer_of_the_Arab_world', 'مبرمجين الوطن العربي'],
  ['rss', 'https://www.freecodecamp.org/news/rss/', 'freeCodeCamp'],
  ['rss', 'https://reliefweb.int/training/rss.xml', 'ReliefWeb Training'],
];

// بوتات مكتبات تعليمية (2.8) تُفهرس بحساب القراءة الخاص
const SEED_BOTS = [
  ['tgbot', 'Binaa1alkodrat2protection_bot', 'مكتبة بناء القدرات'],
  ['tgbot', 'TakeyourpartsyBot', 'روبوت حقك تاخد دورك'],
];

// قاموس الحلول الأولي: [نمط (أجزاء يفصلها |)، العنوان، السبب، الحل، رسالة للمستخدم (اختياري)، يحتاج إصلاح كود؟]
const SEED_KB = [
  ['NoClassDefFoundError|ClassNotFoundException', 'ملف ناقص بعد تحديث التطبيق',
    'تحدّث التطبيق بينما النسخة القديمة ما زالت تعمل في الذاكرة، فبحثت عن ملف تغيّر من تحتها. يُسجَّل برقم النسخة الجديدة.',
    'لا يحتاج كوداً: يغلق المستخدم التطبيق تماماً ثم يفتحه. إن تكرر بعد إعادة الفتح فهي مشكلة حقيقية في البناء.',
    'يبدو أن التطبيق تحدّث للتو أثناء عمله. أغلقه تماماً ثم افتحه من جديد وكل شيء سيعمل.', 0],
  ['not attached to window manager', 'إغلاق نافذة بعد إعادة إنشاء الشاشة',
    'نافذة (مثل شريط تنزيل التحديث) حاولت أن تُغلق بعد تدوير الشاشة أو الخروج والعودة.',
    'أُصلح في 2.9 (safeDismiss). إن ظهر في نسخة أحدث فهناك نافذة أخرى تحتاج نفس الإصلاح.', '', 1],
  ['NoCredentialException|no credentials available|No credentials', 'لا يوجد حساب غوغل على الهاتف',
    'الهاتف ليس عليه حساب Google مضاف، أو خدمات Google معطّلة.',
    'يضيف المستخدم حساب Google من إعدادات الهاتف ← الحسابات، ثم يعيد المحاولة.',
    'لا يوجد حساب Google على هاتفك. أضفه من إعدادات الهاتف ← الحسابات ثم حاول الدخول مجدداً، أو تابع كزائر.', 0],
  ['GetCredentialCancellationException|cancelled|canceled', 'المستخدم ألغى نافذة الدخول', 'أُغلقت نافذة اختيار الحساب قبل الإكمال.', 'لا شيء؛ ليس خطأ.', '', 0],
  ['UnknownHostException|SocketTimeoutException|ConnectException|SSLHandshake|timeout', 'مشكلة اتصال بالإنترنت',
    'الإنترنت ضعيف أو مقطوع، أو حجب مؤقت للخادم.', 'لا يحتاج كوداً عادةً؛ إن تكرر عند كثيرين في نفس الوقت فافحص السيرفر.',
    'يبدو أن الاتصال بالإنترنت ضعيف. تحقق من الشبكة ثم أعد المحاولة.', 0],
  ['OutOfMemoryError', 'نفاد الذاكرة', 'الهاتف ضعيف الذاكرة أو صورة/ملف كبير جداً.', 'يحتاج تقليل حجم الصور أو القوائم في الكود.', 'أغلق بعض التطبيقات المفتوحة ثم أعد فتح وظيفتي.', 1],
  ['DeadObjectException|TransactionTooLargeException', 'خطأ من نظام أندرويد', 'خدمة في النظام توقفت أو بيانات كبيرة جداً بين الشاشات.', 'غالباً عابر؛ إن تكرر كثيراً نراجع حجم البيانات المحفوظة في الشاشة.', '', 1],
];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,X-Key,Authorization',
};
const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS } });
// 4.3: أسماء مصادر الزيارات والتثبيت
const SRC_NAMES = { ch: 'القناة', chp: 'منشورات القناة', bot: 'البوت', direct: 'مباشر', job: 'صفحات الفرص', qr: 'QR', app: 'التطبيق', wa: 'واتساب', fb: 'فيسبوك', tg: 'مجموعات تيليغرام', friend: 'دعوة صديق', share: 'مشاركة', lib: 'المكتبة', home: 'الموقع', status: 'حالة واتساب', video: 'الفيديو' };

class HttpErr extends Error { constructor(st, m) { super(m); this.st = st; } }

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const stub = env.DB.get(env.DB.idFromName('main'));
    // 4.0.6: قائمة الزوار (بلا تسجيل دخول) تُخزَّن دقيقتين خارج قاعدة البيانات — لا قراءات لكل زائر
    const u = new URL(req.url);
    // 4.0.11: ملفات الإعلانات /m/<id> تُخزَّن يوماً في ذاكرة Cloudflare
    if (req.method === 'GET' && /^\/m\/\d+$/.test(u.pathname) && typeof caches !== 'undefined') {
      const key = new Request(u.toString());
      try { const hit = await caches.default.match(key); if (hit) return hit; } catch (_) { /* */ }
      const res = await stub.fetch(req);
      if (res.status === 200) { try { await caches.default.put(key, res.clone()); } catch (_) { /* */ } }
      return res;
    }
    if (req.method === 'GET' && u.pathname === '/jobs' && !u.searchParams.get('id') && !req.headers.get('Authorization') && req.headers.get('X-App-Ver') && typeof caches !== 'undefined') {
      const key = new Request('https://cache.wazifati/jobs?' + u.searchParams.toString());
      try { const hit = await caches.default.match(key); if (hit) return hit; } catch (_) { /* */ }
      const res = await stub.fetch(req);
      if (res.status === 200) {
        const body = await res.arrayBuffer();
        const out = new Response(body, { status: 200, headers: { ...Object.fromEntries(res.headers), 'Cache-Control': 'public, max-age=120' } });
        try { await caches.default.put(key, out.clone()); } catch (_) { /* */ }
        return out;
      }
      return res;
    }
    return stub.fetch(req);
  },
  // 4.0.7: منبّه Cloudflare كل 10 دقائق
  async scheduled(event, env, ctx) {
    const stub = env.DB.get(env.DB.idFromName('main'));
    ctx.waitUntil(stub.fetch('https://do/cron/tick', { method: 'POST', headers: { 'X-Key': env.INGEST_KEY || '', 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {}));
  },
};

/** مفتاح موحّد لكشف تكرار المصادر بأي صيغة كُتبت. */
export function sourceKey(kind, value) {
  let v = String(value || '').trim();
  let m;
  if (kind === 'tg' || (m = v.match(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?([A-Za-z0-9_]{4,})/i)) || (m = v.match(/^@([A-Za-z][A-Za-z0-9_]{3,})$/))) {
    if (m) v = m[1];
    return 'tg:' + v.replace(/^@/, '').toLowerCase();
  }
  if (kind === 'reliefweb') return 'rw:' + v.toLowerCase();
  return 'url:' + v.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
}

export class Db {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => ALS.run({ tag: 'boot', sub: 'boot' }, () => this.init()));
  }
  /** 4.0.3: إنشاء الجداول والترحيلات مرة واحدة لكل تغيير في كودها (لا مع كل استيقاظ للخادم) */
  init() {
    const sig = Db._sig || (Db._sig = sigOf(this.init0.toString()));
    try { if ((this.one(`SELECT v FROM meta WHERE k='schema_sig'`) || {}).v === sig) return; } catch (_) { /* أول تشغيل */ }
    this.init0();
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('schema_sig',?)`, sig);
    this.evAdd('boot_full');
  }

  // 3.9.4: عدّاد القراءات (Cloudflare يحسب الصفوف المقروءة؛ الحد المجاني 5 ملايين يومياً للحساب)
  rr(c) {
    const n = (c && c.rowsRead) || 0, w = (c && c.rowsWritten) || 0; if (!n && !w) return;
    const st = ALS.getStore(); const t = (st && st.tag) || this._tag || 'other'; const sb = (st && st.sub) || t;
    if (n) { this._rmap = this._rmap || {}; this._rmap[t] = (this._rmap[t] || 0) + n; this._smap = this._smap || {}; this._smap[sb] = (this._smap[sb] || 0) + n; }
    // 4.1.3: عدّاد الكتابات (الحد المجاني 100 ألف يومياً) حسب الجزء والعملية
    if (w) { this._wmap = this._wmap || {}; this._wmap[t] = (this._wmap[t] || 0) + w; this._wsmap = this._wsmap || {}; this._wsmap[sb] = (this._wsmap[sb] || 0) + w; }
  }
  q(query, ...b) { const c = this.sql.exec(query, ...b); const r = c.toArray(); this.rr(c); return r; }
  one(query, ...b) { return this.q(query, ...b)[0]; }
  run(query, ...b) { const c = this.sql.exec(query, ...b); this.rr(c); }
  tryRun(query) { try { this.sql.exec(query); } catch (e) { /* العمود موجود */ } }

  init0() {
    this.run(`CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, k1 TEXT, k2 TEXT, url TEXT, title TEXT, org TEXT,
      specs TEXT, govs TEXT, sector TEXT, deadline TEXT, posted INTEGER, created INTEGER,
      src TEXT, srcs TEXT, apply TEXT, text TEXT, shared_by TEXT)`);
    this.tryRun(`ALTER TABLE jobs ADD COLUMN updated INTEGER DEFAULT 0`);
    for (const col of ['title_orig TEXT', 'org_orig TEXT', 'edited_by TEXT', 'edit_via TEXT', 'edited_at INTEGER DEFAULT 0', 'edit_reviewed INTEGER DEFAULT 1']) this.tryRun(`ALTER TABLE jobs ADD COLUMN ${col}`);
    for (const col of ['image TEXT', 'doubt INTEGER DEFAULT 0', 'hidden INTEGER DEFAULT 0', 'flag_ok INTEGER DEFAULT 0', "kind TEXT DEFAULT 'job'", 'tcat TEXT', 'bond TEXT']) this.tryRun(`ALTER TABLE jobs ADD COLUMN ${col}`);
    // 3.9: فلتر المحتوى (hidden=5 بانتظار مراجعة الفلتر، 6 محجوب بالفلتر)، الوسوم، المصدر، نص البحث
    for (const col of ['mod INTEGER DEFAULT 0', 'mod_why TEXT', 'flags TEXT', 'sid INTEGER', 'hay TEXT', 'unhid INTEGER DEFAULT 0', 'untitled INTEGER DEFAULT 0']) this.tryRun(`ALTER TABLE jobs ADD COLUMN ${col}`);
    this.run(`CREATE TABLE IF NOT EXISTS flags (job_id INTEGER, email TEXT, created INTEGER, PRIMARY KEY(job_id, email))`);
    // 3.9.9: مفاتيح تكرار عابرة للغة (رابط تقديم، رقم مرجعي، جهة+موعد+محافظة)
    this.run(`CREATE TABLE IF NOT EXISTS job_keys (k TEXT, job_id INTEGER, at INTEGER, PRIMARY KEY(k, job_id))`);
    this.run(`CREATE INDEX IF NOT EXISTS jobs_k1 ON jobs(k1)`);
    this.run(`CREATE INDEX IF NOT EXISTS jobs_k2 ON jobs(k2)`);
    this.run(`CREATE INDEX IF NOT EXISTS jobs_url ON jobs(url)`);
    this.run(`CREATE INDEX IF NOT EXISTS jobs_created ON jobs(created)`);
    this.run(`CREATE INDEX IF NOT EXISTS jobs_updated ON jobs(updated)`);
    // 3.9.2: فهارس جزئية حتى لا تُقرأ الجداول كاملة في كل دفعة (حد القراءة اليومي في Cloudflare)
    this.tryRun(`CREATE INDEX IF NOT EXISTS jobs_hay_null ON jobs(id) WHERE hay IS NULL`);
    this.run(`CREATE TABLE IF NOT EXISTS seen (url TEXT PRIMARY KEY, at INTEGER)`);
    this.run(`CREATE TABLE IF NOT EXISTS learn (
      id INTEGER PRIMARY KEY AUTOINCREMENT, k1 TEXT, url TEXT, link TEXT, title TEXT, provider TEXT, lang TEXT,
      free INTEGER DEFAULT 0, cert INTEGER DEFAULT 0, deadline TEXT, skills TEXT, text TEXT, posted INTEGER,
      created INTEGER, src TEXT, hidden INTEGER DEFAULT 0)`);
    this.run(`CREATE INDEX IF NOT EXISTS learn_k1 ON learn(k1)`);
    // 3.8: حسابات القراءة (s1/s2 من الجلسات القديمة، b* مضافة من البوت؛ الجلسة مشفّرة)
    this.run(`CREATE TABLE IF NOT EXISTS line_freq (h TEXT PRIMARY KEY, n INTEGER, sids TEXT, first INTEGER, last INTEGER)`);   // 4.0.22: تعلّم التواقيع بالتكرار
    this.run(`CREATE TABLE IF NOT EXISTS fwd_votes (k TEXT, uid TEXT, at INTEGER, PRIMARY KEY(k, uid))`);   // 4.0.22: إجماع المستخدمين على إعلان رفضه النظام
    this.run(`CREATE TABLE IF NOT EXISTS rdr_ent (acct TEXT, key TEXT, v TEXT, at INTEGER, PRIMARY KEY(acct,key))`);
    this.run(`CREATE TABLE IF NOT EXISTS rdr (k TEXT PRIMARY KEY, phone TEXT, uid TEXT, name TEXT, uname TEXT, state TEXT, sess TEXT,
      created INTEGER, upd INTEGER, paused INTEGER DEFAULT 0, flood_until INTEGER DEFAULT 0, err TEXT, adm TEXT, warned TEXT,
      last_run INTEGER, chat TEXT, code TEXT, pass TEXT, step TEXT, cancel INTEGER DEFAULT 0)`);
    for (const col of ['ftype TEXT', 'fsize TEXT', 'howto TEXT', 'specs TEXT', 'hay TEXT', 'reports INTEGER DEFAULT 0']) this.tryRun(`ALTER TABLE learn ADD COLUMN ${col}`);
    this.run(`CREATE TABLE IF NOT EXISTS tg_secret (k TEXT PRIMARY KEY, v TEXT, at INTEGER)`);
    this.run(`CREATE TABLE IF NOT EXISTS legacy_seen (k TEXT PRIMARY KEY, ver TEXT, last INTEGER)`);
    // الدخول عبر تيليغرام (3.1): رمز لمرة واحدة ← المستخدم يضغط «ابدأ» في البوت ← جلسة
    this.run(`CREATE TABLE IF NOT EXISTS tg_login (nonce TEXT PRIMARY KEY, created INTEGER, token TEXT, name TEXT)`);
    // قاموس الحلول (3.0.3): نمط يطابق الخطأ ← السبب والحل ورسالة للمستخدم
    this.run(`CREATE TABLE IF NOT EXISTS chan_posted (job_id INTEGER PRIMARY KEY, at INTEGER, msg_id INTEGER, skip INTEGER DEFAULT 0)`);
    this.run(`CREATE TABLE IF NOT EXISTS chan_review (job_id INTEGER PRIMARY KEY, state INTEGER DEFAULT 0, contact TEXT, at INTEGER, by TEXT)`);
    // 4.0.9: النص الأصلي قبل التنظيف (لطلبات المراجعة والمناقصات فقط)
    this.run(`CREATE TABLE IF NOT EXISTS job_raw (job_id INTEGER PRIMARY KEY, raw TEXT, at INTEGER)`);
    this.tryRun(`ALTER TABLE chan_review ADD COLUMN edited INTEGER DEFAULT 0`);
    // 4.0.12: إعادة ترقيم 3.10.x ← 4.0.x (الحد الأدنى للإصدار إن كان مضبوطاً على 3.10.x)
    this.tryRun(`UPDATE meta SET v='4.0'||substr(v,5) WHERE k='min_ver' AND v LIKE '3.10%'`);
    this.tryRun(`ALTER TABLE jobs ADD COLUMN media TEXT`);   // 4.0.11: {imgs:[..], doc:{name,size}, src, fid, kind, tries}
    this.tryRun(`CREATE INDEX IF NOT EXISTS jobs_media_todo ON jobs(id) WHERE media IS NOT NULL AND media NOT LIKE '%"fid"%'`);
    this.tryRun(`ALTER TABLE sources ADD COLUMN okn INTEGER DEFAULT 0`);
    for (const col of ['hl INTEGER DEFAULT 0', 'ed INTEGER DEFAULT 0', 'views INTEGER DEFAULT 0', "kind TEXT DEFAULT 'job'", 'okey TEXT']) this.tryRun(`ALTER TABLE chan_posted ADD COLUMN ${col}`);
    this.run(`CREATE TABLE IF NOT EXISTS chan_msgs (msg_id INTEGER PRIMARY KEY, at INTEGER, kind TEXT)`);
    this.run(`CREATE TABLE IF NOT EXISTS bot_subs (tg_id TEXT PRIMARY KEY, name TEXT, uname TEXT, specs TEXT, govs TEXT, tenders INTEGER DEFAULT 0, mode TEXT DEFAULT 'instant',
      src TEXT, created INTEGER, upd INTEGER, upd_done INTEGER DEFAULT 0, active INTEGER DEFAULT 0, blocked INTEGER DEFAULT 0, last_sent INTEGER DEFAULT 0, sent INTEGER DEFAULT 0, digest_day TEXT)`);
    this.run(`CREATE TABLE IF NOT EXISTS bot_q (tg_id TEXT, job_id INTEGER, at INTEGER, PRIMARY KEY(tg_id, job_id))`);
    this.tryRun(`ALTER TABLE bot_subs ADD COLUMN pause_until INTEGER DEFAULT 0`);   // 4.1: «أوقف أسبوعاً» يعود تلقائياً
    this.run(`CREATE TABLE IF NOT EXISTS spec_votes (job_id INTEGER, uid TEXT, spec TEXT, at INTEGER, PRIMARY KEY(job_id, uid, spec))`);   // 4.1: «❌ لا تناسب اختصاصي»
    this.tryRun(`CREATE INDEX IF NOT EXISTS spec_votes_uid ON spec_votes(uid, at)`);
    for (const col of ['recap INTEGER DEFAULT 0', 'fuid TEXT']) this.tryRun(`ALTER TABLE learn ADD COLUMN ${col}`);   // 4.1: تعديل الأدمن ← تحديث وصف الملف في المجموعة • معرّف الملف الثابت
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_recap ON learn(id) WHERE recap=1`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_fuid ON learn(fuid) WHERE fuid IS NOT NULL`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_arch ON learn(arch) WHERE arch>0`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS bot_q_at ON bot_q(at)`);
    for (const col of ['rights TEXT', 'doctype TEXT', 'publisher TEXT', 'arch INTEGER', 'bot_fid TEXT', 'pub_req INTEGER DEFAULT 0', 'via TEXT', 'mod_why TEXT', 'docid TEXT',
      'section TEXT', 'sec TEXT', 'gmsg INTEGER', 'gtopic TEXT', 'nolib INTEGER DEFAULT 0']) this.tryRun(`ALTER TABLE learn ADD COLUMN ${col}`);
    // 4.0: أقسام بوتات المكتبات ومواضيع مجموعة المكتبة
    this.run(`CREATE TABLE IF NOT EXISTS lib_secs (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE, title TEXT, bot TEXT, n INTEGER DEFAULT 0, map TEXT, auto TEXT, asked INTEGER DEFAULT 0, created INTEGER)`);
    for (const col of ['man INTEGER DEFAULT 0', 'kbh INTEGER DEFAULT 0', 'kord INTEGER DEFAULT 0']) this.tryRun(`ALTER TABLE lib_secs ADD COLUMN ${col}`);   // 4.2.2: أقسام يدوية للمكتبة
    this.run(`CREATE TABLE IF NOT EXISTS lib_topics (key TEXT PRIMARY KEY, title TEXT, thread INTEGER, chat TEXT, idx_msg INTEGER, n INTEGER DEFAULT 0, dirty INTEGER DEFAULT 1, created INTEGER)`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS chan_review_st ON chan_review(state, at)`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS chan_posted_msg ON chan_posted(msg_id)`);   // 4.0.5: تحديث المشاهدات كان يمسح الجدول لكل منشور
    this.tryRun(`CREATE INDEX IF NOT EXISTS seen_at ON seen(at)`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS job_keys_at ON job_keys(at)`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_created ON learn(created)`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_link ON learn(link) WHERE arch>0`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_gq ON learn(id) WHERE rights='free' AND hidden=0 AND arch>0 AND nolib=0`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_gn ON learn(id) WHERE rights='free' AND hidden=0 AND arch>0 AND nolib=0 AND gmsg IS NULL`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_gm ON learn(gmsg) WHERE gmsg>0`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_unk ON learn(id) WHERE rights='unk' AND arch>0`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS jobs_edits ON jobs(id) WHERE edited_at > 0 AND edit_reviewed=0`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_url ON learn(url)`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_link_all ON learn(link)`);   // 4.0.25: فحص التكرار بالرابط
    this.tryRun(`CREATE INDEX IF NOT EXISTS jobs_shared_by ON jobs(shared_by) WHERE shared_by IS NOT NULL`);   // 4.0.25: صفحة المستخدمين كانت تمسح الفرص لكل حساب
    this.tryRun(`CREATE INDEX IF NOT EXISTS sources_added_by ON sources(added_by)`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_mod_null ON learn(id) WHERE mod_why IS NULL AND hidden=0`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_rn ON learn(id) WHERE ftype IS NOT NULL AND rights IS NULL`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_bf ON learn(id) WHERE ftype IS NOT NULL AND arch IS NULL`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS learn_bc ON learn(id) WHERE arch>0 AND bot_fid IS NULL AND hidden=0`);
    this.run(`CREATE TABLE IF NOT EXISTS disc (handle TEXT PRIMARY KEY, title TEXT, subs INTEGER, via TEXT, score INTEGER, job_pct INTEGER, syr_pct INTEGER, new_pct INTEGER,
      per_week REAL, last_post INTEGER, state INTEGER DEFAULT 0, found INTEGER, decided INTEGER, by TEXT, source_id INTEGER, sample TEXT, kind TEXT)`);
    for (const col of ["purpose TEXT DEFAULT 'jobs'", 'learn_pct INTEGER DEFAULT 0', 'files INTEGER DEFAULT 0', 'ar_pct INTEGER DEFAULT 0']) this.tryRun(`ALTER TABLE disc ADD COLUMN ${col}`);
    this.tryRun(`ALTER TABLE chan_review ADD COLUMN warned INTEGER DEFAULT 0`);
    this.run(`CREATE TABLE IF NOT EXISTS ev (day TEXT, k TEXT, v TEXT, n INTEGER, PRIMARY KEY(day,k,v))`);
    this.run(`CREATE TABLE IF NOT EXISTS job_ev (job_id INTEGER, k TEXT, n INTEGER, PRIMARY KEY(job_id,k))`);
    // 3.9.3: فهارس لتخفيض القراءات (حد Cloudflare اليومي)
    this.tryRun(`CREATE INDEX IF NOT EXISTS ev_k_day ON ev(k, day)`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS chan_posted_at ON chan_posted(at)`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS chan_posted_pub ON chan_posted(job_id, msg_id) WHERE skip=0 AND msg_id>0`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS chan_msgs_at ON chan_msgs(at)`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS job_ev_k ON job_ev(k, n)`);
    this.run(`CREATE TABLE IF NOT EXISTS tg_links (tg_id TEXT PRIMARY KEY, email TEXT, at INTEGER, mute INTEGER DEFAULT 0)`);
    this.run(`CREATE TABLE IF NOT EXISTS tg_link_req (nonce TEXT PRIMARY KEY, email TEXT, created INTEGER)`);
    this.run(`CREATE TABLE IF NOT EXISTS kb (id INTEGER PRIMARY KEY AUTOINCREMENT, match TEXT, title TEXT, cause TEXT, fix TEXT,
      user_msg TEXT, needs_code INTEGER DEFAULT 0, updated INTEGER)`);
    this.run(`CREATE TABLE IF NOT EXISTS sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, value TEXT UNIQUE, name TEXT, enabled INTEGER DEFAULT 1,
      added_by TEXT, last_try INTEGER, last_ok INTEGER, last_err TEXT, last_count INTEGER DEFAULT 0, total INTEGER DEFAULT 0, orig TEXT)`);
    this.tryRun(`ALTER TABLE sources ADD COLUMN nkey TEXT`);
    this.tryRun(`ALTER TABLE sources ADD COLUMN pending INTEGER DEFAULT 0`);
    this.tryRun(`ALTER TABLE sources ADD COLUMN created INTEGER DEFAULT 0`);
    this.tryRun(`ALTER TABLE sources ADD COLUMN rejected INTEGER DEFAULT 0`);
    this.tryRun(`ALTER TABLE sources ADD COLUMN fail_since INTEGER`);
    this.tryRun(`ALTER TABLE sources ADD COLUMN auto_off INTEGER DEFAULT 0`);
    this.tryRun(`ALTER TABLE sources ADD COLUMN purpose TEXT DEFAULT 'jobs'`);
    this.tryRun(`ALTER TABLE sources ADD COLUMN learn_total INTEGER DEFAULT 0`);
    this.tryRun(`ALTER TABLE sources ADD COLUMN state TEXT`);
    for (const col of ['trust REAL', 'relok INTEGER DEFAULT 0', 'tn INTEGER DEFAULT 0', 'mark TEXT', 'tier TEXT', 'repo INTEGER DEFAULT 0', 'repo_why TEXT', 'repo_at INTEGER', 'keep_until INTEGER', 'last_run INTEGER', 'created INTEGER']) this.tryRun(`ALTER TABLE sources ADD COLUMN ${col}`);
    this.run(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`);
    this.run(`CREATE TABLE IF NOT EXISTS accounts (
      email TEXT PRIMARY KEY, name TEXT, photo TEXT, role TEXT DEFAULT 'user', status TEXT DEFAULT 'active',
      prefs TEXT, prefs_updated INTEGER DEFAULT 0, created INTEGER, last_seen INTEGER, model TEXT, ver TEXT)`);
    for (const col of ['cv_text TEXT', 'cv_profile TEXT', 'cv_name TEXT', 'cv_updated INTEGER DEFAULT 0', 'last_sync INTEGER']) this.tryRun(`ALTER TABLE accounts ADD COLUMN ${col}`);
    // 4.2: سيرة ثانية اختيارية + اسم لكل سيرة • «مساعد التقديم» في البوت (اختياري، متوقف افتراضياً) — إضافات فقط
    for (const col of ['cv2_text TEXT', 'cv2_profile TEXT', 'cv2_name TEXT', 'cv2_updated INTEGER DEFAULT 0', 'cv_label TEXT', 'cv2_label TEXT']) this.tryRun(`ALTER TABLE accounts ADD COLUMN ${col}`);
    for (const col of ['sl INTEGER DEFAULT 0', 'sl_day TEXT', 'sl_ids TEXT', 'rm_day TEXT', 'rm_done TEXT']) this.tryRun(`ALTER TABLE bot_subs ADD COLUMN ${col}`);
    this.tryRun(`CREATE INDEX IF NOT EXISTS bot_subs_sl ON bot_subs(sl) WHERE sl=1`);
    this.run(`CREATE TABLE IF NOT EXISTS bot_apps (tg_id TEXT PRIMARY KEY, apps TEXT, upd INTEGER)`);
    this.run(`CREATE TABLE IF NOT EXISTS skills (id TEXT PRIMARY KEY, ar TEXT, en TEXT, cat TEXT, aliases TEXT, links TEXT, updated INTEGER)`);
    this.run(`CREATE TABLE IF NOT EXISTS link_reports (id INTEGER PRIMARY KEY AUTOINCREMENT, skill TEXT, url TEXT, email TEXT, created INTEGER, UNIQUE(skill, url, email))`);
    this.run(`CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, email TEXT, created INTEGER, dev TEXT)`);
    this.run(`CREATE TABLE IF NOT EXISTS fixes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER, email TEXT, specs TEXT, govs TEXT, sector TEXT, note TEXT,
      status TEXT DEFAULT 'pending', created INTEGER)`);
    for (const col of ['title TEXT', 'org TEXT']) this.tryRun(`ALTER TABLE fixes ADD COLUMN ${col}`);
    this.run(`CREATE TABLE IF NOT EXISTS announcements (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT, email TEXT, created INTEGER)`);
    this.run(`CREATE TABLE IF NOT EXISTS feature_flags (k TEXT PRIMARY KEY, enabled INTEGER DEFAULT 1, updated INTEGER DEFAULT 0)`);
    this.run(`CREATE TABLE IF NOT EXISTS client_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, sig TEXT UNIQUE, app_ver TEXT, android_ver TEXT,
      model TEXT, rooted INTEGER DEFAULT 0, err_code TEXT, msg TEXT, trace TEXT,
      count INTEGER DEFAULT 1, first_seen INTEGER, last_seen INTEGER, resolved INTEGER DEFAULT 0)`);
    this.run(`CREATE TABLE IF NOT EXISTS installs (
      install_id TEXT PRIMARY KEY, model TEXT, android_ver TEXT, app_ver TEXT,
      mode TEXT DEFAULT 'guest', rooted INTEGER DEFAULT 0, first_seen INTEGER, last_seen INTEGER)`);
    // 4.3: الدعوات ومصدر التثبيت
    for (const col of ['via TEXT', 'via_how TEXT']) this.tryRun(`ALTER TABLE installs ADD COLUMN ${col}`);
    this.run(`CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, owner TEXT UNIQUE, name TEXT, created INTEGER)`);
    this.run(`CREATE TABLE IF NOT EXISTS inv_use (who TEXT PRIMARY KEY, code TEXT, at INTEGER)`);
    this.run(`CREATE INDEX IF NOT EXISTS inv_use_code ON inv_use(code)`);
    this.run(`CREATE TABLE IF NOT EXISTS dl_ref (h TEXT, src TEXT, ref TEXT, at INTEGER, PRIMARY KEY(h, src, ref))`);
    this.run(`CREATE TABLE IF NOT EXISTS deletion_reasons (id INTEGER PRIMARY KEY AUTOINCREMENT, reason TEXT, note TEXT, created INTEGER)`);

    if (!this.one(`SELECT v FROM meta WHERE k='seeded'`)) {
      for (const [kind, value, name] of SEED_SOURCES)
        this.run(`INSERT OR IGNORE INTO sources(kind,value,name,added_by,orig) VALUES(?,?,?,?,?)`, kind, value, name, 'seed', value);
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('seeded','1')`);
    }
    if (!this.one(`SELECT v FROM meta WHERE k='seed_learn'`)) {
      for (const [kind, value, name] of SEED_LEARN)
        this.run(`INSERT OR IGNORE INTO sources(kind,value,name,added_by,orig,purpose) VALUES(?,?,?,?,?,?)`, kind, value, name, 'seed', value, 'learn');
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('seed_learn','1')`);
    }
    if (!this.one(`SELECT v FROM meta WHERE k='seed_bots'`)) {
      for (const [kind, value, name] of SEED_BOTS)
        this.run(`INSERT OR IGNORE INTO sources(kind,value,name,added_by,orig,purpose,nkey) VALUES(?,?,?,?,?,?,?)`, kind, value, name, 'seed', value, 'learn', sourceKey(kind, value));
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('seed_bots','1')`);
    }
    this.tryRun(`ALTER TABLE client_reports ADD COLUMN notified INTEGER DEFAULT 0`);
    if (!this.one(`SELECT v FROM meta WHERE k='kb_seed'`)) {
      for (const k of SEED_KB) this.run(`INSERT INTO kb(match,title,cause,fix,user_msg,needs_code,updated) VALUES(?,?,?,?,?,?,?)`, ...k, Date.now());
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('kb_seed','1')`);
    }
    if (!this.one(`SELECT v FROM meta WHERE k='kb_fix304'`)) {   // تصحيح سبب انهيار الدخول بعد اكتشافه الحقيقي
      this.run(`UPDATE kb SET title=?, cause=?, fix=?, user_msg=?, needs_code=1, updated=? WHERE match LIKE 'NoClassDefFoundError%'`,
        'مكتبة ناقصة: دخول Google على أندرويد 13 وأقدم',
        'مكتبة androidx.core كانت مفقودة من ملف التطبيق منذ 1.1؛ أندرويد 14+ لا يحتاجها فيعمل الدخول، والأقدم ينهار عند «الدخول بحساب Google».',
        'أُصلح في 3.0.4 (إضافة المكتبات صراحة + فحص تلقائي بعد كل بناء). إن ظهر في 3.0.4+ فافحص سجل البناء.',
        'حدّث التطبيق إلى آخر نسخة ثم جرّب الدخول بحساب Google من جديد، أو تابع كزائر الآن.', Date.now());
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('kb_fix304','1')`);
    }
    if (!this.one(`SELECT v FROM meta WHERE k='libcrawl2'`)) {   // إعادة فهرسة البوتات مرة واحدة لتوجيه ملفاتها إلى «مكتبة وظيفتي»
      this.run(`UPDATE sources SET state=NULL WHERE kind='tgbot'`);
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('libcrawl2','1')`);
    }
    if (!this.one(`SELECT v FROM meta WHERE k='retag282'`)) {   // إعادة وسم كل عناصر التعلّم بالقواعد الأدق
      this.run(`UPDATE learn SET hay=NULL`);
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('retag282','1')`);
    }
    // ترحيل 2.8.1ب: حساب الاختصاصات ونص البحث لعناصر التعلّم القديمة
    for (const r of this.q(`SELECT id,title,provider,text,howto FROM learn WHERE hay IS NULL LIMIT 5000`)) {
      const t = this.learnTags(r.title, r.howto, r.provider, r.text);
      this.run(`UPDATE learn SET specs=?, hay=? WHERE id=?`, t.specs, t.hay, r.id);
    }
    // ترحيل 2.8.1: إعادة فحص منشورات مصادر التعلّم التي فيها صورة + نص (كانت تُرفض خطأً)
    if (!this.one(`SELECT v FROM meta WHERE k='mig281'`)) {
      for (const src of this.q(`SELECT kind, value FROM sources WHERE purpose='learn' AND kind='tg'`))
        this.run(`DELETE FROM seen WHERE url LIKE ?`, 'https://t.me/' + src.value + '/%');
      this.run(`UPDATE sources SET rejected=0 WHERE purpose='learn'`);
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('mig281','1')`);
    }
    // ترحيل 2.7.1: حذف مصدرين معطّلين، وإعادة فحص ما رُفض من مصادر التعلّم
    if (!this.one(`SELECT v FROM meta WHERE k='mig271'`)) {
      this.run(`DELETE FROM sources WHERE added_by='seed' AND value IN ('https://www.classcentral.com/report/feed/','https://edlibre.com/feed')`);
      for (const src of this.q(`SELECT kind, value FROM sources WHERE purpose='learn'`)) {
        if (src.kind === 'tg') this.run(`DELETE FROM seen WHERE url LIKE ?`, 'https://t.me/' + src.value + '/%');
        else { const h = String(src.value).replace(/^https?:\/\/(www\.)?/, '').split('/')[0]; if (h) this.run(`DELETE FROM seen WHERE url LIKE ?`, '%' + h + '%'); }
      }
      this.run(`UPDATE sources SET rejected=0 WHERE purpose='learn'`);
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('mig271','1')`);
    }
    // ترحيل 1.1: مفاتيح التكرار، وإزالة المصادر المكررة القديمة
    if (!this.one(`SELECT v FROM meta WHERE k='mig11'`)) {
      const seenKeys = new Set();
      for (const s of this.q(`SELECT id, kind, value FROM sources ORDER BY id`)) {
        const k = sourceKey(s.kind, s.value);
        if (seenKeys.has(k)) this.run(`DELETE FROM sources WHERE id=?`, s.id);
        else { seenKeys.add(k); this.run(`UPDATE sources SET nkey=?, pending=0, created=COALESCE(created,0) WHERE id=?`, k, s.id); }
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('mig11','1')`);
    }
    // ترحيل 1.5: تنظيف الإعلانات الموجودة بفلتر «درجة الوظيفة»
    if (!this.one(`SELECT v FROM meta WHERE k='mig15'`)) {
      let removed = 0, doubt = 0;
      const now = Date.now();
      for (const j of this.q(`SELECT id, text, shared_by FROM jobs WHERE hidden=0`)) {
        const c = classify(j.text || '', { now: new Date(), force: !!j.shared_by });
        const v = jobScore(j.text || '', c);
        if (v.verdict === 'reject' && (!j.shared_by || v.score <= -10)) { this.run(`UPDATE jobs SET hidden=2, updated=? WHERE id=?`, now, j.id); removed++; }
        else if (v.verdict === 'doubt') { this.run(`UPDATE jobs SET doubt=1, updated=? WHERE id=?`, now, j.id); doubt++; }
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('mig15',?)`, JSON.stringify({ removed, doubt, at: now }));
    }
    // ترحيل 1.6: فرز المناقصات من بين الوظائف
    if (!this.one(`SELECT v FROM meta WHERE k='mig16'`)) {
      let n = 0;
      const now = Date.now();
      for (const j of this.q(`SELECT id, title, specs, text FROM jobs WHERE hidden=0`)) {
        const c = { title: j.title || '', specs: String(j.specs || '').split(',') };
        const t = tenderInfo(j.text || '', c);
        if (t) { this.run(`UPDATE jobs SET kind='tender', tcat=?, bond=?, doubt=0, updated=? WHERE id=?`, t.tcat, t.bond, now, j.id); n++; }
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('mig16',?)`, String(n));
    }
    this.run(`INSERT OR IGNORE INTO accounts(email,role,status,created) VALUES(?,?,?,?)`, FIRST_ADMIN, 'admin', 'active', Date.now());
    this.run(`UPDATE accounts SET role='admin', status='active' WHERE email=?`, FIRST_ADMIN);
  }

  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, '') || '/';
    return ALS.run({ tag: this.readTag(p), sub: p.slice(0, 30) }, async () => {
      try {
        return await this.fetch0(req, url, p);
      } finally { try { await this.readsFlush(); } catch (_) { /* */ } }
    });
  }

  readTag(p) {
    if (p === '/tg/webhook') return 'bot';
    if (p === '/ingest' || p === '/report' || p === '/report/batch' || p === '/sources') return 'scrape';
    if (/^\/tg\/(lib|libtodo|libdone|libclass|libfiles|libsearch|librestore)/.test(p)) return 'library';
    if (/channel|chanviews/.test(p)) return 'channel';
    if (p.startsWith('/tg/')) return 'reader';
    if (p.startsWith('/admin')) return 'admin';
    if (/^\/(j|go|download|dl|apk)(\/|$)/.test(p) || p === '/') return 'web';
    return 'app';
  }

  // ===== 3.9.4: مراقبة القراءات + الحماية =====
  rqCfg() {
    if (!this._rq || Date.now() - this._rq.at > 30e3) {
      let v = {}; try { v = JSON.parse((this.one(`SELECT v FROM meta WHERE k='rq'`) || {}).v || '{}'); } catch (_) { /* */ }
      this._rq = { at: Date.now(), v: { mode: 'normal', fastOff: 0, freezeUntil: 0, auto: 1, ecoUntil: 0, iv: 'auto', stopped: 0, ...v } };
    }
    const v = this._rq.v, now = Date.now();
    return { ...v, eco: v.mode === 'eco' || v.ecoUntil > now, frozen: v.freezeUntil > now || !!v.stopped };
  }
  /** 3.9.5: المتوقع لنهاية اليوم (UTC) من قراءات اليوم */
  readsProj() {
    const d = new Date(), frac = Math.max(2 / 24, (d.getUTCHours() * 60 + d.getUTCMinutes()) / 1440);
    return Math.round(100 * this.readsEff() / 5e6 / frac);
  }
  /** فترة الجلب السريع: يدوية (10/20/30/60) أو تلقائية حسب المتوقع (<40% 10، <60% 20، <75% 30، <90% 60، وإلا توقف) */
  fastIv() {
    const c = this.rqCfg();
    if (c.frozen) return { iv: 0, why: c.stopped ? 'إيقاف يدوي' : 'تجميد' };
    if (c.fastOff) return { iv: 60, why: 'الجلب السريع موقوف يدوياً' };
    const pr = this.readsProj();
    let iv = c.iv !== 'auto' ? +c.iv : pr < 40 ? 10 : pr < 60 ? 20 : pr < 75 ? 30 : pr < 90 ? 60 : 0;
    const nowPct = Math.round(100 * this.readsEff() / 5e6);
    if (c.auto && nowPct >= 80 && (!iv || iv < 60)) iv = iv ? 60 : 0;   // 80% فعلية ← الجلب الساعي فقط
    if (c.eco && iv && iv < 30) iv = 30;
    return { iv, pr, why: c.iv !== 'auto' ? 'يدوي' : `تلقائي: المتوقع ${pr}%` };
  }
  /** يسأله الجالب في بداية كل جولة: هل حان دوري؟ */
  rqGate(fast, ev) {
    const c = this.rqCfg(), f = this.fastIv(), now = Date.now();
    // 4.0.7: آخر جولة فعلية (لكشف توقف جدولة GitHub) + مصدر تشغيلها
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, fast ? 'rq_seen_f' : 'rq_seen_h', String(now));
    this.evAdd('run_' + (fast ? 'f' : 'h'), ev === 'schedule' ? 'gh' : ev === 'workflow_dispatch' ? 'disp' : ev || '?');
    // إشعار عند تغيّر الفترة التلقائية
    const prev = (this.one(`SELECT v FROM meta WHERE k='fast_iv'`) || {}).v;
    if (prev !== String(f.iv)) {
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('fast_iv',?)`, String(f.iv));
      if (prev != null && c.iv === 'auto' && !c.frozen) this.ctx.waitUntil(this.notifyAdmins(`⏱ الجلب السريع صار ${f.iv ? (f.iv >= 60 ? 'كل ساعة (الجلب الساعي فقط)' : 'كل ' + f.iv + ' دقيقة') : 'متوقفاً'} — ${f.why}\nالتحكم: 🛠 لوحة التحكم ← 🧯 القراءات`));
    }
    if (c.frozen) return json({ fast: false, scrape: false, frozen: true, why: f.why });
    if (!fast) return json({ fast: true, scrape: true, iv: f.iv });
    if (!f.iv || f.iv >= 60) return json({ fast: false, scrape: true, iv: f.iv, why: f.why });
    const last = +((this.one(`SELECT v FROM meta WHERE k='fast_last'`) || {}).v || 0);
    if (now - last < f.iv * 60e3 - 90e3) return json({ fast: false, scrape: true, iv: f.iv, why: `الدور بعد ${Math.ceil((last + f.iv * 60e3 - now) / 60e3)} دقيقة` });
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('fast_last',?)`, String(now));
    return json({ fast: true, scrape: true, iv: f.iv });
  }
  /** 4.0.7: منبّه Cloudflare (Cron كل 10 دقائق): يشغّل جولات GitHub بنفسه لأن جدولة GitHub تتأخر أو تُهمل */
  async cronTick() {
    const c = this.rqCfg(), now = Date.now(), M = 60e3;
    const g = k => +((this.one(`SELECT v FROM meta WHERE k=?`, k) || {}).v || 0);
    const set = (k, v) => this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, k, String(v));
    const out = { frozen: !!c.frozen, stopped: !!c.stopped };
    if (!g('bayt_off')) { this.run(`UPDATE sources SET enabled=0, auto_off=0, fail_since=NULL WHERE value LIKE '%bayt.com%'`); set('bayt_off', 1); }   // 4.3: يحجب الجلب الآلي (403 دائماً)
    try { out.post = await this.postDaily(false); } catch (e) { this.evAdd('bot_err', 'post'); }
    if (c.frozen || c.stopped) return out;
    const seenH = g('rq_seen_h'), seenF = g('rq_seen_f'), dH = g('cron_disp_h'), dF = g('cron_disp_f');
    // الساعي: إن لم تبدأ جولة ساعية منذ 55 دقيقة
    if (now - seenH > 55 * M && now - dH > 55 * M) {
      out.h = await this.ghDispatch('scrape.yml');
      if (out.h === 'started') { set('cron_disp_h', now); this.evAdd('cron_disp', 'h'); }
    } else {
      // السريع: حسب الفترة التلقائية/اليدوية
      const f = this.fastIv();
      if (f.iv && f.iv < 60 && now - Math.max(seenF, g('fast_last')) >= f.iv * M - 90e3 && now - dF >= f.iv * M - 90e3 && now - seenH > 8 * M && now - dH > 8 * M) {
        out.f = await this.ghDispatch('scrape-fast.yml');
        if (out.f === 'started') { set('cron_disp_f', now); this.evAdd('cron_disp', 'f'); }
      }
    }
    // تنبيه التوقف: لا جولة منذ 70 دقيقة
    const last = Math.max(seenH, seenF);
    if (last && now - last > 70 * M && now - g('stall_note') > 6 * 60 * M) {
      set('stall_note', now);
      this.ctx.waitUntil(this.notifyAdmins(`⚠️ لا توجد جولة جلب منذ ${Math.round((now - last) / M)} دقيقة.` + (this.env.GH_TOKEN
        ? (out.h === 'queued' || out.f === 'queued' ? '\nتعذّر تشغيلها من منبّه Cloudflare — تحقق من صلاحية مفتاح GH_TOKEN (Actions: Read and write).' : '\nمنبّه Cloudflare طلب التشغيل؛ قد تكون GitHub مزدحمة.')
        : '\nأضف مفتاح GH_TOKEN في إعدادات الخادم ليشغّلها منبّه Cloudflare تلقائياً.')));
    }
    return out;
  }
  rqSet(patch) {
    const cur = this.rqCfg(); const v = { mode: cur.mode, fastOff: cur.fastOff, freezeUntil: cur.freezeUntil, auto: cur.auto, ecoUntil: cur.ecoUntil, iv: cur.iv, stopped: cur.stopped, ...patch };
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('rq',?)`, JSON.stringify(v)); this._rq = null;
  }
  utcDay() { return new Date().toISOString().slice(0, 10); }
  /** القراءات الفعلية: الأكبر بين عدّادنا ورقم Cloudflare نفسه (إن وُجد مفتاح التحليلات) */
  readsEff() { const rd = this.readsToday(), cf = this._cf && this._cf.d === this.utcDay() ? this._cf.n : 0; return Math.max(rd.n, cf); }
  /** 4.0.5: رقم Cloudflare الحقيقي عبر GraphQL كل 10 دقائق (يحتاج سرّين: CF_API_TOKEN بصلاحية Account Analytics Read، وCF_ACCOUNT_ID) */
  async cfReads(force) {
    if (!this.env.CF_API_TOKEN || !this.env.CF_ACCOUNT_ID) return null;
    if (!this._cf) { try { this._cf = JSON.parse((this.one(`SELECT v FROM meta WHERE k='cf_reads'`) || {}).v || 'null'); } catch (_) { /* */ } }
    if (!force && this._cf && Date.now() - (this._cf.at || 0) < 10 * 60e3) return this._cf;
    if (this._cfBusy) return this._cf; this._cfBusy = 1;
    const day = this.utcDay();
    const Q = [
      `durableObjectsPeriodicGroups(limit: 10000, filter: {date: "${day}"}) { sum { rowsRead } }`,
      `durableObjectsPeriodicGroups(limit: 10000, filter: {date: "${day}"}) { sum { sqlRowsRead } }`,
      `durableObjectsInvocationsAdaptiveGroups(limit: 10000, filter: {date: "${day}"}) { sum { rowsRead } }`,
    ];
    let err = '';
    try {
      for (const q of Q) {
        const r = await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: { Authorization: 'Bearer ' + this.env.CF_API_TOKEN, 'content-type': 'application/json' },
          body: JSON.stringify({ query: `{ viewer { accounts(filter: {accountTag: "${this.env.CF_ACCOUNT_ID}"}) { ${q} } } }` }) });
        const j = await r.json().catch(() => ({}));
        if (j.errors && j.errors.length) { err = String(j.errors[0].message || '').slice(0, 160); continue; }
        const acc = (((j.data || {}).viewer || {}).accounts || [])[0] || {};
        const rows = Object.values(acc)[0] || [];
        const n = rows.reduce((a, x) => a + (+(Object.values(x.sum || {})[0]) || 0), 0);
        let w = null;
        try {
          const rw = await fetch('https://api.cloudflare.com/client/v4/graphql', { method: 'POST', headers: { Authorization: 'Bearer ' + this.env.CF_API_TOKEN, 'content-type': 'application/json' },
            body: JSON.stringify({ query: `{ viewer { accounts(filter: {accountTag: "${this.env.CF_ACCOUNT_ID}"}) { durableObjectsPeriodicGroups(limit: 10000, filter: {date: "${day}"}) { sum { rowsWritten } } } } }` }) });
          const jw = await rw.json().catch(() => ({}));
          if (!(jw.errors && jw.errors.length)) { const ac = (((jw.data || {}).viewer || {}).accounts || [])[0] || {}; w = (ac.durableObjectsPeriodicGroups || []).reduce((a, x) => a + (+((x.sum || {}).rowsWritten) || 0), 0); }
        } catch (_) { /* */ }
        this._cf = { d: day, n, at: Date.now(), err: '', ...(w != null ? { w } : (this._cf && this._cf.d === day && this._cf.w != null ? { w: this._cf.w } : {})) };
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('cf_reads',?)`, JSON.stringify(this._cf));
        return this._cf;
      }
      this._cf = { ...(this._cf || {}), at: Date.now(), err };
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('cf_reads',?)`, JSON.stringify(this._cf));
    } finally { this._cfBusy = 0; }
    return this._cf;
  }
  writesEff() { const rd = this.readsToday(), cf = this._cf && this._cf.d === this.utcDay() ? (this._cf.w || 0) : 0; return Math.max(rd.wn || 0, cf); }
  writesProj() { const d = new Date(), frac = Math.max(2 / 24, (d.getUTCHours() * 60 + d.getUTCMinutes()) / 1440); return Math.round(100 * this.writesEff() / 1e5 / frac); }
  utcResetIn() { const d = new Date(); d.setUTCHours(24, 0, 0, 0); return d.getTime(); }
  readsToday() {
    if (!this._rday || this._rday.d !== this.utcDay()) {
      let v = {}; try { v = JSON.parse((this.one(`SELECT v FROM meta WHERE k='rr_utc'`) || {}).v || '{}'); } catch (_) { /* */ }
      this._rday = v.d === this.utcDay() ? v : { d: this.utcDay(), n: 0, w: 0, wn: 0, ww: 0, wt: {}, ws: {} };
    }
    return this._rday;
  }
  async readsFlush(force) {
    if (!this._rmap && !this._wmap) return;
    const now = Date.now();
    // 4.1.3: كل 5 دقائق بدل كل دقيقة (العدّاد نفسه كان يكتب عشرات الصفوف كل دقيقة)
    // 4.2.3: كل دقيقتين، أو فوراً إن تجمّع أكثر من 1000 قراءة (الخادم ينام ويضيع العدّاد غير المحفوظ — كان يُخفي ثلاثة أرباع القراءات)
    const pend = Object.values(this._rmap || {}).reduce((a, b) => a + b, 0);
    if (!force && pend < 1000 && now - (this._rfAt || 0) < 120e3) return;
    this._rfAt = now;
    const m = this._rmap || {}; this._rmap = null;
    const wm = this._wmap || {}; this._wmap = null; const wsm = this._wsmap || {}; this._wsmap = null;
    const tot = Object.values(m).reduce((a, b) => a + b, 0), wtot = Object.values(wm).reduce((a, b) => a + b, 0);
    if (!tot && !wtot) return;
    const st0 = ALS.getStore(), prevTag = st0 && st0.tag; if (st0) st0.tag = 'meter';
    for (const [t, n] of Object.entries(m)) this.evAdd('rr', t, n);
    const sm = this._smap || {}; this._smap = null;
    for (const [t, n] of Object.entries(sm)) if (n >= 50) this.evAdd('rs', t, n);   // 4.0.5: تفصيل حسب العملية
    const rd = this.readsToday(); rd.n += tot;
    rd.wn = (rd.wn || 0) + wtot; rd.wt = rd.wt || {}; rd.ws = rd.ws || {};
    for (const [t, n] of Object.entries(wm)) rd.wt[t] = (rd.wt[t] || 0) + n;
    for (const [t, n] of Object.entries(wsm)) if (n >= 20) rd.ws[t] = (rd.ws[t] || 0) + n;
    if (Object.keys(rd.ws).length > 14) rd.ws = Object.fromEntries(Object.entries(rd.ws).sort((a, b) => b[1] - a[1]).slice(0, 12));
    this.ctx.waitUntil(this.cfReads().catch(() => {}));
    const LIM = 5e6, pct = Math.round(100 * this.readsEff() / LIM);
    const cfg = this.rqCfg();
    // تحذير عند 50% و75% و90%؛ والحماية التلقائية عند 80% حتى منتصف الليل UTC
    // 4.0.6: صمّام تدريجي: 70% اقتصادي • 80% جلب ساعي فقط وقناة كل 30 دقيقة • 90% تجميد حتى 3:00 فجراً (لا يتوقف التطبيق والبوت أبداً)
    if (pct >= 90 && cfg.auto && !(cfg.freezeUntil > now)) {
      this.rqSet({ freezeUntil: this.utcResetIn() });
      this.ctx.waitUntil(this.notifyAdmins(`🧊 القراءات ${pct}% — جمّدتُ الجلب والقناة والمكتبة تلقائياً حتى 3:00 فجراً حتى لا يتوقف التطبيق والبوت.\nللإلغاء: 🛠 لوحة التحكم ← 🧯 القراءات ← «❄️ إلغاء التجميد»`));
    }
    const lvl = pct >= 90 ? 3 : pct >= 70 ? 2 : pct >= 50 ? 1 : 0;
    if (lvl > (rd.w || 0)) {
      rd.w = lvl;
      let auto = '';
      if (pct >= 70 && cfg.auto && !cfg.eco) { this.rqSet({ ecoUntil: this.utcResetIn() }); auto = '\n\n🟡 فعّلت «الوضع الاقتصادي» تلقائياً حتى 3:00 فجراً (تصفير العداد).'; }
      const top = Object.entries(this.evBy('rr', 1).reduce((o, x) => (o[x.v] = x.n, o), {})).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t, n]) => `${this.readTagName(t)} ${Math.round(100 * n / Math.max(1, rd.n))}%`).join(' • ');
      this.ctx.waitUntil(this.notifyAdmins(`${lvl === 3 ? '🔴' : lvl === 2 ? '🟠' : '🟡'} القراءات اليوم ${pct}% من الحد المجاني (${(rd.n / 1e6).toFixed(2)} مليون من 5)\n${top}${auto}\n\nالتحكم: 🛠 لوحة التحكم ← 🧯 القراءات`));
    }
    // 4.1.3: حماية الكتابات (حد Cloudflare 100 ألف يومياً): 50% تحذير • 70% اقتصادي • 80% تجميد حتى 3:00 فجراً
    const wpct = Math.round(100 * this.writesEff() / 1e5), cfgW = this.rqCfg();
    if (wpct >= 80 && cfgW.auto && !cfgW.frozen) {
      this.rqSet({ freezeUntil: this.utcResetIn() });
      this.ctx.waitUntil(this.notifyAdmins(`🧊 الكتابات ${wpct}% من الحد المجاني — جمّدتُ الجلب والقناة والمكتبة تلقائياً حتى 3:00 فجراً حتى لا يتوقف التطبيق والبوت.\nللإلغاء: 🛠 لوحة التحكم ← 🧯 القراءات ← «❄️ إلغاء التجميد»`));
    }
    const wl = wpct >= 80 ? 3 : wpct >= 70 ? 2 : wpct >= 50 ? 1 : 0;
    if (wl > (rd.ww || 0)) {
      rd.ww = wl;
      let auto = '';
      if (wpct >= 70 && cfgW.auto && !cfgW.eco) { this.rqSet({ ecoUntil: this.utcResetIn() }); auto = '\n\n🟡 فعّلت «الوضع الاقتصادي» تلقائياً حتى 3:00 فجراً.'; }
      const wt = Object.entries(rd.wt || {}), wsum = wt.reduce((a, [, n]) => a + n, 0) || 1;
      const top = wt.sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t, n]) => `${this.readTagName(t)} ${Math.round(100 * n / wsum)}%`).join(' • ');
      this.ctx.waitUntil(this.notifyAdmins(`${wl === 3 ? '🔴' : wl === 2 ? '🟠' : '🟡'} الكتابات اليوم ${wpct}% من الحد المجاني (${Math.round(this.writesEff() / 1000)} ألف من 100)\n${top}${auto}\n\nالتحكم: 🛠 لوحة التحكم ← 🧯 القراءات`));
    }
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('rr_utc',?)`, JSON.stringify(rd));
    if (st0) st0.tag = prevTag;
  }
  readTagName(t) { return { boot: '🔌 إقلاع الخادم', bot: '🤖 البوت', scrape: '📥 الجلب', library: '📚 المكتبة', channel: '📣 القناة', reader: '👥 حسابات القراءة', admin: '🛠 الإدارة', web: '🌐 صفحات الويب', app: '📱 التطبيق', alarm: '⏰ المنبّه', meter: '📊 العدّاد', cleanup: '🧹 التنظيف', other: 'أخرى' }[t] || t; }

  /** 4.2.6: حدّ الطلبات المجهولة (في الذاكرة، بلا كتابات): لكل عنوان كل 10 دقائق + سقف يومي عام يحمي حد الكتابات المجاني */
  rlHit(req, kind, perIp, perDay) {
    const now = Date.now(), slot = Math.floor(now / 600e3), day = Math.floor(now / DAY);
    if (!this._rl || this._rl.slot !== slot) this._rl = { slot, m: new Map() };
    if (!this._rlDay || this._rlDay.day !== day) this._rlDay = { day, n: {}, told: 0 };
    const k = kind + '|' + (req.headers.get('CF-Connecting-IP') || '?'), c = (this._rl.m.get(k) || 0) + 1;
    if (this._rl.m.size < 20000 || c > 1) this._rl.m.set(k, c);
    const over = c > perIp || (this._rlDay.n[kind] || 0) >= perDay;
    if (!over) { this._rlDay.n[kind] = (this._rlDay.n[kind] || 0) + 1; return false; }
    // إحصاء دفعات (كل 100) حتى لا يصير المنع نفسه كتابات، وتنبيه واحد في اليوم
    this._rlN = (this._rlN || 0) + 1;
    if (this._rlN === 1 || this._rlN % 100 === 0) this.evAdd('rl_block', kind, this._rlN === 1 ? 1 : 100);
    if (this._rlN >= 300 && !this._rlDay.told) { this._rlDay.told = 1; this.ctx.waitUntil(this.notifyAdmins(`🚦 طلبات مجهولة كثيرة على الخادم (${kind}): تجاوزت الحد 300 مرة وتُمنع تلقائياً. التطبيق والبوت يعملان.`)); }
    return true;
  }
  /** تنبيهات الأخطاء: 6 في الساعة كحد أقصى (الباقي يُسجَّل في «الأخطاء» بلا رسالة) */
  alertOk() {
    const h = Math.floor(Date.now() / 3600e3);
    if (!this._al || this._al.h !== h) this._al = { h, n: 0 };
    return ++this._al.n <= 6;
  }

  async fetch0(req, url, p) {
    try {
      if (!this.keyOk(req)) {
        if (req.method === 'POST' && p.startsWith('/client/') && this.rlHit(req, 'client', 150, 15000)) return json({ ok: true });
        if (req.method === 'POST' && (p === '/auth' || p === '/tg/login/start') && this.rlHit(req, 'login', 40, 5000)) return json({ error: 'محاولات كثيرة، انتظر 10 دقائق ثم أعد المحاولة' }, 429);
        if (req.method === 'GET' && /^\/(j|go|i|d|today)(\/|$)/.test(p) && this.rlHit(req, 'page', 200, 20000)) return new Response('محاولات كثيرة، أعد المحاولة بعد 10 دقائق', { status: 429, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      if (req.method === 'POST' && p === '/admin/backup/send') { if (!this.keyOk(req)) return json({ error: 'غير مصرح' }, 401); return await this.sendBackup(req, url.searchParams); }   // قبل قراءة الجسم كـ JSON
      const b = req.method === 'POST' ? await body(req) : {};
      // ----- عامة / للجالب -----
      if (req.method === 'GET' && p === '/') return this.home();
      if (req.method === 'GET' && p === '/privacy') return new Response(PRIVACY, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (req.method === 'GET' && p === '/terms') return new Response(TERMS, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      if (req.method === 'GET' && p === '/api') return json({ ok: true, app: 'wazifati', v: VERSION, now: Date.now(), login: !!this.env.GOOGLE_CLIENT_ID, ...this.minInfo(), flags: this.flagsObj() });
      if (req.method === 'POST' && p === '/client/report') return this.clientReport(b);
      if (req.method === 'POST' && p === '/client/ev') {
        if (['status_share', 'bot_open', 'lsec', 'job_img', 'cv_attach'].includes(b.k)) this.evAdd(b.k);
        // 3.9: إحصائيات البحث والتقديم من التطبيق (أعداد فقط، بلا ربط بشخص)
        if (b.k === 'q') this.logSearch(b.q, +b.n || 0, 'app');
        if (b.k === 'apply' && +b.id) { const M = { '🔗 رابط التقديم': 'link', '📧 إيميل': 'mail', '💬 واتساب': 'wa', '📞 اتصال': 'call', '📋 نموذج': 'form' }; this.evAdd('apply_click', M[b.m] || 'link'); this.jobEv(+b.id, 'apply'); this.engageLearn(+b.id, bearer(req)); }
        if (b.k === 'applied') this.evAdd('applied');
        if (b.k === 'lib') this.evAdd('lib_click', String(b.sec || '').slice(0, 30));
        // 4.0.8: إحصاءات إشعارات التطبيق (أعداد فقط)
        if (b.k === 'notif') for (const x of ['sent', 'spec', 'cv', 'saved', 's_untitled', 's_train', 's_gender', 's_gov', 's_nospec', 's_weak', 's_wide', 's_abroad', 's_learn']) { const n = Math.min(500, Math.max(0, +b[x] || 0)); if (n) this.evAdd('nt', x, n); }
        if (b.k === 'notif_nope') { this.evAdd('nt', 'nope_clicks'); for (const x of ['n', 'spec', 'cv', 'saved', 'gov']) { const n = Math.min(100, Math.max(0, +b[x] || 0)); if (n) this.evAdd('nt', 'nope_' + x, n); } }
        if (b.k === 'gender') this.evAdd('gender', String(+b.v || 0));
        if (b.k === 'upd_fix' && ['done', 'restart'].includes(b.v)) this.evAdd('upd_fix', b.v);   // 4.1.1: إصلاح تلقائي لتنزيل تحديث عالق (HTTP 416)
        // 4.0.13: إشعار لكل فرصة: الفتح والحفظ
        if (b.k === 'notif_open') { const w = String(b.why || ''); this.evAdd('nt', 'open'); this.evAdd('nt', 'open_' + (w.includes('🎯') ? 'spec' : w.includes('📄') ? 'cv' : w.includes('🔎') ? 'saved' : 'other')); }
        if (b.k === 'notif_save') this.evAdd('nt', 'save');
        if (b.k === 'notif_each') { const sh = Math.min(5, +b.shown || 0), mo = Math.min(500, +b.more || 0); if (sh) this.evAdd('nt', 'shown', sh); if (mo) this.evAdd('nt', 'more', mo); this.evAdd('nt', 'batches'); }
        if (b.k === 'media') this.evAdd('media_app');
        // 4.2.7: زر الفلتر الموحّد في التطبيق (أعداد فقط)
        if (b.k === 'flt') for (const x of String(b.v || '').split(',').slice(0, 9)) if (['open', 'apply', 'clear', 'gov', 'cat', 'int', 'new', 'exp', 'shared', 'sort'].includes(x)) this.evAdd('flt', x);
        return json({ ok: true });
      }
      if (req.method === 'POST' && p === '/client/ping') return await this.clientPing(req, b);
      { const mm2 = p.match(/^\/m\/(\d+)$/); if (req.method === 'GET' && mm2) return await this.mediaServe(+mm2[1], url.searchParams.get('i')); }
      if (req.method === 'POST' && p === '/auth') return await this.auth(b);
      if (req.method === 'POST' && p === '/tg/login/start') return await this.tgLoginStart(url);
      if (req.method === 'POST' && p === '/tg/login/poll') return this.tgLoginPoll(b);
      if (req.method === 'POST' && p === '/tg/webhook') return await this.tgWebhook(req, b);
      if (this.keyOk(req)) {
        if (p === '/ingest') return this.ingest(b);
        if (p === '/known') return this.known(b);
        if (p === '/report') return this.report(b);
        if (p === '/report/batch') { for (const x of (b.items || []).slice(0, 400)) { try { this.report(x); } catch (_) { /* */ } } return json({ ok: true, n: (b.items || []).length }); }
        if (p === '/tg/secret' && req.method === 'GET') { const r = this.one(`SELECT v FROM tg_secret WHERE k=?`, url.searchParams.get('k') || 'session'); return json({ v: r ? r.v : '' }); }
        if (p === '/tg/secret') { this.run(`INSERT OR REPLACE INTO tg_secret(k,v,at) VALUES(?,?,?)`, String(b.k || 'session'), String(b.v || ''), Date.now()); return json({ ok: true }); }
        if (p === '/tg/status') return this.tgStatus(b);
        if (p === '/tg/rdr/pool') return this.rdrPool();
        if (p === '/tg/rq') return this.rqGate(url.searchParams.get('fast') === '1', url.searchParams.get('ev') || '');
        if (p === '/cron/tick') return json(await this.cronTick());
        if (p === '/tg/rdr/report') return this.rdrReport(b);
        if (p === '/tg/entcache') return this.entCache(b, url);
        if (p === '/tg/rdr/login' && req.method === 'GET') return this.rdrLoginGet(url.searchParams.get('k') || '');
        if (p === '/tg/rdr/login') return this.rdrLoginStep(b);
        if (p === '/tg/digest') return this.digest(!!b.force);
        if (p === '/tg/channel/tick') return await this.chanTick(url.origin, false);
        if (p === '/tg/disc/config') return json(this.discConfig());
        if (p === '/tg/libclass') return this.libClass(b);
        if (p === '/tg/libfiles') return this.libFiles(b);
        if (p === '/tg/libsearch') return b && b.results ? this.libSearchDone(b) : this.libSearchCfg(+url.searchParams.get('n') || 1);
        if (p === '/tg/libtodo') return this.libTodo(url.searchParams.get('mode') || '');
        if (p === '/tg/libdone') return this.libDone(b);
        if (p === '/tg/mediatodo') return json({ items: this.mediaTodo() });
        if (p === '/tg/mediadone') { this.mediaFail(b.fail || []); return json({ ok: true }); }
        if (p === '/tg/libgroup') return b && (b.posted || b.dropped || b.recapped || b.topics || b.hidden != null) ? this.libGroupDone(b) : json(await this.libGroupTasks());
        if (p === '/tg/librestore') {
          const rs = JSON.parse((this.one(`SELECT v FROM meta WHERE k='lib_restore'`) || {}).v || 'null');
          if (!rs) return json({ items: [] });
          if (b.id) { this.run(`UPDATE learn SET link=? WHERE id=?`, `https://t.me/${rs.to}/${+b.libmsg}`, +b.id); return json({ ok: true }); }
          return json({ items: this.q(`SELECT id, title, specs, doctype, lang, rights, publisher, fsize, arch FROM learn WHERE rights='free' AND arch>0 AND hidden=0 AND (link IS NULL OR link NOT LIKE ?) LIMIT 60`, `https://t.me/${rs.to}/%`).map(r => ({ ...r, caption: this.libCaption(r) })) });
        }
        if (p === '/tg/disc/report') return this.discReport(b);
        if (p === '/tg/chanviews') { for (const [id, v] of Object.entries(b.views || {}).slice(0, 200)) this.run(`UPDATE chan_posted SET views=? WHERE msg_id=? AND COALESCE(views,-1)<>?`, +v || 0, +id, +v || 0); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_views_at',?)`, String(Date.now())); if (b.subs) this.evSet('chan_subs', +b.subs); return json({ ok: true }); }
        if (p === '/tg/libstats') return json({
          files: this.q(`SELECT provider, COUNT(*) n, SUM(CASE WHEN link LIKE 'https://t.me/wazifati_lib%' THEN 1 ELSE 0 END) lib FROM learn WHERE ftype IS NOT NULL GROUP BY provider`),
          sample: this.q(`SELECT title, link, url FROM learn WHERE ftype IS NOT NULL ORDER BY id DESC LIMIT 3`),
          libmap: ((this.one(`SELECT v FROM tg_secret WHERE k='libmap'`) || {}).v || '').length,
          lib: (this.one(`SELECT v FROM tg_secret WHERE k='lib'`) || {}).v || '',
        });
        if (p === '/tg/notify') { if (this.env.TG_BOT_TOKEN && this.env.TG_CHAT_ID) this.ctx.waitUntil(this.notifyTg(String(b.text || '').slice(0, 900))); return json({ ok: true }); }
        if (p === '/sources') return json({ sources: this.sourcesForRun() });
        if (req.method === 'GET' && p === '/admin/backup') return this.exportBackup();
        if (req.method === 'POST' && p === '/admin/restore') return this.restoreBackup(b, url.searchParams);
      }

      // ----- قراءة عامة (تصفّح كضيف + صفحات المشاركة) -----
      if (req.method === 'GET') {
        let m;
        if ((m = p.match(/^\/j\/(\d+)$/))) return this.jobPage(+m[1], url.searchParams.get('c') || '');
        if ((m = p.match(/^\/go\/(\d+)\/(\d+)$/))) return this.goApply(+m[1], +m[2]);
        if (p === '/download' || p === '/dl') return await this.downloadPage(url);
        if (p === '/apk') return await this.apkFile(url, req);
        // 4.3: روابط قصيرة: دعوة صديق /i/<رمز> • مصدر /d/<wa|fb|tg…> • فرص اليوم /today • صفحة نشر /today/share
        if ((m = p.match(/^\/i\/([A-Za-z0-9]{4,12})$/))) { const c = this.inviteCode(m[1]); this.evAdd('invite', c ? 'open' : 'bad'); return Response.redirect(`${SITE}/download?from=friend${c ? '&ref=' + c : ''}`, 302); }
        if ((m = p.match(/^\/d\/([a-z]{2,10})$/))) return Response.redirect(`${SITE}/download?from=${m[1]}`, 302);
        if (p === '/today') return this.todayPage(url);
        if (p === '/today/share') return this.todayShare(url);
        if (p === '/jobs') { const lg = this.legacy(req); if (lg) return lg.jobs; return this.jobs(url, req); }
        if (p === '/changes') return this.changes(url);
        if (p === '/announce') {
          if (url.searchParams.get('all')) return json({ items: this.q(`SELECT id,text,created FROM announcements ORDER BY id DESC LIMIT 50`), ...this.minInfo(), flags: this.flagsObj() });
          const lg = this.legacy(req);
          if (lg) return lg.ann;
          return json({ items: this.q(`SELECT id,text,created FROM announcements WHERE id > ? ORDER BY id DESC LIMIT 20`, +url.searchParams.get('since') || 0) });
        }
        if (p === '/labels') return json(LABELS);
        if (p === '/skills') return this.skillsPublic();
        if (p === '/learn') return this.learnList(req);
      }
      if (p === '/learn/find' && req.method === 'POST') return this.learnFind(req, b);

      // ----- مستخدم مسجّل -----
      const me = this.who(req);
      if (req.method === 'GET') {
        if (p === '/me') return this.getMe(me, url.searchParams);
      }
      if (req.method === 'POST') {
        if (p === '/me') return this.saveMe(me, b);
        if (p === '/invite') return json(this.inviteInfo(me.email, me.name));
        if (p === '/logout') { this.run(`DELETE FROM sessions WHERE token=?`, bearer(req)); return json({ ok: true }); }
        if (p === '/share') return this.share(me, b);
        if (p === '/suggest') return this.suggest(me, b);
        if (p === '/fix') return this.fix(me, b);
        if (p === '/cv') return this.saveCV(me, b);
        if (p === '/flag') return this.flag(me, b);
        if (p === '/cv/delete') {
          if (+b.slot === 2) this.run(`UPDATE accounts SET cv2_text=NULL, cv2_profile=NULL, cv2_name=NULL, cv2_updated=0, cv2_label=NULL WHERE email=?`, me.email);
          else this.run(`UPDATE accounts SET cv_text=NULL, cv_profile=NULL, cv_name=NULL, cv_updated=0 WHERE email=?`, me.email);
          return json({ ok: true });
        }
        if (p === '/cv/label') { this.run(`UPDATE accounts SET ${+b.slot === 2 ? 'cv2_label' : 'cv_label'}=? WHERE email=?`, String(b.label || '').trim().slice(0, 30) || null, me.email); return json({ ok: true }); }
        if (p === '/account/delete') return this.deleteAccount(me, b);
        if (p === '/link/report') return this.reportLink(me, b);
        if (p === '/tg/link/start') return await this.tgLinkStart(url, me);
        if (p === '/learn/report') {   // 3 بلاغات من حسابات مختلفة تقريباً ← إخفاء تلقائي حتى يراجعه الأدمن
          this.run(`UPDATE learn SET reports=COALESCE(reports,0)+1, hidden=CASE WHEN COALESCE(reports,0)+1>=3 THEN 1 ELSE hidden END WHERE id=?`, +b.id);
          return json({ ok: true });
        }
      }

      // ----- أدمن -----
      if (me.role !== 'admin') throw new HttpErr(403, 'هذه الصفحة للأدمن فقط');
      if (req.method === 'GET') {
        if (p === '/admin/sources') return json({ sources: this.q(`SELECT * FROM sources ORDER BY pending DESC, enabled DESC, id`), tg: JSON.parse((this.one(`SELECT v FROM meta WHERE k='tg_account'`) || {}).v || 'null') });
        // 4.0.14: صفحات الأدمن الثقيلة تُحفظ دقيقتين (تُمسح مع أي تعديل من الأدمن)
        const ACK = p + url.search;
        if (['/admin/users', '/admin/channel', '/admin/disc'].includes(p) && this._ac && this._ac[ACK] && Date.now() - this._ac[ACK].at < 120e3) return new Response(this._ac[ACK].body, { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
        if (['/admin/users', '/admin/channel', '/admin/disc'].includes(p)) {
          const res = await this.fetchAdminGet(p, url, me);
          if (res && res.status === 200) { const body = await res.clone().text(); this._ac = this._ac || {}; this._ac[ACK] = { at: Date.now(), body }; }
          if (res) return res;
        }
        if (p === '/admin/users') { if (me.email !== FIRST_ADMIN) throw new HttpErr(403, 'هذه الصفحة لمطوّر التطبيق فقط'); return json({ users: this.users(), subs: this.q(`SELECT tg_id, name, uname, specs, govs, tenders, mode, src, created, active, blocked, last_sent, sent FROM bot_subs ORDER BY created DESC LIMIT 2000`), guests: this.guestStats() }); }
        if (p === '/admin/fixes') return json({ fixes: this.q(`SELECT f.id, f.job_id, f.email, f.specs, f.govs, f.sector, f.note, f.created, f.title AS s_title, f.org AS s_org, j.title, j.org AS j_org, j.specs AS j_specs, j.govs AS j_govs, j.sector AS j_sector FROM fixes f LEFT JOIN jobs j ON j.id=f.job_id WHERE f.status='pending' ORDER BY f.id DESC LIMIT 100`) });
        if (p === '/admin/edits') return json({ edits: this.q(`SELECT id, title, title_orig, org, org_orig, edited_by, edit_via, edited_at, edit_reviewed, hidden FROM jobs WHERE edited_at > 0 ${url.searchParams.get('filter') === 'all' ? '' : 'AND edit_reviewed=0'} ORDER BY edited_at DESC LIMIT 200`) });
        if (p === '/admin/pending') return json(this.pending(+url.searchParams.get('since') || 0));
        if (p === '/admin/stats') return json(this.stats());
        if (p === '/admin/features') return json({ flags: this.flagsObj() });
        if (p === '/admin/skills/top') return this.skillsTop();
        if (p === '/admin/link-reports') return json({ reports: this.q(`SELECT skill, url, COUNT(*) AS n, MAX(created) AS last FROM link_reports GROUP BY skill, url ORDER BY last DESC LIMIT 100`) });
        if (p === '/admin/reports') return this.getReports(url);
        if (p === '/admin/channel') return json(this.chanInfo(url.origin));
        if (p === '/admin/disc') { const st = Math.max(0, Math.min(2, +url.searchParams.get('state') || 0)), pu = ['job', 'learn'].includes(url.searchParams.get('pu')) ? url.searchParams.get('pu') : 'all'; return json({ ...this.discList(st, +url.searchParams.get('page') || 0, pu), counts: this.discCounts(pu), keywords: this.discKw(), requested: +((this.one(`SELECT v FROM meta WHERE k='disc_req'`) || {}).v || 0) }); }
        if (p === '/admin/channel/reviews') return json({ items: this.chanReviewList(+url.searchParams.get('state') || 0) });
        if (p === '/admin/channel/raw') return json(this.reviewRaw(+url.searchParams.get('id')));
        if (p === '/admin/sources/perf') { const r = this.srcPerf([+url.searchParams.get('id')])[0]; return json(r ? { ...r, text: this.srcPerfText(r) } : { error: 'غير موجود' }); }
        if (p === '/admin/reach') return json({ text: this.reachText(+url.searchParams.get('d') || 7), sum: this.summaryText(+url.searchParams.get('d') || 7) });
        if (p === '/admin/kb') return json({ kb: this.q(`SELECT * FROM kb ORDER BY id DESC`) });
        if (p === '/admin/flags') return json({ flags: this.q(`SELECT j.id, j.title, j.src, j.url, j.hidden, COUNT(f.email) AS n, GROUP_CONCAT(f.email, '، ') AS who, MAX(f.created) AS last
          FROM flags f JOIN jobs j ON j.id=f.job_id WHERE j.hidden<2 GROUP BY j.id ORDER BY last DESC LIMIT 100`) });
      }
      if (req.method === 'POST') { this._ac = {}; this._pend = null; }
      if (req.method === 'POST') {
        if (p === '/admin/sources/approve') return this.approve(b);
        if (p === '/admin/sources/toggle') { this.run(`UPDATE sources SET enabled=?, fail_since=NULL, auto_off=0 WHERE id=?`, b.enabled ? 1 : 0, +b.id); return json({ ok: true }); }
        if (p === '/admin/learn/hide') { this.run(`UPDATE learn SET hidden=? WHERE id=?`, b.hide === false ? 0 : 1, +b.id); return json({ ok: true }); }
        if (p === '/admin/learn/tojob') return this.learnToJob(+b.id);
        if (p === '/admin/channel') return json(this.chanSet(b));
        if (p === '/admin/channel/skip') { if (b.undo) this.run(`DELETE FROM chan_posted WHERE job_id=? AND skip=1`, +b.id); else this.run(`INSERT OR IGNORE INTO chan_posted(job_id,at,msg_id,skip) VALUES(?,?,0,1)`, +b.id, Date.now()); return json({ ok: true }); }
        if (p === '/admin/disc/decide') return json(this.discDecide(String(b.handle || ''), Math.max(0, Math.min(3, +b.state)), me.email));
        if (p === '/admin/disc/run') return json({ ok: true, mode: await this.discRequest() });
        if (p === '/admin/disc/keywords') { const k = (Array.isArray(b.keywords) ? b.keywords : String(b.keywords || '').split(/[\n،,]+/)).map(x => String(x).trim()).filter(x => x.length >= 3).slice(0, 60); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('disc_kw',?)`, JSON.stringify(k)); return json({ ok: true, keywords: this.discKw() }); }
        if (p === '/admin/channel/edit') return json(this.reviewEdit(b, me.email));
        if (p === '/admin/sources/act') {   // 4.0.10: إلى المستودع / أبقِه / يومياً / أعِده (من التطبيق)
          const id = +b.id;
          if (b.act === 'repo') { const r = this.srcPerf([id])[0]; this.srcToRepo(id, r ? r.catName + (r.why ? ': ' + r.why : '') : 'يدوي'); }
          if (b.act === 'keep') this.run(`UPDATE sources SET keep_until=?, tier=NULL WHERE id=?`, Date.now() + 60 * DAY, id);
          if (b.act === 'daily') this.run(`UPDATE sources SET tier='daily' WHERE id=?`, id);
          if (b.act === 'back') this.srcFromRepo(id);
          return json({ ok: true });
        }
        if (p === '/admin/channel/review') return json(this.reviewSet(+b.id, b.state != null ? Math.max(0, Math.min(3, +b.state)) : (b.ok ? 1 : 2), me.email));
        if (p === '/admin/channel/post-now') return await this.chanTick(url.origin, b.reset ? 'reset' : b.tenders ? 'tenders' : b.hl ? 'hl' : 'jobs');
        if (p === '/admin/sources/purpose') { this.run(`UPDATE sources SET purpose=? WHERE id=?`, b.purpose === 'learn' ? 'learn' : 'jobs', +b.id); return json({ ok: true }); }
        if (p === '/admin/sources/delete') { this.run(`DELETE FROM sources WHERE id=?`, +b.id); return json({ ok: true }); }
        if (p === '/admin/users/role') { if (me.email !== FIRST_ADMIN) throw new HttpErr(403, 'هذا الإجراء لمطوّر التطبيق فقط'); return this.setRole(me, b); }
        if (p === '/admin/users/status') { if (me.email !== FIRST_ADMIN) throw new HttpErr(403, 'هذا الإجراء لمطوّر التطبيق فقط'); return this.setStatus(me, b); }
        if (p === '/admin/fixes/decide') return this.decideFix(me, b);
        if (p === '/admin/job/edit') return json({ ok: true, changed: this.editJob(+b.id, b.title, b.org == null ? null : b.org, me.email, null) });
        if (p === '/admin/edits/review') {
          if (b.all) this.run(`UPDATE jobs SET edit_reviewed=1 WHERE edited_at > 0`);
          else this.run(`UPDATE jobs SET edit_reviewed=1 WHERE id=?`, +b.id);
          return json({ ok: true });
        }
        if (p === '/admin/edits/restore') return this.restoreEdit(+b.id);
        if (p === '/admin/announce') return this.announce(me, b);
        if (p === '/admin/announce/delete') { this.run(`DELETE FROM announcements WHERE id=?`, +b.id); return json({ ok: true }); }
        if (p === '/admin/minver') return this.setMinVer(b);
        if (p === '/admin/kb/save') {
          const f = [String(b.match || '').trim().slice(0, 300), String(b.title || '').trim().slice(0, 120), String(b.cause || '').trim().slice(0, 600),
            String(b.fix || '').trim().slice(0, 600), String(b.user_msg || '').trim().slice(0, 300), b.needs_code ? 1 : 0];
          if (!f[0] || !f[1]) throw new HttpErr(400, 'النمط والعنوان مطلوبان');
          if (b.id) this.run(`UPDATE kb SET match=?,title=?,cause=?,fix=?,user_msg=?,needs_code=?,updated=? WHERE id=?`, ...f, Date.now(), +b.id);
          else this.run(`INSERT INTO kb(match,title,cause,fix,user_msg,needs_code,updated) VALUES(?,?,?,?,?,?,?)`, ...f, Date.now());
          return json({ ok: true });
        }
        if (p === '/admin/kb/delete') { this.run(`DELETE FROM kb WHERE id=?`, +b.id); return json({ ok: true }); }
        if (p === '/admin/legacy') {
          if (b.mode != null) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('legacy_block',?)`, String(Math.max(0, Math.min(2, +b.mode || 0))));
          if (b.msg != null) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('legacy_msg',?)`, String(b.msg).trim().slice(0, 300));
          return json(this.legacyStats());
        }
        if (p === '/admin/sources/recrawl') {   // دورة جديدة مع الإبقاء على القائمة الرئيسية المحفوظة (بوتات Manybot لا تعيدها)
          const r = this.one(`SELECT state FROM sources WHERE id=? AND kind='tgbot'`, +b.id);
          let root = null;
          try { root = JSON.parse((r && r.state) || '{}').root || null; } catch (e) { /* حالة تالفة */ }
          this.run(`UPDATE sources SET state=? WHERE id=? AND kind='tgbot'`, root ? JSON.stringify({ root }) : null, +b.id);
          return json({ ok: true });
        }
        if (p === '/admin/flags/decide') { if (b.action === 'delete') this.killNote(+b.id, 'قرار من لوحة البلاغات', me.email); return this.decideFlag(b); }
        if (p === '/admin/features') return this.setFeature(b);
        if (p === '/admin/skills/save') return this.saveSkill(b);
        if (p === '/admin/skills/delete') { this.run(`DELETE FROM skills WHERE id=?`, String(b.id || '')); return json({ ok: true }); }
        if (p === '/admin/link-reports/clear') { if (b.all) this.run(`DELETE FROM link_reports`); else this.run(`DELETE FROM link_reports WHERE skill=? AND url=?`, String(b.skill || ''), String(b.url || '')); return json({ ok: true }); }
        if (p === '/admin/reports/clear') return this.clearReports(b);
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, e && e.st || 500);
    }
  }

  keyOk(req) {
    const k = this.env.INGEST_KEY;
    return !!k && req.headers.get('X-Key') === k;
  }

  // ===== الدخول بحساب Google =====
  async auth(b) {
    const cid = this.env.GOOGLE_CLIENT_ID;
    if (!cid) throw new HttpErr(500, 'تسجيل الدخول غير مهيأ على الخادم');
    const tok = String(b.idToken || '');
    if (!tok) throw new HttpErr(400, 'لا يوجد رمز دخول');
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tok));
    const info = await r.json().catch(() => ({}));
    if (!r.ok || info.error) throw new HttpErr(401, 'رمز Google غير صالح');
    if (info.aud !== cid) throw new HttpErr(401, 'الرمز ليس لهذا التطبيق');
    if (!/accounts\.google\.com$/.test(info.iss || '')) throw new HttpErr(401, 'مصدر الرمز غير صحيح');
    if (String(info.email_verified) !== 'true') throw new HttpErr(401, 'إيميل غير موثّق');
    const email = String(info.email).toLowerCase();
    const now = Date.now();
    const acc = this.one(`SELECT * FROM accounts WHERE email=?`, email);
    if (acc && acc.status === 'blocked') throw new HttpErr(403, 'هذا الحساب موقوف. تواصل مع مدير التطبيق.');
    if (!acc) this.run(`INSERT INTO accounts(email,name,photo,role,status,created,last_seen) VALUES(?,?,?,?,?,?,?)`, email, info.name || '', info.picture || '', 'user', 'active', now, now);
    else this.run(`UPDATE accounts SET name=COALESCE(NULLIF(?,''),name), photo=COALESCE(NULLIF(?,''),photo), last_seen=? WHERE email=?`, info.name || '', info.picture || '', now, email);
    const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
    this.run(`INSERT INTO sessions(token,email,created,dev) VALUES(?,?,?,?)`, token, email, now, String(b.dev || '').slice(0, 80));
    return json({ token, me: this.meJson(this.one(`SELECT * FROM accounts WHERE email=?`, email)) });
  }

  async tgSecret() {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('wz-webhook:' + (this.env.TG_BOT_TOKEN || '')));
    return [...new Uint8Array(d)].slice(0, 20).map(x => x.toString(16).padStart(2, '0')).join('');
  }

  async tgApi(method, body) {
    const r = await fetch(`https://api.telegram.org/bot${this.env.TG_BOT_TOKEN}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: tgJson(body || {}) });
    const j = await r.json().catch(() => ({}));
    // 4.0.21: تيليغرام طلب التمهّل (429) ← نحفظ موعد الاستئناف فلا نرسل للقناة قبله
    if (j && j.error_code === 429 && body && String(body.chat_id) === String(this.chanCfg().chat)) { const ra = +((j.parameters || {}).retry_after || 30); this._tgWait = Date.now() + (ra + 2) * 1000; this.evAdd('tg_429', method); }
    return j;
  }

  tgWaiting() { return (this._tgWait || 0) > Date.now(); }

  /** يبدأ دخولاً عبر تيليغرام: رمز لمرة واحدة صالح 5 دقائق + رابط البوت. يضبط الـwebhook أول مرة تلقائياً. */
  async tgLoginStart(url) {
    if (!this.env.TG_BOT_TOKEN) throw new HttpErr(503, 'الدخول عبر تيليغرام غير مهيأ على الخادم');
    await this.ensureHook(url.origin);
    const now = Date.now();
    this.run(`DELETE FROM tg_login WHERE created < ?`, now - 15 * 60e3);
    const nonce = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    this.run(`INSERT INTO tg_login(nonce,created) VALUES(?,?)`, nonce, now);
    const bot = (this.one(`SELECT v FROM meta WHERE k='tg_bot_user'`) || {}).v || 'wazifati_bot';
    return json({ nonce, link: `https://t.me/${bot}?start=login_${nonce}`, expires: now + 5 * 60e3 });
  }

  tgLoginPoll(b) {
    const r = this.one(`SELECT * FROM tg_login WHERE nonce=?`, String(b.nonce || ''));
    if (!r || Date.now() - r.created > 5 * 60e3) return json({ expired: true });
    if (!r.token) return json({ pending: true });
    this.run(`DELETE FROM tg_login WHERE nonce=?`, r.nonce);   // لمرة واحدة
    const s = this.one(`SELECT email FROM sessions WHERE token=?`, r.token);
    if (!s) return json({ expired: true });
    return json({ token: r.token, me: this.meJson(this.one(`SELECT * FROM accounts WHERE email=?`, s.email)) });
  }

  async tgWebhook(req, b) {
    if (req.headers.get('X-Telegram-Bot-Api-Secret-Token') !== await this.tgSecret()) return json({ ok: false }, 403);
    try {
      if (b.callback_query) await this.botCallback(b.callback_query);
      else if (b.inline_query) await this.botInline(b.inline_query);
      else if (b.message) await this.botMessage(b.message);
    } catch (e) {   // لا نعيد خطأ لتيليغرام حتى لا يكرر الإرسال؛ 4.2.6: لكن نسجّله وننبّه ونردّ على المستخدم
      try {
        const what = b.callback_query ? 'زر ' + String(b.callback_query.data || '').split(':')[0] : b.inline_query ? 'بحث مضمّن' : 'رسالة';
        this.evAdd('bot_err', what);
        this.clientReport({ kind: 'crash', ver: 'bot ' + VERSION, code: what, msg: String(e && e.message || e), trace: String(e && e.stack || '') });
        const chat = b.callback_query ? b.callback_query.message && b.callback_query.message.chat.id : b.message && b.message.chat && b.message.chat.type === 'private' && b.message.chat.id;
        if (b.callback_query) await this.tgApi('answerCallbackQuery', { callback_query_id: b.callback_query.id });
        if (chat) await this.tgApi('sendMessage', { chat_id: chat, text: '⚠️ حدث خطأ أثناء تنفيذ طلبك، وسُجّل ليُصلَح. جرّب مرة أخرى بعد قليل.' });
      } catch (_) { /* */ }
    }
    return json({ ok: true });
  }

  botUserKb() {
    const chan = this.chanCfg().chat.replace(/^@/, '');
    return { inline_keyboard: [[{ text: '📲 صفحة التحميل والشرح', url: `${SITE}/download?from=bot` }], [{ text: '📣 قناة الوظائف', url: `https://t.me/${chan}` }], [{ text: '📞 تواصل مع المطوّر', url: `https://wa.me/${DEV_WA}` }]] };
  }

  async botMessage(m) {
    if (!m.from || m.from.is_bot || !m.chat || m.chat.type !== 'private') return;
    // 3.6: حساب القراءة يرسل ملفات المكتبة للبوت ← نحفظ file_id نسخةً احتياطية يرسلها البوت مباشرة
    const jm = String(m.caption || '').match(/^jm:(\d+)$/);   // 4.0.11: مرفق إعلان أرسله حساب القراءة
    if (jm && (m.document || m.photo)) {
      const rids = String((this.one(`SELECT v FROM meta WHERE k='reader_ids'`) || {}).v || '').split(',');
      if (rids.includes(String(m.from.id))) {
        const r = this.one(`SELECT media FROM jobs WHERE id=?`, +jm[1]);
        let md = {}; try { md = JSON.parse((r && r.media) || '{}'); } catch (_) { /* */ }
        md.fid = m.document ? m.document.file_id : m.photo[m.photo.length - 1].file_id; md.kind = m.document ? 'doc' : 'photo';
        if (m.document && md.doc && !md.doc.name) md.doc.name = m.document.file_name || '';
        this.run(`UPDATE jobs SET media=?, updated=?, unhid=CASE WHEN hidden=0 THEN ? ELSE unhid END WHERE id=?`, JSON.stringify(md), Date.now(), Date.now(), +jm[1]);
        this.evAdd('media_ok');
      }
      return;
    }
    const lm = String(m.caption || '').match(/^lib:(\d+)$/);
    if (lm && (m.document || m.video || m.audio)) {
      const rids = String((this.one(`SELECT v FROM meta WHERE k='reader_ids'`) || {}).v || '').split(',');
      if (rids.includes(String(m.from.id))) { const d = m.document || m.video || m.audio; this.run(`UPDATE learn SET bot_fid=?, fuid=? WHERE id=?`, d.file_id, d.file_unique_id || null, +lm[1]); this.evAdd('lib_bot'); }
      return;
    }
    if (m.forward_origin || m.forward_from_chat || m.forward_from || m.forward_sender_name || m.forward_date) return this.botForward(m);
    const text = String(m.text || '').trim();
    const send = (t, extra) => this.tgApi('sendMessage', { chat_id: m.chat.id, text: t, ...(extra || {}) });
    let mm;
    if ((mm = text.match(/^\/start\s+login_([A-Za-z0-9]{20,64})/))) return this.botLogin(m, mm[1], send);
    if ((mm = text.match(/^\/start\s+link_([A-Za-z0-9]{20,64})/))) {
      const r = this.one(`SELECT * FROM tg_link_req WHERE nonce=?`, mm[1]);
      if (!r || Date.now() - r.created > 15 * 60e3) return send('⌛ انتهت صلاحية رابط الربط. ارجع للتطبيق واضغط «ربط حسابي ببوت تيليغرام» مجدداً.');
      this.run(`INSERT OR REPLACE INTO tg_links(tg_id,email,at,mute) VALUES(?,?,?,COALESCE((SELECT mute FROM tg_links WHERE tg_id=?),0))`, String(m.from.id), r.email, Date.now(), String(m.from.id));
      this.run(`DELETE FROM tg_link_req WHERE nonce=?`, r.nonce);
      const ad = this.tgAdmin(m.from.id);
      await send(`✅ تم ربط حسابك (${r.email}) بالبوت.` + (ad ? '\nلوحة التحكم جاهزة 👇' : '\nستظهر لوحة التحكم حين تصبح أدمن في التطبيق.'), ad ? { reply_markup: { keyboard: [[{ text: '🛠 لوحة التحكم' }]], resize_keyboard: true, is_persistent: true } } : {});
      if (ad) await this.botPanel(m.chat.id, null, 'p', ad);
      return;
    }
    const ad = this.tgAdmin(m.from.id);
    if ((mm = text.match(/^\/start\s+(report|del)_(\d+)/))) return this.jobReport(m, +mm[2], mm[1]);
    if (/^\/start\s+apk/.test(text)) { await send('📲 هذا ملف تطبيق «وظيفتي» 👇', { reply_markup: this.botUserKb() }); const r = await this.apkSend(m.chat.id); if (r.ok) this.evAdd('bot_apk'); return; }
    const CMD = { '/stats': 's:1', '/week': 's:7', '/month': 's:30', '/funnel': 'f:7', '/channel': 'c', '/top': 'top:7', '/users': 'u', '/errors': 'e', '/sources': 'src', '/reader': 'rd', '/review': 'r:0', '/next': 'c:next', '/postnow': 'c:post', '/pause': 'c:off', '/resume': 'c:on', '/help': 'h', '/panel': 'p', '/admin': 'p' };
    if (ad && text && !text.startsWith('/') && text !== '🛠 لوحة التحكم') {
      const ew = this.one(`SELECT v FROM meta WHERE k=?`, 'ed_wait_' + m.chat.id);
      if (ew) { let w = null; try { w = JSON.parse(ew.v); } catch (_) { /* */ } this.run(`DELETE FROM meta WHERE k=?`, 'ed_wait_' + m.chat.id); if (w && Date.now() - w.at < 15 * 60e3) return this.edText(m.chat.id, w, text, ad, send); }
      const rw = await this.rdrMessage(m, text, send, ad);
      if (rw) return;
      const mkw = this.one(`SELECT v FROM meta WHERE k=?`, 'mk_wait_' + m.chat.id);
      if (mkw && Date.now() - +mkw.v < 15 * 60e3) { this.run(`DELETE FROM meta WHERE k=?`, 'mk_wait_' + m.chat.id); return this.modKwEdit(m.chat.id, text); }
      const lcw = this.one(`SELECT v FROM meta WHERE k=?`, 'lc_wait_' + m.chat.id);   // 4.2.2: اسم قسم جديد
      if (lcw) {
        let w = null; try { w = JSON.parse(lcw.v); } catch (_) { /* */ }
        this.run(`DELETE FROM meta WHERE k=?`, 'lc_wait_' + m.chat.id);
        if (w && Date.now() - w.at < 15 * 60e3) {
          const name = text.replace(/\s+/g, ' ').trim();
          if (name.length < 2 || name.length > 40) return send('❌ الاسم لازم يكون بين 2 و40 حرفاً. اضغط «➕ قسم جديد» مرة ثانية.');
          const sim = this.secSimilar(name);
          if (w.f && sim) {
            this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'lc_name_' + m.chat.id, JSON.stringify({ f: w.f, name, at: Date.now() }));
            const use = sim.t === 'p' ? `lu:m:${w.f}:${sim.id}` : `lu:s:${w.f}:${sim.id}`;
            return send(`🔎 في قسم مشابه: «${sim.title}»\nبدك تستعمله بدل ما تنشئ «${name}»؟`, { reply_markup: { inline_keyboard: [[{ text: `✅ استعمل «${String(sim.title).slice(0, 24)}»`, callback_data: use }], [{ text: `➕ لا، أنشئ «${name.slice(0, 24)}»`, callback_data: `lu:mk:${w.f}` }]] } });
          }
          if (!w.f && sim && sim.t === 'c' && this.secNorm(sim.title) === this.secNorm(name)) return send(`ℹ️ القسم «${sim.title}» موجود أصلاً.`);
          const sid = this.manSecAdd(name);
          if (w.f) { const t = this.manSecPut(w.f, sid); return send(`✅ انعمل القسم «📁 ${name}» وصار الملف فيه.\nمن هلق بيطلع القسم بأزرار كل الملفات.${t ? '' : ''}`); }
          return send(`✅ انعمل القسم «📁 ${name}». بيطلع بأزرار تصنيف الملفات.`, { reply_markup: { inline_keyboard: [[{ text: '🗂 أقسامي', callback_data: 'lk' }]] } });
        }
      }
      const lkr = this.one(`SELECT v FROM meta WHERE k=?`, 'lk_ren_' + m.chat.id);   // 4.2.2: إعادة تسمية قسم يدوي
      if (lkr) {
        let w = null; try { w = JSON.parse(lkr.v); } catch (_) { /* */ }
        this.run(`DELETE FROM meta WHERE k=?`, 'lk_ren_' + m.chat.id);
        const sc = w && Date.now() - w.at < 15 * 60e3 ? this.one(`SELECT key, title FROM lib_secs WHERE id=? AND man=1`, w.id) : null;
        if (sc) {
          const name = text.replace(/\s+/g, ' ').trim().slice(0, 40);
          if (name.length < 2) return send('❌ الاسم قصير.');
          this.run(`UPDATE lib_secs SET title=? WHERE id=?`, name, w.id);
          const g = this.libGroup(), tp = this.one(`SELECT thread FROM lib_topics WHERE key=? AND chat=?`, 'S:' + sc.key, g);
          if (tp && tp.thread) { await this.tgApi('editForumTopic', { chat_id: '@' + g, message_thread_id: tp.thread, name: ('📁 ' + name).slice(0, 128) }); this.run(`UPDATE lib_topics SET title=?, dirty=1 WHERE key=? AND chat=?`, ('📁 ' + name).slice(0, 128), 'S:' + sc.key, g); }
          return send(`✅ صار اسم القسم «${name}».`, { reply_markup: { inline_keyboard: [[{ text: '🗂 أقسامي', callback_data: 'lk' }]] } });
        }
      }
      const sfw = this.one(`SELECT v FROM meta WHERE k=?`, 'sf_wait_' + m.chat.id);
      if (sfw && Date.now() - +sfw.v < 15 * 60e3 && ad) {
        this.run(`DELETE FROM meta WHERE k=?`, 'sf_wait_' + m.chat.id);
        const qq = String(text || '').trim().replace(/^@/, '').slice(0, 60);
        const ids = qq.length < 2 ? [] : this.q(`SELECT id FROM sources WHERE pending=0 AND (name LIKE ? OR value LIKE ? OR orig LIKE ?) ORDER BY total DESC LIMIT 8`, `%${qq}%`, `%${qq}%`, `%${qq}%`).map(x => x.id);
        if (!ids.length) return send(`لا مصدر يطابق «${qq}».`);
        for (const r of this.srcPerf(ids)) await this.tgApi('sendMessage', { chat_id: m.chat.id, text: this.srcPerfText(r).slice(0, 4000), disable_web_page_preview: true, reply_markup: { inline_keyboard: this.srcKb(r) } });
        return;
      }
      const lgw = this.one(`SELECT v FROM meta WHERE k=?`, 'lg_wait_' + m.chat.id);
      if (lgw && Date.now() - +lgw.v < 15 * 60e3 && ad.owner) {
        this.run(`DELETE FROM meta WHERE k=?`, 'lg_wait_' + m.chat.id);
        const g = (text.match(/(?:t\.me\/|@)?([A-Za-z][A-Za-z0-9_]{4,40})/) || [])[1];
        if (!g) return send('❌ المعرّف غير صالح.');
        const ch = await this.tgApi('getChat', { chat_id: '@' + g });
        if (!ch.ok || !ch.result.is_forum) return send(`❌ ${ch.ok ? 'المواضيع غير مفعّلة في هذه المجموعة' : 'لم أصل إليها: ' + (ch.description || '')}. فعّل «المواضيع» وأضف البوت مشرفاً ثم أعد المحاولة.`);
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_group',?)`, g);
        this.run(`UPDATE learn SET gmsg=NULL, gtopic=NULL WHERE gmsg>0`);
        this.run(`DELETE FROM meta WHERE k IN ('lib_home_msg','lib_group_err','lib_group_setup')`);
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_home_dirty','1')`);
        return send(`✅ صارت مكتبة الملفات: @${g}\nيُعاد نشر الملفات فيها على دفعات (150 في الجولة)، وتتحدّث الروابط تلقائياً.`);
      }
      const qw = this.one(`SELECT v FROM meta WHERE k=?`, 'libq_wait_' + m.from.id);
      if (qw && Date.now() - +qw.v < 15 * 60e3) {
        this.run(`DELETE FROM meta WHERE k=?`, 'libq_wait_' + m.from.id);
        const qs = text.split(/[\n،,]+/).map(x => x.trim()).filter(x => x.length >= 2).slice(0, 5);
        if (!qs.length) return send('❌ الكلمة قصيرة جداً. أعد المحاولة من «📚 مكتبة الملفات» ← «🔎 ابحث عن ملفات».');
        const Q = this.libQueue();
        for (const q of qs) if (!Q.some(x => x.q === q)) Q.push({ q: q.slice(0, 60), chat: m.chat.id, at: Date.now() });
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_q',?)`, JSON.stringify(Q.slice(-15)));
        const st = await this.ghDispatch('scrape.yml');
        return send(`🔎 سأبحث عن: ${qs.map(x => '«' + x + '»').join('، ')}\n${st === 'started' ? 'بدأت جولة الآن، والنتيجة تصلك هنا خلال ربع ساعة تقريباً.' : 'سيبحث الحساب في الجولة القادمة (خلال ساعة)، والنتيجة تصلك هنا.'}`);
      }
      const lw = this.one(`SELECT v FROM meta WHERE k=?`, 'lib_wait_' + m.from.id);
      if (lw && Date.now() - +lw.v < 15 * 60e3) {
        const un = (text.match(/@?([A-Za-z][A-Za-z0-9_]{4,31})/) || [])[1];
        this.run(`DELETE FROM meta WHERE k=?`, 'lib_wait_' + m.from.id);
        if (!un) return send('❌ لم أفهم المعرّف. أعد المحاولة من «📚 مكتبة الملفات» ← «♻️ استعادة».');
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_restore',?)`, JSON.stringify({ to: un, at: Date.now(), done: 0 }));
        return send(`♻️ بدأت الاستعادة إلى @${un}. يعيد حساب القراءة نشر الملفات المجانية على دفعات مع كل جولة، وسيصلك تنبيه عند الانتهاء.`);
      }
      const w = this.one(`SELECT v FROM meta WHERE k=?`, 'kw_wait_' + m.from.id);
      if (w && Date.now() - +w.v < 15 * 60e3) {
        const kw = this.discKw();
        for (const x of text.split(/[\n،,]+/).map(y => y.trim()).filter(y => y.length >= 3)) if (!kw.includes(x)) kw.push(x);
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('disc_kw',?)`, JSON.stringify(kw.slice(0, 60)));
        this.run(`DELETE FROM meta WHERE k=?`, 'kw_wait_' + m.from.id);
        await send('✅ أُضيفت. ستُستخدم في البحث القادم.');
        return this.botPanel(m.chat.id, null, 'dk', ad, m.from.id);
      }
    }
    if (!text.startsWith('/') && text.length >= 120 && text.split('\n').filter(x => x.trim()).length >= 3) return this.botForward(m);   // 4.0.20: نص إعلان منسوخ (ليس تحويلاً) ← نفس المعالجة
    if (ad && (text === '/start' || text === '🛠 لوحة التحكم' || CMD[text.split(/[\s@]/)[0]])) {
      if (text === '/start') await send('👋 أهلاً بك يا أدمن «وظيفتي».', { reply_markup: { keyboard: [[{ text: '🛠 لوحة التحكم' }]], resize_keyboard: true, is_persistent: true } });
      if (text && !text.startsWith('/') && text !== '🛠 لوحة التحكم' && text.length >= 2) return this.botSearch(m.chat.id, text, 'j', 0, null, m.from.id);
      const v = CMD[text.split(/[\s@]/)[0]] || 'p';
      return this.botPanel(m.chat.id, null, v, ad);
    }
    if (text && !text.startsWith('/') && text.length >= 2) return this.botSearch(m.chat.id, text, 'j', 0, null, m.from.id);   // 3.9: بحث بأي كلمة
    const src = (text.match(/^\/start\s+([\w-]{1,20})/) || [])[1] || '';
    if (/^\/start/.test(text)) this.evAdd('bot_start', src.startsWith('i_') ? 'friend' : src || 'direct');
    const ic = src.startsWith('i_') ? this.inviteCode(src.slice(2)) : '';   // 4.3: دعوة صديق
    if (ic && !this.subGet(String(m.from.id))) this.inviteUse('tg:' + m.from.id, ic, 'bot');
    return this.subStart(m, src.startsWith('i_') ? 'friend' : src);
  }

  async botLogin(m, nonce, send) {
    const row = this.one(`SELECT * FROM tg_login WHERE nonce=?`, nonce);
    if (!row || Date.now() - row.created > 5 * 60e3) return send('⌛ انتهت صلاحية رابط الدخول. ارجع للتطبيق واضغط «الدخول عبر تيليغرام» مجدداً.');
    if (row.token) return send('✅ تم الدخول مسبقاً، ارجع إلى التطبيق.');
    const email = `tg${m.from.id}@telegram.user`;   // معرّف ثابت لحساب تيليغرام (لا نحصل على رقم الهاتف)
    const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ').slice(0, 80) || (m.from.username ? '@' + m.from.username : 'مستخدم تيليغرام');
    const now = Date.now();
    const acc = this.one(`SELECT * FROM accounts WHERE email=?`, email);
    if (acc && acc.status === 'blocked') return send('⛔ هذا الحساب موقوف. تواصل مع مدير التطبيق.');
    if (!acc) this.run(`INSERT INTO accounts(email,name,photo,role,status,created,last_seen) VALUES(?,?,?,?,?,?,?)`, email, name, '', 'user', 'active', now, now);
    else this.run(`UPDATE accounts SET name=?, last_seen=? WHERE email=?`, name, now, email);
    const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
    this.run(`INSERT INTO sessions(token,email,created,dev) VALUES(?,?,?,?)`, token, email, now, 'telegram');
    this.run(`UPDATE tg_login SET token=?, name=? WHERE nonce=?`, token, name, row.nonce);
    return send(`✅ تم تسجيل دخولك إلى «وظيفتي» باسم ${name}.\nارجع الآن إلى التطبيق 👈`);
  }

  async botCallback(q) {
    if (String(q.data || '').startsWith('u:') && q.message) return this.subCallback(q, String(q.data));
    if (String(q.data || '').startsWith('sq:') && q.message) {   // 3.9: صفحات نتائج البحث (للجميع)
      await this.tgApi('answerCallbackQuery', { callback_query_id: q.id });
      const [, what, pg] = String(q.data).split(':');
      const last = (this.one(`SELECT v FROM meta WHERE k=?`, 'sq_' + q.from.id) || {}).v || '';
      return this.botSearch(q.message.chat.id, last, what === 'f' ? 'f' : 'j', Math.max(0, +pg || 0), q.message.message_id);
    }
    const ad = this.tgAdmin(q.from.id);
    const ans = t => this.tgApi('answerCallbackQuery', { callback_query_id: q.id, ...(t ? { text: t } : {}) });
    if (!ad || !q.message) return ans('هذه الأزرار للأدمن فقط');
    const d = String(q.data || 'p'), chat = q.message.chat.id, mid = q.message.message_id;
    let mm;
    if ((mm = d.match(/^e([jl]):(\d+)(?::(\w+)(?::(\w+))?)?$/))) return this.edCallback(q, mm[1], +mm[2], mm[3] || '', mm[4] || '', ad, ans);   // 4.1: تعديل الأدمن من البوت
    if ((mm = d.match(/^lz:(\d+):([fp])$/))) {   // 4.1.6: حقوق مصدر كامل
      let list = []; try { list = JSON.parse((this.one(`SELECT v FROM meta WHERE k='lib_lv'`) || {}).v || '[]'); } catch (_) { /* */ }
      if (+mm[1] >= list.length) return ans('القائمة تغيّرت، حدّث ثم أعد المحاولة');
      const pv = list[+mm[1]], rt = mm[2] === 'f' ? 'free' : 'prot';
      const cnt = (this.one(`SELECT COUNT(*) n FROM learn WHERE ftype IS NOT NULL AND rights='unk' AND hidden=0 AND provider IS ?`, pv) || {}).n || 0;
      this.run(`UPDATE learn SET rights=?, pub_req=? WHERE ftype IS NOT NULL AND rights='unk' AND hidden=0 AND provider IS ?`, rt, rt === 'free' ? 1 : 0, pv);
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_idx_dirty','1'),('lib_regroup','1')`);
      this.evAdd('lib_rights_src', mm[2], cnt);
      await ans(`${rt === 'free' ? '✅ مجاني' : '⚠️ محمي'}: ${cnt} ملفاً`);
      return this.botPanel(chat, mid, 'lv', ad, q.from.id);
    }
    if ((mm = d.match(/^l([fp]):(\d+)$/))) {   // حقوق ملف
      this.libSetRights(+mm[2], mm[1] === 'f' ? 'free' : 'prot');
      const lbl = mm[1] === 'f' ? '✅ صار مجانياً — يُنشر في المكتبة العامة مع الجولة القادمة' : '⚠️ صار محمياً — يُزال من المكتبة العامة ويبقى في أرشيفك';
      await this.tgApi('editMessageText', { chat_id: chat, message_id: mid, text: String(q.message.text || '').slice(0, 3500) + `\n\n${lbl}` });
      return ans(lbl.split(' — ')[0]);
    }
    if ((mm = d.match(/^d([aiup]):([A-Za-z0-9_]{4,40})$/))) {   // قرار قناة مكتشفة
      const st = { a: 1, i: 2, u: 0, p: 3 }[mm[1]];
      this.discDecide(mm[2], st, ad.email.replace(/@.*/, ''));
      const lbl = { 1: '✅ أُضيفت للمصادر — تُجلب كل 10 دقائق', 2: '🚫 تُجوهلت', 0: '↩ أُعيدت إلى «بانتظار قرارك»', 3: '⏸ أُوقفت' }[st];
      await this.tgApi('editMessageText', { chat_id: chat, message_id: mid, text: String(q.message.text || '').slice(0, 3500) + `\n\n${lbl}`, disable_web_page_preview: true });
      return ans(lbl.split(' — ')[0]);
    }
    if ((mm = d.match(/^j([xk]):(\d+)$/))) {   // قرار بلاغ احتيال / طلب حذف
      if (mm[1] === 'x') this.killNote(+mm[2], 'بلاغ احتيال أو طلب صاحب الإعلان (بوت)', ad.email);
      const res = mm[1] === 'x' ? await this.jobKill(+mm[2]) : 'kept';
      const lbl = { deleted: '✅ أُخفيت الفرصة وحُذف منشورها', edited: '✅ أُخفيت وأُزيلت من منشور الجهة', hidden: '✅ أُخفيت الفرصة', kept: '✔ تُركت كما هي' }[res];
      await this.tgApi('editMessageText', { chat_id: chat, message_id: mid, text: String(q.message.text || '').slice(0, 3500) + `\n\n${lbl} (${ad.email.replace(/@.*/, '')})` });
      return ans(lbl);
    }
    if ((mm = d.match(/^rw:(\d+)$/))) {   // 4.0.9: النص قبل التنظيف
      const R = this.reviewRaw(+mm[1]);
      const t = R.raw ? `📄 النص الأصلي قبل التنظيف:\n\n${String(R.raw).slice(0, 2600)}\n\n✂️ ما حذفه التطبيق (${R.removed.length}):\n` + R.removed.map(x => `• ${x.line.slice(0, 120)}\n   ↳ ${x.why}`).join('\n') + `\n\nلإرجاع سطر محذوف استخدم «✏️ تعديل» في تطبيق الأدمن.` : 'لا يوجد نص أصلي محفوظ (لم يحذف التطبيق شيئاً منه).';
      await this.tgApi('sendMessage', { chat_id: chat, text: t.slice(0, 4000), disable_web_page_preview: true, ...(R.url ? { reply_markup: { inline_keyboard: [[{ text: '🔗 المنشور الأصلي', url: R.url }]] } } : {}) });
      return ans();
    }
    if ((mm = d.match(/^r([aru]):(\d+)$/))) {   // قرار مراجعة على رسالة فرصة
      const st = { a: 1, r: 2, u: 0 }[mm[1]];
      this.reviewSet(+mm[2], st, ad.email);
      const who = ad.email.replace(/@.*/, '');
      const lbl = { 1: '✅ تمت الموافقة — تُنشر في الدفعة القادمة', 2: '❌ رُفضت — تبقى في التطبيق فقط', 0: '↩ أُعيدت إلى «بانتظار المراجعة»' }[st];
      await this.tgApi('editMessageText', { chat_id: chat, message_id: mid, text: String(q.message.text || '').slice(0, 3500) + `\n\n${lbl} (${who})` });
      return ans(lbl.split(' — ')[0]);
    }
    if ((mm = d.match(/^fp:(\d+)$/))) {   // 4.0.19: «انشره الآن» لإعلان محوَّل موجود لم يُنشر في القناة
      const id = +mm[1];
      this.run(`DELETE FROM chan_posted WHERE job_id=? AND skip=1`, id);
      const wasDel = (this.one(`SELECT hidden FROM jobs WHERE id=?`, id) || {}).hidden;
      if (wasDel >= 1 && wasDel <= 4) {   // 4.0.23: إعادة محذوف ← «تمت مراجعته» فلا تحذفه البلاغات ثانية
        this.run(`UPDATE jobs SET hidden=0, flag_ok=1, unhid=?, updated=? WHERE id=?`, Date.now(), Date.now(), id);
        this.run(`DELETE FROM flags WHERE job_id=?`, id);
        this.run(`DELETE FROM meta WHERE k=?`, 'kill_' + id);
        this.evAdd('restored', 'fwd');
      }
      this.run(`UPDATE jobs SET hidden=0, unhid=?, updated=? WHERE id=? AND hidden IN (5,6)`, Date.now(), Date.now(), id);
      this.reviewSet(id, 1, ad.email);
      await this.tgApi('editMessageText', { chat_id: chat, message_id: mid, text: String(q.message.text || '').slice(0, 3500) + '\n\n📢 يُنشر في الدفعة القادمة خلال دقائق' });
      return ans('📢 يُنشر خلال دقائق');
    }
    if (d === 'noop') return ans();
    await ans();
    return this.botPanel(chat, mid, d, ad, q.from.id);
  }

  /** لوحة التحكم: كل زر يعرض نتيجته بنفس الرسالة مع أزرار فرعية */
  async botPanel(chat, mid, v, ad, tgId) {
    const back = [{ text: '⬅ القائمة', callback_data: 'p' }];
    const per = (pre, d) => [[1, 'اليوم'], [7, '7 أيام'], [30, '30 يوماً']].map(([n, t]) => ({ text: (n === d ? '• ' : '') + t, callback_data: `${pre}:${n}` }));
    const n = (sql, ...a) => (this.one(sql, ...a) || {}).n || 0;
    const cfg = this.chanCfg();
    let text = '', kb = [];
    const [k, arg] = v.split(':');
    const days = Math.max(1, Math.min(90, +arg || 1));
    if (k === 's') { text = this.summaryText(days); kb = [per('s', days), [{ text: '🔄 تحديث', callback_data: v }], back]; }
    else if (k === 'f') { text = this.reachText(days); kb = [per('f', days), [{ text: '🎁 الدعوات والمصادر', callback_data: 'iv:30' }, { text: '📰 المنشور اليومي', callback_data: 'pd' }], [{ text: '🔄 تحديث', callback_data: v }], back]; }
    else if (k === 'iv') { text = this.inviteText(days); kb = [per('iv', days), [{ text: '📈 الوصول', callback_data: 'f:7' }], back]; }
    else if (k === 'pd') {
      const c = this.postCfg();
      if (arg === 'now') { await this.postDaily(true); return; }
      if (arg === 're') {
        const rows = this.postPick(c.used);
        if (rows.length < 3) { await this.tgApi('sendMessage', { chat_id: chat, text: 'لا توجد فرص أخرى مناسبة الآن.' }); return; }
        this.postSave({ ...c, ids: rows.map(r => r.id), used: [...rows.map(r => r.id), ...c.used].slice(0, 60) });
        return this.botShow(chat, mid, this.postText(rows, 'wa'), this.postKb());
      }
      if (arg === 'off') this.postSave({ ...c, off: c.off ? 0 : 1 });
      if (arg === 'ok' && c.okDay !== this.dayDm()) { this.postSave({ ...c, okDay: this.dayDm() }); this.evAdd('pd', 'posted'); }
      text = (arg === 'ok' ? '✅ سجّلت أنك نشرته اليوم.\n\n' : '') + this.postPanel();
      kb = [[{ text: '📤 أرسله الآن', callback_data: 'pd:now' }, { text: this.postCfg().off ? '▶️ تشغيل' : '⏸ إيقاف', callback_data: 'pd:off' }], [{ text: '🎁 الدعوات والمصادر', callback_data: 'iv:30' }], back];
    }
    else if (k === 'top') {
      const since = Date.now() - days * DAY;
      const tv = this.q(`SELECT e.job_id, e.n, j.title, j.text FROM job_ev e JOIN jobs j ON j.id=e.job_id WHERE e.k='view' AND j.created>? ORDER BY e.n DESC LIMIT 5`, since - 14 * DAY);
      const ta = this.q(`SELECT e.job_id, e.n, j.title, j.text FROM job_ev e JOIN jobs j ON j.id=e.job_id WHERE e.k='apply' AND j.created>? ORDER BY e.n DESC LIMIT 5`, since - 14 * DAY);
      const tp = this.q(`SELECT p.views n, j.title, j.text FROM chan_posted p JOIN jobs j ON j.id=p.job_id WHERE p.at>? AND p.views>0 ORDER BY p.views DESC LIMIT 5`, since);
      const L = (a) => a.length ? a.map((x, i) => `${i + 1}. ${this.unNorm(x.text, x.title).slice(0, 45)} (${x.n})`).join('\n') : '—';
      text = `🔥 الأكثر اهتماماً\n\n👁 مشاهدات في القناة:\n${L(tp)}\n\n🧲 زيارات صفحة الفرصة:\n${L(tv)}\n\n✋ ضغطات التقديم:\n${L(ta)}`;
      kb = [per('top', days), back];
    } else if (k === 'u') {
      const since = Date.now() - 7 * DAY;
      const vers = this.q(`SELECT app_ver v, COUNT(*) n FROM installs WHERE last_seen>? AND app_ver<>'' GROUP BY app_ver ORDER BY n DESC LIMIT 6`, since);
      const nb = {};
      for (const r of this.q(`SELECT model FROM installs WHERE last_seen>?`, since)) { let x = (String(r.model).trim().split(/\s+/)[0] || '?').toLowerCase(); if (/^sm-/.test(x)) x = 'samsung'; nb[x] = (nb[x] || 0) + 1; }
      text = `👥 المستخدمون\n\nالحسابات: ${n(`SELECT COUNT(*) n FROM accounts`)} (جديدة اليوم ${n(`SELECT COUNT(*) n FROM accounts WHERE created>?`, Date.now() - DAY)}، هذا الأسبوع ${n(`SELECT COUNT(*) n FROM accounts WHERE created>?`, since)})\nنشطون اليوم: ${n(`SELECT COUNT(*) n FROM accounts WHERE last_seen>?`, Date.now() - DAY)}\nأجهزة نشطة (7 أيام): ${n(`SELECT COUNT(*) n FROM installs WHERE last_seen>?`, since)}\n\n🔢 النسخ: ${vers.map(x => `${x.v} (${x.n})`).join('، ') || '—'}\n📱 الأجهزة: ${Object.entries(nb).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([a, b]) => `${a} ${b}`).join('، ') || '—'}`;
      kb = [[{ text: '🔄 تحديث', callback_data: 'u' }], back];
    } else if (k === 'e') {
      const rs = this.q(`SELECT kind, err_code, count, model, app_ver, last_seen FROM client_reports WHERE resolved=0 ORDER BY last_seen DESC LIMIT 8`);
      text = rs.length ? '🐞 الأخطاء غير المحلولة\n\n' + rs.map(r => `${r.kind === 'auth_fail' ? '🔑' : '💥'} ${r.err_code} ×${r.count}\n   📱 ${r.model} • v${r.app_ver}`).join('\n') + '\n\nالتفاصيل والحلول من التطبيق: الإدارة ← الأخطاء' : '✅ لا أخطاء غير محلولة';
      kb = [[{ text: '🔄 تحديث', callback_data: 'e' }], back];
    } else if (k === 'src') {
      const fail = this.q(`SELECT name,value,last_err FROM sources WHERE enabled=1 AND pending=0 AND kind<>'manual' AND fail_since>0 LIMIT 8`);
      const off = this.q(`SELECT name,value FROM sources WHERE auto_off=1 AND enabled=0 LIMIT 8`);
      const pend = this.q(`SELECT name,value,added_by FROM sources WHERE pending=1 LIMIT 8`);
      text = `📡 المصادر\n\nفعّالة: ${n(`SELECT COUNT(*) n FROM sources WHERE enabled=1`)}\n\n❌ تفشل: ${fail.length ? '\n' + fail.map(f => `• ${f.name || f.value}: ${String(f.last_err || '').slice(0, 60)}`).join('\n') : 'لا شيء'}\n\n⏸ أُوقفت تلقائياً: ${off.length ? off.map(f => f.name || f.value).join('، ') : 'لا شيء'}\n\n📨 مقترحة بانتظار موافقتك: ${pend.length ? '\n' + pend.map(f => `• ${f.name || f.value} (${f.added_by})`).join('\n') : 'لا شيء'}`;
      const dc = this.discCounts();
      text += `\n\n📡 اكتشاف القنوات: بانتظار ${dc.pending} • مضافة ${dc.added} • متجاهلة ${dc.ignored}`;
      if (arg === 'find') { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'sf_wait_' + chat, String(Date.now())); return this.botShow(chat, mid, '🔎 اكتب اسم المصدر أو جزءاً من رابطه أو معرّفه:', [[{ text: 'إلغاء', callback_data: 'src' }]]); }
      kb = [[{ text: '🔎 ابحث عن مصدر وأدائه', callback_data: 'src:find' }], [{ text: '🗄 مستودع المصادر', callback_data: 'sr' }], [{ text: '🔎 ابحث عن قنوات جديدة الآن', callback_data: 'ds' }], [{ text: `📋 القنوات المكتشفة (${dc.pending} بانتظار)`, callback_data: 'dl:0:0' }], [{ text: '🔤 كلمات البحث', callback_data: 'dk' }, { text: '🔄 تحديث', callback_data: 'src' }], back];
    } else if (k === 'ds') {
      const mode = await this.discRequest();
      text = mode === 'started' ? '⏳ بدأ البحث عن قنوات جديدة… ستصلك النتيجة خلال دقائق.' : '⏳ سُجّل طلب البحث، ويبدأ مع جولة حساب القراءة التالية (خلال ساعة). ستصلك النتيجة هنا.';
      kb = [[{ text: '📡 المصادر', callback_data: 'src' }], back];
    } else if (k === 'dl') {
      const st = [0, 1, 2].includes(+arg) ? +arg : 0, page = Math.max(0, +v.split(':')[2] || 0);
      const pu = ['job', 'learn'].includes(v.split(':')[3]) ? v.split(':')[3] : 'all';
      const dc = this.discCounts(pu), L = this.discList(st, page, pu);
      text = `📋 القنوات المكتشفة ${{ all: '', job: '💼 الوظائف', learn: '🎓 التعلّم' }[pu]} — ${['⏳ بانتظار قرارك', '✅ المضافة', '🚫 المتجاهَلة'][st]}${L.items.length ? ` (صفحة ${page + 1})` : '\n\nالقائمة فارغة.'}`;
      const nav = [];
      if (page > 0) nav.push({ text: '➡ السابق', callback_data: `dl:${st}:${page - 1}:${pu}` });
      if (L.more) nav.push({ text: 'التالي ⬅', callback_data: `dl:${st}:${page + 1}:${pu}` });
      const tab = (x, t) => ({ text: (x === pu ? '• ' : '') + t, callback_data: `dl:${st}:0:${x}` });
      kb = [[tab('job', '💼 وظائف'), tab('learn', '🎓 تعلّم'), tab('all', 'الكل')],
        [{ text: `⏳ (${dc.pending})`, callback_data: `dl:0:0:${pu}` }, { text: `✅ (${dc.added})`, callback_data: `dl:1:0:${pu}` }, { text: `🚫 (${dc.ignored})`, callback_data: `dl:2:0:${pu}` }], ...(nav.length ? [nav] : []), [{ text: '📡 المصادر', callback_data: 'src' }]];
      await this.botShow(chat, mid, text, kb);
      for (const d of L.items) {
        const bk = st === 0 ? [[{ text: '✅ أضفها', callback_data: 'da:' + d.handle }, { text: '❌ تجاهل', callback_data: 'di:' + d.handle }]]
          : st === 1 ? [[{ text: '⏸ إيقاف', callback_data: 'dp:' + d.handle }]] : [[{ text: '↩ تراجع', callback_data: 'du:' + d.handle }, { text: '✅ أضفها', callback_data: 'da:' + d.handle }]];
        await this.tgApi('sendMessage', { chat_id: chat, text: this.discLine(d).slice(0, 3900), disable_web_page_preview: true, reply_markup: { inline_keyboard: bk } });
      }
      return;
    } else if (k === 'dk') {
      const kw = this.discKw();
      if (arg === 'add') { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'kw_wait_' + (tgId || chat), String(Date.now())); text = '✍️ أرسل الآن كلمة البحث الجديدة (مثل: وظائف طرطوس). يمكنك إرسال عدة كلمات مفصولة بفاصلة.'; kb = [[{ text: 'إلغاء', callback_data: 'dk' }]]; }
      else {
        if (arg && arg.startsWith('x')) { kw.splice(+arg.slice(1), 1); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('disc_kw',?)`, JSON.stringify(kw)); }
        this.run(`DELETE FROM meta WHERE k=?`, 'kw_wait_' + (tgId || chat));
        text = `🔤 كلمات البحث (${kw.length}):\n` + kw.map((x, i) => `${i + 1}. ${x}`).join('\n') + '\n\nاضغط على كلمة لحذفها.';
        const rows = [];
        for (let i = 0; i < kw.length; i += 2) rows.push(kw.slice(i, i + 2).map((x, j) => ({ text: '✕ ' + x, callback_data: `dk:x${i + j}` })));
        kb = [[{ text: '➕ أضف كلمة', callback_data: 'dk:add' }], ...rows.slice(0, 30), [{ text: '📡 المصادر', callback_data: 'src' }]];
      }
    } else if (k === 'rq') {
      const now = Date.now(), H = 3600e3;
      if (ad.owner) {
        if (arg === 'n') this.rqSet({ mode: 'normal', ecoUntil: 0 });
        if (arg === 'e') this.rqSet({ mode: 'eco' });
        if (arg === 'f') this.rqSet({ fastOff: this.rqCfg().fastOff ? 0 : 1 });
        if (arg === 'z') this.rqSet({ freezeUntil: now + (+v.split(':')[2] || 1) * H });
        if (arg === 'u') this.rqSet({ freezeUntil: 0 });
        if (arg === 'a') this.rqSet({ auto: this.rqCfg().auto ? 0 : 1 });
        if (arg === 'i') this.rqSet({ iv: ['auto', '10', '20', '30', '60'].includes(v.split(':')[2]) ? v.split(':')[2] : 'auto', fastOff: 0 });
        if (arg === 'x') { this.rqSet({ stopped: 1 }); this.evAdd('rq_stop'); }
        if (arg === 'r') this.rqSet({ stopped: 0, freezeUntil: 0 });
      }
      await this.readsFlush(true);
      try { await this.cfReads(arg === 'cf'); } catch (_) { /* */ }
      const c = this.rqCfg(), rd = this.readsToday(), eff = this.readsEff(), pct = Math.round(100 * eff / 5e6);
      const cf = this._cf && this._cf.d === this.utcDay() ? this._cf : null;
      const subs = this.evBy('rs', 1).slice(0, 7);
      const runs = k => this.evBy(k, 1).reduce((a, x) => a + x.n, 0), cd = Object.fromEntries(this.evBy('cron_disp', 1).map(x => [x.v, x.n]));
      const lastRun = Math.max(+((this.one(`SELECT v FROM meta WHERE k='rq_seen_h'`) || {}).v || 0), +((this.one(`SELECT v FROM meta WHERE k='rq_seen_f'`) || {}).v || 0));
      const runLine = `\n\n🛰 الجولات اليوم: ساعية ${runs('run_h')} • سريعة ${runs('run_f')} — منها بمنبّه Cloudflare: ${(cd.h || 0) + (cd.f || 0)}${this.env.GH_TOKEN ? '' : ' (⚠️ أضف GH_TOKEN لتفعيله)'}\n🕒 آخر جولة: ${lastRun ? new Date(lastRun + 3 * 3600e3).toISOString().slice(11, 16) : '—'}`;
      const by = this.evBy('rr', 1), tot = by.reduce((a, x) => a + x.n, 0) || 1;
      const days = this.q(`SELECT day, SUM(n) n FROM ev WHERE k='rr' AND day>? GROUP BY day ORDER BY day DESC`, this.dayDm(7));
      const hm = t => new Date(t + 3 * H).toISOString().slice(11, 16);
      const bar = '▰'.repeat(Math.min(10, Math.round(pct / 10))) + '▱'.repeat(Math.max(0, 10 - Math.round(pct / 10)));
      const wEff = this.writesEff(), wp = Math.round(100 * wEff / 1e5), fk = n => n >= 1000 ? (n / 1000).toFixed(1) + ' ألف' : String(n);
      const wb = '▰'.repeat(Math.min(10, Math.round(wp / 10))) + '▱'.repeat(Math.max(0, 10 - Math.round(wp / 10)));
      const wtE = Object.entries(rd.wt || {}).sort((a, b) => b[1] - a[1]).slice(0, 6), wsum = Object.values(rd.wt || {}).reduce((a, b) => a + b, 0) || 1, wsE = Object.entries(rd.ws || {}).sort((a, b) => b[1] - a[1]).slice(0, 6);
      const wText = `✍️ الكتابات (حدها المجاني 100 ألف صف يومياً — وهي الأضيق)\nاليوم: ${fk(wEff)} (${wp}%)\n${wb}\n` +
        (cf && cf.w != null ? `📡 رقم Cloudflare: ${fk(cf.w)} • عدّادنا: ${fk(rd.wn || 0)}\n` : `ℹ️ عدّادنا فقط: ${fk(rd.wn || 0)}\n`) +
        (wtE.length ? 'حسب الجزء:\n' + wtE.map(([t, n]) => `• ${this.readTagName(t)}: ${fk(n)} (${Math.round(100 * n / wsum)}%)`).join('\n') + '\n' : '') +
        (wsE.length ? '🔬 أعلى العمليات:\n' + wsE.map(([t, n]) => `• ${t}: ${fk(n)}`).join('\n') + '\n' : '') +
        `المتوقع لنهاية اليوم: ${this.writesProj()}%\nالحماية: تحذير 50% • 🟡 اقتصادي 70% • 🧊 تجميد 80%\n\n`;
      text = wText + `🧯 القراءات (حد Cloudflare المجاني: 5 ملايين صف يومياً، يُصفَّر 3:00 فجراً)\n\nاليوم: ${(eff / 1e6).toFixed(2)} مليون (${pct}%)\n${bar}\n` +
        (cf ? `📡 رقم Cloudflare: ${(cf.n / 1e6).toFixed(2)} م • عدّادنا: ${(rd.n / 1e6).toFixed(2)} م` : this.env.CF_API_TOKEN ? `⚠️ تعذّر رقم Cloudflare: ${(this._cf || {}).err || '…'}` : `ℹ️ العدّاد التقريبي (لرقم Cloudflare الدقيق أضف مفتاح التحليلات)`) +
        (cf && cf.n > rd.n ? `\n❓ غير منسوب: ${((cf.n - rd.n) / 1e6).toFixed(2)} م (${Math.round(100 * (cf.n - rd.n) / cf.n)}%) — قراءات لم يلتقطها العدّاد (إقلاع/ترحيل/نوم الخادم)` : '') +
        `\n\nحسب الجزء (اليوم):\n` +
        (by.map(x => `• ${this.readTagName(x.v)}: ${x.n >= 1e6 ? (x.n / 1e6).toFixed(2) + ' م' : Math.round(x.n / 1e3) + ' ألف'} (${Math.round(100 * x.n / tot)}%)`).join('\n') || 'لا قراءات مسجّلة بعد.') +
        runLine + (subs.length ? '\n\n🔬 أعلى العمليات:\n' + subs.map(x => `• ${x.v}: ${x.n >= 1e6 ? (x.n / 1e6).toFixed(2) + ' م' : Math.round(x.n / 1e3) + ' ألف'}`).join('\n') : '') +
        (days.length > 1 ? '\n\nآخر الأيام:\n' + days.map(d => `• ${d.day.slice(5)}: ${(d.n / 1e6).toFixed(2)} م`).join('\n') : '') +
        `\n\nالمتوقع لنهاية اليوم: ${this.readsProj()}%\nالوضع: ${c.stopped ? '⛔ متوقف يدوياً حتى تضغط «تشغيل»' : c.frozen ? `🧊 مجمّد حتى ${hm(c.freezeUntil)}` : c.eco ? '🟡 اقتصادي' + (c.mode !== 'eco' && c.ecoUntil > now ? ' (تلقائي حتى 3:00)' : '') : '🟢 عادي'}\n⏱ الجلب السريع الآن: ${(() => { const f = this.fastIv(); return (f.iv ? (f.iv >= 60 ? 'كل ساعة (الساعي فقط)' : 'كل ' + f.iv + ' دقيقة') : 'متوقف') + ' (' + f.why + ')'; })()}\nالجدول التلقائي: أقل من 40% ← 10 د • 40–60% ← 20 • 60–75% ← 30 • 75–90% ← 60 • 90%+ ← توقف\nالحماية التلقائية عند 80%: ${c.auto ? '✅ مفعّلة' : '⬜ معطّلة'}\n\n` +
        `🟡 الاقتصادي: يوقف الجلب السريع والبحث التلقائي عن الملفات، والنشر في القناة كل 10 دقائق بدل 3، ومهام المكتبة كل 8 ساعات.\n🧊 التجميد: يوقف الجلب ومهام المكتبة والنشر في القناة كلياً للمدة المختارة؛ التطبيق والبوت يبقيان يعملان.\n\nتحذير عند 50% • 🟡 اقتصادي تلقائي عند 70% • ⏱ جلب ساعي وقناة كل 30 دقيقة عند 80% • 🧊 تجميد عند 90% حتى 3:00 فجراً.`;
      const ivb = (x, t) => ({ text: (String(c.iv) === x ? '• ' : '') + t, callback_data: 'rq:i:' + x });
      kb = ad.owner ? [[ivb('auto', '🤖 تلقائي'), ivb('10', '10د'), ivb('20', '20د'), ivb('30', '30د'), ivb('60', '60د')],
        [c.stopped ? { text: '▶️ تشغيل', callback_data: 'rq:r' } : { text: '⛔ إيقاف كل الجلب', callback_data: 'rq:x' }],
        [{ text: (c.eco ? '' : '• ') + '🟢 عادي', callback_data: 'rq:n' }, { text: (c.mode === 'eco' ? '• ' : '') + '🟡 اقتصادي', callback_data: 'rq:e' }],
        [{ text: '🧊 تجميد ساعة', callback_data: 'rq:z:1' }, { text: '3 ساعات', callback_data: 'rq:z:3' }, { text: '6 ساعات', callback_data: 'rq:z:6' }],
        ...(c.frozen ? [[{ text: '❄️ إلغاء التجميد', callback_data: 'rq:u' }]] : []),
        [{ text: c.auto ? '🤖 أوقف الحماية التلقائية' : '🤖 فعّل الحماية التلقائية', callback_data: 'rq:a' }],
        [{ text: '🔄 تحديث', callback_data: 'rq' }], back] : [[{ text: '🔄 تحديث', callback_data: 'rq' }], back];
    } else if (k === 'qs') {
      const by = e => this.evBy(e, days);
      const tot = this.evSum('q', days), srcs = Object.fromEntries(by('q_src').map(x => [x.v, x.n]));
      const top = by('q').slice(0, 15), zero = by('q0').slice(0, 10);
      text = `🔍 ماذا يبحث المستخدمون — ${days === 1 ? 'اليوم' : 'آخر ' + days + ' يوماً'}\n\nالمجموع: ${tot} بحث (التطبيق ${srcs.app || 0} • البوت ${srcs.bot || 0} • من المحادثات ${srcs.inline || 0})\n\n` +
        (top.length ? 'الأكثر بحثاً:\n' + top.map((x, i) => `${i + 1}. ${x.v} — ${x.n}`).join('\n') : 'لا يوجد بحث بعد.') +
        (zero.length ? '\n\n❌ بحثوا ولم يجدوا شيئاً (فرص لمصادر جديدة):\n' + zero.map(x => `• ${x.v} — ${x.n}`).join('\n') : '');
      kb = [per('qs', days), [{ text: '🔄 تحديث', callback_data: v }], back];
    } else if (k === 'tl') {   // 4.0.9: ما تعلّمه التطبيق من تعديلات الأدمن
      const parts = v.split(':');
      if (arg === 'k' && ad.owner) { const a = this.promoKeep().filter((_, i) => i !== +parts[2]); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('promo_keep',?)`, JSON.stringify(a)); this._pk = null; }
      if (arg === 'o' && ad.owner) { const a = this.orgLearned().filter((_, i) => i !== +parts[2]); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('org_learn',?)`, JSON.stringify(a)); this._ol = null; }
      if (arg === 's' && ad.owner) this.run(`UPDATE sources SET okn=0 WHERE id=?`, +parts[2]);
      if (arg === 'a' && ad.owner) {   // 4.0.22: تراجع عن توقيع تعلّمه الخادم ← لا يُحذف ولا يُتعلَّم مجدداً
        const A = this.promoAuto(), x = A[+parts[2]];
        if (x) { A.splice(+parts[2], 1); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('promo_auto',?)`, JSON.stringify(A)); const K = this.promoKeep(); K.push(x.l); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('promo_keep',?)`, JSON.stringify(K.slice(-300))); this._pk = null; this._pa = null; }
      }
      if (arg === 'w') { text = this.learnText(7); kb = [[{ text: '↩ رجوع', callback_data: 'tl' }]]; return this.botShow(chat, mid, text, kb); }
      const keep = this.promoKeep(), orgs = this.orgLearned(), srcs = this.q(`SELECT id, name, value, okn FROM sources WHERE okn>=5 ORDER BY okn DESC LIMIT 15`);
      let sl = 0; try { sl = Object.keys(JSON.parse((this.one(`SELECT v FROM meta WHERE k='spec_learn'`) || {}).v || '{}')).length; } catch (_) { /* */ }
      const ev = Object.fromEntries(this.evBy('rev_edit', 30).map(x => [x.v, x.n]));
      const mE = k2 => this.evSum(k2, 30), mn = Object.fromEntries(this.evBy('media_new', 30).map(x => [x.v, x.n])), tc = Object.fromEntries(this.evBy('tender_cancel', 30).map(x => [x.v, x.n]));
      const mediaLine = `\n\n📎 المرفقات (30 يوماً): ملفات ${mn.doc || 0} • صور كملفات ${mn.img || 0} • جُلب ${mE('media_ok')} • فشل ${mE('media_fail')} • فُتح ${mE('media_open')}\n🧾 طلبات عروض أسعار: ${mE('rfq')}\n❌ تنويهات إلغاء: ${(tc.linked || 0) + (tc.alone || 0)} (رُبط منها بالأصلية ${tc.linked || 0})`;
      const pa = this.promoAuto();
      text = `🧠 ماذا تعلّم التطبيق من تعديلاتك\n\n✂️ تواقيع تعلّمها وحده (تُحذف تلقائياً): ${pa.length}\n↩️ أسطر لا تُحذف بعد الآن: ${keep.length}\n🏢 جهات معروفة: ${orgs.length}\n🏷 كلمات اختصاص متعلَّمة: ${sl}\n✅ مصادر موثوقة (5 موافقات دون تعديل): ${srcs.length}\n🗄 مناقصات فارغة أُرشفت تلقائياً (30 يوماً): ${this.evSum('tender_empty', 30)}\n\n✏️ تعديلاتك (30 يوماً): مسمى ${ev.title || 0} • جهة ${ev.org || 0} • نص ${ev.text || 0} • اختصاص ${ev.specs || 0} • محافظة ${ev.govs || 0}\n\n` +
        (orgs.length ? '🏢 آخر الجهات:\n' + orgs.slice(-8).map(o => '• ' + o).join('\n') + '\n\n' : '') + (keep.length ? '↩️ آخر الأسطر المحمية:\n' + keep.slice(-5).map(o => '• ' + o.slice(0, 60)).join('\n') + '\n\n' : '') +
        (srcs.length ? '✅ المصادر الموثوقة:\n' + srcs.map(r => `• ${String(r.name || r.value).slice(0, 30)} (${r.okn})`).join('\n') : '') + mediaLine + (ad.owner ? '\n\nلإلغاء شيء تعلّمه اضغط ✖ بجانبه:' : '');
      kb = [[{ text: '📊 تقرير التعلّم الذاتي (7 أيام)', callback_data: 'tl:w' }], ...(ad.owner ? pa.slice(-5).map(x => [{ text: '✖ ✂️ ' + x.l.slice(0, 28), callback_data: 'tl:a:' + pa.indexOf(x) }]) : []), ...(ad.owner ? [...orgs.slice(-6).map(o => [{ text: '✖ ' + o.slice(0, 30), callback_data: 'tl:o:' + orgs.indexOf(o) }]), ...keep.slice(-4).map(o => [{ text: '✖ ↩️ ' + o.slice(0, 28), callback_data: 'tl:k:' + keep.indexOf(o) }]), ...srcs.slice(0, 5).map(r => [{ text: '✖ ✅ ' + String(r.name || r.value).slice(0, 26), callback_data: 'tl:s:' + r.id }])] : []), [{ text: '🔄 تحديث', callback_data: 'tl' }, { text: '🔎 المراجعة', callback_data: 'r:0' }]];
    } else if (k === 'nt') {   // 4.0.8: جودة إشعارات التطبيق
      const m = Object.fromEntries(this.evBy('nt', days).map(x => [x.v, x.n]));
      const g = Object.fromEntries(this.evBy('gender', 3650).map(x => [x.v, x.n]));
      const sent = m.sent || 0, nope = m.nope_n || 0, pc = x => sent ? Math.round(100 * (x || 0) / sent) + '%' : '—';
      text = `🔔 إشعارات الفرص — ${days === 1 ? 'اليوم' : 'آخر ' + days + ' يوماً'}\n\n📨 أُرسل: ${sent} فرصة في الإشعارات\n` +
        `• 🎯 اختصاصه: ${m.spec || 0} (${pc(m.spec)})\n• 📄 سيرته 70%+: ${m.cv || 0} (${pc(m.cv)})\n• 🔎 بحث محفوظ: ${m.saved || 0} (${pc(m.saved)})\n\n` +
        `🚫 استُبعد قبل الإرسال:\n• بلا مسمى: ${m.s_untitled || 0}\n• تدريبات (المفتاح معطّل): ${m.s_train || 0}\n• موجّه للجنس الآخر: ${m.s_gender || 0}\n• خارج محافظاته: ${m.s_gov || 0}\n• خارج اهتماماته: ${m.s_nospec || 0}\n• اختصاص من النص لا من المسمى: ${m.s_weak || 0}\n• إعلان عام (+3 اختصاصات): ${m.s_wide || 0}\n• خارج سوريا: ${m.s_abroad || 0}\n• تعلّم من «لا تناسبني»: ${m.s_learn || 0}\n\n` +
        `🔔 ظهرت كإشعار مستقل: ${m.shown || 0} (في ${m.batches || 0} دفعة) • في «و X أخرى»: ${m.more || 0}\n👆 فُتحت من الإشعار: ${m.open || 0} (${m.shown ? Math.round(100 * (m.open || 0) / m.shown) + '%' : '—'}) — اختصاص ${m.open_spec || 0} • سيرة ${m.open_cv || 0} • بحث ${m.open_saved || 0}\n🔖 حُفظت من الإشعار: ${m.save || 0}\n\n` +
        `👎 «لا تناسبني»: ${m.nope_clicks || 0} ضغطة على ${nope} فرصة (${pc(nope)} من المرسل)\n   حسب السبب: اختصاص ${m.nope_spec || 0} • سيرة ${m.nope_cv || 0} • بحث ${m.nope_saved || 0} • محافظة فقط ${m.nope_gov || 0}\n\n` +
        `👤 الجنس (كل الوقت): ذكر ${g['1'] || 0} • أنثى ${g['2'] || 0} • لم يحدد ${g['3'] || 0}`;
      kb = [per('nt', days), [{ text: '🔄 تحديث', callback_data: v }], back];
    } else if (k === 'ap') {
      const since = Date.now() - Math.max(days, 30) * DAY;
      const M = { link: '🔗 رابط', mail: '📧 إيميل', wa: '💬 واتساب', call: '📞 اتصال', form: '📋 نموذج' };
      const meth = this.evBy('apply_click', days).map(x => `${M[x.v] || x.v} ${x.n}`).join(' • ');
      const tops = this.q(`SELECT j.id, j.title, j.org, j.specs, a.n, COALESCE(v.n,0) vw FROM job_ev a JOIN jobs j ON j.id=a.job_id LEFT JOIN job_ev v ON v.job_id=a.job_id AND v.k='view'
        WHERE a.k='apply' AND j.created>? ORDER BY a.n DESC LIMIT 10`, since);
      const orgs = {}, sps = {};
      for (const r of this.q(`SELECT j.org, j.specs, a.n FROM job_ev a JOIN jobs j ON j.id=a.job_id WHERE a.k='apply' AND j.created>?`, since)) {
        if (r.org) orgs[r.org] = (orgs[r.org] || 0) + r.n;
        for (const sp of String(r.specs || '').split(',').filter(x => x && x !== 'other')) sps[sp] = (sps[sp] || 0) + r.n;
      }
      const tl = o => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 6);
      text = `📨 التقديم — ${days === 1 ? 'اليوم' : 'آخر ' + days + ' يوماً'}\n\n🖱 ضغطات «قدّم»: ${this.evSum('apply_click', days)}${meth ? '\n' + meth : ''}\n✔ سجّلوا في «طلباتي» أنهم قدّموا: ${this.evSum('applied', days)}\n📎 إيميلات أُرفقت بها السيرة تلقائياً: ${this.evSum('cv_attach', days)}\n⭐ مساعد التقديم (البوت): مفعّل لدى ${(this.one(`SELECT COUNT(*) n FROM bot_subs WHERE sl=1 AND active=1`) || {}).n || 0} • قوائم أُرسلت ${this.evSum('sl_sent', days)} • «قدّمت» ${this.evSum('bot_applied', days)} • «احفظ» ${this.evSum('bot_saved', days)} • تذكيرات ${this.evSum('bot_remind', days)}\n📄 سيرة ثانية مرفوعة: ${(this.one(`SELECT COUNT(*) n FROM accounts WHERE cv2_profile IS NOT NULL AND cv2_profile<>''`) || {}).n || 0} حساباً • رفع سِيَر: ${this.evSum('cv_up', days)}\n📨 إعلانات حُوِّلت للبوت: ${this.evSum('fwd', days)} (${this.evBy('fwd', days).map(x => ({ found: 'موجود عندنا', new: 'جديد', notjob: 'ليس إعلاناً', learn: 'تعليمي', expired: 'منتهٍ', blocked: 'محجوب', short: 'قصير', limit: 'تجاوز الحد' }[x.v] || x.v) + ' ' + x.n).join(' • ') || '—'})\n🤝 من المستخدمين: ${this.evSum('fwd_by', days)} جديد • نُشر منها ${this.evSum('fwd_pub', days)} • المساهمون ${this.evBy('fwd_by', days).length}\n♻️ أُعيد نشره بعد حذف: ${this.evSum('restored', days)}\n🖼 مشاركة الفرص كصورة: ${this.evSum('job_img', days)} • فتحوا الفرصة من الصورة: ${(this.one(`SELECT SUM(n) n FROM ev WHERE k='job_view' AND v='img' AND day>?`, this.dayDm(days)) || {}).n || 0}\n\n` +
        (tops.length ? 'الأكثر تقديماً:\n' + tops.map((r, i) => `${i + 1}. ${this.unNorm('', r.title).slice(0, 50)}${r.org ? ' — ' + String(r.org).slice(0, 25) : ''} — ${r.n} ضغطة${r.vw ? ` من ${r.vw} مشاهدة (${Math.round(100 * r.n / r.vw)}%)` : ''}`).join('\n') : 'لا يوجد تقديم مسجّل بعد.') +
        (tl(orgs).length ? '\n\n🏢 الجهات الأكثر طلباً:\n' + tl(orgs).map(([o, n]) => `• ${o} — ${n}`).join('\n') : '') +
        (tl(sps).length ? '\n\n🏷 الاختصاصات:\n' + tl(sps).map(([sp, n]) => `• ${LABELS.specs[sp] || sp} — ${n}`).join('\n') : '');
      kb = [per('ap', days), [{ text: '🔄 تحديث', callback_data: v }], back];
    } else if (k === 'ws') {
      if (arg === 'off' && ad.owner) { this.run(`UPDATE sources SET enabled=0 WHERE id=?`, +v.split(':')[2]); this.evAdd('src_off_bad'); }
      const by = e => Object.fromEntries(this.evBy(e, 90).map(x => [x.v, x.n]));
      const rej = by('src_rej'), blk = by('src_blocked'), fl = by('src_flag'), hd = by('src_held');
      const rows = this.q(`SELECT id, name, value, trust, tn, total, rejected FROM sources WHERE enabled=1 AND trust IS NOT NULL AND tn>=10 ORDER BY trust ASC LIMIT 10`);
      const best = this.q(`SELECT name, value, trust FROM sources WHERE enabled=1 AND trust IS NOT NULL AND tn>=20 ORDER BY trust DESC LIMIT 5`);
      text = `🏚 أسوأ المصادر (درجة الثقة من 100)\nتُحسب يومياً: المقبول مقابل غير الوظيفي، والمرفوض في المراجعة، والمحجوب بالفلتر، والمُبلَّغ عنه.\n\n` +
        (rows.map((r, i) => `${i + 1}. ${r.name || r.value} — ${Math.round(r.trust * 100)}\n   قُبل ${r.total || 0} • غير وظيفي ${r.rejected || 0}${rej[r.id] ? ' • مرفوض ' + rej[r.id] : ''}${blk[r.id] ? ' • محجوب ' + blk[r.id] : ''}${hd[r.id] ? ' • للمراجعة ' + hd[r.id] : ''}${fl[r.id] ? ' • بلاغات ' + fl[r.id] : ''}`).join('\n') || 'لا توجد بيانات كافية بعد (تظهر المصادر بعد 10 منشورات).') +
        (best.length ? '\n\n⭐ الأكثر ثقة:\n' + best.map(r => `• ${r.name || r.value} — ${Math.round(r.trust * 100)}`).join('\n') : '') +
        (arg === 'off' ? '\n\n⏸ أُوقف المصدر.' : '');
      kb = [...(ad.owner ? rows.map((r, i) => [{ text: `${i + 1}) ⏸ إيقاف ${String(r.name || r.value).slice(0, 22)}`, callback_data: 'ws:off:' + r.id }]) : []), [{ text: '🔄 تحديث', callback_data: 'ws' }], back];
    } else if (k === 'mf') {
      const by = e => this.evBy(e, 7).map(x => `${{ female: 'إناث', religious: 'ديني', words: 'كلمات', learn: 'ملفات' }[x.v] || x.v} ${x.n}`).join(' • ');
      const held = n(`SELECT COUNT(*) n FROM jobs WHERE hidden=5`), lh = n(`SELECT COUNT(*) n FROM learn WHERE hidden=5`);
      const kw = this.modKw();
      text = `🛡 فلتر المحتوى — آخر 7 أيام\n\n⛔ محجوب تلقائياً: ${this.evSum('mod_block', 7)}${by('mod_block') ? ' (' + by('mod_block') + ')' : ''}\n⏳ أُرسل لمراجعتك: ${this.evSum('mod_hold', 7)}${by('mod_hold') ? ' (' + by('mod_hold') + ')' : ''}\n\nبانتظار قرارك الآن:\n• فرص: ${held}\n• ملفات دينية: ${lh}\n\n🚫 كلماتك الإضافية: ${(kw.block || []).length} للحجب • ${(kw.review || []).length} للمراجعة\n🕌 مصادر دينية موثوقة: ${n(`SELECT COUNT(*) n FROM sources WHERE relok=1`)}\n\nالقواعد: الحجب للمحسوم (خمور، قمار، محتوى للبالغين، تزوير، تهريب، تسويق هرمي)، والمراجعة لما فيه احتمال، وللإعلانات الموجّهة للإناث من غير الجهات الرسمية، وللمحتوى الديني.`;
      kb = [[{ text: `⏳ المراجعة (${this.reviewCount(0)})`, callback_data: 'r:0' }, { text: '⛔ المحجوب', callback_data: 'mb' }],
        [{ text: '🚫 الكلمات', callback_data: 'mk' }, { text: '🕌 المصادر الدينية', callback_data: 'rl' }], [{ text: `📚 ملفات بانتظارك (${lh})`, callback_data: 'lh' }], back];
    } else if (k === 'mb') {
      if (arg === 'r') { const id = +v.split(':')[2]; const now = Date.now(); this.run(`UPDATE jobs SET hidden=0, unhid=?, updated=? WHERE id=? AND hidden=6`, now, now, id); this.run(`INSERT INTO chan_review(job_id,state,contact,at,by) VALUES(?,1,'',?,?) ON CONFLICT(job_id) DO UPDATE SET state=1, at=excluded.at, by=excluded.by`, id, now, ad.email); this.evAdd('mod_restore'); }
      const rows = this.q(`SELECT id, title, org, mod_why, src FROM jobs WHERE hidden=6 ORDER BY id DESC LIMIT 10`);
      text = `⛔ المحجوب بالفلتر (آخر 10)\n\n` + (rows.map((r, i) => `${i + 1}. ${String(r.title).slice(0, 60)}${r.org ? ' — ' + String(r.org).slice(0, 25) : ''}\n   ${String(r.mod_why || '').slice(0, 120)} • ${r.src || ''}\n   ${SITE}/j/${r.id}`).join('\n') || 'لا يوجد.') + (arg === 'r' ? '\n\n↩ أُظهرت الفرصة.' : '');
      kb = [...rows.map((r, i) => [{ text: `${i + 1}) ↩ إظهار`, callback_data: 'mb:r:' + r.id }]), [{ text: '🛡 الفلتر', callback_data: 'mf' }], back];
    } else if (k === 'mk') {
      if (arg === 'add') { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'mk_wait_' + chat, String(Date.now())); text = '✍️ أرسل الكلمات، كل كلمة في سطر:\n+كلمة ← تُحجب تلقائياً\n?كلمة ← تذهب لمراجعتك\n!كلمة ← ✏️ استثناء: أوقف كلمة من القائمة المدمجة\n-كلمة ← تُحذف من قائمتك (وتُلغي الاستثناء)\n\nمثال:\n+شيشة\n?نادي ليلي\n!محادثات\n-مساج'; kb = [[{ text: 'إلغاء', callback_data: 'mk' }]]; return this.botShow(chat, mid, text, kb); }
      const kw = this.modKw();
      const ws = this.evBy('mod_word', 7), ok = Object.fromEntries(this.evBy('mod_word_ok', 7).map(x => [x.v, x.n]));
      text = `🚫 كلماتك الإضافية للفلتر\n(تُضاف إلى القائمة الأساسية المدمجة)\n\n⛔ للحجب: ${(kw.block || []).join('، ') || '—'}\n\n⏳ للمراجعة: ${(kw.review || []).join('، ') || '—'}\n\n✏️ استثناءات (كلمات مدمجة أوقفتَها): ${(kw.allow || []).join('، ') || '—'}` +
        `\n\n📊 الكلمات التي أوقفت إعلانات — آخر 7 أيام:\n` + (ws.length ? ws.slice(0, 12).map(x => `• ${x.v}: أوقفت ${x.n}${ok[x.v] ? ' • وافقتَ على ' + ok[x.v] : ''}${ok[x.v] && ok[x.v] >= x.n * 0.7 && x.n >= 3 ? ' ⚠️ غالباً إيقاف خاطئ — فكّر باستثنائها' : ''}`).join('\n') : 'لا شيء.');
      kb = [[{ text: '✍️ إضافة / حذف / ✏️ استثناءات', callback_data: 'mk:add' }], [{ text: '🛡 الفلتر', callback_data: 'mf' }], back];
    } else if (k === 'rl') {
      if (arg === 't' && ad.owner) this.run(`UPDATE sources SET relok=1-COALESCE(relok,0) WHERE id=?`, +v.split(':')[2]);
      const page = Math.max(0, +v.split(':')[3] || 0);
      const rows = this.q(`SELECT id, name, value, relok FROM sources WHERE enabled=1 AND COALESCE(purpose,'jobs')='learn' ORDER BY relok DESC, name LIMIT 13 OFFSET ?`, page * 12);
      text = `🕌 المصادر الدينية الموثوقة\n\nالمحتوى الديني لا يُنشر إلا بموافقتك، إلا ما جاء من مصدر تعلّم سوري معروف وثقة وسمته هنا ✅.\nاضغط على المصدر لتبديل الوسم.\n\n` + (rows.slice(0, 12).map(r => `${r.relok ? '✅' : '⬜'} ${r.name || r.value}`).join('\n') || 'لا توجد مصادر تعلّم بعد.');
      const nav = []; if (page > 0) nav.push({ text: '➡ السابق', callback_data: `rl:p:0:${page - 1}` }); if (rows.length > 12) nav.push({ text: 'التالي ⬅', callback_data: `rl:p:0:${page + 1}` });
      kb = [...rows.slice(0, 12).map(r => [{ text: `${r.relok ? '✅' : '⬜'} ${String(r.name || r.value).slice(0, 35)}`, callback_data: `rl:t:${r.id}:${page}` }]), ...(nav.length ? [nav] : []), [{ text: '🛡 الفلتر', callback_data: 'mf' }], back];
    } else if (k === 'lh') {
      const op = arg, id = +v.split(':')[2];
      if (op === 'ok') this.run(`UPDATE learn SET hidden=0, mod_why='✔ ' || COALESCE(mod_why,'') WHERE id=? AND hidden=5`, id);
      if (op === 'no') this.run(`UPDATE learn SET hidden=6 WHERE id=? AND hidden=5`, id);
      if (op === 'ok' || op === 'no') { await this.tgApi('editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: { inline_keyboard: [[{ text: op === 'ok' ? '✅ تمت الموافقة' : '❌ رُفض', callback_data: 'noop' }]] } }); return; }
      const rows = this.q(`SELECT id, title, provider, mod_why, link, rights FROM learn WHERE hidden=5 ORDER BY id DESC LIMIT 8`);
      await this.botShow(chat, mid, `📚 ملفات ومنشورات بانتظار موافقتك: ${n(`SELECT COUNT(*) n FROM learn WHERE hidden=5`)}\n(تُعرض 8 في كل مرة)`, [[{ text: '🔄 التالية', callback_data: 'lh' }, { text: '🛡 الفلتر', callback_data: 'mf' }]]);
      for (const r of rows) await this.tgApi('sendMessage', { chat_id: chat, text: `📘 ${String(r.title).slice(0, 150)}\n📡 ${r.provider || ''}\n🛡 ${String(r.mod_why || '').slice(0, 150)}\n${r.link || ''}`.slice(0, 3900), disable_web_page_preview: true,
        reply_markup: { inline_keyboard: [[{ text: '✅ موافقة', callback_data: 'lh:ok:' + r.id }, { text: '❌ رفض', callback_data: 'lh:no:' + r.id }]] } });
      return;
    } else if (k === 'rd' || k === 'ac') {
      const r = await this.rdrPanel(v, ad, tgId || chat, chat);
      if (r.sent) return;
      text = r.text; kb = [...r.kb, back];
    } else if (k === 'c') {
      if (arg === 'on' || arg === 'off') this.chanSet({ on: arg === 'on' });
      if (arg === 'mode') this.chanSet({ mode: cfg.mode === 'all' ? 'best' : 'all' });
      const c2 = this.chanCfg(), info = this.chanInfo(SITE);
      if (arg === 'reset') {
        text = `🧹 مسح القناة وإعادة النشر؟\n\nيحذف البوت كل منشوراته في ${c2.chat} (منشوراتك اليدوية لا تُمس)، ثم يعيد تثبيت ملف التطبيق ويعيد نشر ${info.fillCount} فرصة ومناقصة من آخر 7 أيام بالترتيب الزمني وبصمت (20 منشوراً بالدقيقة تقريباً). المشتركون لا يتأثرون.`;
        kb = [[{ text: '✅ نعم، امسح وأعد النشر', callback_data: 'c:reset!' }, { text: 'إلغاء', callback_data: 'c' }]];
        return this.botShow(chat, mid, text, kb);
      }
      if (arg === 'reset!') {
        const r = await this.chanReset(SITE);
        text = `🧹 حُذف ${r.deleted} منشور من ${r.total}.\n📌 ملف التطبيق: ${r.pin}\n📥 بدأت التعبئة: نُشر ${r.first && r.first.n || 0} حتى الآن، والباقي يُنشر تلقائياً كل دقيقة. سيصلك تنبيه عند الانتهاء.`;
        kb = [[{ text: '📣 القناة', callback_data: 'c' }], back];
        return this.botShow(chat, mid, text, kb);
      }
      if (arg === 'post!' || arg === 'hl!') {
        const r = await (await this.chanTick(SITE, arg === 'hl!' ? 'hl' : 'jobs')).json();
        text = r.ok ? (r.empty ? 'لا توجد فرص جديدة للنشر الآن.' : `✅ نُشرت ${r.n} ${arg === 'hl!' ? 'في منشور «أبرز الفرص»' : 'فرصة'}`) : '❌ ' + r.err;
        kb = [[{ text: '📣 القناة', callback_data: 'c' }], back];
      } else if (arg === 'post' || arg === 'hl') {
        text = arg === 'hl' ? `نشر «⭐ أبرز الفرص» الآن (بإشعار للمشتركين)؟` : `نشر ${Math.min(info.waiting, c2.mode === 'all' ? 15 : c2.n)} فرصة الآن في ${c2.chat}؟`;
        kb = [[{ text: '✅ نعم، انشر', callback_data: `c:${arg}!` }, { text: 'إلغاء', callback_data: 'c' }]];
      } else if (arg === 'next') {
        text = `👀 الدفعة القادمة (${info.next.length} من ${info.waiting} بانتظار النشر):\n\n` + (info.next.map((x, i) => `${i + 1}. ${x.title}${x.org ? ' — ' + x.org : ''}${x.contact ? ' 📞' : ''}`).join('\n') || 'لا شيء جديد');
        kb = [[{ text: '🚀 انشر الآن', callback_data: 'c:post' }], [{ text: '📣 القناة', callback_data: 'c' }], back];
      } else {
        const subs = (this.one(`SELECT n FROM ev WHERE k='chan_subs' ORDER BY day DESC LIMIT 1`) || {}).n || 0;
        text = `📣 قناة الوظائف ${c2.chat}\n\nالنشر التلقائي: ${c2.on ? '▶ يعمل' : '⏸ متوقف'}${info.fill && info.fill.on ? `\n📥 التعبئة جارية: نُشر ${info.fill.n}` : ''}\nالطريقة: ${c2.mode === 'all' ? 'كل فرصة ومناقصة فور التقاطها بصمت + «أبرز الفرص» بإشعار' : 'أبرز الفرص فقط'}\nالمواعيد: ${c2.times.join(' و ')} • حد يومي ${c2.cap}\n👥 المشتركون: ${subs}\n📤 نُشر خلال 24 ساعة: ${info.today}\n🕓 بانتظار النشر: ${info.waiting}\n⏳ بانتظار المراجعة: ${info.counts.pending}${info.err ? '\n⚠️ آخر خطأ: ' + info.err.err : ''}`;
        kb = [[{ text: '👀 الدفعة القادمة', callback_data: 'c:next' }, { text: '🚀 انشر الآن', callback_data: 'c:post' }], [{ text: '⭐ أبرز الفرص الآن', callback_data: 'c:hl' }],
          [{ text: c2.on ? '⏸ إيقاف النشر' : '▶ تشغيل النشر', callback_data: c2.on ? 'c:off' : 'c:on' }, { text: c2.mode === 'all' ? '🔁 أبرز الفرص فقط' : '🔁 كل الفرص فوراً', callback_data: 'c:mode' }],
          [{ text: '🧹 مسح القناة وإعادة النشر', callback_data: 'c:reset' }], back];
      }
    } else if (k === 'r') {
      const st = [0, 2, 3].includes(+arg) ? +arg : 0;
      const items = this.chanReviewList(st);
      const cnt = s => this.reviewCount(s);
      const name = { 0: '⏳ بانتظار المراجعة', 2: '🚫 المرفوضة', 3: '🗄 المؤرشفة' }[st];
      text = `${name}: ${items.length}${items.length > 8 ? ' (أعرض أحدث 8)' : ''}` + (st === 0 ? '\nما لا تراجعه خلال 5 أيام يُؤرشف تلقائياً.' : '');
      kb = [[{ text: `⏳ بانتظار (${cnt(0)})`, callback_data: 'r:0' }, { text: `🚫 مرفوضة (${cnt(2)})`, callback_data: 'r:2' }, { text: `🗄 مؤرشفة (${cnt(3)})`, callback_data: 'r:3' }], [{ text: '🧠 ماذا تعلّم التطبيق', callback_data: 'tl' }], back];
      await this.botShow(chat, mid, text, kb);
      for (const x of items.slice(0, 8)) {
        const t = `${x.title}${x.org ? '\n🏢 ' + x.org : ''}\n📞 ${x.contact}${x.expired ? '\n⏳ انتهى موعدها' : ''}${st ? `\n${st === 2 ? 'رُفضت' : 'أُرشفت'}: ${new Date(x.at + 3 * 3600e3).toISOString().slice(0, 10)} — ${String(x.by || '').replace(/@.*/, '')}` : ''}\n\n${String(x.text || '').slice(0, 900)}`;
        const bk = st === 0 ? [[{ text: '✅ موافق', callback_data: `ra:${x.id}` }, { text: '❌ رفض', callback_data: `rr:${x.id}` }]]
          : [[{ text: '↩ تراجع', callback_data: `ru:${x.id}` }, ...(x.expired ? [] : [{ text: '✅ موافق وانشر', callback_data: `ra:${x.id}` }])]];
        const lk = [...(x.url ? [{ text: '🔗 المنشور الأصلي', url: x.url }] : []), ...(x.raw ? [{ text: '📄 قبل التنظيف', callback_data: `rw:${x.id}` }] : [])];
        if (lk.length) bk.push(lk);
        await this.tgApi('sendMessage', { chat_id: chat, text: t.slice(0, 4000), disable_web_page_preview: true, reply_markup: { inline_keyboard: bk } });
      }
      return;
    } else if (k === 'bs') {
      const st = this.subStats(7);
      const bySrc = this.evBy('bot_sub', 30).map(x => `${x.v || 'مباشر'} ${x.n}`).join('، ');
      const recent = this.q(`SELECT name, uname, specs, govs, created, mode FROM bot_subs WHERE active=1 ORDER BY created DESC LIMIT 8`);
      text = `🤖 مشتركو البوت\n\n✅ فعّالون: ${st.total} • بدؤوا البوت: ${st.started}\n🆕 جدد خلال 7 أيام: ${st.fresh}\n🎯 وصلتهم فرصة هذا الأسبوع: ${st.reached}\n📨 رسائل فرص خلال 7 أيام: ${st.delivered}\n🚪 أوقفوا أو حظروا البوت: ${st.left}${bySrc ? '\n📍 مصدر الاشتراك (30 يوماً): ' + bySrc : ''}\n\n${this.botStats41()}\n\nآخر المشتركين:\n` +
        (recent.map(r => `• ${r.name || ''}${r.uname ? ' @' + r.uname : ''} — ${r.specs === 'all' ? 'كل الاختصاصات' : String(r.specs || '').split(',').map(x => LABELS.specs[x]).filter(Boolean).slice(0, 2).join('، ')} / ${r.govs === 'all' ? 'كل المحافظات' : String(r.govs || '').split(',').map(x => LABELS.govs[x]).filter(Boolean).slice(0, 2).join('، ')}`).join('\n') || '—');
      kb = [[{ text: '🔄 تحديث', callback_data: 'bs' }], back];
    } else if (k === 'lb') {
      const st = this.libStats(), cfg = this.libCfg();
      const rs = JSON.parse((this.one(`SELECT v FROM meta WHERE k='lib_restore'`) || {}).v || 'null');
      text = `📚 مكتبة الملفات\n${this.libPaused() ? '⏸ الجلب التلقائي متوقف (تشغيله من «👥 مجموعة المكتبة»)' : '▶️ الجلب التلقائي يعمل'}\n\nالمجموع: ${st.total}\n✅ مجانية: ${st.free} (في القناة القديمة @${cfg.lib}: ${st.pub})\n👥 في مجموعة المكتبة @${this.libGroup()}: ${(this.one(`SELECT COUNT(*) n FROM learn WHERE gmsg>0`) || {}).n || 0} • 📂 بلا تصنيف ${this.miscCount()}\n⚠️ محمية: ${st.prot}\n❔ غير معروفة: ${st.unk}\n🗄 في أرشيفك الخاص: ${st.arch}\n🤖 نسخة عند البوت: ${st.bot}\n\nمن أين جاءت:\n🎓 قنوات التعلّم: ${st.chan} (أسبوع: +${this.evSum('lib_chan', 7)})\n🔎 البحث عن الملفات: ${st.srch} (أسبوع: +${this.evSum('lib_srch_new', 7)} من ${this.evSum('lib_srch_q', 7)} بحث)${(() => { const q = this.libQueue(); return q.length ? `\n⏳ بحث بانتظار الجولة: ${q.map(x => '«' + x.q + '»').join('، ')}` : ''; })()}${rs ? `\n\n♻️ استعادة جارية إلى @${rs.to}` : ''}\n\nالمجانية فقط تُنشر في المكتبة العامة. المحمية وغير المعروفة في أرشيفك فقط.`;
      kb = [[{ text: `❔ غير معروفة (${st.unk})`, callback_data: 'lq:unk:0' }, { text: `⚠️ محمية (${st.prot})`, callback_data: 'lq:prot:0' }], [{ text: `✅ مجانية (${st.free})`, callback_data: 'lq:free:0' }],
        [{ text: '👥 مجموعة المكتبة', callback_data: 'lg' }, { text: `📁 أقسام المكتبة${this.secPending() ? ' (' + this.secPending() + ')' : ''}`, callback_data: 'ls' }],
        [{ text: `📂 ملفات بلا تصنيف (${this.miscCount()})`, callback_data: 'lu' }, { text: `🗂 أقسامي (${this.manSecs(true).length})`, callback_data: 'lk' }],
        [{ text: `🧾 قرار الحقوق حسب المصدر (${st.unk})`, callback_data: 'lv' }],
        [{ text: '🔎 ابحث عن ملفات', callback_data: 'lsq' }], [{ text: '♻️ استعادة المكتبة إلى قناة/مجموعة جديدة', callback_data: 'lr' }], [{ text: '🔄 تحديث', callback_data: 'lb' }], back];
    } else if (k === 'ls') {   // 4.0: أقسام بوتات المكتبات ← اختصاص / مستقل / إخفاء
      const parts = v.split(':');
      const specKb = (pre) => { const a = SPECS.map(sp => ({ text: String(LABELS.specs[sp.id] || sp.id).slice(0, 28), callback_data: `${pre}:${sp.id}` })); const rows = []; for (let i = 0; i < a.length; i += 2) rows.push(a.slice(i, i + 2)); return rows; };
      if (arg === 'm') {
        const id = +parts[2], to = parts[3];
        const sc = this.one(`SELECT key FROM lib_secs WHERE id=?`, id);
        if (sc) {
          this.run(`UPDATE lib_secs SET map=? WHERE id=?`, to, id);
          this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_regroup','1')`);
          if (to !== 'own' && to !== 'hide') this.run(`UPDATE learn SET specs=? WHERE sec=?`, ',' + to + ',', sc.key);
          this.evAdd('sec_map');
        }
      }
      if (arg === 'e') {
        const sc = this.one(`SELECT * FROM lib_secs WHERE id=?`, +parts[2]);
        if (!sc) return this.botShow(chat, mid, 'غير موجود.', [[{ text: '📁 الأقسام', callback_data: 'ls' }]]);
        const ex = this.q(`SELECT title FROM learn WHERE sec=? ORDER BY id DESC LIMIT 4`, sc.key).map(x => '• ' + String(x.title).slice(0, 50)).join('\n');
        text = `📁 القسم: ${sc.title}\n🤖 من: ${sc.bot || '—'} • ${sc.n} ملف\nالحالي: ${this.secMapLabel(sc.map || sc.auto || 'own')}${sc.map ? '' : sc.auto ? ' (تلقائي)' : ' (افتراضي)'}\n\nأمثلة:\n${ex || '—'}\n\nاختر اختصاصه، أو اتركه قسماً مستقلاً بموضوع خاص في المجموعة:`;
        kb = [...specKb(`ls:m:${sc.id}`), [{ text: '📁 قسم مستقل', callback_data: `ls:m:${sc.id}:own` }, { text: '🗑 إخفاء من المكتبة', callback_data: `ls:m:${sc.id}:hide` }], [{ text: '📁 الأقسام', callback_data: 'ls' }]];
        return this.botShow(chat, mid, text, kb);
      }
      const page = arg === 'p' ? Math.max(0, +parts[2] || 0) : 0;
      const rows = this.q(`SELECT id, title, bot, n, map, auto FROM lib_secs ORDER BY (map IS NULL AND auto IS NULL) DESC, n DESC LIMIT 11 OFFSET ?`, page * 10);
      const tot = n(`SELECT COUNT(*) n FROM lib_secs`), pend = this.secPending();
      text = `📁 أقسام بوتات المكتبات — ${tot} قسماً\n⏳ بلا ربط: ${pend} (تُنشر كأقسام مستقلة حتى تربطها)\n🔗 مربوطة باختصاص: ${n(`SELECT COUNT(*) n FROM lib_secs WHERE COALESCE(map,auto) NOT IN ('own','hide')`)} (منها تلقائي ${n(`SELECT COUNT(*) n FROM lib_secs WHERE map IS NULL AND auto IS NOT NULL`)})\n📁 مستقلة: ${n(`SELECT COUNT(*) n FROM lib_secs WHERE map='own'`)} • 🗑 مخفية: ${n(`SELECT COUNT(*) n FROM lib_secs WHERE map='hide'`)}${arg === 'm' ? '\n\n✅ حُفظ — تنتقل ملفاته لموضوعها مع الجولة القادمة.' : ''}\n\nاضغط القسم لتغيير ربطه:`;
      const nav = []; if (page > 0) nav.push({ text: '➡ السابق', callback_data: `ls:p:${page - 1}` }); if (rows.length > 10) nav.push({ text: 'التالي ⬅', callback_data: `ls:p:${page + 1}` });
      kb = [...rows.slice(0, 10).map(r => [{ text: `${r.map || r.auto ? '🔗' : '⏳'} ${String(r.title).slice(0, 26)} (${r.n}) ← ${this.secMapLabel(r.map || r.auto || 'own').slice(0, 18)}`, callback_data: 'ls:e:' + r.id }]), ...(nav.length ? [nav] : []), [{ text: '📚 المكتبة', callback_data: 'lb' }]];
    } else if (k === 'lk') {   // 4.2.2: إدارة الأقسام اليدوية
      const parts = v.split(':'), id = +parts[2];
      const sc = id ? this.one(`SELECT * FROM lib_secs WHERE id=? AND man=1`, id) : null;
      if (arg === 'new') { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'lc_wait_' + chat, JSON.stringify({ f: 0, at: Date.now() })); return this.botShow(chat, mid, '✍️ اكتب اسم القسم الجديد (حتى 40 حرفاً).', [[{ text: '🗂 أقسامي', callback_data: 'lk' }]]); }
      if (sc && arg === 'h') this.run(`UPDATE lib_secs SET kbh=? WHERE id=?`, sc.kbh ? 0 : 1, id);
      if (sc && arg === 'u') this.run(`UPDATE lib_secs SET kord=(SELECT COALESCE(MAX(kord),0)+1 FROM lib_secs WHERE man=1) WHERE id=?`, id);
      if (sc && arg === 'r') { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'lk_ren_' + chat, JSON.stringify({ id, at: Date.now() })); return this.botShow(chat, mid, `✍️ اكتب الاسم الجديد لقسم «${sc.title}».`, [[{ text: '⬅ رجوع', callback_data: 'lk:e:' + id }]]); }
      if (sc && arg === 'g') {   // اختيار القسم الذي يُدمج فيه
        const a = [...this.manSecs(true).filter(x => x.id !== id).map(x => ({ text: '📁 ' + String(x.title).slice(0, 22), callback_data: `lk:gx:${id}:c${x.id}` })), ...SPECS.map(sp => ({ text: String(LABELS.specs[sp.id] || sp.id).split(/\s+و|،/)[0].slice(0, 22), callback_data: `lk:gx:${id}:p${sp.id}` }))];
        const rows = []; for (let i = 0; i < a.length; i += 2) rows.push(a.slice(i, i + 2));
        return this.botShow(chat, mid, `🔀 دمج «${sc.title}» (${sc.n} ملف)\nاختر القسم اللي بتنتقل له ملفاته. بعد الدمج بينحذف «${sc.title}».`, [...rows, [{ text: '⬅ رجوع', callback_data: 'lk:e:' + id }]]);
      }
      if (sc && arg === 'gx') {
        const to = String(parts[3] || ''); let lbl = '';
        if (to[0] === 'c') {
          const t = this.one(`SELECT id, key, title FROM lib_secs WHERE id=? AND man=1`, +to.slice(1));
          if (t) { const c = (this.one(`SELECT COUNT(*) n FROM learn WHERE sec=?`, sc.key) || {}).n || 0; this.run(`UPDATE learn SET sec=? WHERE sec=?`, t.key, sc.key); this.run(`UPDATE lib_secs SET n=n+? WHERE id=?`, c, t.id); lbl = '📁 ' + t.title; }
        } else if (to[0] === 'p' && SPECS.some(sp => sp.id === to.slice(1))) {
          this.run(`UPDATE learn SET sec=NULL, specs=? WHERE sec=?`, ',' + to.slice(1) + ',', sc.key); lbl = String(LABELS.specs[to.slice(1)] || to.slice(1));
        }
        if (lbl) {
          this.run(`DELETE FROM lib_secs WHERE id=?`, id);
          this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_regroup','1')`);
          this.evAdd('lib_sec_merge');
          return this.botShow(chat, mid, `✅ دُمج «${sc.title}» في «${lbl}». الملفات تنتقل لموضوعها بالمجموعة مع الجولة القادمة.`, [[{ text: '🗂 أقسامي', callback_data: 'lk' }]]);
        }
      }
      const cur = id ? this.one(`SELECT * FROM lib_secs WHERE id=? AND man=1`, id) : null;
      if (cur && ['e', 'h', 'u'].includes(arg)) {
        const ex = this.q(`SELECT title FROM learn WHERE sec=? ORDER BY id DESC LIMIT 4`, cur.key).map(x => '• ' + String(x.title).slice(0, 50)).join('\n');
        text = `📁 ${cur.title}\n📄 ${cur.n} ملف • ${cur.kbh ? '🙈 مخفي من أزرار التصنيف (ملفاته باقية)' : '👁 ظاهر بأزرار التصنيف'}\n\nأمثلة:\n${ex || '—'}`;
        kb = [[{ text: '✏️ إعادة تسمية', callback_data: 'lk:r:' + id }, { text: '🔀 دمج في قسم آخر', callback_data: 'lk:g:' + id }],
          [{ text: cur.kbh ? '👁 إظهار بالأزرار' : '🙈 إخفاء من الأزرار', callback_data: 'lk:h:' + id }, { text: '⬆️ لأول الأزرار', callback_data: 'lk:u:' + id }],
          [{ text: '🗂 أقسامي', callback_data: 'lk' }]];
      } else {
        const rows = this.manSecs(true);
        text = `🗂 الأقسام اليدوية — ${rows.length}\nأقسام أضفتها بإيدك لتصنيف ملفات المكتبة. كل قسم بيصير موضوعاً بمجموعة المكتبة.\n(الاختصاصات الأساسية الـ${SPECS.length} ثابتة لأنها مستعملة بالتطبيق والفلاتر)`;
        kb = [...rows.slice(0, 40).map(r => [{ text: `${r.kbh ? '🙈' : '📁'} ${String(r.title).slice(0, 30)} (${r.n})`, callback_data: 'lk:e:' + r.id }]), [{ text: '➕ قسم جديد', callback_data: 'lk:new' }], [{ text: '📚 المكتبة', callback_data: 'lb' }]];
      }
    } else if (k === 'lu') {   // 4.0: ملفات «متفرقات» بلا قسم ولا اختصاص
      const parts = v.split(':');
      if (arg === 'more') {   // 4.2.2: كل الأقسام
        const id = +parts[2], r = this.one(`SELECT title FROM learn WHERE id=?`, id);
        await this.tgApi('editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: { inline_keyboard: this.libKb(id, r ? r.title : '', true) } });
        return;
      }
      if (arg === 'new') {   // 4.2.2: قسم جديد ← ننتظر الاسم
        const id = +parts[2], r = this.one(`SELECT title FROM learn WHERE id=?`, id);
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'lc_wait_' + chat, JSON.stringify({ f: id, at: Date.now() }));
        await this.tgApi('sendMessage', { chat_id: chat, text: `✍️ اكتب اسم القسم الجديد للملف:
«${String(r ? r.title : '').slice(0, 120)}»

(حتى 40 حرفاً، مثلاً: موارد بشرية)` });
        return;
      }
      if (arg === 's' || arg === 'mk') {   // 4.2.2: ضع الملف في قسم يدوي (موجود أو جديد بعد تأكيد التشابه)
        const id = +parts[2];
        let secId = +parts[3];
        if (arg === 'mk') {
          let w = null; try { w = JSON.parse((this.one(`SELECT v FROM meta WHERE k=?`, 'lc_name_' + chat) || {}).v || 'null'); } catch (_) { /* */ }
          this.run(`DELETE FROM meta WHERE k=?`, 'lc_name_' + chat);
          if (!w || w.f !== id || !w.name) return this.tgApi('sendMessage', { chat_id: chat, text: '⌛ انتهت العملية، اضغط «➕ قسم جديد» مرة ثانية.' });
          secId = this.manSecAdd(w.name);
        }
        const t = this.manSecPut(id, secId);
        await this.tgApi('editMessageText', { chat_id: chat, message_id: mid, text: String(this.one(`SELECT title FROM learn WHERE id=?`, id)?.title || '').slice(0, 200) + '\n\n' + (t ? `✅ صار في «📁 ${t}» — يُنقل لموضوعه بالمجموعة مع الجولة القادمة` : '❌ القسم غير موجود') });
        return;
      }
      if (arg === 'm' || arg === 'h') {
        const id = +parts[2];
        if (arg === 'm') this.libUseAdd('p:' + parts[3]);
        if (arg === 'h') this.run(`UPDATE learn SET nolib=1 WHERE id=?`, id);
        else this.run(`UPDATE learn SET specs=? WHERE id=?`, ',' + parts[3] + ',', id);
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_regroup','1')`);
        this.evAdd('misc_fix');
        await this.tgApi('editMessageText', { chat_id: chat, message_id: mid, text: String(this.one(`SELECT title FROM learn WHERE id=?`, id)?.title || '').slice(0, 200) + '\n\n' + (arg === 'h' ? '🗑 أُخفي من المكتبة (يبقى في أرشيفك)' : `✅ صار في «${LABELS.specs[parts[3]] || parts[3]}» — يُنقل مع الجولة القادمة`) });
        return;
      }
      const rows = this.q(`SELECT id, title, provider, link FROM learn INDEXED BY learn_gq WHERE rights='free' AND hidden=0 AND arch>0 AND nolib=0 AND sec IS NULL AND (specs IS NULL OR specs IN ('', ',', ',other,')) ORDER BY id DESC LIMIT 6`);
      await this.botShow(chat, mid, `📂 ملفات بلا تصنيف: ${this.miscCount()}\nتُنشر في موضوع «📂 متفرقات» حتى تصنّفها. اختر اختصاص كل ملف أو أخفه.\n(تُعرض 6 في كل مرة)`, [[{ text: '🔄 التالية', callback_data: 'lu' }, { text: '📚 المكتبة', callback_data: 'lb' }]]);
      for (const r of rows) {
        const ik = this.libKb(r.id, r.title);
        await this.tgApi('sendMessage', { chat_id: chat, text: `📘 ${String(r.title).slice(0, 200)}\n📡 ${r.provider || ''}\n${r.link || ''}`, disable_web_page_preview: true, reply_markup: { inline_keyboard: ik } });
      }
      return;
    } else if (k === 'lg') {   // 4.0: مجموعة المكتبة
      if (arg === 'pause' && ad.owner) { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_paused',?)`, this.libPaused() ? '0' : '1'); this.evAdd('lib_pause', this.libPaused() ? 'on' : 'off'); }
      if (arg === 'focus' && ad.owner) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_focus',?)`, this.libFocus() ? '0' : '1');
      if (arg === 'set') { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'lg_wait_' + chat, String(Date.now())); return this.botShow(chat, mid, '✍️ أرسل معرّف مجموعة المكتبة الجديدة (مثل @wazifati_library).\nيجب أن تكون عامة، والمواضيع مفعّلة، والبوت وحساب القراءة مشرفين فيها.\nبعدها يُعاد نشر كل الملفات فيها على دفعات تلقائياً.', [[{ text: 'إلغاء', callback_data: 'lg' }]]); }
      const g = this.libGroup();
      const mem = await this.tgApi('getChatMemberCount', { chat_id: '@' + g });
      const tops = this.q(`SELECT title, n FROM lib_topics WHERE chat=? ORDER BY n DESC`, g);
      const done = n(`SELECT COUNT(*) n FROM learn WHERE gmsg>0`), all = n(`SELECT COUNT(*) n FROM learn INDEXED BY learn_gq WHERE rights='free' AND hidden=0 AND arch>0 AND nolib=0`);
      const err = (this.one(`SELECT v FROM meta WHERE k='lib_group_err'`) || {}).v;
      text = `👥 مجموعة المكتبة: @${g}\n🔗 https://t.me/${g}\n\n👤 الأعضاء: ${mem.ok ? mem.result : '؟'}\n📂 نُقل ${done} من ${all}${done < all ? ' (150 في كل جولة)' : ' ✅ اكتمل'}\n🗂 المواضيع: ${tops.length}\n` +
        tops.slice(0, 25).map(t => `• ${t.title} (${t.n || 0})`).join('\n') +
        `\n\n📥 طلبات الملفات من البوت (7 أيام): ${this.evSum('lib_send', 7)} • ضغطات التطبيق: ${this.evSum('lib_click', 7)}` +
        ((this.one(`SELECT v FROM meta WHERE k='lib_moved'`) || {}).v === g ? `\n📌 رسالة «انتقلنا» مثبّتة في القناة القديمة.` : '') +
        (err ? `\n\n⚠️ آخر خطأ: ${err}` : '');
      const fb = this.focusBots();
      text += this.libPaused() ? `\n\n⏸ الجلب التلقائي متوقف: لا فهرسة بوتات ولا سحب قنوات ولا بحث تلقائي. الملفات الموجودة تبقى متاحة، و«🔎 ابحث عن ملفات» يعمل عند طلبك.` : `\n\n🎯 التركيز على بوتات المكتبات: ${this.libFocus() ? 'مفعّل — تُنشر ملفاتها أولاً، وسحب القنوات والبحث التلقائي متوقفان' : 'معطّل — كل المصادر تعمل'}` + (fb.length ? `\n🤖 ${[...new Set(this.q(`SELECT name, value FROM sources WHERE kind='tgbot' AND enabled=1`).map(r => r.name || r.value))].join(' • ')}` : '');
      kb = [...(ad.owner ? [[{ text: this.libPaused() ? '▶️ تشغيل الجلب التلقائي' : '⏸ إيقاف الجلب التلقائي', callback_data: 'lg:pause' }]] : []), ...(ad.owner ? [[{ text: `🎯 التركيز: ${this.libFocus() ? 'مفعّل ← إيقاف' : 'معطّل ← تفعيل'}`, callback_data: 'lg:focus' }], [{ text: '🔁 تغيير المجموعة', callback_data: 'lg:set' }]] : []), [{ text: '🔄 تحديث', callback_data: 'lg' }, { text: '📚 المكتبة', callback_data: 'lb' }]];
    } else if (k === 'sr') {   // 4.0: مستودع المصادر
      const parts = v.split(':'), id = +parts[2];
      let note = '';
      if (arg === 'a' && id) { const r = this.srcEval().list.find(x => x.id === id); this.srcToRepo(id, r ? this.srcCatName(r.cat) + ': ' + r.why : 'يدوي'); note = '🗄 نُقل إلى المستودع.'; }
      if (arg === 'k' && id) { this.run(`UPDATE sources SET keep_until=?, tier=NULL WHERE id=?`, Date.now() + 60 * DAY, id); note = '✅ أُبقي (لن يُقترح قبل 60 يوماً).'; }
      if (arg === 'd' && id) { this.run(`UPDATE sources SET tier='daily' WHERE id=?`, id); note = '📉 صار يُجلب مرة يومياً.'; }
      if (arg === 'o' && id) { this.srcFromRepo(id); note = '↩ أُعيد للجلب.'; }
      if (arg === 'auto' && ad.owner) { const on = (this.one(`SELECT v FROM meta WHERE k='sr_auto'`) || {}).v === '1'; this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('sr_auto',?)`, on ? '0' : '1'); }
      if (arg === 'all') { const S = this.srcSuggest(); let a = 0, dd = 0; for (const r of S.sug) { if (r.cat === 'weak') { this.run(`UPDATE sources SET tier='daily' WHERE id=?`, r.id); dd++; } else { this.srcToRepo(r.id, this.srcCatName(r.cat) + ': ' + r.why); a++; } } note = `✅ نُفّذ: ${a} إلى المستودع • ${dd} مرة يومياً.`; }
      const S = this.srcSuggest();
      if (arg === 's' || ((arg === 'a' || arg === 'k' || arg === 'd') && parts[3] === 's')) {
        const page = arg === 's' ? Math.max(0, id || 0) : 0, rows = S.sug.slice(page * 6, page * 6 + 6);
        text = `🧹 مقترحات التنظيف: ${S.sug.length}${note ? '\n' + note : ''}\n\n` + (rows.map((r, i) => `${i + 1}) ${String(r.name || r.value).slice(0, 35)}\n   ${this.srcCatName(r.cat)} — ${r.why}${r.last ? ` • آخر فائدة ${r.last}` : ''}`).join('\n') || 'لا مقترحات الآن 👌');
        const nav = []; if (page > 0) nav.push({ text: '➡ السابق', callback_data: `sr:s:${page - 1}` }); if (S.sug.length > (page + 1) * 6) nav.push({ text: 'التالي ⬅', callback_data: `sr:s:${page + 1}` });
        kb = [...rows.map((r, i) => [{ text: `${i + 1}) 🗄`, callback_data: `sr:a:${r.id}:s` }, { text: '✅ أبقِه', callback_data: `sr:k:${r.id}:s` }, { text: '📉 يومياً', callback_data: `sr:d:${r.id}:s` }]), ...(nav.length ? [nav] : []), ...(S.sug.length ? [[{ text: `🗄 نفّذ كل المقترحات (${S.sug.length})`, callback_data: 'sr:all' }]] : []), [{ text: '🗄 المستودع', callback_data: 'sr' }]];
        return this.botShow(chat, mid, text, kb);
      }
      if (arg === 'r' || arg === 'o') {
        const page = arg === 'r' ? Math.max(0, id || 0) : 0;
        const rows = this.q(`SELECT id, name, value, repo_why, repo_at FROM sources WHERE repo=1 ORDER BY repo_at DESC LIMIT 9 OFFSET ?`, page * 8);
        text = `🗄 المستودع: ${n(`SELECT COUNT(*) n FROM sources WHERE repo=1`)} مصدراً\nلا تُجلب، وتُفحص فحصاً خفيفاً أول كل شهر؛ ما يعود للنشاط يظهر لك «♻️».${note ? '\n' + note : ''}\n\n` + (rows.slice(0, 8).map((r, i) => `${i + 1}) ${String(r.name || r.value).slice(0, 35)}\n   ${String(r.repo_why || '').slice(0, 80)} • منذ ${new Date((r.repo_at || 0) + 3 * 3600e3).toISOString().slice(0, 10)}`).join('\n') || 'فارغ.');
        const nav = []; if (page > 0) nav.push({ text: '➡ السابق', callback_data: `sr:r:${page - 1}` }); if (rows.length > 8) nav.push({ text: 'التالي ⬅', callback_data: `sr:r:${page + 1}` });
        kb = [...rows.slice(0, 8).map((r, i) => [{ text: `${i + 1}) ↩ أعِده للجلب`, callback_data: 'sr:o:' + r.id }]), ...(nav.length ? [nav] : []), [{ text: '🗄 المستودع', callback_data: 'sr' }]];
        return this.botShow(chat, mid, text, kb);
      }
      const cnt = {}; for (const r of S.list) cnt[r.cat] = (cnt[r.cat] || 0) + 1;
      const top = S.list.filter(r => r.enabled && !r.repo).sort((a, b) => b.useful - a.useful).slice(0, 10);
      const repoN = cnt.repo || 0, daily = n(`SELECT COUNT(*) n FROM sources WHERE tier='daily' AND enabled=1`);
      const saved = repoN * 24 * 30 + daily * 23 * 30;
      const auto = (this.one(`SELECT v FROM meta WHERE k='sr_auto'`) || {}).v === '1';
      text = `🗄 مستودع المصادر — تقييم آخر 30 يوماً\n` + (S.dataDays < 14 ? `⏳ البيانات تغطي ${S.dataDays} يوماً فقط؛ يبدأ الاقتراح بعد 14 يوماً (60 للمصادر اليدوية والموثوقة).\n` : '') + `\n` +
        ['top', 'good', 'weak', 'relay', 'useless', 'idle', 'new', 'revive', 'repo'].filter(c => cnt[c]).map(c => `${this.srcCatName(c)}: ${cnt[c]}`).join('\n') +
        `\n📉 مرة يومياً: ${daily}\n\n💾 التوفير: نحو ${saved.toLocaleString('en')} طلب جلب شهرياً (${repoN} في المستودع)\n\n🏆 الأنفع (فرص/ملفات مفيدة):\n` +
        (top.map((r, i) => `${i + 1}. ${String(r.name || r.value).slice(0, 30)} — ${r.useful}`).join('\n') || '—') + (note ? '\n\n' + note : '');
      kb = [[{ text: `🧹 المقترحات (${S.sug.length})`, callback_data: 'sr:s:0' }, { text: `🗄 المستودع (${repoN})`, callback_data: 'sr:r:0' }],
        ...(S.revive.length ? [[{ text: `♻️ عاد للنشاط (${S.revive.length})`, callback_data: 'sr:r:0' }]] : []),
        ...(ad.owner ? [[{ text: `⚙️ النقل التلقائي: ${auto ? 'مفعّل' : 'معطّل'}`, callback_data: 'sr:auto' }]] : []),
        [{ text: '🔄 تحديث', callback_data: 'sr' }, { text: '📡 المصادر', callback_data: 'src' }]];
    } else if (k === 'lv') {   // 4.1.6: قرار الحقوق للمصدر كله بضغطة (بدل ملف ملف)
      const rows = this.q(`SELECT provider, COUNT(*) n, SUM(CASE WHEN arch>0 THEN 1 ELSE 0 END) a FROM learn WHERE ftype IS NOT NULL AND rights='unk' AND hidden=0 GROUP BY provider ORDER BY n DESC LIMIT 8`);
      const tot = n(`SELECT COUNT(*) n FROM learn WHERE ftype IS NOT NULL AND rights='unk' AND hidden=0`), srcs = n(`SELECT COUNT(*) n FROM (SELECT 1 FROM learn WHERE ftype IS NOT NULL AND rights='unk' AND hidden=0 GROUP BY provider)`);
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_lv',?)`, JSON.stringify(rows.map(r => r.provider)));
      const done = this.evBy('lib_rights_src', 30).map(r => `${r.v === 'f' ? '✅ مجاني' : '⚠️ محمي'}: ${r.n} ملفاً`).join(' • ');
      text = `🧾 قرار الحقوق حسب المصدر\n\n❔ غير معروفة: ${tot} ملفاً من ${srcs} مصدراً` + (rows.length ? '\n\nأكثر المصادر عدداً:\n' + rows.map((r, i) => `${i + 1}. ${String(r.provider || 'بلا مصدر').slice(0, 40)} — ${r.n} ملفاً (${r.a || 0} في الأرشيف)`).join('\n') : '\n\nلا شيء بانتظار قرارك ✅') +
        `\n\n✅ المجاني يُنشر في المكتبة العامة مع الجولة القادمة (150 في الجولة). ⚠️ المحمي يبقى في أرشيفك فقط.\nالمحجوب بفلتر المحتوى يبقى محجوباً مهما كان القرار.` + (done ? `\n\n📊 قراراتك (30 يوماً): ${done}` : '');
      kb = [...rows.map((r, i) => [{ text: `✅ ${i + 1} مجاني`, callback_data: `lz:${i}:f` }, { text: `⚠️ ${i + 1} محمي`, callback_data: `lz:${i}:p` }]), [{ text: '🔄 تحديث', callback_data: 'lv' }], [{ text: '📚 المكتبة', callback_data: 'lb' }]];
    } else if (k === 'lq') {
      const rt = ['unk', 'prot', 'free'].includes(arg) ? arg : 'unk', page = Math.max(0, +v.split(':')[2] || 0);
      const rows = this.q(`SELECT id, title, specs, doctype, lang, rights, publisher, fsize, provider FROM learn WHERE ftype IS NOT NULL AND rights=? AND hidden=0 ORDER BY id DESC LIMIT 9 OFFSET ?`, rt, page * 8);
      text = `📚 ${{ unk: '❔ غير معروفة', prot: '⚠️ محمية', free: '✅ مجانية' }[rt]} — صفحة ${page + 1}${rows.length ? '' : '\n\nلا شيء هنا.'}`;
      const nav = [];
      if (page > 0) nav.push({ text: '➡ السابق', callback_data: `lq:${rt}:${page - 1}` });
      if (rows.length > 8) nav.push({ text: 'التالي ⬅', callback_data: `lq:${rt}:${page + 1}` });
      kb = [...(nav.length ? [nav] : []), [{ text: '📚 المكتبة', callback_data: 'lb' }]];
      await this.botShow(chat, mid, text, kb);
      for (const r of rows.slice(0, 8)) {
        const bk = [[...(rt !== 'free' ? [{ text: '✅ اجعله مجانياً', callback_data: 'lf:' + r.id }] : []), ...(rt !== 'prot' ? [{ text: '⚠️ اجعله محمياً', callback_data: 'lp:' + r.id }] : [])]];
        await this.tgApi('sendMessage', { chat_id: chat, text: this.libCaption(r).replace(/<[^>]+>/g, '') + (r.provider ? `\n📡 ${r.provider}` : ''), reply_markup: { inline_keyboard: bk } });
      }
      return;
    } else if (k === 'lsq') {
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'libq_wait_' + (tgId || chat), String(Date.now()));
      const kw = this.libKw();
      text = `🔎 البحث عن ملفات\n\nأرسل الآن ما تبحث عنه، مثل:\n• API 650\n• صيانة المضخات pdf\n• دليل الحماية\n\nيبحث حساب القراءة في القنوات العامة عن ملفات PDF وWord وPowerPoint وExcel، فيصنّفها ويؤرشفها وينشر المجاني منها، ثم يرسل لك النتيجة هنا.\n\nإلى جانب ذلك يبحث تلقائياً كل ساعة بـ${kw.length} كلمة مأخوذة من الاختصاصات، بالتناوب.`;
      kb = [[{ text: 'إلغاء', callback_data: 'lb' }]];
    } else if (k === 'lr') {
      if (arg === 'go') { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'lib_wait_' + (tgId || chat), String(Date.now())); text = '✍️ أرسل الآن معرّف القناة العامة الجديدة (مثل @wazifati_lib2) بعد أن تجعل حساب القراءة مشرفاً فيها بصلاحية النشر.'; kb = [[{ text: 'إلغاء', callback_data: 'lb' }]]; }
      else { text = '♻️ استعادة المكتبة\n\nاستخدمها فقط إن حُظرت المكتبة العامة:\n1) أنشئ قناة عامة جديدة.\n2) اجعل حساب القراءة مشرفاً فيها بصلاحية النشر.\n3) اضغط «متابعة» وأرسل معرّفها.\n\nيعيد الحساب نشر كل الملفات المجانية من أرشيفك إليها على دفعات، وتتحدّث روابطها في التطبيق تلقائياً.'; kb = [[{ text: 'متابعة', callback_data: 'lr:go' }], [{ text: '📚 المكتبة', callback_data: 'lb' }]]; }
    } else if (k === 'apk') {
      const r = await this.apkSend(chat);
      text = r.ok ? '📲 أُرسل ملف التطبيق أعلاه — يمكنك إعادة توجيهه لأي شخص.' : '❌ تعذّر إرسال الملف: ' + (r.description || '');
      kb = [back];
    } else if (k === 'mute') {
      const id = String(tgId || chat);
      const cur = this.one(`SELECT mute FROM tg_links WHERE tg_id=?`, id);
      if (cur) this.run(`UPDATE tg_links SET mute=? WHERE tg_id=?`, cur.mute ? 0 : 1, id);
      else this.run(`INSERT INTO tg_links(tg_id,email,at,mute) VALUES(?,?,?,1)`, id, ad.email, Date.now());
      return this.botPanel(chat, mid, 'p', ad, tgId);
    } else if (k === 'h') {
      text = '❓ لوحة التحكم\n\n📊 الإحصائيات: الفرص والحسابات والتثبيتات والنسخ.\n📈 الوصول: صفحة التحميل ← التحميل ← التثبيت ← الحساب، والقناة وضغطات التقديم.\n📣 القناة: الحالة، الدفعة القادمة، النشر الآن، الإيقاف والتشغيل.\n⏳ المراجعة: الفرص التي فيها واتساب/هاتف/معرّف — موافقة أو رفض أو تراجع.\n🐞 الأخطاء • 📡 المصادر • 👤 حساب القراءة.\n🔕 التنبيهات: إيقاف/تشغيل تنبيهات البوت لك وحدك.\n\nالأوامر النصية الاحتياطية: /stats /week /month /funnel /channel /review /top /users /errors /sources /reader';
      kb = [back];
    } else {
      const pend = this.reviewCount(0), errs = n(`SELECT COUNT(*) n FROM client_reports WHERE resolved=0`);
      const muted = (this.one(`SELECT mute FROM tg_links WHERE tg_id=?`, String(tgId || chat)) || {}).mute;
      const bs = this.subStats(1);
      text = `🛠 لوحة تحكم وظيفتي\n\n🎯 مشتركو البوت: ${bs.total} (جدد اليوم ${bs.fresh}) • وصلتهم فرصة هذا الأسبوع: ${bs.reached}\n📲 تثبيتات اليوم: ${n(`SELECT COUNT(*) n FROM installs WHERE first_seen>?`, Date.now() - DAY)} • 👤 حسابات اليوم: ${n(`SELECT COUNT(*) n FROM accounts WHERE created>?`, Date.now() - DAY)}\n⬇ زيارات صفحة التحميل اليوم: ${this.evSum('dl_page', 1)}\n⏳ بانتظار المراجعة: ${pend}${errs ? `\n🐞 أخطاء غير محلولة: ${errs}` : ''}`;
      kb = [[{ text: '📊 الإحصائيات', callback_data: 's:1' }, { text: '📈 التحميل والوصول', callback_data: 'f:1' }],
        [{ text: '📣 القناة', callback_data: 'c' }, { text: `⏳ المراجعة${pend ? ' (' + pend + ')' : ''}`, callback_data: 'r:0' }],
        [{ text: '🔥 الأكثر اهتماماً', callback_data: 'top:7' }, { text: '👥 المستخدمون', callback_data: 'u' }],
        [{ text: `🐞 الأخطاء${errs ? ' (' + errs + ')' : ''}`, callback_data: 'e' }, { text: '📡 المصادر', callback_data: 'src' }],
        [{ text: '👥 حسابات القراءة', callback_data: 'rd' }, { text: '📲 ملف التطبيق', callback_data: 'apk' }],
        [{ text: '🎯 اهتماماتي', callback_data: 'u:edit' }, { text: '🤖 مشتركو البوت', callback_data: 'bs' }],
        [{ text: '📚 مكتبة الملفات', callback_data: 'lb' }, { text: '🛡 فلتر المحتوى', callback_data: 'mf' }],
        [{ text: '🔍 ماذا يبحثون', callback_data: 'qs:7' }, { text: '📨 التقديم', callback_data: 'ap:7' }],
        [{ text: '🔔 الإشعارات', callback_data: 'nt:7' }, { text: '📰 المنشور اليومي', callback_data: 'pd' }],
        [{ text: '🎁 الدعوات ومصدر التثبيت', callback_data: 'iv:30' }],
        [{ text: '🏚 أسوأ المصادر', callback_data: 'ws' }, { text: '🧯 القراءات', callback_data: 'rq' }],
        [{ text: muted ? '🔔 تشغيل التنبيهات' : '🔕 إيقاف التنبيهات', callback_data: 'mute' }, { text: '❓ مساعدة', callback_data: 'h' }]];
    }
    return this.botShow(chat, mid, text, kb);
  }

  async botShow(chat, mid, text, kb, mode) {
    const body = { chat_id: chat, text: String(text).slice(0, 4000), disable_web_page_preview: true, reply_markup: { inline_keyboard: kb }, ...(mode ? { parse_mode: mode } : {}) };
    if (mid) { const r = await this.tgApi('editMessageText', { ...body, message_id: mid }); if (r.ok || /not modified/.test(r.description || '')) return r; }
    return this.tgApi('sendMessage', body);
  }

  who(req) {
    const t = bearer(req);
    if (!t) throw new HttpErr(401, 'سجّل الدخول أولاً');
    const s = this.one(`SELECT email FROM sessions WHERE token=?`, t);
    if (!s) throw new HttpErr(401, 'انتهت الجلسة، سجّل الدخول من جديد');
    const a = this.one(`SELECT * FROM accounts WHERE email=?`, s.email);
    if (!a) throw new HttpErr(401, 'الحساب غير موجود');
    if (a.status === 'blocked') throw new HttpErr(403, 'هذا الحساب موقوف. تواصل مع مدير التطبيق.');
    // «آخر فتح» لا يتحدّث من مزامنة الخلفية (ترسل X-Bg)، و«آخر مزامنة» يتحدّث من أي طلب
    const nowMs = Date.now(), bg = req.headers.get('X-Bg') === '1';
    if (!a.last_sync || nowMs - a.last_sync > 600e3) this.run(`UPDATE accounts SET last_sync=? WHERE email=?`, nowMs, a.email);
    if (!bg && (!a.last_seen || nowMs - a.last_seen > 600e3)) this.run(`UPDATE accounts SET last_seen=? WHERE email=?`, nowMs, a.email);
    return a;
  }

  meJson(a) {
    return {
      email: a.email, name: a.name || '', photo: a.photo || '', role: a.role, prefs: a.prefs ? JSON.parse(a.prefs) : null, updated: a.prefs_updated || 0,
      cv: a.cv_profile ? { profile: JSON.parse(a.cv_profile), name: a.cv_name || '', updated: a.cv_updated || 0, label: a.cv_label || '' } : null,
      cv2: a.cv2_profile ? { profile: JSON.parse(a.cv2_profile), name: a.cv2_name || '', updated: a.cv2_updated || 0, label: a.cv2_label || '' } : null,   // 4.2 (النسخ الأقدم تتجاهله)
    };
  }

  getMe(me, sp) {
    if (sp.get('ver')) this.run(`UPDATE accounts SET ver=?, model=? WHERE email=?`, sp.get('ver'), sp.get('model') || '', me.email);
    const out = this.meJson(me);
    // 4.2: علامات الحذف من البوت (s:del) لا تفهمها النسخ قبل 4.1 فلا تُرسل لها
    if (out.prefs && out.prefs.apps && (!sp.get('ver') || cmpVer(sp.get('ver'), '4.1') < 0)) for (const [k, o] of Object.entries(out.prefs.apps)) if (o && o.s === 'del') delete out.prefs.apps[k];
    return json(out);
  }

  saveMe(me, b) {
    const t = Date.now();
    const prefs = b.prefs || {};
    // 4.2: طلبات سجّلها المستخدم من البوت (b:1) لا يمحوها رفع إعدادات من هاتف لم يزامنها بعد (الأحدث يفوز لكل فرصة)
    if (me.prefs && me.prefs.includes('"b":1')) { try { prefs.apps = appsMerge(prefs.apps || {}, JSON.parse(me.prefs).apps || {}, true); } catch (_) { /* */ } }
    this.run(`UPDATE accounts SET prefs=?, prefs_updated=? WHERE email=?`, JSON.stringify(prefs).slice(0, 200000), t, me.email);
    return json({ ok: true, updated: t });
  }

  // ===== السيرة الذاتية =====
  saveCV(me, b) {
    const text = String(b.text || '').replace(/\u0000/g, '').trim();
    if (text.replace(/\s+/g, '').length < 150) throw new HttpErr(400, 'لم أستطع قراءة نص كافٍ من الملف. إن كان PDF ممسوحاً كصورة، ارفع نسخة Word أو PDF نصية.');
    const profile = analyzeCV(text);
    const t = Date.now();
    const label = b.label != null ? String(b.label).trim().slice(0, 30) : null;
    if (+b.slot === 2) {   // 4.2: السيرة الثانية (اختيارية)
      const old = me.cv2_profile ? JSON.parse(me.cv2_profile) : null;
      this.run(`UPDATE accounts SET cv2_text=?, cv2_profile=?, cv2_name=?, cv2_updated=?, cv2_label=COALESCE(?, cv2_label) WHERE email=?`, text.slice(0, 60000), JSON.stringify(profile), String(b.name || '').slice(0, 120), t, label || null, me.email);
      this.evAdd('cv_up', '2');
      return json({ profile, diff: diffProfiles(old, profile), updated: t, name: String(b.name || ''), slot: 2, label: label || me.cv2_label || '' });
    }
    const old = me.cv_profile ? JSON.parse(me.cv_profile) : null;
    this.run(`UPDATE accounts SET cv_text=?, cv_profile=?, cv_name=?, cv_updated=?, cv_label=COALESCE(?, cv_label) WHERE email=?`, text.slice(0, 60000), JSON.stringify(profile), String(b.name || '').slice(0, 120), t, label || null, me.email);
    this.evAdd('cv_up', '1');
    return json({ profile, diff: diffProfiles(old, profile), updated: t, name: String(b.name || ''), label: label || me.cv_label || '' });
  }

  // ===== الوظائف =====
  /** فرصة من تيليغرام نُشرت في قناتنا ← رابط منشورنا ومصدرها «قناة وظيفتي» بدل القناة الأخرى.
   *  المرفوض/المؤرشف/غير المنشور يبقى بمصدره الأصلي. المواقع الحقيقية تبقى كما هي دائماً. */
  pubUrl(r) { return this.pubInfo(r).u; }
  pubInfo(r) {
    const u = String(r.url || '');
    const nm = String(r.src || ''), site = this.srcSite(r);
    if (!/^https?:\/\/(t\.me|telegram\.me)\//i.test(u)) return { u, src: /^https?:/i.test(nm) ? (site || 'موقع ويب') : nm };
    if (!this._cmap || Date.now() - this._cmap.at > 30 * 60e3) {
      const m = new Map(); for (const x of this.q(`SELECT job_id, msg_id FROM chan_posted INDEXED BY chan_posted_pub WHERE skip=0 AND msg_id>0`)) m.set(x.job_id, x.msg_id);
      this._cmap = { at: Date.now(), m, cfg: this.chanCfg() };
    }
    const mid = this._cmap.m.get(r.id), link = mid && this.chanLink(this._cmap.cfg, mid);
    return link ? { u: link, src: '📣 قناة وظيفتي' } : { u, src: '📡 تيليغرام' };   // 4.2.6: لا نعرض أسماء قنوات أخرى
  }

  /** وصف المرفقات للتطبيق: الصور وملف الإعلان (يُفتح من خادمنا /m/<id>) */
  mediaPub(r) {
    if (!r.media) return '';
    try { const m = JSON.parse(r.media); return JSON.stringify({ imgs: m.imgs || [], doc: m.doc ? { ...m.doc, ready: m.fid ? 1 : 0, url: `${SITE}/m/${r.id}` } : null }); } catch (_) { return ''; }
  }
  /** يقدّم مرفق الإعلان: صورة الألبوم (تحويل) أو الملف المحفوظ عند البوت */
  async mediaServe(id, i) {
    const r = this.one(`SELECT image, media, hidden FROM jobs WHERE id=?`, +id);
    if (!r || r.hidden >= 2) return new Response('not found', { status: 404 });
    let m = {}; try { m = JSON.parse(r.media || '{}'); } catch (_) { /* */ }
    if (i != null && i !== '' && (m.imgs || [])[+i]) return Response.redirect(m.imgs[+i], 302);
    if (m.fid) {
      const g = await this.tgApi('getFile', { file_id: m.fid });
      if (g.ok && g.result && g.result.file_path) {
        const f = await fetch(`https://api.telegram.org/file/bot${this.env.TG_BOT_TOKEN}/${g.result.file_path}`);
        if (f.ok) {
          this.evAdd('media_open');
          const name = (m.doc && m.doc.name) || g.result.file_path.split('/').pop();
          const ext = (name.split('.').pop() || '').toLowerCase();
          const ct = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }[ext] || f.headers.get('content-type') || 'application/octet-stream';
          return new Response(f.body, { headers: { 'Content-Type': ct, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'public, max-age=86400' } });
        }
      }
    }
    const img = (m.imgs || [])[0] || r.image;
    if (img) return Response.redirect(img, 302);
    return new Response('⏳ الملف قيد التجهيز — أعد المحاولة بعد قليل', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  /** مهام حساب القراءة: ملفات الإعلانات التي لم تُجلب بعد */
  mediaTodo() {
    const out = [];
    for (const r of this.q(`SELECT id, media FROM jobs INDEXED BY jobs_media_todo WHERE media IS NOT NULL AND media NOT LIKE '%"fid"%' ORDER BY id DESC LIMIT 60`)) {
      let m = {}; try { m = JSON.parse(r.media); } catch (_) { continue; }
      if (!m.doc || !m.src || (m.tries || 0) >= 3) continue;
      out.push({ id: r.id, src: m.src });
      if (out.length >= 15) break;
    }
    return out;
  }
  mediaFail(ids) {
    for (const id of ids || []) { const r = this.one(`SELECT media FROM jobs WHERE id=?`, +id); if (!r) continue; try { const m = JSON.parse(r.media || '{}'); m.tries = (m.tries || 0) + 1; this.run(`UPDATE jobs SET media=? WHERE id=?`, JSON.stringify(m), +id); } catch (_) { /* */ } }
    if ((ids || []).length) this.evAdd('media_fail', '', ids.length);
  }
  jobRow(r) {
    return {
      id: r.id, t: r.title, o: r.org, s: r.specs, g: r.govs, c: r.sector, d: r.deadline,
      p: r.posted, src: this.pubInfo(r).src, n: (r.srcs || '').split('\n').filter(Boolean).length, u: this.pubUrl(r), a: r.apply, x: r.text, sh: r.shared_by ? 1 : 0,
      im: r.image || '', md: this.mediaPub(r), dt: r.doubt ? 1 : 0, k: r.kind || 'job', tc: r.tcat || '', bd: r.bond || '',
      ...this.trustOf(r), fl: r.flags || '', ut: r.untitled ? 1 : 0,
    };
  }

  // ===== 3.9: الثقة بالمصادر =====
  trustMap() {
    if (!this._tm || Date.now() - this._tm.at > 10 * 60e3) {
      const byId = {}, byName = {};
      for (const r of this.q(`SELECT id, name, trust, tn FROM sources WHERE trust IS NOT NULL`)) { byId[r.id] = r; if (r.name) byName[r.name] = r; }
      this._tm = { at: Date.now(), byId, byName };
    }
    return this._tm;
  }
  /** tr: ثقة المصدر 0..100؛ v: «✅ موثوق» (مصدر عالي الثقة أو جهة رسمية) */
  trustOf(r) {
    const m = this.trustMap(), s = (r.sid && m.byId[r.sid]) || m.byName[r.src] || null;
    const tr = s ? Math.round(s.trust * 100) : 50;
    const v = (s && s.tn >= 20 && s.trust >= 0.8) || r.sector === 'un' || r.sector === 'gov' || /(^|,)of(,|$)/.test(r.flags || '') ? 1 : 0;
    return { tr, v };
  }
  /** درجة الثقة لكل مصدر (يومياً): المقبول مقابل غير الوظيفي والمرفوض والمحجوب والمُبلَّغ عنه */
  trustCompute() {
    const by = k => Object.fromEntries(this.evBy(k, 90).map(x => [x.v, x.n]));
    const rej = by('src_rej'), blk = by('src_blocked'), fl = by('src_flag'), ok = by('src_ok'), nj = by('src_notjob'), ad = by('src_added'), hd = by('src_held');
    for (const r of this.q(`SELECT id, total, rejected FROM sources`)) {
      const k = String(r.id);
      const good = (r.total || 0) + (ok[k] || 0);
      const bad = (r.rejected || 0) + 3 * ((rej[k] || 0) + (blk[k] || 0) + (fl[k] || 0)) + (hd[k] || 0) * 0.5;
      const n = (r.total || 0) + (r.rejected || 0);
      this.run(`UPDATE sources SET trust=?, tn=? WHERE id=?`, Math.max(0, Math.min(1, (good + 2) / (good + bad + 4))), n, r.id);
    }
    this._tm = null;
  }

  // ===== 3.9: كلمات الفلتر + التعلّم من التصحيحات =====
  modKw() {
    if (!this._mk) { try { this._mk = JSON.parse((this.one(`SELECT v FROM meta WHERE k='mod_kw'`) || {}).v || '{}'); } catch (_) { this._mk = {}; } }
    return this._mk;
  }
  srcRelok(sid) { return !!(sid && (this.one(`SELECT relok FROM sources WHERE id=?`, +sid) || {}).relok); }
  specLearned() {
    if (!this._sl) {
      let m = {}; try { m = JSON.parse((this.one(`SELECT v FROM meta WHERE k='spec_learn'`) || {}).v || '{}'); } catch (_) { /* */ }
      this._sl = []; for (const [w, o] of Object.entries(m)) for (const [sp, n] of Object.entries(o)) if (n >= 2) this._sl.push([w, sp]);
    }
    return this._sl;
  }
  specLearn(jobId, newSpecs) {
    const j = this.one(`SELECT title, specs FROM jobs WHERE id=?`, jobId);
    if (!j || !newSpecs) return;
    const old = new Set(String(j.specs || '').split(',')), add = String(newSpecs).split(',').filter(x => x && x !== 'other' && !old.has(x));
    if (!add.length) return;
    const stop = new Set(['مطلوب', 'مطلوبه', 'وظيفه', 'فرصه', 'للعمل', 'لدي', 'شركه', 'منظمه', 'في', 'من', 'الي', 'على', 'علي', 'مع', 'and', 'the', 'for', 'with', 'officer', 'assistant', 'مساعد', 'مسوول', 'موظف', 'senior', 'junior']);
    const words = [...new Set(norm(j.title).replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter(w => w.length >= 4 && !stop.has(w)))].slice(0, 6);
    let m = {}; try { m = JSON.parse((this.one(`SELECT v FROM meta WHERE k='spec_learn'`) || {}).v || '{}'); } catch (_) { /* */ }
    for (const w of words) for (const sp of add) { m[w] = m[w] || {}; m[w][sp] = (m[w][sp] || 0) + 1; }
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('spec_learn',?)`, JSON.stringify(m).slice(0, 200000));
    this._sl = null;
  }

  // 4.1: «❌ لا تناسب اختصاصي»: كلمات المسمى ← ليس هذا الاختصاص (يُطبَّق عند تكرارها مرتين على إعلانات مختلفة)
  specUnlearned() {
    if (!this._su) {
      let m = {}; try { m = JSON.parse((this.one(`SELECT v FROM meta WHERE k='spec_unlearn'`) || {}).v || '{}'); } catch (_) { /* */ }
      this._su = []; for (const [w, o] of Object.entries(m)) for (const [sp, n] of Object.entries(o)) if (n >= 2) this._su.push([w, sp]);
    }
    return this._su;
  }
  specUnlearn(title, sp) {
    const stop = new Set(['مطلوب', 'مطلوبه', 'وظيفه', 'فرصه', 'للعمل', 'لدي', 'شركه', 'منظمه', 'موسسه', 'في', 'من', 'الي', 'على', 'علي', 'مع', 'and', 'the', 'for', 'with', 'officer', 'assistant', 'مساعد', 'مسوول', 'موظف', 'senior', 'junior', 'اعلان']);
    const words = [...new Set(norm(title).replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter(w => w.length >= 4 && !stop.has(w)))].slice(0, 6);
    if (!words.length) return;
    let m = {}; try { m = JSON.parse((this.one(`SELECT v FROM meta WHERE k='spec_unlearn'`) || {}).v || '{}'); } catch (_) { /* */ }
    for (const w of words) { m[w] = m[w] || {}; m[w][sp] = (m[w][sp] || 0) + 1; }
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('spec_unlearn',?)`, JSON.stringify(m).slice(0, 200000));
    this._su = null;
  }

  /** الزائر (بلا جلسة صالحة): أحدث GUEST_JOBS وظيفة وGUEST_TENDERS مناقصة فقط، مع عدد المقفل. */
  guestJobs(url) {
    const now = Date.now();
    // 3.4: الزائر يرى أحدث الفرص المطابقة لاهتماماته التي اختارها عند أول فتح (sp/gv) إن وُجدت
    const sp = new Set(String((url && url.searchParams.get('sp')) || '').split(',').filter(Boolean));
    const gv = new Set(String((url && url.searchParams.get('gv')) || '').split(',').filter(Boolean));
    const fits = r => (!sp.size || String(r.specs || '').split(',').some(x => sp.has(x))) && (!gv.size || String(r.govs || '').split(',').some(x => gv.has(x) || x === 'all'));
    const okDl = new Date(now - 2 * DAY).toISOString().slice(0, 10);
    const base = `hidden=0 AND doubt=0 AND created > ? AND (deadline IS NULL OR deadline='' OR deadline >= ?)`;
    const pick = (kind, n) => {
      const rows = this.q(`SELECT * FROM jobs WHERE ${base} AND COALESCE(kind,'job')=? ORDER BY id DESC LIMIT 600`, now - FIRST_DAYS * DAY, okDl, kind);
      const m = kind === 'job' && (sp.size || gv.size) ? rows.filter(fits) : [];
      return (m.length >= Math.min(n, 3) ? m : rows).slice(0, n);
    };
    const cnt = kind => this.one(`SELECT COUNT(*) AS n FROM jobs WHERE ${base} AND COALESCE(kind,'job')=?`, now - FIRST_DAYS * DAY, okDl, kind).n;
    const rows = [...pick('job', GUEST_JOBS), ...pick('tender', GUEST_TENDERS)].sort((a, b) => a.id - b.id);
    const mx = (this.one(`SELECT MAX(id) AS m FROM jobs`) || {}).m || 0;
    return json({
      now, last: mx, max: mx, more: false, guest: true,
      limJobs: GUEST_JOBS, limTenders: GUEST_TENDERS,
      lockedJobs: Math.max(0, cnt('job') - GUEST_JOBS), lockedTenders: Math.max(0, cnt('tender') - GUEST_TENDERS),
      jobs: rows.map(r => this.jobRow(r)),
    });
  }

  /**
   * النسخ القديمة (بلا ترويسة X-App-Ver، أي أقدم من 3.0): تُسجَّل للعدّاد، وحسب مفتاح الأدمن legacy_block:
   * 0 لا شيء • 1 إيقاف الحسابات المعروف أن نسختها أقدم من 1.9 (لا تملك التحديث الإجباري) • 2 إيقاف كل نسخة بلا بصمة.
   * الموقوفة لا تصلها الفرص، بل بطاقة واحدة مثبّتة وإعلان يدعوان لتحميل النسخة الجديدة.
   */
  legacy(req) {
    if (req.headers.get('X-App-Ver')) return null;
    const t = bearer(req);
    const ses = t && this.one(`SELECT email FROM sessions WHERE token=?`, t);
    const acc = ses && this.one(`SELECT ver FROM accounts WHERE email=?`, ses.email);
    const ver = (acc && acc.ver) || '';
    const ip = req.headers.get('CF-Connecting-IP') || '';
    const key = ses ? 'u:' + ses.email : 'g:' + ip + '|' + (req.headers.get('User-Agent') || '').slice(0, 40);
    const now = Date.now();
    const prev = this.one(`SELECT last FROM legacy_seen WHERE k=?`, key);
    if (!prev || now - prev.last > 3600e3) this.run(`INSERT OR REPLACE INTO legacy_seen(k,ver,last) VALUES(?,?,?)`, key, ver, now);
    const mode = +((this.one(`SELECT v FROM meta WHERE k='legacy_block'`) || {}).v || 0);
    const veryOld = ver && /^\d/.test(ver) && cmpVer(ver, '1.9') < 0;
    if (!(mode === 2 || (mode === 1 && veryOld))) return null;
    const msg = (this.one(`SELECT v FROM meta WHERE k='legacy_msg'`) || {}).v
      || 'نسختك من «وظيفتي» قديمة ولم تعد تستقبل الفرص الجديدة. حمّل النسخة الجديدة مجاناً من الرابط ثم ثبّتها فوق القديمة (بياناتك تبقى كما هي).';
    const ID = 2000000000;
    const row = { id: ID, title: '⚠️ حدّث تطبيق وظيفتي لتستمر الفرص بالوصول', org: 'وظيفتي', specs: '', govs: 'all', sector: '', deadline: '',
      posted: now, src: 'وظيفتي', srcs: '', url: RELEASE, apply: RELEASE, text: msg + '\n\n' + RELEASE, image: '', doubt: 0, kind: 'job' };
    return {
      jobs: json({ now, last: ID, max: ID, more: false, total: 1, locked: 0, jobs: [this.jobRow(row)] }),
      ann: json({ items: [{ id: ID, text: '⚠️ ' + msg + ' ' + RELEASE, created: now }] }),
    };
  }

  installBrands() {
    const by = {};
    for (const r of this.q(`SELECT model, COUNT(*) AS n FROM installs WHERE model<>'' GROUP BY model`)) {
      const parts = String(r.model).trim().split(/\s+/);
      let brand = (parts[0] || '?').toLowerCase();
      if (/^(sm-|galaxy)/i.test(brand)) brand = 'samsung';
      if (/^(redmi|poco|mi)$/i.test(brand)) brand = 'xiaomi';
      brand = brand.charAt(0).toUpperCase() + brand.slice(1);
      const model = parts.length > 1 ? parts.slice(1).join(' ') : r.model;
      (by[brand] = by[brand] || { brand, n: 0, models: [] }).n += r.n;
      by[brand].models.push({ model, n: r.n });
    }
    return Object.values(by).sort((a, b) => b.n - a.n).map(x => ({ ...x, models: x.models.sort((a, b) => b.n - a.n) }));
  }

  legacyStats() {
    const since = Date.now() - 7 * DAY;
    const rows = this.q(`SELECT k, ver FROM legacy_seen WHERE last > ?`, since);
    const byVer = {};
    let users = 0, guests = 0;
    for (const r of rows) {
      if (r.k.startsWith('u:')) users++; else guests++;
      const v = r.ver || 'غير معروف';
      byVer[v] = (byVer[v] || 0) + 1;
    }
    return { mode: +((this.one(`SELECT v FROM meta WHERE k='legacy_block'`) || {}).v || 0), total: rows.length, users, guests, byVer,
      msg: (this.one(`SELECT v FROM meta WHERE k='legacy_msg'`) || {}).v || '' };
  }

  jobs(url, req) {
    const one = +url.searchParams.get('id') || 0;
    if (one) {   // فرصة واحدة بالرابط: مفتوحة للجميع
      const r = this.one(`SELECT * FROM jobs WHERE id=? AND hidden=0`, one);
      return json({ now: Date.now(), last: one, max: one, more: false, jobs: r ? [this.jobRow(r)] : [] });
    }
    const t = bearer(req);
    if (!t || !this.one(`SELECT 1 FROM sessions WHERE token=?`, t)) return this.guestJobs(url);
    const since = +url.searchParams.get('since') || 0;
    const limit = Math.min(+url.searchParams.get('limit') || 800, 2000);
    const rows = since > 0
      ? this.q(`SELECT * FROM jobs WHERE id > ? ORDER BY id ASC LIMIT ?`, since, limit)
      : this.q(`SELECT * FROM jobs WHERE created > ? AND hidden=0 ORDER BY id DESC LIMIT ?`, Date.now() - FIRST_DAYS * DAY, limit).reverse();
    const last = rows.length ? rows[rows.length - 1].id : since;
    const more = rows.length === limit;
    const visible = rows.filter(r => !r.hidden);
    const mx = this.one(`SELECT MAX(id) AS m FROM jobs`);
    return json({ now: Date.now(), last, max: (mx && mx.m) || 0, more, jobs: visible.map(r => this.jobRow(r)) });
  }

  // تصحيحات التصنيف التي حدثت بعد وقت معيّن
  changes(url) {
    const since = +url.searchParams.get('since') || 0;
    const rows = this.q(`SELECT * FROM jobs WHERE updated > ? ORDER BY updated LIMIT 1000`, since);
    return json({ now: Date.now(), items: rows.map(r => ({ id: r.id, t: r.title, o: r.org || '', s: r.specs, g: r.govs, c: r.sector, h: r.hidden ? 1 : 0, dt: r.doubt ? 1 : 0, k: r.kind || 'job', tc: r.tcat || '', bd: r.bond || '',
      ...(!r.hidden && r.unhid > since ? { j: this.jobRow(r) } : {}) })) });
  }

  /** 4.0.14: صفحات الأدمن الثقيلة (تُحفظ دقيقتين) */
  async fetchAdminGet(p, url, me) {
    if (p === '/admin/users') { if (me.email !== FIRST_ADMIN) throw new HttpErr(403, 'هذه الصفحة لمطوّر التطبيق فقط'); return json({ users: this.users(), subs: this.q(`SELECT tg_id, name, uname, specs, govs, tenders, mode, src, created, active, blocked, last_sent, sent FROM bot_subs ORDER BY created DESC LIMIT 2000`), guests: this.guestStats() }); }
    if (p === '/admin/channel') return json(this.chanInfo(url.origin));
    if (p === '/admin/disc') { const st = Math.max(0, Math.min(2, +url.searchParams.get('state') || 0)), pu = ['job', 'learn'].includes(url.searchParams.get('pu')) ? url.searchParams.get('pu') : 'all'; return json({ ...this.discList(st, +url.searchParams.get('page') || 0, pu), counts: this.discCounts(pu), keywords: this.discKw(), requested: +((this.one(`SELECT v FROM meta WHERE k='disc_req'`) || {}).v || 0) }); }
    return null;
  }
  /** 4.0.14: علامة المرحلة الحالية لتفصيل القراءات (أعلى العمليات) */
  ph(name) { const st = ALS.getStore(); if (st) st.sub = name; }
  addJob(post, opts = {}) {
    this.ph('ingest:seen');
    let text = String(post.text || '').trim();
    const raw0 = text;
    if (opts.purpose !== 'learn' && raw0.length > 60 && !(post.url && this.q(`SELECT 1 FROM seen WHERE url=?`, String(post.url).slice(0, 500)).length)) { try { this.sigLearn(raw0, opts.sid || post._sid || 0); } catch (_) { /* */ } }
    if (opts.purpose !== 'learn') text = this.cleanKeep(text);   // 3.9.7: بلا روابط قنوات أخرى ولا «تابعونا/شارك المنشور»
    const image = String(post.image || '').slice(0, 600);
    if (text.length < 20 && !image) return 'short';
    const capt = text.length >= 30;   // صورة مع نص حقيقي (منشورات الدورات غالباً صورة + وصف)
    if (!text) text = '📷 الإعلان داخل الصورة';
    const url = String(post.url || '').slice(0, 500);
    if (url && this.q(`SELECT 1 FROM seen WHERE url=?`, url).length) {
      // ملف مفهرس سابقاً وصار له رابط مباشر في «مكتبة وظيفتي» ← حدّث رابطه
      if (post.file && post.open && /^https:\/\/t\.me\/wazifati_lib/.test(post.open)) this.run(`UPDATE learn SET link=? WHERE url=? AND link<>? AND COALESCE(rights,'free')='free'`, post.open, url, post.open);
      return 'seen';
    }
    const now = Date.now();
    const posted = +post.date || now;
    post._sid = opts.sid || 0;
    this.ph('ingest:learn');
    if (opts.purpose === 'learn') {   // مصدر تعلّم: يُقبل كل منشور تعليمي/فيه رابط ما لم يكن إعلان وظيفة واضحاً
      if (posted < now - 90 * DAY) { this.markSeen(url); return 'old'; }
      const cj = classify(text, { now: new Date(), links: post.links || [] });
      const jj = jobScore(text, cj, {});
      const looksJob = cj.isJob && jj.verdict === 'ok' && !learnInfo(text, post.links || []);
      if (post.file && this.addLearn(post, text, url, posted, now, true)) return 'learn';
      if (!looksJob && (!image || capt) && this.addLearn(post, text, url, posted, now, true)) return 'learn';
      if (!looksJob) { this.markSeen(url); return 'notjob'; }
    }
    if (posted < now - FIRST_DAYS * DAY && !opts.force) { this.markSeen(url); return 'old'; }
    // منح دراسية/ممولة ليست وظائف حتى لو جاءت من مصدر وظائف
    if (!opts.force && !post.file) {
      const tn = nrm(text);
      if (/(منحه دراسيه|منح دراسيه|منحه لدراسه|منحه ماجستير|منحه دكتوراه|منح ماجستير|ممول بالكامل|ممولة بالكامل|scholarship|fully funded|fellowship)/i.test(tn)
        && !/(مطلوب|شاغر|نعلن عن حاجه|vacanc|job title|position:)/i.test(tn) && this.addLearn(post, text, url, posted, now, true)) return 'learn';
    }
    this.ph('ingest:classify');
    const c = classify(text, { now: new Date(), links: post.links || [], force: opts.force, deadline: post.deadline || '', sectorHint: post.sector || '', srcName: post.srcName || '', learned: this.specLearned(), unlearned: this.specUnlearned() });
    if (post.title && post.title.length > 3) c.title = String(post.title).slice(0, 140);
    if (post.org) c.org = String(post.org).slice(0, 80);
    const tinfo = tenderInfo(text, c);
    const js = jobScore(text, c, { image: !!image });
    if (tinfo && js.verdict === 'reject' && js.score > -10 && (c.deadline || c.org)) js.verdict = 'ok';   // المناقصات بنية مختلفة عن الوظائف
    // 4.0.22: شبكة أمان: 3 علامات قوية أو أكثر (موعد، رابط تقديم، جهة، محافظة، اختصاص) ← لا يُرفض تلقائياً بل يذهب للمراجعة
    let safety = '';
    if (!opts.force && !tinfo && js.score > -10 && (js.verdict === 'reject' || !c.isJob) && strongSignals(c) >= 3 && JOBISH.test(nrm(text)) && !learnInfo(text, post.links || []) && !/(دوره|دورة|ورشه|ورشة|كورس|course|training|تدريب|منحه|منحة|scholarship)/i.test(String(c.title || ''))) {
      safety = (js.why || []).filter(w => /ترويج|بيع|قصير|روابط/.test(w)).join('، ') || (c.isJob ? 'درجة منخفضة' : 'لم يُصنَّف وظيفة');
      this.evAdd('safety_net');
    }
    if (!safety && !opts.force && (js.verdict === 'reject' || (!c.isJob && !image)) && !tinfo) {
      if ((!image || capt) && this.addLearn(post, text, url, posted, now)) return 'learn';
    }
    if (opts.force) { if (js.score <= -10) { this.markSeen(url); return 'notjob'; } }
    else if (!safety && (js.verdict === 'reject' || (!c.isJob && !image))) { this.markSeen(url); return 'notjob'; }
    if (c.govs.includes('unknown')) { const pm = text.match(/(?:📍|مكان العمل|الموقع|المكان|location)\s*[:：|\-]?\s*([^\n،,(|]{2,25})/i); if (pm && !/سوريا|syria|عن بعد|remote/i.test(pm[1])) this.evAdd('place_unk', pm[1].trim().slice(0, 25)); }
    if (image && text.startsWith('📷')) c.title = '📷 إعلان وظيفة بصورة';
    // 4.0.11: عنوان طلب عرض السعر حين يبدأ المنشور بالتحية
    if (tinfo && (/^(السلام عليكم|مرحبا|تحيه|تحية|نرجو|يرجى)/.test(String(c.title || '').trim()) || !c.title)) {
      const rq = text.match(/(عرض سعر|عروض اسعار|عروض أسعار|طلب عرض)[^\n]{0,25}?(لشراء|لتوريد|لتأمين|لتقديم|لتنفيذ)\s+([^\n،,.]{3,60})/);
      if (rq) c.title = `🧾 طلب عرض سعر: ${rq[2]} ${rq[3].trim()}`.slice(0, 120);
    }
    // 4.0.11: «ينتهي التقديم خلال ثلاثة أيام من تاريخه» ← تاريخ المنشور + المدة
    if (!c.deadline && tinfo) {
      const W = { 'يوم': 1, 'يومين': 2, 'ثلاث': 3, 'ثلاثه': 3, 'ثلاثة': 3, 'اربع': 4, 'اربعه': 4, 'أربعة': 4, 'خمس': 5, 'خمسه': 5, 'خمسة': 5, 'سبع': 7, 'سبعه': 7, 'سبعة': 7, 'عشر': 10, 'عشره': 10, 'عشرة': 10, 'اسبوع': 7, 'أسبوع': 7, 'اسبوعين': 14, 'أسبوعين': 14 };
      const dm = text.match(/خلال\s+(\d{1,2}|[\u0600-\u06FF]+)\s*(ايام|أيام|يوم|يوما|يوماً|اسبوع|أسبوع)?/);
      if (dm) { const k = /^\d+$/.test(dm[1]) ? +dm[1] : (W[dm[1]] || 0) * (/اسبوع|أسبوع/.test(dm[2] || '') && /^\D/.test(dm[1]) && !W[dm[1]] ? 7 : 1); if (k > 0 && k <= 60) c.deadline = new Date(posted + k * DAY + 3 * 3600e3).toISOString().slice(0, 10); }
    }
    if (c.deadline && Date.parse(c.deadline) < now - 2 * DAY) { this.markSeen(url); return 'expired'; }
    this.ph('ingest:dedup');
    const { k1, k2 } = dupKeys(c, text);
    const src = String(post.srcName || post.src || '').slice(0, 60);
    let dup = this.one(`SELECT id, srcs FROM jobs WHERE k1=? OR (?<>'' AND k2=?) LIMIT 1`, k1, k2, k2);
    const xk = c.isJob && !tinfo ? crossKeys(c, text) : [];
    if (!dup && xk.length) {
      const hit = this.one(`SELECT k.job_id id, j.srcs FROM job_keys k JOIN jobs j ON j.id=k.job_id WHERE k.k IN (${xk.map(() => '?').join(',')}) AND k.at>? LIMIT 1`, ...xk, now - 15 * DAY);
      if (hit) { dup = hit; this.evAdd('dup_cross'); }
    }
    this.markSeen(url);
    if (dup) {
      const srcs = (dup.srcs || '').split('\n');
      if (src && !srcs.includes(src)) this.run(`UPDATE jobs SET srcs=? WHERE id=?`, [...srcs, src].filter(Boolean).join('\n'), dup.id);
      return 'dup';
    }
    // 3.9: فلتر المحتوى: 2 محجوب، 1 مراجعة (لا يظهر في أي مكان قبل الموافقة)
    this.ph('ingest:insert');
    const mo = moderate(text, c, { kw: this.modKw() });
    if (safety && !mo.level) { mo.level = 1; mo.why = ['🛟 شبكة الأمان: كاد يُرفض (' + safety + ')']; }
    const hid = mo.level === 2 ? 6 : mo.level === 1 ? 5 : 0;
    const fl = [mo.female && 'f', mo.male && !mo.female && 'm', mo.phoneOnly && !mo.female && !mo.male && 'ph', formalOrg(text, c) && 'of', c.weak && 'sw'].filter(Boolean).join(',');
    this.run(
      `INSERT INTO jobs(k1,k2,url,title,org,specs,govs,sector,deadline,posted,created,src,srcs,apply,text,shared_by,updated,image,doubt,kind,tcat,bond,hidden,mod,mod_why,flags,sid,hay,untitled) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,?)`,
      k1, k2, url, c.title, c.org, c.specs.join(','), c.govs.join(','), c.sector, c.deadline, posted, now, src, src,
      c.apply, text.slice(0, MAX_TEXT), opts.sharedBy || null, image || null, js.verdict === 'doubt' && !opts.force && !tinfo ? 1 : 0,
      tinfo ? 'tender' : 'job', tinfo ? tinfo.tcat : null, tinfo ? tinfo.bond : null, hid, mo.level, mo.why.join(' • ').slice(0, 300) || null, fl || null,
      opts.sid || null, nrm(`${c.title} ${c.org} ${text.slice(0, 1500)}`).slice(0, 2000), c.untitled ? 1 : 0);
    // 4.0.11: المرفقات (كل صور الألبوم + الملفات) والإلغاءات
    this.ph('ingest:after');
    {
      const imgs = (post.images || []).filter(Boolean).slice(0, 4), docf = post.file || post.imgdoc;
      if (imgs.length > 1 || docf) {
        const jm = (this.one(`SELECT id FROM jobs WHERE k1=? ORDER BY id DESC`, k1) || {}).id;
        if (jm) this.run(`UPDATE jobs SET media=? WHERE id=?`, JSON.stringify({ imgs, ...(docf ? { doc: { name: String(docf.name || '').slice(0, 120), size: String(docf.size || '').slice(0, 20) } } : {}), src: /^https:\/\/t\.me\//.test(url) ? url : '' }), jm);
        if (docf) this.evAdd('media_new', post.imgdoc ? 'img' : 'doc');
      }
      if (tinfo && /(عرض سعر|عروض اسعار|عروض أسعار|طلب عرض|rfq)/i.test(text)) this.evAdd('rfq');
      if (tinfo && /(الغاء|إلغاء)\s*(اجراءات|إجراءات)?\s*(الاعلان|الإعلان|المناقص)|تم\s*(الغاء|إلغاء)|ينوه\s*(الى|إلى)\s*(الغاء|إلغاء)/.test(text)) {
        const jn = (this.one(`SELECT id FROM jobs WHERE k1=? ORDER BY id DESC`, k1) || {}).id;
        const nums = [...new Set((text.match(/رقم\s*\/?\s*(\d{3,})/g) || []).map(x => x.replace(/\D/g, '')))].slice(0, 3);
        let n = 0;
        for (const nu of nums) for (const o of this.q(`SELECT id, flags FROM jobs WHERE kind='tender' AND created>? AND id<>? AND text LIKE ? LIMIT 3`, now - 90 * DAY, jn || 0, `%${nu}%`)) {
          if (!/(^|,)cancel(,|$)/.test(o.flags || '')) { this.run(`UPDATE jobs SET flags=?, updated=?, unhid=? WHERE id=?`, [o.flags, 'cancel'].filter(Boolean).join(','), now, now, o.id); n++; }
        }
        if (jn) this.run(`UPDATE jobs SET flags=TRIM(COALESCE(flags,'')||',cxn',','), title=CASE WHEN title LIKE '❌%' THEN title ELSE '❌ '||title END WHERE id=?`, jn);
        this.evAdd('tender_cancel', n ? 'linked' : 'alone');
      }
    }
    if (raw0 !== text && (hid === 5 || tinfo)) { const jr = (this.one(`SELECT id FROM jobs WHERE k1=? ORDER BY id DESC`, k1) || {}).id; if (jr) this.run(`INSERT OR REPLACE INTO job_raw(job_id,raw,at) VALUES(?,?,?)`, jr, raw0.slice(0, 6000), now); }
    if (xk.length) { const jid0 = (this.one(`SELECT id FROM jobs WHERE k1=? ORDER BY id DESC`, k1) || {}).id; if (jid0) for (const k of xk) this.run(`INSERT OR IGNORE INTO job_keys(k,job_id,at) VALUES(?,?,?)`, k, jid0, now); }
    if (hid) {
      this.evAdd(hid === 6 ? 'mod_block' : 'mod_hold', mo.female ? 'female' : mo.religious ? 'religious' : 'words');
      for (const w of mo.why) { const mw = String(w).match(/^كلمة تحتاج مراجعة: (.+)$/); if (mw) this.evAdd('mod_word', mw[1].slice(0, 30)); }
      if (hid === 5) {
        const jid = (this.one(`SELECT id FROM jobs WHERE k1=? ORDER BY id DESC`, k1) || {}).id;
        if (jid) this.run(`INSERT OR IGNORE INTO chan_review(job_id,state,contact,at) VALUES(?,0,?,?)`, jid, '🛡 ' + mo.why.join(' • ').slice(0, 250), now);
      }
      return hid === 6 ? 'blocked' : 'held';
    }
    return 'added';
  }

  learnTags(title, howto, prov, text) {
    // ملفات المكتبات: القسم + العنوان أدق من النص؛ وتنظيف كلمات تُربك تصنيف الوظائف («المساحات الآمنة» ليست مساحة/هندسة)
    const src = howto ? [title, howto] : [title, text && String(text).slice(0, 800)];
    const nt = norm(src.join(' ')).replace(/(ال)?مساح(ات|ه)( (ال)?(صديقه|امنه|امن|تعلم|تعليميه))?/g, ' ').replace(/(^|\s)(ل|و|ب)?(ال)?انشاء(\s|$)/g, ' ');
    const specs = SPECS.filter(s => s.id !== 'training' && s.re.test(nt)).map(s => s.id).join(',');
    return { specs: specs ? ',' + specs + ',' : '', hay: nrm([title, howto, prov, String(text || '').slice(0, 700)].join(' ')) };
  }

  /** تعلّم مخصّص: فقط ما يطابق اهتمامات الشخص (اختصاصات + كلمات من سيرته) أو بحثه. */
  learnFind(req, b) {
    const t = bearer(req);
    const ses = t && this.one(`SELECT email FROM sessions WHERE token=?`, t);
    const acc = ses && this.one(`SELECT role FROM accounts WHERE email=?`, ses.email);
    const user = !!acc, admin = !!acc && acc.role === 'admin';
    const specs = new Set((Array.isArray(b.specs) ? b.specs : []).map(String).slice(0, 40));
    const terms = [...new Set((Array.isArray(b.terms) ? b.terms : []).map(x => String(x).trim()).filter(x => nrm(x).length >= 2))].slice(0, 60);
    const qw = nrm(String(b.q || '')).split(/\s+/).filter(w => w.length >= 2).slice(0, 6);
    const all = admin && !!b.all;
    const now = Date.now(), okDl = new Date(now - DAY).toISOString().slice(0, 10);
    const rows = this.q(`SELECT id,title,provider,lang,free,cert,deadline,link,url,text,posted,ftype,fsize,howto,specs,hay,reports,hidden,section,gmsg FROM learn
      WHERE ${all ? '' : 'hidden=0 AND '}created > ? AND (deadline IS NULL OR deadline='' OR deadline >= ?)`, now - 400 * DAY, okDl);
    const names = LABELS.specs || {};
    const out = [];
    for (const r of rows) {
      const hay = r.hay || '';
      let score = 0;
      const why = [];
      if (qw.length) {
        if (!qw.every(w => hay.includes(w))) continue;
        score = 10;
      } else if (!all) {
        for (const sp of String(r.specs || '').split(',')) if (sp && specs.has(sp)) { score += 3; if (why.length < 2) why.push(names[sp] || sp); }
        for (const tm of terms) if (aliasHit(hay, tm)) { score += 2; if (why.length < 2 && !why.includes(tm)) why.push(tm); if (score > 12) break; }
        if (!score) continue;
      }
      if (r.ftype) score += 0.5;
      out.push([score, r, why]);
    }
    out.sort((a, b2) => b2[0] - a[0] || (b2[1].posted || 0) - (a[1].posted || 0));
    const cap = all ? 3000 : !user ? 10 : qw.length ? 150 : 120;
    return json({
      now, guest: !user, admin, total: out.length, locked: user ? 0 : Math.max(0, out.length - 10),
      items: out.slice(0, cap).map(([sc, r, why]) => ({
        id: r.id, t: r.title, p: r.provider, l: r.lang, f: r.free, c: r.cert, d: r.deadline || '', a: r.link || r.url, u: r.url,
        x: String(r.text || '').slice(0, 220), d0: r.posted, ft: r.ftype || '', fs: r.fsize || '',
        h: String(r.link || '').startsWith('https://t.me/wazifati_lib') || r.gmsg ? '' : (r.howto || ''),   // ملف صار في القناة/المجموعة: لا حاجة لطريق البوت
        sc: r.section ? String(r.section).split(' ← ')[0] : '',
        w: why.join('، '), hid: r.hidden ? 1 : 0, rp: r.reports || 0,
      })),
    });
  }

  learnToJob(id) {
    const r = this.one(`SELECT * FROM learn WHERE id=?`, id);
    if (!r) throw new HttpErr(404, 'غير موجود');
    this.run(`DELETE FROM seen WHERE url=?`, r.url);
    const res = this.addJob({ url: r.url, text: r.text, date: r.posted, links: r.link ? [r.link] : [], srcName: r.provider }, { force: true });
    this.run(`UPDATE learn SET hidden=1 WHERE id=?`, id);
    return json({ ok: true, res });
  }

  addLearn(post, text, url, posted, now, lenient = false) {
    this.ph('ingest:learn');
    const f = post.file && post.file.name ? post.file : null;
    let li = learnInfo(text, post.links || []);
    if (f && lenient) li = li || { free: 1, lang: /[\u0600-\u06FF]/.test(f.name + text) ? 'ar' : 'en', cert: 0, link: '' };
    if (!li && lenient) {
      const links = (post.links || []).concat(String(text).match(/https?:\/\/[^\s<>"'()\]]+/g) || []);
      if (!links.length || text.length < 25) return false;
      const ar = (text.match(/[\u0600-\u06FF]/g) || []).length, la = (text.match(/[A-Za-z]/g) || []).length;
      li = { free: /(مجان|free\b|بدون رسوم)/i.test(text) ? 1 : 0, lang: ar >= la ? 'ar' : 'en', cert: /(شهاد|certificate)/i.test(text) ? 1 : 0, link: links[0] };
      if (/freecodecamp\.org|edlibre\.com/i.test(li.link)) li.free = 1;
    }
    if (!li) return false;
    let title = String(post.title || (f ? f.name.replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[_]+/g, ' ') : '')).trim();
    if (!title) title = (text.split('\n').map(x => x.trim()).find(x => x.length > 6) || text).replace(/^[^\p{L}\p{N}]+/u, '').slice(0, 120);
    const prov = String(post.srcName || post.src || '').slice(0, 60);
    const k1 = (f ? 'F:' + String(f.size || '') : 'L:') + nrm(title).replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 60);
    this.markSeen(url);
    // 4.0.25: كان استعلاماً واحداً بـ OR يمسح جدول المكتبة كله لكل ملف جديد؛ صار اثنين بفهرس لكل منهما
    if (this.one(`SELECT 1 FROM learn WHERE k1=?`, k1) || (!f && li.link && this.one(`SELECT 1 FROM learn WHERE link=?`, li.link))) return true;
    const t = nrm(title + ' ' + text);
    const skills = SEED_SKILLS.filter(([, , , , al]) => al.some(a => aliasHit(t, a))).map(x => x[0]).join(',');
    const dl = classify(text, { now: new Date() }).deadline || '';
    const tg = this.learnTags(title, post.howto, prov, text);
    this.run(`INSERT INTO learn(k1,url,link,title,provider,lang,free,cert,deadline,skills,text,posted,created,src,ftype,fsize,howto,specs,hay) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      k1, url, f ? (post.open || url) : li.link, title, prov, li.lang, li.free, li.cert, dl, skills, text.slice(0, 1500), posted, now, prov,
      f ? (String(f.name).split('.').pop() || 'file').toLowerCase().slice(0, 8) : null, f ? String(f.size || '').slice(0, 20) : null, post.howto ? String(post.howto).slice(0, 200) : null, tg.specs, tg.hay);
    if (f && post.rights) this.run(`UPDATE learn SET rights=?, doctype=?, publisher=?, arch=? WHERE k1=?`, String(post.rights).slice(0, 5), String(post.doctype || '').slice(0, 10), String(post.publisher || '').slice(0, 40), +post.arch || null, k1);
    // 4.0: قسم البوت الأصلي (مسار الضغطات) ← وسم + اختصاص + موضوع المكتبة
    if (post.howto) { const sc = this.secOf(post.howto, prov); if (sc) { this.run(`UPDATE learn SET section=?, sec=? WHERE k1=?`, sc.path, sc.key, k1); const sm = this.secSpec(sc.key); if (sm) this.run(`UPDATE learn SET specs=? WHERE k1=?`, ',' + sm + ',', k1); } }
    // 3.9: المحتوى الديني لا يظهر إلا بموافقة الأدمن أو من مصدر ديني موثوق؛ والمحجوب لا يظهر
    const mo = moderate(text, { title }, { learn: 1, kw: this.modKw(), relok: this.srcRelok(post._sid) });
    if (mo.level) { this.run(`UPDATE learn SET hidden=?, mod_why=? WHERE k1=?`, mo.level === 2 ? 6 : 5, mo.why.join(' • ').slice(0, 200), k1); this.evAdd(mo.level === 2 ? 'mod_block' : 'mod_hold', 'learn'); }
    return true;
  }

  learnList(req) {
    const t = bearer(req);
    const user = !!(t && this.one(`SELECT 1 FROM sessions WHERE token=?`, t));
    const now = Date.now();
    const okDl = new Date(now - DAY).toISOString().slice(0, 10);
    const base = `hidden=0 AND created > ? AND (deadline IS NULL OR deadline='' OR deadline >= ?)`;
    const total = this.one(`SELECT COUNT(*) AS n FROM learn WHERE ${base}`, now - 400 * DAY, okDl).n;
    const rows = this.q(`SELECT id,title,provider,lang,free,cert,deadline,skills,link,url,text,posted,ftype,fsize,howto,section FROM learn WHERE ${base} ORDER BY posted DESC LIMIT ?`, now - 400 * DAY, okDl, user ? 3000 : 10);
    return json({ now, guest: !user, locked: user ? 0 : Math.max(0, total - 10), items: rows.map(r => ({ id: r.id, t: r.title, p: r.provider, l: r.lang, f: r.free, c: r.cert, d: r.deadline || '', s: r.skills || '', a: r.link || r.url, u: r.url, x: (r.text || '').slice(0, 600), d0: r.posted, ft: r.ftype || '', fs: r.fsize || '', h: r.howto || '', sc: r.section ? String(r.section).split(' ← ')[0] : '' })) });
  }

  markSeen(url) { if (url) this.run(`INSERT OR REPLACE INTO seen(url,at) VALUES(?,?)`, url, Date.now()); }

  ingest(b) {
    const out = { added: 0, dup: 0, seen: 0, notjob: 0, old: 0, expired: 0, short: 0, learn: 0 };
    // 4.0.8: إعادة حساب علامات الجنس (f/m) لفرص آخر 30 يوماً مرة واحدة
    if (!this._gfix && (this.one(`SELECT v FROM meta WHERE k='gender_fix'`) || {}).v !== '1') {
      this._gfix = 1;
      for (const r of this.q(`SELECT id, title, org, text, flags FROM jobs WHERE created > ? AND hidden IN (0,5)`, Date.now() - 30 * DAY)) {
        const mo = moderate(r.text || '', { title: r.title, org: r.org }, { kw: this.modKw() });
        const old = String(r.flags || '').split(',').filter(x => x && x !== 'f' && x !== 'm');
        const nf = [mo.female && 'f', mo.male && !mo.female && 'm', ...old].filter(Boolean).join(',');
        if (nf !== (r.flags || '')) this.run(`UPDATE jobs SET flags=?, updated=? WHERE id=?`, nf, Date.now(), r.id);
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('gender_fix','1')`);
    }
    // 4.0.24: مرة واحدة: علامة «اختصاص ضعيف» sw + «خارج سوريا» لفرص آخر 14 يوماً
    if (!this._swfix && (this.one(`SELECT v FROM meta WHERE k='weak_fix'`) || {}).v !== '1') {
      this._swfix = 1;
      const now = Date.now();
      for (const r of this.q(`SELECT id, title, text, specs, govs, flags, untitled FROM jobs WHERE created > ? AND kind='job' AND hidden IN (0,5)`, now - 14 * DAY)) {
        const tn = ' ' + norm(r.title || '') + ' ';
        const sp = String(r.specs || '');
        const weak = !r.untitled && sp && sp !== 'other' && sp !== 'tender' && !SPECS.some(x => x.re.test(tn));
        const fl = String(r.flags || '').split(',').filter(x => x && x !== 'sw');
        if (weak) fl.push('sw');
        let govs = r.govs;
        if (govs === 'unknown') { const g = classify(r.text || '', { force: true }).govs.join(','); if (g === 'abroad') govs = g; }
        const nf = fl.join(',');
        if (nf !== (r.flags || '') || govs !== r.govs) this.run(`UPDATE jobs SET flags=?, govs=?, updated=? WHERE id=?`, nf || null, govs, now, r.id);
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('weak_fix','1')`);
    }
    // 4.1: إعادة تصنيف فرص آخر 30 يوماً بالقاموس الجديد (300 في كل دفعة): الاختصاص، المحافظة، والعناوين الخاطئة مثل «من نحن»
    const s41 = (this.one(`SELECT v FROM meta WHERE k='spec41'`) || {}).v || '0';
    if (s41 !== 'done' && !this._s41) {
      this._s41 = true;
      const now = Date.now(), rows = this.q(`SELECT id, title, text, specs, govs, flags, untitled, edited_at FROM jobs WHERE id > ? AND created > ? AND COALESCE(kind,'job')='job' AND hidden IN (0,5) ORDER BY id LIMIT 300`, +s41, now - 30 * DAY);
      const fixed = new Set(rows.length ? this.q(`SELECT DISTINCT job_id FROM fixes WHERE job_id BETWEEN ? AND ?`, rows[0].id, rows[rows.length - 1].id).map(x => x.job_id) : []);
      let ch = 0;
      for (const r of rows) {
        const c = classify(r.text || '', { now: new Date(), learned: this.specLearned(), unlearned: this.specUnlearned() });
        const fl = String(r.flags || '').split(',').filter(Boolean);
        const lock = fl.includes('sf') || fixed.has(r.id);   // صحّحه أدمن أو مستخدمون ← لا نلمس الاختصاص
        let title = r.title, specs = r.specs, govs = r.govs;
        if (!r.edited_at && !c.untitled && c.title !== r.title && (badTitle(r.title) || (c.title.includes(r.title) && c.title.length <= r.title.length + 25))) title = c.title;
        if (!lock && r.specs !== 'tender' && !r.untitled && c.specs.join(',') !== r.specs) specs = c.specs.join(',');
        if (!lock && c.govs.join(',') !== r.govs && r.govs !== 'unknown') govs = c.govs.join(',');
        const nf = fl.filter(x => x !== 'sw'); if (c.weak && !lock) nf.push('sw'); else if (lock && fl.includes('sw')) nf.push('sw');
        if (title !== r.title || specs !== r.specs || govs !== r.govs || nf.join(',') !== fl.join(',')) {
          this.run(`UPDATE jobs SET title=?, specs=?, govs=?, flags=?, updated=?, hay=CASE WHEN ?<>title THEN NULL ELSE hay END WHERE id=?`, title, specs, govs, nf.join(',') || null, now, title, r.id);
          ch++;
        }
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('spec41',?)`, rows.length < 300 ? 'done' : String(rows[rows.length - 1].id));
      if (ch) this.evAdd('spec41', '', ch);
    }
    if (!this._pfix && (this.one(`SELECT v FROM meta WHERE k='promo_fix'`) || {}).v !== '6') {   // 4.0.18: «تابع منصة … للوظائف 👇»، الهاشتاغات، وعناوين «المسمى الوظيفي | Position»
      this._pfix = true;
      for (const r of this.q(`SELECT id, title, text FROM jobs WHERE created > ?`, Date.now() - 30 * DAY)) {
        const t = this.cleanKeep(r.text || '');
        let ti = r.title;
        if (isLabelTitle(r.title || '') || /^\s*#/.test(r.text || '') || /^(ال)?(منظمه|شركه|مؤسسه|جمعيه|هيئه)\s*[^\s]{1,25}$/.test(norm(r.title || ''))) { const f = findTitle(t || r.text || ''); if (f && !isLabelTitle(f)) ti = f; }
        if ((t && t !== r.text) || ti !== r.title) this.run(`UPDATE jobs SET text=?, title=?, hay=NULL, updated=? WHERE id=?`, t || r.text, ti, Date.now(), r.id);   // updated ← يُعدَّل منشور القناة أيضاً
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('promo_fix','6')`);
    }
    if (!this._mfix && (this.one(`SELECT v FROM meta WHERE k='mod_fix'`) || {}).v !== '4') {   // 4.2.5: '3' بعد حذف model/موديل   // 3.9.6: إعادة فحص المحجوز بالقاموس الجديد والإفراج عمّا حُجز خطأً
      this._mfix = true;
      const now = Date.now(); let freed = 0;
      for (const r of this.q(`SELECT * FROM jobs WHERE hidden IN (5,6) AND mod>0 AND created > ?`, now - 30 * DAY)) {
        const mo = moderate(r.text || '', r, { kw: this.modKw() });
        const lvl = mo.level, hid = lvl === 2 ? 6 : lvl === 1 ? 5 : 0;
        if (hid === r.hidden && (mo.why.join(' • ') || null) === r.mod_why) continue;
        const rv = this.one(`SELECT state FROM chan_review WHERE job_id=?`, r.id);
        if (rv && rv.state === 2) continue;   // رفضتَه أنت يدوياً
        this.run(`UPDATE jobs SET hidden=?, mod=?, mod_why=?, unhid=CASE WHEN ?=0 THEN ? ELSE unhid END, updated=? WHERE id=?`, hid, lvl, mo.why.join(' • ').slice(0, 300) || null, hid, now, now, r.id);
        if (hid === 0) { freed++; this.run(`DELETE FROM chan_review WHERE job_id=? AND state=0`, r.id); }
        else this.run(`UPDATE chan_review SET contact=? WHERE job_id=? AND state=0`, '🛡 ' + mo.why.join(' • ').slice(0, 250), r.id);
        if (hid === 5) this.run(`INSERT OR IGNORE INTO chan_review(job_id,state,contact,at) VALUES(?,0,?,?)`, r.id, '🛡 ' + mo.why.join(' • ').slice(0, 250), now);
      }
      for (const r of this.q(`SELECT id, title, text, src FROM learn WHERE hidden=5`)) {
        const mo = moderate(String(r.text || ''), { title: r.title }, { learn: 1, kw: this.modKw(), relok: false });
        if (!mo.level) this.run(`UPDATE learn SET hidden=0, mod_why=? WHERE id=?`, '', r.id);
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('mod_fix','4')`);
      if (freed) this.ctx.waitUntil(this.notifyAdmins(`🛡 حدّثتُ قاموس الفلتر: أُفرج عن ${freed} إعلان كان محجوزاً خطأً وأُزيلت من مراجعتك.`));
    }
    if (!this._tfix && (this.one(`SELECT v FROM meta WHERE k='title_fix'`) || {}).v !== '2') {   // 3.9.1: إصلاح العناوين (أرقام وظّفني، «المسمى الوظيفي»، «الشاغر الوظيفي:»)
      this._tfix = true;
      const now = Date.now();
      for (const r of this.q(`SELECT id, title, text, specs, kind FROM jobs WHERE created > ? AND kind='job' AND COALESCE(edited_at,0)=0`, now - 30 * DAY)) {
        const c = classify(r.text || '', { now: new Date(), learned: this.specLearned(), unlearned: this.specUnlearned() });
        if (c.title === r.title && !c.untitled) continue;
        const specs = r.specs === 'other' || c.untitled ? c.specs.join(',') : r.specs;
        this.run(`UPDATE jobs SET title=?, untitled=?, specs=?, updated=?, hay=NULL WHERE id=?`, c.title, c.untitled ? 1 : 0, specs, now, r.id);
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('title_fix','2')`);
    }
    if (!this._t6 && (this.one(`SELECT v FROM meta WHERE k='title_fix6'`) || {}).v !== '1') {   // 4.2.6: عناوين هي بنود شروط أو سطر موعد (لا يمسّ ما عدّلته أنت)
      this._t6 = true;
      const now = Date.now();
      for (const r of this.q(`SELECT id, title, text, specs, kind FROM jobs WHERE created > ? AND COALESCE(edited_at,0)=0`, now - 30 * DAY)) {
        if (!r.title || !badTitle(r.title)) continue;
        const c = classify(r.text || '', { now: new Date(), learned: this.specLearned(), unlearned: this.specUnlearned() });
        if (c.title === r.title || (r.kind === 'tender' && !c.title)) continue;
        this.run(`UPDATE jobs SET title=?, untitled=?, updated=?, hay=NULL WHERE id=?`, c.title, c.untitled ? 1 : 0, now, r.id);
        this.evAdd('title_fix6');
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('title_fix6','1')`);
    }
    if (!this._hayDone) {   // 3.9: نص البحث للفرص القديمة على دفعات (فهرس جزئي: لا يقرأ إلا الصفوف الناقصة)
      const hr = this.q(`SELECT id, title, org, text FROM jobs INDEXED BY jobs_hay_null WHERE hay IS NULL LIMIT 400`);
      for (const r of hr) this.run(`UPDATE jobs SET hay=? WHERE id=?`, nrm(`${r.title} ${r.org || ''} ${String(r.text || '').slice(0, 1500)}`).slice(0, 2000), r.id);
      if (hr.length < 400) this._hayDone = true;
    }
    this.ph('ingest:start');
    const sp = b.sourceId ? (this.one(`SELECT purpose FROM sources WHERE id=?`, b.sourceId) || {}).purpose : '';
    for (const post of (b.posts || []).slice(0, 60)) { const r = this.addJob(post, sp === 'learn' ? { purpose: 'learn', sid: +b.sourceId || 0 } : { sid: +b.sourceId || 0 }); out[r] = (out[r] || 0) + 1; }
    this.ph('ingest:tail');
    if ((b.posts || []).length) this.evAdd('ingest_posts', '', Math.min(60, b.posts.length));
    if (b.sourceId) for (const k of ['added', 'notjob', 'short', 'dup', 'expired', 'learn', 'held', 'blocked']) if (out[k]) this.evAdd('src_' + k, String(b.sourceId), out[k]);
    if (b.sourceId && out.added && (this.one(`SELECT repo FROM sources WHERE id=?`, +b.sourceId) || {}).repo) this.evAdd('probe_added', String(b.sourceId), out.added);
    if (b.sourceId && out.added) this.run(`UPDATE sources SET total = total + ? WHERE id=?`, out.added, b.sourceId);
    if (b.sourceId && out.learn) this.run(`UPDATE sources SET learn_total = COALESCE(learn_total,0) + ? WHERE id=?`, out.learn, b.sourceId);
    if (b.sourceId && out.notjob) this.run(`UPDATE sources SET rejected = COALESCE(rejected,0) + ? WHERE id=?`, out.notjob, b.sourceId);
    this.cleanup();
    // النشر في القناة: مرة كل 3 دقائق على الأكثر (كان مع كل دفعة جلب ← ملايين القراءات يومياً)
    const rqc = this.rqCfg();
    const flIv = Math.round(100 * this.readsEff() / 5e6) >= 80 ? 1800e3 : rqc.eco ? 600e3 : 180e3;
    if (out.added && !rqc.frozen && Date.now() - (this._lastFl || 0) > flIv) { this._lastFl = Date.now(); this.ctx.waitUntil(this.chanFlush()); }
    return json(out);
  }

  known(b) {
    const urls = (b.urls || []).slice(0, 300);
    return json({ known: urls.filter(u => this.q(`SELECT 1 FROM seen WHERE url=?`, u).length) });
  }

  cleanup() { return ALS.run({ tag: 'cleanup', sub: 'cleanup' }, () => this.cleanup0()); }
  cleanup0() {
    const last = +((this.one(`SELECT v FROM meta WHERE k='cleanup'`) || {}).v || 0);
    if (Date.now() - last < 20 * 3600e3) return;   // 3.9.5: مرة يومياً (كان كل 6 ساعات)
    this.run(`DELETE FROM jobs WHERE created < ?`, Date.now() - KEEP_DAYS * DAY);
    this.run(`DELETE FROM learn WHERE created < ? AND ftype IS NULL`, Date.now() - 150 * DAY);
    this.run(`DELETE FROM ev WHERE day < ?`, this.dayDm(120));
    this.run(`DELETE FROM job_raw WHERE at < ?`, Date.now() - 30 * DAY);   // 4.0.6: الإحصاءات الأقدم من 120 يوماً
    this.run(`DELETE FROM chan_posted WHERE at < ?`, Date.now() - 60 * DAY);   // 4.0.3: كانت مع كل دفعة نشر
    this.run(`DELETE FROM chan_review WHERE state IN (2,3) AND at < ?`, Date.now() - 60 * DAY);
    this.run(`DELETE FROM learn WHERE created < ? AND ftype IS NOT NULL`, Date.now() - 420 * DAY);
    this.run(`DELETE FROM seen WHERE at < ?`, Date.now() - 120 * DAY);
    this.run(`DELETE FROM fixes WHERE status<>'pending' AND created < ?`, Date.now() - 30 * DAY);
    this.run(`DELETE FROM job_keys WHERE at < ?`, Date.now() - 30 * DAY);
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('cleanup',?)`, String(Date.now()));
    if (!this.rqCfg().eco) try { this.trustCompute(); } catch (_) { /* */ }
    // نص البحث للفرص القديمة (دفعات)
    for (const r of this.q(`SELECT id, title, org, text FROM jobs INDEXED BY jobs_hay_null WHERE hay IS NULL LIMIT 1500`)) this.run(`UPDATE jobs SET hay=? WHERE id=?`, nrm(`${r.title} ${r.org || ''} ${String(r.text || '').slice(0, 1500)}`).slice(0, 2000), r.id);
  }

  share(me, b) {
    let text = String(b.text || '').trim();
    const link = String(b.url || '').trim();
    if (link && !text.includes(link)) text += '\n' + link;
    if (text.length < 10) throw new HttpErr(400, 'النص قصير');
    const found = text.match(/https?:\/\/\S+/);
    const url = link || (found ? found[0] : '') || 'share:' + me.email + ':' + Date.now();
    const who = (me.name || me.email.split('@')[0]).slice(0, 40);
    return json({ result: this.addJob({ text, url, srcName: 'مشاركة من ' + who, date: Date.now() }, { force: true, sharedBy: me.email }) });
  }

  // ===== تصحيح التصنيف =====
  fix(me, b) {
    const id = +b.id;
    const job = this.one(`SELECT id FROM jobs WHERE id=?`, id);
    if (!job) throw new HttpErr(404, 'الإعلان غير موجود');
    const specs = cleanCsv(b.specs, LABELS.specs), govs = cleanCsv(b.govs, LABELS.govs);
    const sector = LABELS.sectors[b.sector] ? b.sector : '';
    const title = String(b.title || '').trim(), org = b.org == null ? null : String(b.org).trim();
    if (title && (title.length < 3 || title.length > 140)) throw new HttpErr(400, 'العنوان من 3 إلى 140 حرفاً');
    if (org && org.length > 80) throw new HttpErr(400, 'اسم الجهة طويل (80 حرفاً كحد أقصى)');
    if (me.role === 'admin') {
      this.applyFix(id, specs, govs, sector);
      if (title || org != null) this.editJob(id, title, org, me.email, null);
      return json({ ok: true, applied: true });
    }
    if (title || org != null) {
      const cur = this.one(`SELECT title, org FROM jobs WHERE id=?`, id);
      if ((!title || title === cur.title) && (org == null || org === (cur.org || ''))) throw new HttpErr(400, 'لم تغيّر شيئاً');
    }
    this.run(`DELETE FROM fixes WHERE job_id=? AND email=? AND status='pending'`, id, me.email);   // تصحيح واحد لكل مستخدم
    this.run(`INSERT INTO fixes(job_id,email,specs,govs,sector,note,status,created,title,org) VALUES(?,?,?,?,?,?,?,?,?,?)`, id, me.email, specs, govs, sector, String(b.note || '').slice(0, 300), 'pending', Date.now(), title || null, org);
    // 4.0.22: إجماع 3 مستخدمين على نفس الاختصاص أو المحافظة ← يُطبَّق ويُتعلَّم
    for (const [col, val] of [['specs', specs], ['govs', govs]]) {
      if (!val) continue;
      const nv = (this.one(`SELECT COUNT(DISTINCT email) n FROM fixes WHERE job_id=? AND ${col}=? AND status='pending'`, id, val) || {}).n || 0;
      if (nv >= 3) {
        this.applyFix(id, col === 'specs' ? val : '', col === 'govs' ? val : '', '');
        if (col === 'specs') { try { this.specLearn(id, val); } catch (_) { /* */ } }
        this.run(`UPDATE fixes SET status='auto' WHERE job_id=? AND ${col}=? AND status='pending'`, id, val);
        this.evAdd('learn_auto', 'fix_' + col);
        return json({ ok: true, applied: true, consensus: true });
      }
    }
    return json({ ok: true, applied: false });
  }

  applyFix(id, specs, govs, sector) {
    const j = this.one(`SELECT specs, govs, sector, flags FROM jobs WHERE id=?`, id);
    if (!j) return;
    const fl = String(j.flags || '').split(',').filter(x => x && x !== 'sf'); if (specs || govs) fl.push('sf');   // 4.1: صُحِّح يدوياً ← لا تغيّره إعادة التصنيف
    this.run(`UPDATE jobs SET specs=?, govs=?, sector=?, flags=?, updated=? WHERE id=?`, specs || j.specs, govs || j.govs, sector || j.sector, fl.join(',') || null, Date.now(), id);
  }

  /** تعديل عنوان/جهة الإعلان مع حفظ الأصل. org=null يعني «بلا تغيير». */
  editJob(id, title, org, by, via) {
    const j = this.one(`SELECT title, org FROM jobs WHERE id=?`, id);
    if (!j) throw new HttpErr(404, 'الإعلان غير موجود');
    title = String(title || '').trim();
    if (title && (title.length < 3 || title.length > 140)) throw new HttpErr(400, 'العنوان من 3 إلى 140 حرفاً');
    if (org != null) { org = String(org).trim(); if (org.length > 80) throw new HttpErr(400, 'اسم الجهة طويل (80 حرفاً كحد أقصى)'); }
    const nt = title || j.title, no = org == null ? (j.org || '') : org;
    if (nt === j.title && no === (j.org || '')) return false;
    const now = Date.now();
    this.run(`UPDATE jobs SET title=?, org=?, title_orig=COALESCE(title_orig, ?), org_orig=COALESCE(org_orig, ?), edited_by=?, edit_via=?, edited_at=?, edit_reviewed=?, updated=? WHERE id=?`,
      nt, no, j.title, j.org || '', by, via, now, by === FIRST_ADMIN ? 1 : 0, now, id);
    return true;
  }

  restoreEdit(id) {
    const j = this.one(`SELECT title_orig, org_orig, edited_at FROM jobs WHERE id=?`, id);
    if (!j || !j.edited_at) throw new HttpErr(400, 'لا يوجد تعديل لاسترجاعه');
    this.run(`UPDATE jobs SET title=COALESCE(title_orig, title), org=COALESCE(org_orig, org), title_orig=NULL, org_orig=NULL, edited_by=NULL, edit_via=NULL, edited_at=0, edit_reviewed=1, updated=? WHERE id=?`, Date.now(), id);
    return json({ ok: true });
  }

  decideFix(me, b) {
    const f = this.one(`SELECT * FROM fixes WHERE id=?`, +b.id);
    if (!f) throw new HttpErr(404, 'غير موجود');
    if (b.ok) {
      try { this.specLearn(f.job_id, b.specs != null ? cleanCsv(b.specs, LABELS.specs) : f.specs); } catch (_) { /* */ }
      this.applyFix(f.job_id, b.specs != null ? cleanCsv(b.specs, LABELS.specs) : f.specs, b.govs != null ? cleanCsv(b.govs, LABELS.govs) : f.govs, f.sector);
      if (f.title || f.org != null) this.editJob(f.job_id, f.title || '', f.org, me.email, f.email);
    }
    this.run(`UPDATE fixes SET status=? WHERE id=?`, b.ok ? 'done' : 'rejected', f.id);
    return json({ ok: true });
  }

  // ===== المصادر =====
  parseSource(raw) {
    let v = String(raw || '').trim(), kind = 'site', m;
    if ((m = v.match(/^(?:https?:\/\/)?(?:www\.)?t\.me\/c\/(\d{5,})/i))) return { kind: 'tgc', value: m[1], nkey: 'tgc:' + m[1] };
    if ((m = v.match(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:\+|joinchat\/)([\w-]{6,})/i))) return { kind: 'tgp', value: 'https://t.me/+' + m[1], nkey: 'tgp:' + m[1] };
    if ((m = v.match(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?([A-Za-z0-9_]{4,})/i)) || (m = v.match(/^@?([A-Za-z][A-Za-z0-9_]{3,})$/))) { kind = 'tg'; v = m[1]; }
    if (kind === 'tg' && /bot$/i.test(v)) kind = 'tgbot';
    if (kind.startsWith('tg')) { }
    else if (/lnkd\.in|bit\.ly|tinyurl|t\.co\//i.test(v)) kind = 'link';
    else if (/facebook\.com|fb\.com|fb\.me|linkedin\.com|instagram\.com/i.test(v)) kind = 'manual';
    else if (/(\/feed\/?$|\/rss|\.rss$|rss\.xml|atom\.xml|\/feeds?\/)/i.test(v)) kind = 'rss';
    else if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
    return { kind, value: v, nkey: sourceKey(kind, v) };
  }

  suggest(me, b) {
    const raw = String(b.value || '').trim();
    if (raw.length < 4) throw new HttpErr(400, 'أدخل رابطاً صحيحاً');
    const s = this.parseSource(raw);
    const isAdmin = me.role === 'admin';
    const ex = this.one(`SELECT id, name, value, pending, enabled FROM sources WHERE nkey=? OR lower(value)=lower(?) OR lower(orig)=lower(?)`, s.nkey, s.value, raw);
    if (ex) {
      if (isAdmin && !ex.enabled && !ex.pending) this.run(`UPDATE sources SET enabled=1 WHERE id=?`, ex.id);
      return json({ dup: true, name: isAdmin ? (ex.name || ex.value) : null, pending: !!ex.pending });
    }
    const name = String(b.name || '').trim() || s.value;
    const purpose = b.purpose === 'learn' ? 'learn' : 'jobs';
    this.run(`INSERT INTO sources(kind,value,name,added_by,orig,nkey,pending,enabled,created,purpose) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      s.kind, s.value, name, me.email, raw, s.nkey, isAdmin ? 0 : 1, isAdmin ? 1 : 0, Date.now(), purpose);
    return json({ ok: true, pending: !isAdmin, kind: s.kind });
  }

  approve(b) {
    if (b.ok) this.run(`UPDATE sources SET pending=0, enabled=1 WHERE id=?`, +b.id);
    else this.run(`DELETE FROM sources WHERE id=?`, +b.id);
    return json({ ok: true });
  }

  /** 4.0: مصادر الجولة: النشطة + «مرة يومياً» إن مرّ يوم + فحص شهري خفيف لما في المستودع */
  sourcesForRun() {
    const now = Date.now(), paused = this.libPaused();
    const rows = this.q(`SELECT * FROM sources WHERE enabled=1 AND pending=0 AND (tier IS NULL OR tier<>'daily' OR COALESCE(last_run,0) < ?) ORDER BY id`, now - 20 * 3600e3).filter(r => r.kind !== 'tgbot' || !paused);
    const month = new Date(now + 3 * 3600e3).toISOString().slice(0, 7);
    if ((this.one(`SELECT v FROM meta WHERE k='repo_probe'`) || {}).v !== month && new Date(now + 3 * 3600e3).getUTCDate() <= 3) {
      const probe = this.q(`SELECT * FROM sources WHERE repo=1 AND kind IN ('tg','web','rss') ORDER BY id LIMIT 80`).map(r => ({ ...r, probe: 1 }));
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('repo_probe',?)`, month);
      return [...rows, ...probe];
    }
    return rows;
  }

  report(b) {
    const id = +b.id, now = Date.now(), STALE = 30 * 60e3;
    // 4.1.3: تقرير المصدر كان 3–4 عمليات UPDATE لكل مصدر في كل جولة (أكبر مصدر للكتابات). الآن عملية واحدة، وفقط عند تغيّر شيء
    // أو مرور 30 دقيقة على آخر ختم زمني.
    const cur = this.one(`SELECT created, last_run, last_try, last_ok, last_err, last_count, fail_since, state, mark FROM sources WHERE id=?`, id);
    if (!cur) return json({ ok: true });
    const sets = [], vals = [];
    const put = (col, v) => { sets.push(col + '=?'); vals.push(v); };
    if (!cur.created || now - (cur.last_run || 0) > STALE) { put('last_run', now); if (!cur.created) put('created', now); }
    if (b.resolved && b.resolved.kind) {
      const { kind, value } = b.resolved;
      const nk = sourceKey(kind, value);
      const clash = this.one(`SELECT id FROM sources WHERE (nkey=? OR lower(value)=lower(?)) AND id<>?`, nk, value, id);
      if (clash) this.run(`UPDATE sources SET enabled=0, kind=?, last_err=? WHERE id=?`, kind, 'مكرر مع مصدر آخر', id);
      else this.run(`UPDATE sources SET kind=?, value=?, nkey=? WHERE id=?`, kind, value, nk, id);
    }
    if (b.state != null) { const v = String(b.state).slice(0, 20000); if (v !== cur.state) put('state', v); }
    if (b.mark != null) { const v = String(b.mark).slice(0, 4000); if (v !== cur.mark) put('mark', v); }
    if (b.name) this.run(`UPDATE sources SET name=? WHERE id=? AND (name=value OR name=orig OR name='' OR name IS NULL)`, String(b.name).slice(0, 60), id);
    if (b.ok) {
      const cnt = +b.count || 0;
      if (cur.last_err != null || cur.fail_since != null || cur.last_count !== cnt || now - (cur.last_ok || 0) > STALE) { put('last_try', now); put('last_ok', now); put('last_err', null); put('last_count', cnt); put('fail_since', null); }
    } else {
      const err = String(b.err || 'خطأ').slice(0, 200);
      if (cur.last_err !== err || now - (cur.last_try || 0) > STALE) { put('last_try', now); put('last_err', err); if (cur.fail_since == null) put('fail_since', now); }
    }
    if (sets.length) this.run(`UPDATE sources SET ${sets.join(', ')} WHERE id=?`, ...vals, id);
    if (b.final) {
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('last_run',?)`, String(Date.now()));
      this.autoDisable();
    }
    return json({ ok: true });
  }

  /** يوقف تلقائياً المصدر الذي فشل FAIL_DAYS أيام متتالية، إلا عند عطل عام (أغلب المصادر تفشل معاً). */
  autoDisable() {
    const now = Date.now();
    const base = `enabled=1 AND pending=0 AND kind<>'manual' AND COALESCE(last_err,'') NOT LIKE '⏸%'`;
    const total = this.one(`SELECT COUNT(*) AS n FROM sources WHERE ${base}`).n;
    const failing = this.q(`SELECT id, name, last_err, fail_since FROM sources WHERE ${base} AND fail_since IS NOT NULL`);
    if (total >= 4 && failing.length / total > 0.5) {
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('systemic',?)`, JSON.stringify({ at: now, failing: failing.length, total }));
      return;
    }
    for (const s of failing) {
      if (now - s.fail_since >= FAIL_DAYS * DAY)
        this.run(`UPDATE sources SET enabled=0, auto_off=?, last_err=? WHERE id=?`, now, ('أُوقف تلقائياً بعد ' + FAIL_DAYS + ' أيام من الفشل: ' + (s.last_err || '')).slice(0, 200), s.id);
    }
  }

  // ===== البلاغات =====
  flag(me, b) {
    const id = +b.id;
    const j = this.one(`SELECT id, flag_ok, hidden FROM jobs WHERE id=?`, id);
    if (!j) throw new HttpErr(404, 'الإعلان غير موجود');
    this.run(`INSERT OR IGNORE INTO flags(job_id,email,created) VALUES(?,?,?)`, id, me.email, Date.now());
    const n = this.one(`SELECT COUNT(*) AS n FROM flags WHERE job_id=?`, id).n;
    let hidden = !!j.hidden;
    if (!j.hidden && !j.flag_ok && (n >= 2 || me.role === 'admin')) {
      this.run(`UPDATE jobs SET hidden=?, updated=? WHERE id=?`, me.role === 'admin' ? 2 : 1, Date.now(), id);
      this.killNote(id, me.role === 'admin' ? '🚩 بلاغ مشرف (حذف فوري)' : '🚩 بلاغان من مستخدمين', me.email);
      hidden = true;
      const sj = this.one(`SELECT sid FROM jobs WHERE id=?`, id); if (sj && sj.sid) this.evAdd('src_flag', String(sj.sid));
    }
    return json({ ok: true, n, hidden });
  }

  decideFlag(b) {
    const id = +b.id;
    if (b.action === 'delete') this.run(`UPDATE jobs SET hidden=2, updated=? WHERE id=?`, Date.now(), id);
    else this.run(`UPDATE jobs SET hidden=0, flag_ok=1, updated=? WHERE id=?`, Date.now(), id);
    this.run(`DELETE FROM flags WHERE job_id=?`, id);
    return json({ ok: true });
  }

  // ===== المستخدمون =====
  users() {
    return this.q(`SELECT a.email, a.name, a.photo, a.role, a.status, a.created, a.last_seen, a.last_sync, a.model, a.ver, a.cv_updated, a.prefs,
      (SELECT COUNT(*) FROM sources s WHERE s.added_by=a.email) AS contrib,
      (SELECT COUNT(*) FROM jobs j WHERE j.shared_by=a.email) AS shares
      FROM accounts a ORDER BY a.created DESC`).map(a => {
      let apps = 0; try { apps = Object.keys((JSON.parse(a.prefs || '{}').apps) || {}).length; } catch (_) { /* */ }
      const { prefs, ...o } = a;
      return { ...o, apps, via: /@telegram\.user$/.test(a.email) ? 'tg' : 'google', cv: a.cv_updated ? 1 : 0 };
    });
  }

  guestStats() {
    const n = (sql, ...a) => (this.one(sql, ...a) || {}).n || 0, wk = Date.now() - 7 * DAY;
    return {
      total: n(`SELECT COUNT(*) n FROM installs WHERE mode='guest'`), active7: n(`SELECT COUNT(*) n FROM installs WHERE mode='guest' AND last_seen>?`, wk),
      new7: n(`SELECT COUNT(*) n FROM installs WHERE mode='guest' AND first_seen>?`, wk),
      vers: this.q(`SELECT app_ver v, COUNT(*) n FROM installs WHERE mode='guest' GROUP BY app_ver ORDER BY n DESC LIMIT 8`),
      models: this.q(`SELECT model v, COUNT(*) n FROM installs WHERE mode='guest' GROUP BY model ORDER BY n DESC LIMIT 8`),
    };
  }

  setRole(me, b) {
    const email = String(b.email || '').toLowerCase();
    if (email === FIRST_ADMIN) throw new HttpErr(400, 'لا يمكن تغيير صلاحية المدير الأول');
    this.run(`UPDATE accounts SET role=? WHERE email=?`, b.role === 'admin' ? 'admin' : 'user', email);
    return json({ ok: true });
  }

  setStatus(me, b) {
    const email = String(b.email || '').toLowerCase();
    if (email === FIRST_ADMIN || email === me.email) throw new HttpErr(400, 'لا يمكن إيقاف هذا الحساب');
    const st = b.status === 'blocked' ? 'blocked' : 'active';
    this.run(`UPDATE accounts SET status=? WHERE email=?`, st, email);
    if (st === 'blocked') this.run(`DELETE FROM sessions WHERE email=?`, email);
    return json({ ok: true });
  }

  /** الحد الأدنى للإصدار (تحديث إجباري). فارغ = معطّل. */
  minInfo() {
    const g = k => (this.one(`SELECT v FROM meta WHERE k=?`, k) || {}).v || '';
    return { minVer: g('min_ver'), minMsg: g('min_msg') };
  }

  setMinVer(b) {
    const v = String(b.ver || '').trim();
    if (v && !/^\d+(\.\d+){0,3}$/.test(v)) throw new HttpErr(400, 'صيغة الإصدار غير صحيحة (مثال: 1.9)');
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('min_ver',?)`, v);
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('min_msg',?)`, String(b.msg || '').trim().slice(0, 300));
    return json({ ok: true, ...this.minInfo() });
  }

  announce(me, b) {
    const t = String(b.text || '').trim();
    if (t.length < 2) throw new HttpErr(400, 'النص فارغ');
    this.run(`INSERT INTO announcements(text,email,created) VALUES(?,?,?)`, t.slice(0, 1000), me.email, Date.now());
    return json({ ok: true });
  }

  pending(since) {
    // 4.0.14: الأعداد الثابتة تُحسب مرة كل 5 دقائق (التطبيق يسأل عنها مع كل مزامنة للأدمن)
    if (!this._pend || Date.now() - this._pend.at > 5 * 60e3) this._pend = { at: Date.now(), v: {
      sources: this.q(`SELECT id, name, value, added_by, created FROM sources WHERE pending=1 ORDER BY id`),
      fixes: this.one(`SELECT COUNT(*) AS n FROM fixes WHERE status='pending'`).n,
      flags: this.one(`SELECT COUNT(DISTINCT f.job_id) AS n FROM flags f JOIN jobs j ON j.id=f.job_id WHERE j.hidden<2`).n,
      edits: this.one(`SELECT COUNT(*) AS n FROM jobs INDEXED BY jobs_edits WHERE edited_at > 0 AND edit_reviewed=0`).n,
      reports: this.one(`SELECT COUNT(*) AS n FROM client_reports WHERE resolved=0`).n,
      chanReview: this.reviewCount(0) } };
    return {
      ...this._pend.v,
      newFlags: this.one(`SELECT COUNT(*) AS n FROM flags WHERE created > ?`, since).n,
      newReports: this.one(`SELECT COUNT(*) AS n FROM client_reports WHERE resolved=0 AND last_seen > ?`, since).n,
      newFixes: this.one(`SELECT COUNT(*) AS n FROM fixes WHERE status='pending' AND created > ?`, since).n,
      autoOff: this.q(`SELECT name FROM sources WHERE auto_off > ? AND ? > 0 ORDER BY auto_off DESC LIMIT 10`, since, since).map(r => r.name),
      systemic: (() => { const m = JSON.parse((this.one(`SELECT v FROM meta WHERE k='systemic'`) || {}).v || 'null'); return m && m.at > since && since > 0 ? m : null; })(),
      newUsers: this.q(`SELECT email, name FROM accounts WHERE created > ? AND ? > 0 ORDER BY created DESC LIMIT 10`, since, since),
    };
  }

  stats() {
    const now = Date.now();
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const start = new Date(new Date(now - i * DAY).toISOString().slice(0, 10)).getTime();
      days.push({ day: new Date(start).toISOString().slice(0, 10), n: this.one(`SELECT COUNT(*) AS n FROM jobs WHERE created >= ? AND created < ?`, start, start + DAY).n });
    }
    return {
      jobs: this.one(`SELECT COUNT(*) AS n FROM jobs`).n,
      today: this.one(`SELECT COUNT(*) AS n FROM jobs WHERE created > ?`, now - DAY).n,
      users: this.one(`SELECT COUNT(*) AS n FROM accounts`).n,
      active7: this.one(`SELECT COUNT(*) AS n FROM accounts WHERE last_seen > ?`, now - 7 * DAY).n,
      lastRun: +((this.one(`SELECT v FROM meta WHERE k='last_run'`) || {}).v || 0),
      days,
      topSources: this.q(`SELECT name, total, last_count, COALESCE(rejected,0) AS rejected FROM sources WHERE pending=0 ORDER BY total DESC LIMIT 10`),
      noisy: this.q(`SELECT name, total, rejected FROM sources WHERE pending=0 AND COALESCE(rejected,0) >= 5 ORDER BY 1.0*rejected/(total+rejected) DESC LIMIT 10`),
      cleanup: JSON.parse((this.one(`SELECT v FROM meta WHERE k='mig15'`) || {}).v || 'null'),
      broken: this.q(`SELECT name, last_err FROM sources WHERE pending=0 AND last_err IS NOT NULL AND kind<>'manual' AND (enabled=1 OR auto_off>0)`),
      installs: {
        total: this.one(`SELECT COUNT(*) AS n FROM installs`).n,
        registered: this.one(`SELECT COUNT(*) AS n FROM installs WHERE mode='registered'`).n,
        guest: this.one(`SELECT COUNT(*) AS n FROM installs WHERE mode='guest'`).n,
        active7: this.one(`SELECT COUNT(*) AS n FROM installs WHERE last_seen > ?`, now - 7 * DAY).n,
        rooted: this.one(`SELECT COUNT(*) AS n FROM installs WHERE rooted=1`).n,
        topModels: this.q(`SELECT model, COUNT(*) AS n FROM installs WHERE model<>'' GROUP BY model ORDER BY n DESC LIMIT 10`),
        brands: this.installBrands(),
        appVers: this.q(`SELECT app_ver AS v, COUNT(*) AS n FROM installs WHERE app_ver<>'' GROUP BY app_ver ORDER BY n DESC LIMIT 15`),
        new1: this.one(`SELECT COUNT(*) AS n FROM installs WHERE first_seen > ?`, now - DAY).n,
        new7: this.one(`SELECT COUNT(*) AS n FROM installs WHERE first_seen > ?`, now - 7 * DAY).n,
        daily: this.q(`SELECT CAST((first_seen + 3*3600000) / 86400000 AS INTEGER) AS d, COUNT(*) AS n FROM installs WHERE first_seen > ? GROUP BY d ORDER BY d`, now - 30 * DAY),
        legacy30: this.one(`SELECT COUNT(*) AS n FROM legacy_seen WHERE last > ?`, now - 30 * DAY).n,
        androidVers: this.q(`SELECT android_ver AS v, COUNT(*) AS n FROM installs WHERE android_ver<>'' GROUP BY android_ver ORDER BY n DESC LIMIT 8`),
      },
      deletions: {
        total: this.one(`SELECT COUNT(*) AS n FROM deletion_reasons`).n,
        byReason: this.q(`SELECT reason, COUNT(*) AS n FROM deletion_reasons GROUP BY reason ORDER BY n DESC`),
      },
    };
  }

  // ===== مفاتيح التشغيل عن بُعد (2.4) =====
  flagsObj() {
    const out = { ...DEFAULT_FLAGS };
    for (const r of this.q(`SELECT k, enabled FROM feature_flags`)) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_FLAGS, r.k)) out[r.k] = !!r.enabled;
    }
    return out;
  }

  setFeature(b) {
    const k = String(b.key || '').trim();
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_FLAGS, k)) throw new HttpErr(400, 'مفتاح غير معروف');
    this.run(`INSERT OR REPLACE INTO feature_flags(k,enabled,updated) VALUES(?,?,?)`, k, b.enabled ? 1 : 0, Date.now());
    return json({ ok: true, flags: this.flagsObj() });
  }

  // ===== تقارير الأخطاء وفشل الدخول (2.4) =====
  clientReport(b) {
    const kind = b.kind === 'auth_fail' ? 'auth_fail' : 'crash';
    const ver = String(b.ver || '').slice(0, 24);
    const android = String(b.android || '').slice(0, 24);
    const model = String(b.model || '').slice(0, 80);
    const rooted = b.rooted ? 1 : 0;
    const code = String(b.code || '').slice(0, 60);
    const clean = s => String(s || '').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]').replace(/Bearer\s+\S+/gi, 'Bearer [redacted]');
    const msg = clean(b.msg).slice(0, 400);
    const trace = clean(b.trace).slice(0, 2500);
    const first = (msg || trace.split('\n')[0] || '').slice(0, 100);
    const sig = `${kind}|${ver}|${code}|${first}`;
    const now = Date.now();
    const ex = this.one(`SELECT id, notified FROM client_reports WHERE sig=?`, sig);
    if (ex) {
      this.run(`UPDATE client_reports SET count=count+1, last_seen=?, model=?, android_ver=?, rooted=?, resolved=0 WHERE id=?`, now, model, android, rooted, ex.id);
    } else {
      this.run(`INSERT INTO client_reports(kind,sig,app_ver,android_ver,model,rooted,err_code,msg,trace,count,first_seen,last_seen,resolved) VALUES(?,?,?,?,?,?,?,?,?,1,?,?,0)`,
        kind, sig, ver, android, model, rooted, code, msg, trace, now, now);
    }
    const kb = this.kbFor(`${kind} ${code} ${msg} ${trace}`);
    // 3.0.3: الانهيارات تصل للبوت أيضاً — أول ظهور، ثم مرة كل 12 ساعة لنفس الخطأ
    const row = this.one(`SELECT id, notified, count FROM client_reports WHERE sig=?`, sig);
    if (kind === 'crash' && row && now - (row.notified || 0) > 12 * 3600e3 && this.env.TG_BOT_TOKEN && this.env.TG_CHAT_ID && this.alertOk()) {
      this.run(`UPDATE client_reports SET notified=? WHERE id=?`, now, row.id);
      const top = trace.split('\n').filter(x => x.trim()).slice(0, 4).join('\n');
      const txt = `💥 ${row.count > 1 ? 'تكرر' : 'انهيار جديد'} في وظيفتي (v${ver})${row.count > 1 ? ` ×${row.count}` : ''}\n📱 ${model || '?'} (Android ${android || '?'})${rooted ? ' 🔓 روت' : ''}\n🔎 ${code}: ${msg.slice(0, 200)}\n${top.slice(0, 600)}`
        + (kb ? `\n\n💡 معروف: ${kb.title}\n${kb.fix}` : '\n\n❓ خطأ غير معروف بعد — أضف حله من التطبيق: المزيد ← الأخطاء');
      this.ctx.waitUntil(this.notifyTg(txt));
    }
    if (kind === 'auth_fail' && this.env.TG_BOT_TOKEN && this.env.TG_CHAT_ID && this.alertOk()) {
      const txt = `⚠️ فشل تسجيل دخول في وظيفتي (v${ver})\n📱 ${model || 'غير معروف'} (Android ${android || '?'})${rooted ? '\n🔓 الجهاز عليه روت (Root)' : ''}\n❌ ${code}: ${msg}`;
      this.ctx.waitUntil(this.notifyTg(txt + (kb ? `\n💡 ${kb.title}: ${kb.fix}` : '')));
    }
    return json({ ok: true, tip: kb && kb.user_msg ? kb.user_msg : '' });
  }

  kbFor(text) {
    const t = String(text || '').toLowerCase();
    for (const k of this.q(`SELECT * FROM kb ORDER BY id`)) {
      const parts = String(k.match || '').split('|').map(x => x.trim().toLowerCase()).filter(Boolean);
      if (parts.some(x => t.includes(x))) return k;
    }
    return null;
  }

  /** حالة حساب القراءة الخاص في تيليغرام؛ تنبيه المطوّر عند التعطل (مرة كل 12 ساعة). */
  tgStatus(b) {
    if (b.id) { const ids = new Set(String((this.one(`SELECT v FROM meta WHERE k='reader_ids'`) || {}).v || '').split(',').filter(Boolean)); ids.add(String(b.id)); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('reader_ids',?)`, [...ids].join(',')); }
    const prev = JSON.parse((this.one(`SELECT v FROM meta WHERE k='tg_account'`) || {}).v || '{}');
    const now = Date.now();
    const st = { ok: !!b.ok, err: String(b.err || '').slice(0, 200), at: now, name: String(b.name || prev.name || '').slice(0, 60), alerted: prev.alerted || 0 };
    if (!st.ok && b.alert && this.env.TG_BOT_TOKEN && this.env.TG_CHAT_ID && now - (prev.alerted || 0) > 12 * 3600e3) {
      st.alerted = now;
      this.ctx.waitUntil(this.notifyTg('⚠️ حساب القراءة في وظيفتي متوقف\n' + st.err + '\nأعد تسجيل الدخول من GitHub: Actions ← «تسجيل دخول حساب تيليغرام»'));
    }
    if (st.ok) st.alerted = 0;
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('tg_account',?)`, JSON.stringify(st));
    return json({ ok: true });
  }

  /** الملخص اليومي للمطوّر على تيليغرام (مرة في اليوم بتوقيت دمشق). */
  digest(force) {
    const day = this.dayDm();
    const done = (this.one(`SELECT v FROM meta WHERE k='digest_day'`) || {}).v;
    if (done === day && !force) return json({ skip: true });
    const n = (sql, ...a) => (this.one(sql, ...a) || {}).n || 0;
    const pendingSrc = n(`SELECT COUNT(*) n FROM sources WHERE pending=1`);
    const failing = this.q(`SELECT name,value FROM sources WHERE enabled=1 AND pending=0 AND kind<>'manual' AND fail_since IS NOT NULL AND fail_since>0 AND COALESCE(last_err,'') NOT LIKE '⏸%' LIMIT 5`);
    const autoOff = this.q(`SELECT name,value FROM sources WHERE auto_off=1 AND enabled=0 LIMIT 5`);
    const tg = JSON.parse((this.one(`SELECT v FROM meta WHERE k='tg_account'`) || {}).v || 'null');
    const pend = this.reviewCount(0);
    const L = [`📊 ملخص وظيفتي — ${day}`, '', this.summaryText(1), '', this.reachText(1), '',
      pend ? `⏳ بانتظار مراجعتك للقناة: ${pend}` : '',
      pendingSrc ? `📨 مصادر مقترحة بانتظار موافقتك: ${pendingSrc}` : '',
      tg ? (tg.ok ? '👤 حساب القراءة: متصل' : `⚠️ حساب القراءة متوقف: ${tg.err}`) : '',
      failing.length ? '❌ مصادر تفشل: ' + failing.map(f => f.name || f.value).join('، ') : '',
      autoOff.length ? '⏸ أُوقفت تلقائياً: ' + autoOff.map(f => f.name || f.value).join('، ') : '',
    ].filter(x => x !== '');
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('digest_day',?)`, day);
    const text = L.join('\n').replace(/\n{3,}/g, '\n\n');
    if (this.env.TG_BOT_TOKEN && this.env.TG_CHAT_ID) this.ctx.waitUntil(this.tgApi('sendMessage', { chat_id: this.env.TG_CHAT_ID, text: text.slice(0, 4000), reply_markup: { inline_keyboard: [[{ text: '🛠 لوحة التحكم', callback_data: 'p' }]] } }));
    return json({ ok: true, text });
  }

  // ===== قناة الوظائف على تيليغرام (3.1.2) =====
  chanCfg() {
    const d = { on: 1, chat: '@wazifati_jobs', n: 8, times: [9, 18], tenders: 1, mode: 'all', cap: 150 };
    try { return { ...d, ...JSON.parse((this.one(`SELECT v FROM meta WHERE k='chan'`) || {}).v || '{}') }; } catch (_) { return d; }
  }

  chanSet(b) {
    const c = this.chanCfg();
    if (b.on != null) c.on = b.on ? 1 : 0;
    if (b.tenders != null) c.tenders = b.tenders ? 1 : 0;
    if (b.n != null) c.n = Math.max(1, Math.min(15, +b.n || 8));
    if (b.cap != null) c.cap = Math.max(5, Math.min(400, +b.cap || 150));
    if (b.mode != null) c.mode = b.mode === 'best' ? 'best' : 'all';
    if (b.times != null) {
      const t = [...new Set(String(b.times).split(/[^\d]+/).map(Number).filter(x => x >= 0 && x <= 23))].sort((a, b) => a - b).slice(0, 6);
      if (t.length) c.times = t;
    }
    if (b.chat) c.chat = String(b.chat).trim().slice(0, 64);
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan',?)`, JSON.stringify(c));
    return { ok: true, cfg: c };
  }

  /** هل الفرصة لجمهور سوريا؟ (محافظة سورية أو «كل سوريا»؛ «عن بعد» فقط إن ذُكرت سوريا؛ لا دول أخرى) */
  chanSyria(r, lenient) {
    const g = String(r.govs || '').split(',').filter(Boolean);
    const t = norm(`${r.title || ''} ${r.org || ''} ${r.text || ''}`);
    if (/(الامارات|دبي|ابوظبي|ابو ظبي|السعوديه|الرياض|جده|قطر|الدوحه|الكويت|البحرين|سلطنه عمان|مسقط|تركيا|اسطنبول|غازي عنتاب|عنتاب|انطاكيا|العراق|بغداد|اربيل|كردستان العراق|لبنان|بيروت|الاردن|عمان الاردن|مصر|القاهره|ليبيا|المانيا|اوروبا|خارج القطر|خارج سوريا|\buae\b|dubai|saudi|qatar|kuwait|turkey|istanbul|gaziantep|iraq|erbil|lebanon|beirut|jordan|amman|egypt|germany)/.test(t)) return false;
    if (g.some(x => !['abroad', 'unknown', 'remote', 'all'].includes(x))) return true;
    if (g.includes('all')) return true;
    if (g.includes('remote')) return /(سوريا|سوريه|syria)/.test(t);
    if (!g.includes('abroad') && /(في سوريا|في سوريه|داخل سوريا|داخل سوريه|انحاء سوريا|محافظات سوريا|in syria|across syria|syria based)/.test(t)) return true;   // 4.0.20: «للعمل في سوريا» بلا محافظة محددة
    return !!lenient && !g.includes('abroad');   // المناقصات: غالباً بلا محافظة
  }

  /** وسيلة تواصل شخصية (واتساب/هاتف/معرّف تيليغرام في سطر التقديم) ← تحتاج مراجعة قبل القناة */
  chanContact(text) {
    const T = String(text || '');
    const phones = T.match(/(?:\+|00)?963[\s-]?9\d(?:[\s-]?\d){7}|\b09\d(?:[\s-]?\d){7}\b|wa\.me\/\d+|(?:\+|00)\d{9,14}/g) || [];
    const handles = [];
    for (const line of T.split('\n')) if (/(تقديم|للتقديم|ارسال|إرسال|أرسل|ارسل|راسل|مراسل|تواصل|للاستفسار|واتس|whats|cv|سيره|سيرة|apply|contact)/i.test(line))
      for (const m of line.match(/(?:^|[^\w.])@[A-Za-z]\w{3,}\b|t\.me\/[A-Za-z]\w{3,}/g) || []) handles.push(m.replace(/^[^@t]+/, ''));
    const hasWa = /(واتس|whats ?app|wa\.me)/i.test(T);
    return (phones.length || handles.length) ? [...new Set([...phones, ...handles])].slice(0, 4).join(' ، ') + (hasWa ? ' (واتساب)' : '') : '';
  }

  /** مناقصة من «مصدر نظامي»: جهة واضحة + عنصر رسمي (رقم/تأمين/موعد/دفتر شروط/موقع أو إيميل رسمي) */
  /** جهة المناقصة: من التصنيف، أو من صيغة «تعلن/يعلن <الجهة> عن…» */
  tenderOrg(r) {
    const o = this.cleanText(this.unNorm(r.text, r.org)).trim();
    if (o && !/(الكاين|الكائن|المذكور|المعني|المختص)/.test(o)) return o;
    const T = String(r.text || '');
    const m = T.match(/(?:تعلن|يعلن|أعلنت|اعلنت|تدعو|يدعو)\s+([^\n،,:]{4,70}?)\s+(?:عن|عزمها|رغبتها|الشركات|الراغبين|المتعهدين|الموردين)/);
    if (m) return m[1].trim();
    // 4.0.9: الوسوم (#محافظة_درعا #الهيئة_العامة_للإمداد) وعبارات الجهات الرسمية
    const ORGW = '(?:ال)?(?:محافظ[ةه]|وزار[ةه]|مديري[ةه]|الهيئ[ةه]|هيئ[ةه]|المؤسس[ةه]|مؤسس[ةه]|منظم[ةه]|بلدي[ةه]|مجلس|جمعي[ةه]|الشرك[ةه] العام[ةه]|شرك[ةه]|جامع[ةه]|مستشفى|الهلال الأحمر|برنامج|UN|UNDP|UNICEF|WFP|UNHCR|IOM|FAO|WHO)';
    const h = T.match(new RegExp('#(' + ORGW + '[_\\p{L}\\p{N}]{2,60})', 'u'));
    if (h) return h[1].replace(/_/g, ' ').trim();
    const w = T.match(new RegExp('(?:^|[\\s|:،(])(' + ORGW + '\\s+[^\\n،,:|]{3,50})', 'u'));
    if (w && !/(الكاين|الكائن|المذكور|المعني|المختص|ذاتها|نفسها)/.test(w[1])) return w[1].trim();
    for (const o of this.orgLearned()) if (o && nrm(T).includes(o)) return o;
    const dom = T.match(/https?:\/\/(?:www\.)?([a-z0-9-]+)\.(?:gov\.sy|org\.sy|edu\.sy|com\.sy|sy)\b/i);   // موقع سوري رسمي
    if (dom) return dom[1].toUpperCase() + ' (.sy)';
    return '';
  }
  /** 4.0.9: جهات تعلّمها التطبيق من تصحيحات الأدمن */
  orgLearned() { if (!this._ol) { try { this._ol = JSON.parse((this.one(`SELECT v FROM meta WHERE k='org_learn'`) || {}).v || '[]'); } catch (_) { this._ol = []; } } return this._ol; }
  /** مناقصة فارغة: بلا جهة ولا موعد ولا رقم ولا رابط ولا تواصل ← تُؤرشف تلقائياً بلا مراجعة */
  tenderEmpty(r) {
    if (this.tenderOrg(r).length >= 3 || r.deadline || r.bond) return false;
    return !/(\d{4,}|https?:\/\/|[\w.+-]+@[\w-]+\.[\w.]+|رقم|موعد|تاريخ|حتى|لغاي[ةه]|آخر|اخر|ظرف|كشف|دفتر|وثائق|عروض)/i.test(String(r.text || ''));
  }

  tenderFormal(r) {
    const org = this.tenderOrg(r);
    if (org.length < 3) return false;
    const T = String(r.text || '');
    return !!(r.bond || r.deadline || /(\.sy\/|\.sy\b|بالكتاب رقم|الكتاب رقم|بتاريخ\s*\d|الظرف المختوم|بالظرف|السرع[ةه] الكلي[ةه]|الكشف التقديري|طلب عروض|عروض اسعار|عروض أسعار|للمر[ةه] الثاني[ةه]|مناقص[ةه] رقم|اعلان رقم|إعلان رقم|رقم المناقص|رقم الإعلان|رقم الاعلان|دفتر (ال)?شروط|استلام (ال)?(وثائق|دفاتر|دفتر)|تأمين|التأمين|https?:\/\/(?!t\.me)|[\w.+-]+@[\w-]+\.[\w.]+|tender no|rfq|rfp|itb)/i.test(T));
  }

  /** مفتاح الجهة لتجميع مناقصاتها (بعد توحيد الكتابة وحذف الكلمات العامة) */
  orgKey(org) {
    const stop = new Set(['ال', 'مؤسسه', 'الموسسه', 'موسسه', 'المؤسسه', 'شركه', 'الشركه', 'مديريه', 'المديريه', 'هييه', 'الهييه', 'مجلس', 'العامه', 'العام', 'السوريه', 'سوريه', 'في', 'لل', 'ل', 'و']);
    return norm(String(org || '')).replace(/[^\p{L}\p{N}\s]+/gu, ' ').split(/\s+/).filter(w => w && !stop.has(w)).join('').slice(0, 24);
  }

  /** المرشّحون للنشر (وظائف ومناقصات). freshDays: نافذة الجديد (3 عادةً، 7 في التعبئة).
   *  الحالات: 0 بانتظار، 1 موافق، 2 مرفوض، 3 مؤرشف (5 أيام بلا قرار). الموافق عليه يُنشر حتى 14 يوماً ما دام موعده قائماً. */
  chanCands(freshDays = 3) {
    const now = Date.now(), today = new Date(now + 3 * 3600e3).toISOString().slice(0, 10);
    // 3.9.3: الفرص الحديثة فقط (+ ما وافقت عليه في المراجعة)، والمستبعَد نهائياً يُعلَّم حتى لا يُقرأ كل مرة
    const cols = `j.id,j.title,j.org,j.specs,j.govs,j.deadline,j.apply,j.src,j.url,j.text,j.created,j.posted,j.kind,j.bond,j.tcat,j.flags,j.untitled,j.sid,j.media,j.image`;
    // 3.9.5: «علامة آخر فحص»: الجديد بعد آخر فحص فقط + ما بقي صالحاً ولم يُنشر بعد (طابور) + ما وافقت عليه
    const hw = +((this.one(`SELECT v FROM meta WHERE k='chan_hw'`) || {}).v || 0);
    let pend = []; try { pend = JSON.parse((this.one(`SELECT v FROM meta WHERE k='chan_pend'`) || {}).v || '[]'); } catch (_) { /* */ }
    const rows = this.q(`SELECT ${cols} FROM jobs j WHERE j.id>? AND j.created>? AND j.hidden=0 AND (j.doubt=0 OR j.kind='tender') AND (j.deadline IS NULL OR j.deadline='' OR j.deadline>=?)
      AND NOT EXISTS (SELECT 1 FROM chan_posted p WHERE p.job_id=j.id) ORDER BY j.id DESC LIMIT 800`, hw, now - freshDays * DAY, today);
    const maxId = (this.one(`SELECT MAX(id) m FROM jobs`) || {}).m || hw;
    const have = new Set(rows.map(r => r.id));
    const pendIds = pend.map(Number).filter(id => id > 0 && !have.has(id)).slice(0, 400);
    if (pendIds.length) for (const r of this.q(`SELECT ${cols} FROM jobs j WHERE j.id IN (${pendIds.join(',')}) AND j.hidden=0 AND (j.deadline IS NULL OR j.deadline='' OR j.deadline>=?)
      AND NOT EXISTS (SELECT 1 FROM chan_posted p WHERE p.job_id=j.id)`, today)) { rows.push(r); have.add(r.id); }
    for (const r of this.q(`SELECT ${cols} FROM chan_review rv JOIN jobs j ON j.id=rv.job_id WHERE rv.state=1 AND j.hidden=0 AND j.created>? AND (j.deadline IS NULL OR j.deadline='' OR j.deadline>=?)
      AND NOT EXISTS (SELECT 1 FROM chan_posted p WHERE p.job_id=j.id)`, now - 14 * DAY, today)) if (!have.has(r.id)) rows.push(r);
    const rev = {};
    if (rows.length) for (const x of this.q(`SELECT job_id, state FROM chan_review WHERE job_id IN (${rows.map(r => +r.id).join(',')})`)) rev[x.job_id] = x.state;
    const skip = id => this.run(`INSERT OR IGNORE INTO chan_posted(job_id,at,msg_id,skip,kind) VALUES(?,?,0,1,'x')`, id, now);
    const out = []; let added = 0;
    for (const r of rows) {
      const fresh = r.created > now - freshDays * DAY, tender = r.kind === 'tender';
      if (!this.chanSyria(r, tender ? 1 : 0)) { skip(r.id); continue; }
      const fr = !tender && this.fraudy(r.text);
      const c = fr ? '⚠️ اشتباه احتيال: يطلب مالاً' + (this.chanContact(r.text) ? ' • ' + this.chanContact(r.text) : '') : this.chanContact(r.text);
      // 3.9: الإعلانات الموجّهة للإناث تمر بفلتر المحتوى قبل ذلك؛ الذكور وغير المحدد تُنشر مع وسيلة التواصل؛ المراجعة هنا لشبهة الاحتيال فقط
      if (!tender && r.untitled) { skip(r.id); continue; }
      if (/(^|,)cancel(,|$)/.test(r.flags || '')) { skip(r.id); continue; }   // 4.0.11: مناقصة أُلغيت   // بلا مسمى واضح لا يُنشر في القناة
      let needs = tender ? !this.tenderFormal(r) : !!fr;
      if (needs && tender && r.sid && this.srcTrusted(r.sid)) needs = false;   // 4.0.9: مصدر وافقت على 5 من مناقصاته دون تعديل
      if (needs && tender && rev[r.id] == null && this.tenderEmpty(r)) {   // مناقصة فارغة ← أرشيف تلقائي
        this.run(`INSERT OR IGNORE INTO chan_review(job_id,state,contact,at,by) VALUES(?,3,?,?,'تلقائي')`, r.id, '🗄 مناقصة فارغة (بلا جهة ولا موعد ولا رقم ولا رابط)', now);
        this.evAdd('tender_empty'); rev[r.id] = 3; continue;
      }
      if (!tender && !fr && c) r.keepContact = 1;
      if (needs) {
        if (rev[r.id] == null) { if (!fresh) continue; this.run(`INSERT OR IGNORE INTO chan_review(job_id,state,contact,at) VALUES(?,0,?,?)`, r.id, c || (tender ? 'مناقصة بلا جهة أو عنصر رسمي واضح' : ''), now); rev[r.id] = 0; added++; }
        if (rev[r.id] !== 1) continue;
        r.keepContact = 1;
      } else if (rev[r.id] === 2 || rev[r.id] === 3 || !fresh) continue;
      out.push(r);
    }
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_hw',?)`, String(maxId));
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_pend',?)`, JSON.stringify(out.map(r => r.id).slice(0, 400)));
    return { out, added };
  }

  /** 3.9: يُظهر وسيلة التواصل: بعد الموافقة، أو تلقائياً لإعلانات الذكور وغير المحدد (الإناث تمر بالمراجعة أولاً) */
  keepC(r) {
    const rv = this.one(`SELECT state FROM chan_review WHERE job_id=?`, r.id);
    if (rv && rv.state === 1) return 1;
    return !/(^|,)f(,|$)/.test(r.flags || '') && !this.fraudy(r.text) ? 1 : 0;
  }

  chanScore(r) { return (r.keepContact ? 4 : 0) + (r.apply ? 3 : 0) + (r.deadline ? 2 : 0) + (r.org ? 1 : 0) + (/other/.test(r.specs || 'other') ? 0 : 1) - (Date.now() - r.created) / DAY; }

  /** n=0 ← كل المرشّحين (مرتبين حسب الجودة) بلا حدود توازن */
  chanPick(n, rows) {
    rows = rows || this.chanCands().out.filter(r => r.kind !== 'tender');
    const seenT = new Set();
    const cand = rows.filter(r => { const k = norm(String(r.title || '')).slice(0, 40) + '|' + norm(String(r.org || '')).slice(0, 20); if (seenT.has(k)) return false; seenT.add(k); return true; })
      .sort((a, b) => this.chanScore(b) - this.chanScore(a));
    if (!n) return cand;
    const out = [], ps = {}, pg = {};
    for (const pass of [1, 2]) for (const r of cand) {
      if (out.length >= n) break;
      if (out.includes(r)) continue;
      const s = String(r.specs || 'other').split(',')[0], g = String(r.govs || 'unknown').split(',')[0];
      if (pass === 1 && ((ps[s] || 0) >= 2 || (pg[g] || 0) >= 3)) continue;
      ps[s] = (ps[s] || 0) + 1; pg[g] = (pg[g] || 0) + 1; out.push(r);
    }
    return out;
  }

  /** اسم المصدر يُذكر فقط إن كان موقعاً حقيقياً (لا قنوات/مجموعات/بوتات تيليغرام) */
  srcSite(r) {
    const u = String(r.url || '');
    if (!/^https?:\/\//i.test(u)) return '';
    try {
      const h = new URL(u).hostname.toLowerCase().replace(/^www\./, '');
      if (/(^|\.)(t\.me|telegram\.me|telegram\.org|telegram\.dog|facebook\.com|fb\.com|fb\.me|instagram\.com|whatsapp\.com|wa\.me|x\.com|twitter\.com)$/.test(h)) return '';
      return h;
    } catch (_) { return ''; }
  }

  /** يستعيد الكتابة الأصلية (ة، ئ، أ…) لعنوان/جهة استُخرجت من نص مُطبّع */
  unNorm(raw, x) {
    raw = String(raw || ''); x = String(x || '');
    if (!x || raw.includes(x)) return x;
    let n = ''; const idx = [];
    for (let i = 0; i < raw.length; i++) { const c = norm(raw[i]); if (c.length === 1) { n += c; idx.push(i); } }
    const k = norm(x), pos = n.indexOf(k);
    return pos < 0 || !k ? x : raw.slice(idx[pos], idx[pos + k.length - 1] + 1);
  }

  /** ينظّف النص من الترويج لقنوات أخرى؛ keep=1 يُبقي معرّفات سطر التقديم (بعد موافقة المراجع) */
  cleanText(text, keep) {
    return String(text || '').split('\n').map(line => {
      if (/(تابعونا|انضموا|اشتركوا|للمزيد من|قناتنا|رابط القناة|join us|follow us|subscribe)/i.test(line)) return '';
      const contactLine = keep && /(تقديم|ارسال|إرسال|أرسل|ارسل|راسل|مراسل|تواصل|للاستفسار|واتس|whats|cv|سيره|سيرة|apply|contact)/i.test(line);
      let x = line.replace(/https?:\/\/(t\.me|telegram\.me)\/\S+/gi, '').replace(/(^|\s)t\.me\/\S+/gi, '$1');
      if (!contactLine) x = x.replace(/(^|[^\w.])@[A-Za-z]\w{3,}\b/g, '$1');
      return x.replace(/[ \t]{2,}/g, ' ').trim();
    }).filter((l, i, a) => l || (a[i - 1] && a[i - 1] !== '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  chanTenders() {
    return this.chanCands().out.filter(r => r.kind === 'tender').slice(0, 12);
  }

  chanFmt() {
    const esc = x => String(x == null ? '' : x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const tag = x => '#' + String(x).replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '');
    const stag = x => tag(String(x).split(/\s+و|،|\s+/)[0]);
    const lab = (map, v, skip) => String(v || '').split(',').filter(k => k && !skip.includes(k)).map(k => map[k]).filter(Boolean);
    return { esc, tag, stag, lab };
  }

  /** منشور مستقل لوظيفة واحدة */
  mediaLink(r) {
    let m = {}; try { m = JSON.parse(r.media || '{}'); } catch (_) { /* */ }
    if (m.doc && m.fid) return `📎 <a href="${SITE}/m/${r.id}">${/\.(jpe?g|png|webp)$/i.test(m.doc.name || '') || m.kind === 'photo' ? 'صورة الإعلان الرسمي' : 'ملف الإعلان الرسمي'}</a>`;
    const n = (m.imgs || []).length || (r.image ? 1 : 0);
    return n ? `🖼 ` + Array.from({ length: Math.min(n, 4) }, (_, i) => `<a href="${SITE}/m/${r.id}?i=${i}">صورة ${n > 1 ? i + 1 : 'الإعلان'}</a>`).join(' • ') : '';
  }
  chanJobText(r) {
    const { esc, tag, stag, lab } = this.chanFmt();
    const clean = this.cleanText(r.text, r.keepContact);
    const title = esc(this.cleanText(this.unNorm(r.text, r.title)).slice(0, 120)) || 'فرصة عمل';
    const org = esc(this.cleanText(this.unNorm(r.text, r.org)).slice(0, 60));
    const govs = lab(LABELS.govs, r.govs, ['unknown']), specs = lab(LABELS.specs, r.specs, ['other']);
    const e = [`💼 <b>${title}</b>`];
    if (org) e.push(`🏢 ${org}`);
    const meta = [govs.length ? '📍 ' + govs.join('، ') : '', specs.length ? '🎓 ' + specs.slice(0, 2).join('، ') : ''].filter(Boolean).join('  ');
    if (meta) e.push(esc(meta));
    if (r.deadline) e.push(`⏳ آخر موعد: ${esc(r.deadline)}`);
    if (r.keepContact) { const c = this.chanContact(r.text); if (c) e.push(`📞 للتقديم: ${esc(c)}`); }
    if (/(^|,)ph(,|$)/.test(r.flags || '')) e.push('⚠️ تواصل هاتفي فقط — تحقّق من الجهة قبل الذهاب، ولا تدفع أي مبلغ');
    // 3.9.9: الوصف كاملاً داخل صندوق مطوي (يفتحه القارئ بلمسة) + رابط التطبيق
    const tn = norm(String(r.title || ''));
    const body = clean.split('\n').map(x => x.trim()).filter((x, i, a) => x.length > 1 && norm(x) !== tn && !/^[^\p{L}\p{N}]*(job title|position|entity|organization|المسمي الوظيفي|المسمي|الجهه|الشاغر الوظيفي)\s*[:：]?$/iu.test(norm(x))).join('\n');
    const tail = [];
    const site = this.srcSite(r);
    if (site) tail.push(`🌐 المصدر: ${esc(site)}`);
    { const md = this.mediaLink(r); if (md) tail.push(md); }   // 4.0.11: صورة/ملف الإعلان الرسمي من خادمنا
    tail.push(`📲 <a href="${SITE}/download?from=chp">حمّل تطبيق وظيفتي</a> — فرص حسب اختصاصك`);
    const tags = [...new Set([...lab(LABELS.govs, r.govs, ['unknown', 'all']).slice(0, 2).map(tag), ...specs.slice(0, 2).map(stag)])];
    if (tags.length) tail.push(tags.join(' '));
    tail.push(`⚠️ لا تدفع أي مبلغ مقابل وظيفة • <a href="${this.botLink('report_' + r.id)}">بلّغ عن احتيال</a>`);
    const fixedLen = e.join('\n').length + tail.join('\n').length + 80;
    if (body) {
      let raw = body, cut = false;
      while (raw && esc(raw).length > 4000 - fixedLen) { raw = raw.slice(0, Math.floor(raw.length * 0.9)); cut = true; }
      if (raw) e.push('', `<blockquote expandable>${esc(raw.trim())}${cut ? '\n…التتمة في صفحة الفرصة' : ''}</blockquote>`);
    }
    e.push('', ...tail);
    return e.join('\n');
  }

  /** منشور مناقصة منفردة */
  chanTenderOne(r) {
    const { esc, tag, lab } = this.chanFmt();
    const title = esc(this.cleanText(this.unNorm(r.text, r.title)).slice(0, 140)) || 'مناقصة';
    const org = esc(this.tenderOrg(r).slice(0, 80));
    const govs = lab(LABELS.govs, r.govs, ['unknown']);
    const e = [`📑 <b>${title}</b>`];
    if (org) e.push(`🏢 ${org}`);
    if (r.tcat && LABELS.tcats[r.tcat]) e.push(`🗂 ${esc(LABELS.tcats[r.tcat])}`);
    if (r.bond) e.push(`💰 التأمين: ${esc(r.bond)}`);
    if (govs.length) e.push(`📍 ${esc(govs.join('، '))}`);
    if (r.deadline) e.push(`⏳ آخر موعد لتقديم العروض: ${esc(r.deadline)}`);
    const tn = norm(String(r.title || ''));
    const ex = this.cleanText(r.text, r.keepContact).split('\n').map(x => x.trim()).filter(x => x.length > 3 && norm(x) !== tn).slice(0, 4).join('\n');
    if (ex) e.push('', esc(ex.length > 360 ? ex.slice(0, 357) + '…' : ex));
    const site = this.srcSite(r);
    if (site) e.push('', `🌐 المصدر: ${esc(site)}`);
    { const md = this.mediaLink(r); if (md) e.push(md); }
    e.push('', ['#مناقصات', ...lab(LABELS.govs, r.govs, ['unknown', 'all']).slice(0, 2).map(tag)].join(' '));
    e.push('', `<a href="${this.botLink('report_' + r.id)}">⚠️ بلّغ عن إعلان مشبوه</a>`);
    return e.join('\n').slice(0, 3800);
  }

  /** منشور مجمّع لعدة مناقصات من نفس الجهة خلال 24 ساعة */
  chanTenderGroup(rows, origin) {
    const { esc, tag, lab } = this.chanFmt();
    const org = esc(this.tenderOrg(rows[0]).slice(0, 80)) || 'جهة واحدة';
    const L = [`📑 <b>مناقصات ${org} (${rows.length})</b>`, ''];
    rows.forEach((r, i) => {
      const t = esc(this.cleanText(this.unNorm(r.text, r.title)).slice(0, 120)) || 'مناقصة';
      const bits = [r.deadline ? `⏳ ${esc(r.deadline)}` : '', r.bond ? `💰 ${esc(r.bond)}` : ''].filter(Boolean).join(' • ');
      L.push(`${i + 1}. <b>${t}</b>${bits ? '\n   ' + bits : ''}\n   📄 <a href="${origin}/j/${r.id}?c=ch">التفاصيل كاملة</a>`);
    });
    const govs = [...new Set(rows.flatMap(r => lab(LABELS.govs, r.govs, ['unknown', 'all'])))].slice(0, 2);
    L.push('', ['#مناقصات', ...govs.map(tag)].join(' '));
    return L.join('\n').slice(0, 4000);
  }

  /** منشور «مناقصات اليوم» (ملخص بروابط منشوراتنا) */
  chanTenderText(rows, origin) {
    const { esc, lab } = this.chanFmt();
    const cfg = this.chanCfg();
    const L = ['📑 <b>مناقصات اليوم</b>', ''];
    rows.forEach((r, i) => {
      const link = (r.msg_id && this.chanLink(cfg, r.msg_id)) || `${origin}/j/${r.id}?c=ch`;
      const org = esc(this.cleanText(this.unNorm(r.text, r.org)).slice(0, 50));
      const g = lab(LABELS.govs, r.govs, ['unknown']).slice(0, 1).join('');
      L.push(`${i + 1}. <a href="${link}">${esc(this.cleanText(this.unNorm(r.text, r.title)).slice(0, 90)) || 'مناقصة'}</a>${org ? ' — ' + org : ''}${r.deadline ? ' • ⏳' + esc(r.deadline) : ''}${g ? ' • 📍' + esc(g) : ''}`);
    });
    L.push('', `📲 كل المناقصات والفرص في تطبيق «وظيفتي» المجاني:\n${SITE}/download?from=ch`);
    return L.join('\n').slice(0, 4000);
  }

  // نص للمعاينة في التطبيق (بلا وسوم HTML)
  chanText(rows) {
    return rows.map(r => this.chanJobText(r)).join('\n\n— — —\n\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  }

  async chanFail(cfg, r) {
    if (r && r.error_code === 429) return { ok: false, err: 'wait' };   // 4.0.21: تمهّل مؤقت يُستأنف تلقائياً، ليس عطلاً
    const err = String((r && r.description) || 'فشل الإرسال').replace(/\d+/g, 'N').slice(0, 200);
    let prev = {}; try { prev = JSON.parse((this.one(`SELECT v FROM meta WHERE k='chan_err'`) || {}).v || '{}'); } catch (_) { /* */ }
    const same = prev.err === err && prev.told && Date.now() - prev.told < 6 * 3600e3;
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_err',?)`, JSON.stringify({ err, at: Date.now(), told: same ? prev.told : Date.now() }));
    // تنبيه واحد لكل خطأ كل 6 ساعات بدل رسالة مع كل محاولة
    if (!same) this.ctx.waitUntil(this.notifyAdmins('⚠️ تعذّر النشر في قناة الوظائف ' + cfg.chat + ': ' + err));
    return { ok: false, err };
  }

  chanDone(cfg, n) {
    const at = Date.now();
    this.run(`DELETE FROM meta WHERE k='chan_err'`);
    if (!this.one(`SELECT v FROM meta WHERE k='chan_first'`)) {
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_first',?)`, String(at));
      if (this.env.TG_CHAT_ID) this.ctx.waitUntil(this.notifyTg(`✅ أول نشر في قناة الوظائف ${cfg.chat} تم بنجاح (${n}).`));
    }
  }

  chanKb(r, origin, last) {
    const kb = [[{ text: '📄 التفاصيل كاملة وطريقة التقديم', url: `${origin}/j/${r.id}?c=ch` }], [{ text: '🔔 تريد فرص اختصاصك فقط؟ تصلك في الخاص', url: this.botLink('ch') }]];
    if (last) kb.push([{ text: '📲 حمّل تطبيق وظيفتي — فرص حسب اختصاصك', url: `${origin}/download?from=ch` }]);
    return { inline_keyboard: kb };
  }

  /** كل وظيفة بمنشور مستقل. silent=كلها صامتة (وضع «كل الفرص»)، وإلا الأول بإشعار والباقي صامت */
  async chanSendJobs(cfg, rows, origin, silent) {
    if (!this.env.TG_BOT_TOKEN) return { ok: false, err: 'TG_BOT_TOKEN غير مهيأ' };
    if (!rows.length) return { ok: true, empty: true };
    let n = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const res = await this.tgApi('sendMessage', { chat_id: cfg.chat, text: this.chanJobText(r), parse_mode: 'HTML', disable_web_page_preview: true,
        disable_notification: silent || i > 0, reply_markup: this.chanKb(r, origin, !silent && i === rows.length - 1) });
      if (!res.ok) { if (!n) return this.chanFail(cfg, res); break; }
      this.run(`INSERT OR REPLACE INTO chan_posted(job_id,at,msg_id,skip,kind) VALUES(?,?,?,0,'job')`, r.id, Date.now(), res.result.message_id);
    if (this._cmap) this._cmap.m.set(r.id, res.result.message_id);
      this.chanMsg(res.result.message_id, 'job');
      this.evAdd('chan_post');
      n++;
    }
    this._cmap = null;
    this.chanDone(cfg, n + ' فرصة');
    return { ok: true, n };
  }

  chanLink(cfg, msgId) { return /^@/.test(cfg.chat) ? `https://t.me/${cfg.chat.slice(1)}/${msgId}` : ''; }

  /** «⭐ أبرز فرص اليوم»: أفضل n مما نُشر خلال 24 ساعة ولم يُبرز بعد — بإشعار */
  async chanHighlights(cfg, origin) {
    const ps = this.q(`SELECT p.job_id, p.msg_id, j.title, j.org, j.govs, j.specs, j.apply, j.deadline, j.created, j.text FROM chan_posted p JOIN jobs j ON j.id=p.job_id
      WHERE p.skip=0 AND p.msg_id>0 AND COALESCE(p.hl,0)=0 AND p.at>? AND COALESCE(j.kind,'job')='job' AND j.hidden=0`, Date.now() - DAY);
    if (!ps.length) return { ok: true, empty: true };
    const top = this.chanPick(cfg.n, ps.map(x => ({ ...x, id: x.job_id })));
    const { esc, lab } = this.chanFmt();
    const h = new Date(Date.now() + 3 * 3600e3).getUTCHours();
    const L = [`⭐ <b>أبرز فرص ${h < 14 ? 'الصباح' : 'المساء'}</b> — اختيار «وظيفتي»`, ''];
    top.forEach((r, i) => {
      const title = esc(this.cleanText(this.unNorm(r.text, r.title)).slice(0, 90)) || 'فرصة';
      const org = esc(this.cleanText(this.unNorm(r.text, r.org)).slice(0, 50));
      const g = lab(LABELS.govs, r.govs, ['unknown']).slice(0, 2).join('، ');
      const link = this.chanLink(cfg, r.msg_id) || `${origin}/j/${r.id}?c=ch`;
      L.push(`${i + 1}. <a href="${link}">${title}</a>${org ? ' — ' + org : ''}${g ? ' • 📍' + esc(g) : ''}`);
    });
    L.push('', `📌 كل الفرص الجديدة تُنشر هنا أولاً بأول. ابحث بوسم محافظتك مثل #دمشق أو اختصاصك مثل #هندسة.`);
    const res = await this.tgApi('sendMessage', { chat_id: cfg.chat, text: L.join('\n').slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [[{ text: '🔔 فرص اختصاصك ومحافظتك تصلك في الخاص', url: this.botLink('ch') }], [{ text: '📲 حمّل تطبيق وظيفتي', url: `${origin}/download?from=ch` }]] } });
    if (!res.ok) return this.chanFail(cfg, res);
    this.chanMsg(res.result.message_id, 'hl');
    for (const r of top) this.run(`UPDATE chan_posted SET hl=? WHERE job_id=?`, Date.now(), r.id);
    return { ok: true, n: top.length };
  }

  /** تحديث المنشور بدل تكراره: إن تغيّرت الفرصة (موعد/رابط/دمج مصدر جديد) بعد نشرها */
  async chanEdits(cfg, origin) {
    const rows = this.q(`SELECT j.*, p.msg_id, p.at pat FROM chan_posted p JOIN jobs j ON j.id=p.job_id
      WHERE p.skip=0 AND p.msg_id>0 AND COALESCE(j.kind,'job')='job' AND j.updated > MAX(p.at, COALESCE(p.ed,0)) + 60000 AND p.at > ? LIMIT 8`, Date.now() - 7 * DAY);
    let n = 0;
    for (const r of rows) {
      if (this.tgWaiting()) break;   // 4.0.21: 8 تعديلات على الأكثر بفاصل ثانية، وتوقف عند طلب التمهّل (الباقي في الجولة التالية)
      if (n) await new Promise(z => setTimeout(z, 1100));
      r.keepContact = this.keepC(r);
      const res = await this.tgApi('editMessageText', { chat_id: cfg.chat, message_id: r.msg_id, text: this.chanJobText(r), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: this.chanKb(r, origin, false) });
      if (res.error_code === 429) break;
      this.run(`UPDATE chan_posted SET ed=? WHERE job_id=?`, Date.now(), r.id);
      if (res.ok) n++;
    }
    return n;
  }

  async chanSendTenders(cfg, rows, origin) {
    if (!this.env.TG_BOT_TOKEN) return { ok: false, err: 'TG_BOT_TOKEN غير مهيأ' };
    if (cfg.mode !== 'best') rows = this.q(`SELECT p.job_id id, MIN(p.msg_id) msg_id, j.title, j.org, j.text, j.deadline, j.govs FROM chan_posted p JOIN jobs j ON j.id=p.job_id
      WHERE p.kind='tender' AND p.skip=0 AND p.msg_id>0 AND p.at>? GROUP BY p.job_id ORDER BY p.at LIMIT 25`, Date.now() - DAY);
    if (!rows.length) return { ok: true, empty: true };
    const res = await this.tgApi('sendMessage', { chat_id: cfg.chat, text: this.chanTenderText(rows, origin), parse_mode: 'HTML', disable_web_page_preview: true });
    if (!res.ok) return this.chanFail(cfg, res);
    this.chanMsg(res.result.message_id, 'tsum');
    if (cfg.mode === 'best') for (const x of rows) this.run(`INSERT OR REPLACE INTO chan_posted(job_id,at,msg_id,skip,kind) VALUES(?,?,?,0,'tender')`, x.id, Date.now(), res.result.message_id);
    this.chanDone(cfg, rows.length + ' مناقصة');
    return { ok: true, n: rows.length };
  }

  chanMsg(id, kind) { try { this.run(`INSERT OR REPLACE INTO chan_msgs(msg_id,at,kind) VALUES(?,?,?)`, id, Date.now(), kind); } catch (_) { /* */ } }

  /** النشر الفوري: يفرغ طابور الفرص والمناقصات الجاهزة (أقدمها أولاً) ضمن حدود تيليغرام (18/دقيقة)؛
   *  إن بقي شيء يجدول نفسه بعد دقيقة (منبّه الـDurable Object). في وضع «التعبئة» نافذة 7 أيام وبلا حد يومي. */
  chanFlush(force) { return ALS.run({ tag: 'channel', sub: 'chanFlush' }, () => this.chanFlush0(force)); }
  async chanFlush0(force) {
    if (this._fl) return { busy: true };
    if (this.rqCfg().frozen) return { frozen: true };
    this._fl = 1;
    try {
      const cfg = this.chanCfg();
      if (!this.env.TG_BOT_TOKEN) return { off: true };
      if (this.tgWaiting()) {   // 4.0.21: ننتظر المهلة التي طلبها تيليغرام ثم نكمل تلقائياً بلا تنبيه
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_more','1')`);
        try { await this.ctx.storage.setAlarm(this._tgWait + 1000); } catch (_) { /* */ }
        return { wait: Math.round((this._tgWait - Date.now()) / 1000) };
      }
      if (!cfg.on || cfg.mode === 'best') return { off: true, subs: await this.subDrain(30) };
      let fill = null; try { fill = JSON.parse((this.one(`SELECT v FROM meta WHERE k='chan_fill'`) || {}).v || 'null'); } catch (_) { /* */ }
      if (fill && !fill.on) fill = null;
      const now = Date.now();
      const lastMin = (this.one(`SELECT COUNT(*) n FROM chan_msgs WHERE at>?`, now - 60e3) || {}).n || 0;
      let room = Math.max(0, Math.min(12, 18 - lastMin));   // ≤12 منشوراً لكل تشغيل لترك طلبات لإرسال المشتركين
      if (!fill) {
        const day = (this.one(`SELECT COUNT(*) n FROM chan_msgs WHERE at>? AND kind IN ('job','tender')`, now - DAY) || {}).n || 0;
        room = Math.min(room, Math.max(0, cfg.cap - day));
      }
      const all = this.chanCands(fill ? 7 : 3).out;
      // بلا تكرار للعنوان+الجهة، الأقدم أولاً
      const seen = new Set(), q = [];
      for (const r of all.sort((a, b) => a.created - b.created)) {
        const k = r.kind + '|' + norm(String(r.title || '')).slice(0, 40) + '|' + norm(String(r.org || '')).slice(0, 20);
        if (seen.has(k)) { this.run(`INSERT OR IGNORE INTO chan_posted(job_id,at,msg_id,skip,kind) VALUES(?,?,0,1,?)`, r.id, now, r.kind || 'job'); continue; }
        seen.add(k); q.push(r);
      }
      let n = 0, err = null;
      this._filling = !!fill;   // منشورات التعبئة القديمة لا تُرسل للمشتركين (فقط الجديد)
      for (const r of q.slice(0, room)) {
        const res = r.kind === 'tender' ? await this.chanPostTender(cfg, r, SITE) : await this.chanPostJob(cfg, r, SITE);
        if (!res.ok) {
          // خطأ في نص هذا الإعلان بالذات (وليس في صلاحيات القناة): يُتخطّى كي لا يوقف الطابور كله
          const d = String(res.description || res.err || '');
          if (res.error_code === 400 && !/chat|rights|admin|not enough|forbidden|blocked/i.test(d)) {
            this.run(`INSERT OR IGNORE INTO chan_posted(job_id,at,msg_id,skip,kind) VALUES(?,?,0,1,?)`, r.id, now, r.kind || 'job');
            this.evAdd('chan_badmsg'); continue;
          }
          err = res; break;
        }
        n++;
        if (this.tgWaiting()) break;
        if (!fill && r.posted && r.posted > now - 2 * DAY && r.posted < now) { this.evAdd('speed', '', Math.round((now - r.posted) / 60e3)); this.evAdd('speed_n'); }
      }
      this._filling = false;
      if (err && err.error_code === 429) {   // تمهّل مؤقت: لا تنبيه، نستأنف بعد المهلة
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_more','1')`);
        try { await this.ctx.storage.setAlarm((this._tgWait || Date.now() + 40e3) + 1000); } catch (_) { /* */ }
        if (n) this.chanDone(cfg, n + ' منشور');
        return { ok: true, n, wait: true };
      }
      if (err && !n) { await this.chanFail(cfg, err); return { ok: false, err: err.description }; }
      if (n) this.chanDone(cfg, n + ' منشور');
      const left = q.length - n;
      if (fill) {
        fill.n = (fill.n || 0) + n;
        if (left <= 0) {
          fill.on = 0;
          this.ctx.waitUntil(this.notifyAdmins(`✅ امتلأت القناة: ${fill.n} منشور خلال ${Math.max(1, Math.round((Date.now() - fill.at) / 60e3))} دقيقة.`));
        }
        this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_fill',?)`, JSON.stringify(fill));
      }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_more',?)`, left > 0 && (fill || err || lastMin + n >= 12) ? '1' : '0');
      const sd = await this.subDrain(Math.max(5, 32 - n));
      if ((left > 0 && (fill || err || lastMin + n >= 12)) || sd.left > 0) { try { await this.ctx.storage.setAlarm(Date.now() + (left > 0 ? 62e3 : 5e3)); } catch (_) { /* */ } }
      return { ok: true, n, left, fill: fill ? fill.n : undefined, subs: sd };
    } finally { this._fl = 0; }
  }

  alarm() { return ALS.run({ tag: 'alarm', sub: 'alarm' }, () => this.alarm0()); }
  async alarm0() {
    try {
      // 3.9.3: المنبّه لإرسال رسائل المشتركين لا يعيد فحص القناة إلا إن بقي فيها ما يُنشر
      if ((this.one(`SELECT v FROM meta WHERE k='chan_more'`) || {}).v === '1') await this.chanFlush();
      else { const sd = await this.subDrain(32); if (sd.left > 0) await this.ctx.storage.setAlarm(Date.now() + 5e3); }
    } catch (_) { /* */ }
    try { await this.readsFlush(); } catch (_) { /* */ }
  }

  async chanPostJob(cfg, r, origin) {
    const res = await this.tgApi('sendMessage', { chat_id: cfg.chat, text: this.chanJobText(r), parse_mode: 'HTML', disable_web_page_preview: true,
      disable_notification: true, reply_markup: this.chanKb(r, origin, false) });
    if (!res.ok) return res;
    this.run(`INSERT OR REPLACE INTO chan_posted(job_id,at,msg_id,skip,kind) VALUES(?,?,?,0,'job')`, r.id, Date.now(), res.result.message_id);
    this.chanMsg(res.result.message_id, 'job');
    this.evAdd('chan_post');
    if (!this._filling) this.subEnqueue(r);
    return res;
  }

  /** مناقصة: منفردة، أو تُضاف لمنشور نفس الجهة خلال 24 ساعة (تعديل بدل منشور جديد) */
  async chanPostTender(cfg, r, origin) {
    const okey = this.orgKey(this.tenderOrg(r));
    const grp = okey ? this.one(`SELECT msg_id FROM chan_posted WHERE kind='tender' AND okey=? AND skip=0 AND msg_id>0 AND at>? ORDER BY at DESC LIMIT 1`, okey, Date.now() - DAY) : null;
    if (grp) {
      const rows = this.q(`SELECT j.* FROM chan_posted p JOIN jobs j ON j.id=p.job_id WHERE p.msg_id=? ORDER BY p.at`, grp.msg_id);
      rows.push(r);
      const ed = await this.tgApi('editMessageText', { chat_id: cfg.chat, message_id: grp.msg_id, text: this.chanTenderGroup(rows, origin), parse_mode: 'HTML', disable_web_page_preview: true,
        reply_markup: { inline_keyboard: [[{ text: '📲 حمّل تطبيق وظيفتي', url: `${origin}/download?from=ch` }]] } });
      if (ed.ok) {
        this.run(`INSERT OR REPLACE INTO chan_posted(job_id,at,msg_id,skip,kind,okey) VALUES(?,?,?,0,'tender',?)`, r.id, Date.now(), grp.msg_id, okey);
        if (this._cmap) this._cmap.m.set(r.id, grp.msg_id);
        this.evAdd('chan_post');
        if (!this._filling) this.subEnqueue(r);
        return { ok: true };
      }
    }
    const res = await this.tgApi('sendMessage', { chat_id: cfg.chat, text: this.chanTenderOne(r), parse_mode: 'HTML', disable_web_page_preview: true, disable_notification: true,
      reply_markup: { inline_keyboard: [[{ text: '📄 التفاصيل كاملة والوثائق', url: `${origin}/j/${r.id}?c=ch` }], [{ text: '🔔 تصلك المناقصات في الخاص', url: this.botLink('ch') }]] } });
    if (!res.ok) return res;
    this.run(`INSERT OR REPLACE INTO chan_posted(job_id,at,msg_id,skip,kind,okey) VALUES(?,?,?,0,'tender',?)`, r.id, Date.now(), res.result.message_id, okey);
    this.chanMsg(res.result.message_id, 'tender');
    this.evAdd('chan_post');
    if (!this._filling) this.subEnqueue(r);
    return res;
  }

  /** 🧹 مسح القناة وإعادة النشر: يحذف منشورات البوت المسجّلة فقط، يصفّر السجل، يعيد تثبيت الملف ويبدأ التعبئة */
  async chanReset(origin) {
    const cfg = this.chanCfg();
    const ids = new Set();
    for (const x of this.q(`SELECT msg_id FROM chan_msgs`)) ids.add(x.msg_id);
    for (const x of this.q(`SELECT DISTINCT msg_id FROM chan_posted WHERE msg_id>0`)) ids.add(x.msg_id);
    try { const p = JSON.parse((this.one(`SELECT v FROM meta WHERE k='apk_pin'`) || {}).v || '{}'); if (p.mid) ids.add(p.mid); } catch (_) { /* */ }
    const arr = [...ids].filter(Boolean).sort((a, b) => a - b);
    let del = 0;
    for (let i = 0; i < arr.length; i += 100) {
      const r = await this.tgApi('deleteMessages', { chat_id: cfg.chat, message_ids: arr.slice(i, i + 100) });
      if (r.ok) del += arr.slice(i, i + 100).length;
      else for (const id of arr.slice(i, i + 100)) { const x = await this.tgApi('deleteMessage', { chat_id: cfg.chat, message_id: id }); if (x.ok) del++; }
    }
    this.run(`DELETE FROM chan_posted`);
    this.run(`DELETE FROM chan_msgs`);
    this.run(`DELETE FROM meta WHERE k IN ('apk_pin','chan_err')`);
    this._cmap = null;
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_fill',?)`, JSON.stringify({ on: 1, at: Date.now(), n: 0 }));
    this.run(`DELETE FROM meta WHERE k IN ('chan_hw','chan_pend')`);   // إعادة التعبئة تفحص آخر 7 أيام من جديد
    let pin = '';
    try { pin = await this.apkPin(cfg); } catch (e) { pin = String(e); }
    const fl = await this.chanFlush();
    return { ok: true, deleted: del, total: arr.length, pin, first: fl };
  }

  /** يُستدعى كل ساعة من الجالب، أو يدوياً من الأدمن («انشر الآن»: force='jobs'|'tenders'|'hl'). */
  async chanTick(origin, force) {
    const cfg = this.chanCfg();
    if (force === 'jobs') return json(cfg.mode === 'all' ? await this.chanFlush() : await this.chanSendJobs(cfg, this.chanPick(cfg.n), origin, false));
    if (force === 'reset') return json(await this.chanReset(origin));
    if (force === 'tenders') return json(await this.chanSendTenders(cfg, this.chanTenders(), origin));
    if (force === 'hl') return json(await this.chanHighlights(cfg, origin));
    const out = {};
    try { await this.ensureHook(origin); } catch (_) { /* */ }
    try { out.apk = await this.apkPin(cfg, origin); } catch (e) { out.apk = String(e).slice(0, 100); }
    try { await this.subsDaily(cfg); } catch (_) { /* */ }
    try { if ((this.one(`SELECT v FROM meta WHERE k='promo_fix'`) || {}).v !== '6' || (this.one(`SELECT v FROM meta WHERE k='gender_fix'`) || {}).v !== '1' || (this.one(`SELECT v FROM meta WHERE k='weak_fix'`) || {}).v !== '1' || (this.one(`SELECT v FROM meta WHERE k='spec41'`) || {}).v !== 'done') this.ingest({ posts: [] }); } catch (_) { /* */ }   // تنظيف الترويج حتى لو كان الجلب متوقفاً
    out.review = await this.reviewTick();
    try { this.secBackfill(); } catch (_) { /* */ }
    try { await this.srcWeekly(); } catch (_) { /* */ }
    try { await this.learnWeekly(); } catch (_) { /* */ }
    try { this.run(`DELETE FROM line_freq WHERE last < ? AND n < 5`, Date.now() - 21 * DAY); this.run(`DELETE FROM fwd_votes WHERE at < ?`, Date.now() - 14 * DAY); } catch (_) { /* */ }
    try { this.srcAutoZero(); } catch (_) { /* */ }
    try { await this.libIndexes(); } catch (_) { /* */ }
    out.daily = this.subDaily();
    try { out.sl = this.slDaily(); } catch (_) { /* */ }
    try { out.resumed = await this.subAutoResume(); } catch (_) { /* */ }
    if (out.daily || out.sl) { try { await this.ctx.storage.setAlarm(Date.now() + 5e3); } catch (_) { /* */ } }
    if (!cfg.on) return json({ ...out, off: true });
    try { out.edits = await this.chanEdits(cfg, origin); } catch (_) { /* */ }
    const dm = new Date(Date.now() + 3 * 3600e3), day = dm.toISOString().slice(0, 10), h = dm.getUTCHours();
    if (cfg.mode === 'all') out.flush = await this.chanFlush();
    let st = {}; try { st = JSON.parse((this.one(`SELECT v FROM meta WHERE k='chan_slots'`) || {}).v || '{}'); } catch (_) { /* */ }
    if (st.day !== day) st = { day, done: [] };
    const due = cfg.times.filter(t => h >= t && !st.done.includes(t));
    if (!due.length) return json(out);
    st.done.push(...due);
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('chan_slots',?)`, JSON.stringify(st));
    if (cfg.mode === 'all') out.hl = await this.chanHighlights(cfg, origin);
    else out.best = await this.chanSendJobs(cfg, this.chanPick(cfg.n), origin, false);
    if (cfg.tenders && due.includes(Math.max(...cfg.times))) out.tenders = await this.chanSendTenders(cfg, this.chanTenders(), origin);
    return json(out);
  }

  /** المراجعة كل ساعة: كشف الجديد + تنبيه، أرشفة بعد 5 أيام، تذكير قبلها بيوم */
  async reviewTick() {
    const now = Date.now();
    // 3.9.8: أرشفة عناصر المراجعة التي لم تعد صالحة (فرصة نُشرت أو استُبعدت أو حُذفت أو أخفاها المستخدمون)
    // 4.0.3: بحث لكل عنصر عبر المفتاح الأساسي (كان يمسح جدول الفرص كله كل ساعة)
    this.run(`UPDATE chan_review SET state=3, at=?, by='تلقائي' WHERE state=0 AND (NOT EXISTS (SELECT 1 FROM jobs j WHERE j.id=chan_review.job_id AND j.hidden IN (0,5,6)) OR EXISTS (SELECT 1 FROM chan_posted p WHERE p.job_id=chan_review.job_id))`, now);
    const { added } = this.chanCands();
    const pend = () => this.reviewCount(0);
    if (added) this.ctx.waitUntil(this.notifyAdmins(`⏳ ${added} فرصة جديدة فيها واتساب/هاتف/معرّف تيليغرام بانتظار المراجعة قبل النشر في القناة (المجموع ${pend()}).`, [[{ text: '⏳ راجعها الآن', callback_data: 'r:0' }]]));
    const soon = this.q(`SELECT job_id FROM chan_review WHERE state=0 AND COALESCE(warned,0)=0 AND at < ?`, now - 4 * DAY);
    if (soon.length) {
      for (const x of soon) this.run(`UPDATE chan_review SET warned=1 WHERE job_id=?`, x.job_id);
      this.ctx.waitUntil(this.notifyAdmins(`⚠️ ${soon.length} فرصة ستؤرشف غداً إن لم تراجعها.`, [[{ text: '⏳ راجعها الآن', callback_data: 'r:0' }]]));
    }
    const arch = (this.one(`SELECT COUNT(*) n FROM chan_review WHERE state=0 AND at < ?`, now - 5 * DAY) || {}).n || 0;
    if (arch) { this.run(`UPDATE chan_review SET state=3, at=?, by='تلقائي' WHERE state=0 AND at < ?`, now, now - 5 * DAY); this.evAdd('review', 'arch', arch); }
    return { added, archived: arch };
  }

  /** 3.9.8: عدد المراجعة بنفس شروط القائمة (كان يعدّ فرصاً منشورة/مخفية/مستبعدة فيظهر رقم بلا عناصر) */
  reviewCount(state = 0) {
    return (this.one(`SELECT COUNT(*) n FROM chan_review r JOIN jobs j ON j.id=r.job_id WHERE r.state=? AND j.hidden IN (0,5,6) AND NOT EXISTS (SELECT 1 FROM chan_posted p WHERE p.job_id=r.job_id)`, state) || {}).n || 0;
  }

  chanReviewList(state = 0) {
    const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
    return this.q(`SELECT r.job_id id, r.state, r.contact, r.at, r.by, r.edited, j.title, j.org, j.text, j.deadline, j.url, j.src, j.specs, j.govs, j.kind, j.image, j.media, (SELECT 1 FROM job_raw w WHERE w.job_id=j.id) raw FROM chan_review r JOIN jobs j ON j.id=r.job_id
      WHERE r.state=? AND j.hidden IN (0,5,6) AND NOT EXISTS (SELECT 1 FROM chan_posted p WHERE p.job_id=r.job_id) ORDER BY r.at DESC LIMIT 60`, state)
      .map(x => ({ ...x, title: this.unNorm(x.text, x.title), org: this.unNorm(x.text, x.org), text: String(x.text || '').slice(0, 1500), expired: x.deadline && x.deadline < today ? 1 : 0, url: /^https?:/.test(x.url || '') ? x.url : '', raw: x.raw ? 1 : 0, im: x.image || '', md: this.mediaPub(x), media: undefined, image: undefined }));
  }

  srcTrusted(sid) { return ((this.one(`SELECT okn FROM sources WHERE id=?`, +sid) || {}).okn || 0) >= 5; }

  /** 4.0.9: تنظيف الترويج مع احترام الأسطر التي أرجعها الأدمن */
  promoKeep() { if (!this._pk) { try { this._pk = JSON.parse((this.one(`SELECT v FROM meta WHERE k='promo_keep'`) || {}).v || '[]'); } catch (_) { this._pk = []; } } return this._pk; }
  /** 4.0.22: تواقيع تعلّمها الخادم وحده (سطر تكرر في ذيل ≥10 منشورات) */
  promoAuto() {
    if (!this._pa) { let a = []; try { a = JSON.parse((this.one(`SELECT v FROM meta WHERE k='promo_auto'`) || {}).v || '[]'); } catch (_) { /* */ } this._pa = a; this._paSet = new Set(a.map(x => x.l)); }
    return this._pa;
  }
  sigLearn(raw, sid) {
    const now = Date.now(), auto = this.promoAuto();
    const keepN = new Set(this.promoKeep().map(x => sigNorm(x)));
    let added = 0;
    for (const l of [...new Set(sigCands(raw))]) {
      if (this._paSet.has(l) || keepN.has(l)) continue;
      const h = l.slice(0, 160);
      this.run(`INSERT INTO line_freq(h,n,sids,first,last) VALUES(?,1,?,?,?) ON CONFLICT(h) DO UPDATE SET n=n+1, last=excluded.last,
        sids=CASE WHEN instr(','||sids||',', ','||excluded.sids||',')>0 OR length(sids)>60 THEN sids ELSE sids||','||excluded.sids END`, h, String(sid || 0), now, now);
      const r = this.one(`SELECT n, sids FROM line_freq WHERE h=?`, h);
      if (r && r.n >= 10) {
        auto.push({ l: h, n: r.n, src: String(r.sids || '').split(',').filter(x => x && x !== '0').length, at: now });
        this._paSet.add(h); added++;
        this.run(`DELETE FROM line_freq WHERE h=?`, h);
        this.evAdd('learn_auto', 'sig');
      }
    }
    if (added) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('promo_auto',?)`, JSON.stringify(auto.slice(-400)));
  }

  cleanKeep(text) {
    this.promoAuto();
    const drop = this._paSet;
    const keep = new Set(this.promoKeep()); if (!keep.size) return cleanPromo(text, { drop });
    const saved = [];
    const prot = String(text || '').split('\n').map(ln => { const k = nrm(ln).trim(); if (k && keep.has(k)) { saved.push(ln); return 'مطلوب KEEPLINE' + (saved.length - 1) + 'X'; } return ln; }).join('\n');
    return cleanPromo(prot, { drop }).replace(/مطلوب KEEPLINE(\d+)X/g, (_, i) => saved[+i] || '');
  }
  /** الأسطر التي حذفها التنظيف مع سببها */
  promoRemoved(raw, clean) {
    const kept = new Set(String(clean || '').split('\n').map(x => x.trim()).filter(Boolean));
    return String(raw || '').split('\n').map(x => x.trim()).filter(x => x && !kept.has(x)).slice(0, 40).map(line => ({ line,
      why: /t\.me\/|telegram\.me|@[A-Za-z]\w{3,}/i.test(line) ? 'رابط قناة/معرّف تيليغرام' : /chat\.whatsapp|whatsapp\.com\/channel/i.test(line) ? 'رابط مجموعة واتساب'
        : /(facebook|fb\.|instagram|twitter|x\.com|tiktok|youtu|linkedin)/i.test(line) ? 'رابط شبكة تواصل' : /^[^\p{L}\p{N}]*(تلغرام|تليغرام|واتساب|فيسبوك|انستغرام|تابعونا)[^\p{L}\p{N}]*$/u.test(line) ? 'عنوان تواصل فارغ'
        : /^[\s=_\-ـ*~•.]{6,}$/.test(line) ? 'فاصل' : 'ترويج/توقيع قناة' }));
  }
  reviewRaw(id) {
    const j = this.one(`SELECT id, title, text, url FROM jobs WHERE id=?`, +id);
    if (!j) return { error: 'غير موجود' };
    const raw = (this.one(`SELECT raw FROM job_raw WHERE job_id=?`, +id) || {}).raw || '';
    return { id: j.id, url: /^https?:/.test(j.url || '') ? j.url : '', raw, text: j.text, removed: raw ? this.promoRemoved(raw, j.text) : [] };
  }
  /** تعديل الأدمن قبل الموافقة + التعلّم منه */
  reviewEdit(b, by) {
    const id = +b.id, j = this.one(`SELECT * FROM jobs WHERE id=?`, id);
    if (!j) return { error: 'غير موجود' };
    const now = Date.now(), set = {}, learned = [];
    if (Array.isArray(b.restore) && b.restore.length) {
      const keep = this.promoKeep();
      for (const ln of b.restore.slice(0, 20)) { const k = nrm(String(ln)).trim(); if (k && !keep.includes(k)) { keep.push(k); learned.push('سطر'); } }
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('promo_keep',?)`, JSON.stringify(keep.slice(-400))); this._pk = null;
      const raw = (this.one(`SELECT raw FROM job_raw WHERE job_id=?`, id) || {}).raw;
      if (raw && b.text == null) set.text = this.cleanKeep(raw).slice(0, MAX_TEXT);
    }
    if (b.title != null && String(b.title).trim() && String(b.title).trim() !== j.title) set.title = String(b.title).trim().slice(0, 200);
    if (b.org != null && String(b.org).trim() !== (j.org || '')) {
      set.org = String(b.org).trim().slice(0, 150);
      const k = nrm(set.org).trim();
      if (k.length >= 3) { const ol = this.orgLearned(); if (!ol.includes(k)) { ol.push(k); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('org_learn',?)`, JSON.stringify(ol.slice(-500))); this._ol = null; learned.push('جهة'); } }
    }
    if (b.text != null && String(b.text).trim() && String(b.text).trim() !== j.text) set.text = String(b.text).trim().slice(0, MAX_TEXT);
    if (b.specs != null) { const sp = String(b.specs).split(',').filter(x => LABELS.specs[x] || x === 'other').join(','); if (sp && sp !== j.specs) { this.specLearn(id, sp); set.specs = sp; learned.push('اختصاص'); } }
    if (b.govs != null) { const gv = String(b.govs).split(',').filter(Boolean).join(','); if (gv && gv !== j.govs) set.govs = gv; }
    const keys = Object.keys(set);
    if (keys.length) {
      const nt = set.title || j.title, no = set.org != null ? set.org : j.org, tx = set.text || j.text;
      this.run(`UPDATE jobs SET ${keys.map(k => k + '=?').join(', ')}, hay=?, untitled=CASE WHEN ? THEN 0 ELSE untitled END, updated=?, unhid=? WHERE id=?`,
        ...keys.map(k => set[k]), nrm(`${nt} ${no} ${String(tx).slice(0, 1500)}`).slice(0, 2000), set.title ? 1 : 0, now, now, id);
      this.run(`INSERT INTO chan_review(job_id,state,contact,at,by,edited) VALUES(?,0,'',?,?,1) ON CONFLICT(job_id) DO UPDATE SET edited=1`, id, now, by);
      for (const k of keys) this.evAdd('rev_edit', k);
    }
    for (const l of learned) this.evAdd('learned', l);
    return { ok: true, changed: keys, learned };
  }

  /** 4.0.19: رسالة محوَّلة للبوت ← هل الإعلان عندنا؟ إن لم يكن ← يُعالج كإعلان جديد ويُعرض للمراجعة قبل النشر */
  async botForward(m) {
    const uid = String(m.from.id), ad = this.tgAdmin(uid);
    const send = (t, kb) => this.tgApi('sendMessage', { chat_id: m.chat.id, text: String(t).slice(0, 4000), disable_web_page_preview: true, reply_to_message_id: m.message_id, ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) });
    let text = String(m.text || m.caption || '').trim();
    const photo = m.photo && m.photo.length ? m.photo[m.photo.length - 1] : null, doc = m.document || null;
    if (!text && photo && m.media_group_id) return;   // صور الألبوم الباقية: يكفي العنصر الذي فيه النص
    if (!ad) {
      const used = (this.one(`SELECT SUM(n) n FROM ev WHERE k='fwd_u' AND v=? AND day>?`, uid, this.dayDm(1)) || {}).n || 0;
      if (used >= 20) { this.evAdd('fwd', 'limit'); return send('⏳ وصلت للحد اليومي (20 إعلاناً). شكراً لك، أرسل غيرها غداً 🌷'); }
      this.evAdd('fwd_u', uid);
    }
    // الروابط المخفية خلف النص (text_link) ← تُضاف للنص لأنها غالباً رابط التقديم
    const links = [];
    for (const e of (m.entities || m.caption_entities || [])) if (e.type === 'text_link' && e.url && !links.includes(e.url)) links.push(e.url);
    const extra = links.filter(u => !text.includes(u) && !/t\.me\/|telegram\.me/i.test(u));
    if (extra.length) text += '\n' + extra.join('\n');
    // المصدر الأصلي
    const fo = m.forward_origin || {};
    const ch = fo.chat || m.forward_from_chat || null, omid = fo.message_id || m.forward_from_message_id || 0;
    const un = ch && ch.username ? ch.username : '';
    const url = ch && omid ? (un ? `https://t.me/${un}/${omid}` : `https://t.me/c/${String(ch.id).replace(/^-100/, '')}/${omid}`) : '';
    const srcName = ch ? String(ch.title || un || 'تيليغرام').slice(0, 60) : 'تحويل للبوت';
    // 4.1: ملف من مكتبتنا (المجموعة، القناة، الأرشيف) ← بطاقة تعديل للمشرف، ورابطه للمستخدم
    if (m.document || m.video || m.audio) { const lid = this.libFind(m, ch, omid); if (lid) { this.evAdd('fwd', 'lib'); return this.libFound(lid, send, ad); } }
    // 4.1: منشور من قناة وظائفنا نفسها ← الفرصة مباشرة برقم المنشور
    const ours = this.chanCfg().chat.replace(/^@/, '').toLowerCase();
    let job = un && un.toLowerCase() === ours && omid ? this.one(`SELECT job_id id FROM chan_posted WHERE msg_id=? LIMIT 1`, omid) : null;
    let how = job ? 'ours' : '';
    // 1) مطابقة تامة بالرابط
    if (!job && url) { job = this.one(`SELECT id FROM jobs WHERE url IN (?,?) LIMIT 1`, url, url.toLowerCase()); if (job) how = 'link'; }
    // 2) نفس الإعلان من مصدر آخر (رابط التقديم، الرقم المرجعي، الجهة+الموعد+المحافظة)
    if (!job && text.length >= 20) {
      const c = classify(this.cleanKeep(text), { now: new Date(), links, learned: this.specLearned(), unlearned: this.specUnlearned() });
      const { k1, k2 } = dupKeys(c, this.cleanKeep(text));
      job = this.one(`SELECT id FROM jobs WHERE k1=? OR (?<>'' AND k2=?) LIMIT 1`, k1, k2, k2);
      if (!job) { const xk = crossKeys(c, text); if (xk.length) job = this.one(`SELECT job_id id FROM job_keys WHERE k IN (${xk.map(() => '?').join(',')}) AND at>? LIMIT 1`, ...xk, Date.now() - 30 * DAY); }
      if (job) how = 'same';
    }
    if (job) { this.evAdd('fwd', 'found'); if (ad) this.evAdd('fwd_ad', 'found'); return this.fwdFound(job.id, how, send, ad); }
    // 3) إعلان جديد
    if (text.length < 20 && !photo && !doc) { this.evAdd('fwd', 'short'); return send('🤔 الرسالة قصيرة جداً ولا تشبه إعلان وظيفة. حوّل منشور الإعلان كاملاً.'); }
    const wasSeen = !!(url && this.one(`SELECT 1 FROM seen WHERE url=?`, url));
    if (url) this.run(`DELETE FROM seen WHERE url=?`, url);   // فُحص سابقاً ورُفض ← نعيد الحكم عليه (التحويل إشارة أنه مهم)
    const post = { url, text, date: Date.now(), links, srcName, image: photo ? SITE + '/m/0' : '' };
    const r = this.addJob(post, { sharedBy: 'tg:' + uid });
    const j = url ? this.one(`SELECT id, hidden FROM jobs WHERE url=? ORDER BY id DESC LIMIT 1`, url) : this.one(`SELECT id, hidden FROM jobs WHERE shared_by=? ORDER BY id DESC LIMIT 1`, 'tg:' + uid);
    const fresh = j && ['added', 'held'].includes(r);
    if (r === 'dup' || r === 'seen') { this.evAdd('fwd', 'found'); const d = j || null; return d ? this.fwdFound(d.id, 'same', send, ad) : send('✅ هذا الإعلان موجود عندنا مسبقاً.'); }
    // 4.0.22: إجماع: 3 مستخدمين مختلفين حوّلوا نفس المنشور الذي رفضه النظام ← إعلان حقيقي يُنشر
    if ((r === 'notjob' || r === 'learn') && !ad) {
      const vk = url || 'h:' + nrm(text).slice(0, 200);
      this.run(`INSERT OR IGNORE INTO fwd_votes(k,uid,at) VALUES(?,?,?)`, vk, uid, Date.now());
      const nv = (this.one(`SELECT COUNT(*) n FROM fwd_votes WHERE k=?`, vk) || {}).n || 0;
      if (nv >= 3) {
        if (url) this.run(`DELETE FROM seen WHERE url=?`, url);
        if (r === 'learn' && url) this.run(`UPDATE learn SET hidden=1 WHERE url=?`, url);
        const r2 = this.addJob({ ...post, url: url ? url : '' }, { force: true, sharedBy: 'tg:' + uid });
        const j2 = url ? this.one(`SELECT id FROM jobs WHERE url=? ORDER BY id DESC LIMIT 1`, url) : this.one(`SELECT id FROM jobs WHERE shared_by=? ORDER BY id DESC LIMIT 1`, 'tg:' + uid);
        if (j2 && r2 === 'held') {   // فلتر المحتوى يبقى بيد الأدمن: لا نشر بالإجماع
          this.run(`DELETE FROM fwd_votes WHERE k=?`, vk);
          return send('🙏 شكراً! أُرسل الإعلان للمراجعة، وسيصلك إشعار حين يُنشر.');
        }
        if (j2 && r2 === 'added') {
          this.run(`INSERT INTO chan_review(job_id,state,contact,at) VALUES(?,0,?,?) ON CONFLICT(job_id) DO UPDATE SET contact=excluded.contact`, j2.id, '👥 إجماع 3 مستخدمين • رفضه النظام سابقاً', Date.now());
          this.reviewSet(j2.id, 1, 'إجماع المستخدمين');
          this.run(`DELETE FROM fwd_votes WHERE k=?`, vk);
          this.evAdd('learn_auto', 'fwd3');
          this.ctx.waitUntil(this.notifyAdmins(`👥 نشرتُ إعلاناً رفضه النظام بعد أن حوّله 3 مستخدمين مختلفين:\n«${String((this.one(`SELECT title FROM jobs WHERE id=?`, j2.id) || {}).title || '').slice(0, 80)}»`, [[{ text: '📲 الفرصة', url: `${SITE}/j/${j2.id}?c=fwd` }, { text: '❌ أخفِه', callback_data: `rr:${j2.id}` }]]));
          return send('🙏 شكراً! أكّد عدة مستخدمين أن هذا إعلان حقيقي، فنُشر في القناة والتطبيق.');
        }
      }
    }
    if (r === 'learn') { this.evAdd('fwd', 'learn'); return send('📚 هذا منشور تعليمي وليس إعلان وظيفة، فأُضيف إلى مكتبة التعلّم في التطبيق. شكراً لك 🌷'); }
    if (r === 'expired') { this.evAdd('fwd', 'expired'); return send('⌛ موعد التقديم على هذا الإعلان انتهى، فلن يُنشر.'); }
    if (r === 'blocked') { this.evAdd('fwd', 'blocked'); return send('⛔ هذا الإعلان لا يتوافق مع معايير النشر عندنا.'); }
    if (!fresh) { this.evAdd('fwd', 'notjob'); return send('🤔 لا يبدو هذا إعلان وظيفة أو مناقصة. إن كان كذلك، حوّل المنشور الأصلي كاملاً.'); }
    // مرفق الرسالة (صورة/ملف) ← من البوت مباشرة
    if (photo || doc) {
      const md = { fid: (doc || photo).file_id, kind: doc ? 'doc' : 'photo', doc: { name: doc ? String(doc.file_name || 'ملف').slice(0, 120) : 'photo.jpg', size: '' }, src: url };
      this.run(`UPDATE jobs SET media=?, image=CASE WHEN ? THEN ? ELSE image END WHERE id=?`, JSON.stringify(md), photo ? 1 : 0, `${SITE}/m/${j.id}`, j.id);
    }
    // لا نشر قبل الموافقة: يدخل المراجعة ببطاقة معاينة
    this.run(`UPDATE jobs SET hidden=5, mod=MAX(COALESCE(mod,0),1), updated=? WHERE id=? AND hidden=0`, Date.now(), j.id);
    const who = ad ? '' : `👤 من: ${[m.from.first_name, m.from.last_name].filter(Boolean).join(' ').slice(0, 40)}${m.from.username ? ' @' + m.from.username : ''}`;
    this.run(`INSERT INTO chan_review(job_id,state,contact,at) VALUES(?,0,?,?) ON CONFLICT(job_id) DO UPDATE SET state=0, contact=excluded.contact, at=excluded.at`, j.id, ('📨 مُحوَّل للبوت' + (wasSeen ? ' • رفضه النظام سابقاً' : '') + (who ? ' • ' + who : '')).slice(0, 250), Date.now());
    this.evAdd('fwd', 'new'); if (ad) this.evAdd('fwd_ad', 'new'); else this.evAdd('fwd_by', uid);
    const card = this.fwdCard(j.id, who);
    if (ad) return send(card.text, card.kb);
    await this.notifyAdmins(card.text, card.kb);
    return send('🙏 شكراً! الإعلان جديد علينا، أُرسل للمراجعة، وسيصلك إشعار هنا حين يُنشر.');
  }

  fwdCard(id, who) {
    const r = this.one(`SELECT id, title, org, govs, specs, deadline, kind, text, url, media FROM jobs WHERE id=?`, id) || {};
    const t = `🆕 إعلان مُحوَّل — معاينة قبل النشر${who ? '\n' + who : ''}\n\n💼 ${this.unNorm(r.text, r.title)}${r.org ? '\n🏢 ' + this.unNorm(r.text, r.org) : ''}` +
      `${r.govs && r.govs !== 'unknown' ? '\n📍 ' + String(r.govs).split(',').map(g => (LABELS.govs || {})[g] || g).join('، ') : ''}${r.specs && r.specs !== 'other' ? '\n🏷 ' + String(r.specs).split(',').map(x => (LABELS.specs || {})[x] || x).join('، ') : ''}` +
      `${r.deadline ? '\n⏳ ' + r.deadline : ''}${r.media ? '\n📎 مع مرفق' : ''}\n\n${String(r.text || '').slice(0, 1400)}`;
    const kb = [[{ text: '✅ انشر في القناة والتطبيق', callback_data: `ra:${id}` }, { text: '❌ تجاهل', callback_data: `rr:${id}` }],
      [{ text: '✏️ تعديل هنا', callback_data: `ej:${id}` }, ...(/^https?:/.test(r.url || '') ? [{ text: '🔗 الأصلي', url: r.url }] : [])]];
    return { text: t, kb };
  }

  /** 4.1: إحصاءات «فرصي» و«لا تناسب اختصاصي» والإيقاف والتعديل (7 أيام) */
  botStats41() {
    const by = k => Object.fromEntries(this.evBy(k, 7).map(x => [x.v, x.n]));
    const ls = by('bot_list'), st = by('bot_stop'), alt = by('bot_alt'), rs = by('bot_resume'), ed = by('adm_edit');
    const nf = this.evBy('bot_nf', 7), nfN = nf.reduce((a, x) => a + x.n, 0);
    const edN = Object.values(ed).reduce((a, x) => a + x, 0);
    return `📊 آخر 7 أيام:\n📋 «فرصي»: فُتحت ${ls.open || 0} مرة • تصفّح صفحات ${ls.page || 0}` +
      `\n👎 «لا تناسب اختصاصي»: ${nfN}${nf.length ? ' (' + nf.slice(0, 4).map(x => (LABELS.specs[x.v] || x.v).split(/\s+و|\s/)[0] + ' ' + x.n).join('، ') + ')' : ''} • صُحّح تلقائياً: ${(by('learn_auto').nf3) || 0}` +
      `\n⏸ إيقاف: كامل ${(st.full || 0) + (st[''] || 0)} • أسبوع ${st.week || 0} • اختاروا بديلاً ${(alt.daily || 0) + (alt.spec || 0)} (ملخص يومي ${alt.daily || 0}، تغيير اختصاص ${alt.spec || 0}) • عادوا ${(rs.manual || 0) + (rs.auto || 0)}` +
      `\n✏️ تعديلات المشرفين من البوت: ${edN}${edN ? ' (فرص ' + Object.entries(ed).filter(([k]) => k.startsWith('j_')).reduce((a, [, n]) => a + n, 0) + '، ملفات ' + Object.entries(ed).filter(([k]) => k.startsWith('l_')).reduce((a, [, n]) => a + n, 0) + ')' : ''}` +
      `\n📲 ملف التطبيق من البوت: أُرسل ${(by('apk_tg').ok) || 0} • فشل ${(by('apk_tg').fail) || 0} (أُعطي صفحة التحميل)` +
      `\n🔁 أعاد القاموس الجديد تصنيف: ${this.evSum('spec41', 30)} فرصة`;
  }

  // ===== 4.1: تعديل الأدمن من البوت (فرصة أو ملف مكتبة) =====
  edJobCard(id) {
    const r = this.one(`SELECT id, title, org, text, specs, govs, hidden, kind, edited_by, edited_at, flags FROM jobs WHERE id=?`, id);
    if (!r) return { text: 'الفرصة غير موجودة', kb: [] };
    const lab = (map, v) => String(v || '').split(',').filter(k => k && k !== 'other' && k !== 'unknown').map(k => map[k] || k).join('، ') || '—';
    const st = r.hidden === 0 ? '👁 ظاهرة' : r.hidden === 5 ? '⏳ بانتظار المراجعة' : r.hidden === 6 ? '⛔ محجوبة' : '🙈 مخفية';
    const cp = this.one(`SELECT msg_id FROM chan_posted WHERE job_id=? AND skip=0 AND msg_id>0`, id);
    const t = `✏️ تعديل فرصة #${id}\n\n💼 المسمى: ${this.unNorm(r.text, r.title)}\n🏢 الجهة: ${r.org ? this.unNorm(r.text, r.org) : '—'}\n🎓 الاختصاص: ${lab(LABELS.specs, r.specs)}${/(^|,)sw(,|$)/.test(r.flags || '') ? ' (من نص الإعلان)' : ''}\n📍 المحافظة: ${lab(LABELS.govs, r.govs)}\n${st}${cp ? ' • 📣 منشورة في القناة (تتحدّث تلقائياً)' : ''}` +
      (r.edited_at ? `\n🕓 آخر تعديل للعنوان: ${String(r.edited_by || '').replace(/@.*/, '')}` : '');
    const kb = [[{ text: '✏️ المسمى', callback_data: `ej:${id}:t` }, { text: '🏢 الجهة', callback_data: `ej:${id}:o` }],
      [{ text: '🎓 الاختصاص', callback_data: `ej:${id}:s` }, { text: '📍 المحافظة', callback_data: `ej:${id}:g` }],
      [r.hidden === 0 || r.hidden === 5 ? { text: '🙈 إخفاء', callback_data: `ej:${id}:h` } : { text: '👁 إظهار', callback_data: `ej:${id}:u` }, { text: '📲 في التطبيق', url: `${SITE}/j/${id}?c=ed` }],
      [{ text: '✔ تم', callback_data: `ej:${id}:x` }]];
    return { text: t, kb };
  }
  edLibCard(id) {
    const r = this.one(`SELECT id, title, specs, doctype, lang, rights, hidden, nolib, section, sec, link, gmsg FROM learn WHERE id=?`, id);
    if (!r) return { text: 'الملف غير موجود', kb: [] };
    const sp = String(r.specs || '').split(',').filter(Boolean).map(k => LABELS.specs[k] || k).join('، ') || '—';
    const L = { ar: 'عربي', en: 'إنجليزي', 'ar,en': 'عربي/إنجليزي' }, R = { free: '✅ مجاني (يُنشر في المكتبة)', prot: '⚠️ محمي (أرشيف فقط)', unk: '❔ غير معروف' };
    const t = `✏️ تعديل ملف #${id}\n\n📘 العنوان: ${r.title}\n🎓 الاختصاص: ${sp}\n📄 النوع: ${r.doctype || 'ملف'}\n🌐 اللغة: ${L[r.lang] || 'عربي'}\n🔐 الحقوق: ${R[r.rights || 'unk']}\n${r.section || r.sec ? '📁 القسم: ' + String(r.section || r.sec).slice(0, 60) + '\n' : ''}${r.hidden ? '🙈 مخفي' : '👁 ظاهر'}${r.gmsg ? ' • منشور في مجموعة المكتبة (يتحدّث وصفه مع الجولة القادمة)' : ''}`;
    const kb = [[{ text: '✏️ العنوان', callback_data: `el:${id}:t` }, { text: '🎓 الاختصاص', callback_data: `el:${id}:s` }],
      [{ text: '📄 النوع', callback_data: `el:${id}:d` }, { text: '🌐 اللغة', callback_data: `el:${id}:l` }],
      [{ text: r.rights === 'free' ? '⚠️ اجعله محمياً' : '✅ اجعله مجانياً', callback_data: `el:${id}:r` }, r.hidden ? { text: '👁 إظهار', callback_data: `el:${id}:u` } : { text: '🙈 إخفاء', callback_data: `el:${id}:h` }],
      ...(/^https?:/.test(r.link || '') ? [[{ text: '🔗 الملف', url: r.link }]] : []),
      [{ text: '✔ تم', callback_data: `el:${id}:x` }]];
    return { text: t, kb };
  }
  edLibTouch(id) {   // تعديل ملف ← تحديث وصفه في مجموعة المكتبة وفهارس المواضيع
    this.run(`UPDATE learn SET recap=1 WHERE id=? AND gmsg>0`, id);
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_idx_dirty','1')`);
    const g = this.one(`SELECT gtopic FROM learn WHERE id=?`, id); if (g && g.gtopic) this.run(`UPDATE lib_topics SET dirty=1 WHERE key=?`, g.gtopic);
  }
  async edCallback(q, kind, id, act, arg, ad, ans) {
    const chat = q.message.chat.id, mid = q.message.message_id, who = ad.email;
    const show = v => this.botShow(chat, act === '' && !/^✏️ تعديل/.test(q.message.text || '') ? null : mid, v.text, v.kb);
    const grid = (items, pre, on) => { const rows = []; for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2).map(([k, n]) => ({ text: (on(k) ? '✅ ' : '') + n, callback_data: pre + k }))); return rows; };
    if (act === 'x') { await ans('✔'); return this.tgApi('editMessageReplyMarkup', { chat_id: chat, message_id: mid, reply_markup: { inline_keyboard: [] } }); }
    if (act === 't' || act === 'o') {
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'ed_wait_' + chat, JSON.stringify({ t: kind, id, f: act, at: Date.now() }));
      await ans();
      return this.tgApi('sendMessage', { chat_id: chat, text: act === 't' ? `✏️ أرسل ${kind === 'j' ? 'المسمى الوظيفي' : 'عنوان الملف'} الجديد في رسالة واحدة (خلال 15 دقيقة):` : '🏢 أرسل اسم الجهة الجديد (أو «-» لحذفه):', reply_markup: { force_reply: true } });
    }
    if (kind === 'j') {
      const r = this.one(`SELECT id, title, specs, govs, flags, hidden FROM jobs WHERE id=?`, id);
      if (!r) return ans('الفرصة غير موجودة');
      const lock = f => { const fl = String(r.flags || '').split(',').filter(x => x && x !== 'sf' && x !== 'sw'); fl.push('sf'); return fl.join(','); };
      if (act === 's') {
        const cur = String(r.specs || '').split(',').filter(x => x && x !== 'other');
        if (arg) {
          const nx = arg === 'tender' ? ['tender'] : cur.filter(x => x !== 'tender').includes(arg) ? cur.filter(x => x !== arg && x !== 'tender') : [...cur.filter(x => x !== 'tender'), arg];
          const csv = nx.length ? nx.join(',') : 'other';
          if (arg !== 'tender') { if (nx.includes(arg)) { try { this.specLearn(id, csv); } catch (_) { /* */ } } else { try { this.specUnlearn(r.title, arg); } catch (_) { /* */ } } }
          this.run(`UPDATE jobs SET specs=?, kind=CASE WHEN ?='tender' THEN 'tender' WHEN kind='tender' THEN 'job' ELSE kind END, flags=?, updated=? WHERE id=?`, csv, csv, lock(), Date.now(), id);
          this.evAdd('adm_edit', 'j_spec'); r.specs = csv;
        }
        await ans(arg ? '✔ حُفظ' : '');
        const has = k => String(r.specs || '').split(',').includes(k);
        return this.botShow(chat, mid, `🎓 اختصاص الفرصة #${id} — اضغط للتفعيل أو الإلغاء (يُحفظ فوراً):`, [...grid(SPECS.map(x => [x.id, x.name]), `ej:${id}:s:`, has), [{ text: (has('tender') ? '✅ ' : '') + '📑 مناقصة', callback_data: `ej:${id}:s:tender` }], [{ text: '⬅ رجوع للبطاقة', callback_data: `ej:${id}:b` }]]);
      }
      if (act === 'g') {
        if (arg) {
          const cur = String(r.govs || '').split(',').filter(x => x && x !== 'unknown');
          const nx = cur.includes(arg) ? cur.filter(x => x !== arg) : [...cur, arg];
          this.run(`UPDATE jobs SET govs=?, flags=?, updated=? WHERE id=?`, nx.length ? nx.join(',') : 'unknown', lock(), Date.now(), id);
          this.evAdd('adm_edit', 'j_gov'); r.govs = nx.join(',');
        }
        await ans(arg ? '✔ حُفظ' : '');
        const has = k => String(r.govs || '').split(',').includes(k);
        return this.botShow(chat, mid, `📍 محافظة الفرصة #${id} — اضغط للتفعيل أو الإلغاء:`, [...grid(Object.entries(LABELS.govs).filter(([k]) => k !== 'unknown'), `ej:${id}:g:`, has), [{ text: '⬅ رجوع للبطاقة', callback_data: `ej:${id}:b` }]]);
      }
      if (act === 'h') { this.killNote(id, '✏️ إخفاء من بطاقة التعديل في البوت', who); await this.jobKill(id); this.evAdd('adm_edit', 'j_hide'); await ans('🙈 أُخفيت وحُذف منشورها من القناة'); }
      if (act === 'u') {
        this.run(`UPDATE jobs SET hidden=0, flag_ok=1, unhid=?, updated=? WHERE id=?`, Date.now(), Date.now(), id);
        this.run(`DELETE FROM flags WHERE job_id=?`, id); this.run(`DELETE FROM meta WHERE k=?`, 'kill_' + id);
        this.evAdd('adm_edit', 'j_show'); this.evAdd('restored', 'edit'); await ans('👁 ظهرت في التطبيق');
      }
      if (!['h', 'u'].includes(act)) await ans();
      return show(this.edJobCard(id));
    }
    // ملف مكتبة
    const r = this.one(`SELECT id, title, specs, doctype, lang, rights, hidden FROM learn WHERE id=?`, id);
    if (!r) return ans('الملف غير موجود');
    if (act === 's') {
      const cur = String(r.specs || '').split(',').filter(Boolean);
      if (arg) {
        const nx = cur.includes(arg) ? cur.filter(x => x !== arg) : [...cur, arg];
        this.run(`UPDATE learn SET specs=? WHERE id=?`, nx.length ? ',' + nx.join(',') + ',' : '', id);
        this.edLibTouch(id); this.evAdd('adm_edit', 'l_spec'); r.specs = ',' + nx.join(',') + ',';
      }
      await ans(arg ? '✔ حُفظ' : '');
      const has = k => String(r.specs || '').split(',').includes(k);
      return this.botShow(chat, mid, `🎓 اختصاص الملف #${id} — اضغط للتفعيل أو الإلغاء:`, [...grid(SPECS.map(x => [x.id, x.name]), `el:${id}:s:`, has), [{ text: '⬅ رجوع للبطاقة', callback_data: `el:${id}:b` }]]);
    }
    if (act === 'd') {
      const T = ['كتاب', 'دليل', 'دورة', 'نموذج', 'أسئلة', 'ملف'];
      const nx = T[(T.indexOf(r.doctype || 'ملف') + 1) % T.length];
      this.run(`UPDATE learn SET doctype=? WHERE id=?`, nx, id); this.edLibTouch(id); this.evAdd('adm_edit', 'l_type'); await ans('📄 ' + nx);
    } else if (act === 'l') {
      const T = ['ar', 'en', 'ar,en'], nx = T[(T.indexOf(r.lang || 'ar') + 1) % T.length];
      this.run(`UPDATE learn SET lang=? WHERE id=?`, nx, id); this.edLibTouch(id); this.evAdd('adm_edit', 'l_lang'); await ans('🌐 ' + { ar: 'عربي', en: 'إنجليزي', 'ar,en': 'عربي/إنجليزي' }[nx]);
    } else if (act === 'r') {
      this.libSetRights(id, r.rights === 'free' ? 'prot' : 'free'); this.edLibTouch(id); this.evAdd('adm_edit', 'l_rights'); await ans(r.rights === 'free' ? '⚠️ صار محمياً — يُزال من المكتبة العامة' : '✅ صار مجانياً — يُنشر في المكتبة');
    } else if (act === 'h' || act === 'u') {
      this.run(`UPDATE learn SET hidden=? WHERE id=?`, act === 'h' ? 1 : 0, id); this.edLibTouch(id); this.evAdd('adm_edit', act === 'h' ? 'l_hide' : 'l_show'); await ans(act === 'h' ? '🙈 أُخفي ويُزال من المكتبة' : '👁 ظهر');
    } else await ans();
    return show(this.edLibCard(id));
  }
  async edText(chat, w, text, ad, send) {
    text = String(text || '').trim();
    try {
      if (w.t === 'j') {
        if (w.f === 't') { if (text.length < 3 || text.length > 140) return send('❌ المسمى من 3 إلى 140 حرفاً. اضغط «✏️ المسمى» وأعد المحاولة.'); this.editJob(w.id, text, null, ad.email, 'bot'); this.run(`UPDATE jobs SET untitled=0, hay=NULL WHERE id=?`, w.id); this.evAdd('adm_edit', 'j_title'); }
        else { this.editJob(w.id, '', text === '-' ? '' : text.slice(0, 80), ad.email, 'bot'); this.evAdd('adm_edit', 'j_org'); }
        const v = this.edJobCard(w.id);
        return this.tgApi('sendMessage', { chat_id: chat, text: '✔ حُفظ' + (this.one(`SELECT 1 x FROM chan_posted WHERE job_id=? AND skip=0 AND msg_id>0`, w.id) ? '، ومنشور القناة يتحدّث خلال دقائق' : '') + '\n\n' + v.text, reply_markup: { inline_keyboard: v.kb } });
      }
      if (text.length < 3 || text.length > 120) return send('❌ العنوان من 3 إلى 120 حرفاً. اضغط «✏️ العنوان» وأعد المحاولة.');
      this.run(`UPDATE learn SET title=?, hay=NULL WHERE id=?`, text, w.id); this.edLibTouch(w.id); this.evAdd('adm_edit', 'l_title');
      const v = this.edLibCard(w.id);
      return this.tgApi('sendMessage', { chat_id: chat, text: '✔ حُفظ\n\n' + v.text, reply_markup: { inline_keyboard: v.kb } });
    } catch (e) { return send('❌ ' + (e.message || e)); }
  }
  /** ملف محوَّل: هل هو من مكتبتنا؟ (الأرشيف/القناة/المجموعة برقم المنشور، أو معرّف الملف الثابت، أو العنوان في الوصف) */
  libFind(m, ch, omid) {
    const L = this.libCfg(), g = this.libGroup().toLowerCase(), d = m.document || m.video || m.audio;
    if (ch && omid) {
      if (String(ch.id) === String(L.archive)) { const r = this.one(`SELECT id FROM learn INDEXED BY learn_arch WHERE arch=? LIMIT 1`, omid); if (r) return r.id; }
      const un = String(ch.username || '').toLowerCase();
      if (un && (un === String(L.lib).toLowerCase() || un === g)) { const r = this.one(`SELECT id FROM learn WHERE link=? LIMIT 1`, `https://t.me/${ch.username}/${omid}`) || (un === g ? this.one(`SELECT id FROM learn INDEXED BY learn_gm WHERE gmsg=? LIMIT 1`, omid) : null); if (r) return r.id; }
    }
    if (d && d.file_unique_id) { const r = this.one(`SELECT id FROM learn INDEXED BY learn_fuid WHERE fuid=? LIMIT 1`, d.file_unique_id); if (r) return r.id; }
    const cap = String(m.caption || '').split('\n')[0];
    if (/^📘\s*/.test(cap)) {
      const r = this.one(`SELECT id FROM learn WHERE title=? AND arch>0 LIMIT 1`, cap.replace(/^📘\s*/, '').trim());
      if (r) { if (d && d.file_unique_id) this.run(`UPDATE learn SET fuid=? WHERE id=? AND fuid IS NULL`, d.file_unique_id, r.id); return r.id; }
    }
    return 0;
  }
  libFound(id, send, ad) {
    if (ad) { const v = this.edLibCard(id); return send(v.text, v.kb); }
    const r = this.one(`SELECT title, link, rights, hidden FROM learn WHERE id=?`, id) || {};
    return send(`📚 هذا الملف من مكتبة «وظيفتي»: ${r.title || ''}` + (r.rights === 'free' && !r.hidden && /^https?:/.test(r.link || '') ? `\n${r.link}` : ''));
  }

  killNote(id, why, by) { try { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'kill_' + id, JSON.stringify({ why, by: ((this.one(`SELECT name FROM accounts WHERE email=?`, String(by || '')) || {}).name || String(by || '').replace(/@.*/, '')).slice(0, 40), at: Date.now() })); } catch (_) { /* */ } }

  /** سبب حذف إعلان: بلاغات (من؟ مشرف أم مستخدمون) أو قرار مسجّل */
  killWhy(id) {
    const d = t => new Date(t + 3 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');
    let k = null; try { k = JSON.parse((this.one(`SELECT v FROM meta WHERE k=?`, 'kill_' + id) || {}).v || 'null'); } catch (_) { /* */ }
    const fl = this.q(`SELECT f.email, f.created, a.role, a.name FROM flags f LEFT JOIN accounts a ON a.email=f.email WHERE f.job_id=? ORDER BY f.created`, id);
    const lines = [];
    if (k) lines.push(`• ${k.why} — ${k.by} (${d(k.at)})`);
    const noted = k && String(k.why).startsWith('🚩');
    const adm = noted ? [] : fl.filter(x => x.role === 'admin' || x.role === 'mod');
    if (adm.length) lines.push(`• 🚩 بلاغ من مشرف: ${adm.map(x => (x.name || x.email.replace(/@.*/, '')) + ' (' + d(x.created) + ')').join('، ')}`);
    const usr = fl.filter(x => !(x.role === 'admin' || x.role === 'mod'));
    if (usr.length && !noted) lines.push(`• 🚩 بلاغات مستخدمين: ${usr.length} (آخرها ${d(usr[usr.length - 1].created)})`);
    const j = this.one(`SELECT hidden, mod_why FROM jobs WHERE id=?`, id) || {};
    if (!lines.length) lines.push(j.hidden === 2 ? '• حذفه مشرف أو فلتر قديم (لم يُسجَّل السبب قبل هذا التحديث)' : '• أُخفي (لم يُسجَّل السبب قبل هذا التحديث)');
    return lines.join('\n');
  }

  fwdFound(id, how, send, ad) {
    const r = this.one(`SELECT id, title, text, hidden, deadline, created FROM jobs WHERE id=?`, id) || {};
    const cp = this.one(`SELECT msg_id, skip, at FROM chan_posted WHERE job_id=?`, id);
    const rv = this.one(`SELECT state FROM chan_review WHERE job_id=?`, id);
    const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
    const ago = t => { const h = Math.round((Date.now() - t) / 3600e3); return h < 1 ? 'قبل قليل' : h < 24 ? `منذ ${h} ساعة` : `منذ ${Math.round(h / 24)} يوم`; };
    const chan = this.chanCfg().chat.replace(/^@/, '');
    const head = `${how === 'ours' ? '✅ هذا منشور من قناتنا' : how === 'link' ? '✅ هذا الإعلان عندنا' : '✅ هذا الإعلان عندنا (نفس الإعلان من مصدر آخر)'}\n💼 ${String(this.unNorm(r.text, r.title) || '').slice(0, 100)}\n\n`;
    const kb = [[{ text: '📲 في التطبيق', url: `${SITE}/j/${id}?c=fwd` }]];
    if (ad) kb.push([{ text: '✏️ تعديل (المسمى، الاختصاص، المحافظة…)', callback_data: `ej:${id}` }]);
    let st;
    if (cp && cp.msg_id > 0 && !cp.skip) { st = `📣 منشور في القناة ${ago(cp.at)}.`; kb[0].unshift({ text: '📣 في القناة', url: `https://t.me/${chan}/${cp.msg_id}` }); }
    else if (r.hidden === 5) st = '⏳ موجود وبانتظار المراجعة قبل النشر.';
    else if (r.hidden === 6) st = '⛔ موجود لكنه محجوب (لا يتوافق مع معايير النشر).';
    else if (r.hidden >= 1 && r.hidden <= 4) {   // 4.0.23: محذوف ← السبب بدقة + «أعد نشره» للمشرف
      st = '🗑 كان عندنا وحُذف' + (ad ? ':\n' + this.killWhy(id) : '.');
      if (ad) kb.push([{ text: '♻️ أعد نشره (التطبيق والقناة)', callback_data: `fp:${id}` }]);
      return send(head + st, kb);
    }
    else if (r.deadline && r.deadline < today) st = '⌛ موجود في التطبيق لكن موعده انتهى.';
    else if (cp && cp.skip) st = '📲 موجود في التطبيق، ولم يُنشر في القناة (استُبعد من النشر).';
    else if (rv && rv.state === 2) st = '📲 موجود في التطبيق، ورُفض نشره في القناة عند المراجعة.';
    else st = `📲 موجود في التطبيق ${ago(r.created)}، ولم يُنشر في القناة بعد.`;
    if (ad && !(cp && cp.msg_id > 0 && !cp.skip) && r.hidden < 2 && !(r.deadline && r.deadline < today)) kb.push([{ text: '📢 انشره الآن في القناة', callback_data: `fp:${id}` }]);
    return send(head + st, kb);
  }

  /** 4.0.22: إعلان «مشكوك» يضغط المستخدمون «قدّم» عليه (3+) ← حقيقي، يدخل طابور القناة */
  engageLearn(id, token) {
    // 4.2.6: يُحتسب الحساب المسجَّل مرة واحدة فقط لكل إعلان (كانت 3 طلبات مجهولة تكفي)
    const j = this.one(`SELECT doubt FROM jobs WHERE id=?`, id);
    if (!j || !j.doubt || !token) return;
    const s = this.one(`SELECT email FROM sessions WHERE token=?`, token);
    if (!s) return;
    this.run(`CREATE TABLE IF NOT EXISTS apply_by (job_id INTEGER, email TEXT, at INTEGER, PRIMARY KEY(job_id, email))`);
    this.run(`INSERT OR IGNORE INTO apply_by(job_id,email,at) VALUES(?,?,?)`, id, s.email, Date.now());
    const n = (this.one(`SELECT COUNT(*) n FROM apply_by WHERE job_id=?`, id) || {}).n || 0;
    if (n >= 3) { this.run(`UPDATE jobs SET doubt=0, updated=? WHERE id=?`, Date.now(), id); this.evAdd('learn_auto', 'engage'); }
  }

  /** 4.0.22: تقرير التعلّم الأسبوعي (السبت ظهراً) */
  async learnWeekly(force) {
    const now = new Date(Date.now() + 3 * 3600e3), wk = this.dayDm(0);
    if (!force && (now.getUTCDay() !== 6 || now.getUTCHours() < 12 || (this.one(`SELECT v FROM meta WHERE k='learn_weekly'`) || {}).v === wk)) return;
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('learn_weekly',?)`, wk);
    return this.notifyAdmins(this.learnText(7), [[{ text: '🧠 ماذا تعلّم (مع التراجع)', callback_data: 'tl' }, { text: '⏳ المراجعة', callback_data: 'r:0' }]]);
  }

  learnText(days) {
    const la = Object.fromEntries(this.evBy('learn_auto', days).map(x => [x.v, x.n]));
    const miss = this.evBy('rule_miss', days), unk = this.evBy('place_unk', days).slice(0, 8);
    const auto = this.promoAuto().filter(x => x.at > Date.now() - days * DAY);
    const fw = Object.fromEntries(this.evBy('fwd', days).map(x => [x.v, x.n]));
    return `🧠 ماذا تعلّم التطبيق وحده — آخر ${days} أيام\n\n` +
      `✂️ تواقيع قنوات جديدة تُحذف تلقائياً: ${la.sig || 0}${auto.length ? '\n' + auto.slice(-6).map(x => '• ' + x.l.slice(0, 60) + ` (${x.n} مرة)`).join('\n') : ''}\n` +
      `🛟 شبكة الأمان أنقذت من الرفض: ${this.evSum('safety_net', days)} إعلاناً (وافقتَ منها على ${miss.reduce((a, x) => a + x.n, 0)})\n` +
      `👥 نُشر بإجماع 3 مستخدمين حوّلوه: ${la.fwd3 || 0}\n🏷 تصحيحات طُبّقت بإجماع المستخدمين: اختصاص ${la.fix_specs || 0} • محافظة ${la.fix_govs || 0}\n` +
      `🖱 إعلانات مشكوكة أكّدها المستخدمون بالتقديم: ${la.engage || 0}\n📨 تحويلات للبوت: ${this.evSum('fwd', days)} (موجود ${fw.found || 0} • جديد ${fw.new || 0})\n` +
      (miss.length ? '\n⚠️ قواعد أخطأت (رفضت ما وافقتَ عليه):\n' + miss.slice(0, 6).map(x => `• ${x.v} — ${x.n}`).join('\n') + '\n' : '') +
      (unk.length ? '\n📍 أماكن لم يعرفها النظام:\n' + unk.map(x => `• ${x.v} — ${x.n}`).join('\n') : '');
  }

  reviewSet(id, state, by) {
    const j = this.one(`SELECT text, hidden, sid FROM jobs WHERE id=?`, +id) || {};
    this.run(`INSERT INTO chan_review(job_id,state,contact,at,by,warned) VALUES(?,?,?,?,?,0) ON CONFLICT(job_id) DO UPDATE SET state=excluded.state, at=excluded.at, by=excluded.by, warned=0`,
      +id, state, this.chanContact(j.text), Date.now(), by);
    // 3.9: إعلانات الفلتر: الموافقة تُظهرها في كل مكان، والرفض يحجبها
    const now = Date.now();
    if (state === 1 && j.hidden === 5) { this.run(`UPDATE jobs SET hidden=0, unhid=?, updated=? WHERE id=?`, now, now, +id); const mw = String((this.one(`SELECT mod_why FROM jobs WHERE id=?`, +id) || {}).mod_why || '').match(/كلمة تحتاج مراجعة: ([^•]+)/); if (mw) this.evAdd('mod_word_ok', mw[1].trim().slice(0, 30)); }
    if (state === 2 && j.hidden === 5) this.run(`UPDATE jobs SET hidden=6, updated=? WHERE id=?`, now, +id);
    if (state === 0 && j.hidden === 6) this.run(`UPDATE jobs SET hidden=5, updated=? WHERE id=?`, now, +id);
    if (j.sid && state === 1) this.evAdd('src_ok', String(j.sid));
    if (j.sid && state === 2) this.evAdd('src_rej', String(j.sid));
    // 4.0.9: ثقة المصدر من موافقاتك: 5 موافقات متتالية دون تعديل ← مناقصاته لا تُعلَّق
    const ed = (this.one(`SELECT edited FROM chan_review WHERE job_id=?`, +id) || {}).edited;
    if (j.sid && state === 1 && !ed) this.run(`UPDATE sources SET okn=COALESCE(okn,0)+1 WHERE id=?`, j.sid);
    if (j.sid && state === 2) this.run(`UPDATE sources SET okn=0 WHERE id=?`, j.sid);
    this.evAdd('review', ['', 'ok', 'no', 'arch'][state] || 'undo');
    if (state === 1) {   // 4.0.22: وافقتَ على ما كاد النظام يرفضه ← قاعدة أخطأت (للتقرير الأسبوعي)
      const ct = String((this.one(`SELECT contact FROM chan_review WHERE job_id=?`, +id) || {}).contact || '');
      const mm2 = ct.match(/كاد يُرفض \(([^)]*)\)/) || (ct.includes('رفضه النظام سابقاً') ? [0, 'رُفض ثم حُوِّل'] : null);
      if (mm2) this.evAdd('rule_miss', String(mm2[1]).slice(0, 40));
    }
    const sb = (this.one(`SELECT shared_by, title FROM jobs WHERE id=?`, +id) || {});
    const tgu = /^tg:(\d+)$/.exec(sb.shared_by || '');
    if (tgu && (state === 1 || state === 2) && !this.one(`SELECT 1 FROM meta WHERE k=?`, 'fwd_done_' + id)) {   // 4.0.19: إبلاغ المستخدم الذي حوّل الإعلان
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'fwd_done_' + id, String(state));
      if (state === 1) this.evAdd('fwd_pub', tgu[1]);
      this.ctx.waitUntil(this.tgApi('sendMessage', { chat_id: tgu[1], text: state === 1
        ? `✅ وافقنا على الإعلان الذي أرسلته ويُنشر في القناة والتطبيق خلال دقائق:\n«${String(sb.title || '').slice(0, 90)}»\n\nشكراً لمساهمتك 🌷`
        : `شكراً لك 🌷 الإعلان الذي أرسلته «${String(sb.title || '').slice(0, 70)}» لم يُعتمد للنشر هذه المرة.`,
        ...(state === 1 ? { reply_markup: { inline_keyboard: [[{ text: '📲 الفرصة في التطبيق', url: `${SITE}/j/${id}?c=fwd` }]] } } : {}) }).catch(() => null));
    }
    if (state === 1) this.ctx.waitUntil(this.chanFlush());
    return { ok: true };
  }

  chanInfo(origin) {
    const cfg = this.chanCfg(), since = Date.now() - DAY;
    const cands = this.chanCands().out;
    const all = this.chanPick(0, cands.filter(r => r.kind !== 'tender'));
    const next = cfg.mode === 'all' ? all.slice(0, 15) : this.chanPick(cfg.n), tn = cands.filter(r => r.kind === 'tender').slice(0, 12);
    let fill = null; try { fill = JSON.parse((this.one(`SELECT v FROM meta WHERE k='chan_fill'`) || {}).v || 'null'); } catch (_) { /* */ }
    const cnt = st => this.reviewCount(st);
    return {
      cfg, err: JSON.parse((this.one(`SELECT v FROM meta WHERE k='chan_err'`) || {}).v || 'null'),
      today: (this.one(`SELECT COUNT(*) n FROM chan_posted WHERE skip=0 AND at>?`, since) || {}).n || 0,
      total: (this.one(`SELECT COUNT(*) n FROM chan_posted WHERE skip=0`) || {}).n || 0,
      waiting: all.length + tn.length, fill,
      fillCount: this.chanCands(7).out.length,
      slots: JSON.parse((this.one(`SELECT v FROM meta WHERE k='chan_slots'`) || {}).v || '{}'),
      review: this.chanReviewList(0), counts: { pending: cnt(0), rejected: cnt(2), archived: cnt(3) },
      next: next.map(r => ({ id: r.id, title: this.unNorm(r.text, r.title), org: this.unNorm(r.text, r.org), src: this.srcSite(r), deadline: r.deadline, contact: r.keepContact ? 1 : 0 })),
      tenders: tn.map(r => ({ id: r.id, title: this.unNorm(r.text, r.title), org: this.unNorm(r.text, r.org) })),
      preview: this.chanText(next.slice(0, 3)),
    };
  }

  async notifyTg(text) {
    try {
      await fetch(`https://api.telegram.org/bot${this.env.TG_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: tgJson({ chat_id: this.env.TG_CHAT_ID, text: String(text).slice(0, 3500) }),
      });
    } catch (_) { /* تجاهل */ }
  }

  // ===== 3.6: مكتبة الملفات — تصنيف (اختصاص/نوع/لغة/حقوق)، أرشيف خاص، نشر المجاني فقط، نسخة عند البوت، فهرس =====
  libClassify(it) {
    const name = String(it.name || ''), cap = String(it.caption || ''), body = String(it.text || '').slice(0, 4000);
    const all = `${name}\n${cap}\n${body}`;
    let title = String(it.title || name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_\-.]+/g, ' ').replace(/\s{2,}/g, ' ').trim() || cap.split('\n')[0] || 'ملف').slice(0, 120);
    const tg = this.learnTags(title, it.howto || '', '', `${cap}\n${body.slice(0, 1500)}`);
    const specs = String(tg.specs || '').split(',').filter(Boolean);
    const t = all.toLowerCase();
    const doctype = /(امتحان|اسئله|أسئلة|اختبار|exam|quiz|test bank|mcq)/i.test(t) ? 'أسئلة' : /(نموذج|قالب|template|form\b|checklist)/i.test(t) ? 'نموذج'
      : /(دليل|guide|manual|handbook|toolkit|guidelines|إرشادات|ارشادات)/i.test(t) ? 'دليل' : /(دورة|دوره|كورس|course|محاضر|lecture|slides|شرائح)/i.test(t) ? 'دورة' : /(كتاب|book|ebook|edition|chapter|فصل)/i.test(t) ? 'كتاب' : 'ملف';
    const ar = (all.match(/[؀-ۿ]/g) || []).length, la = (all.match(/[A-Za-z]/g) || []).length;
    const lang = ar > la * 1.5 ? 'ar' : la > ar * 1.5 ? 'en' : 'ar,en';
    // الحقوق: المحمي يغلب؛ ثم المجاني الواضح؛ وإلا غير معروف (لا يُنشر إلا بقرار الأدمن)
    const PROT = /(pearson|wiley|springer|elsevier|mcgraw|cengage|o['’]?reilly|packt|manning|routledge|taylor\s*&?\s*francis|cambridge university press|oxford university press|prentice hall|addison[- ]wesley|sage publications|asme\b|\bastm\b|api (std|standard|spec)|\biso\s?\d{3,}|\bbs en\b|\bdin\s?\d|ieee std|all rights reserved|جميع الحقوق محفوظة|حقوق الطبع محفوظة|حقوق النشر محفوظة|isbn[\s:]*[\d-]{10,})/i;
    const FREE = /(unicef|unhcr|undp|unfpa|\bwho\b|world health organization|ocha|\bwfp\b|\bfao\b|\biom\b|world bank|البنك الدولي|منظمة الصحة|يونيسف|مفوضية|sphere|ifrc|icrc|الصليب الأحمر|الهلال الأحمر|creative commons|\bcc[- ]by|open access|public domain|openstax|مجاني|مجانا|مجاناً|free (download|course|guide|ebook|book)|للنشر المجاني|حقوق النشر متاحة|reliefweb|humanitarian|kobo|edraak|إدراك|رواق|khan academy|\.gov\b|وزارة|ministry)/i;
    const pm = all.match(PROT), fm = all.match(FREE);
    const rights = pm ? 'prot' : fm ? 'free' : 'unk';
    const publisher = pm ? pm[0].replace(/isbn.*/i, 'ISBN').slice(0, 40) : '';
    return { title, specs: tg.specs, doctype, lang, rights, publisher };
  }

  libCaption(r) {
    const esc = x => String(x == null ? '' : x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const tag = x => '#' + String(x).replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '');
    const sp = String(r.specs || '').split(',').filter(Boolean).slice(0, 3).map(k => tag(String(LABELS.specs[k] || k).split(/\s+و|،/)[0].trim()));
    const L = { ar: 'عربي', en: 'إنجليزي', 'ar,en': 'عربي/إنجليزي' };
    const R = { free: '✅ #مجاني', prot: `⚠️ #محمي${r.publisher ? ' — ' + esc(r.publisher) : ''}`, unk: '❔ #غير_معروف' };
    return [`📘 <b>${esc(r.title)}</b>`, r.sec ? `📁 ${tag(r.section ? String(r.section).split(' ← ')[0] : r.sec)}` : '', [(sp.length ? '🎓 ' + sp.join(' ') : ''), `📄 ${esc(r.doctype || 'ملف')}`, `🌐 ${L[r.lang] || 'عربي'}`, r.fsize ? esc(r.fsize) : ''].filter(Boolean).join(' • '), R[r.rights || 'unk']].filter(Boolean).join('\n').slice(0, 1000);
  }

  /** تصنيف دفعة ملفات جديدة (من حساب القراءة قبل الأرشفة) */
  libClass(b) {
    return json({ items: (b.items || []).slice(0, 50).map(it => {
      const c = this.libClassify(it);
      // 3.9: الديني بلا مصدر موثوق، والمحجوب: يُؤرشف فقط ولا يُنشر للعامة
      const mo = moderate(`${it.name || ''}\n${it.caption || ''}`, { title: c.title || it.name }, { learn: 1, kw: this.modKw(), relok: this.srcRelok(it.sid) });
      return { ...c, hold: mo.level ? 1 : 0, mod_why: mo.why.join(' • '), caption: this.libCaption({ ...c, fsize: it.size }) };
    }) });
  }

  libCfg() {
    return {
      archive: (this.one(`SELECT v FROM meta WHERE k='lib_archive'`) || {}).v || '-1005842061637',
      lib: (this.one(`SELECT v FROM meta WHERE k='lib_public'`) || {}).v || 'wazifati_lib',
      bot: this.botUser(),
      focus: this.libFocus() || this.libPaused() ? 1 : 0, paused: this.libPaused() ? 1 : 0,
    };
  }

  /** مهام حساب القراءة للمكتبة في كل تشغيل */
  libTodo(mode = '') {
    const cfg = this.libCfg();
    // 3.9.3: طلبات خفيفة (الإعدادات فقط، أو نسخ البوت فقط) بدل قراءة جدول الملفات كاملاً عدة مرات
    if (mode === 'cfg') return json({ cfg: { ...cfg, views: Date.now() - +((this.one(`SELECT v FROM meta WHERE k='chan_views_at'`) || {}).v || 0) > 3600e3 ? 1 : 0 } });
    const rqc = this.rqCfg();
    if (rqc.frozen) return json({ cfg, backfill: [], publish: [], unpublish: [], botcopy: [], index: null, idxIds: {}, names: {}, restore: null, frozen: 1 });
    const botcopy0 = () => this.q(`SELECT id, arch FROM learn INDEXED BY learn_bc WHERE arch>0 AND bot_fid IS NULL AND hidden=0 ORDER BY id DESC LIMIT 60`);
    if (mode === 'botcopy') return json({ cfg, botcopy: botcopy0() });
    const libRe = `https://t.me/${cfg.lib}/`;
    // المهام الثقيلة (النشر، الإزالة، الفهرس) كل 3 ساعات فقط
    const heavyAt = +((this.one(`SELECT v FROM meta WHERE k='lib_heavy_at'`) || {}).v || 0);
    const restore0 = (this.one(`SELECT v FROM meta WHERE k='lib_restore'`) || {}).v;
    const heavy = restore0 || Date.now() - heavyAt > (rqc.eco ? 8 : 3) * 3600e3;
    if (heavy) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_heavy_at',?)`, String(Date.now()));
    // تصنيف الملفات القديمة التي لم تُصنَّف بعد (مرة واحدة)
    for (const r of this.q(`SELECT id, title, text, howto, fsize FROM learn INDEXED BY learn_rn WHERE ftype IS NOT NULL AND rights IS NULL LIMIT 400`)) {
      const c = this.libClassify({ name: r.title, caption: r.text, howto: r.howto });
      this.run(`UPDATE learn SET rights=?, doctype=?, publisher=?, specs=CASE WHEN specs IS NULL OR specs='' THEN ? ELSE specs END WHERE id=?`, c.rights, c.doctype, c.publisher, c.specs, r.id);
    }
    // 3.9: فحص الملفات القديمة بفلتر المحتوى مرة واحدة (الديني بلا مصدر موثوق ← بانتظار موافقتك)
    const relokN = new Set(this.q(`SELECT name FROM sources WHERE relok=1`).map(x => x.name));
    for (const r of this.q(`SELECT id, title, text, src FROM learn INDEXED BY learn_mod_null WHERE mod_why IS NULL AND hidden=0 LIMIT 600`)) {
      const mo = moderate(String(r.text || ''), { title: r.title }, { learn: 1, kw: this.modKw(), relok: relokN.has(r.src) });
      this.run(`UPDATE learn SET mod_why=?, hidden=CASE WHEN ?=2 THEN 6 WHEN ?=1 THEN 5 ELSE hidden END WHERE id=?`, mo.why.join(' • ').slice(0, 200), mo.level, mo.level, r.id);
    }
    const pick = (sql, n, ...a) => this.q(sql + ` LIMIT ${n}`, ...a).map(r => ({ ...r, caption: this.libCaption(r) }));
    const msgOf = l => { const m = String(l || '').match(/\/(\d+)$/); return m ? +m[1] : 0; };
    const backfill = pick(`SELECT id, title, specs, doctype, lang, rights, publisher, fsize, link FROM learn INDEXED BY learn_bf WHERE ftype IS NOT NULL AND arch IS NULL AND link LIKE ?`, 120, libRe + '%').map(r => ({ ...r, libmsg: msgOf(r.link) }));
    // 4.0: النشر الجديد يذهب لمجموعة المكتبة (libGroupTasks)؛ القناة القديمة لا تستقبل جديداً
    const grp = !!this.libGroup();
    const publish = heavy && !grp ? pick(`SELECT id, title, specs, doctype, lang, rights, publisher, fsize, arch FROM learn WHERE rights='free' AND arch>0 AND (link NOT LIKE ? OR link IS NULL) AND hidden=0`, 40, libRe + '%') : [];
    const unpublish = heavy ? this.q(`SELECT id, link FROM learn INDEXED BY learn_link WHERE link >= ? AND link < ? AND arch>0 AND (rights<>'free' OR hidden IN (5,6)) LIMIT 100`, libRe, libRe + '\uffff').map(r => ({ id: r.id, libmsg: msgOf(r.link) })) : [];
    const botcopy = botcopy0();
    // الفهرس: لكل اختصاص آخر 40 ملفاً مجانياً منشوراً
    const idx = {};
    let free = heavy && !grp ? this.q(`SELECT id, title, specs, link FROM learn WHERE rights='free' AND link LIKE ? AND hidden=0 ORDER BY id DESC LIMIT 2000`, libRe + '%') : [];
    const esc = x => String(x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    for (const s of SPECS) {
      const rows = free.filter(r => String(r.specs || '').includes(',' + s.id + ',')).slice(0, 40);
      if (rows.length) idx[s.id] = `📑 <b>فهرس ${esc(s.name)}</b> (${rows.length})\n\n` + rows.map((r, i) => `${i + 1}. <a href="${r.link}">${esc(String(r.title).slice(0, 70))}</a>`).join('\n');
    }
    const idxIds = JSON.parse((this.one(`SELECT v FROM meta WHERE k='lib_idx'`) || {}).v || '{}');
    const idxDirty = heavy && !grp && ((this.one(`SELECT v FROM meta WHERE k='lib_idx_dirty'`) || {}).v === '1' || !Object.keys(idxIds).length);
    const restore = JSON.parse((this.one(`SELECT v FROM meta WHERE k='lib_restore'`) || {}).v || 'null');
    return json({ cfg, backfill, publish, unpublish, botcopy, index: idxDirty ? idx : null, idxIds, names: Object.fromEntries(SPECS.map(s => [s.id, s.name])), restore });
  }

  libDone(b) {
    const cfg = this.libCfg();
    let pubs = 0;
    for (const x of b.arch || []) this.run(`UPDATE learn SET arch=? WHERE id=?`, +x.arch, +x.id);
    for (const x of b.pub || []) { this.run(`UPDATE learn SET link=?, pub_req=0 WHERE id=?`, `https://t.me/${cfg.lib}/${+x.libmsg}`, +x.id); pubs++; }
    for (const id of b.unpub || []) this.run(`UPDATE learn SET link=url WHERE id=?`, +id);
    if (b.idx) { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_idx',?)`, JSON.stringify(b.idx)); this.run(`DELETE FROM meta WHERE k='lib_idx_dirty'`); }
    if (b.restored) { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_public',?)`, String(b.restored)); this.run(`DELETE FROM meta WHERE k IN ('lib_restore','lib_idx')`); this.ctx.waitUntil(this.notifyAdmins(`♻️ اكتملت استعادة المكتبة إلى @${b.restored}`)); }
    if (pubs || (b.unpub || []).length || (b.arch || []).length) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_idx_dirty','1')`);
    if ((b.arch || []).length) this.evAdd('lib_arch', '', b.arch.length);
    if (pubs) this.evAdd('lib_pub', '', pubs);
    return json({ ok: true });
  }

  libStats() {
    const n = (sql, ...a) => (this.one(sql, ...a) || {}).n || 0;
    return {
      total: n(`SELECT COUNT(*) n FROM learn WHERE ftype IS NOT NULL`), free: n(`SELECT COUNT(*) n FROM learn WHERE ftype IS NOT NULL AND rights='free'`),
      prot: n(`SELECT COUNT(*) n FROM learn WHERE ftype IS NOT NULL AND rights='prot'`), unk: n(`SELECT COUNT(*) n FROM learn WHERE ftype IS NOT NULL AND rights='unk'`),
      arch: n(`SELECT COUNT(*) n FROM learn WHERE arch>0`), pub: n(`SELECT COUNT(*) n FROM learn WHERE link LIKE ?`, `https://t.me/${this.libCfg().lib}/%`),
      bot: n(`SELECT COUNT(*) n FROM learn WHERE bot_fid IS NOT NULL`),
      chan: n(`SELECT COUNT(*) n FROM learn WHERE via='chan'`), srch: n(`SELECT COUNT(*) n FROM learn WHERE via='search'`),
    };
  }

  libSetRights(id, rights) {
    this.run(`UPDATE learn SET rights=?, pub_req=? WHERE id=?`, rights, rights === 'free' ? 1 : 0, +id);
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_idx_dirty','1'),('lib_regroup','1')`);
    return { ok: true };
  }

  /** مكتبة اختصاص مشترك البوت: الملفات المجانية المطابقة */
  libForSub(s, page, secId) {
    const sp = s.specs === 'all' ? null : String(s.specs || '').split(',').filter(Boolean);
    let rows = this.q(`SELECT id, title, specs, doctype, lang, fsize, link, bot_fid, sec FROM learn WHERE rights='free' AND hidden=0 AND nolib=0 AND (bot_fid IS NOT NULL OR gmsg>0 OR link LIKE ?) ORDER BY id DESC LIMIT 600`, `https://t.me/${this.libCfg().lib}/%`)
      .filter(r => (!sp || sp.some(x => String(r.specs || '').includes(',' + x + ','))) && !(r.sec && this.secMapOf(r.sec) === 'hide'));
    // 4.0: الأقسام الموجودة في نتائج المشترك (للتصفية)
    const cnt = {}; for (const r of rows) if (r.sec) cnt[r.sec] = (cnt[r.sec] || 0) + 1;
    const secs = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => ({ ...(this.one(`SELECT id, title FROM lib_secs WHERE key=?`, k) || {}), n })).filter(x => x.id);
    const total = rows.length;
    if (secId) { const k = (this.one(`SELECT key FROM lib_secs WHERE id=?`, +secId) || {}).key; rows = rows.filter(r => r.sec === k); }
    else rows.sort((a, b) => (a.sec ? 0 : 1) - (b.sec ? 0 : 1) || String(a.sec || '').localeCompare(String(b.sec || '')) || b.id - a.id);
    const names = Object.fromEntries(this.q(`SELECT key, title FROM lib_secs`).map(x => [x.key, x.title]));
    for (const r of rows) r.secTitle = r.sec ? names[r.sec] || '' : '';
    return { items: rows.slice(page * 8, page * 8 + 8), more: rows.length > page * 8 + 8, total, shown: rows.length, secs };
  }

  // ===== 3.5: اكتشاف قنوات التوظيف — حساب القراءة يبحث، الخادم يقيّم، الأدمن يقرر =====
  discKw() {
    const d = ['وظائف سوريا', 'فرص عمل سوريا', 'شواغر سوريا', 'وظائف دمشق', 'وظائف حلب', 'وظائف حمص', 'وظائف حماة', 'وظائف اللاذقية', 'وظائف طرطوس', 'وظائف دير الزور', 'وظائف الرقة', 'وظائف الحسكة', 'وظائف ادلب', 'وظائف درعا', 'وظائف السويداء', 'وظائف المنظمات سوريا', 'فرص عمل منظمات', 'مناقصات سوريا', 'توظيف سوريا', 'Syria jobs'];
    try { const k = JSON.parse((this.one(`SELECT v FROM meta WHERE k='disc_kw'`) || {}).v || 'null'); return Array.isArray(k) && k.length ? k : d; } catch (_) { return d; }
  }

  discKwLearn() {
    const EN = LEARN_EN || { admin: 'HR management', finance: 'accounting', logistics: 'supply chain logistics', meal: 'monitoring and evaluation MEAL', protection: 'case management protection', health: 'public health nutrition', wash: 'WASH water sanitation', livelihoods: 'agriculture livelihoods', education: 'teaching education', engineering: 'civil engineering', oil: 'petroleum engineering', it: 'programming', management: 'project management', media: 'translation journalism', legal: 'law', drivers: 'driving safety', sales: 'marketing sales', training: 'free courses' };
    const d = [];
    for (const s of SPECS) { const a = String(s.name).split(/\s+و|،/)[0].trim(); d.push(`دورات ${a}`, `كتب ${a}`); if (EN[s.id]) d.push(`${EN[s.id]} courses`, `${EN[s.id]} books pdf`); }
    d.push('دورات مجانية', 'منح تدريبية', 'free courses certificate');
    try { const k = JSON.parse((this.one(`SELECT v FROM meta WHERE k='disc_kw_learn'`) || {}).v || 'null'); return Array.isArray(k) && k.length ? k : d; } catch (_) { return d; }
  }

  discConfig() {
    const known = new Set();
    for (const s of this.q(`SELECT value, orig FROM sources`)) { for (const v of [s.value, s.orig]) { const m = String(v || '').match(/(?:t\.me\/(?:s\/)?|^@?)([A-Za-z][A-Za-z0-9_]{3,})/i); if (m) known.add(m[1].toLowerCase()); } }
    for (const d of this.q(`SELECT handle FROM disc`)) known.add(d.handle.toLowerCase());
    // المعرّفات المذكورة في إعلانات آخر 14 يوماً (مرتين على الأقل) ← مرشّحة
    const cnt = {};
    for (const r of this.q(`SELECT text FROM jobs WHERE created>? LIMIT 4000`, Date.now() - 14 * DAY)) {
      for (const m of String(r.text || '').matchAll(/(?:^|[^\w.@])@([A-Za-z][A-Za-z0-9_]{4,31})\b|t\.me\/([A-Za-z][A-Za-z0-9_]{4,31})/g)) {
        const h = (m[1] || m[2]).toLowerCase();
        if (!known.has(h) && !/bot$/.test(h)) cnt[h] = (cnt[h] || 0) + 1;
      }
    }
    const mentions = Object.entries(cnt).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([h]) => h);
    const ours = this.q(`SELECT value FROM sources WHERE kind='tg' AND enabled=1 ORDER BY total DESC LIMIT 12`).map(x => x.value);
    return { keywords: this.discKw(), learnKeywords: this.discKwLearn(), known: [...known], mentions, ours, requested: +((this.one(`SELECT v FROM meta WHERE k='disc_req'`) || {}).v || 0) };
  }

  /** يقيّم قنوات مرشّحة من نصوص آخر منشوراتها (المصنّف نفسه) ثم يحفظها ويبلغ الأدمنية */
  discReport(b) {
    const now = Date.now();
    let fresh = 0;
    for (const c of (b.cands || []).slice(0, 60)) {
      const handle = String(c.handle || '').replace(/^@/, '').slice(0, 40);
      if (!/^[A-Za-z][A-Za-z0-9_]{3,}$/.test(handle) || this.one(`SELECT 1 FROM disc WHERE lower(handle)=lower(?)`, handle)) continue;
      const posts = (c.posts || []).filter(p => p && p.text && String(p.text).length > 30).slice(0, 50);
      let jobs = 0, syr = 0, abroad = 0, fresh2 = 0, sample = '', lrn = 0, files = 0, arC = 0, enC = 0;
      for (const p0 of (c.posts || []).slice(0, 50)) if (p0 && p0.file) files++;
      for (const p of (c.posts || []).slice(0, 50)) {
        const t0 = String((p && p.text) || '') + ' ' + String((p && p.file) || '');
        const a1 = (t0.match(/[\u0600-\u06FF]/g) || []).length, l1 = (t0.match(/[A-Za-z]/g) || []).length;
        if (a1 > l1) arC++; else if (l1) enC++;
        if ((p && p.file) || learnInfo(t0, [])) lrn++;
      }
      for (const p of posts) {
        const t = String(p.text);
        const cl = classify(t, { now: new Date(), links: [] });
        const js = jobScore(t, cl, {});
        const isJ = (cl.isJob && js.verdict !== 'reject') || !!tenderInfo(t, cl);
        if (!isJ) continue;
        jobs++;
        const g = cl.govs || [];
        if (g.includes('abroad')) abroad++; else if (g.some(x => x !== 'unknown')) syr++;
        const { k1, k2 } = dupKeys(cl, t);
        if (!this.one(`SELECT 1 FROM jobs WHERE k1=? OR (?<>'' AND k2=?) LIMIT 1`, k1, k2, k2)) fresh2++;
        if (!sample) sample = (cl.title || t.slice(0, 80)).slice(0, 90);
      }
      const n = posts.length || 1;
      const dates = (c.posts || []).map(p => +(p && p.date) || 0).filter(Boolean).sort((a, b2) => b2 - a);
      const span = dates.length > 1 ? Math.max(1, (dates[0] - dates[dates.length - 1]) / (7 * DAY)) : 1;
      const perWeek = Math.round((dates.length / span) * 10) / 10;
      const jobPct = Math.round(100 * jobs / n), syrPct = jobs ? Math.round(100 * syr / jobs) : 0, newPct = jobs ? Math.round(100 * fresh2 / jobs) : 0;
      const recent = dates[0] && dates[0] > now - 14 * DAY ? 1 : 0;
      const nAll = Math.max(1, (c.posts || []).length), learnPct = Math.round(100 * lrn / nAll), arPct = arC + enC ? Math.round(100 * arC / (arC + enC)) : 0;
      const purpose = (learnPct >= 30 && learnPct > jobPct) || (/^🎓/.test(String(c.via || '')) && learnPct >= 20 && jobPct < 40) ? 'learn' : 'jobs';
      let score;
      if (purpose === 'learn') score = Math.round(learnPct * 0.6 + Math.min(files, 30) + Math.min(perWeek, 10) + (recent ? 0 : -20));
      else score = Math.round(jobPct * 0.4 + syrPct * 0.25 + newPct * 0.15 + Math.min(perWeek, 20) + (recent ? 0 : -30) - (abroad > syr ? 25 : 0));
      score = Math.max(0, Math.min(100, score));
      if (purpose === 'learn' && !sample) sample = String(((c.posts || []).find(p => p && p.file) || {}).file || ((c.posts || [])[0] || {}).text || '').slice(0, 90);
      this.run(`INSERT INTO disc(handle,title,subs,via,score,job_pct,syr_pct,new_pct,per_week,last_post,state,found,sample,kind,purpose,learn_pct,files,ar_pct) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?)`,
        handle, String(c.title || handle).slice(0, 80), +c.subs || 0, String(c.via || '').slice(0, 60), score, jobPct, syrPct, newPct, perWeek, dates[0] || 0, now, sample, c.group ? 'group' : 'channel', purpose, learnPct, files, arPct);
      if (score < 25) this.run(`UPDATE disc SET state=2, by='تلقائي: درجة منخفضة', decided=? WHERE handle=?`, now, handle);
      else fresh++;
      this.evAdd('disc_found');
    }
    if (b.done) {
      this.run(`DELETE FROM meta WHERE k='disc_req'`);
      const pend = (this.one(`SELECT COUNT(*) n FROM disc WHERE state=0`) || {}).n || 0;
      this.ctx.waitUntil(this.notifyAdmins(`📡 انتهى البحث عن قنوات جديدة: ${b.total || 0} قناة فُحصت، ${fresh} تستحق المراجعة.\n⏳ بانتظار قرارك: ${pend}`, pend ? [[{ text: '📋 راجعها الآن', callback_data: 'dl:0:0' }]] : null));
    }
    return json({ ok: true, fresh });
  }

  discDecide(handle, st, by) {
    const d = this.one(`SELECT * FROM disc WHERE lower(handle)=lower(?)`, handle);
    if (!d) return { ok: false, err: 'غير موجودة' };
    if (st === 1) {
      const r = this.one(`SELECT id FROM sources WHERE lower(value)=lower(?)`, d.handle);
      if (r) this.run(`UPDATE sources SET enabled=1, pending=0 WHERE id=?`, r.id);
      else this.run(`INSERT INTO sources(kind,value,name,added_by,orig,nkey,pending,enabled,created,purpose) VALUES('tg',?,?,?,?,?,0,1,?,?)`, d.handle, d.title || d.handle, 'اكتشاف:' + by, 'https://t.me/' + d.handle, 'tg:' + d.handle.toLowerCase(), Date.now(), d.purpose === 'learn' ? 'learn' : 'jobs');
      const s = this.one(`SELECT id FROM sources WHERE lower(value)=lower(?)`, d.handle);
      this.run(`UPDATE disc SET state=1, decided=?, by=?, source_id=? WHERE handle=?`, Date.now(), by, s ? s.id : null, d.handle);
      this.evAdd('disc_added');
    } else if (st === 3) {   // إيقاف قناة مضافة
      if (d.source_id) this.run(`UPDATE sources SET enabled=0 WHERE id=?`, d.source_id);
      this.run(`UPDATE disc SET state=2, decided=?, by=? WHERE handle=?`, Date.now(), by, d.handle);
    } else {
      if (st === 0 && d.source_id) this.run(`UPDATE sources SET enabled=0 WHERE id=?`, d.source_id);
      this.run(`UPDATE disc SET state=?, decided=?, by=? WHERE handle=?`, st, Date.now(), by, d.handle);
      if (st === 2) this.evAdd('disc_ignored');
    }
    return { ok: true };
  }

  discPu(pu) { return pu === 'learn' ? ` AND COALESCE(d.purpose,'jobs')='learn'` : pu === 'job' ? ` AND COALESCE(d.purpose,'jobs')<>'learn'` : ''; }
  discList(st, page, pu = 'all') {
    const rows = this.q(`SELECT d.*, s.name sname, (SELECT COUNT(*) FROM jobs j WHERE j.src=s.name AND j.created>d.decided) got FROM disc d LEFT JOIN sources s ON s.id=d.source_id
      WHERE d.state=?${this.discPu(pu)} ORDER BY ${st === 0 ? 'd.score DESC' : 'd.decided DESC'} LIMIT 11 OFFSET ?`, st, page * 10);
    return { items: rows.slice(0, 10), more: rows.length > 10 };
  }

  discCounts(pu = 'all') {
    const c = s => (this.one(`SELECT COUNT(*) n FROM disc d WHERE d.state=?${this.discPu(pu)}`, s) || {}).n || 0;
    return { pending: c(0), added: c(1), ignored: c(2) };
  }

  discLine(d) {
    const ago = d.last_post ? Math.max(0, Math.round((Date.now() - d.last_post) / DAY)) : null;
    return `${d.purpose === 'learn' ? '🎓 تعلّم' : '💼 وظائف'} — ${d.title} — @${d.handle}\nhttps://t.me/${d.handle}\n⭐ الدرجة: ${d.score}/100 • ${d.kind === 'group' ? 'مجموعة' : 'قناة'}${d.subs ? ' • 👥 ' + d.subs : ''}\n${d.purpose === 'learn' ? `🎓 تعلّم ${d.learn_pct}٪ • 📄 ${d.files} ملفاً • 🌐 عربي ${d.ar_pct}٪ • إنجليزي ${100 - (d.ar_pct || 0)}٪` : `💼 وظائف ${d.job_pct}٪ • 🇸🇾 سورية ${d.syr_pct}٪ • 🆕 جديد علينا ${d.new_pct}٪`}\n📈 ${d.per_week} منشور/أسبوع${ago != null ? ' • آخر منشور قبل ' + (ago ? ago + ' يوم' : 'اليوم') : ''}\n🔎 اكتُشفت عبر: ${d.via || '—'}${d.sample ? '\n📝 مثال: ' + d.sample : ''}${d.state === 1 ? `\n✅ أُضيفت — جلبت ${d.got || 0} فرصة منذ إضافتها` : ''}${d.state === 2 && d.by ? '\n🚫 ' + d.by : ''}`;
  }

  /** بحث فوري: يشغّل عملية GitHub إن وُجد GH_TOKEN، وإلا يُسجَّل الطلب لجولة حساب القراءة التالية */
  // ===== 4.0: أقسام بوتات المكتبات =====
  /** «افتح البوت ← اضغط: الحماية ← إدارة الحالة ← الصفحة 2» → {path:'الحماية ← إدارة الحالة', key, top} */
  secOf(howto, bot) {
    const m = String(howto || '').match(/اضغط:\s*(.+)$/);
    if (!m) return null;
    const GEN = /^(القايمه الرييسيه|القايمه|الرييسيه|الصفحه الرييسيه|رجوع|العوده|التالي|السابق|المزيد|الصفحه \d+|المكتبه|start|menu|main menu|home|back|next|more)$/i;
    const parts = m[1].split('←').map(x => x.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})]+$/gu, '').trim()).filter(x => x && !GEN.test(norm(x)));
    if (!parts.length) return null;
    const top = parts[0].slice(0, 60);
    const key = norm(top).replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!key) return null;
    const exists = this.one(`SELECT id FROM lib_secs WHERE key=?`, key);
    if (!exists) {
      // ربط تلقائي إن طابق اسم القسم اختصاصاً واحداً بوضوح
      const hits = SPECS.filter(sp => sp.re.test(' ' + key + ' ')).map(sp => sp.id);
      this.run(`INSERT OR IGNORE INTO lib_secs(key,title,bot,n,auto,created) VALUES(?,?,?,0,?,?)`, key, top, String(bot || '').slice(0, 60), hits.length === 1 ? hits[0] : null, Date.now());
    }
    this.run(`UPDATE lib_secs SET n=n+1 WHERE key=?`, key);
    return { path: parts.slice(0, 4).join(' ← ').slice(0, 160), key, top };
  }
  /** مرة واحدة على دفعات: استخراج القسم من howto للملفات القديمة */
  secBackfill() {
    if ((this.one(`SELECT v FROM meta WHERE k='sec_bf'`) || {}).v === 'done') return;
    const last = +((this.one(`SELECT v FROM meta WHERE k='sec_bf'`) || {}).v || 0);
    const rows = this.q(`SELECT id, howto, provider FROM learn WHERE id>? AND howto IS NOT NULL ORDER BY id LIMIT 400`, last);
    for (const r of rows) { const sc = this.secOf(r.howto, r.provider); if (sc) { this.run(`UPDATE learn SET section=?, sec=? WHERE id=?`, sc.path, sc.key, r.id); const sm = this.secSpec(sc.key); if (sm) this.run(`UPDATE learn SET specs=? WHERE id=?`, ',' + sm + ',', r.id); } }
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('sec_bf',?)`, rows.length < 400 ? 'done' : String(rows[rows.length - 1].id));
    if (rows.length < 400) this.ctx.waitUntil(this.secAsk());
  }
  /** يسأل الأدمن مرة واحدة عن الأقسام غير الواضحة (الأكثر ملفات أولاً) */
  async secAsk() {
    const n = (this.one(`SELECT COUNT(*) n FROM lib_secs WHERE map IS NULL AND auto IS NULL AND asked=0 AND n>=3`) || {}).n || 0;
    if (!n) return;
    this.run(`UPDATE lib_secs SET asked=1 WHERE map IS NULL AND auto IS NULL AND asked=0 AND n>=3`);
    return this.notifyAdmins(`📁 ${n} قسماً جديداً من بوتات المكتبات يحتاج ربطاً باختصاص (أو يبقى قسماً مستقلاً).\nافتح: 🛠 لوحة التحكم ← 📚 المكتبة ← 📁 أقسام المكتبة`);
  }
  /* ======================= 4.2.2: أقسام المكتبة اليدوية ======================= */
  /** الأقسام التي أضافها الأدمن بيده (all = مع المخفية من الأزرار) */
  manSecs(all) { return this.q(`SELECT id, key, title, n, kbh, kord FROM lib_secs WHERE man=1 ${all ? '' : 'AND kbh=0'} AND COALESCE(map,'own')<>'hide' ORDER BY kord DESC, n DESC, id`); }
  libUse() { try { return JSON.parse((this.one(`SELECT v FROM meta WHERE k='lib_use'`) || {}).v || '{}') || {}; } catch (_) { return {}; } }
  libUseAdd(k) { const u = this.libUse(); u[k] = (u[k] || 0) + 1; this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_use',?)`, JSON.stringify(u)); }
  /** تطبيع اسم قسم للمقارنة: بلا «ال» وبلا «و» العطف وبلا رموز */
  secNorm(t) { return norm(String(t || '')).replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).map(w => w.replace(/^و(?=\S{3,})/, '').replace(/^ال(?=\S{3,})/, '')).filter(w => w.length > 1).join(' '); }
  /** أقرب قسم موجود لاسم جديد (اختصاص أساسي أو قسم يدوي) ← null إن لم يوجد قريب */
  secSimilar(name) {
    const a = this.secNorm(name); if (!a) return null;
    const at = new Set(a.split(' '));
    const cand = [...SPECS.map(sp => ({ t: 'p', id: sp.id, title: String(LABELS.specs[sp.id] || sp.id) })), ...this.manSecs(true).map(x => ({ t: 'c', id: x.id, title: x.title }))];
    let best = null, bs = 0;
    for (const c of cand) {
      const b = this.secNorm(c.title); if (!b) continue;
      const bt = b.split(' ');
      let v = a === b ? 1 : 0;
      if (!v) { const hit = bt.filter(w => at.has(w)).length; v = hit ? hit / Math.min(at.size, bt.length) : 0; }
      if (v > bs) { bs = v; best = c; }
    }
    return bs >= 0.99 || (bs >= 0.6 && at.size <= 3) ? best : null;
  }
  /** ينشئ قسماً يدوياً ويعيد رقمه */
  manSecAdd(name) {
    const key = 'man_' + Date.now().toString(36);
    this.run(`INSERT INTO lib_secs(key,title,bot,n,map,man,created) VALUES(?,?,?,0,'own',1,?)`, key, String(name).slice(0, 40), '✍️ يدوي', Date.now());
    this.evAdd('lib_sec_new');
    return (this.one(`SELECT id FROM lib_secs WHERE key=?`, key) || {}).id;
  }
  /** يضع ملفاً في قسم يدوي */
  manSecPut(fileId, secId) {
    const sc = this.one(`SELECT key, title FROM lib_secs WHERE id=? AND man=1`, secId); if (!sc) return null;
    this.run(`UPDATE learn SET sec=? WHERE id=?`, sc.key, fileId);
    this.run(`UPDATE lib_secs SET n=n+1 WHERE id=?`, secId);
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_regroup','1')`);
    this.libUseAdd('c:' + secId); this.evAdd('misc_fix');
    return sc.title;
  }
  /** أزرار تصنيف ملف: الاختصاصات + الأقسام اليدوية، المقترح ⭐ أولاً، وبعد 18 زراً «⋯ المزيد» */
  libKb(id, title, all) {
    const tn = norm(String(title || ''));
    const sug = new Set(titleSpecs(tn)); if (!sug.size) bodySpecs(tn).forEach(x => sug.add(x));
    const mans = this.manSecs(false), use = this.libUse(), tt = new Set(this.secNorm(title).split(' ').filter(w => w.length > 2));
    const opts = [
      ...SPECS.map((sp, i) => ({ cb: `lu:m:${id}:${sp.id}`, t: String(LABELS.specs[sp.id] || sp.id).split(/\s+و|،/)[0].slice(0, 18), s: sug.has(sp.id), u: use['p:' + sp.id] || 0, i })),
      ...mans.map((x, i) => ({ cb: `lu:s:${id}:${x.id}`, t: '📁 ' + String(x.title).slice(0, 16), s: this.secNorm(x.title).split(' ').some(w => w.length > 2 && tt.has(w)), u: (use['c:' + x.id] || 0) + x.kord * 1e6, i: 100 + i }))];
    const MAX = 18, many = opts.length > MAX;
    opts.sort((a, b) => (b.s - a.s) || (many ? (b.u - a.u) : 0) || (a.i - b.i));
    const show = many && !all ? opts.slice(0, MAX - 1) : opts;
    const a = show.map(o => ({ text: (o.s ? '⭐ ' : '') + o.t, callback_data: o.cb }));
    if (many && !all) a.push({ text: `⋯ المزيد (${opts.length - show.length})`, callback_data: `lu:more:${id}` });
    const ik = []; for (let i = 0; i < a.length; i += 3) ik.push(a.slice(i, i + 3));
    ik.push([{ text: '➕ قسم جديد', callback_data: `lu:new:${id}` }, { text: '🗑 إخفاء', callback_data: 'lu:h:' + id }]);
    return ik;
  }
  secPending() { return (this.one(`SELECT COUNT(*) n FROM lib_secs WHERE map IS NULL AND auto IS NULL`) || {}).n || 0; }
  miscCount() { return (this.one(`SELECT COUNT(*) n FROM learn INDEXED BY learn_gq WHERE rights='free' AND hidden=0 AND arch>0 AND nolib=0 AND sec IS NULL AND (specs IS NULL OR specs IN ('', ',', ',other,'))`) || {}).n || 0; }
  secMapLabel(m) { return m === 'own' ? '📁 مستقل' : m === 'hide' ? '🗑 مخفي' : String(LABELS.specs[m] || m); }
  secMapOf(key) {
    const r = this.one(`SELECT map, auto FROM lib_secs WHERE key=?`, key);
    return r ? (r.map || r.auto || 'own') : 'own';
  }
  /** اختصاص القسم (إن رُبط باختصاص) */
  secSpec(key) { const m = this.secMapOf(key); return m && !['own', 'hide'].includes(m) ? m : null; }
  /** موضوع المجموعة لملف: P:اختصاص، S:قسم مستقل، X:misc متفرقات؛ null = لا يُنشر */
  topicFor(r) {
    if (r.nolib) return null;
    if (r.sec) {
      const m = this.secMapOf(r.sec);
      if (m === 'hide') return null;
      if (m === 'own') return 'S:' + r.sec;
      return 'P:' + m;
    }
    const sp = String(r.specs || '').split(',').filter(x => x && x !== 'other')[0];
    return sp ? 'P:' + sp : 'X:misc';
  }
  topicTitle(key) {
    const SI = { engineering: '🏗', oil: '🛢', meal: '📊', admin: '🗂', hr: '👥', finance: '💰', logistics: '🚚', protection: '🛡', health: '🩺', wash: '💧', livelihoods: '🌾', education: '📚', it: '💻', media: '📣', legal: '⚖️', drivers: '🚗', sales: '🛒', management: '📋', training: '🎓' };
    if (key === 'X:misc') return '📂 متفرقات';
    if (key.startsWith('P:')) { const id = key.slice(2); return `${SI[id] || '📁'} ${String(LABELS.specs[id] || id).slice(0, 120)}`; }
    const t = (this.one(`SELECT title FROM lib_secs WHERE key=?`, key.slice(2)) || {}).title || key.slice(2);
    return ('📁 ' + t).slice(0, 128);
  }
  /** 4.0.1: التركيز على ملفات بوتات المكتبات أولاً (القنوات والبحث التلقائي متوقفان) */
  /** 4.2.7: إيقاف جلب المكتبة التلقائي (البوتات، القنوات، البحث)؛ الموجود يبقى ويُبحث فيه، وبحث الأدمن اليدوي يعمل */
  libPaused() { return (this.one(`SELECT v FROM meta WHERE k='lib_paused'`) || {}).v !== '0'; }
  libFocus() { return (this.one(`SELECT v FROM meta WHERE k='lib_focus'`) || {}).v !== '0'; }
  focusBots() { return this.q(`SELECT name, value FROM sources WHERE kind='tgbot' AND enabled=1`).flatMap(r => [r.name, r.value]).filter(Boolean); }
  libGroup() { return (this.one(`SELECT v FROM meta WHERE k='lib_group'`) || {}).v || 'wazifati_library'; }
  /** ينشئ موضوع المجموعة إن لم يوجد (Bot API) ويعيد رقمه */
  async topicThread(key, noBot) {
    const g = this.libGroup();
    const t = this.one(`SELECT thread FROM lib_topics WHERE key=? AND chat=?`, key, g);
    if (t && t.thread) return t.thread;
    if (noBot) return 0;
    const colors = [7322096, 16766590, 13338331, 9367192, 16749490, 16478047];
    const r = await this.tgApi('createForumTopic', { chat_id: '@' + g, name: this.topicTitle(key), icon_color: colors[Math.abs([...key].reduce((a, c) => a + c.charCodeAt(0), 0)) % colors.length] });
    if (!r.ok) {
      const e = String(r.description || '');
      if ((this.one(`SELECT v FROM meta WHERE k='lib_group_err'`) || {}).v !== e) { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_group_err',?)`, e); this.ctx.waitUntil(this.notifyAdmins(`⚠️ تعذّر إنشاء موضوع في مكتبة وظيفتي (@${g}): ${e}\nتأكد أن البوت مشرف فيها بصلاحية «إدارة المواضيع»، وأن «المواضيع» مفعّلة.`)); }
      return 0;
    }
    this.run(`INSERT OR REPLACE INTO lib_topics(key,title,thread,chat,n,dirty,created) VALUES(?,?,?,?,0,1,?)`, key, this.topicTitle(key), r.result.message_thread_id, g, Date.now());
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_home_dirty','1')`);
    this.evAdd('lib_topic');
    return r.result.message_thread_id;
  }
  /** مهام النقل/النشر في مجموعة المكتبة لحساب القراءة (150 في الجولة) */
  async libGroupTasks() {
    const g = this.libGroup(), out = [], drop0 = [];
    // الإعداد لمرة واحدة: الأعضاء للقراءة فقط
    if ((this.one(`SELECT v FROM meta WHERE k='lib_group_setup'`) || {}).v !== g) {
      const r = await this.tgApi('setChatPermissions', { chat_id: '@' + g, permissions: { can_send_messages: false, can_send_audios: false, can_send_documents: false, can_send_photos: false, can_send_videos: false, can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false, can_send_other_messages: false, can_add_web_page_previews: false, can_change_info: false, can_invite_users: true, can_pin_messages: false, can_manage_topics: false }, use_independent_chat_permissions: true });
      if (r.ok) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_group_setup',?)`, g);
    }
    // القراءات: الجديد فقط (فهرس جزئي صغير)، والمسح الكامل فقط بعد تغيير ربط قسم/ملف
    const bots = this.focusBots(), ph = bots.map(() => '?').join(',') || "''";
    // ملفات بوتات المكتبات «غير المعروفة» تُعامل مجانية (البوت ينشرها للعموم)؛ مرة كل 3 ساعات
    if (bots.length && !this.libPaused() && Date.now() - +((this.one(`SELECT v FROM meta WHERE k='lib_bot_unk'`) || {}).v || 0) > 12 * 3600e3) {
      this.run(`UPDATE learn INDEXED BY learn_unk SET rights='free' WHERE rights='unk' AND arch>0 AND ftype IS NOT NULL AND hidden=0 AND provider IN (${ph})`, ...bots);
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_bot_unk',?)`, String(Date.now()));
    }
    const full = (this.one(`SELECT v FROM meta WHERE k='lib_regroup'`) || {}).v === '1';
    const cols = `id, title, specs, doctype, lang, rights, publisher, fsize, arch, sec, section, gmsg, gtopic, nolib`;
    // 4.2.3: إن لم تجد الجولة السابقة عملاً (لا نشر ولا حذف ولا وصف) نتوقف عن مسح الملفات 20 دقيقة (كانت تقرأ حتى 400 صف في كل استدعاء)
    let idle = null; if (!full) { try { idle = JSON.parse((this.one(`SELECT v FROM meta WHERE k='lib_gq_idle'`) || {}).v || 'null'); } catch (_) { /* */ } if (idle && Date.now() - idle.at >= (this.libPaused() ? 180 : 20) * 60e3) idle = null; }
    const rows = idle ? [] : full ? this.q(`SELECT ${cols} FROM learn INDEXED BY learn_gq WHERE rights='free' AND hidden=0 AND arch>0 AND nolib=0 ORDER BY id LIMIT 5000`)
      : this.q(`SELECT ${cols} FROM learn INDEXED BY learn_gn WHERE rights='free' AND hidden=0 AND arch>0 AND nolib=0 AND gmsg IS NULL ORDER BY (provider IN (${ph})) DESC, id LIMIT 400`, ...bots);
    if (full) this.run(`DELETE FROM meta WHERE k='lib_regroup'`);
    // إن تعذّر على البوت إنشاء موضوع، يُنشئه حساب القراءة (need) ثم يُعاد الطلب
    const need = new Map(); let botFail = false;
    for (const r of rows) {
      if (out.length >= 150) break;
      const tk = this.topicFor(r);
      if (!tk) { if (r.gmsg) drop0.push({ id: r.id, gmsg: r.gmsg }); continue; }
      if (r.gmsg && r.gtopic === tk) continue;
      const th = await this.topicThread(tk, botFail);
      if (!th) { botFail = true; if (need.size < 30) need.set(tk, this.topicTitle(tk)); continue; }
      out.push({ id: r.id, arch: r.arch, thread: th, topic: tk, old: r.gmsg || 0, caption: this.libCaption(r) });
    }
    // ما يجب حذفه من المجموعة: صار محمياً/محجوباً/مخفياً
    const drop = [...drop0.slice(0, 100), ...(full || (this.one(`SELECT v FROM meta WHERE k='lib_dropchk'`) || {}).v !== this.dayDm() ? (this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_dropchk',?)`, this.dayDm()), this.q(`SELECT id, gmsg FROM learn INDEXED BY learn_gm WHERE gmsg>0 AND (rights<>'free' OR hidden<>0 OR nolib=1) LIMIT 100`)) : [])];
    // 4.1: ملفات عدّلها المشرف من البوت: وصف جديد، أو نقل لموضوع آخر، أو حذف من المجموعة
    const recap = [];
    for (const r of (idle ? [] : this.q(`SELECT ${cols}, hidden FROM learn INDEXED BY learn_recap WHERE recap=1 LIMIT 40`))) {
      if (!r.gmsg) { this.run(`UPDATE learn SET recap=0 WHERE id=?`, r.id); continue; }
      const tk = r.rights === 'free' && !r.hidden && r.arch > 0 ? this.topicFor(r) : null;
      if (!tk) { if (!drop.some(x => x.id === r.id)) drop.push({ id: r.id, gmsg: r.gmsg }); continue; }
      if (tk !== r.gtopic) { const th = await this.topicThread(tk, botFail); if (th) out.push({ id: r.id, arch: r.arch, thread: th, topic: tk, old: r.gmsg, caption: this.libCaption(r) }); continue; }
      recap.push({ id: r.id, gmsg: r.gmsg, caption: this.libCaption(r) });
    }
    const hide = (this.one(`SELECT v FROM meta WHERE k='lib_group_hidden'`) || {}).v !== g && +((this.one(`SELECT v FROM meta WHERE k='lib_group_hide_try'`) || {}).v || 0) < Date.now() - DAY;
    // 4.0.14: العدد المتبقي: من الصفوف المقروءة إن كانت أقل من الحد، وإلا عدّ مخزّن يُحدَّث كل 6 ساعات
    let left;
    if (idle) left = idle.left;
    else if (!full && rows.length < 400) left = rows.length;
    else { const lc = JSON.parse((this.one(`SELECT v FROM meta WHERE k='lib_left'`) || {}).v || '{}'); if (Date.now() - (lc.at || 0) < 6 * 3600e3) left = lc.n; else { left = (this.one(`SELECT COUNT(*) n FROM learn INDEXED BY learn_gn WHERE rights='free' AND hidden=0 AND arch>0 AND nolib=0 AND gmsg IS NULL`) || {}).n || 0; this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_left',?)`, JSON.stringify({ n: left, at: Date.now() })); } }
    if (!idle && !full && !out.length && !drop.length && !recap.length && !need.size && !botFail) { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_gq_idle',?)`, JSON.stringify({ at: Date.now(), left })); this.evAdd('lib_idle', 'set'); }
    else if (idle) this.evAdd('lib_idle', 'skip');
    else if (out.length || drop.length || recap.length) this.run(`DELETE FROM meta WHERE k='lib_gq_idle'`);
    return { group: g, post: out, drop, recap, hide: hide ? 1 : 0, left, focus: this.libFocus() ? 1 : 0, need: [...need].map(([key, title]) => ({ key, title })), err: botFail ? (this.one(`SELECT v FROM meta WHERE k='lib_group_err'`) || {}).v || '' : '' };
  }
  async libGroupDone(b) {
    const g = this.libGroup();
    let n = 0;
    for (const x of b.topics || []) if (x.key && +x.thread) { this.run(`INSERT OR REPLACE INTO lib_topics(key,title,thread,chat,n,dirty,created) VALUES(?,?,?,?,0,1,?)`, String(x.key), this.topicTitle(String(x.key)), +x.thread, g, Date.now()); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_home_dirty','1')`); this.evAdd('lib_topic', 'rdr'); }
    if ((b.topics || []).length) return json({ ok: true });
    for (const x of b.posted || []) {
      this.run(`UPDATE learn SET gmsg=?, gtopic=?, link=?, recap=0 WHERE id=?`, +x.gmsg, String(x.topic), `https://t.me/${g}/${+x.gmsg}`, +x.id);
      this.run(`UPDATE lib_topics SET dirty=1 WHERE key=?`, String(x.topic)); n++;
    }
    for (const id of b.dropped || []) this.run(`UPDATE learn SET gmsg=NULL, gtopic=NULL, link=url, recap=0 WHERE id=?`, +id);
    for (const id of b.recapped || []) this.run(`UPDATE learn SET recap=0 WHERE id=?`, +id);
    if ((b.recapped || []).length) this.evAdd('lib_recap', '', b.recapped.length);
    if (b.hidden === 1) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_group_hidden',?)`, g);
    if (b.hidden === 0) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_group_hide_try',?)`, String(Date.now()));
    if (n) this.evAdd('lib_group', '', n);
    if (n || (b.dropped || []).length) this.ctx.waitUntil(this.libIndexes());
    return json({ ok: true });
  }
  /** فهرس مثبّت في كل موضوع + «ابدأ من هنا» في العام (5 مواضيع في كل مرة) */
  async libIndexes() {
    const g = this.libGroup(), esc = x => String(x || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    for (const t of this.q(`SELECT * FROM lib_topics WHERE chat=? AND dirty=1 LIMIT 5`, g)) {
      const files = this.q(`SELECT title, gmsg, section FROM learn WHERE gtopic=? AND gmsg>0 ORDER BY id DESC LIMIT 45`, t.key);
      const total = (this.one(`SELECT COUNT(*) n FROM learn WHERE gtopic=? AND gmsg>0`, t.key) || {}).n || 0;
      const txt = `📑 <b>فهرس ${esc(t.title)}</b> — ${total} ملفاً\n\n` + files.map(f => `• <a href="https://t.me/${g}/${f.gmsg}">${esc(String(f.title).slice(0, 60))}</a>`).join('\n') + (total > 45 ? `\n\n…وأقدم منها في الموضوع نفسه` : '');
      let ok = false;
      if (t.idx_msg) ok = (await this.tgApi('editMessageText', { chat_id: '@' + g, message_id: t.idx_msg, text: txt.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true })).ok;
      if (!ok) {
        const r = await this.tgApi('sendMessage', { chat_id: '@' + g, message_thread_id: t.thread, text: txt.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, disable_notification: true });
        if (r.ok) { this.run(`UPDATE lib_topics SET idx_msg=? WHERE key=?`, r.result.message_id, t.key); await this.tgApi('pinChatMessage', { chat_id: '@' + g, message_id: r.result.message_id, disable_notification: true }); }
      }
      this.run(`UPDATE lib_topics SET dirty=0, n=? WHERE key=?`, total, t.key);
    }
    if ((this.one(`SELECT v FROM meta WHERE k='lib_home_dirty'`) || {}).v === '1') {
      const tops = this.q(`SELECT key, title, thread, n FROM lib_topics WHERE chat=? ORDER BY (key='X:misc'), title`, g);
      const bot = this.botUser();
      const txt = `📚 <b>مكتبة وظيفتي</b> — ابدأ من هنا\nكتب وأدلة ونماذج مجانية مرتّبة حسب الاختصاص، تتجدد تلقائياً.\n\n` + tops.map(t => `<a href="https://t.me/${g}/${t.thread}">${esc(t.title)}</a> (${t.n || 0})`).join('\n') +
        `\n\n🔔 فرص عمل اختصاصك تصلك في الخاص: @${bot}\n📲 تطبيق وظيفتي: ${SITE}/download?from=lib`;
      const hm = +((this.one(`SELECT v FROM meta WHERE k='lib_home_msg'`) || {}).v || 0);
      let ok = false;
      if (hm) ok = (await this.tgApi('editMessageText', { chat_id: '@' + g, message_id: hm, text: txt.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true })).ok;
      if (!ok) { const r = await this.tgApi('sendMessage', { chat_id: '@' + g, text: txt.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, disable_notification: true }); if (r.ok) { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_home_msg',?)`, String(r.result.message_id)); await this.tgApi('pinChatMessage', { chat_id: '@' + g, message_id: r.result.message_id, disable_notification: true }); } }
      this.run(`DELETE FROM meta WHERE k='lib_home_dirty'`);
    }
    // بعد اكتمال النقل: رسالة في القناة القديمة توجّه للمكتبة الجديدة (مرة واحدة)
    const left = (this.one(`SELECT COUNT(*) n FROM learn INDEXED BY learn_gn WHERE rights='free' AND hidden=0 AND arch>0 AND nolib=0 AND gmsg IS NULL`) || {}).n || 0;
    if (!left && (this.one(`SELECT v FROM meta WHERE k='lib_moved'`) || {}).v !== g && (this.one(`SELECT COUNT(*) n FROM learn WHERE gmsg>0`) || {}).n > 0) {
      const old = this.libCfg().lib;
      const r = await this.tgApi('sendMessage', { chat_id: '@' + old, text: `📚 انتقلت مكتبة وظيفتي إلى مجموعة مرتّبة بالأقسام (كل اختصاص في موضوع مستقل):\nhttps://t.me/${g}\n\nالملفات هنا تبقى متاحة، والجديد يُنشر هناك فقط.`, disable_web_page_preview: true });
      if (r.ok) await this.tgApi('pinChatMessage', { chat_id: '@' + old, message_id: r.result.message_id });
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_moved',?)`, g);
      this.ctx.waitUntil(this.notifyAdmins(`✅ اكتمل نقل المكتبة إلى @${g}، وثُبّتت رسالة التوجيه في @${old}.`));
    }
  }

  // ===== 4.0: مستودع المصادر =====
  srcEval() {
    const by = k => Object.fromEntries(this.evBy(k, 30).map(x => [x.v, x.n]));
    const ad = by('src_added'), du = by('src_dup'), nj = by('src_notjob'), bl = by('src_blocked'), rj = by('src_rej'), fl = by('src_flag'), sh = by('src_short'), le = by('src_learn'), pr = by('probe_added');
    const first = (this.one(`SELECT MIN(day) d FROM ev WHERE k='src_added'`) || {}).d;
    const dataDays = first ? Math.round((Date.parse(this.dayDm(0)) - Date.parse(first)) / DAY) : 0;
    const lastAdd = Object.fromEntries(this.q(`SELECT v, MAX(day) d FROM ev WHERE k IN ('src_added','src_learn') AND day>? GROUP BY v`, this.dayDm(60)).map(x => [x.v, x.d]));
    const discIds = new Set(this.q(`SELECT source_id FROM disc WHERE source_id IS NOT NULL`).map(x => String(x.source_id)));
    const files = Object.fromEntries(this.q(`SELECT src, COUNT(*) n, SUM(rights='free') f FROM learn WHERE created>? AND ftype IS NOT NULL GROUP BY src`, Date.now() - 30 * DAY).map(x => [x.src, x]));
    const out = [];
    for (const r of this.q(`SELECT id, kind, value, name, enabled, trust, tn, tier, repo, relok, keep_until, purpose, created FROM sources WHERE pending=0 AND kind<>'tgbot'`)) {
      const k = String(r.id), a = ad[k] || 0, d = du[k] || 0, bad = (nj[k] || 0) + (bl[k] || 0) + 3 * ((rj[k] || 0) + (fl[k] || 0)) + (sh[k] || 0);
      const ingested = a + d + (nj[k] || 0) + (bl[k] || 0) + (sh[k] || 0) + (le[k] || 0);
      const manual = !discIds.has(k) || r.relok;
      const need = manual ? 60 : 14;
      const f = files[r.name] || { n: 0, f: 0 };
      let cat = 'good', why = '';
      const learn = r.purpose === 'learn';
      const useful = learn ? (le[k] || 0) + f.n : a;
      if (r.repo) cat = pr[k] ? 'revive' : 'repo';
      else if (dataDays < need || (r.keep_until || 0) > Date.now()) cat = 'new';
      else if (!ingested && !f.n) { cat = 'idle'; why = 'لم ينشر شيئاً منذ 30 يوماً'; }
      else if (!learn && ingested >= 10 && d / Math.max(1, a + d) >= 0.9) { cat = 'relay'; why = `${Math.round(100 * d / Math.max(1, a + d))}% من منشوراته مكررة من مصادر أخرى`; }
      else if (!useful) { cat = 'useless'; why = `${ingested} منشور بلا ${learn ? 'ملف أو مادة' : 'فرصة'} مفيدة`; }
      else if (!learn && ingested >= 10 && d / Math.max(1, a + d) >= 0.9) { cat = 'relay'; why = `${Math.round(100 * d / (a + d))}% من منشوراته مكررة من مصادر أخرى`; }
      else if (r.trust != null && r.tn >= 20 && r.trust < 0.3) { cat = 'useless'; why = `ثقته ${Math.round(r.trust * 100)}%`; }
      else if (useful < 4) { cat = 'weak'; why = `${useful} ${learn ? 'ملف' : 'فرصة'} مفيدة في 30 يوماً`; }
      else if (useful >= 30 && (r.trust == null || r.trust >= 0.7)) cat = 'top';
      out.push({ ...r, cat, why, a, d, ingested, useful, last: lastAdd[k] || '', files: f.n, free: f.f || 0 });
    }
    return { list: out, dataDays };
  }
  /** 4.0.10: المصادر الصامتة (لا منشور خلال 14 يوماً) ← المستودع تلقائياً، مرة يومياً */
  srcAutoZero(force) {
    const day = this.dayDm(0);
    if (!force && (this.one(`SELECT v FROM meta WHERE k='src_zero_day'`) || {}).v === day) return [];
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('src_zero_day',?)`, day);
    const now = Date.now();
    const active = new Set(this.q(`SELECT DISTINCT v FROM ev WHERE k IN ('src_added','src_dup','src_notjob','src_short','src_expired','src_learn','src_held','src_blocked') AND day>?`, this.dayDm(30)).map(x => String(x.v)));
    const moved = [];
    for (const r of this.q(`SELECT id, kind, value, name, purpose, added_by, created, total, learn_total, last_count, last_try, last_ok, last_err, keep_until FROM sources WHERE enabled=1 AND COALESCE(repo,0)=0 AND pending=0 AND kind NOT IN ('tgbot','manual')`)) {
      if (/job\.sy/i.test(r.value || '') || (r.keep_until || 0) > now || !r.last_try) continue;
      const old = r.added_by === 'seed' || !r.created || r.created < now - 14 * DAY;
      if (!old || r.total > 0 || (r.learn_total || 0) > 0 || (r.last_count || 0) > 0 || active.has(String(r.id))) continue;
      this.srcToRepo(r.id, '💤 لم يعطِ أي منشور' + (r.last_err ? ' — آخر خطأ: ' + String(r.last_err).slice(0, 60) : ''));
      moved.push(r.name || r.value);
    }
    if (moved.length) { this.evAdd('repo_auto', '', moved.length); this.ctx.waitUntil(this.notifyAdmins(`🗄 نُقل ${moved.length} مصدراً صامتاً (بلا أي منشور) إلى المستودع تلقائياً:\n` + moved.slice(0, 30).map(x => '• ' + String(x).slice(0, 50)).join('\n') + (moved.length > 30 ? `\n…و${moved.length - 30} غيرها` : '') + `\n\nلإعادة أي منها: 🛠 لوحة التحكم ← 📡 المصادر ← 🗄 مستودع المصادر ← المستودع`)); }
    return moved;
  }
  /** بطاقة أداء مصدر (للبحث في البوت والتطبيق) */
  srcPerf(ids) {
    const E = this.srcEval(), map = Object.fromEntries(E.list.map(r => [r.id, r]));
    const by = k => Object.fromEntries(this.evBy(k, 30).map(x => [x.v, x.n]));
    const nj = by('src_notjob'), ex = by('src_expired'), le = by('src_learn');
    return ids.map(id => {
      const s = this.one(`SELECT id, kind, value, name, enabled, repo, repo_why, tier, trust, tn, total, learn_total, last_ok, last_err, last_count, purpose, keep_until FROM sources WHERE id=?`, +id);
      if (!s) return null;
      const e = map[s.id] || {}, k = String(s.id);
      return { ...s, cat: s.repo ? 'repo' : e.cat || 'new', catName: this.srcCatName(s.repo ? 'repo' : e.cat || 'new'), why: s.repo ? s.repo_why : e.why || '', added30: e.a || 0, dup30: e.d || 0, notjob30: nj[k] || 0, expired30: ex[k] || 0, learn30: le[k] || 0, ingested30: e.ingested || 0, useful30: e.useful || 0, files30: e.files || 0, dataDays: E.dataDays };
    }).filter(Boolean);
  }
  srcPerfText(r) {
    const ago = t => t ? new Date(t + 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '—';
    return `${{ tg: '✈️', tgp: '🔒', tgc: '🔒', rss: '📰', reliefweb: '🌐', site: '🌐' }[r.kind] || '📡'} ${String(r.name || r.value).slice(0, 60)}\n${String(r.value).slice(0, 80)}\n\n${r.catName}${r.why ? ' — ' + r.why : ''}${r.tier === 'daily' ? ' • 📉 مرة يومياً' : ''}\n\n` +
      `آخر 30 يوماً: ${r.ingested30} منشور ← ✅ ${r.added30} فرصة • 🔁 ${r.dup30} مكرر • 🚫 ${r.notjob30} ليس وظيفة • ⏳ ${r.expired30} منتهٍ` + (r.learn30 || r.files30 ? `\n📚 ملفات/دورات: ${r.learn30 + r.files30}` : '') +
      `\nالمجموع منذ إضافته: ${r.total || 0} فرصة${r.learn_total ? ' • ' + r.learn_total + ' دورة' : ''}\n🛡 الثقة: ${r.trust != null ? Math.round(r.trust * 100) + '% (' + r.tn + ')' : '—'}\n✅ آخر جلب ناجح: ${ago(r.last_ok)}${r.last_err ? '\n❌ آخر خطأ: ' + String(r.last_err).slice(0, 100) : ''}` + (r.dataDays < 14 ? `\n\nℹ️ البيانات تغطي ${r.dataDays} يوماً فقط` : '');
  }
  srcKb(r) {
    return r.repo ? [[{ text: '↩ أعِده للجلب', callback_data: 'sr:o:' + r.id }]]
      : [[{ text: '🗄 إلى المستودع', callback_data: 'sr:a:' + r.id }, { text: '✅ أبقِه', callback_data: 'sr:k:' + r.id }, { text: '📉 يومياً', callback_data: 'sr:d:' + r.id }]];
  }
  srcCatName(c) { return { top: '⭐ ممتاز', good: '✅ جيد', weak: '🟡 ضعيف', relay: '🔁 ناقل', useless: '🔴 غير نافع', idle: '💤 خامل', new: '🆕 بيانات غير كافية', repo: '🗄 في المستودع', revive: '♻️ عاد للنشاط' }[c] || c; }
  srcSuggest() {
    const { list, dataDays } = this.srcEval();
    return { dataDays, sug: list.filter(r => r.enabled && !r.repo && (['relay', 'useless', 'idle'].includes(r.cat) || (r.cat === 'weak' && r.tier !== 'daily'))), revive: list.filter(r => r.cat === 'revive'), list };
  }
  srcToRepo(id, why) { this.run(`UPDATE sources SET enabled=0, repo=1, repo_why=?, repo_at=? WHERE id=?`, String(why || '').slice(0, 120), Date.now(), +id); this.evAdd('repo_in'); }
  srcFromRepo(id) { this.run(`UPDATE sources SET enabled=1, repo=0, repo_why=NULL, tier=NULL, keep_until=? WHERE id=?`, Date.now() + 30 * DAY, +id); this.evAdd('repo_out'); }
  /** التقرير الأسبوعي (الجمعة 11:00) */
  async srcWeekly(force) {
    const now = new Date(Date.now() + 3 * 3600e3), wk = this.dayDm(0);
    if (!force && (now.getUTCDay() !== 5 || now.getUTCHours() < 11 || (this.one(`SELECT v FROM meta WHERE k='src_weekly'`) || {}).v === wk)) return;
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('src_weekly',?)`, wk);
    const S = this.srcSuggest();
    if ((this.one(`SELECT v FROM meta WHERE k='sr_auto'`) || {}).v === '1') {
      for (const r of S.sug) { if (r.cat === 'weak') this.run(`UPDATE sources SET tier='daily' WHERE id=?`, r.id); else this.srcToRepo(r.id, this.srcCatName(r.cat) + ': ' + r.why); }
      if (S.sug.length) return this.notifyAdmins(`🧹 تنظيف المصادر التلقائي: ${S.sug.filter(r => r.cat !== 'weak').length} إلى المستودع • ${S.sug.filter(r => r.cat === 'weak').length} صارت مرة يومياً.\nالتفاصيل: 🛠 لوحة التحكم ← 📡 المصادر ← 🗄 مستودع المصادر`);
      return;
    }
    if (!S.sug.length && !S.revive.length) return;
    return this.notifyAdmins(`🧹 مقترحات تنظيف المصادر هذا الأسبوع: ${S.sug.length}${S.revive.length ? ` • ♻️ عاد للنشاط: ${S.revive.length}` : ''}\nافتح: 🛠 لوحة التحكم ← 📡 المصادر ← 🗄 مستودع المصادر ← «🧹 المقترحات»`);
  }

  // ===== 3.9: البحث الموحّد (البوت + من أي محادثة) =====
  logSearch(q, n, src) {
    const k = nrm(String(q || '')).replace(/\s+/g, ' ').trim().slice(0, 40);
    if (k.length < 2) return;
    this.evAdd('q', k); this.evAdd('q_src', src);
    if (!n) this.evAdd('q0', k);
  }
  searchFind(q, what, page, per = 5) {
    // 3.9.2: ذاكرة مؤقتة دقيقتين (البحث من المحادثات يُرسل طلباً مع كل حرف)
    const ck = `${what}|${page}|${per}|${nrm(String(q || '')).trim()}`;
    this._sc = this._sc || new Map();
    const hit = this._sc.get(ck);
    if (hit && Date.now() - hit.at < 600e3) return hit.v;   // 4.0.6: 10 دقائق
    const v = this.searchFind0(q, what, page, per);
    if (this._sc.size > 300) this._sc.clear();
    this._sc.set(ck, { at: Date.now(), v });
    return v;
  }
  searchFind0(q, what, page, per = 5) {
    if (nrm(String(q || '')).replace(/\s+/g, '').length < 3) return { total: 0, rows: [] };   // 4.0.6: 3 أحرف على الأقل
    const words = nrm(String(q || '')).split(/\s+/).filter(w => w.length >= 2).slice(0, 5);
    if (!words.length) return { total: 0, rows: [] };
    const like = words.map(() => ` AND hay LIKE ?`).join(''), args = words.map(w => `%${w}%`);
    const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
    if (what === 'f') {
      const base = `FROM learn WHERE hidden=0${like}`;
      return { total: this.q(`SELECT 1 ${base} ORDER BY id DESC LIMIT 101`, ...args).length,   // عدّ حتى 101 فقط (يتوقف مبكراً)
        rows: this.q(`SELECT id, title, provider, link, url, rights, ftype, bot_fid ${base} ORDER BY (rights='free') DESC, (ftype IS NOT NULL) DESC, id DESC LIMIT ? OFFSET ?`, ...args, per, page * per) };
    }
    const base = `FROM jobs WHERE hidden=0 AND created>? AND (deadline IS NULL OR deadline='' OR deadline>=?)${like}`;
    const a2 = [Date.now() - 45 * DAY, today, ...args];
    return { total: this.q(`SELECT 1 ${base} ORDER BY id DESC LIMIT 101`, ...a2).length,
      rows: this.q(`SELECT id, title, org, govs, deadline, kind, text, sector, sid, src, flags ${base} ORDER BY id DESC LIMIT ? OFFSET ?`, ...a2, per, page * per) };
  }
  async botSearch(chat, q, what, page, mid, from) {
    q = String(q || '').trim().slice(0, 60);
    if (from) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'sq_' + from, q);
    const esc = x => String(x || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const J = this.searchFind(q, 'j', what === 'j' ? page : 0), F = this.searchFind(q, 'f', what === 'f' ? page : 0, what === 'f' ? 8 : 3);
    if (!mid && from) this.logSearch(q, J.total + F.total, 'bot');
    const gl = g => String(g || '').split(',').filter(Boolean).map(x => LABELS.govs[x] || x).slice(0, 2).join('، ');
    const nn = x => x > 100 ? '100+' : x;
    let t = `🔎 «${esc(q)}»: ${nn(J.total)} فرصة • ${nn(F.total)} ملف\n`;
    if (what === 'j') {
      t += J.rows.length ? '\n💼 <b>الفرص</b>' + (J.total > 5 ? ` (${page * 5 + 1}–${page * 5 + J.rows.length})` : '') + '\n' + J.rows.map(r => {
        const tr = this.trustOf(r);
        return `• <a href="${SITE}/j/${r.id}?c=bot">${esc(this.unNorm(r.text, r.title)).slice(0, 80)}</a>${tr.v ? ' ✅' : ''}${r.kind === 'tender' ? ' 📄' : ''}\n   ${esc(this.unNorm(r.text, r.org)).slice(0, 40)}${r.org ? ' • ' : ''}${gl(r.govs)}${r.deadline ? ' • ⏳ ' + r.deadline : ''}${/(^|,)ph(,|$)/.test(r.flags || '') ? ' • 📞 تحقّق قبل الذهاب' : ''}`;
      }).join('\n') : '\nلا توجد فرص مفتوحة بهذه الكلمات حالياً.';
    }
    if (F.rows.length) t += `\n\n📚 <b>الملفات</b>${what === 'f' && F.total > 8 ? ` (${page * 8 + 1}–${page * 8 + F.rows.length})` : ''}\n` + F.rows.map(r => `• ${r.link || r.url ? `<a href="${esc(r.link || r.url)}">${esc(r.title).slice(0, 70)}</a>` : esc(r.title).slice(0, 70)}${r.rights === 'free' ? ' ✅' : ''}`).join('\n');
    if (!J.total && !F.total) t += '\nجرّب كلمة أقصر أو مرادفاً (مثل: محاسب، مهندس، حماية، API).';
    const nav = [];
    if (what === 'j' && J.total > (page + 1) * 5) nav.push({ text: 'فرص أكثر ⬅', callback_data: `sq:j:${page + 1}` });
    if (what === 'j' && page > 0) nav.push({ text: '➡ السابق', callback_data: `sq:j:${page - 1}` });
    if (what === 'f' && F.total > (page + 1) * 8) nav.push({ text: 'ملفات أكثر ⬅', callback_data: `sq:f:${page + 1}` });
    const kb = [...(nav.length ? [nav] : []), [what === 'j' ? (F.total > 3 ? { text: `📚 كل الملفات (${F.total > 100 ? '100+' : F.total})`, callback_data: 'sq:f:0' } : null) : { text: `💼 الفرص (${J.total})`, callback_data: 'sq:j:0' }].filter(Boolean),
      [{ text: '🔔 اشترك ليصلك الجديد', callback_data: 'u:edit' }]].filter(r => r.length);
    const body = { chat_id: chat, text: t.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: kb } };
    if (mid) { const r = await this.tgApi('editMessageText', { ...body, message_id: mid }); if (r.ok) return r; }
    return this.tgApi('sendMessage', body);
  }
  async botInline(iq) {
    const q = String(iq.query || '').trim().slice(0, 60);
    const today = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
    const rows = q.length >= 2 ? this.searchFind(q, 'j', 0, 20).rows
      : this.q(`SELECT id, title, org, govs, deadline, kind, text, sector, sid, src, flags FROM jobs WHERE hidden=0 AND untitled=0 AND created>? AND (deadline IS NULL OR deadline='' OR deadline>=?) ORDER BY id DESC LIMIT 15`, Date.now() - 7 * DAY, today);
    if (q.length >= 2) this.logSearch(q, rows.length, 'inline');
    this.evAdd('inline');
    const esc = x => String(x || '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const bot = this.botUser();
    const results = rows.map(r => {
      const title = this.unNorm(r.text, r.title), org = this.unNorm(r.text, r.org);
      const gov = String(r.govs || '').split(',').filter(Boolean).map(x => LABELS.govs[x] || x).slice(0, 2).join('، ');
      const url = `${SITE}/j/${r.id}?c=inl`;
      return { type: 'article', id: String(r.id), title: String(title).slice(0, 100), description: [org, gov, r.deadline ? '⏳ ' + r.deadline : ''].filter(Boolean).join(' • ').slice(0, 120),
        input_message_content: { message_text: `💼 <b>${esc(title)}</b>${org ? '\n🏢 ' + esc(org) : ''}${gov ? '\n📍 ' + esc(gov) : ''}${r.deadline ? '\n⏳ آخر موعد: ' + r.deadline : ''}\n\n🔗 التفاصيل وطريقة التقديم:\n${url}${bot ? `\n\nعبر @${bot}` : ''}`, parse_mode: 'HTML', disable_web_page_preview: true },
        reply_markup: { inline_keyboard: [[{ text: '📄 التفاصيل والتقديم', url }]] } };
    });
    return this.tgApi('answerInlineQuery', { inline_query_id: iq.id, results, cache_time: 120,
      button: { text: rows.length ? '🔔 اشترك ليصلك جديد اختصاصك' : 'لا نتائج — اشترك ليصلك الجديد', start_parameter: 'inline' } });
  }
  async modKwEdit(chat, text) {
    const kw = this.modKw(); kw.block = kw.block || []; kw.review = kw.review || []; kw.allow = kw.allow || [];
    const log = [];
    for (const ln of String(text).split('\n').map(x => x.trim()).filter(Boolean).slice(0, 40)) {
      const op = ln[0], w = ln.slice(1).trim().slice(0, 40);
      if (!w || !'+?-!'.includes(op)) continue;
      kw.block = kw.block.filter(x => x !== w); kw.review = kw.review.filter(x => x !== w); kw.allow = kw.allow.filter(x => x !== w);
      if (op === '+') { kw.block.push(w); log.push('⛔ ' + w); } else if (op === '?') { kw.review.push(w); log.push('⏳ ' + w); } else if (op === '!') { kw.allow.push(w); log.push('✏️ استثناء: ' + w); } else log.push('🗑 ' + w);
    }
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('mod_kw',?)`, JSON.stringify(kw));
    this._mk = null;
    return this.tgApi('sendMessage', { chat_id: chat, text: log.length ? '✅ تم:\n' + log.join('\n') + '\n\nتُطبَّق على الإعلانات الجديدة من الآن.' : '❌ لم أفهم. ابدأ كل سطر بـ + أو ? أو ! أو -', reply_markup: { inline_keyboard: [[{ text: '🚫 الكلمات', callback_data: 'mk' }, { text: '🛡 الفلتر', callback_data: 'mf' }]] } });
  }

  // ===== 3.8: حسابات قراءة متعددة تُضاف من البوت =====
  async sessKey() {
    if (!this._sk) {
      const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(this.env.TG_BOT_TOKEN || '') + ':wazifati-rdr'));
      this._sk = await crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']);
    }
    return this._sk;
  }
  async enc(t) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.sessKey(), new TextEncoder().encode(String(t))));
    const all = new Uint8Array(12 + c.length); all.set(iv); all.set(c, 12);
    let b = ''; for (const x of all) b += String.fromCharCode(x);
    return btoa(b);
  }
  async dec(s) {
    try {
      const all = Uint8Array.from(atob(String(s || '')), c => c.charCodeAt(0));
      return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, await this.sessKey(), all.slice(12)));
    } catch (_) { return ''; }
  }

  async rdrPool() {
    const now = Date.now(), accts = [], skip = {};
    for (const r of this.q(`SELECT * FROM rdr`)) {
      if (r.paused) { skip[r.k] = 'موقوف يدوياً'; continue; }
      if (r.flood_until > now) { skip[r.k] = 'محظور مؤقتاً حتى ' + this.dmTime(r.flood_until); continue; }
      if (r.k.startsWith('b') && r.state === 'ok' && r.sess) {
        const sess = await this.dec(r.sess);
        if (sess) accts.push({ k: r.k, sess, name: r.name || r.phone });
      }
    }
    return json({ accts, skip });
  }
  dmTime(t) { return new Date(+t + 3 * 3600e3).toISOString().slice(5, 16).replace('T', ' '); }

  entCache(b, url) {
    const k = String((b && b.k) || url.searchParams.get('k') || '').slice(0, 20); if (!k) return json({ ok: false });
    if (b && (b.items || b.drop)) {
      const now = Date.now();
      for (const [key, v] of Object.entries(b.items || {}).slice(0, 2000)) this.run(`INSERT OR REPLACE INTO rdr_ent(acct,key,v,at) VALUES(?,?,?,?)`, k, String(key).slice(0, 120), String(v).slice(0, 80), now);
      for (const key of (b.drop || []).slice(0, 500)) this.run(`DELETE FROM rdr_ent WHERE acct=? AND key=?`, k, String(key));
      return json({ ok: true });
    }
    const items = {}; for (const r of this.q(`SELECT key,v FROM rdr_ent WHERE acct=?`, k)) items[r.key] = r.v;
    return json({ items });
  }

  rdrReport(b) {
    const k = String(b.k || '').slice(0, 20); if (!k) return json({ ok: false });
    const now = Date.now(), prev = this.one(`SELECT * FROM rdr WHERE k=?`, k);
    if (!prev && !/^s[12]$/.test(k)) return json({ ok: false });
    if (!prev) this.run(`INSERT INTO rdr(k,state,created,upd) VALUES(?,?,?,?)`, k, 'ok', now, now);
    const r = prev || {};
    const label = (b.name || r.name || k) + (b.uname ? ' @' + b.uname : '');
    const notes = [];
    if (b.dead) {
      this.run(`UPDATE rdr SET state='dead', err=?, upd=? WHERE k=?`, String(b.err || 'الجلسة منتهية').slice(0, 150), now, k);
      if (r.state !== 'dead') notes.push(`⛔ حساب القراءة «${label}» انتهت جلسته أو أُلغيت.\nأعد ربطه من: 🛠 لوحة التحكم ← 👥 حسابات القراءة ← ➕ إضافة حساب`);
    } else {
      const fu = +b.flood_until || 0;
      this.run(`UPDATE rdr SET state=CASE WHEN state IN ('dead','failed') THEN 'ok' ELSE state END, uid=COALESCE(?,uid), name=COALESCE(?,name), uname=COALESCE(?,uname),
        flood_until=?, err=?, adm=COALESCE(?,adm), last_run=?, upd=? WHERE k=?`,
        b.uid ? String(b.uid) : null, b.name || null, b.uname || null, fu, String(b.err || '').slice(0, 150), b.adm ? JSON.stringify(b.adm) : null, now, now, k);
      if (fu > now && !(r.flood_until > now)) notes.push(`⏸ حساب القراءة «${label}» أوقفه تيليغرام مؤقتاً حتى ${this.dmTime(fu)}.\nمصادره تنتقل تلقائياً لبقية الحسابات حتى ذلك الوقت.`);
      const miss = b.adm ? [!b.adm.arch && 'قناتك الخاصة (الأرشيف)', !b.adm.lib && '@wazifati_lib'].filter(Boolean) : [];
      const w = miss.join('،');
      if (w && w !== r.warned) notes.push(`⚠️ حساب القراءة «${label}» ليس مشرفاً في: ${w}\nأضفه مشرفاً بصلاحية النشر، وحتى ذلك يقرأ الوظائف فقط ولا يؤرشف الملفات.`);
      if (w !== (r.warned || '')) this.run(`UPDATE rdr SET warned=? WHERE k=?`, w, k);
      if (b.uid) { const ids = new Set(String((this.one(`SELECT v FROM meta WHERE k='reader_ids'`) || {}).v || '').split(',').filter(Boolean)); ids.add(String(b.uid)); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('reader_ids',?)`, [...ids].join(',')); }
      for (const [e, n] of [['rdr_read', b.read], ['rdr_arch', b.arch], ['rdr_srch', b.srch], ['rdr_res', b.resolves], ['rdr_hit', b.hits], ['rdr_flood', b.floods], ['rdr_flood_s', b.flood_s]]) if (+n) this.evAdd(e, k, +n);
      this.evAdd('rdr_runs', k);
      if (b.srcs != null) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'rdr_src_' + k, JSON.stringify({ s: +b.srcs || 0, l: +b.learn_n || 0, at: now }));
    }
    for (const t of notes) this.ctx.waitUntil(this.notifyAdmins(t));
    return json({ ok: true });
  }

  async rdrLoginGet(k) {
    const r = this.one(`SELECT * FROM rdr WHERE k=?`, k);
    if (!r) return json({ cancel: true });
    const out = { phone: r.phone, chat: r.chat, cancel: !!r.cancel, code: r.code || '', pass: r.pass ? await this.dec(r.pass) : '' };
    if (r.code || r.pass) this.run(`UPDATE rdr SET code=NULL, pass=NULL WHERE k=?`, k);
    return json(out);
  }

  async rdrLoginStep(b) {
    const k = String(b.k || ''), r = this.one(`SELECT * FROM rdr WHERE k=?`, k);
    if (!r || !r.chat) return json({ ok: false });
    const now = Date.now(), chat = r.chat;
    const kbx = [[{ text: '🔁 أرسل رمزاً جديداً', callback_data: 'ac:rs:' + k }, { text: 'إلغاء', callback_data: 'ac:cx:' + k }], [{ text: '📷 لم يصل؟ اربط بمسح QR', callback_data: 'ac:qr' }]];
    const say = (t, kb) => this.tgApi('sendMessage', { chat_id: chat, text: t, ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) });
    const wait = (w) => { for (const x of ['accode_wait_', 'acpass_wait_']) this.run(`DELETE FROM meta WHERE k=?`, x + chat); if (w) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, w + chat, k + '|' + now); };
    const st = String(b.step || '');
    this.run(`UPDATE rdr SET step=?, upd=? WHERE k=?`, st, now, k);
    if (st === 'code') { wait('accode_wait_'); await say(`📩 أُرسل رمز الدخول إلى ${r.phone}\n${b.how ? '📍 ' + b.how + '\n' : ''}\nأرسله هنا مع مسافات بين الأرقام، مثل: 4 8 2 1 7\n(بدون المسافات يُبطله تيليغرام فوراً)\n⏳ لديك 5 دقائق\n\nإن لم يصل خلال دقيقتين فاستعمل «📷 اربط بمسح QR».`, kbx); }
    else if (st === 'bad_code') { wait('accode_wait_'); await say('❌ الرمز غير صحيح. أرسله مجدداً بمسافات بين الأرقام.', kbx); }
    else if (st === 'pass') { wait('acpass_wait_'); await say('🔐 الحساب عليه تحقق بخطوتين.\nأرسل كلمة السر الآن، وستُحذف رسالتك فور قراءتها ولا تُحفظ.', [[{ text: 'إلغاء', callback_data: 'ac:cx:' + k }]]); }
    else if (st === 'bad_pass') { wait('acpass_wait_'); await say('❌ كلمة السر غير صحيحة. أرسلها مجدداً.', [[{ text: 'إلغاء', callback_data: 'ac:cx:' + k }]]); }
    else if (st === 'ok' && b.session) {
      wait(null);
      const uid = String(b.uid || '');
      const dup = this.q(`SELECT k FROM rdr WHERE uid=? AND k<>?`, uid, k);
      for (const d of dup) if (d.k.startsWith('b')) this.run(`DELETE FROM rdr WHERE k=?`, d.k);
      const same = dup.find(d => /^s[12]$/.test(d.k));
      this.run(`UPDATE rdr SET state='ok', sess=?, uid=?, name=?, uname=?, err=NULL, code=NULL, pass=NULL, upd=? WHERE k=?`,
        await this.enc(b.session), uid, String(b.name || '').slice(0, 40), String(b.uname || '').slice(0, 40), now, k);
      const ids = new Set(String((this.one(`SELECT v FROM meta WHERE k='reader_ids'`) || {}).v || '').split(',').filter(Boolean)); ids.add(uid); this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('reader_ids',?)`, [...ids].join(','));
      this.evAdd('rdr_added');
      await say(`✅ تم ربط الحساب «${b.name || r.phone}»${b.uname ? ' @' + b.uname : ''}\nيبدأ العمل من الجولة القادمة (خلال ساعة).` +
        (same ? `\n\nℹ️ هذا الرقم نفسه حساب ${same.k === 's1' ? 'الأساسي' : 'الاحتياطي'}، فلن يُحسب حساباً إضافياً.` : '') +
        `\n\n⚠️ خطوة أخيرة: أضفه مشرفاً بصلاحية النشر في:\n• قناتك الخاصة (الأرشيف)\n• @wazifati_lib\nسأخبرك بعد أول جولة إن لم يكن مشرفاً.`, [[{ text: '👥 حسابات القراءة', callback_data: 'rd' }]]);
    } else if (st === 'err') {
      wait(null);
      this.run(`UPDATE rdr SET state='failed', err=? WHERE k=?`, String(b.err || '').slice(0, 150), k);
      await say('❌ تعذّر ربط الحساب: ' + String(b.err || 'خطأ غير معروف').slice(0, 200), [[{ text: '🔁 حاول مجدداً', callback_data: 'ac:rs:' + k }, { text: '🗑 حذف', callback_data: 'ac:cx:' + k }]]);
    } else if (st === 'started') { /* بدأ التشغيل */ }
    return json({ ok: true });
  }

  /** رسائل خطوات الربط: الرقم، الرمز، كلمة السر. يعيد true إن عالجها. */
  async rdrMessage(m, text, send, ad) {
    const chat = String(m.chat.id), now = Date.now();
    const get = w => { const r = this.one(`SELECT v FROM meta WHERE k=?`, w + chat); return r ? String(r.v) : ''; };
    const del = () => this.tgApi('deleteMessage', { chat_id: m.chat.id, message_id: m.message_id }).catch(() => null);
    const ph = get('acph_wait_');
    if (ph && now - +ph < 15 * 60e3) {
      this.run(`DELETE FROM meta WHERE k=?`, 'acph_wait_' + chat);
      let d = text.replace(/[\s\-()]/g, '');
      if (/^00/.test(d)) d = '+' + d.slice(2);
      if (/^09\d{8}$/.test(d)) d = '+963' + d.slice(1);
      if (!/^\+\d{8,15}$/.test(d)) { await send('❌ الرقم غير صحيح. اكتبه بالصيغة الدولية مثل +9639xxxxxxxx', { reply_markup: { inline_keyboard: [[{ text: '➕ إضافة حساب', callback_data: 'ac:add' }]] } }); return true; }
      const ex = this.one(`SELECT k, state FROM rdr WHERE phone=?`, d);
      if (ex && ex.state === 'ok') { await send('ℹ️ هذا الرقم مربوط مسبقاً ويعمل.'); return true; }
      if (ex) this.run(`DELETE FROM rdr WHERE k=?`, ex.k);
      const k = 'b' + now.toString(36);
      this.run(`INSERT INTO rdr(k,phone,state,created,upd,chat,step) VALUES(?,?,?,?,?,?,?)`, k, d, 'login', now, now, chat, 'send');
      const st = await this.ghDispatch('tg-login-bot.yml', { req: k });
      if (st !== 'started') { this.run(`UPDATE rdr SET state='failed', err='تعذّر تشغيل الدخول' WHERE k=?`, k); await send('❌ تعذّر بدء تسجيل الدخول (مفتاح GitHub في الخادم غير صالح). جرّب لاحقاً.'); return true; }
      await send(`⏳ جارٍ طلب رمز الدخول لـ ${d}…\nسيصلك الرمز على ذلك الرقم في تيليغرام خلال دقيقة تقريباً، وسأطلبه منك هنا.`);
      return true;
    }
    const cw = get('accode_wait_');
    if (cw) {
      const [k, at] = cw.split('|');
      if (now - +at < 8 * 60e3) {
        const code = text.replace(/\D/g, '');
        if (code.length >= 4 && code.length <= 8) {
          await del();
          this.run(`DELETE FROM meta WHERE k=?`, 'accode_wait_' + chat);
          this.run(`UPDATE rdr SET code=? WHERE k=?`, code, k);
          await send('⏳ جارٍ التحقق من الرمز…');
          return true;
        }
      }
    }
    const pw = get('acpass_wait_');
    if (pw) {
      const [k, at] = pw.split('|');
      if (now - +at < 8 * 60e3 && text) {
        await del();
        this.run(`DELETE FROM meta WHERE k=?`, 'acpass_wait_' + chat);
        this.run(`UPDATE rdr SET pass=? WHERE k=?`, await this.enc(text), k);
        await send('⏳ جارٍ التحقق (حُذفت رسالتك)…');
        return true;
      }
    }
    return false;
  }

  async rdrPanel(v, ad, who, chat) {
    const [, op, k] = v.split(':');
    const owner = ad && ad.owner;
    if (op === 'add') {
      if (!owner) return { text: '⛔ إضافة حسابات القراءة للمالك فقط.', kb: [] };
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, 'acph_wait_' + chat, String(Date.now()));
      return { text: '➕ إضافة حساب قراءة\n\nطريقتان:\n\n📷 بمسح QR (الأضمن): اضغط الزر بالأسفل، فيصلك رمز QR هنا. امسحه من الحساب المراد ربطه: تيليغرام ← الإعدادات ← الأجهزة ← «ربط جهاز سطح المكتب». إن كان الحساب على الهاتف نفسه، افتح البوت من جهاز آخر (حاسوب أو هاتف ثانٍ) لتعرض الرمز عليه.\n\n📩 برمز الدخول: أرسل رقم الهاتف بالصيغة الدولية مثل +9639xxxxxxxx (قد لا يصل الرمز أحياناً لأن الدخول من خادم).\n\nنصائح:\n• يفضّل أن يكون الحساب مستعملاً يوماً أو يومين قبل ربطه.\n• الحساب يبقى مستخدماً عادياً: لا يقرأ المحادثات الشخصية ولا ينضم للقنوات.', kb: [[{ text: '📷 ربط بمسح QR', callback_data: 'ac:qr' }], [{ text: 'إلغاء', callback_data: 'rd' }]] };
    }
    if (op === 'qr' && owner) {
      this.run(`DELETE FROM meta WHERE k=?`, 'acph_wait_' + chat);
      this.run(`DELETE FROM rdr WHERE state<>'ok' AND phone='QR'`);
      const k2 = 'b' + Date.now().toString(36);
      this.run(`INSERT INTO rdr(k,phone,state,created,upd,chat,step) VALUES(?,?,?,?,?,?,?)`, k2, 'QR', 'login', Date.now(), Date.now(), String(chat), 'qr');
      const st = await this.ghDispatch('tg-login-bot.yml', { req: k2 });
      return { text: st === 'started' ? '⏳ جارٍ تجهيز رمز QR… يصلك هنا خلال دقيقة تقريباً، ويتجدد كل نصف دقيقة لمدة 6 دقائق.' : '❌ تعذّر بدء تسجيل الدخول.', kb: [] };
    }
    if (op === 'rs' && owner) {
      const r = this.one(`SELECT * FROM rdr WHERE k=?`, k);
      if (r && r.k.startsWith('b')) {
        this.run(`UPDATE rdr SET state='login', step='send', code=NULL, pass=NULL, cancel=0, chat=?, upd=? WHERE k=?`, String(chat), Date.now(), k);
        const st = await this.ghDispatch('tg-login-bot.yml', { req: k });
        return { text: st === 'started' ? (r.phone === 'QR' ? '⏳ جارٍ تجهيز رمز QR جديد…' : `⏳ جارٍ طلب رمز جديد لـ ${r.phone}…`) : '❌ تعذّر بدء تسجيل الدخول.', kb: [] };
      }
    }
    if (op === 'cx' && owner) {
      this.run(`UPDATE rdr SET cancel=1 WHERE k=? AND state<>'ok'`, k);
      this.run(`DELETE FROM rdr WHERE k=? AND state<>'ok'`, k);
      for (const x of ['accode_wait_', 'acpass_wait_']) this.run(`DELETE FROM meta WHERE k=?`, x + chat);
    }
    if (op === 'pz' && owner) this.run(`UPDATE rdr SET paused=1-COALESCE(paused,0), upd=? WHERE k=?`, Date.now(), k);
    if (op === 'x' && owner) {
      const r = this.one(`SELECT * FROM rdr WHERE k=?`, k);
      if (r) return { text: `🗑 فصل الحساب «${r.name || r.phone}»؟\nتُحذف جلسته من الخادم ويتوقف عن العمل. لإبعاده نهائياً احذف أيضاً جلسة «Wazifati Reader» من إعدادات تيليغرام ← الأجهزة في هاتفه.`, kb: [[{ text: '✅ نعم، افصله', callback_data: 'ac:xx:' + k }, { text: 'إلغاء', callback_data: 'rd' }]] };
    }
    if (op === 'xx' && owner) { this.run(`DELETE FROM rdr WHERE k=? AND k LIKE 'b%'`, k); this.run(`DELETE FROM rdr_ent WHERE acct=?`, k); this.evAdd('rdr_removed'); }
    // اللوحة
    const now = Date.now();
    const rows = this.q(`SELECT * FROM rdr WHERE state<>'login' OR upd>? ORDER BY CASE WHEN k LIKE 's%' THEN 0 ELSE 1 END, k`, now - 3600e3);
    const by = (e, d) => Object.fromEntries(this.evBy(e, d).map(x => [x.v, x.n]));
    const r1 = by('rdr_read', 1), r7 = by('rdr_read', 7), a1 = by('rdr_arch', 1), a7 = by('rdr_arch', 7), q1 = by('rdr_srch', 1), q7 = by('rdr_srch', 7), rs1 = by('rdr_res', 1), rs7 = by('rdr_res', 7), h1 = by('rdr_hit', 1), f1 = by('rdr_flood', 1), f7 = by('rdr_flood', 7), fs1 = by('rdr_flood_s', 1);
    const ents = Object.fromEntries(this.q(`SELECT acct, COUNT(*) n FROM rdr_ent GROUP BY acct`).map(x => [x.acct, x.n]));
    const srcN = {}; let srcTot = 0;
    for (const r of rows) { try { const o = JSON.parse((this.one(`SELECT v FROM meta WHERE k=?`, 'rdr_src_' + r.k) || {}).v || 'null'); if (o) { srcN[r.k] = o; srcTot += o.s; } } catch (_) { /* */ } }
    const dur = s => s >= 3600 ? Math.round(s / 360) / 10 + ' س' : s >= 60 ? Math.round(s / 60) + ' د' : s + ' ث';
    const tg = JSON.parse((this.one(`SELECT v FROM meta WHERE k='tg_account'`) || {}).v || 'null');
    const L = [], kb = [];
    let working = 0;
    rows.forEach((r, i) => {
      const nm = r.k === 's1' ? 'الأساسي' : r.k === 's2' ? 'الاحتياطي' : 'مساعد';
      const flood = r.flood_until > now;
      const ico = r.paused ? '⏸' : r.state === 'dead' ? '⛔' : r.state === 'failed' ? '❌' : r.state === 'login' ? '⏳' : flood ? '🕒' : '✅';
      if (ico === '✅') working++;
      let adm = ''; try { const a = JSON.parse(r.adm || 'null'); if (a) { const miss = [!a.arch && 'الأرشيف', !a.lib && 'المكتبة'].filter(Boolean); if (miss.length) adm = `\n   ⚠️ ليس مشرفاً في: ${miss.join('، ')} (يقرأ فقط)`; } } catch (_) { /* */ }
      L.push(`${i + 1}) ${ico} ${nm}: ${r.name || r.phone || '—'}${r.uname ? ' @' + r.uname : ''}` +
        (r.paused ? ' — موقوف يدوياً' : r.state === 'dead' ? ' — انتهت الجلسة، أعد ربطه' : r.state === 'failed' ? ' — فشل الربط: ' + (r.err || '') : r.state === 'login' ? ' — جارٍ الربط' : flood ? ' — محظور مؤقتاً حتى ' + this.dmTime(r.flood_until) : '') +
        (r.state === 'ok' || r.state === 'dead' ? `\n   📖 قرأ: اليوم ${r1[r.k] || 0} • أسبوع ${r7[r.k] || 0}\n   🗄 أرشف: اليوم ${a1[r.k] || 0} • أسبوع ${a7[r.k] || 0}\n   🔎 بحث: اليوم ${q1[r.k] || 0} • أسبوع ${q7[r.k] || 0}${srcN[r.k] ? `\n   📡 المصادر المسندة: ${srcN[r.k].s}${srcTot ? ' (' + Math.round(srcN[r.k].s * 100 / srcTot) + '٪ من الحمل)' : ''} • قنوات تعلّم ${srcN[r.k].l}` : ''}\n   🧠 ذاكرة القنوات: ${ents[r.k] || 0} • من الذاكرة اليوم ${h1[r.k] || 0} • طلبات بحث بالاسم اليوم ${rs1[r.k] || 0} (أسبوع ${rs7[r.k] || 0})` +
          (f1[r.k] || f7[r.k] ? `\n   🐢 إنذارات تيليغرام: اليوم ${f1[r.k] || 0}${fs1[r.k] ? ' (' + dur(fs1[r.k]) + ')' : ''} • أسبوع ${f7[r.k] || 0}` : '') +
          (flood ? `\n   ⏰ يعود متوقعاً: ${this.dmTime(r.flood_until)} (بعد ${dur(Math.round((r.flood_until - now) / 1000))})` : '') +
          (r.last_run ? `\n   🕐 آخر تشغيل: ${this.dmTime(r.last_run)}` : '') + (r.err && r.state === 'ok' ? `\n   ⚠️ ${r.err}` : '') : '') + adm);
      if (owner && r.state !== 'login') {
        const row = [{ text: `${i + 1}) ${r.paused ? '▶️ تشغيل' : '⏸ إيقاف'}`, callback_data: 'ac:pz:' + r.k }];
        if (r.k.startsWith('b')) row.push(r.state === 'ok' ? { text: `${i + 1}) 🗑 فصل`, callback_data: 'ac:x:' + r.k } : { text: `${i + 1}) 🔁 إعادة ربط`, callback_data: 'ac:rs:' + r.k });
        kb.push(row);
      }
    });
    const text = `👥 حسابات القراءة: ${working} يعمل من ${rows.length}\n` + (tg ? `آخر حالة للحساب الرئيسي: ${tg.ok ? '✅' : '⚠️ ' + (tg.err || '')}\n` : '') +
      '\n' + (L.join('\n\n') || 'لا توجد حسابات بعد. ستظهر هنا بعد أول جولة جلب.') +
      `\n\nالعمل يتوزّع تلقائياً بين الحسابات العاملة: القنوات والبوتات وملفات التعلّم والبحث. المحظور مؤقتاً أو الموقوف تنتقل حصته لغيره.`;
    if (owner) kb.push([{ text: '➕ إضافة حساب', callback_data: 'ac:add' }]);
    kb.push([{ text: '🔄 تحديث', callback_data: 'rd' }]);
    return { text, kb };
  }

  async ghDispatch(file, inputs) {
    if (!this.env.GH_TOKEN) return 'queued';
    const r = await fetch(`https://api.github.com/repos/makanona-team/wazifati/actions/workflows/${file}/dispatches`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + this.env.GH_TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'wazifati-worker', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main', ...(inputs ? { inputs } : {}) }) }).catch(() => null);
    return r && r.status === 204 ? 'started' : 'queued';
  }

  // ===== 3.7: ملفات قنوات التعلّم + البحث عن الملفات =====
  libQueue() { try { const q = JSON.parse((this.one(`SELECT v FROM meta WHERE k='lib_q'`) || {}).v || '[]'); return Array.isArray(q) ? q : []; } catch (_) { return []; } }

  libKw() {
    const d = [];
    for (const s of SPECS) {
      const a = String(s.name).split(/\s+و|،/)[0].trim();
      d.push(`كتاب ${a}`, `دليل ${a}`);
      if (LEARN_EN[s.id]) d.push(`${LEARN_EN[s.id]} pdf`, `${LEARN_EN[s.id]} handbook`);
    }
    try { const k = JSON.parse((this.one(`SELECT v FROM meta WHERE k='lib_kw'`) || {}).v || 'null'); if (Array.isArray(k) && k.length) return k; } catch (_) { /* */ }
    return d;
  }

  /** ما يبحث عنه حساب القراءة في هذه الجولة: طلبات الأدمن + 3 كلمات تلقائية بالتناوب */
  libSearchCfg(n = 1) {
    const rqc = this.rqCfg();
    if (rqc.eco || rqc.frozen || this.libPaused() || this.libFocus()) return json({ manual: rqc.frozen ? [] : this.libQueue().map(x => ({ q: x.q, chat: x.chat })), auto: [] });
    const kw = this.libKw(), i = +((this.one(`SELECT v FROM meta WHERE k='lib_kw_i'`) || {}).v || 0) % Math.max(1, kw.length);
    const auto = [...Array(3 * Math.max(1, Math.min(5, n))).keys()].map(j => kw[(i + j) % kw.length]).filter(Boolean).filter((x, j, a) => a.indexOf(x) === j);
    return json({ manual: this.libQueue().map(x => ({ q: x.q, chat: x.chat })), auto });
  }

  async libSearchDone(b) {
    const res = (b.results || []).slice(0, 30);
    let Q = this.libQueue(), autoN = 0;
    const esc = x => String(x).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    for (const r of res) {
      if (r.err === 'flood') continue;   // يُعاد في الجولة القادمة
      this.evAdd('lib_srch_q');
      if (r.chat) {
        Q = Q.filter(x => x.q !== r.q);
        const R = { free: '✅', prot: '⚠️', unk: '❔' };
        const lines = (r.items || []).map(x => `${R[x.r] || '❔'} <a href="${esc(x.l)}">${esc(String(x.t).slice(0, 70))}</a>`);
        const txt = `🔎 نتيجة البحث «${esc(r.q)}»\n\nوُجد ${r.found || 0} ملف في القنوات العامة\n🆕 جديد أُضيف لأرشيفك: ${r.new || 0}\n✅ مجاني نُشر في المكتبة: ${r.free || 0}` +
          (r.found && !r.new ? '\n\nكل ما وُجد موجود عندك مسبقاً، أو قنواته تمنع النسخ.' : '') + (r.err ? `\n\n⚠️ ${esc(r.err)}` : '') + (lines.length ? '\n\n' + lines.join('\n') : '');
        this.ctx.waitUntil(this.tgApi('sendMessage', { chat_id: r.chat, text: txt.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: [[{ text: '🔎 بحث آخر', callback_data: 'lsq' }, { text: '📚 المكتبة', callback_data: 'lb' }]] } }));
      } else autoN++;
    }
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_q',?)`, JSON.stringify(Q));
    if (autoN) {
      const i = +((this.one(`SELECT v FROM meta WHERE k='lib_kw_i'`) || {}).v || 0);
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_kw_i',?)`, String(i + autoN));
    }
    return json({ ok: true });
  }

  /** تسجيل ملفات قنوات التعلّم ونتائج البحث بعد أرشفتها (تظهر في قسم «تعلّم» ومكتبة البوت) */
  libFiles(b) {
    const cfg = this.libCfg(), now = Date.now();
    let nChan = 0, nSrch = 0;
    for (const it of (b.items || []).slice(0, 80)) {
      const name = String(it.name || '').trim();
      if (!name) continue;
      const title = String(it.title || name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_\-.]+/g, ' ')).replace(/\s{2,}/g, ' ').trim().slice(0, 120) || name;
      const size = String(it.size || '').slice(0, 20), url = String(it.url || '').slice(0, 300);
      const k1 = 'F:' + size + nrm(title).replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 60);
      const prov = String(it.srcName || '').slice(0, 60), cap = String(it.caption || '').slice(0, 1500);
      const via = it.via === 'search' ? 'search' : 'chan';
      const link = it.libmsg ? `https://t.me/${cfg.lib}/${+it.libmsg}` : url;
      let row = this.one(`SELECT id FROM learn WHERE url=? OR k1=?`, url, k1);
      if (!row) {
        const tg = this.learnTags(title, '', prov, cap);
        this.run(`INSERT INTO learn(k1,url,link,title,provider,lang,free,cert,deadline,skills,text,posted,created,src,ftype,fsize,howto,specs,hay,via) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          k1, url, link, title, prov, String(it.lang || '').startsWith('en') ? 'en' : 'ar', it.rights === 'free' ? 1 : 0, 0, '', '', (cap || name).slice(0, 1500), +it.date || now, now, prov,
          (name.split('.').pop() || 'file').toLowerCase().slice(0, 8), size, it.q ? `بحث: ${String(it.q).slice(0, 60)}` : null, it.specs || tg.specs, tg.hay, via);
        row = this.one(`SELECT id FROM learn WHERE k1=? ORDER BY id DESC`, k1);
        if (via === 'search') nSrch++; else nChan++;
      }
      if (!row) continue;
      if (it.hold) this.run(`UPDATE learn SET hidden=5, mod_why=? WHERE id=? AND hidden=0`, String(it.mod_why || 'محتوى ديني').slice(0, 200), row.id);
      if (it.docid) this.run(`UPDATE learn SET docid=? WHERE id=?`, String(it.docid).slice(0, 30), row.id);
      this.run(`UPDATE learn SET rights=?, doctype=?, publisher=?, arch=COALESCE(?, arch), via=COALESCE(via, ?), link=CASE WHEN ? THEN ? ELSE link END,
        specs=CASE WHEN specs IS NULL OR specs='' THEN ? ELSE specs END WHERE id=?`,
        String(it.rights || 'unk').slice(0, 5), String(it.doctype || '').slice(0, 10), String(it.publisher || '').slice(0, 40), +it.arch || null, via,
        it.libmsg ? 1 : 0, link, it.specs || '', row.id);
    }
    if (nChan) this.evAdd('lib_chan', '', nChan);
    if (nSrch) this.evAdd('lib_srch_new', '', nSrch);
    if (nChan || nSrch) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('lib_idx_dirty','1')`);
    return json({ ok: true, chan: nChan, search: nSrch });
  }

  async discRequest() {
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('disc_req',?)`, String(Date.now()));
    this.evAdd('disc_run');
    if (!this.env.GH_TOKEN) return 'queued';
    const r = await fetch('https://api.github.com/repos/makanona-team/wazifati/actions/workflows/tg-discover.yml/dispatches', {
      method: 'POST', headers: { Authorization: 'Bearer ' + this.env.GH_TOKEN, Accept: 'application/vnd.github+json', 'User-Agent': 'wazifati-worker', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: 'main' }) }).catch(() => null);
    return r && r.status === 204 ? 'started' : 'queued';
  }

  // ===== 3.3: اشتراك البوت — المنتج الأساسي: فرص اختصاصك ومحافظتك في الخاص بلا تثبيت ولا حساب =====
  botUser() { return (this.one(`SELECT v FROM meta WHERE k='tg_bot_user'`) || {}).v || 'wazifati_bot'; }
  botLink(p) { return `https://t.me/${this.botUser()}?start=${p}`; }
  subGet(id) { return this.one(`SELECT * FROM bot_subs WHERE tg_id=?`, String(id)); }

  subSummary(s) {
    const sp = s.specs === 'all' ? 'كل الاختصاصات' : String(s.specs || '').split(',').filter(Boolean).map(k => LABELS.specs[k]).filter(Boolean).join('، ') || '—';
    const gv = s.govs === 'all' ? 'كل المحافظات' : String(s.govs || '').split(',').filter(Boolean).map(k => LABELS.govs[k]).filter(Boolean).join('، ') || '—';
    return `🎓 ${sp}${s.tenders ? ' + 📑 المناقصات' : ''}\n📍 ${gv}\n🔔 ${s.mode === 'daily' ? 'ملخص يومي مساءً' : 'فوراً عند نشر كل فرصة'}`;
  }

  /** شاشات الاشتراك (تعديل الرسالة نفسها في كل خطوة) */
  subScreen(s, step) {
    const has = (csv, k) => String(csv || '').split(',').includes(k);
    // أسماء مختصرة لأزرار البوت فقط (تيليغرام يقصّ الطويل من بدايته فتختفي علامة ✅)؛ الأسماء الكاملة في سطر «اخترت»
    const SHORT = { admin: '👥 موارد بشرية', finance: '💰 مالية ومحاسبة', logistics: '📦 مشتريات ولوجستيك', meal: '📊 متابعة وتقييم', protection: '🛡 حماية وحالات',
      health: '🩺 صحة وتغذية', wash: '🚰 مياه وإصحاح', livelihoods: '🌾 سبل عيش وزراعة', education: '📚 تعليم', engineering: '🏗 هندسة ومأوى', oil: '⛽ نفط وطاقة',
      it: '💻 تقنية وبرمجة', management: '🗂 إدارة برامج', media: '🎙 إعلام وترجمة', legal: '⚖️ قانون', drivers: '🚗 سائقون وخدمات', sales: '🛒 مبيعات وتسويق', training: '🎓 تدريب ومنح' };
    const lbl = (on, t) => on ? '✅ ' + String(t).replace(/^\S+\s/, '') : t;
    if (step === 'specs') {
      const all = s.specs === 'all';
      const rows = [];
      for (let i = 0; i < SPECS.length; i += 2) rows.push(SPECS.slice(i, i + 2).map(x => ({ text: lbl(all || has(s.specs, x.id), SHORT[x.id] || x.name), callback_data: 'u:sp:' + x.id })));
      rows.push([{ text: lbl(s.tenders, '📑 المناقصات وطلبات العروض'), callback_data: 'u:tn' }]);
      rows.push([{ text: lbl(all, '🌐 كل الاختصاصات'), callback_data: 'u:sp:all' }]);
      rows.push([{ text: 'التالي: المحافظة ⬅', callback_data: 'u:next1' }]);
      const picked = all ? ['كل الاختصاصات'] : String(s.specs || '').split(',').filter(Boolean).map(k => LABELS.specs[k]).filter(Boolean);
      if (s.tenders) picked.push('المناقصات');
      return { text: '1️⃣ اختر اختصاصك (يمكنك اختيار أكثر من واحد) ثم اضغط «التالي»:\n\n' + (picked.length ? '✅ اخترت: ' + picked.join('، ') : 'لم تختر شيئاً بعد.'), kb: rows };
    }
    if (step === 'govs') {
      const all = s.govs === 'all';
      const G = Object.entries(LABELS.govs).filter(([k]) => !['all', 'remote', 'abroad', 'unknown'].includes(k));
      const rows = [];
      for (let i = 0; i < G.length; i += 2) rows.push(G.slice(i, i + 2).map(([k, n]) => ({ text: (all || has(s.govs, k) ? '✅ ' : '') + n, callback_data: 'u:gv:' + k })));
      rows.push([{ text: lbl(has(s.govs, 'remote'), '💻 عن بُعد'), callback_data: 'u:gv:remote' }, { text: lbl(all, '🇸🇾 كل المحافظات'), callback_data: 'u:gv:all' }]);
      rows.push([{ text: '➡ رجوع', callback_data: 'u:edsp' }, { text: 'التالي ⬅', callback_data: 'u:next2' }]);
      const pg = all ? ['كل المحافظات'] : String(s.govs || '').split(',').filter(Boolean).map(k => LABELS.govs[k]).filter(Boolean);
      return { text: '2️⃣ اختر محافظتك (أو أكثر) ثم اضغط «التالي»:\n\n' + (pg.length ? '✅ اخترت: ' + pg.join('، ') : 'لم تختر شيئاً بعد.'), kb: rows };
    }
    // 4.1: الإعدادات (زر الإيقاف هنا لا في الواجهة) وبدائل قبل الإيقاف
    if (step === 'set') return { text: '🎯 اهتماماتي\n\n' + this.subSummary(s), kb: [
      [{ text: '🎓 الاختصاص والمحافظة', callback_data: 'u:edsp' }],
      [{ text: '🔔 طريقة وصول الفرص', callback_data: 'u:edmd' }],
      ...(this.assistOn() ? [[{ text: (s.sl ? '✅ ' : '') + '⭐ مساعد التقديم (أفضل فرص اليوم وتذكيرات)', callback_data: 'u:as' }]] : []),
      [s.active ? { text: '⏸ إيقاف الإشعارات', callback_data: 'u:stopask' } : { text: '▶ تشغيل الإشعارات', callback_data: 'u:resume' }],
      [{ text: '⬅ رجوع', callback_data: 'u:back' }]] };
    if (step === 'stopask') return { text: 'قبل أن توقف الإشعارات، ربما يناسبك أحد هذه 👇', kb: [
      ...(s.mode !== 'daily' ? [[{ text: '🌙 ملخص واحد يومياً بدل كل فرصة', callback_data: 'u:alt:daily' }]] : []),
      [{ text: '🎯 غيّر اختصاصك أو محافظتك', callback_data: 'u:alt:spec' }],
      [{ text: '⏸ أوقف أسبوعاً فقط', callback_data: 'u:wk' }],
      [{ text: '⛔ إيقاف كامل', callback_data: 'u:stop' }],
      [{ text: '⬅ رجوع', callback_data: 'u:edit' }]] };
    if (step === 'assist') return this.assistScreen(s);
    if (step === 'mode') return { text: '3️⃣ متى تصلك الفرص؟', kb: [[{ text: '⚡ فوراً — كل فرصة لحظة نشرها', callback_data: 'u:md:instant' }], [{ text: '🌙 ملخص واحد يومياً مساءً', callback_data: 'u:md:daily' }], [{ text: '➡ رجوع', callback_data: 'u:next1' }]] };
    // done / status
    const chan = this.chanCfg().chat.replace(/^@/, '');
    return {
      text: (s.active ? '✅ اشتراكك فعّال — ستصلك فرص اختصاصك هنا:\n\n' : `⏸ اشتراكك متوقف${s.pause_until > Date.now() ? ' حتى ' + new Date(+s.pause_until + 3 * 3600e3).toISOString().slice(5, 10).split('-').reverse().join('-') + ' ثم يعود تلقائياً' : ''}.\n\n`) + this.subSummary(s) + '\n\n⚠️ لا تدفع أي مبلغ مقابل وظيفة، وبلّغنا عن أي إعلان مشبوه.',
      kb: [[{ text: '📋 فرصي — كل الفرص المناسبة لي', callback_data: 'u:ls:0' }],
        ...(s.sl && this.assistOn() ? [[{ text: '⭐ أفضل فرص اليوم', callback_data: 'u:slnow' }, { text: '🗂 طلباتي', callback_data: 'u:my:0' }]] : []),
        [{ text: '🎯 اهتماماتي', callback_data: 'u:edit' }, ...(s.active ? [] : [{ text: '▶ تشغيل', callback_data: 'u:resume' }])],
        [{ text: '📚 مكتبة اختصاصك (ملفات ودورات مجانية)', callback_data: 'u:lib:0' }],
        [{ text: '📲 تطبيق وظيفتي (تتبّع طلباتك، سيرتك، تذكيرات)', callback_data: 'u:apk' }],
        [{ text: '📣 قناة كل الفرص', url: `https://t.me/${chan}` }, { text: '🎁 ادعُ صديقاً', callback_data: 'u:inv' }]],
    };
  }

  async subStart(m, src) {
    const id = String(m.from.id), now = Date.now();
    const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ').slice(0, 80);
    let s = this.subGet(id);
    if (!s) {
      this.run(`INSERT INTO bot_subs(tg_id,name,uname,specs,govs,tenders,mode,src,created,upd,active) VALUES(?,?,?,?,?,0,'instant',?,?,?,0)`, id, name, m.from.username || '', '', '', src || 'direct', now, now);
      this.evAdd('bot_new', src || 'direct');
      s = this.subGet(id);
      await this.tgApi('sendMessage', { chat_id: m.chat.id, text: '👋 أهلاً بك في «وظيفتي» — فرص العمل والمناقصات في سوريا.\nاختر اختصاصك ومحافظتك، وتصلك الفرص المناسبة لك هنا مباشرة، مجاناً وبلا تسجيل.', reply_markup: { remove_keyboard: true } });
    } else this.run(`UPDATE bot_subs SET name=?, uname=?, blocked=0 WHERE tg_id=?`, name, m.from.username || '', id);
    const done = s.specs && s.govs;
    const v = this.subScreen(s, done ? 'done' : 'specs');
    return this.tgApi('sendMessage', { chat_id: m.chat.id, text: v.text, reply_markup: { inline_keyboard: v.kb } });
  }

  async subCallback(q, d) {
    const id = String(q.from.id), chat = q.message.chat.id, mid = q.message.message_id;
    let s = this.subGet(id);
    if (!s) { this.run(`INSERT INTO bot_subs(tg_id,name,uname,specs,govs,tenders,mode,src,created,upd,active) VALUES(?,?,?,'','',0,'instant','direct',?,?,0)`, id, q.from.first_name || '', q.from.username || '', Date.now(), Date.now()); this.evAdd('bot_new', 'direct'); s = this.subGet(id); }
    const tog = (csv, k) => { const a = String(csv || '').split(',').filter(x => x && x !== 'all'); const i = a.indexOf(k); if (i >= 0) a.splice(i, 1); else a.push(k); return a.join(','); };
    const [, act, arg, arg2] = d.split(':');
    let step = 'done';
    // 4.2: «⭐ مساعد التقديم» (اختياري)
    const AS = ['as', 'aon', 'aoff', 'slnow', 'ap', 'ac', 'sv', 'my', 'it', 'st'];
    if (AS.includes(act)) {
      const ans = t => this.tgApi('answerCallbackQuery', { callback_query_id: q.id, ...(t ? { text: t } : {}) });
      if (!this.assistOn()) { await ans('هذه الميزة متوقفة مؤقتاً'); return; }
      if (act === 'as') { await ans(); const v = this.assistScreen(s); return this.botShow(chat, mid, v.text, v.kb); }
      if (act === 'aon' || act === 'aoff') {
        const on = act === 'aon' ? 1 : 0;
        this.run(`UPDATE bot_subs SET sl=? WHERE tg_id=?`, on, id);
        this.evAdd('sl_toggle', on ? 'on' : 'off');
        await ans(on ? '✅ فُعّل — تصلك أفضل فرصك كل صباح' : '⏸ أُوقف المساعد');
        const v = this.assistScreen(this.subGet(id));
        await this.botShow(chat, mid, v.text, v.kb);
        if (on) await this.slSend(this.subGet(id), chat);
        return;
      }
      if (act === 'slnow') { await ans(); this.evAdd('sl_now'); return this.slSend(s, chat); }
      if (act === 'ap') return this.apAsk(q, s, +arg);
      if (act === 'ac') {
        const c = this.cvsOf(this.tgAcct(id)).find(x => x.slot === +arg2);
        this.appSet(id, +arg, 'applied', c ? c.label : '');
        await ans('📋 أُضيفت إلى «طلباتي»');
        return this.tgApi('editMessageText', { chat_id: chat, message_id: mid, text: `✅ سُجّلت في «طلباتي»${c ? ' — بسيرة «' + c.label + '»' : ''}. أذكّرك بعد 7 أيام إن لم يصلك رد.`, reply_markup: { inline_keyboard: [[{ text: '🗂 طلباتي', callback_data: 'u:my:0' }]] } });
      }
      if (act === 'sv') {
        const o = this.appsGet(id).apps[String(+arg)];
        if (this.appLive(o)) { await ans('موجودة في «طلباتي»'); return; }
        this.appSet(id, +arg, 'later');
        await ans('🔖 حُفظت في «طلباتي» — أذكّرك قبل انتهاء موعدها');
        return;
      }
      if (act === 'my') { await ans(); return this.myList(s, +arg || 0, chat, mid); }
      if (act === 'it') { await ans(); return this.myItem(s, String(+arg), chat, mid); }
      if (act === 'st') {
        const M = { a: 'applied', c: 'contact', i: 'interview', k: 'accepted', r: 'rejected', n: 'noreply', d: 'del' };
        if (!M[arg2]) { await ans(); return; }
        this.appSet(id, +arg, M[arg2]);
        await ans(arg2 === 'd' ? '🗑 حُذفت' : '✔ حُدّثت الحالة');
        return this.myList(s, 0, chat, mid);
      }
    }
    if (act === 'sp') { this.run(`UPDATE bot_subs SET specs=? WHERE tg_id=?`, arg === 'all' ? (s.specs === 'all' ? '' : 'all') : tog(s.specs, arg), id); step = 'specs'; }
    else if (act === 'tn') { this.run(`UPDATE bot_subs SET tenders=? WHERE tg_id=?`, s.tenders ? 0 : 1, id); step = 'specs'; }
    else if (act === 'gv') { this.run(`UPDATE bot_subs SET govs=? WHERE tg_id=?`, arg === 'all' ? (s.govs === 'all' ? '' : 'all') : tog(s.govs, arg), id); step = 'govs'; }
    else if (act === 'edit') step = s.specs || s.tenders ? 'set' : 'specs';
    else if (act === 'edsp') step = 'specs';
    else if (act === 'edmd') step = 'mode';
    else if (act === 'stopask') step = 'stopask';
    else if (act === 'alt') {
      this.evAdd('bot_alt', arg === 'daily' ? 'daily' : 'spec');
      if (arg === 'daily') { this.run(`UPDATE bot_subs SET mode='daily' WHERE tg_id=?`, id); await this.tgApi('answerCallbackQuery', { callback_query_id: q.id, text: '🌙 ستصلك الفرص في ملخص واحد مساءً' }); }
      step = arg === 'daily' ? 'done' : 'specs';
    } else if (act === 'wk') { this.run(`UPDATE bot_subs SET active=0, pause_until=? WHERE tg_id=?`, Date.now() + 7 * DAY, id); this.evAdd('bot_stop', 'week'); }
    else if (act === 'ls' || act === 'pg') { await this.tgApi('answerCallbackQuery', { callback_query_id: q.id }); return this.subList(s, +arg || 0, chat, mid, act === 'ls' && !(+arg), this.tgAdmin(id)); }
    else if (act === 'nop') { await this.tgApi('answerCallbackQuery', { callback_query_id: q.id }); return; }
    else if (act === 'nf') return this.subNotFit(q, s, +arg);
    else if (act === 'next1') {
      if (!s.specs && !s.tenders) { await this.tgApi('answerCallbackQuery', { callback_query_id: q.id, text: 'اختر اختصاصاً واحداً على الأقل', show_alert: true }); return; }
      step = 'govs';
    } else if (act === 'next2') {
      if (!s.govs) { await this.tgApi('answerCallbackQuery', { callback_query_id: q.id, text: 'اختر محافظة واحدة على الأقل', show_alert: true }); return; }
      step = 'mode';
    } else if (act === 'md') {
      const first = !s.active && !s.upd_done;
      this.run(`UPDATE bot_subs SET mode=?, active=1, upd=?, upd_done=1 WHERE tg_id=?`, arg === 'daily' ? 'daily' : 'instant', Date.now(), id);
      if (first) this.evAdd('bot_sub', s.src || 'direct');
      step = 'done';
      s = this.subGet(id);
      await this.tgApi('answerCallbackQuery', { callback_query_id: q.id, text: '✅ تم! ستصلك فرص اختصاصك هنا' });
      await this.subList(s, 0, chat, 0, true, this.tgAdmin(id));
    } else if (act === 'stop') { this.run(`UPDATE bot_subs SET active=0, pause_until=0 WHERE tg_id=?`, id); this.evAdd('bot_stop', 'full'); }
    else if (act === 'resume') { this.run(`UPDATE bot_subs SET active=1, pause_until=0 WHERE tg_id=?`, id); this.evAdd('bot_resume', 'manual'); }
    else if (act === 'lib') {
      await this.tgApi('answerCallbackQuery', { callback_query_id: q.id });
      const [pg0, sid] = String(arg || '0').split('.');
      const page = Math.max(0, +pg0 || 0), L = this.libForSub(s, page, +sid || 0);
      this.evAdd('bot_lib', sid ? 'sec' : '');
      const rows = L.items.map(r => [{ text: `📥 ${!sid && r.secTitle ? `[${String(r.secTitle).slice(0, 12)}] ` : ''}${String(r.title).slice(0, 40)}`, callback_data: 'u:f:' + r.id }]);
      const nav = [], suf = sid ? '.' + sid : '';
      if (page > 0) nav.push({ text: '➡ السابق', callback_data: 'u:lib:' + (page - 1) + suf });
      if (L.more) nav.push({ text: 'التالي ⬅', callback_data: 'u:lib:' + (page + 1) + suf });
      const chips = []; for (const x of L.secs) chips.push({ text: `${+sid === x.id ? '• ' : ''}📁 ${String(x.title).slice(0, 16)} (${x.n})`, callback_data: 'u:lib:0.' + x.id });
      const chipRows = []; for (let i = 0; i < chips.length; i += 2) chipRows.push(chips.slice(i, i + 2));
      if (sid) chipRows.push([{ text: '📚 كل الأقسام', callback_data: 'u:lib:0' }]);
      const g = this.libGroup();
      return this.botShow(chat, mid, L.total ? `📚 مكتبة اختصاصك — ${L.total} ملفاً مجانياً${sid ? ` • في هذا القسم ${L.shown}` : ''} (صفحة ${page + 1})\nمرتّبة حسب القسم. اضغط على ملف ليصلك هنا، أو تصفّح المكتبة كاملة: https://t.me/${g}` : `📚 لا توجد ملفات مجانية لاختصاصك بعد — نضيف باستمرار.\nالمكتبة كاملة: https://t.me/${g}`, [...chipRows, ...rows, ...(nav.length ? [nav] : []), [{ text: '⬅ رجوع', callback_data: 'u:back' }]]);
    } else if (act === 'f') {
      const r = this.one(`SELECT id, title, specs, doctype, lang, rights, publisher, fsize, link, bot_fid FROM learn WHERE id=? AND rights='free'`, +arg);
      await this.tgApi('answerCallbackQuery', { callback_query_id: q.id, text: r ? '📥 جارٍ الإرسال' : 'الملف غير متاح' });
      if (!r) return;
      this.evAdd('lib_send');
      if (r.bot_fid) return this.tgApi('sendDocument', { chat_id: chat, document: r.bot_fid, caption: this.libCaption(r), parse_mode: 'HTML' });
      return this.tgApi('sendMessage', { chat_id: chat, text: `📘 ${r.title}\n${r.link}` });
    } else if (act === 'back') step = 'done';
    else if (act === 'inv') {
      await this.tgApi('answerCallbackQuery', { callback_query_id: q.id });
      const a = this.tgAcct(id), v = this.inviteInfo(a ? a.email : 'tg:' + id, q.from.first_name);
      return this.botShow(chat, mid, `🎁 ادعُ صديقاً إلى «وظيفتي»\n\nرابط التطبيق:\n${v.link}\n\nرابط البوت:\n${v.bot}\n\n👥 انضم عبر دعوتك: ${v.n}`, [[{ text: '↗ أرسل الدعوة لصديق', url: `https://t.me/share/url?url=${encodeURIComponent(v.link)}&text=${encodeURIComponent('فرص عمل سوريا حسب اختصاصك ومحافظتك، مجاناً 👆')}` }], [{ text: '⬅ رجوع', callback_data: 'u:back' }]]);
    }
    else if (act === 'apk') { await this.tgApi('answerCallbackQuery', { callback_query_id: q.id }); const r = await this.apkSend(chat); if (r.ok) this.evAdd('bot_apk'); return; }
    if (act !== 'md') await this.tgApi('answerCallbackQuery', { callback_query_id: q.id });
    const v = this.subScreen(this.subGet(id), step);
    return this.botShow(chat, mid, v.text, v.kb);
  }


  // ===== 4.2: «⭐ مساعد التقديم» في البوت — اختياري لكل مشترك (متوقف افتراضياً): أفضل فرص اليوم، طلباتي، التذكيرات =====
  assistOn() { return this.flagsObj().bot_assist !== false; }
  /** الحساب المربوط بمشترك البوت (ربط من التطبيق أو دخول تيليغرام) */
  tgAcct(tgId) {
    const l = this.one(`SELECT email FROM tg_links WHERE tg_id=?`, String(tgId));
    for (const e of [l && l.email, `tg${tgId}@telegram.user`].filter(Boolean)) {
      const a = this.one(`SELECT email, prefs, cv_profile, cv2_profile, cv_label, cv2_label FROM accounts WHERE email=? AND status='active'`, e);
      if (a) return a;
    }
    return null;
  }
  cvsOf(a) {
    const out = [];
    if (!a) return out;
    for (const [slot, pr, lb, def] of [[1, a.cv_profile, a.cv_label, 'السيرة الأولى'], [2, a.cv2_profile, a.cv2_label, 'السيرة الثانية']]) {
      if (!pr) continue;
      try { out.push({ slot, label: lb || (a.cv_profile && a.cv2_profile ? def : 'سيرتك'), p: cvPrep(JSON.parse(pr)) }); } catch (_) { /* */ }
    }
    return out;
  }
  bestCv(cvs, j, govs) {
    let best = null;
    for (const c of cvs) { const pct = cvScore(c.p, j, govs); if (!best || pct > best.pct) best = { pct, slot: c.slot, label: c.label }; }
    return best;
  }
  /** «طلباتي» للمشترك: في حسابه إن كان مربوطاً وله إعدادات (تظهر في التطبيق أيضاً)، وإلا في جدول البوت */
  appsGet(tgId, acct) {
    const a = acct === undefined ? this.tgAcct(tgId) : acct;
    if (a && a.prefs) { let pr = {}; try { pr = JSON.parse(a.prefs) || {}; } catch (_) { /* */ } return { acct: a.email, prefs: pr, apps: pr.apps || {} }; }
    let apps = {}; try { apps = JSON.parse((this.one(`SELECT apps FROM bot_apps WHERE tg_id=?`, String(tgId)) || {}).apps || '{}'); } catch (_) { /* */ }
    return { apps };
  }
  appsPut(tgId, st) {
    if (st.acct) {
      const cur = this.one(`SELECT prefs FROM accounts WHERE email=?`, st.acct);   // أحدث نسخة (قد يكون الهاتف رفع شيئاً للتو)
      let pr = {}; try { pr = JSON.parse((cur && cur.prefs) || '{}') || {}; } catch (_) { /* */ }
      pr.apps = appsMerge(pr.apps || {}, st.apps, false);
      this.run(`UPDATE accounts SET prefs=?, prefs_updated=? WHERE email=?`, JSON.stringify(pr).slice(0, 200000), Date.now(), st.acct);
    } else this.run(`INSERT OR REPLACE INTO bot_apps(tg_id,apps,upd) VALUES(?,?,?)`, String(tgId), JSON.stringify(st.apps).slice(0, 100000), Date.now());
  }
  appLive(o) { return o && o.s && o.s !== 'del'; }
  applyHow(j) {
    const N = { mail: '📧 إيميل', link: '🔗 رابط', form: '📋 نموذج', wa: '💬 واتساب', call: '📞 اتصال' };
    const ks = [...new Set(this.jobButtons(j).map(b => b.k))].map(k => N[k]).filter(Boolean);
    return ks.length ? ks.slice(0, 2).join(' أو ') : 'التفاصيل في الإعلان';
  }
  dlShort(d) { return d ? d.slice(5).split('-').reverse().join('-') : ''; }

  /** أفضل 5 فرص (من آخر 48 ساعة) ضمن اهتمامات المشترك فقط، مرتبة بالتطابق مع سيرته إن وُجدت */
  slCands() {
    if (!this._slc || Date.now() - this._slc.at > 10 * 60e3) this._slc = { at: Date.now(), rows: this.q(`SELECT j.id, j.title, j.org, j.text, j.specs, j.govs, j.flags, j.kind, j.untitled, j.deadline, j.apply FROM chan_posted p JOIN jobs j ON j.id=p.job_id
      WHERE p.skip=0 AND p.at>? AND j.hidden=0 AND COALESCE(j.kind,'')<>'tender' ORDER BY p.at DESC LIMIT 400`, Date.now() - 2 * DAY) };
    return this._slc.rows;
  }
  slBuild(s) {
    const acct = this.tgAcct(s.tg_id), cvs = this.cvsOf(acct), st = this.appsGet(s.tg_id, acct);
    const seen = new Set(String(s.sl_ids || '').split(',').filter(Boolean).map(Number));
    const nope = new Set(this.q(`SELECT DISTINCT job_id FROM spec_votes WHERE uid=? AND at>?`, String(s.tg_id), Date.now() - 8 * DAY).map(x => x.job_id));
    const today = this.dayDm(), govs = s.govs === 'all' ? [] : String(s.govs || '').split(',');
    const items = [];
    for (const j of this.slCands()) {
      if (seen.has(j.id) || nope.has(j.id) || this.appLive(st.apps[j.id]) || (j.deadline && j.deadline < today)) continue;
      const sc = this.subScore(s, j);
      if (!sc) continue;   // اهتمامات المشترك شرط صارم
      const b = this.bestCv(cvs, j, govs);
      items.push({ j, sc, b });
    }
    items.sort((x, y) => (cvs.length ? (y.b.pct - x.b.pct) : 0) || y.sc - x.sc || y.j.id - x.j.id);
    return { items: items.slice(0, 5), cvs };
  }
  async slSend(s, chat) {
    const { items, cvs } = this.slBuild(s);
    if (!items.length) return chat ? this.tgApi('sendMessage', { chat_id: chat, text: '🔎 لا فرص جديدة ضمن اهتماماتك خلال آخر يومين لم تصلك بعد. ستصلك القائمة القادمة صباحاً.', reply_markup: { inline_keyboard: [[{ text: '📋 فرصي (آخر 7 أيام)', callback_data: 'u:ls:0' }]] } }) : { ok: true, empty: true };
    const { esc } = this.chanFmt();
    const gv = v => String(v || '').split(',').filter(k => k && k !== 'unknown').map(k => LABELS.govs[k]).filter(Boolean).slice(0, 2).join('، ');
    const lines = items.map((x, i) => {
      const j = x.j, title = this.cleanText(this.unNorm(j.text, j.title)).slice(0, 90), org = j.org ? this.cleanText(this.unNorm(j.text, j.org)).slice(0, 40) : '';
      const meta = [org && '🏢 ' + esc(org), gv(j.govs) && '📍 ' + esc(gv(j.govs))].filter(Boolean).join(' • ');
      const cvl = x.b ? `🎯 مطابقة ${x.b.pct}%${cvs.length > 1 ? ' • 📄 أرسل: ' + esc(x.b.label) : ''}` : '';
      return [`<b>${i + 1}. ${esc(title)}</b>`, meta, cvl, `${j.deadline ? '⏳ آخر موعد ' + this.dlShort(j.deadline) + ' • ' : ''}✉️ التقديم: ${this.applyHow(j)}`, `<a href="${SITE}/j/${j.id}?c=sl">📄 التفاصيل والتقديم</a>`].filter(Boolean).join('\n');
    });
    const text = `⭐ <b>أفضل فرصك اليوم (${items.length})</b>\n<i>من اهتماماتك${cvs.length ? '، مرتبة حسب تطابقها مع ' + (cvs.length > 1 ? 'سيرتيك' : 'سيرتك') : ''}</i>\n\n${lines.join('\n\n')}\n\n⚠️ لا تدفع أي مبلغ مقابل وظيفة.`;
    const kb = items.map((x, i) => [{ text: `✅ قدّمت على ${i + 1}`, callback_data: 'u:ap:' + x.j.id }, { text: `🔖 احفظ ${i + 1}`, callback_data: 'u:sv:' + x.j.id }]);
    kb.push([{ text: '🗂 طلباتي', callback_data: 'u:my:0' }, { text: '⚙️ مساعد التقديم', callback_data: 'u:as' }]);
    const r = await this.tgApi('sendMessage', { chat_id: chat || s.tg_id, text: text.slice(0, 4090), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: kb } });
    if (r && r.ok) {
      const ids = [...items.map(x => x.j.id), ...String(s.sl_ids || '').split(',').filter(Boolean)].slice(0, 150);
      this.run(`UPDATE bot_subs SET sl_ids=? WHERE tg_id=?`, ids.join(','), s.tg_id);
      this.evAdd('sl_sent'); this.evAdd('sl_items', cvs.length ? 'cv' + cvs.length : 'nocv', items.length);
      if (cvs.length > 1) for (const x of items) this.evAdd('cv_best', String(x.b.slot));
    }
    return r;
  }
  /** تذكيرات ما سُجّل من البوت فقط (ما سُجّل في التطبيق يذكّر به التطبيق): متابعة بعد 7 أيام، وموعد المحفوظة قبل يومين */
  rmBuild(s) {
    const st = this.appsGet(s.tg_id), done = new Set(String(s.rm_done || '').split(',').filter(Boolean)), now = Date.now(), out = [];
    const today = this.dayDm();
    for (const [k, o] of Object.entries(st.apps)) {
      if (!o || !o.b) continue;
      if (o.s === 'applied' && o.at && now - o.at > 7 * DAY && !done.has('f' + k)) { out.push({ t: 'f', k, o }); done.add('f' + k); }
      if (o.s === 'later' && o.dl && o.dl >= today && !done.has('d' + k)) {
        const d = Math.round((Date.parse(o.dl) - Date.parse(today)) / DAY);
        if (d >= 0 && d <= 2) { out.push({ t: 'd', k, o, d }); done.add('d' + k); }
      }
    }
    if (out.length) this.run(`UPDATE bot_subs SET rm_done=? WHERE tg_id=?`, [...done].slice(-300).join(','), s.tg_id);
    return out;
  }
  async rmSend(s) {
    const due = this.rmBuild(s);
    if (!due.length) return { ok: true, empty: true };
    const { esc } = this.chanFmt();
    const nm = o => `«${esc(String(o.t || '').slice(0, 70))}»${o.o ? ' — ' + esc(String(o.o).slice(0, 40)) : ''}`;
    const f = due.filter(x => x.t === 'f'), d = due.filter(x => x.t === 'd');
    const parts = [];
    if (d.length) parts.push('⏰ <b>مواعيد تقترب ولم تقدّم بعد</b>\n' + d.map(x => `• ${nm(x.o)}\n   ${x.d === 0 ? 'اليوم آخر موعد' : x.d === 1 ? 'ينتهي غداً' : 'ينتهي بعد يومين'} • <a href="${SITE}/j/${x.k}?c=rm">التفاصيل والتقديم</a>`).join('\n'));
    if (f.length) parts.push('📬 <b>هل وصلك رد؟</b> قدّمت قبل أسبوع على:\n' + f.map(x => `• ${nm(x.o)}${x.o.cv ? ' (📄 ' + esc(x.o.cv) + ')' : ''}`).join('\n') + '\nإن لم يصلك رد، تابع معهم برسالة قصيرة، وحدّث الحالة من «طلباتي».');
    const kb = [...d.slice(0, 5).map(x => [{ text: `✅ قدّمت: ${String(x.o.t || '').slice(0, 25)}`, callback_data: 'u:ap:' + x.k }]), [{ text: '🗂 طلباتي — حدّث الحالة', callback_data: 'u:my:0' }]];
    const r = await this.tgApi('sendMessage', { chat_id: s.tg_id, text: parts.join('\n\n').slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: kb } });
    if (r && r.ok) { this.evAdd('bot_remind', 'f', f.length); this.evAdd('bot_remind', 'd', d.length); }
    return r;
  }
  /** 9 صباحاً بتوقيت دمشق: طابور «أفضل فرص اليوم» والتذكيرات للمشتركين الذين فعّلوا المساعد فقط */
  slDaily() {
    if (!this.assistOn()) return 0;
    const dm = new Date(Date.now() + 3 * 3600e3), day = dm.toISOString().slice(0, 10);
    if (dm.getUTCHours() < 9) return 0;
    const rows = this.q(`SELECT tg_id, sl_day, rm_day FROM bot_subs WHERE sl=1 AND active=1 AND blocked=0 AND (COALESCE(sl_day,'')<>? OR COALESCE(rm_day,'')<>?) LIMIT 300`, day, day);
    for (const r of rows) {
      if ((r.sl_day || '') !== day) this.run(`INSERT OR IGNORE INTO bot_q(tg_id,job_id,at) VALUES(?,-1,?)`, r.tg_id, Date.now());
      if ((r.rm_day || '') !== day) this.run(`INSERT OR IGNORE INTO bot_q(tg_id,job_id,at) VALUES(?,-2,?)`, r.tg_id, Date.now());
      this.run(`UPDATE bot_subs SET sl_day=?, rm_day=? WHERE tg_id=?`, day, day, r.tg_id);
    }
    return rows.length;
  }
  /** تسجيل فرصة في «طلباتي» من البوت */
  appSet(tgId, jobId, status, cvLabel) {
    const st = this.appsGet(tgId), k = String(jobId), now = Date.now();
    const j = this.one(`SELECT id, title, org, text, deadline FROM jobs WHERE id=?`, +jobId);
    let o = st.apps[k];
    if (status === 'del') { if (!o) return null; o = { ...o, s: 'del', u: now, b: 1 }; st.apps[k] = o; this.appsPut(tgId, st); return o; }
    if (!o || o.s === 'del') o = { c: now };
    if (j) { o.t = this.cleanText(this.unNorm(j.text, j.title)).slice(0, 120); o.o = j.org ? this.cleanText(this.unNorm(j.text, j.org)).slice(0, 60) : ''; o.dl = j.deadline || ''; }
    const was = o.s || '';
    o.s = status; o.u = now; o.b = 1; o.m = o.m || '🤖 من البوت';
    if (status !== 'later' && !o.at) o.at = now;
    if (cvLabel) o.cv = cvLabel;
    st.apps[k] = o;
    this.appsPut(tgId, st);
    if (status === 'applied' && was !== 'applied') this.evAdd('bot_applied');
    if (status === 'later' && !was) this.evAdd('bot_saved');
    return o;
  }
  /** شاشة «🗂 طلباتي» في البوت */
  async myList(s, page, chat, mid) {
    const st = this.appsGet(s.tg_id);
    const all = Object.entries(st.apps).filter(([, o]) => this.appLive(o)).sort((a, b) => (+b[1].u || 0) - (+a[1].u || 0));
    const per = 8, pages = Math.max(1, Math.ceil(all.length / per));
    page = Math.min(Math.max(0, page), pages - 1);
    const L = { applied: '📤 قدّمت', later: '🔖 محفوظة — لم أقدّم بعد', opened: '👆 فتحت التقديم', contact: '📞 تواصلوا معي', interview: '🗓 مقابلة', accepted: '✅ قُبلت', rejected: '❌ رُفضت', noreply: '🔕 لا رد' };
    const { esc } = this.chanFmt();
    const d = t => t ? new Date(+t + 3 * 3600e3).toISOString().slice(5, 10).split('-').reverse().join('-') : '';
    const pg = all.slice(page * per, page * per + per);
    const text = !all.length ? '🗂 <b>طلباتي</b>\n\nلا شيء بعد. اضغط «✅ قدّمت» أو «🔖 احفظ» تحت أي فرصة تصلك، فتظهر هنا مع التاريخ والسيرة، وأذكّرك بالمتابعة بعد أسبوع وقبل انتهاء المواعيد.'
      : `🗂 <b>طلباتي (${all.length})</b>${st.acct ? ' — تظهر في التطبيق أيضاً' : ''}\n\n` + pg.map(([k, o], i) => `<b>${page * per + i + 1}. ${esc(String(o.t || 'فرصة').slice(0, 70))}</b>${o.o ? '\n🏢 ' + esc(String(o.o).slice(0, 40)) : ''}\n${L[o.s] || o.s}${o.at && o.s !== 'later' ? ' • 📅 ' + d(o.at) : ''}${o.cv ? ' • 📄 ' + esc(o.cv) : ''}${o.dl ? ' • ⏳ ' + this.dlShort(o.dl) : ''}`).join('\n\n');
    const kb = [];
    for (let i = 0; i < pg.length; i += 4) kb.push(pg.slice(i, i + 4).map(([k], m) => ({ text: `✏️ ${page * per + i + m + 1}`, callback_data: 'u:it:' + k })));
    const nav = [];
    if (page > 0) nav.push({ text: '➡ السابق', callback_data: 'u:my:' + (page - 1) });
    if (page < pages - 1) nav.push({ text: 'التالي ⬅', callback_data: 'u:my:' + (page + 1) });
    if (nav.length) kb.push(nav);
    kb.push([{ text: '⭐ أفضل فرص اليوم', callback_data: 'u:slnow' }, { text: '⬅ رجوع', callback_data: 'u:back' }]);
    this.evAdd('bot_my');
    return mid ? this.botShow(chat, mid, text, kb, 'HTML') : this.tgApi('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: kb } });
  }
  async myItem(s, k, chat, mid) {
    const o = this.appsGet(s.tg_id).apps[k];
    if (!this.appLive(o)) return this.myList(s, 0, chat, mid);
    const { esc } = this.chanFmt();
    const text = `✏️ <b>${esc(String(o.t || 'فرصة').slice(0, 90))}</b>${o.o ? '\n🏢 ' + esc(o.o) : ''}${o.cv ? '\n📄 السيرة المرسلة: ' + esc(o.cv) : ''}\n\nاختر الحالة الجديدة:`;
    const B = (t, c) => ({ text: t, callback_data: `u:st:${k}:${c}` });
    const kb = [[B('📤 قدّمت', 'a'), B('📞 تواصلوا معي', 'c')], [B('🗓 مقابلة', 'i'), B('✅ قُبلت', 'k')], [B('❌ رُفضت', 'r'), B('🔕 لا رد', 'n')],
      [{ text: '📄 التفاصيل', url: `${SITE}/j/${k}?c=my` }, B('🗑 حذف', 'd')], [{ text: '⬅ طلباتي', callback_data: 'u:my:0' }]];
    return this.botShow(chat, mid, text, kb, 'HTML');
  }
  assistScreen(s) {
    const cvs = this.cvsOf(this.tgAcct(s.tg_id));
    const text = '⭐ مساعد التقديم ' + (s.sl ? '— مفعّل ✅' : '— متوقف') + '\n\n' +
      '• كل صباح: أفضل 3 إلى 5 فرص جديدة من اهتماماتك، مع نسبة المطابقة، وأي سيرة ترسل، والموعد، وطريقة التقديم.\n' +
      '• زرّا «✅ قدّمت» و«🔖 احفظ» على الفرص، وسجل «🗂 طلباتي» بالتاريخ والسيرة.\n' +
      '• تذكير بعد 7 أيام من التقديم للمتابعة، وقبل انتهاء موعد الفرص المحفوظة.\n\n' +
      '📄 السيرة: ' + (cvs.length ? cvs.map(c => c.label).join(' و') + ' (من حسابك في التطبيق)'
        : 'لا توجد سيرة مربوطة. لتُرتَّب الفرص حسب سيرتك: ادخل تطبيق وظيفتي بزر «الدخول عبر تيليغرام» (بحسابك هذا نفسه)، ثم ارفع سيرتك أو سيرتين من «المزيد» ← «سيرتي الذاتية». حتى ذلك تُرتَّب الفرص حسب اهتماماتك فقط.');
    return { text, kb: [[s.sl ? { text: '⏸ إيقاف المساعد', callback_data: 'u:aoff' } : { text: '✅ تفعيل المساعد', callback_data: 'u:aon' }],
      ...(s.sl ? [[{ text: '⭐ أفضل فرص اليوم الآن', callback_data: 'u:slnow' }, { text: '🗂 طلباتي', callback_data: 'u:my:0' }]] : []),
      [{ text: '⬅ رجوع', callback_data: 'u:edit' }]] };
  }
  /** «✅ قدّمت»: بسيرتين نسأل أيهما أُرسلت (الأنسب أولاً) */
  async apAsk(q, s, jobId) {
    const ans = t => this.tgApi('answerCallbackQuery', { callback_query_id: q.id, ...(t ? { text: t } : {}) });
    const acct = this.tgAcct(s.tg_id), cvs = this.cvsOf(acct);
    const j = this.one(`SELECT id, title, org, text, specs, govs FROM jobs WHERE id=?`, jobId);
    if (!j) return ans('الفرصة لم تعد موجودة');
    if (cvs.length > 1) {
      const govs = s.govs === 'all' ? [] : String(s.govs || '').split(',');
      const sc = cvs.map(c => ({ ...c, pct: cvScore(c.p, j, govs) })).sort((a, b) => b.pct - a.pct);
      await ans();
      return this.tgApi('sendMessage', { chat_id: q.message.chat.id, text: `📄 بأي سيرة قدّمت على «${this.cleanText(this.unNorm(j.text, j.title)).slice(0, 80)}»؟`,
        reply_markup: { inline_keyboard: [sc.map((c, i) => ({ text: `${i === 0 ? '⭐ ' : ''}${c.label} (${c.pct}%)`, callback_data: `u:ac:${jobId}:${c.slot}` }))] } });
    }
    this.appSet(s.tg_id, jobId, 'applied', cvs[0] ? cvs[0].label : '');
    return ans('📋 أُضيفت إلى «طلباتي» — أذكّرك بعد 7 أيام إن لم يصلك رد');
  }

  /** هل الفرصة تناسب المشترك؟ */
  subMatch(s, j) { return this.subScore(s, j) > 0; }

  /** 4.1: درجة المطابقة (0 = لا تناسب): الاختصاص من المسمى أقوى من نص الإعلان، والمحافظة المختارة بالاسم أقوى من «كل سوريا» */
  subScore(s, j) {
    const has = (csv, k) => String(csv || '').split(',').includes(k);
    const jg = String(j.govs || '').split(',').filter(Boolean);
    const govExact = s.govs !== 'all' && jg.some(g => has(s.govs, g));
    const govOk = s.govs === 'all' ? !jg.includes('abroad') : (jg.includes('all') || govExact);
    if (j.kind === 'tender') return s.tenders && (govOk || jg.length === 0 || jg.includes('unknown')) ? 1 + (govExact ? 1 : 0) : 0;
    if (!s.specs || !govOk) return 0;
    const js = String(j.specs || '').split(',').filter(x => x && x !== 'other');
    // 3.9: إعلان عام بأكثر من 3 اختصاصات لا يُحسب مطابقاً لاختصاص بعينه؛ وبلا مسمى واضح لا يُرسل
    if (j.untitled || (s.specs !== 'all' && js.length > 3)) return 0;
    if (s.specs === 'all') return 1 + (govExact ? 1 : 0);
    const weak = /(^|,)sw(,|$)/.test(j.flags || '');
    // 4.1: اختصاص مأخوذ من نص الإعلان (لا من المسمى) يطابق فقط إن كان اختصاصه الأول
    const hit = weak ? (js[0] && has(s.specs, js[0]) ? [js[0]] : []) : js.filter(x => has(s.specs, x));
    if (!hit.length) return 0;
    return (weak ? 1 : 3) + (has(s.specs, js[0]) ? 1 : 0) + (govExact ? 1 : 0);
  }

  /** 4.1: «📋 فرصي» — كل الفرص المطابقة خلال 7 أيام، 10 في الصفحة، الأنسب ثم الأحدث، في رسالة واحدة تتبدّل */
  subListIds(s, fresh) {
    const key = 'pl_' + s.tg_id;
    if (!fresh) { try { const c = JSON.parse((this.one(`SELECT v FROM meta WHERE k=?`, key) || {}).v || 'null'); if (c && Date.now() - c.at < 30 * 60e3) return c.ids; } catch (_) { /* */ } }
    const today = this.dayDm();
    const nope = new Set(this.q(`SELECT DISTINCT job_id FROM spec_votes WHERE uid=? AND at>?`, String(s.tg_id), Date.now() - 8 * DAY).map(x => x.job_id));
    const rows = this.q(`SELECT j.id, j.specs, j.govs, j.flags, j.kind, j.untitled, j.deadline, p.at pat FROM chan_posted p JOIN jobs j ON j.id=p.job_id
      WHERE p.skip=0 AND p.at>? AND j.hidden=0 ORDER BY p.at DESC LIMIT 900`, Date.now() - 7 * DAY);
    const ids = rows.filter(j => !nope.has(j.id) && !(j.deadline && j.deadline < today)).map(j => [j.id, this.subScore(s, j), j.pat]).filter(x => x[1] > 0)
      .sort((a, b) => b[1] - a[1] || b[2] - a[2]).map(x => x[0]).slice(0, 300);
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES(?,?)`, key, JSON.stringify({ at: Date.now(), ids }));
    return ids;
  }
  async subList(s, page, chat, mid, fresh, ad) {
    const ids = this.subListIds(s, fresh), per = 10, pages = Math.max(1, Math.ceil(ids.length / per));
    page = Math.min(Math.max(0, page), pages - 1);
    this.evAdd('bot_list', page ? 'page' : 'open');
    const back = [{ text: '🎯 اهتماماتي', callback_data: 'u:edit' }];
    if (!ids.length) {
      const t = '🔎 لا توجد فرص مطابقة لاختصاصك ومحافظتك خلال آخر 7 أيام.\nستصلك هنا فور نشرها، ويمكنك توسيع اختياراتك من «🎯 اهتماماتي».';
      return mid ? this.botShow(chat, mid, t, [back]) : this.tgApi('sendMessage', { chat_id: chat, text: t, reply_markup: { inline_keyboard: [back] } });
    }
    const pid = ids.slice(page * per, page * per + per);
    const byId = new Map(this.q(`SELECT id, title, org, text, govs, deadline, kind, created FROM jobs WHERE id IN (${pid.map(() => '?').join(',')})`, ...pid).map(r => [r.id, r]));
    const { esc } = this.chanFmt();
    const ago = t => { const h = Math.round((Date.now() - t) / 3600e3); return h < 1 ? 'الآن' : h < 24 ? `منذ ${h} ساعة` : h < 48 ? 'أمس' : `منذ ${Math.round(h / 24)} أيام`; };
    const gv = v => String(v || '').split(',').filter(k => k && !['unknown'].includes(k)).map(k => LABELS.govs[k]).filter(Boolean).slice(0, 2).join('، ');
    const dl = d => d ? d.slice(5).split('-').reverse().join('-') : '';
    const items = pid.map((id, i) => {
      const r = byId.get(id); if (!r) return '';
      const title = this.cleanText(this.unNorm(r.text, r.title)).slice(0, 90), org = r.org ? this.cleanText(this.unNorm(r.text, r.org)).slice(0, 40) : '';
      const meta = [org && '🏢 ' + esc(org), gv(r.govs) && '📍 ' + esc(gv(r.govs)), '🕒 ' + ago(r.created)].filter(Boolean).join(' • ');
      return `<b>${page * per + i + 1}. ${r.kind === 'tender' ? '📑 ' : ''}${esc(title)}</b>\n${meta}\n${r.deadline ? '⏳ آخر موعد ' + dl(r.deadline) + ' • ' : ''}<a href="${SITE}/j/${id}?c=bl">📄 التفاصيل والتقديم</a>`;
    }).filter(Boolean);
    const text = `🔎 <b>وجدنا ${ids.length} فرصة تناسبك</b> — صفحة ${page + 1} من ${pages}\n<i>آخر 7 أيام • الأنسب لاختصاصك ومحافظتك أولاً</i>\n\n${items.join('\n\n')}\n\n⚠️ لا تدفع أي مبلغ مقابل وظيفة.`;
    const nav = [];
    if (page > 0) nav.push({ text: '➡ السابق', callback_data: 'u:pg:' + (page - 1) });
    nav.push({ text: `${page + 1} / ${pages}`, callback_data: 'u:nop' });
    if (page < pages - 1) nav.push({ text: 'التالي ⬅', callback_data: 'u:pg:' + (page + 1) });
    const kb = [nav];
    if (ad) for (let i = 0; i < pid.length; i += 5) kb.push(pid.slice(i, i + 5).map((id, k) => ({ text: `✏️ ${page * per + i + k + 1}`, callback_data: 'ej:' + id })));
    kb.push(back);
    const body = { chat_id: chat, text: text.slice(0, 4090), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: kb } };
    if (mid) { const r = await this.tgApi('editMessageText', { ...body, message_id: mid }); if (r.ok || /not modified/.test(r.description || '')) return r; }
    return this.tgApi('sendMessage', body);
  }

  /** 4.1: «❌ لا تناسب اختصاصي» — 3 مشتركين (أو مشرف) على نفس الاختصاص ← يُزال من الإعلان ويتعلّم المصنّف */
  async subNotFit(q, s, jobId) {
    const ans = t => this.tgApi('answerCallbackQuery', { callback_query_id: q.id, text: t });
    const j = this.one(`SELECT id, title, specs, flags FROM jobs WHERE id=?`, jobId);
    if (!j) return ans('الفرصة لم تعد موجودة');
    const uid = String(q.from.id), js = String(j.specs || '').split(',').filter(x => x && x !== 'other');
    const mine = s.specs === 'all' ? [] : js.filter(x => String(s.specs || '').split(',').includes(x));
    const ad = this.tgAdmin(uid);
    for (const sp of mine.length ? mine : ['?']) this.run(`INSERT OR IGNORE INTO spec_votes(job_id,uid,spec,at) VALUES(?,?,?,?)`, jobId, uid, sp, Date.now());
    for (const sp of mine) this.evAdd('bot_nf', sp);
    if (!mine.length) this.evAdd('bot_nf', '?');
    let removed = [];
    for (const sp of mine) {
      const n = (this.one(`SELECT COUNT(DISTINCT uid) n FROM spec_votes WHERE job_id=? AND spec=?`, jobId, sp) || {}).n || 0;
      if (n >= 3 || ad) removed.push(sp);
    }
    if (removed.length) {
      const left = js.filter(x => !removed.includes(x));
      const fl = String(j.flags || '').split(',').filter(x => x && x !== 'sf'); fl.push('sf');
      this.run(`UPDATE jobs SET specs=?, flags=?, updated=? WHERE id=?`, left.length ? left.join(',') : 'other', fl.join(','), Date.now(), jobId);
      for (const sp of removed) { try { this.specUnlearn(j.title, sp); } catch (_) { /* */ } }
      this.evAdd('learn_auto', 'nf3', removed.length);
    }
    try { await this.tgApi('editMessageReplyMarkup', { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: { inline_keyboard: [[{ text: '📄 التفاصيل كاملة وطريقة التقديم', url: `${SITE}/j/${jobId}?c=bot` }]] } }); } catch (_) { /* */ }
    return ans(removed.length && ad ? '✔ أُزيل الاختصاص من الإعلان، والبوت يتعلّم منه' : '🙏 شكراً! لن تظهر لك هذه الفرصة في «فرصي»، والبوت يتعلّم من ملاحظتك');
  }

  /** 4.1: «أوقف أسبوعاً» ← يعود الاشتراك تلقائياً مع رسالة قصيرة */
  async subAutoResume() {
    const rows = this.q(`SELECT tg_id FROM bot_subs WHERE active=0 AND blocked=0 AND pause_until>0 AND pause_until<? LIMIT 25`, Date.now());
    for (const r of rows) {
      this.run(`UPDATE bot_subs SET active=1, pause_until=0 WHERE tg_id=?`, r.tg_id);
      this.evAdd('bot_resume', 'auto');
      const res = await this.tgApi('sendMessage', { chat_id: r.tg_id, text: '▶ انتهى الإيقاف المؤقت، وعادت فرص اختصاصك تصلك هنا.\nلتغيير طريقة الوصول أو الإيقاف: «🎯 اهتماماتي».', reply_markup: { inline_keyboard: [[{ text: '📋 فرصي', callback_data: 'u:ls:0' }, { text: '🎯 اهتماماتي', callback_data: 'u:edit' }]] } });
      if (res && res.error_code === 403) this.run(`UPDATE bot_subs SET blocked=1, active=0 WHERE tg_id=?`, r.tg_id);
    }
    return rows.length;
  }

  /** بعد نشر فرصة في القناة: تُضاف لطابور المشتركين المطابقين (الفوري) */
  subEnqueue(j) {
    const now = Date.now();
    for (const s of this.q(`SELECT * FROM bot_subs WHERE active=1 AND blocked=0 AND mode='instant'`)) if (this.subMatch(s, j)) this.run(`INSERT OR IGNORE INTO bot_q(tg_id,job_id,at) VALUES(?,?,?)`, s.tg_id, j.id, now);
  }

  subKb(j, s) {
    const rows = [[{ text: '📄 التفاصيل كاملة وطريقة التقديم', url: `${SITE}/j/${j.id}?c=bot` }]];
    if (s && j.kind !== 'tender' && s.specs && s.specs !== 'all') rows.push([{ text: '❌ لا تناسب اختصاصي', callback_data: 'u:nf:' + j.id }]);
    if (s && s.sl && j.kind !== 'tender' && this.assistOn()) rows.push([{ text: '✅ قدّمت', callback_data: 'u:ap:' + j.id }, { text: '🔖 احفظ', callback_data: 'u:sv:' + j.id }]);   // 4.2: لمن فعّل المساعد فقط
    return { inline_keyboard: rows };
  }

  async subSendJob(s, j) {
    j.keepContact = this.keepC(j);
    const text = j.kind === 'tender' ? this.chanTenderOne(j) : this.chanJobText(j);
    const r = await this.tgApi('sendMessage', { chat_id: s.tg_id, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: this.subKb(j, s) });
    return this.subAfterSend(s, r);
  }

  subAfterSend(s, r) {
    if (r.ok) { this.run(`UPDATE bot_subs SET last_sent=?, sent=sent+1 WHERE tg_id=?`, Date.now(), s.tg_id); this.evAdd('bot_deliver'); return 'ok'; }
    if (r.error_code === 403 || /blocked|deactivated|not found/i.test(r.description || '')) {
      this.run(`UPDATE bot_subs SET blocked=1, active=0 WHERE tg_id=?`, s.tg_id);
      this.run(`DELETE FROM bot_q WHERE tg_id=?`, s.tg_id);
      this.evAdd('bot_blocked');
      return 'gone';
    }
    if (r.error_code === 429) return 'wait';
    return 'err';
  }

  /** يرسل من الطابور ضمن ميزانية الطلبات (حد Cloudflare 50 طلباً فرعياً لكل تشغيل) */
  async subDrain(budget) {
    const rows = this.q(`SELECT q.tg_id, q.job_id FROM bot_q q ORDER BY q.at LIMIT ?`, budget);
    let n = 0, dayJobs = null;
    for (const x of rows) {
      const s = this.subGet(x.tg_id);
      if (!s || !s.active || s.blocked) { this.run(`DELETE FROM bot_q WHERE tg_id=?`, x.tg_id); continue; }
      let res;
      if (x.job_id === -1 || x.job_id === -2) {   // 4.2: أفضل فرص اليوم / تذكيرات — لمن فعّل المساعد فقط
        if (!s.sl || !this.assistOn()) res = 'ok';
        else { const r = x.job_id === -1 ? await this.slSend(s) : await this.rmSend(s); res = r && r.empty ? 'ok' : this.subAfterSend(s, r || {}); }
      } else if (x.job_id === 0) {   // الملخص اليومي
        if (!dayJobs) dayJobs = this.q(`SELECT j.* FROM chan_posted p JOIN jobs j ON j.id=p.job_id WHERE p.skip=0 AND p.at>? AND j.hidden=0 ORDER BY p.at`, Date.now() - DAY);   // مرة واحدة لكل الدفعة
        const js = dayJobs.filter(j => this.subMatch(s, j)).slice(0, 15);
        if (js.length) {
          const { esc } = this.chanFmt();
          const t = [`🌙 <b>فرص اليوم المناسبة لك (${js.length})</b>`, '', ...js.map((j, i) => `${i + 1}. <a href="${SITE}/j/${j.id}?c=bot">${esc(this.cleanText(this.unNorm(j.text, j.title)).slice(0, 80))}</a>${j.org ? ' — ' + esc(this.cleanText(this.unNorm(j.text, j.org)).slice(0, 40)) : ''}`), '', '⚠️ لا تدفع أي مبلغ مقابل وظيفة.'].join('\n');
          res = this.subAfterSend(s, await this.tgApi('sendMessage', { chat_id: s.tg_id, text: t.slice(0, 4000), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: [[{ text: '📋 كل فرصي (آخر 7 أيام)', callback_data: 'u:ls:0' }]] } }));
        } else res = 'ok';
      } else {
        const j = this.one(`SELECT * FROM jobs WHERE id=? AND hidden=0`, x.job_id);
        res = j ? await this.subSendJob(s, j) : 'ok';
      }
      if (res === 'wait') break;
      this.run(`DELETE FROM bot_q WHERE tg_id=? AND job_id=?`, x.tg_id, x.job_id);
      n++;
    }
    const left = this.one(`SELECT 1 x FROM bot_q LIMIT 1`) ? 1 : 0;   // 4.0.3: «هل بقي شيء؟» بصف واحد بدل عدّ الطابور كله
    return { n, left };
  }

  /** الساعة 8 مساءً بتوقيت دمشق: طابور الملخص اليومي لمشتركي «ملخص يومي» */
  subDaily() {
    const dm = new Date(Date.now() + 3 * 3600e3), day = dm.toISOString().slice(0, 10);
    if (dm.getUTCHours() < 20) return 0;
    const rows = this.q(`SELECT tg_id FROM bot_subs WHERE active=1 AND blocked=0 AND mode='daily' AND COALESCE(digest_day,'')<>?`, day);
    for (const r of rows) { this.run(`INSERT OR IGNORE INTO bot_q(tg_id,job_id,at) VALUES(?,0,?)`, r.tg_id, Date.now()); this.run(`UPDATE bot_subs SET digest_day=? WHERE tg_id=?`, day, r.tg_id); }
    return rows.length;
  }

  subStats(days) {
    const since = Date.now() - days * DAY, n = (sql, ...a) => (this.one(sql, ...a) || {}).n || 0;
    return {
      total: n(`SELECT COUNT(*) n FROM bot_subs WHERE active=1 AND blocked=0`),
      started: n(`SELECT COUNT(*) n FROM bot_subs`),
      fresh: n(`SELECT COUNT(*) n FROM bot_subs WHERE created>? AND active=1`, since),
      reached: n(`SELECT COUNT(*) n FROM bot_subs WHERE last_sent>?`, Date.now() - 7 * DAY),
      left: n(`SELECT COUNT(*) n FROM bot_subs WHERE blocked=1 OR (active=0 AND upd_done=1)`),
      delivered: this.evSum('bot_deliver', days),
    };
  }

  // ===== 3.3: الحماية — بلاغ احتيال، «احذف منشوري»، كشف طلب المال =====
  fraudy(text) { return /(رسوم (ال)?(تسجيل|اشتراك|قبول|ملف|تقديم|استمار[ةه])|ادفع|دفع مبلغ|تحويل مبلغ|مبلغ رمزي|ثمن (ال)?استمار[ةه]|سعر (ال)?استمار[ةه]|(ارسل|أرسل|تحويل|شحن) رصيد|كرت (شحن|رصيد)|حوال[ةه] (مالي[ةه]|بقيم[ةه]))/i.test(String(text || '')); }

  async jobReport(m, jobId, kind) {
    const j = this.one(`SELECT id,title,org,text,url FROM jobs WHERE id=?`, jobId);
    const send = t => this.tgApi('sendMessage', { chat_id: m.chat.id, text: t });
    if (!j) return send('هذا الإعلان لم يعد موجوداً.');
    const who = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ') + (m.from.username ? ' @' + m.from.username : '');
    const title = this.unNorm(j.text, j.title);
    if (kind === 'report') {
      const dup = this.one(`SELECT 1 FROM flags WHERE job_id=? AND email=?`, jobId, 'tg:' + m.from.id);
      if (!dup) this.run(`INSERT OR IGNORE INTO flags(job_id,email,created) VALUES(?,?,?)`, jobId, 'tg:' + m.from.id, Date.now());
      this.evAdd('fraud_report');
      await send('🙏 شكراً لك — وصل بلاغك للإدارة وسنراجع الإعلان بسرعة.\nتذكير: لا تدفع أي مبلغ مقابل وظيفة.');
      if (!dup) await this.notifyAdmins(`🚨 بلاغ احتيال على فرصة:\n${title}\n${j.org || ''}\nمن: ${who}\n${SITE}/j/${jobId}`, [[{ text: '🚫 إخفاء وحذف المنشور', callback_data: `jx:${jobId}` }, { text: '✔ سليم', callback_data: `jk:${jobId}` }]]);
    } else {
      this.evAdd('del_request');
      await send('📨 وصل طلب حذف إعلانك للإدارة، وسيُحذف بعد التحقق. شكراً لك.');
      await this.notifyAdmins(`🗑 طلب حذف من صاحب الإعلان:\n${title}\n${j.org || ''}\nمن: ${who}\n${SITE}/j/${jobId}`, [[{ text: '🗑 احذفه', callback_data: `jx:${jobId}` }, { text: 'تجاهل', callback_data: `jk:${jobId}` }]]);
    }
  }

  /** إخفاء فرصة وحذف منشورها من القناة (أو إزالتها من منشور مناقصات الجهة) */
  async jobKill(jobId) {
    this.run(`UPDATE jobs SET hidden=1, updated=? WHERE id=?`, Date.now(), jobId);
    this.run(`DELETE FROM bot_q WHERE job_id=?`, jobId);
    const p = this.one(`SELECT msg_id FROM chan_posted WHERE job_id=? AND msg_id>0`, jobId);
    if (!p) return 'hidden';
    const cfg = this.chanCfg();
    const others = this.q(`SELECT j.* FROM chan_posted c JOIN jobs j ON j.id=c.job_id WHERE c.msg_id=? AND c.job_id<>? AND j.hidden=0`, p.msg_id, jobId);
    this.run(`UPDATE chan_posted SET skip=1 WHERE job_id=?`, jobId);
    this._cmap = null;
    if (others.length) {
      const r = await this.tgApi('editMessageText', { chat_id: cfg.chat, message_id: p.msg_id, text: others.length > 1 ? this.chanTenderGroup(others, SITE) : this.chanTenderOne(others[0]), parse_mode: 'HTML', disable_web_page_preview: true });
      return r.ok ? 'edited' : 'hidden';
    }
    const r = await this.tgApi('deleteMessage', { chat_id: cfg.chat, message_id: p.msg_id });
    return r.ok ? 'deleted' : 'hidden';
  }

  // ===== 3.2: إحصائيات الأحداث (أعداد فقط بلا هوية) =====
  dayDm(off = 0) { return new Date(Date.now() + 3 * 3600e3 - off * DAY).toISOString().slice(0, 10); }
  evAdd(k, v = '', n = 1) {
    const st = ALS.getStore(), prev = st && st.sub; if (st) st.sub = 'ev';
    try { this.run(`INSERT INTO ev(day,k,v,n) VALUES(?,?,?,?) ON CONFLICT(day,k,v) DO UPDATE SET n=n+excluded.n`, this.dayDm(), k, String(v || '').slice(0, 30), n); } catch (_) { /* */ }
    if (st) st.sub = prev;
  }
  evSet(k, n, v = '') { this.run(`INSERT OR REPLACE INTO ev(day,k,v,n) VALUES(?,?,?,?)`, this.dayDm(), k, v, n); }
  evSumSub(k, v, days) { return (this.one(`SELECT SUM(n) n FROM ev WHERE k=? AND v=? AND day>?`, k, v, this.dayDm(days)) || {}).n || 0; }
  evSum(k, days) { return (this.one(`SELECT SUM(n) n FROM ev WHERE k=? AND day>?`, k, this.dayDm(days)) || {}).n || 0; }
  evBy(k, days) { return this.q(`SELECT v, SUM(n) n FROM ev WHERE k=? AND day>? GROUP BY v ORDER BY n DESC`, k, this.dayDm(days)); }
  jobEv(id, k) { try { this.run(`INSERT INTO job_ev(job_id,k,n) VALUES(?,?,1) ON CONFLICT(job_id,k) DO UPDATE SET n=n+1`, id, k); } catch (_) { /* */ } }

  // ===== 3.2: صفحة التحميل + رابط APK المباشر + ملف التطبيق في تيليغرام =====
  async relLatest(force) {
    let c = null; try { c = JSON.parse((this.one(`SELECT v FROM meta WHERE k='rel_cache'`) || {}).v || 'null'); } catch (_) { /* */ }
    if (c && !force && Date.now() - c.at < 20 * 60e3) return c;
    try {
      const r = await fetch(GH_LATEST, { headers: { 'User-Agent': 'wazifati-worker', Accept: 'application/vnd.github+json' } });
      if (!r.ok) return c;
      const j = await r.json();
      const a = (j.assets || []).find(x => /\.apk$/i.test(x.name));
      if (!a) return c;
      const notes = String(j.body || '').split('\n').map(x => x.replace(/^[\s*\-•]+/, '').trim())
        .filter(x => x && !/^(#|التثبيت|\*\*التثبيت)/.test(x) && !/apk|github/i.test(x)).slice(0, 6);
      c = { at: Date.now(), tag: String(j.tag_name || '').replace(/^v/, ''), url: a.browser_download_url, name: a.name, size: a.size, date: String(j.published_at || '').slice(0, 10), notes };
      this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('rel_cache',?)`, JSON.stringify(c));
    } catch (_) { /* */ }
    return c;
  }

  async downloadPage(url) {
    const from = String(url.searchParams.get('from') || 'direct').replace(/[^\w-]/g, '').slice(0, 20) || 'direct';
    const ref = this.inviteCode(url.searchParams.get('ref'));
    this.evAdd('dl_page', from);
    const rel = await this.relLatest() || {};
    const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const mb = rel.size ? (rel.size / 1048576).toFixed(1) + ' ميغا' : '';
    const chan = this.chanCfg().chat.replace(/^@/, '');
    const bot = (this.one(`SELECT v FROM meta WHERE k='tg_bot_user'`) || {}).v || 'wazifati_bot';
    const qr = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(SITE + '/download?from=qr')}`;
    const html = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>تحميل تطبيق وظيفتي</title><meta property="og:title" content="تحميل تطبيق وظيفتي — فرص العمل في سوريا"><meta property="og:description" content="تطبيق مجاني يجمع فرص العمل والمناقصات في سوريا حسب اختصاصك ومحافظتك.">
<style>body{font-family:system-ui,sans-serif;max-width:560px;margin:auto;padding:16px;line-height:1.8;color:#1c2333;background:#f4f6fb}.c{background:#fff;border-radius:16px;padding:18px;margin:12px 0;box-shadow:0 1px 4px #0001}
h1{font-size:24px;margin:4px 0}.m{color:#5a6477;font-size:14px}.b{display:block;text-align:center;padding:16px;border-radius:14px;margin:10px 0;font-weight:800;font-size:18px;text-decoration:none}.p{background:#1565C0;color:#fff}.s{background:#e8effb;color:#1565C0;font-size:15px;padding:12px}
ol{padding-right:20px;margin:6px 0}li{margin:6px 0}.w{background:#fff6e5;border-right:4px solid #e65100;padding:10px 12px;border-radius:10px}details{margin:8px 0}summary{font-weight:700;cursor:pointer}.q{text-align:center}</style>
<div class="c" style="text-align:center"><div style="font-size:46px">💼</div><h1>وظيفتي</h1><div class="m">فرص العمل والمناقصات في سوريا — حسب اختصاصك ومحافظتك، مجاناً</div>
${ref ? '<div class="m" style="margin-top:8px">🎁 دعاك صديق إلى «وظيفتي»</div>' : ''}<a class="b p" href="/apk?from=${esc(from)}${ref ? '&ref=' + ref : ''}">⬇ تحميل التطبيق${mb ? ' (' + mb + ')' : ''}</a>
<div class="m">${rel.tag ? 'الإصدار ' + esc(rel.tag) + (rel.date ? ' • ' + esc(rel.date) : '') : ''} • أندرويد 8 فما فوق</div></div>
<div class="c"><b>📲 طريقة التثبيت</b><ol><li>اضغط زر التحميل وانتظر انتهاء التنزيل.</li><li>افتح الملف من الإشعار أو من «التنزيلات».</li><li>إن طُلب منك: اسمح بـ<b>«التثبيت من هذا المصدر»</b> ثم ارجع واضغط «تثبيت».</li><li>افتح التطبيق من الزر التالي واختر اختصاصك ومحافظتك ✅</li></ol><a class="b s" href="intent://i/${esc(from)}${ref ? '/' + ref : ''}#Intent;scheme=wazifati;package=com.feras.wazifati;S.browser_fallback_url=${encodeURIComponent(SITE + '/download?from=' + from + (ref ? '&ref=' + ref : ''))};end">✅ ثبّتُّه — افتح التطبيق</a>
<div class="w"><b>🛡 إن ظهر تحذير Google Play Protect:</b><br>اضغط <b>«مزيد من التفاصيل»</b> ثم <b>«التثبيت على أي حال»</b>. التحذير يظهر لأن التطبيق غير منشور على متجر Google Play، وهذا طبيعي.</div>
<details><summary>❓ ظهرت رسالة «التطبيق لم يُثبَّت»</summary><ul><li>إن كانت عندك نسخة قديمة: احذفها أولاً ثم ثبّت الجديدة.</li><li>تأكد من وجود مساحة فارغة (50 ميغا على الأقل).</li><li>أعد تنزيل الملف إن انقطع التحميل.</li></ul></details>
<details><summary>❓ لا أجد الملف بعد التحميل</summary><p class="m">افتح تطبيق «الملفات» ← «التنزيلات» وابحث عن ${esc(rel.name || 'Wazifati.apk')}.</p></details>
<details><summary>❓ أفضّل التحميل من تيليغرام</summary><p class="m">افتح البوت واضغط «ابدأ»، فيصلك ملف التطبيق مباشرة.</p><a class="b s" href="https://t.me/${esc(bot)}?start=apk">🤖 استلم الملف من البوت</a></details></div>
${(rel.notes || []).length ? `<div class="c"><b>✨ الجديد في هذه النسخة</b><ul>${rel.notes.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
<div class="c"><a class="b s" href="https://t.me/${esc(chan)}">📣 تابع قناة الوظائف على تيليغرام</a><div class="q"><img src="${qr}" width="150" height="150" alt="QR"><div class="m">امسح الرمز لفتح هذه الصفحة على هاتف آخر</div></div></div>
<div class="c m" style="text-align:center">تطوير: ${DEV_NAME} • <a href="tel:${DEV_PHONE}">📞 ${DEV_PHONE}</a> • <a href="https://wa.me/${DEV_WA}">💬 واتساب</a><br><a href="/privacy">الخصوصية</a></div></html>`;
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }

  /** ينزّل ملف الـAPK عبر خادمنا (اسم ملف واضح، ويعمل حتى لو كان GitHub بطيئاً في المتصفح) */
  async apkFile(url, req) {
    const from = String(url.searchParams.get('from') || 'direct').replace(/[^\w-]/g, '').slice(0, 20) || 'direct';
    const rel = await this.relLatest();
    if (!rel || !rel.url) return Response.redirect('https://github.com/makanona-team/wazifati/releases/latest', 302);
    this.evAdd('apk', from);
    try {   // 4.3: لمعرفة مصدر التثبيت: بصمة مشفّرة للعنوان تُحذف خلال يومين (لا نحفظ العنوان نفسه)
      const h = await this.ipTag(req);
      if (h && !this.rlHit(req, 'apk', 30, 3000)) { this.run(`DELETE FROM dl_ref WHERE at<?`, Date.now() - 2 * DAY); this.run(`INSERT OR REPLACE INTO dl_ref(h,src,ref,at) VALUES(?,?,?,?)`, h, from, this.inviteCode(url.searchParams.get('ref')), Date.now()); }
    } catch (_) { /* */ }
    try {
      const r = await fetch(rel.url, { headers: { 'User-Agent': 'wazifati-worker' } });
      if (!r.ok || !r.body) return Response.redirect(rel.url, 302);
      const h = { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Disposition': `attachment; filename="Wazifati-${rel.tag || 'latest'}.apk"`, 'Cache-Control': 'no-store' };
      if (r.headers.get('content-length')) h['Content-Length'] = r.headers.get('content-length');
      return new Response(r.body, { headers: h });
    } catch (_) { return Response.redirect(rel.url, 302); }
  }

  /** يرسل ملف التطبيق عبر البوت (file_id محفوظ لكل نسخة لتسريع الإرسال) */
  /** رفع ملف APK من GitHub إلى تيليغرام (حتى 50 ميغا) */
  async tgUploadDoc(chatId, rel, cap, extra) {
    try {
      if (rel.size && rel.size > 49.5 * 1024 * 1024) return { ok: false, description: 'الملف أكبر من 50 ميغا' };
      const f = await fetch(rel.url, { headers: { 'User-Agent': 'wazifati-worker' }, redirect: 'follow' });
      if (!f.ok) return { ok: false, description: 'GitHub ' + f.status };
      const buf = await f.arrayBuffer();
      const fd = new FormData();
      fd.append('chat_id', String(chatId));
      fd.append('caption', cap); fd.append('parse_mode', 'HTML');
      for (const [k, v] of Object.entries(extra || {})) fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      fd.append('document', new Blob([buf], { type: 'application/vnd.android.package-archive' }), rel.name || `wazifati-${rel.tag}.apk`);
      const r = await fetch(`https://api.telegram.org/bot${this.env.TG_BOT_TOKEN}/sendDocument`, { method: 'POST', body: fd });
      return await r.json().catch(() => ({ ok: false, description: 'رد غير مفهوم ' + r.status }));
    } catch (e) { return { ok: false, description: String(e).slice(0, 150) }; }
  }

  async apkSend(chatId, extra) {
    const rel = await this.relLatest();
    if (!rel || !rel.url) return { ok: false };
    let fid = null; try { const x = JSON.parse((this.one(`SELECT v FROM meta WHERE k='apk_tg'`) || {}).v || 'null'); if (x && x.tag === rel.tag) fid = x.fid; } catch (_) { /* */ }
    const cap = `📲 <b>تطبيق وظيفتي ${rel.tag}</b>\n\nطريقة التثبيت:\n1️⃣ اضغط الملف لتنزيله ثم افتحه.\n2️⃣ اسمح بـ«التثبيت من هذا المصدر» إن طُلب.\n3️⃣ إن ظهر تحذير Play Protect: «مزيد من التفاصيل» ← «التثبيت على أي حال».\n\nشرح مفصّل وحلول المشاكل: ${SITE}/download?from=bot`;
    let res;
    if (fid) res = await this.tgApi('sendDocument', { chat_id: chatId, document: fid, caption: cap, parse_mode: 'HTML', ...(extra || {}) });
    if (!res || !res.ok) {
      // 4.1: تيليغرام لا يقبل ملف APK برابطه ← يُنزَّل من GitHub ويُرفع كملف مرة لكل نسخة، ثم يُرسل برقمه
      res = await this.tgUploadDoc(chatId, rel, cap, extra);
      if (res.ok && res.result && res.result.document) { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('apk_tg',?)`, JSON.stringify({ tag: rel.tag, fid: res.result.document.file_id })); this.evAdd('apk_tg', 'upload'); }
    }
    this.evAdd('apk_tg', res.ok ? 'ok' : 'fail');
    if (!res.ok && !extra) {   // بدل الصمت: صفحة التحميل
      await this.tgApi('sendMessage', { chat_id: chatId, text: `📲 تطبيق وظيفتي ${rel.tag}\nتعذّر إرسال الملف هنا الآن، نزّله من صفحة التحميل 👇`, reply_markup: { inline_keyboard: [[{ text: '📥 صفحة التحميل', url: `${SITE}/download?from=bot` }]] } });
      this.ctx.waitUntil(this.notifyAdmins(`⚠️ تعذّر إرسال ملف التطبيق ${rel.tag} من البوت: ${String(res.description || res.err || '').slice(0, 150)}\nأُعطي المستخدم رابط صفحة التحميل.`));
    }
    return res;
  }

  /** ملف التطبيق مثبّت أعلى القناة ويُستبدل عند كل نسخة منشورة */
  async apkPin(cfg) {
    const rel = await this.relLatest();
    if (!rel || !rel.tag) return 'no-rel';
    let st = {}; try { st = JSON.parse((this.one(`SELECT v FROM meta WHERE k='apk_pin'`) || {}).v || '{}'); } catch (_) { /* */ }
    if (st.tag === rel.tag || (st.fail && Date.now() - st.fail < 6 * 3600e3 && st.ftag === rel.tag)) return 'same';
    const res = await this.apkSend(cfg.chat, { disable_notification: true });
    if (!res.ok) { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('apk_pin',?)`, JSON.stringify({ ...st, fail: Date.now(), ftag: rel.tag })); return 'send-fail: ' + (res.description || ''); }
    const mid = res.result.message_id;
    this.chanMsg(mid, 'apk');
    const pin = await this.tgApi('pinChatMessage', { chat_id: cfg.chat, message_id: mid, disable_notification: true });
    if (st.mid) this.ctx.waitUntil(this.tgApi('unpinChatMessage', { chat_id: cfg.chat, message_id: st.mid }));
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('apk_pin',?)`, JSON.stringify({ tag: rel.tag, mid }));
    if (!pin.ok) this.ctx.waitUntil(this.notifyAdmins(`📌 أُرسل ملف التطبيق ${rel.tag} إلى القناة لكن تعذّر تثبيته: ${pin.description || ''}\nأعطِ البوت صلاحية «تثبيت الرسائل» في القناة.`));
    return 'pinned ' + rel.tag;
  }

  async subsDaily(cfg) {
    const today = this.dayDm();
    if ((this.one(`SELECT n FROM ev WHERE day=? AND k='chan_subs'`, today) || {}).n) return;
    const r = await this.tgApi('getChatMemberCount', { chat_id: cfg.chat });
    if (r.ok) this.evSet('chan_subs', r.result);
  }

  /** يضبط الـwebhook (مرة) مع callback_query لأزرار لوحة التحكم */
  async ensureHook(origin) {
    if (!this.env.TG_BOT_TOKEN) return;
    const hook = origin + '/tg/webhook';
    if ((this.one(`SELECT v FROM meta WHERE k='tg_hook'`) || {}).v === hook && (this.one(`SELECT v FROM meta WHERE k='tg_hook_v'`) || {}).v === '3') return;
    const r = await this.tgApi('setWebhook', { url: hook, secret_token: await this.tgSecret(), allowed_updates: ['message', 'callback_query', 'inline_query'] });
    if (!r.ok) return;
    const me = await this.tgApi('getMe');
    if (me.ok) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('tg_bot_user',?)`, me.result.username);
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('tg_hook',?)`, hook);
    this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('tg_hook_v','3')`);
    await this.tgApi('setMyCommands', { commands: [{ command: 'start', description: 'ابدأ / تحميل التطبيق' }] });
  }

  // ===== 3.2: أزرار التقديم في صفحة الفرصة (تُعدّ الضغطات عبر /go) =====
  jobButtons(r) {
    const T = String(r.text || ''), out = [];
    const tgLink = u => /(^|\/\/)(t\.me|telegram\.me)\//i.test(String(u || ''));
    if (r.apply && /^https?:/i.test(r.apply) && !tgLink(r.apply)) out.push({ k: 'link', label: r.kind === 'tender' ? '📝 وثائق المناقصة' : '📝 رابط التقديم', href: r.apply, cls: 'p' });
    const emails = [...new Set([...(T.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []), ...(/^mailto:/i.test(r.apply || '') ? [r.apply.slice(7).split('?')[0]] : [])])].slice(0, 2);
    for (const m of emails) out.push({ k: 'mail', label: `📧 إرسال إيميل إلى ${m}`, href: `mailto:${m}?subject=${encodeURIComponent('طلب توظيف: ' + (r.title || ''))}`, cls: 'p' });
    const isWa = /(واتس|whats ?app)/i.test(T);
    const phones = [...new Set((T.match(/(?:\+|00)?963[\s-]?9\d(?:[\s-]?\d){7}|\b09\d(?:[\s-]?\d){7}\b/g) || []).map(x => x.replace(/[\s-]/g, '')))].slice(0, 2);
    for (const ph of phones) {
      const intl = ph.replace(/^(\+|00)/, '').replace(/^0/, '963');
      if (isWa) out.push({ k: 'wa', label: `💬 واتساب ${ph}`, href: `https://wa.me/${intl}`, cls: 'p' });
      out.push({ k: 'call', label: `📞 اتصال ${ph}`, href: `tel:+${intl}`, cls: 's' });
    }
    for (const w of [...new Set(T.match(/wa\.me\/\d+/g) || [])].slice(0, 1)) out.push({ k: 'wa', label: '💬 مراسلة واتساب', href: 'https://' + w, cls: 'p' });
    for (const u of [...new Set(T.match(/https?:\/\/[^\s<>"'()]+/g) || [])]) {
      const x = u.replace(/[.,،؛;:!?)]+$/, '');
      if (/(docs\.google\.com\/forms|forms\.gle|kobotoolbox|forms\.office\.com|jotform|typeform)/i.test(x) && !out.some(o => o.href === x)) { out.push({ k: 'form', label: '📋 نموذج التقديم', href: x, cls: 'p' }); break; }
    }
    return out;
  }

  goApply(id, i) {
    const r = this.one(`SELECT * FROM jobs WHERE id=?`, id);
    const b = r ? this.jobButtons(r)[i] : null;
    if (!b) return Response.redirect(`${SITE}/j/${id}`, 302);
    this.evAdd('apply_click', b.k); this.jobEv(id, 'apply');
    return new Response(null, { status: 302, headers: { Location: b.href, 'Cache-Control': 'no-store' } });
  }

  // ===== 3.2: تنبيهات لكل الأدمنية المربوطين بالبوت =====
  adminChats() {
    const ids = new Set();
    if (this.env.TG_CHAT_ID) ids.add(String(this.env.TG_CHAT_ID));
    for (const r of this.q(`SELECT l.tg_id FROM tg_links l JOIN accounts a ON a.email=l.email WHERE a.role='admin' AND a.status='active'`)) ids.add(String(r.tg_id));
    for (const r of this.q(`SELECT email FROM accounts WHERE role='admin' AND status='active' AND email LIKE 'tg%@telegram.user'`)) ids.add(r.email.replace(/^tg|@telegram\.user$/g, ''));
    const muted = new Set(this.q(`SELECT tg_id FROM tg_links WHERE mute=1`).map(x => String(x.tg_id)));
    return [...ids].filter(x => !muted.has(x));
  }
  async notifyAdmins(text, kb) {
    if (!this.env.TG_BOT_TOKEN) return;
    for (const id of this.adminChats()) {
      try { await this.tgApi('sendMessage', { chat_id: id, text: String(text).slice(0, 3500), ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) }); } catch (_) { /* */ }
    }
  }
  tgAdmin(tgId) {
    tgId = String(tgId);
    if (this.env.TG_CHAT_ID && tgId === String(this.env.TG_CHAT_ID)) return { email: FIRST_ADMIN, owner: 1 };
    const l = this.one(`SELECT email FROM tg_links WHERE tg_id=?`, tgId);
    for (const email of [l && l.email, `tg${tgId}@telegram.user`].filter(Boolean)) {
      const a = this.one(`SELECT email, role, status FROM accounts WHERE email=?`, email);
      if (a && a.role === 'admin' && a.status === 'active') return { email: a.email, owner: a.email === FIRST_ADMIN ? 1 : 0 };
    }
    return null;
  }

  async tgLinkStart(url, me) {
    if (!this.env.TG_BOT_TOKEN) throw new HttpErr(503, 'البوت غير مهيأ على الخادم');
    await this.ensureHook(url.origin);
    const nonce = crypto.randomUUID().replace(/-/g, '');
    this.run(`DELETE FROM tg_link_req WHERE created < ?`, Date.now() - 15 * 60e3);
    this.run(`INSERT INTO tg_link_req(nonce,email,created) VALUES(?,?,?)`, nonce, me.email, Date.now());
    const bot = (this.one(`SELECT v FROM meta WHERE k='tg_bot_user'`) || {}).v || 'wazifati_bot';
    const linked = this.one(`SELECT tg_id FROM tg_links WHERE email=?`, me.email);
    return json({ link: `https://t.me/${bot}?start=link_${nonce}`, linked: !!linked });
  }

  // ===== 3.2: ملخصات وإحصائيات نصية (للبوت والملخص اليومي والتطبيق) =====
  summaryText(days) {
    const since = Date.now() - days * DAY, n = (sql, ...a) => (this.one(sql, ...a) || {}).n || 0;
    const jobs = n(`SELECT COUNT(*) n FROM jobs WHERE created>? AND COALESCE(kind,'job')='job' AND COALESCE(hidden,0)=0`, since);
    const tenders = n(`SELECT COUNT(*) n FROM jobs WHERE created>? AND kind='tender'`, since);
    const learn = n(`SELECT COUNT(*) n FROM learn WHERE created>?`, since);
    const newAcc = n(`SELECT COUNT(*) n FROM accounts WHERE created>?`, since), active = n(`SELECT COUNT(*) n FROM accounts WHERE last_seen>?`, since), totalAcc = n(`SELECT COUNT(*) n FROM accounts`);
    const newInst = n(`SELECT COUNT(*) n FROM installs WHERE first_seen>?`, since), activeInst = n(`SELECT COUNT(*) n FROM installs WHERE last_seen>?`, since);
    const crashes = n(`SELECT COUNT(*) n FROM client_reports WHERE last_seen>? AND resolved=0`, since);
    const top = this.q(`SELECT src, COUNT(*) n FROM jobs WHERE created>? GROUP BY src ORDER BY n DESC LIMIT 3`, since);
    const vers = this.q(`SELECT app_ver v, COUNT(*) n FROM installs WHERE last_seen>? AND app_ver<>'' GROUP BY app_ver ORDER BY n DESC LIMIT 4`, since);
    const per = days === 1 ? 'اليوم' : days <= 10 ? `آخر ${days} أيام` : `آخر ${days} يوماً`;
    return [`📊 ملخص ${per}`,
      `💼 فرص جديدة: ${jobs} • 📑 مناقصات: ${tenders} • 🎓 تعلّم: ${learn}`,
      `👥 حسابات جديدة: ${newAcc} • نشطون: ${active} • المجموع: ${totalAcc}`,
      `📲 تثبيتات جديدة: ${newInst} • أجهزة نشطة: ${activeInst}`,
      vers.length ? '🔢 النسخ: ' + vers.map(v => `${v.v} (${v.n})`).join('، ') : '',
      crashes ? `💥 أخطاء غير محلولة: ${crashes}` : '✅ لا أخطاء جديدة',
      top.length ? '🏆 الأكثر إضافة: ' + top.map(t => `${t.src} (${t.n})`).join('، ') : '',
    ].filter(Boolean).join('\n');
  }

  reachText(days) {
    const since = Date.now() - days * DAY, n = (sql, ...a) => (this.one(sql, ...a) || {}).n || 0;
    const FROM = SRC_NAMES;
    const by = k => this.evBy(k, days).map(x => `${FROM[x.v] || x.v || 'مباشر'} ${x.n}`).join('، ');
    const page = this.evSum('dl_page', days), apk = this.evSum('apk', days), botf = this.evSum('bot_apk', days);
    const inst = n(`SELECT COUNT(*) n FROM installs WHERE first_seen>?`, since), acc = n(`SELECT COUNT(*) n FROM accounts WHERE created>?`, since);
    const subsNow = (this.one(`SELECT n FROM ev WHERE k='chan_subs' ORDER BY day DESC LIMIT 1`) || {}).n || 0;
    const subsThen = (this.one(`SELECT n FROM ev WHERE k='chan_subs' AND day<=? ORDER BY day DESC LIMIT 1`, this.dayDm(days)) || {}).n;
    const posts = this.evSum('chan_post', days);
    const spN = this.evSum('speed_n', days), spAvg = spN ? Math.round(this.evSum('speed', days) / spN) : 0;
    const views = this.evSum('job_view', days), chView = (this.one(`SELECT SUM(n) n FROM ev WHERE k='job_view' AND v='ch' AND day>?`, this.dayDm(days)) || {}).n || 0;
    const clicks = this.evSum('apply_click', days);
    const KN = { mail: '📧', call: '📞', wa: '💬', link: '🔗', form: '📋' };
    const ck = this.evBy('apply_click', days).map(x => `${KN[x.v] || x.v} ${x.n}`).join(' ');
    const topPost = this.one(`SELECT p.views, j.title, j.text FROM chan_posted p JOIN jobs j ON j.id=p.job_id WHERE p.at>? AND p.views>0 ORDER BY p.views DESC LIMIT 1`, since);
    const topJobs = this.q(`SELECT e.job_id, e.n, j.title, j.text FROM job_ev e JOIN jobs j ON j.id=e.job_id WHERE e.k='view' AND j.created>? ORDER BY e.n DESC LIMIT 3`, since - 14 * DAY);
    // طلبات المستخدمين (من «طلباتي» — أعداد فقط)
    const ST = { applied: 0, contact: 0, interview: 0, accepted: 0, rejected: 0 };
    for (const r of this.q(`SELECT prefs FROM accounts WHERE prefs LIKE '%"apps"%'`)) {
      try { for (const a of Object.values(JSON.parse(r.prefs).apps || {})) if ((a.u || 0) > since && ST[a.s] != null) ST[a.s]++; } catch (_) { /* */ }
    }
    const rv = this.evBy('review', days).reduce((o, x) => (o[x.v] = x.n, o), {});
    const per = days === 1 ? 'اليوم' : days <= 10 ? `آخر ${days} أيام` : `آخر ${days} يوماً`;
    const bs = this.subStats(days);
    return [`📈 الوصول — ${per}`,
      `🎯 مشتركو البوت: ${bs.total} (جدد ${bs.fresh}) • وصلتهم فرصة مطابقة هذا الأسبوع: ${bs.reached} • رسائل فرص: ${bs.delivered}`,
      (() => { const L = this.libStats(); return L.total ? `📚 المكتبة: ${L.total} ملف • ✅ مجاني ${L.free} (منشور ${L.pub}) • ⚠️ محمي ${L.prot} • ❔ غير معروف ${L.unk} • 🗄 مؤرشف ${L.arch} • 🤖 عند البوت ${L.bot} • 🎓 من قنوات التعلّم ${L.chan} • 🔎 من البحث ${L.srch} (جديد في الفترة: ${this.evSum('lib_chan', days)} + ${this.evSum('lib_srch_new', days)}، استعلامات ${this.evSum('lib_srch_q', days)}) • 📥 أُرسل للمشتركين ${this.evSum('lib_send', days)}` : ''; })(),
      (() => { const n = this.evSum('rr', days); return n ? `📊 القراءات (حد Cloudflare): ${(n / 1e6).toFixed(2)} مليون${days > 1 ? ' (متوسط ' + (n / days / 1e6).toFixed(2) + ' يومياً)' : ''} • اليوم ${Math.round(100 * this.readsToday().n / 5e6)}% من الحد` : ''; })(),
      (() => { const rs = this.q(`SELECT k, state, paused, flood_until FROM rdr`); if (!rs.length) return ''; const w = rs.filter(r => r.state === 'ok' && !r.paused && !(r.flood_until > Date.now())).length;
        return `👥 حسابات القراءة: ${w} يعمل من ${rs.length} • 📖 قرأ ${this.evSum('rdr_read', days)} • 🗄 أرشف ${this.evSum('rdr_arch', days)} • 🔎 بحث ${this.evSum('rdr_srch', days)} • ➕ أُضيف ${this.evSum('rdr_added', days)}`; })(),
      (() => { const f = this.evSum('disc_found', days), a = this.evSum('disc_added', days), ig = this.evSum('disc_ignored', days); const got = this.q(`SELECT d.title, (SELECT COUNT(*) FROM jobs j JOIN sources s ON s.id=d.source_id WHERE j.src=s.name AND j.created>?) n FROM disc d WHERE d.state=1 ORDER BY n DESC LIMIT 3`, since); return (f || a || ig || got.length) ? `📡 اكتشاف القنوات: فُحصت ${f} • أُضيفت ${a} • تُجوهلت ${ig}${got.length ? ' • الأكثر جلباً: ' + got.map(g => `${g.title} (${g.n})`).join('، ') : ''}` : ''; })(),
      `⬇ صفحة التحميل: ${page} زيارة${page ? ' (' + by('dl_page') + ')' : ''}`,
      `📦 تحميلات: ${apk}${apk ? ' (' + by('apk') + ')' : ''} • 🤖 ملفات من البوت: ${botf}`,
      `📲 تثبيتات جديدة: ${inst} • 👤 حسابات جديدة: ${acc}`,
      (() => { const F = { gov: 'المحافظة', cat: 'التصنيف', int: 'اهتماماتي', new: 'الجديد', exp: 'إخفاء المنتهي', shared: 'المشاركات', sort: 'الترتيب' }, o = this.evSumSub('flt', 'open', days); const u = Object.keys(F).map(k => [F[k], this.evSumSub('flt', k, days)]).filter(x => x[1]).sort((a, b) => b[1] - a[1]); return o ? `⚙️ زر الفلتر: فُتح ${o} • طُبّق ${this.evSumSub('flt', 'apply', days)}${u.length ? ' • الأكثر: ' + u.slice(0, 4).map(x => `${x[0]} ${x[1]}`).join('، ') : ''}` : ''; })(),
      (() => { const x = this.evSum('rl_block', days), e = this.evSum('bot_err', days); return x + e ? `🚦 طلبات مشبوهة مُنعت: ${x} • أخطاء البوت: ${e}` : ''; })(),
      (() => { const d = this.evSumSub('upd_fix', 'done', days), r = this.evSumSub('upd_fix', 'restart', days); return d + r ? `🩹 تحديثات عالقة أُصلحت تلقائياً: ${d + r} (أكمل ${d} • أعاد التنزيل ${r})` : ''; })(),
      (() => { const x = this.evBy('inst_src', days); return x.length ? `📍 مصدر التثبيتات: ${x.map(r => `${FROM[r.v] || r.v} ${r.n}`).join('، ')}` : ''; })(),
      (() => { const S = v => this.evSumSub('invite', v, days), o = S('open'), j = S('app') + S('bot'); return S('new') + o + j ? `🎁 دعوات الأصدقاء: روابط جديدة ${S('new')} • فُتحت ${o} • انضموا ${j}` : ''; })(),
      `🔻 التحويل: ${page} زيارة ← ${apk + botf} تحميل ← ${inst} تثبيت ← ${acc} حساب`,
      `📣 القناة: ${subsNow} مشترك${subsThen != null ? ` (${subsNow - subsThen >= 0 ? '+' : ''}${subsNow - subsThen})` : ''} • منشورات: ${posts}`,
      spN ? `⚡ سرعة النشر: متوسط ${spAvg < 60 ? spAvg + ' دقيقة' : (spAvg / 60).toFixed(1) + ' ساعة'} من نشر المصدر حتى قناتنا (${spN} منشور)` : '',
      topPost ? `👁 أكثر منشور مشاهدة: ${this.unNorm(topPost.text, topPost.title).slice(0, 50)} (${topPost.views})` : '',
      `🧲 صفحات الفرص: ${views} زيارة (من القناة ${chView})`,
      `✋ ضغطات التقديم: ${clicks}${ck ? ' — ' + ck : ''}`,
      topJobs.length ? '🔥 الأكثر زيارة: ' + topJobs.map(t => `${this.unNorm(t.text, t.title).slice(0, 35)} (${t.n})`).join('، ') : '',
      `📋 طلبات المستخدمين: قدّموا ${ST.applied + ST.contact + ST.interview + ST.accepted + ST.rejected} • مقابلات ${ST.interview} • ✅ وجدوا عملاً ${ST.accepted}`,
      (rv.ok || rv.no || rv.arch) ? `⏳ المراجعة: قُبلت ${rv.ok || 0} • رُفضت ${rv.no || 0} • أُرشفت ${rv.arch || 0}` : '',
    ].filter(Boolean).join('\n');
  }

  getReports(url) {
    const all = url.searchParams.get('all') === '1';
    const rows = this.q(`SELECT * FROM client_reports ${all ? '' : 'WHERE resolved=0'} ORDER BY last_seen DESC LIMIT 100`);
    for (const r of rows) r.kb = this.kbFor(`${r.kind} ${r.err_code} ${r.msg} ${r.trace}`);
    return json({ reports: rows });
  }

  clearReports(b) {
    if (b.all) this.run(`UPDATE client_reports SET resolved=1 WHERE resolved=0`);
    else if (b.deleteId) this.run(`DELETE FROM client_reports WHERE id=?`, +b.deleteId);
    else this.run(`UPDATE client_reports SET resolved=1 WHERE id=?`, +b.id);
    return json({ ok: true });
  }

  // ===== إحصائيات التثبيت والأجهزة والزوار (2.4) =====
  async clientPing(req, b) {
    const id = String(b.installId || '').trim().slice(0, 64);
    if (id.length < 8) return json({ ok: false }, 400);
    const t = bearer(req);
    const isReg = (t && !!this.one(`SELECT 1 FROM sessions WHERE token=?`, t)) || b.mode === 'registered';
    const mode = isReg ? 'registered' : 'guest';
    const model = String(b.model || '').trim().slice(0, 80);
    const android = String(b.android || '').trim().slice(0, 24);
    const ver = String(b.ver || '').trim().slice(0, 24);
    const rooted = b.rooted ? 1 : 0;
    const now = Date.now(), old = this.one(`SELECT first_seen, via, via_how FROM installs WHERE install_id=?`, id);
    this.run(`INSERT INTO installs(install_id,model,android_ver,app_ver,mode,rooted,first_seen,last_seen) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(install_id) DO UPDATE SET model=excluded.model, android_ver=excluded.android_ver, app_ver=excluded.app_ver, mode=excluded.mode, rooted=excluded.rooted, last_seen=excluded.last_seen`,
      id, model, android, ver, mode, rooted, now, now);
    try { await this.attribute(req, id, old, b); } catch (_) { /* */ }
    return json({ ok: true });
  }

  // ===== 4.3: من أين جاء المستخدم؟ + دعوة الأصدقاء =====
  async ipTag(req) {
    const ip = req && req.headers.get('CF-Connecting-IP');
    if (!ip) return '';
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode((this.env.INGEST_KEY || '') + ':dl:' + ip));
    return [...new Uint8Array(d)].slice(0, 12).map(x => x.toString(16).padStart(2, '0')).join('');
  }
  /** مؤكد: فتح التطبيق من زر صفحة التحميل. تقديري: تنزيل من العنوان نفسه خلال 24 ساعة (إن كان المصدر واحداً بلا لبس) */
  async attribute(req, id, old, b) {
    const now = Date.now(), src = String(b.src || '').replace(/[^\w-]/g, '').slice(0, 20), ref = this.inviteCode(b.ref);
    const fresh = !old || now - (old.first_seen || 0) < 7 * DAY;
    if (!fresh) return;
    const setVia = (v, how) => { this.run(`UPDATE installs SET via=?, via_how=? WHERE install_id=?`, v, how, id); this.evAdd('inst_src', v); };
    if (src) {
      if (!old || !old.via) setVia(src, 'link');
      else if (old.via_how === 'auto') this.run(`UPDATE installs SET via=?, via_how='link' WHERE install_id=?`, src, id);   // صُحّح دون عدّه مرتين
      if (ref) this.inviteUse('in:' + id, ref, 'app');
      return;
    }
    if (old) return;   // التقدير عند أول تشغيل فقط
    const h = await this.ipTag(req);
    if (!h) return;
    const rs = this.q(`SELECT src, ref FROM dl_ref WHERE h=? AND at>? LIMIT 20`, h, now - DAY);
    const srcs = new Set(rs.map(r => r.src)), refs = new Set(rs.map(r => r.ref || ''));
    if (srcs.size === 1) setVia([...srcs][0], 'auto');
    if (rs.length && refs.size === 1 && rs[0].ref) this.inviteUse('in:' + id, rs[0].ref, 'app');
  }
  inviteCode(c) {
    c = String(c || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12);
    return c.length >= 4 && this.one(`SELECT code FROM invites WHERE code=?`, c) ? c : '';
  }
  inviteOf(owner, name) {
    const r = this.one(`SELECT code FROM invites WHERE owner=?`, owner);
    if (r) return r.code;
    const A = 'abcdefghjkmnpqrstuvwxyz23456789';
    for (let i = 0; i < 8; i++) {
      const c = [...crypto.getRandomValues(new Uint8Array(6))].map(x => A[x % A.length]).join('');
      if (this.one(`SELECT 1 FROM invites WHERE code=?`, c)) continue;
      this.run(`INSERT INTO invites(code,owner,name,created) VALUES(?,?,?,?)`, c, owner, String(name || '').slice(0, 60), Date.now());
      this.evAdd('invite', 'new');
      return c;
    }
    throw new HttpErr(500, 'تعذّر إنشاء الرابط، أعد المحاولة');
  }
  inviteInfo(owner, name) {
    const code = this.inviteOf(owner, name), n = (this.one(`SELECT COUNT(*) n FROM inv_use WHERE code=?`, code) || {}).n || 0;
    return { ok: true, code, link: `${SITE}/i/${code}`, bot: this.botLink('i_' + code), n,
      text: `💼 تبحث عن عمل في سوريا؟\nتطبيق «وظيفتي» يجمع الفرص والمناقصات حسب اختصاصك ومحافظتك، مجاناً:\n${SITE}/i/${code}\n\n🤖 أو على تيليغرام:\n${this.botLink('i_' + code)}` };
  }
  inviteUse(who, code, how) {
    const inv = this.one(`SELECT owner FROM invites WHERE code=?`, code);
    if (!inv || this.one(`SELECT 1 FROM inv_use WHERE who=?`, who)) return false;
    const own = inv.owner.startsWith('tg:') ? inv.owner.slice(3) : (this.one(`SELECT tg_id FROM tg_links WHERE email=?`, inv.owner) || {}).tg_id || (inv.owner.match(/^tg(\d+)@telegram\.user$/) || [])[1];
    if (who === 'tg:' + own) return false;   // لا يدعو نفسه
    this.run(`INSERT INTO inv_use(who,code,at) VALUES(?,?,?)`, who, code, Date.now());
    this.evAdd('invite', how);
    const n = (this.one(`SELECT COUNT(*) n FROM inv_use WHERE code=?`, code) || {}).n || 0;
    if (own && [1, 3, 5, 10, 25, 50, 100].includes(n)) this.ctx.waitUntil(this.tgApi('sendMessage', { chat_id: own, text: `🎉 ${n === 1 ? 'انضم أول شخص' : 'صار عدد من انضموا ' + n} عبر دعوتك إلى «وظيفتي». شكراً لك!`, disable_notification: true }));
    return true;
  }
  inviteText(days) {
    const FROM = SRC_NAMES, src = this.evBy('inst_src', days), tot = src.reduce((a, x) => a + x.n, 0);
    const inst = (this.one(`SELECT COUNT(*) n FROM installs WHERE first_seen>?`, Date.now() - days * DAY) || {}).n || 0;
    const top = this.q(`SELECT i.name, i.owner, COUNT(*) n FROM inv_use u JOIN invites i ON i.code=u.code WHERE u.at>? GROUP BY u.code ORDER BY n DESC LIMIT 10`, Date.now() - days * DAY);
    const S = k => this.evSumSub('invite', k, days);
    return `🎁 الدعوات ومصدر التثبيت — آخر ${days} يوماً\n\n📍 من أين جاءت التثبيتات (${inst}):\n` + (src.map(x => `• ${FROM[x.v] || x.v}: ${x.n}`).join('\n') || '—') + (inst > tot ? `\n• غير معروف: ${inst - tot}` : '') +
      `\n\n🎁 الدعوات:\n• روابط أُنشئت: ${S('new')} • فُتحت: ${S('open')}\n• انضموا: ${S('app') + S('bot')} (التطبيق ${S('app')} • البوت ${S('bot')})\n\n🏆 الأكثر دعوةً:\n` + (top.map((x, i) => `${i + 1}. ${x.name || String(x.owner).replace(/@.*/, '')}: ${x.n}`).join('\n') || '—') +
      `\n\nℹ️ المصدر مؤكد إن فتح المستخدم التطبيق من زر صفحة التحميل، وإلا فهو تقدير من تنزيل حديث من الشبكة نفسها.`;
  }

  // ===== 4.3: المنشور اليومي الجاهز (يصل المالك 9 صباحاً لينشره في واتساب وفيسبوك) =====
  postCfg() { let c = {}; try { c = JSON.parse((this.one(`SELECT v FROM meta WHERE k='pd'`) || {}).v || '{}'); } catch (_) { /* */ } return { off: 0, day: '', ids: [], used: [], ...c }; }
  postSave(c) { this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('pd',?)`, JSON.stringify(c)); }
  postPick(skip) {
    const now = Date.now(), min = this.dayDm(-1), sk = new Set(skip);
    let out = [];
    for (const h of [36, 96]) {
      const rows = this.q(`SELECT * FROM jobs INDEXED BY jobs_created WHERE created>? AND hidden=0 AND COALESCE(untitled,0)=0 AND COALESCE(doubt,0)=0 AND COALESCE(kind,'job')='job' ORDER BY created DESC LIMIT 400`, now - h * 3600e3)
        .filter(r => !sk.has(r.id) && r.title && !badTitle(r.title) && (!r.deadline || r.deadline >= min) && !/abroad/.test(r.govs || ''));
      out = this.chanPick(5, rows);
      if (out.length >= 5) break;
    }
    return out;
  }
  postRows(ids) { return ids.length ? this.q(`SELECT * FROM jobs WHERE hidden=0 AND id IN (${ids.map(() => '?').join(',')})`, ...ids).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) : []; }
  postText(rows, c) {
    const d = new Date(Date.now() + 3 * 3600e3), wa = c !== 'fb', b = x => wa ? `*${x}*` : x;
    const day = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'][d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1);
    const cl = x => this.cleanText(String(x || '')).replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim();
    const L = [`💼 ${b('أبرز فرص العمل اليوم في سوريا')}`, `🗓 ${day}`, ''];
    rows.forEach((r, i) => {
      const g = String(r.govs || '').split(',').filter(x => x && x !== 'unknown').map(x => LABELS.govs[x]).filter(Boolean).slice(0, 3).join('، ');
      const org = cl(this.unNorm(r.text, r.org)).slice(0, 60), dl = /^\d{4}-\d\d-\d\d/.test(r.deadline || '') ? `⏳ حتى ${+r.deadline.slice(8, 10)}/${+r.deadline.slice(5, 7)}` : '';
      L.push(`${i + 1}️⃣ ${b(cl(this.unNorm(r.text, r.title)).slice(0, 90))}`, [org && '🏢 ' + org, g && '📍 ' + g, dl].filter(Boolean).join(' • '));
      if (wa) L.push(`🔗 ${SITE}/j/${r.id}?c=wa`);
      L.push('');
    });
    if (wa) L.push('📲 كل الفرص حسب اختصاصك ومحافظتك، مجاناً في تطبيق «وظيفتي»:', `${SITE}/d/wa`);
    else L.push('📝 التفاصيل وطريقة التقديم وتطبيق «وظيفتي» المجاني:', `${SITE}/today?c=fb`, '', '#وظائف_سوريا #فرص_عمل #وظيفتي');
    return L.filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n');
  }
  postKb() {
    return [[{ text: '📲 انشر على واتساب', url: `${SITE}/today/share?c=wa` }, { text: '📘 انشر على فيسبوك', url: `${SITE}/today/share?c=fb` }],
      [{ text: '🔄 فرص أخرى', callback_data: 'pd:re' }, { text: '✅ نشرته', callback_data: 'pd:ok' }], [{ text: '⚙️ إعدادات وإحصاء', callback_data: 'pd' }]];
  }
  /** تُستدعى من المنبّه كل 10 دقائق: مرة يومياً بين 9 صباحاً و2 ظهراً بتوقيت دمشق */
  async postDaily(force) {
    const c = this.postCfg(), day = this.dayDm(), h = new Date(Date.now() + 3 * 3600e3).getUTCHours();
    if (!force && (c.off || c.day === day || h < 9 || h >= 14)) return null;
    if (!this.env.TG_BOT_TOKEN || !this.env.TG_CHAT_ID) return null;
    const rows = this.postPick(c.used);
    this.postSave({ ...c, day, ids: rows.map(r => r.id), used: [...rows.map(r => r.id), ...c.used].slice(0, 60) });
    if (rows.length < 3) { if (force) await this.tgApi('sendMessage', { chat_id: this.env.TG_CHAT_ID, text: 'لا توجد فرص كافية وواضحة لمنشور اليوم بعد. جرّب بعد جولة الجلب القادمة.' }); return 'few'; }
    this.evAdd('pd', 'sent');
    await this.tgApi('sendMessage', { chat_id: this.env.TG_CHAT_ID, text: this.postText(rows, 'wa'), disable_web_page_preview: true, reply_markup: { inline_keyboard: this.postKb() } });
    return 'sent';
  }
  postPanel() {
    const c = this.postCfg(), S = (k, v, d) => this.evSumSub(k, v, d), d = 30;
    const ln = (t, v) => `${t}: فتحوا الفرص ${S('job_view', v, d) + S('today_view', v, d)} • صفحة التحميل ${S('dl_page', v, d)} • حمّلوا ${S('apk', v, d)} • ثبّتوا ${S('inst_src', v, d)}`;
    return `📰 المنشور اليومي الجاهز\n\n${c.off ? '⏸ متوقف' : '▶️ يصلك كل يوم 9 صباحاً'}\nأفضل 5 فرص بنص جاهز لواتساب وآخر لفيسبوك.\n\n📊 آخر ${d} يوماً: وصلك ${S('pd', 'sent', d)} • نشرته ${S('pd', 'posted', d)} يوماً\n${ln('📲 واتساب', 'wa')}\n${ln('📘 فيسبوك', 'fb')}`;
  }
  pageHtml(title, desc, body) {
    const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    return new Response(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta name="description" content="${esc(desc)}">
<style>body{font-family:system-ui,sans-serif;max-width:560px;margin:auto;padding:16px;line-height:1.8;color:#1c2333;background:#f4f6fb}.c{display:block;background:#fff;border-radius:16px;padding:16px;margin:12px 0;box-shadow:0 1px 4px #0001;color:inherit;text-decoration:none}h1{font-size:23px;margin:4px 0}h2{font-size:18px;margin:0}.m{color:#5a6477;font-size:14px}.b{display:block;width:100%;box-sizing:border-box;border:0;font-family:inherit;text-align:center;padding:15px;border-radius:14px;margin:10px 0;font-weight:800;font-size:17px;text-decoration:none;cursor:pointer}.p{background:#1565C0;color:#fff}.s{background:#e8effb;color:#1565C0}textarea{width:100%;box-sizing:border-box;height:340px;border:1px solid #d5dcea;border-radius:12px;padding:12px;font:15px/1.7 system-ui,sans-serif;direction:rtl}</style>${body}</html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  todayPage(url) {
    const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const c = String(url.searchParams.get('c') || 'direct').replace(/[^\w]/g, '').slice(0, 10) || 'direct';
    this.evAdd('today_view', c);
    let rows = this.postRows(this.postCfg().ids);
    if (!rows.length) rows = this.postPick([]);
    const cards = rows.map(r => { const g = String(r.govs || '').split(',').filter(x => x && x !== 'unknown').map(x => LABELS.govs[x]).filter(Boolean).slice(0, 3).join('، ');
      return `<a class="c" href="/j/${r.id}?c=${c}"><h2>${esc(this.unNorm(r.text, r.title))}</h2><div class="m">${[r.org && '🏢 ' + esc(this.unNorm(r.text, r.org)), g && '📍 ' + esc(g), r.deadline && '⏳ آخر موعد ' + esc(r.deadline)].filter(Boolean).join('<br>')}</div><div style="color:#1565C0;font-weight:700">التفاصيل والتقديم ←</div></a>`; }).join('');
    return this.pageHtml('أبرز فرص العمل اليوم في سوريا', 'فرص مختارة مع التفاصيل وطريقة التقديم — من «وظيفتي».', `<h1>💼 أبرز فرص العمل اليوم في سوريا</h1>${cards || '<p class="m">تصل فرص جديدة خلال اليوم.</p>'}<a class="b p" href="/d/${/^[a-z]{2,10}$/.test(c) ? c : 'job'}">⬇ كل الفرص في تطبيق «وظيفتي» المجاني</a><a class="b s" href="${this.botLink('today_' + c)}">🔔 فرص اختصاصك تصلك على تيليغرام</a><p class="m">⚠️ لا تدفع أي مبلغ مقابل وظيفة.</p>`);
  }
  todayShare(url) {
    const c = url.searchParams.get('c') === 'fb' ? 'fb' : 'wa', rows = this.postRows(this.postCfg().ids);
    const esc = x => String(x).replace(/[&<>]/g, z => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[z]));
    if (!rows.length) return this.pageHtml('منشور اليوم', '', '<h1>لا يوجد منشور جاهز بعد</h1><p class="m">من البوت: ⚙️ المنشور اليومي ← «أرسله الآن».</p>');
    return this.pageHtml('منشور اليوم', '', `<meta name="robots" content="noindex"><h1>${c === 'fb' ? '📘 منشور فيسبوك' : '📲 منشور واتساب'}</h1><p class="m">عدّل النص إن أردت، ثم انسخه أو شاركه مباشرة.</p><textarea id="t">${esc(this.postText(rows, c))}</textarea><button class="b p" id="s">↗ مشاركة</button><button class="b s" id="k">📋 نسخ النص</button><a class="b s" href="/today/share?c=${c === 'fb' ? 'wa' : 'fb'}">${c === 'fb' ? '📲 نص واتساب' : '📘 نص فيسبوك'}</a>
<script>const t=document.getElementById('t'),k=document.getElementById('k'),s=document.getElementById('s');async function copy(){try{await navigator.clipboard.writeText(t.value)}catch(e){t.select();document.execCommand('copy')}k.textContent='✅ نُسخ النص'}k.onclick=copy;s.onclick=async()=>{${c === 'fb' ? "await copy();" : ''}if(navigator.share){try{await navigator.share({text:t.value})}catch(e){}}else{await copy();${c === 'wa' ? "location.href='https://wa.me/?text='+encodeURIComponent(t.value)" : "location.href='https://www.facebook.com/'"}}}</script>`);
  }

  // ===== حذف الحساب نهائياً (2.4) =====
  deleteAccount(me, b) {
    if (me.email === FIRST_ADMIN) throw new HttpErr(400, 'لا يمكن حذف حساب المدير الأول من داخل التطبيق');
    if (String(b.confirm || '').trim().toLowerCase() !== 'delete') throw new HttpErr(400, 'يجب كتابة كلمة delete للتأكيد');
    const reason = String(b.reason || 'other').trim().slice(0, 40);
    const note = String(b.note || '').trim().slice(0, 300);
    this.run(`INSERT INTO deletion_reasons(reason,note,created) VALUES(?,?,?)`, reason, note, Date.now());
    this.run(`DELETE FROM sessions WHERE email=?`, me.email);
    this.run(`DELETE FROM flags WHERE email=?`, me.email);
    this.run(`DELETE FROM fixes WHERE email=?`, me.email);
    this.run(`DELETE FROM link_reports WHERE email=?`, me.email);
    // 4.2.6: ربط تيليغرام وما سُجّل منه
    for (const r of this.q(`SELECT tg_id FROM tg_links WHERE email=?`, me.email)) this.run(`DELETE FROM bot_apps WHERE tg_id=?`, r.tg_id);
    this.run(`DELETE FROM tg_links WHERE email=?`, me.email);
    this.run(`DELETE FROM tg_link_req WHERE email=?`, me.email);
    this.run(`CREATE TABLE IF NOT EXISTS apply_by (job_id INTEGER, email TEXT, at INTEGER, PRIMARY KEY(job_id, email))`);
    this.run(`DELETE FROM apply_by WHERE email=?`, me.email);
    this.run(`DELETE FROM inv_use WHERE code IN (SELECT code FROM invites WHERE owner=?)`, me.email);
    this.run(`DELETE FROM invites WHERE owner=?`, me.email);
    const tgm = me.email.match(/^tg(\d+)@telegram\.user$/);
    if (tgm) for (const t of ['bot_apps', 'bot_q', 'bot_subs']) this.run(`DELETE FROM ${t} WHERE tg_id=?`, tgm[1]);
    this.run(`UPDATE jobs SET shared_by='deleted' WHERE shared_by=?`, me.email);
    this.run(`UPDATE jobs SET edited_by='deleted' WHERE edited_by=?`, me.email);
    this.run(`UPDATE sources SET added_by='deleted' WHERE added_by=?`, me.email);
    this.run(`DELETE FROM accounts WHERE email=?`, me.email);
    return json({ ok: true });
  }


  // ===== دليل المهارات والتعلّم (2.6) =====
  jarr(s) { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } }

  skillsPublic() {
    const out = [];
    for (const r of this.q(`SELECT id, ar, en, cat, aliases, links FROM skills ORDER BY cat, ar`)) {
      const links = this.jarr(r.links);
      if (!links.length) continue;
      out.push({ id: r.id, ar: r.ar, en: r.en, cat: r.cat, al: this.jarr(r.aliases), links });
    }
    const upd = this.one(`SELECT MAX(updated) AS u FROM skills`);
    return json({ skills: out, updated: (upd && upd.u) || 0 });
  }

  skillsTop() {
    const jobs = this.q(`SELECT title, text FROM jobs WHERE hidden=0 AND COALESCE(kind,'job')<>'tender' ORDER BY id DESC LIMIT 1500`);
    const texts = jobs.map(j => nrm((j.title || '') + ' ' + (j.text || '')));
    const saved = new Map(this.q(`SELECT id, ar, en, cat, aliases, links FROM skills`).map(r => [r.id, r]));
    const list = [];
    const seen = new Set();
    const add = (id, ar, en, cat, aliases) => {
      const sv = saved.get(id);
      const al = sv ? this.jarr(sv.aliases) : aliases;
      let n = 0;
      for (const t of texts) if (al.some(a => aliasHit(t, a))) n++;
      list.push({ id, ar: sv ? sv.ar : ar, en: sv ? sv.en : en, cat: sv ? sv.cat : cat, aliases: al, n, links: sv ? this.jarr(sv.links) : [], saved: !!sv });
      seen.add(id);
    };
    for (const [id, ar, en, cat, al] of SEED_SKILLS) add(id, ar, en, cat, al);
    for (const [id, r] of saved) if (!seen.has(id)) add(id, r.ar, r.en, r.cat, this.jarr(r.aliases));
    list.sort((a, b) => b.n - a.n);
    return json({ scanned: jobs.length, skills: list });
  }

  saveSkill(b) {
    let id = String(b.id || '').trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,40}$/.test(id)) id = 's' + Date.now().toString(36);
    const ar = String(b.ar || '').trim().slice(0, 80), en = String(b.en || '').trim().slice(0, 80);
    if (!ar && !en) throw new HttpErr(400, 'اكتب اسم المهارة');
    const cat = String(b.cat || 'أخرى').trim().slice(0, 30) || 'أخرى';
    const aliases = (Array.isArray(b.aliases) ? b.aliases : []).map(x => String(x).trim().slice(0, 40)).filter(Boolean).slice(0, 30);
    const now = Date.now();
    const types = ['course', 'video', 'playlist', 'channel', 'telegram', 'doc', 'site'];
    const links = [];
    for (const l of (Array.isArray(b.links) ? b.links : []).slice(0, 20)) {
      const u = String(l.u || '').trim();
      if (!/^https?:\/\//i.test(u)) continue;
      links.push({ t: String(l.t || '').trim().slice(0, 100) || u.slice(0, 60), u: u.slice(0, 500), l: l.l === 'en' ? 'en' : 'ar', ty: types.includes(l.ty) ? l.ty : 'site', c: +l.c || now });
    }
    this.run(`INSERT OR REPLACE INTO skills(id, ar, en, cat, aliases, links, updated) VALUES(?,?,?,?,?,?,?)`, id, ar, en, cat, JSON.stringify(aliases), JSON.stringify(links), now);
    return json({ ok: true, id });
  }

  reportLink(me, b) {
    const skill = String(b.skill || '').slice(0, 60), url = String(b.url || '').slice(0, 500);
    if (!skill || !url) throw new HttpErr(400, 'بيانات ناقصة');
    this.run(`INSERT OR IGNORE INTO link_reports(skill, url, email, created) VALUES(?,?,?,?)`, skill, url, me.email, Date.now());
    return json({ ok: true });
  }

  // ===== النسخ الاحتياطي والاسترجاع (2.4) =====
  exportBackup() {
    // 3.9: كل الجداول (الجديدة تدخل تلقائياً)
    const names = this.q(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).map(r => r.name);
    const tables = {};
    // 4.2.6: رموز الدخول لا تدخل النسخة (تبقى الحالية كما هي عند الاسترجاع)
    for (const t of names) if (!['sessions', 'tg_login', 'tg_link_req'].includes(t)) tables[t] = this.q(`SELECT * FROM ${t}`);
    // جلسات حسابات تيليغرام مفاتيح دخول كاملة: لا تخرج من الخادم أبداً
    if (tables.tg_secret) tables.tg_secret = tables.tg_secret.filter(r => !/^(session|login)/.test(String(r.k)));
    return json({ exported_at: Date.now(), version: VERSION, tables });
  }

  /** 4.2.7: النسخة المشفّرة تصل إلى محادثة المالك الخاصة مع البوت بدل ملفات GitHub العامة */
  async sendBackup(req, sp) {
    const chat = this.env.TG_CHAT_ID, tok = this.env.TG_BOT_TOKEN;
    if (!chat || !tok) return json({ ok: false, error: 'البوت غير مهيأ' }, 503);
    const buf = await req.arrayBuffer(), name = String(sp.get('name') || 'wazifati-backup.enc').replace(/[^\w.-]/g, '').slice(0, 80);
    // ملف openssl المشفّر يبدأ دائماً بـ Salted__ ← لا نرسل ملفاً غير مشفّر أبداً
    if (buf.byteLength < 64 || new TextDecoder().decode(buf.slice(0, 8)) !== 'Salted__') return json({ ok: false, error: 'الملف غير مشفّر' }, 400);
    if (buf.byteLength > 49e6) return json({ ok: false, error: 'الملف أكبر من حد تيليغرام (50 ميغا)' }, 413);
    const g = await this.tgApi('getChat', { chat_id: chat });
    if (!g || !g.ok || !g.result || g.result.type !== 'private') return json({ ok: false, error: 'محادثة الإرسال ليست خاصة' }, 409);
    const fd = new FormData();
    fd.append('chat_id', String(chat));
    fd.append('caption', String(sp.get('caption') || '').slice(0, 1000));
    fd.append('disable_notification', 'true');
    fd.append('disable_content_type_detection', 'true');
    fd.append('document', new Blob([buf], { type: 'application/octet-stream' }), name);
    const r = await fetch(`https://api.telegram.org/bot${tok}/sendDocument`, { method: 'POST', body: fd });
    const j = await r.json().catch(() => ({})), size = j.result && j.result.document && j.result.document.file_size;
    const ok = !!j.ok && size === buf.byteLength;
    this.evAdd('backup', ok ? 'ok' : 'fail');
    if (ok) this.run(`INSERT OR REPLACE INTO meta(k,v) VALUES('backup_last',?)`, JSON.stringify({ at: Date.now(), size, name }));
    return json({ ok, size: size || 0, error: ok ? '' : String(j.description || 'حجم الملف المستلم لا يطابق') }, ok ? 200 : 502);
  }

  /** 4.2.6: فحص كامل أولاً ثم استبدال داخل معاملة واحدة: إما يكتمل كل شيء أو لا يتغيّر شيء.
   *  ?dry=1 فحص بلا تغيير • ?only=jobs,accounts جداول محددة • ?force=1 تجاوز حد الكتابات اليومي (للخطة المدفوعة) */
  restoreBackup(b, sp) {
    const tables = b && b.tables, arg = k => (sp && sp.get(k)) || '';
    if (!tables || typeof tables !== 'object') throw new HttpErr(400, 'ملف نسخة احتياطية غير صالح');
    const only = arg('only').split(',').map(x => x.trim()).filter(Boolean);
    const allowed = this.q(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`).map(r => r.name);
    const badOnly = only.filter(t => !allowed.includes(t) || !Array.isArray(tables[t]));
    if (badOnly.length) throw new HttpErr(400, 'جداول غير موجودة: ' + badOnly.join('، '));
    const plan = [], counts = {}, ignored = {}; let writes = 0;
    for (const t of allowed) {
      const rows = tables[t];
      if (!Array.isArray(rows) || (only.length && !only.includes(t))) continue;
      const known = new Set(this.q(`PRAGMA table_info(${t})`).map(c => c.name));
      for (const r of rows) {
        if (!r || typeof r !== 'object' || Array.isArray(r)) throw new HttpErr(400, `صف غير صالح في ${t} — لم يتغيّر شيء`);
        for (const c of Object.keys(r)) if (!known.has(c)) (ignored[t] = ignored[t] || new Set()).add(c);
      }
      const idx = this.q(`PRAGMA index_list(${t})`).length;
      writes += rows.length * (1 + idx) + (this.one(`SELECT COUNT(*) n FROM ${t}`) || {}).n;
      counts[t] = rows.length; plan.push([t, rows, known]);
    }
    if (!plan.length) throw new HttpErr(400, 'لا يوجد في الملف أي جدول معروف — لم يتغيّر شيء');
    const ign = Object.fromEntries(Object.entries(ignored).map(([t, x]) => [t, [...x]]));
    if (arg('dry') === '1') return json({ ok: true, dry: true, tables: counts, writes, ignored: ign });
    if (writes > 60000 && arg('force') !== '1') throw new HttpErr(400, `الاسترجاع يحتاج نحو ${writes} كتابة والحد المجاني 100 ألف يومياً — استعمل ?only= لاسترجاع جداول محددة على أيام. لم يتغيّر شيء`);
    this.ctx.storage.transactionSync(() => {
      for (const [t, rows, known] of plan) {
        this.run(t === 'tg_secret' ? `DELETE FROM tg_secret WHERE k NOT LIKE 'session%' AND k NOT LIKE 'login%'` : `DELETE FROM ${t}`);
        for (const r of rows) {
          const cols = Object.keys(r).filter(c => known.has(c));
          if (cols.length) this.run(`INSERT OR REPLACE INTO ${t}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`, ...cols.map(c => r[c]));
        }
      }
    });
    for (const k of ['_mk', '_sl', '_su', '_cmap', '_tm', '_slc', '_sc']) this[k] = null;
    return json({ ok: true, restored: counts, writes, ignored: ign });
  }

  // ===== صفحة ويب لكل وظيفة (للمشاركة على واتساب/تيليغرام) =====
  jobPage(id, c) {
    const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const safe = u => /^(https?:|mailto:)/i.test(String(u || '')) ? esc(u) : '';
    const r = this.one(`SELECT * FROM jobs WHERE id=? AND hidden=0`, id);
    const from = String(c || '').replace(/[^\w]/g, '').slice(0, 10) || 'direct';
    this.evAdd('job_view', from);
    if (r) { this.jobEv(id, 'view'); if (from === 'ch') this.jobEv(id, 'ch'); r.title = this.unNorm(r.text, r.title); r.org = this.unNorm(r.text, r.org); }
    const chan = this.chanCfg().chat.replace(/^@/, '');
    const head = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`;
    const css = `<style>body{font-family:system-ui,sans-serif;max-width:680px;margin:auto;padding:16px;line-height:1.8;color:#1c2333;background:#f4f6fb}.c{background:#fff;border-radius:14px;padding:16px;margin:12px 0;box-shadow:0 1px 4px #0001}h1{font-size:21px;margin:0 0 4px}.m{color:#5a6477;font-size:14px}.b{display:block;text-align:center;padding:13px;border-radius:12px;margin:8px 0;font-weight:700;text-decoration:none}.p{background:#1565C0;color:#fff}.s{background:#e8effb;color:#1565C0}.x{white-space:normal;word-break:break-word}img{max-width:100%;border-radius:10px}small{color:#8a93a5}</style>`;
    const dl = `${SITE}/download?from=${['wa', 'fb', 'tg', 'share'].includes(from) ? from : 'job'}`;
    if (!r) return new Response(`${head}<title>وظيفتي</title>${css}<div class="c"><h1>هذه الفرصة لم تعد متاحة</h1><p class="m">قد تكون انتهت أو أُزيلت.</p></div><a class="b p" href="${dl}">حمّل وظيفتي لتصلك فرص جديدة</a><a class="b s" href="https://t.me/${esc(chan)}">📣 تابع قناة وظيفتي</a></html>`, { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    const names = (csv, dict) => String(csv || '').split(',').filter(Boolean).map(k => dict[k]).filter(Boolean).join('، ');
    const tender = r.kind === 'tender';
    const govs = names(r.govs, LABELS.govs);
    const kind = tender ? 'مناقصة — ' + (LABELS.tcats[r.tcat] || 'أخرى') : names(r.specs, LABELS.specs);
    const sector = LABELS.sectors[r.sector] || '';
    const desc = [r.org, govs, r.deadline ? 'آخر موعد: ' + r.deadline : ''].filter(Boolean).join(' • ');
    const body = esc(this.cleanText(r.text, 1).slice(0, 4000)).replace(/\n/g, '<br>');
    const btns = this.jobButtons(r).map((x, i) => `<a class="b ${x.cls}" href="/go/${id}/${i}">${esc(x.label)}</a>`).join('');
    const site = this.srcSite(r);
    const intent = `intent://job/${id}#Intent;scheme=wazifati;package=com.feras.wazifati;S.browser_fallback_url=${encodeURIComponent(dl)};end`;
    const orig = site ? safe(r.url) : '';
    const img = /^https:/i.test(r.image || '') ? `<img src="${esc(r.image)}" alt="">` : '';
    const html = `${head}<title>${esc(r.title)} — وظيفتي</title>
<meta property="og:title" content="${esc(r.title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="article">${img ? `<meta property="og:image" content="${esc(r.image)}">` : ''}
<meta name="description" content="${esc(desc)}">${css}
<div class="c"><h1>${esc(r.title)}</h1><div class="m">${esc(r.org || '')}</div>
<p class="m">${govs ? '📍 ' + esc(govs) + '<br>' : ''}${kind ? '🏷 ' + esc(kind) + '<br>' : ''}${sector ? '🏢 ' + esc(sector) + '<br>' : ''}${r.deadline ? '⏳ آخر موعد: ' + esc(r.deadline) + '<br>' : ''}${r.bond ? '💰 التأمين: ' + esc(r.bond) + '<br>' : ''}${site ? '🌐 المصدر: ' + esc(site) : ''}</p></div>
${btns ? `<div class="c"><b>✋ طريقة التقديم</b>${btns}</div>` : ''}
<div class="c x"><b>📋 الوصف الوظيفي والتفاصيل</b><br>${body}</div>${img ? `<div class="c">${img}</div>` : ''}
${orig ? `<a class="b s" href="${orig}">📄 الإعلان على ${esc(site)}</a>` : ''}<a class="b p" href="${this.botLink(from === 'ch' ? 'job_ch' : 'job')}">🔔 فرص اختصاصك تصلك على تيليغرام — مجاناً</a><a class="b s" href="${intent}">📲 افتحها في تطبيق وظيفتي</a><a class="b s" href="https://t.me/${esc(chan)}">📣 تابع قناة وظيفتي — كل الفرص أولاً بأول</a>
<div class="c"><b>💼 وظيفتي</b><p class="m">تطبيق مجاني يجمع فرص العمل والمناقصات في سوريا ويرسل لك ما يناسب اختصاصك ومحافظتك.</p><a class="b p" href="${dl}">⬇ حمّل التطبيق</a></div>
<p><small>⚠️ تحقّق من الجهة المعلنة قبل التقديم، ولا تدفع أي مبلغ مقابل وظيفة. <a href="${this.botLink('report_' + id)}">بلّغ عن احتيال</a> • <a href="${this.botLink('del_' + id)}">هذا إعلانك وتريد حذفه؟</a> • <a href="/privacy">الخصوصية</a></small></p></html>`;
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, max-age=60' } });
  }

  home() {
    const n = this.one(`SELECT COUNT(*) AS n FROM jobs`).n;
    const lastRun = +((this.one(`SELECT v FROM meta WHERE k='last_run'`) || {}).v || 0);
    const ago = !lastRun ? '—' : Math.round((Date.now() - lastRun) / 60e3) + ' دقيقة';
    const html = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>وظيفتي</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;background:#f4f6fb;color:#1c2333;text-align:center}b{color:#1565C0;font-size:28px}</style>
<h1>💼 وظيفتي</h1><p>الخادم يعمل (v${VERSION})</p><p><b>${n}</b><br>فرصة محفوظة</p><p>آخر جلب منذ ${ago}</p>
<p><a href="/download?from=home">تحميل التطبيق</a></p></html>`;
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  }
}

async function body(req) { return req.json().catch(() => ({})); }
function bearer(req) { const h = req.headers.get('Authorization') || ''; return h.startsWith('Bearer ') ? h.slice(7).trim() : ''; }
function cleanCsv(v, dict) {
  const arr = Array.isArray(v) ? v : String(v || '').split(',');
  return [...new Set(arr.map(x => String(x).trim()).filter(x => dict[x]))].join(',');
}
