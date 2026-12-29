import { utils, constants } from 'ethers'
import { decodeKnown, describeCalls } from '../callReview'
import { decodeCandidates } from '@/hooks/useDecodeTx'
import { isNativePayment } from '@/utils/nativeTransfer'
const [safe, a, b, c, d] = ['11', '22', '33', '44', '55'].map((v) => '0x' + v.repeat(20))
const signatures = [
  'transfer(address,uint256)',
  'transferFrom(address,address,uint256)',
  'approve(address,uint256)',
  'increaseAllowance(address,uint256)',
  'setApprovalForAll(address,bool)',
  'addOwnerWithThreshold(address,uint256)',
  'removeOwner(address,address,uint256)',
  'swapOwner(address,address,address)',
  'changeThreshold(uint256)',
  'enableModule(address)',
  'disableModule(address,address)',
  'setGuard(address)',
  'setFallbackHandler(address)',
  'changeMasterCopy(address)',
]
const abi = new utils.Interface(signatures.map((s) => 'function ' + s))
const make = (fn: string, args: unknown[], to = safe) => ({
  to,
  operation: 0 as const,
  data: abi.encodeFunctionData(fn, args),
  value: '0',
})

it.each(signatures)('requires canonical bytes for %s, even with a detached fragment', (s) => {
  const data = abi.encodeFunctionData(
    s,
    abi.getFunction(s).inputs.map((p) => (p.type === 'address' ? a : p.type === 'bool' ? true : 3)),
  )
  const parsed = abi.parseTransaction({ data })
  const spy = jest
    .spyOn(utils.Interface.prototype, 'parseTransaction')
    .mockReturnValueOnce({ ...parsed, functionFragment: { ...parsed.functionFragment } } as typeof parsed)
  try {
    expect(decodeKnown(data)?.signature).toEqual(s)
  } finally {
    spy.mockRestore()
  }
  expect(decodeKnown(data + '00')).toBeUndefined()
})
it('drops invalid candidates and does not pick the first selector collision', () => {
  const data = make('transfer', [a, 1123456]).data
  expect(decodeCandidates(data, 'bad(123);workMyDirefulOwner(uint256,uint256);transfer(address,uint256)')?.method).toBe(
    'transfer',
  )
  expect(decodeCandidates(data + 'ff', 'transfer(address,uint256)')).toBeUndefined()
  expect(decodeCandidates('0x12345678', 'broken(;;foo()')).toBeUndefined()
})
it('keeps approval warnings, raw amounts and conditional policy transitions', () => {
  const calls = [
    make('approve', [a, constants.MaxUint256], d),
    make('setApprovalForAll', [b, true], d),
    make('changeThreshold', [3]),
    make('addOwnerWithThreshold', [d, 2]),
    make('removeOwner', [b, c, 2]),
    make('swapOwner', [a, b, c]),
    make('changeThreshold', [1], d),
  ]
  const rows = describeCalls(calls, safe, { owners: [a, b, c], threshold: 2 })
  expect(rows[0].warnings).toContain('Unlimited approval')
  expect(rows[1].warnings.join()).toMatch(/all assets/)
  expect(rows[2].description).toContain('2/3 → 3/3')
  expect(rows[3].description).toContain('3/3 → 2/4')
  expect(rows[4].description).toContain('2/4 → 2/3')
  expect(rows[5].description).toContain('2/3 → 2/3')
  expect(rows[6].description).not.toContain('→')
  expect(describeCalls(calls, safe)[2].description).not.toContain('→')
})
it('never assumes missing or nonempty calldata is a native payment', () => {
  const d = { to: { value: a }, operation: 0, value: '1', hexData: '0x' } as any
  expect(isNativePayment(d)).toBe(true)
  for (const changes of [{ operation: 1 }, { hexData: '0x00' }, { hexData: undefined }, { value: '0' }])
    expect(isNativePayment({ ...d, ...changes })).toBe(false)
})
