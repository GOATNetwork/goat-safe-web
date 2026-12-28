import { BatchDraftStorage } from '@/services/tx/batch/draft'
import { SignatureResult } from './SignatureResult'
import type { SignatureSubmission } from './hooks'
import useChainId from '@/hooks/useChainId'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import madProps from '@/utils/mad-props'
import { type ReactElement, type SyntheticEvent, useContext, useState, useRef } from 'react'
import { CircularProgress, Box, Button, CardActions, Divider } from '@mui/material'

import ErrorMessage from '@/components/tx/ErrorMessage'
import { trackError, Errors } from '@/services/exceptions'
import useIsSafeOwner from '@/hooks/useIsSafeOwner'
import CheckWallet from '@/components/common/CheckWallet'
import { useAlreadySigned, useTxActions } from './hooks'
import type { SignOrExecuteProps } from '.'
import type { SafeTransaction } from '@safe-global/safe-core-sdk-types'
import { TxModalContext } from '@/components/tx-flow'
import { asError } from '@/services/exceptions/utils'
import commonCss from '@/components/tx-flow/common/styles.module.css'
import NonOwnerError from '@/components/tx/SignOrExecuteForm/NonOwnerError'

export const SignForm = ({
  safeTx,
  txId,
  onSubmit,
  beforeSubmit,
  draft,
  disableSubmit = false,
  isOwner,
  txActions,
}: SignOrExecuteProps & {
  isOwner: ReturnType<typeof useIsSafeOwner>
  txActions: ReturnType<typeof useTxActions>
  safeTx?: SafeTransaction
}): ReactElement => {
  // Form state
  const [isSubmittable, setIsSubmittable] = useState<boolean>(true)
  const [submitError, setSubmitError] = useState<Error | undefined>()

  // Hooks
  const { signTx } = txActions
  const { setTxFlow, txFlow } = useContext(TxModalContext)
  const chainId = useChainId()
  const hasSigned = useAlreadySigned(safeTx)

  const submitted = useRef(false)
  const [callbackError, setCallbackError] = useState<Error>()

  // On modal submit
  const handleSubmit = async (e: SyntheticEvent) => {
    e.preventDefault()

    if (!safeTx || submitDisabled) return

    if (submitted.current) return
    submitted.current = true
    setIsSubmittable(false)
    setSubmitError(undefined)

    let result: SignatureSubmission
    try {
      await beforeSubmit?.()
      result = draft
        ? await signTx(safeTx, txId, undefined, {
            draftId: draft.draftId,
            draftDigest: draft.draftDigest,
            revision: draft.revision,
          })
        : await signTx(safeTx, txId)
    } catch (_err) {
      const err = asError(_err)
      trackError(Errors._805, err)
      submitted.current = false
      setIsSubmittable(true)
      setSubmitError(err)
      return
    }

    // On successful sign
    try {
      if (draft && result.persisted && result.mode === 'offchain_signed') {
        try {
          await new BatchDraftStorage(result.txId.split('_')[1]).write(draft, [], true)
        } catch {
          result.draftRetained = true
        }
      }
      await onSubmit?.(result.txId)
    } catch (err) {
      // The wallet operation already succeeded. Never retry it to deliver a callback.
      setCallbackError(asError(err))
      return
    }

    if (txFlow && chainId === GOAT_MAINNET_CHAIN_ID) {
      setTxFlow(<SignatureResult result={result} />, undefined, false, txFlow)
    } else {
      setTxFlow(undefined, undefined, false, txFlow)
    }
  }

  const cannotPropose = !isOwner
  const submitDisabled = !safeTx || !isSubmittable || disableSubmit || cannotPropose

  return (
    <form onSubmit={handleSubmit}>
      {callbackError && (
        <ErrorMessage error={callbackError}>
          Wallet request submitted. Could not notify the app. Check the queue before retrying.
        </ErrorMessage>
      )}
      {hasSigned && <ErrorMessage level="warning">You have already signed this transaction.</ErrorMessage>}

      {cannotPropose ? (
        <NonOwnerError />
      ) : (
        submitError && (
          <ErrorMessage error={submitError}>Error submitting the transaction. Please try again.</ErrorMessage>
        )
      )}

      <Divider className={commonCss.nestedDivider} sx={{ pt: 3 }} />

      <CardActions>
        <Box display="flex" gap={2}>
          {/* Batch button */}
          {/* TOOD(devanon): Re-introduce batching */}
          {/* {isCreation && !isBatch && (
            <BatchButton
              onClick={onBatchClick}
              disabled={submitDisabled || !isBatchable}
              tooltip={!isBatchable ? `Cannot batch this type of transaction` : undefined}
            />
          )} */}

          {/* Submit button */}
          <CheckWallet>
            {(isOk) => (
              <Button
                data-testid="sign-btn"
                variant="contained"
                type="submit"
                disabled={!isOk || submitDisabled}
                sx={{ minWidth: '82px' }}
              >
                {!isSubmittable && !callbackError ? <CircularProgress size={20} /> : 'Sign'}
              </Button>
            )}
          </CheckWallet>
        </Box>
      </CardActions>
    </form>
  )
}

export default madProps(SignForm, {
  isOwner: useIsSafeOwner,
  txActions: useTxActions,
})
