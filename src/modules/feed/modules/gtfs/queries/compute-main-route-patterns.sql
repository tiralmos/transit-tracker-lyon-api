/* @name ComputeMainRoutePatterns */
-- Same as ListMainRoutePatterns, worked out from stop_times (slow: for feeds
-- imported before route_patterns existed)
WITH trip_stops AS (
  SELECT
    trips.route_id,
    trips.direction_id,
    trips.shape_id,
    ARRAY_AGG(stop_times.stop_id ORDER BY stop_times.stop_sequence) AS stop_ids
  FROM "trips" trips
  INNER JOIN "stop_times" stop_times ON stop_times.trip_id = trips.trip_id
  GROUP BY trips.trip_id, trips.route_id, trips.direction_id, trips.shape_id
),
counted AS (
  SELECT
    route_id,
    direction_id,
    stop_ids,
    COUNT(*) AS trip_count,
    MODE() WITHIN GROUP (ORDER BY shape_id) AS shape_id
  FROM trip_stops
  GROUP BY route_id, direction_id, stop_ids
)
SELECT DISTINCT ON (route_id, direction_id)
  route_id,
  direction_id,
  stop_ids,
  shape_id
FROM counted
ORDER BY route_id, direction_id, trip_count DESC;
