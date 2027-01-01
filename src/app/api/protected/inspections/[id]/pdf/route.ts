import { NextResponse } from 'next/server'
import { renderToBuffer } from '@react-pdf/renderer'
import { pdfFontsReady } from '@/features/vehicles/Components/invoice-pdf/fonts'
import { resolveDocumentLocale } from '@/i18n/locale-from-request'
import { getAuthContext } from '@/lib/get-auth-context'
import { inspectionCustomer } from '@/features/inspections/Lib/inspectionOwner.server'
import { db } from '@/lib/db'
import { printTimeZone } from '@/lib/timezone'
import { InspectionPDF } from '@/features/inspections/Components/InspectionPDF'
import React from 'react'
import { readFile } from 'fs/promises'
import { resolveUploadPath } from '@/lib/resolve-upload-path'
import {
  loadInspectionOverviewPhotos,
  loadInspectionPhotos,
} from '@/features/inspections/Lib/inspectionPhotos'
import {
  appendCertificateDocuments,
  certificateDocuments,
} from '@/features/inspections/Lib/certificateDocuments'
import { inspectionPrintLabels } from '@/features/inspections/Lib/inspectionLabels'
import { getFeatures } from '@/lib/features'
import { printableLogo } from '@/lib/pdf-image.server'
import { getTorqvoiceLogoDataUri } from '@/lib/torqvoice-branding'
import { buildCertificatePdfBuffer } from '@/features/inspections/Pdf/buildCertificatePdfBuffer'
import { gateTypeKey, typeKeyEnabledIn } from '@/features/vehicles/Lib/typeKeySetting'
import { fleetNumberEnabledIn, gateFleetNumber } from '@/features/vehicles/Lib/fleetNumberSetting'
import { vehicleName as vehicleNameOf } from '@/lib/vehicle-name'
import { contentDisposition } from '@/lib/content-disposition'
import { conditionMapLabelsFor } from '@/features/condition-map/Lib/loadMarks.server'
import { PdiReportPDF } from '@/features/dvi/Components/PdiReportPDF'
import { hasDviChecks } from '@/features/dvi/Lib/inspectionBridge'
import { pdiReportNumber, readPdiReportConfig } from '@/features/dvi/Lib/pdiReportSettings'
import { dviViewsForPrint } from '@/features/dvi/Lib/viewsForPrint'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await getAuthContext()
    if (!ctx) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Load the PDF translations in the workshop's language
    const locale = await resolveDocumentLocale(ctx.organizationId)
    let pdfMessages: Record<string, Record<string, string>>
    try {
      pdfMessages = (await import(`../../../../../../../messages/${locale}/pdf.json`)).default
    } catch {
      pdfMessages = (await import(`../../../../../../../messages/en/pdf.json`)).default
    }

    const { id } = await params

    // A workshop that has designed its certificate prints from the design
    // (frozen onto the inspection when it was completed); the rest print the
    // built-in sheet below, unchanged.
    const designed = await buildCertificatePdfBuffer({
      inspectionId: id,
      organizationId: ctx.organizationId,
      locale,
      audience: 'workshop',
    })
    if (designed) {
      return new NextResponse(designed.body, {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': contentDisposition('attachment', designed.fileName),
        },
      })
    }

    const [inspection, settings, org] = await Promise.all([
      db.inspection.findFirst({
        where: { id, organizationId: ctx.organizationId },
        include: {
          vehicle: {
            select: {
              make: true,
              model: true,
              year: true,
              vin: true,
              hsn: true,
              tsn: true,
              licensePlate: true,
              // Chooses the drawing for the page of vehicle views.
              bodyType: true,
              // Printed on the pre-delivery report.
              color: true,
              // Taken away again below for a workshop that has the field off.
              fleetNumber: true,
              mileage: true,
              customer: { select: { name: true, email: true, phone: true } },
            },
          },
          template: { select: { name: true, severityScale: true, country: true } },
          items: { orderBy: { sortOrder: 'asc' } },
          // What the workshop chose to show of the files on the inspection itself.
          attachments: { where: { includeInReport: true }, orderBy: { createdAt: 'asc' } },
        },
      }),
      db.appSetting.findMany({ where: { organizationId: ctx.organizationId } }),
      db.organization.findUnique({
        where: { id: ctx.organizationId },
        select: { name: true },
      }),
    ])

    if (!inspection) {
      return NextResponse.json({ error: 'Inspection not found' }, { status: 404 })
    }
    inspection.vehicle.customer = await inspectionCustomer(
      ctx.organizationId,
      inspection,
      inspection.vehicle.customer,
      { name: true, email: true, phone: true }
    )

    const settingsMap: Record<string, string> = {}
    for (const s of settings) settingsMap[s.key] = s.value

    // Marine workshops get the vessel wording.
    const labels = inspectionPrintLabels(pdfMessages, settingsMap)

    let logoDataUri: string | undefined
    const logoPath = settingsMap['workshop.logo']
    if (logoPath) {
      try {
        const fullPath = resolveUploadPath(logoPath)
        const logoBuffer = await readFile(fullPath)
        const ext = logoPath.split('.').pop()?.toLowerCase() || 'png'
        const mimeMap: Record<string, string> = {
          png: 'image/png',
          jpg: 'image/jpeg',
          jpeg: 'image/jpeg',
          webp: 'image/webp',
          svg: 'image/svg+xml',
        }
        const mime = mimeMap[ext] || 'image/png'
        logoDataUri = `data:${mime};base64,${logoBuffer.toString('base64')}`
      } catch {
        // Skip
      }
    }

    const features = await getFeatures(ctx.organizationId)
    let torqvoiceLogoDataUri: string | undefined
    if (!features.brandingRemoved) {
      torqvoiceLogoDataUri = await getTorqvoiceLogoDataUri()
    }

    const template = {
      primaryColor: settingsMap['invoice.primaryColor'] || '#d97706',
      fontFamily: settingsMap['invoice.fontFamily'] || 'Helvetica',
      showLogo: settingsMap['invoice.showLogo'] !== 'false',
      showCompanyName: settingsMap['invoice.showCompanyName'] !== 'false',
      headerStyle: settingsMap['invoice.headerStyle'] || 'standard',
    }

    // Photos are an enhancement; the certificate is the document. Anything that
    // goes wrong embedding them is logged and dropped rather than allowed to
    // fail a download of a report the workshop has already issued.
    let photos: Awaited<ReturnType<typeof loadInspectionPhotos>>['photos'] = {}
    let photosOmitted = 0
    try {
      ;({ photos, omitted: photosOmitted } = await loadInspectionPhotos(inspection.items))
    } catch (error) {
      console.error('[Inspection PDF] Photo embedding failed, rendering without photos:', error)
    }

    let overviewPhotos: Awaited<ReturnType<typeof loadInspectionOverviewPhotos>>['photos'] = []
    try {
      const overview = await loadInspectionOverviewPhotos(inspection.attachments)
      overviewPhotos = overview.photos
      photosOmitted += overview.omitted
    } catch (error) {
      console.error(
        '[Inspection PDF] Overview photo embedding failed, rendering without them:',
        error
      )
    }
    const documents = certificateDocuments(inspection.attachments)

    // The views are an enhancement too: a report without them is still the report.
    let vehicleViews: ReturnType<typeof dviViewsForPrint> = null
    if (hasDviChecks(inspection.items)) {
      try {
        vehicleViews = dviViewsForPrint({
          items: inspection.items,
          bodyType: inspection.vehicle.bodyType,
          labels: await conditionMapLabelsFor(ctx.organizationId, locale),
          // A4 less the page's margins.
          width: 515,
        })
      } catch (error) {
        console.error('[Inspection PDF] Vehicle views failed, rendering without them:', error)
      }
    }

    // A pre-delivery inspection has a report of its own: the form a buyer is
    // handed with the keys, not the general certificate.
    const isPdi = hasDviChecks(inspection.items)
    const pdiConfig = readPdiReportConfig(settingsMap)
    const Report = isPdi ? PdiReportPDF : InspectionPDF
    const element = React.createElement(Report as React.ComponentType<Record<string, unknown>>, {
      data: {
        ...inspection,
        // The type key and the fleet number each only for a workshop that uses it.
        vehicle: gateFleetNumber(
          gateTypeKey(inspection.vehicle, typeKeyEnabledIn(settingsMap)),
          fleetNumberEnabledIn(settingsMap, features)
        ),
      },
      workshop: {
        name: org?.name || '',
        address: settingsMap['workshop.address'] || '',
        phone: settingsMap['workshop.phone'] || '',
        email: settingsMap['workshop.email'] || '',
      },
      logoDataUri: await printableLogo(logoDataUri),
      torqvoiceLogoDataUri,
      dateFormat: settingsMap['workshop.dateFormat'] || undefined,
      timezone: printTimeZone(settingsMap),
      locale,
      template,
      labels,
      photos,
      photosOmitted,
      overviewPhotos,
      attachedDocuments: documents.map((document) => document.fileName),
      vehicleViews,
      // Read by the pre-delivery report only.
      config: pdiConfig,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    }) as any
    await pdfFontsReady()
    const buffer = await renderToBuffer(element)
    // The signed forms follow the certificate as pages of their own.
    const body = await appendCertificateDocuments(buffer, documents)

    const vehicleName = vehicleNameOf(inspection.vehicle, '-')
    const fileName = isPdi
      ? `${pdiReportNumber(inspection, pdiConfig)}-${vehicleName}.pdf`
      : `Inspection-${vehicleName}.pdf`

    return new NextResponse(body, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': contentDisposition('attachment', fileName),
      },
    })
  } catch (error) {
    console.error('[Inspection PDF] Error:', error)
    return NextResponse.json({ error: 'Failed to generate PDF' }, { status: 500 })
  }
}
