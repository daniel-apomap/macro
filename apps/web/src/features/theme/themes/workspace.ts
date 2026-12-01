import type { ThemeV3 } from '../types/themeTypes';
import { macroDarkTheme } from './macro-dark';
import { macroLightTheme } from './macro-light';

// Brand palette mapped onto Macro's layers: the muted surface is the app
// frame (page, sidebars), the page color is the content panel, cards are
// dialogs and menus. Text follows Macro's scale, where each step is fainter
// than the one before.
const brandColors = {
  'primary-action': '#6e00fd',
  'brand-field': '#22004e',
  'brand-ink': '#ffffff',
  green: '#1d9e75',
  red: '#e8362b',
};

export const workspaceLightTheme = {
  ...macroLightTheme,
  id: 'workspace-light',
  name: 'apomap Light',
  colorTokens: {
    ...macroLightTheme.colorTokens,
    ...brandColors,
    'surface-0': '#f8f7ff',
    'surface-1': '#ffffff',
    'surface-2': '#ffffff',
    'surface-3': '#ffffff',
    'surface-4': '#ffffff',
    'content-0': '#0a0a0c',
    // Interface labels; the brand's secondary text is one step fainter.
    'content-1': '#2e2d35',
    'content-2': '#5c5e66',
    'content-3': '#8b8796',
    'content-4': '#a9a6b4',
    edge: '#e2e0eb',
    'edge-muted': '#ecebf3',
    accent: '#6e00fd',
    // Status text needs more contrast than the brand's green and red.
    success: '#117554',
    failure: '#b8231a',
  },
} satisfies ThemeV3;

export const workspaceDarkTheme = {
  ...macroDarkTheme,
  id: 'workspace-dark',
  name: 'apomap Dark',
  colorTokens: {
    ...macroDarkTheme.colorTokens,
    ...brandColors,
    'surface-0': '#1c1b22',
    'surface-1': '#27262e',
    'surface-2': '#302f38',
    'surface-3':
      'color-mix(in oklch, var(--color-surface-2) 95%, var(--color-content-0))',
    'surface-4':
      'color-mix(in oklch, var(--color-surface-2) 91%, var(--color-content-0))',
    'content-0': '#ffffff',
    'content-1': '#dddce3',
    'content-2': 'rgb(255 255 255 / 72%)',
    'content-3': '#8e8b99',
    'content-4': '#75727f',
    edge: '#45444f',
    'edge-muted': '#383741',
    accent: '#c9a3ff',
    success: '#44c29a',
    failure: '#ff786e',
  },
} satisfies ThemeV3;
