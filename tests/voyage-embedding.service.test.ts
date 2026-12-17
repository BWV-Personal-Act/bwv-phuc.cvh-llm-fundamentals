import { test } from "node:test";
import assert from "node:assert/strict";
import { VoyageEmbeddingService } from "../src/services/embedding/voyage-embedding.service.ts";

const logger = { info() {}, warn() {}, error() {} };
const retry = { sleepFn: async () => {}, random: () => 0 };
const vec = (dims = 1024, x = 0) => Array.from({ length: dims }, () => x);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const ok = (inputs: string[], { dims = 1024, tokens = 10 } = {}) =>
  json({ data: inputs.map((_, i) => ({ embedding: vec(dims, i), index: i })), model: "m", usage: { total_tokens: tokens } });

type Call = { url: string; init: RequestInit; body: any };
function make(respond: (body: any, n: number) => Response | Promise<Response>, opts = {}) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ url, init, body });
    return respond(body, calls.length);
  }) as typeof fetch;
  return { svc: new VoyageEmbeddingService({ apiKey: "pa-test", logger, retry, fetchFn, ...opts }), calls };
}

test("embedDocuments sends document input_type, model, dimension and bearer key", async () => {
  const { svc, calls } = make((b) => ok(b.input));
  const vectors = await svc.embedDocuments(["xin chào", "hello"]);
  assert.equal(vectors.length, 2);
  assert.equal(vectors[0]!.length, 1024);
  assert.equal(calls[0]!.url, "https://api.voyageai.com/v1/embeddings");
  assert.equal((calls[0]!.init.headers as Record<string, string>)["Authorization"], "Bearer pa-test");
  assert.deepEqual(calls[0]!.body, { input: ["xin chào", "hello"], model: "voyage-4-lite", input_type: "document", output_dimension: 1024 });
});

test("embedQuery uses input_type query and returns one vector", async () => {
  const { svc, calls } = make((b) => ok(b.input));
  assert.equal((await svc.embedQuery("đổi hàng?")).length, 1024);
  assert.equal(calls[0]!.body.input_type, "query");
});

test("batch: splits by batchSize and keeps input order even if API reorders", async () => {
  const { svc, calls } = make((b) => json({
    // Reversed on purpose: the service must sort by index.
    data: b.input.map((t: string, i: number) => ({ embedding: vec(1024, Number(t)), index: i })).reverse(),
    model: "m", usage: { total_tokens: b.input.length },
  }), { batchSize: 2 });
  const vectors = await svc.embedDocuments(["0", "1", "2", "3", "4"]);
  assert.deepEqual(calls.map((c) => c.body.input.length), [2, 2, 1]);
  assert.deepEqual(vectors.map((v) => v[0]), [0, 1, 2, 3, 4]);
});

test("empty document list makes no request", async () => {
  const { svc, calls } = make((b) => ok(b.input));
  assert.deepEqual(await svc.embedDocuments([]), []);
  assert.equal(calls.length, 0);
});

test("blank input is rejected before calling the API", async () => {
  const { svc, calls } = make((b) => ok(b.input));
  await assert.rejects(svc.embedDocuments(["ok", "  "]), /non-empty/);
  assert.equal(calls.length, 0);
});

test("wrong dimension is rejected and not retried", async () => {
  const { svc, calls } = make((b) => ok(b.input, { dims: 512 }));
  await assert.rejects(svc.embedQuery("q"), /Expected 1024-dim embeddings, got 512/);
  assert.equal(calls.length, 1);
});

test("missing embeddings in the answer are rejected", async () => {
  const { svc } = make(() => ok(["only one"]));
  await assert.rejects(svc.embedDocuments(["a", "b"]), /1 embeddings for 2 inputs/);
});

test("400, 401 and 403 are not retried and have clear messages", async () => {
  for (const [status, re] of [[400, /HTTP 400\): too many tokens/], [401, /VOYAGE_API_KEY/], [403, /IP address/]] as const) {
    const { svc, calls } = make(() => json({ detail: "too many tokens" }, status));
    await assert.rejects(svc.embedQuery("q"), re);
    assert.equal(calls.length, 1, `HTTP ${status}`);
  }
});

test("429 then success recovers", async () => {
  const { svc, calls } = make((b, n) => (n === 1 ? json({ detail: "slow down" }, 429) : ok(b.input)));
  assert.equal((await svc.embedQuery("q")).length, 1024);
  assert.equal(calls.length, 2);
});

test("503 is retried 3 times then reported", async () => {
  const { svc, calls } = make(() => new Response("bad gateway html", { status: 503 }));
  await assert.rejects(svc.embedQuery("q"), /unavailable \(HTTP 503\)/);
  assert.equal(calls.length, 3);
});

test("timeout (no status) is retried and reported", async () => {
  const { svc, calls } = make(() => { throw new DOMException("timed out", "TimeoutError"); });
  await assert.rejects(svc.embedQuery("q"), /timed out/);
  assert.equal(calls.length, 3);
});

test("token usage and cost accumulate per model price", async () => {
  const { svc } = make((b) => ok(b.input, { tokens: 500_000 }));
  await svc.embedDocuments(["a"]);
  await svc.embedQuery("b");
  const s = svc.getStats();
  assert.equal(s.requests, 2);
  assert.equal(s.totalTokens, 1_000_000);
  assert.ok(Math.abs(s.estimatedCost - 0.02) < 1e-12); // voyage-4-lite: $0.02 / 1M tokens
});

test("missing API key fails fast", () => {
  assert.throws(() => new VoyageEmbeddingService({ apiKey: undefined, logger }), /VOYAGE_API_KEY is not set/);
});

test("429 that never clears keeps Voyage's reason in the message", async () => {
  const { svc, calls } = make(() => json({ detail: "reduced rate limits of 3 RPM" }, 429));
  await assert.rejects(svc.embedQuery("q"), /HTTP 429\): reduced rate limits of 3 RPM/);
  assert.equal(calls.length, 3);
});
