/** Small inline icons (16px, stroke = currentColor) so the app needs no icon font. */
const base = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export const IconNew = (): React.JSX.Element => (
  <svg {...base}><path d="M9 1.5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.5z" /><path d="M9 1.5v4h4" /></svg>
)
export const IconOpen = (): React.JSX.Element => (
  <svg {...base}><path d="M1.5 12.5v-9a1 1 0 0 1 1-1h3l1.5 2h5.500a1 1 0 0 1 1 1v1" /><path d="M1.5 12.500l1.800-5h11.200l-1.800 5z" /></svg>
)
export const IconSave = (): React.JSX.Element => (
  <svg {...base}><path d="M2.500 2.500h8.500l2.500 2.500v8.500h-11z" /><path d="M5 2.500v3.500h5v-3.500M5 13.500v-4h6v4" /></svg>
)
export const IconText = (): React.JSX.Element => (
  <svg {...base}><path d="M3 4V3h10v1M8 3v10M6 13h4" /></svg>
)
export const IconEquation = (): React.JSX.Element => (
  <svg {...base}><path d="M12.500 3H4l4.500 5L4 13h8.500" /></svg>
)
export const IconSlide = (): React.JSX.Element => (
  <svg {...base}><rect x="1.500" y="3" width="13" height="9" rx="1" /><path d="M8 5.500v4M6 7.500h4" /></svg>
)
export const IconPlay = (): React.JSX.Element => (
  <svg {...base} fill="currentColor" stroke="none"><path d="M4.500 2.800v10.400a.5.5 0 0 0 .76.430l8.500-5.200a.5.5 0 0 0 0-.860l-8.500-5.200a.5.5 0 0 0-.76.430z" /></svg>
)
export const IconTrash = (): React.JSX.Element => (
  <svg {...base}><path d="M2.500 4.500h11M6 4.500v-2h4v2M4 4.500l.6 9h6.800l.6-9" /></svg>
)
