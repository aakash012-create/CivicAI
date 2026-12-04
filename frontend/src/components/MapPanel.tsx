import { useEffect } from 'react'
import { CircleMarker, MapContainer, Popup, TileLayer, useMapEvents } from 'react-leaflet'
import { useMap } from 'react-leaflet'
import type { LatLngExpression } from 'leaflet'
import type { Report } from '../types'

const worldCenter: [number, number] = [20, 0]

interface MapPanelProps {
  reports: Report[]
  selectedPin?: [number, number] | null
  onPick?: (point: [number, number]) => void
  pickable?: boolean
  className?: string
  center?: [number, number] | null
  zoom?: number
}

function MapClickHandler({ enabled, onPick }: { enabled: boolean; onPick?: (point: [number, number]) => void }) {
  useMapEvents({
    click(event) {
      if (enabled && onPick) onPick([event.latlng.lat, event.latlng.lng])
    },
  })
  return null
}

function MapCenterHandler({ center, zoom }: { center: [number, number]; zoom?: number }) {
  const map = useMap()
  useEffect(() => {
    map.setView(center, zoom ?? map.getZoom(), { animate: false })
  }, [map, center[0], center[1], zoom])
  return null
}

function markerColor(severity: number) {
  if (severity >= 5) return '#df6854'
  if (severity >= 4) return '#e6a64d'
  return '#397b60'
}

export default function MapPanel({
  reports,
  selectedPin = null,
  onPick,
  pickable = false,
  className = '',
  center,
  zoom,
}: MapPanelProps) {
  const locatedReports = reports.filter((report) => report.latitude !== null && report.longitude !== null)
  const mapCenter: [number, number] = center ?? (locatedReports.length
    ? [locatedReports[0].latitude!, locatedReports[0].longitude!]
    : worldCenter)
  const mapZoom = zoom ?? (locatedReports.length ? 13 : 2)
  return (
    <div className={`relative overflow-hidden rounded-2xl ${className}`}>
      <MapContainer center={mapCenter as LatLngExpression} zoom={mapZoom} scrollWheelZoom={false} className="h-full min-h-[240px] w-full">
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <MapCenterHandler center={mapCenter} zoom={zoom} />
        <MapClickHandler enabled={pickable} onPick={onPick} />
        {locatedReports.map((report) => (
          <CircleMarker
            key={report.id}
            center={[report.latitude!, report.longitude!]}
            radius={report.severity >= 4 ? 8 : 6}
            pathOptions={{ color: '#fff', weight: 2, fillColor: markerColor(report.severity), fillOpacity: 0.95 }}
          >
            <Popup>
              <div className="min-w-40 font-sans">
                <strong className="text-sm">{report.title}</strong>
                <div className="mt-1 text-xs text-slate-500">{report.address || report.category}</div>
                <div className="mt-1 text-xs capitalize text-slate-600">{report.status.replace('_', ' ')}</div>
              </div>
            </Popup>
          </CircleMarker>
        ))}
        {selectedPin && (
          <CircleMarker
            center={selectedPin}
            radius={10}
            pathOptions={{ color: '#fff', weight: 3, fillColor: '#287a54', fillOpacity: 1 }}
          >
            <Popup>Selected report location</Popup>
          </CircleMarker>
        )}
      </MapContainer>
      {pickable && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-[500] rounded-lg border border-white/80 bg-white/95 px-3 py-2 text-xs font-medium text-slate-700 shadow-sm">
          Click the map to drop a pin
        </div>
      )}
    </div>
  )
}
