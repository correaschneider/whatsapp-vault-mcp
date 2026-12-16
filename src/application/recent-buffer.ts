import type { ChatMessage } from '../domain/message.js';

/**
 * Mensagens recentes de conversas que ainda NÃO são lidas pelo bot, só em memória.
 * Servem para que, ao incluir uma conversa na lista, os últimos dias já entrem no
 * arquivo. Nada daqui é gravado em disco; some ao reiniciar o serviço.
 */
export class RecentBuffer {
  private readonly byChat = new Map<string, Map<string, ChatMessage>>();

  constructor(
    private readonly maxAgeMs: number,
    private readonly maxPerChat: number,
  ) {}

  add(message: ChatMessage, now: number): void {
    if (now - message.sentAt > this.maxAgeMs) return;
    let chat = this.byChat.get(message.chatId);
    if (!chat) this.byChat.set(message.chatId, (chat = new Map()));
    chat.set(message.id, message);
    if (chat.size > this.maxPerChat) {
      const oldest = [...chat.values()].sort((a, b) => a.sentAt - b.sentAt).slice(0, chat.size - this.maxPerChat);
      for (const m of oldest) chat.delete(m.id);
    }
  }

  /** Entrega e esquece as mensagens guardadas da conversa. */
  take(chatId: string, now: number): ChatMessage[] {
    const chat = this.byChat.get(chatId);
    this.byChat.delete(chatId);
    return [...(chat?.values() ?? [])].filter((m) => now - m.sentAt <= this.maxAgeMs);
  }
}
