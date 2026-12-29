import type { PartialDictionary } from '../dictionary';
import accountManager from './accountManager';
import agentAssignee from './agentAssignee';
import agentAutoArchive from './agentAutoArchive';
import agentCards from './agentCards';
import agentControls from './agentControls';
import agentCreator from './agentCreator';
import agentNavigation from './agentNavigation';
import agentNotificationSettings from './agentNotificationSettings';
import agentRequests from './agentRequests';
import agentScreen from './agentScreen';
import agentSetup from './agentSetup';
import agentWork from './agentWork';
import aiToolRows from './aiToolRows';
import aiUsage from './aiUsage';
import appearance from './appearance';
import calendar from './calendar';
import calls from './calls';
import channelComposer from './channelComposer';
import channelLabels from './channelLabels';
import channelNotificationStacks from './channelNotificationStacks';
import channelSections from './channelSections';
import commandMenu from './commandMenu';
import commands from './commands';
import common from './common';
import computers from './computers';
import connectorCallback from './connectorCallback';
import connectorRemoval from './connectorRemoval';
import create from './create';
import crm from './crm';
import crmRecord from './crmRecord';
import databaseAnswers from './databaseAnswers';
import databaseEditor from './databaseEditor';
import dictation from './dictation';
import documentLoading from './documentLoading';
import docxEditor from './docxEditor';
import drive from './drive';
import editorControls from './editorControls';
import emailAccounts from './emailAccounts';
import emailConnect from './emailConnect';
import emailEmpty from './emailEmpty';
import emailThread from './emailThread';
import emailViews from './emailViews';
import entityActions from './entityActions';
import entityIcons from './entityIcons';
import forecast from './forecast';
import formEditor from './formEditor';
import githubConnect from './githubConnect';
import imap from './imap';
import importJobs from './importJobs';
import localRuntime from './localRuntime';
import markdownControls from './markdownControls';
import markdownEditor from './markdownEditor';
import messageActions from './messageActions';
import mobile from './mobile';
import nav from './nav';
import notificationsInbox from './notificationsInbox';
import passwords from './passwords';
import pdfEditor from './pdfEditor';
import planRaise from './planRaise';
import promptBlock from './promptBlock';
import prPage from './prPage';
import routineDrafts from './routineDrafts';
import routineFilters from './routineFilters';
import routineMenu from './routineMenu';
import routineSuggestions from './routineSuggestions';
import routinesList from './routinesList';
import routineTemplates from './routineTemplates';
import runtimeSharing from './runtimeSharing';
import sales from './sales';
import salesSetup from './salesSetup';
import searchOperators from './searchOperators';
import searchResults from './searchResults';
import settingsAgentManagement from './settingsAgentManagement';
import settingsAgents from './settingsAgents';
import settingsAppearance from './settingsAppearance';
import settingsBilling from './settingsBilling';
import settingsBots from './settingsBots';
import settingsCalendar from './settingsCalendar';
import settingsCredentials from './settingsCredentials';
import settingsDownloads from './settingsDownloads';
import settingsEmail from './settingsEmail';
import settingsIntegrations from './settingsIntegrations';
import settingsNativeApp from './settingsNativeApp';
import settingsNav from './settingsNav';
import settingsNotifications from './settingsNotifications';
import settingsShortcuts from './settingsShortcuts';
import settingsTags from './settingsTags';
import settingsTasks from './settingsTasks';
import slidePanels from './slidePanels';
import slideRibbon from './slideRibbon';
import slidesEditor from './slidesEditor';
import splitMenu from './splitMenu';
import spreadsheetEditor from './spreadsheetEditor';
import stock from './stock';
import subRoutines from './subRoutines';
import suggestions from './suggestions';
import tabs from './tabs';
import taskDates from './taskDates';
import teamAgents from './teamAgents';
import teamJoin from './teamJoin';
import teamMembers from './teamMembers';
import teammatePeople from './teammatePeople';
import teammateSidebar from './teammateSidebar';
import teamSettings from './teamSettings';
import timeTracking from './timeTracking';
import tutorials from './tutorials';
import video from './video';
import viewMenus from './viewMenus';
import workspaceAccount from './workspaceAccount';
import workspaceAdmin from './workspaceAdmin';
import workspaceComms from './workspaceComms';
import workspaceDrive from './workspaceDrive';
import workspaceEditors from './workspaceEditors';
import workspaceHome from './workspaceHome';
import workspaceProfiles from './workspaceProfiles';
import workspaceSales from './workspaceSales';
import workspaceTasks from './workspaceTasks';

/** Only entries not yet present in the upstream German dictionary belong here. */
export const germanSupplement: PartialDictionary = {
  accountManager,
  agentAssignee,
  agentAutoArchive,
  agentCards,
  agentControls,
  agentCreator,
  agentNavigation,
  agentNotificationSettings,
  agentRequests,
  agentScreen,
  agentSetup,
  agentWork,
  aiToolRows,
  aiUsage,
  appearance,
  calendar,
  calls,
  channelComposer,
  channelLabels,
  channelNotificationStacks,
  channelSections,
  commandMenu,
  commands,
  common,
  computers,
  connectorCallback,
  connectorRemoval,
  create,
  crm,
  crmRecord,
  databaseAnswers,
  databaseEditor,
  dictation,
  documentLoading,
  docxEditor,
  drive,
  editorControls,
  emailAccounts,
  emailConnect,
  emailEmpty,
  emailThread,
  emailViews,
  entityActions,
  entityIcons,
  formEditor,
  githubConnect,
  imap,
  importJobs,
  localRuntime,
  markdownControls,
  markdownEditor,
  messageActions,
  mobile,
  nav,
  notificationsInbox,
  passwords,
  pdfEditor,
  planRaise,
  promptBlock,
  prPage,
  routineDrafts,
  routineFilters,
  routineMenu,
  routinesList,
  routineSuggestions,
  routineTemplates,
  runtimeSharing,
  searchOperators,
  searchResults,
  settingsAgentManagement,
  settingsAgents,
  settingsAppearance,
  settingsBilling,
  settingsBots,
  settingsCalendar,
  settingsCredentials,
  settingsDownloads,
  settingsEmail,
  settingsIntegrations,
  settingsNativeApp,
  settingsNav,
  settingsNotifications,
  settingsShortcuts,
  settingsTags,
  settingsTasks,
  slidePanels,
  slideRibbon,
  slidesEditor,
  splitMenu,
  spreadsheetEditor,
  subRoutines,
  suggestions,
  tabs,
  taskDates,
  teamAgents,
  teamJoin,
  teammatePeople,
  teammateSidebar,
  teamMembers,
  teamSettings,
  timeTracking,
  tutorials,
  video,
  viewMenus,
  workspaceAccount,
  workspaceAdmin,
  workspaceComms,
  workspaceDrive,
  workspaceEditors,
  workspaceHome,
  workspaceProfiles,
  workspaceSales,
  sales,
  salesSetup,
  forecast,
  stock,
  workspaceTasks,
};

/** Upstream wins per message, including the entire set of forms for a plural. */
export function completeGermanCatalog(
  upstream: PartialDictionary,
  supplement: PartialDictionary = germanSupplement
): PartialDictionary {
  const namespaces = new Map(Object.entries(supplement));
  for (const [name, messages] of Object.entries(upstream)) {
    namespaces.set(name, { ...namespaces.get(name), ...messages });
  }
  return Object.fromEntries(namespaces);
}
