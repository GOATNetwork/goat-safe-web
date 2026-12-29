import type { SafeTransaction } from '@safe-global/safe-core-sdk-types'
import { type DecodedDataResponse, getDecodedData } from '@safe-global/safe-gateway-typescript-sdk'
import { getNativeTransferData } from '@/services/tx/tokenTransferParams'
import { decodeKnown } from '@/services/tx/callReview'
import useAsync, { type AsyncResult } from './useAsync'
import useChainId from './useChainId'
import { getFunctionSignature } from '@/utils/hash-lookup'
import { utils } from 'ethers'

// A four-byte selector identifies a set of possible signatures, never a verified ABI.
export const decodeCandidates = (data: string, entries: string): DecodedDataResponse | undefined => {
  const known = decodeKnown(data)
  const candidates = new Map<string, DecodedDataResponse>()
  for (const signature of new Set(entries.split(';').map((s) => s.trim()))) {
    try {
      const iface = new utils.Interface(['function ' + signature])
      const fragment = iface.getFunction(signature)
      const args = iface.decodeFunctionData(fragment, data)
      if (iface.encodeFunctionData(fragment, args) !== data.toLowerCase()) continue
      candidates.set(fragment.format(), {
        method: fragment.name,
        parameters: fragment.inputs.map((p, i) => ({
          name: p.name || 'param' + i,
          type: p.type,
          value: String(args[i]),
        })),
      })
    } catch {
      continue
    }
  }
  if (known) {
    return {
      method: known.name,
      parameters: known.inputs.map((p, i) => ({ name: p.name, type: p.type, value: String(known.args[i]) })),
    }
  }
  if (candidates.size > 1) return { method: 'Ambiguous selector', parameters: [] }
  return candidates.values().next().value
}

const useDecodeTx = (tx?: SafeTransaction, useRemoteApi = false): AsyncResult<DecodedDataResponse> => {
  const chainId = useChainId()
  const data = tx?.data.data
  const target = tx?.data.to
  const [result, error, loading] = useAsync(async () => {
    if (!data || data === '0x' || !target) return
    const decoded = useRemoteApi
      ? await getDecodedData(chainId, data, target)
      : decodeCandidates(data, (await getFunctionSignature(data.slice(0, 10))) || '')
    return { data, target, chainId, useRemoteApi, decoded }
  }, [data, target, chainId, useRemoteApi])
  if (tx && data === '0x' && tx.data.value !== '0' && tx.data.operation === 0)
    return [getNativeTransferData(tx.data), undefined, false]
  const current =
    result &&
    result.data === data &&
    result.target === target &&
    result.chainId === chainId &&
    result.useRemoteApi === useRemoteApi
  return [current ? result.decoded : undefined, error, loading]
}
export default useDecodeTx
