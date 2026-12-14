CREATE OR REPLACE FUNCTION public.search_case_chunks(query text, match_count integer DEFAULT 12)
RETURNS TABLE (chunk_id bigint, case_id uuid, kind text, page integer, content text, similarity real)
LANGUAGE plpgsql STABLE
SET search_path = public
AS $$
DECLARE
  full_q tsquery;
  rare_q tsquery;
  total bigint := 0;
  r record;
BEGIN
  full_q := NULLIF(replace(plainto_tsquery('english', left(query, 2000))::text, '&', '|'), '')::tsquery;
  IF full_q IS NULL THEN RETURN; END IF;
  -- Candidates are passages holding the rarest words of the question; common words only affect ranking.
  FOR r IN
    SELECT t.term, (SELECT count(*) FROM public.case_chunks c WHERE c.tsv @@ t.term) AS n
    FROM (SELECT to_tsquery('simple', quote_literal(lexeme)) AS term
          FROM unnest(to_tsvector('english', left(query, 2000)))) t
    ORDER BY n
  LOOP
    CONTINUE WHEN r.n = 0;
    EXIT WHEN rare_q IS NOT NULL AND total + r.n > 2500;
    rare_q := CASE WHEN rare_q IS NULL THEN r.term ELSE rare_q || r.term END;
    total := total + r.n;
  END LOOP;
  IF rare_q IS NULL THEN RETURN; END IF;
  RETURN QUERY
    SELECT s.id::bigint, s.case_id, s.kind, s.page, s.content, ts_rank(s.tsv, full_q, 1) AS similarity
    FROM (SELECT c.* FROM public.case_chunks c WHERE c.tsv @@ rare_q LIMIT 4000) s
    ORDER BY similarity DESC
    LIMIT LEAST(GREATEST(match_count, 1), 40);
END;
$$;
GRANT EXECUTE ON FUNCTION public.search_case_chunks(text, integer) TO anon, authenticated, service_role;