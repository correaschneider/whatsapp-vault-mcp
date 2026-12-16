import type { Chat } from '../../domain/chat.js';
import { timeOf } from '../../domain/day.js';
import { describeContent, excerpt, type ChatMessage } from '../../domain/message.js';

/**
 * Nota de um dia de conversa, em Markdown do Obsidian. Cada mensagem é um bloco com
 * id próprio (`^id`), para ser citada de outras notas com `[[nota#^id]]`.
 */
/** Nome da nota da pessoa no vault, por JID de quem enviou (quando existe). */
export type PeopleLinks = ReadonlyMap<string, string>;

export function renderDayNote(chat: Chat, day: string, messages: ChatMessage[], timeZone: string, links: PeopleLinks = new Map()): string {
  const [year, month, date] = day.split('-');
  const header = [
    '---',
    `conversa: ${yamlString(chat.name)}`,
    `conversa_id: ${yamlString(chat.id)}`,
    `tipo: ${chat.kind === 'group' ? 'grupo' : 'pessoa'}`,
    `data: ${day}`,
    `mensagens: ${messages.length}`,
    ...peopleFrontmatter(chat, messages, links),
    'tags: [whatsapp]',
    '---',
    '',
    '%% Nota gerada pelo whatsapp-vault-mcp: é reescrita a cada mensagem nova, edições manuais se perdem. %%',
    '',
    `# ${chat.name} · ${date}/${month}/${year}`,
    '',
  ];
  return [...header, ...messages.map((m) => renderMessage(m, timeZone, links))].join('\n');
}

/** `pessoa` (conversa individual) e `pessoas` (quem falou no dia), como links para as notas de pessoas. */
function peopleFrontmatter(chat: Chat, messages: ChatMessage[], links: PeopleLinks): string[] {
  const lines: string[] = [];
  const own = links.get(chat.id);
  if (chat.kind === 'person' && own) lines.push(`pessoa: ${yamlString(`[[${own}]]`)}`);
  const notes = [...new Set(messages.filter((m) => !m.fromMe).map((m) => links.get(m.sender.id)).filter((n): n is string => Boolean(n)))];
  if (notes.length > 0) lines.push('pessoas:', ...notes.map((n) => `  - ${yamlString(`[[${n}]]`)}`));
  return lines;
}

/** `[[Nota|Nome]]` quando a pessoa tem nota no vault; senão o nome, escapado. */
export function personLabel(name: string, note: string | undefined): string {
  if (!note) return escapeInline(name);
  const display = excerpt(name, 200).replace(/[[\]|]/g, '');
  return display && display !== note ? `[[${note}|${display}]]` : `[[${note}]]`;
}

function renderMessage(message: ChatMessage, timeZone: string, links: PeopleLinks): string {
  const who = message.fromMe ? 'Eu' : personLabel(message.sender.name, links.get(message.sender.id));
  const edited = message.editedAt && !message.deleted ? ' *(editada)*' : '';
  const lines = [`**${timeOf(message.sentAt, timeZone)} · ${who}**${edited}`];
  if (message.quoted) {
    const quotedNote = message.quoted.senderId ? links.get(message.quoted.senderId) : undefined;
    const author = message.quoted.senderName ? `${personLabel(message.quoted.senderName, quotedNote)}: ` : '';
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

export function escapeInline(text: string): string {
  return excerpt(text, 200).replace(/([*_`[\]])/g, '\\$1');
}

export function yamlString(value: string): string {
  return JSON.stringify(value);
}
