import { utils } from 'ethers'
import { EthSafeSignature } from '@safe-global/protocol-kit'

// A legacy contract signature can have the same length and suffix as an EOA
// signature. Only classify ECDSA after recovering the declared owner.
export function eoaType(hash: string, owner: string, bytes: string) {
  if (!utils.isHexString(bytes, 65) || !utils.isHexString(hash, 32)) return
  const v = bytes.slice(-2).toLowerCase()
  const personal = v === '1f' || v === '20'
  if (!personal && v !== '1b' && v !== '1c') return
  try {
    const digest = personal ? utils.hashMessage(utils.arrayify(hash)) : hash
    const sig = personal ? bytes.slice(0, -2) + (v === '1f' ? '1b' : '1c') : bytes
    if (utils.recoverAddress(digest, sig).toLowerCase() === owner.toLowerCase())
      return personal ? ('eth_sign' as const) : ('eip712' as const)
  } catch {
    // Unrecognized legacy bytes need contract verification or isolation.
  }
}

export const isContractSignatureData = (data: string, explicitFlag?: boolean): boolean => {
  if (typeof explicitFlag === 'boolean') {
    return explicitFlag
  }
  // Standard EOA ECDSA signature is 65 bytes = '0x' + 130 hex chars (length 132)
  return typeof data === 'string' && data.startsWith('0x') && data.length > 132
}

/**
 * SafeSignature subclass adding EIP-1271 dynamic contract signature packing (`v = 0`)
 * matching @safe-global/protocol-kit v8+ and Safe.sol checkNSignatures.
 */
export class GoatSafeSignature extends EthSafeSignature {
  readonly isContractSignature: boolean

  constructor(signer: string, signature: string, isContractSignature = false) {
    super(signer, signature)
    this.isContractSignature = isContractSignature
  }

  override staticPart(dynamicOffset?: string): string {
    if (this.isContractSignature) {
      const dynamicPartPosition = (dynamicOffset ?? '0').padStart(64, '0')
      const staticPartPosition = this.signer.slice(2).toLowerCase().padStart(64, '0')
      return `0x${staticPartPosition}${dynamicPartPosition}00`
    }
    return this.data
  }

  override dynamicPart(): string {
    if (this.isContractSignature) {
      const rawHex = this.data.startsWith('0x') ? this.data.slice(2) : this.data
      const dynamicPartLength = (rawHex.length / 2).toString(16).padStart(64, '0')
      return `${dynamicPartLength}${rawHex}`
    }
    return ''
  }
}
