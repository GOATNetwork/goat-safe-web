import { useCallback, useContext } from 'react'
import { Typography } from '@mui/material'
import { constants } from 'ethers'
import useChainId from '@/hooks/useChainId'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import SignOrExecuteForm, { type SubmitCallback } from '@/components/tx/SignOrExecuteForm'
import SendAmountBlock from '@/components/tx-flow/flows/TokenTransfer/SendAmountBlock'
import SendToBlock from '@/components/tx/SendToBlock'
import { createTokenTransferParams } from '@/services/tx/tokenTransferParams'
import { createTx } from '@/services/tx/tx-sender'
import type { TokenTransferParams } from '.'
import { SafeTxContext } from '../../SafeTxProvider'
import { useBuildTokenTx, type ReviewedToken } from './useReviewedToken'

const ReviewTokenTransfer = ({
  params,
  onSubmit,
  txNonce,
  review: { tokenInfo, recheck },
}: {
  params: TokenTransferParams
  onSubmit: SubmitCallback
  txNonce?: number
  review: ReviewedToken
}) => {
  const { setNonce } = useContext(SafeTxContext)
  const chainId = useChainId()
  const { address, decimals } = tokenInfo
  const build = useCallback(async () => {
    if (txNonce !== undefined) setNonce(txNonce)
    const txParams = createTokenTransferParams(params.recipient, params.amount, decimals, address)
    return createTx(txParams, txNonce)
  }, [params, txNonce, address, decimals, setNonce])

  if (!useBuildTokenTx(build)) return <Typography>Building transaction…</Typography>
  if (chainId === GOAT_MAINNET_CHAIN_ID && address === constants.AddressZero)
    return <SignOrExecuteForm onSubmit={onSubmit} beforeSubmit={recheck} />
  return (
    <SignOrExecuteForm onSubmit={onSubmit} beforeSubmit={recheck}>
      <SendAmountBlock amount={params.amount} tokenInfo={tokenInfo} />
      <SendToBlock address={params.recipient} />
    </SignOrExecuteForm>
  )
}

export default ReviewTokenTransfer
