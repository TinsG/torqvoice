'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import * as THREE from 'three'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Download, Printer } from 'lucide-react'
import VehicleAssembly, {
  getNodesBox,
  type VehiclePose,
} from '@/features/dvi/Components/VehicleAssembly'
import { StatusBadge } from '@/features/dvi/Components/ChecklistSidebar'
import { useInspectionStore } from '@/features/dvi/Lib/useDviStore'
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  DOOR_IDS,
  ENGINE_KEYS,
  KEYS_BY_CATEGORY,
  NODE,
  PART_DEFS,
  REPORT_VIEW_LABELS,
  STATUS_COLORS,
  VEHICLE_TYPES,
  isFlagged,
  locationLabel,
  numberFlaggedIssues,
  visibleKeys,
  type NumberedIssue,
  type ReportViewId,
} from '@/features/dvi/Lib/dviModel'

// ─────────────────────────────────────────────────────────────────────────────
// View definitions
// ─────────────────────────────────────────────────────────────────────────────

type Vec3 = [number, number, number]

interface ViewSpec {
  /** Unit vector from the vehicle towards the camera. */
  dir: Vec3
  /** Which world direction points up in the image. */
  up: Vec3
  pose: VehiclePose
  /** What the orthographic frame is fitted to. */
  fit: 'vehicle' | 'engine'
  /** Only pin parts that face this camera (exterior views). */
  facingOnly: boolean
}

const CLOSED_POSE: VehiclePose = { hoodOpen: false, openDoors: [], roofHidden: false }
const CABIN_POSE: VehiclePose = { hoodOpen: false, openDoors: DOOR_IDS, roofHidden: true }
// The hood stands almost vertical so it does not cover the bay from above.
const ENGINE_POSE: VehiclePose = {
  hoodOpen: true,
  openDoors: [],
  roofHidden: false,
  hoodAngle: 1.5,
}

// Top-down views put the front of the vehicle on the right of the image.
const VIEWS: Record<ReportViewId, ViewSpec> = {
  top: { dir: [0, 1, 0], up: [1, 0, 0], pose: CLOSED_POSE, fit: 'vehicle', facingOnly: true },
  right: { dir: [-1, 0, 0], up: [0, 1, 0], pose: CLOSED_POSE, fit: 'vehicle', facingOnly: true },
  left: { dir: [1, 0, 0], up: [0, 1, 0], pose: CLOSED_POSE, fit: 'vehicle', facingOnly: true },
  front: { dir: [0, 0, 1], up: [0, 1, 0], pose: CLOSED_POSE, fit: 'vehicle', facingOnly: true },
  rear: { dir: [0, 0, -1], up: [0, 1, 0], pose: CLOSED_POSE, fit: 'vehicle', facingOnly: true },
  bottom: { dir: [0, -1, 0], up: [-1, 0, 0], pose: CLOSED_POSE, fit: 'vehicle', facingOnly: true },
  interior_top: {
    dir: [0, 1, 0],
    up: [1, 0, 0],
    pose: CABIN_POSE,
    fit: 'vehicle',
    facingOnly: false,
  },
  engine_top: {
    dir: [0, 1, 0],
    up: [1, 0, 0],
    pose: ENGINE_POSE,
    fit: 'engine',
    facingOnly: false,
  },
}

const ENGINE_FIT_NODES: readonly string[] = [
  NODE.engineBay,
  ...ENGINE_KEYS.flatMap((key) => PART_DEFS[key].meshNames),
]

const PIN_PIXELS = 30

function cameraAxes(view: ViewSpec) {
  const dir = new THREE.Vector3(...view.dir)
  const up = new THREE.Vector3(...view.up)
  const right = new THREE.Vector3().crossVectors(up, dir).normalize()
  return { dir, up, right }
}

// ─────────────────────────────────────────────────────────────────────────────
// In-canvas helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Positions the orthographic camera and zooms so the subject fills the tile. */
function OrthoFit({ root, view }: { root: THREE.Object3D; view: ViewSpec }) {
  const camera = useThree((state) => state.camera)
  const size = useThree((state) => state.size)
  const invalidate = useThree((state) => state.invalidate)

  useEffect(() => {
    if (!(camera instanceof THREE.OrthographicCamera)) return
    const { dir, up, right } = cameraAxes(view)

    let box =
      view.fit === 'engine'
        ? getNodesBox(root, ENGINE_FIT_NODES).expandByScalar(0.12)
        : new THREE.Box3()
    if (box.isEmpty()) {
      root.updateWorldMatrix(true, true)
      box = new THREE.Box3().setFromObject(root)
    }
    if (box.isEmpty()) return

    const centre = box.getCenter(new THREE.Vector3())
    const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5)
    const extent = (axis: THREE.Vector3) =>
      2 * (Math.abs(axis.x) * half.x + Math.abs(axis.y) * half.y + Math.abs(axis.z) * half.z)

    camera.up.copy(up)
    camera.position.copy(centre).addScaledVector(dir, 30)
    camera.lookAt(centre)
    camera.near = 0.1
    camera.far = 100
    camera.zoom = 0.86 * Math.min(size.width / extent(right), size.height / extent(up))
    camera.updateProjectionMatrix()
    invalidate()
  }, [camera, size, root, view, invalidate])

  return null
}

