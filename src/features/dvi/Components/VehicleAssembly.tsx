'use client'

import {
  Component,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import * as THREE from 'three'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import { useSpring } from '@react-spring/three'
import { useInspectionStore } from '@/features/dvi/Lib/useDviStore'
import {
  CABIN_GLASS_NODES,
  DOOR_IDS,
  NODE,
  NODE_TO_KEY,
  PART_DEFS,
  STATUS_COLORS,
  isFlagged,
  visibleKeys,
  type DoorId,
  type VehicleType,
} from '@/features/dvi/Lib/dviModel'

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/** A fixed assembly state. When passed, the store's animated state is ignored. */
export interface VehiclePose {
  hoodOpen: boolean
  openDoors: readonly DoorId[]
  roofHidden: boolean
  /** Hood opening in radians (defaults to `HOOD_OPEN_ANGLE`). */
  hoodAngle?: number
}

export interface VehicleAssemblyProps {
  /** Static pose for report views. Omit for the live, animated inspector. */
  pose?: VehiclePose
  /** Enables hover/click picking and the active-part highlight. */
  interactive?: boolean
  /** Called with the vehicle root once it is mounted and posed. */
  onReady?: (root: THREE.Object3D) => void
}

export const HOOD_OPEN_ANGLE = 1.15
export const DOOR_OPEN_ANGLE = 1.1
const ACTIVE_COLOR = '#38bdf8'

/** World-space bounding box around the named nodes (missing names are skipped). */
export function getNodesBox(root: THREE.Object3D, names: readonly string[]): THREE.Box3 {
  root.updateWorldMatrix(true, true)
  const box = new THREE.Box3()
  const part = new THREE.Box3()
  for (const name of names) {
    const node = root.getObjectByName(name)
    if (!node) continue
    part.setFromObject(node)
    if (!part.isEmpty()) box.union(part)
  }
  return box
}

// ─────────────────────────────────────────────────────────────────────────────
// Procedural fallback vehicle
//
// The body is one continuous lofted surface: a cross-section (rocker → body
// side → shoulder → side glass → roof) is swept from tail to nose while its
// width and heights follow smooth profile curves. Hood, doors, glass, lights
// and roof are then cut out of that surface, so every panel is curved and the
// shut lines follow the body.
// ─────────────────────────────────────────────────────────────────────────────

interface VehicleSpec {
  length: number
  width: number
  clearance: number
  /** Height of the belt line (bottom edge of the side windows). */
  belt: number
  roof: number
  wheelRadius: number
  hoodLength: number
  /** Axle distances from the front / rear end of the vehicle. */
  frontAxle: number
  rearAxle: number
  windshieldRake: number
  rear: 'trunk' | 'hatch' | 'bed'
  /** Plan-view rounding of nose and tail: length of the taper and its squareness. */
  nose: [length: number, exponent: number]
  tail: [length: number, exponent: number]
  /** Roof width as a share of body width (how far the side glass leans in). */
  tumble: number
  paint: string
}

const SPECS: Record<VehicleType, VehicleSpec> = {
  sedan: {
    length: 4.7,
    width: 1.84,
    clearance: 0.17,
    belt: 0.93,
    roof: 1.43,
    wheelRadius: 0.34,
    hoodLength: 1.3,
    frontAxle: 0.88,
    rearAxle: 0.78,
    windshieldRake: 0.72,
    rear: 'trunk',
    nose: [0.46, 3.0],
    tail: [0.42, 3.4],
    tumble: 0.78,
    paint: '#b9c3cd',
  },
  suv: {
    length: 4.75,
    width: 1.92,
    clearance: 0.24,
    belt: 1.08,
    roof: 1.7,
    wheelRadius: 0.39,
    hoodLength: 1.25,
    frontAxle: 0.86,
    rearAxle: 0.86,
    windshieldRake: 0.55,
    rear: 'hatch',
    nose: [0.44, 3.4],
    tail: [0.34, 4.2],
    tumble: 0.8,
    paint: '#1f3a5f',
  },
  truck: {
    length: 5.45,
    width: 1.98,
    clearance: 0.28,
    belt: 1.14,
    roof: 1.8,
    wheelRadius: 0.41,
    hoodLength: 1.4,
    frontAxle: 0.92,
    rearAxle: 1.1,
    windshieldRake: 0.48,
    rear: 'bed',
    nose: [0.42, 3.8],
    tail: [0.22, 6],
    tumble: 0.82,
    paint: '#2f5d4a',
  },
}

type Vec3 = [number, number, number]
type Axis = 'x' | 'y' | 'z'
type Point = [number, number]

// ── Procedural textures (drawn once on a canvas, no image files) ─────────────

export type DviTexture = 'tire' | 'leather' | 'asphalt' | 'grille' | 'plate' | 'lens'

const textureCache = new Map<DviTexture, THREE.CanvasTexture>()

function noise(ctx: CanvasRenderingContext2D, size: number, base: number, spread: number) {
  const image = ctx.createImageData(size, size)
  for (let i = 0; i < image.data.length; i += 4) {
    const value = base + (Math.random() - 0.5) * spread
    image.data[i] = image.data[i + 1] = image.data[i + 2] = value
    image.data[i + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
}

/** Small canvas textures used for tyre tread, leather grain, asphalt, grille mesh and plates. */
export function getDviTexture(kind: DviTexture): THREE.CanvasTexture {
  const cached = textureCache.get(kind)
  if (cached) return cached

  const canvas = document.createElement('canvas')
  const size = kind === 'plate' ? 256 : 128
  canvas.width = size
  canvas.height = kind === 'plate' ? 64 : size
  const ctx = canvas.getContext('2d')!

  if (kind === 'tire') {
    // Lathe UVs: u runs around the wheel, v across the profile (tread is the middle seventh).
    ctx.fillStyle = '#808080'
    ctx.fillRect(0, 0, size, size)
    ctx.strokeStyle = '#000000'
    ctx.lineWidth = 9
    const top = (size * 3) / 7 - 8
    const bottom = (size * 4) / 7 + 8
    for (let x = -size; x < size * 2; x += 32) {
      ctx.beginPath()
      ctx.moveTo(x, top)
      ctx.lineTo(x + 18, (top + bottom) / 2)
      ctx.lineTo(x, bottom)
      ctx.stroke()
    }
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(0, size / 2)
    ctx.lineTo(size, size / 2)
    ctx.stroke()
  } else if (kind === 'leather') {
    noise(ctx, size, 150, 90)
    ctx.globalAlpha = 0.5
    ctx.filter = 'blur(1px)'
    ctx.drawImage(canvas, 0, 0)
    ctx.filter = 'none'
    ctx.globalAlpha = 1
  } else if (kind === 'asphalt') {
    noise(ctx, size, 120, 70)
  } else if (kind === 'grille') {
    ctx.fillStyle = '#0b0f17'
    ctx.fillRect(0, 0, size, size)
    ctx.strokeStyle = '#475569'
    ctx.lineWidth = 5
    for (let i = -size; i < size * 2; i += 32) {
      ctx.beginPath()
      ctx.moveTo(i, 0)
      ctx.lineTo(i + size, size)
      ctx.moveTo(i + size, 0)
      ctx.lineTo(i, size)
      ctx.stroke()
    }
  } else if (kind === 'lens') {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, size, size)
    ctx.fillStyle = '#b6c2cf'
    for (let x = 0; x < size; x += 16) ctx.fillRect(x, 0, 3, size)
  } else {
    ctx.fillStyle = '#f8fafc'
    ctx.fillRect(0, 0, 256, 64)
    ctx.strokeStyle = '#0f172a'
    ctx.lineWidth = 4
    ctx.strokeRect(3, 3, 250, 58)
    ctx.fillStyle = '#0f172a'
    ctx.font = "700 38px system-ui, 'Segoe UI', sans-serif"
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('DVI · 2026', 128, 34)
  }

  const texture = new THREE.CanvasTexture(canvas)
  if (kind !== 'plate') texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  if (kind === 'grille' || kind === 'plate' || kind === 'lens')
    texture.colorSpace = THREE.SRGBColorSpace
  textureCache.set(kind, texture)
  return texture
}

function repeated(kind: DviTexture, x: number, y: number): THREE.CanvasTexture {
  const texture = getDviTexture(kind).clone()
  texture.repeat.set(x, y)
  texture.needsUpdate = true
  return texture
}

// ── Small geometry helpers ───────────────────────────────────────────────────

function standard(color: string, extra: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0.1, ...extra })
}

function addMesh(
  parent: THREE.Object3D,
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.MeshStandardMaterial,
  position: Vec3 = [0, 0, 0]
): THREE.Mesh {
  // Every mesh owns its material so parts can be tinted individually.
  const mesh = new THREE.Mesh(geometry, material.clone())
  mesh.name = name
  mesh.position.set(...position)
  parent.add(mesh)
  return mesh
}

