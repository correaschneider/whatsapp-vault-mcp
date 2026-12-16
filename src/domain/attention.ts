import { chatKindOf } from './chat.js';
import type { ChatMessage } from './message.js';

export type AttentionReason = 'mention' | 'reply_to_me' | 'direct_message' | 'keyword';

export interface AttentionProfile {
  /** JIDs do próprio usuário (telefone e LID). */
  readonly selfIds: readonly string[];
  /** Palavras que, citadas numa mensagem, pedem atenção (ex.: o próprio nome). */
  readonly keywords: readonly string[];
}

/**
 * Por que uma mensagem recebida pede a atenção do usuário (lista vazia = não pede, pelas
 * regras). Regras objetivas; a triagem por significado ("tem uma ação pra mim?") fica
 * para quem consome o feed.
 */
export function attentionReasons(message: ChatMessage, profile: AttentionProfile): AttentionReason[] {
  if (message.fromMe || message.deleted) return [];
  const reasons: AttentionReason[] = [];
  const me = new Set(profile.selfIds);
  if (message.mentions?.some((jid) => me.has(jid))) reasons.push('mention');
  if (message.quoted?.senderId && me.has(message.quoted.senderId)) reasons.push('reply_to_me');
  if (chatKindOf(message.chatId) === 'person') reasons.push('direct_message');
  const text = normalize(message.text);
  if (profile.keywords.some((k) => k && new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(normalize(k))}($|[^\\p{L}\\p{N}])`, 'u').test(text))) {
    reasons.push('keyword');
  }
  return reasons;
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
