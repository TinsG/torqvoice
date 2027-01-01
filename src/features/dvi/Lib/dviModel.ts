// ─────────────────────────────────────────────────────────────────────────────
// Digital Vehicle Inspection (DVI) — shared types, checklist schema and the
// standardized `.glb` node contract.
//
// Model conventions (procedural fallback and custom .glb files alike):
//   • units are metres, +Y is up, the vehicle faces +Z, wheels rest on y = 0
//   • the vehicle's RIGHT side is −X, its LEFT side is +X
//   • `Hood` pivots on its rear (cowl) edge and opens with rotation.x
//   • `Door_*` pivot on their front edge and open with rotation.y
// ─────────────────────────────────────────────────────────────────────────────

export type VehicleType = 'sedan' | 'suv' | 'truck'

export const VEHICLE_TYPES: readonly { id: VehicleType; label: string }[] = [
  { id: 'sedan', label: 'Sedan' },
  { id: 'suv', label: 'SUV' },
  { id: 'truck', label: 'Truck' },
]

export type InspectionCategory = 'exterior' | 'interior' | 'engine'

export const CATEGORY_ORDER: readonly InspectionCategory[] = ['exterior', 'interior', 'engine']

export const CATEGORY_LABELS: Record<InspectionCategory, string> = {
  exterior: 'Exterior',
  interior: 'Interior',
  engine: 'Engine - Hybrid',
}

// ── The 21 inspection keys ───────────────────────────────────────────────────

export const EXTERIOR_KEYS = [
  'body_scratches',
  'fluid_leaks',
  'windows',
  'tires',
  'lights',
  'hood',
  'undercarriage',
  'doors',
] as const

export const INTERIOR_KEYS = [
  'interior_controls',
  'steering_buttons',
  'features',
  'infotainment',
  'dashboard_warnings',
  'windows_alarm',
] as const

export const ENGINE_KEYS = [
  'oil_fluid_leak',
  'electrical_circuit_fuse',
  'fluid_levels',
  'fuel_pump_pipes',
  'radiator_cap',
  'water_pump',
  'ignition_system',
] as const

export type ExteriorPartKey = (typeof EXTERIOR_KEYS)[number]
export type InteriorPartKey = (typeof INTERIOR_KEYS)[number]
export type EnginePartKey = (typeof ENGINE_KEYS)[number]
export type InspectionPartKey = ExteriorPartKey | InteriorPartKey | EnginePartKey

export const KEYS_BY_CATEGORY: Record<InspectionCategory, readonly InspectionPartKey[]> = {
  exterior: EXTERIOR_KEYS,
  interior: INTERIOR_KEYS,
  engine: ENGINE_KEYS,
}

export const ALL_PART_KEYS: readonly InspectionPartKey[] = [
  ...EXTERIOR_KEYS,
  ...INTERIOR_KEYS,
  ...ENGINE_KEYS,
]

// ── Issues ───────────────────────────────────────────────────────────────────

export type IssueStatus = 'ok' | 'minor' | 'severe'

export const STATUS_LABELS: Record<IssueStatus, string> = {
  ok: 'OK',
  minor: 'Minor',
  severe: 'Severe',
}

export const STATUS_COLORS: Record<IssueStatus, string> = {
  ok: '#10b981',
  minor: '#f59e0b',
  severe: '#ef4444',
}

export interface InspectionIssue {
  status: IssueStatus
  note: string
  /** Specific node the finding was logged against, e.g. `Wheel_FR`. */
  location?: string
  updatedAt: number
}

export type IssueMap = Partial<Record<InspectionPartKey, InspectionIssue>>

// ── Doors ────────────────────────────────────────────────────────────────────

export const DOOR_IDS = ['FR', 'FL', 'RR', 'RL'] as const
export type DoorId = (typeof DOOR_IDS)[number]
export type DoorNodeName = `Door_${DoorId}`

export const doorNode = (id: DoorId): DoorNodeName => `Door_${id}`

/** `Door_FR_Handle` → `FR`; returns undefined for non-door nodes. */
export function doorIdFromNode(name: string | undefined): DoorId | undefined {
  const match = name ? /^Door_(FR|FL|RR|RL)(?:_|$)/.exec(name) : null
  return match ? (match[1] as DoorId) : undefined
}