function addBox(
  parent: THREE.Object3D,
  name: string,
  size: Vec3,
  position: Vec3,
  material: THREE.MeshStandardMaterial
) {
  return addMesh(parent, name, new THREE.BoxGeometry(...size), material, position)
}

function addCylinder(
  parent: THREE.Object3D,
  name: string,
  radius: number,
  length: number,
  axis: Axis,
  position: Vec3,
  material: THREE.MeshStandardMaterial
): THREE.Mesh {
  const mesh = addMesh(
    parent,
    name,
    new THREE.CylinderGeometry(radius, radius, length, 32),
    material,
    position
  )
  if (axis === 'x') mesh.rotation.z = Math.PI / 2
  if (axis === 'z') mesh.rotation.x = Math.PI / 2
  return mesh
}

function addGroup(parent: THREE.Object3D, name: string, position: Vec3 = [0, 0, 0]): THREE.Group {
  const group = new THREE.Group()
  group.name = name
  group.position.set(...position)
  parent.add(group)
  return group
}

function roundedRect(x0: number, y0: number, x1: number, y1: number, radius: number): THREE.Shape {
  const r = Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2)
  const shape = new THREE.Shape()
  shape.moveTo(x0 + r, y0)
  shape.lineTo(x1 - r, y0)
  shape.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false)
  shape.lineTo(x1, y1 - r)
  shape.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false)
  shape.lineTo(x0 + r, y1)
  shape.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false)
  shape.lineTo(x0, y0 + r)
  shape.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false)
  return shape
}

function roundedBox(
  width: number,
  height: number,
  depth: number,
  radius: number
): THREE.BufferGeometry {
  const bevel = Math.max(0, Math.min(radius, 0.025, depth / 2 - 0.001))
  const geometry = new THREE.ExtrudeGeometry(
    roundedRect(-width / 2, -height / 2, width / 2, height / 2, radius),
    {
      depth: depth - 2 * bevel,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelOffset: -bevel,
      bevelSegments: 3,
      curveSegments: 16,
    }
  )
  geometry.translate(0, 0, -(depth - 2 * bevel) / 2)
  return geometry
}

function addRounded(
  parent: THREE.Object3D,
  name: string,
  size: Vec3,
  position: Vec3,
  material: THREE.MeshStandardMaterial,
  radius = 0.035
) {
  return addMesh(parent, name, roundedBox(size[0], size[1], size[2], radius), material, position)
}

/** Tyre with tread and rounded shoulders, brake disc and caliper, five-spoke alloy rim. */
function buildWheel(
  parent: THREE.Object3D,
  name: string,
  radius: number,
  position: Vec3,
  rubber: THREE.MeshStandardMaterial,
  alloy: THREE.MeshStandardMaterial,
  dark: THREE.MeshStandardMaterial,
  caliper: THREE.MeshStandardMaterial
) {
  const wheel = addGroup(parent, name, position)
  const half = 0.12
  const inner = radius * 0.66
  const profile = [
    new THREE.Vector2(inner, -half),
    new THREE.Vector2(radius - 0.05, -half),
    new THREE.Vector2(radius - 0.015, -half + 0.025),
    new THREE.Vector2(radius, -half + 0.06),
    new THREE.Vector2(radius, half - 0.06),
    new THREE.Vector2(radius - 0.015, half - 0.025),
    new THREE.Vector2(radius - 0.05, half),
    new THREE.Vector2(inner, half),
  ]
  const tire = addMesh(wheel, `${name}_Tire`, new THREE.LatheGeometry(profile, 56), rubber)
  tire.rotation.z = Math.PI / 2
  addCylinder(wheel, `${name}_Barrel`, inner + 0.004, half * 2 - 0.06, 'x', [0, 0, 0], dark)
  addCylinder(wheel, `${name}_Brake_Disc`, inner * 0.8, 0.03, 'x', [0, 0, 0], alloy)
  addBox(
    wheel,
    `${name}_Caliper`,
    [0.07, inner * 0.5, 0.09],
    [0, inner * 0.15, inner * 0.62],
    caliper
  )
  const rimLip = addMesh(
    wheel,
    `${name}_Rim_Lip`,
    new THREE.TorusGeometry(inner, 0.014, 10, 48),
    alloy
  )
  rimLip.rotation.y = Math.PI / 2
  rimLip.scale.z = (half * 2 - 0.02) / 0.028
  for (let i = 0; i < 5; i++) {
    const spoke = addBox(
      wheel,
      `${name}_Spoke_${i + 1}`,
      [half * 2 - 0.03, inner - 0.01, 0.045],
      [0, 0, 0],
      alloy
    )
    spoke.geometry.translate(0, (inner - 0.01) / 2, 0)
    spoke.rotation.x = (i / 5) * Math.PI * 2
  }
  addCylinder(wheel, `${name}_Hub`, radius * 0.17, half * 2 - 0.01, 'x', [0, 0, 0], alloy)
  return wheel
}

// ── Lofted body surface ──────────────────────────────────────────────────────

interface BodyGrid {
  /** `P[i][j]`: station i along the length, j around the section (right rocker → roof → left rocker). */
  P: THREE.Vector3[][]
  N: THREE.Vector3[][]
  cols: number
}

type Quad = [i: number, j: number]

/**
 * Turns a set of surface quads into a solid panel: outer skin, an inner skin
 * `thickness` behind it and edge walls. `inset` pushes the whole panel inwards
 * (used for door trim cards).
 */
function panelGeometry(
  grid: BodyGrid,
  quads: readonly Quad[],
  thickness: number,
  origin: THREE.Vector3 = new THREE.Vector3(),
  inset = 0
): THREE.BufferGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []
  const outer = new Map<number, number>()
  const inner = new Map<number, number>()
  const edges = new Map<string, { a: Quad; b: Quad; count: number }>()
  const id = (i: number, j: number) => i * grid.cols + j
  const point = new THREE.Vector3()

  const push = (p: THREE.Vector3, n: THREE.Vector3, sign: number) => {
    positions.push(p.x - origin.x, p.y - origin.y, p.z - origin.z)
    normals.push(n.x * sign, n.y * sign, n.z * sign)
    uvs.push(p.x + p.z, p.y)
    return positions.length / 3 - 1
  }
  const vertex = (map: Map<number, number>, i: number, j: number, depth: number, sign: number) => {
    const key = id(i, j)
    let index = map.get(key)
    if (index === undefined) {
      point.copy(grid.P[i][j]).addScaledVector(grid.N[i][j], -depth)
      index = push(point, grid.N[i][j], sign)
      map.set(key, index)
    }
    return index
  }
  const edge = (a: Quad, b: Quad) => {
    const ka = id(a[0], a[1])
    const kb = id(b[0], b[1])
    const key = ka < kb ? `${ka}:${kb}` : `${kb}:${ka}`
    const existing = edges.get(key)
    if (existing) existing.count += 1
    else edges.set(key, { a, b, count: 1 })
  }

  for (const [i, j] of quads) {
    const corners: Quad[] = [
      [i, j],
      [i + 1, j],
      [i + 1, j + 1],
      [i, j + 1],
    ]
    const o = corners.map(([ci, cj]) => vertex(outer, ci, cj, inset, 1))
    const n = corners.map(([ci, cj]) => vertex(inner, ci, cj, inset + thickness, -1))
    indices.push(o[0], o[1], o[2], o[0], o[2], o[3], n[0], n[2], n[1], n[0], n[3], n[2])
    for (let k = 0; k < 4; k++) edge(corners[k], corners[(k + 1) % 4])
  }

  // Close the open rim so the panel has a visible edge thickness.
  const pa = new THREE.Vector3()
  const pb = new THREE.Vector3()
  const wallNormal = new THREE.Vector3()
  for (const { a, b, count } of edges.values()) {
    if (count !== 1) continue
    const na = grid.N[a[0]][a[1]]
    const nb = grid.N[b[0]][b[1]]
    pa.copy(grid.P[a[0]][a[1]]).addScaledVector(na, -inset)
    pb.copy(grid.P[b[0]][b[1]]).addScaledVector(nb, -inset)
    wallNormal.subVectors(pb, pa).cross(na).normalize()
    const v0 = push(pa, wallNormal, 1)
    const v1 = push(pb, wallNormal, 1)
    const v2 = push(pb.clone().addScaledVector(nb, -thickness), wallNormal, 1)
    const v3 = push(pa.clone().addScaledVector(na, -thickness), wallNormal, 1)
    indices.push(v0, v1, v2, v0, v2, v3)
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  return geometry
}

