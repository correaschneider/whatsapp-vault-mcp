import type { ChatView } from '../../application/chat-catalog.js';
import type { ConnectionState } from '../whatsapp/baileys-connection.js';

/** Página única de configuração: pareamento (QR/código) e escolha das conversas lidas. */
export function renderSetupPage(input: { state: ConnectionState; qrDataUrl?: string; chats: ChatView[]; notice?: string }): string {
  const { state, qrDataUrl, chats } = input;
  const paired = state.status === 'open';
  const body = paired ? renderChats(chats) : renderPairing(state, qrDataUrl);
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${paired ? '' : '<meta http-equiv="refresh" content="5">'}
<title>WhatsApp → Vault · configuração</title>
<style>
  :root { color-scheme: light dark; --fg:#263238; --muted:#607d8b; --line:#cfd8dc; --accent:#455a64; --bg:#fafafa; }
  @media (prefers-color-scheme: dark) { :root { --fg:#eceff1; --muted:#90a4ae; --line:#37474f; --accent:#b0bec5; --bg:#1c2327; } }
  body { font: 15px/1.5 system-ui, sans-serif; color: var(--fg); background: var(--bg); max-width: 760px; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 1.3rem; margin: 0 0 .25rem; } h2 { font-size: 1rem; margin: 1.5rem 0 .5rem; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; }
  .muted { color: var(--muted); } .notice { padding: .6rem .8rem; border: 1px solid var(--line); border-radius: 6px; }
  img.qr { width: 300px; height: 300px; background: #fff; padding: 8px; border-radius: 8px; }
  input[type=search], input[type=tel] { width: 100%; box-sizing: border-box; padding: .5rem; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: inherit; }
  label.chat { display: flex; gap: .6rem; align-items: baseline; padding: .35rem .2rem; border-bottom: 1px solid var(--line); cursor: pointer; }
  label.chat small { color: var(--muted); margin-left: auto; font-size: .8rem; }
  button { padding: .55rem 1.1rem; border: 0; border-radius: 6px; background: var(--accent); color: var(--bg); font-weight: 600; cursor: pointer; }
  .bar { position: sticky; bottom: 0; background: var(--bg); padding: .8rem 0; border-top: 1px solid var(--line); display: flex; gap: 1rem; align-items: center; }
</style>
</head>
<body>
<h1>WhatsApp → Vault</h1>
<p class="muted">${paired ? `Conectado${state.phone ? ` como +${escape(state.phone)}` : ''}${state.name ? ` (${escape(state.name)})` : ''}.` : 'Ainda não pareado.'}</p>
${input.notice ? `<p class="notice">${escape(input.notice)}</p>` : ''}
${body}
</body>
</html>`;
}

function renderPairing(state: ConnectionState, qrDataUrl?: string): string {
  if (!qrDataUrl) return `<p>Preparando a conexão (${escape(state.status)})… a página atualiza sozinha.</p>`;
  return `
<ol>
  <li>No celular: WhatsApp → <b>Configurações → Aparelhos conectados → Conectar aparelho</b>.</li>
  <li>Leia o QR abaixo. Ele muda a cada ~20 s; a página atualiza sozinha.</li>
</ol>
<img class="qr" alt="QR de pareamento" src="${qrDataUrl}">
${state.pairingCode ? `<p>Código de pareamento: <b style="font-size:1.4rem;letter-spacing:.1em">${escape(state.pairingCode)}</b></p>` : ''}
<h2>Sem como ler o QR?</h2>
<form method="post" action="/pair">
  <p class="muted">Gere um código e digite no celular em "Conectar com número de telefone".</p>
  <input type="tel" name="phone" placeholder="Número com DDI e DDD, ex.: 5551999999999" required>
  <p><button>Gerar código</button></p>
</form>`;
}

function renderChats(chats: ChatView[]): string {
  const groups = chats.filter((c) => c.kind === 'group');
  const people = chats.filter((c) => c.kind === 'person');
  const list = (items: ChatView[]) =>
    items.length === 0
      ? '<p class="muted">Nada ainda. Conversas novas aparecem conforme chegam mensagens.</p>'
      : items
          .map(
            (c) =>
              `<label class="chat" data-name="${escape(c.name.toLowerCase())}"><input type="checkbox" name="chat" value="${escape(c.id)}"${c.watched ? ' checked' : ''}> ${escape(c.name)}<small>${escape(c.id.split('@')[0] ?? '')}</small></label>`,
          )
          .join('\n');
  return `
<p>Marque os <b>grupos</b> e as <b>pessoas</b> que o bot deve ler. Só essas conversas são arquivadas no vault; o resto é ignorado.</p>
<input type="search" id="filter" placeholder="Filtrar por nome…" autofocus>
<form method="post" action="/setup">
  <h2>Grupos (${groups.length})</h2>
  ${list(groups)}
  <h2>Pessoas (${people.length})</h2>
  ${list(people)}
  <div class="bar"><button>Salvar seleção</button><span class="muted" id="count"></span></div>
</form>
<script>
  const filter = document.getElementById('filter');
  const count = document.getElementById('count');
  const boxes = [...document.querySelectorAll('input[name=chat]')];
  const update = () => { count.textContent = boxes.filter(b => b.checked).length + ' selecionadas'; };
  boxes.forEach(b => b.addEventListener('change', update)); update();
  filter.addEventListener('input', () => {
    const q = filter.value.toLowerCase();
    document.querySelectorAll('label.chat').forEach(l => { l.style.display = l.dataset.name.includes(q) ? '' : 'none'; });
  });
</script>`;
}

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
