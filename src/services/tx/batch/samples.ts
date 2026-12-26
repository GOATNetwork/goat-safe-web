import { constants } from 'ethers'
import { builderChecksum } from './builder'
const to = '0x' + '22'.repeat(20)
export function builderSample(kind: 'S1' | 'S2', count = 200) {
  const simple = kind === 'S1'
  const inputs = simple
    ? [
        { name: 'recipient', type: 'address' },
        { name: 'amount', type: 'uint256' },
      ]
    : [
        {
          name: 'args',
          type: 'tuple',
          components: Array.from({ length: 17 }, (_, i) => ({ name: 'item' + i, type: 'uint256' })),
        },
      ]
  const method = { name: simple ? 'transfer' : 'setValues', payable: false, inputs }
  const transactions = Array.from({ length: count }, (_, i) => ({
    to,
    value: '0',
    data: null,
    contractMethod: method,
    contractInputsValues: simple
      ? { recipient: to, amount: String(i + 1) }
      : { args: Array(17).fill(constants.MaxUint256.toString()) },
  }))
  const file = { version: '1.0', chainId: '2345', createdAt: 0, meta: { name: kind }, transactions }
  return JSON.stringify({ ...file, meta: { ...file.meta, checksum: builderChecksum(file) } })
}
