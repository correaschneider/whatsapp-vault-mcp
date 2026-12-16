import type { Chat } from '../../domain/chat.js';
import { timeOf } from '../../domain/day.js';
import { describeContent, excerpt, type ChatMessage } from '../../domain/message.js';

/**
 * Nota de um dia de conversa, em Markdown do Obsidian. Cada mensagem é um bloco com
 * id próprio (`^id`), para ser citada de outras notas com `[[nota#^id]]`.
 */
export function renderDayNote(chat: Chat, day: string, messages: ChatMessage[], timeZone: string): string {
  const [year, month, date] = day.split('-');
  const header = [
    '---',
    `conversa: ${yamlString(chat.name)}`,
    `conversa_id: ${yamlString(chat.id)}`,
    `tipo: ${chat.kind === 'group' ? 'grupo' : 'pessoa'}`,
    `data: ${day}`,
    `mensagens: ${messages.length}`,
    'tags: [whatsapp]',
    '---',
    '',
    '%% Nota gerada pelo whatsapp-vault-mcp: é reescrita a cada mensagem nova, edições manuais se perdem. %%',
    '',
    `# ${chat.name} · ${date}/${month}/${year}`,
    '',
  ];
  return [...header, ...messages.map((m) => renderMessage(m, timeZone))].join('\n');
}

function renderMessage(message: ChatMessage, timeZone: string): string {
  const who = message.fromMe ? `${message.sender.name} (eu)` : message.sender.name;
  const edited = message.editedAt && !message.deleted ? ' *(editada)*' : '';
  const lines = [`**${timeOf(message.sentAt, timeZone)} · ${escapeInline(who)}**${edited}`];
  if (message.quoted) {
    const author = message.quoted.senderName ? `${escapeInline(message.quoted.senderName)}: ` : '';
    lines.push(`↪ *em resposta a ${author}«${escapeInline(message.quoted.excerpt) || '…'}»*`);
  }
  const body = describeContent(message)
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0)
    .map(escapeLineStart);
  lines.push(...(body.length > 0 ? body : ['[sem conteúdo]']));
  lines[lines.length - 1] += ` ^${blockId(message.id)}`;
  return `${lines.join('\n')}\n`;
}

/** Ids de bloco do Obsidian aceitam só letras, números e hífen. */
export function blockId(messageId: string): string {
  return `m-${messageId.replace(/[^A-Za-z0-9-]/g, '')}`;
}

/** Evita que uma linha do texto vire título, citação, lista ou bloco de código. */
function escapeLineStart(line: string): string {
  return /^\s*([#>\-*+]|\d+\.|```|---|%%)/.test(line) ? `\\${line.trimStart()}` : line;
}

function escapeInline(text: string): string {
  return excerpt(text, 200).replace(/([*_`[\]])/g, '\\$1');
}

function yamlString(value: string): string {
  return JSON.stringify(value);
}