/** Thin dark line around a panel: the shut line between doors / hood and the body. */
function shutLine(
  grid: BodyGrid,
  quads: readonly Quad[],
  origin: THREE.Vector3
): THREE.LineSegments {
  const edges = new Map<string, { a: Quad; b: Quad; count: number }>()
  const id = (i: number, j: number) => i * grid.cols + j
  for (const [i, j] of quads) {
    const corners: Quad[] = [
      [i, j],
      [i + 1, j],
      [i + 1, j + 1],
      [i, j + 1],
    ]
    for (let k = 0; k < 4; k++) {
      const a = corners[k]
      const b = corners[(k + 1) % 4]
      const ka = id(a[0], a[1])
      const kb = id(b[0], b[1])
      const key = ka < kb ? `${ka}:${kb}` : `${kb}:${ka}`
      const existing = edges.get(key)
      if (existing) existing.count += 1
      else edges.set(key, { a, b, count: 1 })
    }
  }
  const positions: number[] = []
  const p = new THREE.Vector3()
  for (const { a, b, count } of edges.values()) {
    if (count !== 1) continue
    for (const [i, j] of [a, b]) {
      p.copy(grid.P[i][j]).addScaledVector(grid.N[i][j], 0.004).sub(origin)
      positions.push(p.x, p.y, p.z)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  const line = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#05070b' }))
  line.name = 'Shut_Line'
  line.raycast = () => undefined // never intercept clicks
  return line
}

/**
 * Builds the fallback vehicle. It carries every node of the `.glb` contract,
 * so all 21 inspection keys work before real models exist.
 */
export function buildProceduralVehicle(type: VehicleType): THREE.Group {
  const s = SPECS[type]
  const root = new THREE.Group()
  root.name = NODE.root

  // ── Materials ─────────────────────────────────────────────────────────────
  const paint = new THREE.MeshPhysicalMaterial({
    color: s.paint,
    roughness: 0.28,
    metalness: 0.55,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    side: THREE.DoubleSide,
  })
  paint.userData.paint = true // recoloured by the paint swatches
  const gloss = new THREE.MeshPhysicalMaterial({
    color: '#0b0f17',
    roughness: 0.2,
    metalness: 0.4,
    clearcoat: 1,
    side: THREE.DoubleSide,
  })
  const trim = standard('#161b24', { roughness: 0.75 })
  const plastic = standard('#20262f', {
    roughness: 0.9,
    bumpMap: repeated('leather', 6, 6),
    bumpScale: 0.6,
  })
  const darkMetal = standard('#374151', { roughness: 0.5, metalness: 0.6 })
  const silver = standard('#d5dbe3', { roughness: 0.22, metalness: 0.9 })
  const rubber = standard('#0a0c10', {
    roughness: 0.88,
    bumpMap: repeated('tire', 40, 1),
    bumpScale: 2.5,
  })
  const leather = standard('#3a3632', {
    roughness: 0.62,
    bumpMap: repeated('leather', 5, 5),
    bumpScale: 1.2,
  })
  const glass = new THREE.MeshPhysicalMaterial({
    color: '#6f8ea6',
    roughness: 0.03,
    metalness: 0.2,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
  })
  const lamp = standard('#ffffff', {
    emissive: '#eaf4ff',
    emissiveIntensity: 0.75,
    emissiveMap: repeated('lens', 14, 1),
    roughness: 0.1,
    side: THREE.DoubleSide,
  })
  const tailLamp = standard('#5f0d12', {
    emissive: '#ff1f2e',
    emissiveIntensity: 0.8,
    roughness: 0.2,
    side: THREE.DoubleSide,
  })
  const grilleMesh = standard('#ffffff', {
    map: repeated('grille', 9, 9),
    roughness: 0.6,
    metalness: 0.3,
    side: THREE.DoubleSide,
  })
  const display = standard('#0f172a', {
    emissive: '#22d3ee',
    emissiveIntensity: 0.55,
    roughness: 0.15,
  })
  const control = standard('#e2e8f0', { roughness: 0.5 })
  const plate = standard('#ffffff', { map: getDviTexture('plate'), roughness: 0.5 })
  const caliper = standard('#2563eb', { roughness: 0.4, metalness: 0.3 })
  const hvOrange = standard('#f97316', { roughness: 0.5 })
  const brass = standard('#b08d57', { roughness: 0.35, metalness: 0.7 })
  const tank = standard('#f1f5f9', { roughness: 0.3, transparent: true, opacity: 0.8 })

  // ── Key dimensions ────────────────────────────────────────────────────────
  const halfW = s.width / 2
  const zFront = s.length / 2
  const zRear = -zFront
  const y0 = s.clearance + 0.02 // rocker (lower edge of the body sides)
  const floorY = s.clearance + 0.14 // cabin floor / door sill height
  const zCowl = zFront - s.hoodLength
  const frontDoorLength = 1.16
  const rearDoorLength = 1.02
  const zDoorFront = zCowl - 0.04
  const zPillarB = zDoorFront - frontDoorLength
  const zDoorRear = zPillarB - rearDoorLength
  const zCabinRear = zDoorRear - 0.02
  const zAxleFront = zFront - s.frontAxle
  const zAxleRear = zRear + s.rearAxle
  const archRadius = s.wheelRadius + 0.055
  const zGlassBase = zCowl + 0.04 // foot of the windshield
  const zRoofFront = zCowl - s.windshieldRake
  const zRearLow =
    s.rear === 'trunk' ? zCabinRear - 0.42 : s.rear === 'hatch' ? zRear + 0.1 : zCabinRear - 0.1
  const zRearHigh =
    s.rear === 'trunk' ? zCabinRear + 0.24 : s.rear === 'hatch' ? zRear + 0.42 : zCabinRear - 0.02
  const zHoodFront = zFront - 0.16
  const zLightStart = zFront - 0.34
  const zTailLightStart = zRear + (s.rear === 'bed' ? 0.2 : 0.32)

  /** Smooth 0→1 ramp between two positions (works in either direction). */
  const ramp = (x: number, from: number, to: number) => {
    const t = THREE.MathUtils.clamp((x - from) / (to - from), 0, 1)
    return t * t * (3 - 2 * t)
  }
  const superEnd = (d: number, n: number) =>
    Math.pow(Math.max(0, 1 - Math.pow(THREE.MathUtils.clamp(d, 0, 1), n)), 1 / n)

  // Profile curves along the length of the vehicle.
  const halfWidthAt = (z: number) => {
    let w =
      halfW *
      (0.965 + 0.035 * Math.sin(Math.PI * THREE.MathUtils.clamp((z - zRear) / s.length, 0, 1)))
    if (z > zFront - s.nose[0]) w *= superEnd((z - (zFront - s.nose[0])) / s.nose[0], s.nose[1])
    if (z < zRear + s.tail[0]) w *= superEnd((zRear + s.tail[0] - z) / s.tail[0], s.tail[1])
    return w
  }
  const bottomAt = (z: number) =>
    y0 + 0.1 * ramp(z, zAxleFront + 0.2, zFront) + 0.1 * ramp(z, zAxleRear - 0.2, zRear)
  const shoulderAt = (z: number) => {
    const front =
      0.09 * ramp(z, zCowl - 0.2, zFront - 0.25) + 0.13 * ramp(z, zFront - 0.4, zFront) ** 2
    const rear =
      s.rear === 'trunk'
        ? 0.03 * ramp(z, zCabinRear, zRearLow) + 0.09 * ramp(z, zRear + 0.4, zRear) ** 2
        : s.rear === 'hatch'
          ? 0.05 * ramp(z, zRear + 0.3, zRear) ** 2
          : 0.07 * ramp(z, zRearHigh, zRearLow)
    return s.belt - front - rear
  }
  /** 0 over hood / deck, 1 over the cabin: drives windshield and rear-glass slopes. */
  const cabinAt = (z: number) => ramp(z, zGlassBase, zRoofFront) * ramp(z, zRearLow, zRearHigh)
  const zRoofMid = (zRoofFront + zRearHigh) / 2
  const topAt = (z: number) => {
    const base = shoulderAt(z) + 0.06
    const crown =
      s.roof - 0.045 * ((z - zRoofMid) / Math.max(0.1, (zRoofFront - zRearHigh) / 2)) ** 2
    return base + (crown - base) * cabinAt(z)
  }

  // Rows around half a section: body side, side glass, top.
  const sideRows = 14
  const glassRows = 8
  const topRows = 10
  const halfRows = sideRows + glassRows + topRows
  const cols = halfRows * 2 + 1

  /** Right half of the cross-section at `z`, from the rocker up to the roof centre. */
  const section = (z: number): Point[] => {
    const w = halfWidthAt(z)
    const yb = bottomAt(z)
    const ys = shoulderAt(z)
    const cabin = cabinAt(z)
    const yt = topAt(z)
    const ye = Math.max(yt - THREE.MathUtils.lerp(0.035, 0.06, cabin), ys + 0.004)
    const wt = w * THREE.MathUtils.lerp(0.9, s.tumble, cabin)
    const points: Point[] = []
    for (let k = 0; k <= sideRows; k++) {
      const t = k / sideRows
      const a = (1 - t) * (1 - t)
      const b = 2 * t * (1 - t)
      const c = t * t
      points.push([
        a * 0.93 * w + b * 1.07 * w + c * w,
        a * yb + b * THREE.MathUtils.lerp(yb, ys, 0.45) + c * ys,
      ])
    }
    for (let k = 1; k <= glassRows; k++) {
      const t = k / glassRows
      const a = (1 - t) * (1 - t)
      const b = 2 * t * (1 - t)
      const c = t * t
      const cx = THREE.MathUtils.lerp(w, wt, 0.4) + 0.03 * cabin * (w / halfW)
      points.push([
        a * w + b * cx + c * wt,
        a * ys + b * THREE.MathUtils.lerp(ys, ye, 0.6) + c * ye,
      ])
    }
    for (let k = 1; k <= topRows; k++) {
      const u = k / topRows
      // Tighter spacing near the edge gives a rounded roof rail / hood shoulder.
      const x = wt * (1 - Math.pow(u, 0.8))
      points.push([x, ye + (yt - ye) * Math.sin((Math.PI / 2) * Math.pow(u, 0.75))])
    }
    return points
  }

  // ── Stations along the length (dense at nose / tail, exact at panel edges) ──
  const stationSet = new Set<number>()
  const addStation = (z: number) =>
    stationSet.add(Math.round(THREE.MathUtils.clamp(z, zRear, zFront) * 1e4) / 1e4)
  ;[
    zRear,
    zFront,
    zDoorFront,
    zPillarB,
    zPillarB - 0.05,
    zPillarB + 0.05,
    zDoorRear,
    zGlassBase,
    zRoofFront,
    zRearLow,
    zRearHigh,
    zHoodFront,
    zLightStart,
    zTailLightStart,
    zCabinRear - 0.1,
  ].forEach(addStation)
  for (let k = 0; k <= 20; k++) {
    const d = Math.sin((Math.PI / 2) * (k / 20))
    addStation(zFront - s.nose[0] + s.nose[0] * d)
    addStation(zRear + s.tail[0] - s.tail[0] * d)
  }
  const keyStations = [...stationSet].sort((a, b) => a - b)
  const stations: number[] = []
  keyStations.forEach((z, index) => {
    if (index > 0) {
      const previous = keyStations[index - 1]
      const steps = Math.ceil((z - previous) / 0.04)
      for (let k = 1; k < steps; k++) stations.push(previous + ((z - previous) * k) / steps)
    }
    stations.push(z)
  })

  // ── Surface grid + smooth normals ─────────────────────────────────────────
  const grid: BodyGrid = { P: [], N: [], cols }
  for (const z of stations) {
    const half = section(z)
    const row: THREE.Vector3[] = []
    for (let j = 0; j < cols; j++) {
      const [x, y] = j <= halfRows ? half[j] : half[cols - 1 - j]
      row.push(new THREE.Vector3(j <= halfRows ? -x : x, y, z)) // right side of the car is −X
    }
    grid.P.push(row)
  }
  const last = stations.length - 1
  const du = new THREE.Vector3()
  const dv = new THREE.Vector3()
  const outward = new THREE.Vector3()
  for (let i = 0; i <= last; i++) {
    const normalsRow: THREE.Vector3[] = []
    const midY = (bottomAt(stations[i]) + topAt(stations[i])) / 2
    for (let j = 0; j < cols; j++) {
      du.subVectors(grid.P[Math.min(i + 1, last)][j], grid.P[Math.max(i - 1, 0)][j])
      dv.subVectors(grid.P[i][Math.min(j + 1, cols - 1)], grid.P[i][Math.max(j - 1, 0)])
      const normal = new THREE.Vector3().crossVectors(du, dv)
      outward.set(grid.P[i][j].x, grid.P[i][j].y - midY, stations[i] * 0.08)
      if (normal.lengthSq() < 1e-12) normal.set(0, 0, Math.sign(stations[i]) || 1)
      else normal.normalize()
      if (normal.dot(outward) < 0) normal.negate()
      normalsRow.push(normal)
    }
    grid.N.push(normalsRow)
  }

  // ── Wheel arches: pull the body-side vertices back onto the arch circle ────
  const inArch: boolean[][] = stations.map(() => new Array<boolean>(cols).fill(false))
  for (let i = 0; i <= last; i++) {
    for (let j = 0; j < cols; j++) {
      const row = j <= halfRows ? j : cols - 1 - j
      if (row > sideRows) continue
      const p = grid.P[i][j]
      for (const cz of [zAxleFront, zAxleRear]) {
        const dz = p.z - cz
        const dy = p.y - s.wheelRadius
        if (dz * dz + dy * dy >= archRadius * archRadius) continue
        inArch[i][j] = true
        if (dy >= 0) {
          const scale = archRadius / Math.max(Math.hypot(dz, dy), 1e-6)
          p.z = cz + dz * scale
          p.y = s.wheelRadius + dy * scale
        } else {
          p.z = cz + (dz >= 0 ? 1 : -1) * Math.sqrt(archRadius * archRadius - dy * dy)
        }
      }
    }
  }

  // ── Cut the surface into named panels ─────────────────────────────────────
  const panels = new Map<string, Quad[]>()
  const classify = (i: number, j: number): string | null => {
    const z = (stations[i] + stations[i + 1]) / 2
    const row = j < halfRows ? j : cols - 2 - j
    const side = j < halfRows ? 'R' : 'L'
    const widthShare = halfWidthAt(z) / halfW

    if (row < sideRows) {
      if (inArch[i][j] && inArch[i + 1][j] && inArch[i][j + 1] && inArch[i + 1][j + 1]) return null
      const lampBand = row >= sideRows - 3 && row <= sideRows - 2
      if (z > zLightStart && lampBand) return widthShare > 0.5 ? `headlight:${side}` : 'grille'
      if (z > zFront - 0.1 && row >= 2 && row <= 6 && widthShare < 0.8) return 'intake'
      if (z < zTailLightStart && lampBand)
        return widthShare > 0.45 ? `taillight:${side}` : 'tailbar'
      if (z < zDoorFront && z > zPillarB) return `door:F${side}`
      if (z < zPillarB && z > zDoorRear) return `door:R${side}`
      return 'body'
    }

    const cabin = cabinAt(z)
    if (row < sideRows + glassRows) {
      if (cabin < 0.06) return 'body' // hood shoulder, trunk shoulder, bed rail
      if (row === sideRows + glassRows - 1) return 'roof' // roof rail and A / C pillars
      if (Math.abs(z - zPillarB) < 0.05) return 'pillar'
      if (z < zDoorFront && z > zPillarB) return `glass:F${side}`
      if (z < zPillarB && z > zDoorRear) return `glass:R${side}`
      if (s.rear === 'hatch' && z < zDoorRear - 0.08 && z > zRearHigh + 0.1)
        return `quarter:${side}`
      return z > zDoorFront ? 'body' : 'roof'
    }

    if (s.rear === 'bed' && z < zCabinRear - 0.1) return null // open load bed
    if (z > zGlassBase) return z < zHoodFront ? 'hood' : 'body'
    if (z > zRoofFront) return 'windshield'
    if (z > zRearHigh) return 'roof'
    if (z > zRearLow) return 'rearWindow'
    return 'body'
  }
  for (let i = 0; i < last; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const key = classify(i, j)
      if (!key) continue
      const list = panels.get(key)
      if (list) list.push([i, j])
      else panels.set(key, [[i, j]])
    }
  }
  const quadsOf = (key: string): Quad[] => panels.get(key) ?? []
  const skin = (
    parent: THREE.Object3D,
    name: string,
    key: string,
    material: THREE.MeshStandardMaterial,
    thickness: number,
    origin?: THREE.Vector3
  ) => {
    const quads = quadsOf(key)
    if (quads.length === 0) return null
    return addMesh(parent, name, panelGeometry(grid, quads, thickness, origin), material)
  }

  /** x of the body side at a given position and height (for handles, mirrors). */
  const bodySideX = (z: number, y: number) => {
    const points = section(z)
    for (let k = 1; k <= sideRows; k++) {
      if (points[k][1] >= y) {
        const t = (y - points[k - 1][1]) / Math.max(points[k][1] - points[k - 1][1], 1e-6)
        return THREE.MathUtils.lerp(points[k - 1][0], points[k][0], THREE.MathUtils.clamp(t, 0, 1))
      }
    }
    return points[sideRows][0]
  }

  // ── Body_Chassis ──────────────────────────────────────────────────────────
  const body = addGroup(root, NODE.body)
  skin(body, 'Body_Shell', 'body', paint, 0.03)
  skin(body, 'Grille', 'grille', grilleMesh, 0.02)
  skin(body, 'Lower_Intake', 'intake', grilleMesh, 0.02)
  addBox(body, 'Body_Floor', [s.width - 0.3, 0.1, s.length - 0.7], [0, s.clearance + 0.07, 0], trim)
  addBox(
    body,
    'Plate_Front',
    [0.3, 0.075, 0.012],
    [0, bottomAt(zFront) + 0.22, zFront + 0.004],
    plate
  )
  addBox(
    body,
    'Plate_Rear',
    [0.3, 0.075, 0.012],
    [0, shoulderAt(zRear) - 0.34, zRear - 0.004],
    plate
  ).rotation.y = Math.PI
  for (const side of [-1, 1] as const) {
    const tag = side < 0 ? 'R' : 'L'
    addBox(
      body,
      `Sill_${tag}`,
      [0.1, floorY - y0, zDoorFront - zDoorRear],
      [side * (halfW - 0.17), (floorY + y0) / 2, (zDoorFront + zDoorRear) / 2],
      trim
    )
    // Wheel-well liners close the arches so you cannot see through the body.
    for (const [end, z] of [
      ['Front', zAxleFront],
      ['Rear', zAxleRear],
    ] as const) {
      addBox(
        body,
        `Wheel_Liner_${end}_${tag}`,
        [0.02, s.wheelRadius + archRadius - y0 + 0.02, archRadius * 2 + 0.08],
        [side * (halfW - 0.31), (y0 + s.wheelRadius + archRadius + 0.02) / 2, z],
        trim
      )
    }
  }
  addBox(
    body,
    'Firewall',
    [s.width - 0.3, s.belt - floorY, 0.05],
    [0, (s.belt + floorY) / 2, zCowl],
    trim
  )
  if (s.rear === 'trunk') {
    addBox(
      body,
      'Cabin_Rear_Wall',
      [s.width - 0.3, s.belt - floorY, 0.05],
      [0, (s.belt + floorY) / 2, zCabinRear - 0.08],
      trim
    )
    addBox(
      body,
      'Parcel_Shelf',
      [s.width - 0.36, 0.03, 0.4],
      [0, s.belt - 0.06, zCabinRear - 0.26],
      plastic
    )
  } else if (s.rear === 'bed') {
    const bedLength = zCabinRear - 0.14 - (zRear + 0.08)
    addBox(
      body,
      'Cab_Rear_Wall',
      [s.width - 0.2, s.belt - floorY + 0.04, 0.06],
      [0, (s.belt + floorY) / 2, zCabinRear - 0.11],
      paint
    )
    addBox(
      body,
      'Bed_Floor',
      [s.width - 0.24, 0.05, bedLength],
      [0, s.clearance + 0.38, zRear + 0.08 + bedLength / 2],
      plastic
    )
  }

  // ── Roof_Panel ────────────────────────────────────────────────────────────
  const roof = addGroup(root, NODE.roof)
  skin(roof, 'Roof_Skin', 'roof', paint, 0.03)
  skin(roof, 'Pillar_B', 'pillar', gloss, 0.03)

  // ── Windows_Group ─────────────────────────────────────────────────────────
  const windows = addGroup(root, NODE.windows)
  skin(windows, NODE.windshield, 'windshield', glass, 0.008)
  skin(windows, NODE.rearWindow, 'rearWindow', glass, 0.008)
  skin(windows, 'Quarter_Window_R', 'quarter:R', glass, 0.008)
  skin(windows, 'Quarter_Window_L', 'quarter:L', glass, 0.008)

  // ── Lights_Group ──────────────────────────────────────────────────────────
  const lights = addGroup(root, NODE.lights)
  skin(lights, 'Headlight_R', 'headlight:R', lamp, 0.02)
  skin(lights, 'Headlight_L', 'headlight:L', lamp, 0.02)
  skin(lights, 'Taillight_R', 'taillight:R', tailLamp, 0.02)
  skin(lights, 'Taillight_L', 'taillight:L', tailLamp, 0.02)
  skin(lights, 'Taillight_Bar', 'tailbar', tailLamp, 0.02)

  // ── Undercarriage_Plate ───────────────────────────────────────────────────
  const underPlate = addBox(
    root,
    NODE.undercarriage,
    [s.width - 0.7, 0.04, s.length - 0.9],
    [0, s.clearance, 0],
    darkMetal
  )
  for (const [tag, z] of [
    ['Front', zAxleFront],
    ['Rear', zAxleRear],
  ] as const) {
    addCylinder(
      underPlate,
      `Axle_${tag}`,
      0.04,
      s.width - 0.4,
      'x',
      [0, s.wheelRadius - s.clearance, z],
      silver
    )
    addBox(underPlate, `Subframe_${tag}`, [s.width - 0.9, 0.05, 0.5], [0, -0.03, z], trim)
  }
  addCylinder(
    underPlate,
    'Exhaust_Pipe',
    0.035,
    s.length * 0.5,
    'z',
    [-0.3, -0.05, -s.length * 0.2],
    silver
  )
  addCylinder(underPlate, 'Exhaust_Muffler', 0.09, 0.5, 'z', [-0.3, -0.07, zAxleRear + 0.6], silver)

  // ── Wheels_Group ──────────────────────────────────────────────────────────
  const wheels = addGroup(root, NODE.wheels)
  for (const id of DOOR_IDS) {
    const side = id.endsWith('R') ? -1 : 1
    const z = id.startsWith('F') ? zAxleFront : zAxleRear
    buildWheel(
      wheels,
      `Wheel_${id}`,
      s.wheelRadius,
      [side * (halfW - 0.17), s.wheelRadius, z],
      rubber,
      silver,
      trim,
      caliper
    )
  }

  // ── Hood (pivot on the cowl edge, opens with rotation.x) ──────────────────
  const hoodHinge = new THREE.Vector3(0, topAt(zGlassBase), zGlassBase)
  const hood = addGroup(root, NODE.hood, [hoodHinge.x, hoodHinge.y, hoodHinge.z])
  skin(hood, 'Hood_Panel', 'hood', paint, 0.03, hoodHinge)
  hood.add(shutLine(grid, quadsOf('hood'), hoodHinge))
  addBox(
    hood,
    'Hood_Latch',
    [0.1, 0.04, 0.06],
    [0, topAt(zHoodFront - 0.1) - hoodHinge.y - 0.06, zHoodFront - 0.1 - hoodHinge.z],
    silver
  )

  // ── Doors (pivot on the front edge, open with rotation.y) ─────────────────
  for (const id of DOOR_IDS) {
    const side = id.endsWith('R') ? -1 : 1
    const isFront = id.startsWith('F')
    const hingeZ = isFront ? zDoorFront : zPillarB
    const length = isFront ? frontDoorLength : rearDoorLength
    const name = `Door_${id}`
    const hinge = new THREE.Vector3(side * (halfW - 0.03), 0, hingeZ)
    const door = addGroup(root, name, [hinge.x, hinge.y, hinge.z])
    door.userData.openSign = -side

    const panelQuads = quadsOf(`door:${id}`)
    addMesh(door, `${name}_Panel`, panelGeometry(grid, panelQuads, 0.045, hinge), paint)
    addMesh(door, `${name}_Trim`, panelGeometry(grid, panelQuads, 0.012, hinge, 0.05), leather)
    const glassQuads = quadsOf(`glass:${id}`)
    if (glassQuads.length > 0)
      addMesh(door, `${name}_Window`, panelGeometry(grid, glassQuads, 0.008, hinge, 0.006), glass)
    door.add(shutLine(grid, panelQuads, hinge))

    const local = (z: number, y: number, outwards: number): Vec3 => [
      side * (bodySideX(z, y) + outwards) - hinge.x,
      y,
      z - hingeZ,
    ]
    addRounded(
      door,
      `${name}_Handle`,
      [0.03, 0.03, 0.19],
      local(hingeZ - length + 0.2, s.belt - 0.09, 0.008),
      silver,
      0.014
    )
    addRounded(
      door,
      `${name}_Armrest`,
      [0.07, 0.05, length * 0.6],
      local(hingeZ - length / 2, s.belt - 0.24, -0.13),
      plastic,
      0.02
    )
    addRounded(
      door,
      `${name}_Window_Switch`,
      [0.05, 0.03, 0.24],
      local(hingeZ - length * 0.42, s.belt - 0.2, -0.13),
      control,
      0.012
    )
    if (isFront) {
      const mirror = addGroup(door, `${name}_Mirror`, local(hingeZ - 0.2, s.belt + 0.07, 0.1))
      addRounded(mirror, `${name}_Mirror_Housing`, [0.18, 0.11, 0.08], [0, 0, 0], paint, 0.045)
      addBox(mirror, `${name}_Mirror_Glass`, [0.14, 0.08, 0.006], [0, 0, -0.042], silver)
      addBox(mirror, `${name}_Mirror_Stalk`, [0.1, 0.025, 0.05], [-side * 0.08, -0.045, 0], gloss)
    }
  }

  // ── Interior ──────────────────────────────────────────────────────────────
  const interior = addGroup(root, 'Interior')
  const driverX = halfW * 0.45 // left-hand drive
  addRounded(
    interior,
    'Dashboard',
    [s.width - 0.36, 0.3, 0.38],
    [0, s.belt - 0.2, zCowl - 0.2],
    plastic,
    0.07
  )

  const cluster = addRounded(
    interior,
    NODE.instrumentCluster,
    [0.34, 0.13, 0.04],
    [driverX, s.belt - 0.01, zCowl - 0.39],
    display,
    0.03
  )
  cluster.rotation.x = 0.45
  const screen = addRounded(
    interior,
    NODE.infotainment,
    [0.38, 0.2, 0.025],
    [0, s.belt + 0.02, zCowl - 0.42],
    display,
    0.02
  )
  screen.rotation.x = 0.4

  const steering = addGroup(interior, NODE.steeringWheel, [driverX, s.belt - 0.07, zCowl - 0.62])
  steering.rotation.x = 0.4
  addMesh(steering, 'Steering_Rim', new THREE.TorusGeometry(0.17, 0.02, 14, 40), leather)
  addBox(steering, 'Steering_Spokes', [0.32, 0.035, 0.02], [0, 0, 0], trim)
  addBox(steering, 'Steering_Spoke_Lower', [0.035, 0.16, 0.02], [0, -0.085, 0], trim)
  addCylinder(steering, 'Steering_Hub', 0.055, 0.05, 'z', [0, 0, 0], darkMetal)
  addRounded(steering, 'Steering_Buttons_R', [0.06, 0.04, 0.03], [-0.1, 0, -0.012], control, 0.012)
  addRounded(steering, 'Steering_Buttons_L', [0.06, 0.04, 0.03], [0.1, 0, -0.012], control, 0.012)
  addCylinder(steering, 'Steering_Column', 0.03, 0.3, 'z', [0, 0, 0.17], darkMetal)

  const consoleGroup = addGroup(interior, NODE.centerConsole)
  addRounded(
    consoleGroup,
    'Console_Base',
    [0.26, 1.0, 0.26],
    [0, floorY + 0.13, zCowl - 0.95],
    plastic,
    0.04
  ).rotation.x = Math.PI / 2
  addRounded(
    consoleGroup,
    'Climate_Panel',
    [0.34, 0.1, 0.04],
    [0, s.belt - 0.22, zCowl - 0.42],
    gloss,
    0.02
  )
  addCylinder(
    consoleGroup,
    'Climate_Knob_R',
    0.03,
    0.04,
    'z',
    [-0.09, s.belt - 0.22, zCowl - 0.45],
    silver
  )
  addCylinder(
    consoleGroup,
    'Climate_Knob_L',
    0.03,
    0.04,
    'z',
    [0.09, s.belt - 0.22, zCowl - 0.45],
    silver
  )
  addCylinder(consoleGroup, 'Shifter', 0.028, 0.12, 'y', [0, floorY + 0.32, zCowl - 0.72], silver)
  addBox(
    consoleGroup,
    'Console_Switches',
    [0.16, 0.02, 0.2],
    [0, floorY + 0.265, zCowl - 0.95],
    control
  )

  const seats = addGroup(interior, NODE.seats)
  const buildSeat = (name: string, x: number, z: number, width: number, headrests: number[]) => {
    const seat = addGroup(seats, name, [x, floorY, z])
    addRounded(seat, `${name}_Base`, [width, 0.5, 0.16], [0, 0.2, 0], leather, 0.07).rotation.x =
      Math.PI / 2
    addRounded(
      seat,
      `${name}_Back`,
      [width, 0.56, 0.12],
      [0, 0.54, -0.28],
      leather,
      0.08
    ).rotation.x = -0.14
    headrests.forEach((hx, i) =>
      addRounded(
        seat,
        `${name}_Headrest_${i + 1}`,
        [0.24, 0.16, 0.1],
        [hx, 0.9, -0.33],
        leather,
        0.05
      )
    )
  }
  buildSeat('Seat_FR', -driverX, zCowl - 1.05, 0.5, [0])
  buildSeat('Seat_FL', driverX, zCowl - 1.05, 0.5, [0])
  buildSeat('Seat_Rear', 0, zCowl - 1.9, s.width - 0.62, [-0.4, 0.4])

  // ── Engine_Bay ────────────────────────────────────────────────────────────
  const bay = addGroup(root, NODE.engineBay)
  const zBayFront = zFront - 0.42
  const cz = (zCowl + zBayFront) / 2 + 0.02
  const blockX = -0.05
  const reservoirX = -(halfW - 0.44)

  addRounded(
    bay,
    NODE.oilPan,
    [0.74, 0.6, 0.1],
    [blockX, floorY + 0.06, cz - 0.02],
    darkMetal,
    0.04
  ).rotation.x = Math.PI / 2
  addRounded(
    bay,
    'Engine_Block',
    [0.56, 0.44, 0.26],
    [blockX, floorY + 0.24, cz - 0.04],
    silver,
    0.03
  ).rotation.x = Math.PI / 2
  addRounded(
    bay,
    'Engine_Cover',
    [0.5, 0.3, 0.03],
    [blockX, floorY + 0.385, cz + 0.02],
    plastic,
    0.04
  ).rotation.x = Math.PI / 2

  const ignition = addGroup(bay, NODE.ignition)
  addBox(ignition, 'Ignition_Rail', [0.5, 0.02, 0.06], [blockX, floorY + 0.38, cz - 0.2], trim)
  for (let i = 0; i < 4; i++) {
    addCylinder(
      ignition,
      `Ignition_Coil_${i + 1}`,
      0.033,
      0.09,
      'y',
      [blockX + (i - 1.5) * 0.13, floorY + 0.42, cz - 0.2],
      control
    )
  }

  addCylinder(
    bay,
    NODE.waterPump,
    0.085,
    0.1,
    'z',
    [blockX - 0.12, floorY + 0.22, cz + 0.23],
    brass
  )
  addBox(
    bay,
    'Engine_Radiator',
    [s.width - 0.7, 0.32, 0.05],
    [0, floorY + 0.19, zBayFront - 0.02],
    darkMetal
  )
  addCylinder(
    bay,
    NODE.radiatorCap,
    0.045,
    0.05,
    'y',
    [-0.25, floorY + 0.375, zBayFront - 0.02],
    silver
  )

  const reservoirs = addGroup(bay, NODE.reservoirs)
  ;['#38bdf8', '#34d399', '#a78bfa'].forEach((color, i) => {
    const z = cz - 0.24 + i * 0.18
    addRounded(
      reservoirs,
      `Reservoir_${i + 1}`,
      [0.14, 0.16, 0.13],
      [reservoirX, floorY + 0.3, z],
      tank,
      0.03
    )
    addCylinder(
      reservoirs,
      `Reservoir_Cap_${i + 1}`,
      0.033,
      0.03,
      'y',
      [reservoirX, floorY + 0.395, z],
      standard(color)
    )
  })

  const fuel = addGroup(bay, NODE.fuelLines)
  addCylinder(fuel, 'Fuel_Rail', 0.014, 0.62, 'x', [blockX, floorY + 0.42, cz - 0.31], brass)
  addCylinder(fuel, 'Fuel_Feed', 0.014, 0.2, 'z', [blockX - 0.31, floorY + 0.42, cz - 0.22], brass)
  addBox(fuel, 'Fuel_Pump', [0.1, 0.1, 0.1], [blockX + 0.36, floorY + 0.42, cz - 0.33], darkMetal)

  const fuseBox = addGroup(bay, NODE.fuseBox)
  addRounded(
    fuseBox,
    'Fuse_Box_Body',
    [0.24, 0.2, 0.13],
    [0.46, floorY + 0.36, cz + 0.2],
    trim,
    0.02
  ).rotation.x = Math.PI / 2
  addBox(fuseBox, 'Fuse_Box_Lid', [0.2, 0.02, 0.16], [0.46, floorY + 0.435, cz + 0.2], darkMetal)
  const cableA = addCylinder(
    fuseBox,
    'HV_Cable_A',
    0.022,
    0.2,
    'z',
    [0.43, floorY + 0.36, cz + 0.04],
    hvOrange
  )
  const cableB = addCylinder(
    fuseBox,
    'HV_Cable_B',
    0.022,
    0.16,
    'x',
    [0.26, floorY + 0.3, cz - 0.12],
    hvOrange
  )
  cableA.userData.hybridOnly = true
  cableB.userData.hybridOnly = true

  const hybrid = addGroup(bay, NODE.hybridComponents)
  hybrid.userData.hybridOnly = true
  addRounded(
    hybrid,
    'Engine_Inverter',
    [0.32, 0.32, 0.2],
    [0.43, floorY + 0.28, cz - 0.12],
    silver,
    0.03
  ).rotation.x = Math.PI / 2
  addBox(hybrid, 'Inverter_Label', [0.2, 0.01, 0.12], [0.43, floorY + 0.385, cz - 0.12], hvOrange)

  // Real-time shadows: solid parts cast, everything receives.
  root.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (!mesh.isMesh) return
    const material = mesh.material as THREE.Material
    mesh.castShadow = !material.transparent
    mesh.receiveShadow = true
  })

  return root
}

