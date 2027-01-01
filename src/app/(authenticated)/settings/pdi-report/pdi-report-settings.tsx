'use client'

import { ClipboardList, Loader2, Save } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'
import { AppCard } from '@/components/app-card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  cleanNumberPrefix,
  PDI_NUMBER_PREFIX_MAX,
  PDI_REPORT_SECTIONS,
  PDI_SECTION_SETTING,
  type PdiReportSection,
  pdiReportNumber,
  readPdiReportConfig,
} from '@/features/dvi/Lib/pdiReportSettings'
import { SETTING_KEYS } from '@/features/settings/Schema/settingsSchema'
import { ReadOnlyBanner, ReadOnlyWrapper, SaveButton } from '../read-only-guard'
import { useUnsavedSettings } from '../unsaved-settings'
import { useSaveSettings } from '../use-save-settings'

/** A whole percentage from 0 to 100, or empty for the default. */
function percentValue(value: string): string {
  const n = Number(value)
  return value.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 100 ? String(n) : ''
}

export function PdiReportSettings({ settings }: { settings: Record<string, string> }) {
  const router = useRouter()
  const t = useTranslations('settings.pdiReport')
  const saveSettings = useSaveSettings()
  const [saving, setSaving] = useState(false)

  const initial = readPdiReportConfig(settings)
  const invoiceColor = settings[SETTING_KEYS.INVOICE_PRIMARY_COLOR] || '#111827'

  const [title, setTitle] = useState(initial.title)
  const [declaration, setDeclaration] = useState(initial.declaration)
  const [footerNote, setFooterNote] = useState(initial.footerNote)
  const [accentColor, setAccentColor] = useState(initial.accentColor)
  const [showLogo, setShowLogo] = useState(initial.showLogo)
  const [sections, setSections] = useState(initial.sections)
  const [sohFail, setSohFail] = useState(String(initial.sohFail))
  const [sohGood, setSohGood] = useState(String(initial.sohGood))
  const [numberPrefix, setNumberPrefix] = useState(initial.numberPrefix)

  const markSaved = useUnsavedSettings(
    [
      title,
      declaration,
      footerNote,
      accentColor,
      showLogo,
      sections,
      sohFail,
      sohGood,
      numberPrefix,
    ],
    saving
  )

  const bandsOutOfOrder =
    percentValue(sohFail) !== '' &&
    percentValue(sohGood) !== '' &&
    Number(sohGood) < Number(sohFail)

  const handleSave = async () => {
    if (bandsOutOfOrder) {
      toast.error(t('sohOrder'))
      return
    }
    setSaving(true)
    const saved = await saveSettings({
      [SETTING_KEYS.PDI_REPORT_TITLE]: title.trim(),
      [SETTING_KEYS.PDI_REPORT_DECLARATION]: declaration.trim(),
      [SETTING_KEYS.PDI_REPORT_FOOTER_NOTE]: footerNote.trim(),
      [SETTING_KEYS.PDI_REPORT_ACCENT_COLOR]: accentColor,
      [SETTING_KEYS.PDI_REPORT_SHOW_LOGO]: showLogo ? 'true' : 'false',
      ...Object.fromEntries(
        PDI_REPORT_SECTIONS.map((section) => [
          PDI_SECTION_SETTING[section],
          sections[section] ? 'true' : 'false',
        ])
      ),
      [SETTING_KEYS.PDI_REPORT_SOH_FAIL]: percentValue(sohFail),
      [SETTING_KEYS.PDI_REPORT_SOH_GOOD]: percentValue(sohGood),
      [SETTING_KEYS.PDI_REPORT_NUMBER_PREFIX]: cleanNumberPrefix(numberPrefix),
    })
    setSaving(false)
    if (!saved) return
    markSaved()
    router.refresh()
    toast.success(t('saved'))
  }

  const setSection = (section: PdiReportSection, on: boolean) =>
    setSections((current) => ({ ...current, [section]: on }))

  return (
    <div className="space-y-6">
      <ReadOnlyBanner />
      <ReadOnlyWrapper>
        <AppCard icon={ClipboardList} title={t('title')} contentClassName="space-y-6">
          <p className="text-sm text-muted-foreground">{t('description')}</p>

          <div id="pdi-report-wording" className="space-y-4">
            <h3 className="text-sm font-semibold">{t('wordingTitle')}</h3>
            <div className="space-y-2">
              <Label htmlFor="pdiReportTitle">{t('reportTitle')}</Label>
              <Input
                id="pdiReportTitle"
                className="max-w-xl"
                maxLength={60}
                placeholder={t('reportTitlePlaceholder')}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t('reportTitleHint')}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pdiReportDeclaration">{t('declaration')}</Label>
              <Textarea
                id="pdiReportDeclaration"
                className="min-h-[90px]"
                maxLength={600}
                placeholder={t('declarationPlaceholder')}
                value={declaration}
                onChange={(e) => setDeclaration(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t('declarationHint')}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pdiReportFooterNote">{t('footerNote')}</Label>
              <Input
                id="pdiReportFooterNote"
                className="max-w-xl"
                maxLength={90}
                placeholder={t('footerNotePlaceholder')}
                value={footerNote}
                onChange={(e) => setFooterNote(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t('footerNoteHint')}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="pdiReportAccentColor">{t('accentColor')}</Label>
              <div className="flex items-center gap-3">
                <Input
                  id="pdiReportAccentColor"
                  type="color"
                  className="h-9 w-16 p-1"
                  value={accentColor || invoiceColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!accentColor}
                  onClick={() => setAccentColor('')}
                >
                  {t('accentColorClear')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t('accentColorHint')}</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="pdiReportShowLogo">{t('showLogo')}</Label>
                <p className="text-xs text-muted-foreground">{t('showLogoHint')}</p>
              </div>
              <Switch id="pdiReportShowLogo" checked={showLogo} onCheckedChange={setShowLogo} />
            </div>
          </div>

          <Separator />

          <div id="pdi-report-sections" className="space-y-4">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold">{t('sectionsTitle')}</h3>
              <p className="text-xs text-muted-foreground">{t('sectionsHint')}</p>
            </div>
            {PDI_REPORT_SECTIONS.map((section) => (
              <div key={section} className="flex items-center justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor={`pdiReportSection-${section}`}>{t(`section.${section}`)}</Label>
                  <p className="text-xs text-muted-foreground">{t(`sectionHint.${section}`)}</p>
                </div>
                <Switch
                  id={`pdiReportSection-${section}`}
                  checked={sections[section]}
                  onCheckedChange={(on) => setSection(section, on)}
                />
              </div>
            ))}
          </div>

          <Separator />

          <div id="pdi-report-thresholds" className="space-y-4">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold">{t('thresholdsTitle')}</h3>
              <p className="text-xs text-muted-foreground">{t('thresholdsHint')}</p>
            </div>
            <div className="grid max-w-xl gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="pdiReportSohFail">{t('sohFail')}</Label>
                <Input
                  id="pdiReportSohFail"
                  type="number"
                  min={0}
                  max={100}
                  placeholder="70"
                  value={sohFail}
                  onChange={(e) => setSohFail(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pdiReportSohGood">{t('sohGood')}</Label>
                <Input
                  id="pdiReportSohGood"
                  type="number"
                  min={0}
                  max={100}
                  placeholder="80"
                  aria-invalid={bandsOutOfOrder}
                  value={sohGood}
                  onChange={(e) => setSohGood(e.target.value)}
                />
              </div>
            </div>
            {bandsOutOfOrder && (
              <p className="text-xs text-destructive" role="alert">
                {t('sohOrder')}
              </p>
            )}
          </div>

          <Separator />

          <div id="pdi-report-number" className="space-y-4">
            <h3 className="text-sm font-semibold">{t('numberTitle')}</h3>
            <div className="space-y-2">
              <Label htmlFor="pdiReportNumberPrefix">{t('numberPrefix')}</Label>
              <Input
                id="pdiReportNumberPrefix"
                className="max-w-xs font-mono"
                maxLength={PDI_NUMBER_PREFIX_MAX}
                placeholder="PDI-"
                value={numberPrefix}
                onChange={(e) => setNumberPrefix(cleanNumberPrefix(e.target.value))}
              />
              <p className="text-xs text-muted-foreground">{t('numberPrefixHint')}</p>
              <p className="text-xs text-muted-foreground">
                {t('numberPreview', {
                  number: pdiReportNumber({ id: '12ef34gh' }, { numberPrefix }),
                })}
              </p>
            </div>
          </div>

          <SaveButton>
            <Separator />
            <div className="flex items-center gap-3">
              <Button data-save-shortcut onClick={handleSave} disabled={saving}>
                {saving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                {t('save')}
              </Button>
            </div>
          </SaveButton>
        </AppCard>
      </ReadOnlyWrapper>
    </div>
  )
}
