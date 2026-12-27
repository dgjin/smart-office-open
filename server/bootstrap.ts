import { isDeepStrictEqual } from 'node:util';
import {
  DEFAULT_RULE_SETTINGS,
  DEFAULT_WORKFLOW,
  INITIAL_BOOKINGS,
  INITIAL_DEPARTMENTS,
  INITIAL_ROLES,
  INITIAL_USERS
} from '../constants.ts';
import type { Resource } from '../types.ts';
import { ensureApprovalPolicy } from '../utils/approvalPolicy.ts';
import { ensureServiceDomain } from './serviceDomain.ts';
import type { OfficeDb } from './tools.ts';

// Migration 007 writes this exact placeholder before either initialization path runs.
const migration007Defaults = {
  smallRoomMaxCapacity: 10,
  mediumRoomMaxCapacity: 30,
  departmentDailyNetMinutes: 240,
  exclusiveRequestOpenHours: 24,
  standardCancellationCutoffMinutes: 30,
  servicedCancellationCutoffMinutes: 120,
  approvalReminderAfterMinutes: 60,
  approvalEscalationAfterMinutes: 120,
  unapprovedCloseBeforeStartMinutes: 30,
  checkInReminderAfterStartMinutes: 10,
  noShowReleaseAfterStartMinutes: 20,
  longTermMaxCalendarMonths: 1
};
export const assertInitialStateEmpty = (db: OfficeDb) => {
  if (Object.entries(db).some(([key,value]) => {
    if (!Array.isArray(value) || !value.length) return false;
    const first = value[0];
    return !(key === 'ruleVersions' && value.length === 1 && first?.version === 1
      && first.createdBy === 'system' && typeof first.createdAt === 'string'
      && isDeepStrictEqual(first.settings, migration007Defaults) && Object.keys(first).length === 4);
  })) {
    throw new Error('只允许在空业务数据库中执行初始化');
  }
};

export const applyInitialOfficeState = (db: OfficeDb, resources: Resource[]) => {
  const createdAt = new Date().toISOString();
  db.roles = structuredClone(INITIAL_ROLES);
  db.users = structuredClone(INITIAL_USERS);
  db.resources = structuredClone(resources);
  db.bookings = structuredClone(INITIAL_BOOKINGS);
  db.departments = structuredClone(INITIAL_DEPARTMENTS);
  db.workflow = structuredClone(DEFAULT_WORKFLOW);
  db.workflowVersions = [{ version: 1, nodes: structuredClone(DEFAULT_WORKFLOW), createdAt, createdBy: 'system' }];
  db.approvalDelegates = [];
  db.workOrders = [];
  db.ruleVersions = [{ version: 1, settings: structuredClone(DEFAULT_RULE_SETTINGS), createdAt, createdBy: 'system' }];
  db.resourceImportBatches = [];
  db.confidentialWhitelist = [];
  db.confidentialityAuthorizations = [];
  db.confidentialAccessGrants = [];
  db.checkInEvents = [];
  db.usageFacts = [];
  db.usageAppeals = [];
  db.devices = [];
  db.exceptionActions = [];
  db.organizationSyncBatches = [];
  db.externalCallbacks = [];
  db.externalCompensations = [];
  db.accessAuthorizationFacts = [];
  db.integrationDeliveries = [];
  db.notifications = [];
  ensureApprovalPolicy(db);
  ensureServiceDomain(db);
};
