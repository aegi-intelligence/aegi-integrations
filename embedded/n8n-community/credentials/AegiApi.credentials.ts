import type { ICredentialType, INodeProperties, IAuthenticateGeneric } from 'n8n-workflow';

export class AegiApi implements ICredentialType {
  name = 'aegiApi';
  displayName = 'AEGI API';
  documentationUrl = 'https://apify.com/aegi-intelligence/aegi-data-integrity-checker';
  properties: INodeProperties[] = [
    { displayName: 'Apify API Token', name: 'token', type: 'string', typeOptions: { password: true }, default: '', required: true },
  ];
  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: { headers: { Authorization: '=Bearer {{$credentials.token}}' } },
  };
}
