import useWalletBalance from '@/hooks/wallets/useWalletBalance'
import { maximumFee } from '@/services/tx/networkFee'
import type { BigNumber } from 'ethers'

const useWalletCanPay = ({
  gasLimit,
  maxFeePerGas,
}: {
  gasLimit?: BigNumber
  maxFeePerGas?: BigNumber | null
  maxPriorityFeePerGas?: BigNumber | null
}) => {
  const [walletBalance] = useWalletBalance()

  // Take an optimistic approach and assume the wallet can pay
  // if gasLimit, maxFeePerGas or their walletBalance are missing
  if (!gasLimit || !maxFeePerGas || !walletBalance) return true

  const totalFee = maximumFee(gasLimit, maxFeePerGas)

  return walletBalance.gte(totalFee)
}

export default useWalletCanPay
