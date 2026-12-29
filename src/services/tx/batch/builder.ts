import { utils } from 'ethers'
import { GOAT_MAINNET_CHAIN_ID as chainId } from '@/config/constants'
import { address, call, check, checkCalls, fileLimit, integer, raw, size, type Call } from './calls'

type Input = { type: string; name?: string; components?: Input[] }
export type Method = { name: string; inputs: Input[]; payable?: boolean; stateMutability?: string }
type Values = Record<string, unknown>
export type DraftCall = Call & {
  id: string
  methodFragment?: Method
  inputValues?: Values
  tokenAmountInput?: string
  tokenDecimals?: number
}
export const newId = () => utils.hexlify(utils.randomBytes(16))
const object = (v: unknown): v is Values => !!v && typeof v === 'object' && !Array.isArray(v)
const own = (values: Values, k: string) => Object.prototype.hasOwnProperty.call(values, k)
type Budget = { count: number; bytes: number }
const scan = (value: unknown, budget: Budget, depth: number) => {
  check(++budget.count <= 65000, 'Too many JSON values')
  if (!value || typeof value !== 'object') return
  check(depth <= 32, 'JSON exceeds 32 levels')
  for (const [k, v] of Object.entries(value)) {
    check(!['__proto__', 'constructor', 'prototype'].includes(k), 'Unsafe object key')
    scan(v, budget, depth + 1)
  }
}
const parse = (text: string, budget: Budget, depth: number): unknown => {
  budget.bytes += size(text)
  check(budget.bytes <= fileLimit, 'Decoded JSON exceeds 1 MiB')
  const value = JSON.parse(text)
  scan(value, budget, depth)
  return value
}
export const readJSON = (text: string) => parse(text, { count: 0, bytes: 0 }, 1)

// Transaction Builder canonical representation. The ordered key list precedes
// the values and every object value has a trailing comma, including the last.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (!object(value)) return JSON.stringify(value ?? null)
  const keys = Object.keys(value).sort()
  return '{' + JSON.stringify(keys) + keys.map((k) => canonical(value[k]) + ',').join('') + '}'
}
export const builderChecksum = (file: Values) => {
  const meta: Values = { ...(object(file.meta) ? file.meta : {}), name: null }
  delete meta.checksum
  return utils.id(canonical({ ...file, meta }))
}

function validateInputs(inputs: Input[], level = 0) {
  check(Array.isArray(inputs) && inputs.length <= 512, 'Expected ABI inputs')
  for (const input of inputs) {
    check(
      typeof input?.type === 'string' &&
        /^(?:address|bool|string|bytes(?:[1-9]|[12]\d|3[0-2])?|u?int\d{0,3}|tuple)(?:\[\d{0,5}\]){0,8}$/.test(
          input.type,
        ),
      'Invalid ABI type',
    )
    if (input.type.startsWith('tuple')) {
      check(level < 8, 'Tuple depth exceeds eight')
      validateInputs(input.components!, level + 1)
    } else check(!input.components, 'Components require a tuple')
  }
}
function ordered(inputs: Input[], values: unknown): unknown[] {
  if (Array.isArray(values)) {
    check(inputs.length === values.length, 'Wrong parameter count')
    return values
  }
  if (!inputs.length && values == null) return []
  if (!object(values)) throw new Error('Expected named parameters')
  const seen = new Set<string>()
  return inputs.map((input, i) => {
    const name = input.name || String(i)
    check(!seen.has(name) && own(values, name), 'Missing or ambiguous argument ' + name)
    seen.add(name)
    return values[name]
  })
}
function decode(input: Input, value: unknown, budget: Budget, depth = 5): unknown {
  const type = input.type
  if (type.endsWith(']') || type === 'tuple') {
    check(depth <= 32, 'Argument nesting exceeds 32 levels')
    const values = typeof value === 'string' ? parse(value, budget, depth) : value
    if (type === 'tuple') {
      const args = ordered(input.components!, values)
      return input.components!.map((c, i) => decode(c, args[i], budget, depth + 1))
    }
    if (!Array.isArray(values)) throw new Error('Expected an array for ' + type)
    const element = { ...input, type: type.slice(0, type.lastIndexOf('[')) }
    return values.map((v) => decode(element, v, budget, depth + 1))
  }
  if (type === 'bool') {
    if (typeof value === 'boolean') return value
    if (typeof value === 'string' && /^(true|false)$/i.test(value)) return value.toLowerCase() === 'true'
    throw new Error('Boolean must be true or false')
  }
  if (/^u?int/.test(type)) return integer(value, type.startsWith('int'))
  if (typeof value !== 'string') throw new Error('Invalid ' + type + ' argument')
  if (type === 'address') return address(value)
  return type === 'string' ? value : raw(value)
}
export function encodeMethod(method: Method, values: unknown, budget = { count: 0, bytes: 0 }) {
  check(typeof method?.name === 'string' && /^[a-zA-Z_$][\w$]*$/.test(method.name), 'Invalid function name')
  validateInputs(method.inputs)
  const args = ordered(method.inputs, values)
  const fragment = utils.FunctionFragment.from({
    type: 'function',
    name: method.name,
    inputs: method.inputs,
    outputs: [],
    stateMutability: method.payable ? 'payable' : 'nonpayable',
  })
  const iface = new utils.Interface([fragment])
  return iface.encodeFunctionData(
    fragment,
    method.inputs.map((input, i) => decode(input, args[i], budget)),
  )
}
type BuilderTx = {
  to: string
  value: string
  operation?: unknown
  data?: string | null
  contractMethod?: Method | null
  contractInputsValues?: Values | null
}
export function fromBuilderRow(row: BuilderTx, budget = { count: 0, bytes: 0 }): DraftCall {
  const { to, value, operation, contractMethod: method, contractInputsValues: values } = row
  const data = row.data == null ? undefined : raw(row.data)
  if (method != null) {
    const encoded = encodeMethod(method, values, budget)
    check(data === undefined || encoded === data, 'Calldata does not match the declared method')
    return {
      ...call({ to, value, operation, data: encoded }),
      id: newId(),
      methodFragment: method,
      inputValues: values ?? {},
    }
  }
  check(values == null && data !== undefined, 'Missing calldata or incomplete function description')
  return { ...call({ to, value, operation, data: data! }), id: newId() }
}

