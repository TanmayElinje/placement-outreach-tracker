// Cloudflare Worker that passes our bot's requests through to api.telegram.org, for a network
// (like Shavak's) that blocks Telegram but allows Cloudflare. Paste into the Cloudflare dashboard
// as a Worker, then set TELEGRAM_API_URL in .env to its address. See README "Telegram through Cloudflare".
const BOT_ID = "PUT-BOT-ID-HERE"; // the number before the ":" in TELEGRAM_BOT_TOKEN; only that bot gets through

export default {
  fetch(req) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith(`/bot${BOT_ID}:`) && !url.pathname.startsWith(`/file/bot${BOT_ID}:`))
      return new Response("Not found", { status: 404 });
    return fetch("https://api.telegram.org" + url.pathname + url.search, req);
  },
};
