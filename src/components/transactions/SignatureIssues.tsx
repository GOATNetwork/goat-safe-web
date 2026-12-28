import { Alert, Typography } from '@mui/material'
import type { SignatureIssue } from '@/services/tx/txExecutionAdapter'

export function SignatureIssues({ issues }: { issues?: SignatureIssue[] }) {
  if (!issues?.length) return null
  return (
    <Alert severity="warning" sx={{ overflowWrap: 'anywhere' }}>
      Only verified signatures count. Other entries have been kept for review.
      {issues.map(({ owner, reason }, i) => (
        <Typography variant="body2" key={owner + i}>
          {owner} ·{' '}
          {reason === 'not_owner'
            ? 'No longer an owner'
            : reason === 'pending_rpc'
            ? 'Waiting for RPC verification'
            : reason === 'conflict'
            ? 'Conflicting signature'
            : 'Invalid or unconfirmed signature'}
        </Typography>
      ))}
    </Alert>
  )
}
