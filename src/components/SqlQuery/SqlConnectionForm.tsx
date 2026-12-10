import React, { useState } from 'react';
import { css, cx } from '@emotion/css';
import { GrafanaTheme2 } from '@grafana/data';
import { useStyles2, Icon, Button, Input, Field, SecretInput } from '@grafana/ui';
import type { OracleConnectParams } from './oracleApi';

interface SqlConnectionFormProps {
  onConnect: (params: OracleConnectParams) => Promise<void>;
  isConnecting: boolean;
  error?: string;
  compact?: boolean;
}

export function SqlConnectionForm({ onConnect, isConnecting, error, compact = false }: SqlConnectionFormProps) {
  const styles = useStyles2(getStyles);
  
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) {
      return;
    }
    
    const submittedUsername = username.trim();
    const submittedPassword = password;
    await onConnect({ username: submittedUsername, password: submittedPassword });
    setPassword('');
  };

  return (
    <div className={cx(styles.container, compact && styles.compact)}>
      <div className={styles.header}>
        <Icon name="database" size="xxl" className={styles.icon} />
        <h2 className={styles.title}>Conexão SIP</h2>
        <p className={styles.subtitle}>Conecte-se ao SIP para executar consultas</p>
      </div>

      {error && (
        <div className={styles.errorAlert}>
          <Icon name="exclamation-triangle" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className={styles.form}>
        <Field label="Usuário" description="Usuário de acesso ao SIP">
          <Input
            value={username}
            onChange={(e) => setUsername(e.currentTarget.value)}
            placeholder="usuario"
            required
            autoComplete="username"
          />
        </Field>

        <Field label="Senha" description="A senha não será salva e não persistirá no painel">
          <SecretInput
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            placeholder="senha"
            required
            autoComplete="current-password"
            isConfigured={false} // Never hide behind "Configured" state
            onReset={() => setPassword('')}
          />
        </Field>

        <div className={styles.actions}>
          <Button type="submit" variant="primary" disabled={isConnecting || !username || !password}>
            {isConnecting ? 'Conectando...' : 'Conectar ao SIP'}
          </Button>
        </div>
      </form>
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => ({
  compact: css`
    height: auto;
    padding: 8px;
    border: 1px solid var(--border-color);
    border-radius: 6px;
    background: var(--panel-bg);

    & > :first-child {
      align-items: flex-start;
      margin-bottom: 8px;
      & > svg { display: none; }
      h2 { margin: 0; font-size: 14px; color: var(--text-primary); }
      p { font-size: 11px; }
    }

    form { padding: 8px; gap: 4px; }
    form label { font-size: 12px; }
    form input ~ button { color: var(--text-secondary); background: var(--button-bg); }
    form input ~ button:hover { color: var(--text-primary); background: var(--button-hover); }
    form button[type="submit"]:disabled { opacity: 0.55; cursor: not-allowed; }
  `,
  container: css`
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    min-width: 0;
    width: 100%;
    padding: ${theme.spacing(2)};
    height: 100%;
    overflow: hidden auto;
    color: var(--text-primary);
    background-color: var(--surface-secondary);
  `,
  header: css`
    display: flex;
    flex-direction: column;
    align-items: center;
    margin-bottom: ${theme.spacing(4)};
    text-align: center;
  `,
  icon: css`
    color: var(--accent);
    margin-bottom: ${theme.spacing(2)};
  `,
  title: css`
    margin: 0 0 ${theme.spacing(1)} 0;
  `,
  subtitle: css`
    margin: 0;
    color: var(--text-secondary);
  `,
  form: css`
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: ${theme.spacing(1)};
    min-width: 0;
    max-width: 100%;
    margin: 0 auto;
    width: 100%;
    color: var(--text-primary);
    
    /* Aumentar o fundo do form */
    background: var(--surface-primary);
    padding: ${theme.spacing(3)};
    border-radius: ${theme.shape.borderRadius(2)};
    border: 1px solid var(--border-color);

    & > * {
      box-sizing: border-box;
      min-width: 0;
      max-width: 100%;
      width: 100%;
    }

    input {
      box-sizing: border-box;
      width: 100%;
      color: var(--text-primary) !important;
      background: var(--input-bg) !important;
      border-color: var(--border-color) !important;
    }

    input::placeholder {
      color: var(--text-secondary) !important;
      opacity: 0.8 !important;
    }

    label, small {
      color: var(--text-secondary);
    }

    label {
      color: var(--text-primary) !important;
    }

    /* Grafana's Field renders descriptions in a nested span. Keep them
       readable in both themes instead of inheriting the dark input color. */
    & > div > div > label > span,
    & > div > label > span {
      color: var(--text-secondary) !important;
      opacity: 1 !important;
      font-size: 12px;
      line-height: 1.35;
    }

    & > div {
      color: var(--text-secondary);
    }
  `,
  actions: css`
    display: flex;
    justify-content: flex-end;
    margin-top: ${theme.spacing(2)};

    button {
      color: var(--accent-contrast) !important;
      background: var(--accent) !important;
      border-color: var(--accent) !important;
    }
  `,
  errorAlert: css`
    box-sizing: border-box;
    background-color: var(--surface-elevated);
    color: var(--danger);
    padding: ${theme.spacing(2)};
    border-radius: ${theme.shape.borderRadius(1)};
    border-left: 4px solid var(--danger);
    margin-bottom: ${theme.spacing(3)};
    display: flex;
    align-items: flex-start;
    gap: ${theme.spacing(1)};
    font-size: ${theme.typography.size.sm};
    min-width: 0;
    max-width: 100%;
    margin: 0 auto ${theme.spacing(3)} auto;
    width: 100%;
  `,
});
