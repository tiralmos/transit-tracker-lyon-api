import * as turf from "@turf/turf"

/**
 * Paths of the lines in the streets, from a source other than the GTFS, and
 * how to fit a line's stops onto them.
 *
 * TCL's GTFS has no shapes.txt. Grand Lyon publishes the traces of every TCL
 * line instead (one per direction and variant), as open data on its WFS:
 * layers tcl_sytral.tcllignemf_2_0_0 (metro, funicular), tcllignetram_2_0_0,
 * tcllignebus_2_0_0 and the Navigone one.
 */

export type LonLat = [number, number]

export interface LineTrace {
  /** The line's public name, as in routes.route_short_name (e.g. "C13") */
  line: string
  direction: string | null
  family: string | null
  name: string | null
  color: string | null
  origin: string | null
  destination: string | null
  /** One array of [lon, lat] points per part of the trace */
  coordinates: LonLat[][]
}

/** About 2 m: the traces are drawn with a point every few meters */
const TRACE_SIMPLIFY_TOLERANCE = 0.00002

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const result = String(value).trim()
  return result === "" ? null : result
}

/** "#E2001A", "e2001a" or "226 0 26" to "E2001A" */
export function normalizeTraceColor(value: unknown): string | null {
  const raw = text(value)
  if (!raw) return null

  const hex = raw.replace(/^#/, "")
  if (/^[0-9a-f]{6}$/i.test(hex)) return hex.toUpperCase()

  const channels = raw.match(/\d+/g)
  if (channels?.length === 3 && channels.every((c) => Number(c) <= 255)) {
    return channels
      .map((c) => Number(c).toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  }

  return null
}

/** "20260906", "2026-09-06" or "2026-09-06T00:00:00Z" to "2026-09-06" */
export function normalizeTraceDate(value: unknown): string | null {
  const raw = text(value)
  if (!raw) return null
  const match = raw.match(/^(\d{4})-?(\d{2})-?(\d{2})/)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null
}

function isLonLat(point: unknown): point is number[] {
  return (
    Array.isArray(point) &&
    point.length >= 2 &&
    typeof point[0] === "number" &&
    typeof point[1] === "number" &&
    Number.isFinite(point[0]) &&
    Number.isFinite(point[1])
  )
}

/**
 * The parts of a LineString or MultiLineString, as [lon, lat]. Points given
 * as [lat, lon] (some WFS versions do that for EPSG:4326) are swapped back.
 * Null when the coordinates aren't longitudes and latitudes at all (a
 * projected coordinate system).
 */
function geometryParts(geometry: any): LonLat[][] | null {
  if (!geometry || typeof geometry !== "object") return null

  let parts: unknown[]
  if (geometry.type === "LineString") {
    parts = [geometry.coordinates]
  } else if (geometry.type === "MultiLineString") {
    parts = geometry.coordinates
  } else {
    return null
  }
  if (!Array.isArray(parts)) return null

  const points = parts.flatMap((part) =>
    Array.isArray(part) ? part.filter(isLonLat) : [],
  )
  if (points.length === 0) return null

  const fits = (lonIndex: number) =>
    points.every(
      (point) =>
        Math.abs(point[lonIndex]) <= 180 && Math.abs(point[1 - lonIndex]) <= 90,
    )
  // Around Lyon, a latitude (45.7) is bigger than a longitude (4.8): when
  // both orders fit, trust the GeoJSON order unless it's clearly swapped.
  const swapped =
    !fits(0) ||
    (fits(1) &&
      points.every((point) => Math.abs(point[0]) > Math.abs(point[1])) &&
      points.every((point) => Math.abs(point[0]) > 30))
  if (swapped && !fits(1)) return null

  return parts.flatMap((part) => {
    if (!Array.isArray(part)) return []
    const coordinates = part
      .filter(isLonLat)
      .map(
        (point) =>
          (swapped ? [point[1], point[0]] : [point[0], point[1]]) as LonLat,
      )
    return coordinates.length >= 2 ? [coordinates] : []
  })
}

function round(value: number) {
  return Math.round(value * 1e6) / 1e6
}

function simplifyPart(part: LonLat[]): LonLat[] {
  const simplified = turf.simplify(turf.lineString(part), {
    tolerance: TRACE_SIMPLIFY_TOLERANCE,
    highQuality: false,
  }).geometry.coordinates as LonLat[]
  return simplified.map(([lon, lat]) => [round(lon), round(lat)])
}

/**
 * Reads the GeoJSON features of Grand Lyon's TCL line layers. Traces that
 * ended before `today` or start after it are left out, and so are features
 * without a line name or usable geometry.
 *
 * @param today YYYY-MM-DD
 */
export function parseGrandLyonTraces(
  features: readonly unknown[],
  today: string,
): LineTrace[] {
  const traces: LineTrace[] = []

  for (const feature of features) {
    if (!feature || typeof feature !== "object") continue
    const properties: Record<string, unknown> =
      (feature as any).properties ?? {}

    const line = text(properties.ligne) ?? text(properties.code_ligne)
    if (!line) continue

    const validFrom = normalizeTraceDate(properties.date_debut)
    const validTo = normalizeTraceDate(properties.date_fin)
    if ((validFrom && validFrom > today) || (validTo && validTo < today)) {
      continue
    }

    const parts = geometryParts((feature as any).geometry)
    if (!parts || parts.length === 0) continue

    traces.push({
      line,
      direction: text(properties.sens),
      family: text(properties.famille_transport),
      name: text(properties.nom_trace),
      color:
        normalizeTraceColor(properties.couleur_hex) ??
        normalizeTraceColor(properties.couleur),
      origin: text(properties.nom_origine),
      destination: text(properties.nom_destination),
      coordinates: parts.map(simplifyPart),
    })
  }

  return traces
}

// --- Fitting a pattern's stops onto the traces

/** A stop farther than this from a trace isn't on it */
const MAX_STOP_DISTANCE_METERS = 60

/**
 * The trace between two stops can't be much longer than the straight line
 * between them; if it is, it's another branch or a loop of the line.
 */
const MAX_DETOUR_RATIO = 3
const MAX_DETOUR_EXTRA_METERS = 300

const METERS_PER_DEGREE_LAT = 110_574

interface Projected {
  /** Points in meters on a flat plane around the line */
  xy: [number, number][]
  /** Distance along the part at each point, in meters */
  along: number[]
  coordinates: LonLat[]
}

interface Position {
  /** Index of the segment the projection falls on */
  segment: number
  /** Fraction along that segment */
  t: number
  /** Distance along the part, in meters */
  along: number
  distance: number
}

class Plane {
  private readonly metersPerDegreeLon: number

  constructor(latitude: number) {
    this.metersPerDegreeLon =
      111_320 * Math.cos((latitude * Math.PI) / 180) || 1
  }

  xy([lon, lat]: LonLat): [number, number] {
    return [lon * this.metersPerDegreeLon, lat * METERS_PER_DEGREE_LAT]
  }

  project(coordinates: LonLat[]): Projected {
    const xy = coordinates.map((point) => this.xy(point))
    const along = [0]
    for (let i = 1; i < xy.length; i++) {
      along.push(
        along[i - 1] +
          Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]),
      )
    }
    return { xy, along, coordinates }
  }
}

