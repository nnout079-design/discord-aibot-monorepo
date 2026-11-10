import unittest

from src.main import DEFAULT_SOURCES, channel_is_enabled, parse_sources, require_auth
from src.graph import CONVERSATION_TTL_S, Graph, Message
from fastapi import HTTPException


class SourcePolicyTests(unittest.TestCase):
    def test_media_only_sources_exclude_text(self):
        self.assertEqual(parse_sources("voice,game,audio"), frozenset({"voice", "game", "audio"}))

    def test_empty_source_config_defaults_to_all_known_sources(self):
        self.assertEqual(parse_sources(""), DEFAULT_SOURCES)

    def test_unknown_source_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "unsupported conversation graph sources"):
            parse_sources("voice,video")

    def test_empty_channel_list_relies_on_authenticated_voice_opt_in(self):
        self.assertTrue(channel_is_enabled("any-voice-channel"))

    def test_configured_channel_list_restricts_ingestion(self):
        import src.main as main
        previous = main.CHANNEL_IDS
        try:
            main.CHANNEL_IDS = {"voice-1"}
            self.assertTrue(channel_is_enabled("voice-1"))
            self.assertFalse(channel_is_enabled("voice-2"))
        finally:
            main.CHANNEL_IDS = previous

    def test_stale_voice_conversations_are_expired(self):
        graph = Graph()
        message = Message("voice-1", "guild", "voice", "user", "transcript", 1)
        conversation_id = graph.ingest(message)
        self.assertEqual(graph.prune(now=CONVERSATION_TTL_S + 2), 1)
        self.assertNotIn(conversation_id, graph.conversations)
        self.assertNotIn("voice-1", graph.messages)

    def test_missing_service_token_fails_closed(self):
        class Request:
            headers = {}

        with self.assertRaises(HTTPException) as raised:
            require_auth(Request())
        self.assertEqual(raised.exception.status_code, 503)


if __name__ == "__main__":
    unittest.main()
