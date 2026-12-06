/** Small inline icons (16px, stroke = currentColor) so the app needs no icon font. */
const base = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
type I = () => React.JSX.Element

export const IconUndo: I = () => (<svg {...base}><path d="M5.5 3 2.5 6l3 3" /><path d="M2.5 6h7a4 4 0 0 1 0 8H6" /></svg>)
export const IconRedo: I = () => (<svg {...base}><path d="m10.5 3 3 3-3 3" /><path d="M13.5 6h-7a4 4 0 0 0 0 8H10" /></svg>)
export const IconOpen: I = () => (<svg {...base}><path d="M1.5 12.5v-9a1 1 0 0 1 1-1h3l1.500 2h5.500a1 1 0 0 1 1 1v1" /><path d="m1.500 12.500 1.800-5h11.200l-1.800 5z" /></svg>)
export const IconSave: I = () => (<svg {...base}><path d="M2.500 2.500h8.500l2.500 2.500v8.500h-11z" /><path d="M5 2.500v3.500h5v-3.500M5 13.500v-4h6v4" /></svg>)
export const IconText: I = () => (<svg {...base}><rect x="1.500" y="2.500" width="13" height="11" rx="1" /><path d="M5 6V5h6v1M8 5v6M7 11h2" /></svg>)
export const IconEquation: I = () => (<svg {...base}><path d="M12 3H4.500l4 5-4 5H12" /></svg>)
export const IconSlide: I = () => (<svg {...base}><rect x="1.500" y="3" width="13" height="9" rx="1" /><path d="M8 5.500v4M6 7.500h4" /></svg>)
export const IconPlay: I = () => (<svg {...base} fill="currentColor" stroke="none"><path d="M4.500 2.800v10.400a.5.5 0 0 0 .76.430l8.500-5.200a.5.5 0 0 0 0-.860l-8.500-5.200a.5.5 0 0 0-.76.430z" /></svg>)
export const IconAlignLeft: I = () => (<svg {...base}><path d="M2.500 4h11M2.500 7h7M2.500 10h11M2.500 13h7" /></svg>)
export const IconAlignCenter: I = () => (<svg {...base}><path d="M2.500 4h11M4.500 7h7M2.500 10h11M4.500 13h7" /></svg>)
export const IconAlignRight: I = () => (<svg {...base}><path d="M2.500 4h11M6.500 7h7M2.500 10h11M6.500 13h7" /></svg>)
export const IconChevron: I = () => (<svg {...base} width={10} height={10}><path d="m4 6.500 4 4 4-4" /></svg>)
export const IconImage: I = () => (<svg {...base}><rect x="1.500" y="2.500" width="13" height="11" rx="1" /><circle cx="5.500" cy="6" r="1.200" /><path d="m2 12 3.500-3.500 2.500 2.500 2.500-3 3.500 4" /></svg>)
export const IconVideo: I = () => (<svg {...base}><rect x="1.500" y="3" width="13" height="10" rx="1" /><path d="M6.500 6v4l3.500-2z" /></svg>)
export const IconShape: I = () => (<svg {...base}><rect x="1.500" y="5.500" width="8" height="8" rx="1" /><circle cx="10.500" cy="5.500" r="4" /></svg>)
export const IconLine: I = () => (<svg {...base}><path d="M2.500 13.500 13.500 2.500" /></svg>)
export const IconArrow: I = () => (<svg {...base}><path d="M2.500 13.500 13 3M8 2.500h5.500V8" /></svg>)
export const IconArrange: I = () => (<svg {...base}><path d="M2 2v12" /><rect x="4.500" y="3.500" width="9" height="3" rx=".5" /><rect x="4.500" y="9.500" width="5.500" height="3" rx=".5" /></svg>)
