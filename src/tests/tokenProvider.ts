import { utils } from 'ethers'
import type { JsonRpcProvider } from '@ethersproject/providers'

// Exercise ethers' ABI decoders too, including out-of-range words and optional methods.
export function tokenProvider(decimals: number, chainId = 2345, symbol: string | null = 'TST', nft = false) {
  const state = { decimals, chainId }
  const call = jest.fn(async (tx: { data: string }) => {
    if (tx.data.startsWith('0x313ce567')) return utils.defaultAbiCoder.encode(['uint256'], [state.decimals])
    if (tx.data.startsWith('0x01ffc9a7')) return utils.defaultAbiCoder.encode(['bool'], [nft])
    if (tx.data.startsWith('0x95d89b41') && symbol !== null) return utils.defaultAbiCoder.encode(['string'], [symbol])
    throw new Error('Method not supported')
  })
  return {
    _isProvider: true,
    getNetwork: async () => ({ chainId: state.chainId }),
    resolveName: async (name: string) => name,
    call,
    state,
  } as unknown as JsonRpcProvider & { state: typeof state; call: typeof call }
}
