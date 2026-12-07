import { useCallback, useEffect, useRef } from 'react';
import type { CodeEditor } from '@grafana/ui';

type EditorMount = NonNullable<React.ComponentProps<typeof CodeEditor>['onEditorDidMount']>;
type MonacoInstance = Parameters<EditorMount>[1];

function registerAndApplyTheme(monaco: MonacoInstance, theme: 'dark' | 'light', themeName: string) {
  monaco.editor.defineTheme(themeName, {
    base: theme === 'light' ? 'vs' : 'vs-dark',
    inherit: true,
    rules: [],
    colors: theme === 'light' ? {
      'editor.background': '#ffffff',
      'editor.foreground': '#1b2b35',
      'editorGutter.background': '#f5f7f8',
      'editorLineNumber.foreground': '#73838c',
      'editorLineNumber.activeForeground': '#243b48',
      'editor.selectionBackground': '#add6ff',
    } : {
      'editor.background': '#111b24',
      'editor.foreground': '#e8f1f7',
      'editorGutter.background': '#111b24',
      'editorLineNumber.foreground': '#8297a4',
      'editorLineNumber.activeForeground': '#e8f1f7',
      'editor.selectionBackground': '#264f78',
    },
  });
  monaco.editor.setTheme(themeName);
}

export function useProgrammingMonacoTheme(theme?: 'dark' | 'light'): EditorMount {
  const monacoRef = useRef<MonacoInstance>();
  const themeName = theme === 'light' ? 'grafana-light' : 'grafana-dark';

  const applyTheme = useCallback(() => {
    if (theme) {
      const monaco = monacoRef.current;
      if (!monaco) {return;}
      registerAndApplyTheme(monaco, theme, themeName);
    }
  }, [theme, themeName]);

  useEffect(() => {
    applyTheme();
  }, [applyTheme]);

  return useCallback((_editor, monaco) => {
    monacoRef.current = monaco;
    if (theme) {
      registerAndApplyTheme(monaco, theme, themeName);
    }
  }, [theme, themeName]);
}
