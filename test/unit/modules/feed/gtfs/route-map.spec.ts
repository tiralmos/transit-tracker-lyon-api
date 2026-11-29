import {
  buildPatterns,
  buildShapes,
  toRouteSummary,
} from "src/modules/feed/modules/gtfs/route-map"

describe("route map", () => {
  describe("toRouteSummary", () => {
    it("uses the long name when there is no short name", () => {
      expect(
        toRouteSummary({
          route_id: "R1",
          route_short_name: " ",
          route_long_name: "Navette",
          route_color: "#e2001a",
          route_text_color: "FFFFFF ",
          route_type: 3,
          route_sort_order: null,
        }),
      ).toEqual({
        routeId: "R1",
        name: "Navette",
        longName: "Navette",
        color: "e2001a",
        textColor: "FFFFFF",
        type: 3,
        sortOrder: null,
      })
    })
  })

  describe("buildShapes", () => {
    it("groups points by shape as [lon, lat] and drops points on a straight line", () => {
      const shapes = buildShapes([
        { shape_id: "a", shape_pt_lat: 45.0, shape_pt_lon: 4.8 },
        { shape_id: "a", shape_pt_lat: 45.0005, shape_pt_lon: 4.8 },
        { shape_id: "a", shape_pt_lat: 45.001, shape_pt_lon: 4.8 },
        { shape_id: "b", shape_pt_lat: 45.0, shape_pt_lon: 4.8 },
        { shape_id: "b", shape_pt_lat: 45.001, shape_pt_lon: 4.801 },
      ])

      expect(shapes.get("a")).toEqual([
        [4.8, 45.0],
        [4.8, 45.001],
      ])
      expect(shapes.get("b")).toEqual([
        [4.8, 45.0],
        [4.801, 45.001],
      ])
    })

    it("leaves out shapes with a single point", () => {
      const shapes = buildShapes([
        { shape_id: "a", shape_pt_lat: 45.0, shape_pt_lon: 4.8 },
      ])
      expect(shapes.has("a")).toBe(false)
    })
  })

  describe("buildPatterns", () => {
    const clean = (headsign: string) => headsign.replace(/^C3 /, "")

    it("orders patterns by direction then trip count, and numbers them per direction", () => {
      const patterns = buildPatterns(
        [
          {
            direction_id: 1,
            stop_ids: ["C", "B", "A"],
            trip_count: 10,
            shape_id: null,
            headsign: "C3 A",
          },
          {
            direction_id: 0,
            stop_ids: ["A", "B"],
            trip_count: 3,
            shape_id: null,
            headsign: "C3 B",
          },
          {
            direction_id: 0,
            stop_ids: ["A", "B", "C"],
            trip_count: 12,
            shape_id: "s1",
            headsign: "C3 C",
          },
        ],
        new Map([
          [
            "s1",
            [
              [4.8, 45],
              [4.9, 45.1],
            ],
          ],
        ]),
        clean,
      )

      expect(
        patterns.map((p) => [p.patternId, p.headsign, p.tripCount]),
      ).toEqual([
        ["0-0", "C", 12],
        ["0-1", "B", 3],
        ["1-0", "A", 10],
      ])
      expect(patterns[0].shape).toEqual([
        [4.8, 45],
        [4.9, 45.1],
      ])
      expect(patterns[1].shape).toBeNull()
    })

    it("merges consecutive duplicate stops and the patterns that become equal", () => {
      const patterns = buildPatterns(
        [
          {
            direction_id: 0,
            stop_ids: ["A", "A", "B"],
            trip_count: 2,
            shape_id: null,
            headsign: "B",
          },
          {
            direction_id: 0,
            stop_ids: ["A", "B"],
            trip_count: 5,
            shape_id: null,
            headsign: "B",
          },
        ],
        new Map(),
        clean,
      )

      expect(patterns).toHaveLength(1)
      expect(patterns[0].stopIds).toEqual(["A", "B"])
      expect(patterns[0].tripCount).toBe(7)
    })

    it("puts patterns without a direction last", () => {
      const patterns = buildPatterns(
        [
          {
            direction_id: null,
            stop_ids: ["A", "B"],
            trip_count: 50,
            shape_id: null,
            headsign: null,
          },
          {
            direction_id: 0,
            stop_ids: ["B", "A"],
            trip_count: 1,
            shape_id: null,
            headsign: "A",
          },
        ],
        new Map(),
        clean,
      )

      expect(patterns.map((p) => p.patternId)).toEqual(["0-0", "x-0"])
      expect(patterns[1].headsign).toBe("")
    })
  })
})
