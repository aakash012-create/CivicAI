export type Role = 'citizen' | 'admin' | 'worker'
export type ReportStatus = 'reported' | 'under_review' | 'in_progress' | 'resolved'
export type Category = 'Roads' | 'Waste' | 'Street lighting' | 'Water' | 'Public safety' | 'Other'

export interface User {
  id: number
  name: string
  email: string
  role: Role
}

export interface Report {
  id: number
  title: string
  description: string
  category: Category
  status: ReportStatus
  severity: number
  latitude: number
  longitude: number
  address: string
  image_url: string | null
  ai_summary: string
  ai_labels: string[]
  ai_provider: string
  is_duplicate: boolean
  duplicate_of_id: number | null
  upvote_count: number
  created_by_id: number
  assigned_worker_id: number | null
  created_at: string
  updated_at: string
  resolved_at: string | null
}

export interface Analytics {
  total_reports: number
  open_reports: number
  resolved_reports: number
  resolution_rate: number
  average_resolution_hours: number | null
  by_category: { label: string; value: number }[]
  last_seven_days: { label: string; value: number }[]
}

export interface AiStatus {
  gemini_enabled: boolean
  gemini_model: string
  yolo_enabled: boolean
  yolo_model_file: string | null
  fallback_enabled: boolean
}
