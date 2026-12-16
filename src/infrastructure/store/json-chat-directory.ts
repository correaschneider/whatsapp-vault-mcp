import { readFile } from 'node:fs/promises';
import { mergeChat, type Chat } from '../../domain/chat.js';
import type { ChatDirectory } from '../../domain/ports.js';
import { writeFileAtomic } from '../fs.js';

/** Conversas conhecidas (só id, tipo, nome e última atividade; nada de conteúdo). */
export class JsonChatDirectory implements ChatDirectory {
  private chats?: Map<string, Chat>;
  private pending?: NodeJS.Timeout;

  constructor(
    private readonly file: string,
    private readonly flushDelayMs = 2_000,
  ) {}

  async upsert(chats: Chat[]): Promise<void> {
    const all = await this.load();
    for (const chat of chats) all.set(chat.id, mergeChat(all.get(chat.id), chat));
    this.scheduleFlush();
  }

  async get(chatId: string): Promise<Chat | undefined> {
    return (await this.load()).get(chatId);
  }

  async list(): Promise<Chat[]> {
    return [...(await this.load()).values()];
  }

  async flush(): Promise<void> {
    if (this.pending) clearTimeout(this.pending);
    this.pending = undefined;
    if (this.chats) await writeFileAtomic(this.file, `${JSON.stringify([...this.chats.values()], null, 2)}\n`);
  }

  private scheduleFlush(): void {
    if (this.pending) return;
    this.pending = setTimeout(() => void this.flush(), this.flushDelayMs);
  }

  private async load(): Promise<Map<string, Chat>> {
    if (this.chats) return this.chats;
    const raw = await readFile(this.file, 'utf8').catch(() => '[]');
    this.chats = new Map((JSON.parse(raw) as Chat[]).map((c) => [c.id, c]));
    return this.chats;
  }
}
