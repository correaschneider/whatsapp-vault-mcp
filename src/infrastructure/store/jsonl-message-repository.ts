import { appendFile, mkdir, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { ChatMessage } from '../../domain/message.js';
import type { MessageRepository } from '../../domain/ports.js';
import { writeFileAtomic } from '../fs.js';

/**
 * Mensagens em JSON Lines, um arquivo por conversa (só das conversas lidas pelo bot).
 * Cada gravação é um append; a última linha de cada id vale. O arquivo é compactado
 * quando as versões antigas passam do dobro das mensagens.
 */
export class JsonlMessageRepository implements MessageRepository {
  private readonly cache = new Map<string, Map<string, ChatMessage>>();
  private readonly lines = new Map<string, number>();

  constructor(private readonly dir: string) {}

  async save(message: ChatMessage): Promise<void> {
    const chat = await this.load(message.chatId);
    chat.set(message.id, message);
    await mkdir(this.dir, { recursive: true });
    await appendFile(this.file(message.chatId), `${JSON.stringify(message)}\n`, 'utf8');
    const count = (this.lines.get(message.chatId) ?? 0) + 1;
    this.lines.set(message.chatId, count);
    if (count > chat.size * 2 + 100) await this.compact(message.chatId, chat);
  }

  async find(chatId: string, messageId: string): Promise<ChatMessage | undefined> {
    return (await this.load(chatId)).get(messageId);
  }

  async listByChat(chatId: string, options: { since?: number; until?: number; limit?: number } = {}): Promise<ChatMessage[]> {
    const all = [...(await this.load(chatId)).values()]
      .filter((m) => (options.since === undefined || m.sentAt >= options.since) && (options.until === undefined || m.sentAt < options.until))
      .sort((a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id));
    return options.limit !== undefined ? all.slice(-options.limit) : all;
  }

  /** Conversas que já têm mensagens guardadas. */
  async chatIds(): Promise<string[]> {
    const files = await readdir(this.dir).catch(() => [] as string[]);
    return files.filter((f) => f.endsWith('.jsonl')).map((f) => decodeURIComponent(f.slice(0, -'.jsonl'.length)));
  }

  private async load(chatId: string): Promise<Map<string, ChatMessage>> {
    const cached = this.cache.get(chatId);
    if (cached) return cached;
    const chat = new Map<string, ChatMessage>();
    const raw = await readFile(this.file(chatId), 'utf8').catch((err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return '';
      throw err;
    });
    let count = 0;
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const m = JSON.parse(line) as ChatMessage;
        chat.set(m.id, m);
        count++;
      } catch {
        // Linha cortada por queda no meio de uma gravação: ignora, a próxima versão a substitui.
      }
    }
    this.cache.set(chatId, chat);
    this.lines.set(chatId, count);
    return chat;
  }

  private async compact(chatId: string, chat: Map<string, ChatMessage>): Promise<void> {
    const content = [...chat.values()].map((m) => JSON.stringify(m)).join('\n');
    await writeFileAtomic(this.file(chatId), content ? `${content}\n` : '');
    this.lines.set(chatId, chat.size);
  }

  private file(chatId: string): string {
    return path.join(this.dir, `${encodeURIComponent(chatId)}.jsonl`);
  }
}
