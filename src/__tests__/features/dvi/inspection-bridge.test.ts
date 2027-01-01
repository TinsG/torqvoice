import { describe, expect, it } from 'vitest'
import { ALL_PART_KEYS, ENGINE_KEYS } from '@/features/dvi/Lib/dviModel'
import {
  type BridgeItem,
  hasDviChecks,
  splitNote,
  toDviState,
  toItemUpdate,
} from '@/features/dvi/Lib/inspectionBridge'
import { getPreset } from '@/features/inspections/Lib/templatePresets'

const check = (over: Partial<BridgeItem>): BridgeItem => ({
  id: 'item-1',
  code: 'tires',
  name: 'Tyre treads even',
  condition: 'not_inspected',
  notes: null,
  ...over,
})

const presetCodes = (id: string) =>
  getPreset(id)
    ?.sections.flatMap((section) => section.items)
    .map((item) => item.code) ?? []

describe('the pre-delivery checklists and the 3D car', () => {
  it('gives the hybrid checklist a check for every part of the car', () => {
    const codes = presetCodes('pdi-hybrid')
    for (const key of ALL_PART_KEYS) expect(codes, key).toContain(key)
  })

  it('leaves the engine bay off the electric checklist', () => {
    const codes = presetCodes('pdi-ev')
    for (const key of ENGINE_KEYS) expect(codes, key).not.toContain(key)
    expect(
      toDviState(codes.map((code, i) => check({ id: `i${i}`, code: code ?? null }))).isHybrid
    ).toBe(false)
  })
})

describe('opening a saved inspection on the car', () => {
  it('offers the 3D view only when a check matches a part', () => {
    expect(hasDviChecks([{ code: '1.1.13' }, { code: null }])).toBe(false)
    expect(hasDviChecks([{ code: '1.1.13' }, { code: 'doors' }])).toBe(true)
  })

  it('shows each grade the inspection already has', () => {
    const state = toDviState([
      check({ id: 'a', code: 'tires', condition: 'pass' }),
      check({ id: 'b', code: 'lights', condition: 'attention', notes: 'Dim' }),
      check({ id: 'c', code: 'doors', condition: 'fail' }),
      check({ id: 'd', code: 'hood', condition: 'not_inspected' }),
      check({ id: 'e', code: 'windows', condition: 'not_applicable' }),
    ])
    expect(state.issues.tires?.status).toBe('ok')
    expect(state.issues.lights).toMatchObject({ status: 'minor', note: 'Dim' })
    expect(state.issues.doors?.status).toBe('severe')
    expect(state.issues.hood).toBeUndefined()
    expect(state.issues.windows).toBeUndefined()
  })

  it('uses the checklist’s own wording for a part', () => {
    const state = toDviState([check({ code: 'tires', name: 'Reifenprofil gleichmäßig' })])
    expect(state.labels.tires).toBe('Reifenprofil gleichmäßig')
  })

  it('draws the engine bay when the checklist has engine checks', () => {
    expect(toDviState([check({ code: 'tires' })]).isHybrid).toBe(false)
    expect(toDviState([check({ code: 'water_pump' })]).isHybrid).toBe(true)
  })

  it('ignores checks the car has no part for', () => {
    const state = toDviState([check({ code: '1.1.13', condition: 'fail' }), check({ code: null })])
    expect(state.issues).toEqual({})
    expect(state.itemIdByKey).toEqual({})
  })
})

describe('saving a result from the car', () => {
  it('writes which wheel in front of the note, so the inspection page and PDF say it too', () => {
    const update = toItemUpdate('tires', {
      status: 'severe',
      note: 'Sidewall cut',
      location: 'Wheel_FR',
      updatedAt: 1,
    })
    expect(update).toEqual({ condition: 'fail', notes: 'Front right: Sidewall cut' })
  })

  it('reads the wheel back when the inspection is opened again', () => {
    expect(splitNote('tires', 'Front right: Sidewall cut')).toEqual({
      location: 'Wheel_FR',
      note: 'Sidewall cut',
    })
    const state = toDviState([
      check({ code: 'tires', condition: 'fail', notes: 'Front right: Sidewall cut' }),
    ])
    expect(state.issues.tires).toMatchObject({ location: 'Wheel_FR', note: 'Sidewall cut' })
  })

  it('keeps the wheel when there is no note yet', () => {
    const update = toItemUpdate('tires', {
      status: 'minor',
      note: '',
      location: 'Wheel_RL',
      updatedAt: 1,
    })
    expect(update.notes).toBe('Rear left:')
    expect(splitNote('tires', update.notes)).toEqual({ location: 'Wheel_RL', note: '' })
  })

  it('leaves a note alone that only happens to contain a colon', () => {
    expect(splitNote('tires', 'Tread: 2 mm')).toEqual({ note: 'Tread: 2 mm' })
    expect(splitNote('hood', 'Front right: dent')).toEqual({ note: 'Front right: dent' })
  })

  it('puts a cleared result back to not inspected', () => {
    expect(toItemUpdate('hood', undefined)).toEqual({ condition: 'not_inspected', notes: '' })
  })
})
