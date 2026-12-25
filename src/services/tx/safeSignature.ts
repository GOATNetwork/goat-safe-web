import { EthSafeSignature } from '@safe-global/protocol-kit'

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
