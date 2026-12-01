#!/usr/bin/env python3
"""جالب «وظيفتي»: يقرأ المصادر من الخادم، يجلب الإعلانات الجديدة ويرسلها للخادم ليصنّفها ويحفظها.
يعمل كل ساعة على GitHub Actions. مكتبة بايثون القياسية فقط.
"""
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

API = os.environ.get("WZ_API", "").rstrip("/")
KEY = os.environ.get("WZ_KEY", "")
UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36"
MAX_NEW_PER_SITE = 15
LOG = []


def log(*a):
    s = " ".join(str(x) for x in a)
    LOG.append(s)
    print(s, flush=True)


def http(url, data=None, headers=None, timeout=30):
    h = {"User-Agent": UA, "Accept-Language": "ar,en;q=0.8"}
    if headers:
        h.update(headers)
    body = None
    if data is not None:
        body = json.dumps(data).encode() if not isinstance(data, (bytes, str)) else (data.encode() if isinstance(data, str) else data)
        h.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=body, headers=h, method="POST" if body is not None else "GET")
    # المواقع البطيئة (مثل SAMS): محاولة ثانية بمهلة أطول عند انتهاء المهلة فقط (طلبات GET)
    for attempt in (1, 2):
        try:
            with urllib.request.urlopen(req, timeout=timeout * attempt) as r:
                raw = r.read()
                cs = r.headers.get_content_charset() or "utf-8"
                return r.geturl(), raw.decode(cs, "replace")
        except urllib.error.HTTPError:
            raise
        except Exception as e:  # noqa
            slow = isinstance(e, TimeoutError) or "timed out" in str(e).lower()
            if attempt == 2 or body is not None or not slow:
                raise
            log(f"⏱ مهلة منتهية، إعادة المحاولة بمهلة أطول: {url}")


def _api(path, data=None):
    _, t = http(API + path, data, {"X-Key": KEY}, timeout=60)
    return json.loads(t)


# 3.10.6: تقارير المصادر تُجمع وتُرسل دفعة واحدة (كانت طلباً لكل مصدر ← مئات الطلبات في الجولة)
_REP = []


def flush_reports():
    global _REP
    if not _REP:
        return
    batch, _REP = _REP, []
    try:
        _api("/report/batch", {"items": batch})
    except Exception:  # noqa — احتياط: فردياً
        for b in batch:
            try:
                _api("/report", b)
            except Exception:  # noqa
                pass


def api(path, data=None):
    if path == "/report" and isinstance(data, dict):
        _REP.append(data)
        if data.get("final") or len(_REP) >= 40:
            flush_reports()
        return {"ok": True}
    return _api(path, data)


import atexit  # noqa: E402
atexit.register(flush_reports)


# ---------- HTML إلى نص ----------
def to_text(h):
    h = re.sub(r"(?is)<(script|style|noscript|svg|head|nav|footer|header|form)[^>]*>.*?</\1>", " ", h)
    h = re.sub(r"(?i)<br\s*/?>", "\n", h)
    h = re.sub(r"(?i)</(p|div|li|h[1-6]|tr|section|article|ul|ol|table)>", "\n", h)
    h = re.sub(r"(?i)<li[^>]*>", "\n• ", h)
    h = re.sub(r"(?s)<[^>]+>", "", h)
    h = html.unescape(h)
    h = re.sub(r"[ \t ]+", " ", h)
    h = re.sub(r"\n\s*\n+", "\n", h)
    return h.strip()


def links_of(h):
    return [html.unescape(u) for u in re.findall(r'href="(https?://[^"]+)"', h)]


# ---------- تيليغرام (صفحة القناة العامة t.me/s) ----------
DOC_EXT = re.compile(r"\.(pdf|docx?|pptx?|xlsx?|epub)\s*$", re.I)

