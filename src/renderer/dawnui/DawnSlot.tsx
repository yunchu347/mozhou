import { useEffect, useRef } from 'react'
import { findSet, mountDawn, type DawnMount } from './mount'
import { startClock } from './runtime'

interface DawnSlotProps {
  setId: string
  index: number
  /** Adds the `z-inner` class so sets 06/07 accept pointer and keyboard input. */
  interactive?: boolean
  /** Instances are cached under this key and reused, so a remount never rebuilds the component. */
  cacheKey?: string
  /** Tear the instance down on unmount instead of keeping it for the next mount. */
  disposeOnUnmount?: boolean
  className?: string
  zoom?: number
}

const cache = new Map<string, DawnMount>()

/** Host one DawnUI component inside a React tree. */
export function DawnSlot({
  setId,
  index,
  interactive = false,
  cacheKey,
  disposeOnUnmount = false,
  className,
  zoom
}: DawnSlotProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const key = cacheKey ?? `${setId}:${index}:${interactive ? 'i' : 'p'}`

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    startClock()
    let mount = cache.get(key)
    if (!mount) {
      const set = findSet(setId)
      if (!set || !set.items[index]) return
      mount = mountDawn(set, index, host, { interactive, owner: `slot:${key}` })
      cache.set(key, mount)
    } else {
      host.appendChild(mount.node)
    }
    const current = mount
    return () => {
      current.node.remove()
      if (disposeOnUnmount) {
        current.dispose()
        cache.delete(key)
      }
    }
  }, [key, setId, index, interactive, disposeOnUnmount])

  return (
    <div
      ref={hostRef}
      className={className ?? 'dz-tile-stage'}
      style={zoom === undefined ? undefined : ({ '--dz-zoom': String(zoom) } as React.CSSProperties)}
    />
  )
}

/** Release every cached slot; used when the whole library page goes away. */
export function disposeAllSlots(): void {
  for (const mount of cache.values()) mount.dispose()
  cache.clear()
}
