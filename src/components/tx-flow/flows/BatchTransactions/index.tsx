import { useContext, useEffect, useMemo, useState } from 'react'
import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, Typography } from '@mui/material'
import useSafeInfo from '@/hooks/useSafeInfo'
import { SafeTxContext } from '@/components/tx-flow/SafeTxProvider'
import TxLayout from '@/components/tx-flow/common/TxLayout'
import SignOrExecuteForm from '@/components/tx/SignOrExecuteForm'
import { createTx, createMultiSendCallOnlyTx } from '@/services/tx/tx-sender'
import { exportBuilder, exportDraftCopy, importBuilder, type DraftCall } from '@/services/tx/batch/builder'
import { checkCalls, fileLimit, reviewCalls, sameCalls } from '@/services/tx/batch/calls'
import { BatchDraftStorage, type Draft, sameVersion } from '@/services/tx/batch/draft'
import { CallEditor } from './CallEditor'
import { CallList } from './CallList'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { verifyDraftPrecision } from './tokenTransfer'

const Review = ({ draft, storage, blocked }: { draft: Draft; storage: BatchDraftStorage; blocked: boolean }) => {
  const { safe } = useSafeInfo()
  const provider = useWeb3ReadOnly()
  const { safeTx, setSafeTx, setSafeTxError } = useContext(SafeTxContext)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setSafeTx(undefined)
    setSafeTxError(undefined)
    const calls = draft.calls.map(({ to, value, data, operation }) => ({ to, value, data, operation }))
    setReady(false)
    setError('')
    verifyDraftPrecision(draft.calls, provider)
      .then(async () => {
        if (!active) return
        const tx = await (calls.length === 1 ? createTx(calls[0]) : createMultiSendCallOnlyTx(calls))
        if (!active) return
        if (!sameCalls(calls, reviewCalls(tx.data, safe.chainId, safe.version ?? '')))
          throw new Error('Built transaction differs from your draft')
        setSafeTx(tx)
        setReady(true)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [draft, provider, safe.chainId, safe.version, setSafeTx, setSafeTxError])
  if (error) return <Alert severity="error">{error}</Alert>
  if (!ready || !safeTx) return <Typography>Building transaction…</Typography>
  return (
    <SignOrExecuteForm
      isBatch
      disableSubmit={blocked}
      draft={draft}
      beforeSubmit={async () => {
        await verifyDraftPrecision(draft.calls, provider)
        if (
          !sameVersion(draft, storage.read()) ||
          !sameCalls(draft.calls, reviewCalls(safeTx.data, safe.chainId, safe.version ?? ''))
        )
          throw new Error('The draft changed. Return and review it again.')
      }}
    />
  )
}
function Batch({ safeAddress }: { safeAddress: string }) {
  const storage = useMemo(() => new BatchDraftStorage(safeAddress), [safeAddress])
  const [draft, setDraft] = useState<Draft>()
  const [calls, setCalls] = useState<DraftCall[]>([])
  const [edit, setEdit] = useState<number>()
  const [review, setReview] = useState(false)
  const [preview, setPreview] = useState<ReturnType<typeof importBuilder> & { name: string }>()
  const [confirm, setConfirm] = useState(false)
  const [large, setLarge] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const [clear, setClear] = useState(false)
  const [dirty, setDirty] = useState(false)
  const load = () => {
    try {
      const next = storage.read()
      setDraft(next)
      setCalls(next?.calls ?? [])
      setConflict(false)
      setDirty(false)
      setEdit(undefined)
      setPreview(undefined)
      setError('')
      setClear(false)
      setReview(false)
      setLarge(false)
      setNotice('')
    } catch (e) {
      setError((e as Error).message)
      setConflict(true)
    }
  }
  useEffect(() => {
    load()
    // The component is keyed by Safe address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storage])
  useEffect(() => {
    const listener = (event: StorageEvent) => {
      if (event.key !== null && event.key !== storage.fullKey) return
      if (review || busy || dirty || edit !== undefined || preview || clear) {
        setConflict(true)
        return
      }
      load()
    }
    window.addEventListener('storage', listener)
    return () => window.removeEventListener('storage', listener)
  })
  const save = async (next: DraftCall[], override = false) => {
    if (busy) return
    setError('')
    try {
      if (next.length) checkCalls(next)
      if (next.length > 100 && !large) throw new Error('Confirm the large batch before saving more than 100 calls.')
    } catch (e) {
      setError((e as Error).message)
      return
    }
    setBusy(true)
    try {
      const expected = override ? storage.read() : draft
      const result = await storage.write(expected, next)
      setDraft(result.saved)
      setCalls(result.saved?.calls ?? [])
      setConflict(false)
      setDirty(false)
      setNotice(
        result.compact
          ? 'Draft compacted. Some ABI fields may be omitted. All call bytes are preserved.'
          : next.length
          ? 'Saved on this device'
          : 'Draft cleared',
      )
      setEdit(undefined)
      setPreview(undefined)
      setClear(false)
    } catch (e) {
      setConflict(true)
      if (!preview && !clear) {
        setCalls(next)
        setDirty(true)
        setEdit(undefined)
      }
      setError('Draft not saved. Export a copy before closing. ' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const open = async (file: File) => {
    setBusy(true)
    setError('')
    setConfirm(false)
    try {
      if (file.size > fileLimit) throw new Error('File exceeds 1 MiB')
      setPreview({ ...importBuilder(await file.text(), safeAddress), name: file.name })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const download = () => {
    try {
      const link = document.createElement('a')
      link.download = 'goat-' + safeAddress.slice(0, 8) + '.batch.json'
      const copy = conflict
        ? exportDraftCopy(calls, safeAddress)
        : { text: exportBuilder(calls, safeAddress), rawOnly: false }
      if (copy.rawOnly)
        setError('Exported all call bytes. ABI fields could not be safely included. Keep this tab open to edit them.')
      link.href = URL.createObjectURL(new Blob([copy.text], { type: 'application/json' }))
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const move = (from: number, to: number) => {
    if (!Number.isInteger(from) || from < 0 || from >= calls.length || from === to) return
    const next = [...calls]
    next.splice(to, 0, ...next.splice(from, 1))
    void save(next)
  }
  const controls = (i: number) => (
    <Stack
      direction="row"
      flexWrap="wrap"
      alignItems="center"
      draggable
      onDragStart={(e) => e.dataTransfer.setData('application/x-goat-row', String(i))}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        const s = e.dataTransfer.getData('application/x-goat-row')
        if (s) move(Number(s), i)
      }}
    >
      <Typography sx={{ cursor: 'grab', p: 1 }} aria-label="Drag to reorder">
        ⠿
      </Typography>
      <Button size="small" disabled={busy || i === 0} onClick={() => move(i, i - 1)}>
        Up
      </Button>
      <Button size="small" disabled={busy || i === calls.length - 1} onClick={() => move(i, i + 1)}>
        Down
      </Button>
      <Button size="small" disabled={busy} onClick={() => setEdit(i)}>
        Edit
      </Button>
      <Button size="small" color="error" disabled={busy} onClick={() => save(calls.filter((_, idx) => idx !== i))}>
        Remove
      </Button>
    </Stack>
  )
  const needsConfirmation = preview && (preview.different || preview.checksum === 'mismatch')
  const canImport = !busy && (!needsConfirmation || confirm)
  return (
    <TxLayout
      title="Batch transactions"
      subtitle="One Safe transaction"
      hideNonce={!review}
      step={review ? 1 : 0}
      onBack={() => setReview(false)}
    >
      <Stack key="editor" spacing={2} sx={{ overflowWrap: 'anywhere' }}>
        <Typography variant="body2">GOAT 2345 · {safeAddress}</Typography>
        {typeof navigator !== 'undefined' && !navigator.locks && (
          <Alert severity="warning">
            Web Locks unavailable. Use one tab and clear the draft manually after submission.
          </Alert>
        )}
        {error && <Alert severity="error">{error}</Alert>}
        {conflict && (
          <Alert severity="warning">
            The saved draft may differ. Reload discards this tab’s edits.
            <Box>
              <Button onClick={load}>Reload saved draft</Button>
              {calls.length > 0 && (
                <>
                  <Button onClick={download}>Export my copy</Button>
                  <Button disabled={busy} onClick={() => save(calls, true)}>
                    Overwrite with my copy
                  </Button>
                </>
              )}
            </Box>
          </Alert>
        )}
        {(calls.length >= 100 || (!!preview && calls.length + preview.calls.length > 100)) && (
          <FormControlLabel
            control={<Checkbox checked={large} onChange={(e) => setLarge(e.target.checked)} />}
            label="I understand batches over 100 calls may exceed network limits."
          />
        )}
        {preview ? (
          <Stack spacing={1.5}>
            <Typography variant="h4">Review import</Typography>
            <Typography>
              {preview.name} · GOAT 2345 · Source Safe {preview.source ?? 'unspecified'}
            </Typography>
            {preview.checksum !== 'valid' && (
              <Alert severity="warning">
                {preview.checksum === 'missing'
                  ? 'No checksum provided. Verify every call.'
                  : 'Checksum mismatch. The file may have been edited.'}
              </Alert>
            )}
            {preview.different && (
              <Alert severity="warning">Different source Safe. Check hard-coded addresses in the arguments.</Alert>
            )}
            {needsConfirmation && (
              <FormControlLabel
                control={<Checkbox checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />}
                label="I have checked the source and any external edits."
              />
            )}
            <CallList calls={preview.calls} safe={safeAddress} />
            <Stack direction="row" flexWrap="wrap">
              <Button
                disabled={busy}
                onClick={() => {
                  setPreview(undefined)
                  setError('')
                }}
              >
                Cancel
              </Button>
              {calls.length > 0 && (
                <Button disabled={!canImport} onClick={() => save([...calls, ...preview.calls])}>
                  Append
                </Button>
              )}
              <Button variant="contained" disabled={!canImport} onClick={() => save(preview.calls)}>
                {calls.length ? 'Replace draft' : 'Import draft'}
              </Button>
            </Stack>
          </Stack>
        ) : edit !== undefined ? (
          <CallEditor
            row={calls[edit]}
            cancel={() => {
              setEdit(undefined)
              setError('')
            }}
            save={(c) => {
              const next = [...calls]
              next[edit] = c
              void save(next)
            }}
          />
        ) : (
          <>
            <Stack direction="row" flexWrap="wrap" gap={1}>
              <Button disabled={busy} variant="contained" onClick={() => setEdit(calls.length)}>
                Add transaction
              </Button>
              <Button component="label" variant="outlined" disabled={busy}>
                Import Builder JSON
                <input
                  hidden
                  type="file"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    e.target.value = ''
                    if (f) void open(f)
                  }}
                />
              </Button>
              {!!calls.length && <Button onClick={download}>Export Builder JSON</Button>}
            </Stack>
            {notice && !dirty && (
              <Typography role="status" variant="body2">
                {notice}
              </Typography>
            )}
            {calls.length ? (
              <>
                <CallList safe={safeAddress} calls={calls} controls={controls} />
                <Stack direction="row" justifyContent="space-between" flexWrap="wrap">
                  {clear ? (
                    <>
                      <Button onClick={() => setClear(false)}>Cancel</Button>
                      <Button color="error" disabled={busy} onClick={() => save([])}>
                        Confirm clear
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button color="error" disabled={busy} onClick={() => setClear(true)}>
                        Clear draft
                      </Button>
                      <Button
                        variant="contained"
                        disabled={busy || conflict || !draft || dirty || (calls.length > 100 && !large)}
                        onClick={() => setReview(true)}
                      >
                        Review batch
                      </Button>
                    </>
                  )}
                </Stack>
              </>
            ) : (
              <Typography>
                Add BTC, ERC-20 or contract calls. Calls run in order using one Safe nonce. Drafts are saved only on
                this device.
              </Typography>
            )}
          </>
        )}
      </Stack>
      <Stack key="review" spacing={2}>
        {conflict && <Alert severity="error">The draft changed in another tab. Go back to resolve the conflict.</Alert>}
        {review && draft && <Review draft={draft} storage={storage} blocked={conflict} />}
      </Stack>
    </TxLayout>
  )
}
export default function BatchTransactions() {
  const { safeAddress, safe } = useSafeInfo()
  return safeAddress && safe.chainId === '2345' ? (
    <Batch key={safeAddress} safeAddress={safeAddress} />
  ) : (
    <Alert severity="warning">Open a GOAT Safe before creating a batch.</Alert>
  )
}
