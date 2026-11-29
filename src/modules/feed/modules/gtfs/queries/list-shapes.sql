/* @name ListShapes */
SELECT
  shape_id AS "shape_id!",
  shape_pt_lat AS "shape_pt_lat!",
  shape_pt_lon AS "shape_pt_lon!"
FROM "shapes" shapes
WHERE shape_id = ANY(:shapeIds!::text[])
  AND shape_pt_lat IS NOT NULL
  AND shape_pt_lon IS NOT NULL
ORDER BY shape_id, shape_pt_sequence;
