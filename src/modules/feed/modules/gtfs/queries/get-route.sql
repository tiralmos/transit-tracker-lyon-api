/* @name GetRoute */
SELECT
  routes.route_id,
  routes.route_short_name,
  routes.route_long_name,
  routes.route_color,
  routes.route_text_color,
  routes.route_type,
  routes.route_sort_order
FROM "routes" routes
WHERE routes.route_id = :routeId!;
