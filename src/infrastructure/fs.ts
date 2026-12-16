import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Grava o arquivo inteiro de forma atômica (temporário + rename): leitor nunca vê arquivo pela metade. */
export async function writeFileAtomic(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, file);
}

/** Nome seguro para arquivo/pasta, legível no Obsidian. */
export function safeFileName(name: string, fallback = 'sem-nome'): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}
