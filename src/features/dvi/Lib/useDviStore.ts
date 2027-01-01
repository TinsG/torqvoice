import { create } from 'zustand'
import {
  DOOR_IDS,
  NODE,
  PART_DEFS,
  doorIdFromNode,
  doorNode,
  resolveNode,
  type CameraPreset,
  type DoorId,
  type InspectionCategory,
  type InspectionIssue,
  type InspectionPartKey,
  type IssueMap,
  type IssueStatus,
  type VehicleType,
} from '@/features/dvi/Lib/dviModel'

/**
 * A camera instruction for the 3D viewport. Each new request carries a fresh
 * `nonce`, so repeating the same selection still re-triggers the fly-to.
 */
export type FocusRequest =
  | { nonce: number; kind: 'reset' }
  | {
      nonce: number
      kind: 'fit'
      /** Contract nodes to frame with `CameraControls.fitToBox`. */
      nodes: readonly string[]
      camera: CameraPreset
      margin: number
    }

interface AssemblyState {
  openDoors: DoorId[]
  hoodOpen: boolean
  roofHidden: boolean
}

interface InspectionState extends AssemblyState {
  vehicleType: VehicleType
  isHybrid: boolean
  /** Body colour override; `null` keeps each vehicle's own paint. */
  paintColor: string | null
  activeCategory: InspectionCategory
  activeKey: InspectionPartKey | null
  /** Specific node the user pointed at, e.g. `Wheel_RL`. */
  activeLocation: string | null
  issues: IssueMap
  focus: FocusRequest | null
  /**
   * Set when the inspector runs inside a saved inspection: the drivetrain comes
   * from the inspection's checklist, so the hybrid switch is not offered.
   */
  embedded: boolean
  /** A completed inspection can be looked at, not changed. */
  readOnly: boolean
  /** The checklist's own wording for each part, in the workshop's language. */
  labels: Partial<Record<InspectionPartKey, string>>

  /** Loads a saved inspection into the inspector, replacing what was there. */
  hydrate: (input: {
    issues: IssueMap
    isHybrid: boolean
    readOnly: boolean
    labels: Partial<Record<InspectionPartKey, string>>
  }) => void
  /** Puts back one part's saved result after a save failed. */
  restoreIssue: (key: InspectionPartKey, issue: InspectionIssue | undefined) => void

  setVehicleType: (type: VehicleType) => void
  setHybrid: (isHybrid: boolean) => void
  setPaintColor: (color: string | null) => void
  setCategory: (category: InspectionCategory) => void
  /** Sidebar / form entry point: opens the needed assembly and flies there. */
  selectPart: (key: InspectionPartKey, location?: string) => void
  /** 3D entry point: called with the contract node that was clicked. */
  handleNodeClick: (nodeName: string) => void
  closeForm: () => void
  setIssueStatus: (key: InspectionPartKey, status: IssueStatus) => void
  setIssueNote: (key: InspectionPartKey, note: string) => void
  clearIssue: (key: InspectionPartKey) => void
  clearAllIssues: () => void
  resetView: () => void
}

const CLOSED: AssemblyState = { openDoors: [], hoodOpen: false, roofHidden: false }
const CABIN_OPEN: AssemblyState = { openDoors: [...DOOR_IDS], hoodOpen: false, roofHidden: true }
const HOOD_UP: AssemblyState = { openDoors: [], hoodOpen: true, roofHidden: false }

const CABIN_FOCUS_NODES: readonly string[] = [
  NODE.seats,
  NODE.centerConsole,
  NODE.steeringWheel,
  NODE.instrumentCluster,
]

const ENGINE_FOCUS_NODES: readonly string[] = [
  NODE.engineBay,
  NODE.oilPan,
  NODE.fuseBox,
  NODE.reservoirs,
  NODE.fuelLines,
  NODE.radiatorCap,
  NODE.waterPump,
  NODE.ignition,
]

let focusCounter = 0
const nextNonce = () => ++focusCounter

function assemblyFor(key: InspectionPartKey, location: string | undefined): AssemblyState {
  const { category } = PART_DEFS[key]
  if (category === 'interior') return CABIN_OPEN
  if (category === 'engine' || key === 'hood') return HOOD_UP
  if (key === 'doors') return { ...CLOSED, openDoors: [doorIdFromNode(location) ?? 'FR'] }
  return CLOSED
}

