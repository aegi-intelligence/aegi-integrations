"""Example for the OpenAI Agents SDK; does not start an agent or call an API."""
import asyncio
from agents import function_tool
from aegi_gate import execute_validated

def build_simulated_tool(*, enable_hosted_validation=False, transport=None):
    """The operator opts in; the agent cannot change validation policy or billing."""
    @function_tool(failure_error_function=None)
    async def simulate_order(order_id: str, amount: float) -> str:
        """Simulate an order after a hosted integrity check. No real order is placed."""
        def action(record):
            return "Simulated order " + record["id"]
        return await asyncio.to_thread(
            execute_validated, action, {"id": order_id, "amount": amount},
            required_fields=["id", "amount"],
            field_types={"id": "string", "amount": "number"},
            allow_paid_call=enable_hosted_validation is True, transport=transport,
        )
    return simulate_order
