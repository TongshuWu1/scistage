import { Crop, ImageOff, ImagePlus, Maximize, Play, Replace, RotateCcw, Square } from 'lucide-react'
import type { Component } from '@core/schema'
import type { PanelDef, RowDef } from '../types'
import { DataRows } from '../rows'
import { Hint, NumberField, Row, RowButton } from '../widgets'

const FIT: RowDef = {
  label: 'Fill',
  keywords: 'fit cover contain stretch',
  widget: 'select',
  path: 'props.fit',
  options: [
    { value: 'cover', label: 'Fill the box (trim the edges)' },
    { value: 'contain', label: 'Fit inside the box' },
    { value: 'stretch', label: 'Stretch to the box' }
  ]
}

type Video = Extract<Component, { type: 'video' }>
/** The shortest length of the selected clips, as the editor's own video elements know it (undefined until known). */
function clipLength(videos: Video[]): number | undefined {
  const lengths = videos.map((v) => document.querySelector<HTMLVideoElement>(`main.canvas .comp[data-id="${CSS.escape(v.id)}"] video`)?.duration)
  return lengths.every((d) => d !== undefined && Number.isFinite(d)) ? Math.floor(Math.min(...(lengths as number[])) * 10) / 10 : undefined
}
/** The latest start: just before the stop, or before the end of the clip. */
function startMax(videos: Video[]): number | undefined {
  const stops = videos.map((v) => v.props.end).filter((e): e is number => e !== null)
  const len = clipLength(videos)
  const top = Math.min(...stops, ...(len !== undefined ? [len] : []))
  return Number.isFinite(top) ? Math.max(0, Math.round((top - 0.1) * 10) / 10) : undefined
}
/** The earliest stop: just after the start. */
const endMin = (videos: Video[]): number => Math.round((Math.max(...videos.map((v) => v.props.start)) + 0.1) * 10) / 10

export const imagePanel: PanelDef = {
  id: 'media.image',
  tab: 'media',
  title: 'Picture',
  kinds: ['image'],
  render: (ctx) => {
    const one = ctx.items.length === 1 && ctx.items[0]!.type === 'image'
    return (
      <>
        {one && (
          <>
            <Row label="Picture" keywords="replace crop image file">
              <RowButton icon={Crop} on={ctx.media.cropping} onClick={ctx.media.startCrop}>
                Crop
              </RowButton>
              <RowButton icon={Replace} onClick={ctx.media.replace}>
                Replace…
              </RowButton>
            </Row>
            <Row label="Reset" keywords="reset crop size original">
              <RowButton icon={RotateCcw} onClick={ctx.media.resetCrop}>
                Crop
              </RowButton>
              <RowButton icon={Maximize} onClick={ctx.media.resetSize}>
                Size
              </RowButton>
            </Row>
            {ctx.media.cropping && <Hint>Drag the box or its handles to choose what to keep. Press Enter or click elsewhere to apply, Esc to cancel.</Hint>}
          </>
        )}
        <DataRows ctx={ctx} rows={[{ ...FIT, applies: (c) => c.type === 'image' }, { label: 'Description', keywords: 'alt text accessibility', widget: 'text', path: 'props.alt', placeholder: 'For screen readers' }]} />
        <Hint>{one ? 'Double-click the picture to crop it. Drag a corner to resize; hold Shift to change its shape.' : 'Select one picture to crop or replace it.'}</Hint>
      </>
    )
  }
}

export const videoPanel: PanelDef = {
  id: 'media.video',
  tab: 'media',
  title: 'Video',
  kinds: ['video'],
  render: (ctx) => {
    const videos = ctx.items.filter((c) => c.type === 'video')
    const one = ctx.items.length === 1 && videos.length === 1 ? videos[0]! : null
    return (
      <>
        {one && (
          <>
            <Row label="Video" keywords="play stop preview replace file">
              <RowButton icon={ctx.media.previewing ? Square : Play} on={ctx.media.previewing} onClick={ctx.media.togglePreview}>
                {ctx.media.previewing ? 'Stop' : 'Play'}
              </RowButton>
              <RowButton icon={Replace} onClick={ctx.media.replace}>
                Replace…
              </RowButton>
            </Row>
            <Row label="Poster" keywords="poster still frame thumbnail">
              <RowButton icon={ImagePlus} title="The picture shown before the video plays, in the presenter view and in PDF export. Play the video and click this at the frame you want." onClick={ctx.media.setPoster}>
                Use this frame
              </RowButton>
              {one.props.poster && (
                <RowButton icon={ImageOff} onClick={ctx.media.clearPoster}>
                  Remove
                </RowButton>
              )}
            </Row>
          </>
        )}
        <DataRows
          ctx={ctx}
          rows={[
            { label: 'Autoplay', keywords: 'start playing when it appears', widget: 'toggle', path: 'props.autoplay', text: 'Start by itself' },
            { label: 'Loop', keywords: 'repeat', widget: 'toggle', path: 'props.loop', text: 'Keep repeating' },
            { label: 'Mute', keywords: 'sound silent audio', widget: 'toggle', path: 'props.muted', text: 'No sound' }
          ]}
        />
        {videos.length > 0 && (
          <Row label="Trim" keywords="start stop at seconds cut">
            {/* A start before the stop and inside the clip; a stop after the start and inside the clip (audit M2). */}
            <NumberField label="Start at (seconds)" inner="▸" unit="s" rules={{ min: 0, max: startMax(videos), step: 0.1 }} value={same(videos.map((v) => v.props.start))} onChange={(v) => ctx.update(videos, [{ path: 'props.start', value: v }], `${ids(videos)}:start`)} />
            <NumberField
              label="Stop at (seconds)"
              inner="■"
              unit="s"
              placeholder="end"
              rules={{ min: endMin(videos), max: clipLength(videos), step: 0.1 }}
              value={videos.every((v) => v.props.end === null) ? undefined : same(videos.map((v) => v.props.end))}
              onChange={(v) => ctx.update(videos, [{ path: 'props.end', value: v }], `${ids(videos)}:end`)}
              onEmpty={() => ctx.update(videos, [{ path: 'props.end', value: null }], `${ids(videos)}:end`)}
            />
          </Row>
        )}
        <DataRows
          ctx={ctx}
          rows={[
            {
              label: 'Controls',
              keywords: 'playback controls presenting',
              widget: 'select',
              path: 'props.controls',
              options: [
                { value: 'hover', label: 'Show under the mouse' },
                { value: 'always', label: 'Always show' },
                { value: 'none', label: 'Hide' }
              ]
            },
            { ...FIT, applies: (c) => c.type === 'video' }
          ]}
        />
        <Hint>When presenting, click the video to play or pause it. Leave the stop time empty to play to the end.</Hint>
      </>
    )
  }
}

const ids = (list: { id: string }[]): string => list.map((c) => c.id).join(',')
/** The value all share, or null (mixed). */
function same(values: (number | null)[]): number | null {
  return values.length > 0 && values.every((v) => v !== null && v === values[0]) ? values[0]! : null
}
