import { useState } from 'react'
import { Button, Stack, TextField, MenuItem, Alert } from '@mui/material'
import { utils } from 'ethers'
import { fromBuilderRow, readJSON, type DraftCall, type Method } from '@/services/tx/batch/builder'
import { address, check, integer } from '@/services/tx/batch/calls'

const transfer = {
  name: 'transfer',
  inputs: [
    { name: 'recipient', type: 'address' },
    { name: 'amount', type: 'uint256' },
  ],
  payable: false,
}
export function CallEditor({
  row,
  save,
  cancel,
}: {
  row?: DraftCall
  save: (c: DraftCall) => void
  cancel: () => void
}) {
  const [kind, setKind] = useState(row?.methodFragment ? 'abi' : row?.data === '0x' ? 'btc' : row ? 'raw' : 'btc')
  const [to, setTo] = useState(row?.to ?? '')
  const [btc, setBtc] = useState(utils.formatEther(row?.value ?? '0'))
  const [data, setData] = useState(row?.data ?? '0x')
  const [recipient, setRecipient] = useState('')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState(JSON.stringify(row?.methodFragment ?? transfer, null, 2))
  const [values, setValues] = useState(JSON.stringify(row?.inputValues ?? {}, null, 2))
  const [error, setError] = useState('')
  const submit = () => {
    try {
      check(kind === 'erc20' || /^\d+(\.\d{1,18})?$/.test(btc), 'Enter BTC with at most 18 decimals')
      const value = kind === 'erc20' ? '0' : utils.parseEther(btc).toString()
      const args =
        kind === 'erc20'
          ? { recipient: address(recipient), amount: integer(amount) }
          : kind === 'abi'
          ? (readJSON(values) as Record<string, unknown>)
          : undefined
      const fragment = kind === 'erc20' ? transfer : kind === 'abi' ? (readJSON(method) as Method) : undefined
      const next = fromBuilderRow({
        to: to.trim(),
        value,
        data: fragment ? null : kind === 'btc' ? '0x' : data.trim(),
        contractMethod: fragment,
        contractInputsValues: args,
      })
      save({ ...next, id: row?.id ?? next.id })
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <Stack spacing={2}>
      <TextField select label="Call type" value={kind} onChange={(e) => setKind(e.target.value)}>
        <MenuItem value="btc">BTC transfer</MenuItem>
        <MenuItem value="erc20">ERC-20 transfer</MenuItem>
        <MenuItem value="abi">Contract method</MenuItem>
        <MenuItem value="raw">Raw calldata</MenuItem>
      </TextField>
      <TextField
        label={kind === 'btc' ? 'Recipient address' : kind === 'erc20' ? 'Token contract' : 'Contract address'}
        value={to}
        onChange={(e) => setTo(e.target.value)}
      />
      {kind === 'erc20' ? (
        <>
          <TextField label="Recipient address" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
          <TextField label="Token amount in base units" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </>
      ) : (
        <TextField label="BTC amount" value={btc} onChange={(e) => setBtc(e.target.value)} />
      )}
      {kind === 'raw' && (
        <TextField
          multiline
          maxRows={5}
          label="Calldata (0x…)"
          value={data}
          onChange={(e) => setData(e.target.value)}
        />
      )}
      {kind === 'abi' && (
        <>
          <TextField
            multiline
            maxRows={7}
            label="Single function ABI (JSON)"
            value={method}
            onChange={(e) => setMethod(e.target.value)}
          />
          <TextField
            multiline
            maxRows={6}
            label="Arguments (JSON)"
            helperText="Use named arguments and quote all integers."
            value={values}
            onChange={(e) => setValues(e.target.value)}
          />
        </>
      )}
      {error && (
        <Alert severity="error" sx={{ overflowWrap: 'anywhere' }}>
          {error}
        </Alert>
      )}
      <Stack direction="row" spacing={1}>
        <Button onClick={cancel}>Cancel</Button>
        <Button variant="contained" onClick={submit}>
          {row ? 'Save changes' : 'Add call'}
        </Button>
      </Stack>
    </Stack>
  )
}
