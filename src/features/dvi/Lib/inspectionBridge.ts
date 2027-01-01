import type { UpdateInspectionItemInput } from '@/features/inspections/Schema/inspectionSchema'
import {
  ALL_PART_KEYS,
  ENGINE_KEYS,
  type InspectionIssue,
  type InspectionPartKey,
  type IssueMap,
  type IssueStatus,
  PART_DEFS,
} from './dviModel'

/**
 * Carries results between the 3D inspector and a saved inspection.
 *
 * The inspector knows 21 parts by key (`body_scratches`, `tires`, …). A
 * checklist built from the pre-delivery presets carries the same keys in each
 * check's `code`, which is how a part on the car finds its row. Checks with any
 * other code, or none, are left to the ordinary inspection page.
 */

/** What the inspector needs of one check on the inspection. */
export interface BridgeItem {
  id: string
  code: string | null
  name: string
  condition: string
  notes: string | null
}

const PART_KEYS: ReadonlySet<string> = new Set(ALL_PART_KEYS)
const ENGINE_PART_KEYS: ReadonlySet<string> = new Set(ENGINE_KEYS)

export function isDviKey(code: string | null | undefined): code is InspectionPartKey {
  return !!code && PART_KEYS.has(code)
}

/** Whether this inspection has anything the 3D inspector can show. */
export function hasDviChecks(items: readonly { code?: string | null }[]): boolean {
  return items.some((item) => isDviKey(item.code))
}

/**
 * The inspector grades on three steps; a checklist may use more. "Dangerous"
 * is shown as severe and saved back as a fail only if the inspector changes it.
 */
export function conditionToStatus(condition: string): IssueStatus | undefined {
  if (condition === 'pass') return 'ok'
  if (condition === 'attention') return 'minor'
  if (condition === 'fail' || condition === 'dangerous') return 'severe'
  return undefined
}

export function statusToCondition(
  status: IssueStatus | undefined
): NonNullable<UpdateInspectionItemInput['condition']> {
  if (status === 'ok') return 'pass'
  if (status === 'minor') return 'attention'
  if (status === 'severe') return 'fail'
  return 'not_inspected'
}

/**
 * A check has one note and nowhere to say which wheel or door, so the spot is
 * written in front of the note ("Front right: 4 cm scratch"). It then reads
 * correctly on the inspection page, the PDF and the share link as well.
 */
export function splitNote(
  key: InspectionPartKey,
  notes: string | null
): { location?: string; note: string } {
  const text = notes ?? ''
  for (const spot of PART_DEFS[key].locations ?? []) {
    if (text === `${spot.label}:`) return { location: spot.node, note: '' }
    if (text.startsWith(`${spot.label}: `)) {
      return { location: spot.node, note: text.slice(spot.label.length + 2) }
    }
  }
  return { note: text }
}

export function joinNote(key: InspectionPartKey, issue: InspectionIssue): string {
  const spot = PART_DEFS[key].locations?.find((l) => l.node === issue.location)
  if (!spot) return issue.note
  return issue.note ? `${spot.label}: ${issue.note}` : `${spot.label}:`
}

export interface DviInspectionState {
  issues: IssueMap
  /** The checklist has the engine section, so the car is drawn with an engine bay. */
  isHybrid: boolean
  labels: Partial<Record<InspectionPartKey, string>>
  itemIdByKey: Partial<Record<InspectionPartKey, string>>
}

/** Reads a saved inspection into what the inspector shows. */
export function toDviState(items: readonly BridgeItem[]): DviInspectionState {
  const state: DviInspectionState = { issues: {}, isHybrid: false, labels: {}, itemIdByKey: {} }
  for (const item of items) {
    const key = item.code
    // Two checks with one code: the first is the one the car points at.
    if (!isDviKey(key) || state.itemIdByKey[key]) continue
    state.itemIdByKey[key] = item.id
    state.labels[key] = item.name
    if (ENGINE_PART_KEYS.has(key)) state.isHybrid = true
    const status = conditionToStatus(item.condition)
    if (!status) continue
    const { location, note } = splitNote(key, item.notes)
    state.issues[key] = { status, note, location, updatedAt: 0 }
  }
  return state
}

/** What to save for a part; `undefined` means its result was cleared. */
export function toItemUpdate(
  key: InspectionPartKey,
  issue: InspectionIssue | undefined
): { condition: NonNullable<UpdateInspectionItemInput['condition']>; notes: string } {
  if (!issue) return { condition: 'not_inspected', notes: '' }
  return { condition: statusToCondition(issue.status), notes: joinNote(key, issue) }
}

/**
 * A check's code as a reader sees it. A code is normally the check's number
 * in its standard ("1.1.13") and is printed beside the name; a part key is
 * only how the 3D car finds its check, and means nothing on paper.
 */
export function shownCheckCode(code: string | null | undefined): string | null {
  return code && !isDviKey(code) ? code : null
}
