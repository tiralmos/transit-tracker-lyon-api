import { z } from "zod"

export const FetchConfigSchema = z.strictObject({
  url: z.string(),
  headers: z.record(z.string()).optional(),
})

export const FetchConfigOrUrlSchema = z.union([
  FetchConfigSchema,
  z.string().transform((url) => ({ url, headers: {} })),
])

export const RouteIdFilteredFetchConfigSchema = FetchConfigSchema.extend({
  routeIds: z.array(z.string()).optional(),
})

/**
 * Where to get the path each line takes in the streets, for feeds without
 * shapes.txt. Only Grand Lyon's WFS (TCL line traces) is supported.
 */
export const LineTracesConfigSchema = z.strictObject({
  format: z.literal("grandlyon-wfs").default("grandlyon-wfs"),
  /** WFS endpoint, e.g. https://data.grandlyon.com/geoserver/sytral/ows */
  url: z.string(),
  /**
   * Sent only if the service refuses the request without them (the TCL
   * traces are open data, but a wrong password would be refused even there).
   */
  headers: z.record(z.string()).optional(),
  /**
   * Layer names. By default, every "tcl_sytral.tclligne*" layer the service
   * lists (metro, funicular, tram, bus, Navigone), in its latest version.
   */
  layers: z.array(z.string()).optional(),
})

export const GtfsConfigSchema = z.strictObject({
  quirks: z
    .object({
      fuzzyMatchTripUpdates: z.boolean().optional(),
    })
    .optional(),
  static: FetchConfigOrUrlSchema,
  rtTripUpdates: z
    .union([FetchConfigOrUrlSchema, z.array(RouteIdFilteredFetchConfigSchema)])
    .optional(),
  /** GTFS-RT service alerts (disruptions), shown on displays that ask for them */
  rtServiceAlerts: FetchConfigOrUrlSchema.optional(),
  /** GTFS-RT vehicle positions, for showing a line's vehicles on a map */
  rtVehiclePositions: FetchConfigOrUrlSchema.optional(),
  /** Paths of the lines in the streets, for drawing them on a map */
  lineTraces: LineTracesConfigSchema.optional(),
})

export type FetchConfig = z.infer<typeof FetchConfigSchema>
export type GtfsConfig = z.infer<typeof GtfsConfigSchema>
export type LineTracesConfig = z.infer<typeof LineTracesConfigSchema>