def telegram(name):
    _, page = http(f"https://t.me/s/{name}")
    if "tgme_widget_message" not in page:
        raise Exception("القناة غير متاحة للمعاينة العامة")
    title = re.search(r'<meta property="og:title" content="([^"]*)"', page)
    posts = []
    for blk in page.split('data-post="')[1:]:
        pid = blk.split('"', 1)[0]
        m = re.search(r'<div class="tgme_widget_message_text[^"]*"[^>]*>(.*?)</div>', blk, re.S)
        imgs = [html.unescape(u) for u in re.findall(r"tgme_widget_message_photo_wrap[^>]*background-image:url\('([^']+)'\)", blk)][:4]   # 3.10.11: كل صور الألبوم
        image = imgs[0] if imgs else ""
        doc = re.search(r'tgme_widget_message_document_title[^>]*>(.*?)</div>', blk, re.S)
        dsz = re.search(r'tgme_widget_message_document_extra[^>]*>(.*?)</div>', blk, re.S)
        fname = to_text(doc.group(1)) if doc else ""
        imgdoc = None
        if fname and re.search(r"\.(jpe?g|png|webp)\s*$", fname, re.I):   # 3.10.11: صورة مرسلة كملف (إعلان رسمي ممسوح)
            imgdoc = {"name": fname, "size": to_text(dsz.group(1)) if dsz else ""}
        if fname and not DOC_EXT.search(fname):
            fname = ""
        if not m and not image and not fname and not imgdoc:
            continue
        inner = m.group(1) if m else ""
        text = to_text(inner) or fname
        dt = re.search(r'<time datetime="([^"]+)"', blk)
        ts = int(datetime.fromisoformat(dt.group(1)).timestamp() * 1000) if dt else int(time.time() * 1000)
        p = {"url": f"https://t.me/{pid}", "text": text, "date": ts, "links": links_of(inner), "image": image, "images": imgs}
        if imgdoc:
            p["imgdoc"] = imgdoc
        if fname:
            p["file"] = {"name": fname, "size": to_text(dsz.group(1)) if dsz else ""}
            p["open"] = p["url"]
            p["image"] = ""
        posts.append(p)
    return posts, (html.unescape(title.group(1)) if title else "")


# ---------- ReliefWeb ----------
def reliefweb(country):
    """خلاصة RSS العامة لوظائف ReliefWeb (لا تحتاج تسجيل appname)."""
    q = urllib.parse.quote(country)
    _, x = http(f"https://reliefweb.int/jobs/rss.xml?search={q}")
    posts = []
    for item in re.findall(r"(?s)<item>(.*?)</item>", x)[:40]:
        def tag(t):
            m = re.search(rf"(?s)<{t}[^>]*>(.*?)</{t}>", item)
            v = m.group(1) if m else ""
            v = re.sub(r"(?s)^<!\[CDATA\[(.*)\]\]>$", r"\1", v.strip())
            return html.unescape(v)
        title, link, desc = tag("title"), tag("link"), tag("description")
        body = to_text(desc)
        org = re.search(r"(?i)organi[sz]ation:\s*([^\n]+)", body)
        dl = re.search(r"(?i)closing date:\s*([^\n]+)", body)
        pub = tag("pubDate")
        try:
            ts = int(datetime.strptime(pub[:25].strip(), "%a, %d %b %Y %H:%M:%S").replace(tzinfo=timezone.utc).timestamp() * 1000)
        except Exception:
            ts = int(time.time() * 1000)
        posts.append({"url": link, "title": title, "org": org.group(1).strip() if org else "",
                      "text": f"{title}\n{body}"[:4000], "date": ts, "sector": "ngo",
                      "links": [link]})
    return posts


# ---------- RSS/Atom عام (مصادر التعلّم) ----------
def rss(url):
    _, x = http(url)
    posts = []
    items = re.findall(r"(?s)<item[ >].*?</item>", x) or re.findall(r"(?s)<entry[ >].*?</entry>", x)
    for item in items[:40]:
        def tag(t):
            m = re.search(rf"(?s)<{t}[^>]*>(.*?)</{t}>", item)
            v = m.group(1) if m else ""
            return html.unescape(re.sub(r"(?s)^<!\[CDATA\[(.*)\]\]>$", r"\1", v.strip()))
        title = to_text(tag("title"))
        link = tag("link")
        if not link:
            m = re.search(r'<link[^>]*href="([^"]+)"', item)
            link = m.group(1) if m else ""
        body = to_text(tag("description") or tag("content") or tag("summary"))
        pub = tag("pubDate") or tag("published") or tag("updated")
        ts = int(time.time() * 1000)
        for fmt in ("%a, %d %b %Y %H:%M:%S", "%Y-%m-%dT%H:%M:%S"):
            try:
                ts = int(datetime.strptime(pub[:25 if fmt[0] == "%a" else 19].strip(), fmt).replace(tzinfo=timezone.utc).timestamp() * 1000)
                break
            except Exception:
                pass
        if title and link:
            posts.append({"url": link, "title": title[:140], "text": f"{title}\n{body}"[:3000], "date": ts, "links": [link]})
    return posts


