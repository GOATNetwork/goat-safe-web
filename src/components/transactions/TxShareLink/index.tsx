import { useState } from 'react'
import { IconButton, Tooltip } from '@mui/material'
import ShareIcon from '@mui/icons-material/Share'
import type { SafeTransaction } from '@safe-global/safe-core-sdk-types'
import { SignedFileDialog } from '../SignedFiles'
export default function TxShareLink({ safeTx }: { safeTx: SafeTransaction }) {
  const [open, setOpen] = useState(false)
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <Tooltip title="Share signed file">
        <IconButton data-testid="share-btn" aria-label="Share transaction" onClick={() => setOpen(true)} size="small">
          <ShareIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      {open && <SignedFileDialog tx={safeTx} close={() => setOpen(false)} />}
    </span>
  )
}
