/** Types generated for queries found in "src/modules/feed/modules/gtfs/queries/list-main-route-patterns.sql" */
import { PreparedQuery } from "@pgtyped/runtime"

export type stringArray = string[]

/** 'ListMainRoutePatterns' parameters type */
export type IListMainRoutePatternsParams = void

/** 'ListMainRoutePatterns' return type */
export interface IListMainRoutePatternsResult {
  direction_id: number | null
  route_id: string
  shape_id: string | null
  stop_ids: stringArray
}

/** 'ListMainRoutePatterns' query type */
export interface IListMainRoutePatternsQuery {
  params: IListMainRoutePatternsParams
  result: IListMainRoutePatternsResult
}

const listMainRoutePatternsIR: any = {
  usedParamSet: {},
  params: [],
  statement:
    '-- The most frequent stop sequence of every route in each direction, as\n-- stored at import (see route_patterns)\nSELECT DISTINCT ON (route_id, direction_id)\n  route_id,\n  direction_id,\n  stop_ids,\n  shape_id\nFROM "route_patterns"\nORDER BY route_id, direction_id, trip_count DESC',
}

/**
 * Query generated from SQL:
 * ```
 * -- The most frequent stop sequence of every route in each direction, as
 * -- stored at import (see route_patterns)
 * SELECT DISTINCT ON (route_id, direction_id)
 *   route_id,
 *   direction_id,
 *   stop_ids,
 *   shape_id
 * FROM "route_patterns"
 * ORDER BY route_id, direction_id, trip_count DESC
 * ```
 */
export const listMainRoutePatterns = new PreparedQuery<
  IListMainRoutePatternsParams,
  IListMainRoutePatternsResult
>(listMainRoutePatternsIR)
