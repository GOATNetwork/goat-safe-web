import { constants, utils } from 'ethers'
import { TokenType } from '@safe-global/safe-gateway-typescript-sdk'
import { fireEvent, render, screen, waitFor } from '@/tests/test-utils'
import { GOAT_MAINNET_TOKENS } from '@/config/goatTokens'
import useBalances from '@/hooks/useBalances'
import { useCustomTokens } from '@/hooks/useCustomTokens'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { exportBuilder, fromBuilderRow, importBuilder, type DraftCall } from '@/services/tx/batch/builder'
import { packDraft, restoreDraft } from '@/services/tx/batch/draft'
import { CallEditor } from './CallEditor'
import { CallList } from './CallList'
import { tokenProvider as provider } from '@/tests/tokenProvider'
import { convertAmount, displayAmount, readTransfer, tokenOptions, verifyDraftPrecision } from './tokenTransfer'

jest.mock('@/hooks/useBalances', () => jest.fn())
jest.mock('@/hooks/useCustomTokens', () => ({ useCustomTokens: jest.fn() }))
jest.mock('@/hooks/wallets/web3', () => ({ ...jest.requireActual('@/hooks/wallets/web3'), useWeb3ReadOnly: jest.fn() }))

const address = utils.getAddress('0x' + 'ac'.repeat(20))
const recipient = utils.getAddress('0x' + 'bf'.repeat(20))
const usdc = GOAT_MAINNET_TOKENS.find((t) => t.symbol === 'USDC.g')!
const custom = { ...usdc, symbol: 'TST', address, decimals: 0 }
const item = {
  balance: '1234567',
  fiatConversion: '',
  fiatBalance: '',
  tokenInfo: { ...usdc, type: TokenType.ERC20, logoUri: '' },
}
const iface = new utils.Interface(['function transfer(address,uint256)', 'function approve(address,uint256)'])
const data = iface.encodeFunctionData('transfer', [recipient, '1230000'])
const transfer = fromBuilderRow({ to: usdc.address, data, value: '0' })
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
function select(index: number, name: RegExp) {
  fireEvent.mouseDown(screen.getAllByRole('combobox')[index])
  fireEvent.click(screen.getByRole('option', { name }))
}
function editor(row?: DraftCall) {
  const save = jest.fn()
  const view = render(<CallEditor row={row} save={save} cancel={jest.fn()} />)
  if (!row) select(0, /ERC-20 transfer/)
  return { ...view, save }
}
beforeEach(() => {
  jest.mocked(useBalances).mockReturnValue({ balances: [item], loading: false })
  jest.mocked(useCustomTokens).mockReturnValue([custom])
  jest.mocked(useWeb3ReadOnly).mockReturnValue(undefined)
})

it('converts a balance selection exactly and preserves the typed decimal through saved draft edits', () => {
  const add = editor()
  select(1, /USDC\.g.*Balance 1\.234567/)
  change('Recipient address', recipient)
  change('Token amount', '1.2300')
  expect(screen.getByText('1230000 base units')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Add call'))
  const saved = add.save.mock.calls[0][0]
  expect(saved).toMatchObject({ data, value: '0', to: usdc.address, operation: 0 })
  add.unmount()
  const row = restoreDraft(JSON.stringify(packDraft([saved]).draft)).calls[0]
  const edit = editor(row)
  expect(screen.getByLabelText('Recipient address')).toHaveValue(recipient)
  expect(screen.getByLabelText('Token amount')).toHaveValue('1.2300')
  fireEvent.click(screen.getByText('Save changes'))
  expect(edit.save).toHaveBeenCalledWith(saved)
})

it('restores canonical Builder raw transfers and ignores misleading display hints', () => {
  const raw = importBuilder(exportBuilder([transfer], recipient), recipient).calls[0]
  expect(raw.methodFragment).toBeUndefined()
  const { save } = editor({ ...raw, tokenAmountInput: '1230000' })
  expect(screen.getByLabelText('Token amount')).toHaveValue('1.23')
  expect(screen.getAllByRole('combobox')[0]).toHaveTextContent('ERC-20 transfer')
  fireEvent.click(screen.getByText('Save changes'))
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: raw.id, data, to: usdc.address, value: '0' }))
})

