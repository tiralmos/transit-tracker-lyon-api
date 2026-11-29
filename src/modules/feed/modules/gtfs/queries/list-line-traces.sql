/* @name ListLineTraces */
-- The traces of the given lines (by public name), or of every line
SELECT
  line,
  direction,
  coordinates
FROM line_traces
WHERE feed_code = :feedCode!
  AND (:lines::text[] IS NULL OR line = ANY(:lines::text[]));
