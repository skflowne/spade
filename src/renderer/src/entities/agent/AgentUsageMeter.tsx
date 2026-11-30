import type { AgentUsage } from '@shared/agents'
import { formatCost, formatTokens } from '@shared/usageFormat'
import { contextUsage, ringTone, usageDetails } from './contextUsage'

const SIZE = 18
const STROKE = 2
const OUTER_RADIUS = (SIZE - STROKE) / 2
const INNER_RADIUS = OUTER_RADIUS - STROKE - 1.5

// Context used, output tokens, and cost as Paseo last reported them, with every field exact on hover. Only what
// Paseo reported is shown; before anything is, the empty ring stands alone.
// The outer ring fills with the context window; the inner one with the provider's auto-compact threshold,
// shown only where that threshold is known.
export function AgentUsageMeter({ provider, usage }: { provider: string; usage: AgentUsage | null }): React.JSX.Element {
  const context = contextUsage(provider, usage)
  const details = usageDetails(provider, usage)
  const contextText =
    context.usedTokens === null
      ? null
      : context.windowTokens === null
        ? formatTokens(context.usedTokens)
        : `${formatTokens(context.usedTokens)}/${formatTokens(context.windowTokens)}`
  return (
    <span className="agent-usage" role="group" aria-label="Usage" title={details.join('\n')} data-testid="agent-usage">
      <svg className="agent-usage__rings" width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <Ring radius={OUTER_RADIUS} share={context.windowShare} kind="window" />
        {context.compactTokens !== null ? <Ring radius={INNER_RADIUS} share={context.compactShare} kind="compact" /> : null}
      </svg>
      {/* The compact values are for sight; assistive technology reads the exact details instead. */}
      <span className="agent-usage__values mono" aria-hidden="true">
        {contextText === null ? null : <span className="agent-usage__context">{contextText}</span>}
        {usage?.outputTokens === undefined ? null : <span className="agent-usage__output">{formatTokens(usage.outputTokens)} out</span>}
        {usage?.totalCostUsd === undefined ? null : <span className="agent-usage__cost">{formatCost(usage.totalCostUsd)}</span>}
      </span>
      <span className="agent-usage__details">{details.join('. ')}</span>
    </span>
  )
}

function Ring({ radius, share, kind }: { radius: number; share: number | null; kind: 'window' | 'compact' }): React.JSX.Element {
  const center = SIZE / 2
  const circumference = 2 * Math.PI * radius
  const filled = share === null ? 0 : Math.min(1, Math.max(0, share))
  return (
    <g className={`agent-usage__ring agent-usage__ring--${kind}`}>
      <circle className="agent-usage__track" cx={center} cy={center} r={radius} fill="none" strokeWidth={STROKE} />
      {share !== null ? (
        <circle
          className={`agent-usage__fill agent-usage__fill--${ringTone(filled)}`}
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - filled)}
          // Strokes start at three o'clock; the ring fills clockwise from twelve.
          transform={`rotate(-90 ${center} ${center})`}
        />
      ) : null}
    </g>
  )
}
