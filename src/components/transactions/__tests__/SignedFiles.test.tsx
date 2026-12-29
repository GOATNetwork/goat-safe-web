import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { constants } from 'ethers'
import { shareMethod, WelcomeSignedFiles } from '../SignedFiles'
import { FileHandoff } from '../FileHandoff'
import { ReviewedCalls } from '../TxDetails/ReviewedCalls'
import type { TransactionDetails } from '@/utils/transaction-guards'
import { call } from '@/services/tx/batch/calls'

const mockPush = jest.fn()
jest.mock('next/router', () => ({ __esModule: true, default: {}, useRouter: () => ({ push: mockPush }) }))
const safeAddress = '0x' + '11'.repeat(20)
const recipient = '0x' + '22'.repeat(20)
const file = (address = safeAddress) =>
  JSON.stringify({
    format: 'goat-safe-signed-tx',
    version: '1',
    chainId: '2345',
    safeAddress: address,
    safeVersion: '1.5.0',
    safeTxHash: constants.HashZero,
    safeTx: {
      to: recipient,
      value: '100',
      data: '0x',
      operation: '0',
      gasToken: constants.AddressZero,
      gasPrice: '0',
      safeTxGas: '0',
      baseGas: '0',
      refundReceiver: constants.AddressZero,
      nonce: '0',
    },
    signatures: [{ signer: recipient, data: '0x' + '11'.repeat(64) + '1b', signatureType: 'eip712' }],
  })
const upload = (text: string) => ({ name: 'signed.json', size: text.length, text: async () => text })

it('explains oversized files and refuses mixed Safes before navigation', async () => {
  const { container } = render(<WelcomeSignedFiles />)
  const input = container.querySelector('input[type=file]')!
  fireEvent.change(input, { target: { files: [{ size: 1048577, name: 'large.json' }, upload(file())] } })
  expect(await screen.findByText(/large.json · File exceeds 1 MiB/)).toBeInTheDocument()
  fireEvent.change(input, { target: { files: [upload(file()), upload(file(recipient))] } })
  expect(await screen.findByText(/one Safe at a time/)).toBeInTheDocument()
  expect(mockPush).not.toHaveBeenCalled()
})
it('previews a pasted file and discards the handoff when navigation fails', async () => {
  const handoff = { current: undefined }
  mockPush.mockResolvedValueOnce(false)
  render(
    <FileHandoff.Provider value={handoff}>
      <WelcomeSignedFiles />
    </FileHandoff.Provider>,
  )
  fireEvent.click(screen.getByText('Paste signed JSON'))
  fireEvent.change(screen.getByLabelText('Signed JSON'), { target: { value: file() } })
  fireEvent.click(screen.getByText('Review pasted JSON'))
  const open = await screen.findByText('Open and review')
  expect(screen.getByText(safeAddress)).toBeInTheDocument()
  expect(mockPush).not.toHaveBeenCalled()
  fireEvent.click(open)
  await waitFor(() => expect(screen.getByText(/Could not open the queue/)).toBeInTheDocument())
  expect(handoff.current).toBeUndefined()
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/transactions/queue', query: { safe: 'goat:' + safeAddress } })
})
it('renders both ordered recipients and BTC values without a connected wallet', () => {
  const batchCalls = [
    call({ to: recipient, value: '1000000000000000000', data: '0x' }),
    call({ to: safeAddress, value: '2000000000000000000', data: '0x' }),
  ]
  const details = { safeAddress, batchCalls } as TransactionDetails
  render(<ReviewedCalls chainId="2345" details={details} />)
  expect(screen.getByText(/2 calls · 3.0 BTC/)).toBeInTheDocument()
  expect(screen.getByText('#1 · 1.0 BTC')).toBeInTheDocument()
  expect(screen.getByText('#2 · 2.0 BTC')).toBeInTheDocument()
  expect(screen.getByText(recipient)).toBeInTheDocument()
  expect(screen.getByText(safeAddress)).toBeInTheDocument()
})

it.each([
  [0, 'file'],
  [2000, 'link'],
  [2001, 'long'],
  [8192, 'long'],
  [8193, 'file'],
] as const)('uses the correct sharing policy for %i characters', (length, method) => {
  expect(shareMethod(length)).toBe(method)
})
