import { describe, expect, it } from 'vitest';
import { AttentionFeed } from '../src/application/attention-feed.js';
import { attentionReasons } from '../src/domain/attention.js';
import { message } from './fakes.js';

const ME = '5551900000000@s.whatsapp.net';
const profile = { selfIds: [ME, '77@lid'], keywords: ['Pedro'] };

describe('attentionReasons', () => {
  it('menção, resposta a mim, conversa individual e palavra-chave', () => {
    expect(attentionReasons(message({ mentions: [ME] }), profile)).toEqual(['mention']);
    expect(attentionReasons(message({ quoted: { messageId: 'x', senderId: ME, excerpt: '' } }), profile)).toEqual(['reply_to_me']);
    expect(attentionReasons(message({ chatId: '5551911111111@s.whatsapp.net' }), profile)).toEqual(['direct_message']);
    expect(attentionReasons(message({ text: 'pedro, consegue ver?' }), profile)).toEqual(['keyword']);
    expect(attentionReasons(message({ text: 'Pedrosa chegou' }), profile)).toEqual([]);
    expect(attentionReasons(message({ text: 'Pedro', fromMe: true }), profile)).toEqual([]);
  });
});

describe('AttentionFeed', () => {
  it('cursor inicial não devolve nada; depois entrega só o novo', () => {
    const feed = new AttentionFeed({ selfIds: [], keywords: [] }, 2);
    feed.push(message({ id: 'A' }));
    const start = feed.after();
    expect(start.entries).toEqual([]);
    feed.setSelfIds([ME]);
    feed.push(message({ id: 'B', mentions: [ME] }));
    feed.push(message({ id: 'C', fromMe: true }));
    const page = feed.after(start.cursor);
    expect(page.entries.map((e) => [e.message.id, e.reasons])).toEqual([['B', ['mention']]]);
  });
});