// ─────────────────────────────────────────────────────────────────────────────
// Rig shared by the procedural vehicle and custom .glb models
// ─────────────────────────────────────────────────────────────────────────────

type TintableMaterial = THREE.Material & {
  color: THREE.Color
  emissive?: THREE.Color
  emissiveIntensity?: number
}

interface MaterialBase {
  color: THREE.Color
  emissive: THREE.Color | null
  emissiveIntensity: number
  opacity: number
  transparent: boolean
  depthWrite: boolean
}

function isMesh(object: THREE.Object3D): object is THREE.Mesh {
  return (object as THREE.Mesh).isMesh === true
}

function materialsOf(mesh: THREE.Mesh): THREE.Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material]
}

function isTintable(material: THREE.Material): material is TintableMaterial {
  return (material as TintableMaterial).color instanceof THREE.Color
}

function baseOf(material: THREE.Material): MaterialBase {
  const cached = material.userData.dviBase as MaterialBase | undefined
  if (cached) return cached
  const tintable = isTintable(material) ? material : null
  const base: MaterialBase = {
    color: tintable ? tintable.color.clone() : new THREE.Color('#ffffff'),
    emissive: tintable?.emissive ? tintable.emissive.clone() : null,
    emissiveIntensity: tintable?.emissiveIntensity ?? 1,
    opacity: material.opacity,
    transparent: material.transparent,
    depthWrite: material.depthWrite,
  }
  material.userData.dviBase = base
  return base
}

