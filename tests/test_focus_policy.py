import unittest
from unittest.mock import patch
from focus_policy import FocusPolicy


class Monitor:
    ACTIONS = [(n, n, 1) for n in ("phone_away", "micro_break", "easy_task", "breathing",
                                    "stretch_walk", "water", "sprint")]

    @staticmethod
    def encode_state(*args):
        return 0


class Q:
    def __getitem__(self, key):
        return 0.0


class Agent:
    Q = Q()
    epsilon = 0

    def __init__(self):
        self.updates = []

    def update(self, *args):
        self.updates.append(args)


class PolicyTest(unittest.TestCase):
    def test_only_tried_actions_learn(self):
        agent = Agent()
        policy = FocusPolicy(Monitor, agent, title="Write report")
        policy.observe(1000, 40, False, 0, force=True)
        policy.observe(1181, 70, False, 0)
        self.assertFalse(agent.updates)
        policy.observe(1200, 40, False, 0, force=True)
        with patch("focus_policy.time.time", return_value=1200):
            policy.implemented()
        policy.observe(1246, 90, False, 0)
        self.assertEqual(len(agent.updates), 1)
        self.assertTrue(policy.context_values)
        policy.complete()
        self.assertEqual(len(agent.updates), 2)
        self.assertTrue(next(iter(policy.context_values)).startswith("writing:"))


if __name__ == "__main__":
    unittest.main()
