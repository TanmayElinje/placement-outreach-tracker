"""Telegram bot: long polling (no inbound connections). Thin glue; all logic is in app.services.telegram."""
import asyncio
import logging
import os
import sys
from datetime import datetime, time, timedelta

from sqlalchemy import select
from telegram import InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.constants import ParseMode
from telegram.error import BadRequest
from telegram.ext import (Application, CallbackQueryHandler, CommandHandler, ContextTypes, MessageHandler,
                          filters)

from app.db import SessionLocal
from app.models import User
from app.services import telegram as tg
from app.services import uploads
from app.services.contacts import IST, ServiceError

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)  # it logs every poll, and the token is in the URL
log = logging.getLogger("bot")
DAILY_AT = time(9, 30)  # IST (SPEC §10.2)

HELP_STAFF = ("/today – follow-ups due and new contacts\n"
              "Send a screenshot to add the people in it.")
HELP_UPLOADER = ("Send one or more LinkedIn screenshots and I'll add the people in them.\n"
                 "/status – your recent uploads and where each person is now")


def markup(buttons):
    if not buttons:
        return None
    return InlineKeyboardMarkup([[InlineKeyboardButton(label, url=v) if v.startswith("http")
                                  else InlineKeyboardButton(label, callback_data=v) for label, v in row]
                                 for row in buttons])


async def send(chat_id: int, bot, text: str, buttons=None):
    await bot.send_message(chat_id, text, parse_mode=ParseMode.HTML, reply_markup=markup(buttons),
                           disable_web_page_preview=True)


def linked_user(update: Update) -> User | None:
    with SessionLocal() as db:
        user = tg.user_for_chat(db, update.effective_chat.id)
        if user:
            db.expunge(user)
        return user


