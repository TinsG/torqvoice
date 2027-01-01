'use client'

import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { Canvas, useThree } from '@react-three/fiber'
import { CameraControls, ContactShadows, Environment, Lightformer } from '@react-three/drei'
import { MousePointerClick, RotateCcw, Zap } from 'lucide-react'
import VehicleAssembly, {
  getDviTexture,
  getNodesBox,
} from '@/features/dvi/Components/VehicleAssembly'
import { useInspectionStore, type FocusRequest } from '@/features/dvi/Lib/useDviStore'
import {
  CATEGORY_ORDER,
  KEYS_BY_CATEGORY,
  NODE,
  PART_DEFS,
  locationLabel,
  type InspectionCategory,
} from '@/features/dvi/Lib/dviModel'

// Default 3/4 exterior angle (front-left, slightly above).
const DEFAULT_POSITION: [number, number, number] = [4.4, 2.5, 5.2]
const DEFAULT_TARGET: [number, number, number] = [0, 0.7, 0]
/** Assemblies need this long to finish swinging before the final framing. */
const SETTLE_MS = 700

const TAB_LABELS: Record<InspectionCategory, string> = {
  exterior: 'Exterior',
  interior: 'Interior',
  engine: 'Engine',
}

type Controls = React.ComponentRef<typeof CameraControls>

/** Smallest rotation that takes `from` to an angle equivalent to `to`. */
function nearestAngle(from: number, to: number): number {
  const turn = Math.PI * 2
  const delta = ((((to - from) % turn) + turn + Math.PI) % turn) - Math.PI
  return from + delta
}

function frameNodes(
  controls: Controls,
  scene: THREE.Scene,
  focus: Extract<FocusRequest, { kind: 'fit' }>
) {
  const root = scene.getObjectByName(NODE.root)
  if (!root) return
  const box = getNodesBox(root, focus.nodes)
  if (box.isEmpty()) return

  // 'auto' places the camera on the side of the vehicle where the part sits.
  let azimuthDeg = 40
  if (focus.camera.azimuth === 'auto') {
    const bodyBox = getNodesBox(root, [NODE.body])
    const vehicleBox = bodyBox.isEmpty() ? new THREE.Box3().setFromObject(root) : bodyBox
    const centre = vehicleBox.getCenter(new THREE.Vector3())
    const half = vehicleBox.getSize(new THREE.Vector3()).multiplyScalar(0.5)
    const part = box.getCenter(new THREE.Vector3()).sub(centre)
    const nx = part.x / Math.max(half.x, 0.001)
    const nz = part.z / Math.max(half.z, 0.001)
    if (Math.hypot(nx, nz) > 0.2) azimuthDeg = THREE.MathUtils.radToDeg(Math.atan2(nx, nz))
  } else {
    azimuthDeg = focus.camera.azimuth
  }

  const azimuth = nearestAngle(controls.azimuthAngle, THREE.MathUtils.degToRad(azimuthDeg))
  const polar = THREE.MathUtils.degToRad(focus.camera.polar)

  // fitToBox frames the part from the nearest axis-aligned side; the second
  // rotateTo then settles on the angled inspection view around the same target.
  void controls.rotateTo(azimuth, polar, true)
  void controls.fitToBox(box.expandByScalar(focus.margin), true)
  void controls.rotateTo(azimuth, polar, true)
}

