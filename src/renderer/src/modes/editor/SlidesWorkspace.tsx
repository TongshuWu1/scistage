import { useEffect, useState } from 'react'
import { appearsOn, badgeOf, clickCount, leavesOn } from '@core/motion'
import { clipTitle } from '@core/timeline'
import { StepStrip } from '../../components/StepStrip'
import { Timeline } from '../../components/Timeline'
import { clipDef } from '@core/clips'
import { usesOfEase } from '@core/clipEdit'
import { sectionAt, sectionLabel } from '@core/controls'
import { NotesPane } from '../../components/Notes'
import { Stage, type EditMode, type StageEditing } from '../../components/Stage'
import { Dock } from '../../properties/Dock'
import { kindOf, Properties } from '../../properties/Properties'
import { ObjectsList } from '../../components/ObjectsList'
import { isOpen, openTrigger } from '@core/triggers'
import { FormatBar } from '../../components/FormatBar'
import { ChevronDown } from 'lucide-react'
import { VersionsPanel } from '../../components/Versions'
import { Button, Dialog, Thumbnail } from '../../ui'
import type { AppCtx } from '../../app/useApp'
import { MODULES_ON, STUDIO_IN_EDITOR } from '../../features'
import { AnimationsTab } from '../../studio/AnimationsTab'
import { DropCard } from '../../studio/DropCard'
import { applyDraft, BLOCK_MIME, makeModule, putBlock, usesOnClick } from '../../studio/actions'
import { removeAnimations } from '../../app/removeAnimations'
import { usesOf } from '@core/modules'

