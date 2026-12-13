const name = { name: 'name', label: 'Configuration Name', required: true };
const clientId = { name: 'clientId', label: 'Client ID', required: true };
const clientSecret = {
  name: 'clientSecret', label: 'Client Secret', secret: true, required: true,
};

// Microsoft (OneDrive, SharePoint Document Library, SharePoint List).
const configName = { ...name, help: 'Shown to authors when they choose this configuration in Forms.' };
const tenantId = {
  name: 'tenantId', label: 'Tenant ID', required: true, help: 'Microsoft Entra tenant ID (GUID) of your application.',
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
    note: 'Connect exchanges client credentials using the Marketo Identity API and stores one connection per site in AWS DynamoDB. Reconnecting replaces it. This does not create custom activities or test submission delivery.',
    source: 'https://experienceleague.adobe.com/en/docs/experience-manager-learn/forms/aem-forms-with-marketo/part1',
    fields: [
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
    description: 'Connect an AEP OAuth Server-to-Server application for this DA site.',
    fields: [
      { ...name, help: 'Shown to authors when they choose this configuration in Forms.' },
      clientId,
      clientSecret,
      {
        name: 'oauthUrl',
        label: 'OAuth URL',
        type: 'url',
        required: true,
        value: 'https://ims-na1.adobelogin.com/ims/token/v3',
      },
      {
        name: 'orgId',
        label: 'Org ID',
        help: 'Adobe IMS Org ID',
      },
      {
        name: 'platformUrl', label: 'Platform URL', type: 'url', value: 'https://platform.adobe.io',
      },
      {
        name: 'sandbox_name',
        label: 'Sandbox Name',
        options: [{ value: '', label: 'Select a Sandbox' }],
      },
      {
        name: 'schema_id',
        label: 'XDM Schema',
        options: [{ value: '', label: 'Select a Schema' }],
        help: 'Choosing a schema narrows the datasets to those based on it.',
      },
      {
        name: 'dataset_id',
        label: 'Dataset',
        options: [{ value: '', label: 'Select a Dataset' }],
        help: 'Submissions are ingested into this dataset. Choosing it selects its schema.',
      },
    ],
  },
  {
    id: 'onedrive',
    title: 'OneDrive',
    connectLabel: 'Connect to OneDrive',
    description: 'Sign in with your Microsoft Entra application and choose a OneDrive folder.',
    fields: [
      configName, clientId, clientSecret, tenantId,
      { name: 'folderId', label: 'Folder', options: [{ value: '', label: 'Select a folder' }] },
    ],
  },
  {
    id: 'sharepoint',
    title: 'SharePoint Document Library',
    connectLabel: 'Connect to SharePoint',
    description: 'Sign in with your Microsoft Entra application and choose a site, document library and folder.',
    fields: [
      configName, clientId, clientSecret, tenantId,
      { name: 'siteId', label: 'SharePoint Site', options: [{ value: '', label: 'Select a site' }] },
      { name: 'driveId', label: 'Document Library', options: [{ value: '', label: 'Select a library' }] },
      { name: 'folderId', label: 'Folder', options: [{ value: '', label: 'Select a folder' }] },
    ],
  },
  {
    id: 'sharepoint-list',
    title: 'SharePoint List',
    connectLabel: 'Connect to SharePoint List',
    description: 'Sign in with your Microsoft Entra application and choose a site and list.',
    fields: [
      configName, clientId, clientSecret, tenantId,
      { name: 'siteId', label: 'SharePoint Site', options: [{ value: '', label: 'Select a site' }] },
      { name: 'listId', label: 'SharePoint List', options: [{ value: '', label: 'Select a list' }] },
    ],
  },
  {
    id: 'monday',
    title: 'monday.com',
    connectLabel: 'Connect to monday.com',
    description: 'Sign in to monday.com and choose the board (and group) where submissions are added as items.',
    fields: [
      configName,
      { name: 'boardId', label: 'Board', options: [{ value: '', label: 'Select a board' }] },
      {
        name: 'groupId',
        label: 'Group',
        options: [{ value: '', label: 'Any group (board default)' }],
        help: 'Optional. New items go to this group of the board.',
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
    connectLabel: 'Connect to Google Drive',
    description: 'Connect a Google account so submissions can be written to Google Drive.',
    note: 'Sign in with Google and allow full Google Drive access. Adobe\'s Google application holds the authorization; the refresh token is stored server-side for this DA site and never returns to this page. Connecting again replaces the account. Choosing a destination folder is not implemented yet.',
    fields: [{ ...name, help: 'Shown to authors when they choose this configuration in Forms.' }],
  },
  {
    id: 'google-sheets',
    parent: 'google',
    title: 'Google Sheets',
    connectLabel: 'Connect to Google Sheets',
    description: 'Connect a Google account so submissions can be added to Google Sheets.',
    note: 'Sign in with Google and allow Google Sheets access. Adobe\'s Google application holds the authorization; the refresh token is stored server-side for this DA site and never returns to this page. Connecting again replaces the account.',
    fields: [{ ...name, help: 'Shown to authors when they choose this configuration in Forms.' }],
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
