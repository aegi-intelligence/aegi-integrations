import asyncio
import json
import unittest
from unittest.mock import patch
from aegi_gate import ValidationBlocked
from langchain_langgraph_example import build_langchain_tool, build_langgraph
from openai_agents_example import build_simulated_tool
from agents.tool_context import ToolContext

PASS = [{"index": 0, "status": "PASS", "issues": []}]
FAIL = [{"index": 0, "status": "FAIL", "issues": ["invalid"]}]
ORDER = {"order_id": "test", "amount": 42.0}

def transport(response):
    def send(payload, token, timeout):
        assert payload["records"] == [{"id": "test", "amount": 42.0}]
        return response
    return send

class FrameworkTests(unittest.TestCase):
    def test_langchain(self):
        for response in (PASS, FAIL, []):
            with self.subTest(response=response):
                tool = build_langchain_tool(enable_hosted_validation=True, transport=transport(response))
                if response == PASS:
                    self.assertTrue(tool.invoke(ORDER)["simulated"])
                else:
                    with patch("langchain_langgraph_example._simulate") as action:
                        with self.assertRaises(ValidationBlocked):
                            tool.invoke(ORDER)
                        action.assert_not_called()

    def test_langgraph(self):
        for response in (PASS, FAIL, []):
            with self.subTest(response=response):
                graph = build_langgraph(enable_hosted_validation=True, transport=transport(response))
                if response == PASS:
                    self.assertTrue(graph.invoke(ORDER)["result"]["simulated"])
                else:
                    with patch("langchain_langgraph_example._simulate") as action:
                        with self.assertRaises(ValidationBlocked):
                            graph.invoke(ORDER)
                        action.assert_not_called()

    def test_openai_sdk(self):
        for response in (PASS, FAIL, []):
            with self.subTest(response=response):
                tool = build_simulated_tool(enable_hosted_validation=True, transport=transport(response))
                args = json.dumps(ORDER)
                ctx = ToolContext(context=None, tool_name=tool.name, tool_call_id="test", tool_arguments=args)
                if response == PASS:
                    self.assertIn("Simulated order test", str(asyncio.run(tool.on_invoke_tool(ctx, args))))
                else:
                    with self.assertRaises(ValidationBlocked):
                        asyncio.run(tool.on_invoke_tool(ctx, args))

    def test_default_no_billing(self):
        def forbidden(*args):
            raise AssertionError("Transport must never run without opt-in")
        tool = build_langchain_tool(transport=forbidden)
        with self.assertRaises(ValidationBlocked):
            tool.invoke(ORDER)
        with self.assertRaises(ValidationBlocked):
            build_langgraph(transport=forbidden).invoke(ORDER)
        sdk = build_simulated_tool(transport=forbidden)
        args = json.dumps(ORDER)
        ctx = ToolContext(context=None, tool_name=sdk.name, tool_call_id="test", tool_arguments=args)
        with self.assertRaises(ValidationBlocked):
            asyncio.run(sdk.on_invoke_tool(ctx, args))

if __name__ == "__main__":
    unittest.main()
