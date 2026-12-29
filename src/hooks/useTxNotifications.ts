import { nativePaymentSummary } from '@/utils/nativeTransfer'
import { claimSuccess } from '@/services/tx/successNotice'
import { selectChains } from '@/store/chainsSlice'
import { selectTxFromHistory } from '@/store/txHistorySlice'
import { useEffect, useMemo, useRef } from 'react'
import { formatError } from '@/utils/formatters'
import type { LinkProps } from 'next/link'
import { selectNotifications, showNotification } from '@/store/notificationsSlice'
import { useAppDispatch, useAppSelector } from '@/store'
import { TxEvent, txSubscribe } from '@/services/tx/txEvents'
import { AppRoutes } from '@/config/routes'
import { useCurrentChain } from './useChains'
import useTxQueue from './useTxQueue'
import { isSignableBy } from '@/utils/transaction-guards'
import { type ChainInfo, TransactionStatus } from '@safe-global/safe-gateway-typescript-sdk'
import { selectPendingTxs } from '@/store/pendingTxsSlice'
import useIsSafeOwner from '@/hooks/useIsSafeOwner'
import useWallet from './wallets/useWallet'
import useSafeAddress from './useSafeAddress'
import { getExplorerLink } from '@/utils/gateway'

const TxNotifications = {
  [TxEvent.SIGN_FAILED]: 'Failed to sign. Please try again.',
  [TxEvent.PROPOSED]: 'Successfully added to queue.',
  [TxEvent.PROPOSE_FAILED]: 'Failed to add to queue. Please try again.',
  [TxEvent.SIGNATURE_PROPOSED]: 'Successfully signed.',
  [TxEvent.SIGNATURE_PROPOSE_FAILED]: 'Failed to send signature. Please try again.',
  [TxEvent.EXECUTING]: 'Confirm the execution in your wallet.',
  [TxEvent.PROCESSING]: 'Validating...',
  [TxEvent.PROCESSING_MODULE]: 'Validating module interaction...',
  [TxEvent.ONCHAIN_SIGNATURE_REQUESTED]: 'Approval submitted. Waiting for confirmation on the Safe.',
  [TxEvent.ONCHAIN_SIGNATURE_SUCCESS]: 'On-chain approval verified on the Safe.',
  [TxEvent.PROCESSED]: 'Successfully validated. Indexing...',
  [TxEvent.REVERTED]: 'Reverted. Please check your gas settings.',
  [TxEvent.SUCCESS]: 'Successfully executed.',
  [TxEvent.FAILED]: 'Failed.',
}

enum Variant {
  INFO = 'info',
  SUCCESS = 'success',
  ERROR = 'error',
}

const successEvents = [TxEvent.PROPOSED, TxEvent.SIGNATURE_PROPOSED, TxEvent.ONCHAIN_SIGNATURE_SUCCESS, TxEvent.SUCCESS]

export const getTxLink = (
  txId: string,
  chain: ChainInfo,
  safeAddress: string,
): { href: LinkProps['href']; title: string } => {
  return {
    href: {
      pathname: AppRoutes.transactions.tx,
      query: { id: txId, safe: `${chain?.shortName}:${safeAddress}` },
    },
    title: 'View transaction',
  }
}

const useTxNotifications = (): void => {
  const dispatch = useAppDispatch()
  const chain = useCurrentChain()
  const chains = useAppSelector(selectChains).data
  const safeAddress = useSafeAddress()

  /**
   * Show notifications of a transaction's lifecycle
   */

  useEffect(() => {
    if (!chain) return

    const entries = Object.entries(TxNotifications) as [keyof typeof TxNotifications, string][]

    const unsubFns = entries.map(([event, baseMessage]) =>
      txSubscribe(event, async (detail) => {
        const isError = 'error' in detail
        const isSuccess = successEvents.includes(event)
        let message = isError ? `${baseMessage} ${formatError(detail.error)}` : baseMessage
        const txId = 'txId' in detail ? detail.txId : undefined
        const txHash = 'txHash' in detail ? detail.txHash : undefined
        const groupKey = 'groupKey' in detail && detail.groupKey ? detail.groupKey : txId || ''

        const sourceChain =
          'chainId' in detail && detail.chainId ? chains.find((c) => c.chainId === detail.chainId) : chain
        const sourceSafe = ('safeAddress' in detail && detail.safeAddress) || safeAddress
        if (event === TxEvent.PROCESSED && txId && dispatch((_, getState) => selectTxFromHistory(getState(), txId)))
          return
        let humanDescription = 'Transaction'
        if (event === TxEvent.SUCCESS && 'safeTxHash' in detail) {
          const id = detail.chainId ?? chain.chainId
          if (!(await claimSuccess(id, sourceSafe, detail.safeTxHash))) return
          const data = detail.decodedTxData
          const payment =
            data &&
            nativePaymentSummary(
              { operation: data.operation, hexData: data.data, to: { value: data.to }, value: data.value },
              sourceChain?.nativeCurrency,
            )
          if (payment) message += ' ' + payment
          const nonce = detail.nonce === undefined ? '' : ' · Nonce ' + detail.nonce
          humanDescription =
            'Safe ' +
            sourceSafe.slice(0, 6) +
            '…' +
            sourceSafe.slice(-4) +
            nonce +
            ' · ' +
            detail.safeTxHash.slice(0, 10) +
            '…'
        }

        dispatch(
          showNotification({
            title: humanDescription,
            message,
            detailedMessage: isError ? detail.error.message : undefined,
            groupKey,
            variant: isError ? Variant.ERROR : isSuccess ? Variant.SUCCESS : Variant.INFO,
            link:
              txId && sourceChain
                ? getTxLink(txId, sourceChain, sourceSafe)
                : txHash && sourceChain
                ? getExplorerLink(txHash, sourceChain.blockExplorerUriTemplate)
                : undefined,
          }),
        )
      }),
    )

    return () => {
      unsubFns.forEach((unsub) => unsub())
    }
  }, [dispatch, safeAddress, chain, chains])

  /**
   * If there's at least one transaction awaiting confirmations, show a notification for it
   */

  const { data } = useTxQueue()
  const isOwner = useIsSafeOwner()
  const pendingTxs = useAppSelector(selectPendingTxs)
  const notifications = useAppSelector(selectNotifications)
  const wallet = useWallet()
  const notifiedAwaitingTxIds = useRef<Array<string>>([])

  const txsAwaitingConfirmation = useMemo(() => {
    if (!data) {
      return []
    }

    return data.filter(({ transaction }) => {
      const isAwaitingConfirmations = transaction.txStatus === TransactionStatus.AWAITING_CONFIRMATIONS
      const isPending = !!pendingTxs[transaction.id]
      const canSign = isSignableBy(transaction, wallet?.address || '')
      return isAwaitingConfirmations && !isPending && canSign
    })
  }, [data, pendingTxs, wallet?.address])

  useEffect(() => {
    if (!isOwner || txsAwaitingConfirmation.length === 0) {
      return
    }

    const txId = txsAwaitingConfirmation[0].transaction.id
    const hasNotified = notifiedAwaitingTxIds.current.includes(txId)

    if (hasNotified) {
      return
    }

    dispatch(
      showNotification({
        variant: 'info',
        message: 'A transaction requires your confirmation.',
        link: chain && getTxLink(txId, chain, safeAddress),
        groupKey: txId,
      }),
    )

    notifiedAwaitingTxIds.current.push(txId)
  }, [chain, dispatch, isOwner, notifications, safeAddress, txsAwaitingConfirmation])
}

export default useTxNotifications
