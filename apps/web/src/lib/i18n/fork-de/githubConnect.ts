import type { PartialDictionary } from '../dictionary';

export default {
  connecting: 'GitHub wird verbunden…',
  inBrowser: 'Schließen Sie die Verbindung mit GitHub in Ihrem Browser ab.',
  failed: 'GitHub wurde nicht verbunden.',
  tryAgain: 'Erneut versuchen',
  backToSettings: 'Zurück zu den Integrationen',
} satisfies NonNullable<PartialDictionary['githubConnect']>;
