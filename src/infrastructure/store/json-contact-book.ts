import { readFile } from 'node:fs/promises';
import type { ContactBook } from '../../domain/ports.js';
import { writeFileAtomic } from '../fs.js';

/** Nomes de contatos num JSON simples (`{ "<jid>": "<nome>" }`), gravado com atraso para agrupar mudanças. */
export class JsonContactBook implements ContactBook {
  private names?: Map<string, string>;
  private pending?: NodeJS.Timeout;

  constructor(
    private readonly file: string,
    private readonly flushDelayMs = 2_000,
  ) {}

  async nameOf(jid: string): Promise<string | undefined> {
    return (await this.load()).get(jid);
  }

  async remember(entries: Array<{ jid: string; name: string }>): Promise<string[]> {
    const names = await this.load();
    const changed: string[] = [];
    for (const { jid, name } of entries) {
      const clean = name.trim();
      if (!jid || !clean || names.get(jid) === clean) continue;
      names.set(jid, clean);
      changed.push(jid);
    }
    if (changed.length > 0 && !this.pending) this.pending = setTimeout(() => void this.flush(), this.flushDelayMs);
    return changed;
  }

  async flush(): Promise<void> {
    if (this.pending) clearTimeout(this.pending);
    this.pending = undefined;
    if (this.names) await writeFileAtomic(this.file, `${JSON.stringify(Object.fromEntries(this.names), null, 2)}\n`);
  }

  private async load(): Promise<Map<string, string>> {
    if (this.names) return this.names;
    const raw = await readFile(this.file, 'utf8').catch(() => '{}');
    this.names = new Map(Object.entries(JSON.parse(raw) as Record<string, string>));
    return this.names;
  }
}
