import { SignedFiles } from '@/components/transactions/SignedFiles'
import ErrorMessage from '@/components/tx/ErrorMessage'
import { useRouter } from 'next/router'
import useSafeInfo from '@/hooks/useSafeInfo'
import type { Label, Transaction } from '@safe-global/safe-gateway-typescript-sdk'
import { LabelValue } from '@safe-global/safe-gateway-typescript-sdk'
import { type ReactElement, useEffect, useState } from 'react'
import { enrichTransactionDetailsFromHistory, makeTxFromDetails } from '@/utils/transactions'
import { TxListGrid } from '@/components/transactions/TxList'
import ExpandableTransactionItem, {
  TransactionSkeleton,
} from '@/components/transactions/TxListItem/ExpandableTransactionItem'
import GroupLabel from '../GroupLabel'
import { isMultisigDetailedExecutionInfo, type TransactionDetails } from '@/utils/transaction-guards'
import { useAppSelector } from '@/store'
import { selectAddedTx } from '@/store/addedTxsSlice'
import { verifiedDetails } from '@/services/tx/verifiedDetails'
import { decodeTransactionMagicLink } from '@/services/tx/txMagicLink'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { prepareSignedFile } from '@/services/tx/signedFiles'
import { SignedFileDialog } from '@/components/transactions/SignedFiles'
import useAsync from '@/hooks/useAsync'
import { selectTxFromHistory } from '@/store/txHistorySlice'
import { normalizeTxId } from '@/utils/tx-id'

const SingleTxGrid = ({ txDetails }: { txDetails: TransactionDetails }): ReactElement => {
  const tx: Transaction = makeTxFromDetails(txDetails)

  // Show a label for the transaction if it's a queued transaction
  const { safe } = useSafeInfo()
  const nonce = isMultisigDetailedExecutionInfo(txDetails?.detailedExecutionInfo)
    ? txDetails?.detailedExecutionInfo.nonce
    : -1
  const label = nonce === safe.nonce ? LabelValue.Next : nonce > safe.nonce ? LabelValue.Queued : undefined

  return (
    <TxListGrid>
      {label ? <GroupLabel item={{ label } as Label} /> : null}

      <ExpandableTransactionItem item={tx} txDetails={txDetails} />
    </TxListGrid>
  )
}

const SingleTx = () => {
  const router = useRouter()
  const { id } = router.query
  const transactionId = Array.isArray(id) ? id[0] : id
  const transactionKey = transactionId ? normalizeTxId(transactionId).split('_')[2] : undefined
  const encoded = router.query.tx
  const provider = useWeb3ReadOnly()

  const { safe, safeAddress, safeLoaded } = useSafeInfo()
  const transaction = useAppSelector((state) => selectAddedTx(state, safe.chainId, safeAddress, transactionKey ?? ''))
  const executedTx = useAppSelector((state) => selectTxFromHistory(state, transactionId))

  const [txDetails, setTxDetails] = useState<TransactionDetails | undefined>(undefined)
  const [txDetailsError, setTxDetailsError] = useState<Error | undefined>(undefined)

  useEffect(() => {
    setTxDetails(undefined)
    setTxDetailsError(undefined)
  }, [safeAddress, transactionId, safe.chainId])

  useEffect(() => {
    let stale = false
    if (!safeAddress || !transaction || !transactionId) return

    verifiedDetails(safeAddress, transaction, safe, transactionKey ?? '', transactionId)
      .then((details) => {
        if (executedTx) {
          enrichTransactionDetailsFromHistory(details, executedTx)
        }
        return details
      })
      .then((details) => {
        if (!stale) {
          setTxDetailsError(undefined)
          setTxDetails(details)
        }
      })
      .catch((error) => {
        if (!stale) setTxDetailsError(error)
      })
    return () => {
      stale = true
    }
  }, [safeAddress, transaction, safe, transactionId, executedTx, transactionKey, provider])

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
    if (link && link.encoded === encoded && link.safeAddress === safeAddress) {
      const close = () => {
        const query: typeof router.query = { ...router.query, id: 'multisig_' + safeAddress + '_' + link.file.hash }
        delete query.tx
        void router.replace({ query })
      }
      return (
        <SignedFileDialog
          key={link.file.hash}
          initial={[{ name: 'Smart Link', text: link.file.text }]}
          expectedHash={link.file.hash}
          close={close}
        />
      )
    }
    return <TransactionSkeleton />
  }

  if (transaction && txDetailsError) {
    return <ErrorMessage error={txDetailsError}>Failed to load transaction</ErrorMessage>
  }

  if (transaction && txDetails && transactionId && normalizeTxId(txDetails.txId) === normalizeTxId(transactionId)) {
    return <SingleTxGrid txDetails={txDetails} />
  }

  if (router.isReady && safeLoaded && !transaction) {
    return (
      <div>
        <p>This transaction is not saved on this device. Ask a signer for a signed file or Smart Link.</p>
        <SignedFiles expectedHash={transactionKey} />
      </div>
    )
  }

  // Loading skeleton
  return <TransactionSkeleton />
}

export default SingleTx
