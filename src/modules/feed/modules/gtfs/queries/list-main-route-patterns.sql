/* @name ListMainRoutePatterns */
-- The most frequent stop sequence of every route in each direction, as
-- stored at import (see route_patterns)
SELECT DISTINCT ON (route_id, direction_id)
  route_id,
  direction_id,
  stop_ids,
  shape_id
FROM "route_patterns"
ORDER BY route_id, direction_id, trip_count DESC;
