/** Types generated for queries found in "src/modules/feed/modules/gtfs/queries/list-line-traces.sql" */
import { PreparedQuery } from "@pgtyped/runtime"

export type Json =
  null | boolean | number | string | Json[] | { [key: string]: Json }

export type stringArray = string[]

/** 'ListLineTraces' parameters type */
export interface IListLineTracesParams {
  feedCode: string
  lines?: stringArray | null | void
}

/** 'ListLineTraces' return type */
export interface IListLineTracesResult {
  coordinates: Json
  direction: string | null
  line: string
}

/** 'ListLineTraces' query type */
export interface IListLineTracesQuery {
  params: IListLineTracesParams
  result: IListLineTracesResult
}

const listLineTracesIR: any = {
  usedParamSet: { feedCode: true, lines: true },
  params: [
    {
      name: "feedCode",
      required: true,
      transform: { type: "scalar" },
      locs: [{ a: 145, b: 154 }],
    },
    {
      name: "lines",
      required: false,
      transform: { type: "scalar" },
      locs: [
        { a: 163, b: 168 },
        { a: 200, b: 205 },
      ],
    },
  ],
  statement:
    "-- The traces of the given lines (by public name), or of every line\nSELECT\n  line,\n  direction,\n  coordinates\nFROM line_traces\nWHERE feed_code = :feedCode!\n  AND (:lines::text[] IS NULL OR line = ANY(:lines::text[]))",
}

/**
 * Query generated from SQL:
 * ```
 * -- The traces of the given lines (by public name), or of every line
 * SELECT
 *   line,
 *   direction,
 *   coordinates
 * FROM line_traces
 * WHERE feed_code = :feedCode!
 *   AND (:lines::text[] IS NULL OR line = ANY(:lines::text[]))
 * ```
 */
export const listLineTraces = new PreparedQuery<
  IListLineTracesParams,
  IListLineTracesResult
>(listLineTracesIR)
