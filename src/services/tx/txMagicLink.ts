import { type SafeTransaction } from '@safe-global/safe-core-sdk-types'
import { encodeURI, decode } from 'js-base64'
import { getAndValidateSafeSDK } from './tx-sender/sdk'
import { GoatSafeSignature, isContractSignatureData } from './safeSignature'

export { GoatSafeSignature, isContractSignatureData }

export const stringifyWithBigInt = (payload: unknown): string => {
  return JSON.stringify(payload, replacer)
}

export const encodeTransactionMagicLink = (tx: SafeTransaction): string => {
  return encodeURI(stringifyWithBigInt(tx))
}

export const decodeTransactionMagicLink = (link: string): SafeTransaction | undefined => {
  try {
    return JSON.parse(decode(link), reviver)
  } catch (e) {
    console.error(e)
  }
}

export const transactionKey = async (tx: SafeTransaction): Promise<string> => {
  const safeSDK = getAndValidateSafeSDK()
  return await safeSDK.getTransactionHash(tx)
}

function replacer(_key: string, value: any) {
  if (typeof value === 'bigint') {
    return value.toString()
  }
  if (value instanceof Map) {
    return {
      dataType: 'Map',
      value: Array.from(value.entries()),
    }
  }
  return value
}

function reviver(_key: string, value: any) {
  if (typeof value === 'object' && value !== null) {
    if (value.dataType === 'Map' && Array.isArray(value.value)) {
      const hydratedEntries = value.value.map(([k, entry]: [string, any]) => {
        if (entry && typeof entry === 'object' && typeof entry.signer === 'string' && typeof entry.data === 'string') {
          const isContract = isContractSignatureData(entry.data, entry.isContractSignature)
          return [k, new GoatSafeSignature(entry.signer, entry.data, isContract)]
        }
        return [k, entry]
      })
      return new Map(hydratedEntries)
    }
  }
  return value
}
