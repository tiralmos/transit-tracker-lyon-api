/** Types generated for queries found in "src/modules/feed/modules/gtfs/queries/list-routes.sql" */
import { PreparedQuery } from "@pgtyped/runtime"

/** 'ListRoutes' parameters type */
export type IListRoutesParams = void

/** 'ListRoutes' return type */
export interface IListRoutesResult {
  route_color: string | null
  route_id: string
  route_long_name: string | null
  route_short_name: string | null
  route_sort_order: number | null
  route_text_color: string | null
  route_type: number | null
}

/** 'ListRoutes' query type */
export interface IListRoutesQuery {
  params: IListRoutesParams
  result: IListRoutesResult
}

const listRoutesIR: any = {
  usedParamSet: {},
  params: [],
  statement:
    'SELECT\n  routes.route_id,\n  routes.route_short_name,\n  routes.route_long_name,\n  routes.route_color,\n  routes.route_text_color,\n  routes.route_type,\n  routes.route_sort_order\nFROM "routes" routes\nWHERE EXISTS (\n  -- leave out lines that have no trips in this feed\n  SELECT 1 FROM "trips" trips\n  WHERE trips.route_id = routes.route_id\n)',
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
 * WHERE EXISTS (
 *   -- leave out lines that have no trips in this feed
 *   SELECT 1 FROM "trips" trips
 *   WHERE trips.route_id = routes.route_id
 * )
 * ```
 */
export const listRoutes = new PreparedQuery<
  IListRoutesParams,
  IListRoutesResult
>(listRoutesIR)
