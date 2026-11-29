import { INestApplication } from "@nestjs/common"
import { WsAdapter } from "@nestjs/platform-ws"
import { Test } from "@nestjs/testing"
import { StartedPostgreSqlContainer } from "@testcontainers/postgresql"
import { RedisContainer, StartedRedisContainer } from "@testcontainers/redis"
import fs from "fs/promises"
import { transit_realtime as GtfsRt } from "gtfs-realtime-bindings"
import ms from "ms"
import path from "path"
import { AppModule } from "src/app.module"
import { SyncCommand } from "src/commands/sync.command"
import { DateTimeService } from "src/modules/datetime/datetime.service"
import { FeedService } from "src/modules/feed/feed.service"
import { TripDto } from "src/schedule/schedule.controller"
import request from "supertest"
import { promisify } from "util"
import { vi } from "vitest"
import { setupFakeGtfsServer } from "./helpers/gtfs-server"
import { setupTestDatabase } from "./helpers/postgres"

const testTmpDir = path.join(__dirname, "tmp", `test-${Date.now()}`)

const preImportHookPath = path.join(testTmpDir, "pre-import-hook.txt")
const postImportHookPath = path.join(testTmpDir, "post-import-hook.txt")

describe("GTFS E2E test", () => {
  let postgresContainer: StartedPostgreSqlContainer
  let redisContainer: StartedRedisContainer
  let fakeGtfs: Awaited<ReturnType<typeof setupFakeGtfsServer>>
  let app: INestApplication

  const mockDateTimeNow = vi.fn()

  beforeAll(async () => {
    await fs.mkdir(testTmpDir, { recursive: true })

    const { postgresContainer: pgContainer, connectionUrl } =
      await setupTestDatabase()

    postgresContainer = pgContainer
    process.env.DATABASE_URL = connectionUrl.toString()

    redisContainer = await new RedisContainer("redis:7.2").start()
    process.env.REDIS_URL = redisContainer.getConnectionUrl()

    process.env.FEEDS_CONFIG = await fs.readFile(
      path.join(__dirname, "fixtures", "feeds.test.yaml"),
      "utf-8",
    )

    if (process.platform === "win32") {
      process.env.PRE_IMPORT_HOOK = `type nul > "${preImportHookPath}"`
      process.env.POST_IMPORT_HOOK = `type nul > "${postImportHookPath}"`
    } else {
      process.env.PRE_IMPORT_HOOK = `touch ${preImportHookPath}`
      process.env.POST_IMPORT_HOOK = `touch ${postImportHookPath}`
    }

    fakeGtfs = await setupFakeGtfsServer()

    process.env.DISABLE_RATE_LIMITS = "true"

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DateTimeService)
      .useValue({ now: mockDateTimeNow })
      .compile()

    app = moduleRef.createNestApplication()
    app.useWebSocketAdapter(new WsAdapter(app))
    await app.init()

    await app.get(SyncCommand).run([], {})
  }, ms("2m"))

  afterAll(async () => {
    await fs.rm(testTmpDir, { recursive: true, force: true })

    await app.close()
    await Promise.all([
      postgresContainer.stop(),
      redisContainer.stop(),
      promisify(fakeGtfs.server.close).bind(fakeGtfs.server)(),
    ])
  })

  test("import hooks were executed", async () => {
    const preImportHookExists = await fs
      .access(preImportHookPath)
      .then(() => true)
      .catch(() => false)

    const postImportHookExists = await fs
      .access(postImportHookPath)
      .then(() => true)
      .catch(() => false)

    expect(preImportHookExists).toBe(true)
    expect(postImportHookExists).toBe(true)
  })

  test("does not sync feeds with service dates in the future", async () => {
    const provider = app.get(FeedService).getFeedProvider("farfuturefeed")
    expect(provider).toBeDefined()

    const lastSync = await provider!.getLastSync?.()
    expect(lastSync).toBeNull()
  })

  test("GET /feeds", async () => {
    const response = await request(app.getHttpServer())
      .get("/feeds")
      .expect("Content-Type", /json/)
      .expect(200)

    expect(response.body).toHaveLength(4)

    const feed = response.body.find((f: any) => f.code === "testfeed")

    expect(feed.lastSyncedAt).toBeDefined()

    const now = new Date().getTime()
    const lastSyncedAt = new Date(feed.lastSyncedAt).getTime()
    expect(lastSyncedAt).toBeLessThanOrEqual(now)
    expect(lastSyncedAt).toBeGreaterThanOrEqual(now - ms("5m"))

    expect(feed.name).toBe("Test Feed")
    expect(feed.description).toBe("Test Feed Description")
    expect(feed.bounds).toEqual([-117.13316, 36.42529, -116.40094, 36.915684])
    expect(feed.metadata).toMatchSnapshot()

    const feed2 = response.body.find((f: any) => f.code === "testfeed2")

    expect(feed2.bounds).toEqual([null, null, null, null])
    expect(feed2.metadata).toMatchSnapshot()
  })

  test("GET /feeds/service-areas", async () => {
    const response = await request(app.getHttpServer())
      .get("/feeds/service-areas")
      .expect("Content-Type", /json/)
      .expect(200)

    expect(response.body).toMatchSnapshot()
  })

  test("GET /stops/within/:bbox", async () => {
    const response = await request(app.getHttpServer())
      .get("/stops/within/-116.774095,36.909629,-116.760877,36.917066")
      .expect("Content-Type", /json/)
      .expect(200)

    expect(response.body).toMatchSnapshot()
    expect(response.body).toHaveLength(2)
  })

  test("GET /stops/:id/routes", async () => {
    const response = await request(app.getHttpServer())
      .get("/stops/testfeed:AMV/routes")
      .expect("Content-Type", /json/)
      .expect(200)

    expect(response.body).toHaveLength(1)
    expect(response.body).toMatchSnapshot()
  })

  test("GET /routes", async () => {
    const response = await request(app.getHttpServer())
      .get("/routes")
      .expect("Content-Type", /json/)
      .expect(200)

    const ab = response.body.find((r: any) => r.routeId === "testfeed:AB")
    expect(ab).toEqual({
      routeId: "testfeed:AB",
      name: "10",
      longName: "Airport - Bullfrog",
      color: null,
      textColor: null,
      type: 3,
      sortOrder: null,
    })

    // Lines are listed for every feed that has them
    expect(
      response.body.some((r: any) => r.routeId.startsWith("testfeed2:")),
    ).toBe(true)
  })

  test("GET /routes/:routeId/map", async () => {
    const response = await request(app.getHttpServer())
      .get("/routes/testfeed:AAMV/map")
      .expect("Content-Type", /json/)
      .expect(200)

    expect(response.body.route.routeId).toBe("testfeed:AAMV")
    // AAMV1 and AAMV3 follow the same stops: one pattern with 2 trips
    expect(response.body.patterns).toEqual([
      {
        patternId: "0-0",
        directionId: 0,
        headsign: "to Amargosa Valley",
        tripCount: 2,
        stopIds: ["testfeed:BEATTY_AIRPORT", "testfeed:AMV"],
        shape: null,
      },
      {
        patternId: "1-0",
        directionId: 1,
        headsign: "to Airport",
        tripCount: 2,
        stopIds: ["testfeed:AMV", "testfeed:BEATTY_AIRPORT"],
        shape: null,
      },
    ])
    expect(response.body.stops.map((s: any) => s.stopId).sort()).toEqual([
      "testfeed:AMV",
      "testfeed:BEATTY_AIRPORT",
    ])
    const amv = response.body.stops.find(
      (s: any) => s.stopId === "testfeed:AMV",
    )
    expect(amv.name).toBe("Amargosa Valley (Demo)")
    expect(amv.lat).toBeCloseTo(36.641496, 4)
    expect(amv.lon).toBeCloseTo(-116.40094, 4)
  })

  test("GET /routes/:routeId/map uses the feed's shapes", async () => {
    const response = await request(app.getHttpServer())
      .get("/routes/testfeed:AB/map")
      .expect(200)

    const [toBullfrog, toAirport] = response.body.patterns
    expect(toBullfrog.directionId).toBe(0)
    expect(toBullfrog.shape).toEqual([
      [1, 1],
      [4, 2],
      [9, 3],
      [16, 4],
    ])
    // AB2 has no shape_id
    expect(toAirport.directionId).toBe(1)
    expect(toAirport.shape).toBeNull()
  })

  test("GET /routes/network", async () => {
    const response = await request(app.getHttpServer())
      .get("/routes/network")
      .set("Accept-Encoding", "gzip")
      .expect("Content-Type", /json/)
      .expect("Content-Encoding", "gzip")
      .expect(200)

    const ab = response.body.lines.find(
      (line: any) => line.route.routeId === "testfeed:AB",
    )
    expect(ab.route.name).toBeTruthy()
    // One path per direction: the feed's shape where the trip has one,
    // straight from stop to stop otherwise
    const [toBullfrog, toAirport] = ab.paths
    expect(toBullfrog).toMatchObject({ directionId: 0, fitted: true })
    expect(toBullfrog.coordinates).toEqual([
      [1, 1],
      [4, 2],
      [9, 3],
      [16, 4],
    ])
    expect(toAirport).toMatchObject({ directionId: 1, fitted: false })
    expect(toAirport.coordinates).toHaveLength(toAirport.stopIds.length)

    // Every stop on a path is listed, with global IDs
    const stopIds = new Set(response.body.stops.map((stop: any) => stop.stopId))
    for (const line of response.body.lines) {
      for (const path of line.paths) {
        for (const stopId of path.stopIds) {
          expect(stopIds.has(stopId)).toBe(true)
        }
      }
    }
  })

  test("GET /routes/:routeId/vehicles", async () => {
    const now = new Date("2026-11-29T12:00:00Z")
    const seconds = Math.floor(now.getTime() / 1000)
    mockDateTimeNow.mockReturnValue(now)
    fakeGtfs.setVehicles([
      // On AB1: direction and headsign come from the timetables
      {
        vehicle: { id: "bus-1" },
        trip: { tripId: "AB1", directionId: 1 },
        position: { latitude: 36.9, longitude: -116.75, bearing: 450 },
        stopId: "BULLFROG",
        currentStatus: GtfsRt.VehiclePosition.VehicleStopStatus.STOPPED_AT,
        timestamp: seconds - 20,
      },
      // A trip the timetables don't know: the feed's route and direction
      {
        vehicle: { id: "bus-2" },
        trip: { tripId: "EXTRA", routeId: "AB", directionId: 1 },
        position: { latitude: 36.8, longitude: -116.7 },
        timestamp: seconds - 30,
      },
      // Another line
      {
        vehicle: { id: "bus-3" },
        trip: { tripId: "AAMV1" },
        position: { latitude: 36.6, longitude: -116.4 },
        timestamp: seconds,
      },
      // Not heard from for an hour
      {
        vehicle: { id: "bus-4" },
        trip: { tripId: "AB2" },
        position: { latitude: 36.7, longitude: -116.6 },
        timestamp: seconds - 3600,
      },
    ])

    try {
      const response = await request(app.getHttpServer())
        .get("/routes/testfeed:AB/vehicles")
        .expect(200)

      expect(response.body.vehicles).toEqual([
        {
          vehicleId: "testfeed:bus-1",
          tripId: "testfeed:AB1",
          directionId: 0,
          headsign: "to Bullfrog",
          lat: expect.closeTo(36.9, 4),
          lon: expect.closeTo(-116.75, 4),
          bearing: 90,
          stopId: "testfeed:BULLFROG",
          atStop: true,
          updatedAt: seconds - 20,
        },
        {
          vehicleId: "testfeed:bus-2",
          tripId: "testfeed:EXTRA",
          directionId: 1,
          headsign: null,
          lat: expect.closeTo(36.8, 4),
          lon: expect.closeTo(-116.7, 4),
          bearing: null,
          stopId: null,
          atStop: false,
          updatedAt: seconds - 30,
        },
      ])

      await request(app.getHttpServer())
        .get("/routes/testfeed:NOPE/vehicles")
        .expect(404)
    } finally {
      fakeGtfs.setVehicles([])
      mockDateTimeNow.mockReset()
    }
  })

  test("GET /alerts lists every active alert", async () => {
    fakeGtfs.setAlerts([
      {
        informedEntity: [{ routeId: "AB" }, { stopId: "BULLFROG" }],
        headerText: { translation: [{ text: "Ligne déviée", language: "fr" }] },
        descriptionText: {
          translation: [{ text: "Travaux rue X.", language: "fr" }],
        },
      },
      {
        informedEntity: [{ stopId: "AMV" }],
        headerText: { translation: [{ text: "Arrêt fermé" }] },
      },
    ])

    try {
      const response = await request(app.getHttpServer())
        .get("/alerts")
        .expect(200)

      expect(response.body.alerts).toEqual([
        expect.objectContaining({
          routeIds: ["testfeed:AB"],
          level: "warning",
          header: "Ligne déviée",
        }),
      ])
    } finally {
      fakeGtfs.setAlerts([])
    }
  })

  test("GET /routes/:routeId/map with an unknown route", async () => {
    await request(app.getHttpServer())
      .get("/routes/testfeed:NOPE/map")
      .expect(404)
  })

  describe("GET /schedule/:routeStopPairs", () => {
    beforeEach(() => {
      mockDateTimeNow.mockReturnValue(new Date("2008-01-04T13:30:00Z"))
    })

    afterEach(() => {
      mockDateTimeNow.mockReset()
    })

    async function getTripSchedule(
      scheduleString: string = "testfeed:AAMV,testfeed:BEATTY_AIRPORT;testfeed:STBA,testfeed:STAGECOACH",
    ) {
      const response = await request(app.getHttpServer())
        .get(`/schedule/${scheduleString}`)
        .expect("Content-Type", /json/)
        .expect(200)

      expect(response.body).toHaveProperty("trips")
      return response.body.trips as TripDto[]
    }

    test("with static schedule", async () => {
      const trips = await getTripSchedule()
      expect(trips).toMatchSnapshot()
    })

    test("with service exception in static schedule", async () => {
      mockDateTimeNow.mockReturnValue(new Date("2007-06-04T13:30:00Z"))

      const trips = await getTripSchedule()
      expect(trips).toMatchSnapshot()

      // Expect trip for the 4th to be skipped
      expect(new Date(trips[0].arrivalTime * 1000).getUTCDate()).toBe(5)
    })

    test("with daylight saving time ending on service day", async () => {
      const targetSchedule = "testfeed:STBA,testfeed:STAGECOACH"

      mockDateTimeNow.mockReturnValue(new Date("2007-11-03T12:30:00Z"))

      const tripsBeforeDstEnds = await getTripSchedule(targetSchedule)

      mockDateTimeNow.mockReturnValue(new Date("2007-11-04T13:30:00Z"))

      const tripsAfterDstEnds = await getTripSchedule(targetSchedule)

      expect(tripsBeforeDstEnds[0].tripId).toBe(tripsAfterDstEnds[0].tripId)

      const arrivalBeforeDstEnds = new Date(
        tripsBeforeDstEnds[0].arrivalTime * 1000,
      )
      const arrivalAfterDstEnds = new Date(
        tripsAfterDstEnds[0].arrivalTime * 1000,
      )

      // Local time switches from GMT-7 to GMT-8, UTC time of arrival should be 1 hour later
      expect(
        arrivalAfterDstEnds.getUTCHours() - arrivalBeforeDstEnds.getUTCHours(),
      ).toBe(1)
    })

    test("with interpolated stop_times", async () => {
      const trips = await getTripSchedule("testfeed:CITY,testfeed:NADAV")

      const interpolatedTrip = trips.find((t) => t.tripId === "testfeed:CITY2")

      expect(interpolatedTrip).toBeDefined()

      const arrival = new Date(interpolatedTrip!.arrivalTime * 1000)
      expect(arrival.getUTCHours()).toBe(14)
      expect(arrival.getUTCMinutes()).toBe(42)
      expect(arrival.getUTCSeconds()).toBe(0)

      expect(interpolatedTrip!.arrivalTime).toBe(
        interpolatedTrip!.departureTime,
      )
    })

    test("with frequency-based trip", async () => {
      const trips = await getTripSchedule("testfeed:AB,testfeed:BEATTY_AIRPORT")

      // We want to skip frequency-based trips for now since they are unsupported
      expect(trips.some((trip) => trip.tripId === "testfeed:AB1")).toBe(false)
    })

    describe("with GTFS-RT updates", () => {
      afterEach(() => {
        fakeGtfs.setTripUpdates([])
        fakeGtfs.setSimulateTripUpdatesFailure(false)
      })

      test("falls back to static schedule if GTFS-RT fails", async () => {
        fakeGtfs.setSimulateTripUpdatesFailure(true)

        const trips = await getTripSchedule()
        expect(trips.length).toBeGreaterThan(0)
        expect(trips).toMatchSnapshot()
      })

      test("with same trip on multiple days", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "STBA",
              startDate: "20080104",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "STAGECOACH",
                arrival: {
                  time: 1199455200,
                },
              },
            ],
            vehicle: {
              id: "5097",
              label: "411",
            },
          },
          {
            trip: {
              tripId: "STBA",
              startDate: "20080105",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "STAGECOACH",
                arrival: {
                  time: 1199541600,
                },
              },
            ],
            vehicle: {
              id: "5277",
              label: "420",
            },
          },
        ])

        const trips = await getTripSchedule()
        const updatedTrips = trips.filter(
          (trip) => trip.tripId === "testfeed:STBA",
        )

        expect(updatedTrips).toHaveLength(2)

        expect(updatedTrips[0].arrivalTime).toBe(1199455200)
        expect(updatedTrips[0].vehicle).toBe("411")
        expect(updatedTrips[0].isRealtime).toBe(true)

        expect(updatedTrips[1].arrivalTime).toBe(1199541600)
        expect(updatedTrips[1].vehicle).toBe("420")
        expect(updatedTrips[1].isRealtime).toBe(true)
      })

      test("with same trip on multiple days using ambiguous start_date", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "STBA",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "STAGECOACH",
                arrival: {
                  time: 1199455200,
                },
              },
            ],
            vehicle: {
              id: "5097",
              label: "411",
            },
          },
        ])

        const trips = await getTripSchedule()
        const updatedTrips = trips.filter(
          (trip) => trip.tripId === "testfeed:STBA",
        )

        expect(updatedTrips).toHaveLength(2)

        expect(updatedTrips[0].arrivalTime).toBe(1199455200)
        expect(updatedTrips[0].vehicle).toBe("411")
        expect(updatedTrips[0].isRealtime).toBe(true)

        expect(updatedTrips[1].arrivalTime).toBe(1199541600)
        expect(updatedTrips[1].vehicle).toBeNull()
        expect(updatedTrips[1].isRealtime).toBe(false)
      })

      test("with cancelled trip on multiple days using ambiguous start_date", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "STBA",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.CANCELED,
            },
          },
        ])

        const trips = await getTripSchedule()
        const remainingUncancelledTrips = trips.filter(
          (trip) => trip.tripId === "testfeed:STBA",
        )

        // Expect that we have only cancelled one of the two STBA trips
        expect(remainingUncancelledTrips).toHaveLength(1)
        expect(remainingUncancelledTrips[0].arrivalTime).toBe(1199541600)
      })

      test("with skipped stop on multiple days using ambiguous start_date", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "STBA",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "STAGECOACH",
                scheduleRelationship:
                  GtfsRt.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED,
              },
            ],
          },
        ])

        const trips = await getTripSchedule()
        const remainingUncancelledTrips = trips.filter(
          (trip) => trip.tripId === "testfeed:STBA",
        )

        // Expect that we have only cancelled one of the two STBA trips
        expect(remainingUncancelledTrips).toHaveLength(1)
        expect(remainingUncancelledTrips[0].arrivalTime).toBe(1199541600)
      })

      test("with time update more than 90 minutes deviated from schedule", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "STBA",
              startDate: "20080104",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "STAGECOACH",
                arrival: {
                  time: 1199460700,
                },
              },
            ],
          },
        ])

        const trips = await getTripSchedule()
        expect(
          trips.some(
            (trip) =>
              trip.tripId === "testfeed:STBA" &&
              trip.arrivalTime === 1199460700,
          ),
        ).toBe(false)
        expect(
          trips.some(
            (trip) => trip.tripId === "testfeed:STBA" && trip.isRealtime,
          ),
        ).toBe(false)
      })

      test.each(["arrival", "departure"])(
        "with %s time update",
        async (arrivalOrDeparture: string) => {
          fakeGtfs.setTripUpdates([
            {
              trip: {
                tripId: "STBA",
                startDate: "20080104",
                scheduleRelationship:
                  GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
              },
              stopTimeUpdate: [
                {
                  stopId: "STAGECOACH",
                  [arrivalOrDeparture]: {
                    time: 1199455230,
                  },
                },
              ],
              vehicle: {
                id: "5097",
                label: "411",
              },
            },
          ])

          const trips = await getTripSchedule()
          const trip = trips.find((trip) => trip.tripId === "testfeed:STBA")

          expect(trip).toBeDefined()
          expect(trip!.arrivalTime).toBe(1199455230)
          expect(trip!.departureTime).toBe(1199455230)
          expect(trip!.vehicle).toBe("411")
          expect(trip!.isRealtime).toBe(true)
        },
      )

      test("with different arrival and departure time updates", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "STBA",
              startDate: "20080104",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "STAGECOACH",
                arrival: {
                  time: 1199455230,
                },
                departure: {
                  time: 1199455260,
                },
              },
            ],
            vehicle: {
              id: "5097",
              label: "411",
            },
          },
        ])

        const trips = await getTripSchedule()
        const trip = trips.find((trip) => trip.tripId === "testfeed:STBA")

        expect(trip).toBeDefined()
        expect(trip!.arrivalTime).toBe(1199455230)
        expect(trip!.departureTime).toBe(1199455260)
        expect(trip!.vehicle).toBe("411")
        expect(trip!.isRealtime).toBe(true)
      })

      test.each(["arrival", "departure"])(
        "with %s delay",
        async (arrivalOrDeparture: string) => {
          fakeGtfs.setTripUpdates([
            {
              trip: {
                tripId: "STBA",
                startDate: "20080104",
                scheduleRelationship:
                  GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
              },
              stopTimeUpdate: [
                {
                  stopId: "STAGECOACH",
                  [arrivalOrDeparture]: {
                    delay: 30,
                  },
                },
              ],
              vehicle: {
                id: "5097",
                label: "411",
              },
            },
          ])

          const trips = await getTripSchedule()
          const trip = trips.find((trip) => trip.tripId === "testfeed:STBA")

          expect(trip).toBeDefined()
          expect(trip!.arrivalTime).toBe(1199455230)
          expect(trip!.departureTime).toBe(1199455230)
          expect(trip!.vehicle).toBe("411")
          expect(trip!.isRealtime).toBe(true)
        },
      )

      test("with different arrival and departure delays", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "STBA",
              startDate: "20080104",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "STAGECOACH",
                arrival: {
                  delay: 30,
                },
                departure: {
                  delay: 60,
                },
              },
            ],
            vehicle: {
              id: "5097",
              label: "411",
            },
          },
        ])

        const trips = await getTripSchedule()
        const trip = trips.find((trip) => trip.tripId === "testfeed:STBA")

        expect(trip).toBeDefined()
        expect(trip!.arrivalTime).toBe(1199455230) // + 30
        expect(trip!.departureTime).toBe(1199455260) // + 60
        expect(trip!.vehicle).toBe("411")
        expect(trip!.isRealtime).toBe(true)
      })

      test("with cancelled trip", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "AAMV1",
              startDate: "20080105",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.CANCELED,
            },
          },
        ])

        const trips = await getTripSchedule()
        expect(trips.some((trip) => trip.tripId === "testfeed:AAMV1")).toBe(
          false,
        )
      })

      test("with update to overnight trip (crossing midnight)", async () => {
        mockDateTimeNow.mockReturnValue(new Date("2008-01-05T08:25:00.000Z"))

        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "STBA_OVERNIGHT",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "STAGECOACH",
                arrival: {
                  time: 1199521830,
                },
              },
            ],
          },
        ])

        const trips = await getTripSchedule()
        const overnightTrips = trips.filter(
          (trip) => trip.tripId === "testfeed:STBA_OVERNIGHT",
        )

        expect(overnightTrips).toHaveLength(2)

        expect(overnightTrips[0].arrivalTime).toBe(1199521830)
        expect(overnightTrips[0].departureTime).toBe(1199521830)
        expect(overnightTrips[0].isRealtime).toBe(true)

        expect(overnightTrips[1].arrivalTime).toBe(1199608200)
        expect(overnightTrips[1].departureTime).toBe(1199608200)
        expect(overnightTrips[1].isRealtime).toBe(false)
      })

      test("with stop time update having NO_DATA", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "AAMV2",
              startDate: "20080105",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "BEATTY_AIRPORT",
                scheduleRelationship:
                  GtfsRt.TripUpdate.StopTimeUpdate.ScheduleRelationship.NO_DATA,
              },
            ],
          },
        ])

        const trips = await getTripSchedule()
        expect(
          trips.find((trip) => trip.tripId === "testfeed:AAMV2")?.isRealtime,
        ).toBe(false)
      })

      test("with fallback stop time update having NO_DATA", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "CITY1",
              startDate: "20080104",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopSequence: 1,
                arrival: {
                  delay: 60,
                },
              },
              {
                stopSequence: 2,
                scheduleRelationship:
                  GtfsRt.TripUpdate.StopTimeUpdate.ScheduleRelationship.NO_DATA,
                arrival: {
                  delay: 90, // More recent delay
                },
              },
            ],
            vehicle: {
              id: "53967",
              label: "1594",
            },
          },
        ])

        const trips = await getTripSchedule("testfeed:CITY,testfeed:NADAV")
        const trip = trips.find((trip) => trip.tripId === "testfeed:CITY1")
        expect(trip).toBeDefined()

        // Should use the 60s delay from stop sequence 1
        // since stop sequence 2 has NO_DATA and should be ignored
        const scheduledTimeArrivalTime = 1199455920
        const scheduledDepartureTime = 1199456040
        expect(trip!.arrivalTime).toBe(scheduledTimeArrivalTime + 60)
        expect(trip!.departureTime).toBe(scheduledDepartureTime + 60)
        expect(trip!.vehicle).toBe("1594")
        expect(trip!.isRealtime).toBe(true)
      })

      test("with skipped stop by stop_id", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "AAMV2",
              startDate: "20080105",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "BEATTY_AIRPORT",
                scheduleRelationship:
                  GtfsRt.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED,
              },
            ],
          },
          {
            trip: {
              tripId: "AAMV3",
              startDate: "20080105",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopId: "SOME_OTHER_STOP",
                scheduleRelationship:
                  GtfsRt.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED,
              },
            ],
          },
        ])

        const trips = await getTripSchedule()
        expect(trips.some((trip) => trip.tripId === "testfeed:AAMV2")).toBe(
          false,
        )

        expect(trips.some((trip) => trip.tripId === "testfeed:AAMV3")).toBe(
          true,
        )
      })

      test("with skipped stop by stop_sequence", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "AAMV2",
              startDate: "20080105",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopSequence: 2, // stop_id: BEATTY_AIRPORT
                scheduleRelationship:
                  GtfsRt.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED,
              },
            ],
          },
          {
            trip: {
              tripId: "AAMV3",
              startDate: "20080105",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopSequence: 2, // stop_id: AMV
                scheduleRelationship:
                  GtfsRt.TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED,
              },
            ],
          },
        ])

        const trips = await getTripSchedule()
        expect(trips.some((trip) => trip.tripId === "testfeed:AAMV2")).toBe(
          false,
        )

        expect(trips.some((trip) => trip.tripId === "testfeed:AAMV3")).toBe(
          true,
        )
      })

      // Tests for fallback delay from previous stop updates
      test("with fallback delay from previous stop", async () => {
        const delaySeconds = 120
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "CITY1",
              startDate: "20080104",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopSequence: 0,
                arrival: {
                  delay: delaySeconds,
                },
              },
              // No update for stopSequence: 2, should use fallback
            ],
            vehicle: {
              id: "53967",
              label: "1594",
            },
          },
        ])

        const trips = await getTripSchedule("testfeed:CITY,testfeed:NADAV")
        const trip = trips.find((trip) => trip.tripId === "testfeed:CITY1")
        expect(trip).toBeDefined()

        // Should use the 120s delay from previous stop
        const scheduledTimeArrivalTime = 1199455920
        const scheduledDepartureTime = 1199456040
        expect(trip!.arrivalTime).toBe(scheduledTimeArrivalTime + delaySeconds)
        expect(trip!.departureTime).toBe(scheduledDepartureTime + delaySeconds)
        expect(trip!.vehicle).toBe("1594")
        expect(trip!.isRealtime).toBe(true)
      })

      test("with fallback delay when multiple previous stops exist", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "CITY1",
              startDate: "20080104",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopSequence: 1,
                arrival: {
                  delay: 60,
                },
              },
              {
                stopSequence: 2,
                arrival: {
                  delay: 90, // More recent delay
                },
              },
            ],
            vehicle: {
              id: "53967",
              label: "1594",
            },
          },
        ])

        const trips = await getTripSchedule("testfeed:CITY,testfeed:NADAV")
        const trip = trips.find((trip) => trip.tripId === "testfeed:CITY1")
        expect(trip).toBeDefined()

        // Should use the 90s delay from stop sequence 2
        const scheduledTimeArrivalTime = 1199455920
        const scheduledDepartureTime = 1199456040
        expect(trip!.arrivalTime).toBe(scheduledTimeArrivalTime + 90)
        expect(trip!.departureTime).toBe(scheduledDepartureTime + 90)
        expect(trip!.vehicle).toBe("1594")
        expect(trip!.isRealtime).toBe(true)
      })

      test("without fallback when no previous stop updates exist", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "CITY1",
              startDate: "20080104",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopSequence: 4, // Update for a LATER stop (DADAN)
                arrival: {
                  delay: 120,
                },
              },
            ],
            vehicle: {
              id: "53967",
              label: "1594",
            },
          },
        ])

        const trips = await getTripSchedule("testfeed:CITY,testfeed:NADAV")
        const trip = trips.find((trip) => trip.tripId === "testfeed:CITY1")
        expect(trip).toBeDefined()

        // Should use scheduled time (1199455920) because update is for a later stop
        expect(trip!.arrivalTime).toBe(1199455920)
        expect(trip!.vehicle).toBeNull()
        expect(trip!.isRealtime).toBe(false)
      })

      test("with fallback delay respects 90m deviation limit", async () => {
        fakeGtfs.setTripUpdates([
          {
            trip: {
              tripId: "CITY1",
              startDate: "20080104",
              scheduleRelationship:
                GtfsRt.TripDescriptor.ScheduleRelationship.SCHEDULED,
            },
            stopTimeUpdate: [
              {
                stopSequence: 1, // Update for an EARLIER stop (STAGECOACH)
                arrival: {
                  delay: 6000, // 100 minutes delay - exceeds 90m limit
                },
              },
            ],
            vehicle: {
              id: "53967",
              label: "1594",
            },
          },
        ])

        const trips = await getTripSchedule("testfeed:CITY,testfeed:NADAV")
        const trip = trips.find((trip) => trip.tripId === "testfeed:CITY1")
        expect(trip).toBeDefined()

        // Should fall back to scheduled time due to excessive deviation (> 90m)
        expect(trip!.arrivalTime).toBe(1199455920)
        expect(trip!.vehicle).toBeNull()
        expect(trip!.isRealtime).toBe(false)
      })
    })
  })
})
