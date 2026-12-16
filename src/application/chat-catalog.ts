import type { Chat, ChatKind } from '../domain/chat.js';
import { DomainError } from '../domain/errors.js';
import type { ChatDirectory } from '../domain/ports.js';
import type { WatchlistService } from './watchlist-service.js';

export interface ChatView extends Chat {
  readonly watched: boolean;
}

/** Consulta às conversas conhecidas e resolução de "qual conversa" a partir do que o usuário disse. */
export class ChatCatalog {
  constructor(
    private readonly directory: ChatDirectory,
    private readonly watchlist: WatchlistService,
  ) {}

  async record(chats: Chat[]): Promise<void> {
    if (chats.length > 0) await this.directory.upsert(chats);
  }

  async list(filter: { kind?: ChatKind; watchedOnly?: boolean; search?: string } = {}): Promise<ChatView[]> {
    const watchlist = await this.watchlist.current();
    const search = filter.search ? normalize(filter.search) : undefined;
    return (await this.directory.list())
      .map((chat) => ({ ...chat, watched: watchlist.includes(chat.id) }))
      .filter((c) => !filter.kind || c.kind === filter.kind)
      .filter((c) => !filter.watchedOnly || c.watched)
      .filter((c) => !search || normalize(c.name).includes(search) || c.id.includes(search))
      .sort((a, b) => Number(b.watched) - Number(a.watched) || (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0) || a.name.localeCompare(b.name));
  }

  /**
   * Acha a conversa pelo JID, pelo número ou pelo nome (exato, depois parcial, sem
   * acento nem caixa). Ambiguidade é erro: nunca escolher sozinho para quem enviar.
   */
  async resolve(query: string): Promise<ChatView> {
    const all = await this.list();
    const q = query.trim();
    const byId = all.find((c) => c.id === q);
    if (byId) return byId;
    const digits = q.replace(/\D/g, '');
    if (digits.length >= 8 && digits.length === q.replace(/[\s+()-]/g, '').length) {
      const byPhone = all.filter((c) => c.kind === 'person' && c.id.startsWith(digits));
      if (byPhone.length === 1) return byPhone[0]!;
    }
    const n = normalize(q);
    const exact = all.filter((c) => normalize(c.name) === n);
    const candidates = exact.length > 0 ? exact : all.filter((c) => normalize(c.name).includes(n));
    if (candidates.length === 1) return candidates[0]!;
    if (candidates.length === 0) throw new DomainError(`Nenhuma conversa encontrada para "${query}".`);
    const names = candidates.slice(0, 10).map((c) => `${c.name} (${c.id})`).join('; ');
    throw new DomainError(`"${query}" é ambíguo, seja mais específico ou use o id: ${names}`);
  }
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}
