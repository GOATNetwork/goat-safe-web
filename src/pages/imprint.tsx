import type { NextPage } from 'next'
import Head from 'next/head'
import { Typography } from '@mui/material'
import Link from 'next/link'
import MUILink from '@mui/material/Link'
import { REPO_URL } from '@/config/constants'

const SafeImprint = () => (
  <div>
    <Typography variant="h1" mb={2}>
      Disclaimer &amp; Open-Source Notice
    </Typography>
    <Typography variant="h3" mb={2}>
      What is GOAT Safe?
    </Typography>
    <Typography mb={2}>
      GOAT Safe (
      <Link href={REPO_URL} passHref legacyBehavior>
        <MUILink target="_blank" rel="noreferrer">
          GOATNetwork/goat-safe-web
        </MUILink>
      </Link>
      ) is a decentralized, zero-backend multisig wallet interface tailored for GOAT Network Mainnet (Chain ID: 2345).
      It is a modified open-source derivative of{' '}
      <Link href="https://github.com/protofire/protofire-multisig-headless" passHref legacyBehavior>
        <MUILink target="_blank" rel="noreferrer">
          protofire/protofire-multisig-headless
        </MUILink>
      </Link>
      ,{' '}
      <Link href="https://github.com/eternalsafe/wallet" passHref legacyBehavior>
        <MUILink target="_blank" rel="noreferrer">
          eternalsafe/wallet
        </MUILink>
      </Link>
      , and{' '}
      <Link href="https://github.com/safe-global/safe-wallet-monorepo" passHref legacyBehavior>
        <MUILink target="_blank" rel="noreferrer">
          Safe{'{Wallet}'} (v1.26.2)
        </MUILink>
      </Link>
      . GOAT Safe is an independent deployment for the GOAT Network ecosystem and is not operated or endorsed by Safe
      Global.
    </Typography>
    <Typography variant="h3" mb={2}>
      Accountability for links
    </Typography>
    <Typography mb={2}>
      Responsibility for the content of external links (to web pages of third parties) lies solely with the operators of
      the linked pages.
    </Typography>
    <Typography variant="h3" mb={2}>
      Copyright &amp; GPL-3.0 Modification Notice
    </Typography>
    <Typography mb={2}>
      Pursuant to Section 5 of the GNU General Public License v3.0, notice is hereby given that this software was
      modified in 2026 to support GOAT Network Mainnet (Chain ID: 2345), Safe v1.5.0 &amp; v1.4.1 canonical contract
      deployments, EIP-1271 dynamic contract signature merging in Smart Links, and GOAT Safe branding. On 2026-12-26
      GOAT Safe added native transaction batches, Transaction Builder JSON import and export, signed file sharing and
      checks for Safe execution results. The project source code is available at{' '}
      <Link href={REPO_URL} passHref legacyBehavior>
        <MUILink target="_blank" rel="noreferrer">
          {REPO_URL}
        </MUILink>
      </Link>{' '}
      and{' '}
      <Link href={`${REPO_URL}/blob/HEAD/LICENSE`} passHref legacyBehavior>
        <MUILink target="_blank" rel="noreferrer">
          released under GNU GPL-3.0
        </MUILink>
      </Link>
      .
    </Typography>

    <Typography variant="h1" mt={4} mb={2}>
      Licenses
    </Typography>
    <Typography variant="h3" mb={2}>
      Libraries used in GOAT Safe
    </Typography>
    <Typography mb={2}>
      All open-source libraries that this application depends on{' '}
      <Link href={`${REPO_URL}/blob/HEAD/package.json`} passHref legacyBehavior>
        <MUILink target="_blank" rel="noreferrer">
          can be viewed on GitHub
        </MUILink>
      </Link>
      . We thank Safe Global, Eternal Safe, Protofire, and the open-source community for their contributions.
    </Typography>

    <Typography variant="h1" mt={4} mb={2}>
      Security
    </Typography>
    <Typography variant="h3" mb={2}>
      Responsible disclosure
    </Typography>
    <Typography mb={2}>
      To report a security issue, please open a confidential security advisory via{' '}
      <Link href={`${REPO_URL}/security/advisories`} passHref legacyBehavior>
        <MUILink target="_blank" rel="noreferrer">
          GitHub Security Advisories
        </MUILink>
      </Link>{' '}
      or contact the GOAT Network security team.
    </Typography>

    <Typography variant="h1" mt={4} mb={2}>
      Warranty
    </Typography>
    <Typography variant="h3" mb={2}>
      GPL-3.0 No Warranty
    </Typography>
    <Typography mb={2}>
      For the developers&apos; and authors&apos; protection, the GNU General Public License v3.0 clearly explains that
      there is no warranty for this free software, to the extent permitted by applicable law.
    </Typography>
  </div>
)

const Imprint: NextPage = () => {
  return (
    <>
      <Head>
        <title>{'GOAT Safe – Imprint'}</title>
      </Head>

      <main>
        <SafeImprint />
      </main>
    </>
  )
}

export default Imprint
