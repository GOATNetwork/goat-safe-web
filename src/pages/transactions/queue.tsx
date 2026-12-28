import { SignedFiles } from '@/components/transactions/SignedFiles'
import type { NextPage } from 'next'
import Head from 'next/head'
import useTxQueue from '@/hooks/useTxQueue'
import PaginatedTxns from '@/components/common/PaginatedTxns'
import TxHeader from '@/components/transactions/TxHeader'
import { useContext } from 'react'
import { TxModalContext } from '@/components/tx-flow'
import BatchTransactions from '@/components/tx-flow/flows/BatchTransactions'
import { Box, Button } from '@mui/material'

const Queue: NextPage = () => {
  const { setTxFlow } = useContext(TxModalContext)
  return (
    <>
      <Head>
        <title>{'GOAT Safe – Transaction queue'}</title>
      </Head>

      <TxHeader />

      <main>
        <Box mb={2} display="flex" gap={1} flexWrap="wrap">
          <Button variant="contained" size="small" onClick={() => setTxFlow(<BatchTransactions />)}>
            Batch transactions
          </Button>
          <SignedFiles receive />
        </Box>
        <Box mb={4}>
          {/* The main queue of signed transactions */}
          <PaginatedTxns useTxns={useTxQueue} />
        </Box>
      </main>
    </>
  )
}

export default Queue
