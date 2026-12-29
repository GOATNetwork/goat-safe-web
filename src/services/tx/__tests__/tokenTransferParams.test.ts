import { createTokenTransferParams, createNftTransferParams } from '../tokenTransferParams'

describe('Token transfer encoder', () => {
  describe('createTokenTransferParams', () => {
    const token = '0x' + '11'.repeat(20)
    const recipient = '0x' + '22'.repeat(20)
    it.each([-6, 256, 999, 6.5, undefined, null])('does not encode an amount at invalid precision %s', (decimals) => {
      expect(() => createTokenTransferParams(recipient, '1', decimals as number, token)).toThrow(/precision/)
    })

    it.each(['1.0000001', '1.0000000', '0', 'NaN', '1e8', '-1', '9'.repeat(78)])(
      'never falls back to a zero transfer for %s',
      (input) => {
        expect(() => createTokenTransferParams(recipient, input, 6, token)).toThrow()
      },
    )

    it.each([
      [0, '1'],
      [6, '0.000001'],
      [255, '0.' + '0'.repeat(254) + '1'],
    ] as const)('encodes one unit at %i decimals', (decimals, amount) => {
      const tx = createTokenTransferParams(recipient, amount, decimals, token)
      expect(tx.data.slice(-64)).toBe('1'.padStart(64, '0'))
    })

    it('should encode the transfer of 2 ETH', () => {
      const recipient = '0x0000000000000000000000000000000000000000'
      const amount = '2'
      const decimals = 18
      const tokenAddress = '0x0000000000000000000000000000000000000000'
      const txParams = createTokenTransferParams(recipient, amount, decimals, tokenAddress)
      expect(txParams.to).toBe(recipient)
      expect(txParams.value).toBe('2000000000000000000')
      expect(txParams.data).toBe('0x')
    })

    it('should encode the transfer of 0.1 USDC', () => {
      const recipient = '0x0000000000000000000000000000000000000000'
      const amount = '0.1'
      const decimals = 6
      const tokenAddress = '0x0000000000000000000000000000000000000001'
      const txParams = createTokenTransferParams(recipient, amount, decimals, tokenAddress)

      expect(txParams).not.toBe(null)
      expect(txParams.to).toBe(tokenAddress)
      expect(txParams.value).toBe('0')
      expect(txParams.data).toBe(
        '0xa9059cbb000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000186a0',
      )
    })
  })

  describe('createNftTransferParams', () => {
    it('should encode the transfer of token 0x1', () => {
      const from = '0x0000000000000000000000000000000000000001'
      const to = '0x0000000000000000000000000000000000000002'
      const tokenId = '985'
      const tokenAddress = '0x0000000000000000000000000000000000000003'
      const txParams = createNftTransferParams(from, to, tokenId, tokenAddress)

      expect(txParams).not.toBe(null)
      expect(txParams.to).toBe(tokenAddress)
      expect(txParams.value).toBe('0')
      expect(txParams.data).toBe(
        '0x42842e0e0000000000000000000000000000000000000000000000000000000000000001000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000003d9',
      )
    })

    it('should encode the transfer of a CryptoKittie', () => {
      const from = '0x0000000000000000000000000000000000000001'
      const to = '0x0000000000000000000000000000000000000002'
      const tokenId = '123'
      const tokenAddress = '0x06012c8cf97bead5deae237070f9587f8e7a266d'
      const txParams = createNftTransferParams(from, to, tokenId, tokenAddress)

      expect(txParams.to).toBe(tokenAddress)
      expect(txParams.value).toBe('0')
      expect(txParams.data).toBe(
        '0xa9059cbb0000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000007b',
      )
    })
  })
})
