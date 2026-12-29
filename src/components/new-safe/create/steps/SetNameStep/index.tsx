import HydratedForm from '@/components/new-safe/HydratedForm'
import {
  InputAdornment,
  Tooltip,
  SvgIcon,
  Typography,
  Box,
  Divider,
  Button,
  Grid,
  FormControl,
  FormLabel,
  RadioGroup,
  FormControlLabel,
  Radio,
} from '@mui/material'
import { Controller, FormProvider, useForm } from 'react-hook-form'
import { useMnemonicSafeName } from '@/hooks/useMnemonicName'
import InfoIcon from '@/public/images/notifications/info.svg'
import NetworkSelector from '@/components/common/NetworkSelector'
import type { StepRenderProps } from '@/components/new-safe/CardStepper/useCardStepper'
import type { NewSafeFormData } from '@/components/new-safe/create'
import useSyncSafeCreationStep from '@/components/new-safe/create/useSyncSafeCreationStep'

import css from '@/components/new-safe/create/steps/SetNameStep/styles.module.css'
import layoutCss from '@/components/new-safe/create/styles.module.css'
import useIsWrongChain from '@/hooks/useIsWrongChain'
import NetworkWarning from '@/components/new-safe/create/NetworkWarning'
import NameInput from '@/components/common/NameInput'
import { AppRoutes } from '@/config/routes'
import { DEPLOYABLE_SAFE_VERSIONS, LATEST_SAFE_VERSION, type DeployableSafeVersion } from '@/config/constants'
import MUILink from '@mui/material/Link'
import Link from 'next/link'
import { useRouter } from 'next/router'

type SetNameStepForm = {
  name: string
  safeVersion: DeployableSafeVersion
}

enum SetNameStepFields {
  name = 'name',
  safeVersion = 'safeVersion',
}

const SET_NAME_STEP_FORM_ID = 'create-safe-set-name-step-form'

function SetNameStep({
  data,
  onSubmit,
  setStep,
  setSafeName,
}: StepRenderProps<NewSafeFormData> & { setSafeName: (name: string) => void }) {
  const router = useRouter()
  const fallbackName = useMnemonicSafeName()
  const isWrongChain = useIsWrongChain()
  useSyncSafeCreationStep(setStep)

  const formMethods = useForm<SetNameStepForm>({
    mode: 'all',
    defaultValues: {
      [SetNameStepFields.name]: data.name,
      [SetNameStepFields.safeVersion]: data.safeVersion || LATEST_SAFE_VERSION,
    },
  })

  const {
    handleSubmit,
    control,
    formState: { errors, isValid },
  } = formMethods

  const onFormSubmit = (formData: Pick<NewSafeFormData, 'name' | 'safeVersion'>) => {
    const name = formData.name || fallbackName
    setSafeName(name)
    onSubmit({ ...data, ...formData, name, safeVersion: formData.safeVersion || LATEST_SAFE_VERSION })
  }

  const onCancel = () => {
    router.push(AppRoutes.welcome.index)
  }

  const isDisabled = isWrongChain || !isValid

  return (
    <FormProvider {...formMethods}>
      <HydratedForm onSubmit={handleSubmit(onFormSubmit)} id={SET_NAME_STEP_FORM_ID}>
        <Box className={layoutCss.row}>
          <Grid container spacing={1}>
            <Grid item xs={12} md={8}>
              <NameInput
                name={SetNameStepFields.name}
                label={errors?.[SetNameStepFields.name]?.message || 'Name'}
                placeholder={fallbackName}
                InputLabelProps={{ shrink: true }}
                InputProps={{
                  endAdornment: (
                    <Tooltip
                      title="This name is stored locally and will never be shared with us or any third parties."
                      arrow
                      placement="top"
                    >
                      <InputAdornment position="end">
                        <SvgIcon component={InfoIcon} inheritViewBox />
                      </InputAdornment>
                    </Tooltip>
                  ),
                }}
              />
            </Grid>
            <Grid item>
              <Box className={css.select} data-cy="create-safe-select-network">
                <NetworkSelector />
              </Box>
            </Grid>
          </Grid>

          <Box mt={3}>
            <FormControl component="fieldset" fullWidth>
              <FormLabel component="legend" sx={{ fontWeight: 700, color: 'text.primary', mb: 1 }}>
                Safe contract version
              </FormLabel>
              <Controller
                control={control}
                name={SetNameStepFields.safeVersion}
                render={({ field }) => (
                  <RadioGroup {...field} row aria-describedby="safe-version-helper">
                    {DEPLOYABLE_SAFE_VERSIONS.map((version) => (
                      <FormControlLabel
                        key={version}
                        value={version}
                        control={<Radio color="primary" />}
                        label={version === '1.5.0' ? 'Safe v1.5.0 (Latest, default)' : `Safe v${version} (Compatible)`}
                        data-testid={`safe-version-option-${version}`}
                      />
                    ))}
                  </RadioGroup>
                )}
              />
              <Typography id="safe-version-helper" variant="caption" color="text.secondary">
                Deploys canonical SafeL2 proxy contracts on GOAT Network Mainnet (Chain ID: 2345).
              </Typography>
            </FormControl>
          </Box>

          <Typography variant="body2" mt={2}>
            By continuing, you agree to have read and understood the{' '}
            <Link href={AppRoutes.imprint} passHref legacyBehavior>
              <MUILink>legal imprint</MUILink>
            </Link>
            .
          </Typography>

          {isWrongChain && <NetworkWarning />}
        </Box>
        <Divider />
        <Box className={layoutCss.row}>
          <Box display="flex" flexDirection="row" justifyContent="space-between" gap={3}>
            <Button data-testid="cancel-btn" variant="outlined" onClick={onCancel} size="small">
              Cancel
            </Button>
            <Button data-testid="next-btn" type="submit" variant="contained" size="stretched" disabled={isDisabled}>
              Next
            </Button>
          </Box>
        </Box>
      </HydratedForm>
    </FormProvider>
  )
}

export default SetNameStep