function forEachMaterial(node: THREE.Object3D, fn: (material: THREE.Material) => void) {
  node.traverse((child) => {
    if (isMesh(child)) materialsOf(child).forEach(fn)
  })
}

interface DoorRig {
  node: THREE.Object3D
  rest: number
  sign: number
}

interface Rig {
  root: THREE.Object3D
  hood: THREE.Object3D | null
  hoodRest: number
  doors: Partial<Record<DoorId, DoorRig>>
  roof: THREE.Object3D | null
  cabinGlass: THREE.Object3D[]
  hybridOnly: THREE.Object3D[]
}

function buildRig(root: THREE.Object3D): Rig {
  root.updateWorldMatrix(true, true)
  forEachMaterial(root, baseOf)

  const centre = new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3())
  const doors: Partial<Record<DoorId, DoorRig>> = {}
  const position = new THREE.Vector3()
  for (const id of DOOR_IDS) {
    const node = root.getObjectByName(`Door_${id}`)
    if (!node) continue
    // Right-side doors (−X) swing with +rotation.y, left-side doors with −rotation.y.
    const preset = node.userData.openSign as number | undefined
    const sign = preset ?? (node.getWorldPosition(position).x < centre.x ? 1 : -1)
    doors[id] = { node, rest: node.rotation.y, sign }
  }

  const hood = root.getObjectByName(NODE.hood) ?? null
  const hybridOnly: THREE.Object3D[] = []
  root.traverse((child) => {
    if (
      child.userData.hybridOnly ||
      child.name === NODE.hybridComponents ||
      child.name.startsWith('HV_')
    ) {
      hybridOnly.push(child)
    }
  })

  return {
    root,
    hood,
    hoodRest: hood?.rotation.x ?? 0,
    doors,
    roof: root.getObjectByName(NODE.roof) ?? null,
    cabinGlass: CABIN_GLASS_NODES.map((name) => root.getObjectByName(name)).filter(
      (node): node is THREE.Object3D => !!node
    ),
    hybridOnly,
  }
}

