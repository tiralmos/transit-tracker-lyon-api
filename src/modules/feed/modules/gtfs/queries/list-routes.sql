/* @name ListRoutes */
SELECT
  routes.route_id,
  routes.route_short_name,
  routes.route_long_name,
  routes.route_color,
  routes.route_text_color,
  routes.route_type,
  routes.route_sort_order
FROM "routes" routes
WHERE EXISTS (
  -- leave out lines that have no trips in this feed
  SELECT 1 FROM "trips" trips
  WHERE trips.route_id = routes.route_id
);
