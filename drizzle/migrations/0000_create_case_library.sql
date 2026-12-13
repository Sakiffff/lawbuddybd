CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

CREATE TABLE public.cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  source_key text NOT NULL UNIQUE,
  title text NOT NULL,
  citation text,
  court text,
  judge text,
  year integer,
  keywords text,
  summary text,
  key_ratio text,
  source_url text,
  document_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.case_chunks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  chunk_index integer NOT NULL,
  kind text NOT NULL DEFAULT 'text',
  page integer,
  content text NOT NULL,
  embedding extensions.halfvec(3072) NOT NULL,
  UNIQUE (case_id, chunk_index)
);

CREATE INDEX case_chunks_embedding_idx ON public.case_chunks
  USING hnsw (embedding extensions.halfvec_cosine_ops);

GRANT SELECT ON public.cases, public.case_chunks TO anon, authenticated;
GRANT ALL ON public.cases, public.case_chunks TO service_role;

ALTER TABLE public.cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_chunks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can read cases" ON public.cases FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Anyone can read case chunks" ON public.case_chunks FOR SELECT TO anon, authenticated USING (true);

CREATE OR REPLACE FUNCTION public.match_case_chunks(query_embedding text, match_count integer DEFAULT 12)
RETURNS TABLE (
  chunk_id bigint,
  case_id uuid,
  kind text,
  page integer,
  content text,
  similarity double precision
)
LANGUAGE sql
STABLE
SET search_path = public, extensions
AS $$
  SELECT c.id, c.case_id, c.kind, c.page, c.content,
         1 - (c.embedding <=> query_embedding::extensions.halfvec(3072)) AS similarity
  FROM public.case_chunks c
  ORDER BY c.embedding <=> query_embedding::extensions.halfvec(3072)
  LIMIT LEAST(GREATEST(match_count, 1), 40);
$$;

REVOKE EXECUTE ON FUNCTION public.match_case_chunks(text, integer) FROM public;
GRANT EXECUTE ON FUNCTION public.match_case_chunks(text, integer) TO anon, authenticated, service_role;