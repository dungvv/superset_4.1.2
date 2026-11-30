/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */
import { isFeatureEnabled, FeatureFlag } from '@superset-ui/core';
import {
  isUserWithPermissionsAndRoles,
  UndefinedUser,
  UserWithPermissionsAndRoles,
} from 'src/types/bootstrapTypes';
import { Dashboard } from 'src/types/Dashboard';
import { findPermission } from 'src/utils/findPermission';

// this should really be a config value,
// but is hardcoded in backend logic already, so...
const ADMIN_ROLE_NAME = 'admin';
// Unitel content editors; keep in sync with CONTENT_EDITOR_ROLE_NAMES in
// superset/security/manager.py
const ALPHA_ROLE_NAMES = ['alpha', 'grp_alpha'];

export const isUserAdmin = (
  user?: UserWithPermissionsAndRoles | UndefinedUser,
) =>
  isUserWithPermissionsAndRoles(user) &&
  Object.keys(user.roles || {}).some(
    role => role.toLowerCase() === ADMIN_ROLE_NAME,
  );

export const isUserAlpha = (
  user?: UserWithPermissionsAndRoles | UndefinedUser,
) =>
  isUserWithPermissionsAndRoles(user) &&
  Object.keys(user.roles || {}).some(role =>
    ALPHA_ROLE_NAMES.includes(role.toLowerCase()),
  );

const isUserDashboardOwner = (
  dashboard: Dashboard,
  user: UserWithPermissionsAndRoles | UndefinedUser,
) =>
  isUserWithPermissionsAndRoles(user) &&
  dashboard.owners.some(owner => owner.id === user.userId);

export const canUserEditDashboard = (
  dashboard: Dashboard,
  user?: UserWithPermissionsAndRoles | UndefinedUser | null,
) =>
  isUserWithPermissionsAndRoles(user) &&
  (isUserAdmin(user) ||
    isUserAlpha(user) ||
    isUserDashboardOwner(dashboard, user)) &&
  findPermission('can_write', 'Dashboard', user?.roles);

export function userHasPermission(
  user: UserWithPermissionsAndRoles | UndefinedUser,
  viewName: string,
  permissionName: string,
) {
  return (
    isUserAdmin(user) ||
    (isUserWithPermissionsAndRoles(user) &&
      Object.values(user.roles || {})
        .flat()
        .some(
          permissionView =>
            permissionView[0] === permissionName &&
            permissionView[1] === viewName,
        ))
  );
}

export const canUserSaveAsDashboard = (
  dashboard: Dashboard,
  user?: UserWithPermissionsAndRoles | UndefinedUser | null,
) =>
  isUserWithPermissionsAndRoles(user) &&
  findPermission('can_write', 'Dashboard', user?.roles) &&
  (!isFeatureEnabled(FeatureFlag.DashboardRbac) ||
    isUserAdmin(user) ||
    isUserAlpha(user) ||
    isUserDashboardOwner(dashboard, user));

type OwnerRef = number | { id?: number; value?: number } | null | undefined;

/**
 * Mirrors raise_for_ownership on the backend: Admin, Alpha, chart owners and
 * owners of a dashboard that contains the chart may overwrite it.
 */
export function canUserOverwriteChart(
  slice?: {
    owners?: OwnerRef[] | unknown;
    is_managed_externally?: boolean;
    dashboards?: { owners?: { id?: number }[] }[];
  } | null,
  user?: UserWithPermissionsAndRoles | UndefinedUser | null,
): boolean {
  if (!slice || slice.is_managed_externally) {
    return false;
  }
  if (isUserAdmin(user ?? undefined) || isUserAlpha(user ?? undefined)) {
    return true;
  }
  // ownership needs only the id (explore state may carry a partial user)
  const userId = Number(user && 'userId' in user ? user.userId : NaN);
  if (Number.isNaN(userId)) {
    return false;
  }
  const owners: OwnerRef[] = Array.isArray(slice.owners) ? slice.owners : [];
  const ownerId = (owner: OwnerRef) =>
    typeof owner === 'object' ? (owner?.id ?? owner?.value) : owner;
  if (owners.some(owner => Number(ownerId(owner)) === userId)) {
    return true;
  }
  return (slice.dashboards || []).some(dash =>
    (dash?.owners || []).some(owner => Number(owner?.id) === userId),
  );
}
