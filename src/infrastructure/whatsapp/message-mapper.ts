import {
  getContentType,
  isJidGroup,
  isLidUser,
  isPnUser,
  jidNormalizedUser,
  normalizeMessageContent,
  proto,
  type WAMessage,
} from '@whiskeysockets/baileys';
import { phoneFromJid } from '../../domain/chat.js';
import { excerpt, type ChatMessage, type MessageChange, type MessageKind } from '../../domain/message.js';

/** O que o mapeador precisa saber da sessão para dar nome às pessoas. */
export interface MappingContext {
  readonly self: { readonly id: string; readonly name: string };
  nameOf(jid: string): string | undefined;
  /** Converte um JID `@lid` no do telefone, quando o vínculo é conhecido. */
  phoneJidOf(lid: string): string | undefined;
}

export type MappedMessage = { type: 'message'; message: ChatMessage } | { type: 'change'; change: MessageChange };

const KIND_LABEL_PT: Record<MessageKind, string> = {
  text: 'texto', image: 'imagem', video: 'vídeo', audio: 'áudio', document: 'documento', sticker: 'figurinha',
  location: 'localização', contact: 'contato', poll: 'enquete', other: 'mensagem',
};

const IGNORED_CHATS = ['status@broadcast'];
const IGNORED_TYPES = new Set<string>(['reactionMessage', 'senderKeyDistributionMessage', 'messageContextInfo', 'pollUpdateMessage', 'keepInChatMessage', 'pinInChatMessage']);

/** Converte uma mensagem do Baileys para o domínio; `null` para o que não interessa arquivar. */
export function mapMessage(raw: WAMessage, ctx: MappingContext): MappedMessage | null {
  const remoteJid = raw.key.remoteJid;
  const id = raw.key.id;
  if (!remoteJid || !id || IGNORED_CHATS.includes(remoteJid)) return null;
  if (remoteJid.endsWith('@newsletter') || remoteJid.endsWith('@broadcast')) return null;

  const chatId = chatIdOf(raw, ctx);
  const content = normalizeMessageContent(raw.message);
  if (!content) return null;
  const sentAt = toMillis(raw.messageTimestamp);

  if (content.protocolMessage) return mapProtocol(content.protocolMessage, chatId, sentAt);

  const type = getContentType(content);
  if (!type || IGNORED_TYPES.has(type)) return null;
  const { kind, text, fileName } = extract(content, type);
  const quoted = quotedOf(content, type, ctx);
  const mentions = mentionsOf(content, type, ctx);
  const sender = senderOf(raw, chatId, ctx);

  return {
    type: 'message',
    message: { id, chatId, sender, fromMe: Boolean(raw.key.fromMe), sentAt, kind, text, ...(quoted && { quoted }), ...(mentions.length > 0 && { mentions }), ...(fileName && { fileName }) },
  };
}

/** Pessoas viram sempre o JID do telefone, quando conhecido (a mesma conversa pode chegar como `@lid`). */
export function chatIdOf(raw: Pick<WAMessage, 'key'>, ctx: Pick<MappingContext, 'phoneJidOf'>): string {
  const jid = raw.key.remoteJid!;
  if (isJidGroup(jid)) return jid;
  const alt = raw.key.remoteJidAlt;
  if (isLidUser(jid)) return (alt && isPnUser(alt) ? jidNormalizedUser(alt) : ctx.phoneJidOf(jid)) ?? jidNormalizedUser(jid);
  return jidNormalizedUser(jid);
}

function senderOf(raw: WAMessage, chatId: string, ctx: MappingContext): ChatMessage['sender'] {
  if (raw.key.fromMe) return { id: ctx.self.id, name: ctx.self.name, phone: phoneFromJid(ctx.self.id) };
  let id = chatId;
  if (isJidGroup(chatId)) {
    const participant = raw.key.participant ?? raw.participant ?? '';
    const alt = raw.key.participantAlt;
    id = jidNormalizedUser((alt && isPnUser(alt) ? alt : undefined) ?? (isLidUser(participant) ? ctx.phoneJidOf(participant) : undefined) ?? participant);
  }
  const phone = phoneFromJid(id);
  const name = raw.pushName?.trim() || ctx.nameOf(id) || (phone ? `+${phone}` : id.split('@')[0] || 'desconhecido');
  return { id, name, ...(phone && { phone }) };
}

