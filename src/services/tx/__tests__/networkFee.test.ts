import { BigNumber } from 'ethers'
import { goatFees, maximumFee } from '../networkFee'
const rpc = (send: jest.Mock, chainId = 2345) => ({
  getNetwork: jest.fn().mockResolvedValue({ chainId }),
  getBlock: jest.fn().mockResolvedValue({ baseFeePerGas: BigNumber.from(7) }),
  send,
})
test('uses priority RPC and keeps exact wei', async () => {
  const send = jest.fn().mockResolvedValue('0x1fbd0')
  const fees = await goatFees(rpc(send))
  expect(send).toHaveBeenCalledWith('eth_maxPriorityFeePerGas', [])
  expect(fees.maxPriorityFeePerGas.toString()).toBe('130000')
  expect(fees.maxFeePerGas.toString()).toBe('130014')
  expect(maximumFee(BigNumber.from(86102), fees.maxFeePerGas).toString()).toBe('11194465428')
})
test('uses median reward and accepts a zero tip', async () => {
  const fees = await goatFees(
    rpc(
      jest
        .fn()
        .mockRejectedValueOnce(new Error('unsupported'))
        .mockResolvedValueOnce({ reward: [['0x0'], ['0x3'], ['0x0']] }),
    ),
  )
  expect(fees.maxFeePerGas.toNumber()).toBe(14)
})
test('subtracts base from total price if history fails', async () => {
  const fees = await goatFees(
    rpc(jest.fn().mockResolvedValueOnce('oops').mockResolvedValueOnce({}).mockResolvedValueOnce('0x10')),
  )
  expect(fees.maxPriorityFeePerGas.toNumber()).toBe(9)
})
test('does not synthesize a wallet fee after network errors', async () => {
  await expect(goatFees(rpc(jest.fn().mockRejectedValue(new Error('timeout'))))).rejects.toThrow('timeout')
  await expect(goatFees(rpc(jest.fn(), 1))).rejects.toThrow('Wrong fee network')
  await expect(goatFees(rpc(jest.fn().mockResolvedValue('0x-1')))).rejects.toThrow()
})
