import { useEffect } from 'react'
import { useCurrentChain } from '@/hooks/useChains'
import useWallet from '@/hooks/wallets/useWallet'
import {
  createMultiWeb3ReadOnly,
  createWeb3,
  createWeb3ReadOnly,
  setMultiWeb3ReadOnly,
  setWeb3,
  setWeb3ReadOnly,
  useWeb3,
} from '@/hooks/wallets/web3'
import { useAppDispatch, useAppSelector } from '@/store'
import { selectRpc, setRpc } from '@/store/settingsSlice'
import { useRouter } from 'next/router'
import { AppRoutes } from '@/config/routes'
import { closeByGroupKey, showNotification } from '@/store/notificationsSlice'
import { MulticallWrapper } from 'ethers-multicall-provider'

const RPC_URL_ERROR_KEY = 'rpc-url-error'
const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11'
const NO_AUTHENTICATION = 'NO_AUTHENTICATION'

const getDefaultChainRpcUrl = (chain?: ReturnType<typeof useCurrentChain>): string | undefined => {
  if (!chain) return undefined
  if (chain.rpcUri?.authentication === NO_AUTHENTICATION && chain.rpcUri.value) {
    return chain.rpcUri.value
  }
  if (chain.publicRpcUri?.authentication === NO_AUTHENTICATION && chain.publicRpcUri.value) {
    return chain.publicRpcUri.value
  }
  return undefined
}

export const useInitWeb3 = () => {
  const dispatch = useAppDispatch()
  const router = useRouter()
  const chain = useCurrentChain()
  const chainId = chain?.chainId
  const wallet = useWallet()
  const customRpc = useAppSelector(selectRpc)
  const customRpcUrl = chain ? customRpc?.[chain.chainId] : undefined
  const defaultRpcUrl = getDefaultChainRpcUrl(chain)
  const effectiveRpcUrl = customRpcUrl || defaultRpcUrl
  const web3 = useWeb3()

  useEffect(() => {
    if (!chainId || (!effectiveRpcUrl && !wallet && !web3)) {
      setWeb3(undefined)
      setWeb3ReadOnly(undefined)
      setMultiWeb3ReadOnly(undefined)
      return
    }
    if (!effectiveRpcUrl && !wallet) {
      setWeb3(undefined)
      setWeb3ReadOnly(undefined)
      setMultiWeb3ReadOnly(undefined)
      return
    }

    if (!wallet || wallet.chainId !== chainId) {
      setWeb3(undefined)
    }

    if (wallet && wallet.chainId !== chainId) {
      if (!effectiveRpcUrl) {
        setWeb3ReadOnly(undefined)
        setMultiWeb3ReadOnly(undefined)
      }
      dispatch(
        showNotification({
          message: `Your wallet seems to be connected to the wrong network. You must change your wallet network to ${
            chain?.chainName ?? 'the same network'
          }.`,
          groupKey: RPC_URL_ERROR_KEY,
          variant: 'error',
        }),
      )
    } else if (wallet && wallet.chainId === chainId) {
      // If wallet is connected and on the correct network, use its provider
      const internalWeb3 = createWeb3(wallet.provider)
      setWeb3(internalWeb3)
      dispatch(closeByGroupKey({ groupKey: RPC_URL_ERROR_KEY }))
      if (internalWeb3 && !effectiveRpcUrl) {
        setWeb3ReadOnly(internalWeb3)
        setMultiWeb3ReadOnly(MulticallWrapper.wrap(internalWeb3, 50))
        return
      }
    }

    if (effectiveRpcUrl) {
      let current = true
      const web3ReadOnly = createWeb3ReadOnly(effectiveRpcUrl)

      web3ReadOnly._networkPromise
        .then((network) => {
          if (!current) return
          setWeb3ReadOnly(web3ReadOnly)
          dispatch(closeByGroupKey({ groupKey: RPC_URL_ERROR_KEY }))

          const multiWeb3ReadOnly = createMultiWeb3ReadOnly(effectiveRpcUrl, network)
          // Balance reads can start before the deployment check resolves, especially on reconnect.
          multiWeb3ReadOnly.isMulticallEnabled = false
          void web3ReadOnly
            .getCode(MULTICALL3_ADDRESS)
            .then((code) => {
              if (current && code !== '0x') multiWeb3ReadOnly.isMulticallEnabled = true
            })
            .catch(() => undefined)
          setMultiWeb3ReadOnly(multiWeb3ReadOnly)
        })
        .catch((error) => {
          if (!current) return
          if (customRpcUrl) {
            dispatch(
              setRpc({
                chainId,
              }),
            )
          }
          dispatch(
            showNotification({
              message: `Cannot connect to the provided RPC URL for  ${
                chain?.chainName ?? 'this'
              } network, please provide a new one.`,
              groupKey: RPC_URL_ERROR_KEY,
              variant: 'error',
              detailedMessage: error.message,
            }),
          )
          if (customRpcUrl) {
            router.push({ pathname: AppRoutes.welcome.index, query: { chain: chain.shortName } })
          }
        })

      return () => {
        current = false
      }
    }

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customRpcUrl, effectiveRpcUrl, chain, wallet, chainId, router, dispatch])
}
