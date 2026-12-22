"""حساب القراءة الخاص في تيليغرام (Telethon): مجموعات، قنوات خاصة، وفهرسة بوتات المكتبات.

يُستدعى من scrape.py بعد المصادر العادية. الجلسة محفوظة في الخادم (/tg/secret) وليست في المستودع.
"""
import asyncio
import hashlib
import json
import os
import re
import time
from datetime import datetime, timedelta, timezone

from telethon import TelegramClient, errors, functions, types
from telethon.sessions import StringSession

DOC_EXT = re.compile(r"\.(pdf|docx?|pptx?|xlsx?|epub)$", re.I)
NAV = re.compile(r"^\W*(go back|back|main menu|menu|home|رجوع|عودة|العودة|القائمة الرئيسية|الرئيسية|تواصل معنا|اتصل بنا|حول\b.*|about\b.*|contact\b.*|help|مساعدة|⬅|🔙|🏠)\W*$", re.I)
NEXT = re.compile(r"(?i)(next|التالي|الصفحة التالية|المزيد|more)[^\n/]*?(/[A-Za-z0-9_]+)")
TIME_BUDGET = 9 * 60          # أقصى وقت لحساب القراءة في كل تشغيل
BOT_ACTIONS = 30              # أقصى عدد ضغطات لكل بوت في التشغيل الواحد (يُكمل في التشغيل التالي)
PAUSE_H = 12                  # توقف عند بطء البوت أو عدم رده
BOT_CYCLE_DAYS = 90           # إعادة الفهرسة كل 3 أشهر (أو يدوياً من زر الأدمن)
MAX_JOINS = 2                 # انضمامات جديدة في كل تشغيل (تجنّب الاشتباه)
DEAD = (errors.AuthKeyUnregisteredError, errors.SessionRevokedError, errors.UserDeactivatedError,
        errors.UserDeactivatedBanError, errors.AuthKeyDuplicatedError)


def size_str(n):
    n = float(n or 0)
    for u in ("B", "KB", "MB", "GB"):
        if n < 1024 or u == "GB":
            return (f"{n:.0f} {u}" if u in ("B", "KB") else f"{n:.1f} {u}")
        n /= 1024


def file_of(m):
    f = getattr(m, "file", None)
    name = getattr(f, "name", None) if f else None
    if name and DOC_EXT.search(name.strip()):
        return {"name": name.strip(), "size": size_str(getattr(f, "size", 0))}
    return None


def links_of(m):
    out = [e.url for e in (m.entities or []) if isinstance(e, types.MessageEntityTextUrl) and e.url]
    out += re.findall(r"https?://[^\s<>\"'()\]]+", m.message or "")
    return out


def menu_of(msgs):
    for m in reversed(msgs):
        rm = getattr(m, "reply_markup", None)
        if isinstance(rm, types.ReplyKeyboardMarkup):
            return [b.text for row in rm.rows for b in row.buttons if getattr(b, "text", "").strip()]
    return None


class Shared:
    """ما تتشاركه حسابات القراءة في التشغيل الواحد (خريطة المكتبة، المفاتيح المعروفة، الوقت)."""
    def __init__(self):
        self.t0 = time.time()
        self.libmap, self.no_fwd, self.dirty, self.kk = {}, {}, False, None


class Ctx:
    def __init__(self, api, send, log, sh=None, k="s1", label=""):
        self.api, self.send, self._log = api, send, log
        self.sh = sh or Shared()
        self.k, self.label = k, label
        self.joins = 0
        self.lib = None
        self.groups = None
        self.dead, self.backup = False, False
        self.libcfg, self.arch_ent = {}, None
        self.flood_until, self.err = 0, ""
        self.n_read = self.n_arch = self.n_srch = 0
        # 4.0.15: ذاكرة القنوات لكل حساب (id+access_hash) بدل البحث بالاسم كل تشغيل
        self.ents, self.ents_new, self.ents_drop = {}, {}, []
        self.res_n = self.hit_n = 0
        self.floods, self.flood_s, self.slow = 0, 0, False

    def note_flood(self, sec):
        self.floods += 1
        self.flood_s += int(sec or 0)

    def log(self, t):
        self._log((f"[{self.label}] " if self.label else "") + t)

    # مشتركة بين الحسابات
    libmap = property(lambda self: self.sh.libmap, lambda self, v: setattr(self.sh, "libmap", v))
    no_fwd = property(lambda self: self.sh.no_fwd)
    dirty = property(lambda self: self.sh.dirty, lambda self, v: setattr(self.sh, "dirty", v))
    _kk = property(lambda self: self.sh.kk, lambda self, v: setattr(self.sh, "kk", v))

    def left(self):
        return TIME_BUDGET - (time.time() - self.sh.t0)


# ---------- مجموعات وقنوات ----------
RES_CAP = 8        # 4.0.16: أقصى بحث بالاسم لقنوات جديدة لكل حساب في الجولة (الباقي في الجولات التالية)
RES_GAP = 6        # ثوانٍ بين كل بحث بالاسم والذي يليه


class Deferred(Exception):
    """مصدر جديد على هذا الحساب تأجّل لجولة قادمة حتى لا يتجاوز سقف البحث بالاسم."""


async def _resolve_gate(ctx, cap):
    if cap and ctx.res_n >= RES_CAP:
        ctx.deferred_n = getattr(ctx, "deferred_n", 0) + 1
        raise Deferred("⏳ مؤجّل للجولة القادمة (سقف البحث)")
    if ctx.res_n:
        await asyncio.sleep(RES_GAP)


def src_key(s):
    k, v = s["kind"], s["value"]
    if k == "tgp":
        return "tgp:" + v.rsplit("+", 1)[-1].rsplit("/", 1)[-1]
    if k == "tgc":
        return "tgc:" + str(v)
    return _ekey(v)


def _ekey(v):
    return str(v).strip().lower().lstrip("@").replace("https://", "").replace("t.me/", "")


async def cached_entity(client, ctx, value, key=None, resolve=None, cap=False):
    """يقرأ الكيان من ذاكرة الحساب (بلا ResolveUsername)، وإن لم يوجد يبحث مرة ويحفظه."""
    key = key or _ekey(value)
    ents = getattr(ctx, "ents", None)
    if ents is None:
        return await (resolve() if resolve else client.get_entity(value))
    v = ents.get(key)
    if v:
        try:
            kind, i, h = v.split(":")
            peer = (types.InputPeerChannel(int(i), int(h)) if kind == "c" else
                    types.InputPeerUser(int(i), int(h)) if kind == "u" else types.InputPeerChat(int(i)))
            e = await client.get_entity(peer)
            ctx.hit_n += 1
            return e
        except errors.FloodWaitError:
            raise
        except Exception:  # noqa — المفتاح قديم أو الحساب خرج من القناة ← نبحث من جديد
            ents.pop(key, None)
            ctx.ents_drop.append(key)
    if not resolve:
        await _resolve_gate(ctx, cap)
    e = await (resolve() if resolve else client.get_entity(value))
    ctx.res_n += 1
    ent_save(ctx, key, e)
    return e


def ent_save(ctx, key, e):
    try:
        if isinstance(e, types.Channel):
            v = f"c:{e.id}:{e.access_hash}"
        elif isinstance(e, types.User):
            v = f"u:{e.id}:{e.access_hash}"
        elif isinstance(e, types.Chat):
            v = f"g:{e.id}:0"
        else:
            return
        if getattr(ctx, "ents", None) is not None and ctx.ents.get(key) != v:
            ctx.ents[key] = v
            ctx.ents_new[key] = v
    except Exception:  # noqa
        pass


def watch_flood(client, ctx):
    """4.0.15: كل إنذار FloodWait يُحسب للحساب؛ القصير (≤60ث) ننتظره ونبطّئ الحساب بقية التشغيل،
    والطويل يُرفع كما هو فيتوقف الحساب وتنتقل مصادره لغيره."""
    try:
        client.flood_sleep_threshold = 0
        orig = client._call

        async def _call(*a, **kw):
            for i in range(3):
                try:
                    return await orig(*a, **kw)
                except errors.FloodWaitError as e:
                    ctx.note_flood(e.seconds)
                    if e.seconds <= 60 and i < 2:
                        if not ctx.slow:
                            ctx.log(f"🐢 إنذار قصير {e.seconds}ث — تهدئة هذا الحساب بقية التشغيل")
                        ctx.slow = True
                        await asyncio.sleep(e.seconds + 1)
                        continue
                    raise
        client._call = _call
    except Exception:  # noqa
        pass


