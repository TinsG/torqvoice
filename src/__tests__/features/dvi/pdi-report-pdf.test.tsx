/**
 * @vitest-environment node
 */
import { writeFile } from 'node:fs/promises'
import { renderToBuffer } from '@react-pdf/renderer'
import React from 'react'
import { describe, expect, it } from 'vitest'
import '@/features/vehicles/Components/invoice-pdf/fonts'
import { loadConditionMapLabels } from '@/features/condition-map/Lib/labels'
import { PdiReportPDF, type PdiReportData } from '@/features/dvi/Components/PdiReportPDF'
import { type PdiReportConfig, readPdiReportConfig } from '@/features/dvi/Lib/pdiReportSettings'
import { dviViewsForPrint } from '@/features/dvi/Lib/viewsForPrint'
import { EN_LIBRARY } from '@/features/inspections/Lib/inspectionLibrary'
import { getPreset } from '@/features/inspections/Lib/templatePresets'

type Item = PdiReportData['items'][number]

/** An inspection started from a pre-delivery preset, nothing graded yet. */
function blankInspection(presetId: string): Item[] {
  const preset = getPreset(presetId)
  if (!preset) throw new Error(presetId)
  let sortOrder = 0
  return preset.sections.flatMap((section) =>
    section.items.map((item) => ({
      id: item.code ?? item.key,
      code: item.code ?? null,
      name: EN_LIBRARY.checks[item.key as keyof typeof EN_LIBRARY.checks] ?? item.key,
      section: EN_LIBRARY.sections[section.key as keyof typeof EN_LIBRARY.sections] ?? section.key,
      sortOrder: sortOrder++,
      condition: 'not_inspected',
      notes: null,
      inputType: item.inputType ?? 'condition',
      unit: item.unit ?? null,
      minValue: item.minValue ?? null,
      maxValue: null,
      measuredValue: null,
      textValue: null,
    }))
  )
}

const READINGS: Record<string, number | string> = {
  battery_type: 'LFP Blade',
  soh: 96,
  soc_battery: 82,
  soc_dashboard: 81,
  soe: 49.6,
  factory_capacity: 60.5,
  current_capacity: 58.1,
  min_voltage: 3.281,
  max_voltage: 3.296,
  total_voltage: 412.4,
  voltage_difference: 0.015,
  total_cell_number: '126',
  min_voltage_cell_number: '87',
  max_voltage_cell_number: '14',
  min_temperature: 24,
  max_temperature: 27,
  total_module_number: '8',
  min_temperature_module: '6',
  max_temperature_module: '2',
  aux_battery_before: 12.6,
  aux_battery_after: 12.4,
  accumulated_charge: 318,
  charging_count: '11',
  full_charge_count: '4',
  dc_charge_notes: 'One DC session at the port of entry',
  dtc: '',
}

const FAULTS: Record<string, { condition: string; notes: string }> = {
  tires: { condition: 'fail', notes: 'Front right: Sidewall cut, 12 mm. Replace before delivery' },
  lights: { condition: 'attention', notes: 'Taillight left: Condensation inside the lens' },
  windows: { condition: 'attention', notes: 'Windshield: Stone chip below the wiper sweep' },
  doors: { condition: 'fail', notes: 'Rear left: Does not latch on first close' },
  infotainment: { condition: 'attention', notes: 'Rear left speaker crackles at high volume' },
}

function inspected(presetId: string, soh = 96): Item[] {
  return blankInspection(presetId).map((item) => {
    if (item.inputType === 'measurement' || item.inputType === 'text') {
      const value = item.code === 'soh' ? soh : READINGS[item.code ?? '']
      return {
        ...item,
        measuredValue: typeof value === 'number' ? value : null,
        textValue: typeof value === 'string' ? value : null,
        condition: item.code === 'soh' ? (soh < 70 ? 'fail' : 'pass') : 'not_inspected',
      }
    }
    return { ...item, ...(FAULTS[item.code ?? ''] ?? { condition: 'pass' }) }
  })
}

async function render(items: Item[], out?: string, config?: PdiReportConfig) {
  const data: PdiReportData = {
    id: 'cmjq3k1x90007abcd12ef34gh',
    status: 'completed',
    mileage: 38,
    notes:
      'Vehicle received from the bonded warehouse on a transporter. Protective film left on the infotainment screen at the customer’s request.',
    createdAt: new Date('2027-01-01T08:10:00Z'),
    completedAt: new Date('2027-01-01T09:25:00Z'),
    inspectorName: 'Dawit Bekele',
    testLocation: 'Addis Ababa',
    vehicle: {
      make: 'BYD',
      model: 'Yuan Plus',
      year: 2026,
      vin: 'LGXCE4CB0R0143827',
      licensePlate: null,
      color: 'Ski White',
      mileage: 38,
      customer: { name: 'Selam Tesfaye', phone: '+251 91 234 5678', email: 'selam.t@example.com' },
    },
    template: { name: 'Pre-delivery inspection, hybrid vehicle' },
    items,
  }
  const vehicleViews = dviViewsForPrint({
    items: items.map((item) => ({ ...item, code: item.code ?? null })),
    bodyType: 'suv',
    labels: await loadConditionMapLabels('en'),
    width: 515,
  })
  const element = React.createElement(PdiReportPDF, {
    data,
    workshop: {
      name: 'Yonab Auto Service',
      address: 'Bole Road, Addis Ababa, Ethiopia',
      phone: '+251 11 000 0000',
      email: 'service@example.com',
    },
    dateFormat: 'dd MMM yyyy',
    locale: 'en',
    vehicleViews,
    config,
  })
  const buffer = await renderToBuffer(element as any)
  if (out && process.env.PDI_PDF_DIR) await writeFile(`${process.env.PDI_PDF_DIR}/${out}`, buffer)
  return buffer
}

describe('the pre-delivery inspection report', () => {
  it('prints a hybrid inspection with defects, advisories and battery readings', async () => {
    const buffer = await render(inspected('pdi-hybrid'), 'pdi-hybrid.pdf')
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-')
  })

  it('prints an electric vehicle that fails on state of health', async () => {
    const buffer = await render(inspected('pdi-ev', 64), 'pdi-ev-low-soh.pdf')
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-')
  })

  it('prints a workshop’s own title, bands, prefix and choice of sections', async () => {
    const config = readPdiReportConfig({
      'pdiReport.title': 'Yonab EV delivery certificate',
      'pdiReport.declaration':
        'Yonab Auto Service certifies the readings above were taken on its own equipment.',
      'pdiReport.footerNote': 'Trade licence 14/667/12345',
      'pdiReport.accentColor': '#0f766e',
      'pdiReport.showReadings': 'false',
      'pdiReport.showRemarks': 'false',
      'pdiReport.sohFail': '75',
      'pdiReport.sohGood': '90',
      'pdiReport.numberPrefix': 'YONAB-PDI-',
    })
    const buffer = await render(inspected('pdi-ev', 88), 'pdi-custom.pdf', config)
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-')
  })

  it('prints an inspection nobody has graded yet, as an empty form', async () => {
    const buffer = await render(blankInspection('pdi-ev'), 'pdi-blank.pdf')
    expect(buffer.subarray(0, 5).toString()).toBe('%PDF-')
  })
})
