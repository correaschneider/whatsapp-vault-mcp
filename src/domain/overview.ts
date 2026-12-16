import { dayOf } from './day.js';
import type { ChatMessage, Sender } from './message.js';

export interface Participant {
  readonly sender: Sender;
  readonly messages: number;
  readonly lastAt: number;
}

/** Resumo de uma conversa: quem participa e em quais dias houve mensagem. */
export interface ChatOverview {
  /** Dias (`AAAA-MM-DD`), do mais recente para o mais antigo. */
  readonly days: string[];
  /** Participantes (sem o próprio usuário), quem falou mais por último primeiro. */
  readonly participants: Participant[];
  readonly lastMessageAt?: number;
}

export function summarize(messages: ChatMessage[], timeZone: string): ChatOverview {
  const days = new Set<string>();
  const people = new Map<string, Participant>();
  let lastMessageAt: number | undefined;
  for (const m of messages) {
    days.add(dayOf(m.sentAt, timeZone));
    lastMessageAt = Math.max(lastMessageAt ?? 0, m.sentAt);
    if (m.fromMe) continue;
    const current = people.get(m.sender.id);
    people.set(m.sender.id, {
      sender: !current || m.sentAt >= current.lastAt ? m.sender : current.sender,
      messages: (current?.messages ?? 0) + 1,
      lastAt: Math.max(current?.lastAt ?? 0, m.sentAt),
    });
  }
  return {
    days: [...days].sort().reverse(),
    participants: [...people.values()].sort((a, b) => b.messages - a.messages || b.lastAt - a.lastAt),
    ...(lastMessageAt !== undefined && { lastMessageAt }),
  };
}
