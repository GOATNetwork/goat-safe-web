import { Alert } from '@mui/material'
import { useReviewedToken } from './useReviewedToken'
import { type ReactElement } from 'react'
import { type TokenTransferParams, TokenTransferType } from '@/components/tx-flow/flows/TokenTransfer/index'
import ReviewTokenTransfer from '@/components/tx-flow/flows/TokenTransfer/ReviewTokenTransfer'
import ReviewSpendingLimitTx from '@/components/tx-flow/flows/TokenTransfer/ReviewSpendingLimitTx'

const ReviewTokenTx = ({
  params,
  onSubmit,
  txNonce,
}: {
  params: TokenTransferParams
  onSubmit: () => void
  txNonce?: number
}): ReactElement => {
  const review = useReviewedToken(params)
  if ('error' in review) return <Alert severity="warning">{review.error}</Alert>
  const isSpendingLimitTx = params.type === TokenTransferType.spendingLimit

  return isSpendingLimitTx ? (
    <ReviewSpendingLimitTx params={params} review={review} onSubmit={onSubmit} />
  ) : (
    <ReviewTokenTransfer params={params} review={review} onSubmit={onSubmit} txNonce={txNonce} />
  )
}

export default ReviewTokenTx
