import { render, screen } from '@/tests/test-utils'
import type { TransactionDetails } from '@safe-global/safe-gateway-typescript-sdk'
import { DetailedExecutionInfoType } from '@safe-global/safe-gateway-typescript-sdk'
import Summary from '.'

import * as chains from '@/hooks/useChains'
import { GOAT_MAINNET_CHAIN } from '@/config/supportedChains'
beforeEach(() => {
  jest.spyOn(chains, 'useCurrentChain').mockReturnValue(GOAT_MAINNET_CHAIN)
})
const buildTxDetails = (value: string): TransactionDetails =>
  ({
    txHash: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    detailedExecutionInfo: {
      type: DetailedExecutionInfoType.MULTISIG,
      confirmations: [],
      safeTxHash: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      baseGas: '0',
      gasPrice: '0',
      gasToken: '0x0000000000000000000000000000000000000000',
      refundReceiver: {
        value: '0x0000000000000000000000000000000000000000',
      },
      safeTxGas: '0',
      submittedAt: 1715720400000,
    },
    txData: {
      operation: 0,
      value,
      hexData: '0x',
    },
  } as unknown as TransactionDetails)

describe('Summary', () => {
  it('shows formatted transaction value in advanced details', () => {
    render(<Summary txDetails={buildTxDetails('1000000000000000000')} defaultExpanded />)

    expect(screen.getByText('Value:')).toBeInTheDocument()
    expect(screen.getByText('1 BTC')).toBeInTheDocument()
  })

  it('shows 0 BTC when value is empty', () => {
    render(<Summary txDetails={buildTxDetails('')} defaultExpanded />)

    expect(screen.getByText('0 BTC')).toBeInTheDocument()
  })
})
