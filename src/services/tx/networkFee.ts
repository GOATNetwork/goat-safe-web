import { BigNumber, constants, type providers } from 'ethers'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'

export const maximumFee = (limit: BigNumber, cap: BigNumber) => limit.mul(cap)

function quantity(value: unknown) {
  if (typeof value !== 'string' || !/^0x[0-9a-f]{1,64}$/i.test(value)) throw new Error('Invalid RPC fee')
  return BigNumber.from(value)
}
export async function goatFees(provider: Pick<providers.JsonRpcProvider, 'getBlock' | 'send' | 'getNetwork'>) {
  if (String((await provider.getNetwork()).chainId) !== GOAT_MAINNET_CHAIN_ID) throw new Error('Wrong fee network')
  const base = (await provider.getBlock('latest'))?.baseFeePerGas
  if (!base || base.lt(0)) throw new Error('Base fee unavailable')
  let tip: BigNumber
  try {
    tip = quantity(await provider.send('eth_maxPriorityFeePerGas', []))
  } catch {
    try {
      const history = await provider.send('eth_feeHistory', ['0x5', 'latest', [50]])
      const tips: BigNumber[] = history.reward.map((row: unknown[]) => quantity(row[0]))
      if (!tips.length) throw new Error('No fee history')
      tips.sort((a, b) => (a.lt(b) ? -1 : a.gt(b) ? 1 : 0))
      tip = tips[Math.floor(tips.length / 2)]
    } catch {
      // eth_gasPrice is a total unit price, not a priority fee.
      const price = quantity(await provider.send('eth_gasPrice', []))
      if (price.lt(base)) throw new Error('Stale gas price')
      tip = price.sub(base)
    }
  }
  const cap = base.mul(2).add(tip)
  if (cap.isZero() || cap.gt(constants.MaxUint256)) throw new Error('Invalid max fee')
  return { maxFeePerGas: cap, maxPriorityFeePerGas: tip }
}
