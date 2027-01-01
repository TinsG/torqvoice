import { describe, expect, it } from 'vitest'
import {
  cleanNumberPrefix,
  pdiReportNumber,
  readPdiReportConfig,
} from '@/features/dvi/Lib/pdiReportSettings'

describe('a workshop’s pre-delivery report settings', () => {
  it('prints everything, with the usual bands, for a workshop that has set nothing', () => {
    const config = readPdiReportConfig({})
    expect(Object.values(config.sections).every(Boolean)).toBe(true)
    expect(config).toMatchObject({ sohFail: 70, sohGood: 80, numberPrefix: 'PDI-', showLogo: true })
    expect(config.title).toBe('')
  })

  it('leaves off only the sections switched off', () => {
    const config = readPdiReportConfig({ 'pdiReport.showViews': 'false' })
    expect(config.sections.views).toBe(false)
    expect(config.sections.battery).toBe(true)
  })

  it('falls back to the usual bands when a saved value is not a percentage', () => {
    expect(
      readPdiReportConfig({ 'pdiReport.sohFail': 'abc', 'pdiReport.sohGood': '140' })
    ).toMatchObject({
      sohFail: 70,
      sohGood: 80,
    })
  })

  it('never lets the good band start under the poor limit', () => {
    const config = readPdiReportConfig({ 'pdiReport.sohFail': '85', 'pdiReport.sohGood': '80' })
    expect(config.sohGood).toBe(85)
  })

  it('ignores an accent colour that is not a colour', () => {
    expect(readPdiReportConfig({ 'pdiReport.accentColor': 'red;' }).accentColor).toBe('')
    expect(readPdiReportConfig({ 'pdiReport.accentColor': '#0F766E' }).accentColor).toBe('#0F766E')
  })

  it('numbers a report with the workshop’s prefix and the inspection’s reference', () => {
    const config = readPdiReportConfig({ 'pdiReport.numberPrefix': 'YONAB-PDI-' })
    expect(pdiReportNumber({ id: 'cmjq3k1x90007abcd12ef34gh' }, config)).toBe('YONAB-PDI-12EF34GH')
  })

  it('prints a certificate number typed on the inspection in place of its own', () => {
    const config = readPdiReportConfig({})
    expect(pdiReportNumber({ id: 'abc', certificateNumber: ' 2027/014 ' }, config)).toBe('2027/014')
  })

  it('lets a workshop have no prefix at all', () => {
    const config = readPdiReportConfig({ 'pdiReport.numberPrefix': '' })
    expect(pdiReportNumber({ id: 'cmjq3k1x90007abcd12ef34gh' }, config)).toBe('12EF34GH')
  })

  it('keeps a prefix to what is safe in a file name', () => {
    expect(cleanNumberPrefix('  YONAB/PDI:<>#-')).toBe('YONABPDI-')
    expect(cleanNumberPrefix('A'.repeat(40))).toHaveLength(16)
  })
})