function setFade(node: THREE.Object3D, factor: number) {
  forEachMaterial(node, (material) => {
    const base = baseOf(material)
    const faded = factor < 0.999
    material.opacity = base.opacity * factor
    material.transparent = base.transparent || faded
    material.depthWrite = faded ? factor > 0.6 && base.depthWrite : base.depthWrite
  })
}

interface PoseValues {
  hood: number
  roof: number
  doors: Record<DoorId, number>
  hoodAngle: number
}

/** Applies eased 0…1 values: hood on rotation.x, doors on rotation.y, roof fade. */
function applyPose(rig: Rig, pose: PoseValues) {
  if (rig.hood) rig.hood.rotation.x = rig.hoodRest - pose.hoodAngle * pose.hood
  for (const id of DOOR_IDS) {
    const door = rig.doors[id]
    if (door) door.node.rotation.y = door.rest + door.sign * DOOR_OPEN_ANGLE * pose.doors[id]
  }
  const roofShown = THREE.MathUtils.clamp(pose.roof, 0, 1)
  if (rig.roof) {
    setFade(rig.roof, roofShown)
    rig.roof.visible = roofShown > 0.02
    rig.roof.userData.pickDisabled = roofShown < 0.5
  }
  for (const glassNode of rig.cabinGlass) {
    setFade(glassNode, 0.15 + 0.85 * roofShown)
    glassNode.userData.pickDisabled = roofShown < 0.5
  }
}

