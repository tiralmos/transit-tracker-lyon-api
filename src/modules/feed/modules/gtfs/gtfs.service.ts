import { Inject } from "@nestjs/common"
import { BBox } from "geojson"
import { transit_realtime as GtfsRt } from "gtfs-realtime-bindings"
import ms from "ms"
import { PinoLogger } from "nestjs-pino"
import { DateTimeService } from "src/modules/datetime/datetime.service"
import type {
  FeedContext,
  FeedProvider,
  NetworkLine,
  NetworkMap,
  NetworkPath,
  RouteAtStop,
  RouteMap,
  RouteSummary,
  ServiceAlert,
  Stop,
  StopRoute,
  SyncOptions,
  TripStop,
  Vehicle,
} from "src/modules/feed/interfaces/feed-provider.interface"
import { DeepReadonly } from "ts-essentials"
import { RegisterFeedProvider } from "../../decorators/feed-provider.decorator"
import { FEED_CONTEXT } from "../../feed-context"
import { RouteNotFoundError, StopNotFoundError } from "../../feed.errors"
import { FeedCacheService } from "../feed-cache/feed-cache.service"
import { GtfsConfigSchema, type GtfsConfig } from "./config"
import { GtfsDbService } from "./gtfs-db.service"
import { GtfsMetricsService } from "./gtfs-metrics.service"
import { GtfsRealtimeService } from "./gtfs-realtime.service"
import { FeedNeverSyncedError } from "./gtfs.errors"
import { fitStopsToTraces, type LonLat } from "./line-traces"
import { computeMainRoutePatterns } from "./queries/compute-main-route-patterns.queries"
import { getFeedInfo } from "./queries/get-feed-info.queries"
import { getRoute } from "./queries/get-route.queries"
import { getStopBounds } from "./queries/get-stop-bounds.queries"
import { getStop } from "./queries/get-stop.queries"
import { listLineTraces } from "./queries/list-line-traces.queries"
import { listMainRoutePatterns } from "./queries/list-main-route-patterns.queries"
import { listRoutePatterns } from "./queries/list-route-patterns.queries"
import { listRoutesForStop } from "./queries/list-routes-for-stop.queries"
import { listRoutes } from "./queries/list-routes.queries"
import {
  getScheduleForRouteAtStop,
  IGetScheduleForRouteAtStopResult,
} from "./queries/list-schedule-for-route.queries"
import { listShapes } from "./queries/list-shapes.queries"
import { listStopsById } from "./queries/list-stops-by-id.queries"
import { listStopsInArea } from "./queries/list-stops-in-area.queries"
import { listStops } from "./queries/list-stops.queries"
import { listStoredRoutePatterns } from "./queries/list-stored-route-patterns.queries"
import { listTripsById } from "./queries/list-trips-by-id.queries"
import {
  buildPatterns,
  buildShapes,
  normalizeColor,
  routeName,
  toRouteSummary,
} from "./route-map"
import { selectServiceAlerts } from "./service-alerts"
import { GtfsSyncService } from "./sync/gtfs-sync.service"
import { getImportMetadata } from "./sync/queries/get-import-metadata.queries"
import { selectVehicles, vehicleTripIds } from "./vehicles"

const TripScheduleRelationship = GtfsRt.TripDescriptor.ScheduleRelationship

const StopTimeScheduleRelationship =
  GtfsRt.TripUpdate.StopTimeUpdate.ScheduleRelationship

type ITripUpdate = GtfsRt.ITripUpdate

@RegisterFeedProvider("gtfs")
export class GtfsService implements FeedProvider {
  private feedCode: string
  private config: GtfsConfig

  constructor(
    @Inject(FEED_CONTEXT) { feedCode, config }: FeedContext<GtfsConfig>,
    private readonly cache: FeedCacheService,
    private readonly db: GtfsDbService,
    private readonly syncService: GtfsSyncService,
    private readonly realtimeService: GtfsRealtimeService,
    private readonly metricsService: GtfsMetricsService,
    private readonly dateTime: DateTimeService,
    private readonly logger: PinoLogger,
  ) {
    this.feedCode = feedCode
    this.config = config
    this.logger.setContext(`${GtfsService.name}[${feedCode}]`)
    this.metricsService.activate()
  }

  async getServiceAlerts(routeIds: string[] | null): Promise<ServiceAlert[]> {
    const entities = await this.realtimeService.getServiceAlertEntities()
    return selectServiceAlerts(
      entities as GtfsRt.IFeedEntity[],
      routeIds,
      new Date(),
    )
  }

