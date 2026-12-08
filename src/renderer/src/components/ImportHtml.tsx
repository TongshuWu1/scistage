/**
 * The HTML import dialog (spec I2, look: design/look-mockups/html-import-i2.html). One modal in three
 * stages: what was found and the design size, the import's named steps as it runs, and the report.
 * Everything on disk is done by the main process; the page only holds a job id.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, ChevronRight, Info } from 'lucide-react'
import { DESIGN_SIZES, IMPORT_STEPS, IMPORT_STEP_NAMES, importFraction, importSecondsFor, type ImportEvent, type ImportStep, type ImportSummary } from '@core/htmlCapture'
import type { ImportPicked, ImportProbe } from '../env'
import { Button, Icon, RadioGroup, useModalFocus } from '../ui'
import './import-html.css'

type Phase = 'look' | 'choose' | 'running' | 'canceling' | 'report' | 'failed'
type StepState = { state: 'wait' | 'now' | 'done'; note?: string; since?: number }
type Size = { width: number; height: number }

const RECOMMENDED = 1600

const kb = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)
const about = (s: number): string => (s < 45 ? `about ${Math.max(5, Math.round(s / 5) * 5)} s` : s < 90 ? 'about a minute' : `about ${Math.round(s / 60)} minutes`)
const left = (s: number): string => (s < 60 ? `About ${Math.max(1, Math.round(s / 5) * 5)} s left` : `About ${Math.round(s / 60)} min left`)
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export function ImportHtml({ job, onClose }: { job: ImportPicked; onClose: () => void }): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>('look')
  const [probe, setProbe] = useState<Extract<ImportProbe, { ok: true }> | null>(null)
  const [error, setError] = useState('')
  const [size, setSize] = useState<Size | null>(null)
  const [steps, setSteps] = useState<Record<ImportStep, StepState>>(() => Object.fromEntries(IMPORT_STEPS.map((s) => [s, { state: 'wait' }])) as Record<ImportStep, StepState>)
  const [count, setCount] = useState<{ step: ImportStep; done: number; total: number } | null>(null)
  const [thumbs, setThumbs] = useState<string[]>([])
  const [summary, setSummary] = useState<ImportSummary | null>(null)
  const [now, setNow] = useState(Date.now())
  const startedAt = useRef(0)
  const alive = useRef(true)
  const box = useRef<HTMLDivElement>(null)

  // ---- the quick look, as soon as the dialog opens ----
  useEffect(() => {
    alive.current = true
    void window.scistage.importProbe(job.id).then((r) => {
      if (!alive.current) return
      if (!r.ok) {
        setError(r.error)
        setPhase('failed')
        return
      }
      setProbe(r)
      setSize(r.responsive ? (DESIGN_SIZES.find((d) => d.width === RECOMMENDED) ?? r.size) : r.size)
      setPhase('choose')
    })
    return () => {
      alive.current = false
    }
  }, [job.id])

  // ---- what the import says as it goes ----
  useEffect(
    () =>
      window.scistage.onImportEvent((id, ev: ImportEvent) => {
        if (id !== job.id) return
        if (ev.kind === 'step') {
          setSteps((s) => ({ ...s, [ev.step]: ev.state === 'start' ? { state: 'now', since: Date.now() } : { state: 'done', note: ev.note } }))
          if (ev.state === 'start') setCount(null)
        } else if (ev.kind === 'count') setCount({ step: ev.step, done: ev.done, total: ev.total })
        else if (ev.kind === 'thumb') setThumbs((t) => {
          const next = t.slice()
          next[ev.index] = ev.png
          return next
        })
      }),
    [job.id]
  )

  useEffect(() => {
    if (phase !== 'running' && phase !== 'canceling') return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [phase])

  useEffect(() => {
    box.current?.querySelector<HTMLElement>('.imp-foot button:last-child')?.focus()
  }, [phase])
  // Keyboard inside while it is open, Tab goes round inside, and back to where it was after (UI audit K1).
  const keys = useModalFocus(box)

  const start = (): void => {
    startedAt.current = Date.now()
    setNow(Date.now())
    setPhase('running')
    void window.scistage.importStart(job.id, size).then((r) => {
      if (!alive.current) return
      if (r.ok) {
        setSummary(r.summary)
        setPhase('report')
      } else if (r.canceled) {
        void window.scistage.importClose(job.id)
        onClose()
      } else {
        setError(r.error)
        setPhase('failed')
      }
    })
  }
  const close = (): void => {
    void window.scistage.importClose(job.id)
    onClose()
  }
  const cancel = (): void => {
    if (phase === 'running') {
      setPhase('canceling')
      void window.scistage.importCancel(job.id)
    } else close()
  }

  const onKey = (e: React.KeyboardEvent): void => {
    e.stopPropagation()
    keys(e)
    if (e.key !== 'Escape') return
    if (phase === 'running' || phase === 'canceling') return
    close()
  }

  const title = probe?.title || job.name
  return createPortal(
    <div className="ui-scrim">
      <div ref={box} className={`imp ${phase === 'report' ? 'imp-wide' : ''}`} role="dialog" aria-modal="true" aria-label="Import HTML" tabIndex={-1} onKeyDown={onKey}>
        {phase === 'look' || phase === 'choose' ? (
          <Choose job={job} probe={probe} size={size} onSize={setSize} onCancel={close} onImport={start} />
        ) : phase === 'running' || phase === 'canceling' ? (
          <Running title={title} probe={probe} size={size} steps={steps} count={count} thumbs={thumbs} now={now} startedAt={startedAt.current} canceling={phase === 'canceling'} onCancel={cancel} />
        ) : phase === 'report' && summary ? (
          <Report summary={summary} onReport={() => void window.scistage.importOpenReport(job.id)} onEdit={() => (void window.scistage.importEdit(job.id), onClose())} />
        ) : (
          <>
            <Head icon="HTML" title={`“${job.name}” could not be imported`} sub="Your original file was not changed, and nothing was added to the library." />
            <div className="imp-body">
              <p className="imp-error">{error}</p>
            </div>
            <div className="imp-foot">
              <span className="imp-grow" />
              <Button variant="primary" onClick={close}>
                Close
              </Button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  )
}

function Head({ icon, title, sub, done }: { icon: string; title: string; sub: string; done?: boolean }): React.JSX.Element {
  return (
    <div className="imp-head">
      <span className={`imp-file ${done ? 'done' : ''}`} aria-hidden="true">
        {done ? <Icon of={Check} /> : icon}
      </span>
      <div>
        <h2 className="imp-title">{title}</h2>
        <p className="imp-sub">{sub}</p>
      </div>
    </div>
  )
}

// ---- 1. what was found, and the design size ----------------------------------------------------

function Choose({ job, probe, size, onSize, onCancel, onImport }: { job: ImportPicked; probe: Extract<ImportProbe, { ok: true }> | null; size: Size | null; onSize: (s: Size) => void; onCancel: () => void; onImport: () => void }): React.JSX.Element {
  return (
    <>
      <Head icon="HTML" title={`Import “${job.name}”`} sub={`${job.folder} · ${kb(job.bytes)} · the file is never changed`} />
      <div className="imp-body">
        <div className="imp-label">Found</div>
        {!probe ? (
          <div className="imp-looking" role="status">
            <span className="imp-spin" aria-hidden="true" />
            Looking at the deck…
          </div>
        ) : (
          <>
            <div className="imp-pills">
              <span className="imp-pill">
                <span className="imp-dot" />
                <b>{plural(probe.slides, 'slide')}</b> · {probe.how}
              </span>
              {probe.clicks && (
                <span className="imp-pill">
                  <span className="imp-dot" />
                  Clicks inside slides
                </span>
              )}
              {probe.pressable && !probe.clicks && (
                <span className="imp-pill">
                  <span className="imp-dot" />
                  Things that open or change when clicked
                </span>
              )}
              {probe.canvases > 0 && (
                <span className="imp-pill">
                  <span className="imp-dot" />
                  {plural(probe.canvases, 'live demo')} (canvas)
                </span>
              )}
              {probe.videos > 0 && (
                <span className="imp-pill">
                  <span className="imp-dot" />
                  {plural(probe.videos, 'video')}
                </span>
              )}
              {probe.responsive ? (
                <span className="imp-pill">
                  <span className="imp-dot warn" />
                  Fills the window: pick a size
                </span>
              ) : (
                <span className="imp-pill">
                  <span className="imp-dot" />
                  Its own size: {probe.size.width} × {probe.size.height}
                </span>
              )}
            </div>
            {probe.responsive && probe.previews.length > 0 && (
              <>
                <div className="imp-label">Design size</div>
                <RadioGroup className="imp-sizes" label="Design size">
                  {probe.previews.map((p) => {
                    const on = size?.width === p.width && size.height === p.height
                    const label = DESIGN_SIZES.find((d) => d.width === p.width)?.label ?? ''
                    return (
                      <button key={p.width} type="button" role="radio" aria-checked={on} className={`imp-size ${on ? 'on' : ''}`} onClick={() => onSize({ width: p.width, height: p.height })}>
                        <span className="imp-preview">
                          <img src={p.png} alt="" draggable={false} />
                          {p.overflow > 0 && <span className="imp-over" />}
                        </span>
                        <span className="imp-size-line">
                          <span>
                            {p.width} × {p.height}
                          </span>
                          {p.overflow > 0 ? <span className="warn">{plural(p.overflow, 'slide')} overflow</span> : <span>{p.width === RECOMMENDED ? `${label} · recommended` : label}</span>}
                        </span>
                      </button>
                    )
                  })}
                </RadioGroup>
              </>
            )}
            <div className="imp-note">
              <Icon of={Info} />
              <span>The deck's own scripts run once, in a closed window with no access to your files, so content made by code is seen. Pictures, fonts and scripts are copied in, so the result works offline.</span>
            </div>
          </>
        )}
      </div>
      <div className="imp-foot">
        <span className="imp-grow">{probe ? `Takes ${about(importSecondsFor(probe.slides))} for ${plural(probe.slides, 'slide')}.` : ''}</span>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!probe} onClick={onImport}>
          Import
        </Button>
      </div>
    </>
  )
}

// ---- 2. the import as it runs -----------------------------------------------------------------

function Running(p: { title: string; probe: Extract<ImportProbe, { ok: true }> | null; size: Size | null; steps: Record<ImportStep, StepState>; count: { step: ImportStep; done: number; total: number } | null; thumbs: string[]; now: number; startedAt: number; canceling: boolean; onCancel: () => void }): React.JSX.Element {
  const total = p.probe?.slides ?? 0
  const current = IMPORT_STEPS.find((s) => p.steps[s].state === 'now') ?? null
  const doneSet = useMemo(() => new Set(IMPORT_STEPS.filter((s) => p.steps[s].state === 'done')), [p.steps])
  const fraction = importFraction(doneSet, current, p.count && p.count.step === current ? p.count : null)
  const elapsed = (p.now - p.startedAt) / 1000
  const remaining = fraction > 0.08 ? elapsed / fraction - elapsed : null
  // Two rows of eight slides, around the slide being captured.
  const at = p.count?.step === 'capture' ? p.count.done : p.thumbs.length
  const first = total <= 16 ? 0 : Math.max(0, Math.min(Math.floor(at / 8) * 8 - 8, Math.ceil(total / 8) * 8 - 16))
  const slots = Array.from({ length: Math.min(16, Math.max(total, 8)) }, (_, k) => first + k)
  const sizeLine = p.size ? `${p.size.width} × ${p.size.height}${p.probe?.responsive ? '' : " (the deck's own size)"}` : ''
  return (
    <>
      <Head icon="HTML" title={`Importing “${p.title}”`} sub={`${plural(total, 'slide')} at ${sizeLine}`} />
      <div className="imp-body">
        <ol className="imp-steps">
          {IMPORT_STEPS.map((s) => {
            const st = p.steps[s]
            const name = s === 'capture' && st.state === 'now' && p.count?.step === 'capture' ? `${IMPORT_STEP_NAMES[s]} — slide ${Math.min(p.count.total, p.count.done + 1)} of ${p.count.total}` : IMPORT_STEP_NAMES[s]
            const right = st.state === 'done' ? st.note : st.state === 'now' && st.since ? `${((p.now - st.since) / 1000).toFixed(1)} s` : ''
            return (
              <li key={s} className={`imp-step ${st.state}`} data-step={s}>
                <span className="imp-mark" aria-hidden="true">
                  {st.state === 'done' && <Icon of={Check} size={12} />}
                </span>
                <span>{name}</span>
                <span className="imp-right">{right}</span>
              </li>
            )
          })}
        </ol>
        <div className="imp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
          <i style={{ width: `${Math.round(fraction * 100)}%` }} />
        </div>
        <div className="imp-bar-line">
          <span>{p.canceling ? 'Canceling…' : remaining !== null ? left(remaining) : 'Starting…'}</span>
          <span>{Math.round(fraction * 100)}%</span>
        </div>
        <div className="imp-strip">
          {slots.map((k) =>
            k < total ? (
              <span key={k} className={`imp-thumb ${p.thumbs[k] ? '' : 'wait'} ${k === at && p.steps.capture.state === 'now' ? 'cur' : ''}`}>
                {p.thumbs[k] && <img src={p.thumbs[k]} alt={`Slide ${k + 1}`} draggable={false} />}
              </span>
            ) : (
              <span key={k} className="imp-thumb none" />
            )
          )}
        </div>
      </div>
      <div className="imp-foot">
        <span className="imp-grow">Your original file is not touched. Cancel leaves nothing behind.</span>
        <Button variant="outline" disabled={p.canceling} onClick={p.onCancel}>
          Cancel import
        </Button>
      </div>
    </>
  )
}

// ---- 3. the report ------------------------------------------------------------------------------

function Section({ title, count, open: startOpen = false, children }: { title: string; count: string; open?: boolean; children: React.ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(startOpen)
  return (
    <section className={`imp-sec ${open ? 'open' : ''}`}>
      <button type="button" className="imp-sec-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon of={open ? ChevronDown : ChevronRight} size={14} />
        <span>{title}</span>
        <span className="imp-sec-count">{count}</span>
      </button>
      {open && <div className="imp-sec-body">{children}</div>}
    </section>
  )
}

function Report({ summary: s, onReport, onEdit }: { summary: ImportSummary; onReport: () => void; onEdit: () => void }): React.JSX.Element {
  const share = s.editable + s.keptAsHtml > 0 ? s.editable / (s.editable + s.keptAsHtml) : 0
  return (
    <>
      <Head icon="" done title={`Imported ${plural(s.slides, 'slide')} from “${s.title || 'the deck'}”`} sub={`${s.seconds} s · saved in ${s.folder} · the original file was not changed`} />
      <div className="imp-body imp-report">
        <div className="imp-kpis">
          <div className="imp-kpi">
            {s.roundTrip?.unchanged ? (
              <>
                <div className="imp-kpi-v">{s.slides}</div>
                <div className="imp-kpi-k">{s.slides === 1 ? 'slide, as exported' : 'slides, as exported'}</div>
                <div className="imp-kpi-s">read from SciStage’s own copy in the page</div>
              </>
            ) : (
              <>
                <div className="imp-kpi-v">{s.same === null ? '—' : `${s.same} / ${s.checked}`}</div>
                <div className="imp-kpi-k">{s.checked === 1 ? 'slide looks the same' : 'slides look the same'}</div>
                <div className="imp-kpi-s">{s.same === null ? 'could not be checked' : s.different.length > 0 ? `${s.different.length} ${s.different.length === 1 ? 'needs' : 'need'} a look (below)` : 'all of them'}</div>
              </>
            )}
          </div>
          <div className="imp-kpi">
            <div className="imp-kpi-v">{s.editable}</div>
            <div className="imp-kpi-k">{s.editable === 1 ? 'object you can edit by clicking' : 'objects you can edit by clicking'}</div>
            <div className="imp-meter" aria-hidden="true">
              <i style={{ width: `${Math.round(share * 100)}%` }} />
            </div>
            <div className="imp-kpi-s">{s.keptAsHtml} kept as HTML</div>
          </div>
          <div className="imp-kpi">
            <div className="imp-kpi-v">{s.clicks}</div>
            <div className="imp-kpi-k">{s.clicks === 1 ? 'click inside slides' : 'clicks inside slides'}</div>
            <div className="imp-kpi-s">{s.clicks === 0 ? ((s.triggers ?? 0) > 0 ? `${plural(s.triggers ?? 0, 'thing')} that ${(s.triggers ?? 0) === 1 ? 'opens or changes' : 'open or change'} when clicked` : 'every slide shows at once') : s.beats >= s.clicks ? 'each plays in the slide show' : `${s.beats} ${s.beats === 1 ? 'plays' : 'play'} in the slide show; the rest are listed below`}</div>
          </div>
          <div className="imp-kpi">
            <div className="imp-kpi-v">{s.copied}</div>
            <div className="imp-kpi-k">{s.copied === 1 ? 'file copied in' : 'files copied in'}</div>
            <div className={`imp-kpi-s ${s.missing.length > 0 ? 'warn' : ''}`}>{s.missing.length} missing</div>
          </div>
        </div>
        {s.roundTrip && (
          <Section
            title="Changes since SciStage exported it"
            count={s.roundTrip.unchanged ? 'none' : [`${s.roundTrip.kept} kept`, `${s.roundTrip.edited} edited`, `${s.roundTrip.added} new`, `${s.roundTrip.removed} removed`].join(' · ')}
            open
          >
            <ul>{s.roundTrip.lines.slice(0, 200).map((l, k) => <li key={k}>{l}</li>)}</ul>
          </Section>
        )}
        {s.different.length > 0 && (
          <Section title="Slides that look different" count={`${s.different.length} · original and SciStage side by side`} open>
            {s.different.map((d) => (
              <div key={d.slide} className="imp-diff">
                <div className="imp-pair">
                  <span className="imp-shot">
                    <img src={d.original} alt="" draggable={false} />
                    <small>original</small>
                  </span>
                  <span className="imp-shot">
                    <img src={d.ours} alt="" draggable={false} />
                    {d.boxes.map((b, k) => (
                      <span key={k} className="imp-hot" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} />
                    ))}
                    <small>SciStage</small>
                  </span>
                </div>
                <div className="imp-diff-text">
                  <b>
                    Slide {d.slide + 1}
                    {d.name ? ` · ${d.name}` : ''}
                  </b>
                  <span>{d.why}</span>
                </div>
                <span className="imp-badge">{(d.differs * 100).toFixed(1)} %</span>
              </div>
            ))}
          </Section>
        )}
        {s.madeByCode.objects > 0 && (
          <Section title="Made by the deck's code (a guess, please check)" count={`${plural(s.madeByCode.objects, 'object')} on ${plural(s.madeByCode.slides, 'slide')}`}>
            <p>These were not in the file as written: the deck's code added them. They are kept as HTML so they look the same.</p>
            <ul>{s.madeByCode.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          </Section>
        )}
        <Section title="Kept as HTML, and why" count={String(s.keptAsHtml)}>
          <ul>
            {s.keptBecause.map((k) => (
              <li key={k.why}>
                <span className="imp-why">{k.why}</span>
                <span className="imp-n">{k.count}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Scripts kept and dropped" count={`${s.scripts.kept} kept · ${s.scripts.dropped.length} dropped`}>
          {s.scripts.kept > 0 ? (
            <p>
              The deck's own code is kept with the deck{s.scripts.data > 0 ? `, with ${plural(s.scripts.data, 'data block')} it reads` : ''}. It runs in the slide show, never in the editor:
              there, its live demos show as pictures of how they looked.
            </p>
          ) : (
            <p>No code of the deck's own is kept: its live demos show as pictures of how they looked.</p>
          )}
          {s.scripts.added?.map((a) => <p key={a}>{a}</p>)}
          {s.scripts.dropped.length > 0 && (
            <ul>{s.scripts.dropped.map((d, k) => <li key={k}>{`${d.name}: ${d.why}`}</li>)}</ul>
          )}
        </Section>
        {s.notMapped.length > 0 && (
          <Section title="Not brought in" count={String(s.notMapped.length)}>
            <ul>{s.notMapped.map((n) => <li key={n}>{n}</li>)}</ul>
          </Section>
        )}
      </div>
      <div className="imp-foot">
        <span className="imp-grow" />
        <Button variant="outline" onClick={onReport}>
          Open full report
        </Button>
        <Button variant="primary" onClick={onEdit}>
          Start editing
        </Button>
      </div>
    </>
  )
}
