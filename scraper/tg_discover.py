"""اكتشاف قنوات التوظيف (3.5): حساب القراءة يبحث في تيليغرام، ويقرأ آخر منشورات كل قناة مرشّحة دون الانضمام إليها،
ثم يرسل النصوص للخادم الذي يقيّمها بالمصنّف نفسه (نسبة الوظائف، سوريا، الجديد علينا، النشاط) ويعرضها على الأدمن.

المصادر: كلمات البحث، «القنوات المشابهة» لقنواتنا، والمعرّفات المذكورة في إعلاناتنا.
لا انضمام لأي قناة: القنوات والمجموعات العامة تُقرأ بمعرّفها مباشرة. لا محادثات شخصية أبداً.
"""
import asyncio
import json
import os
import sys
import time
import urllib.request

from telethon import TelegramClient, errors, functions, types
from telethon.sessions import StringSession

MAX_CANDS = 60        # أقصى عدد قنوات تُفحص في التشغيل الواحد
TIME_BUDGET = 11 * 60
POSTS = 50


def _api_factory():
    api_url, key = os.environ["WZ_API"].rstrip("/"), os.environ["WZ_KEY"]

    def api(path, data=None):
        req = urllib.request.Request(api_url + path, data=json.dumps(data).encode() if data is not None else None,
                                     headers={"X-Key": key, "Content-Type": "application/json", "User-Agent": "wazifati-discover"})
        with urllib.request.urlopen(req, timeout=90) as r:
            return json.loads(r.read().decode())
    return api


async def _run(api, log, api_id, api_hash, sess):
    cfg = api("/tg/disc/config")
    known = set(h.lower() for h in cfg.get("known", []))
    cands = {}   # handle -> {title, subs, via, group}
    t0 = time.time()

    def add(chat, via):
        h = getattr(chat, "username", None)
        if not h or h.lower() in known or h.lower() in cands or h.lower().endswith("bot"):
            return
        if not isinstance(chat, types.Channel):
            return
        cands[h.lower()] = {"handle": h, "title": getattr(chat, "title", h), "subs": getattr(chat, "participants_count", 0) or 0,
                            "via": via, "group": bool(getattr(chat, "megagroup", False))}

    async with TelegramClient(StringSession(sess), api_id, api_hash) as client:
        if not await client.is_user_authorized():
            log("⚠️ الجلسة غير صالحة")
            return None
        # 1) البحث بالكلمات (وظائف ثم تعلّم بالعربي والإنجليزي)
        kws = [(k, "") for k in cfg.get("keywords", [])] + [(k, "🎓 ") for k in cfg.get("learnKeywords", [])]
        for kw, pre in kws:
            if len(cands) >= MAX_CANDS * 3 or time.time() - t0 > TIME_BUDGET / 3:
                break
            try:
                r = await client(functions.contacts.SearchRequest(q=kw, limit=25))
                for ch in r.chats:
                    add(ch, f"{pre}بحث «{kw}»")
            except errors.FloodWaitError as e:
                log(f"⏳ انتظار {e.seconds}ث من تيليغرام")
                if e.seconds > 60:
                    break
                await asyncio.sleep(e.seconds + 1)
            except Exception as e:  # noqa
                log(f"بحث «{kw}»: {e}")
            await asyncio.sleep(2)
        # 2) القنوات المشابهة لقنواتنا
        for h in cfg.get("ours", [])[:12]:
            if time.time() - t0 > TIME_BUDGET / 2:
                break
            try:
                ent = await client.get_input_entity(h)
                r = await client(functions.channels.GetChannelRecommendationsRequest(channel=ent))
                for ch in r.chats:
                    add(ch, f"مشابهة لـ @{h}")
            except errors.FloodWaitError as e:
                if e.seconds > 60:
                    break
                await asyncio.sleep(e.seconds + 1)
            except Exception as e:  # noqa
                log(f"مشابهة @{h}: {e}")
            await asyncio.sleep(2)
        # 3) المعرّفات المذكورة في إعلاناتنا
        for h in cfg.get("mentions", []):
            if time.time() - t0 > TIME_BUDGET * 0.6 or len(cands) >= MAX_CANDS * 2:
                break
            try:
                ent = await client.get_entity(h)
                add(ent, "ذُكرت في إعلانات")
            except errors.FloodWaitError as e:
                if e.seconds > 60:
                    break
                await asyncio.sleep(e.seconds + 1)
            except Exception:  # noqa
                pass
            await asyncio.sleep(1.5)

        log(f"🔎 مرشّحة: {len(cands)}")
        # فحص آخر المنشورات (أعلى المشتركين أولاً)
        batch, total = [], 0
        for c in sorted(cands.values(), key=lambda x: -x["subs"])[:MAX_CANDS]:
            if time.time() - t0 > TIME_BUDGET:
                break
            try:
                posts = []
                async for m in client.iter_messages(c["handle"], limit=POSTS):
                    txt = (m.message or "").strip()
                    fn = getattr(getattr(m, "file", None), "name", None) if getattr(m, "document", None) else None
                    if txt or fn:
                        posts.append({"text": txt[:3000], "date": int(m.date.timestamp() * 1000), "file": fn or ""})
                c["posts"] = posts
                batch.append(c)
                total += 1
            except errors.FloodWaitError as e:
                if e.seconds > 60:
                    break
                await asyncio.sleep(e.seconds + 1)
            except Exception as e:  # noqa
                log(f"@{c['handle']}: {e}")
            if len(batch) >= 8:
                api("/tg/disc/report", {"cands": batch})
                batch = []
            await asyncio.sleep(2)
        api("/tg/disc/report", {"cands": batch, "done": True, "total": total})
        log(f"✅ فُحصت {total} قناة")
        return total


def main(api=None, log=print):
    api = api or _api_factory()
    api_id, api_hash = os.environ.get("TG_API_ID", "").strip(), os.environ.get("TG_API_HASH", "").strip()
    sess = ""
    for k in ("session", "session2"):
        try:
            sess = api(f"/tg/secret?k={k}").get("v", "")
        except Exception:  # noqa
            sess = ""
        if sess:
            r = asyncio.run(_run(api, log, int(api_id), api_hash, sess))
            if r is not None:
                return r
    log("⏸ لا جلسة صالحة لحساب القراءة")
    api("/tg/disc/report", {"cands": [], "done": True, "total": 0})
    return 0


if __name__ == "__main__":
    sys.exit(0 if main() is not None else 1)
