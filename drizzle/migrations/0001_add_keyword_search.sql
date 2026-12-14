ALTER TABLE public.case_chunks
  ADD COLUMN tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED;
CREATE INDEX case_chunks_tsv_idx ON public.case_chunks USING gin (tsv);

CREATE OR REPLACE FUNCTION public.search_case_chunks(query text, match_count integer DEFAULT 12)
RETURNS TABLE (chunk_id bigint, case_id uuid, kind text, page integer, content text, similarity real)
LANGUAGE sql STABLE
SET search_path = public
AS $$
  WITH q AS (
    SELECT NULLIF(replace(plainto_tsquery('english', left(query, 2000))::text, '&', '|'), '')::tsquery AS tsq
  )
  SELECT c.id::bigint, c.case_id, c.kind, c.page, c.content, ts_rank(c.tsv, q.tsq, 1) AS similarity
  FROM public.case_chunks c, q
  WHERE c.tsv @@ q.tsq
  ORDER BY similarity DESC
  LIMIT LEAST(GREATEST(match_count, 1), 40);
$$;
GRANT EXECUTE ON FUNCTION public.search_case_chunks(text, integer) TO anon, authenticated, service_role;