it('clears amounts on token changes and never rounds away excess precision', () => {
  const { save } = editor(transfer)
  change('Token amount', '1.1234560')
  expect(screen.getByText(/at most 6/)).toBeInTheDocument()
  expect(screen.getByText('Save changes')).toBeDisabled()
  select(1, /WGBTC/)
  expect(screen.getByLabelText('Token amount')).toHaveValue('')
  change('Token amount', '0.000000000000000001')
  expect(screen.getByText('1 base units')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Save changes'))
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ data: iface.encodeFunctionData('transfer', [recipient, 1]) }),
  )
})

it('supports custom tokens missing from balances and verifies zero decimals before saving', async () => {
  jest.mocked(useWeb3ReadOnly).mockReturnValue(provider(0))
  const { save } = editor(transfer)
  select(1, /TST/)
  change('Token amount', '1.0')
  expect(screen.getByText('Save changes')).toBeDisabled()
  change('Token amount', '9007199254740993')
  await waitFor(() => expect(screen.getByText('Save changes')).toBeEnabled())
  fireEvent.click(screen.getByText('Save changes'))
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      to: address,
      data: iface.encodeFunctionData('transfer', [recipient, '9007199254740993']),
    }),
  )
})

it.each([
  [6, 2345, /contract reports 6/],
  [0, 1, /Could not confirm/],
] as const)('blocks a custom token for mismatched precision or chain (%s, %s)', async (decimals, chain, message) => {
  jest.mocked(useWeb3ReadOnly).mockReturnValue(provider(decimals, chain))
  editor(transfer)
  select(1, /TST/)
  change('Token amount', '12')
  await waitFor(() => expect(screen.getByText(message)).toBeInTheDocument())
  expect(screen.getByText('Save changes')).toBeDisabled()
})

it.each(['0x3022b87ac063DE95b1570F46f5e470F8B53112D8', '0xE1AD845D93853fff44990aE0DcecD8575293681e', recipient])(
  'retains the original contract %s and raw amount when editing an unlisted transfer',
  (to) => {
    const { save } = editor({ ...transfer, to })
    expect(screen.getByLabelText('Token contract')).toHaveValue(to)
    expect(screen.getByLabelText('Token amount in base units')).toHaveValue('1230000')
    fireEvent.click(screen.getByText('Save changes'))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ data, to }))
  },
)

it('encodes one USDT.g base unit at the GOAT contract when switching from USDC.g', () => {
  const { save } = editor(transfer)
  select(1, /USDT\.g/)
  change('Token amount', '0.000001')
  fireEvent.click(screen.getByText('Save changes'))
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      to: '0x88f811007a7D7440A8ca28b214e7774cf4a7F79f',
      value: '0',
      data: iface.encodeFunctionData('transfer', [recipient, 1]),
    }),
  )
})

it('keeps manual base units intact when a late balance identifies the same contract', () => {
  const row = { ...transfer, to: recipient }
  const { save, rerender } = editor(row)
  change('Token amount in base units', '42')
  jest.mocked(useBalances).mockReturnValue({
    loading: false,
    balances: [{ ...item, tokenInfo: { ...item.tokenInfo, address: recipient, decimals: 18 } }],
  })
  rerender(<CallEditor row={row} save={save} cancel={jest.fn()} />)
  expect(screen.getByLabelText('Token amount in base units')).toHaveValue('42')
  fireEvent.click(screen.getByText('Save changes'))
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ data: iface.encodeFunctionData('transfer', [recipient, 42]), to: recipient }),
  )
})

it('makes manual entry explicit when a saved token cannot be verified', async () => {
  const { save } = editor(transfer)
  select(1, /TST/)
  change('Token amount', '10')
  await screen.findByText(/Could not confirm/)
  expect(screen.getByText('Save changes')).toBeDisabled()
  select(1, /Enter contract manually/)
  expect(screen.getByLabelText('Token contract')).toHaveValue(address)
  expect(screen.getByLabelText('Token amount in base units')).toHaveValue('')
  change('Token amount in base units', '10')
  fireEvent.click(screen.getByText('Save changes'))
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ to: address, data: iface.encodeFunctionData('transfer', [recipient, 10]) }),
  )
})

it('does not reinterpret payable, non-canonical, or different calldata as a transfer', () => {
  expect(readTransfer({ ...transfer, value: '1' })).toBeUndefined()
  expect(readTransfer({ ...transfer, data: data + '00' })).toBeUndefined()
  expect(readTransfer({ ...transfer, data: iface.encodeFunctionData('approve', [recipient, 1]) })).toBeUndefined()
  expect(readTransfer({ ...transfer, data: '0xa9059cbb' })).toBeUndefined()
})

