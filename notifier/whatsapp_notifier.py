#!/usr/bin/env python3
"""Notificações de mesa para o whatsapp-vault-mcp (Linux, só biblioteca padrão).

Lê o feed de mensagens novas do serviço (/api/feed) e mostra uma notificação fixa
(urgência crítica: só some com clique) para o que pede a atenção do usuário:

- regras do serviço: menção com @, resposta a uma mensagem minha, conversa individual,
  palavra-chave (ATTENTION_KEYWORDS no serviço);
- triagem opcional por IA (TRIAGE=claude): as demais mensagens vão em lote para o
  `claude -p`, que aponta as que têm pedido, pergunta ou decisão para o usuário.

Mensagens seguidas da mesma conversa viram uma notificação só. Clicar na notificação
abre uma sessão nova do Claude Code com a mensagem; o botão "WhatsApp" abre a conversa.
"""
from __future__ import annotations

import json
import logging
import os
import re
import shlex
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger("notifier")

REASON_LABEL = {
    "mention": "te mencionou",
    "reply_to_me": "respondeu você",
    "direct_message": "mensagem direta",
    "keyword": "citou você",
}


@dataclass
class Settings:
    url: str
    token: str
    poll_seconds: float
    group_seconds: float
    triage: str
    triage_model: str
    triage_seconds: float
    user_name: str
    whatsapp_cmd: str
    claude_cmd: str

    @staticmethod
    def load() -> "Settings":
        env = dict(os.environ)
        # notifier.env (ao lado do script) e o .env do serviço (WVM_ENV_FILE, para o token).
        for env_file in (Path(__file__).with_name("notifier.env"), Path(env.get("WVM_ENV_FILE", "")) if env.get("WVM_ENV_FILE") else None):
            if not env_file or not env_file.is_file():
                continue
            for line in env_file.read_text().splitlines():
                key, sep, value = line.partition("=")
                if sep and not line.lstrip().startswith("#"):
                    env.setdefault(key.strip(), value.strip())
        token = env.get("MCP_TOKEN", "")
        if not token:
            sys.exit("MCP_TOKEN não definido (variável ou WVM_ENV_FILE apontando para o .env do serviço).")
        return Settings(
            url=env.get("WVM_URL", f"http://127.0.0.1:{env.get('HTTP_PORT', '8790')}").rstrip("/"),
            token=token,
            poll_seconds=float(env.get("NOTIFY_POLL_SECONDS", "5")),
            group_seconds=float(env.get("NOTIFY_GROUP_SECONDS", "20")),
            triage=env.get("TRIAGE", "off"),
            triage_model=env.get("TRIAGE_MODEL", "haiku"),
            triage_seconds=float(env.get("TRIAGE_SECONDS", "120")),
            user_name=env.get("USER_DISPLAY_NAME", "o usuário"),
            whatsapp_cmd=env.get("WHATSAPP_OPEN_CMD", "xdg-open {url}"),
            claude_cmd=env.get("CLAUDE_OPEN_CMD", "xdg-open {url}"),
        )


@dataclass
class Alert:
    chat_id: str
    chat_name: str
    is_group: bool
    messages: list[dict] = field(default_factory=list)
    reasons: list[str] = field(default_factory=list)
    updated: float = 0.0


def gvariant_str(text: str) -> str:
    return "'" + text.replace("\\", "\\\\").replace("'", "\\'").replace("\n", "\\n") + "'"


