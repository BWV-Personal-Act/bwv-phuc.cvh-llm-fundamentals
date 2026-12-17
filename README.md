# Customer Support CLI Assistant – V1

CLI chat dùng Groq API (`openai/gpt-oss-120b`) đóng vai nhân viên Customer Support, kèm phần RAG: lưu chunk tài liệu bằng embedding Voyage AI vào PostgreSQL + pgvector.

## Cài đặt

Yêu cầu Node.js >= 22.18 (TypeScript chạy trực tiếp qua `tsx`, không cần build), pnpm, Docker.

```bash
pnpm install           # tự chạy prisma generate
cp .env.example .env   # điền GROQ_API_KEY, VOYAGE_API_KEY
pnpm start             # chat CLI
pnpm test              # unit test (không gọi API thật, không cần DB)
pnpm typecheck
```

## Lệnh chat

| Lệnh | Mô tả |
|---|---|
| `/reset` | Xóa lịch sử hội thoại |
| `/stats` | Số request, input/output tokens, chi phí ước tính |
| `/history` | Xem lịch sử |
| `/exit` | Thoát |

## Kiến trúc chat

- `src/prompts/` – system prompt Customer Support
- `src/services/llm.service.ts` – gọi Groq: timeout (15s), retry, map lỗi 401/404/429/5xx
- `src/services/conversation.service.ts` – lịch sử multi-turn, reset
- `src/services/token-monitor.ts` – tokens + chi phí (giá $0.15 / $0.60 mỗi 1M tokens input/output)
- `src/utils/retry.ts` – exponential backoff + full jitter, tối đa 3 attempts; chỉ retry 429, 5xx, timeout/lỗi mạng
- `src/utils/logger.ts` – structured log (JSON line) ra **stderr**: `llm.*`, `embedding.*`

Xem log riêng: `pnpm start 2> app.log`.

## RAG – embedding Voyage AI + PostgreSQL/pgvector

```bash
docker run --name rag-postgres -e POSTGRES_USER=rag_user -e POSTGRES_PASSWORD=rag_local_password -e POSTGRES_DB=rag_learning -p 127.0.0.1:5433:5432 -v rag_pgdata:/var/lib/postgresql/data -d pgvector/pgvector:pg17
pnpm db:migrate    # extension vector + bảng document_chunks (vector(1024))
pnpm db:seed       # embed 3 chunk shop-01 + 1 chunk shop-02 bằng Voyage; chạy lại không gọi API
pnpm rag:demo      # tìm kiếm câu hỏi tiếng Việt/Anh cho shop-01
pnpm test:db       # integration test với embedder giả (cần container, không tốn token)
pnpm test:voyage   # gọi Voyage thật: tiếng Việt, tiếng Anh, batch, token (bỏ qua nếu thiếu key)
```

`.env`: `VOYAGE_API_KEY`, `VOYAGE_MODEL` (mặc định `voyage-4-lite`, 1024 chiều, $0.02/1M token, 200M token free). Tài khoản Voyage chưa thêm phương thức thanh toán chỉ được 3 request/phút.

| File | Vai trò |
|---|---|
| `src/services/embedding/embedding.provider.ts` | Interface `EmbeddingProvider`: `embedDocuments()`, `embedQuery()`, `model`, `dimensions`, `getStats()` |
| `src/services/embedding/voyage-embedding.service.ts` | Gọi Voyage bằng `fetch` + `withRetry`: chia batch (128), timeout 30s, retry 429/5xx/timeout, map lỗi 400/401/403/429/5xx, kiểm tra 1024 chiều, đếm token + chi phí |
| `src/services/ingestion.service.ts` | `ingestDocument()`: hash sha256 (heading + content), bỏ qua chunk trùng trong input và chunk đã embed cùng model, ghi trong 1 transaction |
| `src/services/search.service.ts` | `semanticSearch(tenantId, query, { topK, minSimilarity })` |
| `src/services/chunk.repository.ts` | SQL thô (`$executeRaw` / `$queryRaw`, tham số bind): `upsertChunk()`, `searchChunks()` |
| `src/config/embedding.client.ts` | Nơi duy nhất chọn Voyage (đọc biến môi trường) |

- **Vector dùng để xếp hạng; `WHERE tenant_id / is_active / embedding_model` giới hạn tập được tìm.** Chunk shop-02 rất giống câu hỏi vẫn không lọt vào kết quả của shop-01.
- Chống trùng ở 2 lớp: code bỏ qua hash đã có; DB có unique index `(tenant_id, document_id, document_version, content_hash)`. Đổi model → embed lại tại chỗ (upsert), không nhân đôi.
- Prisma chưa có kiểu vector: cột `embedding` là `Unsupported("vector(1024)")`, và `prisma migrate` **không** tự sinh thay đổi cho cột này – đổi số chiều phải tự viết `ALTER COLUMN` trong migration.

## Ghi chú

- Giá trong `token-monitor.ts` và `voyage-embedding.service.ts` là ước tính (bỏ qua free tier), kiểm tra lại bảng giá khi cần.
- Chưa làm: index HNSW (dữ liệu còn ít), lọc theo role, tự tắt `is_active` của phiên bản tài liệu cũ, bộ cắt chunk.