// ── Standardized .glb node names ─────────────────────────────────────────────

export const NODE = {
  root: 'Vehicle_Root',
  body: 'Body_Chassis',
  roof: 'Roof_Panel',
  undercarriage: 'Undercarriage_Plate',
  windows: 'Windows_Group',
  windshield: 'Windshield',
  rearWindow: 'Rear_Window',
  wheels: 'Wheels_Group',
  lights: 'Lights_Group',
  hood: 'Hood',
  centerConsole: 'Center_Console',
  steeringWheel: 'Steering_Wheel',
  seats: 'Seats_Group',
  infotainment: 'Infotainment_Screen',
  instrumentCluster: 'Instrument_Cluster',
  engineBay: 'Engine_Bay',
  hybridComponents: 'Hybrid_Components',
  oilPan: 'Engine_Oil_Pan',
  fuseBox: 'Engine_Fuse_Box',
  reservoirs: 'Engine_Fluid_Reservoirs',
  fuelLines: 'Engine_Fuel_Lines',
  radiatorCap: 'Engine_Radiator_Cap',
  waterPump: 'Engine_Water_Pump',
  ignition: 'Engine_Ignition_System',
} as const

/** Glass that sits over the cabin; faded together with `Roof_Panel`. */
export const CABIN_GLASS_NODES: readonly string[] = [NODE.windshield, NODE.rearWindow]

// ── Camera + report view descriptors ─────────────────────────────────────────

/**
 * Where the 3D camera settles after `fitToBox`.
 * `azimuth` is degrees around the vehicle (0 = in front, 90 = left side,
 * 180 = behind, −90 = right side). `'auto'` puts the camera on whichever side
 * of the vehicle the part sits. `polar` is degrees from straight above
 * (0 = top-down, 90 = level, >90 = looking up from below).
 */
export interface CameraPreset {
  azimuth: number | 'auto'
  polar: number
}

export type ReportViewId =
  | 'top'
  | 'right'
  | 'left'
  | 'front'
  | 'rear'
  | 'bottom'
  | 'interior_top'
  | 'engine_top'

export const REPORT_VIEW_LABELS: Record<ReportViewId, string> = {
  top: 'Top View',
  right: 'Right Side View',
  left: 'Left Side View',
  front: 'Front View',
  rear: 'Rear View',
  bottom: 'Undercarriage Bottom View',
  interior_top: 'Interior Top Cutaway',
  engine_top: 'Engine Bay Top View',
}

export interface PartLocation {
  node: string
  label: string
}

export interface InspectionPartDef {
  key: InspectionPartKey
  category: InspectionCategory
  label: string
  hint: string
  /** Contract nodes highlighted, framed by the camera and pinned in reports. */
  meshNames: readonly string[]
  /** Optional specific spots a finding can be attached to. */
  locations?: readonly PartLocation[]
  camera: CameraPreset
  /** Extra space (metres) around the part when the camera frames it. */
  margin: number
  /** 2D report views in which this part gets a callout pin. */
  reportViews: readonly ReportViewId[]
}

const DOOR_LOCATIONS: readonly PartLocation[] = [
  { node: 'Door_FR', label: 'Front right' },
  { node: 'Door_FL', label: 'Front left' },
  { node: 'Door_RR', label: 'Rear right' },
  { node: 'Door_RL', label: 'Rear left' },
]

// ── The checklist ────────────────────────────────────────────────────────────