function mapProtocol(protocol: proto.Message.IProtocolMessage, chatId: string, at: number): MappedMessage | null {
  const targetId = protocol.key?.id;
  if (!targetId) return null;
  const Type = proto.Message.ProtocolMessage.Type;
  if (protocol.type === Type.REVOKE) return { type: 'change', change: { type: 'delete', chatId, messageId: targetId, at } };
  if (protocol.type === Type.MESSAGE_EDIT && protocol.editedMessage) {
    const edited = normalizeMessageContent(protocol.editedMessage);
    const editedType = getContentType(edited);
    const text = edited && editedType ? extract(edited, editedType).text : '';
    return { type: 'change', change: { type: 'edit', chatId, messageId: targetId, text, at } };
  }
  return null;
}

interface Extracted {
  kind: MessageKind;
  text: string;
  fileName?: string;
}

function extract(content: proto.IMessage, type: keyof proto.IMessage): Extracted {
  switch (type) {
    case 'conversation':
      return { kind: 'text', text: content.conversation ?? '' };
    case 'extendedTextMessage':
      return { kind: 'text', text: content.extendedTextMessage?.text ?? '' };
    case 'imageMessage':
      return { kind: 'image', text: content.imageMessage?.caption ?? '' };
    case 'videoMessage':
    case 'ptvMessage':
      return { kind: 'video', text: content.videoMessage?.caption ?? '' };
    case 'audioMessage':
      return { kind: 'audio', text: '' };
    case 'documentMessage':
      return { kind: 'document', text: content.documentMessage?.caption ?? '', fileName: content.documentMessage?.fileName ?? undefined };
    case 'stickerMessage':
      return { kind: 'sticker', text: '' };
    case 'locationMessage':
    case 'liveLocationMessage': {
      const loc = content.locationMessage ?? content.liveLocationMessage;
      const where = [content.locationMessage?.name, content.locationMessage?.address].filter(Boolean).join(', ');
      return { kind: 'location', text: where || `${loc?.degreesLatitude ?? '?'}, ${loc?.degreesLongitude ?? '?'}` };
    }
    case 'contactMessage':
      return { kind: 'contact', text: content.contactMessage?.displayName ?? '' };
    case 'contactsArrayMessage':
      return { kind: 'contact', text: (content.contactsArrayMessage?.contacts ?? []).map((c) => c.displayName).filter(Boolean).join(', ') };
    case 'pollCreationMessage':
    case 'pollCreationMessageV2':
    case 'pollCreationMessageV3': {
      const poll = content.pollCreationMessage ?? content.pollCreationMessageV2 ?? content.pollCreationMessageV3;
      const options = (poll?.options ?? []).map((o) => `- ${o.optionName}`).join('\n');
      return { kind: 'poll', text: [poll?.name, options].filter(Boolean).join('\n') };
    }
    default:
      return { kind: 'other', text: `(${String(type)})` };
  }
}

function quotedOf(content: proto.IMessage, type: keyof proto.IMessage, ctx: MappingContext): ChatMessage['quoted'] {
  const inner = content[type] as { contextInfo?: proto.IContextInfo | null } | null | undefined;
  const info = inner && typeof inner === 'object' ? inner.contextInfo : undefined;
  if (!info?.stanzaId) return undefined;
  const quotedContent = normalizeMessageContent(info.quotedMessage);
  const quotedType = getContentType(quotedContent);
  const quotedText = quotedContent && quotedType ? extract(quotedContent, quotedType) : undefined;
  const label = quotedText && quotedText.kind !== 'text' ? `[${KIND_LABEL_PT[quotedText.kind]}] ` : '';
  const participant = info.participant ? jidNormalizedUser(isLidUser(info.participant) ? (ctx.phoneJidOf(info.participant) ?? info.participant) : info.participant) : undefined;
  const senderName = participant ? (participant === ctx.self.id ? ctx.self.name : ctx.nameOf(participant)) : undefined;
  return {
    messageId: info.stanzaId,
    ...(participant && { senderId: participant }),
    ...(senderName && { senderName }),
    excerpt: excerpt(`${label}${quotedText?.text ?? ''}`),
  };
}

function mentionsOf(content: proto.IMessage, type: keyof proto.IMessage, ctx: MappingContext): string[] {
  const inner = content[type] as { contextInfo?: proto.IContextInfo | null } | null | undefined;
  const jids = (inner && typeof inner === 'object' ? inner.contextInfo?.mentionedJid : undefined) ?? [];
  return jids.map((jid) => jidNormalizedUser(isLidUser(jid) ? (ctx.phoneJidOf(jid) ?? jid) : jid));
}

function toMillis(timestamp: WAMessage['messageTimestamp']): number {
  const seconds = typeof timestamp === 'number' ? timestamp : timestamp ? Number(timestamp.toString()) : 0;
  return seconds > 0 ? seconds * 1000 : Date.now();
}
