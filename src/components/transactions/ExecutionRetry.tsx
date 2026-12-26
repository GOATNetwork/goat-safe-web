import { useEffect, useState } from 'react'
import { Alert, Button } from '@mui/material'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { readSubmission, recoverSubmission, submissionEvent } from '@/services/tx/receipts'

export function ExecutionRetry({ chainId, txId }: { chainId: string; txId: string }) {
  const provider = useWeb3ReadOnly()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [submission, setSubmission] = useState(() => readSubmission(chainId, txId))
  useEffect(() => {
    const refresh = () => setSubmission(readSubmission(chainId, txId))
    refresh()
    window.addEventListener(submissionEvent, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(submissionEvent, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [chainId, txId])
  if (!submission || submission.status !== 'unverified' || submission.chainId !== chainId || submission.txId !== txId)
    return null
  const retry = async () => {
    if (!provider || busy) return
    setBusy(true)
    try {
      await recoverSubmission(provider, submission, true)
      setMessage('No conclusive result yet. Check the transaction on the explorer before resubmitting.')
    } catch {
      setMessage('RPC verification failed. Check the connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Alert severity="warning" sx={{ overflowWrap: 'anywhere' }}>
      {message || 'Execution could not be verified. Automatic checks are paused.'}
      <Button disabled={!provider || busy} onClick={retry}>
        {busy ? 'Checking…' : 'Retry verification'}
      </Button>
    </Alert>
  )
}