  async getVehicles(routeId: string): Promise<Vehicle[]> {
    const [route] = await getRoute.run({ routeId }, this.db)
    if (!route) {
      throw new RouteNotFoundError(routeId)
    }

    // Every line's vehicles come from one feed: look its trips up once per
    // refresh, whichever line is asked for
    const { entities, trips } = await this.cache.cached(
      "vehiclePositions",
      async () => {
        const entities =
          (await this.realtimeService.getVehiclePositionEntities()) as GtfsRt.IFeedEntity[]
        const tripIds = vehicleTripIds(entities)
        const rows =
          tripIds.length > 0
            ? await listTripsById.run({ tripIds }, this.db)
            : []
        return {
          value: {
            entities,
            trips: Object.fromEntries(rows.map((row) => [row.trip_id, row])),
          },
          ttl: ms("10s"),
        }
      },
    )

    return selectVehicles(
      entities as GtfsRt.IFeedEntity[],
      routeId,
      new Map(Object.entries(trips)),
      this.dateTime.now(),
    )
  }

  static validateConfig(config: any): GtfsConfig {
    return GtfsConfigSchema.parse(config)
  }

  async healthCheck(): Promise<void> {
    const result = await this.syncService.hasEverSynced()
    if (!result) {
      throw new FeedNeverSyncedError(this.feedCode)
    }
  }

  async getAgencyBounds(): Promise<DeepReadonly<BBox>> {
    return this.cache.cached(
      "agencyBounds",
      async () => {
        const [stopBounds] = await getStopBounds.run(undefined, this.db)

        return [
          stopBounds.min_lon,
          stopBounds.min_lat,
          stopBounds.max_lon,
          stopBounds.max_lat,
        ] as [number, number, number, number]
      },
      ms("24h"),
    )
  }

  async sync(opts?: SyncOptions): Promise<void> {
    await this.syncService.import(opts)
  }

  async getLastSync(): Promise<Date | null> {
    const importedAt = await this.cache.cached(
      "lastSync",
      async () => {
        const [metadata] = await getImportMetadata.run(
          {
            feedCode: this.feedCode,
          },
          this.db,
        )

        if (!metadata) {
          return null
        }

        return metadata.imported_at
      },
      ms("5m"),
    )

    if (!importedAt) {
      return null
    }

    return new Date(importedAt)
  }

  async getMetadata(): Promise<Record<string, any>> {
    return this.cache.cached(
      "feedInfo",
      async () => {
        const [metadata] = await getFeedInfo.run(undefined, this.db)

        return {
          feedPublisherName: metadata?.feed_publisher_name,
          feedPublisherUrl: metadata?.feed_publisher_url,
          feedLang: metadata?.feed_lang,
          feedStartDate: metadata?.feed_start_date,
          feedEndDate: metadata?.feed_end_date,
          feedVersion: metadata?.feed_version,
          supportsGtfsRealtime: !!this.config.rtTripUpdates,
        }
      },
      ms("5m"),
    )
  }

  private removeFromStart(str: string, substrs: string[]): string {
    for (const substr of substrs) {
      if (str.startsWith(substr)) {
        return str.slice(substr.length).trim()
      }
    }

    return str
  }

  private removeRouteNameFromHeadsign(
    routeShortName: string | null,
    headsign: string,
  ): string {
    if (!routeShortName) {
      return headsign.trim()
    }

    if (!headsign) {
      return ""
    }

    return this.removeFromStart(headsign.trim(), [
      `${routeShortName} `,
      `${routeShortName} - `,
      `${routeShortName}: `,
    ])
  }

  async getScheduleForRouteAtStop(
    routeId: string,
    stopId: string,
    dayOffset: number,
  ): Promise<ReadonlyArray<DeepReadonly<IGetScheduleForRouteAtStopResult>>> {
    const now = this.dateTime.now().getTime()

    const dateKey = new Date(now)
    dateKey.setDate(dateKey.getDate() + dayOffset)
    dateKey.setHours(12 % (dateKey.getHours() + 1), 0, 0, 0)

    const cacheKey = `schedule-${routeId}-${stopId}-${dateKey.getTime()}`
    return this.cache.cached(
      cacheKey,
      async () => {
        const interval = `${dayOffset} days`
        const result = await getScheduleForRouteAtStop.run(
          {
            nowUnixTime: this.dateTime.now().getTime() / 1000,
            routeId,
            stopId,
            offset: interval,
          },
          this.db,
        )

        return result
      },
      ms("12h"),
    )
  }

