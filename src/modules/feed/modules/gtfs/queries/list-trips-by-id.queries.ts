/** Types generated for queries found in "src/modules/feed/modules/gtfs/queries/list-trips-by-id.sql" */
import { PreparedQuery } from "@pgtyped/runtime"

export type stringArray = string[]

/** 'ListTripsById' parameters type */
export interface IListTripsByIdParams {
  tripIds: stringArray
}

/** 'ListTripsById' return type */
export interface IListTripsByIdResult {
  direction_id: number | null
  route_id: string | null
  trip_headsign: string | null
  trip_id: string
}

/** 'ListTripsById' query type */
export interface IListTripsByIdQuery {
  params: IListTripsByIdParams
  result: IListTripsByIdResult
}

const listTripsByIdIR: any = {
  usedParamSet: { tripIds: true },
  params: [
    {
      name: "tripIds",
      required: true,
      transform: { type: "scalar" },
      locs: [{ a: 115, b: 123 }],
    },
  ],
  statement:
    'SELECT\n  trip_id AS "trip_id!",\n  route_id,\n  direction_id,\n  trip_headsign\nFROM "trips" trips\nWHERE trip_id = ANY(:tripIds!::text[])',
}

/**
 * Query generated from SQL:
 * ```
 * SELECT
 *   trip_id AS "trip_id!",
 *   route_id,
 *   direction_id,
 *   trip_headsign
 * FROM "trips" trips
 * WHERE trip_id = ANY(:tripIds!::text[])
 * ```
 */
export const listTripsById = new PreparedQuery<
  IListTripsByIdParams,
  IListTripsByIdResult
>(listTripsByIdIR)
