import { createPrisma } from "./config/prisma.client.ts";
import { createEmbeddingProvider } from "./config/embedding.client.ts";
import { createSearchService } from "./services/search.service.ts";

const queries = [
  "Tôi muốn đổi cái áo mới mua thì được không?",
  "Ship về Đà Nẵng tốn bao nhiêu tiền?",
  "How do I claim the warranty for my order?",
];

const prisma = createPrisma();
const embedder = createEmbeddingProvider();
const search = createSearchService({ prisma, embedder });
try {
  for (const q of queries) {
    const rows = await search.semanticSearch("shop-01", q, { topK: 3 });
    console.log(`\nshop-01: "${q}"`);
    console.table(rows.map((r) => ({ id: Number(r.id), heading: r.heading, similarity: r.similarity.toFixed(4) })));
  }
  console.log("\nEmbedding usage:", embedder.getStats());
} finally {
  await prisma.$disconnect();
}
