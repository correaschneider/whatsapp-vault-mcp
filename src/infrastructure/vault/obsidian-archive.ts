import path from 'node:path';
import { phoneFromJid, type Chat } from '../../domain/chat.js';
import type { ChatMessage, Sender } from '../../domain/message.js';
import type { ChatOverview } from '../../domain/overview.js';
import type { ConversationArchive } from '../../domain/ports.js';
import { safeFileName, writeFileAtomic } from '../fs.js';
import { renderDayNote, type PeopleLinks } from './markdown-day-note.js';
import { renderOverviewNote } from './markdown-overview-note.js';
import type { PeopleLinker } from './people-index.js';

/**
 * `<vault>/<Grupos|Pessoas>/<conversa>/<AAAA-MM-DD>.md` + `<conversa>.md` (resumo).
 * Com um `PeopleLinker`, quem tem nota de pessoa no vault vira `[[link]]`.
 */
export class ObsidianArchive implements ConversationArchive {
  constructor(
    private readonly root: string,
    private readonly timeZone: string,
    private readonly people?: PeopleLinker,
  ) {}

  async writeDay(chat: Chat, day: string, messages: ChatMessage[]): Promise<void> {
    if (messages.length === 0) return;
    const senders = messages.flatMap((m) => [m.sender, ...(m.quoted?.senderId ? [{ id: m.quoted.senderId, name: m.quoted.senderName ?? '' }] : [])]);
    const links = await this.linksFor(chat, senders);
    await writeFileAtomic(path.join(this.folder(chat), `${day}.md`), renderDayNote(chat, day, messages, this.timeZone, links));
  }

  async writeOverview(chat: Chat, overview: ChatOverview): Promise<void> {
    if (overview.days.length === 0) return;
    const links = await this.linksFor(chat, overview.participants.map((p) => p.sender));
    const file = path.join(this.folder(chat), `${safeFileName(chat.name)}.md`);
    await writeFileAtomic(file, renderOverviewNote(chat, overview, this.timeZone, links));
  }

  private folder(chat: Chat): string {
    return path.join(this.root, chat.kind === 'group' ? 'Grupos' : 'Pessoas', safeFileName(chat.name));
  }

  private async linksFor(chat: Chat, senders: Array<Pick<Sender, 'id' | 'name' | 'phone'>>): Promise<PeopleLinks> {
    const links = new Map<string, string>();
    if (!this.people) return links;
    const people = chat.kind === 'person' ? [{ id: chat.id, name: chat.name }, ...senders] : senders;
    for (const p of people) {
      if (links.has(p.id)) continue;
      const note = await this.people.noteFor({ name: p.name, phone: p.phone ?? phoneFromJid(p.id) });
      if (note) links.set(p.id, note);
    }
    return links;
  }
}