async def entity_for(client, ctx, s):
    kind, value = s["kind"], s["value"]
    if kind == "tgc":   # مجموعة/قناة خاصة الحساب عضو فيها، مضافة برابط رسالة t.me/c/<id>/<msg>
        ck = "tgc:" + str(value)
        if getattr(ctx, "ents", None) and ck in ctx.ents:
            try:
                return await cached_entity(client, ctx, value, ck, resolve=lambda: _no())
            except Exception:  # noqa
                pass
        if ctx.groups is None:
            ctx.groups = {}
            async for d in client.iter_dialogs():
                if isinstance(d.entity, (types.Channel, types.Chat)):
                    ctx.groups[d.entity.id] = d.entity
        ent = ctx.groups.get(int(value))
        if not ent:
            raise RuntimeError("الحساب الخاص ليس عضواً في هذه المجموعة؛ أضفه إليها أولاً")
        ent_save(ctx, ck, ent)
        return ent
    if kind == "tgp":
        h = value.rsplit("+", 1)[-1].rsplit("/", 1)[-1]
        ck = "tgp:" + h
        if getattr(ctx, "ents", None) and ck in ctx.ents:   # انضم سابقاً ← لا CheckChatInvite
            try:
                return await cached_entity(client, ctx, value, ck, resolve=lambda: _no())
            except errors.FloodWaitError:
                raise
            except Exception:  # noqa
                pass
        await _resolve_gate(ctx, True)
        inv = await client(functions.messages.CheckChatInviteRequest(h))
        ctx.res_n += 1
        if isinstance(inv, types.ChatInviteAlready):
            ent_save(ctx, ck, inv.chat)
            return inv.chat
        if ctx.joins >= MAX_JOINS:
            raise RuntimeError("⏸ ينتظر دوره للانضمام (انضمامان في كل ساعة)")
        ctx.joins += 1
        try:
            r = await client(functions.messages.ImportChatInviteRequest(h))
            ent_save(ctx, ck, r.chats[0])
            return r.chats[0]
        except errors.InviteRequestSentError:
            raise RuntimeError("⏸ أُرسل طلب انضمام، بانتظار موافقة مشرف المجموعة")
    return await cached_entity(client, ctx, value, cap=True)


async def warm(client, ctx, un):
    """يحمّل كيان البوت/القناة من الذاكرة مرة، فتصبح الإشارة إليه بالاسم بعدها بلا بحث."""
    if not un or not isinstance(un, str):
        return
    try:
        await cached_entity(client, ctx, un)
    except errors.FloodWaitError:
        raise
    except Exception:  # noqa
        pass


async def _no():
    raise KeyError("not cached")


async def chat_posts(client, ctx, s):
    ent = await entity_for(client, ctx, s)
    # حماية الخصوصية: لا نقرأ أبداً محادثة شخصية مع مستخدم أو بوت، فقط قنوات ومجموعات
    if isinstance(ent, types.User):
        raise RuntimeError("⛔ هذا حساب شخص وليس قناة أو مجموعة؛ لا تُقرأ المحادثات الخاصة")
    uname = getattr(ent, "username", None)
    posts = []
    async for m in client.iter_messages(ent, limit=60):
        if not isinstance(m, types.Message):
            continue
        url = f"https://t.me/{uname}/{m.id}" if uname else f"https://t.me/c/{ent.id}/{m.id}"
        text = (m.message or "").strip()
        p = {"url": url, "text": text, "date": int(m.date.timestamp() * 1000), "links": links_of(m)}
        f = file_of(m)
        if f:
            p["file"], p["open"] = f, url
            if not text:
                p["text"] = f["name"]
        if p["text"]:
            posts.append(p)
    return posts, getattr(ent, "title", "") or ""


# ---------- بوتات المكتبات ----------
async def say(client, bot, text, timeout=60):
    """يرسل نصاً للبوت وينتظر ردوده حتى تهدأ (البوتات البطيئة مثل Manybot قد تتأخر)."""
    sent = await client.send_message(bot, text)
    got, quiet, t0 = [], 0, time.time()
    await asyncio.sleep(2)
    while time.time() - t0 < timeout:
        ms = [m for m in await client.get_messages(bot, min_id=sent.id, limit=100) if not m.out]
        if len(ms) == len(got):
            quiet += 1
        else:
            quiet, got = 0, ms
        if got and quiet >= 2:
            break
        await asyncio.sleep(2)
    await asyncio.sleep(3)   # تمهّل بين الضغطات
    return sorted(got, key=lambda m: m.id)


def collect(bot, title, msgs, path, page):
    where = " ← ".join(path) + (f" ← الصفحة {page}" if page > 1 else "")
    out = []
    for m in msgs:
        f = file_of(m)
        if f:
            key = hashlib.md5(f"{f['name']}|{f['size']}".encode()).hexdigest()[:10]
            out.append({"_mid": m.id, "_key": key, "url": f"https://t.me/{bot}?f={key}", "open": f"https://t.me/{bot}", "file": f,
                        "text": f"{f['name']}\n{' • '.join(path)}", "date": int(time.time() * 1000),
                        "howto": f"افتح البوت ← اضغط: {where}", "srcName": title})
        elif len((m.message or "").strip()) > 80 and not NEXT.search(m.message or ""):
            out.append({"url": f"https://t.me/{bot}?m={hashlib.md5((m.message or '').encode()).hexdigest()[:10]}",
                        "text": m.message.strip(), "date": int(m.date.timestamp() * 1000), "links": links_of(m),
                        "srcName": title})
    return out


class BotQuiet(Exception):
    pass


async def crawl_bot(client, ctx, s, name):
    bot = s["value"]
    ent = await cached_entity(client, ctx, bot, cap=True)
    if not (isinstance(ent, types.User) and getattr(ent, "bot", False)):
        raise RuntimeError("⛔ هذا المعرّف ليس بوتاً؛ الفهرسة للبوتات فقط")
    st = {}
    try:
        st = json.loads(s.get("state") or "{}")
    except Exception:  # noqa
        pass
    now = time.time()
    if st.get("pause_until", 0) > now:
        return 0, None, st   # متوقف مؤقتاً بعد بطء البوت
    todo, cycle_at = st.get("todo") or [], st.get("at", 0)
    if not todo and cycle_at and now - cycle_at < BOT_CYCLE_DAYS * 86400:
        return 0, None, st   # فُهرس مؤخراً
    st.pop("pause_until", None)
    first = await say(client, bot, "/start")
    if not first:
        st["pause_until"] = now + PAUSE_H * 3600
        st["note"] = "البوت لم يرد خلال دقيقة؛ توقف 12 ساعة"
        return 0, -1, st
    # بوتات Manybot لا تعيد لوحة الأزرار مع كل /start: نحفظ القائمة الرئيسية أول مرة
    root = menu_of(first) or st.get("root")
    if not root:   # لم تُحفظ بعد: جرّب أزرار العودة المعتادة لاستدعاء اللوحة
        for cmd in ("Main Menu", "القائمة الرئيسية", "/menu"):
            root = menu_of(await say(client, bot, cmd, timeout=30))
            if root:
                break
    if not root and todo:   # استكمال دورة قائمة: الأقسام المتبقية تكفي للمتابعة
        root = list(dict.fromkeys(p[0] for p in todo))
    if not root:
        raise RuntimeError("البوت لم يُظهر لوحة أزرار ولا توجد قائمة محفوظة: " + (first[-1].message or "")[:80])
    st["root"] = root
    if not todo:
        todo, cycle_at = [[b] for b in root if not NAV.match(b)], 0
        st["files"] = 0
    actions, total = 1, 0
    try:
        while todo and actions < BOT_ACTIONS and ctx.left() > 90:
            path = todo[0]
            parent = root
            rs = st.get("resume") or {}
            if rs.get("path") == path and rs.get("cmd"):   # استكمال قسم طويل من الصفحة التي توقف عندها
                page = rs.get("page", 2)
                msgs = await say(client, bot, rs["cmd"])
                actions += 1
                if not msgs:
                    raise BotQuiet()
                posts = collect(bot, name, msgs, path, page)
            else:
                if not await say(client, bot, "/start"):
                    raise BotQuiet()
                actions += 1
                msgs = []
                for i, step in enumerate(path):
                    if i == len(path) - 1:
                        parent = (menu_of(msgs) or parent) if msgs else parent
                    msgs = await say(client, bot, step)
                    actions += 1
                    if not msgs:
                        raise BotQuiet()
                posts, page = collect(bot, name, msgs, path, 1), 1
            st.pop("resume", None)
            unfinished = None
            while page < 60:
                nx = None
                for m in msgs:
                    mm = NEXT.search(m.message or "")
                    if mm:
                        nx = mm.group(2)
                if not nx:
                    break
                if actions >= BOT_ACTIONS or ctx.left() < 90:
                    unfinished = {"path": path, "cmd": nx, "page": page + 1}
                    break
                nx = None
                for m in msgs:
                    mm = NEXT.search(m.message or "")
                    if mm:
                        nx = mm.group(2)
                msgs = await say(client, bot, nx)
                actions, page = actions + 1, page + 1
                if not msgs:
                    raise BotQuiet()
                posts += collect(bot, name, msgs, path, page)
            if unfinished:
                st["resume"] = unfinished
            else:
                todo.pop(0)   # القسم اكتمل
            sub = None if unfinished else menu_of(msgs)
            if sub and len(path) < 3 and set(sub) != set(parent) and set(sub) != set(root):
                todo += [path + [b] for b in sub if not NAV.match(b) and b not in path]
            if posts:
                await to_library(client, ctx, bot, posts)
                for p in posts:
                    p.pop("_mid", None); p.pop("_key", None)
                res = ctx.send(posts, s["id"], name)
                total += len(posts)
                st["files"] = st.get("files", 0) + sum(1 for p in posts if p.get("file"))
                ctx.log(f"   🤖 {' ← '.join(path)}: {len(posts)} عنصر → {res}")
            if unfinished:
                break
    except BotQuiet:
        st["pause_until"] = time.time() + PAUSE_H * 3600
        st["note"] = "البوت توقف عن الرد وسط الفهرسة؛ توقف 12 ساعة ثم يكمل من حيث وقف"
    st.update({"todo": todo, "at": cycle_at if todo else time.time()})
    st["fwd"] = sum(1 for k in ctx.libmap if k.startswith(bot + ":"))
    if not todo:
        st.pop("note", None)
    return total, len(todo), st


