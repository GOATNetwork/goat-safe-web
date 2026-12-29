import { Alert, Button, Stack, Typography } from '@mui/material'
import { useContext, useMemo } from 'react'
import { TxModalContext } from '@/components/tx-flow'
import { SignedFileActions } from '@/components/transactions/SignedFiles'
import { useAppSelector } from '@/store'
import { EternalSafeTransaction } from '@/store/addedTxsSlice'
import useSafeInfo from '@/hooks/useSafeInfo'
import type { SignatureSubmission } from './hooks'

export const SignatureResult = ({ result }: { result: SignatureSubmission }) => {
  const { setTxFlow } = useContext(TxModalContext)
  const { safe, safeAddress } = useSafeInfo()
  const hash = result.txId.split('_')[2]
  const record = useAppSelector((state) => state.addedTxs[safe.chainId]?.[safeAddress]?.[hash])
  const tx = useMemo(() => record && EternalSafeTransaction.fromRecord(record), [record])
  const approval = record?.approvals?.[result.owner.toLowerCase()]
  const pending = result.mode === 'onchain_approve_pending' && (!approval || approval.status === 'pending')
  return (
    <Stack spacing={2} p={3} sx={{ overflowWrap: 'anywhere' }}>
      <Typography variant="h4">{pending ? 'Waiting for on-chain approval' : 'Transaction signatures'}</Typography>
      {result.mode === 'onchain_approve_pending' && (
        <Alert severity="info">
          On-chain approval costs gas and is public. Share the transaction data privately too. An approval hash alone
          cannot restore the transaction.
        </Alert>
      )}
      {result.mode === 'offchain_signed' && result.persisted && (
        <Typography>Signed on this device. The transaction has not been executed.</Typography>
      )}
      {result.draftRetained && (
        <Alert severity="info">Draft retained. Check the latest version before clearing it.</Alert>
      )}
      {!result.persisted && <Alert severity="warning">Could not save to this device. Keep this page open.</Alert>}
      {approval && (
        <Typography>
          Approval ({approval.status}) · {approval.txHash}
        </Typography>
      )}
      {tx && (!pending || tx.signatures.size > 0) && <SignedFileActions tx={tx} hash={hash} />}
      <Button onClick={() => setTxFlow(undefined)}>Close</Button>
    </Stack>
  )
}
