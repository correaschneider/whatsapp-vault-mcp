/**
 * Conversas que o bot lê. Fora desta lista nada é arquivado: a lista começa vazia e é
 * montada na configuração inicial (página de setup ou ferramenta do MCP).
 */
export class Watchlist {
  private readonly chatIds: Set<string>;

  constructor(chatIds: Iterable<string> = []) {
    this.chatIds = new Set(chatIds);
  }

  includes(chatId: string): boolean {
    return this.chatIds.has(chatId);
  }

  /** Devolve `true` quando a conversa entrou agora (não estava na lista). */
  add(chatId: string): boolean {
    if (this.chatIds.has(chatId)) return false;
    this.chatIds.add(chatId);
    return true;
  }

  remove(chatId: string): boolean {
    return this.chatIds.delete(chatId);
  }

  get isEmpty(): boolean {
    return this.chatIds.size === 0;
  }

  toArray(): string[] {
    return [...this.chatIds].sort();
  }
}