  async listStops(): Promise<ReadonlyArray<DeepReadonly<Stop>>> {
    return this.cache.cached(
      "stops",
      async () => {
        const stops = await listStops.run(undefined, this.db)

        return stops.map((stop) => ({
          stopId: stop.stop_id,
          stopCode: stop.stop_code,
          name: stop.stop_name ?? "Unnamed Stop",
          lat: stop.stop_lat!,
          lon: stop.stop_lon!,
        }))
      },
      ms("24h"),
    )
  }

  async getStopsInArea(
    bbox: [number, number, number, number],
  ): Promise<Stop[]> {
    const stops = await listStopsInArea.run(
      {
        minLon: bbox[0],
        minLat: bbox[1],
        maxLon: bbox[2],
        maxLat: bbox[3],
      },
      this.db,
    )

    return stops.map((stop) => ({
      stopId: stop.stop_id,
      stopCode: stop.stop_code,
      name: stop.stop_name ?? "Unnamed Stop",
      lat: stop.stop_lat!,
      lon: stop.stop_lon!,
    }))
  }

  async getStop(stopId: string): Promise<Stop> {
    return this.cache.cached(
      `stop-${stopId}`,
      async () => {
        const [stop] = await getStop.run({ stopId }, this.db)
        if (!stop) {
          throw new StopNotFoundError(stopId)
        }

        return {
          stopId: stop.stop_id,
          stopCode: stop.stop_code,
          name: stop.stop_name ?? "Unnamed Stop",
          lat: stop.stop_lat ?? 0,
          lon: stop.stop_lon ?? 0,
        }
      },
      ms("24h"),
    )
  }

  async getRoutesForStop(
    stopId: string,
  ): Promise<ReadonlyArray<DeepReadonly<StopRoute>>> {
    return this.cache.cached(
      `routesForStop-${stopId}`,
      async () => {
        const routes = await listRoutesForStop.run(
          {
            stopId,
          },
          this.db,
        )

        return routes.map<StopRoute>((route) => ({
          routeId: route.route_id,
          color: normalizeColor(route.route_color),
          textColor: normalizeColor(route.route_text_color),
          type: route.route_type ?? null,
          name: routeName(route.route_short_name, route.route_long_name),
          headsigns: (route.headsigns as string[])
            .filter((headsign) => headsign && headsign.trim() !== "")
            .map((headsign) =>
              this.removeRouteNameFromHeadsign(
                route.route_short_name,
                headsign,
              ),
            ),
        }))
      },
      ms("24h"),
    )
  }

  async listRoutes(): Promise<ReadonlyArray<DeepReadonly<RouteSummary>>> {
    return this.cache.cached(
      "routes",
      async () => {
        const routes = await listRoutes.run(undefined, this.db)
        return routes.map(toRouteSummary)
      },
      ms("24h"),
    )
  }

  async getRouteMap(routeId: string): Promise<DeepReadonly<RouteMap>> {
    return this.cache.cached(
      `routeMap-${routeId}`,
      async () => {
        const [route] = await getRoute.run({ routeId }, this.db)
        if (!route) {
          throw new RouteNotFoundError(routeId)
        }

        let patternRows: {
          direction_id: number | null
          stop_ids: string[] | null
          trip_count: number
          shape_id: string | null
          headsign: string | null
        }[] = await listStoredRoutePatterns.run({ routeId }, this.db)
        if (patternRows.length === 0) {
          // Imported before route_patterns existed (or being imported now)
          patternRows = await listRoutePatterns.run({ routeId }, this.db)
        }

        const shapeIds = Array.from(
          new Set(
            patternRows.flatMap((row) => (row.shape_id ? [row.shape_id] : [])),
          ),
        )
        const shapes = buildShapes(
          shapeIds.length > 0
            ? await listShapes.run({ shapeIds }, this.db)
            : [],
        )

        const patterns = buildPatterns(
          patternRows.map((row) => ({
            ...row,
            stop_ids: row.stop_ids as string[] | null,
          })),
          shapes,
          (headsign) =>
            this.removeRouteNameFromHeadsign(route.route_short_name, headsign),
        )

        const stopIds = Array.from(new Set(patterns.flatMap((p) => p.stopIds)))
        const stops = (
          stopIds.length > 0
            ? await listStopsById.run({ stopIds }, this.db)
            : []
        )
          .filter((stop) => stop.stop_lat !== null && stop.stop_lon !== null)
          .map((stop) => ({
            stopId: stop.stop_id,
            stopCode: stop.stop_code,
            name: stop.stop_name ?? "Unnamed Stop",
            lat: stop.stop_lat!,
            lon: stop.stop_lon!,
          }))

        // No shape in the feed: follow the line's published traces, if any
        if (patterns.some((pattern) => !pattern.shape)) {
          const name = routeName(route.route_short_name, route.route_long_name)
          const traces = (await this.lineTraces([name])).get(name)
          const stopsById = new Map(stops.map((stop) => [stop.stopId, stop]))
          for (const pattern of patterns) {
            pattern.shape ??= this.fitToTraces(
              pattern.stopIds,
              stopsById,
              traces,
            )
          }
        }

        return {
          route: toRouteSummary(route),
          patterns,
          stops,
        }
      },
      ms("24h"),
    )
  }

