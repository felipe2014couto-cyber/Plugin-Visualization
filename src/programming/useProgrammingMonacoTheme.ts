import { useCallback, useEffect, useRef } from 'react';
import type { CodeEditor } from '@grafana/ui';

type EditorMount = NonNullable<React.ComponentProps<typeof CodeEditor>['onEditorDidMount']>;
type MonacoInstance = Parameters<EditorMount>[1];

export function useProgrammingMonacoTheme(theme?: 'dark' | 'light'): EditorMount {
  const monacoRef = useRef<MonacoInstance>();
  const themeName = theme === 'light' ? 'grafana-light' : 'grafana-dark';

  const applyTheme = useCallback(() => {
    if (theme) {
      monacoRef.current?.editor.setTheme(themeName);
    }
  }, [theme, themeName]);

  useEffect(() => {
    applyTheme();
  }, [applyTheme]);

  return useCallback((_editor, monaco) => {
    monacoRef.current = monaco;
    if (theme) {
      monaco.editor.setTheme(themeName);
    }
  }, [theme, themeName]);
}
