import { render } from '@/tests/test-utils'
import { act } from '@testing-library/react'
import { AccountCenter } from './AccountCenter'
import type { ConnectedWallet } from '@/hooks/wallets/useOnboard'

jest.mock('@/hooks/useChainId', () => () => '2345')
jest.mock(
  '../WalletOverview',
  () =>
    function Overview({ balance }: { balance?: string }) {
      return <span>{balance?.toString()}</span>
    },
)
test('a delayed balance cannot replace the next wallet balance and network mismatch hides stale data', async () => {
  let resolve!: (amount: string) => void
  const wallet = {
    address: '0x' + '11'.repeat(20),
    chainId: '2345',
    label: 'MetaMask',
    provider: {
      request: ({ method }: { method: string }) =>
        method === 'eth_chainId'
          ? '0x929'
          : new Promise<string>((r) => {
              resolve = r
            }),
    },
  } as unknown as ConnectedWallet
  const { getByText, rerender, queryByText } = render(<AccountCenter wallet={wallet} />)
  rerender(<AccountCenter wallet={{ ...wallet, label: 'OKX Wallet', balance: '0 BTC' }} />)
  await act(async () => resolve('0xf'))
  expect(getByText('0 BTC')).toBeInTheDocument()
  expect(queryByText('15')).toBeNull()
  rerender(<AccountCenter wallet={{ ...wallet, chainId: '1', balance: '1 BTC' }} />)
  expect(queryByText('1 BTC')).toBeNull()
})
