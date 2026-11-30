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
  UndefinedUser,
  UserWithPermissionsAndRoles,
} from 'src/types/bootstrapTypes';
import { Dashboard } from 'src/types/Dashboard';
import Owner from 'src/types/Owner';
import {
  userHasPermission,
  canUserEditDashboard,
  canUserSaveAsDashboard,
  isUserAdmin,
  isUserAlpha,
  canUserOverwriteChart,
} from './permissionUtils';

const ownerUser: UserWithPermissionsAndRoles = {
  createdOn: '2021-05-12T16:56:22.116839',
  email: 'user@example.com',
  firstName: 'Test',
  isActive: true,
  isAnonymous: false,
  lastName: 'User',
  userId: 1,
  username: 'owner',
  permissions: {},
  roles: { Alpha: [['can_write', 'Dashboard']] },
};

const adminUser: UserWithPermissionsAndRoles = {
  ...ownerUser,
  roles: {
    ...ownerUser?.roles,
    Admin: [['can_write', 'Dashboard']],
  },
  userId: 2,
  username: 'admin',
};

// Unitel: Alpha edits all content, so the outsider needs a non-Alpha role
const outsiderUser: UserWithPermissionsAndRoles = {
  ...ownerUser,
  roles: { Editor: [['can_write', 'Dashboard']] },
  userId: 3,
  username: 'outsider',
};

const alphaUser: UserWithPermissionsAndRoles = {
  ...ownerUser,
  userId: 4,
  username: 'alpha',
};

const owner: Owner = {
  first_name: 'Test',
  id: ownerUser.userId!,
  last_name: 'User',
};

const sqlLabMenuAccessPermission: [string, string] = ['menu_access', 'SQL Lab'];

const arbitraryPermissions: [string, string][] = [
  ['can_write', 'AnArbitraryView'],
  sqlLabMenuAccessPermission,
];

const sqlLabUser: UserWithPermissionsAndRoles = {
  ...ownerUser,
  roles: {
    ...ownerUser.roles,
    sql_lab: [sqlLabMenuAccessPermission],
  },
};

const undefinedUser: UndefinedUser = {};

const dashboard: Dashboard = {
  id: 1,
  dashboard_title: 'Test Dash',
  url: 'https://dashboard.example.com/1',
  thumbnail_url: 'https://dashboard.example.com/1/thumbnail.png',
  published: true,
  css: null,
  changed_by_name: 'Test User',
  changed_by: owner,
  changed_on: '2021-05-12T16:56:22.116839',
  charts: [],
  owners: [owner],
  roles: [],
};

jest.mock('@superset-ui/core', () => ({
  ...jest.requireActual('@superset-ui/core'),
  isFeatureEnabled: jest.fn(),
}));

const mockedIsFeatureEnabled = isFeatureEnabled as jest.Mock;

// eslint-disable-next-line no-restricted-globals -- TODO: Migrate from describe blocks
describe('canUserEditDashboard', () => {
  test('allows owners to edit', () => {
    expect(canUserEditDashboard(dashboard, ownerUser)).toEqual(true);
  });
  test('allows admin users to edit regardless of ownership', () => {
    expect(canUserEditDashboard(dashboard, adminUser)).toEqual(true);
  });
  test('rejects non-owners', () => {
    expect(canUserEditDashboard(dashboard, outsiderUser)).toEqual(false);
  });
  test('rejects nonexistent users', () => {
    expect(canUserEditDashboard(dashboard, null)).toEqual(false);
  });
  test('rejects missing roles', () => {
    // in redux, when there is no user, the user is actually set to an empty object,
    // so we need to handle missing roles as well as a missing user.s
    expect(canUserEditDashboard(dashboard, {})).toEqual(false);
  });
  test('rejects "admins" if the admin role does not have edit rights for some reason', () => {
    expect(
      canUserEditDashboard(dashboard, {
        ...adminUser,
        roles: { Admin: [] },
      }),
    ).toEqual(false);
  });
});

test('isUserAdmin returns true for admin user', () => {
  expect(isUserAdmin(adminUser)).toEqual(true);
});

test('isUserAdmin returns false for undefined', () => {
  expect(isUserAdmin(undefined)).toEqual(false);
});

test('isUserAdmin returns false for undefined user', () => {
  expect(isUserAdmin(undefinedUser)).toEqual(false);
});

test('isUserAdmin returns false for non-admin user', () => {
  expect(isUserAdmin(ownerUser)).toEqual(false);
});

