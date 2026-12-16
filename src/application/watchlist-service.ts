import type { Watchlist } from '../domain/watchlist.js';
import type { WatchlistRepository } from '../domain/ports.js';

/** Mantém a lista de conversas lidas em memória e no disco. */
export class WatchlistService {
  private cached?: Watchlist;
  private readonly listeners: Array<(chatId: string) => Promise<unknown>> = [];

  constructor(private readonly repository: WatchlistRepository) {}

  async current(): Promise<Watchlist> {
    this.cached ??= await this.repository.load();
    return this.cached;
  }

  /** Chamado quando uma conversa entra na lista (para arquivar o que já se tem dela). */
  onAdded(listener: (chatId: string) => Promise<unknown>): void {
    this.listeners.push(listener);
  }

  /** Define de uma vez quais conversas são lidas. Devolve as que entraram. */
  async replace(chatIds: string[]): Promise<string[]> {
    const watchlist = await this.current();
    const wanted = new Set(chatIds);
    for (const id of watchlist.toArray()) if (!wanted.has(id)) watchlist.remove(id);
    const added = chatIds.filter((id) => watchlist.add(id));
    await this.repository.save(watchlist);
    for (const id of added) for (const listener of this.listeners) await listener(id);
    return added;
  }

  async setWatched(chatId: string, watched: boolean): Promise<boolean> {
    const watchlist = await this.current();
    const changed = watched ? watchlist.add(chatId) : watchlist.remove(chatId);
    if (!changed) return false;
    await this.repository.save(watchlist);
    if (watched) for (const listener of this.listeners) await listener(chatId);
    return true;
  }
}
