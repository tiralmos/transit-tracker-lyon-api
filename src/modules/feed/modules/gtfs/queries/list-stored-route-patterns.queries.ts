/** Types generated for queries found in "src/modules/feed/modules/gtfs/queries/list-stored-route-patterns.sql" */
import { PreparedQuery } from "@pgtyped/runtime"

export type stringArray = string[]

/** 'ListStoredRoutePatterns' parameters type */
export interface IListStoredRoutePatternsParams {
  routeId: string
}

/** 'ListStoredRoutePatterns' return type */
export interface IListStoredRoutePatternsResult {
  direction_id: number | null
  headsign: string | null
  shape_id: string | null
  stop_ids: stringArray
  trip_count: number
}

/** 'ListStoredRoutePatterns' query type */
export interface IListStoredRoutePatternsQuery {
  params: IListStoredRoutePatternsParams
  result: IListStoredRoutePatternsResult
}

const listStoredRoutePatternsIR: any = {
  usedParamSet: { routeId: true },
  params: [
    {
      name: "routeId",
      required: true,
      transform: { type: "scalar" },
      locs: [{ a: 182, b: 190 }],
    },
  ],
  statement:
    '-- The route\'s stop sequences as stored at import (see route_patterns)\nSELECT\n  direction_id,\n  stop_ids,\n  trip_count,\n  shape_id,\n  headsign\nFROM "route_patterns"\nWHERE route_id = :routeId!\nORDER BY direction_id NULLS LAST, trip_count DESC',
}

/**
 * Query generated from SQL:
 * ```
 * -- The route's stop sequences as stored at import (see route_patterns)
 * SELECT
 *   direction_id,
 *   stop_ids,
 *   trip_count,
 *   shape_id,
 *   headsign
 * FROM "route_patterns"
 * WHERE route_id = :routeId!
 * ORDER BY direction_id NULLS LAST, trip_count DESC
 * ```
 */
export const listStoredRoutePatterns = new PreparedQuery<
  IListStoredRoutePatternsParams,
  IListStoredRoutePatternsResult
>(listStoredRoutePatternsIR)
