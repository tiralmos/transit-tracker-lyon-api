import {
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Res,
  UseInterceptors,
} from "@nestjs/common"
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
} from "@nestjs/swagger"
import type { Response } from "express"
import { promisify } from "node:util"
import { gzip as gzipCallback } from "node:zlib"
import { InjectFeedProvider } from "src/decorators/feed-provider.decorator"
import { FeedProviderInterceptor } from "src/interceptors/feed-provider.interceptor"
import type { FeedProvider } from "src/modules/feed/interfaces/feed-provider.interface"

const gzip = promisify(gzipCallback)

export class RouteSummaryDto {
  @ApiProperty({ description: "The ID of the route", example: "tcl:C3" })
  routeId!: string

  @ApiProperty({ description: "Short name of the line", example: "C3" })
  name!: string

  @ApiProperty({
    nullable: true,
    type: String,
    description: "Long name of the line, if the feed has one",
    example: "Gare Saint-Paul - Laurent Bonnevay",
  })
  longName!: string | null

  @ApiProperty({
    nullable: true,
    type: String,
    description: "Line color (hex, no #), if the feed has one",
    example: "E2001A",
  })
  color!: string | null

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "Text color on the line color (hex, no #), if the feed has one",
    example: "FFFFFF",
  })
  textColor!: string | null

  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      "GTFS route_type: 0 tram, 1 metro, 2 rail, 3 bus, 4 ferry, 6 aerial lift, 7 funicular, 11 trolleybus. Null if unknown (feed imported before this field existed).",
    example: 3,
  })
  type!: number | null

  @ApiProperty({
    nullable: true,
    type: Number,
    description: "GTFS route_sort_order, if the feed has one",
  })
  sortOrder!: number | null
}

class RoutePatternDto {
  @ApiProperty({
    description: "ID of the pattern within the line",
    example: "0-0",
  })
  patternId!: string

  @ApiProperty({
    nullable: true,
    type: Number,
    description: "GTFS direction_id (0 or 1)",
    example: 0,
  })
  directionId!: number | null

  @ApiProperty({ description: "Destination shown on the vehicles" })
  headsign!: string

  @ApiProperty({
    description: "How many trips of the timetable follow this pattern",
    example: 412,
  })
  tripCount!: number

  @ApiProperty({
    description: "The stops served, in order",
    type: String,
    isArray: true,
  })
  stopIds!: string[]

  @ApiProperty({
    nullable: true,
    description:
      "Path on the map as [lon, lat] pairs, from the feed's shapes. Null if the feed has none: draw straight lines between the stops.",
    type: "array",
    items: { type: "array", items: { type: "number" } },
  })
  shape!: [number, number][] | null
}

class RouteMapStopDto {
  @ApiProperty({ example: "tcl:30001" })
  stopId!: string

  @ApiProperty({ nullable: true, type: String })
  stopCode!: string | null

  @ApiProperty()
  name!: string

  @ApiProperty()
  lat!: number

  @ApiProperty()
  lon!: number
}

class NetworkPathDto {
  @ApiProperty({
    nullable: true,
    type: Number,
    description: "GTFS direction_id (0 or 1)",
  })
  directionId!: number | null

  @ApiProperty({
    description: "The stops of the direction's main pattern, in order",
    type: String,
    isArray: true,
  })
  stopIds!: string[]

  @ApiProperty({
    description:
      "Path as [lon, lat] pairs: the feed's shape, the line's published trace, or straight lines between the stops",
    type: "array",
    items: { type: "array", items: { type: "number" } },
  })
  coordinates!: [number, number][]

  @ApiProperty({
    description:
      "True when the path follows a shape or trace, false when it's straight lines between stops",
  })
  fitted!: boolean
}

class NetworkLineDto {
  @ApiProperty({ type: RouteSummaryDto })
  route!: RouteSummaryDto

  @ApiProperty({
    type: NetworkPathDto,
    isArray: true,
    description: "The line's main route, one per direction",
  })
  paths!: NetworkPathDto[]
}

class NetworkMapDto {
  @ApiProperty({ type: NetworkLineDto, isArray: true })
  lines!: NetworkLineDto[]

  @ApiProperty({
    type: () => RouteMapStopDto,
    isArray: true,
    description: "Every stop the paths use (stopCode is always null here)",
  })
  stops!: RouteMapStopDto[]
}

class RouteMapDto {
  @ApiProperty({ type: RouteSummaryDto })
  route!: RouteSummaryDto

  @ApiProperty({
    type: RoutePatternDto,
    isArray: true,
    description:
      "Distinct stop sequences per direction, most frequent first in each direction",
  })
  patterns!: RoutePatternDto[]