export const PART_DEFS: Record<InspectionPartKey, InspectionPartDef> = {
  // Exterior (8)
  body_scratches: {
    key: 'body_scratches',
    category: 'exterior',
    label: 'Body Panels & Paint Scratches',
    hint: 'Chassis, fenders and bumpers',
    meshNames: [NODE.body],
    camera: { azimuth: 40, polar: 68 },
    margin: 0.2,
    reportViews: ['top', 'right', 'left', 'front', 'rear'],
  },
  fluid_leaks: {
    key: 'fluid_leaks',
    category: 'exterior',
    label: 'Exterior / Underbody Fluid Leaks',
    hint: 'Drips under the chassis',
    meshNames: [NODE.undercarriage],
    camera: { azimuth: 55, polar: 103 },
    margin: 0.1,
    reportViews: ['bottom'],
  },
  windows: {
    key: 'windows',
    category: 'exterior',
    label: 'Windshield & Door Windows',
    hint: 'Glass chips, cracks and seals',
    meshNames: [
      NODE.windshield,
      NODE.rearWindow,
      'Door_FR_Window',
      'Door_FL_Window',
      'Door_RR_Window',
      'Door_RL_Window',
    ],
    locations: [
      { node: NODE.windshield, label: 'Windshield' },
      { node: NODE.rearWindow, label: 'Rear window' },
      { node: 'Door_FR_Window', label: 'Front right' },
      { node: 'Door_FL_Window', label: 'Front left' },
      { node: 'Door_RR_Window', label: 'Rear right' },
      { node: 'Door_RL_Window', label: 'Rear left' },
    ],
    camera: { azimuth: 'auto', polar: 62 },
    margin: 0.25,
    reportViews: ['top', 'right', 'left', 'front', 'rear'],
  },
  tires: {
    key: 'tires',
    category: 'exterior',
    label: 'Tires & Wheels',
    hint: 'Tread, sidewalls and rims',
    meshNames: ['Wheel_FR', 'Wheel_FL', 'Wheel_RR', 'Wheel_RL'],
    locations: [
      { node: 'Wheel_FR', label: 'Front right' },
      { node: 'Wheel_FL', label: 'Front left' },
      { node: 'Wheel_RR', label: 'Rear right' },
      { node: 'Wheel_RL', label: 'Rear left' },
    ],
    camera: { azimuth: 'auto', polar: 80 },
    margin: 0.3,
    reportViews: ['right', 'left', 'bottom'],
  },
  lights: {
    key: 'lights',
    category: 'exterior',
    label: 'Headlights, Taillights & Signals',
    hint: 'Front and rear light clusters',
    meshNames: ['Headlight_R', 'Headlight_L', 'Taillight_R', 'Taillight_L'],
    locations: [
      { node: 'Headlight_R', label: 'Headlight right' },
      { node: 'Headlight_L', label: 'Headlight left' },
      { node: 'Taillight_R', label: 'Taillight right' },
      { node: 'Taillight_L', label: 'Taillight left' },
    ],
    camera: { azimuth: 'auto', polar: 78 },
    margin: 0.35,
    reportViews: ['front', 'rear'],
  },
  hood: {
    key: 'hood',
    category: 'exterior',
    label: 'Hood Panel & Latch',
    hint: 'Panel alignment, hinge and latch',
    meshNames: [NODE.hood],
    camera: { azimuth: 22, polar: 52 },
    margin: 0.25,
    reportViews: ['top', 'front'],
  },
  undercarriage: {
    key: 'undercarriage',
    category: 'exterior',
    label: 'Undercarriage & Suspension',
    hint: 'Chassis underside and suspension',
    meshNames: [NODE.undercarriage],
    camera: { azimuth: 35, polar: 150 },
    margin: 0.1,
    reportViews: ['bottom'],
  },
  doors: {
    key: 'doors',
    category: 'exterior',
    label: 'Doors, Handles & Hinges',
    hint: 'Swing, handle, mirror and seals',
    meshNames: ['Door_FR', 'Door_FL', 'Door_RR', 'Door_RL'],
    locations: DOOR_LOCATIONS,
    camera: { azimuth: 'auto', polar: 72 },
    margin: 0.3,
    reportViews: ['right', 'left', 'top'],
  },

  // Interior (6)
  interior_controls: {
    key: 'interior_controls',
    category: 'interior',
    label: 'Cabin Switches, Climate & Center Console Controls',
    hint: 'Console and inner door switch panels',
    meshNames: [NODE.centerConsole],
    camera: { azimuth: 180, polar: 24 },
    margin: 0.35,
    reportViews: ['interior_top'],
  },
  steering_buttons: {
    key: 'steering_buttons',
    category: 'interior',
    label: 'Steering Wheel & Column Buttons',
    hint: 'Wheel controls and stalks',
    meshNames: [NODE.steeringWheel],
    camera: { azimuth: 162, polar: 30 },
    margin: 0.3,
    reportViews: ['interior_top'],
  },
  features: {
    key: 'features',
    category: 'interior',
    label: 'Seats, Seatbelts & Cabin Trim',
    hint: 'Seat adjustment, belts and upholstery',
    meshNames: ['Seat_FR', 'Seat_FL', 'Seat_Rear'],
    locations: [
      { node: 'Seat_FR', label: 'Front right seat' },
      { node: 'Seat_FL', label: 'Front left seat' },
      { node: 'Seat_Rear', label: 'Rear bench' },
    ],
    camera: { azimuth: 150, polar: 36 },
    margin: 0.35,
    reportViews: ['interior_top'],
  },
  infotainment: {
    key: 'infotainment',
    category: 'interior',
    label: 'Infotainment Screen & Audio Unit',
    hint: 'Touch response, audio and connectivity',
    meshNames: [NODE.infotainment],
    camera: { azimuth: 180, polar: 30 },
    margin: 0.35,
    reportViews: ['interior_top'],
  },
  dashboard_warnings: {
    key: 'dashboard_warnings',
    category: 'interior',
    label: 'Instrument Cluster & Warning Lights',
    hint: 'Warning lamps and gauges',
    meshNames: [NODE.instrumentCluster],
    camera: { azimuth: 168, polar: 30 },
    margin: 0.35,
    reportViews: ['interior_top'],
  },
  windows_alarm: {
    key: 'windows_alarm',
    category: 'interior',
    label: 'Power Window Switches & Security Alarm Sensors',
    hint: 'Door switch panels and alarm sensors',
    meshNames: ['Door_FR_Window_Switch'],
    locations: [
      { node: 'Door_FR_Window_Switch', label: 'Front right' },
      { node: 'Door_FL_Window_Switch', label: 'Front left' },
      { node: 'Door_RR_Window_Switch', label: 'Rear right' },
      { node: 'Door_RL_Window_Switch', label: 'Rear left' },
    ],
    camera: { azimuth: 180, polar: 42 },
    margin: 0.4,
    reportViews: ['interior_top'],
  },

  // Engine — hybrid only (7)
  oil_fluid_leak: {
    key: 'oil_fluid_leak',
    category: 'engine',
    label: 'Engine Oil & Hybrid Fluid Leaks',
    hint: 'Lower engine block and inverter housing',
    meshNames: [NODE.oilPan],
    camera: { azimuth: 0, polar: 34 },
    margin: 0.2,
    reportViews: ['engine_top'],
  },
  electrical_circuit_fuse: {
    key: 'electrical_circuit_fuse',
    category: 'engine',
    label: 'High-Voltage Orange Cables, Circuit & Fuse Box',
    hint: 'HV wiring, connectors and fuses',
    meshNames: [NODE.fuseBox],
    camera: { azimuth: 0, polar: 30 },
    margin: 0.25,
    reportViews: ['engine_top'],
  },
  fluid_levels: {
    key: 'fluid_levels',
    category: 'engine',
    label: 'Coolant, Brake & Inverter Fluid Reservoirs',
    hint: 'Levels between MIN and MAX',
    meshNames: [NODE.reservoirs],
    camera: { azimuth: 0, polar: 30 },
    margin: 0.25,
    reportViews: ['engine_top'],
  },
  fuel_pump_pipes: {
    key: 'fuel_pump_pipes',
    category: 'engine',
    label: 'Fuel Pump & Fuel Lines',
    hint: 'Lines, rail and connections',
    meshNames: [NODE.fuelLines],
    camera: { azimuth: 0, polar: 26 },
    margin: 0.25,
    reportViews: ['engine_top'],
  },
  radiator_cap: {
    key: 'radiator_cap',
    category: 'engine',
    label: 'Radiator & Pressure Cap',
    hint: 'Cap seal and radiator core',
    meshNames: [NODE.radiatorCap],
    camera: { azimuth: 0, polar: 30 },
    margin: 0.3,
    reportViews: ['engine_top'],
  },
  water_pump: {
    key: 'water_pump',
    category: 'engine',
    label: 'Electric / Engine Water Pump',
    hint: 'Pump body, seals and hoses',
    meshNames: [NODE.waterPump],
    camera: { azimuth: 0, polar: 30 },
    margin: 0.3,
    reportViews: ['engine_top'],
  },
  ignition_system: {
    key: 'ignition_system',
    category: 'engine',
    label: 'Ignition Coils & Spark System',
    hint: 'Coil packs and plug leads',
    meshNames: [NODE.ignition],
    camera: { azimuth: 0, polar: 28 },
    margin: 0.25,
    reportViews: ['engine_top'],
  },
}

