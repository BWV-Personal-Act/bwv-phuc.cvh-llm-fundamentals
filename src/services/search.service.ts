import type { PrismaClient } from "../generated/prisma/client.ts";
import type { EmbeddingProvider } from "./embedding/embedding.provider.ts";
import { searchChunks, type ChunkMatch } from "./chunk.repository.ts";

export interface SearchOptions {
  topK?: number;
  /** Drop chunks below this cosine similarity (-1..1). Default: no threshold. */
  minSimilarity?: number;
}

export function createSearchService({ prisma, embedder }: { prisma: PrismaClient; embedder: EmbeddingProvider }) {
  return {
    // tenantId must come from the authenticated user's access, never from the question text.
    async semanticSearch(tenantId: string, queryText: string, { topK = 3, minSimilarity }: SearchOptions = {}): Promise<ChunkMatch[]> {
      if (!tenantId) throw new Error("tenantId is required");
      if (!Number.isInteger(topK) || topK < 1 || topK > 100) throw new Error("topK must be an integer from 1 to 100");
      const vector = await embedder.embedQuery(queryText);
      return searchChunks(prisma, { tenantId, embeddingModel: embedder.model, vector, topK, minSimilarity });
    },
  };
}
