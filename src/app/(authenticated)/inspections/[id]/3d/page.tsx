import { redirect } from 'next/navigation'
import { PageHeader } from '@/components/page-header'
import { DviInspectionClient } from '@/features/dvi/Components/DviInspectionClient'
import { hasDviChecks } from '@/features/dvi/Lib/inspectionBridge'
import { getInspection } from '@/features/inspections/Actions/inspectionActions'
import { pageTitle } from '@/lib/page-title'

export function generateMetadata() {
  return pageTitle('inspectionDetails')
}

export default async function Inspection3dPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const result = await getInspection(id)

  if (!result.success || !result.data) redirect('/inspections')
  const inspection = result.data
  // A checklist with none of the parts the car knows has nothing to show here.
  if (!hasDviChecks(inspection.items)) redirect(`/inspections/${id}`)

  const { vehicle } = inspection
  return (
    <>
      <PageHeader />
      <div className="flex flex-1 flex-col gap-4 p-4 pt-0">
        <DviInspectionClient
          inspectionId={inspection.id}
          vehicleName={[vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ')}
          readOnly={inspection.status === 'completed'}
          items={inspection.items.map((item) => ({
            id: item.id,
            code: item.code,
            name: item.name,
            condition: item.condition,
            notes: item.notes,
          }))}
        />
      </div>
    </>
  )
}
