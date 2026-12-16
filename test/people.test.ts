import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { canonicalPhone } from '../src/domain/chat.js';
import { summarize } from '../src/domain/overview.js';
import { renderDayNote } from '../src/infrastructure/vault/markdown-day-note.js';
import { renderOverviewNote } from '../src/infrastructure/vault/markdown-overview-note.js';
import { ObsidianArchive } from '../src/infrastructure/vault/obsidian-archive.js';
import { ObsidianPeopleIndex, phonesOf } from '../src/infrastructure/vault/people-index.js';
import { message } from './fakes.js';

describe('telefones', () => {
  it('celular BR com e sem o nono dígito casam', () => {
    expect(canonicalPhone('+55 (38) 98813-4313')).toBe(canonicalPhone('553888134313'));
    expect(canonicalPhone('393349279072')).toBe('393349279072');
  });

  it('só lê números de linhas de telefone', () => {
    const note = '**Telefone/WhatsApp:** [+5538988134313](x) / [+39 334 927 9072](y)\nCPF 12345678901\n';
    expect(phonesOf(note).sort()).toEqual(['393349279072', '553888134313']);
  });
});

describe('ObsidianPeopleIndex', () => {
  let dir: string | undefined;
  afterEach(async () => dir && rm(dir, { recursive: true, force: true }));

  it('casa por telefone, por nome completo/alias e recusa nome solto ou ambíguo', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'people-'));
    await writeFile(path.join(dir, 'Ana Souza.md'), '---\naliases:\n  - Aninha Souza\n---\n**WhatsApp:** +55 51 99999-0000\n');
    await writeFile(path.join(dir, 'Lucas.md'), '# Lucas\n');
    await mkdir(path.join(dir, 'sub'));
    await writeFile(path.join(dir, 'sub', 'Bruno Lima.md'), '# Bruno\n');
    const index = new ObsidianPeopleIndex(dir, 0);
    expect(await index.noteFor({ name: '+555199990000', phone: '555199990000' })).toBe('Ana Souza');
    expect(await index.noteFor({ name: 'aninha souza' })).toBe('Ana Souza');
    expect(await index.noteFor({ name: 'Bruno Lima' })).toBe('Bruno Lima');
    expect(await index.noteFor({ name: 'Lucas' })).toBeUndefined();
  });
});

describe('notas com links de pessoas', () => {
  const ana = message({ id: 'A1', sender: { id: '555199990000@s.whatsapp.net', name: 'Ana', phone: '555199990000' } });
  const links = new Map([['555199990000@s.whatsapp.net', 'Ana Souza']]);

  it('nota do dia liga quem falou e lista no frontmatter', () => {
    const note = renderDayNote({ id: 'g@g.us', kind: 'group', name: 'Time' }, '2026-12-16', [ana, message({ id: 'B', sender: { id: 'x@s.whatsapp.net', name: 'Zé' } })], 'UTC', links);
    expect(note).toContain('**10:30 · [[Ana Souza|Ana]]**');
    expect(note).toContain('**10:30 · Zé**');
    expect(note).toContain('pessoas:\n  - "[[Ana Souza]]"');
  });

  it('resumo do grupo lista participantes com link e dias', () => {
    const overview = summarize([ana, message({ id: 'A2', sentAt: Date.parse('2026-12-15T10:00:00Z'), sender: ana.sender }), message({ id: 'M', fromMe: true })], 'UTC');
    expect(overview.days).toEqual(['2026-12-16', '2026-12-15']);
    const note = renderOverviewNote({ id: 'g@g.us', kind: 'group', name: 'Time' }, overview, 'UTC', links);
    expect(note).toContain('participantes:\n  - "[[Ana Souza]]"');
    expect(note).toContain('- [[Ana Souza|Ana]] · 2 mensagens · última em 16/12/2026');
    expect(note).toContain('- [16/12/2026](2026-12-16.md)');
  });

  it('conversa individual aponta para a nota da pessoa', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'vault-'));
    const people = { noteFor: async (p: { phone?: string }) => (p.phone === '555199990000' ? 'Ana Souza' : undefined) };
    const archive = new ObsidianArchive(root, 'UTC', people);
    const chat = { id: '555199990000@s.whatsapp.net', kind: 'person' as const, name: 'Ana' };
    await archive.writeOverview(chat, summarize([{ ...ana, chatId: chat.id }], 'UTC'));
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(path.join(root, 'Pessoas', 'Ana', 'Ana.md'), 'utf8')).toContain('pessoa: "[[Ana Souza]]"');
    await rm(root, { recursive: true, force: true });
  });
});
