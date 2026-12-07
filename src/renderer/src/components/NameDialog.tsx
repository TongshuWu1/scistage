import { useState } from 'react'
import { Button, Dialog, Field } from '../ui'

/** A small dialog that asks for one line of text. `allowEmpty` lets the text be cleared (a description, say). */
export function NameDialog({ title, label, initial, action, allowEmpty, placeholder, onSubmit, onClose }: { title: string; label: string; initial: string; action: string; allowEmpty?: boolean; placeholder?: string; onSubmit: (name: string) => void; onClose: () => void }): React.JSX.Element {
  const [name, setName] = useState(initial)
  const ok = allowEmpty || name.trim() !== ''
  return (
    <Dialog
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ok} onClick={() => onSubmit(name.trim())}>
            {action}
          </Button>
        </>
      }
    >
      <Field
        aria-label={label}
        autoFocus
        value={name}
        maxLength={allowEmpty ? 500 : 80}
        placeholder={placeholder}
        spellCheck={false}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && ok) onSubmit(name.trim())
        }}
      />
    </Dialog>
  )
}
