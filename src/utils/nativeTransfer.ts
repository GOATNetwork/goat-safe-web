import type { TransactionDetails } from '@safe-global/safe-gateway-typescript-sdk'
import { BigNumber, utils } from 'ethers'

export function isNativePayment(data: TransactionDetails['txData']): boolean {
  return (
    data?.operation === 0 &&
    data.hexData === '0x' &&
    utils.isAddress(data.to?.value || '') &&
    !!data.value &&
    /^\d+$/.test(data.value) &&
    BigNumber.from(data.value).gt(0)
  )
}
