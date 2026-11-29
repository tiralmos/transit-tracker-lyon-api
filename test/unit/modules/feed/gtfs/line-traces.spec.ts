import {
  fitStopsToTraces,
  normalizeTraceColor,
  normalizeTraceDate,
  parseGrandLyonTraces,
  type LonLat,
} from "src/modules/feed/modules/gtfs/line-traces"
import { pickGrandLyonLayers } from "src/modules/feed/modules/gtfs/sync/line-traces-sync.service"
import { describe, expect, it } from "vitest"

function feature(properties: Record<string, unknown>, geometry?: unknown) {
  return {
    type: "Feature",
    properties: {
      ligne: "C13",
      sens: "Aller",
      famille_transport: "BUS",
      nom_trace: "Grange Blanche - Montessuy",
      couleur_hex: "#c20344",
      nom_origine: "Grange Blanche",
      nom_destination: "Montessuy",
      ...properties,
    },
    geometry: geometry ?? {
      type: "MultiLineString",
      coordinates: [
        [
          [4.83, 45.75],
          [4.84, 45.75],
        ],
      ],
    },
  }
}

describe("parseGrandLyonTraces", () => {
  it("reads a trace", () => {
    expect(parseGrandLyonTraces([feature({})], "2026-11-29")).toEqual([
      {
        line: "C13",
        direction: "Aller",
        family: "BUS",
        name: "Grange Blanche - Montessuy",
        color: "C20344",
        origin: "Grange Blanche",
        destination: "Montessuy",
        coordinates: [
          [
            [4.83, 45.75],
            [4.84, 45.75],
          ],
        ],
      },
    ])
  })

  it("leaves out traces not valid today, and keeps those without dates", () => {
    const traces = parseGrandLyonTraces(
      [
        feature({ ligne: "past", date_fin: "20261128" }),
        feature({ ligne: "future", date_debut: "2026-12-01" }),
        feature({ ligne: "current", date_debut: "20260906", date_fin: null }),
        feature({ ligne: "undated" }),
        feature({ ligne: "last-day", date_fin: "2026-11-29T00:00:00Z" }),
      ],
      "2026-11-29",
    )
    expect(traces.map((trace) => trace.line)).toEqual([
      "current",
      "undated",
      "last-day",
    ])
  })

  it("leaves out features without a line name or a usable geometry", () => {
    const traces = parseGrandLyonTraces(
      [
        feature({ ligne: null, code_ligne: null }),
        feature({ ligne: "  " }),
        feature({}, { type: "Point", coordinates: [4.83, 45.75] }),
        feature({}, { type: "LineString", coordinates: [[4.83, 45.75]] }),
        // Projected coordinates (CC46), not longitudes and latitudes
        feature(
          {},
          {
            type: "LineString",
            coordinates: [
              [1842000, 5176000],
              [1843000, 5176000],
            ],
          },
        ),
        null,
      ],
      "2026-11-29",
    )
    expect(traces).toEqual([])
  })

  it("reads LineStrings and swaps [lat, lon] points back", () => {
    const [trace] = parseGrandLyonTraces(
      [
        feature(
          {},
          {
            type: "LineString",
            coordinates: [
              [45.75, 4.83],
              [45.76, 4.84],
            ],
          },
        ),
      ],
      "2026-11-29",
    )
    expect(trace.coordinates).toEqual([
      [
        [4.83, 45.75],
        [4.84, 45.76],
      ],
    ])
  })

  it("simplifies traces drawn with a point every meter", () => {
    const dense = Array.from(
      { length: 1001 },
      (_, i) => [4.83 + i * 0.00001, 45.75] as LonLat,
    )
    const [trace] = parseGrandLyonTraces(
      [feature({}, { type: "LineString", coordinates: dense })],
      "2026-11-29",
    )
    expect(trace.coordinates[0]).toEqual([
      [4.83, 45.75],
      [4.84, 45.75],
    ])
  })
})

describe("normalizeTraceColor", () => {
  it.each([
    ["#e2001a", "E2001A"],
    ["E2001A", "E2001A"],
    ["226 0 26", "E2001A"],
    ["rgb(226,0,26)", "E2001A"],
    ["", null],
    [null, null],
    ["red", null],
    ["300 0 0", null],
  ])("%s → %s", (input, expected) => {
    expect(normalizeTraceColor(input)).toBe(expected)
  })
})

describe("normalizeTraceDate", () => {
  it.each([
    ["20260906", "2026-09-06"],
    ["2026-09-06", "2026-09-06"],
    ["2026-09-06T22:00:00Z", "2026-09-06"],
    ["06/09/2026", null],
    [null, null],
  ])("%s → %s", (input, expected) => {
    expect(normalizeTraceDate(input)).toBe(expected)
  })
})