# ---------- «مكتبة وظيفتي»: قناة عامة يُوجَّه إليها كل ملف ليصير له رابط مباشر ----------
LIB_USERNAME = "wazifati_lib"


async def ensure_library(client, ctx):
    """يجد القناة أو ينشئها مرة واحدة ويحفظ بياناتها في الخادم."""
    try:
        ctx.lib = json.loads(ctx.api("/tg/secret?k=lib").get("v") or "{}")
        ctx.libmap = json.loads(ctx.api("/tg/secret?k=libmap").get("v") or "{}")
    except Exception:  # noqa
        ctx.lib, ctx.libmap = {}, {}
    if ctx.lib.get("username"):
        return
    ch = None
    async for d in client.iter_dialogs():
        e = d.entity
        if isinstance(e, types.Channel) and (e.username or "").lower() in (LIB_USERNAME, LIB_USERNAME + "_sy") \
                and (getattr(e, "creator", False) or getattr(e, "admin_rights", None)):
            ch = e
            break
    if not ch:
        try:   # القناة موجودة (أنشأها المالك) لكن الحساب ليس مشرفاً فيها ← لا ننشئ قناة ثانية
            await client.get_entity(LIB_USERNAME)
            raise RuntimeError(f"القناة @{LIB_USERNAME} موجودة لكن الحساب الخاص ليس مشرفاً فيها؛ أضفه مشرفاً بصلاحية النشر")
        except (ValueError, errors.RPCError):
            pass
        r = await client(functions.channels.CreateChannelRequest(
            title="مكتبة وظيفتي 📚", about="ملفات وأدلة تدريبية مجانية يجمعها تطبيق «وظيفتي» من مصادرها، مع ذكر المصدر الأصلي.", megagroup=False))
        ch = r.chats[0]
        for un in (LIB_USERNAME, LIB_USERNAME + "_sy"):
            try:
                await client(functions.channels.UpdateUsernameRequest(ch, un))
                ch.username = un
                break
            except errors.RPCError as e:  # اسم محجوز أو غير متاح
                ctx.log(f"تعذّر حجز @{un}: {e}")
        if not ch.username:
            raise RuntimeError("أُنشئت القناة لكن تعذّر حجز اسم عام لها")
        ctx.api("/tg/notify", {"text": f"📚 أُنشئت قناة «مكتبة وظيفتي»: https://t.me/{ch.username}\nسيُوجَّه إليها كل ملف من بوتات المكتبات ليصير له رابط مباشر."})
    ctx.lib = {"id": ch.id, "username": ch.username}
    ctx.api("/tg/secret", {"k": "lib", "v": json.dumps(ctx.lib)})


async def pdf_text(client, m, budget):
    """نص أول صفحتين من PDF صغير (للتصنيف أدق: الاختصاص والحقوق). حد أقصى لعدد الملفات لكل تشغيل."""
    try:
        f = getattr(m, "file", None)
        if budget[0] <= 0 or not f or not (f.name or "").lower().endswith(".pdf") or (f.size or 0) > 6 * 1024 * 1024:
            return ""
        budget[0] -= 1
        import io
        from pypdf import PdfReader  # noqa
        data = await client.download_media(m, file=bytes)
        r = PdfReader(io.BytesIO(data))
        return "\n".join((r.pages[i].extract_text() or "") for i in range(min(2, len(r.pages))))[:4000]
    except Exception:  # noqa
        return ""


async def _archive_entity(client, ctx):
    if getattr(ctx, "arch_ent", None) is None:
        try:
            aid = int(str(ctx.libcfg.get("archive", "0")).replace("-100", ""))
            ck = f"arch:{aid}"
            if getattr(ctx, "ents", None) and ck in ctx.ents:   # 4.0.15: من الذاكرة بلا قراءة المحادثات
                try:
                    ctx.arch_ent = await cached_entity(client, ctx, aid, ck, resolve=lambda: _no())
                    return ctx.arch_ent
                except errors.FloodWaitError:
                    raise
                except Exception:  # noqa
                    pass
            try:
                ctx.arch_ent = await client.get_entity(types.PeerChannel(aid))
            except (ValueError, errors.RPCError):   # حساب مساعد: القناة الخاصة تُعرف من محادثاته
                ctx.arch_ent = None
                async for d in client.iter_dialogs():
                    if isinstance(d.entity, types.Channel) and d.entity.id == aid:
                        ctx.arch_ent = d.entity
                        break
                if ctx.arch_ent is None:
                    raise RuntimeError("الحساب ليس عضواً في الأرشيف الخاص")
            ent_save(ctx, ck, ctx.arch_ent)
        except Exception as e:  # noqa
            ctx.arch_ent = False
            ctx.log(f"⚠️ الأرشيف الخاص غير متاح (هل الحساب مشرف فيه؟): {e}")
    return ctx.arch_ent or None


def fkey(name, size):
    return hashlib.md5(f"{name}|{size}".encode()).hexdigest()[:10]


def known_keys(ctx):
    """مفاتيح كل الملفات المؤرشفة سابقاً (من البوتات والقنوات والبحث) لمنع التكرار."""
    if getattr(ctx, "_kk", None) is None:
        ctx._kk = {k.split(":", 1)[-1] for k in ctx.libmap}
    return ctx._kk


async def archive_pairs(client, ctx, pairs, tag):
    """يصنّف ثم يؤرشف ثم ينشر المجاني. pairs = [(post, message)]. يعيد [(post, ok)].
    المفتاح tag:key في libmap: رقم = منشور عام في المكتبة، "a<id>" = في الأرشيف فقط."""
    un = (ctx.lib or {}).get("username")
    if not un:
        return []
    arch = await _archive_entity(client, ctx)
    budget = [6]
    done = []
    for i in range(0, len(pairs), 10):
        if ctx.left() < 90:
            break
        chunk = pairs[i:i + 10]
        items = []
        for p, m in chunk:
            f = getattr(m, "file", None) if m else None
            items.append({"name": (f.name if f else "") or (p.get("file") or {}).get("name", ""), "caption": (m.message if m else "") or "",
                          "size": (p.get("file") or {}).get("size", ""), "howto": p.get("howto", ""), "text": await pdf_text(client, m, budget) if m else "",
                          "sid": p.get("_sid")})
        try:
            cls = ctx.api("/tg/libclass", {"items": items}).get("items", [])
        except Exception:  # noqa
            cls = [{"rights": "unk", "caption": ""}] * len(items)
        for (p, m), c in zip(chunk, cls):
            if not m or not getattr(m, "media", None):
                continue
            k = f"{tag}:{p['_key']}"
            a_id = None
            if arch:
                am = await client.send_file(arch, m.media, caption=c.get("caption", ""), parse_mode="html")
                a_id = am.id
                await asyncio.sleep(2)
            p.update({"rights": c.get("rights", "unk"), "doctype": c.get("doctype", ""), "publisher": c.get("publisher", ""),
                      "arch": a_id, "title": c.get("title", ""), "specs": c.get("specs", ""), "lang": c.get("lang", ""),
                      "hold": c.get("hold", 0), "mod_why": c.get("mod_why", "")})
            did = getattr(getattr(m, "document", None), "id", None)
            if did:
                p["docid"] = str(did)
            # 4.0: النشر العام صار في مجموعة المكتبة (مهمة lib_group بالمواضيع)؛ هنا الأرشفة فقط
            ctx.libmap[k] = f"a{a_id or 0}"
            known_keys(ctx).add(p["_key"])
            if p.get("docid"):   # 3.9: الملف نفسه بأسماء مختلفة (نفس معرّف تيليغرام) لا يُؤرشف مرتين
                ctx.libmap["D:" + p["docid"]] = ctx.libmap[k]
                known_keys(ctx).add(p["docid"])
            ctx.dirty = True
            ctx.n_arch += 1
            done.append(p)
    return done


