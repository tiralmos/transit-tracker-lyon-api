import { transit_realtime as GtfsRt } from "gtfs-realtime-bindings"
import type { Vehicle } from "src/modules/feed/interfaces/feed-provider.interface"

/** Positions older than this are left out: the vehicle has likely gone. */
export const STALE_AFTER_SECONDS = 5 * 60

const STOPPED_AT = GtfsRt.VehiclePosition.VehicleStopStatus.STOPPED_AT

export interface TripInfo {
  route_id: string | null
  direction_id: number | null
  trip_headsign: string | null
}

/** The trip IDs a decoded vehicle positions feed mentions. */
export function vehicleTripIds(
  entities: ReadonlyArray<GtfsRt.IFeedEntity>,
): string[] {
  return [
    ...new Set(
      entities.flatMap((entity) => {
        const tripId = entity.vehicle?.trip?.tripId
        return tripId ? [tripId] : []
      }),
    ),
  ]
}

/**
 * The vehicles of a line, from a decoded vehicle positions feed. A vehicle
 * belongs to the line when its trip says so, or when its trip is one of the
 * line's in the timetables. The timetables' direction and headsign win over
 * the feed's, which can number directions differently.
 */
export function selectVehicles(
  entities: ReadonlyArray<GtfsRt.IFeedEntity>,
  routeId: string,
  tripsById: Map<string, TripInfo>,
  now: Date,
): Vehicle[] {
  const nowSeconds = Math.floor(now.getTime() / 1000)
  const vehicles: Vehicle[] = []

  for (const entity of entities) {
    const position = entity.vehicle
    if (!position || entity.isDeleted) continue

    const lat = position.position?.latitude
    const lon = position.position?.longitude
    if (
      typeof lat !== "number" ||
      typeof lon !== "number" ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      (lat === 0 && lon === 0)
    ) {
      continue
    }

    const tripId = position.trip?.tripId || null
    const trip = tripId ? tripsById.get(tripId) : undefined
    const vehicleRouteId = trip?.route_id ?? position.trip?.routeId ?? null
    if (vehicleRouteId !== routeId) continue

    const timestamp = Number(position.timestamp ?? 0)
    if (timestamp > 0 && nowSeconds - timestamp > STALE_AFTER_SECONDS) continue

    const feedDirection = position.trip?.directionId
    const bearing = position.position?.bearing
    vehicles.push({
      vehicleId: position.vehicle?.id || entity.id,
      tripId,
      directionId:
        trip?.direction_id ??
        (typeof feedDirection === "number" ? feedDirection : null),
      headsign: trip?.trip_headsign || null,
      lat,
      lon,
      bearing:
        typeof bearing === "number" && Number.isFinite(bearing)
          ? ((bearing % 360) + 360) % 360
          : null,
      stopId: position.stopId || null,
      atStop: position.currentStatus === STOPPED_AT,
      updatedAt: timestamp > 0 ? new Date(timestamp * 1000) : null,
    })
  }

  return vehicles.sort((a, b) => a.vehicleId.localeCompare(b.vehicleId))
}
