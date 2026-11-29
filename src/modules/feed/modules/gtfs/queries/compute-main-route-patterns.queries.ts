/** Types generated for queries found in "src/modules/feed/modules/gtfs/queries/compute-main-route-patterns.sql" */
import { PreparedQuery } from "@pgtyped/runtime"

export type stringArray = string[]

/** 'ComputeMainRoutePatterns' parameters type */
export type IComputeMainRoutePatternsParams = void

/** 'ComputeMainRoutePatterns' return type */
export interface IComputeMainRoutePatternsResult {
  direction_id: number | null
  route_id: string | null
  shape_id: string | null
  stop_ids: stringArray | null
}

/** 'ComputeMainRoutePatterns' query type */
export interface IComputeMainRoutePatternsQuery {
  params: IComputeMainRoutePatternsParams
  result: IComputeMainRoutePatternsResult
}

const computeMainRoutePatternsIR: any = {
  usedParamSet: {},
  params: [],
  statement:
    '-- Same as ListMainRoutePatterns, worked out from stop_times (slow: for feeds\n-- imported before route_patterns existed)\nWITH trip_stops AS (\n  SELECT\n    trips.route_id,\n    trips.direction_id,\n    trips.shape_id,\n    ARRAY_AGG(stop_times.stop_id ORDER BY stop_times.stop_sequence) AS stop_ids\n  FROM "trips" trips\n  INNER JOIN "stop_times" stop_times ON stop_times.trip_id = trips.trip_id\n  GROUP BY trips.trip_id, trips.route_id, trips.direction_id, trips.shape_id\n),\ncounted AS (\n  SELECT\n    route_id,\n    direction_id,\n    stop_ids,\n    COUNT(*) AS trip_count,\n    MODE() WITHIN GROUP (ORDER BY shape_id) AS shape_id\n  FROM trip_stops\n  GROUP BY route_id, direction_id, stop_ids\n)\nSELECT DISTINCT ON (route_id, direction_id)\n  route_id,\n  direction_id,\n  stop_ids,\n  shape_id\nFROM counted\nORDER BY route_id, direction_id, trip_count DESC',
}

/**
 * Query generated from SQL:
 * ```
 * -- Same as ListMainRoutePatterns, worked out from stop_times (slow: for feeds
 * -- imported before route_patterns existed)
 * WITH trip_stops AS (
 *   SELECT
 *     trips.route_id,
 *     trips.direction_id,
 *     trips.shape_id,
 *     ARRAY_AGG(stop_times.stop_id ORDER BY stop_times.stop_sequence) AS stop_ids
 *   FROM "trips" trips
 *   INNER JOIN "stop_times" stop_times ON stop_times.trip_id = trips.trip_id
 *   GROUP BY trips.trip_id, trips.route_id, trips.direction_id, trips.shape_id
 * ),
 * counted AS (
 *   SELECT
 *     route_id,
 *     direction_id,
 *     stop_ids,
 *     COUNT(*) AS trip_count,
 *     MODE() WITHIN GROUP (ORDER BY shape_id) AS shape_id
 *   FROM trip_stops
 *   GROUP BY route_id, direction_id, stop_ids
 * )
 * SELECT DISTINCT ON (route_id, direction_id)
 *   route_id,
 *   direction_id,
 *   stop_ids,
 *   shape_id
 * FROM counted
 * ORDER BY route_id, direction_id, trip_count DESC
 * ```
 */
export const computeMainRoutePatterns = new PreparedQuery<
  IComputeMainRoutePatternsParams,
  IComputeMainRoutePatternsResult
>(computeMainRoutePatternsIR)
