/** Types generated for queries found in "src/modules/feed/modules/gtfs/queries/get-route.sql" */
import { PreparedQuery } from "@pgtyped/runtime"

/** 'GetRoute' parameters type */
export interface IGetRouteParams {
  routeId: string
}

/** 'GetRoute' return type */
export interface IGetRouteResult {
  route_color: string | null
  route_id: string
  route_long_name: string | null
  route_short_name: string | null
  route_sort_order: number | null
  route_text_color: string | null
  route_type: number | null
}

/** 'GetRoute' query type */
export interface IGetRouteQuery {
  params: IGetRouteParams
  result: IGetRouteResult
}

const getRouteIR: any = {
  usedParamSet: { routeId: true },
  params: [
    {
      name: "routeId",
      required: true,
      transform: { type: "scalar" },
      locs: [{ a: 220, b: 228 }],
    },
  ],
  statement:
    'SELECT\n  routes.route_id,\n  routes.route_short_name,\n  routes.route_long_name,\n  routes.route_color,\n  routes.route_text_color,\n  routes.route_type,\n  routes.route_sort_order\nFROM "routes" routes\nWHERE routes.route_id = :routeId!',
}

/**
 * Query generated from SQL:
 * ```
 * SELECT
 *   routes.route_id,
 *   routes.route_short_name,
 *   routes.route_long_name,
 *   routes.route_color,
 *   routes.route_text_color,
 *   routes.route_type,
 *   routes.route_sort_order
 * FROM "routes" routes
 * WHERE routes.route_id = :routeId!
 * ```
 */
export const getRoute = new PreparedQuery<IGetRouteParams, IGetRouteResult>(
  getRouteIR,
)
