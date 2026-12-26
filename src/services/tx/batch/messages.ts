import local from '@/services/local-storage/local'
import type { Preimage } from './calls'
import type { SafeScope } from '../txExecutionAdapter'

const key = ({ chainId, safeAddress }: SafeScope, hash: string) =>
  ['signMessage', chainId, safeAddress.toLowerCase(), hash.toLowerCase()].join('__')
export const readMessage = (scope: SafeScope, hash: string) => local.getItem<Preimage>(key(scope, hash)) ?? undefined
export const saveMessage = (scope: SafeScope, hash: string, message: Preimage) =>
  local.trySetItem(key(scope, hash), message).ok
