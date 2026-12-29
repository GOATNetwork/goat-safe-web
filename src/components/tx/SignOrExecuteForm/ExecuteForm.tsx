import useWalletCanPay from '@/hooks/useWalletCanPay'
import madProps from '@/utils/mad-props'
import { type ReactElement, type SyntheticEvent, useContext, useState, useRef } from 'react'
import { CircularProgress, Box, Button, CardActions, Divider } from '@mui/material'
import classNames from 'classnames'

import ErrorMessage from '@/components/tx/ErrorMessage'
import { trackError, Errors } from '@/services/exceptions'
import { useCurrentChain } from '@/hooks/useChains'
import { getTxOptions } from '@/utils/transactions'
import useIsValidExecution from '@/hooks/useIsValidExecution'
import CheckWallet from '@/components/common/CheckWallet'
import { useIsExecutionLoop, useTxActions } from './hooks'
import type { SignOrExecuteProps } from '.'
import type { SafeTransaction } from '@safe-global/safe-core-sdk-types'
import { TxModalContext } from '@/components/tx-flow'
import { SuccessScreenFlow } from '@/components/tx-flow/flows'
import useGasLimit from '@/hooks/useGasLimit'
import AdvancedParams, { useAdvancedParams } from '../AdvancedParams'
import { asError } from '@/services/exceptions/utils'

import css from './styles.module.css'
import commonCss from '@/components/tx-flow/common/styles.module.css'
import useIsSafeOwner from '@/hooks/useIsSafeOwner'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import NonOwnerError from '@/components/tx/SignOrExecuteForm/NonOwnerError'

