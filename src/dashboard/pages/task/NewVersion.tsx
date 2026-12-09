import { useState, type FormEvent } from 'react'
import { api, ApiError } from '../../api'
import type { Task } from '../../api'
import { errorMessage } from '../../hooks'
import { Field } from '../../ui'

export default function NewVersion({ task, onDone }: { task: Task; onDone: () => void }) {
  const [spec, setSpec] = useState(task.requirements)
  const [testSuite, setTestSuite] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string>()
  const [fields, setFields] = useState<Record<string, string>>({})

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setFormError(undefined)
    setFields({})
    try {
      await api.createVersion(task.id, { specification: spec, testSuite: testSuite.trim() ? testSuite : undefined })
      setTestSuite('')
      onDone()
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') setFields(err.fieldErrors())
      else setFormError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const unchanged = spec.trim() === task.requirements.trim() && !testSuite.trim()

  return (
    <form className="d-form" onSubmit={submit} noValidate>
      <Field label="SPECIFICATION" error={fields.specification} hint="Creates a new immutable version. Earlier versions stay on record.">
        <textarea className="d-textarea d-mono" value={spec} onChange={(e) => setSpec(e.target.value)} maxLength={20000} />
      </Field>
      <Field label="ACCEPTANCE TESTS (OPTIONAL)" error={fields.testSuite ?? fields.testSuiteHash} hint="Leave empty to keep the current tests.">
        <textarea className="d-textarea d-mono" value={testSuite} onChange={(e) => setTestSuite(e.target.value)} maxLength={100000} spellCheck={false} />
      </Field>
      {formError && <div className="d-form-error" role="alert">{formError}</div>}
      <div className="d-form-actions">
        <button className="button button-yellow" disabled={busy || !spec.trim() || unchanged}>{busy ? 'Saving…' : 'Commit new version'}</button>
      </div>
    </form>
  )
}
