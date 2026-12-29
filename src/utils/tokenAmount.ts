import { constants, utils } from 'ethers'

export const invalidPrecision = 'Invalid token precision. Re-add this token in Assets.'

export function isTokenDecimals(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255
}

// Never let ethers supply a default precision or round an excessive fraction.
export function parseTokenAmount(input: string, decimals: number, allowZero = false) {
  if (!isTokenDecimals(decimals)) throw new Error(invalidPrecision)
  if (!/^\d{1,78}(\.\d{1,255})?$/.test(input)) throw new Error('Enter a non-negative decimal amount')
  if ((input.split('.')[1]?.length ?? 0) > decimals)
    throw new Error('This token allows at most ' + decimals + ' decimal places')
  const units = utils.parseUnits(input, decimals)
  if (!allowZero && units.isZero()) throw new Error('The value must be greater than 0')
  if (units.gt(constants.MaxUint256)) throw new Error('Amount exceeds uint256')
  return units
}
