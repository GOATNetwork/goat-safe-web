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
const metamask = 'MetaMask',
  okx = 'OKX Wallet'

// Keep the provider reference, never the event's icon or free-form label. RDNS is a discovery hint only.
export const discoverInjected = (host: Host, events: EventTarget) => {
  const all = new Map<string, Set<Injected>>()
  const add = (label: string, p: Injected) => {
    const list = all.get(label) ?? new Set()
    list.add(p)
    all.set(label, list)
  }
  const announce = (event: Event) => {
    const { info, provider } = (event as CustomEvent).detail ?? {}
    if (!isProvider(provider)) return
    if (info?.rdns === 'io.metamask' && !isOKX(provider, host)) add(metamask, provider)
    if (['com.okex.wallet', 'com.okx.wallet', 'com.okx'].includes(info?.rdns)) add(okx, provider)
  }
  events.addEventListener('eip6963:announceProvider', announce)
  try {
    events.dispatchEvent(new Event('eip6963:requestProvider'))
  } finally {
    events.removeEventListener('eip6963:announceProvider', announce)
  }
  const providers = Array.isArray(host.ethereum?.providers) ? host.ethereum.providers : [host.ethereum]
  const legacy = providers.filter(isProvider)
  const hasMeta = all.has(metamask),
    hasOKX = all.has(okx)
  if (!hasMeta) for (const p of legacy) if (p.isMetaMask && !isOKX(p, host)) add(metamask, p)
  if (!hasOKX) {
    if (isProvider(host.okxwallet)) add(okx, host.okxwallet)
    else for (const p of legacy) if (isOKX(p, host)) add(okx, p)
  }
  return (label: string) => {
    const list = all.get(label)
    if (list?.size !== 1) return
    const [p] = list
    if (all.get(label === metamask ? okx : metamask)?.has(p)) return
    return p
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
