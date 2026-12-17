/**
 * Runs only on custom ACP hosts. Keep a single reader on stdout and a single writer on stdin.
 * The engine's JSON-RPC id stays private to this process. A fresh token binds each decision
 * to one request, even when agents reuse numeric ids across turns.
 */
export const ACP_COORDINATOR = String.raw`import json, os, subprocess, sys, time, uuid
from pathlib import Path

root = Path(sys.argv[1])
run = root / "run"
meta = json.loads((root / "meta.json").read_text(encoding="utf-8"))
try:
    agent = subprocess.Popen(sys.argv[2:], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             start_new_session=True)
except FileNotFoundError:
    sys.exit(127)
except PermissionError:
    sys.exit(126)

def publish(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(value, encoding="utf-8")
    tmp.replace(path)

def send(message):
    agent.stdin.write((json.dumps(dict(message, jsonrpc="2.0")) + "\n").encode())
    agent.stdin.flush()

def emit(message):
    print(json.dumps(message), flush=True)

def permission(request):
    params = request["params"]
    options = {opt["kind"]: opt["optionId"] for opt in params["options"]}
    if not options.get("allow_once"):
        send({"id": request["id"], "result": {"outcome": {"outcome": "cancelled"}}})
        return
    token = uuid.uuid4().hex
    response = run / token
    publish(run / "pending", token)
    emit(dict(request, id=token))
    while not response.exists():
        if agent.poll() is not None:
            raise RuntimeError("ACP exited while waiting for permission")
        time.sleep(0.1)
    reply = json.loads(response.read_text(encoding="utf-8"))
    approved = reply["decision"] == "approve"
    option = options.get("allow_once" if approved else "reject_once")
    outcome = {"outcome": "selected", "optionId": option} if option else {"outcome": "cancelled"}
    send({"id": request["id"], "result": {"outcome": outcome}})
    (run / "pending").unlink()
    response.unlink()
    emit({"event": {"type": "interaction.resolved", "interactionId": token,
                    "outcome": "approved" if approved else "denied"}})
    publish(root / ("ack-" + token), "1")

def call(method, params):
    send({"id": method, "method": method, "params": params})
    for line in agent.stdout:
        msg = json.loads(line)
        if "method" in msg:
            if "id" in msg:
                if (msg["method"] == "session/request_permission" and method == "session/prompt"
                        and msg["params"]["sessionId"] == params["sessionId"]):
                    permission(msg)
                else:
                    send({"id": msg["id"], "error": {"code": -32601, "message": "Unsupported request"}})
            elif msg["method"] == "session/update":
                # Loading replays prior turns, which are already in our durable log.
                update = msg["params"]
                if ((method == "session/prompt" and update["sessionId"] == params["sessionId"])
                        or update["update"]["sessionUpdate"] == "available_commands_update"):
                    emit(msg)
            continue
        if msg.get("id") != method:
            continue
        if "error" in msg:
            emit(msg)
            raise RuntimeError("ACP request failed")
        return msg["result"]
    raise RuntimeError("ACP closed stdout before replying to " + method)

try:
    publish(run / "target", str(-agent.pid))
    init = call("initialize", {"protocolVersion": 1, "clientCapabilities": {}})
    if init["protocolVersion"] != 1:
        raise RuntimeError("Unsupported ACP version")
    setup = {"cwd": os.getcwd(), "mcpServers": []}
    session = meta.get("externalSessionId")
    if session:
        if init.get("agentCapabilities", {}).get("loadSession") is not True:
            raise RuntimeError("ACP agent does not support session/load")
        call("session/load", dict(setup, sessionId=session))
    else:
        session = call("session/new", setup)["sessionId"]
        if not isinstance(session, str) or not session.strip():
            raise RuntimeError("Missing ACP sessionId")
        meta["externalSessionId"] = session
        publish(root / "meta.json", json.dumps(meta, separators=(",", ":")) + "\n")
        emit({"jsonrpc": "2.0", "id": "session/new", "result": {"sessionId": session}})
    text = (root / "prompt.txt").read_bytes().decode("utf-8")
    result = call("session/prompt", {"sessionId": session, "prompt": [{"type": "text", "text": text}]})
    if result["stopReason"] == "cancelled":
        sys.exit(130)
except Exception as error:
    if (run / "cancel").exists():
        sys.exit(130)
    emit({"event": {"type": "error", "message": str(error)}})
    sys.exit(1)
finally:
    try:
        agent.stdin.close()
    except BrokenPipeError:
        pass
    try:
        exit_code = agent.wait(timeout=2)
    except subprocess.TimeoutExpired:
        # A stdio server may stay alive after a successful prompt and EOF.
        exit_code = 0
        agent.terminate()
        try:
            agent.wait(timeout=2)
        except subprocess.TimeoutExpired:
            agent.kill()
            agent.wait()
if exit_code:
    sys.exit(exit_code if exit_code > 0 else 128 - exit_code)
`;
