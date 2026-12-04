import React from 'react'
import ReactDOM from 'react-dom/client'
import 'leaflet/dist/leaflet.css'
import './index.css'
import App from './App'

const chunkReloadMarker = '_civicai_reload'
const currentUrl = new URL(window.location.href)
if (currentUrl.searchParams.has(chunkReloadMarker)) {
  window.setTimeout(() => {
    const cleanedUrl = new URL(window.location.href)
    cleanedUrl.searchParams.delete(chunkReloadMarker)
    window.history.replaceState(window.history.state, '', cleanedUrl)
  }, 30_000)
}

window.addEventListener('vite:preloadError', (event) => {
  const url = new URL(window.location.href)
  if (url.searchParams.has(chunkReloadMarker)) return

  event.preventDefault()
  url.searchParams.set(chunkReloadMarker, String(Date.now()))
  window.location.replace(url.toString())
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
