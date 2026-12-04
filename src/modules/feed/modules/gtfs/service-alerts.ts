import { transit_realtime as GtfsRt } from "gtfs-realtime-bindings"
import type {
  AlertLevel,
  ServiceAlert,
} from "src/modules/feed/interfaces/feed-provider.interface"

const Effect = GtfsRt.Alert.Effect
const SeverityLevel = GtfsRt.Alert.SeverityLevel

/** Words that mean the line does not run (some or all of it). */
const SEVERE_WORDS = [
  "interrompu",
  "interruption",
  "ne circule pas",
  "ne circuleront pas",
  "ne circulera pas",
  "ne circulent pas",
  "suspendu",
  "suspension",
  "aucun service",
  "pas de service",
  "hors service",
  "arret total",
  "no service",
  "suspended",
  "not running",
]

/** Words that mean the line runs, but not as usual. */
const WARNING_WORDS = [
  "devie",
  "deviation",
  "retard",
  "perturb",
  "ralenti",
  "non desservi",
  "ne dessert pas",
  "ne desservira pas",
  "frequence reduite",
  "incident",
  "accident",
  "manifestation",
  "report",
  "detour",
  "delay",
  "disrupt",
]

/** Lower case, without accents, so "Déviation" matches "deviation". */
function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
}

/**
 * How bad an alert is. GTFS-RT severity and effect win when the feed fills
 * them; TCL's feed leaves both unknown, so the text decides otherwise.
 */
export function classifyAlert(
  alert: Pick<GtfsRt.IAlert, "effect" | "severityLevel">,
  header: string,
  description: string,
): AlertLevel {
  switch (alert.severityLevel) {
    case SeverityLevel.SEVERE:
      return "severe"
    case SeverityLevel.WARNING:
      return "warning"
    case SeverityLevel.INFO:
      return "info"
  }

  switch (alert.effect) {
    case Effect.NO_SERVICE:
      return "severe"
    case Effect.REDUCED_SERVICE:
    case Effect.SIGNIFICANT_DELAYS:
    case Effect.DETOUR:
    case Effect.MODIFIED_SERVICE:
    case Effect.STOP_MOVED:
      return "warning"
    case Effect.ADDITIONAL_SERVICE:
    case Effect.NO_EFFECT:
    case Effect.ACCESSIBILITY_ISSUE:
      return "info"
  }

  const text = normalize(`${header}\n${description}`)
  if (SEVERE_WORDS.some((word) => text.includes(word))) return "severe"
  if (WARNING_WORDS.some((word) => text.includes(word))) return "warning"
  return "info"
}

function translated(text: GtfsRt.ITranslatedString | null | undefined) {
  const translations = text?.translation ?? []
  return (
    translations.find((t) => t.language === "fr")?.text ??
    translations[0]?.text ??
    ""
  ).trim()
}

/**
 * An alert as decoded here: GTFS-RT's impact_period, which the bindings
 * predate, is added by `decodeImpactPeriods`.
 */
export type AlertWithImpact = GtfsRt.IAlert & {
  impactPeriod?: GtfsRt.ITimeRange[] | null
}

function covers(period: GtfsRt.ITimeRange, nowSeconds: number) {
  const end = Number(period.end ?? 0)
  return (
    Number(period.start ?? 0) <= nowSeconds && (end === 0 || end > nowSeconds)
  )
}

function isActive(alert: GtfsRt.IAlert, nowSeconds: number) {
  const periods = alert.activePeriod ?? []
  return periods.length === 0 || periods.some((p) => covers(p, nowSeconds))
}

function endOf(period: GtfsRt.ITimeRange | undefined): Date | null {
  const end = Number(period?.end ?? 0)
  return end > 0 ? new Date(end * 1000) : null
}

/**
 * When the disruption itself happens, compared to now. The active period is
 * when riders are told about it, which can start days before: TCL announces
 * Saturday's works on Thursday. A feed that gives impact periods (as
 * gtfsrt-tcl does) tells the two apart; otherwise the alert is in effect for
 * as long as it is active.
 */
function timing(
  alert: AlertWithImpact,
  nowSeconds: number,
): Pick<ServiceAlert, "upcoming" | "startsAt" | "activeUntil"> | null {
  const impact = alert.impactPeriod ?? []
  if (impact.length === 0) {
    const period = (alert.activePeriod ?? []).find((p) => covers(p, nowSeconds))
    return { upcoming: false, startsAt: null, activeUntil: endOf(period) }
  }

  const current = impact.find((p) => covers(p, nowSeconds))
  if (current) {
    return { upcoming: false, startsAt: null, activeUntil: endOf(current) }
  }

  const next = impact
    .filter((p) => Number(p.start ?? 0) > nowSeconds)
    .sort((a, b) => Number(a.start) - Number(b.start))[0]
  if (!next) {
    // Every impact period is over, though the alert is still published
    return null
  }
  return {
    upcoming: true,
    startsAt: new Date(Number(next.start) * 1000),
    activeUntil: endOf(next),
  }
}

/**
 * The active alerts of a decoded feed that concern any of these routes, or
 * every active alert about a route with null. Each one says whether the
 * disruption is in effect now or only announced (upcoming).
 */
export function selectServiceAlerts(
  entities: ReadonlyArray<GtfsRt.IFeedEntity>,
  routeIds: string[] | null,
  now: Date,
): ServiceAlert[] {
  const nowSeconds = Math.floor(now.getTime() / 1000)
  const wanted = routeIds ? new Set(routeIds) : null
  const alerts: ServiceAlert[] = []

  for (const entity of entities) {
    const alert = entity.alert as AlertWithImpact | null | undefined
    if (!alert || entity.isDeleted || !isActive(alert, nowSeconds)) continue

    const when = timing(alert, nowSeconds)
    if (!when) continue

    const concerned = [
      ...new Set(
        (alert.informedEntity ?? []).flatMap((informed) =>
          informed.routeId && (!wanted || wanted.has(informed.routeId))
            ? [informed.routeId]
            : [],
        ),
      ),
    ]
    if (concerned.length === 0) continue

    const header = translated(alert.headerText)
    const description = translated(alert.descriptionText)
    alerts.push({
      alertId: entity.id,
      routeIds: concerned,
      header,
      description,
      level: classifyAlert(alert, header, description),
      ...when,
    })
  }

  return alerts
}
