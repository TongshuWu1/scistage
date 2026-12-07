import { createContext, useContext } from 'react'
import { CLEAN_LIGHT, type Theme } from '@core/theme'

/**
 * The theme of the deck being drawn. Stage provides it from the deck it was given, so
 * thumbnails, the slide show and a future exported player all resolve colours the same way.
 */
export const ThemeContext = createContext<Theme>(CLEAN_LIGHT)
export const useTheme = (): Theme => useContext(ThemeContext)
