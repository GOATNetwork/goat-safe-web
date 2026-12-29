import useChainId from '@/hooks/useChainId'
import useAsync from '@/hooks/useAsync'
import { BigNumber } from 'ethers'
import type { MouseEvent } from 'react'
import { useState } from 'react'
import { Box, ButtonBase, Paper, Popover } from '@mui/material'
import css from '@/components/common/ConnectWallet/styles.module.css'
import ExpandLessIcon from '@mui/icons-material/ExpandLess'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import { type ConnectedWallet } from '@/hooks/wallets/useOnboard'
import WalletOverview from '../WalletOverview'
import WalletInfo from '@/components/common/WalletInfo'

export const readWalletBalance = async (wallet: ConnectedWallet) => {
  const { provider, address } = wallet
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const [network, raw] = await Promise.race([
      Promise.all([
        provider.request({ method: 'eth_chainId' }),
        provider.request({ method: 'eth_getBalance', params: [address, 'latest'] }),
      ]),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Balance unavailable')), 8000)
      }),
    ])
    if (Number(network) !== Number(wallet.chainId)) throw new Error('Wrong network')
    return { wallet, amount: BigNumber.from(raw) }
  } finally {
    clearTimeout(timer)
  }
}

export const AccountCenter = ({ wallet }: { wallet: ConnectedWallet }) => {
  const [anchorEl, setAnchorEl] = useState<HTMLButtonElement | null>(null)
  const chainId = useChainId()
  const [retry, setRetry] = useState(0)
  const wrongNetwork = !!chainId && chainId !== wallet.chainId
  const [result, error] = useAsync(() => {
    if (wrongNetwork || wallet.balance) return
    return readWalletBalance(wallet)
    // Retry restarts the request after an error.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet, wrongNetwork, retry])
  const balance = wrongNetwork
    ? 'Wrong network'
    : wallet.balance || (error ? 'Unavailable' : result?.wallet === wallet ? result.amount : undefined)

  const openWalletInfo = (event: MouseEvent<HTMLButtonElement>) => {
    setAnchorEl(event.currentTarget)
  }

  const closeWalletInfo = () => {
    setAnchorEl(null)
  }

  const open = Boolean(anchorEl)
  const id = open ? 'simple-popover' : undefined

  return (
    <>
      <ButtonBase
        onClick={openWalletInfo}
        aria-describedby={id}
        disableRipple
        sx={{ alignSelf: 'stretch' }}
        data-testid="open-account-center"
      >
        <Box className={css.buttonContainer}>
          {wrongNetwork && (
            <Box color="error.main" display={{ xs: 'block', sm: 'none' }} fontSize={12}>
              Wrong network
            </Box>
          )}
          <WalletOverview wallet={wallet} balance={balance} showBalance />

          <Box display="flex" alignItems="center" justifyContent="flex-end" marginLeft="auto">
            {open ? <ExpandLessIcon color="border" /> : <ExpandMoreIcon color="border" />}
          </Box>
        </Box>
      </ButtonBase>

      <Popover
        id={id}
        open={open}
        anchorEl={anchorEl}
        onClose={closeWalletInfo}
        anchorOrigin={{
          vertical: 'bottom',
          horizontal: 'center',
        }}
        transformOrigin={{
          vertical: 'top',
          horizontal: 'center',
        }}
        sx={{
          '& > .MuiPaper-root': {
            top: 'var(--header-height) !important',
          },
        }}
        transitionDuration={0}
      >
        <Paper className={css.popoverContainer}>
          <WalletInfo
            wallet={wallet}
            handleClose={closeWalletInfo}
            balance={balance}
            retryBalance={error && !wrongNetwork ? () => setRetry((n) => n + 1) : undefined}
          />
        </Paper>
      </Popover>
    </>
  )
}

export default AccountCenter
