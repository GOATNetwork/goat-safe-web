import { ExecutionRetry } from '../ExecutionRetry'
import { ReviewedCalls } from './ReviewedCalls'
import { SignatureIssues } from '../SignatureIssues'
import { SignedFiles } from '@/components/transactions/SignedFiles'
import { useAppSelector } from '@/store'
import useSafeInfo from '@/hooks/useSafeInfo'
import React, { type ReactElement } from 'react'
import type { TransactionSummary } from '@safe-global/safe-gateway-typescript-sdk'
import { Operation, TransactionStatus } from '@safe-global/safe-gateway-typescript-sdk'
import { Alert, Box } from '@mui/material'

import TxSigners from '@/components/transactions/TxSigners'
import Summary from '@/components/transactions/TxDetails/Summary'
import TxData from '@/components/transactions/TxDetails/TxData'
import {
  isAwaitingExecution,
  isExpiredProposal,
  isModuleExecutionInfo,
  isMultiSendTxInfo,
  isMultisigDetailedExecutionInfo,
  isMultisigExecutionInfo,
  isTxQueued,
  type TransactionDetails,
} from '@/utils/transaction-guards'
import { InfoDetails } from '@/components/transactions/InfoDetails'
import EthHashInfo from '@/components/common/EthHashInfo'
import css from './styles.module.css'
import { ErrorBoundary } from '@sentry/react'
import ExecuteTxButton from '@/components/transactions/ExecuteTxButton'
import SignTxButton from '@/components/transactions/SignTxButton'
import RejectTxButton from '@/components/transactions/RejectTxButton'
import { DelegateCallWarning, UnsignedWarning } from '@/components/transactions/Warning'
import Multisend from '@/components/transactions/TxDetails/TxData/DecodedData/Multisend'
import useIsPending from '@/hooks/useIsPending'
import { isTrustedTx } from '@/utils/transactions'
import { useSafeTransactionFromDetails } from '@/hooks/useConvertTx'

export const NOT_AVAILABLE = 'n/a'

type TxDetailsProps = {
  txSummary: TransactionSummary
  txDetails: TransactionDetails
}

const TxDetailsBlock = ({ txSummary, txDetails }: TxDetailsProps): ReactElement => {
  const isPending = useIsPending(txSummary.id, txSummary.txStatus)
  const { safe, safeAddress } = useSafeInfo()
  const expired = isExpiredProposal(txSummary, safe.nonce)
  const isQueue = isTxQueued(txSummary.txStatus) && !expired
  const record = useAppSelector((state) =>
    isQueue ? state.addedTxs[safe.chainId]?.[safeAddress]?.[txDetails.detailedExecutionInfo?.safeTxHash] : undefined,
  )
  const approvals = record?.approvals
  const conflicts = record?.isolated?.filter((i) => i.reason === 'conflict') ?? []
  const awaitingExecution = isAwaitingExecution(txSummary.txStatus)
  const isUnsigned =
    isMultisigExecutionInfo(txSummary.executionInfo) && txSummary.executionInfo.confirmationsSubmitted === 0

  const isUntrusted =
    isMultisigDetailedExecutionInfo(txDetails.detailedExecutionInfo) &&
    txDetails.detailedExecutionInfo.trusted === false

  const isTrustedTransfer = isTrustedTx(txSummary)

  const safeTx = useSafeTransactionFromDetails(isQueue ? txDetails : undefined)
  const missing = [
    txDetails.executedAt == null && 'block time',
    !txDetails.detailedExecutionInfo?.executor && 'executor',
  ].filter(Boolean)

  return (
    <>
      {/* /Details */}
      <div className={`${css.details} ${isUnsigned ? css.noSigners : ''}`}>
        <div className={css.txData}>
          {txDetails.txStatus === TransactionStatus.SUCCESS && missing.length > 0 && (
            <Alert severity="info">
              Execution confirmed. The network did not return the {missing.join(' or ')}. We’ll check again
              automatically.
            </Alert>
          )}
          {expired && (
            <Alert severity="info">
              This Safe has already used nonce {txDetails.detailedExecutionInfo.nonce}. This proposal is read-only. No
              matching execution has been verified.
            </Alert>
          )}
          {txDetails.verificationError && (
            <Box p={2} color="error.main" role="alert">
              Signatures not counted. {txDetails.verificationError}. Refresh to verify again.
            </Box>
          )}
          <ExecutionRetry chainId={safe.chainId} txId={txDetails.txId} />
          <SignatureIssues issues={[...(txDetails.signatureIssues ?? []), ...conflicts]} />
          <ReviewedCalls details={txDetails} chainId={safe.chainId} />
          {isQueue && safeTx && txDetails.txData && !isUnsigned && !txDetails.verificationError && (
            <Box p={2}>
              <SignedFiles tx={safeTx} />
            </Box>
          )}
          {isQueue &&
            Object.values(approvals ?? {})
              .filter((item) => item.status !== 'confirmed')
              .map((item) => (
                <Box p={2} key={item.txHash} sx={{ overflowWrap: 'anywhere' }}>
                  On-chain approval ({item.status}) · {item.txHash}
                </Box>
              ))}

          <ErrorBoundary fallback={<div>Error parsing data</div>}>
            {txDetails.txStatus === TransactionStatus.SUCCESS && !txDetails.txData ? (
              <Box p={2}>
                Call details are unavailable. Use the transaction hash to check the execution on the explorer.
              </Box>
            ) : (
              <TxData txDetails={txDetails} trusted={isTrustedTransfer} />
            )}
          </ErrorBoundary>
        </div>

        {/* Module information*/}
        {isModuleExecutionInfo(txSummary.executionInfo) && (
          <div className={css.txModule}>
            <InfoDetails title="Module:">
              <EthHashInfo
                address={txSummary.executionInfo.address.value}
                shortAddress={false}
                showCopyButton
                hasExplorer
              />
            </InfoDetails>
          </div>
        )}

        <div className={css.txSummary}>
          {isUntrusted && !isPending && <UnsignedWarning />}

          {txDetails.txData?.operation === Operation.DELEGATE && (
            <div className={css.delegateCall}>
              <DelegateCallWarning showWarning={!txDetails.txData.trustedDelegateCallTarget} />
            </div>
          )}
          <Summary txDetails={txDetails} />
        </div>

        {isMultiSendTxInfo(txDetails.txInfo) && (
          <div className={`${css.multiSend}`}>
            <ErrorBoundary fallback={<div>Error parsing data</div>}>
              <Multisend txData={txDetails.txData} />
            </ErrorBoundary>
          </div>
        )}
      </div>

      {/* Signers */}
      {!isUnsigned && (
        <div className={css.txSigners}>
          <TxSigners txDetails={txDetails} txSummary={txSummary} />
          {isQueue && (
            <Box display="flex" alignItems="center" justifyContent="center" gap={1} mt={2}>
              {awaitingExecution ? (
                <ExecuteTxButton txSummary={txSummary} txDetails={txDetails} />
              ) : (
                <SignTxButton txSummary={txSummary} txDetails={txDetails} />
              )}
              <RejectTxButton txSummary={txSummary} />
            </Box>
          )}
        </div>
      )}
    </>
  )
}

const TxDetails = ({
  txSummary,
  txDetails,
}: {
  txSummary: TransactionSummary
  txDetails: TransactionDetails
}): ReactElement => {
  return (
    <div className={css.container}>
      <TxDetailsBlock txSummary={txSummary} txDetails={txDetails} />
    </div>
  )
}

export default TxDetails