function CameraRig() {
  const controlsRef = useRef<Controls>(null)
  const scene = useThree((state) => state.scene)
  const focus = useInspectionStore((s) => s.focus)

  useEffect(() => {
    const controls = controlsRef.current
    if (!controls) return
    if (!focus) {
      void controls.setLookAt(...DEFAULT_POSITION, ...DEFAULT_TARGET, false)
      return
    }
    if (focus.kind === 'reset') {
      void controls.setLookAt(...DEFAULT_POSITION, ...DEFAULT_TARGET, true)
      return
    }
    // Frame now for an immediate response, then again once the hood / doors
    // have finished moving and the part's bounding box is final.
    frameNodes(controls, scene, focus)
    const timer = window.setTimeout(() => frameNodes(controls, scene, focus), SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [focus, scene])

  return (
    <CameraControls
      ref={controlsRef}
      makeDefault
      minDistance={0.35}
      maxDistance={16}
      maxPolarAngle={Math.PI}
      smoothTime={0.3}
    />
  )
}

/** Matte studio floor. It is single-sided, so views from under the car see straight through it. */
function StudioFloor() {
  const texture = useMemo(() => {
    const map = getDviTexture('asphalt').clone()
    map.repeat.set(40, 40)
    map.needsUpdate = true
    return map
  }, [])
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <circleGeometry args={[30, 64]} />
      <meshStandardMaterial
        color="#1c212b"
        roughness={0.9}
        metalness={0}
        bumpMap={texture}
        bumpScale={0.15}
      />
    </mesh>
  )
}

const PAINT_SWATCHES: readonly { label: string; color: string | null }[] = [
  { label: 'Original', color: null },
  { label: 'Pearl white', color: '#e9edf0' },
  { label: 'Silver', color: '#b9c3cd' },
  { label: 'Graphite', color: '#3a4048' },
  { label: 'Midnight blue', color: '#1f3a5f' },
  { label: 'Forest green', color: '#2f5d4a' },
  { label: 'Sand', color: '#c2b59b' },
]

function PaintSwatches() {
  const paintColor = useInspectionStore((s) => s.paintColor)
  const setPaintColor = useInspectionStore((s) => s.setPaintColor)
  return (
    <div
      role="radiogroup"
      aria-label="Paint colour"
      className="flex items-center gap-1.5 rounded-lg bg-slate-900/80 px-2.5 py-2 backdrop-blur"
    >
      <span className="mr-1 text-xs font-medium text-slate-300">Paint</span>
      {PAINT_SWATCHES.map((swatch) => {
        const selected = swatch.color === paintColor
        return (
          <button
            key={swatch.label}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={swatch.label}
            title={swatch.label}
            onClick={() => setPaintColor(swatch.color)}
            className={`h-6 w-6 rounded-full border-2 transition-transform focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              selected ? 'scale-110 border-sky-400' : 'border-slate-500 hover:border-slate-300'
            }`}
            style={{
              background: swatch.color ?? 'conic-gradient(#b9c3cd 0 33%, #1f3a5f 0 66%, #2f5d4a 0)',
            }}
          />
        )
      })}
    </div>
  )
}

function CategoryTabs() {
  const isHybrid = useInspectionStore((s) => s.isHybrid)
  const activeCategory = useInspectionStore((s) => s.activeCategory)
  const setCategory = useInspectionStore((s) => s.setCategory)
  const categories = CATEGORY_ORDER.filter((category) => category !== 'engine' || isHybrid)

  return (
    <div
      role="tablist"
      aria-label="Inspection category"
      className="flex gap-1 rounded-lg bg-slate-900/80 p-1 backdrop-blur"
    >
      {categories.map((category) => {
        const selected = category === activeCategory
        return (
          <button
            key={category}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => setCategory(category)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400 ${
              selected
                ? 'bg-sky-500 text-white'
                : 'text-slate-300 hover:bg-slate-700/70 hover:text-white'
            }`}
          >
            {TAB_LABELS[category]} ({KEYS_BY_CATEGORY[category].length})
          </button>
        )
      })}
    </div>
  )
}

function HybridToggle() {
  const isHybrid = useInspectionStore((s) => s.isHybrid)
  const setHybrid = useInspectionStore((s) => s.setHybrid)
  const embedded = useInspectionStore((s) => s.embedded)
  // Inside a saved inspection the checklist decides the drivetrain.
  if (embedded) return null
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isHybrid}
      onClick={() => setHybrid(!isHybrid)}
      className="flex items-center gap-2 rounded-lg bg-slate-900/80 px-3 py-2 text-sm font-medium text-slate-200 backdrop-blur transition-colors hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
    >
      <Zap className={`h-4 w-4 ${isHybrid ? 'text-emerald-400' : 'text-slate-500'}`} aria-hidden />
      Hybrid Vehicle
      <span
        className={`relative h-5 w-9 rounded-full transition-colors ${isHybrid ? 'bg-emerald-500' : 'bg-slate-600'}`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${isHybrid ? 'left-[18px]' : 'left-0.5'}`}
        />
      </span>
    </button>
  )
}

function ActivePartChip() {
  const activeKey = useInspectionStore((s) => s.activeKey)
  const activeLocation = useInspectionStore((s) => s.activeLocation)
  const labels = useInspectionStore((s) => s.labels)
  if (!activeKey) {
    return (
      <p className="flex items-center gap-2 rounded-lg bg-slate-900/80 px-3 py-2 text-xs text-slate-300 backdrop-blur">
        <MousePointerClick className="h-4 w-4 text-sky-400" aria-hidden />
        Click the hood, a door, the roof or a wheel to open it. Drag to orbit, scroll to zoom.
      </p>
    )
  }
  const spot = locationLabel(activeKey, activeLocation ?? undefined)
  return (
    <p className="rounded-lg bg-slate-900/80 px-3 py-2 text-sm text-white backdrop-blur">
      <span className="mr-2 inline-block h-2 w-2 rounded-full bg-sky-400 align-middle" />
      {labels[activeKey] ?? PART_DEFS[activeKey].label}
      {spot ? <span className="text-slate-400"> · {spot}</span> : null}
    </p>
  )
}

/**
 * Main 3D viewport. Load it with `next/dynamic(..., { ssr: false })` — it
 * creates a WebGL context and must never render on the server.
 */
export default function Inspector3DCanvas({ className = '' }: { className?: string }) {
  const resetView = useInspectionStore((s) => s.resetView)

  return (
    <div className={`relative min-h-[420px] overflow-hidden rounded-xl bg-[#0d1118] ${className}`}>
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: DEFAULT_POSITION, fov: 36, near: 0.05, far: 100 }}
      >
        <color attach="background" args={['#0d1118']} />
        <fog attach="fog" args={['#0d1118', 16, 34]} />
        {/* Studio reflections built from light panels (no HDR download). */}
        <Environment resolution={256} frames={1}>
          <color attach="background" args={['#161c26']} />
          <Lightformer
            form="rect"
            intensity={4}
            position={[0, 7, 0]}
            rotation={[Math.PI / 2, 0, 0]}
            scale={[12, 5, 1]}
          />
          <Lightformer
            form="rect"
            intensity={2.5}
            position={[7, 2.5, 2]}
            rotation={[0, -Math.PI / 2, 0]}
            scale={[10, 2, 1]}
          />
          <Lightformer
            form="rect"
            intensity={2.5}
            position={[-7, 2.5, -2]}
            rotation={[0, Math.PI / 2, 0]}
            scale={[10, 2, 1]}
          />
          <Lightformer
            form="rect"
            intensity={2}
            position={[0, 2, 9]}
            rotation={[0, Math.PI, 0]}
            scale={[8, 2, 1]}
          />
          <Lightformer form="rect" intensity={1.5} position={[0, 2, -9]} scale={[8, 2, 1]} />
          <Lightformer
            form="ring"
            intensity={3}
            position={[4, 6, 6]}
            rotation={[Math.PI / 3, 0, 0]}
            scale={2}
          />
        </Environment>
        <hemisphereLight args={['#dbeafe', '#1e293b', 0.45]} />
        <directionalLight
          castShadow
          position={[5, 9, 6]}
          intensity={2.2}
          shadow-mapSize={[2048, 2048]}
          shadow-bias={-0.0004}
          shadow-normalBias={0.04}
          shadow-camera-left={-5}
          shadow-camera-right={5}
          shadow-camera-top={5}
          shadow-camera-bottom={-5}
          shadow-camera-near={1}
          shadow-camera-far={25}
        />
        <directionalLight position={[-6, 4, -5]} intensity={0.5} />
        {/* Fill from below so the undercarriage views are readable. */}
        <directionalLight position={[1, -6, 2]} intensity={0.8} />
        <StudioFloor />
        <ContactShadows
          position={[0, 0.004, 0]}
          scale={12}
          far={1.2}
          blur={2.2}
          opacity={0.6}
          resolution={512}
        />
        <VehicleAssembly />
        <CameraRig />
      </Canvas>

      <div className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-start justify-between gap-2">
        <div className="pointer-events-auto">
          <CategoryTabs />
        </div>
        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          <HybridToggle />
          <button
            type="button"
            onClick={resetView}
            className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-slate-900 shadow transition-colors hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
          >
            <RotateCcw className="h-4 w-4" aria-hidden />
            Reset View
          </button>
        </div>
      </div>

      <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-end justify-between gap-2">
        <ActivePartChip />
        <div className="pointer-events-auto">
          <PaintSwatches />
        </div>
      </div>
    </div>
  )
}
