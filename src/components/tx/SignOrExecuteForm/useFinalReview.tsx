import useWallet from '@/hooks/wallets/useWallet'
import { SignatureIssues } from '@/components/transactions/SignatureIssues'
import { useContext, useMemo, useRef, useState, useEffect } from 'react'
import { Alert, Stack, TextField, Typography, Button, MenuItem } from '@mui/material'
import type { SafeTransaction } from '@safe-global/safe-core-sdk-types'
import useSafeInfo from '@/hooks/useSafeInfo'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { useSafeSDK } from '@/hooks/coreSDK/safeCoreSDK'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { verifySignatures } from '@/services/tx/txExecutionAdapter'
import useAsync from '@/hooks/useAsync'
import { isMessage, messageDigest, reviewCalls, check, type Preimage } from '@/services/tx/batch/calls'
import { readJSON } from '@/services/tx/batch/builder'
import { readMessage, saveMessage } from '@/services/tx/batch/messages'
import { CallList } from '@/components/tx-flow/flows/BatchTransactions/CallList'
import { SafeTxContext } from '@/components/tx-flow/SafeTxProvider'
import type { SignOrExecuteProps } from '.'

export function useFinalReview(chainId: string, tx: SafeTransaction | undefined, props: SignOrExecuteProps) {
  const { safe, safeAddress } = useSafeInfo()
  const wallet = useWallet()
  const walletKey = JSON.stringify([wallet?.revision, wallet?.address, wallet?.label, wallet?.chainId])
  const [accepted, setAccepted] = useState(walletKey)
  const changed = accepted !== walletKey
  const { rebuilding } = useContext(SafeTxContext)
  const provider = useWeb3ReadOnly()
  const sdk = useSafeSDK()
  const enabled = chainId === GOAT_MAINNET_CHAIN_ID
  const version = safe.version?.split('+')[0] ?? ''
  const scope = useMemo(() => ({ chainId, safeAddress }), [chainId, safeAddress])
  const [original, setOriginal] = useState('')
  const [mode, setMode] = useState<'safe-app' | 'hex' | 'utf8' | 'eip712'>('safe-app')
  const [retry, setRetry] = useState(0)
  const message = !!tx && isMessage(tx.data, version)
  const expected = props.txId?.split('_')[2]
  const saved = expected && message ? readMessage(scope, expected) : undefined
  const payload = props.preimage ?? (saved || undefined)
  const identity = JSON.stringify([
    walletKey,
    scope,
    version,
    safe.nonce,
    safe.threshold,
    safe.owners,
    tx?.data,
    Array.from(tx?.signatures ?? []),
    expected,
    props.draft?.draftDigest,
    payload,
    original,
    mode,
  ])
  const active = useRef('')
  useEffect(() => {
    active.current = identity
    return () => {
      active.current = ''
    }
  }, [identity])
  const inspect = async () => {
    if (!tx || !provider || !sdk || !safeAddress || !version || !enabled) return
    const preimage: Preimage | undefined =
      message && original
        ? mode === 'eip712'
          ? { type: 'eip712', payload: readJSON(original) as Extract<Preimage, { type: 'eip712' }>['payload'] }
          : { type: 'eip191', encoding: mode, payload: original }
        : payload
    const calls = reviewCalls(tx.data, chainId, version, preimage)
    const state = await verifySignatures(provider, scope, tx)
    if (expected) check(state.hash.toLowerCase() === expected.toLowerCase(), 'Transaction hash differs from the queue')
    check(
      state.version === version && state.nonce <= tx.data.nonce && state.threshold === safe.threshold,
      'Refresh Safe state before signing',
    )
    check(
      (await sdk.getTransactionHash(tx)) === state.hash &&
        (await sdk.getAddress()).toLowerCase() === safeAddress.toLowerCase(),
      'Safe or transaction changed',
    )
    const snapshot = JSON.stringify([
      identity,
      state.hash,
      state.nonce,
      state.threshold,
      state.owners,
      state.approved,
      state.storedOwners,
      state.quarantined.map(({ owner, reason }) => [owner, reason]),
    ])
    return {
      snapshot,
      calls,
      hash: state.hash,
      preimage,
      identity,
      issues: state.quarantined,
      policy: { owners: state.owners, threshold: state.threshold },
      signers: Array.from(state.verified.signatures.keys()),
    }
  }
  // Bind the result to all reviewed values, including mutable SDK objects.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const [result, error, loading] = useAsync(inspect, [identity, provider, sdk, retry, enabled])
  if (!enabled) return { content: null, blocked: false, validate: props.beforeSubmit }
  const current = result?.identity === identity ? result : undefined
  const validate = async () => {
    if (changed || !current || rebuilding || loading || error) throw new Error('Wait for the review to complete')
    const fresh = await inspect()
    if (active.current !== identity || fresh?.snapshot !== current.snapshot)
      throw new Error('Transaction changed. Please review again.')
    await props.beforeSubmit?.()
    // A custom token precision check can span an account change or a closed review.
    if (active.current !== identity) throw new Error('Transaction changed. Please review again.')
    if (current.preimage && !saveMessage(scope, current.hash, current.preimage))
      throw new Error('Could not store the original message. Check device storage.')
  }
  const content = tx ? (
    <Stack spacing={1.5} my={2} sx={{ overflowWrap: 'anywhere' }}>
      <Typography variant="h5">Review transaction</Typography>
      <Typography variant="body2">
        GOAT 2345 · Safe {safeAddress} · Nonce {tx.data.nonce}
      </Typography>
      {wallet && (
        <Typography variant="body2">
          Active wallet · {wallet.label} · {wallet.address} · Chain {wallet.chainId}
        </Typography>
      )}
      {changed && (
        <Alert severity="warning">
          Wallet changed. Check the account and network before continuing.
          {wallet?.chainId === chainId && (
            <Button
              onClick={() => {
                setAccepted(walletKey)
                setRetry((n) => n + 1)
              }}
            >
              Review with this wallet
            </Button>
          )}
        </Alert>
      )}
      {message && (
        <>
          <Alert severity="warning">
            Signing a message on-chain. The original message will be saved on this device and included in signed files.
          </Alert>
          {(!payload || error || original) && !props.preimage && (
            <>
              <TextField label="Encoding" select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <MenuItem value="safe-app">Original Safe Apps text</MenuItem>
                <MenuItem value="utf8">UTF-8 text</MenuItem>
                <MenuItem value="hex">Hex bytes</MenuItem>
                <MenuItem value="eip712">EIP-712 JSON</MenuItem>
              </TextField>
              <TextField
                multiline
                maxRows={8}
                label="Original message"
                value={original}
                onChange={(e) => setOriginal(e.target.value)}
              />
              <Button component="label">
                Load message
                <input
                  type="file"
                  hidden
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    if (f && f.size <= 1048576) setOriginal(await f.text())
                  }}
                />
              </Button>
            </>
          )}
        </>
      )}
      {loading || rebuilding ? (
        <Typography role="status">Verifying final transaction…</Typography>
      ) : error ? (
        <Alert severity="error">
          {error.message}
          <Button onClick={() => setRetry((n) => n + 1)}>Retry</Button>
        </Alert>
      ) : current ? (
        <>
          <Typography variant="body2">Safe transaction hash · {current.hash}</Typography>
          <SignatureIssues issues={current.issues} />
          {current.preimage ? (
            <>
              <Typography sx={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(current.preimage, null, 2)}</Typography>
              <Typography>Message digest · {messageDigest(current.preimage)}</Typography>
            </>
          ) : (
            <CallList calls={current.calls} safe={safeAddress} policy={current.policy} />
          )}
          <details>
            <summary>Transaction parameters</summary>
            <pre style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(tx.data, null, 2)}</pre>
          </details>
        </>
      ) : (
        <Typography>Waiting for a connection to the Safe…</Typography>
      )}
    </Stack>
  ) : null
  return {
    content,
    progress: !error && !loading && !rebuilding ? current : undefined,
    blocked: changed || !current || !!rebuilding || !!error || loading,
    validate,
  }
}
