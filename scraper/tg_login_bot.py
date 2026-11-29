"""3.8: ربط حساب قراءة من بوت تيليغرام مباشرة.
الخادم يشغّل هذا الملف (workflow_dispatch) برقم الطلب REQ؛ الرقم والرمز وكلمة السر تمر عبر الخادم فقط،
ولا يُطبع أي منها في السجل. الجلسة الناتجة تُرسل للخادم فيحفظها مشفّرة.
"""
import asyncio
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
from scrape import api  # noqa: E402
from telethon import TelegramClient, errors  # noqa: E402
from telethon.sessions import StringSession  # noqa: E402

API_ID = int(os.environ["TG_API_ID"].strip())
API_HASH = os.environ["TG_API_HASH"].strip()
REQ = os.environ["REQ"].strip()
WAIT = 6 * 60

WHERE = {"SentCodeTypeApp": "داخل تطبيق تيليغرام على ذلك الرقم: محادثة «Telegram» الرسمية (علامة زرقاء)",
         "SentCodeTypeSms": "برسالة SMS", "SentCodeTypeCall": "بمكالمة هاتفية",
         "SentCodeTypeFlashCall": "بمكالمة فائتة (آخر أرقام الرقم المتصل هي الرمز)",
         "SentCodeTypeEmailCode": "إلى البريد الإلكتروني المربوط بالحساب",
         "SentCodeTypeFragmentSms": "عبر Fragment",
         "SentCodeTypeSetUpEmailRequired": "تيليغرام يطلب ربط بريد إلكتروني بالحساب أولاً من إعدادات التطبيق"}


def step(st, **kw):
    try:
        api("/tg/rdr/login", {"k": REQ, "step": st, **kw})
    except Exception as e:  # noqa
        print("تعذّر إبلاغ الخادم:", type(e).__name__)


def poll(field):
    """ينتظر الرمز أو كلمة السر من البوت."""
    t0 = time.time()
    while time.time() - t0 < WAIT:
        r = api(f"/tg/rdr/login?k={REQ}")
        if r.get("cancel"):
            print("أُلغي الطلب من البوت")
            sys.exit(0)
        v = (r.get(field) or "").strip()
        if v:
            return v
        time.sleep(3)
    step("err", err="انتهت المهلة قبل وصول الرمز. اضغط «🔁 حاول مجدداً».")
    sys.exit(0)


async def main():
    r = api(f"/tg/rdr/login?k={REQ}")
    phone = r.get("phone")
    if not phone or r.get("cancel"):
        print("لا يوجد طلب")
        return
    c = TelegramClient(StringSession(), API_ID, API_HASH, device_model="Wazifati Reader",
                       system_version="Linux", app_version="2.8", lang_code="ar")
    await c.connect()
    try:
        try:
            sent = await c.send_code_request(phone)
        except errors.PhoneNumberInvalidError:
            return step("err", err="الرقم غير صالح في تيليغرام.")
        except errors.PhoneNumberBannedError:
            return step("err", err="هذا الرقم محظور من تيليغرام.")
        except errors.FloodWaitError as e:
            return step("err", err=f"طلبات رموز كثيرة؛ تيليغرام يطلب الانتظار {e.seconds // 60 + 1} دقيقة.")
        step("code", how=WHERE.get(type(sent.type).__name__, ""))
        print("✅ أُرسل الرمز، بانتظار إدخاله من البوت")
        while True:
            code = poll("code")
            try:
                await c.sign_in(phone, code, phone_code_hash=sent.phone_code_hash)
                break
            except errors.PhoneCodeInvalidError:
                step("bad_code")
            except errors.PhoneCodeExpiredError:
                return step("err", err="انتهت صلاحية الرمز (أو أُرسل بدون مسافات فأبطله تيليغرام). اطلب رمزاً جديداً.")
            except errors.SessionPasswordNeededError:
                step("pass")
                while True:
                    pw = poll("pass")
                    try:
                        await c.sign_in(password=pw)
                        break
                    except errors.PasswordHashInvalidError:
                        step("bad_pass")
                break
        me = await c.get_me()
        step("ok", session=c.session.save(), uid=me.id, name=(me.first_name or "")[:40], uname=me.username or "")
        print("✅ تم ربط الحساب")
    except SystemExit:
        raise
    except Exception as e:  # noqa
        step("err", err=f"{type(e).__name__}")
        print("❌", type(e).__name__)
    finally:
        await c.disconnect()


asyncio.run(main())