/** The Slides workspace: the slide list, the slide with its click strip, timeline and notes, and the Properties dock. */
export function SlidesWorkspace({ c, editing }: { c: AppCtx; editing: StageEditing }): React.JSX.Element {
  const {
    backToCurrent, changeItems, clipEdits, closedInDrawer, closedTrigger, commitText, deck, deleteSelected, dockDot, dockOpen, dockTab,
    dockWidth, drawerEnds, drawerItems, drawerTrigger, drawerView, dropping, editClip, editStep, editingId, entered, execute, folded, objectName,
    goToSlide, held, heldRev, hiddenHere, hideGhosts, index, insertFrom, latest, leftTab, openItem, ownClip, pickClick, pickLeftTab,
    pickOpens, playClickNow, playTriggerNow, playingNow, pres, preview, previewVersion, propsCtx, realSlide, recordAt, recordChange,
    restoreVersion, saveState, saveVersionAsNew, selectedIds, selectedItems, setCroppingId, setDockDot, setDockOpen, setDockTab,
    setDockWidth, setDropping, setEnteredGroupId, setFlag, setFolded, setHideGhosts, setHoverClick, setMenu, setMoment, setOpenClip,
    setOwnClip, setPlayingClick, setSelectedIds, setStatus, setTrig, showAll, showPage, showTrigger, shownOpen, slide, slideDelete, timelineOpen,
    toggleTimeline, trigView, triggerName, drop, setDrop
  } = c
  /** The rail's column, where Properties draws its tabs (W6). */
  const [railHost, setRailHost] = useState<HTMLDivElement | null>(null)
  // The drop card belongs to its slide: going to another slide cancels it. So does its object going away
  // (deleted from a menu, or by Claude), with a line that says why.
  useEffect(() => {
    if (!drop) return
    if (drop.slideId !== realSlide.id) return setDrop(null)
    const gone = [...new Set([...(drop.anchor ? [drop.anchor] : []), ...Object.values(drop.slots).flat()])].filter((id) => !realSlide.components.some((o) => o.id === id))
    if (gone.length > 0) {
      setDrop(null)
      setStatus({ kind: 'info', text: `The card closed: ${gone.length === 1 ? 'its object was' : 'some of its objects were'} deleted.` })
    }
  }, [drop, realSlide, setDrop, setStatus])
  /** A card of the Animations tab dropped at a point of the slide: on the object there, if any (spec A4b). */
  const dropBlock = (data: string, at: { object: string | null; click: number | 'new' | null }): void => {
    try {
      const b = JSON.parse(data) as { kind: 'effect' | 'module'; id: string }
      if (at.object && !selectedIds.includes(at.object)) setSelectedIds([at.object])
      putBlock(c, b, at)
    } catch {
      // Not one of ours.
    }
  }
  const objectAt = (x: number, y: number): string | null =>
    document.elementsFromPoint(x, y).map((el) => el.closest<HTMLElement>('.canvas-stage .comp[data-id]')).find((el) => el && !el.classList.contains('ghost'))?.dataset.id ?? null
  /** The module chip picked in the strip: the one holding the selected object on this click. */
  const pickedUse = editStep > 0 && selectedIds.length > 0 ? (usesOnClick(realSlide, editStep, deck).find((u) => usesOf(realSlide).find((x) => x.id === u.id && Object.values(x.slots).some((l) => l.includes(selectedIds[0]!))))?.id ?? null) : null
  /**
   * The mode that changes what an edit means, for the banner over the slide (cleanup C1.3). Every one of them
   * is left with "Back to normal" or Esc. The playhead's held moment has its own, on the held stage.
   */
  const editModeNow = (): EditMode | undefined => shownOpen
    ? { kind: 'trigger', name: `Shown open: ${triggerName(shownOpen.on.click)} clicked`, says: 'changes you make here happen when it is clicked', backLabel: 'Show closed', backTip: 'Show it as it is before the click', back: () => showTrigger(shownOpen.on.click, false) }
    : trigView?.kind === 'open'
      ? { kind: 'trigger', name: 'When the slide opens', says: 'what plays by itself when the slide opens', backLabel: 'Back to Start', backTip: 'Back to Start, where edits change the slide itself', back: () => setTrig(null) }
      : closedInDrawer
        ? { kind: 'trigger', name: `When ${triggerName(closedInDrawer.on.click)} is clicked`, says: 'the timeline shows what the click plays', backLabel: 'Close the timeline', backTip: 'Close the timeline, back to the slide at Start', back: () => toggleTimeline() }
        : editStep > 0
        ? { kind: 'click', name: `Click ${editStep}`, says: 'changes you make here happen on this click', backLabel: 'Back to Start', backTip: 'Back to Start, where edits change the slide itself', back: () => pickClick(0) }
        : undefined
  /**
   * Keys on a slide thumbnail (W5): Up/Down/Home/End go to that slide like a click, and focus follows; Enter moves
   * focus to the slide; Delete and Backspace delete the slide (B3), with the note that offers Undo. They stop here,
   * so the window does not also nudge or delete objects.
   */
  const slideListKey = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const thumb = (e.target as HTMLElement).closest<HTMLElement>('.thumb')
    if (!thumb || e.ctrlKey || e.altKey || e.metaKey) return
    const list = e.currentTarget
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      document.querySelector<HTMLElement>('main.canvas .stage-outer')?.focus()
      return
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      e.stopPropagation()
      // The last slide stays, as from the right-click list.
      slideDelete(index)
      requestAnimationFrame(() => list.querySelector<HTMLElement>('.thumb.active')?.focus())
      return
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    // Only the thumbnails shown: a folded section is passed over.
    const shown = [...list.querySelectorAll<HTMLElement>('.thumb')].map((t) => Number(t.dataset['index']))
    const at = Math.max(0, shown.indexOf(Number(thumb.dataset['index'])))
    const to = e.key === 'Home' ? shown[0] : e.key === 'End' ? shown[shown.length - 1] : shown[Math.min(shown.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (to === undefined) return
    if (to !== index) goToSlide(to)
    requestAnimationFrame(() => list.querySelector<HTMLElement>(`.thumb[data-index="${to}"]`)?.focus())
  }

  return (
    <div className="workspace">
      <aside className="left-panel">
        <div className="left-head" role="tablist" aria-label="Left panel">
          <button type="button" role="tab" aria-selected={leftTab === 'slides'} onClick={() => pickLeftTab('slides')}>
            Slides
          </button>
          <button type="button" role="tab" aria-selected={leftTab === 'objects'} onClick={() => pickLeftTab('objects')}>
            Objects
          </button>
          {MODULES_ON && (
            <button type="button" role="tab" aria-selected={leftTab === 'animations'} onClick={() => pickLeftTab('animations')}>
              Animations
            </button>
          )}
        </div>
        {leftTab === 'animations' && MODULES_ON ? (
          <AnimationsTab deck={deck} disabled={preview !== null} hasSelection={selectedIds.length > 0} onUse={(b) => putBlock(c, b, { object: null, click: null })} />
        ) : leftTab === 'objects' ? (
          <ObjectsList
            items={slide.components}
            badgeOf={(id) => badgeOf(realSlide, id)}
            selectedIds={selectedIds}
            enteredGroupId={entered}
            disabled={preview !== null}
            kindOf={kindOf}
            onSelect={(ids, groupId) => {
              if (editingId !== null) commitText()
              setCroppingId(null)
              setEnteredGroupId(groupId)
              setSelectedIds(ids)
            }}
            onRename={(id, name, groupId) => execute('objects.update', { slideId: slide.id, ...(groupId ? { groupId } : {}), ids: [id], patch: [{ path: 'name', value: name === '' ? undefined : name }] }, { label: 'Rename' })}
            onFlag={(flag, id, on, groupId) => setFlag(flag, [id], on, groupId)}
            onReorder={(id, toIndex, groupId) => execute('objects.reorder', { slideId: slide.id, ...(groupId ? { groupId } : {}), ids: [id], toIndex })}
            onDelete={() => deleteSelected()}
            onLeave={() => (document.activeElement as HTMLElement | null)?.blur()}
          />
        ) : (
        <div className="slides" role="listbox" aria-label="Slides" onKeyDown={slideListKey}>
        {deck.slides.map((s, i) => {
          const sec = sectionAt(deck, i)
          const isFolded = sec !== null && folded.has(deck.slides[sec.start]!.id)
          const head = s.section !== undefined && sec && (
            <button
              key={`section-${s.id}`}
              type="button"
              className={'section-head' + (isFolded ? ' folded' : '')}
              aria-expanded={!isFolded}
              title={isFolded ? 'Show the slides of this section' : 'Fold this section'}
              onClick={() => setFolded((f) => { const n = new Set(f); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n })}
              onContextMenu={(e) => {
                e.preventDefault()
                setMenu({ x: e.clientX, y: e.clientY, kind: 'slide', slide: i })
              }}
            >
              <ChevronDown size={14} aria-hidden />
              <span className="section-name">{sectionLabel(s.section)}</span>
              <span className="section-count">{sec.count}</span>
            </button>
          )
          if (isFolded) return head || null
          return [head, (
          <Thumbnail
            key={s.id}
            number={i + 1}
            selected={i === index}
            className={'thumb' + (i === index ? ' active' : '')}
            data-index={i}
            // One Tab stop for the whole list (W5): the current slide's thumbnail; arrows move from there.
            tabIndex={i === index ? 0 : -1}
            onClick={() => goToSlide(i)}
            onContextMenu={(e) => {
              e.preventDefault()
              goToSlide(i)
              setMenu({ x: e.clientX, y: e.clientY, kind: 'slide', slide: i })
            }}
          >
            <Stage deck={deck} slide={s} number={i + 1} step={null} />
          </Thumbnail>
          )]
        })}
        </div>
        )}
      </aside>

      <main
        className={'canvas' + (dropping ? ' drop-target' : '')}
        onDragOver={(e) => {
          if (MODULES_ON && e.dataTransfer.types.includes(BLOCK_MIME) && preview === null) {
            e.preventDefault()
            e.dataTransfer.dropEffect = 'copy'
            return
          }
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setDropping(true)
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(e) => {
          setDropping(false)
          const block = MODULES_ON ? e.dataTransfer.getData(BLOCK_MIME) : ''
          if (block) {
            e.preventDefault()
            const object = objectAt(e.clientX, e.clientY)
            if (!object) {
              setStatus({ kind: 'info', text: 'Drop it on an object of the slide, or on a click under the slide.' })
              return
            }
            dropBlock(block, { object, click: null })
            return
          }
          const files = [...e.dataTransfer.files]
          if (files.length === 0) return
          e.preventDefault()
          void insertFrom(window.scistage.importDropped(files))
        }}
      >
        {/* The text format row shows only while a text box is open. It floats in room that is always kept
            above the slide, so the slide never jumps when it comes and goes (a jump on the first click
            of a double-click used to make the second click miss the box). */}
        {editingId !== null && (
          <div className="toolbar format-row" role="toolbar" aria-label="Text format">
            <FormatBar comps={selectedItems} slides={deck.slides.map((x) => x.id)} onChange={(changed, key) => changeItems(changed, key)} />
          </div>
        )}
        <div className={'canvas-stage' + (shownOpen || trigView?.kind === 'open' || closedInDrawer ? ' at-trigger' : editStep > 0 ? ' at-click' : '')}>
          {held ? (
            <Stage key={`held:${editStep}:${heldRev.current.n}`} deck={deck} slide={realSlide} number={index + 1} step={editStep}
              fromStep={editStep - 1}
              moment={held}
              stillVideos
              record={recordAt !== null && openItem ? { id: openItem.target, onChange: recordChange } : undefined}
              // While the playhead holds a moment the slide is a picture of that moment: it says so, and how to get back.
              mode={{
                kind: 'held',
                lead: recordAt !== null && openItem ? (
                  <>
                    <i className="rec-dot" aria-hidden="true" />
                    <span data-testid="recording">Recording into {clipTitle(openItem, deck)}</span>
                  </>
                ) : undefined,
                name: `Click ${editStep} at ${(Math.round(held.ms) / 1000).toFixed(2)} s`,
                says: recordAt !== null && openItem ? 'drag the dashed frame to write a key here' : 'a picture of this moment · can’t be edited',
                backLabel: `Back to the end of click ${editStep}`,
                backTip: 'Show the end of the click again, where objects can be edited',
                back: () => setMoment(null)
              }}
            />
          ) : playingNow ? (
            <Stage key={playingNow.token} deck={deck} slide={realSlide} number={index + 1} step={playingNow.click} fromStep={playingNow.click - 1} stillVideos />
          ) : (
            <Stage deck={deck} slide={slide} home={realSlide} number={index + 1} step={null} editing={editing} mode={editModeNow()} />
          )}
          {hiddenHere.length > 0 && !preview && !held && (
            <div className="hidden-chip" role="status">
              {hiddenHere.length} hidden
              <button type="button" onClick={showAll} title="Hidden objects still show in the slide show and in exports">
                Show all
              </button>
            </div>
          )}
        </div>
        <StepStrip
          slide={realSlide}
          step={editStep}
          disabled={preview !== null}
          hideGhosts={hideGhosts}
          onPick={pickClick}
          // The Opens chip shows once the slide has something that plays as it opens, or while one is being made.
          opens={openTrigger(realSlide) || trigView?.kind === 'open' ? { selected: trigView?.kind === 'open', count: openTrigger(realSlide)?.items.length ?? 0, loop: openTrigger(realSlide)?.loop ?? false } : undefined}
          onPickOpens={pickOpens}
          play={
            trigView?.kind === 'open'
              ? { label: 'Play on open', disabled: !openTrigger(realSlide)?.items.length, onPlay: () => { const t = openTrigger(realSlide); if (t) playTriggerNow(t.id) } }
              : shownOpen ?? closedTrigger
                ? { label: 'Play “when clicked”', disabled: (shownOpen ?? closedTrigger)!.items.length === 0, onPlay: () => playTriggerNow((shownOpen ?? closedTrigger)!.id) }
                : undefined
          }
          onAdd={() => {
            // W18.5: with objects selected that are there from the start, the new click is where they appear.
            // After the last click the slide really has (a "one by one" list makes clicks of its own).
            const n = clickCount(realSlide) + 1
            const top = entered === null && !shownOpen && !trigView ? selectedIds.map((id) => realSlide.components.find((o) => o.id === id)).filter((o) => o !== undefined) : []
            const fresh = top.filter((o) => appearsOn(realSlide, o.id) === 0 && leavesOn(realSlide, o.id) === null)
            const free = fresh.filter((o) => !o.locked)
            if (free.length === 0) {
              const r = execute('beats.insert', { slideId: realSlide.id })
              if (r.ok) pickClick(r.result.click)
              return
            }
            const r = execute('motion.appearOn', { slideId: realSlide.id, ids: free.map((o) => o.id), click: n }, { label: 'Add click' })
            if (!r.ok) return
            pickClick(n)
            const names = free.length === 1 ? objectName(free[0]!) : `${free.length} objects`
            const locked = fresh.length - free.length
            setStatus({ kind: 'info', text: `${names} ${free.length === 1 ? 'appears' : 'appear'} on click ${n}.${locked === 0 ? '' : locked === 1 ? ' 1 locked object stays from the start.' : ` ${locked} locked objects stay from the start.`}` })
          }}
          onPlay={playClickNow}
          onToggleGhosts={() => setHideGhosts((v) => !v)}
          timeline={timelineOpen}
          onTimeline={toggleTimeline}
          onHover={setHoverClick}
          onMenu={(click, at) => setMenu({ x: at.x, y: at.y, kind: 'click', click })}
          uses={
            MODULES_ON
              ? {
                  of: (n) => usesOnClick(realSlide, n, deck),
                  selected: pickedUse,
                  onPick: (useId, n) => {
                    const u = usesOf(realSlide).find((x) => x.id === useId)
                    pickClick(n)
                    propsCtx.select(u ? [...new Set(Object.values(u.slots).flat())] : [])
                  },
                  onMove: (useId, to) => {
                    const r = execute('modules.move', { slideId: realSlide.id, use: useId, toClick: to }, { label: 'Move animation module' })
                    if (r.ok) pickClick(r.result.click)
                  }
                }
              : undefined
          }
          onDropBlock={MODULES_ON ? (data, click) => dropBlock(data, { object: null, click }) : undefined}
        />
        {timelineOpen && (
          <Timeline
            deck={deck}
            slide={realSlide}
            click={editStep}
            trigger={
              drawerView
                ? {
                    title: drawerView.kind === 'open' ? 'When the slide opens' : `When ${triggerName(drawerView.objectId)} is clicked`,
                    items: drawerItems,
                    loops: drawerTrigger && isOpen(drawerTrigger) && drawerTrigger.loop !== false ? (drawerTrigger.loop === true ? 'loops forever' : `loops ${drawerTrigger.loop}×`) : null,
                    ends: drawerEnds,
                    onPlay: () => drawerTrigger && playTriggerNow(drawerTrigger.id)
                  }
                : null
            }
            disabled={preview !== null}
            selectedIds={selectedIds}
            onSelect={(ids) => propsCtx.select(ids)}
            kindOf={kindOf}
            moment={held}
            onMoment={(m) => {
              if (m?.run && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                setStatus({ kind: 'info', text: 'Animations are turned off in the system settings, so the preview has nothing to play. The slide show still plays them.' })
                return
              }
              if (m && editingId !== null) commitText()
              if (m) setPlayingClick(null)
              setMoment(m)
            }}
            onChange={(changes, label) => {
              // One gesture, one undo step: the same key joins the changes.
              const key = `timeline:${Date.now()}`
              for (const c of changes) {
                const r = drawerTrigger ? execute('triggers.updateItem', { slideId: realSlide.id, trigger: drawerTrigger.id, itemId: c.itemId, patch: c.patch }, { key, label }) : execute('motion.update', { slideId: realSlide.id, itemId: c.itemId, patch: c.patch }, { key, label })
                if (!r.ok) break
              }
            }}
            onStagger={(itemIds, gap, order) => execute('motion.stagger', { slideId: realSlide.id, itemIds, gap, order }, { label: 'Stagger animations' })}
            openId={openItem?.id ?? null}
            onOpen={setOpenClip}
            onClipEdit={clipEdits}
            onSeparate={(itemId) => execute('clips.separate', { slideId: realSlide.id, itemId }, { label: 'Make separate copy' })}
            onRemove={(itemIds) => removeAnimations(c, realSlide.id, drawerTrigger?.id ?? null, itemIds)}
            onStatus={(text, kind) => setStatus({ kind, text })}
            {...(STUDIO_IN_EDITOR && MODULES_ON ? { onMakeModule: (itemIds: string[]) => makeModule(c, realSlide.id, itemIds) } : {})}
            {...(STUDIO_IN_EDITOR ? { onOpenStudio: (itemId: string, clipId: string) => c.openStudio({ clip: clipId, item: { slideId: realSlide.id, itemId } }) } : {})}
            curves={{
              save: (name, bezier) => {
                const r = execute('eases.save', { name, bezier }, { label: 'Save curve' })
                return r.ok ? r.result.easeId : null
              },
              rename: (easeId, name) => execute('eases.rename', { easeId, name }).ok,
              remove: (easeId) => void execute('eases.remove', { easeId }),
              uses: (easeId) => usesOfEase(deck, easeId)
            }}
            onClose={toggleTimeline}
          />
        )}
        {ownClip && (
          <Dialog
            title={`Make your own version of ${clipDef(drawerItems.find((i) => i.id === ownClip.itemId)?.clip ?? '', deck)?.name ?? 'this animation'}?`}
            onClose={() => setOwnClip(null)}
            actions={
              <>
                <Button onClick={() => setOwnClip(null)}>Cancel</Button>
                <Button
                  variant="primary"
                  onClick={() => {
                    const { itemId, edits, label } = ownClip
                    setOwnClip(null)
                    // The copy and the change that asked for it are one undo step.
                    const key = `clip:${Date.now()}`
                    const made = execute('clips.separate', { slideId: realSlide.id, itemId }, { key, label })
                    if (made.ok) editClip(made.result.clipId, edits, label, key)
                  }}
                >
                  Make my own
                </Button>
              </>
            }
          >
            <p>It is saved in this presentation, and this animation plays it from now on. The built-in one stays as it is for every other animation.</p>
          </Dialog>
        )}
        {MODULES_ON && drop && drop.slideId === realSlide.id && (
          <DropCard
            deck={deck}
            slide={realSlide}
            draft={drop}
            selectedIds={selectedIds}
            onChange={setDrop}
            onCancel={() => setDrop(null)}
            onPickStart={() => setSelectedIds([])}
            onApply={() => {
              const r = applyDraft(c, drop)
              if (r.error === null) {
                setDrop(null)
                if (r.click !== undefined) pickClick(r.click)
              }
              return r.error
            }}
          />
        )}
        <NotesPane
          doc={pres ? `${pres.folder}/${pres.name}` : ''}
          value={slide.notes}
          onChange={(notes) => execute('slides.set', { slideId: slide.id, notes }, { key: `${slide.id}:notes`, label: 'Edit notes' })}
        />
      </main>

      {/* The Properties rail, in its own column (W6): there while the panel is folded. */}
      <div className="rail-col" ref={setRailHost} />
      <Dock
        tab={dockTab}
        folded={!dockOpen}
        width={dockWidth}
        onWidth={setDockWidth}
        propertiesDot={dockDot}
        onClose={() => {
          // Closed from the keyboard, the keyboard goes to the rail, where the panel can be opened again
          // (a click leaves it alone, so no tooltip pops up on the rail).
          const byKeys = document.activeElement?.matches(':focus-visible') ?? false
          setDockOpen(false)
          if (byKeys) requestAnimationFrame(() => railHost?.querySelector<HTMLElement>('button[role=tab]:not(:disabled)')?.focus())
        }}
        onTab={(t) => {
          setDockTab(t)
          if (t === 'properties') setDockDot(false)
        }}
      >
        {dockTab === 'versions' && (
          <VersionsPanel
            tick={`${saveState}:${latest}:${preview?.entry.file ?? ''}`}
            readOnly={!!pres?.readOnly}
            previewing={preview?.entry.file ?? null}
            onPreview={previewVersion}
            onRestore={restoreVersion}
            onSaveAsNew={saveVersionAsNew}
            onBack={backToCurrent}
          />
        )}
        <Properties
          ctx={propsCtx}
          show={showPage}
          locked={preview ? { reason: `Viewing ${preview.entry.kind === 'manual' ? `V${preview.entry.n}` : 'an automatic version'}. Restore it to edit.` } : null}
          rail={{
            host: railHost,
            open: dockOpen && dockTab === 'properties',
            folded: !dockOpen || dockTab === 'versions',
            onPress: () => {
              setDockOpen(true)
              setDockTab('properties')
              setDockDot(false)
            }
          }}
        />
      </Dock>
    </div>
  )
}
