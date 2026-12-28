import type { BigNumber } from 'ethers'
import { simulateExecution, type PreparedExecution } from '@/services/tx/txExecutionAdapter'
import useAsync from './useAsync'
import { useWeb3ReadOnly } from './wallets/web3'

const useIsValidExecution = (execution?: PreparedExecution, gasLimit?: BigNumber) => {
  const provider = useWeb3ReadOnly()
  const [result, executionValidationError, isValidExecutionLoading] = useAsync(async () => {
    if (!provider || !execution || !gasLimit) return
    const valid = await simulateExecution(provider, execution, gasLimit)
    return { valid, execution, gasLimit }
  }, [execution, gasLimit, provider])
  const isValidExecution =
    result && result.execution === execution && result.gasLimit.eq(gasLimit ?? 0) ? result.valid : undefined
  return { isValidExecution, executionValidationError, isValidExecutionLoading }
}

export default useIsValidExecution
