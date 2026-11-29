/** Types generated for queries found in "src/modules/feed/modules/gtfs/queries/list-stops-by-id.sql" */
import { PreparedQuery } from "@pgtyped/runtime"

export type stringArray = string[]

/** 'ListStopsById' parameters type */
export interface IListStopsByIdParams {
  stopIds: stringArray
}

/** 'ListStopsById' return type */
export interface IListStopsByIdResult {
  stop_code: string | null
  stop_id: string
  stop_lat: number | null
  stop_lon: number | null
  stop_name: string | null
}

/** 'ListStopsById' query type */
export interface IListStopsByIdQuery {
  params: IListStopsByIdParams
  result: IListStopsByIdResult
}

const listStopsByIdIR: any = {
  usedParamSet: { stopIds: true },
  params: [
    {
      name: "stopIds",
      required: true,
      transform: { type: "scalar" },
      locs: [{ a: 106, b: 114 }],
    },
  ],
  statement:
    'SELECT\n  stop_id,\n  stop_name,\n  stop_code,\n  stop_lat,\n  stop_lon\nFROM "stops" stops\nWHERE stop_id = ANY(:stopIds!::text[])',
}

/**
 * Query generated from SQL:
 * ```
 * SELECT
 *   stop_id,
 *   stop_name,
 *   stop_code,
 *   stop_lat,
 *   stop_lon
 * FROM "stops" stops
 * WHERE stop_id = ANY(:stopIds!::text[])
 * ```
 */
export const listStopsById = new PreparedQuery<
  IListStopsByIdParams,
  IListStopsByIdResult
>(listStopsByIdIR)
