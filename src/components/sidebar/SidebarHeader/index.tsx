import { addressCopy } from './addressCopy'
import { type ReactElement } from 'react'
import Typography from '@mui/material/Typography'
import IconButton from '@mui/material/IconButton'
import Skeleton from '@mui/material/Skeleton'
import Tooltip from '@mui/material/Tooltip'

import useSafeInfo from '@/hooks/useSafeInfo'
import SafeIcon from '@/components/common/SafeIcon'
import NewTxButton from '@/components/sidebar/NewTxButton'
import { useAppSelector } from '@/store'

import css from './styles.module.css'
import QrIconBold from '@/public/images/sidebar/qr-bold.svg'
import CopyIconBold from '@/public/images/sidebar/copy-bold.svg'
import LinkIconBold from '@/public/images/sidebar/link-bold.svg'

import { selectSettings } from '@/store/settingsSlice'
import { useCurrentChain } from '@/hooks/useChains'
import { getBlockExplorerLink } from '@/utils/chains'
import EthHashInfo from '@/components/common/EthHashInfo'
import QrCodeButton from '../QrCodeButton'
import { Button, SvgIcon } from '@mui/material'
import useSafeAddress from '@/hooks/useSafeAddress'
import ExplorerButton from '@/components/common/ExplorerButton'
import CopyTooltip from '@/components/common/CopyTooltip'

const SafeHeader = (): ReactElement => {
  const safeAddress = useSafeAddress()
  const { safe } = useSafeInfo()
  const { threshold, owners } = safe
  const chain = useCurrentChain()
  const settings = useAppSelector(selectSettings)

  const { primary, other } = addressCopy(safeAddress, chain?.shortName, settings.shortName)
  const primaryLabel = primary === safeAddress ? '0x address' : 'address with ' + chain?.shortName + ' prefix'
  const otherLabel = other === safeAddress ? '0x address' : chain?.shortName + ':0x…'

  const blockExplorerLink = chain ? getBlockExplorerLink(chain, safeAddress) : undefined

  return (
    <div className={css.container}>
      <div className={css.info}>
        <div data-testid="safe-header-info" className={css.safe}>
          <div>
            {safeAddress ? (
              <SafeIcon address={safeAddress} threshold={threshold} owners={owners?.length} />
            ) : (
              <Skeleton variant="circular" width={40} height={40} />
            )}
          </div>

          <div className={css.address}>
            {safeAddress ? (
              <>
                {settings.shortName.show && chain && (
                  <Typography variant="caption" color="text.secondary" display="block">
                    {chain.shortName}
                  </Typography>
                )}
                <EthHashInfo address={safeAddress} shortAddress showAvatar={false} showPrefix={false} />
              </>
            ) : (
              <Typography variant="body2">
                <Skeleton variant="text" width={86} />
                <Skeleton variant="text" width={120} />
              </Typography>
            )}
          </div>
        </div>

        <div className={css.iconButtons}>
          <QrCodeButton>
            <Tooltip title="Open QR code" placement="top">
              <IconButton className={css.iconButton}>
                <SvgIcon component={QrIconBold} inheritViewBox color="primary" fontSize="small" />
              </IconButton>
            </Tooltip>
          </QrCodeButton>

          <CopyTooltip
            key={primary}
            text={primary}
            initialToolTipText={'Copy ' + primaryLabel}
            copiedText={'Copied ' + primaryLabel}
          >
            <IconButton aria-label={'Copy ' + primaryLabel} className={css.iconButton} disabled={!safeAddress}>
              <SvgIcon component={CopyIconBold} inheritViewBox color="primary" fontSize="small" />
            </IconButton>
          </CopyTooltip>

          <ExplorerButton {...blockExplorerLink} className={css.iconButton} icon={LinkIconBold} />
          {safeAddress && chain && (
            <CopyTooltip
              key={'alt' + other}
              text={other}
              initialToolTipText={'Copy ' + otherLabel + ' once'}
              copiedText={'Copied ' + otherLabel}
            >
              <Button size="small" sx={{ minWidth: 0, px: 0.25, fontSize: 11, lineHeight: 1.25 }}>
                Copy {otherLabel}
              </Button>
            </CopyTooltip>
          )}
        </div>
      </div>

      <NewTxButton />
    </div>
  )
}

export default SafeHeader
