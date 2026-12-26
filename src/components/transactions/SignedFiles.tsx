import { useMemo, useState, useCallback } from 'react'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import type { SafeTransaction } from '@safe-global/safe-core-sdk-types'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import useSafeInfo from '@/hooks/useSafeInfo'
import useAsync from '@/hooks/useAsync'
import { useAppDispatch, useAppSelector } from '@/store'
import { addOrUpdateTx, EternalSafeTransaction, type AddedTxsState } from '@/store/addedTxsSlice'
import localStorageService from '@/services/local-storage/local'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import {
  FILE_LIMIT,
  canShareFile,
  prepareSignedFile,
  parseSignedFile,
  mergeSignedFiles,
} from '@/services/tx/signedFiles'
import { asError } from '@/services/exceptions/utils'

type Preview = Awaited<ReturnType<typeof prepareSignedFile>>

const ExportActions = ({ preview }: { preview: Preview }) => {
  const [notice, setNotice] = useState('')
  const [manualCopy, setManualCopy] = useState(false)
  const file = useMemo(() => {
    try {
      return new File([preview.text], preview.name, { type: 'application/json' })
    } catch {
      return undefined
    }
  }, [preview])
  const share = async () => {
    if (!file) return
    try {
      await navigator.share({ files: [file] })
      setNotice('Check with the recipient that they received the file.')
    } catch (err) {
      setNotice(
        asError(err).name === 'AbortError'
          ? 'Sharing was cancelled or no app was available. You can still download or copy the file.'
          : 'Sharing is unavailable. Download the file or copy the JSON instead.',
      )
    }
  }
  const download = () => {
    try {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file ?? new Blob([preview.text], { type: 'application/json' }))
      link.download = preview.name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      setNotice('If the file did not download, use Copy signed JSON.')
    } catch {
      setNotice('Download is unavailable. Use Copy signed JSON.')
    }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(preview.text)
      setNotice('Signed JSON copied. Send it only to a trusted recipient.')
    } catch {
      setManualCopy(true)
      setNotice('Select and copy the complete JSON below.')
    }
  }
  return (
    <Stack spacing={1}>
      <Alert severity="warning">
        This file includes signatures and transaction data. Anyone with enough signatures may execute it.
      </Alert>
      <Typography>
        Send it to the other owners. Open Queue → Import signed files on the receiving device. Signatures do not sync
        automatically.
      </Typography>
      {file && canShareFile(file) && (
        <Button variant="contained" onClick={share}>
          Share signed file
        </Button>
      )}
      <Button variant="outlined" onClick={download}>
        Download signed JSON
      </Button>
      <Button onClick={copy}>Copy signed JSON</Button>
      {notice && <Typography role="status">{notice}</Typography>}
      {manualCopy && (
        <TextField
          multiline
          rows={4}
          value={preview.text}
          inputProps={{ readOnly: true }}
          onFocus={(event) => event.target.select()}
        />
      )}
    </Stack>
  )
}

const PreviewDetails = ({ preview }: { preview: Preview }) => {
  const { verified, hash, calls, threshold } = preview
  const data = verified.data
  return (
    <Stack spacing={1} sx={{ overflowWrap: 'anywhere' }}>
      <Typography>
        <strong>
          {verified.signatures.size} of {threshold} signatures
        </strong>{' '}
        · Nonce {data.nonce} · {calls.length} calls
      </Typography>
      <Typography variant="body2">Safe transaction hash {hash}</Typography>
      {Array.from(verified.signatures.keys())
        .sort()
        .map((signer) => (
          <Typography variant="body2" key={signer}>
            {signer}
          </Typography>
        ))}
      <details>
        <summary>Transaction and gas parameters</summary>
        <pre style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(data, null, 2)}</pre>
      </details>
      {calls.map((call, i) => (
        <Box key={i}>
          <strong>#{i + 1}</strong> {call.to} · {call.value} wei
          {call.data !== '0x' && (
            <details>
              <summary>Raw call {call.data.slice(0, 10)}</summary>
              {call.data}
            </details>
          )}
        </Box>
      ))}
    </Stack>
  )
}

