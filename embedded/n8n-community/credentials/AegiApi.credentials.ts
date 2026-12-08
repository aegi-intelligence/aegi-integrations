import type { ICredentialType, INodeProperties, IAuthenticateGeneric, ICredentialTestRequest } from 'n8n-workflow';

export class AegiApi implements ICredentialType {
  name = 'aegiApi';
  displayName = 'AEGI API';
  icon = 'file:aegi.svg' as const;
  test: ICredentialTestRequest = {
    request: { baseURL: 'https://api.apify.com', url: '/v2/users/me', method: 'GET' },
  };
  documentationUrl = 'https://apify.com/aegi-intelligence/aegi-data-integrity-checker';
  properties: INodeProperties[] = [
    { displayName: 'Apify API Token', name: 'token', type: 'string', typeOptions: { password: true }, default: '', required: true },
  ];
  authenticate: IAuthenticateGeneric = {
    type: 'generic',
    properties: { headers: { Authorization: '=Bearer {{$credentials.token}}' } },
  };
}
