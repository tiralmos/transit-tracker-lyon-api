import * as Sentry from "@sentry/node"
import * as turf from "@turf/turf"
import { BBox } from "geojson"
import {
  FeedProviderNotFoundError,
  InvalidGlobalIdError,
  MismatchedFeedCodeError,
  RouteMapNotSupportedError,
} from "./feed.errors"
import { FeedService } from "./feed.service"
import {
  FeedProvider,
  NetworkMap,
  RouteAtStop,
  RouteMap,
  RouteSummary,
  ServiceAlert,
  StationStatus,
  Stop,
  StopRoute,
  TripStop,
  Vehicle,
} from "./interfaces/feed-provider.interface"

type GlobalId = `${string}:${string}`

export class AllFeedsService implements FeedProvider {
  constructor(private readonly feedService: FeedService) {}

  private onAllProviders<T>(
    method: (feedCode: string, provider: FeedProvider) => Promise<T>,
  ): Promise<T[]> {
    const providers = Object.entries(this.feedService.getAllFeedProviders())
    return Promise.all(
      providers.map(([feedCode, provider]) => method(feedCode, provider)),
    )
  }

  /**
   * @throws {InvalidGlobalIdError} When the ID is not a `feedCode:id` pair.
   * @throws {FeedProviderNotFoundError} When no provider is registered for the feed code.
   */
  private fromGlobalId(id: string): {
    feedProvider: FeedProvider
    feedCode: string
    id: string
  } {
    const [feedCode, ...rest] = id.split(":")
    const idWithoutFeed = rest.join(":")
    if (!feedCode || !idWithoutFeed) {
      throw new InvalidGlobalIdError(id)
    }

    const provider = this.feedService.getFeedProvider(feedCode)
    if (!provider) {
      throw new FeedProviderNotFoundError(feedCode)
    }

    return { feedCode, feedProvider: provider, id: idWithoutFeed }
  }

  private toGlobalId(feedCode: string, id: string): GlobalId {
    return `${feedCode}:${id}`
  }

  healthCheck(): Promise<void> {
    return Promise.resolve()
  }

  /** @throws {MismatchedFeedCodeError} When a route and its stop come from different feeds. */
  async getUpcomingTripsForRoutesAtStops(
    routeStops: RouteAtStop[],
  ): Promise<TripStop[]> {
    const routeStopsByFeed = routeStops.reduce(
      (acc, routeStop) => {
        const { feedCode: stopIdFeedCode, id: stopId } = this.fromGlobalId(
          routeStop.stopId,
        )

        const { feedCode: routeIdFeedCode, id: routeId } = this.fromGlobalId(
          routeStop.routeId,
        )

        if (stopIdFeedCode !== routeIdFeedCode) {
          throw new MismatchedFeedCodeError(routeStop.routeId, routeStop.stopId)
        }

        const feedCode = stopIdFeedCode
        if (!acc[feedCode]) {
          acc[feedCode] = []
        }

        acc[feedCode].push({
          stopId,
          routeId,
        })

        return acc
      },
      {} as Record<string, RouteAtStop[]>,
    )

    const trips = await Promise.all(
      Object.entries(routeStopsByFeed).map(async ([feedCode, routeStops]) => {
        const provider = this.feedService.getFeedProvider(feedCode)
        if (!provider) {
          throw new FeedProviderNotFoundError(feedCode)
        }

        const result = await Sentry.startSpan(
          {
            op: "function",
            name: `getUpcomingTripsForRoutesAtStops:${feedCode}`,
            attributes: {
              feed_code: feedCode,
              route_stops: JSON.stringify(routeStops),
            },
          },
          async () => {
            return await provider.getUpcomingTripsForRoutesAtStops(routeStops)
          },
        )

        return result.map((trip) => ({
          ...trip,
          tripId: this.toGlobalId(feedCode, trip.tripId),
          routeId: this.toGlobalId(feedCode, trip.routeId),
          stopId: this.toGlobalId(feedCode, trip.stopId),
        }))
      }),
    )

    return trips.flat()
  }

  async getStop(stopId: string): Promise<Stop> {
    const {
      feedCode,
      feedProvider,
      id: stopIdWithoutFeed,
    } = this.fromGlobalId(stopId)

    const stop = await feedProvider.getStop(stopIdWithoutFeed)
    return {
      ...stop,
      stopId: this.toGlobalId(feedCode, stop.stopId),
    }
  }

  async getRoutesForStop(stopId: string): Promise<StopRoute[]> {
    const {
      feedProvider,
      feedCode,
      id: stopIdWithoutFeed,
    } = this.fromGlobalId(stopId)

    const routes = await feedProvider.getRoutesForStop(stopIdWithoutFeed)
    return routes.map((route) => ({
      ...route,
      routeId: this.toGlobalId(feedCode, route.routeId),
    }))
  }

  async getStopsInArea(bbox: BBox): Promise<Stop[]> {
    const providersInBounds =
      await this.feedService.getFeedProvidersInBounds(bbox)

    return Promise.all(
      providersInBounds.map(async ({ feedCode, provider }) => {
        const stops = await provider.getStopsInArea(bbox)
        return stops.map((stop) => ({
          ...stop,
          stopId: this.toGlobalId(feedCode, stop.stopId),
        }))
      }),
    ).then((results) => results.flat())
  }

  async listRoutes(): Promise<RouteSummary[]> {
    const routesByFeed = await this.onAllProviders(
      async (feedCode, provider) => {
        const routes = (await provider.listRoutes?.()) ?? []
        return routes.map((route) => ({
          ...route,
          routeId: this.toGlobalId(feedCode, route.routeId),
        }))
      },
    )

    return routesByFeed.flat()
  }

