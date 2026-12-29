import { useMemo, useState } from 'react'
import { Alert, MenuItem, Stack, TextField, Typography } from '@mui/material'
import useBalances from '@/hooks/useBalances'
import { useCustomTokens } from '@/hooks/useCustomTokens'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'
import { safeFormatUnits, shortenAddress } from '@/utils/formatters'
import type { DraftCall } from '@/services/tx/batch/builder'
import { convertAmount, displayAmount, readTransfer, tokenOptions, type TokenOption } from './tokenTransfer'
import { useTokenPrecision } from '@/hooks/useTokenPrecision'

export function useTransferForm(row?: DraftCall) {
  const { balances } = useBalances()
  const custom = useCustomTokens()
  const options = useMemo(() => tokenOptions(balances, custom), [balances, custom])
  const original = useMemo(() => readTransfer(row), [row])
  const [recipient, setRecipient] = useState(original?.recipient ?? '')
  const [manualAddress, setManualAddress] = useState(original?.address ?? '')
  // Until the first edit, late balance data can improve the display of the same bytes.
  // After that, bind the entered amount to the selected contract AND precision.
  const [edit, setEdit] = useState<{ token?: TokenOption; amount: string }>()
  const token = edit ? edit.token : original && options.get(original.address)
  const manual = !token && !!(edit || original)
  const amount = edit?.amount ?? (original ? displayAmount(original.units, token?.decimals, row?.tokenAmountInput) : '')
  const converted = convertAmount(amount, token?.decimals)
  const select = (next?: TokenOption) => {
    setManualAddress(next ? '' : token?.address ?? '')
    setEdit({ token: next, amount: '' })
  }
  return {
    options,
    token,
    manual,
    select,
    amount,
    converted,
    recipient,
    setRecipient,
    setAmount: (value: string) => setEdit({ token, amount: value }),
    manualAddress,
    setManualAddress: (address: string) => {
      setEdit({ amount: '' })
      setManualAddress(address)
    },
    original,
  }
}

type Form = ReturnType<typeof useTransferForm>

export function usePrecisionWarning(token?: TokenOption) {
  const { warning, checking } = useTokenPrecision(token, GOAT_MAINNET_CHAIN_ID)
  if (token && warning) return checking ? warning : warning + ' You can also enter base units manually.'
}

export function TokenFields({ form, warning }: { form: Form; warning?: string }) {
  const { token, options, amount, converted } = form
  const current = token && options.get(token.address)
  const changed = token && (current?.decimals !== token.decimals || current.symbol !== token.symbol)
  return (
    <>
      <TextField
        select
        id="batch-token"
        label="Token"
        value={token?.address ?? (form.manual ? 'manual' : '')}
        onChange={(event) => form.select(options.get(event.target.value))}
        SelectProps={{
          renderValue: () => (token ? token.symbol + ' · ' + shortenAddress(token.address) : 'Enter contract manually'),
        }}
      >
        {token && !current && (
          <MenuItem disabled value={token.address}>
            {token.symbol} · Removed
          </MenuItem>
        )}
        {Array.from(options.values(), (item) => (
          <MenuItem key={item.address} value={item.address}>
            <Stack>
              <Typography>
                {item.symbol} · {shortenAddress(item.address)}
              </Typography>
              {item.balance !== undefined && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}
                >
                  Balance {safeFormatUnits(item.balance, item.decimals)}
                </Typography>
              )}
            </Stack>
          </MenuItem>
        ))}
        <MenuItem value="manual">Enter contract manually</MenuItem>
      </TextField>
      {token ? (
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {token.address} · {token.decimals} decimals
          {!changed &&
            current?.balance !== undefined &&
            ' · Balance ' + safeFormatUnits(current.balance, token.decimals)}
        </Typography>
      ) : form.manual ? (
        <TextField
          label="Token contract"
          value={form.manualAddress}
          onChange={(event) => form.setManualAddress(event.target.value)}
          helperText="Enter the raw amount in base units, or select a token above to enter a decimal amount."
        />
      ) : null}
      {changed && <Alert severity="warning">Saved token details changed. Check the contract and precision.</Alert>}
      {warning && <Alert severity="warning">{warning}</Alert>}
      <TextField label="Recipient address" value={form.recipient} onChange={(e) => form.setRecipient(e.target.value)} />
      <TextField
        disabled={!token && !form.manual}
        label={form.manual ? 'Token amount in base units' : 'Token amount'}
        value={amount}
        onChange={(e) => form.setAmount(e.target.value)}
        inputProps={{ inputMode: token ? 'decimal' : 'text', autoComplete: 'off' }}
        error={!!amount && !!converted.error}
        helperText={amount ? converted.error ?? converted.units + ' base units' : undefined}
        FormHelperTextProps={{ 'aria-live': 'polite', sx: { overflowWrap: 'anywhere' } }}
      />
    </>
  )
}
