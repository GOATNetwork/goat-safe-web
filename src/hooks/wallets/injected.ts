import { ProviderIdentityFlag, ProviderLabel } from '@web3-onboard/injected-wallets'
import type { EIP1193Provider, WalletInit } from '@web3-onboard/common'

type Injected = EIP1193Provider & {
  isOkxWallet?: boolean
  isOKExWallet?: boolean
  isMetaMask?: boolean
  providers?: Injected[]
}
type Host = { ethereum?: Injected; okxwallet?: Injected }
const isOKX = (p: Injected, host: Host) => p === host.okxwallet || p.isOkxWallet || p.isOKExWallet
const isProvider = (p?: Injected): p is Injected => typeof p?.request === 'function'
const { MetaMask: metamask, OKXWallet: okx } = ProviderLabel
const otherFlags = [
  ...Object.values(ProviderIdentityFlag).filter(
    (flag) =>
      flag !== ProviderIdentityFlag.MetaMask &&
      flag !== ProviderIdentityFlag.Detected &&
      flag !== ProviderIdentityFlag.OKXWallet,
  ),
  'isTrustWallet',
]
const otherBrand = (p: Injected) => otherFlags.some((flag) => Boolean(Reflect.get(p, flag)))
const okxDomains = new Set(['com.okex.wallet', 'com.okx.wallet', 'com.okx'])

// A provider that announces another brand must never re-enter via a legacy alias.
// Track conflicts by instance so the result does not depend on announcement order.
export const discoverInjected = (host: Host, events: EventTarget) => {
  const announced = new Map<Injected, ProviderLabel | undefined>()
  const announce = (event: Event) => {
    const { info, provider } = (event as CustomEvent).detail ?? {}
    if (!isProvider(provider)) return
    const brand = info?.rdns === 'io.metamask' ? metamask : okxDomains.has(info?.rdns) ? okx : undefined
    announced.set(provider, announced.has(provider) && announced.get(provider) !== brand ? undefined : brand)
  }
  events.addEventListener('eip6963:announceProvider', announce)
  try {
    events.dispatchEvent(new Event('eip6963:requestProvider'))
  } finally {
    events.removeEventListener('eip6963:announceProvider', announce)
  }

  const metaProviders = new Set<Injected>()
  const okxProviders = new Set<Injected>()
  for (const [provider, brand] of announced) {
    if (!brand || otherBrand(provider)) continue
    if (brand === metamask && !isOKX(provider, host)) metaProviders.add(provider)
    if (brand === okx) okxProviders.add(provider)
  }
  const providers = Array.isArray(host.ethereum?.providers) ? host.ethereum.providers : [host.ethereum]
  const eligible = (p?: Injected): p is Injected => isProvider(p) && !announced.has(p) && !otherBrand(p)
  const legacy = providers.filter(eligible)
  if (!metaProviders.size) {
    for (const p of legacy) if (p.isMetaMask && !isOKX(p, host)) metaProviders.add(p)
  }
  if (!okxProviders.size) {
    if (eligible(host.okxwallet)) okxProviders.add(host.okxwallet)
    else for (const p of legacy) if (isOKX(p, host)) okxProviders.add(p)
  }
  return (label: string) => {
    const candidates = label === metamask ? metaProviders : label === okx ? okxProviders : undefined
    if (candidates?.size === 1) return candidates.values().next().value
  }
}

export const bindInjected =
  (init: WalletInit, withTemplates: WalletInit): WalletInit =>
  (helpers) => {
    if (typeof window === 'undefined') return null
    const host = window as unknown as Host
    const selected = discoverInjected(host, window)
    const modules = selected(metamask) || selected(okx) ? withTemplates(helpers) : init(helpers)
    const initial = host.ethereum
    return (Array.isArray(modules) ? modules : modules ? [modules] : []).flatMap((mod) => {
      const { label } = mod
      if (label !== metamask && label !== okx) {
        return [
          {
            ...mod,
            getInterface: async (options) => {
              if (initial !== host.ethereum) throw new Error('Wallet provider changed. Reconnect your wallet.')
              return mod.getInterface(options)
            },
          },
        ]
      }
      const provider = selected(label)
      if (!provider) return []
      return [
        {
          ...mod,
          getInterface: async () => {
            if (discoverInjected(host, window)(label) !== provider)
              throw new Error('Wallet provider changed. Reconnect your wallet.')
            return { provider }
          },
        },
      ]
    })
  }
