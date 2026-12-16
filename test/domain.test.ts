import { describe, expect, it } from 'vitest';
import { mergeChat } from '../src/domain/chat.js';
import { dayOf, timeOf } from '../src/domain/day.js';
import { DomainError } from '../src/domain/errors.js';
import { applyChange, describeContent } from '../src/domain/message.js';
import { SendPolicy } from '../src/domain/send-policy.js';
import { Watchlist } from '../src/domain/watchlist.js';
import { message } from './fakes.js';

describe('SendPolicy', () => {
  const policy = () => new SendPolicy({ minIntervalMs: 10_000, maxPerHour: 2, maxLength: 10 });

  it('recusa texto vazio ou longo demais', () => {
    expect(() => policy().assertCanSend('   ', 0)).toThrow(DomainError);
    expect(() => policy().assertCanSend('12345678901', 0)).toThrow(/limite é 10/);
  });

  it('exige intervalo mínimo entre envios', () => {
    const p = policy();
    p.recordSent(0);
    expect(() => p.assertCanSend('oi', 5_000)).toThrow(/espere 5 s/);
    expect(() => p.assertCanSend('oi', 10_000)).not.toThrow();
  });

  it('limita envios por hora e libera quando a janela passa', () => {
    const p = policy();
    p.recordSent(0);
    p.recordSent(20_000);
    expect(() => p.assertCanSend('oi', 40_000)).toThrow(/por hora/);
    expect(() => p.assertCanSend('oi', 3_600_001)).not.toThrow();
  });
});

describe('Watchlist', () => {
  it('informa se a conversa entrou ou saiu', () => {
    const w = new Watchlist(['a']);
    expect(w.add('a')).toBe(false);
    expect(w.add('b')).toBe(true);
    expect(w.remove('a')).toBe(true);
    expect(w.toArray()).toEqual(['b']);
  });
});

describe('mensagens', () => {
  it('descreve mídia com legenda e nome de arquivo', () => {
    expect(describeContent(message({ kind: 'image', text: 'foto' }))).toBe('[imagem] foto');
    expect(describeContent(message({ kind: 'document', text: '', fileName: 'a.pdf' }))).toBe('[documento: a.pdf]');
  });

  it('aplica edição e apagamento', () => {
    expect(applyChange(message(), { type: 'edit', chatId: 'grupo@g.us', messageId: 'ABC1', text: 'novo', at: 5 })).toMatchObject({ text: 'novo', editedAt: 5 });
    expect(describeContent(applyChange(message(), { type: 'delete', chatId: 'grupo@g.us', messageId: 'ABC1', at: 5 }))).toBe('[mensagem apagada]');
  });
});

describe('chat e datas', () => {
  it('não troca um nome real por um provisório (o número)', () => {
    const merged = mergeChat({ id: '5551@s.whatsapp.net', kind: 'person', name: 'Ana', lastActivityAt: 10 }, { id: '5551@s.whatsapp.net', kind: 'person', name: '5551', lastActivityAt: 5 });
    expect(merged).toMatchObject({ name: 'Ana', lastActivityAt: 10 });
  });

  it('usa o fuso configurado para dia e hora', () => {
    const t = Date.parse('2026-12-16T23:30:00Z');
    expect(dayOf(t, 'Europe/Rome')).toBe('2026-12-17');
    expect(dayOf(t, 'America/Sao_Paulo')).toBe('2026-12-16');
    expect(timeOf(t, 'America/Sao_Paulo')).toBe('20:30');
  });
});
