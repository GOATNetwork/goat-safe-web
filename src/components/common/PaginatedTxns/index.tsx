import useWallet from '@/hooks/wallets/useWallet'
import useChainId from '@/hooks/useChainId'
import useSafeAddress from '@/hooks/useSafeAddress'
import { sameAddress } from '@/utils/addresses'
import { type ReactElement, useEffect, useState } from 'react'
import { Box } from '@mui/material'
import TxList from '@/components/transactions/TxList'
import ErrorMessage from '@/components/tx/ErrorMessage'
import type useTxHistory from '@/hooks/useTxHistory'
import useTxQueue from '@/hooks/useTxQueue'
import PagePlaceholder from '../PagePlaceholder'
import SkeletonTxList from './SkeletonTxList'
import NoTransactionsIcon from '@/public/images/transactions/no-transactions.svg'
import { useHasPendingTxs } from '@/hooks/usePendingTxs'
import useSafeInfo from '@/hooks/useSafeInfo'

const NoQueuedTxns = () => {
  return (
    <PagePlaceholder
      img={<NoTransactionsIcon />}
      text="No proposals saved on this device. Open the sender’s trusted Smart Link or import a .signed.json file above. You do not need to recreate the transaction."
    />
  )
}

const TxPage = ({
  useTxns,
}: {
  useTxns: typeof useTxHistory | typeof useTxQueue
  onNextPage?: (pageUrl: string) => void
}): ReactElement => {
  const { data, error, loading } = useTxns()
  const isQueue = useTxns === useTxQueue
  const hasPending = useHasPendingTxs()
  const wallet = useWallet()
  const chainId = useChainId()
  const routeAddress = useSafeAddress()
  const { safe, safeAddress, safeLoaded, safeLoading, safeError } = useSafeInfo()
  const aligned =
    safeLoaded &&
    !safeLoading &&
    !safeError &&
    chainId === safe.chainId &&
    !!routeAddress &&
    sameAddress(safeAddress, routeAddress) &&
    (!wallet || wallet.chainId === chainId)

  return (
    <>
      {data && data.length > 0 && <TxList items={data} />}

      {isQueue && !loading && !error && aligned && data?.length === 0 && !hasPending && <NoQueuedTxns />}

      {error && <ErrorMessage>Error loading transactions</ErrorMessage>}

      {/* No skeletons for pending as they are shown above the queue which has them */}
      {loading && !hasPending && <SkeletonTxList />}
    </>
  )
}

const PaginatedTxns = ({ useTxns }: { useTxns: typeof useTxHistory | typeof useTxQueue }): ReactElement => {
  const [pages, setPages] = useState<string[]>([''])
  const { safeAddress, safe } = useSafeInfo()

  // Reset the pages when the Safe Account or filter changes
  useEffect(() => {
    setPages([''])
  }, [safe.chainId, safeAddress, useTxns])

  return (
    <Box position="relative">
      {pages.map((pageUrl, index) => (
        <TxPage key={pageUrl} useTxns={useTxns} />
      ))}
    </Box>
  )
}

export default PaginatedTxns