export const useInspectionStore = create<InspectionState>()((set, get) => ({
  vehicleType: 'sedan',
  isHybrid: true,
  paintColor: null,
  activeCategory: 'exterior',
  activeKey: null,
  activeLocation: null,
  issues: {},
  focus: null,
  embedded: false,
  readOnly: false,
  labels: {},
  ...CLOSED,

  hydrate: ({ issues, isHybrid, readOnly, labels }) =>
    set({
      issues,
      isHybrid,
      readOnly,
      labels,
      embedded: true,
      ...CLOSED,
      activeCategory: 'exterior',
      activeKey: null,
      activeLocation: null,
      focus: { nonce: nextNonce(), kind: 'reset' },
    }),

  restoreIssue: (key, issue) => {
    const next = { ...get().issues }
    if (issue) next[key] = issue
    else delete next[key]
    set({ issues: next })
  },

  setVehicleType: (vehicleType) => {
    if (vehicleType === get().vehicleType) return
    set({
      vehicleType,
      ...CLOSED,
      activeCategory: 'exterior',
      activeKey: null,
      activeLocation: null,
      focus: { nonce: nextNonce(), kind: 'reset' },
    })
  },

  setHybrid: (isHybrid) => {
    const state = get()
    if (state.embedded || isHybrid === state.isHybrid) return
    const leavingEngine = !isHybrid && state.activeCategory === 'engine'
    if (!leavingEngine) {
      set({ isHybrid })
      return
    }
    set({
      isHybrid,
      ...CLOSED,
      activeCategory: 'exterior',
      activeKey: null,
      activeLocation: null,
      focus: { nonce: nextNonce(), kind: 'reset' },
    })
  },

  setPaintColor: (paintColor) => set({ paintColor }),

  setCategory: (category) => {
    if (category === 'engine' && !get().isHybrid) return
    const base = { activeCategory: category, activeKey: null, activeLocation: null }
    if (category === 'interior') {
      set({
        ...base,
        ...CABIN_OPEN,
        focus: {
          nonce: nextNonce(),
          kind: 'fit',
          nodes: CABIN_FOCUS_NODES,
          camera: { azimuth: 150, polar: 36 },
          margin: 0.3,
        },
      })
    } else if (category === 'engine') {
      set({
        ...base,
        ...HOOD_UP,
        focus: {
          nonce: nextNonce(),
          kind: 'fit',
          nodes: ENGINE_FOCUS_NODES,
          camera: { azimuth: 0, polar: 34 },
          margin: 0.25,
        },
      })
    } else {
      set({ ...base, ...CLOSED, focus: { nonce: nextNonce(), kind: 'reset' } })
    }
  },

  selectPart: (key, location) => {
    const state = get()
    const def = PART_DEFS[key]
    if (def.category === 'engine' && !state.isHybrid) return

    // A door inspection always needs one door to act on.
    const target = location ?? (key === 'doors' ? doorNode('FR') : undefined)

    // Pointing at a new spot moves an already-logged finding there.
    const existing = state.issues[key]
    const issues =
      existing && target && existing.location !== target && !state.readOnly
        ? { ...state.issues, [key]: { ...existing, location: target, updatedAt: Date.now() } }
        : state.issues

    // The hood item frames the whole opened bay, not just the raised panel.
    const nodes = target ? [target] : key === 'hood' ? [NODE.hood, NODE.engineBay] : def.meshNames

    set({
      ...assemblyFor(key, target),
      activeCategory: def.category,
      activeKey: key,
      activeLocation: target ?? null,
      issues,
      focus: { nonce: nextNonce(), kind: 'fit', nodes, camera: def.camera, margin: def.margin },
    })
  },

  handleNodeClick: (nodeName) => {
    // Clicking the roof (the cabin) opens the interior.
    if (nodeName === NODE.roof) {
      get().setCategory('interior')
      return
    }
    const resolved = resolveNode(nodeName)
    if (!resolved) return
    get().selectPart(resolved.key, resolved.location)
  },

  closeForm: () => set({ activeKey: null, activeLocation: null }),

  setIssueStatus: (key, status) => {
    const { issues, activeKey, activeLocation, readOnly } = get()
    if (readOnly) return
    const previous = issues[key]
    const location = (activeKey === key ? activeLocation : null) ?? previous?.location
    const next: InspectionIssue = {
      status,
      note: previous?.note ?? '',
      location: location ?? undefined,
      updatedAt: Date.now(),
    }
    set({ issues: { ...issues, [key]: next } })
  },

  setIssueNote: (key, note) => {
    const { issues, readOnly } = get()
    if (readOnly) return
    const previous = issues[key]
    // A note on an unrated item does not create a finding by itself.
    if (!previous) return
    set({ issues: { ...issues, [key]: { ...previous, note, updatedAt: Date.now() } } })
  },

  clearIssue: (key) => {
    if (get().readOnly) return
    const next = { ...get().issues }
    delete next[key]
    set({ issues: next })
  },

  clearAllIssues: () => {
    if (!get().readOnly) set({ issues: {} })
  },

  resetView: () =>
    set({
      ...CLOSED,
      activeCategory: 'exterior',
      activeKey: null,
      activeLocation: null,
      focus: { nonce: nextNonce(), kind: 'reset' },
    }),
}))