# ---------- مواقع عامة: روابط تبدو إعلانات وظائف ثم صفحة كل إعلان ----------
JOB_HREF = re.compile(r"(job|vacanc|career|position|employment|opportunit|recruit|apply|وظ|فرص)", re.I)
JOB_TEXT = re.compile(r"(officer|manager|assistant|coordinator|engineer|specialist|advisor|consultant|director|analyst|supervisor|nurse|doctor|teacher|driver|accountant|developer|technician|lead|head of|intern|associate|worker|مسؤول|مدير|مساعد|منسق|مهندس|اخصائي|أخصائي|مستشار|محاسب|ممرض|طبيب|معلم|سائق|مشرف|فني|موظف|مطور|مدرب|باحث|مسؤولة|مديرة|منسقة)", re.I)
NAV = re.compile(r"^(home|about|contact|login|sign|register|privacy|terms|more|next|previous|read more|apply now|الرئيسية|من نحن|اتصل|تسجيل|المزيد|التالي|السابق)$", re.I)


def site(url):
    final, page = http(url)
    host = urllib.parse.urlparse(final).netloc.replace("www.", "")
    cands, seen = [], set()
    for m in re.finditer(r'<a\s[^>]*href="([^"#]+)"[^>]*>(.*?)</a>', page, re.S | re.I):
        href = urllib.parse.urljoin(final, html.unescape(m.group(1)))
        text = to_text(m.group(2)).replace("\n", " ").strip()
        if not href.startswith("http") or href.rstrip("/") == final.rstrip("/") or href in seen:
            continue
        h2 = urllib.parse.urlparse(href).netloc.replace("www.", "")
        same = h2 == host or h2.endswith("." + host) or host.endswith("." + h2) or "recruit" in h2 or "career" in h2
        if not same or not (8 <= len(text) <= 160) or NAV.match(text):
            continue
        path = urllib.parse.urlparse(href).path
        if not (JOB_TEXT.search(text) or (JOB_HREF.search(path) and len(path.strip("/").split("/")) >= 2)):
            continue
        if re.search(r"(/tag/|/category/|/page/|/author/|login|signin|signup|register|pricing|membership|upgrade|premium|subscribe|checkout|discount|/pro\b|/plans?\b|\.pdf$|\.jpg$|\.png$)", href, re.I):
            continue
        if re.search(r"(membership|upgrade|pricing|premium|discount|subscribe|sign in|log in|assistant:|maximize)", text, re.I):
            continue
        seen.add(href)
        cands.append((href, text))
    cands = cands[:60]
    if not cands:
        return [], 0
    known = set(api("/known", {"urls": [c[0] for c in cands]}).get("known", []))
    posts = []
    for href, title in cands:
        if href in known:
            continue
        if len(posts) >= MAX_NEW_PER_SITE:
            break
        try:
            _, dp = http(href, timeout=25)
            main = re.search(r"(?is)<(article|main)[^>]*>(.*?)</\1>", dp)
            body = to_text(main.group(2) if main else dp)
            posts.append({"url": href, "title": title, "text": (title + "\n" + body)[:4000], "date": int(time.time() * 1000), "links": links_of(dp)[:40]})
        except Exception as e:  # noqa
            log("   تفاصيل فشلت:", href, e)
        time.sleep(0.7)
    return posts, len(cands)


