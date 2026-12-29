import { BigNumber, constants, utils } from 'ethers'
import type { Call } from './batch/calls'

const known = new utils.Interface([
  'function transfer(address recipient,uint256 amount)',
  'function transferFrom(address sender,address recipient,uint256 amount)',
  'function approve(address spender,uint256 amount)',
  'function increaseAllowance(address spender,uint256 amount)',
  'function setApprovalForAll(address operator,bool approved)',
  'function addOwnerWithThreshold(address owner,uint256 threshold)',
  'function removeOwner(address previous,address owner,uint256 threshold)',
  'function swapOwner(address previous,address oldOwner,address newOwner)',
  'function changeThreshold(uint256 threshold)',
  'function enableModule(address module)',
  'function disableModule(address previous,address module)',
  'function setGuard(address guard)',
  'function setFallbackHandler(address handler)',
  'function changeMasterCopy(address singleton)',
])

// TransactionDescription deep-copies the fragment. ESM prototype methods may not survive.
export function decodeKnown(data: string) {
  try {
    const { signature, args, name } = known.parseTransaction({ data })
    if (known.encodeFunctionData(signature, args) !== data.toLowerCase()) return
    return { signature, args, name, inputs: known.getFunction(signature).inputs }
  } catch {
    return
  }
}

export type OwnerState = { owners: string[]; threshold: number }
const describeOwners = (owners: Set<string>, threshold: number) => threshold + '/' + owners.size
export function describeCalls(calls: Call[], safe: string, initial?: OwnerState) {
  let state = initial && { owners: new Set(initial.owners.map((o) => o.toLowerCase())), threshold: initial.threshold }
  return calls.map((c) => {
    const warnings: string[] = []
    const self = c.operation === 0 && c.to.toLowerCase() === safe.toLowerCase()
    if (self) warnings.push('Safe self-call. Check changes to ownership, threshold, modules and security settings.')
    const decoded = decodeKnown(c.data)
    if (!decoded) {
      if (self) state = undefined
      return { description: c.data === '0x' ? 'Native call' : 'Unverified raw call · ' + c.data.slice(0, 10), warnings }
    }
    const { name, args, inputs } = decoded
    let description = name + '(' + inputs.map((p, i) => p.name + ' = ' + String(args[i])).join(', ') + ')'
    if (self && state) {
      const { owners, threshold } = state
      const before = describeOwners(owners, threshold)
      const next = new Set(owners)
      const add = (owner: string) => {
        const addr = owner.toLowerCase()
        if (next.has(addr) || addr === safe.toLowerCase() || BigNumber.from(addr).lte(1)) return false
        next.add(addr)
        return true
      }
      let valid = true
      switch (name) {
        case 'addOwnerWithThreshold':
          valid = add(args.owner)
          break
        case 'removeOwner':
          valid = next.delete(args.owner.toLowerCase())
          break
        case 'swapOwner':
          valid =
            owners.has(args.oldOwner.toLowerCase()) && add(args.newOwner) && next.delete(args.oldOwner.toLowerCase())
          break
        case 'changeThreshold':
          break
        default:
          valid = false
      }
      const target = BigNumber.from(args.threshold ?? threshold)
      if (valid && target.gt(0) && target.lte(next.size)) {
        state = { owners: next, threshold: target.toNumber() }
        description += ' · Requested policy ' + before + ' → ' + describeOwners(next, state.threshold)
      } else state = undefined
    }
    if (name === 'setApprovalForAll' && args[1]) warnings.push('Grants access to all assets in this collection.')
    if (name === 'approve' || name === 'increaseAllowance')
      warnings.push(args[1].eq(constants.MaxUint256) ? 'Unlimited approval' : 'Review token allowance and spender.')
    const tokenAmount: BigNumber | undefined = ['transfer', 'transferFrom', 'approve', 'increaseAllowance'].includes(
      name,
    )
      ? args[inputs.length - 1]
      : undefined
    if (!self) warnings.push('Selector match only. Contract ABI not verified.')
    return { description, warnings, tokenAmount, transfer: name === 'transfer' ? tokenAmount : undefined }
  })
}
