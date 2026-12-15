// The Cloudflare Pages entry point for every /api/* request; the relay itself is relay/relay.mjs. Cloudflare bills
// processor time, not time spent waiting on Drive, so Shavak gets 20 seconds to answer.
import { relay } from "../../relay/relay.mjs";

export const onRequest = ({ request, env }) => relay(request, { env });
