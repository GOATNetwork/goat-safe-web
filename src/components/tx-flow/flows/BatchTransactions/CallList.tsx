import { useMemo, useState, type ReactNode } from 'react'
import { Pagination, Alert, Box, Stack, Typography } from '@mui/material'
import { type BigNumber, Contract, constants, utils } from 'ethers'
import type { Call } from '@/services/tx/batch/calls'
import type { DraftCall } from '@/services/tx/batch/builder'

import { describeCalls, type OwnerState } from '@/services/tx/callReview'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import useAsync from '@/hooks/useAsync'
import { GOAT_MAINNET_CHAIN_ID } from '@/config/constants'

// Metadata is an optional hint. Never count it as evidence of token identity.
function TokenAmount({ address, value }: { address: string; value: BigNumber }) {
  const provider = useWeb3ReadOnly()
  const [metadata] = useAsync(async () => {
    if (!provider || String((await provider.getNetwork()).chainId) !== GOAT_MAINNET_CHAIN_ID) return
    const token = new Contract(
      address,
      [
        'function decimals() view returns (uint8)',
        'function symbol() view returns (string)',
        'function supportsInterface(bytes4) view returns (bool)',
      ],
      provider,
    )
    const [decimals, symbol, nft] = await Promise.all([
      token.decimals(),
      token.symbol(),
      token.supportsInterface('0x80ac58cd').catch(() => false),
    ])
    if (
      nft ||
      !Number.isInteger(decimals) ||
      decimals < 0 ||
      decimals > 255 ||
      typeof symbol !== 'string' ||
      !/^[a-z0-9._-]{1,24}$/i.test(symbol)
    )
      return
    return { address, provider, decimals, symbol }
  }, [address, provider])
  return (
    <Typography variant="body2">
      {metadata?.address === address && metadata.provider === provider
        ? 'Contract reports ' + utils.formatUnits(value, metadata.decimals) + ' ' + metadata.symbol + ' · '
        : 'Token precision unverified · '}
      {value.toString()} base units if fungible
    </Typography>
  )
}

export const CallList = ({
  calls,
  safe,
  controls,
  policy,
}: {
  calls: (Call | DraftCall)[]
  safe: string
  policy?: OwnerState
  controls?: (i: number) => ReactNode
}) => {
  const [page, setPage] = useState(1)
  const perPage = 10
  const pages = Math.ceil(calls.length / perPage)
  const start = Math.max(0, Math.min(page, pages) - 1) * perPage
  const { rows, total, totals } = useMemo(() => {
    const seen = new Set<string>()
    const totals = new Map<string, BigNumber>()
    let total = constants.Zero
    const descriptions = describeCalls(calls, safe, policy)
    const rows = calls.map((c, i) => {
      total = total.add(c.value)
      const row = descriptions[i]
      const key = [c.to, c.value, c.data].join(':')
      if (seen.has(key)) row.warnings.push('Repeated call. Check the order and amount.')
      seen.add(key)
      if (row.transfer) totals.set(c.to, (totals.get(c.to) ?? constants.Zero).add(row.transfer))
      return row
    })
    return { total, rows, totals }
  }, [calls, safe, policy])
  if (calls.length === 1 && calls[0].data === '0x' && total.gt(0) && !controls && !rows[0].warnings.length) {
    return (
      <Box sx={{ overflowWrap: 'anywhere' }}>
        <Typography variant="h5">Send {utils.formatEther(total)} BTC</Typography>
        <Typography>To {calls[0].to}</Typography>
      </Box>
    )
  }
  return (
    <Stack spacing={1.5} sx={{ overflowWrap: 'anywhere' }}>
      <Typography variant="h5">
        {calls.length} {calls.length === 1 ? 'call' : 'calls'} · {utils.formatEther(total)} BTC
      </Typography>
      {Array.from(totals, ([token, value]) => (
        <Typography key={token} variant="body2">
          Token transfers · {token} · {value.toString()} base units
        </Typography>
      ))}
      {calls.length > 1 && (
        <Typography variant="body2">
          A revert rolls back all calls. A token may return false without reverting. Check transfers after execution.
        </Typography>
      )}
      {pages > 1 && (
        <>
          <Typography variant="body2">
            Review every page · {rows.filter((row) => row.warnings.length).length} calls with warnings
          </Typography>
          <Pagination
            size="small"
            siblingCount={0}
            page={Math.min(page, pages)}
            count={pages}
            onChange={(_, n) => setPage(n)}
          />
        </>
      )}
      {calls.slice(start, start + perPage).map((c, idx) => {
        const i = start + idx
        return (
          <Box key={'id' in c ? c.id : i} sx={{ border: 1, borderColor: 'border.light', borderRadius: 1.5, p: 1.5 }}>
            <Typography fontWeight={700}>
              #{i + 1} · {utils.formatEther(c.value)} BTC
            </Typography>
            <Typography variant="body2" fontFamily="monospace">
              {c.to}
            </Typography>
            <Typography variant="body2">{rows[i].description}</Typography>
            {rows[i].tokenAmount && <TokenAmount key={c.to} address={c.to} value={rows[i].tokenAmount!} />}

            {'methodFragment' in c && c.methodFragment && (
              <Typography variant="body2">
                Declared ABI (unverified) · {c.methodFragment.name} {JSON.stringify(c.inputValues)}
              </Typography>
            )}
            {rows[i].warnings.map((w) => (
              <Alert severity="warning" key={w}>
                {w}
              </Alert>
            ))}
            {c.data !== '0x' && (
              <details>
                <summary>Raw calldata · {c.data.slice(0, 10)}</summary>
                <Typography variant="body2" fontFamily="monospace">
                  {c.data}
                </Typography>
              </details>
            )}
            {controls?.(i)}
          </Box>
        )
      })}
    </Stack>
  )
}
