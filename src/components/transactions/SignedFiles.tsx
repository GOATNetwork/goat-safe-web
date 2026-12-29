import { createPortal } from 'react-dom'
import { shortenAddress } from '@/utils/formatters'
import { FileHandoff, type Attachment } from './FileHandoff'
import { SignatureIssues } from './SignatureIssues'
import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { utils } from 'ethers'
import { readJSON } from '@/services/tx/batch/builder'
import { saveMessage } from '@/services/tx/batch/messages'
import { encodeTransactionMagicLink } from '@/services/tx/txMagicLink'
import { CallList } from '@/components/tx-flow/flows/BatchTransactions/CallList'
import { AppRoutes } from '@/config/routes'
import {
  Alert,
  Box,
  Button,
  type ButtonProps,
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
import useAddressBook from '@/hooks/useAddressBook'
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
  reviewSignedGroup,
} from '@/services/tx/signedFiles'
import { asError } from '@/services/exceptions/utils'

type Preview = Awaited<ReturnType<typeof prepareSignedFile>>

export function shareMethod(length: number) {
  if (!length || length > 8192) return 'file'
  return length <= 2000 ? 'link' : 'long'
}

function SignerProgress({ preview }: { preview: Preview }) {
  const { verified, owners, threshold, nonce } = preview
  const addressBook = useAddressBook()
  const ownerLabel = (owner: string, full = false) => {
    const address = utils.getAddress(owner)
    const name = addressBook[address] || addressBook[address.toLowerCase()]
    const label = full ? address : shortenAddress(address)
    return name ? (
      <>
        <bdi>{name}</bdi> ({label})
      </>
    ) : (
      label
    )
  }
  const ownerList = (addresses: string[]) =>
    addresses.map((owner, i) => (
      <span key={owner}>
        {i > 0 && ', '}
        {ownerLabel(owner)}
      </span>
    ))
  const signed = Array.from(verified.signatures.keys()).sort()
  const candidates = owners.filter((owner) => !verified.signatures.has(owner.toLowerCase()))
  const missing = Math.max(0, threshold - signed.length)
  return (
    <Stack spacing={0.5} sx={{ overflowWrap: 'anywhere' }}>
      <Typography fontWeight="bold">
        {signed.length} of {threshold} verified signatures ·{' '}
        {missing ? missing + ' still needed' : 'Threshold reached · awaiting execution'}
      </Typography>
      {verified.data.nonce > nonce && (
        <Alert severity="info">
          Wait for nonce {verified.data.nonce}. The current Safe nonce is {nonce}.
        </Alert>
      )}
      <Typography variant="body2">Signed · {ownerList(signed)}</Typography>
      {missing > 0 && (
        <Typography variant="body2">
          Request {missing} more from · {ownerList(candidates)}
        </Typography>
      )}
      <details>
        <summary>Full owner addresses</summary>
        {owners.map((owner) => (
          <Typography variant="body2" key={owner}>
            {verified.signatures.has(owner.toLowerCase()) ? 'Verified' : 'Available'} · {ownerLabel(owner, true)}
          </Typography>
        ))}
      </details>
    </Stack>
  )
}

