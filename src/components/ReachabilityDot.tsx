import { describeReachability, probeOrigin, probeOriginKey, useOriginReachability } from '../lib/reachability'

type Props = {
  url: string
  overlay?: boolean
}

export function ReachabilityDot({ url, overlay = false }: Props) {
  const entry = useOriginReachability(url)
  const origin = probeOriginKey(url)
  const state = entry?.state ?? 'checking'

  const colorClass =
    state === 'online'
      ? 'bg-emerald-500'
      : state === 'offline'
        ? 'bg-neutral-400 dark:bg-neutral-500'
        : 'bg-amber-400 animate-pulse'

  const title = describeReachability(entry)

  return (
    <button
      type="button"
      data-testid="reachability-dot"
      data-status={state}
      title={title}
      aria-label={title}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (origin) void probeOrigin(origin, true)
      }}
      onPointerDown={(e) => e.stopPropagation()}
      className={`h-2 w-2 rounded-full cursor-pointer transition-transform hover:scale-125 ${colorClass} ${
        overlay
          ? 'absolute -bottom-0.5 -right-0.5 ring-1 ring-white dark:ring-neutral-900'
          : 'shrink-0'
      }`}
    />
  )
}
