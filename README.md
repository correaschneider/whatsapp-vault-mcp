# whatsapp-vault-mcp

Lê as conversas do WhatsApp que você escolher (grupos e pessoas), guarda cada dia como
uma nota Markdown no seu vault do [Obsidian](https://obsidian.md) e expõe um servidor
[MCP](https://modelcontextprotocol.io) para um assistente (Claude, por exemplo) ler essas
conversas e responder mensagens por você, quando você pedir.

- Conecta como **aparelho conectado** do seu próprio número (como o WhatsApp Web), via
  [Baileys](https://github.com/WhiskeySockets/Baileys). Não precisa de número extra nem
  de entrar nos grupos com outra conta.
- **Só lê o que você marcar.** A lista começa vazia; o resto é ignorado e não vai para o disco.
- Não marca mensagens como lidas e não aparece "online".
- Envio só por pedido explícito, com limite de ritmo.

> ⚠️ O Baileys não é uma API oficial do WhatsApp. Usar o número principal com ele traz
> um risco pequeno de bloqueio pelo WhatsApp. Mantenha o volume de envios baixo.

## Como funciona

```
WhatsApp ──(Baileys)──► conexão ──► caso de uso "arquivar" ──► mensagens (data/messages/*.jsonl)
                                                         └──► notas do dia no vault
Claude ──(MCP /mcp)──► ler / listar / escolher conversas / enviar ──► conexão
Você ──(navegador)──► página de setup: parear (QR) e marcar grupos e pessoas
```

A nota de cada dia é uma **projeção** das mensagens guardadas: a cada mensagem nova,
edição ou "apagar para todos", o dia inteiro é reescrito em ordem. Cada mensagem vira um
bloco com id (`^m-<id>`), citável de outras notas.

```
<vault>/Grupos/<nome do grupo>/<nome do grupo>.md   ← resumo: participantes e dias
<vault>/Grupos/<nome do grupo>/2026-12-16.md
<vault>/Pessoas/<nome da pessoa>/2026-12-16.md
```

### Ligação com as notas de pessoas

Com `PEOPLE_HOST_DIR` apontando para a pasta de pessoas do vault, quem escreve vira
`[[Nome da nota]]` nas notas do dia e no resumo da conversa (e no frontmatter, em
`pessoa`/`pessoas`/`participantes`). Assim a nota de cada pessoa mostra nos backlinks os
grupos e conversas de que ela participa. O casamento é pelo número de telefone anotado
na nota (linha com "telefone", "WhatsApp", "celular"…; celular brasileiro casa com ou sem
o nono dígito) ou, na falta dele, pelo nome completo do arquivo ou de um `alias`.

## Arquitetura (DDD / portas e adaptadores)

| Camada | Pasta | O que tem |
|---|---|---|
| Domínio | `src/domain` | `Chat`, `ChatMessage`, `Watchlist`, `SendPolicy`, portas (`MessageRepository`, `ConversationArchive`, `MessagingGateway`…) |
| Aplicação | `src/application` | casos de uso: `ArchiveService`, `MessagingService`, `ChatCatalog`, `WatchlistService` |
| Infraestrutura | `src/infrastructure` | Baileys (`whatsapp/`), notas Markdown (`vault/`), arquivos JSON/JSONL (`store/`), HTTP e setup (`http/`), MCP (`mcp/`) |
| Composição | `src/main.ts` | liga as peças |

O domínio não conhece Baileys, Obsidian nem MCP.

## Rodando

Requer Docker.

```bash
cp .env.example .env     # preencha VAULT_HOST_DIR, MCP_TOKEN e TZ
docker compose up -d --build
```

1. Abra <http://127.0.0.1:8790> e leia o QR no celular (WhatsApp → Aparelhos conectados →
   Conectar aparelho). Sem como ler o QR, gere um código de pareamento na mesma página.
2. Depois de conectar, a mesma página lista grupos e pessoas: marque o que o bot deve ler
   e salve. As mensagens dos últimos dias (`HISTORY_DAYS`) que já chegaram entram na hora.

O serviço volta sozinho com o Docker (`restart: unless-stopped`). Se o aparelho for
desconectado no celular, a sessão é apagada e a página volta a mostrar o QR.

## Conectando ao Claude Code

```bash
claude mcp add --scope user --transport http whatsapp http://127.0.0.1:8790/mcp \
  --header "Authorization: Bearer <MCP_TOKEN>"
```

Ferramentas:

| Ferramenta | O que faz |
|---|---|
| `whatsapp_status` | estado da conexão |
| `list_chats` | grupos e pessoas conhecidos, marcando os que o bot lê |
| `set_chat_watched` | inclui/tira uma conversa da lista |
| `read_messages` | mensagens arquivadas de uma conversa (com id, para citar) |
| `send_message` | envia texto, opcionalmente respondendo uma mensagem |

## Desenvolvimento

```bash
npm ci
npm run typecheck
npm test
```

Dados locais (`data/`: sessão do WhatsApp, mensagens, seleção) e `.env` ficam fora do git.

## Licença

MIT

## Notificações de atenção (Linux, opcional)

O serviço mantém um feed das mensagens novas (`GET /api/feed?after=<cursor>`, com o mesmo
token do MCP) marcando as que pedem atenção pelas regras: menção com @, resposta a uma
mensagem sua, conversa individual e palavras de `ATTENTION_KEYWORDS`.

`notifier/whatsapp_notifier.py` (Python, só biblioteca padrão) roda no desktop e mostra
uma notificação **crítica**, que fica na tela até você clicar. Com `TRIAGE=claude`, as
demais mensagens de grupo passam em lote pelo `claude -p` (modelo `haiku`), que aponta as
que têm pedido, pergunta ou decisão para você. Mensagens seguidas da mesma conversa viram
uma notificação só.

- Clique na notificação (feita pelo D-Bus com PyGObject, `python3-gi`: o `notify-send` 0.8 não manda as ações para o GNOME Shell 50): abre uma sessão nova do Claude Code (`claude://code/new?q=...`)
  já com a mensagem e o pedido de ler o contexto pelo MCP.
- Botão **Abrir WhatsApp**: abre a conversa no WhatsApp Web.

```bash
cp notifier/notifier.env.example notifier/notifier.env   # ajuste nome e comandos
cp notifier/whatsapp-notifier.service ~/.config/systemd/user/   # ajuste o caminho
systemctl --user enable --now whatsapp-notifier
python3 notifier/whatsapp_notifier.py --test   # notificação de teste
```