/**
 * The point of segment i closest to `point`, at or after `from` (meters
 * along). Null when the closest point is before `from`: the segment runs
 * past `point` before reaching `from`, it doesn't pass by it after.
 */
function projectOnSegment(
  part: Projected,
  i: number,
  point: [number, number],
  from: number,
): Position | null {
  const [ax, ay] = part.xy[i]
  const [bx, by] = part.xy[i + 1]
  const dx = bx - ax
  const dy = by - ay
  const span = dx * dx + dy * dy
  const t =
    span === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((point[0] - ax) * dx + (point[1] - ay) * dy) / span),
        )

  const along = part.along[i] + t * (part.along[i + 1] - part.along[i])
  if (along < from) return null

  const distance = Math.hypot(ax + t * dx - point[0], ay + t * dy - point[1])
  return { segment: i, t, along, distance }
}

/**
 * Each time the part passes by `point` (closer than the stop distance), at
 * or after `from`: the closest position of each pass. A trace can pass by a
 * stop more than once, e.g. a loop at the end of a line.
 */
function passesBy(
  part: Projected,
  point: [number, number],
  from = -1,
): Position[] {
  const passes: Position[] = []
  let current: Position | null = null

  for (let i = 0; i < part.xy.length - 1; i++) {
    if (part.along[i + 1] < from) continue

    const position = projectOnSegment(part, i, point, from)
    if (!position || position.distance > MAX_STOP_DISTANCE_METERS) {
      if (current) passes.push(current)
      current = null
    } else if (!current || position.distance < current.distance) {
      current = position
    }
  }
  if (current) passes.push(current)

  return passes
}

