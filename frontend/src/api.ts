import type { Analytics, AiStatus, Report, ReportStatus, User } from './types'

const API_ROOT = import.meta.env.VITE_API_URL || '/api'

export function assetUrl(path: string) {
  if (/^https?:\/\//i.test(path) || !API_ROOT.startsWith('http')) return path
  return new URL(path, API_ROOT).toString()
}

async function request<T>(path: string, token?: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_ROOT}${path}`, { ...init, headers })
  if (!response.ok) {
    const detail = await response.json().catch(() => null)
    throw new Error(detail?.detail || `Request failed (${response.status})`)
  }
  return response.json() as Promise<T>
}

export async function login(email: string, password: string) {
  return request<{ access_token: string; user: User }>('/auth/login', undefined, {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export async function registerCitizen(fields: { name: string; email: string; password: string }) {
  return request<{ message: string; expires_in_seconds: number }>('/auth/register', undefined, {
    method: 'POST',
    body: JSON.stringify(fields),
  })
}

export async function verifyCitizenRegistration(email: string, code: string) {
  return request<{ access_token: string; user: User }>('/auth/register/verify', undefined, {
    method: 'POST',
    body: JSON.stringify({ email, code }),
  })
}

export const changePassword = (token: string, current_password: string, new_password: string) =>
  request<{ message: string }>('/auth/change-password', token, {
    method: 'POST',
    body: JSON.stringify({ current_password, new_password }),
  })

export const getMe = (token: string) => request<User>('/auth/me', token)
export const getReports = (token: string, search = '', status = '') => {
  const query = new URLSearchParams()
  if (search.trim()) query.set('search', search.trim())
  if (status) query.set('status', status)
  return request<Report[]>(`/reports?${query.toString()}`, token)
}
export async function getReportImage(token: string, reportId: number): Promise<Blob> {
  const response = await fetch(`${API_ROOT}/reports/${reportId}/image`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!response.ok) throw new Error(`Could not load report photo (${response.status})`)
  return response.blob()
}
export const getAnalytics = (token: string) => request<Analytics>('/analytics', token)
export const getAiStatus = (token: string) => request<AiStatus>('/ai/status', token)
export const getWorkers = (token: string) => request<User[]>('/admin/workers', token)

export async function createWorker(token: string, fields: { name: string; email: string; password: string }) {
  return request<User>('/admin/workers', token, {
    method: 'POST',
    body: JSON.stringify(fields),
  })
}

export async function submitReport(token: string, fields: {
  description: string
  category: string
  latitude: number | null
  longitude: number | null
  address: string
  routing_destination: string
  recipient_name: string
  is_private: boolean
  image?: File | null
}) {
  const form = new FormData()
  form.set('description', fields.description)
  form.set('category', fields.category)
  if (fields.latitude !== null && fields.longitude !== null) {
    form.set('latitude', String(fields.latitude))
    form.set('longitude', String(fields.longitude))
  }
  form.set('address', fields.address)
  form.set('routing_destination', fields.routing_destination)
  form.set('recipient_name', fields.recipient_name)
  form.set('is_private', String(fields.is_private))
  if (fields.image) form.set('image', fields.image)
  return request<Report>('/reports', token, { method: 'POST', body: form })
}

export const updateStatus = (token: string, id: number, status: ReportStatus) =>
  request<Report>(`/reports/${id}/status`, token, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
