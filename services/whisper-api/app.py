import asyncio
import base64
import binascii
import io
import json
import math
import os
import secrets
import wave
from contextlib import asynccontextmanager

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from scipy.signal import resample_poly
from starlette.concurrency import run_in_threadpool

MAX_BODY_BYTES = 2_600_000
MAX_AUDIO_BYTES = 1_920_044


def decode_audio(encoded: str) -> np.ndarray:
    try:
        data = base64.b64decode(encoded, validate=True)
        if len(data) > MAX_AUDIO_BYTES:
            raise ValueError()
        with wave.open(io.BytesIO(data), "rb") as audio:
            channels, width, rate, frames = audio.getparams()[:4]
            if channels not in (1, 2) or width != 2 or not 8000 <= rate <= 48000 or not 0 < frames <= rate * 10:
                raise ValueError()
            pcm = audio.readframes(frames)
            if len(pcm) != frames * channels * width:
                raise ValueError()
        samples = np.frombuffer(pcm, dtype="<i2").astype(np.float32).reshape(-1, channels).mean(axis=1) / 32768.0
        divisor = math.gcd(rate, 16000)
        return resample_poly(samples, 16000 // divisor, rate // divisor).astype(np.float32)
    except (ValueError, TypeError, binascii.Error, wave.Error, EOFError):
        raise HTTPException(400, "Expected a valid 16-bit mono/stereo PCM WAV, 8-48 kHz, at most 10 seconds.") from None


@asynccontextmanager
async def lifespan(app: FastAPI):
    if not os.environ.get("WHISPER_API_TOKEN"):
        raise RuntimeError("WHISPER_API_TOKEN must be configured")
    import torch
    import whisper

    torch.set_num_threads(2)
    app.state.model = whisper.load_model(os.getenv("WHISPER_MODEL", "base.en"), device="cpu", download_root="/app/models")
    app.state.busy = False
    yield
    app.state.model = None


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/health")
async def health():
    if getattr(app.state, "model", None) is None:
        raise HTTPException(503, "Model unavailable")
    return {"status": "ok", "model": os.getenv("WHISPER_MODEL", "base.en"), "retention": "memory-only"}


@app.post("/transcribe")
async def transcribe(request: Request):
    expected = os.environ.get("WHISPER_API_TOKEN", "")
    supplied = request.headers.get("authorization", "")
    if not expected or not secrets.compare_digest(supplied.encode(), f"Bearer {expected}".encode()):
        raise HTTPException(401, "Unauthorized")
    if getattr(app.state, "model", None) is None:
        raise HTTPException(503, "Model unavailable")
    if getattr(app.state, "busy", False):
        raise HTTPException(429, "Inference busy; retry a later clip")
    app.state.busy = True
    try:
        body = bytearray()
        try:
            async with asyncio.timeout(5):
                async for chunk in request.stream():
                    if len(body) + len(chunk) > MAX_BODY_BYTES:
                        raise HTTPException(413, "Clip too large")
                    body.extend(chunk)
        except TimeoutError:
            raise HTTPException(408, "Upload timed out") from None
        try:
            payload = json.loads(body)
            encoded = payload["audio_base64"]
            if not isinstance(encoded, str):
                raise ValueError()
        except (ValueError, KeyError, TypeError, UnicodeError):
            raise HTTPException(400, "Expected JSON audio_base64") from None
        samples = decode_audio(encoded)
        if await request.is_disconnected():
            raise HTTPException(499, "Client disconnected")
        if float(np.max(np.abs(samples))) < 0.005:
            return {"text": "", "language": "en"}
        try:
            result = await run_in_threadpool(
                app.state.model.transcribe, samples, fp16=False, verbose=None,
                language="en", condition_on_previous_text=False, temperature=0,
            )
        except Exception:
            raise HTTPException(503, "Whisper inference failed") from None
        text = " ".join(
            segment["text"].strip() for segment in result.get("segments", [])
            if segment.get("no_speech_prob", 1) < 0.6 and segment.get("avg_logprob", -10) > -1
        )
        return {"text": text[:12000], "language": result.get("language", "en")}
    finally:
        app.state.busy = False
