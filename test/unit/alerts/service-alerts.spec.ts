import { transit_realtime as GtfsRt } from "gtfs-realtime-bindings"
import protobuf from "protobufjs/minimal"
import { displayText } from "src/alerts/alerts.service"
import { decodeImpactPeriods } from "src/modules/feed/modules/gtfs/decode-impact-periods"
import {
  AlertWithImpact,
  classifyAlert,
  selectServiceAlerts,
} from "src/modules/feed/modules/gtfs/service-alerts"

const fr = (text: string) => ({ translation: [{ text, language: "fr" }] })
const NOW = new Date(1795000000 * 1000)

describe("classifyAlert", () => {
  const unknown = {
    effect: GtfsRt.Alert.Effect.UNKNOWN_EFFECT,
    severityLevel: null,
  }

  it("uses the severity level first", () => {
    expect(
      classifyAlert(
        {
          effect: GtfsRt.Alert.Effect.NO_SERVICE,
          severityLevel: GtfsRt.Alert.SeverityLevel.INFO,
        },
        "",
        "",
      ),
    ).toBe("info")
  })

  it("uses the effect when there is no severity", () => {
    expect(
      classifyAlert({ effect: GtfsRt.Alert.Effect.NO_SERVICE }, "", ""),
    ).toBe("severe")
    expect(classifyAlert({ effect: GtfsRt.Alert.Effect.DETOUR }, "", "")).toBe(
      "warning",
    )
  })

  it("reads the text when the feed says nothing (TCL)", () => {
    expect(
      classifyAlert(unknown, "Interruption", "Le T1 ne circule pas."),
    ).toBe("severe")
    expect(
      classifyAlert(
        unknown,
        "Déviation",
        "Arrêt Saxe-Préfecture non desservi.",
      ),
    ).toBe("warning")
    expect(
      classifyAlert(unknown, "Travaux", "Fermeture à 22h du 1er au 5/12."),
    ).toBe("info")
  })
})

describe("selectServiceAlerts", () => {
  const entity = (
    id: string,
    routeIds: string[],
    activePeriod: GtfsRt.ITimeRange[] = [],
  ): GtfsRt.IFeedEntity => ({
    id,
    alert: {
      informedEntity: routeIds.map((routeId) => ({ routeId })),
      activePeriod,
      headerText: fr("Travaux sur les voies"),
      descriptionText: fr("La ligne C3 est déviée. Plus d'infos sur tcl.fr."),
    },
  })

  it("keeps active alerts for the routes asked for", () => {
    const alerts = selectServiceAlerts(
      [
        entity("1", ["C3", "C13"]),
        entity("2", ["T1"]),
        entity("3", ["C3"], [{ start: 1795000000 + 3600 }]),
        entity("4", ["C3"], [{ start: 1, end: 1795000000 + 60 }]),
      ],
      ["C3"],
      NOW,
    )

    expect(alerts.map((a) => a.alertId)).toEqual(["1", "4"])
    expect(alerts[0]).toMatchObject({
      routeIds: ["C3"],
      header: "Travaux sur les voies",
      level: "warning",
      activeUntil: null,
    })
    expect(alerts[1].activeUntil).toEqual(new Date((1795000000 + 60) * 1000))
  })

  it("keeps every active alert about a route with null", () => {
    const alerts = selectServiceAlerts(
      [
        entity("1", ["C3", "C13"]),
        entity("2", ["T1"]),
        entity("3", ["C3"], [{ start: 1795000000 + 3600 }]),
        entity("4", []),
      ],
      null,
      NOW,
    )

    expect(alerts.map((a) => [a.alertId, a.routeIds])).toEqual([
      ["1", ["C3", "C13"]],
      ["2", ["T1"]],
    ])
  })

  describe("with impact periods", () => {
    const HOUR = 3600
    const now = 1795000000
    const withImpact = (
      id: string,
      impactPeriod: GtfsRt.ITimeRange[],
    ): GtfsRt.IFeedEntity => {
      const e = entity(id, ["C3"], [{ start: now - 24 * HOUR }])
      ;(e.alert as AlertWithImpact).impactPeriod = impactPeriod
      return e
    }

    it("tells disruptions in effect from announced ones", () => {
      const alerts = selectServiceAlerts(
        [
          withImpact("now", [{ start: now - HOUR, end: now + HOUR }]),
          withImpact("tomorrow", [
            { start: now + 20 * HOUR, end: now + 30 * HOUR },
            { start: now + 44 * HOUR, end: now + 54 * HOUR },
          ]),
          withImpact("over", [{ start: now - 5 * HOUR, end: now - HOUR }]),
          entity("no-impact", ["C3"]),
        ],
        ["C3"],
        NOW,
      )

      expect(alerts.map((a) => a.alertId)).toEqual([
        "now",
        "tomorrow",
        "no-impact",
      ])
      expect(alerts[0]).toMatchObject({
        upcoming: false,
        startsAt: null,
        activeUntil: new Date((now + HOUR) * 1000),
      })
      expect(alerts[1]).toMatchObject({
        upcoming: true,
        startsAt: new Date((now + 20 * HOUR) * 1000),
        activeUntil: new Date((now + 30 * HOUR) * 1000),
      })
      expect(alerts[2]).toMatchObject({ upcoming: false, startsAt: null })
    })

    it("is in effect during any of its periods (night works)", () => {
      const [alert] = selectServiceAlerts(
        [
          withImpact("nights", [
            { start: now - 25 * HOUR, end: now - 17 * HOUR },
            { start: now - HOUR, end: now + 7 * HOUR },
          ]),
        ],
        ["C3"],
        NOW,
      )
      expect(alert.upcoming).toBe(false)
    })

    it("still needs the alert to be published", () => {
      const e = withImpact("later", [{ start: now + HOUR }])
      e.alert!.activePeriod = [{ start: now + HOUR }]
      expect(selectServiceAlerts([e], ["C3"], NOW)).toEqual([])
    })
  })
})

