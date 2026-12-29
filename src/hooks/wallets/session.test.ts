import { ProviderIdentityFlag } from '@web3-onboard/injected-wallets'
import type { OnboardAPI } from '@web3-onboard/core'
import { discoverInjected } from './injected'
import { checkWallet, guardedSigner, trackWallet } from './session'
import type { ConnectedWallet } from './useOnboard'

const address = '0x' + '12'.repeat(20)
const second = '0x' + '33'.repeat(20)
function mockWallet(label = 'MetaMask') {
  const request = jest.fn(
    async ({ method }): Promise<string[] | string> =>
      method === 'eth_accounts' ? [address] : method === 'eth_chainId' ? '0x929' : '0xab',
  )
  const provider = { request, isMetaMask: true } as unknown as ConnectedWallet['provider']
  const wallet = { label, address, chainId: '2345', provider }
  const state = { wallets: [{ ...wallet, accounts: [{ address }], chains: [{ id: '0x929' }] }] }
  const onboard = { state: { get: () => state } } as unknown as OnboardAPI
  return { request, wallet, provider, state, onboard }
}
test('EIP-6963 pins unique interfaces even if the default changes. Ambiguous legacy providers are omitted', () => {
  const meta = mockWallet(),
    okx = mockWallet('OKX Wallet')
  const host = { ethereum: okx.provider, okxwallet: okx.provider }
  const events = new EventTarget()
  events.addEventListener('eip6963:requestProvider', () => {
    for (const [rdns, provider] of [
      ['io.metamask', meta.provider],
      ['com.okex.wallet', okx.provider],
    ])
      events.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { rdns }, provider } }))
  })
  const selected = discoverInjected(host, events)
  host.ethereum = meta.provider
  expect(selected('MetaMask')).toBe(meta.provider)
  expect(selected('OKX Wallet')).toBe(okx.provider)
  const legacy = discoverInjected(
    { ethereum: { ...meta.provider, providers: [meta.provider, okx.provider] } },
    new EventTarget(),
  )
  expect(legacy('MetaMask')).toBeUndefined()
  expect(discoverInjected(host, new EventTarget())('OKX Wallet')).toBe(okx.provider)
})
function announcements(provider: ConnectedWallet['provider'], ...domains: string[]) {
  const events = new EventTarget()
  events.addEventListener('eip6963:requestProvider', () => {
    for (const rdns of domains)
      events.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { rdns }, provider } }))
  })
  return events
}

test.each(['io.rabby', 'com.coinbase.wallet', 'app.phantom', 'com.trustwallet.app', 'org.example.other'])(
  'never relabels %s as a legacy wallet',
  (rdns) => {
    const { provider } = mockWallet()
    const events = announcements(provider, rdns)
    expect(discoverInjected({ ethereum: provider }, events)('MetaMask')).toBeUndefined()
    expect(discoverInjected({ ethereum: provider, okxwallet: provider }, events)('OKX Wallet')).toBeUndefined()
  },
)

test.each([
  ['io.metamask', 'io.rabby'],
  ['io.rabby', 'io.metamask'],
  ['io.metamask', 'com.okex.wallet'],
  ['com.okx.wallet', 'io.rabby'],
])('drops conflicting announcements %s and %s in either order', (a, b) => {
  const { provider } = mockWallet()
  const selected = discoverInjected({ ethereum: provider }, announcements(provider, a, b))
  expect(selected('MetaMask')).toBeUndefined()
  expect(selected('OKX Wallet')).toBeUndefined()
})

const foreignFlags = [
  ...Object.values(ProviderIdentityFlag).filter(
    (flag) => flag !== ProviderIdentityFlag.MetaMask && flag !== ProviderIdentityFlag.Detected,
  ),
  'isTrustWallet',
  'isOKExWallet',
]
test.each(foreignFlags)('excludes %s from legacy and announced MetaMask candidates', (flag) => {
  const meta = mockWallet().provider
  const other = Object.assign(mockWallet().provider, { [flag]: true })
  const selected = discoverInjected({ ethereum: { ...other, providers: [other, meta] } }, new EventTarget())
  expect(selected('MetaMask')).toBe(meta)
  expect(discoverInjected({ ethereum: other }, announcements(other, 'io.metamask'))('MetaMask')).toBeUndefined()
})

test.each(['eth_signTypedData_v4', 'personal_sign', 'eth_sendTransaction'])(
  '%s never reaches a different provider, even with the same address',
  async (method) => {
    const { onboard, state, wallet, request } = mockWallet()
    const other = mockWallet('OKX Wallet')
    const initial = trackWallet(onboard, wallet)!
    const signer = await guardedSigner(onboard, initial)
    const invoke = () =>
      signer.provider.send(
        method,
        method === 'personal_sign'
          ? ['0x', address]
          : method === 'eth_sendTransaction'
          ? [{ from: address }]
          : [address, '{}'],
      )
    const original = state.wallets[0]
    state.wallets[0] = other.state.wallets[0]
    trackWallet(onboard, other.wallet)
    await expect(invoke()).rejects.toThrow('changed')
    state.wallets[0] = original
    trackWallet(onboard, wallet)
    await expect(invoke()).rejects.toThrow('changed')
    expect(other.request).not.toHaveBeenCalled()
    expect(request.mock.calls.filter(([r]) => r.method === method)).toHaveLength(0)
  },
)
test('rejects late account and chain drift, disconnect and unexpected sender, allows an executor with no owner check', async () => {
  const { wallet, onboard, request, state } = mockWallet()
  const current = trackWallet(onboard, wallet)!
  expect(trackWallet(onboard, { ...wallet, balance: '0 BTC' })?.revision).toBe(current.revision)
  request.mockResolvedValueOnce([second])
  await expect(checkWallet(onboard, current)).rejects.toThrow('mismatch')
  request.mockResolvedValueOnce([address]).mockResolvedValueOnce('0x1')
  await expect(checkWallet(onboard, current)).rejects.toThrow('mismatch')
  const signer = await guardedSigner(onboard, current)
  await expect(signer.provider.send('eth_sendTransaction', [{ from: second }])).rejects.toThrow('sender')
  await expect(signer.provider.send('eth_sendTransaction', [{ from: address }])).resolves.toBe('0xab')
  expect(request.mock.calls.filter(([r]) => r.method === 'eth_sendTransaction')).toHaveLength(1)
  state.wallets = []
  await expect(checkWallet(onboard, current)).rejects.toThrow('changed')
})
