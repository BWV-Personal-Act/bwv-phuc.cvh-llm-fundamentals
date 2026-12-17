import { createHash } from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.ts";
import type { EmbeddingProvider } from "./embedding/embedding.provider.ts";
import { upsertChunk } from "./chunk.repository.ts";

export interface IngestInput {
  tenantId: string;
  documentId: string;
  documentVersion: number;
  chunks: { heading: string; content: string }[];
}

export interface IngestResult {
  received: number;
  duplicatesInInput: number;
  alreadyEmbedded: number;
  embedded: number;
}

// The heading gives the chunk its topic, so it is embedded together with the content.
const embeddingText = (c: { heading: string; content: string }) => `${c.heading}\n${c.content}`;
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export function createIngestionService({ prisma, embedder }: { prisma: PrismaClient; embedder: EmbeddingProvider }) {
  return {
    async ingestDocument({ tenantId, documentId, documentVersion, chunks }: IngestInput): Promise<IngestResult> {
      if (!tenantId || !documentId || !Number.isInteger(documentVersion)) {
        throw new Error("tenantId, documentId and an integer documentVersion are required");
      }

      // Identical chunk text inside one document: embed and store it once.
      const unique = new Map<string, { heading: string; content: string; text: string }>();
      for (const c of chunks) {
        const text = embeddingText(c);
        const hash = sha256(text);
        if (!unique.has(hash)) unique.set(hash, { ...c, text });
      }

      // Already stored with the same model: no API call needed.
      const existing = await prisma.documentChunk.findMany({
        where: { tenantId, documentId, documentVersion, embeddingModel: embedder.model, contentHash: { in: [...unique.keys()] } },
        select: { contentHash: true },
      });
      const done = new Set(existing.map((r) => r.contentHash));
      const todo = [...unique].filter(([hash]) => !done.has(hash));

      if (todo.length) {
        const vectors = await embedder.embedDocuments(todo.map(([, c]) => c.text));
        // All chunks of one call land together or not at all.
        await prisma.$transaction(todo.map(([contentHash, c], i) => upsertChunk(prisma, {
          tenantId, documentId, documentVersion,
          heading: c.heading, content: c.content,
          contentHash, embeddingModel: embedder.model, embedding: vectors[i]!,
        })));
      }

      return {
        received: chunks.length,
        duplicatesInInput: chunks.length - unique.size,
        alreadyEmbedded: done.size,
        embedded: todo.length,
      };
    },
  };
}
