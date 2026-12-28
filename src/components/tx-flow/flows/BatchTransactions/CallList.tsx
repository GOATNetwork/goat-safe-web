import { useMemo, useState, type ReactNode } from 'react'
import { Pagination, Alert, Box, Stack, Typography } from '@mui/material'
import { BigNumber, constants, utils } from 'ethers'
import type { Call } from '@/services/tx/batch/calls'
import type { DraftCall } from '@/services/tx/batch/builder'

const known = new utils.Interface([
  'function transfer(address recipient,uint256 amount)',
  'function transferFrom(address sender,address recipient,uint256 amount)',
  'function approve(address spender,uint256 amount)',
  'function increaseAllowance(address spender,uint256 amount)',
  'function setApprovalForAll(address operator,bool approved)',
  'function addOwnerWithThreshold(address owner,uint256 threshold)',
  'function removeOwner(address previous,address owner,uint256 threshold)',
  'function swapOwner(address previous,address oldOwner,address newOwner)',
  'function changeThreshold(uint256 threshold)',
  'function enableModule(address module)',
  'function disableModule(address previous,address module)',
  'function setGuard(address guard)',
  'function setFallbackHandler(address handler)',
  'function changeMasterCopy(address singleton)',
])
const describe = (c: Call, safe: string) => {
  const warnings: string[] = []
  if (c.to.toLowerCase() === safe.toLowerCase())
    warnings.push('Safe self-call. Check changes to ownership, threshold, modules and security settings.')
  let description = c.data === '0x' ? 'Native call' : 'Unverified raw call · ' + c.data.slice(0, 10)
  let transfer: BigNumber | undefined
  try {
    const { name, args, functionFragment } = known.parseTransaction({ data: c.data })
    if (known.encodeFunctionData(functionFragment, args) === c.data) {
      description =
        name + '(' + functionFragment.inputs.map((p, i) => p.name + ' = ' + String(args[i])).join(', ') + ')'
      if (name === 'transfer') transfer = BigNumber.from(args[1])
      if (name === 'setApprovalForAll' && args[1]) warnings.push('Grants access to all assets in this collection.')
      if (name === 'approve' || name === 'increaseAllowance')
        warnings.push(args[1].eq(constants.MaxUint256) ? 'Unlimited approval' : 'Review token allowance and spender.')
    }
  } catch {
    /* Unknown selectors stay visible as raw bytes. */
  }
  return { warnings, description, transfer }
}

export const CallList = ({
  calls,
  safe,
  controls,
}: {
  calls: (Call | DraftCall)[]
  safe: string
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
    const rows = calls.map((c) => {
      total = total.add(c.value)
      const row = describe(c, safe)
      const key = [c.to, c.value, c.data].join(':')
      if (seen.has(key)) row.warnings.push('Repeated call. Check the order and amount.')
      seen.add(key)
      if (row.transfer) totals.set(c.to, (totals.get(c.to) ?? constants.Zero).add(row.transfer))
      return row
    })
    return { total, rows, totals }
  }, [calls, safe])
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