describe("fitStopsToTraces", () => {
  // An L-shaped street: east along 45.75, then north along 4.85
  const street: LonLat[] = [
    [4.83, 45.75],
    [4.85, 45.75],
    [4.85, 45.77],
  ]

  it("follows the trace between the stops, from stop to stop", () => {
    const path = fitStopsToTraces(
      [
        [4.835, 45.7502],
        [4.85, 45.765],
      ],
      [street],
    )
    expect(path).toEqual([
      [4.835, 45.75],
      [4.85, 45.75],
      [4.85, 45.765],
    ])
  })

  it("prefers the trace that runs in the direction of travel", () => {
    // Two one-way streets: the way there along 45.75, the way back along 45.7505
    const there: LonLat[] = [
      [4.83, 45.75],
      [4.86, 45.75],
    ]
    const back: LonLat[] = [
      [4.86, 45.7505],
      [4.83, 45.7505],
    ]
    const stops: LonLat[] = [
      [4.835, 45.7502],
      [4.855, 45.7502],
    ]

    expect(fitStopsToTraces(stops, [back, there])).toEqual([
      [4.835, 45.75],
      [4.855, 45.75],
    ])
    expect(fitStopsToTraces([...stops].reverse(), [there, back])).toEqual([
      [4.855, 45.7505],
      [4.835, 45.7505],
    ])
  })

  it("uses a trace backwards when none runs the right way", () => {
    expect(
      fitStopsToTraces(
        [
          [4.85, 45.765],
          [4.835, 45.75],
        ],
        [street],
      ),
    ).toEqual([
      [4.85, 45.765],
      [4.85, 45.75],
      [4.835, 45.75],
    ])
  })

  it("draws a straight line where no trace passes by both stops", () => {
    expect(
      fitStopsToTraces(
        [
          [4.835, 45.75],
          [4.845, 45.75],
          [4.9, 45.8],
        ],
        [street],
      ),
    ).toEqual([
      [4.835, 45.75],
      [4.845, 45.75],
      [4.9, 45.8],
    ])
  })

  it("takes the pass of a looping trace that goes the right way", () => {
    // A loop at the end of the line: out east along 45.75, back west along
    // 45.7502. Both legs pass by the stops.
    const loop: LonLat[] = [
      [4.83, 45.75],
      [4.9, 45.75],
      [4.9, 45.7502],
      [4.83, 45.7502],
    ]
    // Going west, with stops a bit closer to the eastbound leg
    expect(
      fitStopsToTraces(
        [
          [4.8402, 45.75005],
          [4.84, 45.75005],
        ],
        [loop],
      ),
    ).toEqual([
      [4.8402, 45.7502],
      [4.84, 45.7502],
    ])
  })

  it("doesn't take a trace that makes a long detour between two stops", () => {
    // One-way: east along 45.75 to 4.9, then back west along 45.7502 but
    // only as far as 4.88
    const trace: LonLat[] = [
      [4.83, 45.75],
      [4.9, 45.75],
      [4.9, 45.7502],
      [4.88, 45.7502],
    ]
    // Going west between two stops near 4.84: the trace only gets there by
    // going to 4.9 and back. The street itself is used (backwards) instead.
    expect(
      fitStopsToTraces(
        [
          [4.8402, 45.7501],
          [4.84, 45.7501],
          [4.86, 45.7501],
        ],
        [trace],
      ),
    ).toEqual([
      [4.8402, 45.75],
      [4.84, 45.75],
      [4.86, 45.75],
    ])
  })

  it("is null when nothing follows a trace", () => {
    expect(
      fitStopsToTraces(
        [
          [5, 46],
          [5.01, 46],
        ],
        [street],
      ),
    ).toBeNull()
    expect(fitStopsToTraces([[4.835, 45.75]], [street])).toBeNull()
    expect(
      fitStopsToTraces(
        [
          [4.835, 45.75],
          [4.84, 45.75],
        ],
        [],
      ),
    ).toBeNull()
  })
})

describe("pickGrandLyonLayers", () => {
  it("keeps the newest version of each TCL line layer", () => {
    const capabilities = `<?xml version="1.0"?>
      <wfs:WFS_Capabilities><FeatureTypeList>
        <FeatureType><Name>sytral:tcl_sytral.tcllignebus</Name></FeatureType>
        <FeatureType><Name>sytral:tcl_sytral.tcllignebus_2_0_0</Name></FeatureType>
        <FeatureType><Name>sytral:tcl_sytral.tcllignemf_2_0_0</Name></FeatureType>
        <FeatureType><Name>sytral:tcl_sytral.tcllignemf_1_0_0</Name></FeatureType>
        <FeatureType><wfs:Name>sytral:tcl_sytral.tcllignenavigone</wfs:Name></FeatureType>
        <FeatureType><Name>sytral:tcl_sytral.tclarret</Name></FeatureType>
        <FeatureType><Name>metropole-de-lyon:adr_voie_lieu.adrcomgl</Name></FeatureType>
      </FeatureTypeList></wfs:WFS_Capabilities>`

    expect(pickGrandLyonLayers(capabilities)).toEqual([
      "sytral:tcl_sytral.tcllignebus_2_0_0",
      "sytral:tcl_sytral.tcllignemf_2_0_0",
      "sytral:tcl_sytral.tcllignenavigone",
    ])
  })
})
