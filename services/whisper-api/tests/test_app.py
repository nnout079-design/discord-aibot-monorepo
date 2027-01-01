import base64
import io
import os
import unittest
import wave
from unittest.mock import Mock, patch

import httpx
import numpy as np
from fastapi import HTTPException
from app import app, decode_audio, MAX_BODY_BYTES


def clip(seconds=0.1, rate=48000, channels=2, amplitude=1000):
    output = io.BytesIO()
    with wave.open(output, "wb") as audio:
        audio.setnchannels(channels)
        audio.setsampwidth(2)
        audio.setframerate(rate)
        audio.writeframes(np.full(int(seconds * rate) * channels, amplitude, dtype="<i2").tobytes())
    return base64.b64encode(output.getvalue()).decode()


class AudioTests(unittest.TestCase):
    def test_resamples_stereo_to_16khz_mono(self):
        samples = decode_audio(clip())
        self.assertEqual(samples.shape, (1600,))
        self.assertEqual(samples.dtype, np.float32)

    def test_invalid_and_oversized_audio_rejected(self):
        for encoded in ["not-base64", base64.b64encode(b"not-wave").decode(), clip(seconds=10.1), clip(channels=3)]:
            with self.assertRaises(HTTPException):
                decode_audio(encoded)


class ApiTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.env = patch.dict(os.environ, {"WHISPER_API_TOKEN": "test-token"})
        self.env.start()
        app.state.model = Mock()
        app.state.busy = False
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.headers = {"authorization": "Bearer test-token"}

    async def asyncTearDown(self):
        await self.client.aclose()
        self.env.stop()
        app.state.model = None

    async def test_auth_required_and_fails_closed_without_token(self):
        response = await self.client.post("/transcribe", json={})
        self.assertEqual(response.status_code, 401)
        with patch.dict(os.environ, {"WHISPER_API_TOKEN": ""}):
            response = await self.client.post("/transcribe", headers=self.headers, json={})
        self.assertEqual(response.status_code, 401)
        app.state.model.transcribe.assert_not_called()

    async def test_health_requires_loaded_model(self):
        self.assertEqual((await self.client.get("/health")).status_code, 200)
        app.state.model = None
        self.assertEqual((await self.client.get("/health")).status_code, 503)

    async def test_silence_does_not_invoke_whisper(self):
        response = await self.client.post("/transcribe", headers=self.headers, json={"audio_base64": clip(amplitude=0)})
        self.assertEqual(response.json()["text"], "")
        app.state.model.transcribe.assert_not_called()

    async def test_low_confidence_segments_are_discarded(self):
        app.state.model.transcribe.return_value = {"language": "en", "segments": [
            {"text": " hello", "no_speech_prob": 0.1, "avg_logprob": -0.1},
            {"text": " hallucination", "no_speech_prob": 0.9, "avg_logprob": -0.1},
        ]}
        response = await self.client.post("/transcribe", headers=self.headers, json={"audio_base64": clip()})
        self.assertEqual(response.json(), {"text": "hello", "language": "en"})
        self.assertFalse(app.state.busy)

    async def test_invalid_body_and_size_limits(self):
        for payload in [{}, {"audio_base64": 123}, {"audio_base64": "invalid"}]:
            response = await self.client.post("/transcribe", headers=self.headers, json=payload)
            self.assertEqual(response.status_code, 400)
            self.assertFalse(app.state.busy)
        response = await self.client.post("/transcribe", headers=self.headers, content=b"x" * (MAX_BODY_BYTES + 1))
        self.assertEqual(response.status_code, 413)
        self.assertFalse(app.state.busy)
        app.state.model.transcribe.assert_not_called()

    async def test_busy_rejected_without_queue(self):
        app.state.busy = True
        response = await self.client.post("/transcribe", headers=self.headers, json={"audio_base64": clip()})
        self.assertEqual(response.status_code, 429)
        app.state.model.transcribe.assert_not_called()

    async def test_inference_errors_do_not_expose_transcripts(self):
        app.state.model.transcribe.side_effect = RuntimeError("private transcript")
        response = await self.client.post("/transcribe", headers=self.headers, json={"audio_base64": clip()})
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("private transcript", response.text)
        self.assertFalse(app.state.busy)