// ── Mesh → inspection key (3D click resolution) ──────────────────────────────

function buildNodeToKey(): Record<string, InspectionPartKey> {
  const map: Record<string, InspectionPartKey> = {
    [NODE.body]: 'body_scratches',
    [NODE.undercarriage]: 'undercarriage',
    [NODE.windows]: 'windows',
    [NODE.wheels]: 'tires',
    [NODE.lights]: 'lights',
    [NODE.hood]: 'hood',
    [NODE.centerConsole]: 'interior_controls',
    [NODE.steeringWheel]: 'steering_buttons',
    [NODE.seats]: 'features',
    [NODE.infotainment]: 'infotainment',
    [NODE.instrumentCluster]: 'dashboard_warnings',
  }
  for (const id of DOOR_IDS) {
    map[`Door_${id}`] = 'doors'
    map[`Door_${id}_Handle`] = 'doors'
    map[`Door_${id}_Mirror`] = 'doors'
    map[`Door_${id}_Window`] = 'windows'
    map[`Door_${id}_Window_Switch`] = 'windows_alarm'
  }
  // Every node a def lists by name selects that def (first definition wins,
  // so `Undercarriage_Plate` keeps resolving to `undercarriage`).
  for (const key of ALL_PART_KEYS) {
    const def = PART_DEFS[key]
    const names = [...def.meshNames, ...(def.locations?.map((l) => l.node) ?? [])]
    for (const name of names) if (!(name in map)) map[name] = key
  }
  return map
}

