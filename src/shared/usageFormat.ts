// How agent usage reads, for every view that shows it. The compact forms are Paseo's own (its app's
// context meter), so the same agent reads the same in SPADE and in Paseo.

const exactTokens = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const exactCost = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 6
})

// 950, 48k, 2m.
export function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${Math.round(value / 1_000_000)}m`
  if (value >= 1_000) return `${Math.round(value / 1_000)}k`
  return String(Math.round(value))
}

// 48,213.
export function formatTokensExact(value: number): string {
  return exactTokens.format(value)
}

// $0.42, or four decimals under a cent so a small cost does not read as nothing.
export function formatCost(value: number): string {
  return value > 0 && value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`
}

// $0.421337.
export function formatCostExact(value: number): string {
  return exactCost.format(value)
}

// 24%, from a fraction.
export function formatShare(fraction: number): string {
  return `${Math.round(fraction * 100)}%`
}
