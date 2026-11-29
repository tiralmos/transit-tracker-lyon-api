import { Inject, Injectable } from "@nestjs/common"
import { PinoLogger } from "nestjs-pino"
import { FEED_CONTEXT } from "../../../feed-context"
import type { FeedContext } from "../../../interfaces/feed-provider.interface"
import type { GtfsConfig, LineTracesConfig } from "../config"
import { GtfsDbService } from "../gtfs-db.service"
import { parseGrandLyonTraces, type LineTrace } from "../line-traces"

/** The traces change a few times a year; refresh them weekly at most */
const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000

const REQUEST_TIMEOUT_MS = 3 * 60 * 1000

/** Used when the service's layer list can't be read */
const DEFAULT_GRANDLYON_LAYERS = [
  "sytral:tcl_sytral.tcllignemf_2_0_0",
  "sytral:tcl_sytral.tcllignetram_2_0_0",
  "sytral:tcl_sytral.tcllignebus_2_0_0",
]

const GRANDLYON_LAYER_PATTERN = /(^|[:.])tcl_sytral\.tclligne[a-z]*(_\d+)*$/i

/**
 * The newest version of each line layer listed in a WFS GetCapabilities
 * answer, e.g. "sytral:tcl_sytral.tcllignebus_2_0_0" over
 * "sytral:tcl_sytral.tcllignebus".
 */
export function pickGrandLyonLayers(capabilities: string): string[] {
  const names = Array.from(
    capabilities.matchAll(
      /<(?:[\w-]+:)?Name>\s*([^<\s]+)\s*<\/(?:[\w-]+:)?Name>/g,
    ),
    (match) => match[1],
  ).filter((name) => GRANDLYON_LAYER_PATTERN.test(name))

  const newest = new Map<string, { name: string; version: number[] }>()
  for (const name of names) {
    const match = name.match(/^(.*?)((?:_\d+)*)$/)!
    const base = match[1]
    const version = match[2]
      .split("_")
      .filter(Boolean)
      .map((part) => Number(part))

    const current = newest.get(base)
    if (!current || compareVersions(version, current.version) > 0) {
      newest.set(base, { name, version })
    }
  }

  return Array.from(newest.values(), (entry) => entry.name).sort()
}

function compareVersions(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? -1) - (b[i] ?? -1)
    if (difference !== 0) return difference
  }
  return 0
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`HTTP ${status} from ${url}`)
  }
}

@Injectable()
export class LineTracesSyncService {
  private readonly feedCode: string
  private readonly config: LineTracesConfig | undefined

  constructor(
    @Inject(FEED_CONTEXT) { feedCode, config }: FeedContext<GtfsConfig>,
    private readonly db: GtfsDbService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(`${LineTracesSyncService.name}[${feedCode}]`)
    this.feedCode = feedCode
    this.config = config.lineTraces
  }

  get isConfigured() {
    return this.config !== undefined
  }

  /**
   * Downloads the traces again if they're a week old or more (or always,
   * with force). Never throws: the timetables matter more than the drawing,
   * so a failure only leaves the previous traces in place.
   */
  async syncIfStale(force: boolean): Promise<void> {
    if (!this.config) return

    try {
      if (!force) {
        const { rows } = await this.db.query(
          "SELECT synced_at FROM line_traces_metadata WHERE feed_code = $1",
          [this.feedCode],
        )
        const syncedAt: Date | undefined = rows[0]?.synced_at
        if (syncedAt && Date.now() - syncedAt.getTime() < REFRESH_AFTER_MS) {
          this.logger.info(
            { syncedAt: syncedAt.toISOString() },
            "Line traces are recent; not downloading them again",
          )
          return
        }
      }

      await this.sync()
    } catch (e: any) {
      this.logger.warn(
        { err: e },
        "Could not update the line traces; keeping the previous ones (lines are drawn stop to stop where there are none)",
      )
    }
  }

  async sync(): Promise<number> {
    const config = this.config
    if (!config) return 0

    const layers = config.layers ?? (await this.discoverLayers(config))
    this.logger.info({ layers }, "Downloading line traces")

    const today = new Intl.DateTimeFormat("sv-SE", {
      timeZone: process.env.TZ || "Europe/Paris",
    }).format(new Date())

    const traces: LineTrace[] = []
    let failedLayers = 0
    for (const layer of layers) {
      try {
        const features = await this.fetchLayer(config, layer)
        const parsed = parseGrandLyonTraces(features, today)
        this.logger.info(
          { layer, features: features.length, traces: parsed.length },
          `Read ${parsed.length} traces from ${layer}`,
        )
        traces.push(...parsed)
      } catch (e: any) {
        failedLayers++
        this.logger.warn({ err: e, layer }, `Could not download ${layer}`)
      }
    }

    if (traces.length === 0) {
      throw new Error(
        failedLayers > 0
          ? "No line traces could be downloaded"
          : "The line trace layers are empty",
      )
    }
    if (failedLayers > 0) {
      // Replacing all traces with some layers missing would erase the
      // missing ones until the next sync; keep what we had instead.
      throw new Error(`${failedLayers} line trace layer(s) failed to download`)
    }

    await this.store(traces)
    this.logger.info(
      { traces: traces.length, lines: new Set(traces.map((t) => t.line)).size },
      "Line traces updated",
    )
    return traces.length
  }

