import { readFile } from 'node:fs/promises';
import type { WatchlistRepository } from '../../domain/ports.js';
import { Watchlist } from '../../domain/watchlist.js';
import { writeFileAtomic } from '../fs.js';

interface WatchlistFile {
  chats: string[];
}

export class JsonWatchlistRepository implements WatchlistRepository {
  constructor(private readonly file: string) {}

  async load(): Promise<Watchlist> {
    const raw = await readFile(this.file, 'utf8').catch(() => undefined);
    if (!raw) return new Watchlist();
    const parsed = JSON.parse(raw) as Partial<WatchlistFile>;
    return new Watchlist(parsed.chats ?? []);
  }

  async save(watchlist: Watchlist): Promise<void> {
    const data: WatchlistFile = { chats: watchlist.toArray() };
    await writeFileAtomic(this.file, `${JSON.stringify(data, null, 2)}\n`);
  }
}
