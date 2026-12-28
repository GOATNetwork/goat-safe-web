import {
  type ChainInfo,
  type ExecutionInfo,
  type MultisigExecutionDetails,
  type MultisigExecutionInfo,
  type SafeAppData,
  type SafeInfo,
  type Transaction,
  type TransactionListPage,
  TransactionStatus,
  type TransactionSummary,
  TransactionInfoType,
  DetailedExecutionInfoType,
} from '@safe-global/safe-gateway-typescript-sdk'
import { ConflictType, TransactionListItemType } from '@safe-global/safe-gateway-typescript-sdk'
import {
  type DetailedTransaction,
  type TransactionDetails,
  isERC20Transfer,
  isModuleDetailedExecutionInfo,
  isMultisigDetailedExecutionInfo,
  isMultisigExecutionInfo,
  isTransactionListItem,
  isTransferTxInfo,
  isTxQueued,
} from './transaction-guards'
import type { MetaTransactionData } from '@safe-global/safe-core-sdk-types/dist/src/types'
import { OperationType } from '@safe-global/safe-core-sdk-types/dist/src/types'
import { getReadOnlyGnosisSafeContract } from '@/services/contracts/safeContracts'
import extractTxInfo from '@/services/tx/extractTxInfo'
import type { AdvancedParameters } from '@/components/tx/AdvancedParams'
import type { SafeTransaction, TransactionOptions } from '@safe-global/safe-core-sdk-types'
import { FEATURES, hasFeature } from '@/utils/chains'
import uniqBy from 'lodash/uniqBy'
import { Errors, logError } from '@/services/exceptions'
import { decodeMultiSendStrict } from '@/services/tx/batch/calls'
import { type BaseTransaction } from '@safe-global/safe-apps-sdk'
import { id } from 'ethers/lib/utils'
import { isEmptyHexData } from '@/utils/hex'
import type { TxHistoryItem } from '@/hooks/loadables/useLoadTxHistory'
import { addressEx } from '@/utils/addresses'
import { buildMultisigTxId, normalizeTxId } from './tx-id'

export const makeTxFromDetails = (txDetails: TransactionDetails): Transaction => {
  const getMissingSigners = ({
    signers,
    confirmations,
    confirmationsRequired,
  }: MultisigExecutionDetails): MultisigExecutionInfo['missingSigners'] => {
    if (confirmations.length >= confirmationsRequired) return

    const missingSigners = signers.filter(({ value }) => {
      const hasConfirmed = confirmations?.some(({ signer }) => signer?.value.toLowerCase() === value.toLowerCase())
      return !hasConfirmed
    })

    return missingSigners.length ? missingSigners : undefined
  }

  const getMultisigExecutionInfo = ({
    detailedExecutionInfo,
  }: TransactionDetails): MultisigExecutionInfo | undefined => {
    if (!isMultisigDetailedExecutionInfo(detailedExecutionInfo)) return undefined

    return {
      type: detailedExecutionInfo.type,
      nonce: detailedExecutionInfo.nonce,
      confirmationsRequired: detailedExecutionInfo.confirmationsRequired,
      confirmationsSubmitted: detailedExecutionInfo.confirmations?.length || 0,
      missingSigners: getMissingSigners(detailedExecutionInfo),
    }
  }

  const executionInfo: ExecutionInfo | undefined = isModuleDetailedExecutionInfo(txDetails.detailedExecutionInfo)
    ? (txDetails.detailedExecutionInfo as ExecutionInfo)
    : getMultisigExecutionInfo(txDetails)

  // Will only be used as a fallback whilst waiting on backend tx creation cache
  const now = Date.now()
  const timestamp = isTxQueued(txDetails.txStatus)
    ? isMultisigDetailedExecutionInfo(txDetails.detailedExecutionInfo)
      ? txDetails.detailedExecutionInfo.submittedAt
      : now
    : txDetails.executedAt ?? (txDetails.txHash ? 0 : now)

  return {
    type: TransactionListItemType.TRANSACTION,
    transaction: {
      id: txDetails.txId,
      timestamp,
      txStatus: txDetails.txStatus,
      txInfo: txDetails.txInfo,
      executionInfo,
      safeAppInfo: txDetails?.safeAppInfo,
    },
    conflictType: ConflictType.NONE,
  }
}

