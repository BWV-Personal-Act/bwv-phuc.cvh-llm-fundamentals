-- Step 2 of the lesson: enable pgvector, then create the chunk table.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE document_chunks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id text NOT NULL,
  document_id text NOT NULL,
  document_version integer NOT NULL,
  heading text NOT NULL,
  content text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  embedding vector(3) NOT NULL
);