function makePinTexture(label: string, color: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.beginPath()
    ctx.arc(64, 64, 54, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
    ctx.lineWidth = 10
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#0f172a'
    ctx.beginPath()
    ctx.arc(64, 64, 60, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = '#0f172a'
    ctx.font = `700 ${label.length > 1 ? 60 : 72}px system-ui, -apple-system, 'Segoe UI', sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, 64, 68)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

interface PinPlacement {
  pin: number
  color: string
  position: THREE.Vector3
}

/** Works out where each flagged part's numbered pin sits in this view. */
function placePins(
  root: THREE.Object3D,
  viewId: ReportViewId,
  numbered: readonly NumberedIssue[]
): PinPlacement[] {
  const view = VIEWS[viewId]
  const { dir, up, right } = cameraAxes(view)

  const bodyBox = getNodesBox(root, [NODE.body])
  const vehicleBox = bodyBox.isEmpty() ? new THREE.Box3().setFromObject(root) : bodyBox
  const centre = vehicleBox.getCenter(new THREE.Vector3())
  const half = vehicleBox.getSize(new THREE.Vector3()).multiplyScalar(0.5)
  const depth = Math.abs(dir.x) * half.x + Math.abs(dir.y) * half.y + Math.abs(dir.z) * half.z

  const placed: PinPlacement[] = []
  const point = new THREE.Vector3()

  for (const { pin, def, issue } of numbered) {
    if (!def.reportViews.includes(viewId)) continue
    const candidates = issue.location ? [issue.location] : def.meshNames

    for (const name of candidates) {
      const box = getNodesBox(root, [name])
      if (box.isEmpty()) continue
      box.getCenter(point)
      // Skip parts on the far side of the vehicle (e.g. left wheels in the right view).
      if (view.facingOnly && point.clone().sub(centre).dot(dir) < -0.2 * depth) continue

      const position = point.clone()
      // Nudge pins apart when two findings share the same spot.
      const overlaps = (candidate: THREE.Vector3) =>
        placed.some(
          (other) =>
            Math.hypot(
              other.position.clone().sub(candidate).dot(right),
              other.position.clone().sub(candidate).dot(up)
            ) < 0.26
        )
      for (let guard = 0; guard < 8 && overlaps(position); guard++)
        position.addScaledVector(right, 0.3)

      placed.push({ pin, color: STATUS_COLORS[issue.status], position })
      break
    }
  }

  // Draw pins in front of the geometry (orthographic, so depth does not shift them).
  for (const item of placed) {
    const along = item.position.clone().sub(centre).dot(dir)
    item.position.addScaledVector(dir, 10 - along)
  }
  return placed
}

/** Numbered callouts rendered as sprites, so they are part of the PNG export. */
function CalloutPins({
  root,
  viewId,
  numbered,
}: {
  root: THREE.Object3D
  viewId: ReportViewId
  numbered: readonly NumberedIssue[]
}) {
  const group = useRef<THREE.Group>(null)
  const invalidate = useThree((state) => state.invalidate)
  const isHybrid = useInspectionStore((s) => s.isHybrid)

  const pins = useMemo(() => {
    return placePins(root, viewId, numbered).map((placement) => ({
      ...placement,
      texture: makePinTexture(String(placement.pin), placement.color),
    }))
    // `isHybrid` changes which engine-bay nodes are visible.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, viewId, numbered, isHybrid])

  useEffect(() => {
    invalidate()
    return () => pins.forEach((pin) => pin.texture.dispose())
  }, [pins, invalidate])

  // Keep pins a constant size on screen whatever the orthographic zoom.
  useFrame(({ camera }) => {
    const scale = PIN_PIXELS / camera.zoom
    group.current?.children.forEach((child) => child.scale.setScalar(scale))
  })

  return (
    <group ref={group}>
      {pins.map((pin) => (
        <sprite key={pin.pin} position={pin.position} renderOrder={10}>
          <spriteMaterial
            map={pin.texture}
            depthTest={false}
            depthWrite={false}
            transparent
            toneMapped={false}
          />
        </sprite>
      ))}
    </group>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// View tile
// ─────────────────────────────────────────────────────────────────────────────

interface ViewTileProps {
  viewId: ReportViewId
  numbered: readonly NumberedIssue[]
  snapshot: string | undefined
  register: (viewId: ReportViewId, canvas: HTMLCanvasElement | null) => void
  className?: string
}

function ViewTile({ viewId, numbered, snapshot, register, className = '' }: ViewTileProps) {
  const view = VIEWS[viewId]
  const [root, setRoot] = useState<THREE.Object3D | null>(null)
  const label = REPORT_VIEW_LABELS[viewId]
  const pinsHere = numbered.filter((entry) => entry.def.reportViews.includes(viewId)).length

  useEffect(() => () => register(viewId, null), [register, viewId])

  const lightPosition: Vec3 = [view.dir[0] * 10 + 3, view.dir[1] * 10 + 4, view.dir[2] * 10 + 2]

  return (
    <figure
      className={`break-inside-avoid overflow-hidden rounded-lg border border-slate-200 bg-white ${className}`}
    >
      <figcaption className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
        <span className="text-sm font-semibold text-slate-900">{label}</span>
        <span className="text-xs text-slate-500">
          {pinsHere === 0 ? 'No findings' : `${pinsHere} finding${pinsHere === 1 ? '' : 's'}`}
        </span>
      </figcaption>
      <div className="relative aspect-[16/10] print:hidden">
        <Canvas
          orthographic
          frameloop="demand"
          dpr={[1, 2]}
          gl={{ preserveDrawingBuffer: true, antialias: true }}
          camera={{ position: [0, 30, 0], zoom: 100, near: 0.1, far: 100 }}
          onCreated={({ gl }) => register(viewId, gl.domElement)}
          aria-label={`${label} of the vehicle`}
          role="img"
        >
          <color attach="background" args={['#ffffff']} />
          <ambientLight intensity={0.95} />
          <directionalLight position={lightPosition} intensity={1.2} />
          <VehicleAssembly pose={view.pose} interactive={false} onReady={setRoot} />
          {root ? <OrthoFit root={root} view={view} /> : null}
          {root ? <CalloutPins root={root} viewId={viewId} numbered={numbered} /> : null}
        </Canvas>
      </div>
      {snapshot ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={snapshot} alt={`${label} snapshot`} className="hidden w-full print:block" />
      ) : null}
    </figure>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// Report
// ─────────────────────────────────────────────────────────────────────────────

const EXTERIOR_VIEWS: readonly ReportViewId[] = ['top', 'right', 'left', 'front', 'rear']

/**
 * 2D multi-view report: flat orthographic renders of the same vehicle model,
 * tinted by logged issues, with numbered callout pins matched to the tables.
 */
export default function Report2DViews() {
  const vehicleType = useInspectionStore((s) => s.vehicleType)
  const isHybrid = useInspectionStore((s) => s.isHybrid)
  const issues = useInspectionStore((s) => s.issues)
  const labels = useInspectionStore((s) => s.labels)

  const numbered = useMemo(() => numberFlaggedIssues(issues, isHybrid), [issues, isHybrid])
  const pinByKey = useMemo(
    () => new Map(numbered.map((entry) => [entry.key, entry.pin])),
    [numbered]
  )

  const showBottom = isFlagged(issues.undercarriage) || isFlagged(issues.fluid_leaks)
  const exteriorViews = showBottom ? [...EXTERIOR_VIEWS, 'bottom' as const] : EXTERIOR_VIEWS
  const viewOrder: ReportViewId[] = [
    ...exteriorViews,
    'interior_top',
    ...(isHybrid ? (['engine_top'] as const) : []),
  ]

  const keys = visibleKeys(isHybrid)
  const counts = {
    ok: keys.filter((key) => issues[key]?.status === 'ok').length,
    minor: keys.filter((key) => issues[key]?.status === 'minor').length,
    severe: keys.filter((key) => issues[key]?.status === 'severe').length,
    unchecked: keys.filter((key) => !issues[key]).length,
  }

  // ── Snapshot export ────────────────────────────────────────────────────────
  const canvases = useRef(new Map<ReportViewId, HTMLCanvasElement>())
  const [snapshots, setSnapshots] = useState<Partial<Record<ReportViewId, string>>>({})

  const register = useCallback((viewId: ReportViewId, canvas: HTMLCanvasElement | null) => {
    if (canvas) canvases.current.set(viewId, canvas)
    else canvases.current.delete(viewId)
  }, [])

  const capture = useCallback(() => {
    const shots: Partial<Record<ReportViewId, string>> = {}
    for (const [viewId, canvas] of canvases.current) shots[viewId] = canvas.toDataURL('image/png')
    return shots
  }, [])

  const downloadPngs = () => {
    const shots = capture()
    viewOrder.forEach((viewId, i) => {
      const dataUrl = shots[viewId]
      if (!dataUrl) return
      // Stagger the clicks: browsers drop simultaneous programmatic downloads.
      window.setTimeout(() => {
        const link = document.createElement('a')
        link.href = dataUrl
        link.download = `dvi-${vehicleType}-${viewId}.png`
        document.body.appendChild(link)
        link.click()
        link.remove()
      }, i * 200)
    })
  }

  const printReport = () => {
    // WebGL canvases print blank, so swap in PNG snapshots for the print layout.
    flushSync(() => setSnapshots(capture()))
    window.setTimeout(() => window.print(), 150)
  }

  const vehicleLabel = VEHICLE_TYPES.find((type) => type.id === vehicleType)?.label ?? vehicleType
  const categories = CATEGORY_ORDER.filter((category) => category !== 'engine' || isHybrid)
  const tileProps = { numbered, register }

  return (
    <div className="space-y-8 text-slate-900">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">Vehicle inspection report</h2>
          <p className="mt-1 text-sm text-slate-600">
            {vehicleLabel} · {isHybrid ? 'Hybrid' : 'Non-hybrid'} ·{' '}
            {new Date().toLocaleDateString()}
          </p>
          <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <div className="flex gap-1.5">
              <dt className="text-slate-600">Severe</dt>
              <dd className="font-semibold tabular-nums text-red-700">{counts.severe}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-slate-600">Minor</dt>
              <dd className="font-semibold tabular-nums text-amber-700">{counts.minor}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-slate-600">OK</dt>
              <dd className="font-semibold tabular-nums text-emerald-700">{counts.ok}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-slate-600">Not checked</dt>
              <dd className="font-semibold tabular-nums">{counts.unchecked}</dd>
            </div>
          </dl>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button
            type="button"
            onClick={downloadPngs}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500"
          >
            <Download className="h-4 w-4" aria-hidden />
            Download view PNGs
          </button>
          <button
            type="button"
            onClick={printReport}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500"
          >
            <Printer className="h-4 w-4" aria-hidden />
            Print / save PDF
          </button>
        </div>
      </header>

      <section aria-labelledby="report-exterior-views">
        <h3
          id="report-exterior-views"
          className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500"
        >
          Exterior views
        </h3>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 print:grid-cols-2">
          {exteriorViews.map((viewId) => (
            <ViewTile key={viewId} viewId={viewId} snapshot={snapshots[viewId]} {...tileProps} />
          ))}
        </div>
      </section>

      <section aria-labelledby="report-cutaway-views">
        <h3
          id="report-cutaway-views"
          className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500"
        >
          {isHybrid ? 'Interior and engine bay' : 'Interior'}
        </h3>
        <div className="grid gap-3 sm:grid-cols-2 print:grid-cols-2">
          <ViewTile viewId="interior_top" snapshot={snapshots.interior_top} {...tileProps} />
          {isHybrid ? (
            <ViewTile viewId="engine_top" snapshot={snapshots.engine_top} {...tileProps} />
          ) : null}
        </div>
      </section>

      {categories.map((category) => (
        <section
          key={category}
          aria-labelledby={`report-table-${category}`}
          className="break-inside-avoid"
        >
          <h3 id={`report-table-${category}`} className="mb-2 text-base font-semibold">
            {CATEGORY_LABELS[category]}
          </h3>
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-600">
                <tr>
                  <th scope="col" className="w-14 px-3 py-2 font-semibold">
                    Pin
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Item
                  </th>
                  <th scope="col" className="w-36 px-3 py-2 font-semibold">
                    Location
                  </th>
                  <th scope="col" className="w-32 px-3 py-2 font-semibold">
                    Condition
                  </th>
                  <th scope="col" className="px-3 py-2 font-semibold">
                    Notes
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {KEYS_BY_CATEGORY[category].map((key) => {
                  const issue = issues[key]
                  const pin = pinByKey.get(key)
                  return (
                    <tr key={key}>
                      <td className="px-3 py-2">
                        {pin && issue ? (
                          <span
                            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-slate-950 ring-1 ring-slate-900"
                            style={{ backgroundColor: STATUS_COLORS[issue.status] }}
                          >
                            {pin}
                          </span>
                        ) : (
                          <span className="text-slate-400">–</span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-medium">
                        {labels[key] ?? PART_DEFS[key].label}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {locationLabel(key, issue?.location) ?? '–'}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge status={issue?.status} />
                      </td>
                      <td className="px-3 py-2 text-slate-700">{issue?.note || '–'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  )
}