const SignedFileDialog = ({
  tx,
  close,
  expectedHash,
}: {
  tx?: SafeTransaction
  close: () => void
  expectedHash?: string
}) => {
  const {
    safe: { chainId },
    safeAddress,
  } = useSafeInfo()
  const provider = useWeb3ReadOnly()
  const dispatch = useAppDispatch()
  const records = useAppSelector((state) => state.addedTxs[chainId]?.[safeAddress])
  const [texts, setTexts] = useState<string[]>([])
  const [paste, setPaste] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const scope = useMemo(() => ({ chainId, safeAddress }), [chainId, safeAddress])
  const prepare = useCallback(async () => {
    if (!provider) throw new Error('Waiting for a connection to GOAT')
    if (tx) return prepareSignedFile(provider, scope, tx)
    if (!texts.length) return
    const { hash } = parseSignedFile(texts[0], scope)
    if (expectedHash && expectedHash.toLowerCase() !== hash) throw new Error('This file belongs to another transaction')
    const record = records?.[hash]
    const local =
      record && new EternalSafeTransaction(record.data, record.signatures, record.timestamp, record.contractSignatures)
    return mergeSignedFiles(provider, scope, texts, local)
  }, [provider, scope, tx, texts, expectedHash, records])
  const [result, previewError, loading] = useAsync(async () => {
    const preview = await prepare()
    return { preview, scope, texts, tx, records }
  }, [scope, tx, texts, records, prepare])
  const preview =
    result?.scope === scope && result.texts === texts && result.tx === tx && result.records === records
      ? result.preview
      : undefined

  const load = async (files: File[]) => {
    setError('')
    setBusy(true)
    try {
      const added: string[] = []
      for (const file of files) {
        if (file.size > FILE_LIMIT) throw new Error('File exceeds 1 MiB')
        added.push(await file.text())
      }
      setTexts((prev) => [...prev, ...added])
    } catch (err) {
      setError(asError(err).message)
    } finally {
      setBusy(false)
    }
  }
  const commit = async () => {
    if (!preview || busy || tx) return
    setBusy(true)
    try {
      const fresh = await prepare()
      if (
        !fresh ||
        fresh.text !== preview.text ||
        fresh.threshold !== preview.threshold ||
        fresh.nonce !== preview.nonce
      ) {
        throw new Error('Transaction state changed. Reopen the preview.')
      }
      dispatch((save, getState) => {
        if (getState().addedTxs[chainId]?.[safeAddress]?.[fresh.hash] !== records?.[fresh.hash]) {
          throw new Error('Your queue changed during verification. Reopen the preview.')
        }
        save(addOrUpdateTx({ chainId, safeAddress, txKey: fresh.hash, tx: fresh.verified }))
      })
      const saved = localStorageService.getItem<AddedTxsState>('addedTxs')?.[chainId]?.[safeAddress]?.[fresh.hash]
      if (
        !saved ||
        Array.from(fresh.verified.signatures).some(([owner, sig]) => saved.signatures[owner] !== sig.data)
      ) {
        throw new Error('Merged in memory only. Keep the original files and check device storage.')
      }
      close()
    } catch (err) {
      setError(asError(err).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open fullWidth onClose={busy ? undefined : close}>
      <DialogTitle>{tx ? 'Share signed file' : 'Import signed files'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
          <Typography>
            GOAT {chainId} · Safe {safeAddress}
          </Typography>
          {!tx && (
            <Stack
              spacing={1}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                if (!busy) void load(Array.from(e.dataTransfer.files))
              }}
            >
              <Typography>
                Drop or choose files for one transaction. Review each call before merging. This does not sign or
                execute.
              </Typography>
              <Button component="label" variant="outlined" disabled={busy}>
                {texts.length ? 'Add more files' : 'Choose signed files'}
                <input
                  type="file"
                  multiple
                  hidden
                  disabled={busy}
                  onChange={(event) => {
                    const files = Array.from(event.target.files ?? [])
                    event.target.value = ''
                    void load(files)
                  }}
                />
              </Button>
              <TextField
                label="Paste signed JSON"
                multiline
                maxRows={4}
                value={paste}
                onChange={(event) => setPaste(event.target.value)}
              />
              <Button
                disabled={busy || !paste.trim()}
                onClick={() => {
                  setError('')
                  setTexts([...texts, paste])
                  setPaste('')
                }}
              >
                Add pasted JSON
              </Button>
              {texts.map((_, i) => (
                <Button
                  key={i}
                  disabled={busy}
                  onClick={() => {
                    setError('')
                    setTexts(texts.filter((_, j) => i !== j))
                  }}
                >
                  Remove file {i + 1}
                </Button>
              ))}
            </Stack>
          )}
          {(busy || loading) && <Typography role="status">Checking transaction and signatures…</Typography>}
          {(error || previewError) && <Alert severity="error">{error || previewError?.message}</Alert>}
          {preview && tx && <ExportActions preview={preview} />}
          {preview && <PreviewDetails preview={preview} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={close}>
          Close
        </Button>
        {!tx && (
          <Button variant="contained" disabled={!preview || busy || loading || !!error || !!paste} onClick={commit}>
            Review &amp; merge
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}

export const SignedFiles = ({ tx, expectedHash }: { tx?: SafeTransaction; expectedHash?: string }) => {
  const [open, setOpen] = useState(false)
  const { safe, safeAddress } = useSafeInfo()
  if (!safeAddress || safe.chainId !== GOAT_MAINNET_CHAIN_ID) return null
  return (
    <>
      <Button
        variant="outlined"
        size="small"
        onClick={(event) => {
          event.stopPropagation()
          setOpen(true)
        }}
      >
        {tx ? 'Share signed file' : 'Import signed files'}
      </Button>
      {open && <SignedFileDialog key={safeAddress} tx={tx} expectedHash={expectedHash} close={() => setOpen(false)} />}
    </>
  )
}
