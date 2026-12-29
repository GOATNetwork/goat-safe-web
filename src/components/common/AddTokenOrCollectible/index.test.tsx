import { fireEvent, render, screen, waitFor } from '@/tests/test-utils'
import { tokenProvider } from '@/tests/tokenProvider'
import { useWeb3ReadOnly } from '@/hooks/wallets/web3'
import { GOAT_MAINNET_CHAIN } from '@/config/supportedChains'
import { useCurrentChain } from '@/hooks/useChains'
import local from '@/services/local-storage/local'
import { useAppSelector } from '@/store'
import { selectCustomTokens } from '@/store/customTokensSlice'
import AddTokenOrCollectible from '.'

jest.mock('@/hooks/wallets/web3', () => ({ ...jest.requireActual('@/hooks/wallets/web3'), useWeb3ReadOnly: jest.fn() }))
jest.mock('@/hooks/useChains', () => ({ useCurrentChain: jest.fn() }))

beforeEach(() => local.removeItem('customTokens'))

const address = '0x' + '12'.repeat(20)
function SavedTokens() {
  return <output data-testid="saved">{JSON.stringify(useAppSelector(selectCustomTokens))}</output>
}
function open() {
  jest.mocked(useCurrentChain).mockReturnValue(GOAT_MAINNET_CHAIN)
  render(
    <>
      <AddTokenOrCollectible />
      <SavedTokens />
    </>,
  )
  fireEvent.click(screen.getByText('Add Token'))
  fireEvent.change(screen.getByLabelText(/Token Address/), { target: { value: address } })
}

it.each([0, 6, 255])('uses read-only contract decimals %i even if the input is tampered with', async (decimals) => {
  jest.mocked(useWeb3ReadOnly).mockReturnValue(tokenProvider(decimals, 2345, null))
  open()
  const input = await screen.findByLabelText('Token decimals')
  expect(input).toHaveAttribute('readonly')
  expect(input).toHaveValue(String(decimals))
  fireEvent.change(input, { target: { value: '8' } })
  const add = screen.getByRole('button', { name: 'Add' })
  await waitFor(() => expect(add).toBeEnabled())
  fireEvent.click(add)
  await waitFor(() =>
    expect(JSON.parse(screen.getByTestId('saved').textContent!)['2345']).toEqual([
      expect.objectContaining({ address, decimals, symbol: 'Token' }),
    ]),
  )
})

it('does not save metadata from a previously selected contract while the new address is unresolved', async () => {
  const rpc = tokenProvider(6)
  jest.mocked(useWeb3ReadOnly).mockReturnValue(rpc)
  open()
  await screen.findByLabelText('Token decimals')
  const add = screen.getByRole('button', { name: 'Add' })
  await waitFor(() => expect(add).toBeEnabled())
  fireEvent.change(screen.getByLabelText(/Token Address/), { target: { value: '0x12' } })
  expect(add).toBeDisabled()
  expect(screen.getByTestId('saved')).toHaveTextContent('{}')
})
