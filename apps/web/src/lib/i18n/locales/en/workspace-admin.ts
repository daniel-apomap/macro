export default {
  employees: 'Employees',
  createEmployee: 'Create employee',
  employeeFirstName: 'First name',
  employeeAddressVerified:
    'I confirmed that this work address belongs to the employee. Their login codes will go here.',
  employeeLastName: 'Last name',
  employeeFailed: 'Employee setup failed. Check the settings and try again.',
  manageConnection: 'Mail and calendar',
  managedByAdministrator:
    'Your workspace administrator manages your mailbox and calendar in Employees.',
  retryEmployeeLogin: 'Finish workspace login setup',
  currentConnection: 'Saved connection: {{provider}} · {{url}}',
  connectionProvider: 'Company mailbox and calendar provider',
  chooseProvider: 'Select a provider to replace the saved connection',
  configureLater: 'Set up later',
  connectionHint:
    'Use an existing provider mailbox with this work address. Enter app passwords, not the main account password. Macro checks the inbox, outgoing mail and calendar write permission before saving.',
  mailAppPassword: 'Mail app password (IMAP and SMTP)',
  calendarCollection: 'Calendar collection URL (CalDAV)',
  calendarAppPassword:
    'Calendar app password (leave blank to use the mail app password)',
  savingEmployee: 'Saving…',
  verifySave: 'Verify and save',
  employeesDescription: 'Employees and invitations for {{team}}.',
  inviteEmployee: 'Invite employee',
  addAddress: 'Add another address',
  sendInvitations: {
    one: 'Send invitation',
    other: 'Send {{count}} invitations',
  },
  invitationScope:
    'Send a team invitation to an existing work email address. The employee needs a workspace login to accept. This does not create a mailbox or calendar.',
  employeeCrmAccess: 'Allow CRM access for {{email}}',
  featuresDescription:
    'Turn optional features on or off for everyone in this workspace. A change applies when each person next loads or reloads the app.',
  featuresReload: 'Reload to see your changes',
  featuresReloadDescription:
    "This window, and everyone else's, keeps the features it loaded with until it reloads.",
  featuresLoading: 'Loading features…',
  featuresLoadFailed: "Couldn't load the workspace's features",
  featuresLoadFailedDescription:
    "Everyone keeps this build's defaults until they load.",
  featureChangeFailed: "Couldn't change {{feature}}",
  featureDefaultOn: 'Set for this workspace. The default is on.',
  featureDefaultOff: 'Set for this workspace. The default is off.',
  featureResetLabel: 'Reset {{feature}} to the default',
  ganttLabel: 'Gantt timeline',
  ganttDescription: 'Show tasks and projects on a timeline by their dates.',
  recentViewLabel: 'Recent view',
  recentViewDescription: 'Add a Recent view that lists what you changed last.',
  documentHistoryLabel: 'Document history',
  documentHistoryDescription:
    'Open earlier versions of a Markdown document from its menu on desktop.',
  carouselCreateLabel: 'Carousel create menu',
  carouselCreateDescription:
    'Pick what to create from a carousel instead of the detailed list.',
  chatSectionsLabel: 'Chat sections',
  chatSectionsDescription:
    'Group the Chat sidebar into Favorites, Direct messages and channels.',
  chatSectionResizeLabel: 'Resizable Chat sections',
  chatSectionResizeDescription:
    'Drag to resize Chat sidebar sections when Chat sections are on.',
  chatThreadsLabel: 'Chat threads tab',
  chatThreadsDescription:
    'Add a Threads tab to Chat that lists threads by conversation.',
  taskStartDateLabel: 'Start dates',
  taskStartDateDescription: 'Set a start date for tasks and projects.',
  taskTemplatesLabel: 'Task templates',
  taskTemplatesDescription:
    'Save and reuse personal and team templates in the task composer.',
  entityAppearanceLabel: 'Colors and icons',
  entityAppearanceDescription:
    'Customize Markdown notes, projects, saved views, Forms and Databases.',
  activityFeedLabel: 'Activity feed',
  activityFeedDescription:
    'Open your recent activity and see activity you can access.',
  tagTeamSharingLabel: 'Team tag sharing',
  tagTeamSharingDescription:
    'Move a personal tag into the team set or merge it into an existing team tag.',
  crmMergeLabel: 'CRM company merge',
  crmMergeDescription:
    'Allow CRM admins and owners to merge duplicate companies.',
  modelsDescription:
    'Choose which models employees can use with the AI agent, and which one new chats start with.',
  modelsLoading: 'Loading AI models…',
  modelsLoadFailed: "Couldn't load the workspace's AI models",
  modelsLoadFailedDescription: 'The current choice stays in effect.',
  modelsNoPolicy: "Employees can't use the AI agent yet",
  modelsNoPolicyDescription:
    'Enable at least one model below and save to turn it on.',
  modelTokenContext: '{{size}}-token context',
  modelImageContext: 'Reads images · {{size}}-token context',
  modelAllowed: 'Employees can use',
  modelAllowedLabel: 'Employees can use {{model}}',
  modelDefault: 'Default model',
  modelDefaultLabel: 'New chats start on',
  modelDefaultDescription:
    'Employees can switch to any other model they can use.',
  modelDefaultPlaceholder: 'Enable a model first',
  modelsSave: 'Save',
  modelsSaving: 'Saving…',
  modelsSaved: 'Saved. Employees see the change within a minute.',
  modelsSaveNeedsModel: 'Enable at least one model to save.',
  modelsSaveForbidden: 'Only team owners and admins can change this.',
  modelsSaveFailed: "Couldn't save the AI models. Try again.",
  modelsSaveMissingAllowed: 'Expected at least one allowed model',
  modelsSaveUnknownModel: 'Unknown AI model',
  modelsSaveDuplicateModel: 'Duplicate AI model',
  modelsSaveInvalidDefault: 'The default must be an allowed model',
  modelsSaveSettingsUnavailable: 'Workspace settings unavailable',
  modelsSaveSessionUnavailable: 'Session unavailable',
  modelsSaveNoSession: 'No workspace session',
  mistralLargeDescription:
    "Mistral's largest model. Reasons before it answers; best for complex, multi-step work.",
  deepSeekFlashDescription:
    'Fast and inexpensive; answers without a reasoning step. Good for everyday questions.',
  glmFlashDescription: 'Fast model that reasons briefly before it answers.',
};
