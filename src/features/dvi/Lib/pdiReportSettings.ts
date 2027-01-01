import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'

/**
 * How a workshop has set up its pre-delivery inspection report.
 *
 * Each workshop on an installation prints its own report: its own title and
 * declaration, the sections it wants, its own bands for the battery's state of
 * health and its own prefix on the report number. Everything here is read from
 * the workshop's settings; a workshop that has set nothing gets the defaults.
 */

export const PDI_REPORT_SETTING_KEYS = [
  SETTING_KEYS.PDI_REPORT_TITLE,
  SETTING_KEYS.PDI_REPORT_DECLARATION,
  SETTING_KEYS.PDI_REPORT_FOOTER_NOTE,
  SETTING_KEYS.PDI_REPORT_ACCENT_COLOR,
  SETTING_KEYS.PDI_REPORT_SHOW_LOGO,
  SETTING_KEYS.PDI_REPORT_SHOW_BATTERY,
  SETTING_KEYS.PDI_REPORT_SHOW_VIEWS,
  SETTING_KEYS.PDI_REPORT_SHOW_READINGS,
  SETTING_KEYS.PDI_REPORT_SHOW_PHOTOS,
  SETTING_KEYS.PDI_REPORT_SHOW_REMARKS,
  SETTING_KEYS.PDI_REPORT_SHOW_SIGNATURES,
  SETTING_KEYS.PDI_REPORT_SOH_FAIL,
  SETTING_KEYS.PDI_REPORT_SOH_GOOD,
  SETTING_KEYS.PDI_REPORT_NUMBER_PREFIX,
] as const

export const PDI_REPORT_SECTIONS = [
  'battery',
  'views',
  'readings',
  'photos',
  'remarks',
  'signatures',
] as const
export type PdiReportSection = (typeof PDI_REPORT_SECTIONS)[number]

export const PDI_SECTION_SETTING: Record<PdiReportSection, string> = {
  battery: SETTING_KEYS.PDI_REPORT_SHOW_BATTERY,
  views: SETTING_KEYS.PDI_REPORT_SHOW_VIEWS,
  readings: SETTING_KEYS.PDI_REPORT_SHOW_READINGS,
  photos: SETTING_KEYS.PDI_REPORT_SHOW_PHOTOS,
  remarks: SETTING_KEYS.PDI_REPORT_SHOW_REMARKS,
  signatures: SETTING_KEYS.PDI_REPORT_SHOW_SIGNATURES,
}

export const PDI_DEFAULT_SOH_FAIL = 70
export const PDI_DEFAULT_SOH_GOOD = 80
export const PDI_DEFAULT_NUMBER_PREFIX = 'PDI-'
/** Long enough for a company's initials and a separator, short enough for the box it prints in. */
export const PDI_NUMBER_PREFIX_MAX = 16

export interface PdiReportConfig {
  /** Empty means the report's own wording, in the workshop's language. */
  title: string
  declaration: string
  footerNote: string
  /** A hex colour, or empty for the colour the workshop's invoices use. */
  accentColor: string
  showLogo: boolean
  sections: Record<PdiReportSection, boolean>
  /** Below this the state of health is poor; from `sohGood` it is good. */
  sohFail: number
  sohGood: number
  numberPrefix: string
}

const HEX = /^#[0-9a-fA-F]{6}$/

/** A percentage a workshop typed, or the default when it is not one. */
function percent(value: string | undefined, fallback: number): number {
  const n = Number(value)
  return value !== undefined && value !== '' && Number.isFinite(n) && n >= 0 && n <= 100
    ? n
    : fallback
}

/** What a prefix may hold: it goes into a file name and a form field. */
export function cleanNumberPrefix(value: string): string {
  return value
    .replace(/[^A-Za-z0-9\-_. ]/g, '')
    .trimStart()
    .slice(0, PDI_NUMBER_PREFIX_MAX)
}

export function readPdiReportConfig(settings: Record<string, string>): PdiReportConfig {
  const sohFail = percent(settings[SETTING_KEYS.PDI_REPORT_SOH_FAIL], PDI_DEFAULT_SOH_FAIL)
  const sohGood = percent(settings[SETTING_KEYS.PDI_REPORT_SOH_GOOD], PDI_DEFAULT_SOH_GOOD)
  const accent = settings[SETTING_KEYS.PDI_REPORT_ACCENT_COLOR] ?? ''
  const prefix = settings[SETTING_KEYS.PDI_REPORT_NUMBER_PREFIX]
  return {
    title: (settings[SETTING_KEYS.PDI_REPORT_TITLE] ?? '').trim(),
    declaration: (settings[SETTING_KEYS.PDI_REPORT_DECLARATION] ?? '').trim(),
    footerNote: (settings[SETTING_KEYS.PDI_REPORT_FOOTER_NOTE] ?? '').trim(),
    accentColor: HEX.test(accent) ? accent : '',
    showLogo: settings[SETTING_KEYS.PDI_REPORT_SHOW_LOGO] !== 'false',
    sections: Object.fromEntries(
      PDI_REPORT_SECTIONS.map((section) => [
        section,
        settings[PDI_SECTION_SETTING[section]] !== 'false',
      ])
    ) as Record<PdiReportSection, boolean>,
    sohFail,
    // A good band that starts under the fail limit would leave no fair band
    // and a scale that contradicts itself.
    sohGood: Math.max(sohGood, sohFail),
    numberPrefix: prefix === undefined ? PDI_DEFAULT_NUMBER_PREFIX : cleanNumberPrefix(prefix),
  }
}

export const DEFAULT_PDI_REPORT_CONFIG: PdiReportConfig = readPdiReportConfig({})

/**
 * The number a report goes out under: the certificate number typed on the
 * inspection when there is one, else the workshop's prefix and the
 * inspection's own reference, which never changes and is never reused.
 */
export function pdiReportNumber(
  inspection: { id: string; certificateNumber?: string | null },
  config: Pick<PdiReportConfig, 'numberPrefix'>
): string {
  return (
    inspection.certificateNumber?.trim() ||
    `${config.numberPrefix}${inspection.id.slice(-8).toUpperCase()}`
  )
}
