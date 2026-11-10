"""Conversation-graph service: TTS-aware discussion clustering."""
import hmac
import os
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat

from .graph import Graph, Message

app = FastAPI(title="Conversation Graph Service", version="0.1.0")
graph = Graph()
TOKEN = os.environ.get("CONVERSATION_GRAPH_TOKEN") or os.environ.get("STREAM_INGEST_TOKEN", "")
CHANNEL_IDS = {
    channel_id.strip()
    for channel_id in os.environ.get("CONVERSATION_GRAPH_CHANNEL_IDS", "").split(",")
    if channel_id.strip()
}
SUPPORTED_SOURCES = frozenset({"text", "voice", "game", "audio"})
DEFAULT_SOURCES = SUPPORTED_SOURCES


def parse_sources(value: str) -> frozenset[str]:
    sources = frozenset(source.strip() for source in value.split(",") if source.strip())
    unknown = sources - SUPPORTED_SOURCES
    if unknown:
        raise ValueError(f"unsupported conversation graph sources: {', '.join(sorted(unknown))}")
    return sources or DEFAULT_SOURCES


SOURCES = parse_sources(os.environ.get("CONVERSATION_GRAPH_SOURCES", ""))


def channel_is_enabled(channel_id: str) -> bool:
    return not CHANNEL_IDS or channel_id in CHANNEL_IDS


class IngestMsg(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=128)
    guild_id: str = Field(min_length=1, max_length=32)
    channel_id: str = Field(min_length=1, max_length=32)
    author_id: str = Field(min_length=1, max_length=32)
    content: str = Field(max_length=4000)
    ts: FiniteFloat = Field(gt=0)
    reply_to: Optional[str] = Field(default=None, max_length=128)
    mentions: list[str] = Field(default_factory=list, max_length=100)
    thread_id: Optional[str] = Field(default=None, max_length=32)
    privacy: Literal["public_channel", "member_channel", "private_thread"] = "public_channel"
    source: Literal["text", "voice", "game", "audio"] = "text"
    topic_domain: Literal["general", "air", "ground", "logistics", "social"] = "general"


def require_auth(request: Request) -> None:
    if not TOKEN:
        raise HTTPException(status_code=503, detail="service token is not configured")
    supplied = request.headers.get("x-stream-token", "")
    if not hmac.compare_digest(supplied, TOKEN):
        raise HTTPException(status_code=401, detail="unauthorized")


@app.get("/health")
async def health():
    graph.prune()
    return {
        "status": "ok",
        "storage": "in_memory",
        "ingestion_enabled": bool(TOKEN and SOURCES),
        "sources": sorted(SOURCES),
        "conversations": len(graph.conversations),
        "messages": len(graph.messages),
    }


@app.post("/ingest")
async def ingest(msg: IngestMsg, request: Request):
    require_auth(request)
    if not channel_is_enabled(msg.channel_id):
        raise HTTPException(status_code=403, detail="channel is not enabled for conversation memory")
    if msg.source not in SOURCES:
        raise HTTPException(status_code=403, detail="source is not enabled for conversation memory")
    conv_id = graph.ingest(Message(**msg.model_dump()))
    return {"conversation_id": conv_id}


@app.get("/conversations")
async def conversations(guild_id: str, request: Request, limit: int = Query(default=10, ge=1, le=25)):
    require_auth(request)
    graph.prune()
    return [
        {
            "conversation_id": c.id,
            "channel_id": c.channel_id,
            "thread_id": c.thread_id,
            "topic_domain": c.topic_domain,
            "participants": sorted(c.participants, key=c.participants.get, reverse=True),
            "message_count": len(c.messages),
            "activity": c.activity,
            "branch_score": graph.branch_score(c.id),
            "last_activity": c.last_activity,
        }
        for c in graph.active(guild_id, limit)
    ]


@app.get("/branch/{conversation_id}")
async def branch(conversation_id: int, request: Request):
    require_auth(request)
    result = graph.resolve(conversation_id)
    result["messages"] = [
        {"id": m.id, "author_id": m.author_id, "content": m.content,
         "ts": m.ts, "reply_to": m.reply_to, "mentions": m.mentions, "source": m.source}
        for m in result["messages"]
    ]
    return result


@app.get("/tts/next")
async def tts_next(guild_id: str, request: Request):
    require_auth(request)
    graph.prune()
    convs = graph.active(guild_id, 1)
    if not convs:
        return {"conversation_id": None, "topic_domain": "general", "messages": []}
    result = graph.resolve(convs[0].id)
    result["messages"] = [
        {"id": m.id, "author_id": m.author_id, "content": m.content,
         "ts": m.ts, "reply_to": m.reply_to, "mentions": m.mentions, "source": m.source}
        for m in result["messages"]
    ]
    return result


@app.delete("/messages/{message_id}")
async def delete_message(message_id: str, request: Request):
    require_auth(request)
    return {"redacted": graph.redact_message(message_id)}


@app.post("/privacy/delete-user")
async def delete_user(request: Request, guild_id: str, user_id: str):
    require_auth(request)
    return {"redacted": graph.redact_user(guild_id, user_id)}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8200)))
