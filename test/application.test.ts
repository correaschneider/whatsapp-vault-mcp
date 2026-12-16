import { describe, expect, it } from 'vitest';
import { ArchiveService } from '../src/application/archive-service.js';
import { ChatCatalog } from '../src/application/chat-catalog.js';
import { MessagingService } from '../src/application/messaging-service.js';
import { RecentBuffer } from '../src/application/recent-buffer.js';
import { WatchlistService } from '../src/application/watchlist-service.js';
import { DomainError } from '../src/domain/errors.js';
import type { MessagingGateway, OutgoingMessage } from '../src/domain/ports.js';
import { SendPolicy } from '../src/domain/send-policy.js';
import { MemoryContacts, MemoryDirectory, MemoryMessages, MemoryWatchlistRepo, RecordingArchive, message } from './fakes.js';

const NOW = Date.parse('2026-12-16T12:00:00Z');

function setup(watched: string[] = ['grupo@g.us']) {
  const messages = new MemoryMessages();
  const directory = new MemoryDirectory();
  const archive = new RecordingArchive();
  const contacts = new MemoryContacts();
  const watchlist = new WatchlistService(new MemoryWatchlistRepo(watched));
  const clock = { now: () => NOW };
  const service = new ArchiveService(messages, directory, contacts, archive, watchlist, new RecentBuffer(7 * 86_400_000, 100), clock, 'UTC');
  watchlist.onAdded((id) => service.backfill(id));
  const catalog = new ChatCatalog(directory, watchlist);
  return { contacts, messages, directory, archive, watchlist, service, catalog, clock };
}

describe('ArchiveService', () => {
  it('arquiva só conversas da lista e reescreve o dia em ordem', async () => {
    const { service, archive, messages } = setup();
    await service.handle({
      fromHistory: false,
      changes: [],
      messages: [
        message({ id: 'B', sentAt: Date.parse('2026-12-16T11:00:00Z') }),
        message({ id: 'A', sentAt: Date.parse('2026-12-16T09:00:00Z') }),
        message({ id: 'X', chatId: 'outro@g.us' }),
      ],
    });
    expect(messages.items.size).toBe(2);
    expect(archive.days.get('grupo@g.us/2026-12-16')?.map((m) => m.id)).toEqual(['A', 'B']);
    expect([...archive.days.keys()]).toEqual(['grupo@g.us/2026-12-16']);
  });

  it('aplica edição sem que o histórico reenviado desfaça', async () => {
    const { service, messages } = setup();
    await service.handle({ fromHistory: false, changes: [], messages: [message()] });
    await service.handle({ fromHistory: false, messages: [], changes: [{ type: 'edit', chatId: 'grupo@g.us', messageId: 'ABC1', text: 'corrigido', at: NOW }] });
    await service.handle({ fromHistory: true, changes: [], messages: [message({ text: 'oi' })] });
    expect((await messages.find('grupo@g.us', 'ABC1'))?.text).toBe('corrigido');
  });

  it('ao incluir uma conversa, arquiva as mensagens recentes guardadas em memória', async () => {
    const { service, watchlist, messages } = setup([]);
    await service.handle({ fromHistory: true, changes: [], messages: [message({ id: 'H1' })] });
    expect(messages.items.size).toBe(0);
    await watchlist.setWatched('grupo@g.us', true);
    expect(await messages.find('grupo@g.us', 'H1')).toBeDefined();
  });
});

describe('ArchiveService nomes', () => {
  it('a nota usa o nome conhecido mais recente, também na citação, e rebuild reescreve', async () => {
    const { service, archive, contacts } = setup();
    const bia = '5551911111111@s.whatsapp.net';
    await service.handle({
      fromHistory: true,
      changes: [],
      messages: [message({ id: 'Q', sender: { id: bia, name: '+5551911111111' }, quoted: { messageId: 'P', senderId: bia, excerpt: 'x' } })],
    });
    expect(archive.days.get('grupo@g.us/2026-12-16')?.[0]?.sender.name).toBe('+5551911111111');
    await contacts.remember([{ jid: bia, name: 'Bia' }]);
    await service.rebuild();
    const [m] = archive.days.get('grupo@g.us/2026-12-16') ?? [];
    expect(m?.sender.name).toBe('Bia');
    expect(m?.quoted?.senderName).toBe('Bia');
  });
});

describe('ChatCatalog.resolve', () => {
  it('acha por nome sem acento e recusa ambiguidade', async () => {
    const { catalog } = setup();
    await catalog.record([
      { id: 'a@g.us', kind: 'group', name: 'Equipe Produção' },
      { id: 'b@g.us', kind: 'group', name: 'Equipe Suporte' },
      { id: '5551988887777@s.whatsapp.net', kind: 'person', name: 'João' },
    ]);
    expect((await catalog.resolve('producao')).id).toBe('a@g.us');
    expect((await catalog.resolve('+55 51 98888-7777')).name).toBe('João');
    await expect(catalog.resolve('equipe')).rejects.toThrow(/ambíguo/);
    await expect(catalog.resolve('inexistente')).rejects.toBeInstanceOf(DomainError);
  });
});

describe('MessagingService', () => {
  class FakeGateway implements MessagingGateway {
    sent: OutgoingMessage[] = [];
    async send(m: OutgoingMessage) {
      this.sent.push(m);
      return message({ id: 'OUT', chatId: m.chatId, text: m.text, fromMe: true, sentAt: NOW });
    }
  }

  it('responde citando a mensagem arquivada e arquiva o envio', async () => {
    const ctx = setup();
    await ctx.catalog.record([{ id: 'grupo@g.us', kind: 'group', name: 'Time' }]);
    await ctx.service.handle({ fromHistory: false, changes: [], messages: [message()] });
    const gateway = new FakeGateway();
    const messaging = new MessagingService(ctx.catalog, ctx.messages, gateway, new SendPolicy({ minIntervalMs: 0, maxPerHour: 5, maxLength: 100 }), ctx.service, ctx.clock);

    await messaging.send({ chat: 'time', text: ' combinado ', replyToMessageId: 'ABC1' });
    expect(gateway.sent[0]).toMatchObject({ chatId: 'grupo@g.us', text: 'combinado', replyTo: { id: 'ABC1' } });
    expect(await ctx.messages.find('grupo@g.us', 'OUT')).toBeDefined();
    await expect(messaging.send({ chat: 'time', text: 'x', replyToMessageId: 'NAO' })).rejects.toThrow(/não encontrada/);
  });

  it('não lê conversa fora da lista', async () => {
    const ctx = setup([]);
    await ctx.catalog.record([{ id: 'grupo@g.us', kind: 'group', name: 'Time' }]);
    const messaging = new MessagingService(ctx.catalog, ctx.messages, new FakeGateway(), new SendPolicy({ minIntervalMs: 0, maxPerHour: 5, maxLength: 100 }), ctx.service, ctx.clock);
    await expect(messaging.read('time', {})).rejects.toThrow(/não está na lista/);
  });
});
