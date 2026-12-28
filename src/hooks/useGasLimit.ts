import { useSafeSDK } from './coreSDK/safeCoreSDK'
import useWallet from './wallets/useWallet'
import { useWeb3ReadOnly } from './wallets/web3'
import useSafeInfo from './useSafeInfo'
import useAsync from './useAsync'
import chains from '@/config/chains'
import { prepareExecution } from '@/services/tx/txExecutionAdapter'
import type { SafeTransaction } from '@safe-global/safe-core-sdk-types'

const useGasLimit = (safeTx?: SafeTransaction) => {
  const { safeAddress, safe } = useSafeInfo()
  const { chainId, nonce, threshold } = safe
  const ownerKey = safe.owners
    .map(({ value }) => value.toLowerCase())
    .sort()
    .join()
  const walletAddress = useWallet()?.address
  const provider = useWeb3ReadOnly()
  const sdk = useSafeSDK()
  const [result, gasLimitError, gasLimitLoading] = useAsync(async () => {
    if (!provider || !safeTx || !walletAddress || !safeAddress || !sdk) return
    const execution = await prepareExecution(provider, { chainId, safeAddress }, safeTx, walletAddress)
    if (
      safeTx.data.nonce !== nonce ||
      execution.signers.length !== threshold ||
      execution.signers.some((signer) => !ownerKey.split(',').includes(signer))
    ) {
      throw new Error('Safe state changed. Refresh before executing.')
    }
    const estimate = await provider.estimateGas(execution.request)
    const gasLimit = chainId === chains.gno && safeTx.data.safeTxGas !== '0' ? estimate.mul(130).div(100) : estimate
    return { gasLimit, execution, source: safeTx }
  }, [safeTx, provider, walletAddress, safeAddress, chainId, nonce, threshold, ownerKey, sdk])

  const current =
    result?.source === safeTx &&
    result?.execution.request.from.toLowerCase() === walletAddress?.toLowerCase() &&
    result?.execution.request.to.toLowerCase() === safeAddress.toLowerCase()
  return {
    gasLimit: current ? result?.gasLimit : undefined,
    execution: current ? result?.execution : undefined,
    gasLimitError,
    gasLimitLoading,
  }
}
export default useGasLimit
