import { Logger } from "@nestjs/common"
import { FeedContext } from "src/modules/feed/interfaces/feed-provider.interface"
import { GtfsDbService } from "../../gtfs-db.service"
import { SyncPostProcessor } from "../interface/sync-post-processor.interface"

/**
 * Stores each line's distinct stop sequences (patterns), with how many trips
 * follow each one. Line maps and the network map read them from there:
 * working them out from stop_times takes seconds for a big feed.
 */
export class BuildRoutePatternsPostProcessor implements SyncPostProcessor {
  private readonly logger = new Logger(BuildRoutePatternsPostProcessor.name)

  async process(db: GtfsDbService, { feedCode }: FeedContext): Promise<void> {
    const partition = (table: string) => `"${table}__${feedCode}"`

    this.logger.log("Working out the stop sequences of every line")

    await db.tx(async (client) => {
      await client.query(`TRUNCATE ONLY ${partition("route_patterns")}`)
      const result = await client.query(
        `INSERT INTO ${partition("route_patterns")}
           (feed_code, route_id, direction_id, stop_ids, trip_count, shape_id, headsign)
         WITH trip_stops AS (
           SELECT
             trips.trip_id,
             trips.route_id,
             trips.direction_id,
             trips.trip_headsign,
             trips.shape_id,
             ARRAY_AGG(stop_times.stop_id ORDER BY stop_times.stop_sequence) AS stop_ids
           FROM ${partition("trips")} trips
           INNER JOIN ${partition("stop_times")} stop_times ON stop_times.trip_id = trips.trip_id
           GROUP BY trips.trip_id, trips.route_id, trips.direction_id, trips.trip_headsign, trips.shape_id
         )
         SELECT
           $1,
           route_id,
           direction_id,
           stop_ids,
           COUNT(*)::integer,
           MODE() WITHIN GROUP (ORDER BY shape_id),
           MODE() WITHIN GROUP (ORDER BY trip_headsign)
         FROM trip_stops
         GROUP BY route_id, direction_id, stop_ids`,
        [feedCode],
      )
      this.logger.log(
        `Stored ${result.rowCount?.toLocaleString()} stop sequences`,
      )
    })
  }
}
