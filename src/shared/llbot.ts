export type LlbotState = 'not-installed' | 'stopped' | 'starting' | 'running' | 'online' | 'error'

export interface LlbotStatus {
  state: LlbotState
  installed: boolean
  running: boolean
  online: boolean
  autoStart: boolean
  executable?: string
  webUiUrl: string
  message: string
  lastCheckedAt: string
}