  async getNetworkMap(): Promise<DeepReadonly<NetworkMap>> {
    return this.cache.cached(
      "networkMap",
      async () => {
        const routes = (await listRoutes.run(undefined, this.db)).map(
          toRouteSummary,
        )

        let patternRows: {
          route_id: string | null
          direction_id: number | null
          stop_ids: string[] | null
          shape_id: string | null
        }[] = await listMainRoutePatterns.run(undefined, this.db)
        if (patternRows.length === 0) {
          this.logger.info(
            "No stored stop sequences (imported before they existed); working them out, which takes a while",
          )
          patternRows = await computeMainRoutePatterns.run(undefined, this.db)
        }

        const shapeIds = Array.from(
          new Set(
            patternRows.flatMap((row) => (row.shape_id ? [row.shape_id] : [])),
          ),
        )
        const shapes = buildShapes(
          shapeIds.length > 0
            ? await listShapes.run({ shapeIds }, this.db)
            : [],
        )

        const stopIds = Array.from(
          new Set(patternRows.flatMap((row) => row.stop_ids ?? [])),
        )
        const stops = (
          stopIds.length > 0
            ? await listStopsById.run({ stopIds }, this.db)
            : []
        )
          .filter((stop) => stop.stop_lat !== null && stop.stop_lon !== null)
          .map((stop) => ({
            stopId: stop.stop_id,
            stopCode: null,
            name: stop.stop_name ?? "Unnamed Stop",
            lat: stop.stop_lat!,
            lon: stop.stop_lon!,
          }))
        const stopsById = new Map(stops.map((stop) => [stop.stopId, stop]))

        const traces = await this.lineTraces(null)

        const patternsByRoute = new Map<string, typeof patternRows>()
        for (const row of patternRows) {
          if (!row.route_id) continue
          const rows = patternsByRoute.get(row.route_id) ?? []
          rows.push(row)
          patternsByRoute.set(row.route_id, rows)
        }
        const lines = routes.flatMap((route): NetworkLine[] => {
          const paths = (patternsByRoute.get(route.routeId) ?? []).flatMap(
            (row): NetworkPath[] => {
              const rowStopIds = (row.stop_ids ?? []).filter(
                (stopId, index, all) =>
                  index === 0 || all[index - 1] !== stopId,
              )
              const located = rowStopIds.filter((id) => stopsById.has(id))
              if (located.length < 2) return []

              const shape =
                (row.shape_id && shapes.get(row.shape_id)) ||
                this.fitToTraces(located, stopsById, traces.get(route.name))
              const coordinates =
                shape ??
                located.map((id) => {
                  const stop = stopsById.get(id)!
                  return [stop.lon, stop.lat] as [number, number]
                })

              return [
                {
                  directionId: row.direction_id,
                  stopIds: located,
                  coordinates: coordinates.map(
                    ([lon, lat]) =>
                      [
                        Math.round(lon * 1e5) / 1e5,
                        Math.round(lat * 1e5) / 1e5,
                      ] as [number, number],
                  ),
                  fitted: shape !== null,
                },
              ]
            },
          )
          return paths.length > 0 ? [{ route, paths }] : []
        })

        const usedStopIds = new Set(
          lines.flatMap((line) => line.paths.flatMap((path) => path.stopIds)),
        )

        return {
          lines,
          stops: stops.filter((stop) => usedStopIds.has(stop.stopId)),
        }
      },
      ms("24h"),
    )
  }

