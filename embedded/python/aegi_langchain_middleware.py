"""Experimental native LangChain tool-call middleware for operator-selected tools."""
import asyncio
from copy import deepcopy
from langchain.agents.middleware import AgentMiddleware
from aegi_gate import execute_validated, ValidationBlocked

class AegiMiddleware(AgentMiddleware):
    def __init__(self, *, tool_names, enable_hosted_validation=False, transport=None):
        super().__init__()
        self.tool_names = frozenset(tool_names)
        self.enabled = enable_hosted_validation is True
        self.transport = transport

    def _checked_request(self, request):
        call = deepcopy(request.tool_call)
        args = call.get("args")
        # Narrow pilot policy: validate every argument or deny. No unapproved fields.
        if (not isinstance(args, dict) or set(args) != {"id", "amount"}
            or type(args["id"]) is not str or not args["id"].strip()
            or type(args["amount"]) not in (int, float)):
            raise ValidationBlocked("Unsupported action arguments")
        validated = execute_validated(
            lambda snapshot: snapshot, args,
            required_fields=["id", "amount"],
            field_types={"id": "string", "amount": "number"},
            allow_paid_call=self.enabled, transport=self.transport,
        )
        call["args"] = validated
        return request.override(tool_call=call)

    def wrap_tool_call(self, request, handler):
        if request.tool_call["name"] not in self.tool_names:
            return handler(request)
        return handler(self._checked_request(request))

    async def awrap_tool_call(self, request, handler):
        if request.tool_call["name"] not in self.tool_names:
            return await handler(request)
        checked = await asyncio.to_thread(self._checked_request, request)
        return await handler(checked)
