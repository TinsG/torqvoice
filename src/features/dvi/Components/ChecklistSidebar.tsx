'use client'

import { useEffect, useRef } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { useInspectionStore } from '@/features/dvi/Lib/useDviStore'
import {
  CATEGORY_LABELS,
  CATEGORY_ORDER,
  KEYS_BY_CATEGORY,
  PART_DEFS,
  STATUS_LABELS,
  visibleKeys,
  type InspectionIssue,
  type InspectionPartKey,
  type IssueStatus,
} from '@/features/dvi/Lib/dviModel'

const BADGE_STYLES: Record<IssueStatus, string> = {
  ok: 'bg-emerald-100 text-emerald-800 ring-emerald-600/20',
  minor: 'bg-amber-100 text-amber-900 ring-amber-600/30',
  severe: 'bg-red-100 text-red-800 ring-red-600/30',
}

const STATUS_BUTTON_ACTIVE: Record<IssueStatus, string> = {
  ok: 'border-emerald-600 bg-emerald-600 text-white',
  minor: 'border-amber-500 bg-amber-500 text-slate-950',
  severe: 'border-red-600 bg-red-600 text-white',
}

const STATUSES: readonly IssueStatus[] = ['ok', 'minor', 'severe']

export function StatusBadge({ status }: { status: IssueStatus | undefined }) {
  if (!status) {
    return (
      <span className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium text-slate-500 ring-1 ring-inset ring-slate-300">
        Not checked
      </span>
    )
  }
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${BADGE_STYLES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  )
}

