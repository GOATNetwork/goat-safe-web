import type { SettingsState } from '@/store/settingsSlice'

export function addressCopy(address: string, prefix: string | undefined, settings: SettingsState['shortName']) {
  const prefixed = prefix ? prefix + ':' + address : address
  return settings.copy ? { primary: prefixed, other: address } : { primary: address, other: prefixed }
}
