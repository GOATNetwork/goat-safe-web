import { useState } from 'react'
import { Button, Stack, TextField, MenuItem, Alert } from '@mui/material'
import { utils } from 'ethers'
import { fromBuilderRow, readJSON, type DraftCall, type Method } from '@/services/tx/batch/builder'
import { address, check } from '@/services/tx/batch/calls'

import { TokenFields, useTransferForm, usePrecisionWarning } from './TokenFields'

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
  const form = useTransferForm(row)
  const [kind, setKind] = useState(
    form.original ? 'erc20' : row?.methodFragment ? 'abi' : row?.data === '0x' ? 'btc' : row ? 'raw' : 'btc',
  )
  const [to, setTo] = useState(row?.to ?? '')
  const [btc, setBtc] = useState(utils.formatEther(row?.value ?? '0'))
  const [data, setData] = useState(row?.data ?? '0x')
  const warning = usePrecisionWarning(kind === 'erc20' ? form.token : undefined)
  const [method, setMethod] = useState(JSON.stringify(row?.methodFragment ?? transfer, null, 2))
  const [values, setValues] = useState(JSON.stringify(row?.inputValues ?? {}, null, 2))
  const [error, setError] = useState('')
  const submit = () => {
    try {
      if (kind === 'erc20') {
        if (warning) throw new Error(warning)
        if (!form.converted.units) throw new Error(form.converted.error)
        const next = fromBuilderRow({
          to: form.token?.address ?? form.manualAddress.trim(),
          value: '0',
          contractMethod: transfer,
          contractInputsValues: { recipient: address(form.recipient.trim()), amount: form.converted.units },
        })
        if (form.token) {
          next.tokenAmountInput = form.amount
          next.tokenDecimals = form.token.decimals
        }
        save({ ...next, id: row?.id ?? next.id })
        return
      }
      check(/^\d+(\.\d{1,18})?$/.test(btc), 'Enter BTC with at most 18 decimals')
      const value = utils.parseEther(btc).toString()
      const args = kind === 'abi' ? (readJSON(values) as Record<string, unknown>) : undefined
      const fragment = kind === 'abi' ? (readJSON(method) as Method) : undefined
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
    <Stack spacing={2} onChange={() => setError('')}>
      <TextField select id="batch-call-type" label="Call type" value={kind} onChange={(e) => setKind(e.target.value)}>
        <MenuItem value="btc">BTC transfer</MenuItem>
        <MenuItem value="erc20">ERC-20 transfer</MenuItem>
        <MenuItem value="abi">Contract method</MenuItem>
        <MenuItem value="raw">Raw calldata</MenuItem>
      </TextField>
      {kind === 'erc20' ? (
        <TokenFields form={form} warning={warning} />
      ) : (
        <>
          <TextField
            label={kind === 'btc' ? 'Recipient address' : 'Contract address'}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
          <TextField label="BTC amount" value={btc} onChange={(e) => setBtc(e.target.value)} />
        </>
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
        <Button
          variant="contained"
          disabled={!!warning || (kind === 'erc20' && !form.converted.units)}
          onClick={submit}
        >
          {row ? 'Save changes' : 'Add call'}
        </Button>
      </Stack>
    </Stack>
  )
}