it('filters native, NFT, wrong-chain and invalid precision entries and pins built-ins by contract', () => {
  const options = tokenOptions(
    [item, { ...item, tokenInfo: { ...item.tokenInfo, type: TokenType.ERC721, address: recipient } }],
    [
      { ...custom, chainId: 1 },
      { ...custom, address: constants.AddressZero },
      { ...custom, decimals: -1 },
      { ...custom, decimals: 256 },
      { ...custom, address: usdc.address.toLowerCase() },
    ],
  )
  expect(options.size).toBe(GOAT_MAINNET_TOKENS.length)
  expect(options.get(usdc.address)).toMatchObject({ symbol: usdc.symbol, decimals: 6, balance: '1234567' })
})

it.each(['1.0000001', '-1', '1e3', 'NaN', '1,111', '1.', '0xff', constants.MaxUint256.add(1).toString()])(
  'rejects invalid decimal amount %s',
  (value) => expect(convertAmount(value, 6).units).toBeUndefined(),
)
it.each([0, 6, 8, 18, 77, 255])('round trips max uint256 at %s decimals', (precision) => {
  const units = constants.MaxUint256.toString()
  expect(convertAmount(displayAmount(units, precision), precision)).toEqual({ units })
})

it.each(['USD+', 'GOAT LP', '币', 'x'.repeat(25), null])('keeps precision for optional symbol %s', async (symbol) => {
  jest.mocked(useWeb3ReadOnly).mockReturnValue(provider(6, 2345, symbol))
  jest.mocked(useCustomTokens).mockReturnValue([{ ...custom, decimals: 6, symbol: symbol ?? '' }])
  const row = { ...transfer, to: address }
  const edit = editor(row)
  await waitFor(() => expect(screen.getByText('Save changes')).toBeEnabled())
  expect(screen.getByLabelText('Token amount')).toHaveValue('1.23')
  fireEvent.click(screen.getByText('Save changes'))
  expect(edit.save).toHaveBeenCalledWith(expect.objectContaining({ data, tokenDecimals: 6 }))
  edit.unmount()
  render(<CallList calls={[row]} safe={recipient} />)
  expect(await screen.findByText('Contract reports 1.23 · 1230000 base units if fungible')).toBeInTheDocument()
})

it('keeps NFT detection and rejects an out-of-range decimals word even when the low byte matches', async () => {
  for (const rpc of [provider(0, 2345, 'TST', true), provider(256)]) {
    jest.mocked(useWeb3ReadOnly).mockReturnValue(rpc)
    const edit = editor({ ...transfer, to: address })
    await screen.findByText(/Could not confirm/)
    expect(screen.getByText('Save changes')).toBeDisabled()
    edit.unmount()
  }
})

it('checks custom precision again on restored drafts without changing Builder or manual bytes', async () => {
  const rpc = provider(6)
  const row = { ...transfer, to: address, tokenDecimals: 6, tokenAmountInput: '1.2300' }
  const draft = restoreDraft(JSON.stringify(packDraft([row]).draft))
  await verifyDraftPrecision([...draft.calls, row], rpc)
  expect(rpc.call).toHaveBeenCalledTimes(2)
  rpc.state.decimals = 8
  await expect(verifyDraftPrecision(draft.calls, rpc)).rejects.toThrow(/contract reports 8/)
  await expect(verifyDraftPrecision(draft.calls)).rejects.toThrow(/Could not confirm/)
  const exported = exportBuilder(draft.calls, recipient)
  expect(exported).not.toMatch(/tokenDecimals|tokenAmountInput/)
  const imported = importBuilder(exported, recipient).calls
  expect(imported[0].data).toEqual(data)
  await expect(verifyDraftPrecision([...imported, { ...transfer, to: address }])).resolves.toBeUndefined()
})

it('preserves the custom precision check when draft compaction discards UI hints', async () => {
  const row = {
    ...transfer,
    to: address,
    tokenDecimals: 6,
    methodFragment: { name: 'x'.repeat(2050), inputs: [], payable: false },
  }
  const { draft, compact } = packDraft([row])
  expect(compact).toBe(true)
  const restored = restoreDraft(JSON.stringify(draft))
  expect(restored.calls[0]).toMatchObject({ tokenDecimals: 6, data })
  await expect(verifyDraftPrecision(restored.calls, provider(0))).rejects.toThrow(/contract reports 0/)
})
