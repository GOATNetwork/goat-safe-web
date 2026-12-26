import { SafeTxContext } from '@/components/tx-flow/SafeTxProvider'
import { createTx } from '@/services/tx/tx-sender'
import { Alert, Box, Divider, Skeleton, SvgIcon, Typography } from '@mui/material'
import { type SafeTransaction } from '@safe-global/safe-core-sdk-types'
import useSafeInfo from '@/hooks/useSafeInfo'
import { reviewCalls, sameCalls, encodeBatch, call } from '@/services/tx/batch/calls'
import { useRef, useEffect, useContext } from 'react'
import css from './styles.module.css'
import { ApprovalEditorForm } from './ApprovalEditorForm'
import { updateApprovalTxs } from './utils/approvals'
import { useApprovalInfos } from './hooks/useApprovalInfos'

import EditIcon from '@/public/images/common/edit.svg'
import commonCss from '@/components/tx-flow/common/styles.module.css'
import Approvals from '@/components/tx/ApprovalEditor/Approvals'
import { BigNumber } from 'ethers'

const Title = () => {
  return (
    <div className={css.wrapper}>
      <div className={css.icon}>
        <SvgIcon component={EditIcon} inheritViewBox fontSize="small" />
      </div>
      <div>
        <Typography fontWeight={700}>Approve access to</Typography>
        <Typography variant="body2">
          This allows contracts to spend the selected amounts of your asset balance.
        </Typography>
      </div>
    </div>
  )
}

export const ApprovalEditor = ({ safeTransaction }: { safeTransaction: SafeTransaction | undefined }) => {
  const { setSafeTx, setSafeTxError, setEditing } = useContext(SafeTxContext)
  const { safe } = useSafeInfo()
  const sequence = useRef(0)
  useEffect(
    () => () => {
      sequence.current++
      setEditing?.(false)
    },
    [setEditing, safeTransaction],
  )
  const [readableApprovals, error, loading] = useApprovalInfos(safeTransaction)

  const nonZeroApprovals = readableApprovals?.filter((approval) => !BigNumber.from(0).eq(approval.amount))

  if (nonZeroApprovals?.length === 0 || !safeTransaction) {
    return null
  }

  const updateApprovals = async (approvals: string[]) => {
    if (safeTransaction.signatures.size) return
    const current = ++sequence.current
    setEditing?.(true)
    try {
      const original = reviewCalls(safeTransaction.data, safe.chainId, safe.version ?? '')
      const updated = updateApprovalTxs(approvals, readableApprovals, original).map(call)
      const next = await createTx({
        ...safeTransaction.data,
        data: safeTransaction.data.operation === 0 ? updated[0].data : encodeBatch(updated),
      })
      if (!sameCalls(updated, reviewCalls(next.data, safe.chainId, safe.version ?? '')))
        throw new Error('Unexpected change to transaction')
      if (current === sequence.current) {
        setSafeTxError(undefined)
        setSafeTx((prev) => (prev === safeTransaction ? next : prev))
      }
    } catch (e) {
      if (current === sequence.current) setSafeTxError(e as Error)
    } finally {
      if (current === sequence.current) setEditing?.(false)
    }
  }
  let isReadOnly = safeTransaction.signatures.size > 0
  if (safe.chainId === '2345') {
    try {
      if (!reviewCalls(safeTransaction.data, safe.chainId, safe.version ?? '').length) isReadOnly = true
    } catch {
      isReadOnly = true
    }
  }

  return (
    <Box display="flex" flexDirection="column" gap={2} mb={3}>
      <Title />
      {error ? (
        <Alert severity="error">Error while decoding approval transactions.</Alert>
      ) : loading || !readableApprovals ? (
        <Skeleton variant="rounded" height={100} data-testid="approval-editor-loading" />
      ) : isReadOnly ? (
        <Approvals approvalInfos={readableApprovals} />
      ) : (
        <ApprovalEditorForm
          key={safeTransaction.data.data}
          approvalInfos={readableApprovals}
          updateApprovals={updateApprovals}
        />
      )}

      <Box mt={2}>
        <Divider className={commonCss.nestedDivider} />
      </Box>
    </Box>
  )
}

export default ApprovalEditor
