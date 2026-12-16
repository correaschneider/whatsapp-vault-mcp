import type { Chat } from './chat.js';
import type { ChatMessage, MessageChange } from './message.js';
import type { ChatOverview } from './overview.js';
import type { Watchlist } from './watchlist.js';

export interface MessageRepository {
  /** Grava ou substitui pela chave (conversa, id). */
  save(message: ChatMessage): Promise<void>;
  find(chatId: string, messageId: string): Promise<ChatMessage | undefined>;
  /** Mensagens da conversa em ordem cronológica, as mais recentes por último. */
  listByChat(chatId: string, options?: { since?: number; until?: number; limit?: number }): Promise<ChatMessage[]>;
}

export interface ChatDirectory {
  upsert(chats: Chat[]): Promise<void>;
  get(chatId: string): Promise<Chat | undefined>;
  list(): Promise<Chat[]>;
}

/** Nomes conhecidos das pessoas (agenda do celular ou nome de perfil), por JID. */
export interface ContactBook {
  nameOf(jid: string): Promise<string | undefined>;
  /** Devolve os JIDs cujo nome mudou. */
  remember(entries: Array<{ jid: string; name: string }>): Promise<string[]>;
}

export interface WatchlistRepository {
  load(): Promise<Watchlist>;
  save(watchlist: Watchlist): Promise<void>;
}

/** Onde as conversas viram notas legíveis (o vault do Obsidian). */
export interface ConversationArchive {
  /** Reescreve a nota do dia com todas as mensagens daquele dia. */
  writeDay(chat: Chat, day: string, messages: ChatMessage[]): Promise<void>;
  /** Reescreve a nota-resumo da conversa (participantes e dias). */
  writeOverview(chat: Chat, overview: ChatOverview): Promise<void>;
}

export interface OutgoingMessage {
  readonly chatId: string;
  readonly text: string;
  readonly replyTo?: ChatMessage;
}

/** A conexão com o WhatsApp. */
export interface MessagingGateway {
  send(message: OutgoingMessage): Promise<ChatMessage>;
}

/** Mensagens recebidas ou alteradas, como chegam da conexão. */
export interface InboundBatch {
  readonly messages: ChatMessage[];
  readonly changes: MessageChange[];
  /** Vieram da sincronização de histórico (não em tempo real). */
  readonly fromHistory: boolean;
}

export interface Clock {
  now(): number;
}