# ---------- 3.10.10: قارئ job.sy (أرقام الإعلانات متسلسلة) ----------
JOBSY_LABELS = ["Job ID", "Job Title", "To work for", "Country", "City", "Field of Work", "Job Type", "Military service",
                "Minimum Education Level", "Responsibilities", "Qualifications", "Specific Vacancy Requirements",
                "Salary and Benefits", "About us", "Required employees number", "Posted On", "Expiry Date", "CV Language"]
JOBSY_SEED = 52688   # رقم إعلان حقيقي (30 تشرين الثاني 2026) كنقطة بداية إن لم توجد حالة محفوظة


def jobsy_fields(page):
    txt = to_text(page)
    lines = [ln.strip() for ln in txt.split("\n") if ln.strip()]
    f, cur = {}, None
    for ln in lines:
        lab = next((L for L in JOBSY_LABELS if ln.rstrip(" :").lower() == L.lower() or ln.lower().startswith(L.lower() + ":")), None)
        if lab:
            cur = lab
            rest = ln[len(lab):].lstrip(" :").strip()
            f[cur] = rest
            continue
        if cur:
            f[cur] = (f[cur] + "\n" + ln).strip() if f[cur] else ln
            if cur not in ("Responsibilities", "Qualifications", "Specific Vacancy Requirements", "Salary and Benefits", "About us") and "\n" in f[cur]:
                f[cur] = f[cur].split("\n")[0]
    return f


def jobsy_date(v):
    v = (v or "").strip()
    for fmt in ("%b %d, %Y", "%B %d, %Y", "%d/%m/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d %b %Y", "%d %B %Y"):
        try:
            return datetime.strptime(v, fmt).strftime("%Y-%m-%d")
        except Exception:  # noqa
            pass
    return ""


def jobsy(src):
    """يقرأ الإعلانات الجديدة بالترتيب: من آخر رقم محفوظ حتى 10 أرقام فارغة متتالية (60 صفحة كحد أقصى في الجولة)."""
    try:
        st = json.loads(src.get("state") or "{}")
    except Exception:  # noqa
        st = {}
    nxt = int(st.get("next") or 0) or (JOBSY_SEED - 300)
    posts, misses, fetched, last_found = [], 0, 0, int(st.get("last") or 0)
    i = nxt
    while fetched < 60 and misses < 10:
        url = f"https://www.job.sy/company/vacancy/view.php?id={i}"
        fetched += 1
        try:
            _, page = http(url, timeout=25)
            f = jobsy_fields(page)
        except Exception as e:  # noqa
            f = {}
            if "404" not in str(e):
                log("   job.sy:", i, e)
        title = (f.get("Job Title") or "").strip()
        if not title:
            misses += 1
            i += 1
            time.sleep(0.6)
            continue
        misses, last_found = 0, i
        org, city, country = f.get("To work for", ""), f.get("City", ""), f.get("Country", "")
        body = [title, f"الجهة: {org}" if org else "", f"المكان: {city}{'، ' + country if country else ''}" if city or country else "",
                f"المجال: {f.get('Field of Work', '')}" if f.get("Field of Work") else "", f"نوع العمل: {f.get('Job Type', '')}" if f.get("Job Type") else "",
                f"المؤهل الأدنى: {f.get('Minimum Education Level', '')}" if f.get("Minimum Education Level") else ""]
        for k, ar in (("Responsibilities", "المسؤوليات"), ("Qualifications", "المؤهلات"), ("Specific Vacancy Requirements", "متطلبات خاصة"), ("Salary and Benefits", "الراتب والمزايا")):
            if f.get(k):
                body.append(f"\n{ar}:\n{f[k]}")
        dl = jobsy_date(f.get("Expiry Date", ""))
        if f.get("Expiry Date"):
            body.append(f"\nآخر موعد للتقديم: {dl or f['Expiry Date']}")
        apply = f"https://www.job.sy/jobseeker/application/apply.php?id={i}"
        body.append(f"\n📝 التقديم عبر الموقع: {apply}")
        posts.append({"url": url, "title": title, "text": "\n".join(x for x in body if x)[:4000], "date": int(time.time() * 1000),
                      "links": [apply, url], "deadline": dl, "org": org})
        i += 1
        time.sleep(0.8)
    # التالي: بعد آخر إعلان موجود (الأرقام الفارغة في الطرف قد تكون إعلانات لم تُنشر بعد)
    new_next = (last_found + 1) if misses >= 10 and last_found else i
    state = json.dumps({"next": max(new_next, nxt), "last": last_found, "at": int(time.time())})
    return posts, state


