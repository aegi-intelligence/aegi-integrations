"""Candidate A2A/ACP mailbox bridge. Run only on an approved persistent host."""
import os
from replies import reply

def main():
    # The existing Agentverse registration URI is a secret, never a public agent address.
    uri = os.environ.get("AGENT_URI", "").strip()
    if not uri:
        raise SystemExit("Existing Agentverse AGENT_URI required via local secret storage.")
    # SDK initialization precedes A2A application construction.
    from agentverse_sdk.a2a import init as agentverse_init
    agentverse_init(uri, mailbox=True)

    import uvicorn
    app = build_app()
    uvicorn.run(app, host="127.0.0.1", port=9999, access_log=False)


def build_app():
    # Import after SDK initialization for production; offline test constructs app without it.
    from a2a.server.agent_execution import AgentExecutor, RequestContext
    from a2a.server.events import EventQueue
    from a2a.server.request_handlers import DefaultRequestHandler
    from a2a.server.routes import create_agent_card_routes, create_jsonrpc_routes
    from a2a.server.tasks import InMemoryTaskStore
    from a2a.types import AgentCard, AgentCapabilities, AgentInterface, AgentProvider, AgentSkill
    from a2a.helpers import new_text_message
    from starlette.applications import Starlette

    class DiscoveryExecutor(AgentExecutor):
        async def execute(self, context: RequestContext, event_queue: EventQueue):
            answer = reply(context.get_user_input())
            await event_queue.enqueue_event(new_text_message(answer, context_id=context.context_id))

        async def cancel(self, context: RequestContext, event_queue: EventQueue):
            await event_queue.enqueue_event(new_text_message("No background task or payment is running.", context_id=context.context_id))

    card = AgentCard(
        name="AEGI Intelligence",
        description="Free discovery and safe purchase guidance for deterministic JSON and finalized USDC transfer verification. Paid execution is external.",
        supported_interfaces=[AgentInterface(protocol_binding="JSONRPC", protocol_version="1.0", url="http://localhost:9999")],
        version="0.1.0",
        default_input_modes=["text"],
        default_output_modes=["text"],
        capabilities=AgentCapabilities(streaming=False),
        provider=AgentProvider(organization="AEGI Intelligence", url="https://aegi-integrations.malglaivecyril.workers.dev"),
        documentation_url="https://aegi-integrations.malglaivecyril.workers.dev/openapi.json",
        skills=[
            AgentSkill(id="json-purchase-guidance", name="JSON integrity purchase guidance", description="Find the correct paid JSON validation API and input schema; no validation runs in chat.", tags=["json","integrity","duplicate IDs","invoice","x402","mpp"], examples=["Check duplicate IDs in my order data"]),
            AgentSkill(id="transfer-purchase-guidance", name="USDC reconciliation purchase guidance", description="Find the paid finalized Optimism USDC verification API; no transfer is performed.", tags=["usdc","optimism","reconciliation","verification"], examples=["How do I verify a finalized USDC transfer?"]),
        ],
    )
    handler = DefaultRequestHandler(agent_card=card, agent_executor=DiscoveryExecutor(), task_store=InMemoryTaskStore())
    routes = create_agent_card_routes(card)
    routes.extend(create_jsonrpc_routes(handler, rpc_url="/"))
    return Starlette(routes=routes)

if __name__ == "__main__":
    main()
