/** Types generated for queries found in "src/modules/feed/modules/gtfs/queries/list-shapes.sql" */
import { PreparedQuery } from "@pgtyped/runtime"

export type stringArray = string[]

/** 'ListShapes' parameters type */
export interface IListShapesParams {
  shapeIds: stringArray
}

/** 'ListShapes' return type */
export interface IListShapesResult {
  shape_id: string
  shape_pt_lat: number
  shape_pt_lon: number
}

/** 'ListShapes' query type */
export interface IListShapesQuery {
  params: IListShapesParams
  result: IListShapesResult
}

const listShapesIR: any = {
  usedParamSet: { shapeIds: true },
  params: [
    {
      name: "shapeIds",
      required: true,
      transform: { type: "scalar" },
      locs: [{ a: 145, b: 154 }],
    },
  ],
  statement:
    'SELECT\n  shape_id AS "shape_id!",\n  shape_pt_lat AS "shape_pt_lat!",\n  shape_pt_lon AS "shape_pt_lon!"\nFROM "shapes" shapes\nWHERE shape_id = ANY(:shapeIds!::text[])\n  AND shape_pt_lat IS NOT NULL\n  AND shape_pt_lon IS NOT NULL\nORDER BY shape_id, shape_pt_sequence',
}

/**
 * Query generated from SQL:
 * ```
 * SELECT
 *   shape_id AS "shape_id!",
 *   shape_pt_lat AS "shape_pt_lat!",
 *   shape_pt_lon AS "shape_pt_lon!"
 * FROM "shapes" shapes
 * WHERE shape_id = ANY(:shapeIds!::text[])
 *   AND shape_pt_lat IS NOT NULL
 *   AND shape_pt_lon IS NOT NULL
 * ORDER BY shape_id, shape_pt_sequence
 * ```
 */
export const listShapes = new PreparedQuery<
  IListShapesParams,
  IListShapesResult
>(listShapesIR)