  private async discoverLayers(config: LineTracesConfig) {
    try {
      const url = this.withParams(config.url, {
        service: "WFS",
        version: "2.0.0",
        request: "GetCapabilities",
      })
      const capabilities = await (await this.request(config, url)).text()
      const layers = pickGrandLyonLayers(capabilities)
      if (layers.length > 0) return layers
      this.logger.warn(
        "The WFS lists no TCL line layer; using the default ones",
      )
    } catch (e: any) {
      this.logger.warn(
        { err: e },
        "Could not list the WFS layers; using the default ones",
      )
    }
    return DEFAULT_GRANDLYON_LAYERS
  }

  private async fetchLayer(
    config: LineTracesConfig,
    layer: string,
  ): Promise<unknown[]> {
    const params = {
      service: "WFS",
      version: "2.0.0",
      request: "GetFeature",
      typename: layer,
      outputFormat: "application/json",
    }

    const features: unknown[] = []
    let page = await this.fetchJson(config, this.withParams(config.url, params))

    // Most servers answer with every feature at once. Some cap the answer
    // size: then fetch the rest page by page.
    for (;;) {
      const pageFeatures: unknown[] = Array.isArray(page?.features)
        ? page.features
        : []
      features.push(...pageFeatures)

      const matched = Number(page?.numberMatched ?? page?.totalFeatures)
      if (
        pageFeatures.length === 0 ||
        !Number.isFinite(matched) ||
        features.length >= matched
      ) {
        break
      }

      page = await this.fetchJson(
        config,
        this.withParams(config.url, {
          ...params,
          count: String(pageFeatures.length),
          startIndex: String(features.length),
        }),
      )
    }

    return features
  }

  private async fetchJson(config: LineTracesConfig, url: string) {
    const response = await this.request(config, url)
    const body = await response.text()
    try {
      return JSON.parse(body)
    } catch {
      throw new Error(
        `Expected JSON from ${url}, got: ${body.slice(0, 200).replace(/\s+/g, " ")}`,
      )
    }
  }

  /** GET, adding the configured headers only if the service asks for them */
  private async request(config: LineTracesConfig, url: string) {
    const attempt = async (headers?: Record<string, string>) => {
      const response = await fetch(url, {
        headers: { "User-Agent": "transit-tracker-api", ...headers },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new HttpError(response.status, url)
      }
      return response
    }

    try {
      return await attempt()
    } catch (e) {
      if (
        e instanceof HttpError &&
        (e.status === 401 || e.status === 403) &&
        config.headers
      ) {
        return attempt(config.headers)
      }
      throw e
    }
  }

  private withParams(base: string, params: Record<string, string>) {
    const url = new URL(base)
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, value)
    }
    return url.toString()
  }

  private async store(traces: LineTrace[]) {
    await this.db.tx(async (client) => {
      await client.query("DELETE FROM line_traces WHERE feed_code = $1", [
        this.feedCode,
      ])

      const columns = [
        "feed_code",
        "line",
        "direction",
        "family",
        "name",
        "color",
        "origin",
        "destination",
        "coordinates",
      ]
      const batchSize = 200
      for (let start = 0; start < traces.length; start += batchSize) {
        const batch = traces.slice(start, start + batchSize)
        const values: unknown[] = []
        const placeholders = batch.map((trace, index) => {
          values.push(
            this.feedCode,
            trace.line,
            trace.direction,
            trace.family,
            trace.name,
            trace.color,
            trace.origin,
            trace.destination,
            JSON.stringify(trace.coordinates),
          )
          const offset = index * columns.length
          return `(${columns.map((_, j) => `$${offset + j + 1}`).join(",")})`
        })
        await client.query(
          `INSERT INTO line_traces (${columns.join(",")}) VALUES ${placeholders.join(",")}`,
          values,
        )
      }

      await client.query(
        `INSERT INTO line_traces_metadata (feed_code, synced_at, trace_count)
         VALUES ($1, now(), $2)
         ON CONFLICT (feed_code) DO UPDATE SET synced_at = now(), trace_count = $2`,
        [this.feedCode, traces.length],
      )
    })
  }
}
