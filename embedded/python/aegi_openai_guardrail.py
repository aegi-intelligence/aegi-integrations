"""Experimental native OpenAI Agents SDK input tool guardrail."""
import asyncio
import json
from agents import ToolGuardrailFunctionOutput
from agents.decorators import tool_input_guardrail
from aegi_gate import execute_validated, ValidationBlocked

def build_aegi_input_guardrail(*, enable_hosted_validation=False, transport=None):
    """Attach to selected function tools with exactly id and amount arguments.
    Keep the SDK argument pipeline and business authorization separate.
    """
    @tool_input_guardrail
    async def aegi_check(data):
        try:
            args = json.loads(data.context.tool_arguments or "{}")
            if (not isinstance(args, dict) or set(args) != {"id", "amount"}
                or type(args["id"]) is not str or not args["id"].strip()
                or type(args["amount"]) not in (int, float)):
                raise ValidationBlocked("Unsupported action arguments")
            await asyncio.to_thread(
                execute_validated, lambda snapshot: snapshot, args,
                required_fields=["id", "amount"],
                field_types={"id": "string", "amount": "number"},
                allow_paid_call=enable_hosted_validation is True, transport=transport,
            )
        except (ValidationBlocked, ValueError, TypeError):
            return ToolGuardrailFunctionOutput.reject_content("AEGI integrity validation blocked this call.")
        return ToolGuardrailFunctionOutput.allow()
    return aegi_check