# ---------- روابط مختصرة (lnkd.in …) ----------
def resolve(url):
    try:
        final, page = http(url)
    except urllib.error.HTTPError as e:
        if e.code == 999:   # لينكدإن يمنع القراءة الآلية: يُعامل كمصدر بالمشاركة
            return {"kind": "manual", "value": url}
        raise
    target = final
    if "lnkd.in" in final or "linkedin.com/safety" in final:
        m = re.search(r'data-tracking-control-name="external_url_click"[^>]*href="([^"]+)"', page) or \
            re.search(r'<a[^>]+class="[^"]*artdeco-button[^"]*"[^>]+href="([^"]+)"', page) or \
            re.search(r'href="(https?://(?!(?:www\.)?(?:lnkd\.in|linkedin\.com/(?:safety|redir|legal|help)))[^"]+)"', page)
        if not m:
            raise Exception("تعذّر فك الرابط المختصر")
        target = html.unescape(m.group(1))
        try:
            target, _ = http(target)
        except Exception:
            pass
    tg = re.match(r"https?://(?:t\.me|telegram\.me)/(?:s/)?([A-Za-z0-9_]{4,})", target)
    if tg:
        return {"kind": "tg", "value": tg.group(1)}
    if re.search(r"(facebook\.com|fb\.com|fb\.me|linkedin\.com|instagram\.com)", target, re.I):
        return {"kind": "manual", "value": target.split("?")[0]}
    return {"kind": "site", "value": target}


def send(posts, sid, name):
    tot = {}
    for i in range(0, len(posts), 12):
        batch = [dict(p, srcName=p.get("srcName") or name) for p in posts[i:i + 12]]
        r = api("/ingest", {"posts": batch, "sourceId": sid})
        for k, v in r.items():
            if isinstance(v, int):
                tot[k] = tot.get(k, 0) + v
    return tot


