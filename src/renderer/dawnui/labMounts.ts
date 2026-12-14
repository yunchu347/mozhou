/* MotionLab mount pool.

   The library has 180 live components. Keeping every visited tile mounted makes the page pay for
   animation work that is nowhere on screen, so the page mounts only the tiles near the viewport
   (hysteresis is handled by two IntersectionObservers in MotionLabPage) and this pool caps how many
   of those can be live at once. Requests beyond the cap wait in a queue ordered by distance to the
   viewport and are pumped as soon as a slot is released. */
import { mountDawn, type DawnMount } from './mount'
import type { DawnSet } from './runtime'

export const MAX_LAB_MOUNTS = 14

export interface LabMountRequest {
  key: string
  host: HTMLElement
  set: DawnSet
  index: number
  interactive?: boolean
  owner: string
}

interface LabMountEntry extends LabMountRequest {
  visible: boolean
  mounted: DawnMount | null
  onFailed?: (error: unknown) => void
}

const entries = new Map<string, LabMountEntry>()
let pumping = false

function distanceToViewport(host: HTMLElement): number {
  const rect = host.getBoundingClientRect()
  const viewport = window.innerHeight || 0
  if (rect.bottom < 0) return -rect.bottom
  if (rect.top > viewport) return rect.top - viewport
  return 0
}

function mountedCount(): number {
  let total = 0
  for (const entry of entries.values()) if (entry.mounted) total += 1
  return total
}

function pump(): void {
  if (pumping) return
  pumping = true
  try {
    while (mountedCount() < MAX_LAB_MOUNTS) {
      let next: LabMountEntry | null = null
      let best = Number.POSITIVE_INFINITY
      for (const entry of entries.values()) {
        if (!entry.visible || entry.mounted || !entry.host.isConnected) continue
        const distance = distanceToViewport(entry.host)
        if (distance < best) {
          best = distance
          next = entry
        }
      }
      if (!next) break
      const entry = next
      const mount = mountDawn(entry.set, entry.index, entry.host, {
        interactive: entry.interactive,
        owner: entry.owner
      })
      entry.mounted = mount
      if (mount.failed && entry.onFailed) {
        const failed = mount.failed
        queueMicrotask(() => entry.onFailed?.(failed))
      }
    }
  } finally {
    pumping = false
  }
}

/** Mark a tile as near the viewport and mount it when the pool has a free slot. */
export function acquireLabMount(request: LabMountRequest, onFailed?: (error: unknown) => void): void {
  const previous = entries.get(request.key)
  if (previous?.mounted) {
    previous.visible = true
    return
  }
  entries.set(request.key, { ...request, visible: true, mounted: null, onFailed })
  pump()
}

/** A tile left the hysteresis band: dispose its component immediately. */
export function releaseLabMount(key: string): void {
  const entry = entries.get(key)
  if (!entry) return
  entry.mounted?.dispose()
  entries.delete(key)
  pump()
}

/** Page teardown: dispose every live component and empty the queue. */
export function disposeAllLabMounts(): void {
  for (const entry of entries.values()) entry.mounted?.dispose()
  entries.clear()
}

export function labMountStats(): { mounted: number; queued: number } {
  let mounted = 0
  let queued = 0
  for (const entry of entries.values()) {
    if (entry.mounted) mounted += 1
    else if (entry.visible) queued += 1
  }
  return { mounted, queued }
}
