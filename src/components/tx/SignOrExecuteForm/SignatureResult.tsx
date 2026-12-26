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
  const tx = useMemo(
    () =>
      record &&
      new EternalSafeTransaction(
        record.data,
        record.signatures,
        record.timestamp,
        record.contractSignatures,
        record.signatureTypes,
      ),
    [record],
  )
  const approval = record?.approvals?.[result.owner.toLowerCase()]
  const pending = result.mode === 'onchain_approve_pending' && (!approval || approval.status === 'pending')
  const missing = Math.max(0, safe.threshold - (tx?.signatures.size ?? 0))
  return (
    <Stack spacing={2} p={3} sx={{ overflowWrap: 'anywhere' }}>
      <Typography variant="h4">{pending ? 'Waiting for on-chain approval' : 'Transaction signatures'}</Typography>
      {result.draftRetained && (
        <Alert severity="info">Draft retained. Check the latest version before clearing it.</Alert>
      )}
      {!result.persisted && <Alert severity="warning">Could not save to this device. Keep this page open.</Alert>}
      {approval && (
        <Typography>
          Approval ({approval.status}) · {approval.txHash}
        </Typography>
      )}
      <Typography>
        {tx?.signatures.size ?? 0} of {safe.threshold} signatures in this queue · {missing} still needed
      </Typography>
      {tx && tx.signatures.size > 0 && (
        <>
          <Typography>
            {missing
              ? 'Send the updated file to other owners and ask them to return their signed copies.'
              : 'Review and execute from the queue or send this file to the executor.'}{' '}
            This queue does not sync automatically.
          </Typography>
          {missing > 0 && (
            <Typography variant="body2">
              Owners without a signature in this queue:{' '}
              {safe.owners
                .filter(({ value }) => !tx.signatures.has(value.toLowerCase()))
                .map((o) => o.value)
                .join(', ')}
            </Typography>
          )}
          <SignedFileActions tx={tx} hash={hash} />
        </>
      )}
      <Button onClick={() => setTxFlow(undefined)}>Close</Button>
    </Stack>
  )
}
