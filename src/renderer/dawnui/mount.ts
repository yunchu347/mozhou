import { dawn, pruneDeadTicks, release, releaseOwner, retain, SHARED_ENGINE_SETS, withOwner, type DawnSet } from './runtime'

export interface DawnMountOptions {
  /** Adds the `z-inner` class, which is what sets 06/07 check before accepting pointer and keyboard input. */
  interactive?: boolean
  /** Groups the timers this instance creates; defaults to a unique id. */
  owner?: string
}

export interface DawnMount {
  node: HTMLElement
  owner: string
  failed: unknown
  dispose(): void
}

let sequence = 0

/** Build one DawnUI component into `host` and return a handle that tears it down again. */
export function mountDawn(set: DawnSet, index: number, host: HTMLElement, options: DawnMountOptions = {}): DawnMount {
  const owner = options.owner ?? `dawn:${set.id}:${index}:${++sequence}`
  const root = document.createElement('div')
  root.className = options.interactive ? 'dz-root z-inner' : 'dz-root'
  const stage = document.createElement('div')
  stage.className = 'stage'
  root.appendChild(stage)
  host.appendChild(root)

  const item = set.items[index]
  const tickStart = dawn.ticks.length
  let failed: unknown = null

  withOwner(owner, () => {
    dawn.UIM.building = set.id
    try {
      item.build(stage)
    } catch (error) {
      failed = error
    } finally {
      dawn.UIM.building = null
    }
  })

  for (let i = tickStart; i < dawn.ticks.length; i += 1) dawn.ticks[i].owner = owner
  retain(set.id)

  return {
    node: root,
    owner,
    failed,
    dispose() {
      release(set.id)
      if (!SHARED_ENGINE_SETS.has(set.id)) {
        for (let i = tickStart; i < dawn.ticks.length; i += 1) {
          if (dawn.ticks[i].owner === owner) dawn.ticks[i].dead = true
        }
        pruneDeadTicks()
      }
      releaseOwner(owner)
      root.remove()
    },
  }
}

export function findSet(setId: string): DawnSet | undefined {
  return dawn.UIM.sets.find((set) => set.id === setId)
}
