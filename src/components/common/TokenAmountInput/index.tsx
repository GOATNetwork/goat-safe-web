import { safeFormatUnits } from '@/utils/formatters'
import { Button, Divider, FormControl, InputLabel, MenuItem, TextField } from '@mui/material'
import { type SafeBalanceResponse } from '@safe-global/safe-gateway-typescript-sdk'
import css from './styles.module.css'
import NumberField from '@/components/common/NumberField'
import { validateLimitedAmount } from '@/utils/validation'
import { AutocompleteItem } from '@/components/tx-flow/flows/TokenTransfer/CreateTokenTransfer'
import { useFormContext } from 'react-hook-form'
import { type BigNumber } from '@ethersproject/bignumber'
import classNames from 'classnames'
import { useCallback, useEffect, useRef } from 'react'

export enum TokenAmountFields {
  tokenAddress = 'tokenAddress',
  amount = 'amount',
}

const TokenAmountInput = ({
  balances,
  selectedToken,
  maxAmount,
  validate,
}: {
  balances: SafeBalanceResponse['items']
  selectedToken: SafeBalanceResponse['items'][number] | undefined
  maxAmount?: BigNumber
  validate?: (value: string) => string | undefined
}) => {
  const {
    formState: { errors },
    register,
    getValues,
    resetField,
    watch,
    setValue,
  } = useFormContext<{
    [TokenAmountFields.tokenAddress]: string
    [TokenAmountFields.amount]: string
    tokenDecimals?: number
  }>()

  const tokenAddress = watch(TokenAmountFields.tokenAddress)
  // A refresh in another tab can change the precision without a select event.
  const decimals = selectedToken?.tokenInfo.decimals
  const previous = useRef({ tokenAddress, decimals: getValues('tokenDecimals') ?? decimals })
  useEffect(() => {
    const last = previous.current
    if (last.tokenAddress === tokenAddress && last.decimals !== undefined && last.decimals !== decimals) {
      resetField(TokenAmountFields.amount, { defaultValue: '' })
    }
    previous.current = { tokenAddress, decimals }
  }, [tokenAddress, decimals, resetField])

  const isAmountError = !!errors[TokenAmountFields.tokenAddress] || !!errors[TokenAmountFields.amount]

  const validateAmount = useCallback(
    (value: string) => {
      return validateLimitedAmount(value, decimals, maxAmount?.toString())
    },
    [maxAmount, decimals],
  )

  const onMaxAmountClick = useCallback(() => {
    if (!selectedToken || !maxAmount) return

    setValue(TokenAmountFields.amount, safeFormatUnits(maxAmount.toString(), selectedToken.tokenInfo.decimals), {
      shouldValidate: true,
    })
  }, [maxAmount, selectedToken, setValue])

  return (
    <FormControl className={classNames(css.outline, { [css.error]: isAmountError })} fullWidth>
      <InputLabel shrink required className={css.label}>
        {errors[TokenAmountFields.tokenAddress]?.message || errors[TokenAmountFields.amount]?.message || 'Amount'}
      </InputLabel>
      <div className={css.inputs}>
        <NumberField
          variant="standard"
          InputProps={{
            disableUnderline: true,
            endAdornment: maxAmount && (
              <Button className={css.max} onClick={onMaxAmountClick}>
                Max
              </Button>
            ),
          }}
          className={css.amount}
          required
          placeholder="0"
          {...register(TokenAmountFields.amount, {
            required: true,
            validate: validate ?? validateAmount,
          })}
        />
        <Divider orientation="vertical" flexItem />
        <TextField
          select
          variant="standard"
          InputProps={{
            disableUnderline: true,
          }}
          className={css.select}
          {...register(TokenAmountFields.tokenAddress, {
            required: true,
            onChange: () => {
              resetField(TokenAmountFields.amount, { defaultValue: '' })
            },
          })}
          value={tokenAddress}
          required
        >
          {balances.map((item) => (
            <MenuItem key={item.tokenInfo.address} value={item.tokenInfo.address}>
              <AutocompleteItem {...item} />
            </MenuItem>
          ))}
        </TextField>
      </div>
    </FormControl>
  )
}

export default TokenAmountInput
