import { initialState } from '@/store/settingsSlice'
import { addressCopy } from './addressCopy'
import { _hydrationReducer } from '@/store'
import { HYDRATE_ACTION } from '@/store/storeHydrator'

const raw = '0x' + '15'.repeat(20)
test('defaults to raw on new installs and preserves stored prefix and QR preferences', () => {
  expect(initialState.shortName.copy).toBe(false)
  const state = _hydrationReducer(undefined, { type: 'init' })
  const old = _hydrationReducer(state, {
    type: HYDRATE_ACTION,
    payload: { settings: { shortName: { show: false, copy: true, qr: false } } },
  })
  expect(old.settings.shortName).toEqual({ show: false, copy: true, qr: false })
})
test.each([
  [true, true],
  [true, false],
  [false, true],
  [false, false],
])('show %s and copy %s are independent', (show, copy) => {
  const { primary, other } = addressCopy(raw, 'goat', { show, copy, qr: true })
  expect(primary).toBe((copy ? 'goat:' : '') + raw)
  expect(other).toBe((copy ? '' : 'goat:') + raw)
  expect([primary.length, other.length].sort()).toEqual([42, 47])
})
