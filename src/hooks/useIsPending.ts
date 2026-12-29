import { TransactionStatus } from '@safe-global/safe-gateway-typescript-sdk'
export const terminalStatus = (status?: TransactionStatus) =>
  status === TransactionStatus.SUCCESS || status === TransactionStatus.FAILED || status === TransactionStatus.CANCELLED
import { useAppSelector } from '@/store'
import { selectPendingTxById } from '@/store/pendingTxsSlice'

const useIsPending = (txId: string, status?: TransactionStatus): boolean => {
  const pendingTx = useAppSelector((state) => selectPendingTxById(state, txId))
  return !terminalStatus(status) && !!pendingTx
}

export default useIsPending