export const NODE_TO_KEY: Readonly<Record<string, InspectionPartKey>> = buildNodeToKey()

/** Group nodes that select a key without pinning the finding to one spot. */
const GROUP_NODES: ReadonlySet<string> = new Set([
  NODE.windows,
  NODE.wheels,
  NODE.lights,
  NODE.seats,
])

export interface ResolvedNode {
  key: InspectionPartKey
  location?: string
}

/** Maps a contract node name to its inspection key and (if any) location. */
export function resolveNode(name: string): ResolvedNode | undefined {
  const key = NODE_TO_KEY[name]
  if (!key) return undefined
  if (key === 'doors') {
    const id = doorIdFromNode(name)
    return { key, location: id ? doorNode(id) : undefined }
  }
  const def = PART_DEFS[key]
  const isLocation = def.locations?.some((l) => l.node === name) ?? false
  return { key, location: isLocation && !GROUP_NODES.has(name) ? name : undefined }
}

export function locationLabel(
  key: InspectionPartKey,
  node: string | undefined
): string | undefined {
  if (!node) return undefined
  return PART_DEFS[key].locations?.find((l) => l.node === node)?.label
}

export function isFlagged(issue: InspectionIssue | undefined): issue is InspectionIssue {
  return !!issue && (issue.status === 'minor' || issue.status === 'severe')
}

/** Keys available for the current drivetrain (engine items are hybrid-only). */
export function visibleKeys(isHybrid: boolean): InspectionPartKey[] {
  return ALL_PART_KEYS.filter((key) => isHybrid || PART_DEFS[key].category !== 'engine')
}

export interface NumberedIssue {
  pin: number
  key: InspectionPartKey
  def: InspectionPartDef
  issue: InspectionIssue
}

/** Flagged issues in checklist order, numbered 1…n for pins and tables. */
export function numberFlaggedIssues(issues: IssueMap, isHybrid: boolean): NumberedIssue[] {
  const out: NumberedIssue[] = []
  for (const key of visibleKeys(isHybrid)) {
    const issue = issues[key]
    if (isFlagged(issue)) out.push({ pin: out.length + 1, key, def: PART_DEFS[key], issue })
  }
  return out
}