async def to_library(client, ctx, bot, posts):
    """3.6: كل ملف جديد من بوت مكتبة ← يُصنَّف ← الأرشيف الخاص دائماً ← المكتبة العامة إن كان «✅ مجانياً»."""
    if ctx.lib is None or ctx.no_fwd.get(bot) or not ctx.lib.get("username"):
        return
    un = ctx.lib["username"]
    todo = []
    for p in posts:
        k = f"{bot}:{p.get('_key')}"
        if not p.get("_mid"):
            continue
        if k in ctx.libmap:
            v = ctx.libmap[k]
            if isinstance(v, int):
                p["open"] = f"https://t.me/{un}/{v}"
        else:
            todo.append(p)
    for i in range(0, len(todo), 10):
        if ctx.left() < 90:
            return
        chunk = todo[i:i + 10]
        try:
            msgs = await client.get_messages(bot, ids=[p["_mid"] for p in chunk])
        except Exception as e:  # noqa
            ctx.log(f"تعذّر قراءة ملفات {bot}: {e}")
            return
        try:
            await archive_pairs(client, ctx, list(zip(chunk, msgs)), bot)
        except errors.ChatForwardsRestrictedError:
            ctx.no_fwd[bot] = True
            ctx.log(f"🔒 البوت {bot} يمنع النسخ؛ تبقى ملفاته بطريقة «افتح البوت ← اضغط…»")
            return
        except errors.FloodWaitError as e:
            ctx.log(f"⏸ انتظار {e.seconds}ث — إكمال المكتبة في التشغيل القادم")
            return
        except Exception as e:  # noqa
            ctx.log(f"مكتبة: {e}")


# ---------- 3.7: ملفات قنوات التعلّم + البحث عن الملفات ----------
FILES_PER_RUN = 25      # أقصى ملفات جديدة تؤرشف في التشغيل (قنوات + بحث)
SEARCH_PER_RUN = 3      # استعلامات بحث في التشغيل (تيليغرام يحدّ سرعة البحث العام)


def _file_post(m, chat, via, q=""):
    f = file_of(m)
    if not f:
        return None
    un = getattr(chat, "username", None)
    url = f"https://t.me/{un}/{m.id}" if un else f"https://t.me/c/{chat.id}/{m.id}"
    did = getattr(getattr(m, "document", None), "id", None)
    return {"_key": fkey(f["name"], f["size"]), "_did": str(did) if did else "", "file": f, "url": url, "open": url, "name": f["name"], "size": f["size"],
            "caption": (m.message or "")[:1500], "date": int(m.date.timestamp() * 1000), "srcName": getattr(chat, "title", "") or un or "",
            "via": via, "q": q}


def _register(ctx, posts, sid=None):
    if not posts:
        return
    items = [{k: p.get(k) for k in ("url", "name", "size", "caption", "date", "srcName", "via", "q", "rights", "doctype",
                                    "publisher", "arch", "title", "specs", "lang", "libmsg", "hold", "mod_why", "docid")} for p in posts]
    for it in items:
        it["sourceId"] = sid
    try:
        ctx.api("/tg/libfiles", {"items": items})
    except Exception as e:  # noqa
        ctx.log(f"تعذّر تسجيل الملفات: {e}")


async def learn_files(client, ctx, chans):
    """(أ) كل ملف في قنوات التعلّم الموافق عليها ← تصنيف ← أرشيف ← المكتبة العامة إن كان مجانياً.
    الجديد أولاً، ثم سحب القديم تدريجياً (الحالة لكل قناة: hi أعلى رسالة رأيناها، lo أقدم ما وصلنا إليه)."""
    if not chans or ctx.lib is None:
        return 0
    try:
        st = json.loads(ctx.api("/tg/secret?k=libchan").get("v") or "{}")
    except Exception:  # noqa
        st = {}
    left, total = FILES_PER_RUN, 0
    flt = types.InputMessagesFilterDocument()
    # القنوات الأقل تقدّماً أولاً حتى تتوزع الحصة بالعدل
    for s in sorted(chans, key=lambda x: st.get(str(x["id"]), {}).get("at", 0)):
        if left <= 0 or ctx.left() < 150:
            break
        cs = st.setdefault(str(s["id"]), {"hi": 0, "lo": 0, "done": False, "n": 0})
        cs["at"] = int(time.time())
        if cs.get("nofwd"):
            continue
        try:
            try:
                ent = await entity_for(client, ctx, s)
            except Deferred:
                continue
            if isinstance(ent, types.User):
                continue
            pairs, seen = [], known_keys(ctx)
            first = cs["hi"] == 0
            got_hi, got_lo = cs["hi"], 0
            # أول مرة: أحدث الملفات؛ بعدها: الجديد بعد آخر ما رأيناه، الأقدم أولاً (بلا فجوات)
            it = client.iter_messages(ent, filter=flt, limit=min(30, left)) if first else \
                client.iter_messages(ent, filter=flt, min_id=cs["hi"], reverse=True, limit=min(30, left))
            async for m in it:
                got_hi = max(got_hi, m.id)
                got_lo = m.id if not got_lo else min(got_lo, m.id)
                p = _file_post(m, ent, "chan")
                if p and p["_key"] not in seen and p["_did"] not in seen:
                    p["_sid"] = s["id"]
                    pairs.append((p, m))
            if first:
                cs["lo"] = got_lo
                if not got_lo:
                    cs["done"] = True
            cs["hi"] = got_hi
            if not cs.get("done") and len(pairs) < left and cs.get("lo"):
                n_old = 0
                async for m in client.iter_messages(ent, filter=flt, offset_id=cs["lo"], limit=min(30, left - len(pairs))):
                    n_old += 1
                    cs["lo"] = m.id
                    p = _file_post(m, ent, "chan")
                    if p and p["_key"] not in seen and p["_did"] not in seen:
                        p["_sid"] = s["id"]
                        pairs.append((p, m))
                if n_old == 0:
                    cs["done"] = True
            done = await archive_pairs(client, ctx, pairs, "F")
            _register(ctx, done, s["id"])
            cs["n"] = cs.get("n", 0) + len(done)
            left -= len(done)
            total += len(done)
            if done:
                ctx.log(f"🎓 {getattr(ent, 'title', s['value'])}: أُرشف {len(done)} ملف" + ("" if cs.get("done") else " (السحب القديم مستمر)"))
        except errors.ChatForwardsRestrictedError:
            cs["nofwd"] = True
            ctx.log(f"🔒 {s['value']} تمنع النسخ؛ تبقى ملفاتها برابطها الأصلي")
        except errors.FloodWaitError as e:
            ctx.log(f"⏸ ملفات القنوات: انتظار {e.seconds}ث")
            break
        except Exception as e:  # noqa
            ctx.log(f"ملفات {s['value']}: {str(e)[:150]}")
    try:
        ctx.api("/tg/secret", {"k": "libchan", "v": json.dumps(st)})
    except Exception:  # noqa
        pass
    return total


async def lib_extra(client, ctx):
    if ctx.lib is None:
        return
    for fn, args, need, label in ((lib_search, (getattr(ctx, "search_jobs", []),), 150, "بحث الملفات"), (learn_files, (getattr(ctx, "learn", []),), 150, "ملفات قنوات التعلّم")):
        if ctx.left() > need:
            try:
                await fn(client, ctx, *args)
            except Exception as e:  # noqa
                ctx.log(f"{label}: {e}")


