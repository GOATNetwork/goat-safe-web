import { useCallback, useMemo } from 'react'
import { useSelector } from 'react-redux'
import { BigNumber } from 'ethers'
import { Typography, Grid, Alert } from '@mui/material'

import SpendingLimitLabel from '@/components/common/SpendingLimitLabel'
import { getResetTimeOptions } from '@/components/transactions/TxDetails/TxData/SpendingLimits'
import SendAmountBlock from '@/components/tx-flow/flows/TokenTransfer/SendAmountBlock'
import SignOrExecuteForm from '@/components/tx/SignOrExecuteForm'
import { useReviewedToken, useBuildTokenTx, type ReviewedToken } from '../TokenTransfer/useReviewedToken'
import useChainId from '@/hooks/useChainId'
import { createNewSpendingLimitTx } from '@/services/tx/tx-sender'
import { selectSpendingLimits } from '@/store/spendingLimitsSlice'
import { formatVisualAmount } from '@/utils/formatters'
import { sameAddress } from '@/utils/addresses'
import type { NewSpendingLimitFlowProps } from '.'
import EthHashInfo from '@/components/common/EthHashInfo'

export const ReviewSpendingLimit = ({ params }: { params: NewSpendingLimitFlowProps }) => {
  const review = useReviewedToken(params)
  if ('error' in review) return <Alert severity="warning">{review.error}</Alert>
  return <VerifiedSpendingLimit params={params} review={review} />
}

const VerifiedSpendingLimit = ({ params, review }: { params: NewSpendingLimitFlowProps; review: ReviewedToken }) => {
  const spendingLimits = useSelector(selectSpendingLimits)
  const chainId = useChainId()
  const { decimals } = review.tokenInfo
  const existingSpendingLimit = spendingLimits.find(
    (limit) =>
      sameAddress(limit.beneficiary, params.beneficiary) && sameAddress(limit.token.address, params.tokenAddress),
  )
  const build = useCallback(
    () => createNewSpendingLimitTx(params, spendingLimits, chainId, decimals, existingSpendingLimit),
    [chainId, decimals, existingSpendingLimit, params, spendingLimits],
  )
  const ready = useBuildTokenTx(build)

  const isOneTime = params.resetTime === '0'
  const resetTime = useMemo(() => {
    return isOneTime
      ? 'One-time spending limit'
      : getResetTimeOptions(chainId).find((time) => time.value === params.resetTime)?.label
  }, [isOneTime, params.resetTime, chainId])

  const existingAmount = existingSpendingLimit
    ? formatVisualAmount(BigNumber.from(existingSpendingLimit?.amount), decimals)
    : undefined

  const oldResetTime = existingSpendingLimit
    ? getResetTimeOptions(chainId).find((time) => time.value === existingSpendingLimit?.resetTimeMin)?.label
    : undefined

  if (!ready) return <Typography>Building transaction…</Typography>
  return (
    <SignOrExecuteForm beforeSubmit={review.recheck}>
      <SendAmountBlock amount={params.amount} tokenInfo={review.tokenInfo} title="Amount">
        {existingAmount && existingAmount !== params.amount && (
          <>
            <Typography color="error" sx={{ textDecoration: 'line-through' }} component="span">
              {existingAmount}
            </Typography>
            {'→'}
          </>
        )}
      </SendAmountBlock>

      <Grid container gap={1} alignItems="center">
        <Grid item md>
          <Typography variant="body2" color="text.secondary">
            Beneficiary
          </Typography>
        </Grid>

        <Grid item md={10}>
          <EthHashInfo
            address={params.beneficiary}
            shortAddress={false}
            hasExplorer
            showCopyButton
            showAvatar={false}
          />
        </Grid>
      </Grid>

      <Grid container gap={1} alignItems="center">
        <Grid item md>
          <Typography variant="body2" color="text.secondary">
            Reset time
          </Typography>
        </Grid>
        <Grid item md={10}>
          {existingSpendingLimit ? (
            <>
              <SpendingLimitLabel
                label={
                  <>
                    {existingSpendingLimit.resetTimeMin !== params.resetTime && (
                      <>
                        <Typography
                          color="error"
                          sx={{ textDecoration: 'line-through' }}
                          display="inline"
                          component="span"
                        >
                          {oldResetTime}
                        </Typography>
                        {' → '}
                      </>
                    )}
                    <Typography display="inline" component="span">
                      {resetTime}
                    </Typography>
                  </>
                }
                isOneTime={existingSpendingLimit.resetTimeMin === '0'}
              />
            </>
          ) : (
            <SpendingLimitLabel label={resetTime || 'One-time spending limit'} isOneTime={!!resetTime && isOneTime} />
          )}
        </Grid>
      </Grid>
      {existingSpendingLimit && (
        <Alert severity="warning" sx={{ border: 'unset' }}>
          <Typography fontWeight={700}>You are about to replace an existing spending limit</Typography>
        </Alert>
      )}
    </SignOrExecuteForm>
  )
}
