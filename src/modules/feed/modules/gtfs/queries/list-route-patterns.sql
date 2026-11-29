/* @name ListRoutePatterns */
-- Each distinct stop sequence the route's trips follow, per direction, with
-- how many trips follow it.
WITH trip_stops AS (
  SELECT
    trips.trip_id,
    trips.direction_id,
    trips.trip_headsign,
    trips.shape_id,
    ARRAY_AGG(stop_times.stop_id ORDER BY stop_times.stop_sequence) AS stop_ids
  FROM "trips" trips
  INNER JOIN "stop_times" stop_times ON stop_times.trip_id = trips.trip_id
  WHERE trips.route_id = :routeId!
  GROUP BY trips.trip_id, trips.direction_id, trips.trip_headsign, trips.shape_id
)
SELECT
  direction_id,
  stop_ids,
  COUNT(*)::integer AS "trip_count!",
  MODE() WITHIN GROUP (ORDER BY shape_id) AS shape_id,
  MODE() WITHIN GROUP (ORDER BY trip_headsign) AS headsign
FROM trip_stops
GROUP BY direction_id, stop_ids
ORDER BY direction_id NULLS LAST, COUNT(*) DESC;
