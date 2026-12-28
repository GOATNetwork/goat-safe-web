import Storage from './Storage'

const session = new Storage(
  (() => {
    try {
      return typeof window !== 'undefined' ? window.sessionStorage : undefined
    } catch {
      return undefined
    }
  })(),
)

export default session