export const importBuilder = (text: string, safe: string) => {
  const budget = { count: 0, bytes: 0 }
  const file = parse(text, budget, 1)
  if (!object(file) || file.version !== '1.0' || !Array.isArray(file.transactions))
    throw new Error('Select a Builder 1.0 draft. For signed transactions use Import signed files.')
  check(file.chainId === chainId, 'Expected GOAT chain ID 2345')
  check(file.transactions.length > 0 && file.transactions.length <= 200, 'Expected 1–200 transactions')
  check(file.meta === undefined || object(file.meta), 'Invalid metadata')
  const meta = object(file.meta) ? file.meta : {}
  const checksum =
    meta.checksum === undefined ? 'missing' : meta.checksum === builderChecksum(file) ? 'valid' : 'mismatch'
  const source = meta.createdFromSafeAddress ? address(meta.createdFromSafeAddress as string) : undefined
  // Exact duplicate calls keep their own IDs and position. Reuse only their encoding.
  const rows = new Map<string, { call: DraftCall; cost: Budget }>()
  const calls = file.transactions.map((row, i) => {
    try {
      const key = JSON.stringify(row)
      const previous = rows.get(key)
      if (previous) {
        budget.count += previous.cost.count
        budget.bytes += previous.cost.bytes
        check(budget.count <= 65000, 'Too many JSON values')
        check(budget.bytes <= fileLimit, 'Decoded JSON exceeds 1 MiB')
        return { ...previous.call, id: newId() }
      }
      const before = { ...budget }
      const parsed = fromBuilderRow(row, budget)
      rows.set(key, { call: parsed, cost: { count: budget.count - before.count, bytes: budget.bytes - before.bytes } })
      return parsed
    } catch (e) {
      throw new Error('Call #' + (i + 1) + ': ' + (e as Error).message)
    }
  })
  checkCalls(calls)
  return { calls, checksum, source, different: !!source && address(safe) !== source }
}
export function exportBuilder(calls: DraftCall[], safe: string, createdAt = Date.now(), preserveMethods = false) {
  checkCalls(calls)
  // Raw call bytes avoid locale/number conversion and ABI assumptions on other clients.
  const transactions = calls.map((c) => {
    const { to, value, data } = call(c)
    if (preserveMethods && c.methodFragment) {
      check(encodeMethod(c.methodFragment, c.inputValues) === data, 'Edited ABI does not match the saved bytes')
      return { to, value, data, contractMethod: c.methodFragment, contractInputsValues: c.inputValues ?? {} }
    }
    return { to, value, data, contractMethod: null, contractInputsValues: null }
  })
  const meta = {
    name: 'GOAT Safe batch',
    description: '',
    txBuilderVersion: '1.0.0',
    createdFromSafeAddress: address(safe),
    createdFromOwnerAddress: '',
  }
  const file = { version: '1.0', chainId, createdAt, meta, transactions }
  const result = JSON.stringify({ ...file, meta: { ...meta, checksum: builderChecksum(file) } })
  check(size(result) <= fileLimit, 'File exceeds 1 MiB')
  // Recovery files must fit the import budgets as well as the file size limit.
  if (preserveMethods) importBuilder(result, safe)
  return result
}

export function exportDraftCopy(calls: DraftCall[], safe: string) {
  try {
    return { text: exportBuilder(calls, safe, Date.now(), true), rawOnly: false }
  } catch {
    return { text: exportBuilder(calls, safe), rawOnly: true }
  }
}
