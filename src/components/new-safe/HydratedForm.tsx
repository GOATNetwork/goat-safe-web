import { useState, useEffect, type ComponentProps } from 'react'

// The exported page is visible before React Hook Form registers the fields.
// Native fieldset disabling protects both mouse and keyboard input until mount.
export default function HydratedForm({ children, ...props }: ComponentProps<'form'>) {
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  return (
    <form {...props} aria-busy={!ready}>
      <fieldset disabled={!ready} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        {children}
      </fieldset>
    </form>
  )
}
