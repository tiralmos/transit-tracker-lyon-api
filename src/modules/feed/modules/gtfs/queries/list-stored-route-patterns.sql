/* @name ListStoredRoutePatterns */
-- The route's stop sequences as stored at import (see route_patterns)
SELECT
  direction_id,
  stop_ids,
  trip_count,
  shape_id,
  headsign
FROM "route_patterns"
WHERE route_id = :routeId!
ORDER BY direction_id NULLS LAST, trip_count DESC;
