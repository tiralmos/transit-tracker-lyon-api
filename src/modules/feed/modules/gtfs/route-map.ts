import * as turf from "@turf/turf"
import type {
  RoutePattern,
  RouteSummary,
} from "src/modules/feed/interfaces/feed-provider.interface"

export interface RouteRow {
  route_id: string
  route_short_name: string | null
  route_long_name: string | null
  route_color: string | null
  route_text_color: string | null
  route_type: number | null
  route_sort_order: number | null
}

export interface PatternRow {
  direction_id: number | null
  stop_ids: string[] | null
  trip_count: number
  shape_id: string | null
  headsign: string | null
}

export interface ShapePointRow {
  shape_id: string
  shape_pt_lat: number
  shape_pt_lon: number
}

/** About 1 m: drops points that change nothing at the zoom levels used */
const SHAPE_SIMPLIFY_TOLERANCE = 0.00001

export function normalizeColor(color: string | null | undefined) {
  return color?.replaceAll("#", "").trim() || null
}

export function routeName(
  shortName: string | null | undefined,
  longName: string | null | undefined,
) {
  return (
    (!shortName || shortName.trim() === "" ? longName : shortName) ??
    "Unnamed Route"
  )
}

export function toRouteSummary(row: RouteRow): RouteSummary {
  const longName = row.route_long_name?.trim() || null
  return {
    routeId: row.route_id,
    name: routeName(row.route_short_name, longName),
    longName,
    color: normalizeColor(row.route_color),
    textColor: normalizeColor(row.route_text_color),
    type: row.route_type ?? null,
    sortOrder: row.route_sort_order ?? null,
  }
}

function round(value: number) {
  return Math.round(value * 1e6) / 1e6
}

/** Groups shape points by shape, simplified, as [lon, lat] pairs. */
export function buildShapes(points: readonly ShapePointRow[]) {
  const shapes = new Map<string, [number, number][]>()

  for (const point of points) {
    let shape = shapes.get(point.shape_id)
    if (!shape) {
      shape = []
      shapes.set(point.shape_id, shape)
    }
    shape.push([round(point.shape_pt_lon), round(point.shape_pt_lat)])
  }

  for (const [shapeId, coordinates] of shapes) {
    if (coordinates.length < 2) {
      shapes.delete(shapeId)
      continue
    }

    const simplified = turf.simplify(turf.lineString(coordinates), {
      tolerance: SHAPE_SIMPLIFY_TOLERANCE,
      highQuality: false,
    })
    shapes.set(shapeId, simplified.geometry.coordinates as [number, number][])
  }

  return shapes
}

/**
 * Turns the distinct stop sequences of a line into patterns. Consecutive
 * duplicate stops (some feeds list a stop twice for a timing point) are
 * merged. Patterns are ordered by direction, then by trip count.
 */
export function buildPatterns(
  rows: readonly PatternRow[],
  shapes: ReadonlyMap<string, [number, number][]>,
  cleanHeadsign: (headsign: string) => string,
): RoutePattern[] {
  const merged = new Map<string, RoutePattern>()

  for (const row of rows) {
    const stopIds = (row.stop_ids ?? []).filter(
      (stopId, index, all) => index === 0 || all[index - 1] !== stopId,
    )
    if (stopIds.length === 0) {
      continue
    }

    const key = `${row.direction_id}|${stopIds.join("|")}`
    const existing = merged.get(key)
    if (existing) {
      existing.tripCount += row.trip_count
      continue
    }

    merged.set(key, {
      patternId: "",
      directionId: row.direction_id,
      headsign: cleanHeadsign(row.headsign ?? ""),
      tripCount: row.trip_count,
      stopIds,
      shape: (row.shape_id && shapes.get(row.shape_id)) || null,
    })
  }

  const patterns = Array.from(merged.values()).sort(
    (a, b) =>
      (a.directionId ?? Number.MAX_SAFE_INTEGER) -
        (b.directionId ?? Number.MAX_SAFE_INTEGER) || b.tripCount - a.tripCount,
  )

  const countByDirection = new Map<number | null, number>()
  for (const pattern of patterns) {
    const index = countByDirection.get(pattern.directionId) ?? 0
    countByDirection.set(pattern.directionId, index + 1)
    pattern.patternId = `${pattern.directionId ?? "x"}-${index}`
  }

  return patterns
}
