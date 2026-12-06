import { useEffect, useState } from 'react'
import { ExternalLink, MapPin, X } from 'lucide-react'
import { getReportImage } from '../api'
import type { Report, ReportStatus } from '../types'
import MapPanel from './MapPanel'

const statusOptions: { value: ReportStatus; label: string }[] = [
  { value: 'reported', label: 'Reported' },
  { value: 'under_review', label: 'Under review' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'resolved', label: 'Resolved' },
]

interface ReportDetailModalProps {
  report: Report
  token: string
  isStaff: boolean
  statusBusy: boolean
  onClose: () => void
  onStatusChange: (id: number, status: ReportStatus) => void
}

export default function ReportDetailModal({
  report,
  token,
  isStaff,
  statusBusy,
  onClose,
  onStatusChange,
}: ReportDetailModalProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [imageLoading, setImageLoading] = useState(Boolean(report.image_url))
  const [imageError, setImageError] = useState(false)
  useEffect(() => {
    let active = true
    let objectUrl: string | null = null
    if (!report.image_url) {
      setImageUrl(null)
      setImageLoading(false)
      return
    }
    setImageLoading(true)
    setImageError(false)
    getReportImage(token, report.id)
      .then((blob) => {
        const nextUrl = URL.createObjectURL(blob)
        if (active) {
          objectUrl = nextUrl
          setImageUrl(nextUrl)
        } else {
          URL.revokeObjectURL(nextUrl)
        }
      })
      .catch(() => { if (active) setImageError(true) })
      .finally(() => { if (active) setImageLoading(false) })
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [report.id, report.image_url, token])
  const hasLocation = report.latitude !== null && report.longitude !== null
  const mapUrl = hasLocation
    ? `https://www.openstreetmap.org/?mlat=${report.latitude}&mlon=${report.longitude}#map=18/${report.latitude}/${report.longitude}`
    : null

  return (
    <div
      className="fixed inset-0 z-[1250] flex items-center justify-center bg-[#14251c]/60 p-3 backdrop-blur-sm sm:p-6"
      role="presentation"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section
        className="flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`report-detail-title-${report.id}`}
      >
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4 sm:px-7">
          <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-[.16em] text-leaf">Report #{report.id} · {report.category}{report.is_private && <span className="rounded-full bg-[#f2eff8] px-2 py-1 text-[9px] tracking-normal text-[#78659c]">Private</span>}</div>
            <h2 id={`report-detail-title-${report.id}`} className="mt-1 truncate text-xl font-semibold tracking-tight text-ink">{report.title}</h2>
          </div>
          <button onClick={onClose} className="shrink-0 rounded-xl p-2 text-slate-500 transition hover:bg-slate-100" aria-label="Close report details"><X size={19} /></button>
        </header>

        <div className="overflow-y-auto px-5 py-5 sm:px-7">
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-5">
              <section>
                <h3 className="mb-2 text-sm font-semibold text-slate-700">Photo evidence</h3>
                {imageLoading ? <div className="grid min-h-40 place-items-center rounded-2xl border border-slate-200 bg-slate-50 px-4 text-sm text-slate-400">Loading photo…</div> : imageUrl ? (
                  <a href={imageUrl} target="_blank" rel="noreferrer" className="group relative block overflow-hidden rounded-2xl border border-slate-200 bg-slate-50">
                    <img src={imageUrl} alt={`Photo submitted for ${report.title}`} className="max-h-[380px] w-full object-contain" />
                    <span className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 opacity-0 shadow-sm transition group-hover:opacity-100 group-focus:opacity-100"><ExternalLink size={13} />Open full image</span>
                  </a>
                ) : imageError ? <div className="grid min-h-40 place-items-center rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-sm text-slate-400">Photo unavailable or you don’t have access.</div> : (
                  <div className="grid min-h-40 place-items-center rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-sm text-slate-400">No photo was attached to this report.</div>
                )}
              </section>

              <section className="rounded-2xl border border-line bg-[#fbfcfa] p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-slate-700">Report status</h3>
                  <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${report.status === 'resolved' ? 'bg-[#edf6ed] text-[#418153]' : 'bg-[#f3f3ed] text-[#70786c]'}`}>{statusOptions.find((option) => option.value === report.status)?.label}</span>
                </div>
                {isStaff ? (
                  <label className="mt-3 block text-xs font-medium text-slate-600">
                    Update status
                    <select
                      aria-label={`Update status for ${report.title}`}
                      disabled={statusBusy}
                      value={report.status}
                      onChange={(event) => onStatusChange(report.id, event.target.value as ReportStatus)}
                      className="mt-1.5 block w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-leaf disabled:opacity-60"
                    >
                      {statusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                    <span className="mt-2 block text-[11px] font-normal leading-5 text-slate-500">Set this to Resolved after reviewing the photo and location.</span>
                  </label>
                ) : (
                  <p className="mt-2 text-xs leading-5 text-slate-500">Staff update this status after reviewing the report.</p>
                )}
              </section>

              {isStaff && <section className="rounded-2xl border border-slate-200 bg-white p-4">
                <h3 className="text-sm font-semibold text-slate-700">Reporter details</h3>
                <p className="mt-2 text-sm text-slate-700">{report.reporter_name || 'Name unavailable'}</p>
                {report.reporter_email ? <a href={`mailto:${report.reporter_email}`} className="mt-1 inline-block text-xs font-medium text-leaf hover:underline">{report.reporter_email}</a> : <p className="mt-1 text-xs text-slate-500">Email unavailable</p>}
              </section>}

              <section className="rounded-2xl border border-green-100 bg-[#f5f8f2] p-4">
                <div className="flex items-start justify-between gap-3">
                  <div><h3 className="text-sm font-semibold text-slate-700">Suggested receiving office</h3><p className="mt-1 text-sm text-slate-700">{report.routing_destination}</p>{report.recipient_name && <p className="mt-1 text-xs text-slate-500">Specific office: {report.recipient_name}</p>}</div>
                  <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-leaf">In CivicAI</span>
                </div>
                <p className="mt-2 text-[11px] leading-5 text-slate-500">This is a routing suggestion recorded here. It has not been filed with an external office.</p>
              </section>
            </div>

            <div className="space-y-4">
              <section>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-slate-700">Reported location</h3>
                  {mapUrl && <a href={mapUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] font-semibold text-leaf hover:underline"><ExternalLink size={12} />Open map</a>}
                </div>
                {hasLocation ? <>
                  <MapPanel reports={[report]} center={[report.latitude!, report.longitude!]} zoom={16} className="h-[280px] border border-slate-200" />
                  <div className="mt-2 flex items-start gap-2 rounded-xl bg-[#f5f8f2] px-3 py-2.5 text-xs text-slate-600">
                    <MapPin size={15} className="mt-0.5 shrink-0 text-leaf" />
                    <span>{report.address || 'Address not provided'}<span className="mt-1 block font-mono text-[10px] text-slate-500">{report.latitude!.toFixed(6)}, {report.longitude!.toFixed(6)}</span></span>
                  </div>
                </> : <div className="grid min-h-32 place-items-center rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 text-center text-sm text-slate-500">No physical map location was provided for this report.</div>}
              </section>

              <section>
                <h3 className="mb-1.5 text-sm font-semibold text-slate-700">What was reported</h3>
                <p className="whitespace-pre-wrap text-sm leading-6 text-slate-600">{report.description}</p>
              </section>
              <section className="rounded-2xl border border-[#e5eadf] bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-slate-700">AI triage</h3><span className="rounded-full bg-[#f2f7ed] px-2.5 py-1 text-[10px] font-semibold text-leaf">{report.ai_provider}</span></div>
                <p className="mt-2 text-xs leading-5 text-slate-600">{report.ai_summary || 'No AI summary is available.'}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500"><span className="rounded-lg bg-[#fbf3e5] px-2 py-1 font-semibold text-[#a6752e]">P{6 - report.severity} suggested priority</span>{report.ai_labels.map((label) => <span key={label} className="rounded-lg bg-slate-100 px-2 py-1">{label}</span>)}</div>
                <p className="mt-2 text-[10px] leading-4 text-slate-400">Triage is advisory; staff should check the report and use their judgment.</p>
              </section>
            </div>
          </div>
        </div>

        <footer className="flex justify-end border-t border-line px-5 py-3 sm:px-7">
          <button onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100">Close</button>
        </footer>
      </section>
    </div>
  )
}
