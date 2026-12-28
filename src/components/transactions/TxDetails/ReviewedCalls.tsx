import { Alert, Box, Typography } from '@mui/material'
import { CallList } from '@/components/tx-flow/flows/BatchTransactions/CallList'
import { readMessage } from '@/services/tx/batch/messages'
import { messageData } from '@/services/tx/batch/calls'
import type { TransactionDetails } from '@/utils/transaction-guards'

export function ReviewedCalls({ details, chainId }: { details: TransactionDetails; chainId: string }) {
  const { safeAddress, batchCalls, isMessageTx } = details
  if (batchCalls?.length)
    return (
      <Box p={2} sx={{ overflowWrap: 'anywhere' }}>
        <Typography variant="h5">Batch details</Typography>
        <CallList safe={safeAddress} calls={batchCalls} />
      </Box>
    )
  if (!isMessageTx) return null
  // Message contents stay local. Never show unverified plaintext or return
  // private preimages through the Safe Apps transaction-details response.
  const original = readMessage({ safeAddress, chainId }, details.detailedExecutionInfo.safeTxHash)
  if (!original) return <Alert severity="warning">Original message unavailable. Verify it before signing.</Alert>
  try {
    if (messageData(original) === details.txData?.hexData?.toLowerCase())
      return (
        <Box p={2} sx={{ overflowWrap: 'anywhere' }}>
          <Typography variant="h5">Verified original message</Typography>
          <Typography sx={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(original, null, 2)}</Typography>
        </Box>
      )
  } catch {
    /* Stored message data may have been edited outside the application. */
  }
  return <Alert severity="error">Stored message does not match this transaction.</Alert>
}
