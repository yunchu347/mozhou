export type CaptchaBackend = 'auto' | 'cpu' | 'cuda' | 'openvino'
export type ResolvedCaptchaBackend = 'npu' | 'gpu' | 'cpu'

export interface CpuInfo {
  model: string
  logicalCores: number
}

export interface GpuDeviceInfo {
  name: string
  vendor: string
  vramMb?: number
}

export interface GpuInfo {
  devices: GpuDeviceInfo[]
  composition: 'enabled' | 'software' | 'unknown'
  featureStatus: Record<string, string>
}

export interface NpuInfo {
  name: string
  available: boolean
  deviceId?: string
}

export interface HardwareInfo {
  cpu: CpuInfo
  gpu: GpuInfo
  npu: NpuInfo
  captchaBackends: ResolvedCaptchaBackend[]
  detectedAt: string
}

export interface WorkerStats {
  threads: number
  queued: number
  completed: number
  active: number
  peakActive?: number
  durationMs: number
  lastBatchMs?: number
  lastTask?: string
}
