import { formatVisualAmount } from '@/utils/formatters'
import { Skeleton } from '@mui/material'
import { type BigNumber } from 'ethers'
import { useCurrentChain } from '@/hooks/useChains'

const WalletBalance = ({ balance }: { balance: string | BigNumber | undefined }) => {
  const currency = useCurrentChain()?.nativeCurrency
  if (typeof balance === 'string' && balance) return <>{balance}</>
  if (!balance || !currency) return <Skeleton width={30} variant="text" sx={{ display: 'inline-block' }} />
  return (
    <>
      {formatVisualAmount(balance, currency.decimals)} {currency.symbol}
    </>
  )
}

export default WalletBalance
