/** Types generated for queries found in "src/modules/feed/modules/gtfs/queries/list-route-patterns.sql" */
import { PreparedQuery } from "@pgtyped/runtime"

export type stringArray = string[]

/** 'ListRoutePatterns' parameters type */
export interface IListRoutePatternsParams {
  routeId: string
}

/** 'ListRoutePatterns' return type */
export interface IListRoutePatternsResult {
  direction_id: number | null
  headsign: string | null
  shape_id: string | null
  stop_ids: stringArray | null
  trip_count: number
}

/** 'ListRoutePatterns' query type */
export interface IListRoutePatternsQuery {
  params: IListRoutePatternsParams
  result: IListRoutePatternsResult
}

const listRoutePatternsIR: any = {
  usedParamSet: { routeId: true },
  params: [
    {
      name: "routeId",
      required: true,
      transform: { type: "scalar" },
      locs: [{ a: 425, b: 433 }],
    },
  ],
  statement:
    '-- Each distinct stop sequence the route\'s trips follow, per direction, with\n-- how many trips follow it.\nWITH trip_stops AS (\n  SELECT\n    trips.trip_id,\n    trips.direction_id,\n    trips.trip_headsign,\n    trips.shape_id,\n    ARRAY_AGG(stop_times.stop_id ORDER BY stop_times.stop_sequence) AS stop_ids\n  FROM "trips" trips\n  INNER JOIN "stop_times" stop_times ON stop_times.trip_id = trips.trip_id\n  WHERE trips.route_id = :routeId!\n  GROUP BY trips.trip_id, trips.direction_id, trips.trip_headsign, trips.shape_id\n)\nSELECT\n  direction_id,\n  stop_ids,\n  COUNT(*)::integer AS "trip_count!",\n  MODE() WITHIN GROUP (ORDER BY shape_id) AS shape_id,\n  MODE() WITHIN GROUP (ORDER BY trip_headsign) AS headsign\nFROM trip_stops\nGROUP BY direction_id, stop_ids\nORDER BY direction_id NULLS LAST, COUNT(*) DESC',
}

/**
 * Query generated from SQL:
 * ```
 * -- Each distinct stop sequence the route's trips follow, per direction, with
 * -- how many trips follow it.
 * WITH trip_stops AS (
 *   SELECT
 *     trips.trip_id,
 *     trips.direction_id,
 *     trips.trip_headsign,
 *     trips.shape_id,
 *     ARRAY_AGG(stop_times.stop_id ORDER BY stop_times.stop_sequence) AS stop_ids
 *   FROM "trips" trips
 *   INNER JOIN "stop_times" stop_times ON stop_times.trip_id = trips.trip_id
 *   WHERE trips.route_id = :routeId!
 *   GROUP BY trips.trip_id, trips.direction_id, trips.trip_headsign, trips.shape_id
 * )
 * SELECT
 *   direction_id,
 *   stop_ids,
 *   COUNT(*)::integer AS "trip_count!",
 *   MODE() WITHIN GROUP (ORDER BY shape_id) AS shape_id,
 *   MODE() WITHIN GROUP (ORDER BY trip_headsign) AS headsign
 * FROM trip_stops
 * GROUP BY direction_id, stop_ids
 * ORDER BY direction_id NULLS LAST, COUNT(*) DESC
 * ```
 */
export const listRoutePatterns = new PreparedQuery<
  IListRoutePatternsParams,
  IListRoutePatternsResult
>(listRoutePatternsIR)
