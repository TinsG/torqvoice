import { PDI_REPORT_SETTING_KEYS } from '@/features/dvi/Lib/pdiReportSettings'
import { getSettings } from '@/features/settings/Actions/settingsActions'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { settingsPageTitle } from '@/lib/page-title'
import { PdiReportSettings } from './pdi-report-settings'

export function generateMetadata() {
  return settingsPageTitle('pdiReport')
}

export default async function PdiReportSettingsPage() {
  const result = await getSettings([...PDI_REPORT_SETTING_KEYS, SETTING_KEYS.INVOICE_PRIMARY_COLOR])
  const settings = result.success && result.data ? result.data : {}

  return <PdiReportSettings settings={settings} />
}
