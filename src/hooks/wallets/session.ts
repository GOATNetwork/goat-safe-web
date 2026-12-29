import type { ConnectedWallet } from './useOnboard'
import type { OnboardAPI } from '@web3-onboard/core'
import { providers } from 'ethers'

type Session = { wallet: ConnectedWallet | null; revision: number }
const sessions = new WeakMap<OnboardAPI, Session>()
const same = (a: ConnectedWallet | null, b: ConnectedWallet | null) =>
  a?.provider === b?.provider && a?.address === b?.address && a?.chainId === b?.chainId && a?.label === b?.label

// Balance refreshes don't invalidate a review. Leaving A and coming back to A does.
export function trackWallet(onboard: OnboardAPI, wallet: ConnectedWallet | null) {
  const previous = sessions.get(onboard)
  const revision = previous && same(wallet, previous.wallet) ? previous.revision : (previous?.revision ?? 0) + 1
  sessions.set(onboard, { wallet, revision })
  return wallet && { ...wallet, revision }
}

export function assertActive(onboard: OnboardAPI, wallet: ConnectedWallet) {
  const current = onboard.state.get().wallets[0]
  if (
    !current ||
    current.provider !== wallet.provider ||
    current.label !== wallet.label ||
    current.accounts[0]?.address.toLowerCase() !== wallet.address.toLowerCase() ||
    Number(current.chains[0]?.id) !== Number(wallet.chainId) ||
    (wallet.revision !== undefined && sessions.get(onboard)?.revision !== wallet.revision)
  )
    throw new Error('Wallet changed. Review again with the current account.')
}

export async function checkWallet(onboard: OnboardAPI, wallet: ConnectedWallet) {
  assertActive(onboard, wallet)
  const [accounts, chain] = await Promise.all([
    wallet.provider.request({ method: 'eth_accounts' }),
    wallet.provider.request({ method: 'eth_chainId' }),
  ])
  assertActive(onboard, wallet)
  if (
    !Array.isArray(accounts) ||
    accounts[0]?.toLowerCase() !== wallet.address.toLowerCase() ||
    Number(chain) !== Number(wallet.chainId)
  )
    throw new Error('Wallet account or network mismatch. Reconnect your wallet.')
}

// Bind both the signer and its transport. Repeat the check after asynchronous
// preparation and on fallback signing methods, immediately before the request.
export async function guardedSigner(onboard: OnboardAPI, wallet: ConnectedWallet) {
  await checkWallet(onboard, wallet)
  const provider = new providers.Web3Provider(async (method, params = []) => {
    if (/^(eth_sign|personal_sign|eth_send|wallet_send)/.test(method)) {
      await checkWallet(onboard, wallet)
      const from =
        method === 'personal_sign' ? params[1] : method === 'eth_sendTransaction' ? params[0]?.from : params[0]
      if (typeof from !== 'string' || from.toLowerCase() !== wallet.address.toLowerCase())
        throw new Error('Unexpected wallet sender')
    }
    return wallet.provider.request({ method, params })
  })
  return provider.getSigner(wallet.address)
}
