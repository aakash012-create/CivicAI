import { lazy, Suspense, useState } from 'react'
import { Camera, Crosshair, ImagePlus, LoaderCircle, MapPin, X } from 'lucide-react'
import { submitReport } from '../api'
import RenderErrorBoundary from './RenderErrorBoundary'
import {
  AUTO_DESTINATION,
  DEFAULT_DESTINATION_BY_CATEGORY,
  ISSUE_CATEGORIES,
  LOCATION_OPTIONAL_CATEGORIES,
  ROUTING_DESTINATIONS,
  PRIVATE_CATEGORIES,
} from '../types'
import type { Category, Report } from '../types'

const MapPanel = lazy(() => import('./MapPanel'))

interface ReportModalProps {
  token: string
  onClose: () => void
  onCreated: (report: Report) => void
}

export default function ReportModal({ token, onClose, onCreated }: ReportModalProps) {
  const [category, setCategory] = useState('Roads')
  const [routingDestination, setRoutingDestination] = useState(AUTO_DESTINATION)
  const [recipientName, setRecipientName] = useState('')
  const [description, setDescription] = useState('')
  const [address, setAddress] = useState('')
  const [pin, setPin] = useState<[number, number] | null>(null)
  const [manualLatitude, setManualLatitude] = useState('')
  const [manualLongitude, setManualLongitude] = useState('')
  const [locationEnabled, setLocationEnabled] = useState(true)
  const [isPrivate, setIsPrivate] = useState(false)
  const [image, setImage] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function updateManualLocation(latitude: string, longitude: string) {
    setManualLatitude(latitude)
    setManualLongitude(longitude)
    if (!latitude.trim() || !longitude.trim()) {
      setPin(null)
      return
    }
    const lat = Number(latitude)
    const lng = Number(longitude)
    setPin(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null)
  }

  function choosePin(point: [number, number]) {
    setPin(point)
    setManualLatitude(String(point[0]))
    setManualLongitude(String(point[1]))
  }

  function useGps() {
    setError('')
    if (!navigator.geolocation) {
      setError('Location is not available in this browser. You can drop a pin on the map.')
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => choosePin([position.coords.latitude, position.coords.longitude]),
      () => setError('Could not get your location. Allow location access or choose a map pin.'),
      { enableHighAccuracy: true, timeout: 10000 },
    )
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (locationEnabled && !pin) {
      setError('Add a location with GPS or a map pin before submitting.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const report = await submitReport(token, {
        description,
        category,
        latitude: locationEnabled ? pin?.[0] ?? null : null,
        longitude: locationEnabled ? pin?.[1] ?? null : null,
        address,
        routing_destination: routingDestination,
        recipient_name: recipientName,
        is_private: isPrivate || PRIVATE_CATEGORIES.includes(category as Category),
        image,
      })
      onCreated(report)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit the report.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-[#14251c]/55 p-3 backdrop-blur-sm sm:p-6" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="report-title">
        <div className="flex items-start justify-between border-b border-line px-5 py-4 sm:px-7">
          <div>
            <div className="text-xs font-bold uppercase tracking-[.16em] text-leaf">Make your neighborhood heard</div>
            <h2 id="report-title" className="mt-1 text-xl font-semibold tracking-tight text-ink">Report an issue</h2>
          </div>
          <button onClick={onClose} className="rounded-xl p-2 text-slate-500 transition hover:bg-slate-100" aria-label="Close report form"><X size={19} /></button>
        </div>
        <form onSubmit={handleSubmit} className="overflow-y-auto px-5 py-5 sm:px-7">
          <div className="grid gap-5 md:grid-cols-[1fr_1.05fr]">
            <div className="space-y-4">
              <label className="block text-sm font-semibold text-slate-700">
                Issue type
                <select value={category} onChange={(event) => {
                  const selected = event.target.value as Category
                  setCategory(selected)
                  setRoutingDestination(AUTO_DESTINATION)
                  setLocationEnabled(!LOCATION_OPTIONAL_CATEGORIES.includes(selected))
                  setIsPrivate(PRIVATE_CATEGORIES.includes(selected))
                  setPin(null)
                  setManualLatitude('')
                  setManualLongitude('')
                }} className="mt-2 block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-normal outline-none transition focus:border-leaf focus:ring-4 focus:ring-green-100">
                  {ISSUE_CATEGORIES.map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
              <div className="rounded-xl border border-green-100 bg-[#f5f8f2] p-3.5">
                <label className="block text-sm font-semibold text-slate-700">
                  Suggested receiving office
                  <select value={routingDestination} onChange={(event) => setRoutingDestination(event.target.value)} className="mt-2 block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-sm font-normal outline-none transition focus:border-leaf focus:ring-4 focus:ring-green-100">
                    <option value={AUTO_DESTINATION}>Automatic: {DEFAULT_DESTINATION_BY_CATEGORY[category as Category]}</option>
                    {ROUTING_DESTINATIONS.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                </label>
                <label className="mt-3 block text-xs font-medium text-slate-600">
                  Specific office, agency, or company <span className="font-normal text-slate-400">(optional)</span>
                  <input value={recipientName} onChange={(event) => setRecipientName(event.target.value)} maxLength={160} placeholder="For example, your internet provider" className="mt-1.5 block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-normal outline-none focus:border-leaf" />
                </label>
                <p className="mt-2 text-[11px] leading-5 text-slate-500">This records a suggested destination in CivicAI. It does not file the complaint with that office.</p>
              </div>
              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-white px-3.5 py-3 text-xs text-slate-600">
                <input type="checkbox" className="mt-0.5" checked={isPrivate || PRIVATE_CATEGORIES.includes(category as Category)} disabled={PRIVATE_CATEGORIES.includes(category as Category)} onChange={(event) => setIsPrivate(event.target.checked)} />
                <span><span className="font-semibold text-slate-700">Keep this report private</span><span className="mt-1 block leading-5">Only you and CivicAI staff can view it. This is automatic for sensitive issue types.</span></span>
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                What did you notice?
                <textarea required minLength={8} maxLength={3000} rows={5} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Describe what happened and any detail that could help the team find it..." className="mt-2 block w-full resize-y rounded-xl border border-slate-200 px-3.5 py-3 text-sm font-normal leading-6 outline-none transition placeholder:text-slate-400 focus:border-leaf focus:ring-4 focus:ring-green-100" />
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Address or service reference <span className="font-normal text-slate-400">(optional)</span>
                <input value={address} onChange={(event) => setAddress(event.target.value)} maxLength={255} placeholder="Street, service name, or office (no passwords/OTPs)" className="mt-2 block w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm font-normal outline-none transition placeholder:text-slate-400 focus:border-leaf focus:ring-4 focus:ring-green-100" />
              </label>
              <div>
                <div className="mb-2 text-sm font-semibold text-slate-700">Add a photo <span className="font-normal text-slate-400">(optional)</span></div>
                <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 transition hover:border-leaf hover:bg-green-50/60">
                  <span className="grid h-10 w-10 place-items-center rounded-lg bg-white text-leaf shadow-sm"><ImagePlus size={19} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-700">{image?.name || 'Choose a photo'}</span>
                    <span className="block text-xs text-slate-500">JPG, PNG or WebP · up to 8 MB</span>
                  </span>
                  <Camera size={18} className="text-slate-400" />
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => setImage(event.target.files?.[0] || null)} />
                </label>
                <p className="mt-2 text-xs leading-5 text-slate-500">When Gemini is configured, your report text and attached photo are sent to Google for AI triage. Do not include passwords, one-time codes, bank details, or urgent emergency information.</p>
              </div>
            </div>
            <div>
              {LOCATION_OPTIONAL_CATEGORIES.includes(category as Category) && <label className="mb-3 flex items-center gap-2 text-xs font-medium text-slate-600"><input type="checkbox" checked={locationEnabled} onChange={(event) => { setLocationEnabled(event.target.checked); setPin(null) }} />This issue has a physical location</label>}
              {locationEnabled ? <>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-slate-700">Where is it?</div>
                  <button type="button" onClick={useGps} className="inline-flex items-center gap-1.5 rounded-lg border border-green-200 bg-green-50 px-2.5 py-1.5 text-xs font-semibold text-leaf transition hover:bg-green-100"><Crosshair size={14} /> Use my location</button>
                </div>
                <RenderErrorBoundary context="location map" fallback={<div role="alert" className="grid min-h-[300px] place-items-center rounded-2xl border border-amber-200 bg-amber-50 p-5 sm:min-h-[350px]"><div className="w-full max-w-sm"><div className="text-sm font-semibold text-amber-900">The map could not load</div><p className="mt-1 text-xs leading-5 text-amber-800">Use GPS above or enter coordinates manually. The rest of the report form is still available.</p><div className="mt-3 grid grid-cols-2 gap-2"><label className="text-xs font-medium text-slate-600">Latitude<input type="number" min="-90" max="90" step="any" value={manualLatitude} onChange={(event) => updateManualLocation(event.target.value, manualLongitude)} className="mt-1 block w-full rounded-lg border border-amber-200 bg-white px-2.5 py-2 text-sm" /></label><label className="text-xs font-medium text-slate-600">Longitude<input type="number" min="-180" max="180" step="any" value={manualLongitude} onChange={(event) => updateManualLocation(manualLatitude, event.target.value)} className="mt-1 block w-full rounded-lg border border-amber-200 bg-white px-2.5 py-2 text-sm" /></label></div></div></div>}>
                  <Suspense fallback={<div className="grid h-[300px] place-items-center rounded-2xl border border-slate-200 bg-slate-50 text-sm text-slate-500 sm:h-[350px]"><LoaderCircle size={18} className="mr-2 animate-spin" />Loading the map…</div>}>
                    <MapPanel reports={[]} pickable selectedPin={pin} center={pin} zoom={pin ? 15 : undefined} onPick={choosePin} className="h-[300px] border border-slate-200 sm:h-[350px]" />
                  </Suspense>
                </RenderErrorBoundary>
                <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                  <MapPin size={14} className={pin ? 'text-leaf' : 'text-slate-400'} />
                  {pin ? `${pin[0].toFixed(5)}, ${pin[1].toFixed(5)}` : 'Choose a map pin or use GPS'}
                </div>
              </> : <div className="grid min-h-[180px] place-items-center rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-5 text-center text-sm text-slate-500">No map location needed. You can identify the service, department, or company instead.</div>}
            </div>
          </div>
          {error && <div role="alert" className="mt-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
          <div className="mt-5 flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-end">
            <button type="button" onClick={onClose} className="rounded-xl px-5 py-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-100">Cancel</button>
            <button disabled={busy} className="inline-flex items-center justify-center gap-2 rounded-xl bg-leaf px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#216544] disabled:cursor-wait disabled:opacity-70">
              {busy ? <LoaderCircle size={17} className="animate-spin" /> : <MapPin size={17} />}
              {busy ? 'Submitting…' : 'Submit report'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