async def lib_search(client, ctx, jobs):
    """(ب) بحث عام في تيليغرام عن ملفات بالكلمات: طلبات الأدمن من البوت أولاً ثم كلمات الاختصاصات بالتناوب.
    فقط منشورات القنوات العامة (لا مجموعات ولا محادثات شخصية)."""
    if ctx.lib is None or not jobs:
        return
    flt = types.InputMessagesFilterDocument()
    results = []
    for j in jobs:
        if ctx.left() < 120:
            break
        q = j["q"]
        res = {"q": q, "chat": j.get("chat"), "found": 0, "new": 0, "free": 0, "items": []}
        ctx.n_srch += 1
        try:
            pairs, seen = [], known_keys(ctx)
            async for m in client.iter_messages(None, search=q, filter=flt, limit=40):
                ch = getattr(m, "chat", None)
                # خصوصية: قنوات بث عامة فقط
                if not (isinstance(ch, types.Channel) and getattr(ch, "broadcast", False) and getattr(ch, "username", None)):
                    continue
                if getattr(ch, "noforwards", False):
                    continue
                p = _file_post(m, ch, "search", q)
                if not p:
                    continue
                res["found"] += 1
                if p["_key"] not in seen and p["_did"] not in seen and p["_key"] not in {x["_key"] for x, _ in pairs}:
                    pairs.append((p, m))
            pairs = pairs[:25 if j.get("manual") else 8]
            done = []
            for i in range(0, len(pairs), 5):   # دفعات صغيرة: ملف قناة يمنع النسخ لا يوقف البقية
                try:
                    done += await archive_pairs(client, ctx, pairs[i:i + 5], "F")
                except errors.ChatForwardsRestrictedError:
                    continue
            _register(ctx, done)
            res["new"] = len(done)
            res["free"] = sum(1 for p in done if p.get("rights") == "free")
            res["items"] = [{"t": p.get("title") or p["name"], "l": p["open"], "r": p.get("rights")} for p in done[:10]]
            ctx.log(f"🔎 «{q}»: {res['found']} ملف، جديد {res['new']} (مجاني {res['free']})")
        except errors.FloodWaitError as e:
            ctx.log(f"⏸ بحث الملفات: انتظار {e.seconds}ث")
            res["err"] = "flood"
            results.append(res)
            break
        except Exception as e:  # noqa
            res["err"] = str(e)[:120]
            ctx.log(f"بحث «{q}»: {e}")
        results.append(res)
        await asyncio.sleep(4)
    try:
        ctx.api("/tg/libsearch", {"results": results})
    except Exception as e:  # noqa
        ctx.log(f"تعذّر حفظ نتائج البحث: {e}")


async def bot_copy(client, ctx, arch, items):
    """يرسل الملف للبوت ليحفظ معرّفه (نسخة احتياطية)، ثم يحذف الرسالة من المحادثة بعد ثوانٍ:
    البوت يكون قد حفظ المعرّف، والمعرّف يبقى صالحاً بعد الحذف."""
    bot = ctx.libcfg.get("bot")
    if not arch or not bot or not items:
        return
    sent = []
    try:
        await warm(client, ctx, bot)
        for r in items:
            if ctx.left() < 90:
                break
            ms = await client.get_messages(arch, ids=[r["arch"]])
            m = ms[0] if ms and ms[0] and getattr(ms[0], "media", None) else None
            if m:
                sm = await client.send_file(bot, m.media, caption=f"lib:{r['id']}")
                sent.append(sm.id)
                await asyncio.sleep(1.5)
    finally:
        if sent:
            await asyncio.sleep(6)
            for i in range(0, len(sent), 100):
                await client.delete_messages(bot, sent[i:i + 100], revoke=True)
            ctx.log(f"🤖 نسخة عند البوت: {len(sent)} ملف (وحُذفت من المحادثة)")


async def bot_cleanup(client, ctx):
    """يحذف من محادثة الحساب مع بوتنا رسائل «lib:» القديمة (نسخ احتياطية سابقة). محادثة بوتنا فقط."""
    bot = ctx.libcfg.get("bot")
    if not bot or getattr(ctx, "_cleaned", False):
        return
    ctx._cleaned = True
    try:
        await warm(client, ctx, bot)
        ids = [m.id async for m in client.iter_messages(bot, from_user="me", limit=400)
               if getattr(m, "media", None) and (m.message or "").startswith("lib:")]
        for i in range(0, len(ids), 100):
            await client.delete_messages(bot, ids[i:i + 100], revoke=True)
            await asyncio.sleep(1)
        if ids:
            ctx.log(f"🧹 حُذفت {len(ids)} رسالة نسخ قديمة من محادثة البوت")
    except Exception as e:  # noqa
        ctx.log(f"تنظيف محادثة البوت: {e}")


async def lib_tasks(client, ctx):
    """مهام المكتبة كل تشغيل (بحدود الوقت): أرشفة القديم، نشر ما صار مجانياً، إزالة المحمي من العامة،
    نسخة عند البوت، الفهرس المثبّت، والاستعادة إلى قناة جديدة."""
    try:
        t = ctx.api("/tg/libtodo")
    except Exception as e:  # noqa
        ctx.log(f"مهام المكتبة: {e}")
        return
    ctx.libcfg = t.get("cfg", {})
    ctx.lib_ran = True
    arch = await _archive_entity(client, ctx)
    un = (ctx.lib or {}).get("username") or ctx.libcfg.get("lib")
    done = {"arch": [], "pub": [], "unpub": []}
    try:
        lib_ent = await cached_entity(client, ctx, un)
    except Exception as e:  # noqa
        ctx.log(f"⚠️ المكتبة العامة @{un} غير متاحة: {e}")
        lib_ent = None

    async def media_of(ent, mid):
        ms = await client.get_messages(ent, ids=[mid])
        return ms[0] if ms and ms[0] and getattr(ms[0], "media", None) else None

    try:
        # 0) 4.0.2: مجموعة المكتبة أولاً (لها أولوية الحصة المحجوزة)
        if arch and ctx.left() > 90:
            await lib_group(client, ctx, arch, media_of)
        if getattr(ctx, "lib_deadline", None) and time.time() > ctx.lib_deadline:
            ctx.lib_ran = False   # بقية مهام المكتبة في آخر الجولة إن بقي وقت
            return
        # 1) أرشفة ملفات المكتبة العامة القديمة (+ إزالة غير المجاني منها)
        for r in t.get("backfill", []):
            if ctx.left() < 120 or not arch or not lib_ent:
                break
            m = await media_of(lib_ent, r["libmsg"]) if r.get("libmsg") else None
            if not m:
                done["arch"].append({"id": r["id"], "arch": 0})
                continue
            am = await client.send_file(arch, m.media, caption=r.get("caption", ""), parse_mode="html")
            done["arch"].append({"id": r["id"], "arch": am.id})
            if r.get("rights") != "free":
                await client.delete_messages(lib_ent, [r["libmsg"]])
                done["unpub"].append(r["id"])
                for k, v in list(ctx.libmap.items()):
                    if v == r["libmsg"]:
                        ctx.libmap[k] = f"a{am.id}"
                        ctx.dirty = True
            await asyncio.sleep(2.5)
        # 2) نشر ما صار مجانياً (بقرار الأدمن) من الأرشيف
        for r in t.get("publish", []):
            if ctx.left() < 100 or not arch or not lib_ent:
                break
            m = await media_of(arch, r["arch"])
            if not m:
                continue
            lm = await client.send_file(lib_ent, m.media, caption=r.get("caption", ""), parse_mode="html")
            done["pub"].append({"id": r["id"], "libmsg": lm.id})
            await asyncio.sleep(2.5)
        # 3) إزالة ما صار محمياً من المكتبة العامة
        rm = [r for r in t.get("unpublish", []) if r.get("libmsg")]
        if rm and lib_ent:
            await client.delete_messages(lib_ent, [r["libmsg"] for r in rm])
            done["unpub"] += [r["id"] for r in rm]
            gone = {r["libmsg"] for r in rm}
            for k, v in list(ctx.libmap.items()):
                if v in gone:
                    ctx.libmap[k] = "a0"
                    ctx.dirty = True
        # 4) نسخة عند البوت (file_id) — يتولاها حساب مساعد إن وُجد، وإلا الرئيسي
        if getattr(ctx, "botcopy_here", True):
            await bot_copy(client, ctx, arch, t.get("botcopy", []))
        # 5) الفهرس: رسالة لكل اختصاص + فهرس رئيسي مثبّت
        idx, ids = t.get("index"), dict(t.get("idxIds") or {})
        if idx and lib_ent and ctx.left() > 60:
            names = t.get("names", {})
            for sp, txt in idx.items():
                try:
                    if ids.get(sp):
                        await client.edit_message(lib_ent, ids[sp], txt, parse_mode="html", link_preview=False)
                    else:
                        mm = await client.send_message(lib_ent, txt, parse_mode="html", link_preview=False, silent=True)
                        ids[sp] = mm.id
                except errors.MessageNotModifiedError:
                    pass
                except Exception:  # noqa
                    mm = await client.send_message(lib_ent, txt, parse_mode="html", link_preview=False, silent=True)
                    ids[sp] = mm.id
                await asyncio.sleep(1.5)
            master = "📑 <b>فهرس مكتبة وظيفتي</b>\nاختر اختصاصك:\n\n" + "\n".join(
                f'• <a href="https://t.me/{un}/{ids[sp]}">{names.get(sp, sp)}</a>' for sp in idx if ids.get(sp))
            try:
                if ids.get("_master"):
                    await client.edit_message(lib_ent, ids["_master"], master, parse_mode="html", link_preview=False)
                else:
                    mm = await client.send_message(lib_ent, master, parse_mode="html", link_preview=False, silent=True)
                    ids["_master"] = mm.id
                    await client.pin_message(lib_ent, mm.id, notify=False)
            except errors.MessageNotModifiedError:
                pass
            except Exception as e:  # noqa
                ctx.log(f"الفهرس: {e}")
            done["idx"] = ids
        # 6) الاستعادة إلى قناة عامة جديدة (عند حظر المكتبة)
        rs = t.get("restore")
        if rs and arch and ctx.left() > 120:
            try:
                new = await client.get_entity(rs["to"])
                n = 0
                for r in ctx.api("/tg/librestore").get("items", []):
                    if ctx.left() < 90:
                        break
                    m = await media_of(arch, r["arch"])
                    if m:
                        lm = await client.send_file(new, m.media, caption=r.get("caption", ""), parse_mode="html")
                        ctx.api("/tg/librestore", {"id": r["id"], "libmsg": lm.id, "to": rs["to"]})
                        n += 1
                        await asyncio.sleep(2.5)
                if n == 0:
                    done["restored"] = rs["to"]
                    ctx.lib = {"id": new.id, "username": rs["to"]}
                    ctx.api("/tg/secret", {"k": "lib", "v": json.dumps(ctx.lib)})
            except Exception as e:  # noqa
                ctx.log(f"♻️ الاستعادة: {e}")
    except errors.FloodWaitError as e:
        ctx.log(f"⏸ مكتبة: انتظار {e.seconds}ث")
    except Exception as e:  # noqa
        ctx.log(f"مهام المكتبة: {e}")
    finally:
        try:
            ctx.api("/tg/libdone", done)
        except Exception as e:  # noqa
            ctx.log(f"تعذّر حفظ مهام المكتبة: {e}")


