import type { PendingApproval, ApprovalStatus } from '@/services/tx/approval'
import { generatePreValidatedSignature } from '@safe-global/protocol-kit/dist/src/utils'
import { createSelector, createSlice, type PayloadAction } from '@reduxjs/toolkit'
import type { RootState } from '.'
import type { SafeTransactionData, SafeTransaction } from '@safe-global/safe-core-sdk-types'
import EthSafeTransaction from '@safe-global/protocol-kit/dist/src/utils/transactions/SafeTransaction'
import { GoatSafeSignature, isContractSignatureData } from '@/services/tx/safeSignature'

export class EternalSafeTransaction extends EthSafeTransaction {
  timestamp: number
  readonly legacySigners = new Set<string>()
  invalidSignatures = false

  constructor(
    data: SafeTransactionData,
    signatures: Record<string, string>,
    timestamp: number,
    contractSignatures?: Record<string, boolean>,
    types?: StoredSafeTransaction['signatureTypes'],
  ) {
    super(data)
    this.timestamp = timestamp
    for (const [signer, sigData] of Object.entries(signatures)) {
      const key = signer.toLowerCase()
      if (this.signatures.has(key) || typeof sigData !== 'string') {
        this.invalidSignatures = true
        continue
      }
      if (!types?.[key] && contractSignatures?.[key] === undefined) this.legacySigners.add(key)
      const isContract = isContractSignatureData(
        sigData,
        types?.[key] ? types[key] === 'eip1271' : contractSignatures?.[key] ?? contractSignatures?.[signer],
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
  signatureTypes?: Record<string, 'eip1271' | 'eth_sign' | 'eip712' | 'approved_hash'>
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
        record.signatureTypes ??= {}
        record.signatureTypes[key] = 'approved_hash'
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

      // Keep one entry per owner. Never overwrite conflicting bytes on a later import.
      const signatures: Record<string, string> = state[chainId][safeAddress][txKey]?.signatures ?? {}
      const contractSignatures: Record<string, boolean> = state[chainId][safeAddress][txKey]?.contractSignatures ?? {}
      const types: NonNullable<StoredSafeTransaction['signatureTypes']> =
        state[chainId][safeAddress][txKey]?.signatureTypes ?? {}
      for (const [rawKey, signature] of tx.signatures.entries()) {
        const signer = rawKey.toLowerCase()
        const existing = Object.keys(signatures).find((k) => k.toLowerCase() === signer)
        if (
          signer !== signature.signer.toLowerCase() ||
          (existing && signatures[existing].toLowerCase() !== signature.data.toLowerCase())
        )
          continue
        if (existing && existing !== signer) delete signatures[existing]
        signatures[signer] = signature.data
        const isContract = isContractSignatureData(
          signature.data,
          (signature as unknown as { isContractSignature?: boolean }).isContractSignature,
        )
        if (isContract) {
          contractSignatures[signer] = true
          types[signer] = 'eip1271'
        } else if (signature.data.length === 132) {
          const suffix = signature.data.slice(-2).toLowerCase()
          types[signer] = suffix === '01' ? 'approved_hash' : suffix === '1f' || suffix === '20' ? 'eth_sign' : 'eip712'
        }
      }

      const timestamp = state[chainId][safeAddress][txKey]?.timestamp ?? Date.now()

      const storedTx: StoredSafeTransaction = {
        data,
        signatures,
        ...(Object.keys(contractSignatures).length > 0 ? { contractSignatures } : {}),
        timestamp,
        ...(Object.keys(types).length ? { signatureTypes: types } : {}),
        ...(state[chainId][safeAddress][txKey]?.approvals
          ? { approvals: state[chainId][safeAddress][txKey].approvals }
          : {}),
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
        loaded[key].signatureTypes,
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
    return new EternalSafeTransaction(
      loaded.data,
      loaded.signatures,
      loaded.timestamp,
      loaded.contractSignatures,
      loaded.signatureTypes,
    )
  },
)
