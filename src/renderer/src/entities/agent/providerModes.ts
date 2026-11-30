import { useEffect, useSyncExternalStore } from 'react'
import type { AgentModeInfo, AgentProviderInfo } from '@shared/agents'
import { useAppState } from '../../store/hooks'
import { ProviderCatalog, type ProvidersState } from './providerCatalog'

// One catalog for every agent selector. A failed read is tried again when a selector mounts or the Paseo
// connection changes; a daemon switch or a reconnection reads the providers again.
const catalog = new ProviderCatalog(() => window.spadeHost.agents.listProviders())

// Every provider Paseo lists, read on first use and again after the connection is made anew.
export function useProviders(): ProvidersState {
  const snapshot = useSyncExternalStore(catalog.subscribe, catalog.snapshot)
  const paseo = useAppState()?.paseo
  const state = paseo?.state
  const url = paseo?.url
  useEffect(() => {
    if (state !== undefined && url !== undefined) catalog.observe({ state, url })
    catalog.load()
  }, [state, url])
  return snapshot
}

// What Paseo lists for `provider`: its models (with their thinking options) and modes; null until known.
export function useProviderInfo(provider: string | null): AgentProviderInfo | null {
  const snapshot = useSyncExternalStore(catalog.subscribe, catalog.snapshot)
  const paseo = useAppState()?.paseo
  const state = paseo?.state
  const url = paseo?.url
  useEffect(() => {
    if (state !== undefined && url !== undefined) catalog.observe({ state, url })
    if (provider !== null) catalog.load()
  }, [provider, state, url])
  if (provider === null) return null
  return snapshot.providers.find((entry) => entry.id === provider) ?? null
}

// The modes Paseo lists for `provider`; null until they are known or when it lists none.
export function useProviderModes(provider: string | null): readonly AgentModeInfo[] | null {
  const modes = useProviderInfo(provider)?.modes
  return modes && modes.length > 0 ? modes : null
}
