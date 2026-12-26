import type { PendingApproval, ApprovalStatus } from '@/services/tx/approval'
import { generatePreValidatedSignature } from '@safe-global/protocol-kit/dist/src/utils'
import { createSelector, createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { RootState } from '.'
import type { SafeTransactionData, SafeTransaction } from '@safe-global/safe-core-sdk-types'
import EthSafeTransaction from '@safe-global/protocol-kit/dist/src/utils/transactions/SafeTransaction'
import { GoatSafeSignature, isContractSignatureData } from '@/services/tx/safeSignature'

export class EternalSafeTransaction extends EthSafeTransaction {
  timestamp: number

  constructor(
    data: SafeTransactionData,
    signatures: Record<string, string>,
    timestamp: number,
    contractSignatures?: Record<string, boolean>,
  ) {
    super(data)
    this.timestamp = timestamp
    for (const [signer, sigData] of Object.entries(signatures)) {
      const isContract = isContractSignatureData(
        sigData,
        contractSignatures?.[signer.toLowerCase()] ?? contractSignatures?.[signer],
      )
      this.addSignature(new GoatSafeSignature(signer, sigData, isContract))
    }
  }

  override encodedSignatures(): string {
    const signers = Array.from(this.signatures.keys()).sort()
    const baseOffset = signers.length * 65
    let staticParts = ''
    let dynamicParts = ''
    signers.forEach((signerAddress) => {
      const signature = this.signatures.get(signerAddress) as GoatSafeSignature | undefined
      const dynamicOffset = (baseOffset + dynamicParts.length / 2).toString(16)
      staticParts += (signature?.staticPart(dynamicOffset) ?? '').slice(2)
      dynamicParts += signature?.dynamicPart() ?? ''
    })
    return '0x' + staticParts + dynamicParts
  }
}

export type StoredSafeTransaction = {
  data: SafeTransactionData
  signatures: Record<string, string>
  contractSignatures?: Record<string, boolean>
  approvals?: Record<string, PendingApproval & { status: ApprovalStatus }>
  timestamp: number
}

export type AddedTxs = {
  [txKey: string]: StoredSafeTransaction
}

export type AddedTxsBySafe = {
  [safeAddress: string]: AddedTxs
}

export type AddedTxsState = {
  [chainId: string]: AddedTxsBySafe
}

const initialState: AddedTxsState = {}

export const addedTxsSlice = createSlice({
  name: 'addedTxs',
  initialState,
  reducers: {
    setAddedTxs(_, action: PayloadAction<AddedTxsState>) {
      return action.payload
    },
    updateApproval(
      state,
      {
        payload,
      }: PayloadAction<{
        chainId: string
        safeAddress: string
        txKey: string
        approval: PendingApproval
        status: ApprovalStatus
        submitted?: boolean
      }>,
    ) {
      const { chainId, safeAddress, txKey, approval, status, submitted } = payload
      const record = state[chainId]?.[safeAddress]?.[txKey]
      if (!record) return
      const key = approval.owner.toLowerCase()
      const previous = record.approvals?.[key]
      if (!submitted && (previous?.txHash !== approval.txHash || previous.status !== 'pending')) return
      record.approvals ??= {}
      record.approvals[key] = { ...approval, status }
      if (status === 'confirmed' && !Object.keys(record.signatures).some((signer) => signer.toLowerCase() === key)) {
        record.signatures[key] = generatePreValidatedSignature(key).data
      }
    },
    addOrUpdateTx: (
      state,
      { payload }: PayloadAction<{ chainId: string; safeAddress: string; tx: SafeTransaction; txKey: string }>,
    ) => {
      const { chainId, safeAddress, tx, txKey } = payload

      state[chainId] ??= {}
      state[chainId][safeAddress] ??= {}

      // Merge the new tx data with the existing one in state if present, taking the new tx as precedence
      const data = {
        ...(state[chainId][safeAddress][txKey]?.data ?? {}),
        ...tx.data,
      }

      // Merge the new signatures with the existing ones in state if present, taking the new signatures as precedence
      // Also turn them into a record for storing
      const signatures: Record<string, string> = state[chainId][safeAddress][txKey]?.signatures ?? {}
      const contractSignatures: Record<string, boolean> = state[chainId][safeAddress][txKey]?.contractSignatures ?? {}
      for (const [signer, signature] of tx.signatures.entries()) {
        signatures[signer] = signature.data
        const isContract = isContractSignatureData(
          signature.data,
          (signature as unknown as { isContractSignature?: boolean }).isContractSignature,
        )
        if (isContract) {
          contractSignatures[signer] = true
        }
      }

      const timestamp = state[chainId][safeAddress][txKey]?.timestamp ?? Date.now()

      const storedTx: StoredSafeTransaction = {
        data,
        signatures,
        ...(Object.keys(contractSignatures).length > 0 ? { contractSignatures } : {}),
        timestamp,
        approvals: state[chainId][safeAddress][txKey]?.approvals,
      }

      state[chainId][safeAddress][txKey] = storedTx
    },
    removeAddedTxsByChain: (state, { payload }: PayloadAction<string>) => {
      delete state[payload]
    },
  },
})

export const { updateApproval, addOrUpdateTx, removeAddedTxsByChain } = addedTxsSlice.actions

// Note, this does not return SafeTransaction objects, but the raw data
// the other selectors will convert this into SafeTransaction objects
export const selectAllAddedTxs = (state: RootState): AddedTxsState => {
  return state[addedTxsSlice.name]
}

export const selectTotalAddedTxs = (state: RootState): number => {
  return Object.values(state[addedTxsSlice.name])
    .map((item) => Object.values(item))
    .map((item) => Object.keys(item))
    .flat().length
}

export const selectAddedTxs = createSelector(
  [selectAllAddedTxs, (_: RootState, chainId: string, safeAddress: string) => [chainId, safeAddress]],
  (
    allAddedTxs,
    [chainId, safeAddress],
  ):
    | {
        [txKey: string]: EternalSafeTransaction
      }
    | undefined => {
    const loaded = allAddedTxs?.[chainId]?.[safeAddress]
    if (!loaded) {
      return {}
    }
    const result: {
      [txKey: string]: EternalSafeTransaction
    } = {}
    Object.keys(loaded).forEach((key) => {
      result[key] = new EternalSafeTransaction(
        loaded[key].data,
        loaded[key].signatures,
        loaded[key].timestamp,
        loaded[key].contractSignatures,
      )
    })
    return result
  },
)

export const selectAddedTx = createSelector(
  [
    selectAllAddedTxs,
    (_: RootState, chainId: string, safeAddress: string, txKey: string) => [chainId, safeAddress, txKey],
  ],
  (allAddedTxs, [chainId, safeAddress, txKey]): EternalSafeTransaction | undefined => {
    const loaded = allAddedTxs?.[chainId]?.[safeAddress]?.[txKey]
    if (!loaded) {
      return
    }
    return new EternalSafeTransaction(loaded.data, loaded.signatures, loaded.timestamp, loaded.contractSignatures)
  },
)
