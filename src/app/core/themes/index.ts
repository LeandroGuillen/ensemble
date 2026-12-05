import { blueGoldTheme } from './blue-gold.theme';
import { grayscaleTheme } from './grayscale.theme';
import { sepiaTheme } from './sepia.theme';
import { tokyoNightTheme } from './tokyo-night.theme';
import { catppuccinMochaTheme } from './catppuccin-mocha.theme';
import { gruvboxTheme } from './gruvbox.theme';
import { rosePineTheme } from './rose-pine.theme';
import { Theme } from '../interfaces/theme.interface';

/**
 * Array of all available themes
 * Add new themes to this array
 */
export const themes: Theme[] = [
  blueGoldTheme,
  grayscaleTheme,
  sepiaTheme,
  tokyoNightTheme,
  catppuccinMochaTheme,
  gruvboxTheme,
  rosePineTheme,
];

/**
 * Get a theme by ID
 */
export function getThemeById(id: string): Theme | undefined {
  return themes.find(theme => theme.id === id);
}

/**
 * Get the default theme
 */
export function getDefaultTheme(): Theme {
  return blueGoldTheme;
}