function InspectionForm({
  partKey,
  issue,
}: {
  partKey: InspectionPartKey
  issue: InspectionIssue | undefined
}) {
  const def = PART_DEFS[partKey]
  const activeLocation = useInspectionStore((s) => s.activeLocation)
  const selectPart = useInspectionStore((s) => s.selectPart)
  const setIssueStatus = useInspectionStore((s) => s.setIssueStatus)
  const setIssueNote = useInspectionStore((s) => s.setIssueNote)
  const clearIssue = useInspectionStore((s) => s.clearIssue)
  const closeForm = useInspectionStore((s) => s.closeForm)
  const readOnly = useInspectionStore((s) => s.readOnly)
  const noteId = `note-${partKey}`

  return (
    <div className="space-y-3 border-t border-sky-200 bg-sky-50/60 px-3 py-3">
      {def.locations ? (
        <fieldset>
          <legend className="mb-1.5 text-xs font-medium text-slate-600">
            Where on the vehicle
          </legend>
          <div className="flex flex-wrap gap-1.5">
            {def.locations.map((location) => {
              const selected = activeLocation === location.node
              return (
                <button
                  key={location.node}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => selectPart(partKey, location.node)}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${
                    selected
                      ? 'border-sky-600 bg-sky-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
                  }`}
                >
                  {location.label}
                </button>
              )
            })}
          </div>
        </fieldset>
      ) : null}

      <fieldset>
        <legend className="mb-1.5 text-xs font-medium text-slate-600">Condition</legend>
        <div className="grid grid-cols-3 gap-1.5">
          {STATUSES.map((status) => {
            const selected = issue?.status === status
            return (
              <button
                key={status}
                type="button"
                aria-pressed={selected}
                disabled={readOnly}
                onClick={() => setIssueStatus(partKey, status)}
                className={`rounded-md border px-2 py-2 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${
                  selected
                    ? STATUS_BUTTON_ACTIVE[status]
                    : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400'
                }`}
              >
                {STATUS_LABELS[status]}
              </button>
            )
          })}
        </div>
      </fieldset>

      <div>
        <label htmlFor={noteId} className="mb-1.5 block text-xs font-medium text-slate-600">
          Technician notes
        </label>
        <textarea
          id={noteId}
          rows={3}
          value={issue?.note ?? ''}
          disabled={!issue || readOnly}
          onChange={(event) => setIssueNote(partKey, event.target.value)}
          placeholder={
            issue ? 'e.g. 4 cm scratch, needs touch-up' : 'Choose a condition to add notes'
          }
          className="w-full resize-y rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-200 disabled:bg-slate-100"
        />
      </div>

      <div className="flex items-center justify-between">
        <button
          type="button"
          disabled={!issue || readOnly}
          onClick={() => clearIssue(partKey)}
          className="text-xs font-medium text-slate-600 underline-offset-2 hover:underline disabled:text-slate-400 disabled:no-underline"
        >
          Clear result
        </button>
        <button
          type="button"
          onClick={closeForm}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200/70"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
          Close
        </button>
      </div>
    </div>
  )
}

function ChecklistItem({ partKey, index }: { partKey: InspectionPartKey; index: number }) {
  const def = PART_DEFS[partKey]
  const issue = useInspectionStore((s) => s.issues[partKey])
  const active = useInspectionStore((s) => s.activeKey === partKey)
  const selectPart = useInspectionStore((s) => s.selectPart)
  const closeForm = useInspectionStore((s) => s.closeForm)
  const label = useInspectionStore((s) => s.labels[partKey]) ?? def.label
  const itemRef = useRef<HTMLLIElement>(null)

  // A part picked on the 3D car may be off-screen in the list.
  useEffect(() => {
    if (active) itemRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [active])

  return (
    <li
      ref={itemRef}
      className={`overflow-hidden rounded-lg border bg-white transition-colors ${
        active ? 'border-sky-500 ring-1 ring-sky-500' : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      <button
        type="button"
        aria-expanded={active}
        onClick={() => (active ? closeForm() : selectPart(partKey))}
        className="flex w-full items-center gap-3 px-3 py-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-500"
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold tabular-nums text-slate-600">
          {index}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium leading-snug text-slate-900">{label}</span>
          <span className="block truncate text-xs text-slate-500">{def.hint}</span>
        </span>
        <StatusBadge status={issue?.status} />
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${active ? 'rotate-180' : ''}`}
          aria-hidden
        />
      </button>
      {active ? <InspectionForm partKey={partKey} issue={issue} /> : null}
    </li>
  )
}

/**
 * Grouped checklist (8 exterior, 6 interior, 7 hybrid engine). Selecting an
 * item opens the required assembly on the 3D car, flies the camera to the part
 * and expands the inspection form; picking a part in 3D expands the same form.
 */
export default function ChecklistSidebar({ className = '' }: { className?: string }) {
  const isHybrid = useInspectionStore((s) => s.isHybrid)
  const issues = useInspectionStore((s) => s.issues)
  const keys = visibleKeys(isHybrid)
  const checked = keys.filter((key) => issues[key]).length
  const categories = CATEGORY_ORDER.filter((category) => category !== 'engine' || isHybrid)

  return (
    <aside
      className={`flex min-h-0 flex-col rounded-xl border border-slate-200 bg-slate-50 ${className}`}
    >
      <header className="border-b border-slate-200 px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">Inspection checklist</h2>
          <p className="text-sm tabular-nums text-slate-600">
            {checked} of {keys.length} checked
          </p>
        </div>
        <div
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200"
          role="progressbar"
          aria-label="Checklist progress"
          aria-valuemin={0}
          aria-valuemax={keys.length}
          aria-valuenow={checked}
        >
          <div
            className="h-full rounded-full bg-sky-500 transition-all"
            style={{ width: `${(checked / keys.length) * 100}%` }}
          />
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {categories.map((category) => {
          const categoryKeys = KEYS_BY_CATEGORY[category]
          return (
            <section key={category} aria-labelledby={`checklist-${category}`}>
              <h3
                id={`checklist-${category}`}
                className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500"
              >
                {CATEGORY_LABELS[category]} ({categoryKeys.length})
              </h3>
              <ul className="space-y-1.5">
                {categoryKeys.map((key, i) => (
                  <ChecklistItem key={key} partKey={key} index={i + 1} />
                ))}
              </ul>
            </section>
          )
        })}
      </div>
    </aside>
  )
}
