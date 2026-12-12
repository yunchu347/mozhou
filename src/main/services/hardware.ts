import { app } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import os from 'node:os'
import type { GpuDeviceInfo, HardwareInfo, NpuInfo, ResolvedCaptchaBackend } from '../../shared/hardware'

const execFileAsync = promisify(execFile)

interface ElectronGpuInfo {
  gpuDevice?: Array<{ vendorId?: number; deviceId?: number; deviceString?: string; driverVersion?: string }>
}

function vendorName(vendorId: number | undefined): string {
  if (vendorId === 0x10de) return 'NVIDIA'
  if (vendorId === 0x8086) return 'Intel'
  if (vendorId === 0x1002) return 'AMD'
  return ''
}

export class HardwareService {
  private cached: HardwareInfo | undefined

  static applyGpuSwitches(): void {
    app.commandLine.appendSwitch('enable-gpu-rasterization')
    app.commandLine.appendSwitch('enable-zero-copy')
    app.commandLine.appendSwitch('enable-accelerated-2d-canvas')
    app.commandLine.appendSwitch('enable-accelerated-video-decode')
    app.commandLine.appendSwitch('ignore-gpu-blocklist')
  }

  async detect(force = false): Promise<HardwareInfo> {
    if (!force && this.cached && Date.now() - Date.parse(this.cached.detectedAt) < 5 * 60_000) {
      return this.cached
    }
    const cpus = os.cpus()
    const cpuModel = cpus[0]?.model?.trim() ?? 'Unknown CPU'
    const logicalCores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : cpus.length
    const gpu = await this.detectGpu()
    const npu = await this.detectNpu()
    const captchaBackends = this.detectCaptchaBackends(npu.available, gpu.devices.length > 0)
    this.cached = {
      cpu: { model: cpuModel, logicalCores },
      gpu,
      npu,
      captchaBackends,
      detectedAt: new Date().toISOString()
    }
    return this.cached
  }

  private async detectGpu(): Promise<HardwareInfo['gpu']> {
    let devices: GpuDeviceInfo[] = []
    let featureStatus: Record<string, string> = {}
    try {
      const info = await app.getGPUInfo('complete') as ElectronGpuInfo
      devices = (info.gpuDevice ?? [])
        .map((device) => ({
          name: device.deviceString ?? 'GPU',
          vendor: vendorName(device.vendorId),
          vramMb: undefined
        }))
        .filter((device) => device.name)
      featureStatus = app.getGPUFeatureStatus() as unknown as Record<string, string>
    } catch {
      featureStatus = {}
    }

    try {
      const { stdout } = await execFileAsync('nvidia-smi', [
        '--query-gpu=name,memory.total',
        '--format=csv,noheader,nounits'
      ], { timeout: 2_500, windowsHide: true })
      const nvidia = stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => {
        const [name, memory] = line.split(',').map((part) => part.trim())
        return { name, vendor: 'NVIDIA', vramMb: Number(memory) || undefined }
      })
      if (nvidia.length) {
        devices = [
          ...devices.filter((device) => device.vendor !== 'NVIDIA'),
          ...nvidia
        ]
      }
    } catch {
      // NVIDIA tools are optional; Electron's GPU info remains authoritative.
    }

    const composition = featureStatus.gpu_compositing === 'enabled'
      ? 'enabled'
      : featureStatus.gpu_compositing
        ? 'software'
        : 'unknown'
    return { devices, composition, featureStatus }
  }

  private async detectNpu(): Promise<NpuInfo> {
    if (process.platform !== 'win32') return { name: '', available: false }
    try {
      const script = [
        'Get-PnpDevice -Class ComputeAccelerator -ErrorAction SilentlyContinue',
        '| Where-Object { $_.FriendlyName -match "AI Boost|NPU|Neural" -and $_.Status -eq "OK" }',
        '| Select-Object -First 1 FriendlyName,InstanceId | ConvertTo-Json -Compress'
      ].join(' ')
      const { stdout } = await execFileAsync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script
      ], { timeout: 5_000, windowsHide: true })
      if (!stdout.trim()) return { name: '', available: false }
      const parsed = JSON.parse(stdout.trim()) as { FriendlyName?: string; InstanceId?: string }
      return {
        name: parsed.FriendlyName ?? '',
        available: Boolean(parsed.FriendlyName),
        deviceId: parsed.InstanceId
      }
    } catch {
      return { name: '', available: false }
    }
  }

  private detectCaptchaBackends(npuAvailable: boolean, gpuAvailable: boolean): ResolvedCaptchaBackend[] {
    // The sidecar probes the provider at solve time and falls back to CPU; this
    // list is the capability order the machine can attempt.
    const backends: ResolvedCaptchaBackend[] = []
    if (npuAvailable) backends.push('npu')
    if (gpuAvailable) backends.push('gpu')
    backends.push('cpu')
    return backends
  }
}
