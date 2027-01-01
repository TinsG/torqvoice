/**
 * @vitest-environment node
 */
import { writeFile } from 'node:fs/promises'
import { renderToBuffer } from '@react-pdf/renderer'
import React from 'react'
import { describe, expect, it } from 'vitest'
import '@/features/vehicles/Components/invoice-pdf/fonts'
import { loadConditionMapLabels } from '@/features/condition-map/Lib/labels'
import { dviViewsForPrint, type ViewsItem } from '@/features/dvi/Lib/viewsForPrint'
import { InspectionPDF } from '@/features/inspections/Components/InspectionPDF'

const check = (over: Partial<ViewsItem>): ViewsItem => ({
  id: over.code ?? 'item',
  code: 'tires',
  name: 'Tyre treads even',
  condition: 'pass',
  notes: null,
  ...over,
})

const views = async (items: ViewsItem[], bodyType: string | null = 'sedan') =>
  dviViewsForPrint({ items, bodyType, labels: await loadConditionMapLabels('en'), width: 515 })

describe('the page of vehicle views on an inspection report', () => {
  it('is left out when no exterior part has a fault', async () => {
    expect(await views([check({ code: 'tires' }), check({ code: 'hood' })])).toBeNull()
    // An interior fault is in the checklist; it has no place on an outside view.
    expect(await views([check({ code: 'infotainment', condition: 'fail' })])).toBeNull()
  })

  it('lists each faulty part with the check’s name, the panel and the note', async () => {
    const print = await views([
      check({ code: 'tires', condition: 'fail', notes: 'Front right: Sidewall cut' }),
      check({ code: 'hood', name: 'Bonnet opens and closes', condition: 'attention' }),
    ])
    expect(print?.rows).toEqual([
      expect.objectContaining({
        n: '1',
        kind: 'Tyre treads even',
        area: 'Right front wheel',
        severity: 'Major',
        note: 'Sidewall cut',
      }),
      expect.objectContaining({ n: '2', kind: 'Bonnet opens and closes', severity: 'Minor' }),
    ])
  })

  it('pins a fault on the drawing only when it knows where it is', async () => {
    const pins = (print: Awaited<ReturnType<typeof views>>) =>
      print?.shapes.filter((shape) => shape.type === 'text' && /^\d+$/.test(shape.text)).length
    const placed = await views([check({ code: 'doors', condition: 'fail', notes: 'Rear left:' })])
    // No wheel was chosen, and no view looks under the car.
    const unplaced = await views([
      check({ code: 'tires', condition: 'fail', notes: 'Worn' }),
      check({ code: 'fluid_leaks', condition: 'fail' }),
    ])
    expect(pins(placed)).toBe(1)
    expect(pins(unplaced)).toBe(0)
    expect(unplaced?.rows.map((row) => row.area)).toEqual(['', ''])
    expect(unplaced?.rows).toHaveLength(2)
  })

  it('draws on a sedan when the vehicle’s body is not known', async () => {
    const print = await views([check({ code: 'hood', condition: 'fail' })], null)
    expect(print?.rows).toHaveLength(1)
  })

  it('prints in the inspection PDF', async () => {
    const items = [
      check({ code: 'body_scratches', name: 'Scratches or cracks on the body' }),
      check({ code: 'tires', condition: 'fail', notes: 'Front right: Sidewall cut' }),
      check({
        code: 'lights',
        name: 'Front and rear lights working',
        condition: 'attention',
        notes: 'Taillight left: Condensation',
      }),
      check({
        code: 'doors',
        name: 'All doors close properly',
        condition: 'fail',
        notes: 'Rear left: Does not latch',
      }),
      check({
        code: 'windows',
        name: 'All windows, for cracks or chips',
        condition: 'attention',
        notes: 'Windshield: Stone chip',
      }),
      check({ code: 'hood', name: 'Bonnet opens and closes properly', condition: 'attention' }),
      check({
        code: 'fluid_leaks',
        name: 'Leaks around the vehicle',
        condition: 'fail',
        notes: 'Coolant under front',
      }),
    ]
    const vehicleViews = await views(items, 'suv')
    const element = React.createElement(InspectionPDF, {
      data: {
        id: 'insp',
        status: 'completed',
        mileage: 12,
        notes: null,
        createdAt: new Date('2027-01-01'),
        completedAt: new Date('2027-01-01'),
        severityScale: 'basic',
        vehicle: {
          make: 'BYD',
          model: 'Yuan Plus',
          year: 2026,
          vin: 'LGXCE4CB0R0000001',
          licensePlate: null,
          mileage: 12,
        },
        template: { name: 'Pre-delivery inspection, electric vehicle', severityScale: 'basic' },
        items: items.map((item, i) => ({
          ...item,
          section: 'Exterior',
          sortOrder: i,
          imageUrls: [],
        })),
      },
      vehicleViews,
    } as any)
    const buffer = await renderToBuffer(element as any)
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-')
    if (process.env.DVI_PDF_OUT) await writeFile(process.env.DVI_PDF_OUT, buffer)
  })
})
