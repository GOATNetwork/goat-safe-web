import type { TransactionSummary } from '@safe-global/safe-gateway-typescript-sdk'
import { Button, Tooltip } from '@mui/material'

import type { ReactElement } from 'react'
import { useContext } from 'react'
import { isMultisigExecutionInfo } from '@/utils/transaction-guards'
import useIsPending from '@/hooks/useIsPending'
import CheckWallet from '@/components/common/CheckWallet'
import { useSafeSDK } from '@/hooks/coreSDK/safeCoreSDK'
import { getTxButtonTooltip } from '@/components/transactions/utils'
import { TxModalContext } from '@/components/tx-flow'
import { ReplaceTxFlow } from '@/components/tx-flow/flows'

const RejectTxButton = ({ txSummary }: { txSummary: TransactionSummary }): ReactElement | null => {
  const { setTxFlow } = useContext(TxModalContext)

  const txNonce = isMultisigExecutionInfo(txSummary.executionInfo) ? txSummary.executionInfo.nonce : undefined
  const isPending = useIsPending(txSummary.id, txSummary.txStatus)
  const safeSDK = useSafeSDK()
  const isDisabled = isPending || !safeSDK

  const tooltipTitle = isPending
    ? 'Wait for the pending transaction to finish.'
    : safeSDK
    ? 'Propose a different transaction with the same nonce. It still needs approvals.'
    : getTxButtonTooltip('Replace', { hasSafeSDK: !!safeSDK })

  const openReplacementModal = () => {
    if (txNonce === undefined) return
    setTxFlow(<ReplaceTxFlow txNonce={txNonce} />, undefined, false)
  }

  return (
    <CheckWallet>
      {(isOk) => (
        <Tooltip title={tooltipTitle} arrow>
          <span>
            <Button onClick={openReplacementModal} variant="danger" disabled={!isOk || isDisabled} size="stretched">
              Replace
            </Button>
          </span>
        </Tooltip>
      )}
    </CheckWallet>
  )
}

export default RejectTxButton