class DesktopNotifications:
    """Notificações pelo D-Bus (org.freedesktop.Notifications) via gdbus.

    O notify-send 0.8 não manda as ações para o GNOME Shell 50 (acha que o servidor não
    suporta), então a notificação aparece mas o clique não volta. Aqui o Notify e a escuta
    de ActionInvoked/NotificationClosed são feitos direto.
    """

    def __init__(self) -> None:
        self.callbacks: dict[int, object] = {}
        self.lock = threading.Lock()
        threading.Thread(target=self.listen, daemon=True).start()

    def notify(self, title: str, body: str, actions: dict[str, str], on_action) -> None:
        acts = "[" + ", ".join(f"{gvariant_str(k)}, {gvariant_str(v)}" for k, v in actions.items()) + "]"
        hints = "{'urgency': <byte 2>, 'image-path': <'mail-unread'>}"
        try:
            out = subprocess.run(
                ["gdbus", "call", "--session", "--dest", "org.freedesktop.Notifications", "--object-path", "/org/freedesktop/Notifications",
                 "--method", "org.freedesktop.Notifications.Notify", "WhatsApp", "0", "", title, body, acts, hints, "0"],
                capture_output=True, text=True, timeout=10, check=True,
            ).stdout
        except (subprocess.SubprocessError, FileNotFoundError) as err:
            log.error("falha ao notificar: %s", err)
            return
        match = re.search(r"uint32 (\d+)", out)
        if match:
            with self.lock:
                self.callbacks[int(match.group(1))] = on_action

    def listen(self) -> None:
        pattern = re.compile(r"\.(ActionInvoked|NotificationClosed) \(uint32 (\d+), (?:'([^']*)'|uint32 (\d+))\)")
        while True:
            proc = subprocess.Popen(
                ["gdbus", "monitor", "--session", "--dest", "org.freedesktop.Notifications", "--object-path", "/org/freedesktop/Notifications"],
                stdout=subprocess.PIPE, text=True,
            )
            for line in proc.stdout:  # type: ignore[union-attr]
                m = pattern.search(line)
                if not m:
                    continue
                nid = int(m.group(2))
                with self.lock:
                    cb = self.callbacks.get(nid) if m.group(1) == "ActionInvoked" else None
                    if m.group(1) == "NotificationClosed" or cb:
                        self.callbacks.pop(nid, None)
                if cb:
                    try:
                        cb(m.group(3))  # type: ignore[operator]
                    except Exception as err:  # noqa: BLE001
                        log.error("ação falhou: %s", err)
            log.warning("gdbus monitor encerrou; reiniciando")
            time.sleep(5)