describe("decodeImpactPeriods", () => {
  // Alert.impact_period (3) is newer than the bindings: write it by hand
  function feed(): Uint8Array {
    const range = (start: number, end?: number) => {
      const w = protobuf.Writer.create()
        .uint32((1 << 3) | 0)
        .uint64(start)
      if (end !== undefined) w.uint32((2 << 3) | 0).uint64(end)
      return w.finish()
    }
    const alert = protobuf.Writer.create()
      .uint32((1 << 3) | 2)
      .bytes(range(1794900000))
      .uint32((3 << 3) | 2)
      .bytes(range(1795072000, 1795108000))
      .uint32((3 << 3) | 2)
      .bytes(range(1795158400))
      .uint32((5 << 3) | 2)
      .bytes(
        // EntitySelector.route_id (2)
        protobuf.Writer.create()
          .uint32((2 << 3) | 2)
          .string("C3")
          .finish(),
      )
      .finish()
    const withImpact = protobuf.Writer.create()
      .uint32((1 << 3) | 2)
      .string("a1")
      .uint32((5 << 3) | 2)
      .bytes(alert)
      .finish()
    const withoutImpact = GtfsRt.FeedEntity.encode({
      id: "a2",
      alert: { informedEntity: [{ routeId: "T1" }] },
    }).finish()
    const header = GtfsRt.FeedHeader.encode({
      gtfsRealtimeVersion: "2.0",
    }).finish()
    return protobuf.Writer.create()
      .uint32((1 << 3) | 2)
      .bytes(header)
      .uint32((2 << 3) | 2)
      .bytes(withImpact)
      .uint32((2 << 3) | 2)
      .bytes(withoutImpact)
      .finish()
  }

  it("reads each alert's impact periods by entity id", () => {
    const periods = decodeImpactPeriods(feed())
    expect([...periods.entries()]).toEqual([
      ["a1", [{ start: 1795072000, end: 1795108000 }, { start: 1795158400 }]],
    ])
  })

  it("leaves the rest of the alert to the bindings", () => {
    const message = GtfsRt.FeedMessage.decode(feed())
    expect(message.entity.map((e) => e.id)).toEqual(["a1", "a2"])
    expect(message.entity[0].alert?.informedEntity?.[0].routeId).toBe("C3")
  })

  it("keeps what it read from a truncated feed", () => {
    const data = feed()
    const periods = decodeImpactPeriods(data.slice(0, data.length - 3))
    expect(periods.get("a1")).toHaveLength(2)
  })
})

describe("displayText", () => {
  it("joins the title and the first sentence", () => {
    expect(
      displayText(
        "Travaux sur les voies",
        "La ligne C3 est déviée.\nPlus d'infos sur tcl.fr.",
      ),
    ).toBe("Travaux sur les voies : La ligne C3 est déviée.")
  })

  it("does not repeat a title the description starts with", () => {
    expect(displayText("Déviation", "Déviation de la ligne C3.")).toBe(
      "Déviation de la ligne C3.",
    )
  })

  it("uses characters the display font has", () => {
    expect(
      displayText("Info", "L\u2019arrêt \u00abBellecour\u00bb est fermé\u2026"),
    ).toBe('Info : L\'arrêt "Bellecour" est fermé...')
  })

  it("cuts long texts", () => {
    const text = displayText("", "a ".repeat(200))
    expect(text.length).toBeLessThanOrEqual(140)
    expect(text.endsWith("...")).toBe(true)
  })
})
