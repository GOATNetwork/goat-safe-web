import { ExecutionRetry } from '@/components/transactions/ExecutionRetry'
import { Alert, Typography } from '@mui/material'
import { readSubmission, unsavedSubmission, submissionEvent } from '@/services/tx/receipts'
import StatusMessage from './StatusMessage'
import StatusStepper from './StatusStepper'
import { Button, Container, Divider, Paper } from '@mui/material'
import classnames from 'classnames'
import Link from 'next/link'
import css from './styles.module.css'
import { useAppSelector } from '@/store'
import { selectPendingTxById } from '@/store/pendingTxsSlice'
import { useEffect, useState, useCallback, useContext } from 'react'
import { getTxLink } from '@/hooks/useTxNotifications'
import { useCurrentChain } from '@/hooks/useChains'
import { TxEvent, txSubscribe } from '@/services/tx/txEvents'
import useSafeInfo from '@/hooks/useSafeInfo'
import { TxModalContext } from '../..'

const SuccessScreen = ({ txId }: { txId: string }) => {
  const [localTxHash, setLocalTxHash] = useState<string>()
  const [error, setError] = useState<Error>()
  const { setTxFlow } = useContext(TxModalContext)
  const chain = useCurrentChain()
  const pendingTx = useAppSelector((state) => selectPendingTxById(state, txId))
  const { safeAddress, safe } = useSafeInfo()
  const [journal, setJournal] = useState(() => readSubmission(safe.chainId, txId))
  useEffect(() => {
    const refresh = () => setJournal(readSubmission(safe.chainId, txId))
    refresh()
    window.addEventListener(submissionEvent, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(submissionEvent, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [safe.chainId, txId])
  const { txHash = '', status } = pendingTx || {}
  const txLink = chain && getTxLink(txId, chain, safeAddress)

  useEffect(() => {
    if (!txHash) return

    setLocalTxHash(txHash)
  }, [txHash])

  useEffect(() => {
    const unsubFns: Array<() => void> = ([TxEvent.FAILED, TxEvent.REVERTED] as const).map((event) =>
      txSubscribe(event, (detail) => {
        if (detail.txId === txId) setError(detail.error)
      }),
    )

    return () => unsubFns.forEach((unsubscribe) => unsubscribe())
  }, [txId])

  const onClose = useCallback(() => {
    setTxFlow(undefined)
  }, [setTxFlow])

  return (
    <Container
      component={Paper}
      disableGutters
      sx={{
        textAlign: 'center',
        maxWidth: `${900 - 75}px`, // md={11}
      }}
      maxWidth={false}
    >
      <div className={css.row}>
        {journal ? (
          <div style={{ overflowWrap: 'anywhere' }}>
            <Typography variant="h4">
              {
                {
                  pending: 'Broadcast. Waiting for on-chain confirmation',
                  unverified: 'Safe execution unverified',
                  success: 'Safe execution succeeded',
                  reverted: 'Transaction reverted',
                  cancelled: 'Transaction cancelled',
                  failure: 'Safe execution failed. Nonce consumed.',
                }[journal.status]
              }
            </Typography>
            <Typography>Transaction hash · {journal.hash}</Typography>
            {journal.status === 'unverified' && <ExecutionRetry chainId={safe.chainId} txId={txId} />}
            {journal.replacement && <Typography>Replacement · {journal.replacement}</Typography>}
            {unsavedSubmission(safe.chainId, txId) && (
              <Alert severity="warning">
                Tracking could not be saved. Copy the hash above to verify the transaction on the explorer.
              </Alert>
            )}
          </div>
        ) : (
          <StatusMessage status={status} error={error} />
        )}
      </div>

      {!error && !journal && (
        <>
          <Divider />
          <div className={css.row}>
            <StatusStepper status={status} txHash={localTxHash} />
          </div>
        </>
      )}

      <Divider />

      <div className={classnames(css.row, css.buttons)}>
        {txLink && (
          <Link {...txLink} passHref target="_blank" rel="noreferrer" legacyBehavior>
            <Button data-testid="view-transaction-btn" variant="outlined" size="small" onClick={onClose}>
              View transaction
            </Button>
          </Link>
        )}

        <Button data-testid="finish-transaction-btn" variant="contained" size="small" onClick={onClose}>
          Finish
        </Button>
      </div>
    </Container>
  )
}

export default SuccessScreen
