// Shavak opening its line to Cloudflare (hub/hub.mjs). Only with the key both sides know: HUB_KEY here, and
// RELAY_HUB_KEY in Shavak's .env. Without the hub set up, there's nothing here.
export const onRequest = ({ request, env }) => {
  const key = request.headers.get("Authorization") ?? "";
  if (!env.HUB || !env.HUB_KEY || key.length !== env.HUB_KEY.length + 7 || key !== `Bearer ${env.HUB_KEY}`)
    return new Response("Not Found", { status: 404 });
  return env.HUB.get(env.HUB.idFromName("shavak")).fetch(request);
};
