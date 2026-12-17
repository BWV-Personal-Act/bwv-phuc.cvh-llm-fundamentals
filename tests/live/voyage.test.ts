// Calls the real Voyage API (a few hundred tokens, inside the free tier). Skipped without VOYAGE_API_KEY.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createEmbeddingProvider } from "../../src/config/embedding.client.ts";

const skip = !process.env["VOYAGE_API_KEY"] && "VOYAGE_API_KEY not set";
const embedder = skip ? undefined! : createEmbeddingProvider();

const docs = [
  "Đổi hàng\nĐổi trong 7 ngày. Sản phẩm phải chưa sử dụng và còn nhãn.",
  "Vận chuyển\nPhí vận chuyển phụ thuộc địa chỉ nhận hàng.",
  "Bảo hành\nCần cung cấp mã đơn để kiểm tra điều kiện bảo hành.",
];
const cosine = (a: number[], b: number[]) => {
  let dot = 0, na = 0, nb = 0;
  a.forEach((x, i) => { dot += x * b[i]!; na += x * x; nb += b[i]! ** 2; });
  return dot / Math.sqrt(na * nb);
};
let docVectors: number[][];
const best = async (q: string) => {
  const qv = await embedder.embedQuery(q);
  const scores = docVectors.map((d) => cosine(qv, d));
  return docs[scores.indexOf(Math.max(...scores))]!.split("\n")[0];
};

after(() => { if (!skip) console.log("Voyage usage:", embedder.getStats()); });

test("batch: 3 documents in one request, all 1024-dim", { skip }, async () => {
  docVectors = await embedder.embedDocuments(docs);
  assert.equal(docVectors.length, 3);
  assert.ok(docVectors.every((v) => v.length === 1024));
  assert.equal(embedder.getStats().requests, 1);
});

test("Vietnamese queries find the right Vietnamese chunk", { skip }, async () => {
  assert.equal(await best("Áo mua hôm qua mặc không vừa, tôi muốn đổi size"), "Đổi hàng");
  assert.equal(await best("Giao hàng ra Hà Nội mất phí bao nhiêu?"), "Vận chuyển");
  assert.equal(await best("Máy bị hỏng sau 2 tháng thì làm sao?"), "Bảo hành");
});

test("English queries find the right Vietnamese chunk (cross-lingual)", { skip }, async () => {
  assert.equal(await best("Can I exchange an item I bought last week?"), "Đổi hàng");
  assert.equal(await best("How much is the shipping fee?"), "Vận chuyển");
  assert.equal(await best("My device broke, how do I claim warranty?"), "Bảo hành");
});

test("token usage and cost are tracked", { skip }, async () => {
  const s = embedder.getStats();
  assert.equal(s.requests, 7);
  assert.ok(s.totalTokens > 0);
  assert.ok(Math.abs(s.estimatedCost - (s.totalTokens * 0.02) / 1e6) < 1e-12);
});
