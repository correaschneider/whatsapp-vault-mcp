import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { ChatCatalog, ChatView } from '../../application/chat-catalog.js';
import type { MessagingService } from '../../application/messaging-service.js';
import type { WatchlistService } from '../../application/watchlist-service.js';
import { dayOf, timeOf } from '../../domain/day.js';
import { DomainError } from '../../domain/errors.js';
import { describeContent, type ChatMessage } from '../../domain/message.js';
import type { ConnectionState } from '../whatsapp/baileys-connection.js';

export interface McpDependencies {
  readonly catalog: ChatCatalog;
  readonly messaging: MessagingService;
  readonly watchlist: WatchlistService;
  readonly connection: () => ConnectionState;
  readonly timeZone: string;
  readonly setupUrl: string;
}

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean };

/** Ferramentas MCP: um servidor novo por requisição (modo sem sessão). */
export function createMcpServer(deps: McpDependencies): McpServer {
  const server = new McpServer({ name: 'whatsapp-vault', version: '0.1.0' });

  server.registerTool(
    'whatsapp_status',
    { description: 'Estado da conexão com o WhatsApp e quantas conversas o bot lê.', inputSchema: {} },
    () =>
      run(async () => {
        const state = deps.connection();
        const watched = (await deps.watchlist.current()).toArray().length;
        const lines = [`Conexão: ${state.status}${state.phone ? ` (+${state.phone})` : ''}`, `Conversas lidas: ${watched}`];
        if (state.status !== 'open') lines.push(`Para parear, abra ${deps.setupUrl}`);
        return lines.join('\n');
      }),
  );

  server.registerTool(
    'list_chats',
    {
      description: 'Lista grupos e pessoas conhecidos, indicando quais o bot lê (arquiva no vault). Use para achar o nome/id de uma conversa.',
      inputSchema: {
        search: z.string().optional().describe('Trecho do nome ou do número'),
        kind: z.enum(['group', 'person']).optional(),
        watched_only: z.boolean().optional().describe('Só as conversas lidas pelo bot'),
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    ({ search, kind, watched_only, limit }) =>
      run(async () => {
        const chats = await deps.catalog.list({ search, kind, watchedOnly: watched_only });
        if (chats.length === 0) return 'Nenhuma conversa encontrada.';
        return chats.slice(0, limit ?? 50).map(formatChat).join('\n');
      }),
  );

  server.registerTool(
    'set_chat_watched',
    {
      description: 'Inclui ou tira uma conversa (grupo ou pessoa) da lista que o bot lê e arquiva no vault. Só use a pedido do usuário.',
      inputSchema: {
        chat: z.string().describe('Nome, número ou id da conversa'),
        watched: z.boolean(),
      },
    },
    ({ chat, watched }) =>
      run(async () => {
        const found = await deps.catalog.resolve(chat);
        const changed = await deps.watchlist.setWatched(found.id, watched);
        const verb = watched ? 'passou a ser lida' : 'deixou de ser lida';
        return changed ? `"${found.name}" ${verb}.` : `"${found.name}" já estava assim.`;
      }),
  );

  server.registerTool(
    'read_messages',
    {
      description: 'Lê as mensagens arquivadas de uma conversa lida pelo bot, da mais antiga para a mais recente. Cada linha traz o id da mensagem (para responder citando).',
      inputSchema: {
        chat: z.string().describe('Nome, número ou id da conversa'),
        since: z.string().optional().describe('Desde quando: data/hora ISO (2026-12-16T09:00) ou relativo (30m, 6h, 2d)'),
        limit: z.number().int().min(1).max(500).optional().describe('Máximo de mensagens (padrão 50, as mais recentes)'),
      },
    },
    ({ chat, since, limit }) =>
      run(async () => {
        const result = await deps.messaging.read(chat, { since: since ? parseSince(since) : undefined, limit });
        if (result.messages.length === 0) return `Nenhuma mensagem em "${result.chat.name}" no período.`;
        return [`${result.chat.name} (${result.chat.id})`, ...result.messages.map((m) => formatMessage(m, deps.timeZone))].join('\n');
      }),
  );

  server.registerTool(
    'send_message',
    {
      description:
        'Envia uma mensagem de texto pelo WhatsApp do usuário, opcionalmente respondendo (citando) uma mensagem. ' +
        'ATENÇÃO: envia do número pessoal do usuário. Só chame depois de mostrar ao usuário o texto exato e o destino e ele aprovar. ' +
        'Há limite de ritmo (poucos envios por hora).',
      inputSchema: {
        chat: z.string().describe('Nome, número ou id da conversa'),
        text: z.string().min(1),
        reply_to_message_id: z.string().optional().describe('Id da mensagem a citar, como aparece em read_messages'),
      },
    },
    ({ chat, text, reply_to_message_id }) =>
      run(async () => {
        const { chat: target, message } = await deps.messaging.send({ chat, text, replyToMessageId: reply_to_message_id });
        return `Enviada para "${target.name}" às ${timeOf(message.sentAt, deps.timeZone)} (id ${message.id}).`;
      }),
  );

  return server;
}

async function run(task: () => Promise<string>): Promise<ToolResult> {
  try {
    return { content: [{ type: 'text', text: await task() }] };
  } catch (err) {
    const text = err instanceof DomainError ? err.message : `Erro inesperado: ${err instanceof Error ? err.message : String(err)}`;
    return { content: [{ type: 'text', text }], isError: true };
  }
}

function formatChat(chat: ChatView): string {
  const kind = chat.kind === 'group' ? 'grupo' : 'pessoa';
  return `${chat.watched ? '[lida] ' : ''}${chat.name} · ${kind} · ${chat.id}`;
}

function formatMessage(m: ChatMessage, timeZone: string): string {
  const when = `${dayOf(m.sentAt, timeZone)} ${timeOf(m.sentAt, timeZone)}`;
  const reply = m.quoted ? ` (↪ ${m.quoted.senderName ?? 'mensagem'}: «${m.quoted.excerpt}»)` : '';
  const who = m.fromMe ? `${m.sender.name} (eu)` : m.sender.name;
  return `[${m.id}] ${when} ${who}${reply}: ${describeContent(m)}${m.editedAt ? ' (editada)' : ''}`;
}

/** `30m`, `6h`, `2d` ou data ISO. */
export function parseSince(value: string, now = Date.now()): number {
  const relative = /^(\d+)\s*([mhd])$/i.exec(value.trim());
  if (relative) {
    const unit = { m: 60_000, h: 3_600_000, d: 86_400_000 }[relative[2]!.toLowerCase() as 'm' | 'h' | 'd'];
    return now - Number(relative[1]) * unit;
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) throw new DomainError(`Não entendi "${value}" como data. Use ISO (2026-12-16T09:00) ou 30m/6h/2d.`);
  return parsed;
}
