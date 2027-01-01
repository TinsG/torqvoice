import { getBodyDrawing } from '@/features/condition-map/Drawings'
import type { Panel, View } from '@/features/condition-map/Lib/drawingTypes'
import { type ConditionMarkData, isBodyType } from '@/features/condition-map/Lib/marks'
import { panelSpots, spotKey } from '@/features/condition-map/Lib/panelSpots'
import {
  type ConditionMapLabels,
  type ConditionMapPrint,
  conditionMapForPrint,
} from '@/features/condition-map/Lib/print'
import { EXTERIOR_KEYS, type ExteriorPartKey } from './dviModel'
import { splitNote } from './inspectionBridge'

/**
 * The inspection report's page of vehicle views: the workshop's line drawing
 * from the side, front, rear and above, with a numbered pin on every exterior
 * part the inspection found fault with, and a legend under it.
 *
 * The 3D inspector cannot draw on the server, so the report uses the same
 * drawings and legend as the condition map. A finding is pinned to the panel
 * the inspector pointed at ("Front right" on the tyres is the right front
 * wheel); one with no spot chosen, or under the car where no view looks, is
 * listed without a pin.
 */

/** Where on the drawings a part, or one spot of it, is pinned. */
type Place = { view: View; panel: Panel }

const PLACES: Record<ExteriorPartKey, { whole?: Place; spots?: Record<string, Place> }> = {
  body_scratches: {},
  fluid_leaks: {},
  undercarriage: {},
  hood: { whole: { view: 'top', panel: 'hood' } },
  windows: {
    spots: {
      Windshield: { view: 'front', panel: 'windshield' },
      Rear_Window: { view: 'rear', panel: 'rear_window' },
      Door_FR_Window: { view: 'right', panel: 'right_windows' },
      Door_RR_Window: { view: 'right', panel: 'right_windows' },
      Door_FL_Window: { view: 'left', panel: 'left_windows' },
      Door_RL_Window: { view: 'left', panel: 'left_windows' },
    },
  },
  tires: {
    spots: {
      Wheel_FR: { view: 'right', panel: 'right_front_wheel' },
      Wheel_RR: { view: 'right', panel: 'right_rear_wheel' },
      Wheel_FL: { view: 'left', panel: 'left_front_wheel' },
      Wheel_RL: { view: 'left', panel: 'left_rear_wheel' },
    },
  },
  lights: {
    spots: {
      Headlight_R: { view: 'front', panel: 'right_headlight' },
      Headlight_L: { view: 'front', panel: 'left_headlight' },
      Taillight_R: { view: 'rear', panel: 'right_taillight' },
      Taillight_L: { view: 'rear', panel: 'left_taillight' },
    },
  },
  doors: {
    spots: {
      Door_FR: { view: 'right', panel: 'right_front_door' },
      Door_RR: { view: 'right', panel: 'right_rear_door' },
      Door_FL: { view: 'left', panel: 'left_front_door' },
      Door_RL: { view: 'left', panel: 'left_rear_door' },
    },
  },
}

const EXTERIOR: ReadonlySet<string> = new Set(EXTERIOR_KEYS)

/** What the page needs of one check. */
export interface ViewsItem {
  id: string
  code: string | null
  name: string
  condition: string
  notes: string | null
}

export interface DviViewsInput {
  items: readonly ViewsItem[]
  /** The vehicle's body, for the drawing; a sedan when it is not known. */
  bodyType: string | null | undefined
  labels: ConditionMapLabels
  /** The width the drawing prints at, in points. */
  width: number
}

const FAULTS: Record<string, 'minor' | 'major'> = {
  attention: 'minor',
  fail: 'major',
  dangerous: 'major',
}

/**
 * The views and their legend, or null when no exterior part has a fault: a
 * page of clean drawings would only make the report longer.
 */
export function dviViewsForPrint(input: DviViewsInput): ConditionMapPrint | null {
  const bodyType = isBodyType(input.bodyType) ? input.bodyType : 'sedan'
  const spots = new Map(panelSpots(getBodyDrawing(bodyType)).map((spot) => [spotKey(spot), spot]))

  const marks: ConditionMarkData[] = []
  const names: string[] = []
  const seen = new Set<string>()
  for (const item of input.items) {
    const severity = FAULTS[item.condition]
    const key = item.code
    if (!severity || !key || !EXTERIOR.has(key) || seen.has(key)) continue
    seen.add(key)
    const part = key as ExteriorPartKey
    const { location, note } = splitNote(part, item.notes)
    const place = (location ? PLACES[part].spots?.[location] : undefined) ?? PLACES[part].whole
    // A van has no rear doors to pin; the finding is then listed without one.
    const spot = place ? spots.get(spotKey(place)) : undefined
    marks.push({
      id: item.id,
      vehicleId: '',
      inspectionId: null,
      inspectionItemId: item.id,
      serviceRecordId: null,
      bodyType,
      view: spot?.view ?? '',
      panel: spot?.panel ?? '',
      x: spot?.x ?? 0,
      y: spot?.y ?? 0,
      kind: 'dent',
      severity,
      note: note || null,
      imageUrls: [],
      // One moment apart, so the pins are numbered in checklist order.
      recordedAt: new Date(marks.length),
      resolvedAt: null,
    })
    names.push(item.name)
  }
  if (marks.length === 0) return null

  const print = conditionMapForPrint({
    bodyType,
    marks,
    includePrevious: false,
    labels: input.labels,
    width: input.width,
  })
  if (!print) return null
  // The legend names the check that failed, not a kind of damage: the
  // inspector graded a part, and did not say dent or scratch.
  return {
    ...print,
    rows: print.rows.map((row, index) => ({
      ...row,
      kind: names[index] ?? row.kind,
      area: marks[index]?.panel ? row.area : '',
    })),
  }
}