async def media_tasks(client, ctx):
    """4.0.11: ملفات الإعلانات (PDF/صورة كملف) من القنوات العامة ← نرسلها للبوت ليحفظ معرّفها، ثم نحذفها من المحادثة."""
    bot = (getattr(ctx, "libcfg", None) or {}).get("bot")
    if not bot or ctx.left() < 120:
        return
    try:
        items = ctx.api("/tg/mediatodo").get("items", [])
    except Exception as e:  # noqa
        ctx.log(f"مرفقات الإعلانات: {e}")
        return
    if not items:
        return
    sent, fail, ok = [], [], 0
    try:
        await warm(client, ctx, bot)
        for it in items:
            if ctx.left() < 90:
                break
            m = re.match(r"https://t\.me/(?:s/)?([A-Za-z0-9_]+)/(\d+)", it.get("src", ""))
            if not m:
                fail.append(it["id"])
                continue
            try:
                ms = await client.get_messages(await cached_entity(client, ctx, m.group(1), cap=True), ids=int(m.group(2)))
                if ms and getattr(ms, "media", None):
                    sm = await client.send_file(bot, ms.media, caption=f"jm:{it['id']}", force_document=False)
                    sent.append(sm.id)
                    ok += 1
                else:
                    fail.append(it["id"])
            except errors.FloodWaitError as e:
                ctx.log(f"⏸ مرفقات: انتظار {e.seconds}ث")
                break
            except Deferred:
                continue
            except Exception as e:  # noqa
                fail.append(it["id"])
                ctx.log(f"   مرفق {it['id']}: {type(e).__name__}: {str(e)[:80]}")
            await asyncio.sleep(1.5)
    finally:
        if sent:
            await asyncio.sleep(6)
            try:
                await client.delete_messages(bot, sent, revoke=True)
            except Exception:  # noqa
                pass
        if fail:
            try:
                ctx.api("/tg/mediadone", {"fail": fail})
            except Exception:  # noqa
                pass
        ctx.log(f"📎 مرفقات الإعلانات: جُلب {ok}" + (f" • فشل {len(fail)}" if fail else ""))


async def lib_group(client, ctx, arch, media_of):
    """4.0: ينشر الملفات المجانية في مجموعة المكتبة، كل ملف في موضوع قسمه/اختصاصه (150 في الجولة)،
    وينقل ما تغيّر موضوعه، ويحذف ما صار محمياً أو مخفياً."""
    try:
        t = ctx.api("/tg/libgroup")
    except Exception as e:  # noqa
        ctx.log(f"مجموعة المكتبة: {e}")
        return
    g = t.get("group")
    if not g or (not t.get("post") and not t.get("drop") and not t.get("hide") and not t.get("need") and not t.get("recap")):
        if g and t.get("left"):
            ctx.log(f"📂 مكتبة @{g}: لا مهام جاهزة • بقي {t.get('left')}")
        return
    try:
        ent = await cached_entity(client, ctx, g)
    except Exception as e:  # noqa
        ctx.log(f"⚠️ مجموعة المكتبة @{g} غير متاحة لحساب القراءة: {e}")
        return
    # البوت لم يستطع إنشاء المواضيع ← ينشئها حساب القراءة (مشرف) ثم نعيد طلب المهام
    if t.get("need"):
        if t.get("err"):
            ctx.log(f"ℹ️ البوت لم ينشئ المواضيع ({t['err'][:120]}) — ينشئها حساب القراءة")
        made = []
        for x in t["need"]:
            try:
                rid = int.from_bytes(os.urandom(8), "big", signed=True)
                Req = getattr(functions.channels, "CreateForumTopicRequest", None)
                if Req:
                    up = await client(Req(channel=ent, title=x["title"][:128], random_id=rid))
                else:
                    up = await client(functions.messages.CreateForumTopicRequest(peer=ent, title=x["title"][:128], random_id=rid))
                tid = next((u.message.id for u in getattr(up, "updates", []) if getattr(getattr(u, "message", None), "id", None)), 0)
                if tid:
                    made.append({"key": x["key"], "thread": tid})
                await asyncio.sleep(1.5)
            except Exception as e:  # noqa
                ctx.log(f"⚠️ تعذّر إنشاء موضوع «{x['title']}»: {type(e).__name__}: {str(e)[:120]}")
                break
        if made:
            ctx.api("/tg/libgroup", {"topics": made})
            ctx.log(f"🗂 أُنشئ {len(made)} موضوعاً في @{g}")
            try:
                t = ctx.api("/tg/libgroup")
            except Exception:  # noqa
                pass
    miss = 0
    done = {"posted": [], "dropped": []}
    try:
        if t.get("hide"):
            try:
                await client(functions.channels.ToggleParticipantsHiddenRequest(channel=ent, enabled=True))
                done["hidden"] = 1
            except Exception as e:  # noqa
                ctx.log(f"إخفاء الأعضاء: {e}")
                done["hidden"] = 0
        drop = [r for r in t.get("drop", []) if r.get("gmsg")]
        if drop:
            try:
                await client.delete_messages(ent, [r["gmsg"] for r in drop])
            except Exception:  # noqa
                pass
            done["dropped"] = [r["id"] for r in drop]
        # 4.1: وصف جديد لملفات عدّلها المشرف من البوت
        rc = []
        for r in t.get("recap", []):
            try:
                await client.edit_message(ent, r["gmsg"], r.get("caption", ""), parse_mode="html")
                rc.append(r["id"])
            except errors.MessageNotModifiedError:
                rc.append(r["id"])
            except errors.FloodWaitError:
                raise
            except Exception as e:  # noqa
                ctx.log(f"تحديث وصف ملف {r['id']}: {type(e).__name__}")
                rc.append(r["id"])   # لا نعيد المحاولة بلا نهاية
            await asyncio.sleep(1.2)
        if rc:
            done["recapped"] = rc
        dl = getattr(ctx, "lib_deadline", None)
        for r in t.get("post", []):
            if ctx.left() < 75 or (dl and time.time() > dl):
                break
            m = await media_of(arch, r["arch"])
            if not m:
                miss += 1
                continue
            gm = await client.send_file(ent, m.media, caption=r.get("caption", ""), parse_mode="html", reply_to=r["thread"], silent=True)
            done["posted"].append({"id": r["id"], "gmsg": gm.id, "topic": r["topic"]})
            if r.get("old"):
                try:
                    await client.delete_messages(ent, [r["old"]])
                except Exception:  # noqa
                    pass
            if len(done["posted"]) % 25 == 0:   # حفظ تدريجي حتى لا يضيع التقدم
                ctx.api("/tg/libgroup", done)
                ctx._g_n = getattr(ctx, "_g_n", 0) + len(done["posted"])
                done = {"posted": [], "dropped": []}
            await asyncio.sleep(2.5)
    except errors.FloodWaitError as e:
        ctx.log(f"⏸ مجموعة المكتبة: انتظار {e.seconds}ث")
    except Exception as e:  # noqa
        ctx.log(f"مجموعة المكتبة: {e}")
    finally:
        n_ok = getattr(ctx, "_g_n", 0) + len(done["posted"])
        ctx.log(f"📂 مكتبة @{g}: مهام {len(t.get('post', []))} • نُقل {n_ok} ملفاً • بقي {max(0, int(t.get('left', 0)) - n_ok)}" + (f" • ⚠️ {miss} غير موجود في الأرشيف" if miss else "") + (" • 🎯 التركيز على البوتات" if t.get("focus") else ""))
        if done["posted"] or done["dropped"] or done.get("recapped") or "hidden" in done:
            try:
                ctx.api("/tg/libgroup", done)
            except Exception as e:  # noqa
                ctx.log(f"تعذّر حفظ نقل المكتبة: {e}")


