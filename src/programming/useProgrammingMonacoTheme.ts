import { useCallback, useEffect, useRef } from 'react';
import type { CodeEditor } from '@grafana/ui';

type EditorMount = NonNullable<React.ComponentProps<typeof CodeEditor>['onEditorDidMount']>;
type MonacoInstance = Parameters<EditorMount>[1];
const registeredThemes = new WeakSet<MonacoInstance>();

export function useProgrammingMonacoTheme(theme?: 'dark' | 'light'): EditorMount {
  const monacoRef = useRef<MonacoInstance>();
  const themeName = theme === 'light' ? 'pims-programming-light' : 'pims-programming-dark';

  const ensureAndSetTheme = useCallback((monaco: MonacoInstance | undefined) => {
    if (!monaco || !theme) {
      return;
    }
    const editorApi = monaco.editor as unknown as {
      defineTheme?: (name: string, data: Record<string, unknown>) => void;
      setTheme: (name: string) => void;
    };
    if (typeof editorApi.defineTheme === 'function' && !registeredThemes.has(monaco)) {
      editorApi.defineTheme('pims-programming-dark', {
        base: 'vs-dark',
        inherit: true,
        rules: [],
        colors: {
          'editor.background': '#0f1722',
          'editorGutter.background': '#0f1722',
          'editorLineNumber.foreground': '#8f9bad',
          'editor.selectionBackground': '#72345c',
          'minimap.background': '#0f1722',
        },
      });
      editorApi.defineTheme('pims-programming-light', {
        base: 'vs',
        inherit: true,
        rules: [],
        colors: {
          'editor.background': '#ffffff',
          'editorGutter.background': '#ffffff',
          'editorLineNumber.foreground': '#52647a',
          'editor.selectionBackground': '#efcde5',
          'minimap.background': '#ffffff',
        },
      });
      registeredThemes.add(monaco);
    }
    editorApi.setTheme(themeName);
  }, [theme, themeName]);

  useEffect(() => {
    ensureAndSetTheme(monacoRef.current);
  }, [ensureAndSetTheme]);

  return useCallback((_editor, monaco) => {
    monacoRef.current = monaco;
    ensureAndSetTheme(monaco);
  }, [ensureAndSetTheme]);
}
