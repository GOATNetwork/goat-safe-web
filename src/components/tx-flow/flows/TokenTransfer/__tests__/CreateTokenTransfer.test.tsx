import { TokenTransferType } from '@/components/tx-flow/flows/TokenTransfer'
import { CreateTokenTransfer } from '@/components/tx-flow/flows/TokenTransfer/CreateTokenTransfer'
import * as tokenUtils from '@/components/tx-flow/flows/TokenTransfer/utils'
import { fireEvent, render } from '@/tests/test-utils'
import { TokenType } from '@safe-global/safe-gateway-typescript-sdk'
import { ZERO_ADDRESS } from '@safe-global/protocol-kit/dist/src/utils/constants'
import { BigNumber } from 'ethers'

describe('CreateTokenTransfer', () => {
  const mockParams = {
    recipient: '',
    tokenAddress: ZERO_ADDRESS,
    amount: '',
    type: TokenTransferType.multiSig,
  }

  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('clears a typed amount if the same contract refreshes with different decimals', () => {
    const address = '0x' + '12'.repeat(20)
    const token = (decimals: number) => ({
      balance: '1000000000',
      fiatBalance: '',
      fiatConversion: '',
      tokenInfo: { address, name: 'Token', symbol: 'TST', decimals, type: TokenType.ERC20, logoUri: '' },
    })
    const visible = jest.spyOn(tokenUtils, 'useVisibleTokens').mockReturnValue([token(8)])
    const params = { ...mockParams, tokenAddress: address }
    const view = render(<CreateTokenTransfer params={params} onSubmit={jest.fn()} />)
    const input = view.getByPlaceholderText('0')
    fireEvent.change(input, { target: { value: '1.23' } })
    expect(input).toHaveValue('1.23')
    visible.mockReturnValue([token(6)])
    view.rerender(<CreateTokenTransfer params={params} onSubmit={jest.fn()} />)
    expect(input).toHaveValue('')
    visible.mockRestore()
  })

  it('should display a token amount input', () => {
    const { getByText } = render(<CreateTokenTransfer params={mockParams} onSubmit={jest.fn()} />)

    expect(getByText('Amount')).toBeInTheDocument()
  })

  it('should display a recipient input', () => {
    const { getAllByText } = render(<CreateTokenTransfer params={mockParams} onSubmit={jest.fn()} />)

    expect(getAllByText('Recipient address or ENS')[0]).toBeInTheDocument()
  })

  it('should display a type selection if a spending limit token is selected', () => {
    jest
      .spyOn(tokenUtils, 'useTokenAmount')
      .mockReturnValue({ totalAmount: BigNumber.from(1000), spendingLimitAmount: BigNumber.from(500) })

    const { getByText } = render(<CreateTokenTransfer params={mockParams} onSubmit={jest.fn()} />)

    expect(getByText('Send as')).toBeInTheDocument()
  })

  it('should not display a type selection if there is a txNonce', () => {
    const { queryByText } = render(<CreateTokenTransfer params={mockParams} onSubmit={jest.fn()} txNonce={1} />)

    expect(queryByText('Send as')).not.toBeInTheDocument()
  })
})