interface Highlight {
  node: string
  color: string
  /** 0…1 — how strongly the base colour is replaced. */
  mix: number
  glow: number
}

const scratchColor = new THREE.Color()

function applyHighlights(root: THREE.Object3D, highlights: readonly Highlight[]) {
  forEachMaterial(root, (material) => {
    if (!isTintable(material)) return
    const base = baseOf(material)
    material.color.copy(base.color)
    if (material.emissive && base.emissive) {
      material.emissive.copy(base.emissive)
      material.emissiveIntensity = base.emissiveIntensity
    }
  })
  for (const highlight of highlights) {
    const node = root.getObjectByName(highlight.node)
    if (!node) continue
    scratchColor.set(highlight.color)
    forEachMaterial(node, (material) => {
      if (!isTintable(material)) return
      material.color.copy(baseOf(material).color).lerp(scratchColor, highlight.mix)
      if (material.emissive) {
        material.emissive.copy(scratchColor)
        material.emissiveIntensity = highlight.glow
      }
    })
  }
}

// ── Picking ──────────────────────────────────────────────────────────────────

function isPickable(object: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (!node.visible || node.userData.pickDisabled) return false
  }
  return true
}

function contractNodeOf(object: THREE.Object3D): string | null {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (node.name === NODE.roof || node.name in NODE_TO_KEY) return node.name
  }
  return null
}

/** First visible surface under the pointer, resolved to its contract node. */
function pickContractNode(
  intersections: readonly THREE.Intersection[],
  isHybrid: boolean
): string | null {
  for (const hit of intersections) {
    if (!isPickable(hit.object)) continue // faded roof / hidden parts are click-through
    const name = contractNodeOf(hit.object)
    if (!name) return null
    if (!isHybrid && PART_DEFS[NODE_TO_KEY[name]]?.category === 'engine') return null
    return name
  }
  return null
}

// ─────────────────────────────────────────────────────────────────────────────
// Components
// ─────────────────────────────────────────────────────────────────────────────

const SPRING_CONFIG = { mass: 1, tension: 150, friction: 26 }

interface RiggedVehicleProps extends VehicleAssemblyProps {
  root: THREE.Object3D
}

