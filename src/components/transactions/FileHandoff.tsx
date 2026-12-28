import { createContext, useEffect, useRef, type MutableRefObject, type ReactNode } from 'react'
import { useRouter } from 'next/router'
import { AppRoutes } from '@/config/routes'

export type Attachment = { name: string; text: string; problem?: string }
type Transfer = { address: string; files: Attachment[]; expires: number }
export const FileHandoff = createContext<MutableRefObject<Transfer | undefined> | null>(null)

// Keep signatures out of browser storage and the URL. Only the immediate
// transition from Welcome to the requested Safe may consume the files.
export function FileHandoffProvider({ children }: { children: ReactNode }) {
  const transfer = useRef<Transfer>()
  const { events } = useRouter()
  useEffect(() => {
    const discard = () => {
      transfer.current = undefined
    }
    const onRoute = (url: string) => {
      const target = new URL(url, window.location.origin)
      if (
        target.pathname.replace(/\/$/, '') !== AppRoutes.transactions.queue.replace(/\/$/, '') ||
        target.searchParams.get('safe')?.toLowerCase() !== 'goat:' + transfer.current?.address.toLowerCase()
      )
        discard()
    }
    events.on('routeChangeStart', onRoute)
    events.on('routeChangeError', discard)
    return () => {
      events.off('routeChangeStart', onRoute)
      events.off('routeChangeError', discard)
      discard()
    }
  }, [events])
  return <FileHandoff.Provider value={transfer}>{children}</FileHandoff.Provider>
}
