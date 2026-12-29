import { safeFormatUnits, shortenAddress } from '@/utils/formatters'
import type { ChainInfo } from '@safe-global/safe-gateway-typescript-sdk'
import { BigNumber, utils } from 'ethers'

type PaymentData = { operation: number; hexData?: string; to: { value: string }; value?: string }
export function isNativePayment(data: PaymentData | undefined): data is PaymentData & { value: string } {
  return (
    data?.operation === 0 &&
    data.hexData === '0x' &&
    utils.isAddress(data.to?.value || '') &&
    !!data.value &&
    /^\d+$/.test(data.value) &&
    BigNumber.from(data.value).gt(0)
  )
}

export function nativePaymentSummary(data: PaymentData | undefined, currency?: ChainInfo['nativeCurrency']) {
  if (!currency || !isNativePayment(data)) return
  const amount = safeFormatUnits(data.value, currency.decimals)
  if (!amount) return
  return amount + ' ' + currency.symbol + ' → ' + shortenAddress(data.to.value)
}
