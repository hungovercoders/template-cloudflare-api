// The Worker: every way into the API is a handler here. The router, the queue
// consumer and the forwarder are the skeleton's; what they hand work to is
// generated from the contracts.
import { routes } from "./generated/routes.ts";
import { createFetch } from "./lib/router.ts";
// component:consume:start
import { consumers } from "./generated/consumers.ts";
import { createConsumer } from "./lib/consumer.ts";
// component:consume:end
// component:publish:start
import { createForwarder, forgetPublished } from "./lib/forwarder.ts";
// component:publish:end

const api = createFetch(routes);
/** What follows work that may have written, once it has been answered. */
const afterwards: (() => Promise<unknown>)[] = [];
/** What the schedule runs: each is told which cron fired (wrangler.jsonc, triggers). */
const scheduled: ((cron: string) => Promise<unknown>)[] = [];
const READS = ["GET", "HEAD", "OPTIONS"];

// component:consume:start
const consume = createConsumer(consumers);
// component:consume:end
// component:publish:start
// Events an operation wrote to the outbox leave for the events queue as soon as
// its work is answered; every minute the schedule sends whatever that missed,
// and forgets published events that have been kept long enough.
const forward = createForwarder();
afterwards.push(forward);
scheduled.push((cron) => (cron === "* * * * *" ? forward().then(() => forgetPublished()) : Promise.resolve()));
// component:publish:end

export default {
  async fetch(request, env, ctx) {
    const response = await api(request, env, ctx);
    if (!READS.includes(request.method)) ctx.waitUntil(Promise.all(afterwards.map((run) => run())));
    return response;
  },
  // component:consume:start
  // Messages from the API's queue, and from its dead-letter queue.
  async queue(batch, _env, ctx) {
    await consume(batch);
    ctx.waitUntil(Promise.all(afterwards.map((run) => run())));
  },
  // component:consume:end
  async scheduled(controller) {
    await Promise.all(scheduled.map((run) => run(controller.cron)));
  },
} satisfies ExportedHandler<Env>;