const ExportActions = ({ preview }: { preview: Preview }) => {
  const [notice, setNotice] = useState('')
  const [manualCopy, setManualCopy] = useState('')
  const safe = utils.getAddress(preview.scope.safeAddress)
  const url = preview.preimage
    ? ''
    : location.origin +
      AppRoutes.transactions.tx +
      '/?safe=goat:' +
      safe +
      '&tx=' +
      encodeTransactionMagicLink({
        data: preview.verified.data,
        signatures: preview.verified.signatures,
      } as SafeTransaction)
  const sharing = shareMethod(url.length)
  const instructions =
    'GOAT Mainnet (2345) | Safe ' +
    safe +
    ' | Nonce ' +
    preview.verified.data.nonce +
    ' | SafeTxHash ' +
    preview.hash +
    ' | ' +
    preview.verified.signatures.size +
    ' of ' +
    preview.threshold +
    '. Open your trusted GOAT Safe site → Queue → Import signed files. Verify the Safe, hash and calls before signing. Send back the updated file or execute as agreed.'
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
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setNotice('Copied. Send only to a trusted recipient.')
    } catch {
      setManualCopy(text)
      setNotice('Select and copy the text below.')
    }
  }
  return (
    <Stack spacing={1}>
      <Typography variant="body2">
        Send the same snapshot privately to several owners in parallel or pass the latest copy on. Each signer returns
        an updated copy. Other browsers and old links do not update automatically.
      </Typography>
      <Alert severity="warning">
        Anyone with enough signatures can execute. Deleting a file or link cannot revoke a signature.
        {sharing !== 'file' &&
          ' Links contain transaction data and signatures and may appear in history and server logs.'}
      </Alert>
      {sharing === 'link' ? (
        <Button variant="contained" onClick={() => copy(url)}>
          Copy Smart Link
        </Button>
      ) : (
        <Button variant="contained" onClick={download}>
          Download signed JSON
        </Button>
      )}
      {sharing === 'long' && (
        <Alert severity="warning">This link may be truncated. Send the signed file instead.</Alert>
      )}
      {sharing === 'file' && (
        <Typography variant="body2">Use a file or JSON for messages and oversized links.</Typography>
      )}
      <details>
        <summary>More sharing options</summary>
        <Stack>
          {file && canShareFile(file) && <Button onClick={share}>Share signed file</Button>}
          {sharing === 'link' && <Button onClick={download}>Download signed JSON</Button>}
          {sharing === 'long' && <Button onClick={() => copy(url)}>Copy long Smart Link</Button>}
          <Button onClick={() => copy(preview.text)}>Copy signed JSON</Button>
          <Button onClick={() => copy(instructions)}>Copy instructions</Button>
        </Stack>
      </details>
      {notice && <Typography role="status">{notice}</Typography>}
      {manualCopy && (
        <TextField
          multiline
          rows={4}
          value={manualCopy}
          inputProps={{ readOnly: true }}
          onFocus={(event) => event.target.select()}
        />
      )}
    </Stack>
  )
}

export const SignedFileActions = ({ tx, hash }: { tx: SafeTransaction; hash: string }) => {
  const {
    safe: { chainId },
    safeAddress,
  } = useSafeInfo()
  const provider = useWeb3ReadOnly()
  const [attempt, retry] = useState(0)
  const [result, problem, loading] = useAsync(async () => {
    if (!provider) throw new Error('Waiting for GOAT RPC')
    const preview = await prepareSignedFile(provider, { chainId, safeAddress }, tx)
    if (preview.hash.toLowerCase() !== hash.toLowerCase()) throw new Error('The transaction hash has changed.')
    return { tx, preview }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tx, provider, chainId, safeAddress, hash, attempt])
  if (loading) return <Typography role="status">Checking signatures before sharing…</Typography>
  if (problem || !result || result.tx !== tx)
    return (
      <Alert severity="warning" action={<Button onClick={() => retry((v) => v + 1)}>Retry</Button>}>
        {problem?.message || 'Check signatures before sharing.'}
      </Alert>
    )
  const preview = result.preview
  if (
    preview.scope.chainId !== chainId ||
    preview.scope.safeAddress !== safeAddress ||
    preview.hash.toLowerCase() !== hash.toLowerCase()
  )
    return null
  return (
    <>
      <Typography>
        GOAT {chainId} · Safe {safeAddress} · Nonce {preview.verified.data.nonce}
      </Typography>
      <SignerProgress preview={preview} />
      <SignatureIssues issues={preview.quarantined} />
      {preview.verified.signatures.size >= preview.threshold && (
        <Typography>Review and execute in the queue or share with your executor.</Typography>
      )}
      {preview.calls.length === 1 && !preview.preimage ? (
        <CallList safe={safeAddress} calls={preview.calls} />
      ) : (
        <details>
          <summary>Review {preview.preimage ? 'message' : preview.calls.length + ' calls'}</summary>
          <PreviewDetails preview={preview} />
        </details>
      )}
      <ExportActions preview={preview} />
    </>
  )
}

