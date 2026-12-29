import { type ReactElement, type ReactNode, useState, useContext, useCallback } from 'react'
import useWallet from '@/hooks/wallets/useWallet'
import { Alert } from '@mui/material'
import { useFinalReview } from './useFinalReview'
import type { Draft } from '@/services/tx/batch/draft'
import type { Preimage } from '@/services/tx/batch/calls'
import madProps from '@/utils/mad-props'
import DecodedTx from '../DecodedTx'
import ExecuteCheckbox from '../ExecuteCheckbox'
import { WrongChainWarning } from '../WrongChainWarning'
import { useImmediatelyExecutable, useValidateNonce } from './hooks'
import ExecuteForm from './ExecuteForm'
import SignForm from './SignForm'
import { SafeTxContext } from '@/components/tx-flow/SafeTxProvider'
import ErrorMessage from '../ErrorMessage'
import TxChecks from './TxChecks'
import TxCard from '@/components/tx-flow/common/TxCard'
import ConfirmationTitle, { ConfirmationTitleTypes } from '@/components/tx/SignOrExecuteForm/ConfirmationTitle'
import { useAppSelector } from '@/store'
import { selectSettings } from '@/store/settingsSlice'
import UnknownContractError from './UnknownContractError'
import useDecodeTx from '@/hooks/useDecodeTx'
import { ErrorBoundary } from '@sentry/react'
import ApprovalEditor from '../ApprovalEditor'
import { isDelegateCall } from '@/services/tx/tx-sender/sdk'
import useChainId from '@/hooks/useChainId'
import type { TransactionDetails } from '@safe-global/safe-gateway-typescript-sdk'

export type SubmitCallback = (txId: string, isExecuted?: boolean) => void | Promise<void>

export type SignOrExecuteProps = {
  draft?: Draft
  preimage?: Preimage
  beforeSubmit?: () => void | Promise<void>
  txId?: string
  onSubmit?: SubmitCallback
  children?: ReactNode
  isExecutable?: boolean
  isRejection?: boolean
  isBatch?: boolean
  isBatchable?: boolean
  onlyExecute?: boolean
  disableSubmit?: boolean
  isCreation?: boolean
  txDetails?: TransactionDetails
  origin?: string
}

export const SignOrExecuteForm = ({
  chainId,
  safeTx,
  safeTxError,
  txDetails,
  onSubmit,
  ...props
}: SignOrExecuteProps & {
  chainId: ReturnType<typeof useChainId>
  safeTx: ReturnType<typeof useSafeTx>
  safeTxError: ReturnType<typeof useSafeTxError>
}): ReactElement => {
  const { transactionExecution } = useAppSelector(selectSettings)
  const [shouldExecute, setShouldExecute] = useState<boolean>(transactionExecution)
  const review = useFinalReview(chainId, safeTx, props)
  const wallet = useWallet()
  const signer = wallet?.address.toLowerCase()
  const progress = review.progress
  const count = progress?.signers.length ?? 0
  const nextCount =
    count + (signer && progress?.policy.owners.includes(signer) && !progress.signers.includes(signer) ? 1 : 0)
  const submission = {
    ...props,
    beforeSubmit: review.validate,
    disableSubmit: props.disableSubmit || review.blocked || !!safeTxError,
  }
  const isCreation = !props.txId
  const isNewExecutableTx = useImmediatelyExecutable() && isCreation
  const isCorrectNonce = useValidateNonce(safeTx)
  const [decodedData, decodedDataError, decodedDataLoading] = useDecodeTx(safeTx)
  const isBatchable = props.isBatchable !== false && safeTx && !isDelegateCall(safeTx)

  // If checkbox is checked and the transaction is executable, execute it, otherwise sign it
  const canExecute = isCorrectNonce && (props.isExecutable || isNewExecutableTx)
  const willExecute = (props.onlyExecute || shouldExecute) && canExecute

  const onFormSubmit = useCallback<SubmitCallback>(
    async (txId, isExecuted = false) => {
      await onSubmit?.(txId, isExecuted)
    },
    [onSubmit],
  )

  return (
    <>
      <TxCard>
        {props.children}

        <ErrorBoundary fallback={<div>Error parsing data</div>}>
          {!props.draft && <ApprovalEditor safeTransaction={safeTx} />}
        </ErrorBoundary>

        {review.content}
        <DecodedTx
          tx={safeTx}
          txDetails={txDetails}
          decodedData={decodedData}
          decodedDataError={decodedDataError}
          decodedDataLoading={decodedDataLoading}
          showMultisend={!props.isBatch}
        />
      </TxCard>

      <TxCard>
        <TxChecks />
      </TxCard>

      <TxCard>
        <ConfirmationTitle
          variant={willExecute ? ConfirmationTitleTypes.execute : ConfirmationTitleTypes.sign}
          isCreation={isCreation}
        />

        {safeTxError && (
          <ErrorMessage error={safeTxError}>
            This transaction will most likely fail. To save gas costs, avoid confirming the transaction.
          </ErrorMessage>
        )}

        {canExecute && !props.onlyExecute && <ExecuteCheckbox onChange={setShouldExecute} />}

        {progress && (
          <Alert severity="info">
            {count}/{progress.policy.threshold} verified.{' '}
            {willExecute
              ? 'Submit for execution. Funds can move once the transaction succeeds.'
              : 'After approval: ' +
                nextCount +
                '/' +
                progress.policy.threshold +
                '. This step does not execute the transaction. Contract wallets submit an on-chain approval and pay gas.'}
          </Alert>
        )}
        <WrongChainWarning />

        <UnknownContractError />

        {willExecute ? (
          <ExecuteForm
            {...submission}
            safeTx={safeTx}
            isCreation={isCreation}
            onSubmit={onFormSubmit}
            txDetails={txDetails}
          />
        ) : (
          <SignForm
            {...submission}
            safeTx={safeTx}
            isBatchable={isBatchable}
            isCreation={isCreation}
            onSubmit={onFormSubmit}
            txDetails={txDetails}
          />
        )}
      </TxCard>
    </>
  )
}

const useSafeTx = () => useContext(SafeTxContext).safeTx
const useSafeTxError = () => useContext(SafeTxContext).safeTxError

export default madProps(SignOrExecuteForm, {
  chainId: useChainId,
  safeTx: useSafeTx,
  safeTxError: useSafeTxError,
})
