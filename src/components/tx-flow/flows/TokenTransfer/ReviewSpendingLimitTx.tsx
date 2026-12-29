import type { ReactElement, SyntheticEvent } from 'react'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { BigNumberish, BytesLike } from 'ethers'
import { Alert, Button, CardActions, Typography } from '@mui/material'
import SendToBlock from '@/components/tx/SendToBlock'
import { type TokenTransferParams } from '@/components/tx-flow/flows/TokenTransfer/index'
import SendAmountBlock from '@/components/tx-flow/flows/TokenTransfer/SendAmountBlock'
import type { ReviewedToken } from './useReviewedToken'
import useSpendingLimit from '@/hooks/useSpendingLimit'
import useSpendingLimitGas from '@/hooks/useSpendingLimitGas'
import AdvancedParams, { useAdvancedParams } from '@/components/tx/AdvancedParams'
import { EMPTY_DATA, ZERO_ADDRESS } from '@safe-global/protocol-kit/dist/src/utils/constants'
import useSafeInfo from '@/hooks/useSafeInfo'
import { Errors, logError } from '@/services/exceptions'
import ErrorMessage from '@/components/tx/ErrorMessage'
import { useCurrentChain } from '@/hooks/useChains'
import { dispatchSpendingLimitTxExecution } from '@/services/tx/tx-sender'
import { getTxOptions } from '@/utils/transactions'
import useOnboard from '@/hooks/wallets/useOnboard'
import { WrongChainWarning } from '@/components/tx/WrongChainWarning'
import { asError } from '@/services/exceptions/utils'
import TxCard from '@/components/tx-flow/common/TxCard'
import { TxModalContext } from '@/components/tx-flow'
import { type SubmitCallback } from '@/components/tx/SignOrExecuteForm'

export type SpendingLimitTxParams = {
  safeAddress: string
  token: string
  to: string
  amount: BigNumberish
  paymentToken: string
  payment: BigNumberish
  delegate: string
  signature: BytesLike
}

const ReviewSpendingLimitTx = ({
  params,
  onSubmit,
  review: { tokenInfo, units, recheck },
}: {
  review: ReviewedToken
  params: TokenTransferParams
  onSubmit: SubmitCallback
}): ReactElement => {
  const [isSubmittable, setIsSubmittable] = useState<boolean>(true)
  const [submitError, setSubmitError] = useState<Error | undefined>()
  const { setTxFlow } = useContext(TxModalContext)
  const currentChain = useCurrentChain()
  const onboard = useOnboard()
  const { safe, safeAddress } = useSafeInfo()
  const spendingLimit = useSpendingLimit(tokenInfo)
  const delegate = spendingLimit?.beneficiary
  const matches = spendingLimit?.token.decimals === tokenInfo.decimals

  const txParams = useMemo<SpendingLimitTxParams | undefined>(() => {
    if (!delegate || !matches) return
    return {
      safeAddress,
      token: tokenInfo.address,
      to: params.recipient,
      amount: units,
      paymentToken: ZERO_ADDRESS,
      payment: 0,
      delegate,
      signature: EMPTY_DATA,
    }
  }, [delegate, matches, params.recipient, safeAddress, tokenInfo.address, units])

  const active = useRef<SpendingLimitTxParams>()
  useEffect(() => {
    active.current = txParams
    return () => {
      active.current = undefined
    }
  }, [txParams])

  const { gasLimit, gasLimitLoading } = useSpendingLimitGas(txParams)

  const [advancedParams, setManualParams] = useAdvancedParams(gasLimit)

  if (!txParams)
    return <Alert severity="warning">Spending limit unavailable or changed. Check the token and try again.</Alert>

  const handleSubmit = async (e: SyntheticEvent) => {
    e.preventDefault()
    if (!onboard || !isSubmittable || gasLimitLoading) return

    setIsSubmittable(false)
    setSubmitError(undefined)

    const txOptions = getTxOptions(advancedParams, currentChain)

    try {
      await recheck()
      if (active.current !== txParams) throw new Error('Spending limit changed. Review the transfer again.')
      await dispatchSpendingLimitTxExecution(txParams, txOptions, onboard, safe.chainId, safeAddress)
      onSubmit('', true)
      setTxFlow(undefined)
    } catch (_err) {
      const err = asError(_err)
      logError(Errors._801, err)
      setIsSubmittable(true)
      setSubmitError(err)
    }
  }

  const submitDisabled = !isSubmittable || gasLimitLoading

  return (
    <form onSubmit={handleSubmit}>
      <TxCard>
        <Typography variant="body2">
          Spending limit transactions only appear in the interface once they are successfully processed and indexed.
          Pending transactions can only be viewed in your signer wallet application or under your wallet address on a
          Blockchain Explorer.
        </Typography>

        <SendAmountBlock amount={params.amount} tokenInfo={tokenInfo} />

        <SendToBlock address={params.recipient} />

        <AdvancedParams params={advancedParams} willExecute={true} onFormSubmit={setManualParams} />

        <WrongChainWarning />

        {submitError && (
          <ErrorMessage error={submitError}>Error submitting the transaction. Please try again.</ErrorMessage>
        )}

        <Typography variant="body2" color="primary.light" textAlign="center">
          You&apos;re about to create a transaction and will need to confirm it with your currently connected wallet.
        </Typography>

        <CardActions>
          <Button variant="contained" type="submit" disabled={submitDisabled}>
            Submit
          </Button>
        </CardActions>
      </TxCard>
    </form>
  )
}

export default ReviewSpendingLimitTx
