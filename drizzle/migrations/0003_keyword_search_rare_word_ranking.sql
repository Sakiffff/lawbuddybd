CREATE OR REPLACE FUNCTION public.search_case_chunks(query text, match_count integer DEFAULT 12)
RETURNS TABLE (chunk_id bigint, case_id uuid, kind text, page integer, content text, similarity real)
LANGUAGE plpgsql STABLE
SET search_path = public
AS $$
DECLARE
  rare_q tsquery;
  total bigint := 0;
  docs double precision;
  terms tsquery[] := '{}';
  weights double precision[] := '{}';
  r record;
BEGIN
  SELECT GREATEST(reltuples, 1000) INTO docs FROM pg_class WHERE oid = 'public.case_chunks'::regclass;
  -- Candidates are passages holding the rarest words of the question; every word counts in ranking, rare ones most.
  FOR r IN
    SELECT t.term, (SELECT count(*) FROM public.case_chunks c WHERE c.tsv @@ t.term) AS n
    FROM (SELECT to_tsquery('simple', quote_literal(lexeme)) AS term
          FROM unnest(to_tsvector('english', left(query, 2000)))) t
    ORDER BY n
  LOOP
    CONTINUE WHEN r.n = 0;
    terms := terms || r.term;
    weights := weights || ln(1 + docs / r.n);
    IF rare_q IS NULL OR total + r.n <= 2500 THEN
      rare_q := CASE WHEN rare_q IS NULL THEN r.term ELSE rare_q || r.term END;
      total := total + r.n;
    END IF;
  END LOOP;
  IF rare_q IS NULL THEN RETURN; END IF;
  RETURN QUERY
    SELECT s.id::bigint, s.case_id, s.kind, s.page, s.content,
      (SELECT sum(w) FROM unnest(terms, weights) AS u(t, w) WHERE s.tsv @@ u.t)::real AS similarity
    FROM (SELECT c.* FROM public.case_chunks c WHERE c.tsv @@ rare_q LIMIT 4000) s
    ORDER BY similarity DESC
    LIMIT LEAST(GREATEST(match_count, 1), 40);
END;
$$;
GRANT EXECUTE ON FUNCTION public.search_case_chunks(text, integer) TO anon, authenticated, service_role;