import { transit_realtime as GtfsRt } from "gtfs-realtime-bindings"
import {
  selectVehicles,
  vehicleTripIds,
  type TripInfo,
} from "src/modules/feed/modules/gtfs/vehicles"
import { describe, expect, it } from "vitest"

const NOW = new Date("2026-11-29T12:00:00Z")
const SECONDS = NOW.getTime() / 1000

const vehicle = (
  id: string,
  position: Partial<GtfsRt.IVehiclePosition>,
): GtfsRt.IFeedEntity => ({
  id: `VM:${id}`,
  vehicle: {
    vehicle: { id },
    position: { latitude: 45.76, longitude: 4.83 },
    timestamp: SECONDS - 10,
    ...position,
  },
})

const trips = new Map<string, TripInfo>([
  ["t1", { route_id: "C13", direction_id: 1, trip_headsign: "Montessuy" }],
  ["t2", { route_id: "C3", direction_id: 0, trip_headsign: "Gare de Vaise" }],
])

describe("selectVehicles", () => {
  it("keeps the line's vehicles, with the timetables' direction", () => {
    const vehicles = selectVehicles(
      [
        vehicle("b", { trip: { tripId: "t1", directionId: 0 }, stopId: "S1" }),
        vehicle("a", {
          trip: { tripId: "unknown", routeId: "C13", directionId: 0 },
          currentStatus: GtfsRt.VehiclePosition.VehicleStopStatus.STOPPED_AT,
          position: { latitude: 45.7, longitude: 4.8, bearing: -90 },
        }),
        vehicle("c", { trip: { tripId: "t2" } }),
        // The timetables say C3, whatever the feed says
        vehicle("d", { trip: { tripId: "t2", routeId: "C13" } }),
      ],
      "C13",
      trips,
      NOW,
    )

    expect(vehicles).toEqual([
      {
        vehicleId: "a",
        tripId: "unknown",
        directionId: 0,
        headsign: null,
        lat: 45.7,
        lon: 4.8,
        bearing: 270,
        stopId: null,
        atStop: true,
        updatedAt: new Date((SECONDS - 10) * 1000),
      },
      {
        vehicleId: "b",
        tripId: "t1",
        directionId: 1,
        headsign: "Montessuy",
        lat: 45.76,
        lon: 4.83,
        bearing: null,
        stopId: "S1",
        atStop: false,
        updatedAt: new Date((SECONDS - 10) * 1000),
      },
    ])
  })

  it("leaves out stale, deleted and unplaced vehicles", () => {
    const vehicles = selectVehicles(
      [
        vehicle("old", { trip: { tripId: "t1" }, timestamp: SECONDS - 600 }),
        { ...vehicle("gone", { trip: { tripId: "t1" } }), isDeleted: true },
        vehicle("nowhere", {
          trip: { tripId: "t1" },
          position: { latitude: 0, longitude: 0 },
        }),
        vehicle("no-time", { trip: { tripId: "t1" }, timestamp: 0 }),
      ],
      "C13",
      trips,
      NOW,
    )

    expect(vehicles.map((v) => [v.vehicleId, v.updatedAt])).toEqual([
      ["no-time", null],
    ])
  })
})

describe("vehicleTripIds", () => {
  it("lists each trip once", () => {
    expect(
      vehicleTripIds([
        vehicle("a", { trip: { tripId: "t1" } }),
        vehicle("b", { trip: { tripId: "t1" } }),
        vehicle("c", {}),
        { id: "x" },
      ]),
    ).toEqual(["t1"])
  })
})
