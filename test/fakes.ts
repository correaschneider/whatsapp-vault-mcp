import type { Chat } from '../src/domain/chat.js';
import type { ChatMessage } from '../src/domain/message.js';
import type { ChatOverview } from '../src/domain/overview.js';
import type { ChatDirectory, ContactBook, ConversationArchive, MessageRepository, WatchlistRepository } from '../src/domain/ports.js';
import { Watchlist } from '../src/domain/watchlist.js';

export class MemoryMessages implements MessageRepository {
  readonly items = new Map<string, ChatMessage>();
  async save(m: ChatMessage) { this.items.set(`${m.chatId}/${m.id}`, m); }
  async find(chatId: string, id: string) { return this.items.get(`${chatId}/${id}`); }
  async listByChat(chatId: string, o: { since?: number; until?: number; limit?: number } = {}) {
    const all = [...this.items.values()]
      .filter((m) => m.chatId === chatId && (o.since === undefined || m.sentAt >= o.since) && (o.until === undefined || m.sentAt < o.until))
      .sort((a, b) => a.sentAt - b.sentAt);
    return o.limit ? all.slice(-o.limit) : all;
  }
}

export class MemoryDirectory implements ChatDirectory {
  readonly chats = new Map<string, Chat>();
  async upsert(chats: Chat[]) { for (const c of chats) this.chats.set(c.id, c); }
  async get(id: string) { return this.chats.get(id); }
  async list() { return [...this.chats.values()]; }
}

export class MemoryWatchlistRepo implements WatchlistRepository {
  constructor(public saved: string[] = []) {}
  async load() { return new Watchlist(this.saved); }
  async save(w: Watchlist) { this.saved = w.toArray(); }
}

export class MemoryContacts implements ContactBook {
  readonly names = new Map<string, string>();
  async nameOf(jid: string) { return this.names.get(jid); }
  async remember(entries: Array<{ jid: string; name: string }>) {
    for (const e of entries) this.names.set(e.jid, e.name);
    return entries.map((e) => e.jid);
  }
}

export class RecordingArchive implements ConversationArchive {
  readonly days = new Map<string, ChatMessage[]>();
  readonly overviews = new Map<string, ChatOverview>();
  async writeDay(chat: Chat, day: string, messages: ChatMessage[]) { this.days.set(`${chat.id}/${day}`, messages); }
  async writeOverview(chat: Chat, overview: ChatOverview) { this.overviews.set(chat.id, overview); }
}

export function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'ABC1',
    chatId: 'grupo@g.us',
    sender: { id: '5551999990000@s.whatsapp.net', name: 'Ana', phone: '5551999990000' },
    fromMe: false,
    sentAt: Date.parse('2026-12-16T10:30:00Z'),
    kind: 'text',
    text: 'oi',
    ...overrides,
  };
}
