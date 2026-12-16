import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { proto, type WAMessage } from '@whiskeysockets/baileys';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSince } from '../src/infrastructure/mcp/mcp-server.js';
import { JsonlMessageRepository } from '../src/infrastructure/store/jsonl-message-repository.js';
import { renderDayNote } from '../src/infrastructure/vault/markdown-day-note.js';
import { mapMessage, type MappingContext } from '../src/infrastructure/whatsapp/message-mapper.js';
import { message } from './fakes.js';

const ctx: MappingContext = {
  self: { id: '5551900000000@s.whatsapp.net', name: 'Eu' },
  nameOf: (jid) => (jid === '5551911111111@s.whatsapp.net' ? 'Bia' : undefined),
  phoneJidOf: (lid) => (lid === '123@lid' ? '5551911111111@s.whatsapp.net' : undefined),
};

describe('mapMessage', () => {
  it('mensagem de grupo com participante LID vira o telefone e traz a citação', () => {
    const raw = {
      key: { remoteJid: 'time@g.us', id: 'M1', fromMe: false, participant: '123@lid' },
      messageTimestamp: 1_765_880_000,
      pushName: 'Bia',
      message: {
        extendedTextMessage: {
          text: 'concordo',
          contextInfo: { stanzaId: 'M0', participant: '5551900000000@s.whatsapp.net', quotedMessage: { conversation: 'vamos às 15h?' } },
        },
      },
    } as WAMessage;
    const mapped = mapMessage(raw, ctx);
    expect(mapped).toMatchObject({
      type: 'message',
      message: {
        chatId: 'time@g.us',
        sender: { id: '5551911111111@s.whatsapp.net', name: 'Bia', phone: '5551911111111' },
        text: 'concordo',
        sentAt: 1_765_880_000_000,
        quoted: { messageId: 'M0', senderName: 'Eu', excerpt: 'vamos às 15h?' },
      },
    });
  });

  it('conversa individual por LID usa remoteJidAlt', () => {
    const raw = { key: { remoteJid: '999@lid', remoteJidAlt: '5551922222222@s.whatsapp.net', id: 'M2' }, message: { conversation: 'oi' } } as WAMessage;
    expect(mapMessage(raw, ctx)).toMatchObject({ message: { chatId: '5551922222222@s.whatsapp.net', sender: { name: '+5551922222222' } } });
  });

  it('edição e apagamento viram alteração; reação e status são ignorados', () => {
    const Type = proto.Message.ProtocolMessage.Type;
    const edit = { key: { remoteJid: 'time@g.us', id: 'E' }, message: { protocolMessage: { type: Type.MESSAGE_EDIT, key: { id: 'M1' }, editedMessage: { conversation: 'novo' } } } } as WAMessage;
    expect(mapMessage(edit, ctx)).toMatchObject({ type: 'change', change: { type: 'edit', messageId: 'M1', text: 'novo' } });
    const revoke = { key: { remoteJid: 'time@g.us', id: 'R' }, message: { protocolMessage: { type: Type.REVOKE, key: { id: 'M1' } } } } as WAMessage;
    expect(mapMessage(revoke, ctx)).toMatchObject({ type: 'change', change: { type: 'delete' } });
    expect(mapMessage({ key: { remoteJid: 'time@g.us', id: 'X' }, message: { reactionMessage: { text: '👍' } } } as WAMessage, ctx)).toBeNull();
    expect(mapMessage({ key: { remoteJid: 'time@g.us', id: 'U' }, message: { eventMessage: { name: 'x' } } } as WAMessage, ctx)).toMatchObject({ message: { kind: 'other', text: '(eventMessage)' } });
    expect(mapMessage({ key: { remoteJid: 'status@broadcast', id: 'S' }, message: { conversation: 'x' } } as WAMessage, ctx)).toBeNull();
  });
});

describe('renderDayNote', () => {
  it('gera frontmatter, hora local, citação e id de bloco; neutraliza markdown do texto', () => {
    const note = renderDayNote(
      { id: 'time@g.us', kind: 'group', name: 'Time "A"' },
      '2026-12-16',
      [message({ id: 'AB:C', text: '# não é título\n\nsegunda linha', quoted: { messageId: 'Z', senderName: 'Bia', excerpt: 'pergunta' } })],
      'UTC',
    );
    expect(note).toContain('conversa: "Time \\"A\\""');
    expect(note).toContain('**10:30 · Ana**');
    expect(note).toContain('↪ *em resposta a Bia: «pergunta»*');
    expect(note).toContain('\\# não é título\nsegunda linha ^m-ABC');
  });
});

describe('JsonlMessageRepository', () => {
  let dir: string | undefined;
  afterEach(async () => dir && rm(dir, { recursive: true, force: true }));

  it('a última versão de cada mensagem vale depois de reabrir', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'wvm-'));
    const repo = new JsonlMessageRepository(dir);
    await repo.save(message({ id: 'A', sentAt: 2 }));
    await repo.save(message({ id: 'B', sentAt: 1 }));
    await repo.save(message({ id: 'A', sentAt: 2, text: 'editado' }));
    const reopened = new JsonlMessageRepository(dir);
    expect((await reopened.listByChat('grupo@g.us')).map((m) => `${m.id}:${m.text}`)).toEqual(['B:oi', 'A:editado']);
    expect(await reopened.chatIds()).toEqual(['grupo@g.us']);
    expect((await readFile(path.join(dir, `${encodeURIComponent('grupo@g.us')}.jsonl`), 'utf8')).split('\n').filter(Boolean)).toHaveLength(3);
  });
});

describe('parseSince', () => {
  it('aceita relativo e ISO', () => {
    expect(parseSince('2h', 10_000_000)).toBe(10_000_000 - 7_200_000);
    expect(parseSince('2026-12-16T09:00:00Z')).toBe(Date.parse('2026-12-16T09:00:00Z'));
    expect(() => parseSince('ontem')).toThrow(/Não entendi/);
  });
});
