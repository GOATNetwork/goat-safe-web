import React from 'react'
import { Provider } from 'react-redux'
import type { Store } from 'redux'

import type { RootState } from '@/store'
import { getPersistedState, persistedSlices } from '@/store'
import { LS_NAMESPACE } from '@/config/constants'

export const HYDRATE_ACTION = '@@HYDRATE'

type Props = { children: React.ReactElement | React.ReactElement[]; initialState?: RootState }

export const createStoreHydrator = (makeStore: (initialState?: Partial<RootState>) => Store<RootState>) => {
  return class HydrationWrapper extends React.Component<Props> {
    private store: ReturnType<typeof makeStore>

    constructor(props: Props) {
      super(props)

      this.store = makeStore(props.initialState)
    }

    componentDidMount() {
      this.store.dispatch({
        type: HYDRATE_ACTION,
        payload: getPersistedState(),
        meta: { fromHydration: true },
      })

      window.addEventListener('storage', this.handleStorageChange)
    }

    componentWillUnmount() {
      window.removeEventListener('storage', this.handleStorageChange)
    }

    handleStorageChange = (event: StorageEvent) => {
      const name = event.key?.slice(LS_NAMESPACE.length)
      if (event.key && (!event.key.startsWith(LS_NAMESPACE) || !persistedSlices.some((key) => key === name))) return
      this.store.dispatch({
        type: HYDRATE_ACTION,
        payload: getPersistedState(),
        meta: { fromHydration: true, changed: name ?? '*' },
      })
    }

    render() {
      return <Provider store={this.store}>{this.props.children}</Provider>
    }
  }
}