test('userHasPermission always returns true for admin user', () => {
  arbitraryPermissions.forEach(permissionView => {
    expect(
      userHasPermission(adminUser, permissionView[1], permissionView[0]),
    ).toEqual(true);
  });
});

test('userHasPermission always returns false for undefined user', () => {
  arbitraryPermissions.forEach(permissionView => {
    expect(
      userHasPermission(undefinedUser, permissionView[1], permissionView[0]),
    ).toEqual(false);
  });
});

test('userHasPermission returns false if user does not have permission', () => {
  expect(
    userHasPermission(
      ownerUser,
      sqlLabMenuAccessPermission[1],
      sqlLabMenuAccessPermission[0],
    ),
  ).toEqual(false);
});

test('userHasPermission returns true if user has permission', () => {
  expect(
    userHasPermission(
      sqlLabUser,
      sqlLabMenuAccessPermission[1],
      sqlLabMenuAccessPermission[0],
    ),
  ).toEqual(true);
});

// eslint-disable-next-line no-restricted-globals -- TODO: Migrate from describe blocks
describe('canUserSaveAsDashboard with RBAC feature flag disabled', () => {
  beforeAll(() => {
    mockedIsFeatureEnabled.mockImplementation(
      (featureFlag: FeatureFlag) => featureFlag !== FeatureFlag.DashboardRbac,
    );
  });

  afterAll(() => {
    mockedIsFeatureEnabled.mockRestore();
  });

  test('allows owners', () => {
    expect(canUserSaveAsDashboard(dashboard, ownerUser)).toEqual(true);
  });

  test('allows admin users', () => {
    expect(canUserSaveAsDashboard(dashboard, adminUser)).toEqual(true);
  });

  test('allows non-owners', () => {
    expect(canUserSaveAsDashboard(dashboard, outsiderUser)).toEqual(true);
  });
});

// eslint-disable-next-line no-restricted-globals -- TODO: Migrate from describe blocks
describe('canUserSaveAsDashboard with RBAC feature flag enabled', () => {
  beforeAll(() => {
    mockedIsFeatureEnabled.mockImplementation(
      (featureFlag: FeatureFlag) => featureFlag === FeatureFlag.DashboardRbac,
    );
  });

  afterAll(() => {
    mockedIsFeatureEnabled.mockRestore();
  });

  test('allows owners', () => {
    expect(canUserSaveAsDashboard(dashboard, ownerUser)).toEqual(true);
  });

  test('allows admin users', () => {
    expect(canUserSaveAsDashboard(dashboard, adminUser)).toEqual(true);
  });

  test('reject non-owners', () => {
    expect(canUserSaveAsDashboard(dashboard, outsiderUser)).toEqual(false);
  });
});

test('isUserAlpha matches Alpha and grp_alpha, case-insensitive', () => {
  expect(isUserAlpha(alphaUser)).toBe(true);
  expect(isUserAlpha({ ...outsiderUser, roles: { GRP_ALPHA: [] } })).toBe(true);
  expect(isUserAlpha(outsiderUser)).toBe(false);
  expect(isUserAlpha(undefinedUser)).toBe(false);
});

test('Alpha can edit dashboards it does not own', () => {
  expect(canUserEditDashboard(dashboard, alphaUser)).toBe(true);
});

describe('canUserOverwriteChart', () => {
  const slice = { owners: [1], dashboards: [{ owners: [{ id: 5 }] }] };

  test('chart owner, Admin and Alpha can overwrite', () => {
    expect(canUserOverwriteChart(slice, ownerUser)).toBe(true);
    expect(canUserOverwriteChart({ owners: [] }, adminUser)).toBe(true);
    expect(canUserOverwriteChart({ owners: [] }, alphaUser)).toBe(true);
  });

  test('owner of a dashboard containing the chart can overwrite', () => {
    expect(canUserOverwriteChart(slice, { ...outsiderUser, userId: 5 })).toBe(
      true,
    );
  });

  test('owners given as objects are matched by id or value', () => {
    expect(canUserOverwriteChart({ owners: [{ id: 3 }] }, outsiderUser)).toBe(
      true,
    );
    expect(
      canUserOverwriteChart({ owners: [{ value: 3 }] }, outsiderUser),
    ).toBe(true);
  });

  test('others, externally managed charts and anonymous users cannot', () => {
    expect(canUserOverwriteChart(slice, outsiderUser)).toBe(false);
    expect(
      canUserOverwriteChart({ ...slice, is_managed_externally: true }, alphaUser),
    ).toBe(false);
    expect(canUserOverwriteChart(slice, undefinedUser)).toBe(false);
    expect(canUserOverwriteChart(null, adminUser)).toBe(false);
  });
});
