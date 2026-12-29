import { nativePaymentSummary } from '@/utils/nativeTransfer'
import { useCurrentChain } from '@/hooks/useChains'
import TxShareLink from '../TxShareLink'
import { useSafeTransactionFromDetails } from '@/hooks/useConvertTx'
import { type Palette } from '@mui/material'
import { Box, CircularProgress, Typography } from '@mui/material'
import type { ReactElement } from 'react'
import { type Transaction, TransactionStatus } from '@safe-global/safe-gateway-typescript-sdk'

import TxInfo from '@/components/transactions/TxInfo'
import SignTxButton from '@/components/transactions/SignTxButton'
import ExecuteTxButton from '@/components/transactions/ExecuteTxButton'
import css from './styles.module.css'
import useSafeInfo from '@/hooks/useSafeInfo'
import {
  isAwaitingExecution,
  isExpiredProposal,
  isMultisigExecutionInfo,
  isTxQueued,
  type TransactionDetails,
} from '@/utils/transaction-guards'
import useTransactionStatus from '@/hooks/useTransactionStatus'
import TxType from '@/components/transactions/TxType'
import TxConfirmations from '../TxConfirmations'
import useIsPending from '@/hooks/useIsPending'
import classNames from 'classnames'
import { isTrustedTx } from '@/utils/transactions'
import UntrustedTxWarning from '../UntrustedTxWarning'

const getStatusColor = (value: TransactionStatus, palette: Palette | Record<string, Record<string, string>>) => {
  switch (value) {
    case TransactionStatus.SUCCESS:
      return palette.success.main
    case TransactionStatus.FAILED:
    case TransactionStatus.CANCELLED:
      return palette.error.main
    case TransactionStatus.AWAITING_CONFIRMATIONS:
    case TransactionStatus.AWAITING_EXECUTION:
      return palette.warning.main
    default:
      return palette.primary.main
  }
}

type TxSummaryProps = {
  isGrouped?: boolean
  item: Transaction
  txDetails: TransactionDetails
}

const TxSummary = ({ item, txDetails, isGrouped }: TxSummaryProps): ReactElement => {
  const tx = item.transaction
  const currency = useCurrentChain()?.nativeCurrency
  const payment = !txDetails.verificationError && nativePaymentSummary(txDetails.txData, currency)
  const { safe } = useSafeInfo()
  const expired = isExpiredProposal(tx, safe.nonce)
  const txStatusLabel = useTransactionStatus(tx)
  const isPending = useIsPending(tx.id, tx.txStatus)
  const isQueue = isTxQueued(tx.txStatus) && !expired
  const safeTx = useSafeTransactionFromDetails(isQueue ? txDetails : undefined)
  const awaitingExecution = isAwaitingExecution(tx.txStatus)
  const nonce = isMultisigExecutionInfo(tx.executionInfo) ? tx.executionInfo.nonce : undefined
  const requiredConfirmations = isMultisigExecutionInfo(tx.executionInfo)
    ? tx.executionInfo.confirmationsRequired
    : undefined
  const submittedConfirmations = isMultisigExecutionInfo(tx.executionInfo)
    ? tx.executionInfo.confirmationsSubmitted
    : undefined

  const displayConfirmations = isQueue && !!submittedConfirmations && !!requiredConfirmations

  const isTrusted = isTrustedTx(tx)

  return (
    <Box
      data-testid="transaction-item"
      className={classNames(css.gridContainer, isQueue ? css.columnTemplate : css.columnTemplateTxHistory, {})}
      id={tx.id}
    >
      {!isTrusted && (
        <Box data-testid="warning" gridArea="nonce">
          <UntrustedTxWarning />
        </Box>
      )}

      {nonce !== undefined && !isGrouped && (
        <Box data-testid="nonce" gridArea="nonce">
          {nonce}
        </Box>
      )}

      <Box
        data-testid="tx-type"
        gridArea="type"
        className={classNames(css.columnWrap, { [css.untrusted]: !isTrusted })}
      >
        <TxType tx={tx} details={txDetails} />
      </Box>

      <Box
        data-testid="tx-info"
        gridArea="info"
        className={classNames(css.columnWrap, { [css.untrusted]: !isTrusted })}
      >
        {txDetails.batchCalls?.length ? (
          <Typography>Batch · {txDetails.batchCalls.length} calls</Typography>
        ) : payment ? (
          <Typography sx={{ overflowWrap: 'anywhere' }}>{payment}</Typography>
        ) : (
          <TxInfo info={tx.txInfo} />
        )}
      </Box>

      {displayConfirmations && (
        <Box
          gridArea="confirmations"
          display="flex"
          alignItems="center"
          gap={1}
          className={classNames({ [css.untrusted]: !isTrusted })}
        >
          <TxConfirmations
            submittedConfirmations={submittedConfirmations}
            requiredConfirmations={requiredConfirmations}
          />
        </Box>
      )}

      {isQueue && !txDetails.verificationError && (
        <Box
          gridArea="actions"
          display="flex"
          justifyContent={{ sm: 'center' }}
          gap={1}
          className={classNames({ [css.untrusted]: !isTrusted })}
        >
          {safeTx && !!submittedConfirmations && <TxShareLink safeTx={safeTx} />}
          {awaitingExecution ? (
            <ExecuteTxButton txSummary={item.transaction} txDetails={txDetails} compact />
          ) : (
            <SignTxButton txSummary={item.transaction} txDetails={txDetails} compact />
          )}
        </Box>
      )}

      <Box
        data-testid="tx-status"
        gridArea="status"
        marginLeft={{ sm: 'auto' }}
        marginRight={1}
        display="flex"
        alignItems="center"
        gap={1}
        color={({ palette }) => getStatusColor(tx.txStatus, palette)}
        className={classNames({ [css.untrusted]: !isTrusted })}
      >
        {isPending && !expired && <CircularProgress size={14} color="inherit" />}

        <Typography variant="caption" fontWeight="bold" color={({ palette }) => getStatusColor(tx.txStatus, palette)}>
          {txStatusLabel}
        </Typography>
      </Box>
    </Box>
  )
}

export default TxSummary
