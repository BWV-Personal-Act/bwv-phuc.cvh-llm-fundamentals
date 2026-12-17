import { createPrisma } from "../src/config/prisma.client.ts";
import { createEmbeddingProvider } from "../src/config/embedding.client.ts";
import { createIngestionService } from "../src/services/ingestion.service.ts";

const policy = (shop: string, chunks: { heading: string; content: string }[]) =>
  ({ tenantId: shop, documentId: "shop-policy", documentVersion: 1, chunks });

const documents = [
  policy("shop-01", [
    { heading: "Đổi hàng", content: "Đổi trong 7 ngày. Sản phẩm phải chưa sử dụng và còn nhãn." },
    { heading: "Vận chuyển", content: "Phí vận chuyển phụ thuộc địa chỉ nhận hàng." },
    { heading: "Bảo hành", content: "Cần cung cấp mã đơn để kiểm tra điều kiện bảo hành." },
  ]),
  // Tenant isolation sample: very close to shop-01's exchange policy, owned by another shop.
  policy("shop-02", [
    { heading: "Đổi hàng", content: "Shop-02 cho đổi hàng trong 30 ngày, kể cả sản phẩm đã mở hộp." },
  ]),
];

const prisma = createPrisma();
const embedder = createEmbeddingProvider();
const ingestion = createIngestionService({ prisma, embedder });
try {
  for (const doc of documents) {
    console.log(doc.tenantId, await ingestion.ingestDocument(doc));
  }
  console.log("Embedding usage:", embedder.getStats());
} finally {
  await prisma.$disconnect();
}
