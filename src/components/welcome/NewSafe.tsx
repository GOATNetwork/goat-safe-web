import React from 'react'
import { Box, Grid, SvgIcon, Typography } from '@mui/material'
import css from './styles.module.css'
import CheckFilled from '@/public/images/common/check-filled.svg'

import { WelcomeSignedFiles } from '@/components/transactions/SignedFiles'
import WelcomeLogin from './WelcomeLogin'
import SafeListDrawer from '@/components/welcome/SafeListDrawer'

const BulletListItem = ({ text }: { text: string }) => (
  <li>
    <SvgIcon className={css.checkIcon} component={CheckFilled} inheritViewBox />
    <Typography color="static.main" fontWeight={700}>
      {text}
    </Typography>
  </li>
)

const NewSafe = () => {
  return (
    <>
      <Grid container spacing={3} p={3} pb={0} flex={1} direction="row-reverse">
        <Grid item xs={12} lg={6} sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          <WelcomeLogin />
          <WelcomeSignedFiles />
        </Grid>
        <Grid item xs={12} lg={6} flex={1}>
          <div className={css.content}>
            <Box minWidth={{ md: 480 }} className={css.sidebar}>
              <SafeListDrawer />
            </Box>

            <Typography variant="h1" fontSize={[44, null, 52]} lineHeight={1} letterSpacing={-1.5} color="static.main">
              Decentralized Safe UI for GOAT Network.
            </Typography>

            <Typography mb={1} color="static.main">
              Manage Safe v1.5.0 &amp; v1.4.1 multisig accounts directly on GOAT Network Mainnet (Chain ID: 2345).
            </Typography>

            <ul className={css.bulletList}>
              <BulletListItem text="Zero backend services — 100% static &amp; self-custodial" />
              <BulletListItem text="Supports Safe v1.5.0 &amp; v1.4.1 deployment and signing" />
              <BulletListItem text="Batch transactions and signed file sharing" />
            </ul>
          </div>
        </Grid>
      </Grid>
    </>
  )
}

export default NewSafe