# ---------- التشغيل ----------
def report_all(ctx, sources, err):
    for s in sources:
        ctx.api("/report", {"id": s["id"], "ok": False, "err": err})


def main(sources, api, send, log, learn=None):
    api_id, api_hash = os.environ.get("TG_API_ID", "").strip(), os.environ.get("TG_API_HASH", "").strip()
    pool = []
    for k, sk in (("s1", "session"), ("s2", "session2")):
        try:
            v = api(f"/tg/secret?k={sk}").get("v", "")
            if v:
                pool.append({"k": k, "sess": v, "name": "الأساسي" if k == "s1" else "الاحتياطي"})
        except Exception as e:  # noqa
            log(f"تعذّر جلب الجلسة {sk}: {e}")
    skip = {}
    try:   # 3.8: الحسابات المضافة من البوت + حالة كل حساب (موقوف/محظور مؤقتاً)
        r = api("/tg/rdr/pool")
        pool += r.get("accts", [])
        skip = r.get("skip", {})
    except Exception as e:  # noqa
        log(f"تعذّر جلب حسابات القراءة الإضافية: {e}")
    for a in pool:
        if a["k"] in skip:
            log(f"⏸ {a.get('name') or a['k']}: {skip[a['k']]}")
    pool = [a for a in pool if a["k"] not in skip]
    if not (api_id and api_hash and pool):
        log(f"⏸ حساب القراءة غير مفعّل؛ {len(sources)} مصدر بانتظاره")
        report_all(Ctx(api, send, log), sources, "⏸ بانتظار تفعيل حساب القراءة الخاص")
        return 0
    return asyncio.run(run_all(api, send, log, sources, learn or [], pool, int(api_id), api_hash))


class Unauth(Exception):
    pass


def owner(key, accts):
    """توزيع ثابت (rendezvous): المصدر يبقى عند الحساب نفسه، وإضافة حساب تنقل خُمس المصادر فقط."""
    return max(accts, key=lambda a: hashlib.md5(f"{key}|{a[0].uid}".encode()).hexdigest())


async def can_post(client, un_or_ent):
    try:
        ent = await client.get_entity(un_or_ent) if isinstance(un_or_ent, str) else un_or_ent
        p = await client.get_permissions(ent, "me")
        return bool(p.is_creator or (p.is_admin and getattr(p, "post_messages", True)))
    except Exception:  # noqa
        return False


