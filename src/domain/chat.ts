export type ChatKind = 'group' | 'person';

/** Uma conversa do WhatsApp: um grupo ou a conversa individual com uma pessoa. */
export interface Chat {
  /** JID do WhatsApp (`...@g.us` para grupo, `...@s.whatsapp.net` ou `...@lid` para pessoa). */
  readonly id: string;
  readonly kind: ChatKind;
  readonly name: string;
  /** Última atividade conhecida (epoch ms), para ordenar listas. */
  readonly lastActivityAt?: number;
}

export function chatKindOf(chatId: string): ChatKind {
  return chatId.endsWith('@g.us') ? 'group' : 'person';
}

/** Só dígitos do número, a partir de um JID de pessoa (`5551999999999@s.whatsapp.net` → `5551999999999`). */
export function phoneFromJid(jid: string): string | undefined {
  if (!jid.endsWith('@s.whatsapp.net')) return undefined;
  return jid.split('@')[0]?.split(':')[0];
}

/** Junta o que se sabe sobre a mesma conversa, sem perder nome nem atividade mais recente. */
export function mergeChat(current: Chat | undefined, incoming: Chat): Chat {
  if (!current) return incoming;
  const name = isPlaceholderName(incoming) && !isPlaceholderName(current) ? current.name : incoming.name;
  const lastActivityAt = Math.max(current.lastActivityAt ?? 0, incoming.lastActivityAt ?? 0) || undefined;
  return { ...current, ...incoming, name, lastActivityAt };
}

function isPlaceholderName(chat: Chat): boolean {
  return !chat.name || chat.name === chat.id.split('@')[0];
}

/**
 * Forma canônica de um número para comparação. Celular brasileiro chega do WhatsApp
 * às vezes sem o nono dígito (55 + DDD + 8 dígitos) e às vezes com ele: os dois viram
 * a forma sem o 9, para casar com o número anotado em qualquer formato.
 */
export function canonicalPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 13 && digits.startsWith('55') && digits[4] === '9') return digits.slice(0, 4) + digits.slice(5);
  return digits;
}
