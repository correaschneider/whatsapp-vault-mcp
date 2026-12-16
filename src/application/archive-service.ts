import { dayOf } from '../domain/day.js';
import { summarize } from '../domain/overview.js';
import { applyChange, type ChatMessage } from '../domain/message.js';
import type { ChatDirectory, Clock, ContactBook, ConversationArchive, InboundBatch, MessageRepository } from '../domain/ports.js';
import type { WatchlistService } from './watchlist-service.js';
import type { RecentBuffer } from './recent-buffer.js';
import type { AttentionFeed } from './attention-feed.js';
import { chatKindOf } from '../domain/chat.js';

/**
 * Caso de uso central: o que chega do WhatsApp vira mensagem guardada e nota do dia no
 * vault, só para as conversas da lista. As notas são uma projeção das mensagens
 * guardadas: cada alteração reescreve o dia inteiro, em ordem cronológica.
 */
export class ArchiveService {
  constructor(
    private readonly messages: MessageRepository,
    private readonly directory: ChatDirectory,
    private readonly contacts: ContactBook,
    private readonly archive: ConversationArchive,
    private readonly watchlist: WatchlistService,
    private readonly buffer: RecentBuffer,
    private readonly clock: Clock,
    private readonly timeZone: string,
    private readonly feed?: AttentionFeed,
  ) {}

  async handle(batch: InboundBatch): Promise<number> {
    const watchlist = await this.watchlist.current();
    const now = this.clock.now();
    const touched = new Map<string, Set<string>>();
    const touch = (m: ChatMessage) => {
      let days = touched.get(m.chatId);
      if (!days) touched.set(m.chatId, (days = new Set()));
      days.add(dayOf(m.sentAt, this.timeZone));
    };

    let archived = 0;
    for (const message of batch.messages) {
      if (!watchlist.includes(message.chatId)) {
        this.buffer.add(message, now);
        continue;
      }
      const existing = await this.messages.find(message.chatId, message.id);
      if (!existing && !batch.fromHistory) this.feed?.push(message);
      // Edição/apagamento já aplicados valem mais que uma cópia antiga reenviada pelo histórico.
      const merged = existing ? { ...message, text: existing.editedAt || existing.deleted ? existing.text : message.text, editedAt: existing.editedAt, deleted: existing.deleted } : message;
      await this.messages.save(merged);
      touch(merged);
      archived++;
    }

    for (const change of batch.changes) {
      if (!watchlist.includes(change.chatId)) continue;
      const existing = await this.messages.find(change.chatId, change.messageId);
      if (!existing) continue;
      const updated = applyChange(existing, change);
      await this.messages.save(updated);
      touch(updated);
    }

    await this.rewrite(touched);
    return archived;
  }

  /** Conversa recém-incluída na lista: arquiva o que estava no buffer em memória. */
  async backfill(chatId: string): Promise<number> {
    const messages = this.buffer.take(chatId, this.clock.now());
    if (messages.length === 0) return 0;
    return this.handle({ messages, changes: [], fromHistory: true });
  }

  /** Reescreve todas as notas das conversas lidas (ex.: depois de aprender nomes de contatos). */
  async rebuild(chatIds?: string[]): Promise<void> {
    const ids = chatIds ?? (await this.watchlist.current()).toArray();
    const touched = new Map<string, Set<string>>();
    for (const chatId of ids) {
      const days = new Set((await this.messages.listByChat(chatId)).map((m) => dayOf(m.sentAt, this.timeZone)));
      if (days.size > 0) touched.set(chatId, days);
    }
    await this.rewrite(touched);
  }

  private async rewrite(touched: Map<string, Set<string>>): Promise<void> {
    for (const [chatId, days] of touched) {
      const chat = (await this.directory.get(chatId)) ?? { id: chatId, kind: chatKindOf(chatId), name: chatId.split('@')[0] ?? chatId };
      for (const day of days) {
        const [since, until] = this.dayBounds(day);
        const messages = await this.messages.listByChat(chatId, { since, until });
        const sameDay = messages.filter((m) => dayOf(m.sentAt, this.timeZone) === day);
        await this.archive.writeDay(chat, day, await this.withCurrentNames(sameDay));
      }
      const all = await this.withCurrentNames(await this.messages.listByChat(chatId));
      await this.archive.writeOverview(chat, summarize(all, this.timeZone));
    }
  }

  /** Usa o nome mais recente conhecido de cada pessoa (mensagens antigas chegam sem nome de perfil). */
  private async withCurrentNames(messages: ChatMessage[]): Promise<ChatMessage[]> {
    return Promise.all(
      messages.map(async (m) => {
        const name = m.fromMe ? undefined : await this.contacts.nameOf(m.sender.id);
        const quotedName = m.quoted?.senderId && !m.quoted.senderName ? await this.contacts.nameOf(m.quoted.senderId) : undefined;
        if (!name && !quotedName) return m;
        return {
          ...m,
          sender: name ? { ...m.sender, name } : m.sender,
          ...(m.quoted && quotedName && { quoted: { ...m.quoted, senderName: quotedName } }),
        };
      }),
    );
  }

  /** Janela larga (±1 dia) que com certeza contém o dia no fuso configurado; o filtro fino vem depois. */
  private dayBounds(day: string): [number, number] {
    const midnightUtc = Date.parse(`${day}T00:00:00Z`);
    const DAY = 24 * 60 * 60 * 1000;
    return [midnightUtc - DAY, midnightUtc + 2 * DAY];
  }
}