const getSignatures = (confirmations: Record<string, string>) => {
  return Object.entries(confirmations)
    .filter(([_, signature]) => Boolean(signature))
    .sort(([signerA], [signerB]) => signerA.toLowerCase().localeCompare(signerB.toLowerCase()))
    .reduce((prev, [_, signature]) => {
      return prev + signature.slice(2)
    }, '0x')
}

export const getMultiSendTxs = async (
  txs: TransactionDetails[],
  chain: ChainInfo,
  safeAddress: string,
  safeVersion: string,
): Promise<MetaTransactionData[]> => {
  const readOnlySafeContract = await getReadOnlyGnosisSafeContract(chain, safeVersion)

  return txs
    .map((tx) => {
      if (!isMultisigDetailedExecutionInfo(tx.detailedExecutionInfo)) return

      const args = extractTxInfo(tx, safeAddress)
      const sigs = getSignatures(args.signatures)

      const data = readOnlySafeContract.encode('execTransaction', [
        args.txParams.to,
        args.txParams.value,
        args.txParams.data,
        args.txParams.operation,
        args.txParams.safeTxGas,
        args.txParams.baseGas,
        args.txParams.gasPrice,
        args.txParams.gasToken,
        args.txParams.refundReceiver,
        sigs,
      ])

      return {
        operation: OperationType.Call,
        to: safeAddress,
        value: '0',
        data,
      }
    })
    .filter(Boolean) as MetaTransactionData[]
}

export const getTxOptions = (params: AdvancedParameters, currentChain: ChainInfo | undefined): TransactionOptions => {
  const txOptions: TransactionOptions = {
    gasLimit: params.gasLimit?.toString(),
    maxFeePerGas: params.maxFeePerGas?.toString(),
    maxPriorityFeePerGas: params.maxPriorityFeePerGas?.toString(),
    nonce: params.userNonce,
  }

  // Some chains don't support EIP-1559 gas price params
  if (currentChain && !hasFeature(currentChain, FEATURES.EIP1559)) {
    txOptions.gasPrice = txOptions.maxFeePerGas
    delete txOptions.maxFeePerGas
    delete txOptions.maxPriorityFeePerGas
  }

  return txOptions
}

export const getQueuedTransactionCount = (txPage?: TransactionListPage): string => {
  if (!txPage) {
    return '0'
  }

  const queuedTxs = txPage.results.filter(isTransactionListItem)

  const queuedTxsByNonce = uniqBy(queuedTxs, (item) =>
    isMultisigExecutionInfo(item.transaction.executionInfo) ? item.transaction.executionInfo.nonce : '',
  )

  if (txPage.next) {
    return `> ${queuedTxsByNonce.length}`
  }

  return queuedTxsByNonce.length.toString()
}

export const getTxOrigin = (app?: Partial<SafeAppData>): string | undefined => {
  if (!app) return

  const MAX_ORIGIN_LENGTH = 200
  const { url = '', name = '' } = app
  let origin: string | undefined

  try {
    // Must include empty string to avoid including the length of `undefined`
    const maxUrlLength = MAX_ORIGIN_LENGTH - JSON.stringify({ url: '', name: '' }).length
    const trimmedUrl = url.slice(0, maxUrlLength)

    const maxNameLength = Math.max(0, maxUrlLength - trimmedUrl.length)
    const trimmedName = name.slice(0, maxNameLength)

    origin = JSON.stringify({ url: trimmedUrl, name: trimmedName })
  } catch (e) {
    logError(Errors._808, e)
  }

  return origin
}

export const hasEnoughSignatures = (tx: SafeTransaction, safe: SafeInfo) => tx.signatures.size >= safe.threshold

const MULTISEND_SIGNATURE_HASH = id('multiSend(bytes)').slice(0, 10)

export const decodeSafeTxToBaseTransactions = (safeTx: SafeTransaction): BaseTransaction[] => {
  const txs: BaseTransaction[] = []
  const safeTxData = safeTx.data.data
  if (safeTxData.startsWith(MULTISEND_SIGNATURE_HASH)) {
    txs.push(...decodeMultiSendTxs(safeTxData))
  } else {
    txs.push({
      data: safeTxData,
      value: safeTx.data.value,
      to: safeTx.data.to,
    })
  }
  return txs
}

