import type { ThemeV3 } from '../types/themeTypes';
import { decepticonTheme } from './decepticon';
import { emberTheme } from './ember';
import { floraTheme } from './flora';
import { lapisTheme } from './lapis';
import { macroDarkTheme } from './macro-dark';
import { macroGruvboxTheme } from './macro-gruvbox';
import { macroLightTheme } from './macro-light';
import { moonTheme } from './moon';
import { paperTheme } from './paper';
import { rainTheme } from './rain';
import { satsumaTheme } from './satsuma';
import { spiritTheme } from './spirit';
import { voidTheme } from './void';
import { workspaceDarkTheme, workspaceLightTheme } from './workspace';

const selfHosted = import.meta.env.MODE === 'selfhost';
const defaultLight = selfHosted ? workspaceLightTheme : macroLightTheme;
const defaultDark = selfHosted ? workspaceDarkTheme : macroDarkTheme;

export const DEFAULT_LIGHT_THEME = defaultLight.id;
export const DEFAULT_DARK_THEME = defaultDark.id;

// Each mode starts with its installation's default in the theme picker.
export const DEFAULT_THEMES = [
  defaultDark,
  ...(selfHosted ? [macroDarkTheme] : []),
  macroGruvboxTheme,
  voidTheme,
  emberTheme,
  spiritTheme,
  moonTheme,
  rainTheme,
  defaultLight,
  ...(selfHosted ? [macroLightTheme] : []),
  satsumaTheme,
  lapisTheme,
  floraTheme,
  paperTheme,
  decepticonTheme,
] satisfies ThemeV3[];