function RiggedVehicle({ root, pose, interactive = true, onReady }: RiggedVehicleProps) {
  const invalidate = useThree((state) => state.invalidate)
  const rig = useMemo(() => buildRig(root), [root])

  const storeHoodOpen = useInspectionStore((s) => s.hoodOpen)
  const storeOpenDoors = useInspectionStore((s) => s.openDoors)
  const storeRoofHidden = useInspectionStore((s) => s.roofHidden)
  const isHybrid = useInspectionStore((s) => s.isHybrid)
  const issues = useInspectionStore((s) => s.issues)
  const activeKey = useInspectionStore((s) => s.activeKey)
  const activeLocation = useInspectionStore((s) => s.activeLocation)
  const paintColor = useInspectionStore((s) => s.paintColor)
  const handleNodeClick = useInspectionStore((s) => s.handleNodeClick)

  const isStatic = pose !== undefined
  const hoodOpen = pose ? pose.hoodOpen : storeHoodOpen
  const openDoors = pose ? pose.openDoors : storeOpenDoors
  const roofHidden = pose ? pose.roofHidden : storeRoofHidden
  const hoodAngle = pose?.hoodAngle ?? HOOD_OPEN_ANGLE
  const doorsKey = DOOR_IDS.map((id) => (openDoors.includes(id) ? '1' : '0')).join('')

  // Live mode: react-spring eases hood (rotation.x), doors (rotation.y) and roof fade.
  const springs = useSpring({
    hood: hoodOpen ? 1 : 0,
    roof: roofHidden ? 0 : 1,
    FR: doorsKey[0] === '1' ? 1 : 0,
    FL: doorsKey[1] === '1' ? 1 : 0,
    RR: doorsKey[2] === '1' ? 1 : 0,
    RL: doorsKey[3] === '1' ? 1 : 0,
    config: SPRING_CONFIG,
  })

  useFrame(() => {
    if (isStatic) return
    applyPose(rig, {
      hood: springs.hood.get(),
      roof: springs.roof.get(),
      doors: {
        FR: springs.FR.get(),
        FL: springs.FL.get(),
        RR: springs.RR.get(),
        RL: springs.RL.get(),
      },
      hoodAngle,
    })
  })

  // Report mode: snap straight to the requested pose (no animation loop needed).
  useLayoutEffect(() => {
    if (!isStatic) return
    applyPose(rig, {
      hood: hoodOpen ? 1 : 0,
      roof: roofHidden ? 0 : 1,
      doors: {
        FR: doorsKey[0] === '1' ? 1 : 0,
        FL: doorsKey[1] === '1' ? 1 : 0,
        RR: doorsKey[2] === '1' ? 1 : 0,
        RL: doorsKey[3] === '1' ? 1 : 0,
      },
      hoodAngle,
    })
    root.updateWorldMatrix(true, true)
    invalidate()
  }, [rig, root, isStatic, hoodOpen, roofHidden, doorsKey, hoodAngle, invalidate])

  useLayoutEffect(() => {
    for (const node of rig.hybridOnly) node.visible = isHybrid
    invalidate()
  }, [rig, isHybrid, invalidate])

  useEffect(() => {
    onReady?.(root)
  }, [root, onReady])

  // ── Highlights: logged issues, active part, hover ──────────────────────────
  const [hovered, setHovered] = useState<string | null>(null)

  useEffect(() => {
    const highlights: Highlight[] = []
    for (const key of visibleKeys(isHybrid)) {
      const issue = issues[key]
      if (!isFlagged(issue)) continue
      const nodes = issue.location ? [issue.location] : PART_DEFS[key].meshNames
      for (const node of nodes)
        highlights.push({ node, color: STATUS_COLORS[issue.status], mix: 0.75, glow: 0.3 })
    }
    if (interactive && activeKey) {
      const issue = issues[activeKey]
      const nodes = activeLocation ? [activeLocation] : PART_DEFS[activeKey].meshNames
      const flagged = isFlagged(issue)
      const sameSpot = flagged && (issue.location ?? null) === activeLocation
      for (const node of nodes) {
        highlights.push(
          sameSpot
            ? { node, color: STATUS_COLORS[issue.status], mix: 0.85, glow: 0.6 }
            : { node, color: ACTIVE_COLOR, mix: 0.55, glow: 0.35 }
        )
      }
    }
    if (interactive && hovered && hovered !== NODE.roof) {
      const alreadyLit = highlights.some((h) => h.node === hovered)
      if (!alreadyLit)
        highlights.push({ node: hovered, color: ACTIVE_COLOR, mix: 0.25, glow: 0.15 })
    }
    // Paint swatch: recolour every paint material before tinting flagged parts.
    forEachMaterial(root, (material) => {
      if (!material.userData.paint) return
      const base = baseOf(material)
      // Remember the model's own paint so "Original" can restore it.
      material.userData.paintOriginal ??= `#${base.color.getHexString()}`
      base.color.set(paintColor ?? (material.userData.paintOriginal as string))
    })
    applyHighlights(root, highlights)
    invalidate()
  }, [
    root,
    issues,
    isHybrid,
    interactive,
    activeKey,
    activeLocation,
    hovered,
    paintColor,
    invalidate,
  ])

  // ── Pointer events ─────────────────────────────────────────────────────────
  const onClick = useCallback(
    (event: ThreeEvent<MouseEvent>) => {
      event.stopPropagation()
      if (event.delta > 5) return // the pointer was dragging the camera
      const name = pickContractNode(event.intersections, isHybrid)
      if (name) handleNodeClick(name)
    },
    [handleNodeClick, isHybrid]
  )

  const onPointerMove = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      event.stopPropagation()
      setHovered(pickContractNode(event.intersections, isHybrid))
    },
    [isHybrid]
  )

  const onPointerOut = useCallback(() => setHovered(null), [])

  useEffect(() => {
    if (!interactive) return
    document.body.style.cursor = hovered ? 'pointer' : ''
    return () => {
      document.body.style.cursor = ''
    }
  }, [hovered, interactive])

  if (!interactive) return <primitive object={root} />
  return (
    <primitive
      object={root}
      onClick={onClick}
      onPointerMove={onPointerMove}
      onPointerOut={onPointerOut}
    />
  )
}

function disposeObject(root: THREE.Object3D) {
  root.traverse((child) => {
    if (!isMesh(child)) return
    child.geometry.dispose()
    materialsOf(child).forEach((material) => material.dispose())
  })
}

function ProceduralVehicle({ type, ...props }: VehicleAssemblyProps & { type: VehicleType }) {
  const root = useMemo(() => buildProceduralVehicle(type), [type])
  useEffect(() => () => disposeObject(root), [root])
  return <RiggedVehicle root={root} {...props} />
}

/**
 * Wraps a loaded .glb so it can be rigged: every mesh gets its own material
 * (for per-part highlights) and the model is centred with its wheels on y = 0.
 */
function prepareGlbScene(source: THREE.Object3D): THREE.Group {
  const model = source.clone(true)
  model.traverse((child) => {
    if (!isMesh(child)) return
    child.material = Array.isArray(child.material)
      ? child.material.map((material) => material.clone())
      : child.material.clone()
    // Materials named like "CarPaint" / "Body_Paint" follow the paint swatches.
    materialsOf(child).forEach((material) => {
      if (/paint/i.test(material.name)) material.userData.paint = true
    })
  })
  const box = new THREE.Box3().setFromObject(model)
  const centre = box.getCenter(new THREE.Vector3())
  model.position.x -= centre.x
  model.position.z -= centre.z
  model.position.y -= box.min.y

  const root = new THREE.Group()
  root.name = NODE.root
  root.add(model)
  return root
}

function GlbVehicle({ url, ...props }: VehicleAssemblyProps & { url: string }) {
  const gltf = useGLTF(url)
  const root = useMemo(() => prepareGlbScene(gltf.scene), [gltf.scene])
  return <RiggedVehicle root={root} {...props} />
}

// ── .glb availability (so a missing model never throws) ──────────────────────

const availability = new Map<string, Promise<boolean>>()

function checkModel(url: string): Promise<boolean> {
  let pending = availability.get(url)
  if (!pending) {
    pending = fetch(url, { method: 'HEAD' })
      .then(
        (response) =>
          response.ok && !(response.headers.get('content-type') ?? '').includes('text/html')
      )
      .catch(() => false)
    availability.set(url, pending)
  }
  return pending
}

function useModelAvailable(url: string): boolean {
  const [result, setResult] = useState<{ url: string; ok: boolean } | null>(null)
  useEffect(() => {
    let alive = true
    checkModel(url).then((ok) => {
      if (alive) setResult({ url, ok })
    })
    return () => {
      alive = false
    }
  }, [url])
  return result?.url === url && result.ok
}

class ModelErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: unknown) {
    console.warn(
      '[DVI] Could not load the vehicle .glb, using the procedural model instead.',
      error
    )
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/**
 * Renders `/models/${vehicleType}.glb` when the file exists, otherwise the
 * procedural vehicle. Both go through the same rig, so hood, doors, roof fade,
 * highlights and picking behave identically.
 */
export default function VehicleAssembly(props: VehicleAssemblyProps) {
  const vehicleType = useInspectionStore((s) => s.vehicleType)
  const url = `/models/${vehicleType}.glb`
  const hasModel = useModelAvailable(url)
  const fallback = <ProceduralVehicle type={vehicleType} {...props} />

  if (!hasModel) return fallback
  return (
    <ModelErrorBoundary key={url} fallback={fallback}>
      <Suspense fallback={fallback}>
        <GlbVehicle url={url} {...props} />
      </Suspense>
    </ModelErrorBoundary>
  )
}