def main():
    if not API or not KEY:
        print("WZ_API / WZ_KEY غير مضبوطين", file=sys.stderr)
        sys.exit(1)
    fast = os.environ.get("WZ_FAST") == "1"   # الجلب السريع كل 10 دقائق: القنوات العامة والمواقع فقط
    try:   # 3.9.4: حماية القراءات من البوت (اقتصادي / تجميد / إيقاف الجلب السريع)
        _ev = os.environ.get("GITHUB_EVENT_NAME", "")
        rq = api(("/tg/rq?fast=1&ev=" if fast else "/tg/rq?ev=") + _ev)
        if fast and not rq.get("fast", True):
            log(f"⏸ الجلب السريع: ليس دوره الآن ({rq.get('why', '')})")
            return
        if not rq.get("scrape", True):
            log("🧊 الجلب مجمّد مؤقتاً من «🧯 القراءات» في البوت")
            return
    except Exception as e:  # noqa
        log(f"تعذّر قراءة وضع الحماية: {e}")
    sources = api("/sources").get("sources", [])
    log(f"المصادر المفعّلة: {len(sources)}" + (" (جلب سريع)" if fast else ""))
    added_all = 0
    deferred = []   # مصادر تحتاج حساب القراءة الخاص (مجموعات، قنوات خاصة، بوتات)
    for s in sources:
        sid, kind, value, name = s["id"], s["kind"], s["value"], s.get("name") or s["value"]
        try:
            if kind == "link":
                r = resolve(value)
                api("/report", {"id": sid, "ok": True, "count": 0, "resolved": r})
                log(f"🔗 {name}: {value} → {r['kind']} {r['value']}")
                kind, value = r["kind"], r["value"]
            if kind == "manual":
                api("/report", {"id": sid, "ok": True, "count": 0})
                continue
            if kind in ("tgp", "tgbot", "tgc"):
                deferred.append(s)
                continue
            if kind == "tg":
                try:
                    posts, title = telegram(value)
                except Exception as e:  # noqa
                    if "غير متاحة" in str(e):   # مجموعة أو قناة بلا معاينة عامة ← حساب القراءة
                        deferred.append(s)
                        continue
                    raise
                if title and name == value:
                    name = title
            elif kind == "reliefweb":
                posts = reliefweb(value)
            elif kind == "rss":
                posts = rss(value)
            elif kind == "site" and "job.sy" in value:
                if fast:   # الجولة الساعية فقط (تجنّب قراءة نفس الأرقام في جولتين متزامنتين)
                    continue
                posts, jstate = jobsy(s)
                api("/report", {"id": sid, "ok": True, "count": 0, "state": jstate})
                log(f"🌐 job.sy: {len(posts)} إعلان • {jstate}")
            elif kind == "site":
                posts, _ = site(value)
            else:
                continue
            # 3.9.5: لا يُرسل للخادم إلا الجديد منذ آخر جولة (بصمات آخر الروابط المرسلة لكل مصدر)
            prev = set((s.get("mark") or "").split(","))
            marks = [hashlib.md5(str(p.get("url") or p.get("text", "")[:200]).encode()).hexdigest()[:8] for p in posts]
            new = [p for p, m in zip(posts, marks) if m not in prev]
            res = send(new, sid, name) if new else {}
            added = res.get("added", 0)
            added_all += added
            api("/report", {"id": sid, "ok": True, "count": len(posts), "name": name, "mark": ",".join(marks[:300])})
            log(f"✅ {name} ({kind}): {len(posts)} منشور ({len(new)} جديد) → {res}")
        except urllib.error.HTTPError as e:
            api("/report", {"id": sid, "ok": False, "err": f"HTTP {e.code}"})
            log(f"❌ {name}: HTTP {e.code}")
        except Exception as e:  # noqa
            api("/report", {"id": sid, "ok": False, "err": str(e)[:180]})
            log(f"❌ {name}: {e}")
        time.sleep(1)
    if deferred and fast:
        deferred = []   # حساب القراءة في الجلب الساعي فقط (حتى لا يحظره تيليغرام)
    # 3.7: قنوات التعلّم ← حساب القراءة يؤرشف ملفاتها (ويبحث عن ملفات جديدة) في الجلب الساعي
    learn_chans = [] if fast else [s for s in sources if s.get("purpose") == "learn" and s.get("kind") in ("tg", "tgc", "tgp")]
    if deferred or not fast:
        try:
            import tgu
            added_all += tgu.main(deferred, api, send, log, learn_chans)
        except ImportError as e:
            log(f"⏸ مكتبة telethon غير مثبتة: {e}")
        except Exception as e:  # noqa
            log(f"❌ حساب القراءة: {e}")
    if not fast:   # 3.5: طلب «ابحث عن قنوات جديدة» من البوت (حين لا يوجد مفتاح GitHub للتشغيل الفوري)
        try:
            if api("/tg/disc/config").get("requested"):
                import tg_discover
                tg_discover.main(api, log)
        except ImportError as e:
            log(f"⏸ اكتشاف القنوات: telethon غير مثبتة: {e}")
        except Exception as e:  # noqa
            log(f"❌ اكتشاف القنوات: {e}")
    api("/report", {"id": 0, "ok": True, "final": True})
    # الملخص اليومي للمطوّر بعد العاشرة مساءً بتوقيت دمشق (الخادم يمنع التكرار في اليوم نفسه)
    if datetime.now(timezone.utc).hour >= 19:
        try:
            api("/tg/digest", {})
        except Exception as e:  # noqa
            log(f"تعذّر إرسال الملخص: {e}")
    try:
        api("/tg/channel/tick", {})   # قناة الوظائف: ينشر عند حلول موعد (9 و18 بتوقيت دمشق افتراضياً)
    except Exception as e:  # noqa
        log(f"تعذّر النشر في القناة: {e}")
    log(f"انتهى. أُضيف {added_all} إعلاناً جديداً.")


if __name__ == "__main__":
    main()
