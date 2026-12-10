import '../../../src/index.css';
import { openSearchPanel } from '@codemirror/search';
import { EditorView } from '@codemirror/view';
import { createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import {
  type CodeBlockMode,
  CodeContent,
} from '../../../src/features/block-code/component/CodeContent';
import { CodeModeControl } from '../../../src/features/block-code/component/CodeModeControl';
import { setInterfaceLanguage } from '../../../src/lib/i18n/i18n';

function Fixture() {
  let host!: HTMLElement;
  const [mode, setMode] = createSignal<CodeBlockMode>('code');
  const [text, setText] = createSignal('<p>March März March</p>');
  return (
    <main ref={host}>
      <button onClick={() => setInterfaceLanguage('en')}>English</button>
      <button onClick={() => setInterfaceLanguage('de')}>Deutsch</button>
      <button
        onClick={() => {
          const element = host.querySelector<HTMLElement>('.cm-content');
          const view = element && EditorView.findFromDOM(element);
          if (view) openSearchPanel(view);
        }}
      >
        Open search panel
      </button>
      <CodeModeControl mode={mode()} onModeChange={setMode} />
      <CodeContent
        fileType="html"
        mode={mode()}
        text={text()}
        readOnly={false}
        onTextChange={setText}
        onSave={async () => {}}
      />
    </main>
  );
}

const root = document.getElementById('root');
if (root) render(Fixture, root);
