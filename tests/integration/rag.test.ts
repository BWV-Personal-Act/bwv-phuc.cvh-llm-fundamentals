// Integration test: needs the rag-postgres container running and migrated. No Voyage calls.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createPrisma } from "../../src/config/prisma.client.ts";
import { createIngestionService } from "../../src/services/ingestion.service.ts";
import { createSearchService } from "../../src/services/search.service.ts";
import type { EmbeddingProvider } from "../../src/services/embedding/embedding.provider.ts";

// Deterministic stand-in: one axis per keyword, weighted by how often it appears.
const AXES = ["đổi", "vận chuyển", "bảo hành"];
class FakeEmbedder implements EmbeddingProvider {
  readonly dimensions = 1024;
  embeddedTexts: string[] = [];
  constructor(readonly model = "fake-model") {}
  private vec(text: string) {
    const v = new Array<number>(this.dimensions).fill(0);
    AXES.forEach((kw, i) => (v[i] = text.toLowerCase().split(kw).length - 1));
    if (!v.some((x) => x !== 0)) v[this.dimensions - 1] = 1;
    return v;
  }
  async embedDocuments(texts: string[]) { this.embeddedTexts.push(...texts); return texts.map((t) => this.vec(t)); }
  async embedQuery(text: string) { return this.vec(text); }
  getStats() { return { requests: 0, totalTokens: 0, estimatedCost: 0 }; }
}

const prisma = createPrisma();
const A = "test-tenant-a";
const B = "test-tenant-b";
const doc = (tenantId: string, chunks: { heading: string; content: string }[]) =>
  ({ tenantId, documentId: "policy", documentVersion: 1, chunks });
const policyA = doc(A, [
  { heading: "Đổi hàng", content: "Đổi trong 7 ngày." },
  { heading: "Vận chuyển", content: "Phí vận chuyển theo địa chỉ." },
  { heading: "Bảo hành", content: "Bảo hành cần mã đơn." },
]);
const cleanup = () => prisma.documentChunk.deleteMany({ where: { tenantId: { in: [A, B] } } });
const rowsOf = (tenantId: string) => prisma.documentChunk.findMany({ where: { tenantId }, orderBy: { id: "asc" } });

before(cleanup);
after(async () => {
  await cleanup();
  await prisma.$disconnect();
});

test("ingestion stores embeddings and never embeds the same chunk twice", async () => {
  const embedder = new FakeEmbedder();
  const ingestion = createIngestionService({ prisma, embedder });

  // Duplicate chunk inside the input is embedded once.
  const first = await ingestion.ingestDocument({ ...policyA, chunks: [...policyA.chunks, policyA.chunks[0]!] });
  assert.deepEqual(first, { received: 4, duplicatesInInput: 1, alreadyEmbedded: 0, embedded: 3 });
  assert.equal(embedder.embeddedTexts.length, 3);

  // Re-ingesting the same document makes no embedding call and adds no row.
  const second = await ingestion.ingestDocument(policyA);
  assert.deepEqual(second, { received: 3, duplicatesInInput: 0, alreadyEmbedded: 3, embedded: 0 });
  assert.equal(embedder.embeddedTexts.length, 3);

  const rows = await rowsOf(A);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.embeddingModel === "fake-model" && /^[0-9a-f]{64}$/.test(r.contentHash)));

  const [{ dims }] = await prisma.$queryRaw<{ dims: number }[]>`
    SELECT vector_dims(embedding) AS dims FROM document_chunks WHERE tenant_id = ${A} LIMIT 1`;
  assert.equal(dims, 1024);
});

test("changing the embedding model re-embeds in place instead of duplicating", async () => {
  const v2 = new FakeEmbedder("fake-model-v2");
  const result = await createIngestionService({ prisma, embedder: v2 }).ingestDocument(policyA);
  assert.equal(result.embedded, 3);
  const rows = await rowsOf(A);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.embeddingModel === "fake-model-v2"));

  // Vectors from another model are never compared with the query.
  const oldSearch = createSearchService({ prisma, embedder: new FakeEmbedder("fake-model") });
  assert.equal((await oldSearch.semanticSearch(A, "đổi")).length, 0);

  await createIngestionService({ prisma, embedder: new FakeEmbedder() }).ingestDocument(policyA); // back to v1
});

test("top-K ranking, similarity and minSimilarity", async () => {
  const search = createSearchService({ prisma, embedder: new FakeEmbedder() });
  const rows = await search.semanticSearch(A, "đổi đổi vận chuyển", { topK: 3 });
  assert.deepEqual(rows.map((r) => r.heading), ["Đổi hàng", "Vận chuyển", "Bảo hành"]);
  // cos([2,1,0], [2,0,0]) = 2/√5; similarity = 1 - distance
  assert.ok(Math.abs(rows[0]!.similarity - 2 / Math.sqrt(5)) < 1e-5);
  assert.ok(Math.abs(rows[0]!.similarity - (1 - rows[0]!.distance)) < 1e-9);

  assert.equal((await search.semanticSearch(A, "đổi đổi vận chuyển", { topK: 2 })).length, 2);
  const strict = await search.semanticSearch(A, "đổi đổi vận chuyển", { minSimilarity: 0.5 });
  assert.deepEqual(strict.map((r) => r.heading), ["Đổi hàng"]);

  await assert.rejects(search.semanticSearch(A, "đổi", { topK: 0 }), /topK/);
});

test("tenant isolation and is_active: filtered rows never appear, even as best match", async () => {
  const embedder = new FakeEmbedder();
  await createIngestionService({ prisma, embedder }).ingestDocument(doc(B, [{ heading: "Đổi hàng", content: "Đổi đổi đổi." }]));
  const search = createSearchService({ prisma, embedder });

  const a = await search.semanticSearch(A, "đổi", { topK: 100 });
  assert.equal(a.length, 3);
  assert.ok(!a.some((r) => r.content === "Đổi đổi đổi."));
  assert.deepEqual((await search.semanticSearch(B, "đổi", { topK: 100 })).map((r) => r.content), ["Đổi đổi đổi."]);

  await prisma.documentChunk.updateMany({ where: { tenantId: A, heading: "Đổi hàng" }, data: { isActive: false } });
  const active = await search.semanticSearch(A, "đổi", { topK: 100 });
  assert.ok(!active.some((r) => r.heading === "Đổi hàng"));
});
