import { DawnSlot } from '../dawnui'

/** A DawnUI component used as ambient motion for a loading or empty state. */
export function DawnState({
  setId,
  index,
  cacheKey,
  label,
  zoom = 1
}: {
  setId: string
  index: number
  cacheKey: string
  label?: string
  zoom?: number
}): JSX.Element {
  return (
    <div className="dawn-state">
      <DawnSlot setId={setId} index={index} cacheKey={cacheKey} className="dz-tile-stage dawn-state-stage" zoom={zoom} />
      {label ? <div className="dawn-state-label">{label}</div> : null}
    </div>
  )
}
