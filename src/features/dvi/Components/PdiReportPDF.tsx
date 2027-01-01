import { Circle, Document, Image, Page, Path, Rect, Svg, Text, View } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import type { ConditionMapPrint } from '@/features/condition-map/Lib/print'
import {
  countConditions,
  deriveTestResult,
  formatRange,
  isDefect,
} from '@/features/inspections/Lib/conditions'
import { getFontBold, getFontRegular } from '@/features/vehicles/Components/invoice-pdf/styles'
import type { TemplateConfig } from '@/features/vehicles/Components/invoice-pdf/types'
import { DEFAULT_DATE_FORMAT, formatDateForPdf } from '@/lib/format'
import { ENGINE_KEYS, PART_DEFS } from '../Lib/dviModel'
import { isDviKey, splitNote } from '../Lib/inspectionBridge'
import {
  DEFAULT_PDI_REPORT_CONFIG,
  type PdiReportConfig,
  pdiReportNumber,
} from '../Lib/pdiReportSettings'

/**
 * The pre-delivery inspection report.
 *
 * A pre-delivery inspection is handed to the buyer with the keys, so it is laid
 * out as the form a dealer would fill in by hand: a verdict and a tally on the
 * first page, the vehicle and the people, the traction battery's readings
 * against their bands, every fault with its remark, the vehicle from five
 * sides, then the whole checklist as a tick sheet and a place to sign.
 *
 * It prints in ink on white. Colour is kept for the three grades, so a fail is
 * the only red thing on a page and a photocopy still reads.
 */

const INK = '#111827'
const MUTED = '#4b5563'
const FAINT = '#6b7280'
const RULE = '#9ca3af'
const HAIR = '#d1d5db'
const SHADE = '#f3f4f6'
const PASS = '#15803d'
const ADVISORY = '#b45309'
const FAIL = '#b91c1c'

/** The English wording; the route passes the workshop's language over it. */
export const PDI_REPORT_LABELS: Record<string, string> = {
  pdiTitle: 'Pre-delivery inspection report',
  pdiReportNo: 'Report no.',
  pdiDate: 'Date of inspection',
  pdiInspector: 'Inspector',
  pdiOdometer: 'Odometer',
  pdiPlace: 'Place of inspection',
  pdiChecklist: 'Checklist',
  pdiStatus: 'Status',
  pdiStatusCompleted: 'Completed',
  pdiStatusDraft: 'In progress, not yet issued',
  pdiOverall: 'Overall result',
  pdiResultPass: 'PASS',
  pdiResultPassMinor: 'PASS',
  pdiResultFail: 'FAIL',
  pdiResultIncomplete: 'INCOMPLETE',
  pdiDetailPass: 'No defects found. The vehicle is fit for delivery.',
  pdiDetailPassMinor: 'Fit for delivery. Advisory items are listed for attention.',
  pdiDetailFail: 'Defects must be rectified before the vehicle is delivered.',
  pdiDetailIncomplete: 'No check has been graded yet.',
  pdiTally: 'Summary of checks',
  pdiTallyTotal: 'Checks on this inspection',
  pdiTallyPass: 'Passed',
  pdiTallyAdvisory: 'Advisory',
  pdiTallyFail: 'Failed',
  pdiTallyNa: 'Not applicable',
  pdiTallyOpen: 'Not inspected',
  pdiBySection: 'Result by section',
  pdiVehicle: 'Vehicle',
  pdiMakeModel: 'Make and model',
  pdiYear: 'Model year',
  pdiVin: 'Chassis no. (VIN)',
  pdiPlate: 'Registration',
  pdiColour: 'Colour',
  pdiDrivetrain: 'Drivetrain',
  pdiDrivetrainEv: 'Battery electric',
  pdiDrivetrainHybrid: 'Hybrid',
  pdiCustomer: 'Customer',
  pdiName: 'Name',
  pdiPhone: 'Telephone',
  pdiEmail: 'Email',
  pdiBattery: 'High-voltage battery',
  pdiSoh: 'State of health (SOH)',
  pdiSohGood: 'Good',
  pdiSohFair: 'Fair',
  pdiSohPoor: 'Poor, below the limit',
  pdiSohNone: 'Not measured',
  pdiSohLimit: 'Poor below {fail} %. Good from {good} %.',
  pdiSoc: 'State of charge',
  pdiSocDash: 'Charge shown on dashboard',
  pdiCapacity: 'Capacity, current / factory',
  pdiRetained: 'Capacity retained',
  pdiCellV: 'Cell voltage, min / max',
  pdiCellDelta: 'Cell voltage spread',
  pdiPackV: 'Pack voltage',
  pdiTemp: 'Temperature, min / max',
  pdiAux: '12 V battery, before / after',
  pdiDtc: 'Fault codes',
  pdiDtcNone: 'None recorded',
  pdiFindings: 'Defects and advisories',
  pdiNoFindings: 'No defects or advisories were recorded on this inspection.',
  pdiColNo: 'No.',
  pdiColCheck: 'Check',
  pdiColSection: 'Section',
  pdiColResult: 'Result',
  pdiColRemarks: 'Remarks',
  pdiColLocation: 'Location',
  pdiViews: 'Vehicle views',
  pdiViewsNote: 'Numbers refer to the defects and advisories listed on this report.',
  pdiSheet: 'Inspection checklist',
  pdiColPass: 'Pass',
  pdiColAdvisory: 'Adv.',
  pdiColFail: 'Fail',
  pdiColNa: 'N/A',
  pdiReadings: 'Battery readings',
  pdiColReading: 'Reading',
  pdiColValue: 'Value',
  pdiColLimit: 'Limit',
  pdiPhotos: 'Photographic record',
  pdiFigure: 'Fig.',
  pdiPhotosOmitted: '{count} further photo(s) are not included, to keep this file a sensible size.',
  pdiRemarks: "Inspector's remarks",
  pdiDeclaration: 'Declaration',
  pdiDeclarationText:
    'This report records the condition of the vehicle as found on the date and at the odometer reading stated above. It covers the items listed and is not a warranty of any component.',
  pdiSignInspector: 'Inspected by',
  pdiSignCustomer: 'Received by customer',
  pdiSignature: 'Signature',
  pdiSignDate: 'Date',
  pdiPage: 'Page {page} of {pages}',
  pdiGradePass: 'Pass',
  pdiGradeAdvisory: 'Advisory',
  pdiGradeFail: 'Fail',
  pdiGradeNa: 'N/A',
}

