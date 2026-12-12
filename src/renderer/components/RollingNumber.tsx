import { useEffect, useRef } from 'react'

/**
 * A number that rolls to its new value instead of hard-cutting. Each change
 * stacks the new digits over the old ones and slides the old row up, the way
 * an odometer turns. Honours the "reduce motion" setting by snapping.
 */
export function RollingNumber({
  value,
  className,
  format
}: {
  value: number
  className?: string
  format?: (value: number) => string
}) {
  const previous = useRef(value)
  const prevText = format ? format(previous.current) : String(previous.current)
  const nextText = format ? format(value) : String(value)
  const changed = prevText !== nextText
  useEffect(() => {
    previous.current = value
  }, [value])

  if (!changed) {
    return <span className={`roll-num ${className ?? ''}`}>{nextText}</span>
  }

  return (
    <span className={`roll-num rolling ${className ?? ''}`} aria-label={nextText}>
      <span className="roll-out" aria-hidden="true">{prevText}</span>
      <span className="roll-in" aria-hidden="true">{nextText}</span>
    </span>
  )
}
