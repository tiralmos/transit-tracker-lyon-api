import { BBox } from "geojson"
import { DeepReadonly } from "ts-essentials"

export interface RouteAtStop {
  routeId: string
  stopId: string
}

export interface TripStop {
  tripId: string
  stopId: string
  routeId: string
  routeName: string
  routeColor: string | null
  stopName: string
  headsign: string
  directionId: string | null
  arrivalTime: Date
  departureTime: Date
  vehicle: string | null
  isRealtime: boolean
}

export interface Stop {
  stopId: string
  stopCode: string | null
  name: string
  lat: number
  lon: number
}

export interface StopRoute {
  routeId: string
  name: string
  color: string | null
  /** Text color for the line's badge, if the agency gives one */
  textColor?: string | null
  /** GTFS route_type (0 tram, 1 metro, 3 bus, 7 funicular, 11 trolleybus...) */
  type?: number | null
  headsigns: readonly string[]
}

/** A line of the network, as listed in the line catalog. */
export interface RouteSummary {
  routeId: string
  /** Short name riders know it by, e.g. "C3" */
  name: string
  longName: string | null
  color: string | null
  textColor: string | null
  /** GTFS route_type, or null if the feed (or an old import) has none */
  type: number | null
  sortOrder: number | null
}

/**
 * One distinct way a line's trips go: the stops they serve, in order, in one
 * direction. A line usually has one main pattern per direction, plus
 * variants (short turns, branches, detours on some trips).
 */
export interface RoutePattern {
  patternId: string
  /** GTFS direction_id (0 or 1), or null if the feed has none */
  directionId: number | null
  headsign: string
  /** How many trips in the timetable follow this pattern */
  tripCount: number
  stopIds: string[]
  /**
   * The path on the map, as [lon, lat] pairs: from the feed's shapes.txt, or
   * fitted to the line's published traces (see lineTraces in the feed
   * config). Null if there's neither: draw straight lines between stops.
   */
  shape: [number, number][] | null
}

export interface RouteMap {
  route: RouteSummary
  patterns: RoutePattern[]
  /** Every stop the patterns use */
  stops: Stop[]
}

/** A line on the network map: its main route in each direction. */
export interface NetworkLine {
  route: RouteSummary
  paths: NetworkPath[]
}

export interface NetworkPath {
  directionId: number | null
  /** The stops of the direction's most frequent pattern, in order */
  stopIds: string[]
  /**
   * [lon, lat] pairs: the line's shape or trace, or straight lines between
   * the stops when there's neither (then `fitted` is false)
   */
  coordinates: [number, number][]
  fitted: boolean
}

export interface NetworkMap {
  lines: NetworkLine[]
  /** Every stop the paths use (no stop codes) */
  stops: Stop[]
}

/** A vehicle of a line, where the real-time feed last saw it */
export interface Vehicle {
  vehicleId: string
  tripId: string | null
  /** As in the timetables when its trip is known there */
  directionId: number | null
  headsign: string | null
  lat: number
  lon: number
  /** Degrees clockwise from north, if known */
  bearing: number | null
  /** The stop it is at, or heading to */
  stopId: string | null
  /** At that stop now (otherwise on its way to it) */
  atStop: boolean
  /** When the feed last heard from it */
  updatedAt: Date | null
}

export interface StationStatus {
  stationId: string
  name: string
  capacity: number | null
  docksAvailable: number
  bikesAvailable: number
  mechanicalBikesAvailable: number
  electricBikesAvailable: number
  isInstalled: boolean
  isRenting: boolean
  isReturning: boolean
  lastReported: Date | null
}

/** How bad a disruption is: the display colors its alerts with it. */
export type AlertLevel = "severe" | "warning" | "info"

export interface ServiceAlert {
  alertId: string
  /** The routes it concerns, among the ones asked for (all of them when listing every alert) */
  routeIds: string[]
  /** Short title, e.g. "Travaux sur les voies" */
  header: string
  description: string
  level: AlertLevel
  /**
   * True when the disruption is announced but has not started yet (the feed
   * publishes it ahead of time); false when it is in effect now
   */
  upcoming: boolean
  /** When an upcoming disruption starts; null when it is in effect */
  startsAt: Date | null
  /** When it stops (the current, or for upcoming ones the next, period), if known */
  activeUntil: Date | null
}

export interface FeedContext<TConfig = unknown> {
  feedCode: string
  config: TConfig
}

export interface SyncOptions {
  force?: boolean
}

export interface FeedProvider {
  sync?(opts?: SyncOptions): Promise<void>
  getLastSync?(): Promise<Date | null>
  getMetadata?(): Promise<Record<string, any>>

  healthCheck(): Promise<void>

  getUpcomingTripsForRoutesAtStops(routes: RouteAtStop[]): Promise<TripStop[]>

  listStops?(): Promise<ReadonlyArray<DeepReadonly<Stop>>>

  /** @throws {StopNotFoundError} When no stop with that ID exists in the feed. */
  getStop(stopId: string): Promise<DeepReadonly<Stop>>
  getRoutesForStop(
    stopId: string,
  ): Promise<ReadonlyArray<DeepReadonly<StopRoute>>>
  getStopsInArea(bbox: BBox): Promise<ReadonlyArray<DeepReadonly<Stop>>>

  getAgencyBounds?(): Promise<DeepReadonly<BBox>>

  /** Every line of the feed that has trips. */
  listRoutes?(): Promise<ReadonlyArray<DeepReadonly<RouteSummary>>>

  /**
   * A line's stop patterns per direction, with their path on the map.
   * @throws {RouteNotFoundError} When no route with that ID exists in the feed.
   */
  getRouteMap?(routeId: string): Promise<DeepReadonly<RouteMap>>

  /** Every line's main route per direction, for drawing the whole network. */
  getNetworkMap?(): Promise<DeepReadonly<NetworkMap>>

  /**
   * Live availability for bike-share stations. Unknown station IDs are
   * left out of the result; the rest keep the order they were asked in.
   */
  getStationStatuses?(
    stationIds: string[],
  ): Promise<ReadonlyArray<DeepReadonly<StationStatus>>>

  /**
   * Active service alerts that concern any of these routes, or every active
   * alert of the feed with null.
   */
  getServiceAlerts?(
    routeIds: string[] | null,
  ): Promise<ReadonlyArray<DeepReadonly<ServiceAlert>>>

  /**
   * Where a line's vehicles are now. Empty when the feed has no vehicle
   * positions.
   * @throws {RouteNotFoundError} When no route with that ID exists in the feed.
   */
  getVehicles?(routeId: string): Promise<ReadonlyArray<DeepReadonly<Vehicle>>>
}