  @ApiProperty({ type: RouteMapStopDto, isArray: true })
  stops!: RouteMapStopDto[]
}

export class VehicleDto {
  @ApiProperty({ example: "tcl:VM:SYTRAL:1234" })
  vehicleId!: string

  @ApiProperty({ nullable: true, type: String })
  tripId!: string | null

  @ApiProperty({ nullable: true, type: Number })
  directionId!: number | null

  @ApiProperty({ nullable: true, type: String, example: "Gare de Vaise" })
  headsign!: string | null

  @ApiProperty({ example: 45.7578 })
  lat!: number

  @ApiProperty({ example: 4.832 })
  lon!: number

  @ApiProperty({
    nullable: true,
    type: Number,
    description: "Degrees clockwise from north",
  })
  bearing!: number | null

  @ApiProperty({
    nullable: true,
    type: String,
    description: "The stop it is at, or heading to",
  })
  stopId!: string | null

  @ApiProperty({ description: "At that stop now, rather than on its way" })
  atStop!: boolean

  @ApiProperty({
    nullable: true,
    type: Number,
    description: "When the feed last heard from it, in Unix time",
  })
  updatedAt!: number | null
}

export class VehiclesDto {
  @ApiProperty({ isArray: true, type: VehicleDto })
  vehicles!: VehicleDto[]
}

@Controller("routes")
@UseInterceptors(FeedProviderInterceptor)
export class RoutesController {
  @Get()
  @ApiOperation({ description: "List every line, across all feeds" })
  @ApiOkResponse({ type: RouteSummaryDto, isArray: true })
  async listRoutes(
    @InjectFeedProvider() provider: FeedProvider,
  ): Promise<RouteSummaryDto[]> {
    return ((await provider.listRoutes?.()) ?? []) as RouteSummaryDto[]
  }

  @Get("network")
  @ApiOperation({
    description:
      "Every line's main route per direction, with their stops, for drawing the whole network on a map",
  })
  @ApiOkResponse({ type: NetworkMapDto })
  async getNetworkMap(
    @InjectFeedProvider() provider: FeedProvider,
    @Headers("accept-encoding") acceptEncoding: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const map = (await provider.getNetworkMap?.()) ?? { lines: [], stops: [] }
    const body = Buffer.from(JSON.stringify(map))

    response.type("application/json").vary("Accept-Encoding")
    // A big city's network is a few megabytes of JSON, and about a tenth of
    // that compressed (the API has no compression middleware otherwise)
    if (/\bgzip\b/.test(acceptEncoding ?? "")) {
      response.set("Content-Encoding", "gzip").send(await gzip(body))
    } else {
      response.send(body)
    }
  }

  @Get(":routeId/vehicles")
  @ApiOperation({
    description:
      "Where a line's vehicles are now, from the feed's real-time vehicle positions (empty when it has none)",
  })
  @ApiParam({ name: "routeId", type: String, example: "tcl:C3" })
  @ApiOkResponse({ type: VehiclesDto })
  @ApiNotFoundResponse({ description: "No such route" })
  async getVehicles(
    @InjectFeedProvider() provider: FeedProvider,
    @Param("routeId") routeId: string,
  ): Promise<VehiclesDto> {
    const vehicles = (await provider.getVehicles?.(routeId)) ?? []
    return {
      vehicles: vehicles.map((vehicle) => ({
        ...vehicle,
        // GTFS-RT positions are 32-bit floats: drop the noise digits
        lat: Math.round(vehicle.lat * 1e6) / 1e6,
        lon: Math.round(vehicle.lon * 1e6) / 1e6,
        bearing: vehicle.bearing === null ? null : Math.round(vehicle.bearing),
        updatedAt: vehicle.updatedAt
          ? Math.floor(new Date(vehicle.updatedAt).getTime() / 1000)
          : null,
      })),
    }
  }

  @Get(":routeId/map")
  @ApiOperation({
    description:
      "A line's stops and paths per direction, for drawing it on a map",
  })
  @ApiParam({ name: "routeId", type: String, example: "tcl:C3" })
  @ApiOkResponse({ type: RouteMapDto })
  @ApiNotFoundResponse({ description: "No such route" })
  async getRouteMap(
    @InjectFeedProvider() provider: FeedProvider,
    @Param("routeId") routeId: string,
  ): Promise<RouteMapDto> {
    const map = await provider.getRouteMap?.(routeId)
    if (!map) {
      throw new NotFoundException(`Route ${routeId} has no map`)
    }
    return map as RouteMapDto
  }
}
