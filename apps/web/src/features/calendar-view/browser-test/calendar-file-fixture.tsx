import '@fontsource-variable/inter';
import '../../../index.css';
import { render } from 'solid-js/web';
import { macroLightTheme } from '../../theme/themes/macro-light';
import { applyTheme } from '../../theme/utils/themeUtils';
import { CalendarFileAgenda } from '../views/calendar-file-agenda';

document.documentElement.dataset.touchDevice = String(
  navigator.maxTouchPoints > 0
);
applyTheme(macroLightTheme.id);

const root = document.getElementById('root');
if (root) render(() => <CalendarFileAgenda />, root);
