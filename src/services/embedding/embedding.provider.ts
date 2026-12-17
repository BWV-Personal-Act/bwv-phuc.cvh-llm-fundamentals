export interface EmbeddingStats {
  requests: number;
  totalTokens: number;
  estimatedCost: number;
}

export interface EmbeddingProvider {
  /** Stored with each chunk: vectors from different models must never be compared. */
  readonly model: string;
  readonly dimensions: number;
  /** For text stored in the database. Output order matches input order. */
  embedDocuments(texts: string[]): Promise<number[][]>;
  /** For a user's search question. */
  embedQuery(text: string): Promise<number[]>;
  getStats(): EmbeddingStats;
}