const PreviewDetails = ({ preview }: { preview: Preview }) => {
  const { verified, hash, calls } = preview
  const data = verified.data
  return (
    <Stack spacing={1} sx={{ overflowWrap: 'anywhere' }}>
      <Typography>
        Nonce {data.nonce} · {calls.length} calls
      </Typography>
      <SignerProgress preview={preview} />
      <Typography variant="body2">Safe transaction hash {hash}</Typography>
      <details>
        <summary>Transaction and gas parameters</summary>
        <pre style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(data, null, 2)}</pre>
      </details>
      {preview.preimage ? (
        <Alert severity="warning">This file includes the original message. {JSON.stringify(preview.preimage)}</Alert>
      ) : (
        <CallList
          safe={preview.scope.safeAddress}
          calls={calls}
          policy={{ owners: preview.owners, threshold: preview.threshold }}
        />
      )}
    </Stack>
  )
}

type Parsed = ReturnType<typeof parseSignedFile>
const readFiles = async (files: File[]) => {
  const result: Attachment[] = []
  for (const file of files) {
    try {
      if (file.size > FILE_LIMIT) throw new Error('File exceeds 1 MiB')
      result.push({ name: file.name, text: await file.text() })
    } catch (e) {
      result.push({ name: file.name, text: '', problem: asError(e).message })
    }
  }
  return result
}
export function WelcomeSignedFiles() {
  const router = useRouter()
  const [files, setFiles] = useState<Attachment[]>([])
  const [address, setAddress] = useState('')
  const [error, setError] = useState('')
  const handoff = useContext(FileHandoff)
  const [paste, setPaste] = useState('')
  const [pasting, setPasting] = useState(false)
  const [loading, setLoading] = useState(false)
  const load = async (input: File[] | string) => {
    if (loading) return
    setLoading(true)
    setError('')
    try {
      const attachments = typeof input === 'string' ? [{ name: 'Pasted JSON', text: input }] : await readFiles(input)
      if (!attachments.length) return
      let address = ''
      for (const file of attachments) {
        try {
          if (file.problem) throw new Error(file.problem)
          const info = readJSON(file.text) as Preview['scope']
          if (!info?.safeAddress) throw new Error('Choose a GOAT Safe signed transaction file.')
          const target = utils.getAddress(info.safeAddress)
          parseSignedFile(file.text, { chainId: GOAT_MAINNET_CHAIN_ID, safeAddress: target })
          if (address && target !== address) throw new Error('Choose files for one Safe at a time.')
          address = target
        } catch (e) {
          throw new Error(file.name + ' · ' + asError(e).message)
        }
      }
      setFiles(attachments)
      setAddress(address)
    } catch (e) {
      setError(asError(e).message)
    } finally {
      setLoading(false)
    }
  }
  const openQueue = async () => {
    if (!handoff || loading) return
    setLoading(true)
    const transfer = { files, address, expires: Date.now() + 60000 }
    handoff.current = transfer
    window.setTimeout(() => {
      if (handoff.current === transfer) handoff.current = { ...transfer, files: [] }
    }, 60000)
    try {
      const opened = await router.push({ pathname: AppRoutes.transactions.queue, query: { safe: 'goat:' + address } })
      if (!opened) throw new Error('Could not open the queue. Please try again.')
    } catch (e) {
      if (handoff.current === transfer) handoff.current = undefined
      setAddress('')
      setError(asError(e).message)
    } finally {
      setLoading(false)
    }
  }
  return (
    <Box my={2}>
      <Button component="label" variant="outlined" disabled={loading}>
        Import signed files
        <input
          hidden
          type="file"
          multiple
          onChange={(e) => {
            void load(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
      </Button>
      <Button disabled={loading} onClick={() => setPasting((v) => !v)}>
        Paste signed JSON
      </Button>
      {pasting && (
        <Stack spacing={1} my={1}>
          <TextField multiline rows={4} label="Signed JSON" value={paste} onChange={(e) => setPaste(e.target.value)} />
          <Button disabled={loading || !paste.trim()} onClick={() => load(paste)}>
            Review pasted JSON
          </Button>
        </Stack>
      )}
      {error && <Alert severity="error">{error}</Alert>}
      <Dialog open={!!address} onClose={() => setAddress('')}>
        <DialogTitle>Open Safe on GOAT 2345?</DialogTitle>
        <DialogContent sx={{ overflowWrap: 'anywhere' }}>
          {address}
          <Typography>
            Verify the address before opening the queue. You will review the files before merging.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAddress('')}>Cancel</Button>
          <Button variant="contained" disabled={loading} onClick={openQueue}>
            Open and review
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  )
}

function ImportGroup({
  items,
  scope,
  close,
  nonceConflict,
  remove,
  footer,
  reading,
}: {
  footer?: HTMLDivElement | null
  reading: boolean
  items: { file: Attachment; parsed: Parsed }[]
  scope: Preview['scope']
  close: () => void
  nonceConflict: boolean
  remove: (file: Attachment) => void
}) {
  const { chainId, safeAddress } = scope
  const { hash } = items[0].parsed
  const provider = useWeb3ReadOnly()
  const dispatch = useAppDispatch()
  const records = useAppSelector((s) => s.addedTxs[chainId]?.[safeAddress])
  const record = records?.[hash]
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [done, setDone] = useState<typeof items>()
  const [choices, setChoices] = useState<Record<string, string>>({})
  const current = useRef<typeof items>()
  useEffect(() => {
    current.current = items
    return () => {
      current.current = undefined
    }
  }, [items])
  const prepare = async () => {
    if (!provider) throw new Error('Waiting for GOAT RPC. Signatures have not been verified.')
    const local = record && EternalSafeTransaction.fromRecord(record)
    const group = await reviewSignedGroup(
      provider,
      scope,
      items.map((i) => i.parsed),
      local,
      choices,
    )
    const errors = new Map<Attachment, string>()
    for (const [index, message] of group.errors) errors.set(items[index].file, message)
    const valid = items.filter(({ file }) => !errors.has(file))
    return { ...group, errors, items, record, valid, choices }
  }
  // An explicit retry also re-reads the chain state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const [result, problem, loading] = useAsync(prepare, [items, record, provider, scope, retry, choices])
  const preview =
    result?.items === items && result.record === record && result.choices === choices ? result.preview : undefined
  const commit = async () => {
    if (!preview || busy) return
    setBusy(true)
    setError('')
    try {
      const { preview: fresh, errors } = await prepare()
      if (current.current !== items) return
      if (
        !fresh ||
        fresh.text !== preview.text ||
        fresh.nonce !== preview.nonce ||
        fresh.threshold !== preview.threshold ||
        JSON.stringify(fresh.owners) !== JSON.stringify(preview.owners) ||
        JSON.stringify(fresh.localIssues) !== JSON.stringify(preview.localIssues) ||
        errors.size !== result?.errors.size
      )
        throw new Error('State changed. Verify again before merging.')
      dispatch((save, getState) => {
        if (getState().addedTxs[chainId]?.[safeAddress]?.[hash] !== record)
          throw new Error('Queue changed. Refresh the preview.')
        if (fresh.preimage && !saveMessage(scope, hash, fresh.preimage))
          throw new Error('Unable to save the original message.')
        save(addOrUpdateTx({ chainId, safeAddress, txKey: hash, tx: fresh.verified, checkedIssues: fresh.localIssues }))
      })
      const saved = localStorageService.getItem<AddedTxsState>('addedTxs')?.[chainId]?.[safeAddress]?.[hash]
      if (!saved || Array.from(fresh.verified.signatures).some(([owner, sig]) => saved.signatures[owner] !== sig.data))
        throw new Error('Merged in memory only. Keep the original files and check device storage.')
      if (!errors.size) close()
      else setDone(items)
    } catch (e) {
      setError(asError(e).message)
    } finally {
      setBusy(false)
    }
  }
  const included = new Set(result?.localOwners ?? [])
  const confirm = (
    <Button
      variant="contained"
      disabled={reading || !preview || loading || busy || !!error || done === items}
      onClick={commit}
    >
      {footer === undefined ? 'Review & import this group' : 'Review & import signatures'}
    </Button>
  )
  return (
    <Stack spacing={1.5} sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
      {nonceConflict && (
        <Alert severity="error">
          Different transactions use this nonce. Verify the hash and choose the intended transaction.
        </Alert>
      )}
      {preview && (
        <>
          <SignatureIssues issues={preview.localIssues} />
          <PreviewDetails preview={preview} />
          <Typography variant="body2">Previously verified · {result?.localOwners.length}</Typography>
        </>
      )}
      {!!result?.errors.size && (
        <Alert severity="warning">
          {result.errors.size} file(s) excluded. Only the verified signatures shown above can be imported.
        </Alert>
      )}
      <details open={!!result?.errors.size}>
        <summary>Files and duplicate signatures ({items.length})</summary>
        {items.map(({ file, parsed }, i) => {
          const signers = Array.from(parsed.tx.signatures.keys())
          const failed = result?.errors.get(file)
          const duplicates = signers.filter((s) => included.has(s)).length
          if (!failed) signers.forEach((s) => included.add(s))
          return (
            <Box key={i}>
              <Typography variant="body2">
                {file.name} ·{' '}
                {failed
                  ? 'Excluded'
                  : preview
                  ? signers.length - duplicates + ' new, ' + duplicates + ' repeated'
                  : 'Unverified'}
              </Typography>
              {failed && <Alert severity="error">{failed}</Alert>}
              <Button size="small" disabled={busy} onClick={() => remove(file)}>
                Remove file {i + 1}
              </Button>
            </Box>
          )
        })}
      </details>
      {!loading &&
        result?.items === items &&
        result.conflicts.map(({ owner, keep, options }) => (
          <Alert key={owner} severity="warning" sx={{ overflowWrap: 'anywhere' }}>
            Different signatures for {owner}.{' '}
            {keep ? 'The saved signature takes priority after verification.' : 'Choose one signature to verify again.'}
            {!keep &&
              Array.from(options, ([key, indices]) => (
                <Button
                  key={key}
                  disabled={busy}
                  variant={choices[owner] === key ? 'contained' : 'outlined'}
                  onClick={() => {
                    setError('')
                    setChoices((previous) => ({ ...previous, [owner]: key }))
                  }}
                >
                  {indices
                    .map((i) => 'File ' + (items.indexOf(result.valid[i]) + 1) + ' · ' + result.valid[i].file.name)
                    .join(', ')}{' '}
                  · {key.split('-')[0]} · {key.slice(-8)}
                </Button>
              ))}
          </Alert>
        ))}
      {problem && <Alert severity="error">{problem.message}</Alert>}
      {error && <Alert severity="error">{error}</Alert>}
      {loading ? (
        <Typography role="status">Checking transaction and signatures…</Typography>
      ) : preview ? null : (
        <>
          <Typography>Unverified preview · No signatures counted · {hash}</Typography>
          <CallList calls={items[0].parsed.calls} safe={safeAddress} />
        </>
      )}
      {(error || problem || !!result?.errors.size) && (
        <Button
          onClick={() => {
            setRetry((n) => n + 1)
            setError('')
          }}
        >
          Verify again
        </Button>
      )}
      {done === items && (
        <Alert severity="success">Verified signatures saved. Review remaining files separately.</Alert>
      )}
      {footer === undefined ? confirm : footer && createPortal(confirm, footer)}
    </Stack>
  )
}

export function SignedFileDialog({
  tx,
  expectedHash,
  initial = [],
  close,
}: {
  tx?: SafeTransaction
  expectedHash?: string
  initial?: Attachment[]
  close: () => void
}) {
  const {
    safe: { chainId },
    safeAddress,
  } = useSafeInfo()
  const provider = useWeb3ReadOnly()
  const scope = useMemo(() => ({ chainId, safeAddress }), [chainId, safeAddress])
  const [files, setFiles] = useState(initial)
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState(false)
  const [checkAgain, retry] = useState(0)
  const [preview, problem, loading] = useAsync(async () => {
    if (!tx) return
    if (!provider) throw new Error('Waiting for GOAT RPC')
    return prepareSignedFile(provider, scope, tx)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tx, provider, scope, checkAgain])
  const { groups, errors } = useMemo(() => {
    const groups = new Map<string, { file: Attachment; parsed: Parsed }[]>()
    const errors: Attachment[] = []
    for (const file of files) {
      try {
        if (file.problem) throw new Error(file.problem)
        const parsed = parseSignedFile(file.text, scope)
        if (expectedHash && parsed.hash !== expectedHash.toLowerCase())
          throw new Error('This file belongs to a different transaction')
        const group = groups.get(parsed.hash) ?? []
        group.push({ file, parsed })
        groups.set(parsed.hash, group)
      } catch (e) {
        errors.push({ ...file, problem: asError(e).message })
      }
    }
    return { groups, errors }
  }, [scope, files, expectedHash])
  const remove = (f: Attachment) => setFiles((prev) => prev.filter((file) => file !== f))
  const add = async (input: File[]) => {
    setBusy(true)
    try {
      const loaded = await readFiles(input)
      setFiles((prev) => [...prev, ...loaded])
    } finally {
      setBusy(false)
    }
  }
  const records = useAppSelector((s) => s.addedTxs[chainId]?.[safeAddress])
  return (
    <Dialog open fullWidth onClose={close}>
      <DialogTitle>{tx ? 'Share signed file' : 'Import signed files'}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
          <Typography>
            GOAT {chainId} · Safe {safeAddress}
          </Typography>
          {tx ? (
            <>
              {problem && (
                <Alert severity="error">
                  {problem.message}
                  <Button onClick={() => retry((n) => n + 1)}>Retry</Button>
                </Alert>
              )}
              {loading ? (
                <Typography>Verifying signatures…</Typography>
              ) : (
                preview && (
                  <>
                    <SignatureIssues issues={preview.quarantined} />
                    <PreviewDetails preview={preview} />
                    <ExportActions preview={preview} />
                  </>
                )
              )}
            </>
          ) : (
            <>
              <Typography>
                Importing saves verified signatures on this device. Signing and execution are separate steps.
              </Typography>
              {groups.size > 1 && (
                <Alert severity="info">
                  Review and import each transaction separately. Check the full hash before confirming each group.
                </Alert>
              )}
              <details key={groups.size ? 'more' : 'first'} open={!groups.size}>
                <summary>{groups.size ? 'Add files or paste JSON' : 'Choose files or paste JSON'}</summary>
                <Stack
                  spacing={1}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault()
                    if (!busy) void add(Array.from(e.dataTransfer.files))
                  }}
                >
                  <Typography>
                    Choose or drop one or more files. Review each transaction separately. Importing does not sign or
                    execute.
                  </Typography>
                  <Button component="label" variant="outlined" disabled={busy}>
                    {files.length ? 'Add more files' : 'Choose signed files'}
                    <input
                      type="file"
                      multiple
                      hidden
                      disabled={busy}
                      onChange={(e) => {
                        void add(Array.from(e.target.files ?? []))
                        e.target.value = ''
                      }}
                    />
                  </Button>
                  <TextField
                    label="Paste signed JSON"
                    multiline
                    maxRows={4}
                    value={paste}
                    onChange={(e) => setPaste(e.target.value)}
                  />
                  <Button
                    disabled={busy || !paste.trim()}
                    onClick={() => {
                      setFiles([...files, { name: 'Pasted JSON', text: paste }])
                      setPaste('')
                    }}
                  >
                    Add pasted JSON
                  </Button>
                </Stack>
              </details>
              {errors.map((file, i) => (
                <Alert
                  key={i}
                  severity="error"
                  onClose={() => setFiles(files.filter((f) => f.name !== file.name || f.text !== file.text))}
                >
                  {file.name} · {file.problem}
                </Alert>
              ))}
              {Array.from(groups, ([hash, items]) => {
                const nonce = items[0].parsed.tx.data.nonce
                const conflict =
                  Array.from(groups).some(([k, other]) => k !== hash && other[0].parsed.tx.data.nonce === nonce) ||
                  Object.entries(records ?? {}).some(([k, r]) => k !== hash && r.data.nonce === nonce)
                return (
                  <ImportGroup
                    key={hash}
                    reading={busy}
                    footer={groups.size === 1 ? footer : undefined}
                    scope={scope}
                    items={items}
                    nonceConflict={conflict}
                    remove={remove}
                    close={() => {
                      if (groups.size === 1 && !errors.length && !paste) close()
                      else setFiles((prev) => prev.filter((f) => !items.some((item) => item.file === f)))
                    }}
                  />
                )
              })}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ flexShrink: 0, pb: 'max(8px, env(safe-area-inset-bottom))' }}>
        <Button onClick={close}>{tx ? 'Close' : 'Cancel'}</Button>
        {!tx && groups.size === 1 && <div ref={setFooter} data-testid="single-group-actions" />}
      </DialogActions>
    </Dialog>
  )
}

