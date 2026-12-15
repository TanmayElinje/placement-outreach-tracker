// The fast way to Shavak from outside the office: a line Shavak keeps open to Cloudflare (backend/app/relay.py,
// serve_hub), so a request reaches it in a fraction of a second instead of the seconds a Drive round trip takes.
// Shavak still only connects out. One Durable Object holds the line; the website's function
// (functions/api/[[path]].js, via relay/relay.mjs) hands requests to it. Idle, the line costs nothing: the object
// sleeps (hibernates) until something comes down it.
//
// Messages both ways: a 36-character request id, then a frame (relay.mjs, frame()). Cloudflare caps a message at
// 1 MiB; anything bigger goes through Drive instead.
import { DurableObject } from "cloudflare:workers";

const ID = 36;
const WAIT_MS = 25000;

export class Hub extends DurableObject {
  waiting = new Map();

  async fetch(request) {
    // Shavak connecting. The website's function has checked its key (functions/hub/connect.js).
    if (request.headers.get("Upgrade") === "websocket") {
      for (const old of this.ctx.getWebSockets()) old.close(1012, "A newer connection took over");
      const { 0: client, 1: server } = new WebSocketPair();
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    // A request for Shavak. No line: 503, and the function uses Drive.
    const [shavak] = this.ctx.getWebSockets();
    if (!shavak) return new Response(null, { status: 503 });
    const id = crypto.randomUUID();
    const frame = new Uint8Array(await request.arrayBuffer());
    const message = new Uint8Array(ID + frame.length);
    message.set(new TextEncoder().encode(id));
    message.set(frame, ID);
    const answer = new Promise((resolve) => this.waiting.set(id, resolve));
    try {
      shavak.send(message);
    } catch {
      this.waiting.delete(id);
      return new Response(null, { status: 503 });
    }
    let timer;
    const got = await Promise.race([answer, new Promise((r) => (timer = setTimeout(() => r(null), WAIT_MS)))]);
    clearTimeout(timer);
    this.waiting.delete(id);
    return got ? new Response(got) : new Response(null, { status: 504 });
  }

  webSocketMessage(ws, message) {
    if (typeof message === "string") return;
    const bytes = new Uint8Array(message);
    this.waiting.get(new TextDecoder().decode(bytes.subarray(0, ID)))?.(bytes.subarray(ID));
  }
}

// Not reachable on its own (workers_dev is off): only the website's function talks to the object.
export default { fetch: () => new Response("Not Found", { status: 404 }) };
