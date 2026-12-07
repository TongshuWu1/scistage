import { createContext, useContext } from 'react'
import { CLEAN_LIGHT, type Theme } from '@core/theme'

/**
 * The theme of the deck being drawn. Stage provides it from the deck it was given, so
 * thumbnails, the slide show and a future exported player all resolve colours the same way.
 */
export const ThemeContext = createContext<Theme>(CLEAN_LIGHT)
export const useTheme = (): Theme => useContext(ThemeContext)

/**
 * Turns "assets/photo.png" into an address the page can load. The editor serves project
 * files through its own protocol; an exported file uses data embedded in the page instead.
 * The default leaves the name as it is, which is right next to an assets/ folder.
 */
export const AssetUrlContext = createContext<(src: string) => string>((src) => src)
export const useAssetUrl = (): ((src: string) => string) => useContext(AssetUrlContext)
