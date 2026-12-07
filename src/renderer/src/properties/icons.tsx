/** Small drawings Lucide does not have: line styles and line ends. Same props and stroke as Lucide's, so `Icon` can show them. */
type P = { size?: number; strokeWidth?: number; 'aria-hidden'?: boolean }
const svg = (d: React.ReactNode) =>
  function Drawn({ size = 16, strokeWidth = 1.75, ...rest }: P): React.JSX.Element {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" {...rest}>
        {d}
      </svg>
    )
  }

export const LineSolid = svg(<path d="M4 12h16" />) as unknown as import('lucide-react').LucideIcon
export const LineDash = svg(<path d="M4 12h4M10 12h4M16 12h4" />) as unknown as import('lucide-react').LucideIcon
export const LineDot = svg(<path d="M5 12h.01M9.5 12h.01M14 12h.01M18.5 12h.01" />) as unknown as import('lucide-react').LucideIcon
export const CapPlain = svg(<path d="M5 12h14" />) as unknown as import('lucide-react').LucideIcon
export const CapArrow = svg(<path d="M5 12h14M13 6l6 6-6 6" />) as unknown as import('lucide-react').LucideIcon
export const CapDot = svg(
  <>
    <path d="M5 12h10" />
    <circle cx="17.5" cy="12" r="2.5" fill="currentColor" />
  </>
) as unknown as import('lucide-react').LucideIcon
