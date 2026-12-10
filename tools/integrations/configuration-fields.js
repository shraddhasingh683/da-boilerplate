const name = { name: 'name', label: 'Configuration Name', required: true };
const clientId = { name: 'clientId', label: 'Client ID', required: true };
const clientSecret = {
  name: 'clientSecret', label: 'Client Secret', secret: true, required: true,
};

const restAuthentication = {
  None: [],
  'OAuth 2.0': [
    { ...clientId, name: 'client_id', label: 'Client Id' },
    { ...clientSecret, name: 'client_secret' },
    { name: 'oAuthUrl', label: 'OAuth URL', type: 'url' },
    { name: 'refresh_token_uri', label: 'Refresh Token URL', type: 'url' },
    { name: 'access_token_uri', label: 'Access Token URL', type: 'url' },
    { name: 'authorization_scope', label: 'Authorization Scope' },
    { name: 'resource', label: 'Resource (Optional)' },
    {
      name: 'selectHeader',
      label: 'Authentication Header',
      options: ['Authorization Bearer', 'Authorization Token', 'Token', 'Custom Header'],
    },
  ],
  'Basic Authentication': [
    { name: 'userName', label: 'Username' },
    { name: 'password', label: 'Password', secret: true },
  ],
  'API Key': [
    { name: 'apiKey', label: 'API Key', secret: true },
    { name: 'paramName', label: 'Parameter Name' },
    {
      name: 'location',
      label: 'Location',
      options: [{ value: 'header', label: 'Header' }, { value: 'query', label: 'Query' }],
    },
  ],
  'Custom Authentication': [
    {
      name: 'customAuth',
      label: 'Authentication Implementation',
      help: 'An AEM authentication implementation cannot run in AWS without a corresponding runtime adapter.',
    },
  ],
};

export const integrations = [
  {
    id: 'marketo',
    title: 'Marketo',
    connectLabel: 'Connect to Marketo',
    description: 'Configure the classic Marketo REST API connection.',
    note: 'Uses a server-to-server client-credentials exchange with the Identity URL, not a browser consent flow. The existing MT IMS/locator consumer needs a separate adapter for these credentials.',
    source: 'https://experienceleague.adobe.com/en/docs/experience-manager-learn/forms/aem-forms-with-marketo/part1',
    fields: [
      name,
      clientId,
      clientSecret,
      {
        name: 'identityUrl',
        label: 'Identity URL',
        type: 'url',
        required: true,
        help: 'Use the Identity URL from Marketo Admin > Integration > Web Services.',
      },
    ],
  },
  {
    id: 'aep',
    title: 'Adobe Experience Platform',
    connectLabel: 'Connect to AEP',
    description: 'Explore AEP connection and sandbox settings separately from form schema and dataset settings.',
    note: 'Uses server-to-server OAuth through Adobe IMS, not a browser consent flow. OAuth scopes are supplied automatically by the connection service. Connect validates credentials and discovers sandboxes. XDM Schema and Dataset are selected for each form.',
    fields: [
      {
        ...name,
        help: 'Use lowercase letters, numbers, and hyphens, for example customer-aep-dev.',
      },
      clientId,
      clientSecret,
      {
        name: 'oAuthUrl',
        label: 'OAuth URL',
        type: 'url',
        required: true,
        value: 'https://ims-na1.adobelogin.com/ims/token/v3',
        readOnly: true,
      },
      {
        name: 'platformUrl',
        label: 'Base URL',
        type: 'url',
        required: true,
        value: 'https://platform.adobe.io',
      },
      {
        name: 'orgId',
        label: 'Org ID',
        required: true,
        help: 'The Adobe IMS organization ID, not a DA organization or GitHub account name.',
      },
      {
        name: 'sandbox_name',
        label: 'Sandbox Name',
        required: true,
        readOnly: true,
        help: 'Select from verified sandboxes after Connect is enabled. No sandbox credentials or IDs are invented.',
      },
    ],
  },
  {
    id: 'rest',
    title: 'REST endpoint',
    description: 'Explore the existing AEM REST authentication modes and their fields.',
    note: 'The authentication fields follow the AEM REST data-source configuration. Connection credentials are separate from form mappings. The AWS REST validator and delivery adapter are not implemented.',
    source: 'https://experienceleague.adobe.com/en/docs/experience-manager-cloud-service/content/forms/integrate/use-form-data-model/configure-data-sources',
    fields: [
      name,
      {
        name: 'serviceEndPoint', label: 'Service Endpoint', type: 'url', required: true,
      },
      {
        name: 'selectAuthentication',
        label: 'Authentication Type',
        options: Object.keys(restAuthentication),
      },
    ],
  },
  {
    id: 'google',
    title: 'Google',
    description: 'Choose Google Drive or Google Sheets.',
    children: ['google-drive', 'google-sheets'],
  },
  {
    id: 'google-drive',
    parent: 'google',
    title: 'Google Drive',
    description: 'Explore the planned Google Drive integration.',
    pending: 'An equivalent AEM Forms cloud-configuration contract has not been verified. Credential fields are intentionally not invented. Drive submission output is also undecided.',
  },
  {
    id: 'google-sheets',
    parent: 'google',
    title: 'Google Sheets',
    description: 'Explore the planned Google Sheets integration.',
    pending: 'An equivalent AEM Forms cloud-configuration contract has not been verified. The current MT Google client uses shared service credentials, not an org/site-scoped customer connection. No customer credential fields are invented here.',
  },
];

export function getIntegration(id) {
  const integration = integrations.find((item) => item.id === id);
  if (!integration) {
    throw new RangeError('Unknown integration.');
  }
  return integration;
}

export function getConfigurationFields(
  id,
  authenticationType = 'None',
  authenticationHeader = 'Authorization Bearer',
) {
  const integration = getIntegration(id);
  if (id !== 'rest') {
    return integration.fields || [];
  }
  if (!Object.prototype.hasOwnProperty.call(restAuthentication, authenticationType)) {
    throw new RangeError('Unknown REST authentication type.');
  }
  const fields = [...integration.fields, ...restAuthentication[authenticationType]];
  if (authenticationType === 'OAuth 2.0') {
    const header = fields.find((field) => field.name === 'selectHeader');
    if (!header.options.includes(authenticationHeader)) {
      throw new RangeError('Unknown REST authentication header.');
    }
    if (authenticationHeader === 'Custom Header') {
      fields.push({ name: 'customHeader', label: 'Custom Header' });
    }
  }
  return fields;
}