class Notifier:
    def __init__(self, settings: Settings) -> None:
        self.s = settings
        self.lock = threading.Lock()
        self.pending: dict[str, Alert] = {}
        self.triage_queue: list[dict] = []
        self.last_triage = time.monotonic()
        self.desktop = DesktopNotifications()

    # ---- feed ----
    def fetch(self, after: int | None) -> dict:
        query = "" if after is None else f"?after={after}"
        req = urllib.request.Request(f"{self.s.url}/api/feed{query}", headers={"Authorization": f"Bearer {self.s.token}", "Host": "localhost"})
        with urllib.request.urlopen(req, timeout=15) as res:
            return json.load(res)

    def run(self) -> None:
        cursor: int | None = None
        while True:
            try:
                page = self.fetch(cursor)
                if cursor is not None and page["cursor"] < cursor:
                    log.info("serviço reiniciou: recomeçando o cursor")
                    page = {"cursor": page["cursor"], "entries": []}
                cursor = page["cursor"]
                for entry in page["entries"]:
                    self.accept(entry)
            except (urllib.error.URLError, TimeoutError, ConnectionError, json.JSONDecodeError) as err:
                log.warning("feed indisponível: %s", err)
            self.flush()
            self.maybe_triage()
            time.sleep(self.s.poll_seconds)

    def accept(self, entry: dict) -> None:
        if entry["reasons"]:
            self.add_alert(entry, [REASON_LABEL.get(r, r) for r in entry["reasons"]])
        elif self.s.triage == "claude":
            with self.lock:
                self.triage_queue.append(entry)

    def add_alert(self, entry: dict, reasons: list[str]) -> None:
        msg, chat = entry["message"], entry["chat"]
        with self.lock:
            alert = self.pending.setdefault(
                msg["chatId"], Alert(msg["chatId"], chat.get("name") or msg["chatId"], msg["chatId"].endswith("@g.us"))
            )
            alert.messages.append(msg)
            alert.reasons.extend(r for r in reasons if r not in alert.reasons)
            alert.updated = time.monotonic()

    def flush(self) -> None:
        now = time.monotonic()
        with self.lock:
            ready = [a for a in self.pending.values() if now - a.updated >= self.s.group_seconds]
            for a in ready:
                del self.pending[a.chat_id]
        for alert in ready:
            self.show(alert)

    # ---- triagem por IA ----
    def maybe_triage(self) -> None:
        if self.s.triage != "claude" or time.monotonic() - self.last_triage < self.s.triage_seconds:
            return
        with self.lock:
            batch, self.triage_queue = self.triage_queue, []
        self.last_triage = time.monotonic()
        if batch:
            threading.Thread(target=self.triage, args=(batch,), daemon=True).start()

    def triage(self, batch: list[dict]) -> None:
        lines = []
        for e in batch:
            m = e["message"]
            quoted = f" (respondendo {m['quoted'].get('senderName', '?')}: «{m['quoted']['excerpt']}»)" if m.get("quoted") else ""
            lines.append(f"[{e['seq']}] grupo «{e['chat'].get('name')}» · {m['sender']['name']}{quoted}: {m['text'] or '[' + m['kind'] + ']'}")
        prompt = (
            f"Você faz a triagem das mensagens de grupos de WhatsApp de {self.s.user_name}. "
            f"Marque SÓ as que pedem a atenção de {self.s.user_name}: pedido de ação ou resposta dirigido a ele, "
            "pergunta que ele precisa responder, decisão, prazo ou problema que ele deve tratar. "
            "Conversa geral, avisos sem ação e cumprimentos não entram.\n\n"
            + "\n".join(lines)
            + '\n\nResponda apenas com JSON: [{"seq": <número>, "motivo": "<até 8 palavras>"}] ou [] se nenhuma.'
        )
        try:
            out = subprocess.run(
                ["claude", "-p", "--model", self.s.triage_model, "--strict-mcp-config", "--tools", "", "--no-session-persistence", prompt],
                capture_output=True, text=True, timeout=180, cwd="/tmp",
            ).stdout
            found = json.loads(re.search(r"\[.*\]", out, re.S).group(0))  # type: ignore[union-attr]
        except Exception as err:  # noqa: BLE001 - triagem é melhor esforço
            log.warning("triagem falhou: %s", err)
            return
        by_seq = {e["seq"]: e for e in batch}
        for item in found:
            entry = by_seq.get(item.get("seq"))
            if entry:
                self.add_alert(entry, [f"IA: {item.get('motivo', 'pede atenção')}"])
        log.info("triagem: %d de %d mensagens pedem atenção", len(found), len(batch))

    # ---- notificação ----
    def show(self, alert: Alert) -> None:
        count = len(alert.messages)
        title = alert.chat_name + (f" · {count} mensagens" if count > 1 else "")
        body_lines = [f"{m['sender']['name']}: {self.text_of(m)}" if alert.is_group else self.text_of(m) for m in alert.messages[-3:]]
        body = "\n".join(body_lines)[:500] + f"\n<i>{', '.join(alert.reasons)}</i>"
        log.info("notificando %s (%d)", alert.chat_name, count)
        self.desktop.notify(title, body, {"default": "Falar com o Claude", "claude": "Falar com o Claude", "whatsapp": "Abrir WhatsApp"},
                            lambda action: self.on_action(alert, action))

    def on_action(self, alert: Alert, action: str) -> None:
        log.info("clique em %s: %s", alert.chat_name, action)
        if action in ("default", "claude"):
            self.open_claude(alert)
        elif action == "whatsapp":
            phone = "" if alert.is_group else alert.chat_id.split("@")[0]
            url = f"https://web.whatsapp.com/send?phone={phone}" if phone else "https://web.whatsapp.com/"
            self.launch(self.s.whatsapp_cmd, url)

    def open_claude(self, alert: Alert) -> None:
        msgs = "\n".join(f"- [{m['id']}] {m['sender']['name']}: {self.text_of(m)}" for m in alert.messages[-5:])
        prompt = (
            f"Chegou no WhatsApp, em «{alert.chat_name}» ({alert.chat_id}), algo que precisa da minha atenção:\n{msgs}\n\n"
            "Lê o contexto com o MCP whatsapp (read_messages) e me ajuda a entender e responder. "
            "Não envia nada sem me mostrar o texto antes."
        )
        url = "claude://code/new?q=" + urllib.parse.quote(prompt, safe="")
        self.launch(self.s.claude_cmd, url)

    @staticmethod
    def text_of(m: dict) -> str:
        text = (m.get("text") or "").strip()
        return text if text else f"[{m.get('kind', 'mensagem')}]"

    @staticmethod
    def launch(template: str, url: str) -> None:
        args = [part.replace("{url}", url) for part in shlex.split(template)]
        subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    settings = Settings.load()
    if "--test" in sys.argv:
        n = Notifier(settings)
        n.show(Alert("0@s.whatsapp.net", "Teste do notificador", False, [{"id": "t", "sender": {"name": "Teste"}, "text": "Clique para abrir o Claude.", "kind": "text"}], ["teste"]))
        time.sleep(300)
        return
    Notifier(settings).run()


if __name__ == "__main__":
    main()
