import type { IExecuteFunctions, INodeExecutionData, INodeType, INodeTypeDescription } from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

export class Aegi implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'AEGI Data Integrity',
    name: 'aegi',
    icon: 'file:aegi.svg',
    group: [],
    // An undefined descriptor leaves the node unavailable as an agent tool.
    usableAsTool: undefined,
    version: 1,
    description: 'Validate selected action records using the hosted AEGI service',
    defaults: { name: 'AEGI Data Integrity' },
    inputs: [NodeConnectionTypes.Main],
    outputs: [NodeConnectionTypes.Main],
    credentials: [{ name: 'aegiApi', required: true }],
    properties: [
      { displayName: 'Enable Billable Validation', name: 'enableBillable', type: 'boolean', default: false,
        description: 'Whether to authorize sending selected fields to Apify and incurring usage charges; configure as a fixed operator setting' },
    ],
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const input = this.getInputData();
    if (input.length !== 1) {
      throw new NodeOperationError(this.getNode(), 'Exactly one input record is required');
    }
    if (this.getNodeParameter('enableBillable', 0) !== true) {
      throw new NodeOperationError(this.getNode(), 'Billable validation is disabled');
    }
    const { id, action, amount } = input[0].json;
    if (typeof id !== 'string' || !id.trim() || typeof action !== 'string' || !action.trim() ||
        typeof amount !== 'number' || !Number.isFinite(amount)) {
      throw new NodeOperationError(this.getNode(), 'Invalid ID, action or amount');
    }
    const record = { id, action, amount };
    let response: unknown;
    try {
      response = await this.helpers.httpRequestWithAuthentication.call(this, 'aegiApi', {
        method: 'POST',
        url: 'https://api.apify.com/v2/acts/aegi-intelligence~aegi-data-integrity-checker/run-sync-get-dataset-items',
        json: true,
        disableFollowRedirect: true,
        timeout: 10000,
        body: { records: [record], requiredFields: ['id','action','amount'], strictMode: false,
          options: { allowEmptyStrings: false, fieldTypes: { id: 'string', action: 'string', amount: 'number' } } },
      });
    } catch {
      throw new NodeOperationError(this.getNode(), 'Hosted validation unavailable');
    }
    if (!Array.isArray(response) || response.length !== 1 || response[0]?.index !== 0 ||
        response[0]?.status !== 'PASS' || !Array.isArray(response[0]?.issues) || response[0].issues.length !== 0) {
      throw new NodeOperationError(this.getNode(), 'Validation failed or incomplete');
    }
    return [[{ json: { status: 'PASS', record, verificationSource: 'AEGI_APIFY_API' }, pairedItem: { item: 0 } }]];
  }
}
