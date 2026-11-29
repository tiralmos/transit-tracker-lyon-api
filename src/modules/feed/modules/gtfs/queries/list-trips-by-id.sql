/* @name ListTripsById */
SELECT
  trip_id AS "trip_id!",
  route_id,
  direction_id,
  trip_headsign
FROM "trips" trips
WHERE trip_id = ANY(:tripIds!::text[]);
