import type { PrismaClient } from "../generated/prisma/client.ts";

export interface ChunkRow {
  tenantId: string;
  documentId: string;
  documentVersion: number;
  heading: string;
  content: string;
  contentHash: string;
  embeddingModel: string;
  embedding: number[];
}

export interface ChunkMatch {
  id: bigint;
  heading: string;
  content: string;
  distance: number;
  similarity: number;
}

export interface SearchParams {
  tenantId: string;
  embeddingModel: string;
  vector: number[];
  topK: number;
  minSimilarity?: number;
}

// pgvector accepts the JSON array text form, e.g. '[1,0.1,0]'.
const toVector = (v: number[]) => JSON.stringify(v);

// Prisma cannot write Unsupported("vector") columns through the client, so use raw SQL.
// Tagged templates send every ${value} as a bind parameter, never spliced into the SQL string.
// Same chunk text again: refresh the vector (e.g. the embedding model changed) instead of duplicating.
export function upsertChunk(prisma: PrismaClient, c: ChunkRow) {
  return prisma.$executeRaw`
    INSERT INTO document_chunks
      (tenant_id, document_id, document_version, heading, content, content_hash, embedding_model, embedding)
    VALUES (${c.tenantId}, ${c.documentId}, ${c.documentVersion}, ${c.heading}, ${c.content},
            ${c.contentHash}, ${c.embeddingModel}, ${toVector(c.embedding)}::vector)
    ON CONFLICT (tenant_id, document_id, document_version, content_hash)
    DO UPDATE SET embedding = EXCLUDED.embedding, embedding_model = EXCLUDED.embedding_model`;
}

// WHERE limits which rows may be searched (tenant, active, same embedding model);
// the vector only ranks those rows. <=> is cosine distance: similarity = 1 - distance.
export function searchChunks(prisma: PrismaClient, p: SearchParams): Promise<ChunkMatch[]> {
  const v = toVector(p.vector);
  return prisma.$queryRaw<ChunkMatch[]>`
    SELECT id, heading, content,
           embedding <=> ${v}::vector AS distance,
           1 - (embedding <=> ${v}::vector) AS similarity
    FROM document_chunks
    WHERE tenant_id = ${p.tenantId}
      AND is_active = true
      AND embedding_model = ${p.embeddingModel}
      AND 1 - (embedding <=> ${v}::vector) >= ${p.minSimilarity ?? -1}
    ORDER BY embedding <=> ${v}::vector
    LIMIT ${p.topK}`;
}
