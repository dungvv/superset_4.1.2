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
import { t } from '@apache-superset/core/translation';
import { SupersetClient } from '@superset-ui/core';
import { SelectOption } from 'src/components/ListView';
import { FormValues } from './types';

export const createUser = async (values: FormValues) => {
  const { confirmPassword, ...payload } = values;
  if (payload.active == null) {
    payload.active = false;
  }
  await SupersetClient.post({
    endpoint: '/api/v1/security/users/',
    // last_name is optional in the form but NOT NULL in the database
    jsonPayload: { ...payload, last_name: payload.last_name ?? '' },
  });
};

export const updateUser = async (user_Id: number, values: FormValues) => {
  // The password is optional when editing: an empty one keeps the current password
  const { confirmPassword, password, ...rest } = values;
  await SupersetClient.put({
    endpoint: `/api/v1/security/users/${user_Id}`,
    jsonPayload: {
      ...rest,
      // last_name is optional in the form but NOT NULL in the database
      last_name: rest.last_name ?? '',
      ...(password ? { password } : {}),
    },
  });
};

export const deleteUser = async (userId: number) =>
  SupersetClient.delete({
    endpoint: `/api/v1/security/users/${userId}`,
  });

export const atLeastOneRoleOrGroup =
  (fieldToCheck: 'roles' | 'groups') =>
  ({
    getFieldValue,
  }: {
    getFieldValue: (field: string) => Array<SelectOption>;
  }) => ({
    validator(_: object, value: Array<SelectOption>) {
      const current = value || [];
      const other = getFieldValue(fieldToCheck) || [];
      if (current.length === 0 && other.length === 0) {
        return Promise.reject(
          new Error(t('Please select at least one role or group')),
        );
      }
      return Promise.resolve();
    },
  });
