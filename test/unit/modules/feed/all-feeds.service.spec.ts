import * as turf from "@turf/turf"
import { BBox } from "geojson"
import { AllFeedsService } from "src/modules/feed/all-feeds.service"
import { FeedService } from "src/modules/feed/feed.service"
import {
  FeedProvider,
  RouteAtStop,
  Stop,
  StopRoute,
  TripStop,
} from "src/modules/feed/interfaces/feed-provider.interface"
import { mock, MockProxy } from "vitest-mock-extended"

describe("AllFeedsService", () => {
  let allFeedsService: AllFeedsService
  let mockFeedService: MockProxy<FeedService>
  let mockFeedProvider1: MockProxy<FeedProvider>
  let mockFeedProvider2: MockProxy<FeedProvider>

  const mockFeedProviders: Record<string, MockProxy<FeedProvider>> = {}

  beforeEach(() => {
    mockFeedProvider1 = mock<FeedProvider>()
    mockFeedProvider2 = mock<FeedProvider>()
    mockFeedProviders["feed1"] = mockFeedProvider1
    mockFeedProviders["feed2"] = mockFeedProvider2

    mockFeedService = mock<FeedService>()
    mockFeedService.getFeedProvider.mockImplementation(
      (feedCode: string) => mockFeedProviders[feedCode],
    )
    mockFeedService.getAllFeedProviders.mockReturnValue(mockFeedProviders)
    mockFeedService.getFeedProvidersInBounds.mockResolvedValue([
      { feedCode: "feed1", provider: mockFeedProvider1 },
      { feedCode: "feed2", provider: mockFeedProvider2 },
    ])
    mockFeedService.getServiceArea.mockImplementation(
      async (feedCode: string) =>
        mockFeedProviders[feedCode]?.getAgencyBounds
          ? turf.bboxPolygon(
              (await mockFeedProviders[feedCode].getAgencyBounds()) as BBox,
            )
          : Promise.resolve(turf.bboxPolygon([-180, -90, 180, 90])),
    )

    allFeedsService = new AllFeedsService(mockFeedService)
  })

  describe("healthCheck", () => {
    it("should resolve without error", async () => {
      await expect(allFeedsService.healthCheck()).resolves.toBeUndefined()
    })
  })

  describe("getUpcomingTripsForRoutesAtStops", () => {
    it("should throw error when route and stop have different feed codes", async () => {
      // Arrange
      const routeStops: RouteAtStop[] = [
        { routeId: "feed1:route1", stopId: "feed2:stop1" },
      ]

      // Act & Assert
      await expect(
        allFeedsService.getUpcomingTripsForRoutesAtStops(routeStops),
      ).rejects.toThrow("Route and stop IDs must have the same feed code")
    })

    it("should throw error for invalid feed code", async () => {
      // Arrange
      const routeStops: RouteAtStop[] = [
        { routeId: "invalidFeed:route1", stopId: "invalidFeed:stop1" },
      ]

      mockFeedService.getFeedProvider.mockReturnValue(undefined)

      // Act & Assert
      await expect(
        allFeedsService.getUpcomingTripsForRoutesAtStops(routeStops),
      ).rejects.toThrow("No provider found for feed code")
    })

    it("should correctly delegate to feed providers and return combined results", async () => {
      // Arrange
      const routeStops: RouteAtStop[] = [
        { routeId: "feed1:route1", stopId: "feed1:stop1" },
        { routeId: "feed2:route2", stopId: "feed2:stop2" },
      ]

      const feed1Trips: TripStop[] = [
        {
          tripId: "trip1",
          routeId: "route1",
          stopId: "stop1",
          routeName: "Route 1",
          routeColor: "FF0000",
          headsign: "Destination 1",
          stopName: "Stop 1",
          arrivalTime: new Date(),
          departureTime: new Date(),
          directionId: null,
          vehicle: null,
          isRealtime: true,
        },
      ]

      const feed2Trips: TripStop[] = [
        {
          tripId: "trip2",
          routeId: "route2",
          stopId: "stop2",
          routeName: "Route 2",
          routeColor: "00FF00",
          headsign: "Destination 2",
          stopName: "Stop 2",
          arrivalTime: new Date(),
          departureTime: new Date(),
          directionId: null,
          vehicle: null,
          isRealtime: false,
        },
      ]

      mockFeedProvider1.getUpcomingTripsForRoutesAtStops.mockResolvedValue(
        feed1Trips,
      )
      mockFeedProvider2.getUpcomingTripsForRoutesAtStops.mockResolvedValue(
        feed2Trips,
      )

      // Act
      const result =
        await allFeedsService.getUpcomingTripsForRoutesAtStops(routeStops)

      // Assert
      expect(
        mockFeedProvider1.getUpcomingTripsForRoutesAtStops,
      ).toHaveBeenCalledWith([{ routeId: "route1", stopId: "stop1" }])
      expect(
        mockFeedProvider2.getUpcomingTripsForRoutesAtStops,
      ).toHaveBeenCalledWith([{ routeId: "route2", stopId: "stop2" }])

      expect(result).toHaveLength(2)
      expect(result[0].tripId).toBe("feed1:trip1")
      expect(result[0].routeId).toBe("feed1:route1")
      expect(result[0].stopId).toBe("feed1:stop1")
      expect(result[1].tripId).toBe("feed2:trip2")
      expect(result[1].routeId).toBe("feed2:route2")
      expect(result[1].stopId).toBe("feed2:stop2")
    })
  })

  describe("getStop", () => {
    it("should delegate to the correct feed provider and return formatted result", async () => {
      // Arrange
      const stopId = "feed1:stop123"
      const stop: Stop = {
        stopId: "stop123",
        stopCode: "S123",
        name: "Test Stop",
        lat: 37.7749,
        lon: -122.4194,
      }

      mockFeedProvider1.getStop.mockResolvedValue(stop)

      // Act
      const result = await allFeedsService.getStop(stopId)

      // Assert
      expect(mockFeedProvider1.getStop).toHaveBeenCalledWith("stop123")
      expect(result).toEqual({
        ...stop,
        stopId: "feed1:stop123",
      })
    })

    it("should throw error for invalid global ID format", async () => {
      // Arrange
      const invalidStopId = "invalidStopId"

      // Act & Assert
      await expect(allFeedsService.getStop(invalidStopId)).rejects.toThrow()
    })
  })

  describe("getRoutesForStop", () => {
    it("should delegate to the correct feed provider and format route IDs", async () => {
      // Arrange
      const stopId = "feed1:stop123"
      const routes: StopRoute[] = [
        {
          routeId: "route1",
          name: "Route 1",
          color: "FF0000",
          headsigns: ["Destination 1", "Destination 2"],
        },
        {
          routeId: "route2",
          name: "Route 2",
          color: "00FF00",
          headsigns: ["Destination 3"],
        },
      ]

      mockFeedProvider1.getRoutesForStop.mockResolvedValue(routes)

      // Act
      const result = await allFeedsService.getRoutesForStop(stopId)

      // Assert
      expect(mockFeedProvider1.getRoutesForStop).toHaveBeenCalledWith("stop123")
      expect(result).toHaveLength(2)
      expect(result[0].routeId).toBe("feed1:route1")
      expect(result[1].routeId).toBe("feed1:route2")
    })
  })

  describe("getStationStatuses", () => {
    const status = (stationId: string) => ({
      stationId,
      name: stationId,
      capacity: null,
      docksAvailable: 1,
      bikesAvailable: 2,
      mechanicalBikesAvailable: 1,
      electricBikesAvailable: 1,
      isInstalled: true,
      isRenting: true,
      isReturning: true,
      lastReported: null,
    })

    it("asks each feed for its own stations and keeps the requested order", async () => {
      // Arrange
      mockFeedProvider1.getStationStatuses = vi
        .fn()
        .mockResolvedValue([status("a"), status("b")])
      mockFeedProvider2.getStationStatuses = vi
        .fn()
        .mockResolvedValue([status("c")])

      // Act
      const result = await allFeedsService.getStationStatuses([
        "feed1:b",
        "feed2:c",
        "feed1:a",
      ])

      // Assert
      expect(mockFeedProvider1.getStationStatuses).toHaveBeenCalledWith([
        "b",
        "a",
      ])
      expect(mockFeedProvider2.getStationStatuses).toHaveBeenCalledWith(["c"])
      expect(result.map((s) => s.stationId)).toEqual([
        "feed1:b",
        "feed2:c",
        "feed1:a",
      ])
    })
  })

  describe("getStopsInArea", () => {
    it("should retrieve stops from all providers in bounds and add feed code to IDs", async () => {
      // Arrange
      const bbox: BBox = [-123, 37, -122, 38]

      const feed1Stops: Stop[] = [
        {
          stopId: "stop1",
          stopCode: "S1",
          name: "Stop 1",
          lat: 37.5,
          lon: -122.5,
        },
      ]

      const feed2Stops: Stop[] = [
        {
          stopId: "stop2",
          stopCode: "S2",
          name: "Stop 2",
          lat: 37.6,
          lon: -122.6,
        },
      ]

      mockFeedProvider1.getStopsInArea.mockResolvedValue(feed1Stops)
      mockFeedProvider2.getStopsInArea.mockResolvedValue(feed2Stops)

      // Act
      const result = await allFeedsService.getStopsInArea(bbox)

      // Assert
      expect(mockFeedService.getFeedProvidersInBounds).toHaveBeenCalledWith(
        bbox,
      )
      expect(mockFeedProvider1.getStopsInArea).toHaveBeenCalledWith(bbox)
      expect(mockFeedProvider2.getStopsInArea).toHaveBeenCalledWith(bbox)

      expect(result).toHaveLength(2)
      expect(result[0].stopId).toBe("feed1:stop1")
      expect(result[1].stopId).toBe("feed2:stop2")
    })
  })

  describe("listRoutes", () => {
    it("lists the routes of every feed with global IDs", async () => {
      const route = {
        routeId: "C3",
        name: "C3",
        longName: null,
        color: "E2001A",
        textColor: "FFFFFF",
        type: 3,
        sortOrder: null,
      }
      mockFeedProvider1.listRoutes = vi.fn().mockResolvedValue([route])
      // A provider without lines (e.g. bike share)
      ;(mockFeedProvider2 as Partial<FeedProvider>).listRoutes = undefined

      const result = await allFeedsService.listRoutes()

      expect(result).toEqual([{ ...route, routeId: "feed1:C3" }])
    })
  })

  describe("getRouteMap", () => {
    it("asks the route's feed and returns global IDs", async () => {
      mockFeedProvider2.getRouteMap = vi.fn().mockResolvedValue({
        route: {
          routeId: "T1",
          name: "T1",
          longName: null,
          color: null,
          textColor: null,
          type: 0,
          sortOrder: null,
        },
        patterns: [
          {
            patternId: "0-0",
            directionId: 0,
            headsign: "IUT Feyssine",
            tripCount: 4,
            stopIds: ["s1", "s2"],
            shape: [
              [4.8, 45.7],
              [4.81, 45.71],
            ],
          },
        ],
        stops: [
          { stopId: "s1", stopCode: null, name: "A", lat: 45.7, lon: 4.8 },
          { stopId: "s2", stopCode: null, name: "B", lat: 45.71, lon: 4.81 },
        ],
      })

      const result = await allFeedsService.getRouteMap("feed2:T1")

      expect(mockFeedProvider2.getRouteMap).toHaveBeenCalledWith("T1")
      expect(result.route.routeId).toBe("feed2:T1")
      expect(result.patterns[0].stopIds).toEqual(["feed2:s1", "feed2:s2"])
      expect(result.patterns[0].shape).toEqual([
        [4.8, 45.7],
        [4.81, 45.71],
      ])
      expect(result.stops.map((s) => s.stopId)).toEqual([
        "feed2:s1",
        "feed2:s2",
      ])
    })

    it("fails for a feed without line maps", async () => {
      ;(mockFeedProvider1 as Partial<FeedProvider>).getRouteMap = undefined

      await expect(allFeedsService.getRouteMap("feed1:X")).rejects.toThrow(
        "Feed feed1 has no line maps",
      )
    })
  })

  describe("getAgencyBounds", () => {
    it("should combine bounds from all feed providers", async () => {
      // Arrange
      const bbox1: BBox = [-123, 37, -122, 38]
      const bbox2: BBox = [-124, 36, -121, 39]

      mockFeedProvider1.getAgencyBounds = vi.fn().mockResolvedValue(bbox1)
      mockFeedProvider2.getAgencyBounds = vi.fn().mockResolvedValue(bbox2)

      // Act
      const result = await allFeedsService.getAgencyBounds()

      // Assert
      expect(mockFeedProvider1.getAgencyBounds).toHaveBeenCalled()
      expect(mockFeedProvider2.getAgencyBounds).toHaveBeenCalled()

      // Result should be the combination of both bounding boxes
      expect(result).toEqual(expect.arrayContaining([-124, 36, -121, 39]))
    })
  })
})
