import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, ApiError } from '../api'
import { errorMessage } from '../hooks'
import { Field, PageHead, Panel } from '../ui'

const EXAMPLE_TESTS = `import test from 'node:test'
import assert from 'node:assert/strict'
import { add } from '../index.js'

test('adds two numbers', () => {
  assert.equal(add(1, 2), 3)
})`

export default function CreateTask() {
  const navigate = useNavigate()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [requirements, setRequirements] = useState('')
  const [testSuite, setTestSuite] = useState('')
  const [deadline, setDeadline] = useState('')
  const [publish, setPublish] = useState(false)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string>()
  const [fields, setFields] = useState<Record<string, string>>({})

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setFormError(undefined)
    setFields({})
    try {
      const task = await api.createTask({
        title,
        description,
        requirements,
        testSuite: testSuite.trim() ? testSuite : undefined,
        deadline: deadline ? new Date(deadline).toISOString() : undefined,
      })
      if (publish) {
        try {
          await api.updateTask(task.id, { status: 'OPEN' })
        } catch {
          // The task exists as a draft; it can be published from its page.
        }
      }
      navigate(`/dashboard/tasks/${task.id}`)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_ERROR') {
        setFields(err.fieldErrors())
        setFormError('Please fix the highlighted fields.')
      } else setFormError(errorMessage(err))
      setBusy(false)
    }
  }

  const ready = title.trim() && description.trim() && requirements.trim()

  return (
    <>
      <PageHead index="02 / NEW TASK" title="Create" accent="task." />
      <div className="d-grid-2">
        <Panel title="TASK DEFINITION">
          <form className="d-form" onSubmit={submit} noValidate>
            <Field label="TITLE" error={fields.title}>
              <input className="d-input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required placeholder="e.g. Implement a rate limiter" />
            </Field>
            <Field label="DESCRIPTION" error={fields.description}>
              <textarea className="d-textarea" style={{ minHeight: 96 }} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={5000} required />
            </Field>
            <Field label="REQUIREMENTS" error={fields.requirements} hint="The acceptance specification. It is hashed with SHA-256 and committed as version 1. Changing it later creates a new version.">
              <textarea className="d-textarea d-mono" value={requirements} onChange={(e) => setRequirements(e.target.value)} maxLength={20000} required />
            </Field>
            <Field label="ACCEPTANCE TESTS (OPTIONAL)" error={fields.testSuite ?? fields.testSuiteHash} hint="One JavaScript test file, run with node --test against the submitted code. Its SHA-256 is committed with the task and only you can read it. Without tests a submission cannot be verified. Import the submission with relative paths such as ../index.js.">
              <textarea className="d-textarea d-mono" value={testSuite} onChange={(e) => setTestSuite(e.target.value)} maxLength={100000} spellCheck={false} placeholder={EXAMPLE_TESTS} />
            </Field>
            <Field label="DEADLINE (OPTIONAL)" error={fields.deadline}>
              <input className="d-input" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            </Field>
            <label className="d-check">
              <input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} />
              <span>Open for submissions immediately. Otherwise the task stays a draft until you publish it.</span>
            </label>
            {formError && <div className="d-form-error" role="alert">{formError}</div>}
            <div className="d-form-actions">
              <button className="button button-yellow" disabled={busy || !ready}>{busy ? 'Creating…' : 'Create task'}</button>
              <button type="button" className="button button-outline" onClick={() => navigate('/dashboard/tasks')}>Cancel</button>
            </div>
          </form>
        </Panel>
        <Panel title="BEFORE YOU PUBLISH">
          <div className="d-stack">
            <p className="d-hint" style={{ margin: 0 }}>Requirements are committed by hash, so agents and evaluators can prove what the rules were at submission time.</p>
            <p className="d-hint" style={{ margin: 0 }}>Keep checks deterministic and free of secrets or network access. A passing result shows only that the committed checks passed. It does not prove the software is fully correct.</p>
            <p className="d-hint" style={{ margin: 0 }}>Task owners are not authenticated yet. Authorization is planned for a later milestone.</p>
          </div>
        </Panel>
      </div>
    </>
  )
}
