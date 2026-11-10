import time
import unittest

from src.graph import Graph, Message, classify_topic_domain
from src.graph import CONVERSATION_TTL_S


class ConversationGraphTests(unittest.TestCase):
    def setUp(self):
        self.graph = Graph()

    def message(self, message_id, content, **kwargs):
        return Message(
            id=message_id,
            guild_id="guild-1",
            channel_id="channel-1",
            author_id=kwargs.pop("author_id", f"user-{message_id}"),
            content=content,
            ts=kwargs.pop("ts", time.time()),
            **kwargs,
        )

    def test_reply_is_joined_to_parent_exchange(self):
        parent = self.message("1", "Let's rotate to the next objective")
        parent_conversation = self.graph.ingest(parent)
        reply = self.message("2", "Agreed, let's go", reply_to="1")

        self.assertEqual(self.graph.ingest(reply), parent_conversation)
        self.assertEqual(
            [message.id for message in self.graph.resolve(parent_conversation)["messages"]],
            ["1", "2"],
        )

    def test_threads_remain_separate(self):
        first = self.message("1", "the strategy is to defend objective", thread_id="thread-1")
        second = self.message("2", "the strategy is to defend objective", thread_id="thread-2")

        first_conversation = self.graph.ingest(first)
        second_conversation = self.graph.ingest(second)

        self.assertNotEqual(first_conversation, second_conversation)

    def test_air_discussion_gets_a_distinct_topic_domain(self):
        self.assertEqual(classify_topic_domain("Enemy helicopter spotted over airspace"), "air")
        air = self.message("1", "Enemy helicopter spotted over airspace")
        ground = self.message("2", "Infantry is pushing the objective")

        air_id = self.graph.ingest(air)
        ground_id = self.graph.ingest(ground)

        self.assertNotEqual(air_id, ground_id)
        self.assertEqual(self.graph.resolve(air_id)["topic_domain"], "air")

    def test_ingest_is_idempotent_for_duplicate_discord_events(self):
        message = self.message("same-id", "The squad is ready")
        first = self.graph.ingest(message)
        duplicate = self.graph.ingest(self.message("same-id", "The squad is ready"))

        self.assertEqual(first, duplicate)
        self.assertEqual(len(self.graph.messages), 1)

    def test_redaction_and_expiry_remove_message_content(self):
        conversation_id = self.graph.ingest(self.message("old", "A private old exchange", ts=1))
        self.assertTrue(self.graph.redact_message("old"))
        self.assertEqual(self.graph.messages["old"].content, "")

        self.graph.prune(now=CONVERSATION_TTL_S + 2)
        self.assertNotIn(conversation_id, self.graph.conversations)
        self.assertNotIn("old", self.graph.messages)

    def test_redacting_a_reply_parent_does_not_hide_followups(self):
        conversation_id = self.graph.ingest(self.message("parent", "Initial callout"))
        self.graph.ingest(self.message("reply", "Acknowledged", reply_to="parent"))

        self.graph.redact_message("parent")

        self.assertEqual(
            [message.id for message in self.graph.resolve(conversation_id)["messages"]],
            ["reply"],
        )

    def test_user_redaction_clears_their_messages_mentions_and_topic_terms(self):
        conversation_id = self.graph.ingest(
            self.message("mention", "shared context", author_id="other", mentions=["user-redact"])
        )
        self.graph.ingest(self.message("user-message", "topsecretword contribution", author_id="user-redact"))

        self.assertEqual(self.graph.redact_user("guild-1", "user-redact"), 1)

        self.assertEqual(self.graph.messages["user-message"].content, "")
        self.assertEqual(self.graph.messages["mention"].mentions, [])
        self.assertNotIn("user-redact", self.graph.resolve(conversation_id)["participants"])
        self.assertNotIn("topsecretword", self.graph.conversations[conversation_id].topic_words)


if __name__ == "__main__":
    unittest.main()
