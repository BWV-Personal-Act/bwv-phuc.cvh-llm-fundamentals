-- Hand-assigned 3-dim sample vectors cannot be converted to real 1024-dim embeddings.
-- Remove them; `pnpm db:seed` re-creates the samples with Voyage embeddings.
DELETE FROM "document_chunks";

-- Prisma does not diff Unsupported("vector(n)") columns, so the type change is written by hand.
ALTER TABLE "document_chunks" ALTER COLUMN "embedding" TYPE vector(1024);

ALTER TABLE "document_chunks" ADD COLUMN "content_hash" TEXT NOT NULL,
ADD COLUMN "embedding_model" TEXT NOT NULL;

-- One row per (document version, exact embedded text): re-ingesting never duplicates.
CREATE UNIQUE INDEX "document_chunks_tenant_id_document_id_document_version_cont_key" ON "document_chunks"("tenant_id", "document_id", "document_version", "content_hash");