export const ExecuteForm = ({
  safeTx,
  txId,
  onSubmit,
  beforeSubmit,
  draft,
  disableSubmit = false,
  onlyExecute,
  isCreation,
  isOwner,
  isExecutionLoop,
  txActions,
}: SignOrExecuteProps & {
  isOwner: ReturnType<typeof useIsSafeOwner>
  isExecutionLoop: ReturnType<typeof useIsExecutionLoop>
  txActions: ReturnType<typeof useTxActions>
  safeTx?: SafeTransaction
}): ReactElement => {
  // Form state
  const [isSubmittable, setIsSubmittable] = useState<boolean>(true)
  const [submitError, setSubmitError] = useState<Error | undefined>()

  // Hooks
  const currentChain = useCurrentChain()
  const { executeTx } = txActions
  const { setTxFlow, txFlow } = useContext(TxModalContext)

  // Estimate gas limit
  const { gasLimit, gasLimitError, execution, gasLimitLoading } = useGasLimit(safeTx)
  const [advancedParams, setAdvancedParams] = useAdvancedParams(gasLimit)

  // Check if transaction will fail
  const { executionValidationError, isValidExecution, isValidExecutionLoading } = useIsValidExecution(
    execution,
    advancedParams.gasLimit,
  )

  const submitted = useRef(false)
  const [callbackError, setCallbackError] = useState<Error>()

  // On modal submit
  const handleSubmit = async (e: SyntheticEvent) => {
    e.preventDefault()

    if (submitted.current || submitDisabled) return
    submitted.current = true
    setIsSubmittable(false)
    setSubmitError(undefined)

    const txOptions = getTxOptions(advancedParams, currentChain)

    let executedTxId: string
    try {
      await beforeSubmit?.()
      executedTxId = await executeTx(
        txOptions,
        safeTx,
        txId,
        execution && draft
          ? {
              ...execution,
              draft: { draftId: draft.draftId, draftDigest: draft.draftDigest, revision: draft.revision },
            }
          : execution,
      )
    } catch (_err) {
      const err = asError(_err)
      trackError(Errors._804, err)
      submitted.current = false
      setIsSubmittable(true)
      setSubmitError(err)
      return
    }

    // On success
    try {
      await onSubmit?.(executedTxId, true)
    } catch (err) {
      // The wallet operation already succeeded. Never retry it to deliver a callback.
      setCallbackError(asError(err))
      return
    }
    setTxFlow(<SuccessScreenFlow txId={executedTxId} />, undefined, false, txFlow)
  }

  const walletCanPay = useWalletCanPay({
    gasLimit: advancedParams.gasLimit,
    maxFeePerGas: advancedParams.maxFeePerGas,
    maxPriorityFeePerGas: advancedParams.maxPriorityFeePerGas,
  })

  const feeMissing =
    currentChain?.chainId === GOAT_MAINNET_CHAIN_ID &&
    (!advancedParams.maxFeePerGas || !advancedParams.maxPriorityFeePerGas || !advancedParams.gasLimit)
  const cannotPropose = !isOwner && !onlyExecute
  const submitDisabled =
    !safeTx ||
    !isSubmittable ||
    disableSubmit ||
    isExecutionLoop ||
    cannotPropose ||
    feeMissing ||
    !walletCanPay ||
    !execution ||
    gasLimitLoading ||
    isValidExecutionLoading ||
    isValidExecution !== true

  return (
    <>
      <form onSubmit={handleSubmit}>
        <div className={classNames(css.params)}>
          <AdvancedParams
            willExecute
            params={advancedParams}
            recommendedGasLimit={gasLimit}
            onFormSubmit={setAdvancedParams}
            gasLimitError={gasLimitError}
          />
        </div>
        {feeMissing && (
          <Box role="status">Waiting for a network fee. Retry or enter the fee in Advanced parameters.</Box>
        )}
        {execution && (
          <Box my={2} sx={{ overflowWrap: 'anywhere' }}>
            <strong>Signatures used for execution ({execution.signers.length})</strong>
            {execution.signers.map((owner) => (
              <div key={owner}>{owner}</div>
            ))}
          </Box>
        )}
        {isValidExecutionLoading && <Box role="status">Simulating execution…</Box>}
        {isValidExecution === true && <Box role="status">Simulation passed</Box>}
        {isValidExecution === false && (
          <ErrorMessage>The Safe returned false during simulation. Execution is disabled.</ErrorMessage>
        )}
        {/* Error messages */}
        {cannotPropose ? (
          <NonOwnerError />
        ) : isExecutionLoop ? (
          <ErrorMessage>
            Cannot execute a transaction from the Safe Account itself, please connect a different account.
          </ErrorMessage>
        ) : !walletCanPay ? (
          <ErrorMessage>Your connected wallet doesn&apos;t have enough funds to execute this transaction.</ErrorMessage>
        ) : (
          (executionValidationError || gasLimitError) && (
            <ErrorMessage error={executionValidationError || gasLimitError}>
              This transaction will most likely fail.
              {` To save gas costs, ${isCreation ? 'avoid creating' : 'reject'} this transaction.`}
            </ErrorMessage>
          )
        )}
        {callbackError && (
          <ErrorMessage error={callbackError}>
            Wallet request submitted. Could not notify the app. Check the queue before retrying.
          </ErrorMessage>
        )}
        {submitError && (
          <Box mt={1}>
            <ErrorMessage error={submitError}>Error submitting the transaction. Please try again.</ErrorMessage>
          </Box>
        )}
        <Divider className={commonCss.nestedDivider} sx={{ pt: 3 }} />
        <CardActions>
          {/* Submit button */}
          <CheckWallet allowNonOwner={onlyExecute}>
            {(isOk) => (
              <Button variant="contained" type="submit" disabled={!isOk || submitDisabled} sx={{ minWidth: '112px' }}>
                {!isSubmittable && !callbackError ? <CircularProgress size={20} /> : 'Execute'}
              </Button>
            )}
          </CheckWallet>
        </CardActions>
      </form>
    </>
  )
}

export default madProps(ExecuteForm, {
  isOwner: useIsSafeOwner,
  isExecutionLoop: useIsExecutionLoop,
  txActions: useTxActions,
})
