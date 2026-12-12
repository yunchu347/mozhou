export type EhallFieldKind =
  | 'text'
  | 'textarea'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'date'
  | 'number'
  | 'file'
  | 'unknown'

export interface EhallFieldOption {
  label: string
  value: string
}

export interface EhallFormField {
  key: string
  label: string
  kind: EhallFieldKind
  required: boolean
  options?: EhallFieldOption[]
  accept?: string
  placeholder?: string
  help?: string
}

export interface EhallFormSchema {
  serviceId: string
  title: string
  formUrl: string
  fields: EhallFormField[]
  submitLabel: string
  loadedAt: string
}

export interface EhallSubmitFile {
  name: string
  mime: string
  base64: string
}

export interface EhallSubmitPayload {
  serviceId: string
  serviceTitle: string
  formUrl: string
  values: Record<string, string | string[]>
  files: Record<string, EhallSubmitFile[]>
}

export type PortalSubmissionStatus = 'submitting' | 'success' | 'failed' | 'unknown'

export interface PortalSubmission {
  id: string
  serviceId: string
  serviceTitle: string
  status: PortalSubmissionStatus
  receiptId?: string
  message: string
  createdAt: string
  updatedAt: string
}

export interface EhallSubmitResult {
  ok: boolean
  message: string
  receiptId?: string
  submittedAt: string
  status: PortalSubmissionStatus
}