export const decodeMultiSendTxs = (encodedMultiSendData: string): BaseTransaction[] =>
  decodeMultiSendStrict(encodedMultiSendData).map(({ to, value, data }) => ({ to, value, data }))

export const isRejectionTx = (tx?: SafeTransaction) => {
  return !!tx && !!tx.data.data && !!isEmptyHexData(tx.data.data) && tx.data.value === '0'
}

export const isTrustedTx = (tx: TransactionSummary) => {
  return (
    isMultisigExecutionInfo(tx.executionInfo) ||
    isModuleDetailedExecutionInfo(tx.executionInfo) ||
    !isTransferTxInfo(tx.txInfo) ||
    !isERC20Transfer(tx.txInfo.transferInfo) ||
    Boolean(tx.txInfo.transferInfo.trusted)
  )
}

export const getTxKeyFromTxId = (txId: string) => {
  let split = txId.split('_')
  if (split.length !== 3) return

  return split[2]
}

export const enrichTransactionDetailsFromHistory = (details: TransactionDetails, executedTx: TxHistoryItem) => {
  const expected = buildMultisigTxId(details.safeAddress, details.detailedExecutionInfo.safeTxHash)
  if (
    normalizeTxId(details.txId) !== expected ||
    normalizeTxId(executedTx.txId) !== expected ||
    executedTx.safeTxHash.toLowerCase() !== details.detailedExecutionInfo.safeTxHash.toLowerCase()
  )
    return false
  details.txStatus = TransactionStatus.SUCCESS
  details.txHash = executedTx.txHash
  details.executedAt = executedTx.timestamp
  details.detailedExecutionInfo.safeTxHash = executedTx.safeTxHash
  details.detailedExecutionInfo.executor = executedTx.executor ? addressEx(executedTx.executor) : undefined
  return true
}

export const partiallyDecodedTransaction = (executedTx: TxHistoryItem, safeAddress: string): DetailedTransaction => {
  const { decodedTxData: data, executor, timestamp } = executedTx
  const nonce = data?.nonce ?? executedTx.nonce ?? 0
  const dataByteLength = data?.data ? Buffer.byteLength(data.data) : 0
  const dataSize = dataByteLength >= 2 ? Math.floor((dataByteLength - 2) / 2) : 0
  const txInfo = {
    type: TransactionInfoType.CUSTOM as const,
    to: addressEx(data?.to ?? '0x'),
    dataSize: dataSize.toString(),
    value: data?.value ?? '0',
    isCancellation: false,
  }

  return {
    type: TransactionListItemType.TRANSACTION,
    conflictType: ConflictType.NONE,
    transaction: {
      id: executedTx.txId,
      timestamp: timestamp ?? 0,
      txStatus: TransactionStatus.SUCCESS,
      txInfo,
      executionInfo: {
        type: DetailedExecutionInfoType.MULTISIG,
        nonce,
        confirmationsRequired: 0,
        confirmationsSubmitted: 1,
        missingSigners: [],
      },
    },
    details: {
      safeAddress: safeAddress,
      txId: executedTx.txId,
      executedAt: timestamp,
      txStatus: TransactionStatus.SUCCESS,
      txHash: executedTx.txHash,
      txInfo,
      txData: data && {
        hexData: data.data,
        to: addressEx(data.to),
        value: data.value,
        operation: data.operation.valueOf(),
        trustedDelegateCallTarget: false,
      },
      detailedExecutionInfo: {
        type: DetailedExecutionInfoType.MULTISIG,
        submittedAt: 0,
        nonce,
        safeTxGas: data?.safeTxGas.toString() ?? '0',
        baseGas: data?.baseGas.toString() ?? '0',
        gasPrice: data?.gasPrice.toString() ?? '0',
        gasToken: data?.gasToken ?? '',
        refundReceiver: addressEx(data?.refundReceiver ?? '0x'),
        safeTxHash: executedTx.safeTxHash,
        signers: [],
        confirmationsRequired: 0,
        confirmations: [],
        trusted: true,
        executor: executor ? addressEx(executor) : undefined,
      },
    },
  }
}
