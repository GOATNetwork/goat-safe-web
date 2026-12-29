import { BigNumber } from 'ethers'
import { render } from '@testing-library/react'
import * as chains from '@/hooks/useChains'
import { GOAT_MAINNET_CHAIN } from '@/config/supportedChains'
import WalletBalance from '.'

afterEach(() => jest.restoreAllMocks())
it('waits for the chain currency before formatting a raw balance, including zero', () => {
  const chain = jest.spyOn(chains, 'useCurrentChain').mockReturnValue(undefined)
  const { container, rerender } = render(<WalletBalance balance={BigNumber.from(0)} />)
  expect(container.textContent).toBe('')
  expect(container.querySelector('.MuiSkeleton-root')).toBeInTheDocument()
  rerender(<WalletBalance balance="Wrong network" />)
  expect(container.textContent).toBe('Wrong network')
  chain.mockReturnValue(GOAT_MAINNET_CHAIN)
  rerender(<WalletBalance balance={BigNumber.from(0)} />)
  expect(container.textContent).toBe('0 BTC')
})
