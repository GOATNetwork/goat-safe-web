import { Contract, type providers } from 'ethers'

import type { DraftVersion } from './batch/draft'

export type PendingApproval = {
  draft?: DraftVersion
  owner: string
  txHash: string
  sender?: string
  nonce?: number
}

export type ApprovalStatus = 'confirmed' | 'pending' | 'reverted' | 'replaced' | 'not-approved' | 'not-owner'

// A contract wallet may return an inner Safe hash rather than an Ethereum tx hash.
// The authoritative signal is the target Safe's approval, including after a speed-up.
export const readApproval = async (
  provider: providers.JsonRpcProvider,
  chainId: string,
  safeAddress: string,
  safeTxHash: string,
  pending: PendingApproval,
): Promise<{ status: ApprovalStatus; tracking?: PendingApproval }> => {
  if (String((await provider.getNetwork()).chainId) !== chainId) throw new Error('Wrong network')
  const safe = new Contract(
    safeAddress,
    [
      'function approvedHashes(address,bytes32) view returns (uint256)',
      'function isOwner(address) view returns (bool)',
    ],
    provider,
  )
  const { owner, txHash } = pending
  const receipt = await provider.getTransactionReceipt(txHash)
  if (!(await safe.isOwner(owner))) return { status: 'not-owner' }
  if ((await safe.approvedHashes(owner, safeTxHash)).gt(0)) return { status: 'confirmed' }
  if (receipt?.status === 0) return { status: 'reverted' }
  if (receipt?.status === 1) return { status: 'not-approved' }
  let tracking: PendingApproval | undefined
  let replaced = false
  if (!receipt) {
    if (pending.sender && pending.nonce !== undefined) {
      replaced = (await provider.getTransactionCount(pending.sender, 'latest')) > pending.nonce
    } else {
      const tx = await provider.getTransaction(txHash)
      if (tx?.from && tx.nonce !== undefined) tracking = { ...pending, sender: tx.from, nonce: tx.nonce }
    }
  }
  if (replaced) {
    // A replacement may have mined between the first read and the nonce check.
    return { status: (await safe.approvedHashes(owner, safeTxHash)).gt(0) ? 'confirmed' : 'replaced' }
  }
  return { status: 'pending', tracking }
}
