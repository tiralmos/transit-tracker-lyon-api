import {
  Controller,
  Get,
  NotFoundException,
  Param,
  UseInterceptors,
} from "@nestjs/common"
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
} from "@nestjs/swagger"
import { InjectFeedProvider } from "src/decorators/feed-provider.decorator"
import { FeedProviderInterceptor } from "src/interceptors/feed-provider.interceptor"
import type { FeedProvider } from "src/modules/feed/interfaces/feed-provider.interface"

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
