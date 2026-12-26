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
    if (link.length > 1400000) return
    return JSON.parse(decode(link), reviver)
  } catch {
    return undefined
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
      const keys = new Set<string>()
      const hydratedEntries = value.value.map(([k, entry]: [string, any]) => {
        if (entry && typeof entry === 'object' && typeof entry.signer === 'string' && typeof entry.data === 'string') {
          const owner = k.toLowerCase()
          if (!/^0x[0-9a-f]{40}$/.test(owner) || owner !== entry.signer.toLowerCase() || keys.has(owner))
            throw new Error('Invalid or duplicate owner')
          keys.add(owner)
          const isContract = isContractSignatureData(entry.data, entry.isContractSignature)
          return [owner, new GoatSafeSignature(owner, entry.data, isContract)]
        }
        throw new Error('Invalid signature record')
      })
      return new Map(hydratedEntries)
    }
  }
  return value
}