  async getRouteMap(routeId: string): Promise<RouteMap> {
    const {
      feedCode,
      feedProvider,
      id: routeIdWithoutFeed,
    } = this.fromGlobalId(routeId)

    if (!feedProvider.getRouteMap) {
      throw new RouteMapNotSupportedError(feedCode)
    }

    const map = await feedProvider.getRouteMap(routeIdWithoutFeed)
    return {
      route: {
        ...map.route,
        routeId: this.toGlobalId(feedCode, map.route.routeId),
      },
      patterns: map.patterns.map((pattern) => ({
        ...pattern,
        stopIds: pattern.stopIds.map((id) => this.toGlobalId(feedCode, id)),
        shape: pattern.shape
          ? pattern.shape.map(([lon, lat]) => [lon, lat] as [number, number])
          : null,
      })),
      stops: map.stops.map((stop) => ({
        ...stop,
        stopId: this.toGlobalId(feedCode, stop.stopId),
      })),
    }
  }

  async getNetworkMap(): Promise<NetworkMap> {
    const maps = await this.onAllProviders(async (feedCode, provider) => {
      const map = await provider.getNetworkMap?.()
      if (!map) return { lines: [], stops: [] }
      return {
        lines: map.lines.map((line) => ({
          route: {
            ...line.route,
            routeId: this.toGlobalId(feedCode, line.route.routeId),
          },
          paths: line.paths.map((path) => ({
            ...path,
            stopIds: path.stopIds.map((id) => this.toGlobalId(feedCode, id)),
            coordinates: path.coordinates.map(
              ([lon, lat]) => [lon, lat] as [number, number],
            ),
          })),
        })),
        stops: map.stops.map((stop) => ({
          ...stop,
          stopId: this.toGlobalId(feedCode, stop.stopId),
        })),
      }
    })

    return {
      lines: maps.flatMap((map) => map.lines),
      stops: maps.flatMap((map) => map.stops),
    }
  }

  async getStationStatuses(stationIds: string[]): Promise<StationStatus[]> {
    const parsedIds = stationIds.map((stationId) =>
      this.fromGlobalId(stationId),
    )

    const statusesByFeed = await Promise.all(
      Array.from(new Set(parsedIds.map(({ feedCode }) => feedCode))).map(
        async (feedCode) => {
          const { feedProvider } = parsedIds.find(
            (parsed) => parsed.feedCode === feedCode,
          )!

          const statuses =
            (await feedProvider.getStationStatuses?.(
              parsedIds
                .filter((parsed) => parsed.feedCode === feedCode)
                .map(({ id }) => id),
            )) ?? []

          return statuses.map((status) => ({
            ...status,
            stationId: this.toGlobalId(feedCode, status.stationId),
          }))
        },
      ),
    )

    // Keep the order the stations were asked in, across feeds
    const statuses = statusesByFeed.flat()
    return stationIds.flatMap(
      (stationId) => statuses.find((s) => s.stationId === stationId) ?? [],
    )
  }

  /** Every active alert about a line, in every feed */
  async listServiceAlerts(): Promise<ServiceAlert[]> {
    const alertsByFeed = await this.onAllProviders(
      async (feedCode, provider) => {
        const alerts = (await provider.getServiceAlerts?.(null)) ?? []
        return alerts.map((alert) => ({
          ...alert,
          alertId: this.toGlobalId(feedCode, alert.alertId),
          routeIds: alert.routeIds.map((id) => this.toGlobalId(feedCode, id)),
        }))
      },
    )
    return alertsByFeed.flat()
  }

  /** @throws {RouteNotFoundError} */
  async getVehicles(routeId: string): Promise<Vehicle[]> {
    const { feedCode, id, feedProvider } = this.fromGlobalId(routeId)
    const vehicles = (await feedProvider.getVehicles?.(id)) ?? []
    return vehicles.map((vehicle) => ({
      ...vehicle,
      vehicleId: this.toGlobalId(feedCode, vehicle.vehicleId),
      tripId: vehicle.tripId ? this.toGlobalId(feedCode, vehicle.tripId) : null,
      stopId: vehicle.stopId ? this.toGlobalId(feedCode, vehicle.stopId) : null,
    }))
  }

  async getServiceAlerts(routeIds: string[] | null): Promise<ServiceAlert[]> {
    if (!routeIds) {
      return this.listServiceAlerts()
    }

    const parsedIds = routeIds.map((routeId) => this.fromGlobalId(routeId))

    const alertsByFeed = await Promise.all(
      Array.from(new Set(parsedIds.map(({ feedCode }) => feedCode))).map(
        async (feedCode) => {
          const { feedProvider } = parsedIds.find(
            (parsed) => parsed.feedCode === feedCode,
          )!

          const alerts =
            (await feedProvider.getServiceAlerts?.(
              parsedIds
                .filter((parsed) => parsed.feedCode === feedCode)
                .map(({ id }) => id),
            )) ?? []

          return alerts.map((alert) => ({
            ...alert,
            alertId: this.toGlobalId(feedCode, alert.alertId),
            routeIds: alert.routeIds.map((id) => this.toGlobalId(feedCode, id)),
          }))
        },
      ),
    )

    return alertsByFeed.flat()
  }

  async getAgencyBounds(): Promise<BBox> {
    const serviceArea = await this.onAllProviders(async (feedCode) =>
      this.feedService.getServiceArea(feedCode),
    )

    const allBounds = turf.bbox(turf.featureCollection(serviceArea))

    return allBounds
  }
}
