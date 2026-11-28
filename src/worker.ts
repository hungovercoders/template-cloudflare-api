// The Worker: every way into the API is a handler here. The router is the
// skeleton's; what it routes to is generated from the contract.
import { routes } from "./generated/routes.ts";
import { createFetch } from "./lib/router.ts";

export default {
  fetch: createFetch(routes),
} satisfies ExportedHandler<Env>;