export const SignedFiles = ({
  tx,
  expectedHash,
  receive = false,
  buttonProps,
}: {
  tx?: SafeTransaction
  expectedHash?: string
  receive?: boolean
  buttonProps?: Pick<ButtonProps, 'fullWidth' | 'size' | 'sx'>
}) => {
  const [open, setOpen] = useState(false)
  const [initial, setInitial] = useState<Attachment[]>()
  const { safe, safeAddress } = useSafeInfo()
  const handoff = useContext(FileHandoff)
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (!receive || !handoff?.current || !safeAddress || !safe.chainId) return
    const pending = handoff.current
    handoff.current = undefined
    if (
      pending.expires <= Date.now() ||
      safe.chainId !== GOAT_MAINNET_CHAIN_ID ||
      pending.address.toLowerCase() !== safeAddress.toLowerCase()
    ) {
      setExpired(true)
      return
    }
    setInitial(pending.files)
    setOpen(true)
  }, [handoff, receive, safeAddress, safe.chainId])
  if (!safeAddress || safe.chainId !== GOAT_MAINNET_CHAIN_ID) return null
  return (
    <>
      {expired && (
        <Alert severity="warning" onClose={() => setExpired(false)}>
          File transfer expired or the Safe changed. Check the Safe and import the files again.
        </Alert>
      )}
      <Button
        variant="outlined"
        size="small"
        {...buttonProps}
        onClick={(e) => {
          e.stopPropagation()
          setOpen(true)
        }}
      >
        {tx ? 'Share signed file' : 'Import signed files'}
      </Button>
      {open && (
        <SignedFileDialog
          key={safeAddress}
          initial={initial}
          tx={tx}
          expectedHash={expectedHash}
          close={() => {
            setOpen(false)
            setInitial(undefined)
          }}
        />
      )}
    </>
  )
}
