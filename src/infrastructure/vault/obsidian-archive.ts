import path from 'node:path';
import type { Chat } from '../../domain/chat.js';
import type { ChatMessage } from '../../domain/message.js';
import type { ConversationArchive } from '../../domain/ports.js';
import { safeFileName, writeFileAtomic } from '../fs.js';
import { renderDayNote } from './markdown-day-note.js';

/** `<vault>/<Grupos|Pessoas>/<nome da conversa>/<AAAA-MM-DD>.md` */
export class ObsidianArchive implements ConversationArchive {
  constructor(
    private readonly root: string,
    private readonly timeZone: string,
  ) {}

  async writeDay(chat: Chat, day: string, messages: ChatMessage[]): Promise<void> {
    if (messages.length === 0) return;
    const folder = path.join(this.root, chat.kind === 'group' ? 'Grupos' : 'Pessoas', safeFileName(chat.name));
    await writeFileAtomic(path.join(folder, `${day}.md`), renderDayNote(chat, day, messages, this.timeZone));
  }
}