interface ReportItem {
  id: string
  name: string
  section: string
  condition: string
  notes: string | null
  sortOrder: number
  code?: string | null
  inputType?: string | null
  unit?: string | null
  minValue?: number | null
  maxValue?: number | null
  measuredValue?: number | null
  textValue?: string | null
}

export interface PdiReportData {
  id: string
  status: string
  mileage: number | null
  notes: string | null
  createdAt: Date
  completedAt: Date | null
  certificateNumber?: string | null
  inspectorName?: string | null
  testLocation?: string | null
  vehicle: {
    make: string
    model: string
    year: number
    vin: string | null
    licensePlate: string | null
    color?: string | null
    mileage: number | null
    customer?: { name: string; email?: string | null; phone?: string | null } | null
  }
  template: { name: string }
  items: ReportItem[]
}

export interface PdiReportProps {
  data: PdiReportData
  workshop?: { name: string; address: string; phone: string; email: string }
  logoDataUri?: string
  torqvoiceLogoDataUri?: string
  dateFormat?: string
  timezone?: string
  locale?: string
  template?: TemplateConfig
  labels?: Record<string, string>
  photos?: Record<string, { dataUri: string }[]>
  photosOmitted?: number
  overviewPhotos?: { dataUri: string; caption: string | null }[]
  vehicleViews?: ConditionMapPrint | null
  /** How this workshop has set its report up; see Lib/pdiReportSettings. */
  config?: PdiReportConfig
}

type Grade = 'pass' | 'advisory' | 'fail' | 'na' | 'open'

function gradeOf(condition: string): Grade {
  if (condition === 'pass') return 'pass'
  if (condition === 'attention') return 'advisory'
  if (condition === 'fail' || condition === 'dangerous') return 'fail'
  if (condition === 'not_applicable') return 'na'
  return 'open'
}

const GRADE_INK: Record<Grade, string> = {
  pass: PASS,
  advisory: ADVISORY,
  fail: FAIL,
  na: FAINT,
  open: FAINT,
}

/** A check graded by eye, as against a reading typed in. */
const isCheck = (item: ReportItem) => !item.inputType || item.inputType === 'condition'

const num = (value: number | null | undefined, locale?: string) =>
  value === null || value === undefined
    ? null
    : new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(value)

