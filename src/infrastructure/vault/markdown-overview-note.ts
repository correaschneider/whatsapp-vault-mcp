import type { Chat } from '../../domain/chat.js';
import { dayOf } from '../../domain/day.js';
import type { ChatOverview } from '../../domain/overview.js';
import { personLabel, yamlString, type PeopleLinks } from './markdown-day-note.js';

/**
 * Nota-resumo da conversa, na pasta dela: liga a conversa às notas das pessoas
 * (participantes) e lista os dias. É por ela que a nota de cada pessoa mostra, nos
 * backlinks, os grupos e conversas de que participa.
 */
export function renderOverviewNote(chat: Chat, overview: ChatOverview, timeZone: string, links: PeopleLinks = new Map()): string {
  const own = chat.kind === 'person' ? links.get(chat.id) : undefined;
  const linked = overview.participants.map((p) => links.get(p.sender.id)).filter((n): n is string => Boolean(n));
  const lines = [
    '---',
    `conversa: ${yamlString(chat.name)}`,
    `conversa_id: ${yamlString(chat.id)}`,
    `tipo: ${chat.kind === 'group' ? 'grupo' : 'pessoa'}`,
    ...(own ? [`pessoa: ${yamlString(`[[${own}]]`)}`] : []),
    ...(linked.length > 0 ? ['participantes:', ...[...new Set(linked)].map((n) => `  - ${yamlString(`[[${n}]]`)}`)] : []),
    ...(overview.lastMessageAt ? [`ultima_mensagem: ${dayOf(overview.lastMessageAt, timeZone)}`] : []),
    'tags: [whatsapp, whatsapp/conversa]',
    '---',
    '',
    '%% Nota gerada pelo whatsapp-vault-mcp: é reescrita a cada mensagem nova, edições manuais se perdem. %%',
    '',
    `# ${chat.name}`,
    '',
  ];
  if (chat.kind === 'person') {
    lines.push(`Conversa individual com ${own ? `[[${own}]]` : 'esta pessoa'}.`, '');
  } else {
    lines.push('## Participantes', '');
    if (overview.participants.length === 0) lines.push('Ninguém além de mim escreveu ainda.');
    for (const p of overview.participants) {
      const last = dayOf(p.lastAt, timeZone).split('-').reverse().join('/');
      lines.push(`- ${personLabel(p.sender.name, links.get(p.sender.id))} · ${p.messages} ${p.messages === 1 ? 'mensagem' : 'mensagens'} · última em ${last}`);
    }
    lines.push('');
  }
  lines.push('## Dias', '');
  for (const day of overview.days) lines.push(`- [${day.split('-').reverse().join('/')}](${day}.md)`);
  return `${lines.join('\n')}\n`;
}
