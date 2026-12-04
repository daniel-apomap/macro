import { t } from '@app/lib/i18n';
import { EditorState } from '@codemirror/state';

/** CodeMirror owns these phrase IDs and interpolates its `$` parameters. */
export function interfacePhrases() {
  return EditorState.phrases.of({
    'Go to line': t('editorControls.goToLine'),
    go: t('editorControls.go'),
    close: t('common.close'),
    'Control character': t('editorControls.controlCharacter'),
    Completions: t('editorControls.completions'),
    Diagnostics: t('editorControls.diagnostics'),
    'No diagnostics': t('editorControls.noDiagnostics'),
    'Fold line': t('editorControls.foldLine'),
    'Unfold line': t('editorControls.unfoldLine'),
    'Folded lines': t('editorControls.foldedLines'),
    'Unfolded lines': t('editorControls.unfoldedLines'),
    'folded code': t('editorControls.foldedCode'),
    unfold: t('editorControls.unfold'),
    to: t('editorControls.rangeTo'),
    'current match': t('editorControls.currentMatch'),
    'on line': t('editorControls.onLine'),
    'Selection deleted': t('editorControls.selectionDeleted'),
    'replaced match on line $': t('editorControls.replacedOnLine', {
      line: '$',
    }),
    'replaced $ matches': t('editorControls.replacedMatches', { total: '$' }),
  });
}
