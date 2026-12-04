import { transit_realtime as GtfsRt } from "gtfs-realtime-bindings"
import protobuf from "protobufjs/minimal"

// Field numbers from gtfs-realtime.proto
// https://github.com/google/transit/blob/master/gtfs-realtime/proto/gtfs-realtime.proto
const FEED_MESSAGE_ENTITY = 2 // FeedMessage.entity
const FEED_ENTITY_ID = 1 // FeedEntity.id
const FEED_ENTITY_ALERT = 5 // FeedEntity.alert
const ALERT_IMPACT_PERIOD = 3 // Alert.impact_period
const TIME_RANGE_START = 1 // TimeRange.start
const TIME_RANGE_END = 2 // TimeRange.end

const LENGTH_DELIMITED = 2

/**
 * The impact periods of each alert of a GTFS-RT FeedMessage, by entity id:
 * when the disruption itself happens, as opposed to the active (or
 * communication) period, when riders should be told about it.
 *
 * The gtfs-realtime-bindings version this API uses predates the field, so
 * it is read here from the wire format. Alerts without one are left out.
 */
export function decodeImpactPeriods(
  data: Uint8Array,
): Map<string, GtfsRt.ITimeRange[]> {
  const periodsById = new Map<string, GtfsRt.ITimeRange[]>()
  const reader = protobuf.Reader.create(data)

  try {
    while (reader.pos < reader.len) {
      const tag = reader.uint32()
      if (tag >>> 3 === FEED_MESSAGE_ENTITY && (tag & 7) === LENGTH_DELIMITED) {
        const end = reader.uint32() + reader.pos
        const { id, periods } = readEntity(reader, end)
        if (id !== null && periods.length > 0) {
          periodsById.set(id, periods)
        }
        reader.pos = end
      } else {
        reader.skipType(tag & 7)
      }
    }
  } catch (err) {
    // A truncated feed: keep what was read before the cut
    if (!(err instanceof RangeError)) {
      throw err
    }
  }

  return periodsById
}

function readEntity(reader: protobuf.Reader, end: number) {
  let id: string | null = null
  let periods: GtfsRt.ITimeRange[] = []

  while (reader.pos < end) {
    const tag = reader.uint32()
    const field = tag >>> 3
    if (field === FEED_ENTITY_ID && (tag & 7) === LENGTH_DELIMITED) {
      id = reader.string()
    } else if (field === FEED_ENTITY_ALERT && (tag & 7) === LENGTH_DELIMITED) {
      const alertEnd = reader.uint32() + reader.pos
      periods = readAlertImpactPeriods(reader, alertEnd)
      reader.pos = alertEnd
    } else {
      reader.skipType(tag & 7)
    }
  }

  return { id, periods }
}

function readAlertImpactPeriods(
  reader: protobuf.Reader,
  end: number,
): GtfsRt.ITimeRange[] {
  const periods: GtfsRt.ITimeRange[] = []

  while (reader.pos < end) {
    const tag = reader.uint32()
    if (tag >>> 3 === ALERT_IMPACT_PERIOD && (tag & 7) === LENGTH_DELIMITED) {
      const rangeEnd = reader.uint32() + reader.pos
      const period: GtfsRt.ITimeRange = {}
      while (reader.pos < rangeEnd) {
        const rangeTag = reader.uint32()
        if (rangeTag >>> 3 === TIME_RANGE_START && (rangeTag & 7) === 0) {
          period.start = toNumber(reader.uint64())
        } else if (rangeTag >>> 3 === TIME_RANGE_END && (rangeTag & 7) === 0) {
          period.end = toNumber(reader.uint64())
        } else {
          reader.skipType(rangeTag & 7)
        }
      }
      reader.pos = rangeEnd
      periods.push(period)
    } else {
      reader.skipType(tag & 7)
    }
  }

  return periods
}

/** protobufjs gives a Long when the long package is installed, else a number */
function toNumber(value: protobuf.Long | number): number {
  return typeof value === "number"
    ? value
    : protobuf.util.LongBits.from(value).toNumber(true)
}
