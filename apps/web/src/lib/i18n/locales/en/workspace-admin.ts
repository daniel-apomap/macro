export default {
  mcpApiKeyHint:
    'Create a key under API Keys and put it in place of YOUR_API_KEY. The client acts as you, with your access, until you delete the key.',
  employees: 'Employees',
  createEmployee: 'Create employee',
  offboard: 'Offboard employee',
  offboardDescription:
    'Block workspace sign-in for {{email}} and remove them from the team? This revokes sessions, personal API keys and standalone meeting links, and disconnects mail and calendar. Files and messages stay. Live calls may continue and issued meeting tokens can still work. Only an operator can restore access.',
  offboardDone: 'Workspace access blocked for {{email}}.',
  offboardPending:
    'Workspace access blocked for {{email}}. Ask the operator to verify remaining cleanup, including live calls.',
  offboardFailed:
    'Could not confirm offboarding. Check the roster and ask the operator to verify access.',
  employeeFirstName: 'First name',
  employeeEmailHint: 'Their login codes are sent to this address.',
  employeeLastName: 'Last name',
  employeeFailed: 'Employee setup failed. Check the settings and try again.',
  employeeNameRequired: 'Enter a first and last name',
  employeeInvalidTeam: 'Invalid team',
  employeeNotManageable: 'Cannot manage this employee',
  employeeMembershipChanged: 'Employee membership changed',
  employeeChanged: 'Employee changed',
  employeeInvalidRole: 'Invalid employee role or access',
  employeeAdminOwnerOnly: 'Only the owner can create an admin',
  employeeExists: 'Employee already exists',
  employeeLoginUnfinished:
    'The employee was created but login setup did not finish. Retry, or use Mail and calendar on their roster row.',
  employeeAddressUnavailable: 'Employee address is not available',
  employeeCreateForbidden: 'Employee creation is not authorized',
  employeeAppPasswordRequired: 'Enter a provider-issued application password',
  employeeInvalidProvider: 'Invalid provider or calendar address',
  employeeCalendarUrlProvider:
    'Use the calendar collection URL from the selected EU provider',
  employeeInboxCheckFailed:
    'Inbox check failed. Check IMAP access and the mail app password.',
  employeeOutgoingCheckFailed:
    'Outgoing mail check failed. Check SMTP access and the mail app password.',
  employeeCalendarCheckFailed:
    'Calendar check failed. Check the collection URL, app password and write permission.',
  employeeEncryptionMissing: 'Employee credential encryption is not configured',
  employeeCalendarNotFound:
    'No single writable calendar found. Enter the CalDAV collection URL from the provider.',
  manageConnection: 'Mail and calendar',
  managedByAdministrator:
    'Your workspace administrator manages your mailbox and calendar in Employees.',
  retryEmployeeLogin: 'Finish workspace login setup',
  employeePerson: 'Person',
  employeeAccess: 'Access',
  crmAccessDescription: 'Customers, companies and deals.',
  adminCrmAccess: 'Admins always have CRM access.',
  connectionProvider: 'Mailbox and calendar',
  configureLater: 'Set up later',
  configureLaterDescription:
    'Add the mailbox and calendar from the employee’s row once they exist.',
  providerServers: 'Connects to {{servers}}',
  savedConnection: 'Connected to {{provider}}',
  replaceConnection: 'Choose a provider to replace the saved connection.',
  connectionLoading: 'Loading the saved connection…',
  connectionLoadFailed: 'The saved connection couldn’t be loaded.',
  loginPending: 'This employee’s workspace login isn’t finished yet.',
  connectionHint:
    'Use the employee’s existing mailbox at this work address. Enter app passwords, not the account password. Macro checks incoming mail, outgoing mail and calendar write access before saving.',
  mailAppPassword: 'Mail app password',
  calendarCollection: 'Calendar address (CalDAV)',
  separateCalendarPassword: 'Use a different app password for the calendar',
  calendarAppPassword: 'Calendar app password',
  verifySave: 'Verify and save',
  invitationHint:
    'Once the account exists, Macro emails the employee an invitation with the sign-in link. They sign in with a one-time code sent to this address, without a password.',
  resendInvitation: 'Resend invitation',
  invitationSent: 'Invitation sent to {{email}}',
  invitationNotSent:
    'The employee was created, but the invitation to {{email}} couldn’t be sent.',
  invitationLoginPending:
    'Finish the employee’s workspace login setup before sending an invitation.',
  invitationRateLimited:
    'An invitation was just sent. Wait a minute before resending.',
  invitationDeliveryFailed: 'The invitation couldn’t be sent. Try again later.',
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
  crmMergeLabel: 'Merge CRM records',
  crmMergeDescription:
    'Allow team admins and owners with CRM access to merge duplicate companies or contacts.',
  modelsDescription:
    'Choose which models employees can use with the AI agent, and which one new chats start with.',
  modelsLoading: 'Loading AI models…',
  modelsLoadFailed: "Couldn't load the workspace's AI models",
  modelsLoadFailedDescription: 'The current choice stays in effect.',
  modelsNoPolicy: "Employees can't use the AI agent yet",
  modelsNoPolicyDescription:
    'Select at least one model and save a default to enable the AI agent.',
  modelTokenContext: '{{size}}-token context',
  modelImageContext: 'Reads images · {{size}}-token context',
  modelAllowed: 'Employees can use',
  modelAllowedLabel: 'Employees can use {{model}}',
  modelDefault: 'Default model',
  modelDefaultLabel: 'New chats start on',
  modelDefaultDescription:
    'Employees can switch to any other model they can use.',
  modelDefaultPlaceholder: 'Enable a model first',
  modelEffortDefault: 'Default reasoning effort',
  modelEffortDefaultDescription:
    "The Macro agent, chats and your own agents use the first effort; routine runs use the second. A chat's own effort setting overrides both.",
  modelEffortDefaultLabel: 'Effort for the Macro agent and chats on {{model}}',
  modelEffortRoutineLabel: 'Effort for routines on {{model}}',
  modelEffortChatsColumn: 'Macro agent & chats',
  modelEffortRoutinesColumn: 'Routines',
  modelEffortSameAsChats: 'Same as Macro agent',
  modelEffortProvider: 'Provider default',
  modelEffortNone: 'None',
  modelEffortMinimal: 'Minimal',
  modelEffortLow: 'Low',
  modelEffortMedium: 'Medium',
  modelEffortHigh: 'High',
  modelEffortXHigh: 'Extra high',
  modelEffortMax: 'Max',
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
  modelsSaveEffortModel: 'A default effort must be for an allowed model',
  modelsSaveInvalidEffort: 'Unsupported reasoning effort',
  modelsSaveSettingsUnavailable: 'Workspace settings unavailable',
  modelsSaveSessionUnavailable: 'Session unavailable',
  modelsSaveNoSession: 'No workspace session',
  mistralLargeDescription:
    "Mistral's largest model. Reasons before it answers; best for complex, multi-step work.",
  deepSeekFlashDescription:
    'Fast and inexpensive; answers without a reasoning step. Good for everyday questions.',
  glmFlashDescription: 'Fast model that reasons briefly before it answers.',
  calendarStatusSyncing: 'Calendar is syncing…',
  calendarStatusReady: 'Calendar synced',
  calendarStatusReadyAt: 'Calendar synced {{time}}',
  calendarStatusError: 'Calendar sync failed',
  calendarStatusErrorSince: 'Calendar sync failed. Last synced {{time}}',
  calendarStatusRejected:
    'The provider refused the calendar password. Save a new app password.',
  calendarStatusDisabled: 'Calendar sync is off',
};