  /** Published traces by line name (all lines when `lines` is null) */
  private async lineTraces(lines: string[] | null) {
    const byLine = new Map<string, LonLat[][]>()
    if (!this.config.lineTraces) return byLine

    try {
      const rows = await listLineTraces.run(
        { feedCode: this.feedCode, lines },
        this.db,
      )
      for (const row of rows) {
        const parts = byLine.get(row.line) ?? []
        parts.push(...((row.coordinates as LonLat[][] | null) ?? []))
        byLine.set(row.line, parts)
      }
    } catch (e: any) {
      // e.g. the database wasn't migrated yet: draw stop to stop
      this.logger.warn({ err: e }, "Could not read the line traces")
    }
    return byLine
  }

  private fitToTraces(
    stopIds: readonly string[],
    stopsById: ReadonlyMap<string, { lat: number; lon: number }>,
    traces: LonLat[][] | undefined,
  ): [number, number][] | null {
    if (!traces || traces.length === 0) return null
    const points = stopIds.flatMap((id) => {
      const stop = stopsById.get(id)
      return stop ? [[stop.lon, stop.lat] as LonLat] : []
    })
    return fitStopsToTraces(points, traces)
  }

  async getUpcomingTripsForRoutesAtStops(
    routes: RouteAtStop[],
  ): Promise<TripStop[]> {
    const scheduleDates = [-1, 0, 1]
    const now = this.dateTime.now().getTime()

    const uniqueRouteIds = Array.from(new Set(routes.map((r) => r.routeId)))

    let tripUpdates: ReadonlyArray<DeepReadonly<ITripUpdate>> = []
    try {
      tripUpdates = await this.realtimeService.getTripUpdates(uniqueRouteIds)
    } catch (e: any) {
      this.logger.warn(
        { err: e, routeIds: uniqueRouteIds },
        "Failed to fetch trip updates; using schedule",
      )
    }

    const tripUpdateIndex =
      this.realtimeService.buildTripUpdateIndex(tripUpdates)

    const tripStops: TripStop[] = []
    const seenTrips = new Set<string>()

    for (const scheduleDate of scheduleDates) {
      const staticTrips = (
        await Promise.all(
          routes.map(({ routeId, stopId }) =>
            this.getScheduleForRouteAtStop(routeId, stopId, scheduleDate),
          ),
        )
      ).flat()

      staticTrips.forEach((staticTrip) => {
        const { tripUpdate, stopTimeUpdate, vehicle } =
          this.realtimeService.matchTripToTripUpdate(
            staticTrip,
            tripUpdateIndex,
          )

        const { arrivalTime, departureTime, isRealtime } =
          this.realtimeService.resolveTripTimes(staticTrip, stopTimeUpdate)

        if (departureTime.getTime() < now) {
          return
        }

        // A trip is "feasibly active" if it arrives or departs within 4 hours
        // and is used to determine if we should apply cancellations or skips
        // to the trip
        const tripIsFeasiblyActive =
          Math.min(
            Math.abs(arrivalTime.getTime() - now),
            Math.abs(departureTime.getTime() - now),
          ) < ms("4h")

        // Apply cancelled or skipped updates to trips that:
        //   - we infer are active *or*
        //   - explicitly have the same start date as the trip
        if (
          tripIsFeasiblyActive ||
          tripUpdate?.trip?.startDate === staticTrip.start_date
        ) {
          if (
            tripUpdate?.trip?.scheduleRelationship ===
            TripScheduleRelationship.CANCELED
          ) {
            return
          }

          if (
            stopTimeUpdate?.scheduleRelationship ===
            StopTimeScheduleRelationship.SKIPPED
          ) {
            return
          }
        }

        const dedupKey = `${staticTrip.trip_id}-${arrivalTime.getTime()}-${departureTime.getTime()}`
        if (seenTrips.has(dedupKey)) {
          return
        }
        seenTrips.add(dedupKey)

        tripStops.push({
          tripId: staticTrip.trip_id,
          routeId: staticTrip.route_id,
          stopId: staticTrip.stop_id,
          routeName: staticTrip.route_name ?? "Unnamed Route",
          routeColor:
            staticTrip.route_color?.replaceAll("#", "").trim() || null,
          directionId: staticTrip.direction_id,
          headsign: staticTrip.stop_headsign
            ? this.removeRouteNameFromHeadsign(
                staticTrip.route_name,
                staticTrip.stop_headsign,
              )
            : "",
          stopName: staticTrip.stop_name ?? "Unnamed Stop",
          arrivalTime,
          departureTime,
          vehicle: isRealtime ? vehicle : null,
          isRealtime,
        })
      })
    }

    return tripStops
  }
}
