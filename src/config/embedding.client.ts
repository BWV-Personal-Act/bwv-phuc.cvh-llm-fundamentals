import { VoyageEmbeddingService } from "../services/embedding/voyage-embedding.service.ts";
import { logger } from "../utils/logger.ts";

export const createEmbeddingProvider = () =>
  new VoyageEmbeddingService({
    apiKey: process.env["VOYAGE_API_KEY"],
    model: process.env["VOYAGE_MODEL"] || "voyage-4-lite",
    logger,
  });
