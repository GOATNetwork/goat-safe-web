import { SignedFileDialog, SignedFiles } from '@/components/transactions/SignedFiles'
import ErrorMessage from '@/components/tx/ErrorMessage'
import { useRouter } from 'next/router'
import useChainId from '@/hooks/useChainId'
import useSafeAddress from '@/hooks/useSafeAddress'
import useSafeInfo from '@/hooks/useSafeInfo'
import type { Label } from '@safe-global/safe-gateway-typescript-sdk'
import { LabelValue } from '@safe-global/safe-gateway-typescript-sdk'
import { type ReactElement, useEffect, useState } from 'react'
import { TxListGrid } from '@/components/transactions/TxList'
import ExpandableTransactionItem, {
  TransactionSkeleton,
} from '@/components/transactions/TxListItem/ExpandableTransactionItem'
import GroupLabel from '../GroupLabel'
import { isMultisigDetailedExecutionInfo, isTxQueued, type DetailedTransaction } from '@/utils/transaction-guards'
import { useAppSelector } from '@/store'
import { selectAddedTx } from '@/store/addedTxsSlice'
import { resolveTransaction } from '@/services/tx/resolveTransaction'
import { decodeTransactionMagicLink } from '@/services/tx/txMagicLink'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { prepareSignedFile } from '@/services/tx/signedFiles'
import useAsync from '@/hooks/useAsync'
import { selectTxFromHistory, selectTxHistory } from '@/store/txHistorySlice'
import { sameAddress } from '@/utils/addresses'
import { buildMultisigTxId, normalizeTxId } from '@/utils/tx-id'

const SingleTxGrid = ({ tx }: { tx: DetailedTransaction }): ReactElement => {
  const txDetails = tx.details

  // Show a label for the transaction if it's a queued transaction
  const { safe } = useSafeInfo()
  const nonce = isMultisigDetailedExecutionInfo(txDetails?.detailedExecutionInfo)
    ? txDetails?.detailedExecutionInfo.nonce
    : -1
  const label = nonce === safe.nonce ? LabelValue.Next : nonce > safe.nonce ? LabelValue.Queued : undefined

  return (
    <TxListGrid>
      {label && isTxQueued(txDetails.txStatus) ? <GroupLabel item={{ label } as Label} /> : null}

      <ExpandableTransactionItem item={tx} txDetails={txDetails} />
    </TxListGrid>
  )
}

const TransactionLookup = ({ transactionKey }: { transactionKey?: string }) => {
  const { data, error } = useAppSelector(selectTxHistory)
  const settled = data !== undefined || error !== undefined
  const [canImport, setCanImport] = useState(settled)

  // A retry clears the last error. Keep the dialog and its unsaved files mounted for this proposal.
  useEffect(() => {
    if (settled) setCanImport(true)
  }, [settled])

  if (!canImport) return <TransactionSkeleton />

  return (
    <div>
      {data === undefined && (
        <ErrorMessage>Unable to check the transaction history. We’ll retry automatically.</ErrorMessage>
      )}
      <p>This transaction is not saved on this device. Ask a signer for a signed file or Smart Link.</p>
      <SignedFiles expectedHash={transactionKey} />
    </div>
  )
}

const LoadedSingleTx = ({ safe, safeAddress }: Pick<ReturnType<typeof useSafeInfo>, 'safe' | 'safeAddress'>) => {
  const router = useRouter()
  const { id } = router.query
  const rawId = Array.isArray(id) ? id[0] : id
  const transactionId = rawId && normalizeTxId(rawId)
  const transactionKey = transactionId?.split('_')[2]
  const encoded = router.query.tx
  const provider = useWeb3ReadOnly()

  const transaction = useAppSelector((state) => selectAddedTx(state, safe.chainId, safeAddress, transactionKey ?? ''))
  const executedTx = useAppSelector((state) => selectTxFromHistory(state, transactionId))
  const validId = !!transactionKey && transactionId === buildMultisigTxId(safeAddress, transactionKey)

  const [entry, setEntry] = useState<DetailedTransaction>()
  const [txDetailsError, setTxDetailsError] = useState<Error | undefined>(undefined)

  useEffect(() => {
    setEntry(undefined)
    setTxDetailsError(undefined)
  }, [safeAddress, transactionId, safe.chainId])

  useEffect(() => {
    let stale = false
    if (encoded || !safeAddress || !validId || (!transaction && !executedTx)) return

    resolveTransaction(safeAddress, safe, transactionKey, transaction, executedTx)
      .then((result) => {
        if (!stale) {
          if (!result) throw new Error('The transaction does not match this Safe or transaction ID.')
          setTxDetailsError(undefined)
          setEntry((previous) => (previous?.details === result.details ? previous : result))
        }
      })
      .catch((error) => {
        if (!stale) setTxDetailsError(error)
      })
    return () => {
      stale = true
    }
  }, [safeAddress, transaction, safe, validId, executedTx, transactionKey, provider, encoded])

  const [link, linkError] = useAsync(async () => {
    if (!encoded || !safeAddress || !provider) return
    const tx = typeof encoded === 'string' && decodeTransactionMagicLink(encoded)
    if (!tx || !(tx.signatures instanceof Map)) throw new Error('Invalid Smart Link')
    const file = await prepareSignedFile(provider, { safeAddress, chainId: safe.chainId }, tx, undefined, 'strict')
    return { file, encoded, safeAddress }
  }, [encoded, safeAddress, safe.chainId, provider])
  if (encoded) {
    if (linkError)
      return (
        <>
          <ErrorMessage error={linkError}>Unable to verify Smart Link</ErrorMessage>
          <SignedFiles />
        </>
      )
    if (
      link &&
      link.encoded === encoded &&
      link.safeAddress === safeAddress &&
      link.file.scope.chainId === safe.chainId
    ) {
      const close = () => {
        const query: typeof router.query = { ...router.query, id: 'multisig_' + safeAddress + '_' + link.file.hash }
        delete query.tx
        void router.replace({ query })
      }
      return (
        <SignedFileDialog
          key={link.encoded}
          initial={[{ name: 'Smart Link', text: link.file.text }]}
          expectedHash={link.file.hash}
          close={close}
        />
      )
    }
    return <TransactionSkeleton />
  }

  if (transactionId && !validId) {
    return <ErrorMessage>This transaction ID does not match the selected Safe.</ErrorMessage>
  }

  if ((transaction || executedTx) && txDetailsError) {
    return <ErrorMessage error={txDetailsError}>Failed to load transaction</ErrorMessage>
  }

  if ((transaction || executedTx) && entry && normalizeTxId(entry.details.txId) === transactionId) {
    return <SingleTxGrid tx={entry} />
  }

  if (router.isReady && !transaction && !executedTx) {
    return <TransactionLookup key={`${safe.chainId}:${safeAddress}:${transactionId}`} transactionKey={transactionKey} />
  }

  // Loading skeleton
  return <TransactionSkeleton />
}

const SingleTx = () => {
  const address = useSafeAddress()
  const chainId = useChainId()
  const { safe, safeAddress, safeLoaded } = useSafeInfo()

  // The router can switch before Redux. Never resolve an ID or Smart Link with the previous Safe.
  if (!safeLoaded || (address && (!sameAddress(address, safeAddress) || chainId !== safe.chainId))) {
    return <TransactionSkeleton />
  }
  return <LoadedSingleTx key={`${safe.chainId}:${safeAddress}`} safe={safe} safeAddress={safeAddress} />
}

export default SingleTx
