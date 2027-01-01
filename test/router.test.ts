// What the router answers whatever the operations do (the API standard's
// REQ-004, SEC-004 and SEC-005): an operation that is not built yet, an
// operation that fails, the headers of every answer, and who CORS lets in.
import { expect, test, vi } from "vitest";

// One contract of two operations, so the router can be driven without a spec.
vi.mock("../src/lib/contract.ts", () => {
  const operation = (operationId: string, path: string) => ({
    operationId,
    method: "GET",
    path,
    parameters: [],
    responses: {},
    secured: false,
    scopes: [],
    version: "0.1.0",
  });
  const operations = [operation("list_things_v0", "/v0/things"), operation("count_things_v0", "/v0/things/count")];
  return {
    matchRoute: (method: string, path: string) => {
      const found = operations.find((candidate) => candidate.method === method && candidate.path === path);
      return found && { operation: found, pathParameters: {} };
    },
    methodsFor: (path: string) => operations.filter((candidate) => candidate.path === path).map((candidate) => candidate.method),
    validateRequest: (_operation: unknown, input: { pathParameters: object; queryParameters: object; body: unknown }) => ({
      ok: true,
      request: { path: input.pathParameters, query: input.queryParameters, body: input.body },
    }),
  };
});
vi.mock("../src/lib/metrics.ts", () => ({ record: () => {} }));

const { createFetch } = await import("../src/lib/router.ts");

const secret = "connection to db-internal:5432 refused for user admin";
// count_things_v0 is in the contract and has no handler; list_things_v0 fails.
const fetch = createFetch({
  list_things_v0: async () => {
    throw new Error(secret);
  },
  // The stand-in's operations are not the generated contract's, whatever spec this repository has.
} as never);
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const call = (path: string, init: RequestInit = {}, env: Record<string, string> = {}) =>
  fetch(new Request(`https://api.example${path}`, init) as never, env as never, ctx);
vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

test("an operation in the contract with no handler yet answers 501, not 404", async () => {
  const response = await call("/v0/things/count");
  expect(response.status).toBe(501);
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  expect(await response.json()).toMatchObject({ status: 501, title: "Not Implemented" });
});

test("an operation that fails answers a bare 500: no stack, no internal message", async () => {
  const response = await call("/v0/things");
  expect(response.status).toBe(500);
  const body = await response.text();
  expect(JSON.parse(body)).toEqual({ type: "about:blank", title: "Internal Server Error", status: 500 });
  expect(body).not.toContain("db-internal");
  expect(body).not.toMatch(/\bat .*\.ts/);
});

test("every answer says nosniff, whatever produced it", async () => {
  for (const path of ["/v0/things", "/v0/things/count", "/nowhere"]) {
    expect((await call(path)).headers.get("x-content-type-options"), path).toBe("nosniff");
  }
});

test("CORS lets in only the origins the API names", async () => {
  const env = { CORS_ALLOWED_ORIGINS: "https://app.example" };
  const preflight = (origin: string) =>
    call("/v0/things", { method: "OPTIONS", headers: { origin, "access-control-request-method": "GET" } }, env);

  const named = await preflight("https://app.example");
  expect(named.status).toBe(204);
  expect(named.headers.get("access-control-allow-origin")).toBe("https://app.example");

  const unnamed = await preflight("https://evil.example");
  expect(unnamed.status).toBe(404);
  expect(unnamed.headers.get("access-control-allow-origin")).toBeNull();
  const answer = await call("/v0/things/count", { headers: { origin: "https://evil.example" } }, env);
  expect(answer.headers.get("access-control-allow-origin")).toBeNull();

  // With no origins named, no browser is let in at all.
  expect((await call("/v0/things/count", { headers: { origin: "https://app.example" } })).headers.get("access-control-allow-origin")).toBeNull();
});