function interpolate(part: Projected, position: Position): LonLat {
  const a = part.coordinates[position.segment]
  const b = part.coordinates[position.segment + 1] ?? a
  return [
    round(a[0] + (b[0] - a[0]) * position.t),
    round(a[1] + (b[1] - a[1]) * position.t),
  ]
}

/** The part of the trace between two positions, both ends included. */
function slice(part: Projected, from: Position, to: Position): LonLat[] {
  return [
    interpolate(part, from),
    ...part.coordinates.slice(from.segment + 1, to.segment + 1),
    interpolate(part, to),
  ]
}

function samePoint(a: LonLat, b: LonLat) {
  return Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7
}

/**
 * The path of a stop sequence along the line's traces. Between each pair of
 * stops, it follows the trace that passes by both stops in that order (so
 * each direction follows its own streets), or a straight line when none
 * does. Null when no part of the path could follow a trace.
 */
export function fitStopsToTraces(
  stops: readonly LonLat[],
  traces: readonly LonLat[][],
): LonLat[] | null {
  if (stops.length < 2 || traces.length === 0) return null

  const plane = new Plane(stops[0][1])
  const usable = traces.filter((part) => part.length >= 2)
  const forward = usable.map((part) => plane.project(part))
  // Used only where no trace runs the right way: a line with a single
  // published trace (often the case for metro and tram, whose two
  // directions share the tracks) still gets its other direction drawn.
  const backward = usable.map((part) => plane.project([...part].reverse()))
  const stopXy = stops.map((stop) => plane.xy(stop))

  const path: LonLat[] = []
  const push = (points: LonLat[]) => {
    for (const point of points) {
      if (path.length === 0 || !samePoint(path[path.length - 1], point)) {
        path.push(point)
      }
    }
  }

  const bestBetween = (
    parts: Projected[],
    a: [number, number],
    b: [number, number],
  ) => {
    const straight = Math.hypot(b[0] - a[0], b[1] - a[1])
    const maxLength = straight * MAX_DETOUR_RATIO + MAX_DETOUR_EXTRA_METERS

    let best: { part: Projected; from: Position; to: Position } | null = null
    let bestLength = Infinity

    for (const part of parts) {
      for (const from of passesBy(part, a)) {
        // The first time the trace then passes by the next stop
        const [to] = passesBy(part, b, from.along)
        if (!to) continue

        const length = to.along - from.along
        if (length > maxLength) continue
        if (length < bestLength) {
          best = { part, from, to }
          bestLength = length
        }
      }
    }

    return best
  }

  let followed = 0

  for (let i = 0; i < stops.length - 1; i++) {
    const best =
      bestBetween(forward, stopXy[i], stopXy[i + 1]) ??
      bestBetween(backward, stopXy[i], stopXy[i + 1])

    if (best) {
      followed++
      push(slice(best.part, best.from, best.to))
    } else {
      push([stops[i], stops[i + 1]])
    }
  }

  return followed > 0 && path.length >= 2 ? path : null
}
