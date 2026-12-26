import { useContext, type ReactElement, type SyntheticEvent } from 'react'
import type { TransactionSummary } from '@safe-global/safe-gateway-typescript-sdk'
import { Button, Tooltip } from '@mui/material'

import { isSignableBy, type TransactionDetails } from '@/utils/transaction-guards'
import useWallet from '@/hooks/wallets/useWallet'
import useIsPending from '@/hooks/useIsPending'
import IconButton from '@mui/material/IconButton'
import CheckIcon from '@mui/icons-material/Check'
import TxShareLink from '../TxShareLink'
import CheckWallet from '@/components/common/CheckWallet'
import { useSafeSDK } from '@/hooks/coreSDK/safeCoreSDK'
import { getTxButtonTooltip } from '@/components/transactions/utils'
import { TxModalContext } from '@/components/tx-flow'
import { ConfirmTxFlow } from '@/components/tx-flow/flows'
import { useSafeTransactionFromDetails } from '@/hooks/useConvertTx'
const SignTxButton = ({
  txSummary,
  txDetails,
  compact = false,
}: {
  txSummary: TransactionSummary
  txDetails: TransactionDetails
  compact?: boolean
}): ReactElement => {
  const { setTxFlow } = useContext(TxModalContext)
  const wallet = useWallet()
  const isSignable = isSignableBy(txSummary, wallet?.address || '')
  const isPending = useIsPending(txSummary.id)
  const safeSDK = useSafeSDK()

  const safeTx = useSafeTransactionFromDetails(txDetails)
  const confirmTooltipTitle = getTxButtonTooltip('Confirm', { hasSafeSDK: !!safeSDK })
  if (!isSignable || isPending || !safeSDK) return compact && safeTx ? <TxShareLink safeTx={safeTx} /> : <></>
  const onClick = (event: SyntheticEvent) => {
    event.stopPropagation()
    event.preventDefault()
    setTxFlow(<ConfirmTxFlow txSummary={txSummary} txDetails={txDetails} />, undefined, false)
  }
  return (
    <CheckWallet>
      {(isOk) =>
        compact ? (
          <Tooltip title={confirmTooltipTitle} arrow placement="top">
            <span>
              <IconButton onClick={onClick} color="primary" disabled={!isOk} size="small">
                <CheckIcon fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
        ) : (
          <Button onClick={onClick} variant="contained" disabled={!isOk} size="stretched">
            Confirm
          </Button>
        )
      }
    </CheckWallet>
  )
}

export default SignTxButton