export function PdiReportPDF({
  data,
  workshop,
  logoDataUri,
  torqvoiceLogoDataUri,
  dateFormat,
  timezone,
  locale,
  template,
  labels = {},
  photos = {},
  photosOmitted = 0,
  overviewPhotos = [],
  vehicleViews: allViews,
  config = DEFAULT_PDI_REPORT_CONFIG,
}: PdiReportProps) {
  const accent = config.accentColor || template?.primaryColor || INK
  const show = config.sections
  const vehicleViews = show.views ? allViews : null
  const family = template?.fontFamily || 'Helvetica'
  const regular = getFontRegular(family)
  const bold = getFontBold(family)
  const words: Record<string, string> = {
    ...(config.title ? { pdiTitle: config.title } : {}),
    ...(config.declaration ? { pdiDeclarationText: config.declaration } : {}),
  }
  const t = (key: string) => words[key] || labels[key] || PDI_REPORT_LABELS[key] || key
  const date = (value: Date) =>
    formatDateForPdf(value, dateFormat || DEFAULT_DATE_FORMAT, timezone || undefined, locale)

  const items = [...data.items].sort((a, b) => a.sortOrder - b.sortOrder)
  const checks = items.filter(isCheck)
  const readings = items.filter((item) => !isCheck(item))
  const byCode = new Map(items.filter((i) => i.code).map((i) => [i.code as string, i]))
  const reading = (code: string) => byCode.get(code)
  const value = (code: string) => reading(code)?.measuredValue ?? null
  const withUnit = (code: string) => {
    const item = reading(code)
    const shown = num(item?.measuredValue, locale)
    return shown === null ? null : `${shown}${item?.unit ? ` ${item.unit}` : ''}`
  }
  const pair = (a: string, b: string) => {
    const left = num(value(a), locale)
    const right = num(value(b), locale)
    if (left === null && right === null) return null
    const unit = reading(a)?.unit ?? reading(b)?.unit
    return `${left ?? '–'} / ${right ?? '–'}${unit ? ` ${unit}` : ''}`
  }

  const graded = items.filter((item) => item.condition !== 'not_inspected')
  // A reading is a number, not a verdict: only the ones graded against a limit count.
  const counts = countConditions([
    ...checks,
    ...readings.filter((item) => item.condition !== 'not_inspected'),
  ])
  const result = deriveTestResult(graded)
  const failed = counts.fail + counts.dangerous
  const verdict = (
    {
      pass: { word: t('pdiResultPass'), detail: t('pdiDetailPass'), ink: PASS },
      pass_minor: { word: t('pdiResultPassMinor'), detail: t('pdiDetailPassMinor'), ink: PASS },
      fail: { word: t('pdiResultFail'), detail: t('pdiDetailFail'), ink: FAIL },
      fail_dangerous: { word: t('pdiResultFail'), detail: t('pdiDetailFail'), ink: FAIL },
      incomplete: {
        word: t('pdiResultIncomplete'),
        detail: t('pdiDetailIncomplete'),
        ink: MUTED,
      },
    } as const
  )[result]

  const findings = items.filter((item) => isDefect(item.condition))
  const findingNo = new Map(findings.map((item, index) => [item.id, index + 1]))

  const sectionNames: string[] = []
  const sections = new Map<string, ReportItem[]>()
  for (const item of checks) {
    if (!sections.has(item.section)) {
      sections.set(item.section, [])
      sectionNames.push(item.section)
    }
    sections.get(item.section)?.push(item)
  }

  const isHybrid = items.some((item) =>
    (ENGINE_KEYS as readonly string[]).includes(item.code ?? '')
  )
  const reportNo = pdiReportNumber(data, config)
  const inspectedOn = date(data.completedAt ?? data.createdAt)
  const odometer = data.mileage ?? data.vehicle.mileage
  const shopName = workshop?.name || ''

  const soh = value('soh')
  const sohBand =
    soh === null
      ? { word: t('pdiSohNone'), ink: FAINT }
      : soh >= config.sohGood
        ? { word: t('pdiSohGood'), ink: PASS }
        : soh >= config.sohFail
          ? { word: t('pdiSohFair'), ink: ADVISORY }
          : { word: t('pdiSohPoor'), ink: FAIL }
  const factory = value('factory_capacity')
  const current = value('current_capacity')
  const retained =
    factory && current !== null
      ? `${num((current / factory) * 100, locale)?.split(/[.,]/)[0]} %`
      : null
  const minV = value('min_voltage')
  const maxV = value('max_voltage')
  const spread =
    value('voltage_difference') !== null
      ? withUnit('voltage_difference')
      : minV !== null && maxV !== null
        ? `${num(Math.round((maxV - minV) * 1000) / 1000, locale)} V`
        : null

  /* ------------------------------------------------------------------ */
  /* Small parts                                                         */
  /* ------------------------------------------------------------------ */

  const caption = { fontSize: 6.5, color: FAINT, letterSpacing: 0.4 } as const
  const body = { fontSize: 8.5, color: INK } as const

  const Heading = ({ children, no }: { children: string; no: string }) => (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'baseline',
        borderBottomWidth: 1,
        borderBottomColor: INK,
        paddingBottom: 3,
        marginTop: 14,
        marginBottom: 6,
      }}
      minPresenceAhead={40}
    >
      <Text style={{ fontSize: 8, fontFamily: bold, color: FAINT, width: 16 }}>{no}</Text>
      <Text style={{ fontSize: 9, fontFamily: bold, color: INK, letterSpacing: 0.6 }}>
        {children.toUpperCase()}
      </Text>
    </View>
  )

  /** A form field: a small caption over its value, in a ruled cell. */
  const Field = ({
    label,
    children,
    flex = 1,
    last = false,
    mono = false,
  }: {
    label: string
    children: string | null | undefined
    flex?: number
    last?: boolean
    mono?: boolean
  }) => (
    <View
      style={{
        flex,
        paddingVertical: 4,
        paddingHorizontal: 6,
        borderRightWidth: last ? 0 : 0.5,
        borderRightColor: HAIR,
        minHeight: 27,
      }}
    >
      <Text style={caption}>{label.toUpperCase()}</Text>
      <Text
        style={{
          ...body,
          marginTop: 2,
          fontFamily: mono ? 'Courier' : regular,
          color: children ? INK : RULE,
        }}
      >
        {children || '—'}
      </Text>
    </View>
  )

  const FieldRow = ({ children, last = false }: { children: ReactNode; last?: boolean }) => (
    <View
      style={{
        flexDirection: 'row',
        borderBottomWidth: last ? 0 : 0.5,
        borderBottomColor: HAIR,
      }}
    >
      {children}
    </View>
  )

  const Box = ({ children, style }: { children: ReactNode; style?: object }) => (
    <View style={{ borderWidth: 0.75, borderColor: RULE, ...style }}>{children}</View>
  )

  const BoxTitle = ({ children }: { children: string }) => (
    <View
      style={{
        backgroundColor: SHADE,
        borderBottomWidth: 0.5,
        borderBottomColor: RULE,
        paddingVertical: 3,
        paddingHorizontal: 6,
      }}
    >
      <Text style={{ fontSize: 7, fontFamily: bold, color: INK, letterSpacing: 0.5 }}>
        {children.toUpperCase()}
      </Text>
    </View>
  )

  /** A tick box; the one that applies is filled. */
  const Tick = ({ on, ink }: { on: boolean; ink: string }) => (
    <View style={{ width: 34, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={10} height={10} viewBox="0 0 10 10">
        <Rect
          x={1}
          y={1}
          width={8}
          height={8}
          stroke={on ? ink : RULE}
          strokeWidth={0.8}
          fill={on ? ink : 'none'}
        />
        {on && (
          <Path
            d="M2.7 5.2 L4.4 6.9 L7.4 3.2"
            stroke="#ffffff"
            strokeWidth={1.1}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </Svg>
    </View>
  )

  const gradeWord = (grade: Grade) =>
    ({
      pass: t('pdiGradePass'),
      advisory: t('pdiGradeAdvisory'),
      fail: t('pdiGradeFail'),
      na: t('pdiGradeNa'),
      open: '—',
    })[grade]

  /** Passed, advisory, failed and the rest of a section as one ruled bar. */
  const SectionBar = ({ name, list }: { name: string; list: ReportItem[] }) => {
    const c = countConditions(list)
    const bad = c.fail + c.dangerous
    const width = 84
    const parts = [
      { n: c.pass, ink: PASS },
      { n: c.attention, ink: ADVISORY },
      { n: bad, ink: FAIL },
      { n: c.notApplicable + c.notInspected, ink: HAIR },
    ]
    let x = 0
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 2.5 }}>
        <Text style={{ ...body, fontSize: 8, flex: 1, paddingRight: 6 }}>{name}</Text>
        <Svg width={width} height={7} viewBox={`0 0 ${width} 7`}>
          {parts.map((part, i) => {
            const w = c.total ? (part.n / c.total) * width : 0
            const rect = <Rect key={i} x={x} y={0} width={w} height={7} fill={part.ink} />
            x += w
            return w > 0 ? rect : null
          })}
          <Rect
            x={0.25}
            y={0.25}
            width={width - 0.5}
            height={6.5}
            stroke={MUTED}
            strokeWidth={0.5}
            fill="none"
          />
        </Svg>
        <Text style={{ fontSize: 8, fontFamily: bold, width: 30, textAlign: 'right' }}>
          {c.pass}/{c.total - c.notApplicable}
        </Text>
      </View>
    )
  }

  /** The state of health on its scale: red below 70, amber to 80, green above. */
  const SohScale = () => {
    const w = 210
    const at = (percent: number) => (percent / 100) * w
    const marker = soh === null ? null : at(Math.max(0, Math.min(100, soh)))
    return (
      <Svg width={w} height={30} viewBox={`0 0 ${w} 30`}>
        <Rect x={0} y={9} width={at(config.sohFail)} height={9} fill="#f4d3d3" />
        <Rect
          x={at(config.sohFail)}
          y={9}
          width={at(config.sohGood - config.sohFail)}
          height={9}
          fill="#f6e3bd"
        />
        <Rect
          x={at(config.sohGood)}
          y={9}
          width={at(100 - config.sohGood)}
          height={9}
          fill="#cfe6d4"
        />
        <Rect
          x={0.3}
          y={9}
          width={w - 0.6}
          height={9}
          stroke={MUTED}
          strokeWidth={0.6}
          fill="none"
        />
        {[...new Set([config.sohFail, config.sohGood])].map((tick) => (
          <Path key={tick} d={`M${at(tick)} 9 L${at(tick)} 21`} stroke={MUTED} strokeWidth={0.6} />
        ))}
        {[...new Set([0, config.sohFail, config.sohGood, 100])].map((tick) => (
          <Text
            key={tick}
            x={tick === 0 ? 0 : tick === 100 ? w : at(tick)}
            y={28.5}
            textAnchor={tick === 0 ? 'start' : tick === 100 ? 'end' : 'middle'}
            fill={FAINT}
            style={{ fontSize: 6, fontFamily: regular }}
          >
            {String(tick)}
          </Text>
        ))}
        {marker !== null && (
          <>
            <Path d={`M${marker} 8 L${marker} 19`} stroke={INK} strokeWidth={1.4} />
            <Path d={`M${marker - 3.5} 1 L${marker + 3.5} 1 L${marker} 7 Z`} fill={INK} />
          </>
        )}
      </Svg>
    )
  }

  const drawViews = (views: ConditionMapPrint, height: number) => (
    <Svg
      width="100%"
      height={height}
      viewBox={`0 0 ${views.viewBox[0]} ${views.viewBox[1]}`}
      preserveAspectRatio="xMidYMid meet"
    >
      {views.shapes.map((shape, i) => {
        if (shape.type === 'path') {
          return (
            <Path
              key={i}
              d={shape.d}
              stroke={shape.stroke}
              strokeWidth={shape.strokeWidth}
              fill={shape.fill ?? 'none'}
              strokeDasharray={shape.dash?.join(' ')}
              opacity={shape.opacity}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )
        }
        if (shape.type === 'circle') {
          return (
            <Circle
              key={i}
              cx={shape.cx}
              cy={shape.cy}
              r={shape.r}
              stroke={shape.stroke}
              strokeWidth={shape.strokeWidth}
              fill={shape.fill ?? 'none'}
              opacity={shape.opacity}
            />
          )
        }
        return (
          <Text
            key={i}
            x={shape.x}
            y={shape.y}
            fill={shape.fill}
            textAnchor={shape.anchor ?? 'start'}
            style={{ fontSize: shape.size, fontFamily: shape.bold ? bold : regular }}
          >
            {shape.text}
          </Text>
        )
      })}
    </Svg>
  )

  /** The spot is kept in front of the note; here each has its own column. */
  const remarkOf = (item: ReportItem) => {
    if (!isDviKey(item.code)) return { spot: '', note: item.notes ?? '' }
    const { location, note } = splitNote(item.code, item.notes)
    const spot = PART_DEFS[item.code].locations?.find((l) => l.node === location)?.label ?? ''
    return { spot, note }
  }

  const th = { fontSize: 6.5, fontFamily: bold, color: MUTED, letterSpacing: 0.4 } as const
  const TableHead = ({ children }: { children: ReactNode }) => (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: SHADE,
        borderTopWidth: 0.75,
        borderTopColor: RULE,
        borderBottomWidth: 0.75,
        borderBottomColor: RULE,
        paddingVertical: 3.5,
        paddingHorizontal: 6,
      }}
      fixed={false}
    >
      {children}
    </View>
  )
  const row = {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderBottomWidth: 0.5,
    borderBottomColor: HAIR,
    paddingVertical: 3.5,
    paddingHorizontal: 6,
  } as const

  const figures: { dataUri: string; caption: string }[] = [
    ...items.flatMap((item) =>
      (photos[item.id] ?? []).map((photo) => ({ dataUri: photo.dataUri, caption: item.name }))
    ),
    ...overviewPhotos.map((photo) => ({ dataUri: photo.dataUri, caption: photo.caption ?? '' })),
  ]

  let sectionNo = 0
  const nextNo = () => String(++sectionNo).padStart(2, '0')

  return (
    <Document title={`${t('pdiTitle')} ${reportNo}`}>
      <Page
        size="A4"
        style={{
          paddingTop: 40,
          paddingBottom: 46,
          paddingHorizontal: 34,
          fontFamily: regular,
          fontSize: 8.5,
          color: INK,
        }}
      >
        {/* Running head, from the second page on. */}
        <View
          fixed
          style={{ position: 'absolute', top: 18, left: 34, right: 34 }}
          render={({ pageNumber }) =>
            pageNumber > 1 ? (
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  borderBottomWidth: 0.5,
                  borderBottomColor: RULE,
                  paddingBottom: 4,
                }}
              >
                <Text style={{ fontSize: 7, color: MUTED }}>
                  {t('pdiTitle')} · {reportNo}
                </Text>
                <Text style={{ fontSize: 7, color: MUTED }}>
                  {[data.vehicle.year, data.vehicle.make, data.vehicle.model].join(' ')}
                  {data.vehicle.vin ? ` · ${data.vehicle.vin}` : ''}
                </Text>
              </View>
            ) : null
          }
        />

        {/* Masthead */}
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
          }}
        >
          <View style={{ flexDirection: 'row', gap: 10, flex: 1 }}>
            {logoDataUri && config.showLogo && template?.showLogo !== false && (
              <Image
                src={logoDataUri}
                style={{ height: 38, maxWidth: 110, objectFit: 'contain' }}
              />
            )}
            <View>
              <Text style={{ fontSize: 13, fontFamily: bold }}>{shopName}</Text>
              {!!workshop?.address && (
                <Text style={{ fontSize: 7.5, color: MUTED, marginTop: 2, maxWidth: 230 }}>
                  {workshop.address}
                </Text>
              )}
              <Text style={{ fontSize: 7.5, color: MUTED, marginTop: 1 }}>
                {[workshop?.phone, workshop?.email].filter(Boolean).join('  ·  ')}
              </Text>
            </View>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ fontSize: 13, fontFamily: bold, letterSpacing: 0.8 }}>
              {t('pdiTitle').toUpperCase()}
            </Text>
            <Text style={{ fontSize: 8, color: MUTED, marginTop: 2 }}>{data.template.name}</Text>
          </View>
        </View>
        <View style={{ height: 2.5, backgroundColor: accent, marginTop: 8 }} />
        <View style={{ height: 0.75, backgroundColor: INK, marginTop: 1.5 }} />

        <Box style={{ marginTop: 10 }}>
          <FieldRow last>
            <Field label={t('pdiReportNo')} mono>
              {reportNo}
            </Field>
            <Field label={t('pdiDate')}>{inspectedOn}</Field>
            <Field label={t('pdiInspector')}>{data.inspectorName}</Field>
            <Field label={t('pdiPlace')}>{data.testLocation}</Field>
            <Field label={t('pdiStatus')} last>
              {data.status === 'completed' ? t('pdiStatusCompleted') : t('pdiStatusDraft')}
            </Field>
          </FieldRow>
        </Box>

        {/* Verdict and tally */}
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          <View
            style={{
              width: 150,
              borderWidth: 1.5,
              borderColor: verdict.ink,
              padding: 8,
              justifyContent: 'space-between',
            }}
          >
            <Text style={{ ...caption, color: MUTED }}>{t('pdiOverall').toUpperCase()}</Text>
            <Text
              style={{
                fontSize: result === 'incomplete' ? 19 : 30,
                fontFamily: bold,
                color: verdict.ink,
                letterSpacing: 1.5,
                marginVertical: 4,
              }}
            >
              {verdict.word}
            </Text>
            <Text style={{ fontSize: 7.5, color: INK, lineHeight: 1.35 }}>{verdict.detail}</Text>
          </View>

          <Box style={{ width: 150 }}>
            <BoxTitle>{t('pdiTally')}</BoxTitle>
            {(
              [
                [t('pdiTallyPass'), counts.pass, PASS],
                [t('pdiTallyAdvisory'), counts.attention, ADVISORY],
                [t('pdiTallyFail'), failed, FAIL],
                [t('pdiTallyNa'), counts.notApplicable, FAINT],
                [t('pdiTallyOpen'), counts.notInspected, FAINT],
              ] as const
            ).map(([name, n, ink], i) => (
              <View
                key={i}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingVertical: 2.5,
                  paddingHorizontal: 6,
                  borderBottomWidth: 0.5,
                  borderBottomColor: HAIR,
                }}
              >
                <View style={{ width: 6, height: 6, backgroundColor: ink, marginRight: 5 }} />
                <Text style={{ fontSize: 8, flex: 1 }}>{name}</Text>
                <Text style={{ fontSize: 8.5, fontFamily: bold }}>{n}</Text>
              </View>
            ))}
            <View style={{ flexDirection: 'row', paddingVertical: 3, paddingHorizontal: 6 }}>
              <Text style={{ fontSize: 8, flex: 1, color: MUTED }}>{t('pdiTallyTotal')}</Text>
              <Text style={{ fontSize: 8.5, fontFamily: bold }}>{counts.total}</Text>
            </View>
          </Box>

          <Box style={{ flex: 1 }}>
            <BoxTitle>{t('pdiBySection')}</BoxTitle>
            <View style={{ paddingHorizontal: 6, paddingVertical: 3 }}>
              {sectionNames.map((name) => (
                <SectionBar key={name} name={name} list={sections.get(name) ?? []} />
              ))}
            </View>
          </Box>
        </View>

        {/* Vehicle and customer */}
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
          <Box style={{ flex: 1.55 }}>
            <BoxTitle>{t('pdiVehicle')}</BoxTitle>
            <FieldRow>
              <Field label={t('pdiMakeModel')} flex={2}>
                {`${data.vehicle.make} ${data.vehicle.model}`.trim()}
              </Field>
              <Field label={t('pdiYear')} last>
                {String(data.vehicle.year)}
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label={t('pdiVin')} flex={2} mono>
                {data.vehicle.vin}
              </Field>
              <Field label={t('pdiPlate')} last>
                {data.vehicle.licensePlate}
              </Field>
            </FieldRow>
            <FieldRow last>
              <Field label={t('pdiDrivetrain')}>
                {isHybrid ? t('pdiDrivetrainHybrid') : t('pdiDrivetrainEv')}
              </Field>
              <Field label={t('pdiColour')}>{data.vehicle.color}</Field>
              <Field label={t('pdiOdometer')} last>
                {odometer === null || odometer === undefined ? null : `${num(odometer, locale)}`}
              </Field>
            </FieldRow>
          </Box>
          <Box style={{ flex: 1 }}>
            <BoxTitle>{t('pdiCustomer')}</BoxTitle>
            <FieldRow>
              <Field label={t('pdiName')} last>
                {data.vehicle.customer?.name}
              </Field>
            </FieldRow>
            <FieldRow>
              <Field label={t('pdiPhone')} last>
                {data.vehicle.customer?.phone}
              </Field>
            </FieldRow>
            <FieldRow last>
              <Field label={t('pdiEmail')} last>
                {data.vehicle.customer?.email}
              </Field>
            </FieldRow>
          </Box>
        </View>

        {/* Battery */}
        {show.battery && readings.length > 0 && (
          <View wrap={false}>
            <Heading no={nextNo()}>{t('pdiBattery')}</Heading>
            <Box>
              <View style={{ flexDirection: 'row' }}>
                <View
                  style={{
                    width: 232,
                    padding: 8,
                    borderRightWidth: 0.5,
                    borderRightColor: HAIR,
                  }}
                >
                  <Text style={caption}>{t('pdiSoh').toUpperCase()}</Text>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'baseline',
                      marginTop: 2,
                      marginBottom: 6,
                    }}
                  >
                    <Text style={{ fontSize: 26, fontFamily: bold, color: sohBand.ink }}>
                      {soh === null ? '—' : num(soh, locale)}
                    </Text>
                    {soh !== null && (
                      <Text style={{ fontSize: 11, fontFamily: bold, color: sohBand.ink }}> %</Text>
                    )}
                    <Text
                      style={{ fontSize: 9, fontFamily: bold, color: sohBand.ink, marginLeft: 10 }}
                    >
                      {sohBand.word.toUpperCase()}
                    </Text>
                  </View>
                  <SohScale />
                  <Text style={{ fontSize: 6.5, color: FAINT, marginTop: 3 }}>
                    {t('pdiSohLimit')
                      .replace('{fail}', String(config.sohFail))
                      .replace('{good}', String(config.sohGood))}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <FieldRow>
                    <Field label={t('pdiSoc')}>{withUnit('soc_battery')}</Field>
                    <Field label={t('pdiSocDash')}>{withUnit('soc_dashboard')}</Field>
                    <Field label={t('pdiPackV')} last>
                      {withUnit('total_voltage')}
                    </Field>
                  </FieldRow>
                  <FieldRow>
                    <Field label={t('pdiCapacity')} flex={2}>
                      {pair('current_capacity', 'factory_capacity')}
                    </Field>
                    <Field label={t('pdiRetained')} last>
                      {retained}
                    </Field>
                  </FieldRow>
                  <FieldRow>
                    <Field label={t('pdiCellV')} flex={2}>
                      {pair('min_voltage', 'max_voltage')}
                    </Field>
                    <Field label={t('pdiCellDelta')} last>
                      {spread}
                    </Field>
                  </FieldRow>
                  <FieldRow last>
                    <Field label={t('pdiTemp')}>{pair('min_temperature', 'max_temperature')}</Field>
                    <Field label={t('pdiAux')}>
                      {pair('aux_battery_before', 'aux_battery_after')}
                    </Field>
                    <Field label={t('pdiDtc')} last>
                      {reading('dtc')?.textValue ||
                        (data.status === 'completed' && soh !== null ? t('pdiDtcNone') : null)}
                    </Field>
                  </FieldRow>
                </View>
              </View>
            </Box>
          </View>
        )}

        {/* Findings */}
        <Heading no={nextNo()}>{t('pdiFindings')}</Heading>
        {findings.length === 0 ? (
          <Text style={{ ...body, color: MUTED }}>{t('pdiNoFindings')}</Text>
        ) : (
          <View>
            <TableHead>
              <Text style={{ ...th, width: 24 }}>{t('pdiColNo').toUpperCase()}</Text>
              <Text style={{ ...th, width: 168 }}>{t('pdiColCheck').toUpperCase()}</Text>
              <Text style={{ ...th, width: 62 }}>{t('pdiColSection').toUpperCase()}</Text>
              <Text style={{ ...th, width: 70 }}>{t('pdiColLocation').toUpperCase()}</Text>
              <Text style={{ ...th, width: 50 }}>{t('pdiColResult').toUpperCase()}</Text>
              <Text style={{ ...th, flex: 1 }}>{t('pdiColRemarks').toUpperCase()}</Text>
            </TableHead>
            {findings.map((item) => {
              const grade = gradeOf(item.condition)
              const remark = remarkOf(item)
              const measured =
                item.inputType === 'measurement' && item.measuredValue != null
                  ? `${num(item.measuredValue, locale)}${item.unit ? ` ${item.unit}` : ''}`
                  : ''
              const range = measured ? formatRange(item, { locale }) : null
              return (
                <View key={item.id} style={row} wrap={false}>
                  <Text style={{ width: 24, fontSize: 8.5, fontFamily: bold }}>
                    {findingNo.get(item.id)}
                  </Text>
                  <Text style={{ width: 168, fontSize: 8.5, paddingRight: 6 }}>{item.name}</Text>
                  <Text style={{ width: 62, fontSize: 8, color: MUTED, paddingRight: 4 }}>
                    {item.section}
                  </Text>
                  <Text style={{ width: 70, fontSize: 8, paddingRight: 4 }}>{remark.spot}</Text>
                  <Text
                    style={{ width: 50, fontSize: 8, fontFamily: bold, color: GRADE_INK[grade] }}
                  >
                    {gradeWord(grade).toUpperCase()}
                  </Text>
                  <Text style={{ flex: 1, fontSize: 8.5 }}>
                    {[
                      measured && (range ? `${measured} (${t('pdiColLimit')} ${range})` : measured),
                      remark.note,
                    ]
                      .filter(Boolean)
                      .join('. ')}
                  </Text>
                </View>
              )
            })}
          </View>
        )}

        {/* Views */}
        {/* The first page is the summary; the record starts on the second. */}
        {vehicleViews && (
          <View wrap={false} break>
            <Heading no={nextNo()}>{t('pdiViews')}</Heading>
            <Box style={{ padding: 6 }}>
              {/* Drawn at seven tenths: five views and their pins read well at
                  that size, and the sheet then shares a page with the checklist. */}
              <View style={{ width: '100%', height: vehicleViews.height * 0.7 }}>
                {drawViews(vehicleViews, vehicleViews.height * 0.7)}
              </View>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  borderTopWidth: 0.5,
                  borderTopColor: HAIR,
                  paddingTop: 4,
                  marginTop: 2,
                }}
              >
                {vehicleViews.rows.map((r) => (
                  <Text key={r.n} style={{ fontSize: 7.5, width: '50%', paddingVertical: 1 }}>
                    <Text style={{ fontFamily: bold }}>{r.n} </Text>
                    {r.kind}
                    {r.area ? `, ${r.area.toLowerCase()}` : ''}
                  </Text>
                ))}
              </View>
            </Box>
            <Text style={{ fontSize: 6.5, color: FAINT, marginTop: 3 }}>{t('pdiViewsNote')}</Text>
          </View>
        )}

        {/* Tick sheet */}
        <View break={!vehicleViews}>
          <Heading no={nextNo()}>{t('pdiSheet')}</Heading>
        </View>
        {sectionNames.map((name, s) => {
          const list = sections.get(name) ?? []
          return (
            <View key={name} style={{ marginBottom: 8 }} wrap={false}>
              <View>
                <TableHead>
                  <Text style={{ ...th, width: 24 }}>{String.fromCharCode(65 + s)}</Text>
                  <Text style={{ ...th, flex: 1, color: INK }}>{name.toUpperCase()}</Text>
                  <Text style={{ ...th, width: 34, textAlign: 'center' }}>
                    {t('pdiColPass').toUpperCase()}
                  </Text>
                  <Text style={{ ...th, width: 34, textAlign: 'center' }}>
                    {t('pdiColAdvisory').toUpperCase()}
                  </Text>
                  <Text style={{ ...th, width: 34, textAlign: 'center' }}>
                    {t('pdiColFail').toUpperCase()}
                  </Text>
                  <Text style={{ ...th, width: 34, textAlign: 'center' }}>
                    {t('pdiColNa').toUpperCase()}
                  </Text>
                  <Text style={{ ...th, width: 170, paddingLeft: 8 }}>
                    {t('pdiColRemarks').toUpperCase()}
                  </Text>
                </TableHead>
              </View>
              {list.map((item, i) => {
                const grade = gradeOf(item.condition)
                const no = findingNo.get(item.id)
                return (
                  <View key={item.id} style={{ ...row, alignItems: 'center' }} wrap={false}>
                    <Text style={{ width: 24, fontSize: 7.5, color: FAINT }}>
                      {String.fromCharCode(65 + s)}
                      {i + 1}
                    </Text>
                    <Text style={{ flex: 1, fontSize: 8.5, paddingRight: 6 }}>{item.name}</Text>
                    <Tick on={grade === 'pass'} ink={PASS} />
                    <Tick on={grade === 'advisory'} ink={ADVISORY} />
                    <Tick on={grade === 'fail'} ink={FAIL} />
                    <Tick on={grade === 'na'} ink={MUTED} />
                    <Text style={{ width: 170, fontSize: 8, paddingLeft: 8, color: MUTED }}>
                      {no ? `${t('pdiColNo')} ${no}. ` : ''}
                      {item.notes ?? ''}
                    </Text>
                  </View>
                )
              })}
            </View>
          )
        })}

        {/* Readings */}
        {show.readings && readings.length > 0 && (
          <View>
            <Heading no={nextNo()}>{t('pdiReadings')}</Heading>
            <TableHead>
              <Text style={{ ...th, flex: 1 }}>{t('pdiColReading').toUpperCase()}</Text>
              <Text style={{ ...th, width: 34 }} />
              <Text style={{ ...th, width: 90, textAlign: 'right' }}>
                {t('pdiColValue').toUpperCase()}
              </Text>
              <Text style={{ ...th, width: 20 }} />
              <Text style={{ ...th, flex: 1 }}>{t('pdiColReading').toUpperCase()}</Text>
              <Text style={{ ...th, width: 90, textAlign: 'right' }}>
                {t('pdiColValue').toUpperCase()}
              </Text>
            </TableHead>
            {Array.from({ length: Math.ceil(readings.length / 2) }, (_, r) => {
              const half = Math.ceil(readings.length / 2)
              const cells = [readings[r], readings[r + half]]
              return (
                <View key={r} style={{ ...row, alignItems: 'center' }} wrap={false}>
                  {cells.map((item, c) => {
                    const shown = !item
                      ? ''
                      : item.inputType === 'measurement'
                        ? (num(item.measuredValue, locale) ?? '')
                        : (item.textValue ?? '')
                    return (
                      <View
                        key={c}
                        style={{
                          flex: 1,
                          flexDirection: 'row',
                          alignItems: 'center',
                          marginLeft: c ? 20 : 0,
                        }}
                      >
                        <Text style={{ flex: 1, fontSize: 8.5 }}>{item?.name ?? ''}</Text>
                        <Text
                          style={{
                            width: 96,
                            fontSize: 8.5,
                            fontFamily: bold,
                            textAlign: 'right',
                            color: shown ? (item && isDefect(item.condition) ? FAIL : INK) : RULE,
                          }}
                        >
                          {shown
                            ? `${shown}${item?.inputType === 'measurement' && item.unit ? ` ${item.unit}` : ''}`
                            : item
                              ? '—'
                              : ''}
                        </Text>
                      </View>
                    )
                  })}
                </View>
              )
            })}
          </View>
        )}

        {/* Photos */}
        {show.photos && figures.length > 0 && (
          <View>
            <Heading no={nextNo()}>{t('pdiPhotos')}</Heading>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {figures.map((figure, i) => (
                <View key={i} style={{ width: 169 }} wrap={false}>
                  <Image
                    src={figure.dataUri}
                    style={{
                      width: 169,
                      height: 127,
                      objectFit: 'cover',
                      borderWidth: 0.5,
                      borderColor: RULE,
                    }}
                  />
                  <Text style={{ fontSize: 7, color: MUTED, marginTop: 2 }}>
                    <Text style={{ fontFamily: bold, color: INK }}>
                      {t('pdiFigure')} {i + 1}
                    </Text>
                    {figure.caption ? `  ${figure.caption}` : ''}
                  </Text>
                </View>
              ))}
            </View>
            {photosOmitted > 0 && (
              <Text style={{ fontSize: 7, color: FAINT, marginTop: 4 }}>
                {t('pdiPhotosOmitted').replace('{count}', String(photosOmitted))}
              </Text>
            )}
          </View>
        )}

        {/* Remarks and signatures */}
        {show.remarks && (
          <View wrap={false}>
            <Heading no={nextNo()}>{t('pdiRemarks')}</Heading>
            <Box style={{ minHeight: 44, padding: 6 }}>
              <Text style={{ ...body, lineHeight: 1.4 }}>{data.notes ?? ''}</Text>
            </Box>
          </View>
        )}

        {show.signatures && (
          <View wrap={false}>
            <Heading no={nextNo()}>{t('pdiDeclaration')}</Heading>
            <Text style={{ fontSize: 7.5, color: MUTED, lineHeight: 1.4 }}>
              {t('pdiDeclarationText')}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
              {[
                { title: t('pdiSignInspector'), name: data.inspectorName ?? '' },
                { title: t('pdiSignCustomer'), name: data.vehicle.customer?.name ?? '' },
              ].map((party) => (
                <Box key={party.title} style={{ flex: 1 }}>
                  <BoxTitle>{party.title}</BoxTitle>
                  <FieldRow>
                    <Field label={t('pdiName')} last>
                      {party.name}
                    </Field>
                  </FieldRow>
                  <View style={{ flexDirection: 'row' }}>
                    <View
                      style={{
                        flex: 2,
                        height: 46,
                        padding: 6,
                        borderRightWidth: 0.5,
                        borderRightColor: HAIR,
                      }}
                    >
                      <Text style={caption}>{t('pdiSignature').toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1, height: 46, padding: 6 }}>
                      <Text style={caption}>{t('pdiSignDate').toUpperCase()}</Text>
                    </View>
                  </View>
                </Box>
              ))}
            </View>
          </View>
        )}

        {/* Foot */}
        <View
          fixed
          style={{
            position: 'absolute',
            bottom: 20,
            left: 34,
            right: 34,
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderTopWidth: 0.5,
            borderTopColor: RULE,
            paddingTop: 5,
          }}
        >
          <Text style={{ fontSize: 7, color: MUTED }}>
            {[shopName, reportNo, inspectedOn, config.footerNote].filter(Boolean).join('  ·  ')}
          </Text>
          {torqvoiceLogoDataUri && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
              <Image src={torqvoiceLogoDataUri} style={{ width: 9, height: 9 }} />
              <Text style={{ fontSize: 6.5, fontFamily: bold, color: FAINT }}>Torqvoice</Text>
            </View>
          )}
          <Text
            style={{ fontSize: 7, color: MUTED }}
            render={({ pageNumber, totalPages }) =>
              t('pdiPage')
                .replace('{page}', String(pageNumber))
                .replace('{pages}', String(totalPages))
            }
          />
        </View>
      </Page>
    </Document>
  )
}