async def start(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if context.args:
        with SessionLocal() as db:
            user = tg.link_chat(db, update.effective_chat.id, context.args[0])
            name, role = (user.name, user.role) if user else (None, None)
        if not name:
            await update.message.reply_text("That code didn't work. Ask the admin for a new one.")
            return
        await update.message.reply_text(f"Hello {name}, you're linked.\n\n"
                                        + (HELP_STAFF if role in tg.STAFF else HELP_UPLOADER))
        return
    user = linked_user(update)
    if user:  # unlinked chats get no answer at all
        await update.message.reply_text(HELP_STAFF if user.role in tg.STAFF else HELP_UPLOADER)


async def send_today(chat_id: int, bot):
    with SessionLocal() as db:
        header, due = tg.today_header(db)
        cards = [tg.card(c) for c in due]
    await send(chat_id, bot, header)
    for text, buttons in cards:
        await asyncio.sleep(0.3)  # stay well under Telegram's per-chat rate limit
        await send(chat_id, bot, text, buttons)


async def today(update: Update, context: ContextTypes.DEFAULT_TYPE):
    user = linked_user(update)
    if user and user.role in tg.STAFF:
        await send_today(update.effective_chat.id, context.bot)


async def status(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if user := linked_user(update):
        with SessionLocal() as db:
            await update.message.reply_text(tg.status_message(db, db.get(User, user.id)))


async def cancel(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if linked_user(update):
        context.user_data.pop("ask", None)
        await update.message.reply_text("OK, cancelled.")


async def screenshot(update: Update, context: ContextTypes.DEFAULT_TYPE):
    user = linked_user(update)
    if not user:
        return
    msg = update.message
    file = await (msg.photo[-1].get_file() if msg.photo else msg.document.get_file())
    data = bytes(await file.download_as_bytearray())
    try:
        with SessionLocal() as db:
            uploads.check_not_repeated(db, [("This screenshot", data)])
            upload_id = uploads.save_upload(db, db.get(User, user.id), data, source="telegram").id
    except uploads.RepeatedUploads as e:
        await msg.reply_text(str(e).splitlines()[-1].lstrip("\u2022 ") + ", so I skipped it.")
        return
    except ServiceError as e:
        await msg.reply_text(str(e))
        return
    await msg.reply_text("Got it, reading the screenshot…")
    await asyncio.to_thread(uploads.read_now, upload_id)  # slow (LLM); don't block other chats
    with SessionLocal() as db:
        await msg.reply_text(tg.upload_summary(db, upload_id))


async def text(update: Update, context: ContextTypes.DEFAULT_TYPE):
    user = linked_user(update)
    if not user:
        return
    asked = context.user_data.pop("ask", None)
    if not asked:
        await update.message.reply_text(HELP_STAFF if user.role in tg.STAFF else HELP_UPLOADER)
        return
    with SessionLocal() as db:
        replies = tg.answer(db, db.get(User, user.id), asked, update.message.text)
    for body, buttons in replies:
        await send(update.effective_chat.id, context.bot, body, buttons)


async def button(update: Update, context: ContextTypes.DEFAULT_TYPE):
    query = update.callback_query
    user = linked_user(update)
    if not user:
        await query.answer()
        return
    with SessionLocal() as db:
        result = tg.press(db, db.get(User, user.id), query.data)
        redraw = tg.card(result.card) if result.card else None
    await query.answer(result.toast or "")
    try:
        if redraw:
            await query.edit_message_text(redraw[0], parse_mode=ParseMode.HTML, reply_markup=markup(redraw[1]),
                                          disable_web_page_preview=True)
        elif result.buttons:
            await query.edit_message_reply_markup(markup(result.buttons))
    except BadRequest as e:  # "message is not modified" when nothing changed
        if "not modified" not in str(e):
            raise
    if result.ask:
        context.user_data["ask"] = result.ask
    for body, buttons in result.messages:
        await send(update.effective_chat.id, context.bot, body, buttons)


async def daily(app: Application):
    """Every day at 09:30 IST: send each linked officer their Today list."""
    while True:
        now = datetime.now(IST)
        nxt = datetime.combine(now.date(), DAILY_AT, IST)
        if nxt <= now:
            nxt += timedelta(days=1)
        await asyncio.sleep((nxt - now).total_seconds())
        with SessionLocal() as db:
            chats = db.scalars(select(User.telegram_chat_id).where(
                User.role == "officer", User.is_active, User.telegram_chat_id.is_not(None))).all()
        for chat_id in chats:
            try:
                await send_today(chat_id, app.bot)
            except Exception:
                log.exception("Daily message to %s failed", chat_id)


async def post_init(app: Application):
    app.bot_data["daily"] = asyncio.get_running_loop().create_task(daily(app))  # keep a reference


async def on_error(update: object, context: ContextTypes.DEFAULT_TYPE):
    log.error("Update failed", exc_info=context.error)


def main():
    token = os.environ.get("TELEGRAM_BOT_TOKEN")
    if not token:
        print("TELEGRAM_BOT_TOKEN not set; the Telegram bot is off.")
        sys.exit(0)
    # TELEGRAM_API_URL: a relay (telegram-relay/worker.js) where the network blocks api.telegram.org.
    api = (os.environ.get("TELEGRAM_API_URL") or "https://api.telegram.org").rstrip("/")
    app = (Application.builder().token(token).base_url(f"{api}/bot").base_file_url(f"{api}/file/bot")
           .concurrent_updates(True).post_init(post_init).build())
    app.add_handler(CommandHandler("start", start))
    app.add_handler(CommandHandler("help", start))
    app.add_handler(CommandHandler("today", today))
    app.add_handler(CommandHandler("status", status))
    app.add_handler(CommandHandler("cancel", cancel))
    app.add_handler(MessageHandler(filters.PHOTO | filters.Document.IMAGE, screenshot))
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, text))
    app.add_handler(CallbackQueryHandler(button))
    app.add_error_handler(on_error)
    app.run_polling(allowed_updates=Update.ALL_TYPES)


if __name__ == "__main__":
    main()
