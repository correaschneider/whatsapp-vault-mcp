import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { canonicalPhone } from '../../domain/chat.js';

export interface PersonLookup {
  readonly name: string;
  readonly phone?: string;
}

/** Acha a nota de uma pessoa no vault; devolve o nome da nota (para `[[...]]`). */
export interface PeopleLinker {
  noteFor(person: PersonLookup): Promise<string | undefined>;
}

const PHONE_LINE = /(whats|telefone|celular|fone|phone|tel\b)/i;
const PHONE = /\+?\d[\d\s().-]{8,}\d/g;

/**
 * Índice das notas de pessoas de uma pasta do vault, casando pelo número (linhas com
 * "telefone", "whatsapp", "celular"… ou chaves do frontmatter com esses nomes) e, na
 * falta dele, pelo nome exato do arquivo ou de um alias. Nome que casa com mais de uma
 * nota não vira link. Relido quando a pasta muda (no máximo a cada `refreshMs`).
 */
export class ObsidianPeopleIndex implements PeopleLinker {
  private byPhone = new Map<string, string>();
  private byName = new Map<string, string | null>();
  private loadedAt = 0;
  private dirMtime = 0;

  constructor(
    private readonly dir: string,
    private readonly refreshMs = 60_000,
  ) {}

  async noteFor(person: PersonLookup): Promise<string | undefined> {
    await this.refresh();
    if (person.phone) {
      const note = this.byPhone.get(canonicalPhone(person.phone));
      if (note) return note;
    }
    // Só nome completo: um "Lucas" qualquer não pode virar link para o Lucas do vault.
    const name = normalize(person.name);
    return name.includes(' ') ? (this.byName.get(name) ?? undefined) : undefined;
  }

  private async refresh(): Promise<void> {
    const now = Date.now();
    if (this.loadedAt && now - this.loadedAt < this.refreshMs) return;
    this.loadedAt = now;
    const mtime = (await stat(this.dir).catch(() => undefined))?.mtimeMs ?? 0;
    const files = await this.markdownFiles(this.dir);
    const latest = Math.max(mtime, ...(await Promise.all(files.map(async (f) => (await stat(f)).mtimeMs))));
    if (latest === this.dirMtime) return;
    this.dirMtime = latest;

    const byPhone = new Map<string, string>();
    const byName = new Map<string, string | null>();
    const addName = (name: string, note: string) => {
      const key = normalize(name);
      if (!key) return;
      byName.set(key, byName.has(key) && byName.get(key) !== note ? null : note);
    };
    for (const file of files) {
      const note = path.basename(file, '.md');
      const content = await readFile(file, 'utf8');
      addName(note, note);
      for (const alias of aliasesOf(content)) addName(alias, note);
      for (const phone of phonesOf(content)) if (!byPhone.has(phone)) byPhone.set(phone, note);
    }
    this.byPhone = byPhone;
    this.byName = byName;
  }

  private async markdownFiles(dir: string): Promise<string[]> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const nested = await Promise.all(
      entries.map((e) => {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) return this.markdownFiles(full);
        return Promise.resolve(e.isFile() && e.name.endsWith('.md') ? [full] : []);
      }),
    );
    return nested.flat();
  }
}

export function phonesOf(content: string): string[] {
  const phones = new Set<string>();
  for (const line of content.split('\n')) {
    if (!PHONE_LINE.test(line)) continue;
    for (const match of line.matchAll(PHONE)) {
      const digits = match[0].replace(/\D/g, '');
      if (digits.length >= 10 && digits.length <= 15) phones.add(canonicalPhone(digits));
    }
  }
  return [...phones];
}

function aliasesOf(content: string): string[] {
  const front = /^---\n([\s\S]*?)\n---/.exec(content)?.[1];
  if (!front) return [];
  const block = /^aliases:\s*(.*)\n((?:\s+-\s*.*\n?)*)/m.exec(front);
  if (!block) return [];
  const inline = block[1]?.trim().replace(/^\[|\]$/g, '') ?? '';
  const items = [...inline.split(','), ...(block[2] ?? '').split('\n').map((l) => l.replace(/^\s*-\s*/, ''))];
  return items.map((a) => a.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
