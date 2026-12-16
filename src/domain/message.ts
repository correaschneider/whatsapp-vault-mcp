export type MessageKind =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'sticker'
  | 'location'
  | 'contact'
  | 'poll'
  | 'other';

export interface Sender {
  /** JID de quem enviou. */
  readonly id: string;
  readonly name: string;
  /** Número (só dígitos), quando conhecido. */
  readonly phone?: string;
}

/** Referência à mensagem citada numa resposta. */
export interface QuotedReference {
  readonly messageId: string;
  readonly senderId?: string;
  readonly senderName?: string;
  readonly excerpt: string;
}

export interface ChatMessage {
  readonly id: string;
  readonly chatId: string;
  readonly sender: Sender;
  readonly fromMe: boolean;
  /** Epoch ms. */
  readonly sentAt: number;
  readonly kind: MessageKind;
  /** Texto ou legenda; vazio para mídia sem legenda. */
  readonly text: string;
  readonly quoted?: QuotedReference;
  /** JIDs mencionados com @ na mensagem. */
  readonly mentions?: readonly string[];
  readonly fileName?: string;
  readonly editedAt?: number;
  readonly deleted?: boolean;
}

/** Alteração posterior de uma mensagem (edição ou "apagar para todos"). */
export type MessageChange =
  | { readonly type: 'edit'; readonly chatId: string; readonly messageId: string; readonly text: string; readonly at: number }
  | { readonly type: 'delete'; readonly chatId: string; readonly messageId: string; readonly at: number };

const KIND_LABEL: Record<MessageKind, string> = {
  text: '',
  image: 'imagem',
  video: 'vídeo',
  audio: 'áudio',
  document: 'documento',
  sticker: 'figurinha',
  location: 'localização',
  contact: 'contato',
  poll: 'enquete',
  other: 'mensagem não suportada',
};

/** Conteúdo legível da mensagem, com a marca do tipo de mídia (`[imagem] legenda`). */
export function describeContent(message: ChatMessage): string {
  if (message.deleted) return '[mensagem apagada]';
  const label = KIND_LABEL[message.kind];
  const media = label ? `[${label}${message.fileName ? `: ${message.fileName}` : ''}]` : '';
  return [media, message.text].filter(Boolean).join(' ');
}

export function applyChange(message: ChatMessage, change: MessageChange): ChatMessage {
  if (change.type === 'delete') return { ...message, deleted: true, text: '' };
  return { ...message, text: change.text, editedAt: change.at };
}

/** Trecho curto de um texto para citações. */
export function excerpt(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
