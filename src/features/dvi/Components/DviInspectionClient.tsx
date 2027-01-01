'use client'

import { ArrowLeft } from 'lucide-react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import ChecklistSidebar from '@/features/dvi/Components/ChecklistSidebar'
import {
  type InspectionIssue,
  type InspectionPartKey,
  type IssueMap,
  numberFlaggedIssues,
  VEHICLE_TYPES,
} from '@/features/dvi/Lib/dviModel'
import { type BridgeItem, toDviState, toItemUpdate } from '@/features/dvi/Lib/inspectionBridge'
import { useInspectionStore } from '@/features/dvi/Lib/useDviStore'
import { updateInspectionItem } from '@/features/inspections/Actions/inspectionActions'

/** A note is saved once typing pauses, not on every key. */
const SAVE_DELAY_MS = 600

function Placeholder({ label }: { label: string }) {
  return (
    <div className="bg-muted text-muted-foreground flex h-full min-h-[420px] items-center justify-center rounded-xl text-sm">
      {label}
    </div>
  )
}

function Loading3d() {
  return <Placeholder label={useTranslations('inspections.dvi')('loading3d')} />
}

function LoadingReport() {
  return <Placeholder label={useTranslations('inspections.dvi')('loadingReport')} />
}

// Both canvases need WebGL and `window`, so neither is rendered on the server.
const Inspector3DCanvas = dynamic(() => import('@/features/dvi/Components/Inspector3DCanvas'), {
  ssr: false,
  loading: Loading3d,
})

const Report2DViews = dynamic(() => import('@/features/dvi/Components/Report2DViews'), {
  ssr: false,
  loading: LoadingReport,
})

type Mode = 'inspect' | 'report'

export interface DviInspectionClientProps {
  inspectionId: string
  /** "2023 BYD Seal", for the heading. */
  vehicleName: string
  items: BridgeItem[]
  /** A completed inspection is shown but cannot be changed. */
  readOnly: boolean
}

/**
 * The 3D inspector on top of a saved inspection: it opens with the results the
 * inspection already has, and every change made on the car is saved to the same
 * checks the ordinary inspection page shows.
 */
export function DviInspectionClient({
  inspectionId,
  vehicleName,
  items,
  readOnly,
}: DviInspectionClientProps) {
  const t = useTranslations('inspections.dvi')
  const [mode, setMode] = useState<Mode>('inspect')
  const vehicleType = useInspectionStore((s) => s.vehicleType)
  const setVehicleType = useInspectionStore((s) => s.setVehicleType)
  const isHybrid = useInspectionStore((s) => s.isHybrid)
  const issues = useInspectionStore((s) => s.issues)
  const flaggedCount = numberFlaggedIssues(issues, isHybrid).length

  const initial = useMemo(() => toDviState(items), [items])
  const failedMessage = useRef(t('saveFailed'))
  failedMessage.current = t('saveFailed')

  useEffect(() => {
    const { itemIdByKey } = initial
    const keys = Object.keys(itemIdByKey) as InspectionPartKey[]
    // What the server holds for each part, as far as this page knows.
    const saved: IssueMap = { ...initial.issues }
    const savedJson = new Map<InspectionPartKey, string>(
      keys.map((key) => [key, JSON.stringify(toItemUpdate(key, saved[key]))])
    )
    const timers = new Map<InspectionPartKey, number>()

    useInspectionStore.getState().hydrate({
      issues: initial.issues,
      isHybrid: initial.isHybrid,
      labels: initial.labels,
      readOnly,
    })
    if (readOnly) return

    const save = async (key: InspectionPartKey) => {
      timers.delete(key)
      const itemId = itemIdByKey[key]
      if (!itemId) return
      const issue: InspectionIssue | undefined = useInspectionStore.getState().issues[key]
      const update = toItemUpdate(key, issue)
      const json = JSON.stringify(update)
      if (json === savedJson.get(key)) return
      const result = await updateInspectionItem(itemId, update).catch(() => ({ success: false }))
      if (result.success) {
        savedJson.set(key, json)
        if (issue) saved[key] = issue
        else delete saved[key]
        return
      }
      // Show what is really saved, so the screen never claims a result the
      // inspection does not have.
      toast.error(failedMessage.current)
      useInspectionStore.getState().restoreIssue(key, saved[key])
    }

    const unsubscribe = useInspectionStore.subscribe((state, previous) => {
      if (state.issues === previous.issues) return
      for (const key of keys) {
        if (state.issues[key] === previous.issues[key]) continue
        const pending = timers.get(key)
        if (pending) window.clearTimeout(pending)
        timers.set(
          key,
          window.setTimeout(() => void save(key), SAVE_DELAY_MS)
        )
      }
    })

    return () => {
      unsubscribe()
      // Leaving the page must not lose the last thing typed.
      for (const [key, timer] of timers) {
        window.clearTimeout(timer)
        void save(key)
      }
    }
  }, [initial, readOnly])

  return (
    <div className="flex flex-1 flex-col gap-4 print:gap-2">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 print:hidden">
        <Button asChild variant="ghost" size="sm">
          <Link href={`/inspections/${inspectionId}`}>
            <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
            {t('back')}
          </Link>
        </Button>
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold">{t('title')}</h1>
          <p className="text-muted-foreground truncate text-sm">{vehicleName}</p>
        </div>

        <div role="radiogroup" aria-label={t('vehicleShape')} className="flex gap-1">
          {VEHICLE_TYPES.map((type) => (
            <Button
              key={type.id}
              type="button"
              role="radio"
              aria-checked={type.id === vehicleType}
              size="sm"
              variant={type.id === vehicleType ? 'secondary' : 'ghost'}
              onClick={() => setVehicleType(type.id)}
            >
              {t(`shape.${type.id}`)}
            </Button>
          ))}
        </div>

        <div role="tablist" aria-label={t('view')} className="ml-auto flex gap-1">
          <Button
            type="button"
            role="tab"
            aria-selected={mode === 'inspect'}
            size="sm"
            variant={mode === 'inspect' ? 'default' : 'outline'}
            onClick={() => setMode('inspect')}
          >
            {t('tabInspect')}
          </Button>
          <Button
            type="button"
            role="tab"
            aria-selected={mode === 'report'}
            size="sm"
            variant={mode === 'report' ? 'default' : 'outline'}
            onClick={() => setMode('report')}
          >
            {flaggedCount > 0 ? t('tabReportCount', { count: flaggedCount }) : t('tabReport')}
          </Button>
        </div>
      </header>

      {readOnly && (
        <p
          className="bg-muted text-muted-foreground rounded-md px-3 py-2 text-sm print:hidden"
          role="status"
        >
          {t('readOnly')}
        </p>
      )}

      {mode === 'inspect' ? (
        <div className="grid gap-4 lg:h-[calc(100dvh-14rem)] lg:grid-cols-[minmax(0,1fr)_380px] lg:grid-rows-[minmax(0,1fr)]">
          <Inspector3DCanvas className="h-[60vh] lg:h-full" />
          <ChecklistSidebar className="max-h-[80vh] lg:max-h-none" />
        </div>
      ) : (
        <div className="rounded-xl bg-white p-4 print:p-0">
          <Report2DViews />
        </div>
      )}
    </div>
  )
}