async def run_all(api, send, log, sources, learn, pool, api_id, api_hash):
    sh = Shared()
    accts = []   # [(ctx, client)]
    seen = set()
    for a in pool:
        c = Ctx(api, send, log, sh, a["k"], a.get("name") or a["k"])
        cl = TelegramClient(StringSession(a["sess"]), api_id, api_hash, device_model="Wazifati Reader",
                            system_version="Linux", app_version="2.8", lang_code="ar")
        try:
            await cl.connect()
            if not await cl.is_user_authorized():
                raise Unauth()
            me = await cl.get_me()
        except DEAD + (Unauth,) as e:
            log(f"⛔ {c.label}: الجلسة منتهية ({type(e).__name__})")
            api("/tg/rdr/report", {"k": c.k, "dead": True, "err": "الجلسة منتهية أو أُلغيت"})
            if c.k == "s1":
                api("/tg/status", {"ok": False, "alert": True, "err": "الجلسة منتهية أو أُلغيت"})
            await cl.disconnect()
            continue
        except Exception as e:  # noqa
            log(f"⚠️ {c.label}: تعذّر الاتصال: {e}")
            await cl.disconnect()
            continue
        if me.id in seen:   # الرقم نفسه مربوط مرتين
            await cl.disconnect()
            continue
        seen.add(me.id)
        c.uid, c.me = me.id, me
        try:
            c.ents = dict(api("/tg/entcache?k=" + c.k).get("items") or {})
        except Exception:  # noqa
            c.ents = {}
        watch_flood(cl, c)
        c.label = (me.first_name or c.label)[:20]
        accts.append((c, cl))
    if not accts:
        report_all(Ctx(api, send, log), sources, "⏸ حساب القراءة يحتاج تسجيل دخول جديد")
        return 0
    pc, pcl = accts[0]   # الحساب الرئيسي: المكتبة، المجموعات الخاصة، مهام الأرشيف
    try:
        try:
            await ensure_library(pcl, pc)
        except Exception as e:  # noqa
            pc.lib = None
            pc.log(f"⚠️ مكتبة وظيفتي: {e}")
        api("/tg/status", {"ok": True, "id": pc.uid, "name": (pc.me.first_name or "") + (f" @{pc.me.username}" if pc.me.username else "") + (f" + {len(accts) - 1} مساعد" if len(accts) > 1 else "")})
        try:
            pc.libcfg = api("/tg/libtodo?mode=cfg").get("cfg", {})
        except Exception:  # noqa
            pc.libcfg = {}
        try:   # إحصائيات قناتنا (قناة عامة نملكها) — مرة كل ساعة (4.0.5)
            if not (pc.libcfg or {}).get("views"):
                raise StopIteration
            ch = await cached_entity(pcl, pc, "wazifati_jobs")
            since = datetime.now(timezone.utc) - timedelta(days=7)   # 4.0.6: منشورات آخر 7 أيام فقط
            views = {str(m.id): (m.views or 0) async for m in pcl.iter_messages(ch, limit=150) if m.views and m.date and m.date > since}
            api("/tg/chanviews", {"views": views})
        except StopIteration:
            pass
        except Exception as e:  # noqa
            pc.log(f"تعذّر جلب مشاهدات القناة: {e}")
        # صلاحيات الحسابات المساعدة: من لا يستطيع النشر في الأرشيف والمكتبة يقرأ فقط (بلا أرشفة)
        for c, cl in accts:
            c.libcfg = pc.libcfg
            c.adm = {"arch": True, "lib": True}
            if c is pc:
                continue
            if pc.lib:
                await warm(cl, c, pc.lib["username"])
            c.adm["lib"] = bool(pc.lib) and await can_post(cl, pc.lib["username"])
            ae = await _archive_entity(cl, c) if pc.libcfg.get("archive") else None
            c.adm["arch"] = bool(ae) and await can_post(cl, ae)
            c.lib = pc.lib if (c.adm["lib"] and c.adm["arch"]) else None
            if c.lib is None:
                c.log("⚠️ ليس مشرفاً في الأرشيف الخاص و/أو المكتبة العامة ← يقرأ الوظائف فقط بلا أرشفة")
        arch_ok = [a for a in accts if a[0].lib is not None] or [accts[0]]
        # النسخ للبوت على حساب مساعد إن وُجد (حتى لا تظهر الملفات في محادثة حسابك الشخصي)
        copier = next((c for c, _ in arch_ok if c is not pc), pc)
        for c, _ in accts:
            c.botcopy_here = c is copier
        # التوزيع
        work = {id(c): [] for c, _ in accts}
        moves = 0
        for s in sources:
            if s["kind"] in ("tgc", "tgp"):   # العضوية لحساب واحد: يبقى عند الرئيسي
                work[id(pc)].append(s)
            else:
                pool_ = accts if s["kind"] != "tgbot" else arch_ok
                # 4.1.2: التوزيع الثابت (rendezvous) على كل الحسابات حتى لا يتكدّس العمل عند من يعرف أكثر؛
                # ولتجنّب موجة بحث بالاسم دفعة واحدة، يُنقل في كل تشغيل عدد محدود فقط من المصادر لحساب لا يعرفها بعد
                want = owner(s["id"], pool_)
                kn = [a for a in pool_ if src_key(s) in (a[0].ents or {})]
                if kn and want not in kn:
                    if moves < 12:
                        moves += 1
                    else:
                        want = owner(s["id"], kn)
                work[id(want[0])].append(s)
        for c, _ in accts:
            c.learn = []
        focus = bool((getattr(pc, "libcfg", None) or {}).get("focus"))
        for s in ([] if focus else learn):   # 4.0.1: التركيز على بوتات المكتبات — قنوات التعلّم تنتظر
            owner(f"L{s['id']}", arch_ok)[0].learn.append(s)
        if focus:
            log("⏸ جلب المكتبة التلقائي متوقف" if (pc.libcfg or {}).get("paused") else "🎯 التركيز على بوتات المكتبات: سحب قنوات التعلّم والبحث التلقائي متوقفان مؤقتاً")
        try:
            cfg = api(f"/tg/libsearch?n={len(arch_ok)}")
        except Exception as e:  # noqa
            cfg = {}
            pc.log(f"بحث الملفات: {e}")
        for c, _ in accts:
            c.search_jobs = []
        if pc.lib is not None:
            pc.search_jobs = [dict(x, manual=True) for x in cfg.get("manual", [])]
        for i, q in enumerate(cfg.get("auto", [])):
            arch_ok[i % len(arch_ok)][0].search_jobs.append({"q": q})
        if len(accts) > 1:
            log("👥 حسابات القراءة: " + " • ".join(f"{c.label}: {len(work[id(c)])} مصدر، {len(c.learn)} قناة تعلّم، {len(c.search_jobs)} بحث" + ("" if c.lib is not None else " (قراءة فقط)") for c, _ in accts))
        for c, _ in accts:
            c.n_src = len(work[id(c)])
        res = await asyncio.gather(*(acct_loop(c, cl, work[id(c)], c is pc) for c, cl in accts), return_exceptions=True)
        added = 0
        for (c, _), r in zip(accts, res):
            if isinstance(r, Exception):
                c.log(f"❌ {r}")
                c.err = str(r)[:150]
            else:
                added += r
        return added
    finally:
        if sh.dirty:
            try:
                api("/tg/secret", {"k": "libmap", "v": json.dumps(sh.libmap)})
            except Exception as e:  # noqa
                log(f"تعذّر حفظ خريطة المكتبة: {e}")
        for c, cl in accts:
            try:
                if c.ents_new or c.ents_drop:
                    api("/tg/entcache", {"k": c.k, "items": c.ents_new, "drop": c.ents_drop})
            except Exception:  # noqa
                pass
            if c.res_n or c.hit_n or c.floods or getattr(c, "deferred_n", 0):
                log(f"🧠 {c.label}: من الذاكرة {c.hit_n} • بحث بالاسم {c.res_n} • مؤجّل {getattr(c, 'deferred_n', 0)} • إنذارات {c.floods}")
            try:
                api("/tg/rdr/report", {"k": c.k, "uid": c.uid, "name": (c.me.first_name or "")[:40], "uname": c.me.username or "",
                                       "read": c.n_read, "arch": c.n_arch, "srch": c.n_srch, "flood_until": c.flood_until,
                                       "err": c.err, "dead": c.dead, "adm": getattr(c, "adm", None),
                                       "resolves": c.res_n, "hits": c.hit_n, "floods": c.floods, "flood_s": c.flood_s,
                                       "srcs": getattr(c, "n_src", None), "learn_n": len(getattr(c, "learn", []) or [])})
            except Exception:  # noqa
                pass
            await cl.disconnect()


async def acct_loop(ctx, client, sources, primary):
    added = 0
    did_extra = False
    # 4.0.1: مهام المكتبة أولاً بحصة محجوزة (5 دقائق) حتى لا يأكل الجلب والأرشفة وقتها
    if primary and ctx.lib is not None and not ctx.dead and ctx.left() > 200:
        ctx.lib_deadline = time.time() + 300
        await lib_tasks(client, ctx)
        ctx.lib_deadline = None
        await media_tasks(client, ctx)
    # المجموعات والقنوات أولاً (سريعة)، ثم الملفات والبحث، ثم فهرسة البوتات الطويلة
    known = getattr(ctx, "ents", None) or {}
    for s in sorted(sources, key=lambda x: (x["kind"] == "tgbot", src_key(x) not in known)):
        if s["kind"] == "tgbot" and not did_extra:
            did_extra = True
            await lib_extra(client, ctx)
        if ctx.left() < 60:
            ctx.log("⏱ انتهى وقت حساب القراءة لهذا التشغيل؛ الباقي في التشغيل القادم")
            break
        sid, name = s["id"], s.get("name") or s["value"]
        try:
            if s["kind"] == "tgbot":
                n, left, state = await crawl_bot(client, ctx, s, name)
                ctx.n_read += n or 0
                note = (state.get("note") or "فُهرس مؤخراً") if left is None else ("⏸ " + state.get("note", "") if left == -1 or state.get("pause_until") else (f"باقٍ {left} قسم" if left else "اكتملت الفهرسة"))
                ctx.api("/report", {"id": sid, "ok": True, "count": n, "state": json.dumps(state, ensure_ascii=False)})
                ctx.log(f"🤖 {name}: {n} عنصر ({note})")
            else:
                posts, title = await chat_posts(client, ctx, s)
                ctx.n_read += len(posts)
                res = ctx.send(posts, sid, title or name) if posts else {}
                added += res.get("added", 0)
                ctx.api("/report", {"id": sid, "ok": True, "count": len(posts), "name": title or name})
                ctx.log(f"👤 {title or name}: {len(posts)} منشور → {res}")
        except Deferred:
            continue
        except errors.FloodWaitError as e:
            ctx.api("/report", {"id": sid, "ok": False, "err": f"⏸ تيليغرام طلب الانتظار {e.seconds} ثانية"})
            ctx.log(f"⏸ FloodWait {e.seconds}s — إيقاف هذا الحساب لهذا التشغيل")
            if e.seconds > 60:   # حصته تذهب لبقية الحسابات حتى ينتهي الانتظار
                ctx.flood_until = int((time.time() + e.seconds) * 1000)
            break
        except DEAD as e:
            ctx.dead = True
            ctx.err = type(e).__name__
            if primary:
                ctx.api("/tg/status", {"ok": False, "alert": True, "err": type(e).__name__})
            report_all(ctx, [s], "⏸ حساب القراءة متوقف")
            break
        except Exception as e:  # noqa
            msg = str(e)[:180] or type(e).__name__
            ctx.api("/report", {"id": sid, "ok": False, "err": msg})
            ctx.log(f"❌ {name}: {msg}")
        await asyncio.sleep(8 if ctx.slow else 3)
    if not did_extra and not ctx.dead and not ctx.flood_until:
        await lib_extra(client, ctx)
    if primary and ctx.left() > 240 and ctx.lib is not None and not ctx.dead and not getattr(ctx, "lib_ran", False):
        await lib_tasks(client, ctx)
    if not primary and ctx.botcopy_here and ctx.left() > 90 and not ctx.dead:
        try:
            t = ctx.api("/tg/libtodo?mode=botcopy")
            await bot_copy(client, ctx, await _archive_entity(client, ctx), t.get("botcopy", []))
        except Exception as e:  # noqa
            ctx.log(f"نسخة البوت: {e}")
    if not ctx.dead and ctx.libcfg.get("bot"):
        await bot_cleanup(client, ctx)
    return added
