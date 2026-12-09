"""Experimental framework examples; importing does not contact a service."""
from typing import TypedDict
from aegi_gate import execute_validated

def _simulate(record):
    return {"simulated": True, "record": record}

def _validate(order_id, amount, enabled, transport=None):
    if type(order_id) is not str or not order_id.strip() or type(amount) not in (int, float):
        raise ValueError("Invalid synthetic order")
    return execute_validated(
        _simulate, {"id": order_id, "amount": amount},
        required_fields=["id", "amount"],
        field_types={"id": "string", "amount": "number"},
        allow_paid_call=enabled is True, transport=transport,
    )

def build_langchain_tool(*, enable_hosted_validation=False, transport=None):
    from langchain.tools import tool
    @tool
    def simulate_order(order_id: str, amount: float) -> dict:
        """Simulate an order after an integrity check; never place an actual order."""
        return _validate(order_id, amount, enable_hosted_validation, transport)
    return simulate_order

class OrderState(TypedDict, total=False):
    order_id: str
    amount: float
    result: dict

def build_langgraph(*, enable_hosted_validation=False, transport=None):
    from langgraph.graph import START, END, StateGraph
    def guarded_action(state: OrderState):
        # Validation and simulated action share one node, with no retry policy.
        return {"result": _validate(state["order_id"], state["amount"],
                                    enable_hosted_validation, transport)}
    return (StateGraph(OrderState)
            .add_node("guarded_action", guarded_action)
            .add_edge(START, "guarded_action")
            .add_edge("guarded_action", END)
            .compile())
