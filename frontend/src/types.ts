export type Role = 'citizen' | 'admin' | 'worker'
export type ReportStatus = 'reported' | 'under_review' | 'in_progress' | 'resolved'
export const ISSUE_CATEGORIES = [
  'Roads',
  'Waste',
  'Street lighting',
  'Water',
  'Public safety',
  'Cybercrime / Online fraud',
  'Government services',
  'Health & medical',
  'Education',
  'Consumer & company complaints',
  'Telecom & internet',
  'Environment & pollution',
  'Housing & land',
  'Employment & labour',
  'Women & child safety',
  'Other',
] as const
export type Category = typeof ISSUE_CATEGORIES[number]

export const AUTO_DESTINATION = 'Automatic recommendation'
export const ROUTING_DESTINATIONS = [
  'Municipal / local government',
  'Public Works / roads department',
  'District Magistrate (DM) / district administration',
  'Minister / elected representative office',
  'Police station / police department',
  'Police cybercrime cell',
  'Health department / hospital grievance desk',
  'Education department / school authority',
  'Water / electricity / utility provider',
  'Company customer grievance office',
  'Consumer protection office',
  'Telecom provider / grievance office',
  'Environment / pollution control office',
  'Housing / land / revenue authority',
  'Labour department',
  'Women & child protection office',
  'Other office / not sure',
] as const

export const DEFAULT_DESTINATION_BY_CATEGORY: Record<Category, string> = {
  Roads: 'Public Works / roads department',
  Waste: 'Municipal / local government',
  'Street lighting': 'Municipal / local government',
  Water: 'Water / electricity / utility provider',
  'Public safety': 'Police station / police department',
  'Cybercrime / Online fraud': 'Police cybercrime cell',
  'Government services': 'District Magistrate (DM) / district administration',
  'Health & medical': 'Health department / hospital grievance desk',
  Education: 'Education department / school authority',
  'Consumer & company complaints': 'Company customer grievance office',
  'Telecom & internet': 'Telecom provider / grievance office',
  'Environment & pollution': 'Environment / pollution control office',
  'Housing & land': 'Housing / land / revenue authority',
  'Employment & labour': 'Labour department',
  'Women & child safety': 'Women & child protection office',
  Other: 'District Magistrate (DM) / district administration',
}

export const LOCATION_OPTIONAL_CATEGORIES: Category[] = [
  'Cybercrime / Online fraud',
  'Government services',
  'Health & medical',
  'Education',
  'Consumer & company complaints',
  'Telecom & internet',
  'Employment & labour',
  'Other',
]
export const PRIVATE_CATEGORIES: Category[] = [
  'Cybercrime / Online fraud',
  'Government services',
  'Health & medical',
  'Consumer & company complaints',
  'Employment & labour',
  'Women & child safety',
]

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
  latitude: number | null
  longitude: number | null
  address: string
  routing_destination: string
  recipient_name: string
  is_private: boolean
  image_url: string | null
  ai_summary: string
  ai_labels: string[]
  ai_provider: string
  is_duplicate: boolean
  duplicate_of_id: number | null
  upvote_count: number
  created_by_id: number
  reporter_name: string | null
  reporter_email: string | null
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
  by_destination: { label: string; value: number }[]
  last_seven_days: { label: string; value: number }[]
}

export interface AiStatus {
  gemini_enabled: boolean
  gemini_model: string
  yolo_enabled: boolean
  yolo_model_file: string | null
  fallback_enabled: boolean
}
