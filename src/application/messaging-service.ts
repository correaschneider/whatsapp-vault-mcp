import { DomainError } from '../domain/errors.js';
import type { ChatMessage } from '../domain/message.js';
import type { Clock, MessageRepository, MessagingGateway } from '../domain/ports.js';
import type { SendPolicy } from '../domain/send-policy.js';
import type { ArchiveService } from './archive-service.js';
import type { ChatCatalog, ChatView } from './chat-catalog.js';

/** Ler o que foi arquivado e enviar mensagens (sempre a pedido explícito do usuário). */
export class MessagingService {
  constructor(
    private readonly catalog: ChatCatalog,
    private readonly messages: MessageRepository,
    private readonly gateway: MessagingGateway,
    private readonly policy: SendPolicy,
    private readonly archive: ArchiveService,
    private readonly clock: Clock,
  ) {}

  async read(chatQuery: string, options: { since?: number; limit?: number }): Promise<{ chat: ChatView; messages: ChatMessage[] }> {
    const chat = await this.catalog.resolve(chatQuery);
    if (!chat.watched) throw new DomainError(`"${chat.name}" não está na lista de conversas lidas pelo bot.`);
    const messages = await this.messages.listByChat(chat.id, { since: options.since, limit: options.limit ?? 50 });
    return { chat, messages };
  }

  async send(input: { chat: string; text: string; replyToMessageId?: string }): Promise<{ chat: ChatView; message: ChatMessage }> {
    const chat = await this.catalog.resolve(input.chat);
    const now = this.clock.now();
    this.policy.assertCanSend(input.text, now);

    let replyTo: ChatMessage | undefined;
    if (input.replyToMessageId) {
      replyTo = await this.messages.find(chat.id, input.replyToMessageId);
      if (!replyTo) throw new DomainError(`Mensagem ${input.replyToMessageId} não encontrada em "${chat.name}".`);
    }

    const message = await this.gateway.send({ chatId: chat.id, text: input.text.trim(), replyTo });
    this.policy.recordSent(now);
    await this.archive.handle({ messages: [message], changes: [], fromHistory: false });
    return { chat, message };
  }
}
