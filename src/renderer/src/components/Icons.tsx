/**
 * The interface's icons: Lucide (ISC licence), 16 px, stroke 1.75, in the text colour.
 * Each icon is imported by name, so only the ones used end up in the app.
 */
import { AlignStartVertical, ArrowUpRight, ChevronDown, FolderOpen, Image, Link, List, ListOrdered, Play, Redo2, Save, Shapes, Sigma, Slash, SquarePlus, TextAlignCenter, TextAlignEnd, TextAlignStart, Type, Undo2, Video, type LucideIcon } from 'lucide-react'

type I = () => React.JSX.Element
const icon = (Glyph: LucideIcon, size = 16): I => {
  const Wrapped: I = () => <Glyph size={size} strokeWidth={1.75} aria-hidden />
  return Wrapped
}

export const IconUndo = icon(Undo2)
export const IconRedo = icon(Redo2)
export const IconOpen = icon(FolderOpen)
export const IconSave = icon(Save)
export const IconText = icon(Type)
export const IconEquation = icon(Sigma)
export const IconSlide = icon(SquarePlus)
export const IconPlay = icon(Play)
export const IconAlignLeft = icon(TextAlignStart)
export const IconAlignCenter = icon(TextAlignCenter)
export const IconAlignRight = icon(TextAlignEnd)
export const IconChevron = icon(ChevronDown, 12)
export const IconImage = icon(Image)
export const IconVideo = icon(Video)
export const IconShape = icon(Shapes)
export const IconLine = icon(Slash)
export const IconArrow = icon(ArrowUpRight)
export const IconArrange = icon(AlignStartVertical)
export const IconBullets = icon(List)
export const IconNumbers = icon(ListOrdered)
export const IconLink = icon(Link)
