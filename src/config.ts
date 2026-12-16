import path from 'node:path';

export interface AppConfig {
  readonly dataDir: string;
  readonly vaultDir: string;
  /** Pasta de notas de pessoas do vault (opcional), para ligar quem fala às notas dessas pessoas. */
  readonly peopleDir?: string;
  readonly timeZone: string;
  readonly httpHost: string;
  readonly httpPort: number;
  readonly publicUrl: string;
  readonly mcpToken: string;
  readonly historyDays: number;
  /** Palavras que pedem atenção quando aparecem numa mensagem (ex.: o próprio nome). */
  readonly attentionKeywords: string[];
  readonly send: { minIntervalMs: number; maxPerHour: number; maxLength: number };
  readonly logLevel: string;
  readonly baileysLogLevel: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const required = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Variável de ambiente ${name} é obrigatória (veja .env.example).`);
    return value;
  };
  const number = (name: string, fallback: number) => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) throw new Error(`${name} deve ser um número positivo.`);
    return value;
  };
  const mcpToken = required('MCP_TOKEN');
  if (mcpToken.length < 24) throw new Error('MCP_TOKEN deve ter pelo menos 24 caracteres (gere com: openssl rand -hex 32).');
  const httpPort = number('HTTP_PORT', 8790);

  return {
    dataDir: path.resolve(env.DATA_DIR ?? 'data'),
    vaultDir: path.resolve(required('VAULT_DIR')),
    ...(env.PEOPLE_DIR?.trim() && { peopleDir: path.resolve(env.PEOPLE_DIR.trim()) }),
    timeZone: env.TZ?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone,
    httpHost: env.HTTP_HOST?.trim() || '0.0.0.0',
    httpPort,
    publicUrl: env.PUBLIC_URL?.trim() || `http://127.0.0.1:${httpPort}`,
    mcpToken,
    historyDays: number('HISTORY_DAYS', 7),
    attentionKeywords: (env.ATTENTION_KEYWORDS ?? '').split(',').map((k) => k.trim()).filter(Boolean),
    send: {
      minIntervalMs: number('SEND_MIN_INTERVAL_SECONDS', 15) * 1000,
      maxPerHour: number('SEND_MAX_PER_HOUR', 20),
      maxLength: number('SEND_MAX_LENGTH', 4000),
    },
    logLevel: env.LOG_LEVEL?.trim() || 'info',
    baileysLogLevel: env.BAILEYS_LOG_LEVEL?.trim() || 'warn',
  };
}
