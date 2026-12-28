import { DialogContent, Alert, AlertTitle, DialogActions, Button, Box, SvgIcon } from '@mui/material'
import type { ReactElement, Dispatch, SetStateAction } from 'react'

import ModalDialog from '@/components/common/ModalDialog'
import { useState } from 'react'
import { getWeb3ReadOnly } from '@/hooks/wallets/web3'
import { verifyBackup } from '@/services/tx/backup'
import { useAppDispatch } from '@/store'
import { addedSafesSlice } from '@/store/addedSafesSlice'
import { addressBookSlice } from '@/store/addressBookSlice'
import { safeAppsSlice } from '@/store/safeAppsSlice'
import { settingsSlice } from '@/store/settingsSlice'
import { FileListCard } from '@/components/settings/DataManagement/FileListCard'
import { useGlobalImportJsonParser } from '@/components/settings/DataManagement/useGlobalImportFileParser'
import FileIcon from '@/public/images/settings/data/file.svg'
import { ImportFileUpload } from '@/components/settings/DataManagement/ImportFileUpload'
import { showNotification } from '@/store/notificationsSlice'

import css from './styles.module.css'
import { customTokensSlice } from '@/store/customTokensSlice'
import { setCustomChains } from '@/store/customChainsSlice'
import { addedTxsSlice } from '@/store/addedTxsSlice'

export const ImportDialog = ({
  onClose,
  fileName = '',
  setFileName,
  jsonData = '',
  setJsonData,
}: {
  onClose?: () => void
  fileName: string | undefined
  setFileName: Dispatch<SetStateAction<string | undefined>>
  jsonData: string | undefined
  setJsonData: Dispatch<SetStateAction<string | undefined>>
}): ReactElement => {
  const dispatch = useAppDispatch()
  const {
    addedSafes,
    addedSafesCount,
    addressBook,
    addressBookEntriesCount,
    customTokens,
    addedTxs,
    settings,
    safeApps,
    customChains,
    error,
  } = useGlobalImportJsonParser(jsonData)

  const isDisabled =
    (!addedSafes && !addressBook && !customTokens && !addedTxs && !settings && !safeApps && !customChains) || !!error

  const handleClose = () => {
    setFileName(undefined)
    setJsonData(undefined)
    onClose?.()
  }

  const [checking, setChecking] = useState(false)
  const [failure, setFailure] = useState('')
  const handleImport = async () => {
    if (checking) return
    let hasIsolated = false
    if (addedTxs) {
      setChecking(true)
      try {
        const previous = dispatch((_, get) => get().addedTxs)
        const checked = await verifyBackup(getWeb3ReadOnly(), addedTxs, previous)
        hasIsolated = Object.values(checked).some((safes) =>
          Object.values(safes).some((queue) => Object.values(queue).some((record) => !!record.isolated?.length)),
        )
        dispatch((save, get) => {
          if (get().addedTxs !== previous) throw new Error('Queue changed. Review the backup again.')
          save(addedTxsSlice.actions.setAddedTxs(checked))
        })
      } catch (e) {
        setFailure((e as Error).message)
        return
      } finally {
        setChecking(false)
      }
    }
    if (addressBook) {
      dispatch(addressBookSlice.actions.setAddressBook(addressBook))
    }

    if (addedSafes) {
      dispatch(addedSafesSlice.actions.setAddedSafes(addedSafes))
    }

    if (customTokens) {
      dispatch(customTokensSlice.actions.setCustomTokens(customTokens))
    }

    if (settings) {
      dispatch(settingsSlice.actions.setSettings(settings))
    }

    if (safeApps) {
      dispatch(safeAppsSlice.actions.setSafeApps(safeApps))
    }

    if (customChains) {
      dispatch(setCustomChains(customChains))
    }

    dispatch(
      showNotification({
        variant: hasIsolated ? 'warning' : 'success',
        groupKey: 'global-import-success',
        message: hasIsolated
          ? 'Data imported. Some signatures were kept separately. Review the affected transactions in Queue.'
          : 'Successfully imported data',
      }),
    )

    handleClose()
  }

  return (
    <ModalDialog
      open
      onClose={() => {
        if (!checking) handleClose()
      }}
      dialogTitle="Data import"
      hideChainIndicator
    >
      <DialogContent>
        {failure && <Alert severity="error">Import blocked. {failure}</Alert>}
        {checking && <Alert severity="info">Verifying Safe queue signatures…</Alert>}
        {!jsonData || !fileName ? (
          <Box mt={2}>
            <ImportFileUpload setFileName={setFileName} setJsonData={setJsonData} />
          </Box>
        ) : (
          <>
            <FileListCard
              avatar={
                <Box sx={{ borderRadius: ({ shape }) => `${shape.borderRadius}px` }}>
                  <SvgIcon
                    component={FileIcon}
                    inheritViewBox
                    fontSize="small"
                    sx={{ fill: 'none', display: 'block' }}
                  />
                </Box>
              }
              title={<b>{fileName}</b>}
              className={css.header}
              addedSafes={addedSafes}
              addressBook={addressBook}
              customTokens={customTokens}
              addedTxs={addedTxs}
              settings={settings}
              customChains={customChains}
              safeApps={safeApps}
              error={error}
              showPreview
            />
            {!isDisabled && (
              <Alert severity="warning">
                <AlertTitle sx={{ fontWeight: 700 }}>Overwrite your current data?</AlertTitle>
                Queue signatures will be verified and merged. Other imported sections will overwrite your current data.
              </Alert>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button disabled={checking} onClick={handleClose}>
          Cancel
        </Button>
        <Button onClick={handleImport} variant="contained" disableElevation disabled={isDisabled || checking}>
          Import
        </Button>
      </DialogActions>
    </ModalDialog>
  )
}
