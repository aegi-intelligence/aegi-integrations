# Native framework hooks — experimental
LangChain: attach AegiMiddleware to create_agent(middleware=[...]); select tool names explicitly. Both synchronous and asynchronous hooks are supplied. OpenAI: attach build_aegi_input_guardrail() to selected function tools via tool_input_guardrails. Do not treat this as protection for hosted tools or handoffs; the SDK uses different execution paths. These new hooks target only tools whose complete argument set is id and amount. Other selected argument shapes fail closed. Unselected tools are not protected. The operator must authorize data disclosure, cost and action separately. Use the existing tested wrappers for pilots until these native hooks have passed framework runtime acceptance tests. The default configuration blocks hosted requests. These examples are not endorsed by either framework.
References:
https://docs.langchain.com/oss/python/langchain/middleware/custom
https://openai.github.io/openai-agents-python/guardrails/
